// sminos's `release` verb, as MAWS calls it (MAWS #974; doperpowers `sminos/types/released/README.md`, sminos 1.81.0;
// docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 and DL-19). `sminos release <engine session id>`
// marks a lane B session MAWS is about to stop to save memory, so that what is said to it while it is stopped is held for
// MAWS to run it again; `sminos release <id> --end` ends that when the person archives or deletes the session.
//
// The command is found wherever the session's engine could have loaded sminos from (locateReleaseCli), and run with
// `execFile`, never a shell, under the login shell's environment with SMINOS_HOME set to the one home MAWS uses for
// sminos (releaseHome: its readers', the held listing's, and since MAWS #974 every engine's, engine-host/launcher.ts),
// so the record `release` marks is the one the engine registered in. sminos refuses `release` inside a Claude session,
// which it tells by CLAUDE_CODE_SESSION_ID, so that variable is never passed on: a host started from a terminal inside
// a session would otherwise be refused every time.
//
// What an answer means (the README's table): exit 0, done; exit 4, no record here (or lane A, or a thread already ended),
// so nothing of sminos addresses it and there is nothing to keep; exit 1, refused or (for `--end`) not settled just now;
// any other exit, a timeout or a command that did not start (an older sminos with no `release` verb exits 2) is no answer.
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { runSminos, type SminosCli, type SminosRun } from './door';
import { locateCommand } from './locate';
import { sminosHome } from '../lane-a/discovery';

export const RELEASE_CALL_MS = 10_000; // a Python start and one record write; past this the call is no answer

type Env = Record<string, string | undefined>;

/** The sminos home MAWS uses (lane-a/discovery.ts `sminosHome`), or null where a test runner would be given the real one. */
export function releaseHome(env: Env, shell: Env | null, underTest?: boolean): string | null {
  try {
    return sminosHome(env, shell, underTest === undefined ? {} : { underTest });
  } catch {
    return null;
  }
}

export interface ReleaseLocateDeps {
  env: Env; // MAWS's own environment
  shell: Record<string, string>; // the login shell's
  configHome: string; // the engine's config home, whose plugin registry is read
  underTest?: boolean; // only MAWS_SMINOS_CLI is read (locate.ts's rule)
  roots?: readonly string[] | null; // the plugin roots the session's engine loaded sminos from (EngineSession.sminosRoots)
  cwd?: string | null; // the session's directory: a project's or a local installation over it is one its engine could load
  home?: string | null; // the sminos home the session's engine registered in, where known; else MAWS's rule (releaseHome)
  systemRoot?: string; // the tests' seam (locate.ts)
}

/**
 * The command to call `release` with for a session, null where none is found anywhere, and a rejection where it could
 * not be looked for: the caller keeps a session running on a failed lookup and stops it only on none found. Where the
 * sheet's door runs only a user-scope installation (a machine-wide service must not run code one project chose),
 * `release` names one session, whose engine already runs the sminos it loaded, so it is found wherever that engine could
 * have loaded it: the name in MAWS_SMINOS_CLI (a full path); the session's own plugin roots; the user's enabled
 * installation (locate.ts `locateCommand`); then any other installation in the engine's registry that is not another
 * project's (a user-scope one, or a project's or a local one whose project is the session's directory or holds it). A
 * name that is not a full path is passed over for the other scopes, and is the lookup's failure if none finds one; so is
 * a registry or a candidate that cannot be read (anything but its absence).
 */
export async function locateReleaseCli(deps: ReleaseLocateDeps): Promise<Pick<SminosCli, 'path' | 'env'> | null> {
  const path = await releaseCommand(deps);
  if (path === null) return null;
  const home = deps.home ?? sminosHome(deps.env, deps.shell, deps.underTest === undefined ? {} : { underTest: deps.underTest });
  const env: Record<string, string> = { ...deps.shell, SMINOS_HOME: home };
  delete env.CLAUDE_CODE_SESSION_ID;
  return { path, env };
}

async function releaseCommand(deps: ReleaseLocateDeps): Promise<string | null> {
  const named = set(deps.env.MAWS_SMINOS_CLI) ?? set(deps.shell.MAWS_SMINOS_CLI);
  if (named !== undefined && isAbsolute(named)) return named;
  const unusable = named === undefined ? null : `MAWS_SMINOS_CLI names ${named}, not a full path`;
  if (!(deps.underTest ?? underTestRunner())) {
    for (const root of deps.roots ?? []) if (await isFile(join(root, 'bin', PLUGIN))) return join(root, 'bin', PLUGIN);
    const unnamed = <T extends Env>(from: T): T => Object.fromEntries(Object.entries(from).filter(([key]) => key !== 'MAWS_SMINOS_CLI')) as T;
    const found = await locateCommand({ env: unnamed(deps.env), shell: unnamed(deps.shell), configHome: deps.configHome, underTest: false, ...(deps.systemRoot !== undefined && { systemRoot: deps.systemRoot }) });
    if (!('reason' in found)) return found.path;
    for (const installPath of await installationsOver(deps.configHome, deps.cwd ?? null)) if (await isFile(join(installPath, 'bin', PLUGIN))) return join(installPath, 'bin', PLUGIN);
  }
  if (unusable !== null) throw new Error(unusable);
  return null;
}

const PLUGIN = 'sminos';
const underTestRunner = (): boolean => Boolean(process.env.VITEST) || process.env.MAWS_E2E === '1';
const set = (value: string | undefined): string | undefined => (value === undefined || value === '' ? undefined : value);
const absent = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

// whether a candidate is a file; absent is no, anything else unreadable is the lookup's failure
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (absent(error)) return false;
    throw error;
  }
}

// The registry's installations of sminos that are not another project's, in its order: no registry is none; one that
// cannot be read or parsed is the lookup's failure; one of another version names none MAWS can read
async function installationsOver(configHome: string, cwd: string | null): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(join(configHome, 'plugins', 'installed_plugins.json'), 'utf8');
  } catch (error) {
    if (absent(error)) return [];
    throw error;
  }
  const registry = JSON.parse(text) as unknown;
  const plugins = isObject(registry) && registry.version === 2 && isObject(registry.plugins) ? registry.plugins : null;
  if (plugins === null) return [];
  const paths: string[] = [];
  for (const [id, records] of Object.entries(plugins)) {
    if (id.split('@')[0] !== PLUGIN || !Array.isArray(records)) continue;
    for (const record of records) {
      if (!isObject(record) || typeof record.installPath !== 'string') continue;
      const project = typeof record.projectPath === 'string' ? record.projectPath : null;
      if (project === null || (cwd !== null && holds(project, cwd))) paths.push(record.installPath);
    }
  }
  return paths;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const holds = (dir: string, path: string): boolean => {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** What a `release` call came to: `done` (exit 0), `unknown` (exit 4: sminos holds no record of it), `refused` (exit 1), or `none`. */
export type ReleaseAnswer = 'done' | 'unknown' | 'refused' | 'none';

export function releaseAnswer(run: SminosRun): ReleaseAnswer {
  if (!run.started || run.timedOut) return 'none';
  return run.code === 0 ? 'done' : run.code === 4 ? 'unknown' : run.code === 1 ? 'refused' : 'none';
}

/** `sminos release <session>`, or with `--end`; never rejects. */
export async function callRelease(cli: Pick<SminosCli, 'path' | 'env'>, session: string, end: boolean, timeoutMs = RELEASE_CALL_MS, run: typeof runSminos = runSminos): Promise<ReleaseAnswer> {
  return releaseAnswer(await run(cli, ['release', session, ...(end ? ['--end'] : [])], '', timeoutMs));
}

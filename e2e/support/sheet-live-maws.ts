// The question sheet's C5 live check, its own part (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6;
// e2e/sheet-maws-live.rig.ts drives it): the app built from this checkout launches the engine the owner runs with the
// checkout's sminos, every engine under the run's scratch root in /tmp (F41). Here: its configuration, its scratch and
// that scratch's removal, the engine's wrapper, and the readers of the stand-in's requests and of MAWS's journal (the
// Task Board's e2e/board-live.rig.ts reads the journal too). C3's readers of the record and the transcript, the
// terminal and the guard are the live rigs' shared part, e2e/support/sheet-live.ts.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { REPO_ROOT } from './launch';
import { endProfileProcesses } from './processes';
import { blocksOf, capOf, freshOutside, LIVE_MAX_OUTPUT_TOKENS, removeScratch, SHEET_TOOL, textOf, type DeliveryBlock } from './sheet-live';

/** What the MAWS-run driver is given (its rig's header says what each variable names). */
export interface MawsLiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: doperpowers at the commit of `main` that holds M1
  doperpowersOld: string; // SHEET_LIVE_DOPERPOWERS_OLD: doperpowers before M1 (scene 16's plugin)
  out: string; // SHEET_LIVE_OUT
  engine: string; // SHEET_LIVE_ENGINE: the engine the owner runs (its mods' $ API is newer than TESTED_ENGINE_VERSION's)
  features: string | null; // SHEET_LIVE_FEATURES: a feature-gate cache for the scratch config, or none
  gateway: string; // SHEET_LIVE_GATEWAY: the real model's Messages API (scenes 12, 13 and 20), else the relay's loopback address
  capUsd: number; // SHEET_LIVE_CAP_USD: what the real model may cost the run in all; required
  keep: boolean; // SHEET_LIVE_KEEP=1: the scratch root is left in place
}

export function mawsLiveConfig(env: NodeJS.ProcessEnv = process.env): MawsLiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the MAWS-run live check needs ${name} (e2e/sheet-maws-live.rig.ts's header says what each variable names)`);
    return value;
  };
  // every path the run hands on is absolute from here (Concrete Steps names the checkouts relative to the one run from,
  // and the scratch runs a checkout's sminos with a /tmp project as its working directory)
  const doperpowers = resolve(need('SHEET_LIVE_DOPERPOWERS'));
  const doperpowersOld = resolve(need('SHEET_LIVE_DOPERPOWERS_OLD'));
  for (const [name, dir] of [['SHEET_LIVE_DOPERPOWERS', doperpowers], ['SHEET_LIVE_DOPERPOWERS_OLD', doperpowersOld]] as const) {
    for (const part of ['sminos/bin/sminos', 'sminos/.claude-plugin/plugin.json']) if (!existsSync(join(dir, part))) throw new Error(`${name} has no ${part}: not a doperpowers checkout`);
  }
  const engine = resolve(need('SHEET_LIVE_ENGINE'));
  if (!existsSync(engine)) throw new Error(`SHEET_LIVE_ENGINE names no file: ${engine}`);
  return {
    doperpowers, doperpowersOld, engine, capUsd: capOf(env),
    out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT),
    features: env.SHEET_LIVE_FEATURES ? resolve(env.SHEET_LIVE_FEATURES) : null,
    gateway: env.SHEET_LIVE_GATEWAY ?? 'http://127.0.0.1:8641',
    keep: env.SHEET_LIVE_KEEP === '1',
  };
}

/** The MAWS-run scene's scratch: one root under /tmp holding every directory an engine or the app is given. */
export interface MawsScratch {
  root: string;
  home: string; // the engines' HOME
  config: string; // CLAUDE_CONFIG_DIR, the app's and every engine's, the terminal's too
  sminosHome: string; // SMINOS_HOME, not the default's name
  userData: string; // the app's profile
  engine: string; // the wrapper MAWS_E2E_ENGINE_BIN names
  plugins: { main: string; old: string }; // copies of the two checkouts' sminos plugins under the root
  pluginFile: string; // which plugin the wrapper loads (scene 16 switches it)
  debug: string; // the engines' debug files, one per launch
  gates: string; // the files a scripted wait polls for
  projects: string[]; // the sessions' work folders, each trusted
}

const TMP_ROOT = /^\/(private\/)?tmp\//;

/**
 * Every path refused unless it is under /tmp, and never the invoking user's home or under it (F41): the driver's own
 * guard, run on the scratch before anything launches.
 */
export function refuseOutsideTmp(paths: Record<string, string>): void {
  const home = userInfo().homedir;
  for (const [name, path] of Object.entries(paths)) {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!TMP_ROOT.test(real) || real === home || real.startsWith(`${home}${sep}`)) throw new Error(`the live check refuses ${name} at ${real}: every engine's work folder, HOME, configuration directory and sminos home are under /tmp (F41)`);
  }
}

export const MAWS_PROJECTS = 28; // work folders p01..p28, one per session a scene starts

/**
 * The run's scratch root, by its real path, as C3's `scratchRoot`: made apart from its contents, so its removal
 * (`removeMawsScratch`) is registered before anything is written in it.
 */
export function mawsScratchRoot(): string {
  return realpathSync(mkdtempSync('/tmp/qsm.'));
}

/**
 * MAWS issue 1124: the run's scratch root removed however the run ended, or with `keep` left in place, its env file
 * removed (C3's `removeScratch`, which fails the run naming anything that comes back). The app's cleanup ends what
 * names its profile, and an engine names the root only by its plugin and its debug file and works in a project: an
 * engine still exiting, or anything else of the run still running, writes under the root again after it is removed. So
 * before a removal every process naming a path under the root or working in it is ended (processes.ts's
 * `endProfileProcesses`); a root kept for inspection is left as it is, with whatever works in it. A sweep that fails
 * does not keep the root from being removed: both are tried, and what failed is thrown together.
 */
export async function removeMawsScratch(root: string, keep: boolean): Promise<void> {
  const failed: string[] = [];
  if (!keep) await endProfileProcesses(root).catch((error: unknown) => failed.push(`its processes: ${String(error)}`));
  await removeScratch(root, keep).catch((error: unknown) => failed.push(String(error)));
  if (failed.length > 0) throw new Error(`the scratch root ${root}: ${failed.join('; ')}`);
}

export function writeMawsScratch(cfg: MawsLiveConfig, root: string): MawsScratch {
  const s: MawsScratch = {
    root,
    home: join(root, 'home'),
    config: join(root, 'home', '.claude'),
    sminosHome: join(root, 's'),
    userData: join(root, 'u'),
    engine: join(root, 'bin', 'engine'),
    plugins: { main: join(root, 'plugins', 'sminos'), old: join(root, 'plugins', 'sminos-old') },
    pluginFile: join(root, 'bin', 'plugin'),
    debug: join(root, 'debug'),
    gates: join(root, 'gates'),
    projects: Array.from({ length: MAWS_PROJECTS }, (_, n) => join(root, `p${String(n + 1).padStart(2, '0')}`)),
  };
  for (const dir of [s.config, s.userData, dirname(s.engine), dirname(s.plugins.main), s.debug, s.gates, ...s.projects]) mkdirSync(dir, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  refuseOutsideTmp({ root, home: s.home, config: s.config, sminosHome: s.sminosHome, userData: s.userData, ...Object.fromEntries(s.projects.map((p, n) => [`project ${n + 1}`, p])) });
  // the plugins as copies under the root: every path an engine is given but its own binary is the run's
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowers, 'sminos'), s.plugins.main]);
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowersOld, 'sminos'), s.plugins.old]);
  writeFileSync(s.pluginFile, s.plugins.main);
  for (const [n, project] of s.projects.entries()) {
    writeFileSync(join(project, 'README.md'), `# Harbour timetable ${n + 1}\n\nImports the ferry timetable and prints the week’s sailings.\n`);
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', project]);
    // a sminos project, as C3's scratch has one: its .smns names the project both sminos's log and MAWS's org-project join
    // (the channel's project) take, which an unenrolled machine's checkout has no other way to derive
    execFileSync(join(cfg.doperpowers, 'sminos/bin/sminos'), ['project', 'init', '--name', basename(project)], { cwd: project, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' }, stdio: 'ignore', timeout: 60_000 });
  }
  const features = cfg.features === null ? {} : (JSON.parse(readFileSync(cfg.features, 'utf8')) as Record<string, unknown>);
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(join(s.config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: Object.fromEntries(s.projects.map((p) => [p, trusted])), ...features }));
  // nothing but the sheet's questions waits on the person: the tools the scenes' scripts call run without a prompt
  writeFileSync(join(s.config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash', 'Read', 'Glob', 'Grep', 'LS', 'Agent', 'Task'], defaultMode: 'default' } }));
  writeEngineWrapper(cfg, s);
  return s;
}

/**
 * The engine the app launches (MAWS_E2E_ENGINE_BIN), as e2e/support/headless-browser.ts wraps one: a session's launch
 * (on the stream-json wire) runs the pinned binary with the plugin the pointer file names, function hooks on, the
 * scratch HOME and a debug file of its own (the mod's lines that say whether a ring was filled or dropped), by `exec`, so
 * the engine's parent is still the host (SMNS_MEMBER's check). It refuses a launch whose work folder is not under /tmp.
 * Any other run of the binary (a version probe, a CLI read) is the binary as it is.
 */
function writeEngineWrapper(cfg: MawsLiveConfig, s: MawsScratch): void {
  const q = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  const script = `#!/bin/sh
engine=${q(cfg.engine)}
case " $* " in
  *" --input-format "*) ;;
  *) exec "$engine" "$@" ;;
esac
case "$PWD/" in
  /tmp/*|/private/tmp/*) ;;
  *) echo "the live check's engine refuses a work folder outside /tmp: $PWD" >&2; exit 64 ;;
esac
id=$$
prev=
for arg in "$@"; do
  case "$prev" in --session-id|--resume) id=$arg ;; esac
  prev=$arg
done
export HOME=${q(s.home)} CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 CLAUDE_CODE_MAX_OUTPUT_TOKENS=${LIVE_MAX_OUTPUT_TOKENS}
exec "$engine" --plugin-dir "$(cat ${q(s.pluginFile)})" --debug-file ${q(s.debug)}/"$id-$$.log" "$@"
# The engine this wraps declares --system-prompt-snapshot <on|off>, which MAWS reads from a binary's bytes
# (src/engine-host/binary-info.ts): named here so a prompt recorded under an earlier supplement renders anew, as with
# the binary itself (C7's check of a resumed session).
`;
  writeFileSync(s.engine, script, { mode: 0o755 });
}

/** The mod's lines about rings in the engines' debug files of a session (its engine ids), oldest first by file. */
export function ringLines(s: MawsScratch, engineSessionIds: string | readonly string[]): string[] {
  if (!existsSync(s.debug)) return [];
  const ids = typeof engineSessionIds === 'string' ? [engineSessionIds] : engineSessionIds; // a /clear keeps the process: its file is the first id's
  return readdirSync(s.debug)
    .filter((name) => ids.some((id) => name.startsWith(`${id}-`)))
    .sort((a, b) => statSync(join(s.debug, a)).mtimeMs - statSync(join(s.debug, b)).mtimeMs)
    .flatMap((name) => readFileSync(join(s.debug, name), 'utf8').split('\n').filter((line) => line.includes('sheet: a ring is')))
    .map((line) => line.replace(/^.*?(sheet: a ring is)/, '$1'));
}

// ---- MAWS's journal ---------------------------------------------------------------------------------------------------
export type JournalRow = { seq?: number; direction: string; at?: string; frame: Record<string, unknown> };

/** Every row of a session's journals under the engine host (its launches, oldest file first). */
export function mawsJournal(userData: string, appSessionId: string): JournalRow[] {
  const dir = join(userData, 'engine-host', 'journal', appSessionId);
  if (!existsSync(dir)) return [];
  // one file per launch, named by its launch id (no order): the launches in the order their first rows were written
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => readFileSync(join(dir, file), 'utf8').split('\n').flatMap((line) => {
      try {
        return line.trim() === '' ? [] : [JSON.parse(line) as JournalRow];
      } catch {
        return []; // a line still being written
      }
    }));
  return files.filter((rows) => rows.length > 0).sort((a, b) => Date.parse(a[0]!.at ?? '') - Date.parse(b[0]!.at ?? '')).flat();
}
export const metaRows = (rows: JournalRow[], event: string) => rows.filter((r) => r.direction === 'meta' && r.frame.event === event);
export const spawnRows = (rows: JournalRow[]) => metaRows(rows, 'spawn').map((r) => r.frame as { launchId?: string; args?: string[]; envKeys?: string[]; mawsTools?: unknown; pid?: number });
export const ringRows = (rows: JournalRow[]) => metaRows(rows, 'sheet_ring').map((r) => String(r.frame.messageUuid));
/** The user frames MAWS wrote to the engine, with their text (a string, or the text blocks joined). */
export const outUsers = (rows: JournalRow[]) =>
  rows.filter((r) => r.direction === 'out' && r.frame.type === 'user').map((r) => ({ uuid: String(r.frame.uuid), text: textOf((r.frame.message as { content?: unknown } | undefined)?.content), at: r.at }));
/** The `--settings` JSON of a spawn row's arguments. */
export function settingsOfSpawn(spawn: { args?: string[] }): Record<string, unknown> | null {
  const args = spawn.args ?? [];
  const at = args.indexOf('--settings');
  if (at < 0) return null;
  try {
    return JSON.parse(args[at + 1]!) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ---- the stand-in's requests ------------------------------------------------------------------------------------------
type Message = { role: string; content: unknown };
/** A request's messages. */
export const messagesOf = (body: Record<string, unknown>): Message[] => (Array.isArray(body.messages) ? (body.messages as Message[]) : []);
/** Every text a message carries (a string, its text blocks, and the text of its tool results). */
export function textsOf(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: { type?: string; text?: unknown; content?: unknown }) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : block?.type === 'tool_result' ? textsOf(block.content) : []));
}
/** Every delivery block a request's history holds, each with the index of the message that carries it. */
export function deliveriesIn(body: Record<string, unknown>): (DeliveryBlock & { message: number })[] {
  return messagesOf(body).flatMap((m, message) => textsOf(m.content).flatMap((text) => blocksOf(text).map((block) => ({ ...block, message }))));
}
/** The text of a request's last user message, whole. */
export const lastUserText = (body: Record<string, unknown>): string => {
  const users = messagesOf(body).filter((m) => m.role === 'user');
  return users.length === 0 ? '' : textsOf(users.at(-1)!.content).join('\n');
};

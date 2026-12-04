// sminos's `release` verb, as MAWS calls it (MAWS #974; doperpowers `sminos/types/released/README.md`, sminos 1.81.0;
// docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 and DL-19). `sminos release <engine session id>`
// marks a lane B session MAWS is about to stop to save memory, so that what is said to it while it is stopped is held for
// MAWS to run it again; `sminos release <id> --end` ends that when the person archives or deletes the session.
//
// The command is found as the sheet's door finds it (locate.ts `locateCommand`: MAWS_SMINOS_CLI, else the user-scope
// plugin's `bin/sminos`), and run with `execFile`, never a shell, under the login shell's environment with SMINOS_HOME set
// to the home MAWS's readers read (lane-a/discovery.ts `sminosHome`). sminos refuses `release` inside a Claude session,
// which it tells by CLAUDE_CODE_SESSION_ID, so that variable is never passed on: a host started from a terminal inside
// a session would otherwise be refused every time.
//
// What an answer means (the README's table): exit 0, done; exit 4, no record here (or lane A, or a thread already ended),
// so nothing of sminos addresses it and there is nothing to keep; exit 1, refused or (for `--end`) not settled just now;
// any other exit, a timeout or a command that did not start (an older sminos with no `release` verb exits 2) is no answer.
import { runSminos, type SminosCli, type SminosRun } from './door';
import { locateCommand } from './locate';
import { sminosHome } from '../lane-a/discovery';

export const RELEASE_CALL_MS = 10_000; // a Python start and one record write; past this the call is no answer

type Env = Record<string, string | undefined>;

/** The command to call `release` with, or null where none is found (nothing installed for the user, nothing named). */
export async function locateReleaseCli(deps: { env: Env; shell: Record<string, string>; configHome: string; underTest?: boolean }): Promise<Pick<SminosCli, 'path' | 'env'> | null> {
  const found = await locateCommand({ env: deps.env, shell: deps.shell, configHome: deps.configHome, ...(deps.underTest !== undefined && { underTest: deps.underTest }) });
  if ('reason' in found) return null;
  const env: Record<string, string> = { ...deps.shell, SMINOS_HOME: sminosHome(deps.env, deps.shell, deps.underTest === undefined ? {} : { underTest: deps.underTest }) };
  delete env.CLAUDE_CODE_SESSION_ID;
  return { path: found.path, env };
}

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

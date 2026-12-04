// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 and DL-19): before the idle release
// stops a session's engine, sminos is told, so a message said to the session while it is stopped is held for MAWS to run
// it again rather than recorded to nobody (doperpowers `sminos/types/released/`). The answer gates the stop:
//
// - the session loaded no sminos plugin: it stops, and nothing is asked. Which plugins it loaded is the engine's own
//   word, the plugin list of its `system/init` (and of each reload since), as `EngineSession.sminosRoots()` reads it: a
//   session with no sminos in it has no sminos inbox for a message to reach. The engine sends its init with its first
//   turn, so a launch that has had none (a keystroke's resume never sent) has not said: sminos is asked where a command
//   is found, and with none found it stops, as nothing of sminos is installed for the person to hold for it (a sminos
//   only a project installed is the one case it misses);
// - `sminos release <engine session id>` exits 0 (marked) or 4 (sminos holds no record of it): it stops;
// - anything else keeps it running: exit 1, an older sminos with no `release` verb, no answer in time, a command that
//   does not start, no command found for a session that loaded sminos, or no engine session id to name. A stopped
//   session sminos cannot hold for is the failure the owner ruled out; the row's clock starts again and the release is
//   asked once more an idle time later.
//
// The budget's release (budget.ts) is not gated: it is the memory bound, and M14 leaves it as it was.
import type { SminosCli } from '../services/sheet/door';
import { callRelease, type ReleaseAnswer } from '../services/sheet/release';

export interface ReleaseTarget {
  appSessionId: string;
  engineSessionId: string | null;
  sminosRoots: readonly string[] | null; // null: the engine has not said which plugins it loaded
}

type Cli = Pick<SminosCli, 'path' | 'env'>;

export interface ReleaseGateDeps {
  locate(): Promise<Cli | null>; // located afresh at each call: a plugin update moves the command
  call?(cli: Cli, session: string, end: boolean): Promise<ReleaseAnswer>;
  log(line: string): void;
}

/** Whether the engine of `target` may stop now (true), or stays running (false). Never rejects. */
export function releaseGate(deps: ReleaseGateDeps): (target: ReleaseTarget) => Promise<boolean> {
  const call = deps.call ?? ((cli: Cli, session: string, end: boolean) => callRelease(cli, session, end));
  return async (target) => {
    if (target.sminosRoots !== null && target.sminosRoots.length === 0) return true;
    const kept = (why: string) => {
      deps.log(`idle release of ${target.appSessionId}: kept running: ${why}`);
      return false;
    };
    const cli = await deps.locate().catch(() => null);
    if (cli === null && target.sminosRoots === null) return true; // it has not said, and no sminos is installed for the person
    if (cli === null) return kept('it loaded sminos, and no sminos command is found to hold its messages');
    if (target.engineSessionId === null) return kept('it has no engine session id to tell sminos');
    const answer = await call(cli, target.engineSessionId, false).catch((): ReleaseAnswer => 'none');
    if (answer === 'done' || answer === 'unknown') return true;
    return kept(answer === 'refused' ? 'sminos refused `release` (exit 1)' : 'sminos gave no answer to `release` (an older sminos, a timeout or a command that did not start)');
  };
}

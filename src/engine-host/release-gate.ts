// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, DL-19 and DL-57): before MAWS stops
// a session's engine to save memory, sminos is told, `sminos release <engine session id>`, so a message said to the
// session while it is stopped is held for MAWS to run it again rather than recorded to nobody (doperpowers
// `sminos/types/released/`). The ask answers whether the engine may stop, and whether sminos marked it:
//
// - a command is found (../services/sheet/release.ts `locateReleaseCli`, wherever the engine could have loaded sminos
//   from): it is asked, whatever the engine's plugin list says, since that list describes this launch and not whether
//   sminos holds a record for the session. Exit 0 (marked) or 4 (sminos holds no record of it) lets it stop; anything
//   else keeps it running: exit 1 (a lane A session among them, which sminos would wake itself outside MAWS, #1099), an
//   older sminos with no `release` verb, no answer in time, a command that does not start, or no engine session id to
//   name;
// - no command is found: a session that loaded sminos (its `system/init` plugin list, and each reload's, as
//   `EngineSession.sminosRoots()` reads it) stays running, since nothing could hold its messages; one that loaded none,
//   or has not said (the engine sends its init with its first turn), stops: nothing of sminos is installed anywhere it
//   could have loaded it from (the verdict says no command answered: the idle release keeps an adopted engine whose
//   home its launch does not name running on it, MAWS #1131);
// - sminos could not be looked for (the locator failed): it stays running.
//
// The idle release first reads what sminos holds (`$SMINOS_HOME/released/held.json`, in the home the command runs under):
// a session it still lists a message for was started for that message and has not been given it yet, so it stays running,
// `release` not called and its mark as it was. Stopped there, it would be started for the same message again, and the
// held reader starts one only so often (../services/sessions/held-reader.ts): the message would then wait for something
// else to run the session. Nothing is read where the engine said it loaded no sminos, which could never be given the
// message; a listing that is absent or cannot be read keeps nothing.
//
// A stopped session sminos cannot hold for is the failure the owner ruled out, so the idle release keeps the row and
// asks once more an idle time later (process-table.ts `idleDue`). The memory budget's stop does not read the listing: it
// asks for the mark alone and stops whatever the answer, its bound being hard (process-table.ts `budgetDue`). It picks
// the least recently used candidate and a start counts as use (budget.ts), so a session just started goes after the rest.
import { readHeld } from '../services/sheet/held';
import type { SminosCli } from '../services/sheet/door';
import { callRelease, type ReleaseAnswer } from '../services/sheet/release';

export interface ReleaseTarget {
  appSessionId: string;
  engineSessionId: string | null;
  sminosRoots: readonly string[] | null; // null: the engine has not said which plugins it loaded
  cwd: string | null; // the session's directory: where a project's sminos would be installed
  home: string | null; // the sminos home its engine registered in (EngineSession.sminosHome); null: MAWS's rule gives it
}

/** Whether the engine may stop now, whether sminos marked the session (exit 0), and whether a command answered. */
export interface ReleaseVerdict {
  stop: boolean;
  marked: boolean;
  // MAWS #1131: a sminos command answered `release` (exit 0, 1 or 4); false where none was found, none answered, or none
  // was asked. A stop with no answer (no command found) is proof of nothing for an adopted engine whose home was not named
  answered: boolean;
  why: string | null; // what kept it from a mark, for the caller's log
  awaiting?: true; // the idle release's: sminos lists a message for it, so `release` was not called
}

/** Which release asks: the idle one keeps a session that sminos lists a message for, the budget's does not look. */
export type ReleaseCause = 'idle' | 'budget';

type Cli = Pick<SminosCli, 'path' | 'env'>;

export interface ReleaseGateDeps {
  locate(target: ReleaseTarget): Promise<Cli | null>; // located afresh at each call: a plugin update moves the command
  call?(cli: Cli, session: string, end: boolean): Promise<ReleaseAnswer>;
}

/** The ask; never rejects. */
export function releaseGate(deps: ReleaseGateDeps): (target: ReleaseTarget, cause: ReleaseCause) => Promise<ReleaseVerdict> {
  const call = deps.call ?? ((cli: Cli, session: string, end: boolean) => callRelease(cli, session, end));
  return async (target, cause) => {
    const kept = (why: string, answered = false): ReleaseVerdict => ({ stop: false, marked: false, answered, why });
    let cli: Cli | null;
    try {
      cli = await deps.locate(target);
    } catch (error) {
      return kept(`sminos could not be looked for (${error instanceof Error ? error.message : String(error)})`);
    }
    if (cli === null) {
      if (target.sminosRoots !== null && target.sminosRoots.length > 0) return kept('it loaded sminos, and no sminos command is found to hold its messages');
      return { stop: true, marked: false, answered: false, why: null }; // no sminos anywhere it could have loaded one from: nothing to hold for
    }
    if (target.engineSessionId === null) return kept('it has no engine session id to tell sminos');
    if (cause === 'idle' && target.sminosRoots?.length !== 0 && cli.env.SMINOS_HOME) {
      const listed = await readHeld(cli.env.SMINOS_HOME).catch(() => null);
      const waiting = (listed ?? []).filter((entry) => entry.session === target.engineSessionId).length;
      if (waiting > 0) return { ...kept(`sminos still holds ${waiting} message${waiting === 1 ? '' : 's'} for it`), awaiting: true };
    }
    const answer = await call(cli, target.engineSessionId, false).catch((): ReleaseAnswer => 'none');
    if (answer === 'done') return { stop: true, marked: true, answered: true, why: null };
    if (answer === 'unknown') return { stop: true, marked: false, answered: true, why: null };
    if (answer === 'refused') return kept('sminos refused `release` (exit 1)', true);
    return kept('sminos gave no answer to `release` (an older sminos, a timeout or a command that did not start)');
  };
}

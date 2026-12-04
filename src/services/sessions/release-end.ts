// MAWS #974 (doperpowers `sminos/types/released/README.md`): when the person archives or deletes a session, MAWS ends
// sminos's release of it, `sminos release <engine session id> --end`: what sminos held for it is settled, recorded, and
// the session retires as it would have with no release. On a session with no mark it changes nothing (exit 0), and on
// one sminos holds no record of it exits 4: both are done. Exit 1 means sminos could not settle just now (its delivery
// lock busy) and kept the mark, so it is called again on RELEASE_END_RETRY_MS; so is a call with no answer. After the
// ladder it is given up, logged: sminos's daemon ends a release itself after 30 days. One call at a time, in the order
// asked; the queue lives with the spine, and a release left unended by a spine that unloads falls to the same backstop.
import type { SminosCli } from '../sheet/door';
import { callRelease, type ReleaseAnswer } from '../sheet/release';

export const RELEASE_END_RETRY_MS = [5_000, 30_000, 120_000, 600_000] as const;

type Cli = Pick<SminosCli, 'path' | 'env'>;

export interface ReleaseEnderDeps {
  locate(): Promise<Cli | null>;
  call?(cli: Cli, session: string, end: boolean): Promise<ReleaseAnswer>;
  after?(ms: number, run: () => void): () => void;
  log(line: string): void;
}

export interface ReleaseEnder {
  end(engineSessionId: string): void;
  stop(): void;
  idle(): Promise<void>; // the tests' wait: nothing queued or running
}

const realAfter = (ms: number, run: () => void): (() => void) => {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return () => clearTimeout(timer);
};

export function startReleaseEnder(deps: ReleaseEnderDeps): ReleaseEnder {
  const call = deps.call ?? ((cli: Cli, session: string, end: boolean) => callRelease(cli, session, end));
  const after = deps.after ?? realAfter;
  const queue: string[] = [];
  const tries = new Map<string, number>(); // the failed calls of a session still to be ended
  const waiting = new Map<string, () => void>(); // a session's retry, armed
  let running: Promise<void> | null = null;
  let current: string | null = null; // the session whose call runs now
  let stopped = false;

  function end(session: string): void {
    if (stopped || queue.includes(session) || current === session) return;
    waiting.get(session)?.();
    waiting.delete(session);
    queue.push(session);
    running ??= drain().finally(() => (running = null));
  }

  async function drain(): Promise<void> {
    for (let session = queue.shift(); session !== undefined && !stopped; session = queue.shift()) {
      current = session;
      await once(session);
      current = null;
    }
  }

  async function once(session: string): Promise<void> {
    const cli = await deps.locate().catch(() => null);
    if (cli === null || stopped) return; // no sminos here: nothing to end
    const answer = await call(cli, session, true).catch((): ReleaseAnswer => 'none');
    if (stopped) return;
    if (answer === 'done' || answer === 'unknown') {
      tries.delete(session);
      return;
    }
    const failed = tries.get(session) ?? 0;
    const why = answer === 'refused' ? 'sminos could not settle it just now (exit 1)' : 'sminos gave no answer';
    if (failed >= RELEASE_END_RETRY_MS.length) {
      tries.delete(session);
      deps.log(`[release end] ${session}: not ended (${why}); given up, sminos ends it after 30 days`);
      return;
    }
    tries.set(session, failed + 1);
    const ms = RELEASE_END_RETRY_MS[failed]!;
    deps.log(`[release end] ${session}: not ended (${why}); asked again in ${ms / 1000} s`);
    waiting.set(session, after(ms, () => {
      waiting.delete(session);
      end(session);
    }));
  }

  return {
    end: (session) => {
      tries.delete(session); // asked afresh: a new archive or delete begins the ladder again
      end(session);
    },
    stop() {
      stopped = true;
      queue.length = 0;
      for (const cancel of waiting.values()) cancel();
      waiting.clear();
    },
    async idle() {
      while (running !== null) await running;
    },
  };
}

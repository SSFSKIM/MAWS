// MAWS #974 (doperpowers `sminos/types/released/README.md`): when the person archives or deletes a session, MAWS ends
// sminos's release of it, `sminos release <engine session id> --end`: what sminos held for it is settled, recorded, and
// the session retires as it would have with no release. On a session with no mark it changes nothing (exit 0), and on
// one sminos holds no record of it exits 4: both are done. Exit 1 means sminos could not settle just now (its delivery
// lock busy) and kept the mark, so it is called again on RELEASE_END_RETRY_MS; so is a call with no answer, and a failure
// to look for sminos. After the ladder it is given up, logged: sminos's daemon ends a release itself after 30 days. One
// call at a time, in the order asked.
//
// What is still to be ended, with the rung its ladder reached, is kept (`kept`: the spine's file, spine-root.ts), so a
// spine that unloads mid-ladder leaves it to the next load, which asks at once and goes on from that rung; nothing holds
// the spine loaded for a ladder of minutes. The engine host keeps one too, unkept, for the end an archive owes a mark
// sminos was still making (process-table.ts `retired`).
import type { SminosCli } from '../sheet/door';
import { callRelease, type ReleaseAnswer } from '../sheet/release';

export const RELEASE_END_RETRY_MS = [5_000, 30_000, 120_000, 600_000] as const;

type Cli = Pick<SminosCli, 'path' | 'env'>;

/** A session whose release is to be ended: its engine session id, and its directory (where its sminos may be installed). */
export interface EndTarget {
  session: string;
  cwd: string | null;
  roots?: readonly string[] | null; // the plugin roots its engine loaded sminos from, where known
  home?: string | null; // the sminos home its engine registered in, where known (the engine host's); else MAWS's rule
}

/** What is kept of an end still owed: its target, and the failed calls so far. */
export interface KeptEnd {
  session: string;
  cwd: string | null;
  tries: number;
}

export interface ReleaseEnderDeps {
  locate(target: EndTarget): Promise<Cli | null>;
  call?(cli: Cli, session: string, end: boolean): Promise<ReleaseAnswer>;
  kept?: { read(): Promise<KeptEnd[]>; write(ends: KeptEnd[]): Promise<void> };
  after?(ms: number, run: () => void): () => void;
  log(line: string): void;
}

export interface ReleaseEnder {
  end(target: EndTarget): void;
  stop(): void;
  idle(): Promise<void>; // the tests' wait: nothing queued, running or being kept
}

const realAfter = (ms: number, run: () => void): (() => void) => {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return () => clearTimeout(timer);
};

export function startReleaseEnder(deps: ReleaseEnderDeps): ReleaseEnder {
  const call = deps.call ?? ((cli: Cli, session: string, end: boolean) => callRelease(cli, session, end));
  const after = deps.after ?? realAfter;
  const owed = new Map<string, { target: EndTarget; tries: number }>(); // every end not yet done or given up, in order
  const queue: string[] = [];
  const waiting = new Map<string, () => void>(); // a session's retry, armed
  let running: Promise<void> | null = null;
  let current: string | null = null; // the session whose call runs now
  let writing: Promise<void> = Promise.resolve();
  let stopped = false;

  // the owed ends, written after every change, one write after another
  function keep(): void {
    if (deps.kept === undefined) return;
    const ends = [...owed.values()].map(({ target, tries }) => ({ session: target.session, cwd: target.cwd, tries }));
    const write = deps.kept.write.bind(deps.kept);
    writing = writing.then(() => write(ends)).catch((error: unknown) => deps.log(`[release end] what is still to be ended was not kept: ${error instanceof Error ? error.message : String(error)}`));
  }

  function enqueue(session: string): void {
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
    const entry = owed.get(session);
    if (entry === undefined) return;
    let answer: ReleaseAnswer | 'nothing';
    try {
      const cli = await deps.locate(entry.target);
      // stopped while sminos was looked for (the spine unloading): the next load's ender replays it from what is kept, and
      // this one starts nothing (the L4 panel's scalpel-2#9)
      if (stopped) return;
      answer = cli === null ? 'nothing' : await call(cli, session, true).catch((): ReleaseAnswer => 'none');
    } catch {
      answer = 'none'; // sminos could not be looked for: asked again
    }
    if (stopped) return;
    if (answer === 'done' || answer === 'unknown' || answer === 'nothing') {
      owed.delete(session);
      return keep();
    }
    const why = answer === 'refused' ? 'sminos could not settle it just now (exit 1)' : 'sminos gave no answer';
    if (entry.tries >= RELEASE_END_RETRY_MS.length) {
      owed.delete(session);
      keep();
      return deps.log(`[release end] ${session}: not ended (${why}); given up, sminos ends it after 30 days`);
    }
    const ms = RELEASE_END_RETRY_MS[entry.tries]!;
    entry.tries += 1;
    keep();
    deps.log(`[release end] ${session}: not ended (${why}); asked again in ${ms / 1000} s`);
    waiting.set(session, after(ms, () => {
      waiting.delete(session);
      enqueue(session);
    }));
  }

  // what an earlier load left owed: asked at once, each from the rung it reached
  let loading: Promise<void> | null = (deps.kept?.read() ?? Promise.resolve([]))
    .then((ends) => {
      for (const { session, cwd, tries } of ends) {
        if (stopped || owed.has(session)) continue;
        owed.set(session, { target: { session, cwd }, tries });
        enqueue(session);
      }
    })
    .catch((error: unknown) => deps.log(`[release end] what was still to be ended could not be read: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => (loading = null));

  return {
    end: (target) => {
      if (stopped) return;
      owed.set(target.session, { target, tries: 0 }); // asked afresh: a new archive or delete begins the ladder again
      keep();
      enqueue(target.session);
    },
    stop() {
      stopped = true;
      queue.length = 0;
      for (const cancel of waiting.values()) cancel();
      waiting.clear();
    },
    async idle() {
      for (;;) {
        const now = loading ?? running;
        if (now === null) break;
        await now;
      }
      await writing;
    },
  };
}

/** The kept ends in a file's parsed JSON: an entry of another shape is dropped, a file of another shape is nothing kept. */
export function keptEnds(value: unknown): KeptEnd[] {
  if (!Array.isArray(value)) return [];
  return value.filter((e): e is KeptEnd => typeof e === 'object' && e !== null && typeof (e as KeptEnd).session === 'string' && ((e as KeptEnd).cwd === null || typeof (e as KeptEnd).cwd === 'string') && Number.isInteger((e as KeptEnd).tries) && (e as KeptEnd).tries >= 0);
}

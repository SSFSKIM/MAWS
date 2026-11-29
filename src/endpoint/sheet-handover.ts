// How a feed hands a sheet over (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P6): §P4's rule for a message that can wait. A feed holds one standing check for its member (sheet-standing.ts),
// prepared at its opening and again whenever its step answers `moved`. An output is worked out with the step called for
// every session it names, and what it holds of a sheet goes only where the step admits it then. Every message of it
// that names a sheet then carries, as its `stands`, the step called again for each of those sessions: the stream window
// asks it in the step it takes the message, whenever that is (at once, when credit comes, when the window has room), so
// what is judged at the take is the binding, the kind and the rank as they are then, never what was read before the
// wait. A predicate false at the take ends the stream `behind` (`Subscription.next`), and the device opens the feed
// again. The `sheet` feed (sheet-feed.ts) and the `attention` feed's sheet items (attention-feed.ts) are both handed
// over so.
//
// An output that cannot be judged now because the bindings cannot be read, for a session the device was given nothing
// of, ends nothing and sends nothing (N23: an outage shows a subscriber nothing about sheets it does not hold); it is
// worked out again with the next output, at the next change of access, and on the subscriptions' re-check backoff
// (`Deferral`).
import { questionOfItem } from '@shared/attention/sheet-item';
import { prepareSheetStanding, type SheetStanding, type SheetStandingContext, type SheetVerdict } from './sheet-standing';
import { RECHECK_RETRY_MS } from './subscriptions';
import { SheetUnavailable } from './targets';
import type { SessionRanks } from './authorize';

/** The engine session an attention item stands for when it is a sheet's (`sheet:<session>:<question>`); null for any other. */
export function sheetSessionOf(item: unknown): string | null {
  const id = typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id : null;
  return id === null ? null : (questionOfItem(id)?.session ?? null);
}

/** Whether a verdict lets a message of the sheet go: `view` held, and (a path that admits one kind) the kind it admits. */
export type Admits = (verdict: SheetVerdict) => boolean;
/** Any session the member views. */
export const VIEWED: Admits = (verdict) => verdict.is === 'holds';
/** A MAWS-run session the member views (§P7's first column: a channel where not both sides listed `rl2.sheet`). */
export const VIEWED_RUN: Admits = (verdict) => verdict.is === 'holds' && verdict.lane === 'B';

/**
 * The predicate a queued message that names `sessions` carries: the feed's step as it is at the take (`step()`, null
 * while it is prepared again) called for each of them, every one admitted.
 */
export function standsAtTake(step: () => SheetStanding | null, sessions: readonly string[], admits: Admits): () => boolean {
  return () => {
    const standing = step();
    return standing !== null && sessions.every((session) => admits(standing(session, 'view')));
  };
}

/**
 * The standing check over ranks the feed already read (one read, so the feed's own cut and the sheet's judge the same
 * ranks): `sheet.session` asked with no session, which loads a cold spine. A spine that cannot answer gives a step that
 * answers `unavailable` while those ranks stand (`moved` once they do not), so a feed whose outputs hold no sheet goes
 * on as before and what it holds of one is judged as an outage.
 */
export async function prepareOver(ranks: SessionRanks, member: string, ctx: Omit<SheetStandingContext, 'ranks'>, log: (line: string) => void): Promise<SheetStanding> {
  try {
    return await prepareSheetStanding(member, { ...ctx, ranks: () => Promise.resolve(ranks) });
  } catch (error) {
    if (!(error instanceof SheetUnavailable)) throw error;
    log(`endpoint: a feed's sheet standing could not be prepared: ${error.message}`);
    return () => (ranks.current() ? { is: 'unavailable' } : { is: 'moved' });
  }
}

/** A feed's deferred work, worked out again on the subscriptions' re-check backoff, its last delay kept while it lasts. */
export class Deferral {
  readonly #delays: readonly number[];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #attempt = 0;

  constructor(delays: readonly number[] = RECHECK_RETRY_MS) {
    this.#delays = delays.length === 0 ? RECHECK_RETRY_MS : delays;
  }

  /** Something is deferred: `run` once after the next delay (one timer at a time). */
  defer(run: () => void): void {
    if (this.#timer !== null) return;
    const delay = this.#delays[Math.min(this.#attempt, this.#delays.length - 1)];
    this.#attempt += 1;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      run();
    }, delay);
    this.#timer.unref?.();
  }

  /** Nothing is deferred any more: the backoff starts again from its first delay. */
  clear(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#attempt = 0;
  }
}

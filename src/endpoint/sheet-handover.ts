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
// (`Deferral`), through one entry point per feed. While the bindings cannot be read that entry point asks
// `sheet.session` again, which is what loads a cold spine (the bindings' own read loads nothing: src/mawsd/sheet-seam.ts),
// so an outage that a load ends (a refusal, a yield) is ended by the retry itself and not by some other request.
import { questionOfItem } from '@shared/attention/sheet-item';
import { isSheetSession } from '@shared/sheet/model';
import { prepareSheetStanding, standingOver, type SheetFloor, type SheetStanding, type SheetStandingContext, type SheetVerdict } from './sheet-standing';
import { RECHECK_RETRY_MS } from './subscriptions';
import { SheetUnavailable } from './targets';
import type { SessionRanks } from './authorize';

/** The engine session an attention item stands for when it is a sheet's (`sheet:<session>:<question>`); null for any other. */
export function sheetSessionOf(item: unknown): string | null {
  const id = typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id : null;
  return id === null ? null : (questionOfItem(id)?.session ?? null);
}

/**
 * Where an app session stands in an attention answer (the snapshot, `attention.list`, and which of several due changes
 * goes first): the earliest `createdAt` among the items of it the caller is sent ('' where none carries one), ties by
 * the app session's id. Never the machine's own order, the order it first heard of each session, which an item the
 * caller cannot view can set; and never an item the caller is not sent (the branch review's second round, N23).
 */
export function firstAsked(items: readonly unknown[]): string {
  let first: string | null = null;
  for (const item of items) {
    const at = typeof item === 'object' && item !== null ? (item as { createdAt?: unknown }).createdAt : undefined;
    if (typeof at === 'string' && (first === null || at < first)) first = at;
  }
  return first ?? '';
}
/** Two app sessions in that order: `key` as `firstAsked` gives it, then `id`. */
export const inAskedOrder = (a: { key: string; id: string }, b: { key: string; id: string }): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The question sheet's C8 (M4, the dispatcher's ruling; its fix round): anything of a sheet as a caller is told it, each
 * successor it names (a summary's `movedTo`, an outcome's `notDelivered.successor`) only where the caller views that
 * session's sheet now, judged by the step as any read is. Elsewhere a summary says `moved`, naming nobody, and an
 * outcome keeps its disposition without the id. `sheet.list`, the `sheet` feed, the sheet's reads and a put's outcome
 * are told so.
 */
export function successorsAsSeen<T>(step: SheetStanding, value: T, floor: SheetFloor = 'view'): T {
  const seen = new Map<string, boolean>();
  const admitted = (session: string): boolean => {
    let held = seen.get(session);
    if (held === undefined) seen.set(session, (held = step(session, floor).is === 'holds'));
    return held;
  };
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== 'object' || node === null) return node;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(node)) {
      if (key === 'movedTo' && typeof field === 'string' && !admitted(field)) out.moved = true;
      else if (key === 'successor' && typeof field === 'string' && 'at' in node && !admitted(field)) continue; // a `notDelivered`'s
      else out[key] = walk(field);
    }
    return out;
  };
  return walk(value) as T;
}

/**
 * The fields of a door's result that hold an inbox key, never a session id: a line's `key`, a retraction's `target`, a
 * batch's id, and the retraction that took back a line before it arrived (`by`, of an `unseen` verdict). A surface mints
 * keys, and the key grammar admits one shaped like a session id (a bare UUID).
 */
const KEY_FIELDS: ReadonlySet<string> = new Set(['key', 'target', 'batch', 'by']);

/**
 * The question sheet's C8 (M4's fix round 2): a sheet act's outcome as its caller is told it: every successor as
 * `successorsAsSeen` lets it, and no other session id the caller does not view (a door's result is a loose object, and
 * may name a keeper or a pair): that field left out. `floor`: the caller's own on a sheet (the branch review: the
 * phone's is ownership, `classFloor`), so a session's id shows only where the caller's standing admits its sheet. The C6
 * recomposition (A-F3): a field that holds an inbox key (`KEY_FIELDS`) is kept whatever it looks like.
 */
export function outcomeAsSeen<T>(step: SheetStanding, outcome: T, floor: SheetFloor = 'view'): T {
  const viewed = new Map<string, boolean>();
  const admitted = (session: string): boolean => {
    let held = viewed.get(session);
    if (held === undefined) viewed.set(session, (held = step(session, floor).is === 'holds'));
    return held;
  };
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== 'object' || node === null) return node;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(node)) if (KEY_FIELDS.has(key) || !(typeof field === 'string' && isSheetSession(field) && !admitted(field))) out[key] = walk(field);
    return out;
  };
  return walk(successorsAsSeen(step, outcome, floor)) as T;
}

/** Whether a verdict lets a message of the sheet go: `view` held, and (a path that admits one kind) the kind it admits. */
export type Admits = (verdict: SheetVerdict) => boolean;
/**
 * The C6 recomposition (A-F2): whether a sheet item goes. The step must admit it, and the keeper the step judged must be
 * the item's own session (`sessionId`, the keeper when the item was made). At a keeper change the endpoint hears the
 * record's new keeper before the attention service moves the item to the new keeper's app session, so an item that
 * still names the earlier keeper waits for that move. The moved item is then sent on its own, under its new group.
 */
export function admitsItem(admits: Admits, verdict: SheetVerdict, item: unknown): boolean {
  const named = typeof item === 'object' && item !== null ? (item as { sessionId?: unknown }).sessionId : undefined;
  return admits(verdict) && verdict.is === 'holds' && verdict.keeper === named;
}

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
 * The standing check over ranks a path already read for its own cut (one read, so the two judge the same ranks):
 * `sheet.session` asked with no session (N4), which loads a cold spine. A spine that cannot answer it is logged and the
 * step is made all the same, since it reads the bindings' readiness itself at every call: while they cannot be read it
 * answers `unavailable`, and once they can it judges, so what an output holds of a sheet waits out an outage and the
 * rest of it goes as before.
 */
export async function prepareOver(ranks: SessionRanks, member: string, ctx: Omit<SheetStandingContext, 'ranks'>, log: (line: string) => void): Promise<SheetStanding> {
  try {
    return await prepareSheetStanding(member, { ...ctx, ranks: () => Promise.resolve(ranks) });
  } catch (error) {
    if (!(error instanceof SheetUnavailable)) throw error;
    log(`endpoint: a sheet standing check was prepared over a spine that could not answer: ${error.message}`);
    return standingOver(ranks, ctx);
  }
}

/**
 * A feed's deferred work: its one retry entry point (`run`, given once), called on the subscriptions' re-check backoff,
 * its last delay kept while something stays deferred. One entry point, so a retry armed for one reason (a session to cut
 * again) is never the reason another (a check to prepare again) is dropped: what to do is decided when it runs.
 */
export class Deferral {
  readonly #run: () => void;
  readonly #delays: readonly number[];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #attempt = 0;

  constructor(run: () => void, delays: readonly number[] = RECHECK_RETRY_MS) {
    this.#run = run;
    this.#delays = delays.length === 0 ? RECHECK_RETRY_MS : delays;
  }

  /** Something is deferred: the entry point runs once after the next delay (one timer at a time). */
  defer(): void {
    if (this.#timer !== null) return;
    const delay = this.#delays[Math.min(this.#attempt, this.#delays.length - 1)];
    this.#attempt += 1;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#run();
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

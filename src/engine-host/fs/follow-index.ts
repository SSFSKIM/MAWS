// A follow's index path (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §2 to §6): the transcript
// index one follow records its deliveries into, the reads it answers through (index-pages.ts), and its share of the
// service's page cache. `Follow` (follow.ts) owns one while its index stands; an index that throws is let go there
// (IX-18), and whatever this module throws reaches it.
import type { SessionEvent } from '@shared/graph/events';
import { historyWindowStart, utf8Length, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { count } from '@shared/perf/counters';
import type { ChainFollower, DeliveryOrigin, FileReader } from './chain-follower';
import { SEAM, type HistoryPage, type HistoryRequest } from './history-answer';
import { IndexPages, NOT_READY, type AnswerReading, type IndexSource, type NotReady, type ReadStats } from './index-pages';
import type { PageCache } from './page-cache';
import type { IndexReport, TranscriptIndex } from './transcript-index';

/** What a follow's index path reads of its follow. */
export interface IndexedFollow {
  place?: MessageUuid; // X9: one row already requested as a cold backfill starts
  follower(): ChainFollower;
  readonly reader: FileReader;
  readonly budget: WindowBudget;
  readonly sessionId: SessionId;
  stopped(): boolean;
  backfilled(): boolean;
  invalidated(epoch: number): void; // a page's rows failed B-8 with the epoch unmoved: a reload is owed for that reading
}

/**
 * IX-30: the bytes the first windows' pins hold together, shared by every follow of a service and kept outside the page
 * cache's cap. A pin is charged by `jsonFloor`, the same bound on each event's JSON it rolls by (IX-30 as amended), so
 * the budget counts what the pins hold and one pin holds at most the hard budget and the event that crosses it: a size,
 * not a heap bound. Past the budget a first read pins nothing (`take` refuses), and its window is read from its rows
 * when placed.
 * The probe carries the bytes held now (the engine host's `pinned` line field), their peak (`fs.index.pin.peak`, counted
 * by each rise, so its count is the peak since the probe was armed) and the first reads refused (`fs.index.pin.refused`).
 */
export class PinBudget {
  private held = 0;
  private top = 0;

  constructor(readonly capBytes: number) {}

  /** `bytes` more held, unless that passes the budget. */
  take(bytes: number): boolean {
    if (this.held + bytes > this.capBytes) return false;
    this.held += bytes;
    if (this.held > this.top) {
      count('fs.index.pin.peak', this.held - this.top);
      this.top = this.held;
    }
    return true;
  }

  give(bytes: number): void {
    this.held -= bytes;
  }

  get bytes(): number {
    return this.held;
  }

  get peak(): number {
    return this.top;
  }
}

// §5's pin (Stage 2): the events a follow that sends them delivers during its first read, the newest of them, kept until
// its first `following`, so its first window is placed and sent then with no read and before that `following` (B-13,
// K-19). Rolling: an event goes once the events after it are past the hard budget by `jsonFloor`, a bound no larger than
// their JSON, so what is kept always holds the window and every event placement sizes to find its start (a window is
// within the hard budget, and placement sizes no event past the one that crosses it). Each slot is let go as it rolls out.
interface Pin {
  events: Array<SessionEvent | undefined>;
  floors: number[];
  start: number; // the position of `events[0]`
  head: number; // the first kept (`events` before it are let go)
  floor: number; // the kept events' floors: what the pin holds of the budget
}

// A window's event the pin does not hold (`firstWindow`)
const UNPINNED = Symbol('unpinned');

export class FollowIndex {
  private pages: IndexPages | null = null;
  private readonly cacheId: number;
  private pin: Pin | null;
  private readonly pins: boolean;
  // the newest window entering the cache at the first read's end (§5), with the cut and epoch it was placed at; the same
  // newest window asked meanwhile waits for it (`same`)
  private priming: Promise<unknown> | null = null;
  private primedAt: { count: number; epoch: number } | null = null;
  private primingOverdue: Promise<unknown> | null = null; // that priming, once one read's wait for it ran out
  private held: { revision: number; follower: number; report: IndexReport } | null = null; // `report`'s, while it stands
  dormantEnd = 0; // the occurrence count when it went dormant: positions below it are final (K-7)

  constructor(
    private readonly follow: IndexedFollow,
    readonly index: TranscriptIndex,
    private readonly cache: PageCache | null,
    pins: boolean, // a follow that sends events, or a tail-first read's: its first window is pinned (§5)
    private readonly budget: PinBudget = new PinBudget(Infinity),
  ) {
    this.cacheId = cache?.newFollow() ?? 0;
    this.pins = pins;
    this.pin = pins ? { events: [], floors: [], start: 0, head: 0, floor: 0 } : null;
  }

  /** One delivered event into the index, and into the pin or the cache (§5). */
  record(event: SessionEvent, origin: DeliveryOrigin | null): void {
    const index = this.index;
    index.add(event, origin);
    const p = index.occurrences - 1;
    if (!this.follow.backfilled()) {
      if (this.pin !== null) this.pinned(this.pin, p, event);
      // A far window has no pin. Cache just the requested row as it passes: a giant
      // prompt should not be read, parsed and mapped twice before its first piece.
      else if (this.follow.place !== undefined && origin?.uuid === this.follow.place) this.cache?.put(this.cacheId, p, event, this.chargeOf(p));
      return;
    }
    // M2 (§5): what a follow that is not dormant delivers goes into the cache as it passes, once its first read is
    // through; a first read puts nothing (on a long transcript nearly all of it would be pushed out again), and its newest
    // window enters at its end (`prime`)
    if (this.cache !== null && this.follow.follower().rest === 'awake') this.cache.put(this.cacheId, p, event, this.chargeOf(p));
  }

  private pinned(pin: Pin, p: number, event: SessionEvent): void {
    if (pin.events.length === 0) pin.start = p;
    const floor = jsonFloor(event); // measured before anything is taken of the budget, so nothing taken is left unrecorded
    // what rolls out once this is in is given back first: the pin never holds more than the hard budget and the one event
    // that crosses it (IX-30, as amended)
    const hard = this.follow.budget.hard;
    let rest = pin.floor + floor;
    while (pin.events.length > pin.head && rest - pin.floors[pin.head]! > hard) {
      const h = pin.head;
      const gone = pin.floors[h]!;
      rest -= gone;
      pin.floor -= gone;
      this.budget.give(gone);
      pin.events[h] = undefined; // let go now, not at the next splice
      pin.head += 1;
    }
    if (!this.budget.take(floor)) {
      this.unpin(true); // past the budget (IX-30): this first read pins nothing
      return;
    }
    pin.events.push(event);
    pin.floors.push(floor);
    pin.floor += floor;
    if (pin.head > 1024 && pin.head * 2 > pin.events.length) {
      pin.events.splice(0, pin.head);
      pin.floors.splice(0, pin.head);
      pin.start += pin.head;
      pin.head = 0;
    }
  }

  /**
   * The pin given back (IX-30): at the first `following` once the window is sent, at a first read that ended without one
   * (interrupted, or failed: its window is then read when placed), at a stop and at a release. `refused`, past the budget.
   */
  unpin(refused = false): void {
    const pin = this.pin;
    if (pin === null) return;
    this.pin = null;
    this.budget.give(pin.floor);
    if (refused) count('fs.index.pin.refused');
  }

  /** The bytes this follow's pin holds of the budget now (a test's view). */
  get pinnedBytes(): number {
    return this.pin?.floor ?? 0;
  }

  /**
   * B-13 at the first `following`: the newest window over the first `count` occurrences, placed as the log's first window
   * is (no cron history: batches never carry it) and taken from the pin with no read; its events enter the cache. Null
   * when the pin does not hold it (none kept, or refused one): the window is then read (`window`).
   */
  firstWindow(count: number): SessionEvent[] | null {
    const placed = this.pinnedWindow(count);
    if (placed === null) return null;
    const { start, events, lost } = placed;
    const index = this.index;
    const cache = this.cache;
    // a lost occurrence sent from the pin is history no more (B-6): it is not cached for later answers
    if (cache !== null && this.follow.follower().rest === 'awake') for (let p = start, i = 0; p < count; p++) if (!index.lostAt(p) || lost.has(p)) {
      const event = events[i++]!;
      if (!lost.has(p)) cache.put(this.cacheId, p, event, this.chargeOf(p));
    }
    return events;
  }

  /**
   * Tail-first's window (2026-12-15): a tail-first read's follow pins its suffix through its one read as a first read
   * does, and its newest window over the first `count` occurrences is placed from the pin with no read, as the log's
   * window is (`start` its first position); the pin is given back then, the read being done. Null when the pin does not
   * hold it, the pin given back too: the window is then read back from its rows.
   */
  tailWindow(count: number): { start: number; events: SessionEvent[] } | null {
    try {
      const placed = this.pinnedWindow(count);
      return placed === null || placed.lost.size > 0 ? null : { start: placed.start, events: placed.events };
    } finally {
      this.unpin();
    }
  }

  // The newest window over the first `count` occurrences placed from the pin (`firstWindow`, `tailWindow`), or null.
  // IX-35 (the panel's gap-sweep#1): an occurrence a replacement during the first read left lost (its row gone, its uuid
  // already emitted, so nothing replaced it) is still the oracle's to send, with its payload as delivered; the pin holds
  // that payload, so it is placed and sent from there, at its own size (`lost`, those positions). One the pin does not
  // hold cannot be sent: null.
  private pinnedWindow(count: number): { start: number; events: SessionEvent[]; lost: Set<number> } | null {
    if (this.pin === null) return null;
    const index = this.index;
    const held = (p: number): SessionEvent | undefined => this.pinnedAt(p) ?? (index.sourceOf(p) === null && !index.lostAt(p) ? index.decode(p, null) : undefined);
    const sizeOf = (p: number): number => {
      const kept = index.sizesAt(p);
      if (kept !== undefined) return kept.json;
      const event = held(p);
      if (event === undefined) throw UNPINNED;
      const text = JSON.stringify(event);
      index.keepSizes(p, text.length, utf8Length(text) + 1);
      return text.length;
    };
    let start: number;
    try {
      start = historyWindowStart(this.fields(count), count, sizeOf, this.follow.budget);
    } catch (error) {
      if (error === UNPINNED) return null;
      throw error;
    }
    const events: SessionEvent[] = [];
    const lost = new Set<number>();
    for (let p = start; p < count; p++) {
      const event = held(p);
      if (event === undefined) return null;
      if (index.lostAt(p)) lost.add(p);
      events.push(event);
    }
    return { start, events, lost };
  }

  /**
   * The newest window over the first `count` occurrences read from its rows (the cache first), with no cron history;
   * `complete` false for a read that began inside the file (a tail-first read's).
   */
  window(count: number, stats?: ReadStats, complete = true): Promise<HistoryPage | NotReady> {
    return this.pagesOf().answer({}, count, { budget: this.follow.budget, sessionId: this.follow.sessionId, complete, backfilled: true, crons: false }, stats);
  }

  private pinnedAt(p: number): SessionEvent | undefined {
    const pin = this.pin;
    if (pin === null) return undefined;
    const i = p - pin.start;
    return i >= pin.head && i < pin.events.length ? pin.events[i] : undefined;
  }

  // §5's charge: twice the source row's line, or twice the form's bytes for an event with no row
  private chargeOf(p: number): number {
    const uuid = this.index.sourceOf(p);
    const row = uuid === null ? undefined : this.follow.follower().rowOf(uuid);
    return 2 * (row?.length ?? this.index.formBytes(p));
  }

  /**
   * §5, at the first read's end: the newest window, placed and materialised as a first page's answer is, entering the
   * cache with its cron history (a follow that sends events put its window's events there as it sent them, so this reads
   * the cron history's rows alone). The same newest window asked meanwhile waits for it, so it takes the window from the
   * cache rather than reading its rows a second time. Nothing with no cache, or a follow not awake.
   */
  prime(answer: (run: () => Promise<HistoryPage | NotReady>) => Promise<HistoryPage | NotReady>, prefix?: ReadStats['prefix']): void {
    if (this.cache === null || this.follow.follower().rest !== 'awake') return;
    const at = { count: this.index.occurrences, epoch: this.follow.follower().epoch };
    this.primedAt = at;
    const priming = answer(() => this.pagesOf().answer({}, at.count, { budget: this.follow.budget, sessionId: this.follow.sessionId, complete: true, backfilled: true }, { bytesRead: 0, prefix })).then(
      () => undefined,
      () => undefined,
    );
    this.priming = priming;
    void priming.then(() => {
      if (this.priming === priming) this.priming = null;
      if (this.primingOverdue === priming) this.primingOverdue = null;
    });
  }

  /**
   * Whether `request` is the priming's own answer (the newest window, unbounded and with no seek, at the cut and epoch the
   * priming was placed at) while that priming is under way; it waits for it (`primed`). Any other read names other rows
   * and does not wait on these (the panel's scalpel-3#5, the confirming review's R6).
   */
  primingFor(request: HistoryRequest, count: number, epoch: number): Promise<unknown> | null {
    const at = this.primedAt;
    const same = (request.before ?? null) === null && !request.agentId && request.limit == null && request.maxBytes == null && !request.seek && at !== null && at.count === count && at.epoch === epoch;
    return same && this.priming !== null && this.priming !== this.primingOverdue ? this.priming : null;
  }

  // A priming whose wait ran out (`Follow`'s, SNAPSHOT_WAIT_MS): every read after it while it stays held waits no more
  overdue(priming: Promise<unknown>): void {
    if (this.priming === priming) this.primingOverdue = priming;
  }

  /** The answer to `request` over the first `count` occurrences (index-pages.ts), or NOT_READY. */
  answer(request: HistoryRequest, count: number, complete: boolean, stats?: ReadStats, reading?: AnswerReading): Promise<HistoryPage | NotReady> {
    return this.pagesOf().answer(request, count, { budget: this.follow.budget, sessionId: this.follow.sessionId, complete, backfilled: true }, stats, reading);
  }

  /** The seam over the first `count` occurrences, or NOT_READY through a reload. */
  seam(journal: readonly MessageUuid[], count: number): EventId | null | NotReady {
    return this.pagesOf().seam(journal, count);
  }

  // Whether `request` can be answered now from a dormant or waking index (Design §6's order): only what lies below the
  // dormant end, which is final: a page before a cursor below it, whose sought message, if any, is found below it
  early(request: HistoryRequest): boolean {
    const before = request.before ?? null;
    if (before === null || request.agentId) return false;
    const p = this.index.position(before.startsWith(SEAM) ? before.slice(SEAM.length) : before);
    if (p === undefined || p >= this.dormantEnd) return false;
    if (request.seek) {
      const sought = this.index.firstMessage(request.seek);
      if (sought === -1 || sought >= this.dormantEnd) return false;
    }
    return true;
  }

  // And the seam: when a message of the launch is found below the dormant end
  seamEarly(journal: readonly MessageUuid[]): boolean {
    for (const uuid of journal) {
      const p = this.index.firstMessage(uuid);
      if (p !== -1 && p < this.dormantEnd) return true;
    }
    return false;
  }

  /** The first `count` occurrences' placement fields, as a list (a tail-first read's checks, `mapTail`'s scan). */
  fields(count = this.index.occurrences): PlacementList {
    const index = this.index;
    return { length: count, at: (p) => (p >= 0 && p < count ? index.fields(p) : undefined) };
  }

  /** B-9 at a reload: the occurrences pointed at the fresh rows, what was lost counted, and the cache's entries let go. */
  repointed(same: (uuid: MessageUuid) => boolean): void {
    const before = this.index.lost;
    this.index.reloaded(same);
    if (this.index.lost > before) count('fs.index.lost', this.index.lost - before);
    this.dropCache();
  }

  /** Gone dormant (§6): positions below the count are final, the slack its growth left given back, the cache's entries let go. */
  slept(): void {
    this.dormantEnd = this.index.occurrences;
    this.index.compact();
    this.follow.follower().compact(); // the rows' columns too (M2b): a dormant index holds what it reports and no more
    this.dropCache();
  }

  dropCache(): void {
    this.cache?.dropFollow(this.cacheId);
  }

  /** Let go: its cache entries and its pin with it. */
  close(): void {
    this.unpin();
    this.pages = null;
    this.dropCache();
  }

  // The index's report (B-16), with the rows and state of the follower it reads through. Taken once and again only when
  // the index's revision or its follower's moves, so the budget's every pass, and every probe line's `indexes`, costs
  // nothing for an index that did not change: a dormant one (the branch's xhigh review), and an awake one that read
  // nothing since (the panel's sweep#6)
  report(): IndexReport {
    const held = this.held;
    const follower = this.follow.follower();
    if (held !== null && held.revision === this.index.revision && held.follower === follower.revision) return held.report;
    const report = this.index.report(follower.footprint());
    this.held = { revision: this.index.revision, follower: follower.revision, report };
    return report;
  }

  // The index's reads, through this follow's reader and its follower's rows: one for the index's life, which learns how
  // far events pass their rows (its sizing steps)
  pagesOf(): IndexPages {
    if (this.pages === null) {
      const follower = this.follow.follower();
      this.pages = new IndexPages({
        index: this.index,
        reader: this.follow.reader,
        rowOf: (uuid) => follower.rowOf(uuid),
        epoch: () => follower.epoch,
        reloading: () => follower.reloading,
        invalidate: (epoch) => this.follow.invalidated(epoch),
        ...((this.cache !== null || this.pins) && { cache: this.cacheView() }),
      });
    }
    return this.pages;
  }

  // The page cache as this follow's index reads it, the pin first: what it materialises is kept only while it is awake
  // and its rows are the reading it was read from (a reload since lets the follow's entries go); what the pin answers
  // enters the cache as a read's does
  private cacheView(): NonNullable<IndexSource['cache']> {
    const cache = this.cache;
    const keeps = (epoch: number) => !this.follow.stopped() && this.follow.follower().rest === 'awake' && epoch === this.follow.follower().epoch;
    return {
      get: (p) => {
        const pinned = this.pinnedAt(p);
        if (pinned === undefined) return cache?.get(this.cacheId, p);
        if (cache !== null && keeps(this.follow.follower().epoch)) cache.put(this.cacheId, p, pinned, this.chargeOf(p));
        return pinned;
      },
      put: (p, event, epoch) => {
        if (cache !== null && keeps(epoch)) cache.put(this.cacheId, p, event, this.chargeOf(p));
      },
    };
  }
}

export { NOT_READY };

/**
 * A bound no larger than an event's JSON text (`eventBytes`), known without writing it: its structure and every string
 * counted at its length, short only by what escaping adds. A walk of the event's values, with no text made.
 */
export function jsonFloor(value: unknown): number {
  switch (typeof value) {
    case 'string':
      return value.length + 2;
    case 'number':
      return Number.isFinite(value) ? String(value).length : 4;
    case 'boolean':
      return value ? 4 : 5;
    case 'object': {
      if (value === null) return 4;
      if (Array.isArray(value)) {
        let n = 1 + Math.max(value.length, 1); // its brackets and commas
        for (const item of value as unknown[]) n += item === undefined || typeof item === 'function' || typeof item === 'symbol' ? 4 : jsonFloor(item);
        return n;
      }
      let n = 2; // its braces
      let members = 0;
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        const item = (value as Record<string, unknown>)[key];
        if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue;
        n += key.length + 3 + jsonFloor(item); // its quotes and colon
        members += 1;
      }
      return n + Math.max(members - 1, 0); // and the commas between
    }
    default:
      return 0; // undefined, a function, a symbol, a BigInt: no text, or none JSON can make
  }
}

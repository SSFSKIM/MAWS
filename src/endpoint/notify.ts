// RL1's `notify` (O10 M3; RL §7.4): what the hub pushes to a session's owners while their apps are closed. A `waiting`
// or a `wrote` pushes to the owners the session's listing names; `settled` only updates the badge count the hub shows
// the org's apps. So a notify is sent only for a session that is listed now (listings.ts): a `private` session, or one
// in a project the endpoint doesn't relay, has no listing, and the hub would push it to no one while still learning its
// id and its count.
//
// The counts come from sminos's lane A requests, kept here by id for each session of each project: a project's whole
// pending set (M6: sent when sminos opens the project, so after every RL10 welcome) replaces what was held for it, and
// between sets each question goes up alone as a session-wide `raised`, each answer as a `settled` naming its request,
// which add the one request and take it away (a raise held already, or a settlement of a request not held, moves
// nothing). A rise in a session's count is a new request waiting, `waiting` with the count; a fall is `settled` with
// what remains, which pushes nothing. The hub is told each change once: what it was last told is kept, and a change
// made while no connection was up is told at the next welcome. A count above 0 the hub was told is kept on disk
// (`notified.json`), so after a restart the first pending set that leaves its session out still tells it `settled 0`;
// the hub keeps a count until it is told otherwise. A session withdrawn while no connection is up owes its `settled 0`,
// kept there too and paid at the next welcome, listed again or not (a count known then is told after it). The file is
// read when the notifier is made and again at the module's start, before anything is fed. A `wrote` carries the last
// count told when sminos hasn't restated one yet, and what it carries is what the hub was told. Any other session's
// first count after a restart is told as it is (`settled 0` clears a badge left from before).
//
// Lane B's counts are the engine host's, not sminos's: sminos's sets hold only the requests its bridges raised (lane A).
// A lane B session's count is its broker items that wait on an answer, followed for every session whether or not a
// device is subscribed (lane-b-pending.ts): each change of one session's items, and the engine host's whole set at each
// link to it, which settles a lane B session it leaves out as sminos's restated set does a project's. The two lanes'
// sets are kept apart, on disk too (`lane: 'B'`), so neither settles the other's sessions after a restart.
//
// `wrote` is a to-human message: a session-lane `host` message sent outside any subscription whose event is a
// `message`, which O12's phase 2 sends as each is written, whether or not a device is subscribed. It is told once per
// event, by the event's `(project, writer, seq)` in the host store, however often sminos sends it again: sminos numbers
// a writer's events per project, so a session that changes project starts its writer at seq 1 again there. One that
// can't go yet is held (a few, the newest), since an owner with every app closed is whom it is for: while no
// connection is up, until the next welcome; and for a session whose listing is still being signed (a session's `member`
// and its first messages come together), until the listing is sent. A welcome drops what it still can't send for want of a listing.
//
// A count, likewise, is told once the session is listed: a listing just made tells what was held back for it.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V15 to V21; the composite's
// §6, "The count" and "The push"): a listing's number is the sum of two parts, its requests (all of the above, which
// moves that part alone) and its sheets' waiting questions, by engine session, under the listing id the resolver gave
// in this process (a sheet that places nowhere is in no sum). The frame's kind is chosen by what is new, not by the
// number: a rise of the requests' part is `waiting` as before; a sheet's waiting question that is neither counted nor in
// flight is `waiting` whatever the number does; anything else that moves the number is `settled`, which the hub keeps
// without pushing. What each sheet contributes, and what the hub holds of it, is the tally's (sheet-tally.ts): a
// question is counted from the hub's confirmation of the frame that told it, for as long as it is live, so the same ask
// never pushes twice; a sheet not observed in this process keeps its confirmed part in every sum, the number the hub
// already holds. The requests' part told is kept beside the whole, so a rise of it is judged against that part alone;
// after a restart it is read from the confirmed snapshot where a sheet is counted (that number less the sheets' part),
// and a listing whose last frame was never confirmed is told again once its requests restate. A sheet alone never makes
// a first `settled 0`. With no sheet anywhere every frame is the rule above, unchanged.
//
// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS15): a `waiting` frame told
// for a sheet's fresh question alone carries `cause: 'question'` while the store's engine syncs that kind on the present
// link (`storeSyncs`). H5 (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS9): a `wrote` carries
// `cause: 'message'` while the engine syncs the `message` kind on the present link. No other frame carries a cause.
import type { NotifyFrame } from 'org-protocol';
import { SheetTally } from './sheet-tally';
import type { NotifiedFile, SheetCountedFile } from './state/store';

export type NotifyContext = {
  /** The frame's number on its connection once sent (`true`: sent, with no number that a confirmation could name), false while it cannot go. */
  send(frame: NotifyFrame): number | boolean;
  /** The project of a session listed now, its listing current at the hub, or null. */
  listed(session: string): { project: string } | null;
  /** The counts above 0 the hub was last told (`notified.json`). */
  store: { read(): NotifiedFile; write(file: NotifiedFile): void };
  /** C6.3: `sheet-counted.json`, read and written whole (null: nothing kept). Absent while sheets are not counted. */
  sheets?: { read(): SheetCountedFile | null; write(file: SheetCountedFile): void };
  /**
   * The hosted store's H4 (QS15) and H5 (MS9): whether the store's engine syncs the `question` or the `message` kind on the
   * present link (a list of it sent on that link was answered, and said it is on). Absent: no cause is ever told.
   */
  storeSyncs?(kind: 'question' | 'message'): boolean;
  log(line: string): void;
};

/** A session-lane message as sminos sends it on RL10 (DX4's envelope; a `host` one's body is `{event}`). */
export type SessionLaneMessage = { kind: string; session: string | null; project: string; sub: string | null; body: unknown };

/** How many `(writer, seq)`s are remembered for deduplication. */
const SEEN_LIMIT = 4096;
/** How many `wrote`s are held for the next welcome. */
const HELD_LIMIT = 64;

/** A `wrote` owed to a session, and who hears that it went. */
type HeldWrote = { session: string; sent?: () => void };

export class Notifier {
  readonly #ctx: NotifyContext;
  readonly #counts = new Map<string, number>();
  /** What the hub was last told of each session (`restore()` reads what it was told before a restart). */
  readonly #told = new Map<string, number>();
  /** Withdrawn sessions whose `settled 0` no connection carried yet, with their project (on disk as `owed`). */
  readonly #owed = new Map<string, string>();
  /**
   * Each project's lane A requests, by session: what its next set settles if it leaves a session out. A session restored
   * from the store holds none, its count the hub's until sminos restates the set.
   */
  readonly #requests = new Map<string, Map<string, Set<string>>>();
  /** Lane B sessions whose count here, or the hub's, may be above 0: what the engine host's next set settles if it leaves them out. */
  readonly #laneB = new Set<string>();
  readonly #seen = new Set<string>();
  /** Sessions owed a `wrote`, oldest first. */
  #held: HeldWrote[] = [];
  /** C6.3: the requests' part of the number the hub was last told of each listing (`#told` holds the whole). */
  readonly #requestsTold = new Map<string, number>();
  /** C6.3: the sheets' part (sheet-tally.ts). */
  readonly #tally: SheetTally;
  /** C6.3: the listings being told now (a move's first leg is told from inside the second's). */
  readonly #telling = new Set<string>();
  /**
   * C6.3: listings to be told again whatever their number: a frame sent on a connection that ended (`flight`), or a
   * restart that found `notified.json` and `sheet-counted.json` apart (`restore`, which waits for its requests' source to
   * have restated in this process).
   */
  readonly #again = new Map<string, 'flight' | 'restore'>();

  constructor(ctx: NotifyContext) {
    this.#ctx = ctx;
    this.#tally = new SheetTally(ctx.sheets, ctx.log);
    this.restore();
  }

  /**
   * Reads what the hub was told before a restart from the store: each session's count, in its project's set, and each
   * `settled 0` still owed. At construction, again by the module once its state is open, before anything is fed, and
   * when the enrollment ends (its files moved aside: nothing told, nothing kept).
   */
  restore(): void {
    this.#told.clear();
    this.#owed.clear();
    this.#requests.clear();
    this.#laneB.clear();
    for (const [session, { project, pending, owed, lane }] of Object.entries(this.#ctx.store.read())) {
      if (owed === true) this.#owed.set(session, project);
      else {
        this.#told.set(session, pending);
        if (lane === 'B') this.#laneB.add(session);
        else this.#sessionsOf(project).set(session, new Set());
      }
    }
    // C6.3: each sheet's confirmed entry; where a sheet is counted, the requests' part told is read from the confirmed
    // snapshot (its number less the sheets' part in it), and a listing whose last frame sent is not that confirmed
    // number is told again once its requests restate; elsewhere the requests' part is the number told
    this.#tally.restore();
    this.#again.clear();
    this.#requestsTold.clear();
    for (const [listing, told] of this.#told) this.#requestsTold.set(listing, told);
    for (const [listing, { sum, part }] of this.#tally.confirmedAt()) {
      this.#requestsTold.set(listing, Math.max(0, sum - part));
      if (sum !== (this.#told.get(listing) ?? 0)) this.#again.set(listing, 'restore');
    }
  }

  /** A project's whole pending set: each session's count, and 0 for one held before (or the hub's count) that it leaves out. */
  pendingSet(project: string, raised: ReadonlyArray<{ session: string; request: string }>): void {
    const before = this.#requests.get(project) ?? new Map<string, Set<string>>();
    const now = new Map<string, Set<string>>();
    for (const { session, request } of raised) {
      const requests = now.get(session) ?? new Set<string>();
      now.set(session, requests.add(request));
    }
    this.#requests.set(project, now);
    for (const [session, requests] of now) this.pending(session, requests.size);
    for (const session of before.keys()) if (!now.has(session)) this.pending(session, 0);
  }

  /** A session-wide `raised` or `settled` (sub-less, naming its request): the one request added to its session's, or taken. */
  requestMessage(message: SessionLaneMessage): void {
    const { kind, session, project } = message;
    if ((kind !== 'raised' && kind !== 'settled') || message.sub !== null || session === null) return;
    const request = (message.body as { request?: unknown } | null)?.request;
    if (typeof request !== 'string') return;
    const sessions = this.#sessionsOf(project);
    const requests = sessions.get(session) ?? new Set<string>();
    if (kind === 'raised') {
      if (requests.has(request)) return;
      sessions.set(session, requests.add(request));
    } else {
      if (!requests.delete(request)) return;
      if (requests.size === 0) sessions.delete(session);
    }
    this.pending(session, requests.size);
  }

  /** The engine host's whole set of lane B counts: each session's, and 0 for a lane B session it leaves out. */
  laneBSet(counts: ReadonlyMap<string, number>): void {
    for (const session of [...this.#laneB]) if (!counts.has(session)) this.laneBCount(session, 0);
    for (const [session, count] of counts) this.laneBCount(session, count);
  }

  /** A lane B session's count now; a 0 for one whose count was never above 0 here or at the hub tells nothing. */
  laneBCount(session: string, count: number): void {
    if (count > 0) this.#laneB.add(session);
    else if (!this.#laneB.delete(session)) return;
    this.pending(session, count);
  }

  /** A session's pending count now. */
  pending(session: string, count: number): void {
    this.#counts.set(session, count);
    this.#tell(session);
  }

  /**
   * A listed session of `project` is being withdrawn (it left, or became `private`), its last listing still the hub's: a
   * count the hub was told is settled to 0 now, and nothing held for it goes later.
   */
  withdrawn(session: string, project: string): void {
    const told = this.#told.get(session) ?? 0;
    this.#held = this.#held.filter((held) => held.session !== session);
    this.#again.delete(session);
    // C6.3: what its sheets held of it is zero at the hub; their counted ids stay, so a session listed again restates
    // its number without a push
    this.#tally.withdrawn(session);
    if (told > 0 && !this.#ctx.send({ t: 'notify', session, project, kind: 'settled', pending: 0 })) {
      this.#told.delete(session);
      this.#requestsTold.delete(session);
      this.#owed.set(session, project);
      this.#ctx.store.write({ ...this.#ctx.store.read(), [session]: { project, pending: told, owed: true } });
      return;
    }
    this.#setTold(session, project, undefined);
  }

  /** A session left the machine; a `settled 0` it still owes the hub stays owed. */
  forget(session: string): void {
    this.#counts.delete(session);
    for (const sessions of this.#requests.values()) sessions.delete(session);
    this.#laneB.delete(session);
    this.#again.delete(session);
    if (!this.#owed.has(session)) this.#setTold(session, '', undefined);
  }

  /**
   * A session-lane message: a to-human `host` message outside any subscription is a `wrote`, once per event. `sent` is
   * called once its `wrote` has gone to the hub (RL10 moves its durable mark then, never before).
   */
  hostMessage(message: SessionLaneMessage, sent?: () => void): void {
    if (message.kind !== 'host' || message.sub !== null || message.session === null) return;
    const event = (message.body as { event?: { kind?: unknown; writer?: unknown; seq?: unknown } } | null)?.event;
    if (event?.kind !== 'message') return;
    if (typeof event.writer !== 'string' || !Number.isSafeInteger(event.seq)) {
      return this.#ctx.log('endpoint: a to-human message with no (writer, seq) was not notified');
    }
    const id = `${message.project}\n${event.writer}\n${event.seq as number}`;
    if (this.#seen.has(id)) return;
    this.#seen.add(id);
    if (this.#seen.size > SEEN_LIMIT) this.#seen.delete(this.#seen.values().next().value as string);
    this.#held.push({ session: message.session, ...(sent === undefined ? {} : { sent }) });
    if (this.#held.length > HELD_LIMIT) this.#held.shift();
    this.#flush(message.session, false);
  }

  /** A session's listing is current at the hub (just sent, or judged unchanged): its count and its held `wrote`s follow it. */
  listed(session: string): void {
    this.#tell(session);
    this.#flush(session, false);
  }

  /** A connection was welcomed: every count the hub wasn't told goes now, then the held `wrote`s. */
  welcome(): void {
    // Every `settled 0` owed goes first, listed again or not; a count known now is told after it.
    for (const [session, project] of this.#owed) {
      if (this.#ctx.send({ t: 'notify', session, project, kind: 'settled', pending: 0 })) this.#setTold(session, project, 0, 0);
    }
    for (const session of this.#listings()) this.#tell(session);
    this.#flush(null, true);
  }

  // ---- The question sheet's C6.3 (§Q5): the sheets' part, held by the tally (sheet-tally.ts) ----------------------

  /** The connection ended (the hub link's hook, as it ends): what was in flight on it is dropped, and each listing it told is told again at the next welcome. Not at the welcome itself, which the endpoint calls once its listings went: a frame sent between is on the new connection. */
  ended(): void {
    for (const listing of this.#tally.ended()) if (this.#again.get(listing) !== 'restore') this.#again.set(listing, 'flight');
  }

  /**
   * A sheet as the source reads it now, under the listing id the resolver gave in this process (null: it places
   * nowhere). `ids` null: unknown (V20): nothing is told, and its stamp is taken.
   */
  sheet(session: string, listing: string | null, ids: readonly string[] | null, live: readonly string[] | null, stamp: string | null): void {
    for (const told of this.#tally.observe(session, listing, ids, live, stamp)) this.#tell(told);
    this.#tally.settle(session);
  }

  /** A sheet whose record is gone. */
  sheetGone(session: string): void {
    for (const told of this.#tally.gone(session)) this.#tell(told);
    this.#tally.settle(session);
  }

  /**
   * A whole set, from a scan that listed the root: every sheet `listed` does not name is gone; with nothing kept, what
   * stands now is the baseline (taken once every listed record was given to `sheet()` in this process), its numbers told.
   */
  sheetSet(listed: ReadonlySet<string>): void {
    if (this.#tally.baseline) {
      const listings = this.#tally.takeBaseline(listed);
      if (listings === null) return;
      for (const listing of listings) this.#tell(listing);
      for (const session of this.#tally.sessions()) this.#tally.settle(session);
      return;
    }
    for (const session of this.#tally.sessions()) if (!listed.has(session)) this.sheetGone(session);
  }

  /** The hub link's word that the hub's relay has every frame numbered up to `upTo` on this connection (V16). */
  confirmed(upTo: number): void {
    this.#tally.confirmed(upTo);
  }

  /** For the watch: per engine session, the stamp observed in this process, else the confirmed one; null: nothing kept. */
  sheetStamps(): ReadonlyMap<string, string> | null {
    return this.#tally.stamps();
  }

  /** The listing id confirmed for an engine session with a part above zero (V21's hold); null otherwise. */
  sheetListing(session: string): string | null {
    return this.#tally.listingOf(session);
  }

  /** The sheets held, their records not gone: what a whole set that does not list one finds gone. */
  sheetSessions(): string[] {
    return this.#tally.sessions();
  }

  /** Every listing anything is known of: a requests' count, a sheet's, a listing to tell again. */
  #listings(): Set<string> {
    return new Set([...this.#counts.keys(), ...this.#tally.listings(), ...this.#again.keys()]);
  }

  /** The requests' part of a listing: its count, else (not restated in this process) what the hub was told of it. */
  #requestsOf(listing: string): number {
    return this.#counts.get(listing) ?? this.#requestsTold.get(listing) ?? 0;
  }

  /** Sends the held `wrote`s (of `only`, or all); one still unlisted is kept, unless `dropUnlisted`. */
  #flush(only: string | null, dropUnlisted: boolean): void {
    const kept: HeldWrote[] = [];
    for (const held of this.#held) {
      const { session } = held;
      if (only !== null && session !== only) {
        kept.push(held);
        continue;
      }
      const listed = this.#ctx.listed(session);
      if (listed === null) {
        if (!dropUnlisted) kept.push(held);
        continue;
      }
      const known = this.#counts.has(session) || this.#tally.bears(session);
      const pending = known ? this.#sumOf(session) : (this.#told.get(session) ?? 0);
      const cause = this.#ctx.storeSyncs?.('message') === true ? { cause: 'message' as const } : {}; // H5 (MS9)
      if (this.#ctx.send({ t: 'notify', session, project: listed.project, kind: 'wrote', pending, ...cause }) !== false) {
        this.#setTold(session, listed.project, pending, known ? this.#requestsOf(session) : undefined);
        held.sent?.();
      } else kept.push(held);
    }
    this.#held = kept;
  }

  #sessionsOf(project: string): Map<string, Set<string>> {
    const sessions = this.#requests.get(project) ?? new Map<string, Set<string>>();
    this.#requests.set(project, sessions);
    return sessions;
  }

  /** A listing's whole number now: its requests' part and its sheets'. */
  #sumOf(listing: string): number {
    return this.#requestsOf(listing) + this.#tally.partAt(listing);
  }

  #tell(session: string): void {
    if (this.#telling.has(session)) return;
    this.#telling.add(session);
    try {
      // a sheet that moved here is told out of where the hub may still hold it first (a move's first leg)
      for (const left of this.#tally.leftFor(session)) this.#tell(left);
      this.#tellNow(session);
    } finally {
      this.#telling.delete(session);
    }
  }

  #tellNow(session: string): void {
    const listed = this.#ctx.listed(session);
    if (listed === null) return;
    const known = this.#counts.has(session);
    const mark = this.#again.get(session);
    // a listing whose two files were found apart (a frame sent and never confirmed) is told once its requests restated or
    // a sheet of it was read in this process: until then its number would be a guess. (A source's set may never name it
    // again: a `settled 0` removed its row from `notified.json`.)
    if (mark === 'restore' && !known && !this.#tally.bears(session)) return;
    const again = mark !== undefined;
    if (!known && !again && !this.#tally.bears(session)) return;
    const sum = this.#sumOf(session);
    const fresh = this.#tally.fresh(session);
    const told = this.#told.get(session);
    const requests = this.#requestsOf(session);
    // today's rule for the requests' part: a rise over what was told is `waiting`, also where the sheets' part fell by as
    // much since (a question answered and a permission raised while the link was down leave the sum flat)
    const requestsRose = known && requests > (this.#requestsTold.get(session) ?? 0);
    if (told === sum && fresh.length === 0 && !again && !requestsRose) return;
    // a sheet alone never makes a first frame of zero: the hub holds nothing of a listing it was never told
    if (told === undefined && sum === 0 && !known && !again) return;
    const kind = requestsRose || fresh.length > 0 ? 'waiting' : 'settled';
    // the hosted store's H4 (QS15): a frame that is a sheet's new question alone, while the store carries questions on
    // this link, says so, and the hub then leaves its push to the store's notice for an owner who reads the store; a frame
    // in which a request also rose says nothing, since only the older road announces a request
    const cause = fresh.length > 0 && !requestsRose && this.#ctx.storeSyncs?.('question') === true ? { cause: 'question' as const } : {};
    const frame = this.#ctx.send({ t: 'notify', session, project: listed.project, kind, pending: sum, ...cause });
    if (frame === false) return;
    this.#setTold(session, listed.project, sum, requests);
    this.#again.delete(session);
    this.#tally.sent(session, frame === true ? Number.POSITIVE_INFINITY : frame, sum);
  }

  /**
   * What the hub was told of a session (`undefined`: nothing to keep), and on disk when it is above 0; `requests`, the
   * requests' part of it (`undefined`: unchanged).
   */
  #setTold(session: string, project: string, count: number | undefined, requests?: number): void {
    if (count === undefined) {
      this.#told.delete(session);
      this.#requestsTold.delete(session);
    } else {
      this.#told.set(session, count);
      if (requests !== undefined) this.#requestsTold.set(session, requests);
    }
    this.#owed.delete(session);
    const file = this.#ctx.store.read();
    const kept = count !== undefined && count > 0;
    if (!kept && !(session in file)) return;
    const lane = this.#laneB.has(session) ? 'B' : undefined;
    const held = file[session];
    if (kept && held?.project === project && held.pending === count && held.owed === undefined && held.lane === lane) return;
    const next = { ...file };
    if (kept) next[session] = { project, pending: count, ...(lane === undefined ? {} : { lane }) };
    else delete next[session];
    this.#ctx.store.write(next);
  }
}

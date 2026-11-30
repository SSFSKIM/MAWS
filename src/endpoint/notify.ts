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
// without pushing. Of each sheet three things are held apart: what was *observed* in this process (memory), what the
// last frame of the current connection said of it (*in flight*, memory, dropped with the connection), and what the hub
// is known to hold (*confirmed*, `sheet-counted.json`), which moves only when the hub link says the hub's relay took the
// frame (`confirmed`), or at a disposition that tells nothing. A question is counted from that confirmation for as long
// as it is live, so the same ask never pushes twice; a sheet not observed in this process keeps its confirmed part in
// every sum, the number the hub already holds. With no sheet anywhere every frame is the rule above, unchanged.
import type { NotifyFrame } from 'org-protocol';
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
  log(line: string): void;
};

type SheetKept = NonNullable<SheetCountedFile['sheets']>[string];
/**
 * What the last frame sent for a sheet on the current connection said: `frame`, its number (Infinity: none a confirmation
 * names); `on`, the listing it told; `listing`, where the sheet is held once it is confirmed (null: nowhere, the frame
 * having told `on` without it); its part, the ids it carried, and the number it told.
 */
type SheetFlight = { frame: number; on: string; listing: string | null; part: number; ids: readonly string[]; live: readonly string[] | null; stamp: string | null; sum: number };
/** One sheet (by engine session): observed in this process, in flight, confirmed (C6.3, §Q5's three, never folded). */
type SheetHold = {
  /** As the source last said it, under the listing id the resolver gave in this process; null until then. */
  observed: { listing: string | null; ids: readonly string[]; live: readonly string[] } | null;
  /** The record's stamp as last observed and disposed of in this process; null: none. */
  seen: string | null;
  /** Its record is gone: its part is zero, and its entry goes once that is confirmed. */
  gone: boolean;
  /** The frames sent for it on the current connection and not yet confirmed, oldest first. */
  flights: SheetFlight[];
  kept: SheetKept | null;
};

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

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
  /** C6.3: each sheet, by engine session. */
  readonly #sheets = new Map<string, SheetHold>();
  /** C6.3: the sheets given to `sheet()` in this process, readable or not (the baseline waits for every listed one). */
  readonly #given = new Set<string>();
  /**
   * C6.3: listings to be told again whatever their number: a frame sent on a connection that ended (`flight`), or a
   * restart that found `notified.json` and `sheet-counted.json` apart (`restore`, which waits for its requests' source to
   * have restated in this process).
   */
  readonly #again = new Map<string, 'flight' | 'restore'>();
  /** C6.3: nothing was kept of sheets (no `sheet-counted.json`): the first whole set is the baseline, counted without a push. */
  #baseline = true;

  constructor(ctx: NotifyContext) {
    this.#ctx = ctx;
    this.restore();
  }

  /**
   * Reads what the hub was told before a restart from the store: each session's count, in its project's set, and each
   * `settled 0` still owed. At construction, and again by the module once its state is open, before anything is fed.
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
    // C6.3: each sheet's confirmed; each listing's requests' part told is its number less what its sheets hold of it, and
    // a listing whose last confirmed number is not the one last sent is told again once its requests restate
    this.#sheets.clear();
    this.#given.clear();
    this.#again.clear();
    this.#requestsTold.clear();
    const kept = this.#ctx.sheets?.read()?.sheets ?? null;
    this.#baseline = kept === null;
    for (const [session, entry] of Object.entries(kept ?? {})) this.#sheets.set(session, { observed: null, seen: null, gone: false, flights: [], kept: { ...entry, ids: [...entry.ids] } });
    for (const [listing, told] of this.#told) this.#requestsTold.set(listing, told);
    const parts = new Map<string, { part: number; apart: boolean }>();
    for (const { kept: entry } of this.#sheets.values()) {
      if (entry === null || entry.listing === null) continue;
      const was = parts.get(entry.listing) ?? { part: 0, apart: false };
      parts.set(entry.listing, { part: was.part + entry.told, apart: was.apart || entry.sum !== (this.#told.get(entry.listing) ?? 0) });
    }
    for (const [listing, { part, apart }] of parts) {
      this.#requestsTold.set(listing, Math.max(0, (this.#told.get(listing) ?? 0) - part));
      if (apart) this.#again.set(listing, 'restore');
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
    let moved = false;
    for (const hold of this.#sheets.values()) {
      hold.flights = hold.flights.filter((flight) => flight.on !== session);
      if (hold.kept?.listing !== session || (hold.kept.told === 0 && hold.kept.sum === 0)) continue;
      hold.kept = { ...hold.kept, told: 0, sum: 0 };
      moved = true;
    }
    if (moved) this.#writeSheets();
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
      if (this.#ctx.send({ t: 'notify', session, project, kind: 'settled', pending: 0 })) this.#setTold(session, project, 0);
    }
    for (const session of this.#listings()) this.#tell(session);
    this.#flush(null, true);
  }

  // ---- The question sheet's C6.3 (§Q5) ----------------------------------------------------------------------------

  /**
   * The connection ended (the hub link's hook, as it ends): what is in flight on it is dropped, and each of its listings
   * is told again at the next welcome. Not at the welcome itself, which the endpoint calls once its listings went: a frame
   * sent between is on the new connection.
   */
  ended(): void {
    for (const hold of this.#sheets.values()) {
      for (const flight of hold.flights) if (this.#again.get(flight.on) !== 'restore') this.#again.set(flight.on, 'flight');
      hold.flights = [];
    }
  }

  /**
   * A sheet as the source reads it now, under the listing id the resolver gave in this process (null: it places
   * nowhere). `ids` null: unknown (V20): the stamp alone is taken, and confirmed where it is not null.
   */
  sheet(session: string, listing: string | null, ids: readonly string[] | null, live: readonly string[] | null, stamp: string | null): void {
    this.#given.add(session);
    const hold = this.#hold(session);
    if (ids === null || live === null) {
      if (stamp === null) return;
      hold.seen = stamp;
      if (this.#baseline) return;
      if (hold.flights.length > 0) this.#rideStamp(hold, stamp);
      else this.#keep(session, hold, { stamp });
      return;
    }
    const before = hold.observed?.listing;
    hold.observed = { listing, ids: [...ids], live: [...live] };
    hold.gone = false;
    if (stamp !== null) hold.seen = stamp;
    if (this.#baseline) return;
    const sent = this.#tellAround(hold, before);
    this.#settleQuiet(session, hold, sent);
  }

  /** A sheet whose record is gone. */
  sheetGone(session: string): void {
    const hold = this.#sheets.get(session);
    if (hold === undefined) return;
    this.#given.add(session);
    const before = hold.observed?.listing;
    hold.observed = { listing: before ?? hold.kept?.listing ?? null, ids: [], live: [] };
    hold.gone = true;
    hold.seen = null;
    if (this.#baseline) return void this.#sheets.delete(session);
    const sent = this.#tellAround(hold, before);
    if (!sent && hold.flights.length === 0 && (hold.kept === null || hold.kept.told === 0)) {
      this.#sheets.delete(session);
      this.#writeSheets();
    }
  }

  /**
   * A whole set, from a scan that listed the root: every kept sheet `listed` does not name is gone; with nothing kept,
   * what stands now is the baseline (taken once every listed record was given to `sheet()` in this process).
   */
  sheetSet(listed: ReadonlySet<string>): void {
    if (this.#baseline) {
      for (const session of listed) if (!this.#given.has(session)) return;
      this.#baseline = false;
      for (const [session, hold] of this.#sheets) {
        if (hold.observed === null && hold.seen === null) {
          this.#sheets.delete(session);
          continue;
        }
        hold.kept = { listing: null, told: 0, sum: 0, ids: [...(hold.observed?.live ?? [])], stamp: hold.seen };
      }
      this.#writeSheets();
      for (const listing of this.#listings()) this.#tell(listing);
      return;
    }
    for (const session of [...this.#sheets.keys()]) if (!listed.has(session)) this.sheetGone(session);
  }

  /** The hub link's word that the hub's relay has every frame numbered up to `upTo` on this connection (V16). */
  confirmed(upTo: number): void {
    let moved = false;
    for (const [session, hold] of this.#sheets) {
      while (hold.flights.length > 0 && hold.flights[0]!.frame <= upTo) {
        const flight = hold.flights.shift()!;
        moved = true;
        const live = hold.observed?.live ?? flight.live;
        const ids = union(hold.kept?.ids ?? [], flight.ids).filter((id) => live === null || live.includes(id));
        hold.kept = { listing: flight.listing, told: flight.part, sum: flight.sum, ids, stamp: flight.stamp ?? hold.kept?.stamp ?? null };
      }
      if (hold.gone && hold.flights.length === 0 && (hold.kept === null || hold.kept.told === 0)) {
        this.#sheets.delete(session); // its part is zero at the hub: its entry goes
        moved = true;
      }
    }
    if (moved) this.#writeSheets();
  }

  /**
   * For the watch: per engine session, the stamp of what this process has observed and disposed of, else the one
   * confirmed on disk; null with nothing kept and nothing observed.
   */
  sheetStamps(): ReadonlyMap<string, string> | null {
    if (this.#baseline && this.#sheets.size === 0) return null;
    const stamps = new Map<string, string>();
    for (const [session, hold] of this.#sheets) {
      if (hold.gone) continue;
      const stamp = hold.seen ?? hold.kept?.stamp ?? null;
      if (stamp !== null) stamps.set(session, stamp);
    }
    return stamps;
  }

  /** The listing id confirmed for an engine session with a part above zero (V21's hold); null otherwise. */
  sheetListing(session: string): string | null {
    const kept = this.#sheets.get(session)?.kept ?? null;
    return kept !== null && kept.told > 0 ? kept.listing : null;
  }

  /** The sheet held for `session`, made from nothing kept. */
  #hold(session: string): SheetHold {
    let hold = this.#sheets.get(session);
    if (hold === undefined) {
      hold = { observed: null, seen: null, gone: false, flights: [], kept: null };
      this.#sheets.set(session, hold);
    }
    return hold;
  }

  /** Tells every listing `hold` touches (where it is now, where it was observed, kept or in flight); whether a frame went for it. */
  #tellAround(hold: SheetHold, before: string | null | undefined): boolean {
    const flights = hold.flights.length;
    const listings = new Set([hold.observed?.listing, before, hold.kept?.listing, ...hold.flights.map((flight) => flight.on)].filter((listing): listing is string => typeof listing === 'string'));
    for (const listing of listings) this.#tell(listing);
    return hold.flights.length !== flights;
  }

  /** A stamp taken while frames are in flight: it is confirmed with the last of them. */
  #rideStamp(hold: SheetHold, stamp: string | null): void {
    const last = hold.flights.at(-1);
    if (last !== undefined && stamp !== null) hold.flights[hold.flights.length - 1] = { ...last, stamp };
  }

  /**
   * A sheet observed with nothing sent for it: where nothing is in flight for it and nothing of it waits to be told, its
   * stamp is confirmed at once (a disposition that tells nothing); with a frame in flight, the stamp rides with it.
   */
  #settleQuiet(session: string, hold: SheetHold, sent: boolean): void {
    if (sent) return;
    if (hold.flights.length > 0) return this.#rideStamp(hold, hold.seen);
    const listing = hold.observed?.listing ?? null;
    if (listing !== null && this.#fresh(listing).length > 0) return; // not sent for want of a listing or a connection: nothing moves
    this.#keep(session, hold, { stamp: hold.seen ?? hold.kept?.stamp ?? null });
  }

  /** A disposition that tells nothing: `hold`'s confirmed takes `change` (made from nothing kept), its counted ids pruned to what is live. */
  #keep(session: string, hold: SheetHold, change: Partial<SheetKept>): void {
    const base: SheetKept = hold.kept ?? { listing: null, told: 0, sum: 0, ids: [], stamp: null };
    const live = hold.observed?.live ?? null;
    const next: SheetKept = { ...base, ...change, ids: live === null ? base.ids : base.ids.filter((id) => live.includes(id)) };
    if (JSON.stringify(next) === JSON.stringify(hold.kept)) return;
    hold.kept = next;
    this.#sheets.set(session, hold);
    this.#writeSheets();
  }

  /** `sheet-counted.json` written whole (its watch's backoff as it stands). */
  #writeSheets(): void {
    const store = this.#ctx.sheets;
    if (store === undefined || this.#baseline) return;
    const sheets: Record<string, SheetKept> = {};
    for (const [session, hold] of this.#sheets) if (hold.kept !== null) sheets[session] = hold.kept;
    try {
      store.write({ v: 1, sheets, retry: store.read()?.retry ?? null });
    } catch (error) {
      this.#ctx.log(`endpoint: the sheets' counts could not be kept: ${(error as Error).message}`);
    }
  }

  /** Every listing anything is known of: a requests' count, a sheet's, a listing to tell again. */
  #listings(): Set<string> {
    const listings = new Set(this.#counts.keys());
    for (const hold of this.#sheets.values()) for (const listing of [hold.observed?.listing, hold.kept?.listing]) if (typeof listing === 'string') listings.add(listing);
    for (const listing of this.#again.keys()) listings.add(listing);
    return listings;
  }

  /** The requests' part of a listing: its count, else (not restated in this process) what the hub was told of it. */
  #requestsOf(listing: string): number {
    return this.#counts.get(listing) ?? this.#requestsTold.get(listing) ?? 0;
  }

  /** A sheet's part of `listing`'s number: the observed one where it was placed in this process, else the confirmed one. */
  #partOf(hold: SheetHold, listing: string): number {
    if (this.#baseline) return 0;
    if (hold.observed !== null) return hold.observed.listing === listing ? hold.observed.ids.length : 0;
    return hold.kept?.listing === listing ? hold.kept.told : 0;
  }

  /** The waiting ids of the sheets placed at `listing` in this process that are neither counted nor in flight. */
  #fresh(listing: string): string[] {
    if (this.#baseline) return [];
    const fresh: string[] = [];
    for (const hold of this.#sheets.values()) {
      if (hold.observed?.listing !== listing) continue;
      for (const id of hold.observed.ids) if (!hold.kept?.ids.includes(id) && !hold.flights.some((flight) => flight.ids.includes(id))) fresh.push(id);
    }
    return fresh;
  }

  /** Whether a sheet observed in this process bears on `listing`'s number (placed there, or kept or in flight there). */
  #sheetsAt(listing: string): boolean {
    if (this.#baseline) return false;
    for (const hold of this.#sheets.values()) {
      if (hold.observed !== null && (hold.observed.listing === listing || hold.kept?.listing === listing || hold.flights.some((flight) => flight.on === listing))) return true;
    }
    return false;
  }

  /** A frame numbered `frame` told `listing` `sum`: each sheet's in flight is what it said of it. */
  #inFlight(listing: string, frame: number, sum: number): void {
    if (this.#baseline) return;
    for (const hold of this.#sheets.values()) {
      const placedHere = hold.observed !== null ? hold.observed.listing === listing : hold.kept?.listing === listing;
      const stamp = hold.observed !== null ? (hold.seen ?? hold.kept?.stamp ?? null) : (hold.kept?.stamp ?? null);
      if (placedHere) {
        hold.flights.push({ frame, on: listing, listing, part: this.#partOf(hold, listing), ids: [...(hold.observed?.ids ?? [])], live: hold.observed?.live ?? null, stamp, sum });
      } else if (hold.observed !== null && hold.observed.listing === null && hold.kept?.listing === listing) {
        // placed nowhere now: once this frame (its number without the sheet) is confirmed, nothing of it is held anywhere
        hold.flights.push({ frame, on: listing, listing: null, part: 0, ids: [], live: hold.observed.live, stamp, sum: 0 });
      }
    }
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
      const known = this.#counts.has(session) || this.#sheetsAt(session);
      const pending = known ? this.#sumOf(session) : (this.#told.get(session) ?? 0);
      if (this.#ctx.send({ t: 'notify', session, project: listed.project, kind: 'wrote', pending }) !== false) {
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
    let sum = this.#requestsOf(listing);
    for (const hold of this.#sheets.values()) sum += this.#partOf(hold, listing);
    return sum;
  }

  #tell(session: string): void {
    const listed = this.#ctx.listed(session);
    if (listed === null) return;
    const known = this.#counts.has(session);
    const mark = this.#again.get(session);
    // a listing whose two files were found apart (a frame sent and never confirmed) is told once its requests restated:
    // its requests' part is unknown until then, and a guess would be sent as a number
    if (mark === 'restore' && !known) return;
    const again = mark !== undefined;
    if (!known && !again && !this.#sheetsAt(session)) return;
    const sum = this.#sumOf(session);
    const fresh = this.#fresh(session);
    const told = this.#told.get(session);
    if (told === sum && fresh.length === 0 && !again) return;
    const requests = this.#requestsOf(session);
    const kind = (known && requests > (this.#requestsTold.get(session) ?? 0)) || fresh.length > 0 ? 'waiting' : 'settled';
    const frame = this.#ctx.send({ t: 'notify', session, project: listed.project, kind, pending: sum });
    if (frame === false) return;
    this.#setTold(session, listed.project, sum, requests);
    this.#again.delete(session);
    this.#inFlight(session, frame === true ? Number.POSITIVE_INFINITY : frame, sum);
  }

  /** What the hub was told of a session (`undefined`: nothing to keep), and on disk when it is above 0; `requests`, the requests' part of it. */
  #setTold(session: string, project: string, count: number | undefined, requests: number | undefined = count): void {
    if (count === undefined) this.#told.delete(session);
    else this.#told.set(session, count);
    if (count === undefined) this.#requestsTold.delete(session);
    else if (requests !== undefined) this.#requestsTold.set(session, requests);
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

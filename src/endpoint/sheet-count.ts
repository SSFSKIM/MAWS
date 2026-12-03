// The question sheet's C6.3, Y3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V15 to V21; the
// composite's §6, "The count", "The push" and "A quiet machine"): the sheet's contribution to the count. It hears *that*
// a sheet changed from the machine's `sheet.changed`, as the `sheet` feed does, and reads *what waits* from `mawsd`'s
// synchronous seam over the sheet service (`SheetWaitingSource`), which reads what the service last verified and loads
// nothing; it places each sheet by the resolver alone (`sheetPlacement` over the index's bindings and the records), so a
// MAWS-run session's sheet is told under the app session id its listing has, and a terminal session's under its own; and
// it hands the notifier what it read (notify.ts). It asks nothing of the machine by dispatch, so it never makes a load
// one that may wake an engine host. A sheet whose binding cannot be read now (the bindings not ready, or its own read
// throwing) is not given to the notifier, so its stamp is not taken and the watch outside the spine keeps its difference;
// it is placed again on a backoff of its own while the spine stays loaded. While it runs, the watch outside the spine
// runs too (`watch`, src/mawsd/sheet-watch.ts): a record that changed while the spine is released loads it, whose
// sheet service's first scan then tells this what each sheet holds.
//
// A MAWS-run session's member is joined to the app session the resolver places its sheet under where `Members` holds it
// unjoined (`joinPlaced`), so a stopped session with waiting questions is listed. Only a sheet with a question waiting is
// joined (M4's walk): a listing is what every member who may list the session is sent, so one made for a sheet with
// nothing waiting would tell them that a sheet they may not view exists, where one made for a waiting question tells
// them no more than the count it carries, which every member is sent (the composite's §6); and only where the session
// would be listed at the hub now (`Members.joinPlaced` asks `Listings.qualifies`): a private session, or one of a project
// not relayed, has no count and no push, so its sheet lists nothing either. Where no member is held yet, or it would not
// be listed yet, the join is asked again when that engine session's record moves or a project begins relaying (`relayed`), through the resolver as it places the sheet then (a
// load asked while the spine is released), until a member is joined or the sheet is placed elsewhere or gone. A
// listing `Members` held across a restart for an engine session's kept listing id is let go where its sheet is gone
// (announced, or absent from a whole set that listed the root), has nothing waiting or is placed under another listing
// id (`releaseKept`, V21).
//
// A sheet placed nowhere (no record names its session yet: sminos has not restated it) is remembered in this process
// until it is placed or gone; when sminos's lane A record of it arrives while the spine is released, a load is asked
// (`load`, which wakes no engine host), whose scan places it then. A new process needs no such memory: the tally never
// confirms the stamp of a sheet placed nowhere with questions waiting, so its watch loads and the first scan places
// every sheet again.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21): a sheet is
// still told by its storage session (the tally's confirmed history is keyed by it and its question ids), and placed by
// its record's keeper (`SheetBindingSource.record`, read in the same step as the binding): a moved conversation's sheet
// is listed under the session that keeps it. A keeper change is a move between listings, which the tally tells by its
// legs; nothing in it reads as fresh, so no push is sent for it. A keeper that places nowhere yet (sminos has not
// restated it: an adoption heard before the keeper's record) is a placement still to come, not a listing gone: the sheet
// is held at what its listing was last told, and nothing read of it meanwhile is given to the notifier, so the count
// does not depend on which of the two is heard first and a question the keeper asks meanwhile is pushed once, to the
// keeper's listing, when it places (the fix round's finding 6, and its re-review's 5). A sheet that holds no listing yet
// is placed nowhere as before. M4's fix round 3: the hold has two exits besides the keeper's placement. A waiting set
// read empty is told under the listing held (its part there goes to zero, with nothing in it to push); and the hold
// lasts `KEEPER_GRACE_MS` at most (the watch's own poll, `SHEET_WATCH_POLL_MS`: a keeper sminos has not restated by
// then is not taken to be coming), after which the sheet is placed nowhere, as one whose keeper is never restated is.
import type { Notifier } from './notify';
import { Deferral } from './sheet-handover';
import type { RecordSource, SessionTarget } from './sources';
import { RECHECK_RETRY_MS } from './subscriptions';
import { sheetPlacement, type SheetBindingSource } from './targets';

/** C8 (M4's fix round 3): the longest a sheet is held at its listing while its keeper places nowhere yet. */
export const KEEPER_GRACE_MS = 60_000;

/** One record the scan listed. `ids` and `live` null: the service holds no verified model of it now (unreadable, or seen and not yet verified): V20. `stamp` null: never read. */
export type SheetWaiting = { ids: readonly string[] | null; live: readonly string[] | null; stamp: string | null };
/** What the sheet service holds after a scan. `complete` false: its last listing of the root failed, or no home was found; then `records` proves no absence. */
export type SheetHoldings = { complete: boolean; records: ReadonlyMap<string, SheetWaiting> };
/** The watch's unresolved differences: a digest of them, when a load was last asked for them (epoch ms), and how many times. */
export type SheetRetry = { of: string; at: number; tries: number };

/** `mawsd`'s seam over the loaded spine's sheet service (src/mawsd/sheet-seam.ts), and the watch outside the spine. */
export interface SheetWaitingSource {
  /** By engine session id; null while the spine is not loaded or its sheet service's first scan of this load is not done. Synchronous; loads nothing. */
  all(): SheetHoldings | null;
  /** One record the service holds or its last scan listed; undefined where neither; null as `all`. */
  of(session: string): SheetWaiting | undefined | null;
  /** Called after a load's first scan, and after any later scan whose completeness or whose set of records is not the scan's before it. Returns its removal. */
  onInventory(listener: () => void): () => void;
  /** Starts the watch outside the spine (V18). `kept` answers the stamp kept for each engine session, or null for nothing kept (V19); `retry` is where its backoff is kept. Returns its stop. */
  watch(kept: () => ReadonlyMap<string, string> | null, retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void }): () => void;
  /** Asks for a load that wakes no engine host (`spine.ensure('event')`), as the watch does; nothing while the spine is loaded. */
  load(): void;
}

export type SheetCountContext = {
  sheets: SheetWaitingSource;
  bindings: SheetBindingSource;
  records: Pick<RecordSource, 'record' | 'onChange'>;
  notifier: Pick<Notifier, 'sheet' | 'sheetGone' | 'sheetSet' | 'sheetStamps' | 'sheetListing' | 'sheetSessions'>;
  /**
   * V21: the join of a MAWS-run member held unjoined (false: no member of that engine session is held yet), and the end
   * of a listing held for an engine session's kept id.
   */
  members: { joinPlaced(engineSession: string, appSessionId: string): Promise<boolean>; releaseKept(engineSession: string): Promise<void> };
  /** The watch's backoff, kept in `sheet-counted.json`. */
  retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void };
  log(line: string): void;
  recheckRetryMs?: readonly number[];
  /** C8 (M4's fix round 3): `KEEPER_GRACE_MS`, a suite's own. */
  keeperGraceMs?: number;
};

/**
 * Where a sheet is told now: a listing id, null (it places nowhere), or not now (its binding cannot be read); C8: placed by
 * its keeper, and `pending` where that keeper places nowhere yet and the sheet stays at the listing it holds.
 */
type Place = { listing: string | null; app: string | null; keeper: string; pending?: true } | 'not-now';

export class SheetCount {
  readonly #ctx: SheetCountContext;
  /** Every sheet given to the notifier, and the listing id it was given under. */
  readonly #placed = new Map<string, string | null>();
  /** The sheets whose binding could not be read when last placed. */
  readonly #notNow = new Set<string>();
  /** The sheets placed nowhere when last placed, until placed or gone. */
  readonly #nowhere = new Set<string>();
  /** MAWS-run sheets placed under an app session whose engine session has no member held yet: the join to ask again. */
  readonly #unjoined = new Map<string, string>();
  /** C8: each sheet's keeper when last placed, where it is another session than the sheet's own. */
  readonly #keepers = new Map<string, string>();
  /** C8 (the fix round's finding 6): the sheets held at their listing while their keeper places nowhere yet. */
  readonly #pending = new Set<string>();
  /** C8 (M4's fix round 3): each held sheet's grace running, and the sheets whose grace ran out while still held. */
  readonly #graces = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #graceOver = new Set<string>();
  readonly #deferral: Deferral;
  readonly #offs: Array<() => void> = [];
  #running = false;

  constructor(ctx: SheetCountContext) {
    this.#ctx = ctx;
    this.#deferral = new Deferral(() => this.#retry(), ctx.recheckRetryMs ?? RECHECK_RETRY_MS);
  }

  /** Starts the watch outside the spine and follows the service's inventories; a whole set now if one is readable. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    const { sheets, notifier, retry, records } = this.#ctx;
    this.#offs.push(
      sheets.watch(() => notifier.sheetStamps(), retry),
      sheets.onInventory(() => this.#whole()),
      records.onChange((target) => this.#recordChanged(target)),
    );
    if (sheets.all() !== null) this.#whole();
  }

  /** Stops the watch and forgets what this process placed (an endpoint stopped, or its enrollment ended). */
  stop(): void {
    this.#running = false;
    this.#deferral.clear();
    for (const off of this.#offs.splice(0)) off();
    this.#placed.clear();
    this.#notNow.clear();
    this.#nowhere.clear();
    this.#unjoined.clear();
    this.#keepers.clear();
    this.#pending.clear();
    for (const timer of this.#graces.values()) clearTimeout(timer);
    this.#graces.clear();
    this.#graceOver.clear();
  }

  /** The machine's events: a sheet announced (`sheet.changed`), or a hint that a binding moved (`session.changed`, `session.removed`). */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (!this.#running || owner !== 'machine') return;
    if (message.name === 'sheet.changed') {
      const { session, summary } = (message.payload ?? {}) as { session?: unknown; summary?: unknown };
      if (typeof session !== 'string') return;
      if (summary === null) return this.#gone(session);
      const waiting = this.#ctx.sheets.of(session);
      if (waiting === undefined || waiting === null) return;
      return this.#take(session, waiting);
    }
    if (message.name === 'session.changed' || message.name === 'session.removed') this.#placeAgain();
  }

  /**
   * A whole set: every record the service holds; then, from a scan that listed the root, each sheet held that it does not
   * list is gone (its held listing let go as an announcement's is), and the set itself.
   */
  #whole(): void {
    if (!this.#running) return;
    const all = this.#ctx.sheets.all();
    if (all === null) return;
    for (const [session, waiting] of all.records) this.#take(session, waiting);
    if (!all.complete) return;
    const held = new Set([...this.#ctx.notifier.sheetSessions(), ...this.#placed.keys(), ...this.#nowhere, ...this.#unjoined.keys(), ...this.#notNow]);
    for (const session of held) if (!all.records.has(session)) this.#gone(session);
    this.#ctx.notifier.sheetSet(new Set(all.records.keys()));
  }

  /** A sheet read now: placed, its hold let go where it must be, and given to the notifier; or deferred. */
  #take(session: string, waiting: SheetWaiting): void {
    const place = this.#where(session);
    if (place === 'not-now') {
      this.#notNow.add(session);
      this.#deferral.defer();
      return;
    }
    this.#notNow.delete(session);
    const { listing, app, keeper } = place;
    if (keeper === session) this.#keepers.delete(session);
    else this.#keepers.set(session, keeper);
    if (listing === null) this.#nowhere.add(session);
    else this.#nowhere.delete(session);
    // C8: a sheet whose keeper places nowhere yet keeps its listing, its join and its held listing as they stand, and the
    // notifier holds what that listing was last told of it: what was read now is the keeper's to tell, once it places
    // (its stamp not taken meanwhile, so the watch keeps its difference)
    if (place.pending === true) {
      this.#pending.add(session);
      this.#placed.set(session, listing);
      this.#grace(session);
      // M4's fix round 3: a waiting set read empty has nothing in it to push: told, so the listing's part goes to zero
      if (waiting.ids !== null && waiting.ids.length === 0) this.#ctx.notifier.sheet(session, listing, waiting.ids, waiting.live, waiting.stamp);
      return;
    }
    this.#pending.delete(session);
    this.#endGrace(session);
    // C6.3's walk (M4): a member is joined on its sheet's account only while the sheet holds a waiting question, the one
    // thing of it every member may know (the count); a sheet read as holding nothing drops a join still to be made, and one
    // not read now (V20) leaves it as it stands
    if (app === null || waiting.ids?.length === 0) this.#unjoined.delete(session);
    else if (waiting.ids !== null) this.#join(session, app, keeper);
    const kept = this.#ctx.notifier.sheetListing(session);
    if (kept !== null && (kept !== listing || (waiting.ids !== null && waiting.ids.length === 0))) this.#call('a held listing’s release', this.#ctx.members.releaseKept(session));
    this.#placed.set(session, listing);
    this.#ctx.notifier.sheet(session, listing, waiting.ids, waiting.live, waiting.stamp);
  }

  #gone(session: string): void {
    this.#placed.delete(session);
    this.#notNow.delete(session);
    this.#nowhere.delete(session);
    this.#unjoined.delete(session);
    this.#keepers.delete(session);
    this.#pending.delete(session);
    this.#endGrace(session);
    if (this.#ctx.notifier.sheetListing(session) !== null) this.#call('a held listing’s release', this.#ctx.members.releaseKept(session));
    this.#ctx.notifier.sheetGone(session);
  }

  /**
   * A record moved (a member arrived, changed or left). Where it is the engine session of a join still to make, or of a
   * sheet placed nowhere that sminos now holds a lane A record of: placed again by the resolver now (a join only ever
   * under the app session it names now, never one remembered), or, while the spine is released, a load asked whose
   * inventory places it. Then every sheet placed again.
   */
  #recordChanged(target: SessionTarget): void {
    if (!this.#running) return;
    // C8: the record moved is a sheet's own session's, or the keeper's of a sheet stored under another
    const sheets = [target.session, ...[...this.#keepers].filter(([, keeper]) => keeper === target.session).map(([storage]) => storage)];
    const recorded = target.lane === 'A' && this.#ctx.records.record({ lane: 'A', session: target.session }) !== null;
    const waits = sheets.some((session) => this.#unjoined.has(session) || (recorded && (this.#nowhere.has(session) || this.#pending.has(session))));
    if (waits && this.#ctx.sheets.all() === null) {
      this.#ctx.log(`endpoint: a sheet's session moved while the spine is released (${target.session.slice(0, 8)}); loading the spine to place it`);
      this.#ctx.sheets.load();
    } else for (const session of sheets) if (this.#unjoined.has(session)) this.#joinAgain(session);
    this.#placeAgain();
  }

  /**
   * A project began relaying (sminos's log-plane hello): a join `joinPlaced` refused because the session would not be
   * listed then may be listed now, and nothing else would ask it again (a member not joined has no listing to refresh).
   * Every join still to make is asked again through the resolver, or, while the spine is released, a load asked whose
   * scan places them.
   */
  relayed(): void {
    if (!this.#running || this.#unjoined.size === 0) return;
    if (this.#ctx.sheets.all() === null) {
      this.#ctx.log('endpoint: a project began relaying while the spine is released; loading the spine to join its sheets');
      return this.#ctx.sheets.load();
    }
    for (const session of [...this.#unjoined.keys()]) this.#joinAgain(session);
    this.#placeAgain();
  }

  /** A join still to make, placed by the resolver now: asked again under the same app session, or let go where it moved. */
  #joinAgain(session: string): void {
    const place = this.#where(session);
    if (place !== 'not-now' && place.pending === true) return; // its keeper places nowhere yet: the join stands as it is
    if (place !== 'not-now' && place.app === this.#unjoined.get(session)) this.#join(session, place.app, place.keeper); // the same app session: the join asked again
    else if (place !== 'not-now' && place.app === null) this.#unjoined.delete(session); // moved elsewhere: placed again by the caller
  }

  /** A binding or a record moved: every sheet whose listing id may have moved, or that was held with none, placed again. */
  #placeAgain(): void {
    if (!this.#running) return;
    for (const [session, was] of [...this.#placed]) {
      const place = this.#where(session);
      if (place !== 'not-now' && place.listing === was) continue;
      const waiting = this.#ctx.sheets.of(session);
      if (waiting === undefined || waiting === null) continue;
      this.#take(session, waiting);
    }
    this.#retry();
  }

  /** The deferred sheets placed again; while the spine is loaded, a whole set (one that waited for them is taken then). */
  #retry(): void {
    if (!this.#running || this.#notNow.size === 0) return;
    if (this.#ctx.sheets.all() === null) {
      this.#notNow.clear(); // the spine let go: the watch holds their differences, and the next load's scan reads them again
      this.#deferral.clear();
      return;
    }
    this.#notNow.clear();
    this.#whole();
    if (this.#notNow.size === 0) this.#deferral.clear(); // else the backoff goes on from where it was
  }

  /** The resolver's word for `session`'s sheet now, read synchronously (V21); C8: of its record's keeper. */
  #place(session: string): Place {
    const { bindings, records } = this.#ctx;
    if (!bindings.ready()) return 'not-now';
    let keeper: string;
    let indexed;
    try {
      keeper = bindings.record?.(session)?.keeper ?? session;
      indexed = bindings.of(keeper);
    } catch {
      return 'not-now';
    }
    const placed = sheetPlacement(keeper, indexed, records);
    if (placed === null) return { listing: null, app: null, keeper };
    return placed.target.lane === 'A' ? { listing: keeper, app: null, keeper } : { listing: placed.target.appSessionId, app: placed.target.appSessionId, keeper };
  }

  /**
   * C8 (the fix round's finding 6): `#place`, save that a sheet whose keeper (another session than its own) places nowhere
   * yet, and which holds a listing now, stays at that listing (`pending`): the keeper's record is still to come (an
   * adoption heard before sminos restated the keeper), and dropping the sheet's part meanwhile would move the count. The
   * seam cannot tell a keeper not restated yet from one never to be, so a sheet with no listing held is placed nowhere.
   */
  #where(session: string): Place {
    const place = this.#place(session);
    if (place === 'not-now' || place.listing !== null || place.keeper === session) return place;
    const held = this.#placed.get(session);
    return held === undefined || held === null || this.#graceOver.has(session) ? place : { listing: held, app: null, keeper: place.keeper, pending: true };
  }

  /**
   * M4's fix round 3: a held sheet's grace, begun when it is first held; when it runs out with the sheet still held, the
   * sheet is placed again, nowhere now (or, the spine released, a load asked whose scan places it).
   */
  #grace(session: string): void {
    if (this.#graces.has(session) || this.#graceOver.has(session)) return;
    const timer = setTimeout(() => {
      this.#graces.delete(session);
      if (!this.#running || !this.#pending.has(session)) return;
      this.#graceOver.add(session);
      const waiting = this.#ctx.sheets.of(session);
      if (waiting === null) return this.#ctx.sheets.load();
      if (waiting !== undefined) this.#take(session, waiting);
    }, this.#ctx.keeperGraceMs ?? KEEPER_GRACE_MS);
    timer.unref?.();
    this.#graces.set(session, timer);
  }

  #endGrace(session: string): void {
    const timer = this.#graces.get(session);
    if (timer !== undefined) clearTimeout(timer);
    this.#graces.delete(session);
    this.#graceOver.delete(session);
  }

  /** The join of a MAWS-run member (C8: the keeper's) to `app`, remembered under the sheet until a member was there to join. */
  #join(session: string, app: string, keeper: string): void {
    this.#unjoined.set(session, app);
    this.#ctx.members.joinPlaced(keeper, app).then(
      (joined) => {
        if (joined && this.#unjoined.get(session) === app) this.#unjoined.delete(session);
      },
      (error: unknown) => this.#ctx.log(`endpoint: a MAWS-run session’s join for a sheet failed: ${(error as Error).message}`),
    );
  }

  #call(what: string, done: Promise<void>): void {
    done.catch((error: unknown) => this.#ctx.log(`endpoint: ${what} for a sheet failed: ${(error as Error).message}`));
  }
}

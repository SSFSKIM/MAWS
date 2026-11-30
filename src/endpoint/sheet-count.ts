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
// unjoined (`joinPlaced`), so a stopped session with waiting questions is listed; a listing `Members` held across a
// restart for an engine session's kept listing id is let go where its sheet is gone, has nothing waiting or is placed
// under another listing id (`releaseKept`, V21).
import type { Notifier } from './notify';
import { Deferral } from './sheet-handover';
import type { RecordSource } from './sources';
import { RECHECK_RETRY_MS } from './subscriptions';
import { sheetPlacement, type SheetBindingSource } from './targets';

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
}

export type SheetCountContext = {
  sheets: SheetWaitingSource;
  bindings: SheetBindingSource;
  records: Pick<RecordSource, 'record' | 'onChange'>;
  notifier: Pick<Notifier, 'sheet' | 'sheetGone' | 'sheetSet' | 'sheetStamps' | 'sheetListing'>;
  /** V21: the join of a MAWS-run member held unjoined, and the end of a listing held for an engine session's kept id. */
  members: { joinPlaced(engineSession: string, appSessionId: string): Promise<void>; releaseKept(engineSession: string): Promise<void> };
  /** The watch's backoff, kept in `sheet-counted.json`. */
  retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void };
  log(line: string): void;
  recheckRetryMs?: readonly number[];
};

/** Where a sheet is told now: a listing id, null (it places nowhere), or not now (its binding cannot be read). */
type Place = { listing: string | null; app: string | null } | 'not-now';

export class SheetCount {
  readonly #ctx: SheetCountContext;
  /** Every sheet given to the notifier, and the listing id it was given under. */
  readonly #placed = new Map<string, string | null>();
  /** The sheets whose binding could not be read when last placed. */
  readonly #notNow = new Set<string>();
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
      records.onChange(() => this.#placeAgain()),
    );
    if (sheets.all() !== null) this.#whole();
  }

  stop(): void {
    this.#running = false;
    this.#deferral.clear();
    for (const off of this.#offs.splice(0)) off();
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

  /** A whole set: every record the service holds, then, from a scan that listed the root, the set itself. */
  #whole(): void {
    if (!this.#running) return;
    const all = this.#ctx.sheets.all();
    if (all === null) return;
    for (const [session, waiting] of all.records) this.#take(session, waiting);
    if (all.complete) this.#ctx.notifier.sheetSet(new Set(all.records.keys()));
  }

  /** A sheet read now: placed, its hold let go where it must be, and given to the notifier; or deferred. */
  #take(session: string, waiting: SheetWaiting): void {
    const place = this.#place(session);
    if (place === 'not-now') {
      this.#notNow.add(session);
      this.#deferral.defer();
      return;
    }
    this.#notNow.delete(session);
    const { listing, app } = place;
    if (app !== null) this.#call('a MAWS-run session’s join', this.#ctx.members.joinPlaced(session, app));
    const kept = this.#ctx.notifier.sheetListing(session);
    if (kept !== null && (kept !== listing || (waiting.ids !== null && waiting.ids.length === 0))) this.#call('a held listing’s release', this.#ctx.members.releaseKept(session));
    this.#placed.set(session, listing);
    this.#ctx.notifier.sheet(session, listing, waiting.ids, waiting.live, waiting.stamp);
  }

  #gone(session: string): void {
    this.#placed.delete(session);
    this.#notNow.delete(session);
    if (this.#ctx.notifier.sheetListing(session) !== null) this.#call('a held listing’s release', this.#ctx.members.releaseKept(session));
    this.#ctx.notifier.sheetGone(session);
  }

  /** A binding or a record moved: every sheet whose listing id may have moved, or that was held with none, placed again. */
  #placeAgain(): void {
    if (!this.#running) return;
    for (const [session, was] of [...this.#placed]) {
      const place = this.#place(session);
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

  /** The resolver's word for `session`'s sheet now, read synchronously (V21). */
  #place(session: string): Place {
    const { bindings, records } = this.#ctx;
    if (!bindings.ready()) return 'not-now';
    let indexed;
    try {
      indexed = bindings.of(session);
    } catch {
      return 'not-now';
    }
    const placed = sheetPlacement(session, indexed, records);
    if (placed === null) return { listing: null, app: null };
    return placed.target.lane === 'A' ? { listing: session, app: null } : { listing: placed.target.appSessionId, app: placed.target.appSessionId };
  }

  #call(what: string, done: Promise<void>): void {
    done.catch((error: unknown) => this.#ctx.log(`endpoint: ${what} for a sheet failed: ${(error as Error).message}`));
  }
}

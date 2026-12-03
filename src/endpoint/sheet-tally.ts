// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V16 to V20): the sheets'
// part of the notifier's numbers, one state machine per sheet (by engine session). The notifier (notify.ts) owns the
// listings' numbers and the frames; this owns what each sheet contributes to them and what the hub holds of it.
//
// Of each sheet three things are held apart, never folded: what was *observed* in this process (memory: under the
// listing id the resolver gave, its waiting ids, its live ids, its record's stamp); what the frames sent on the current
// connection and not yet confirmed said of it (*in flight*, memory, a queue, dropped with the connection); and what the
// hub is known to hold (*confirmed*, `sheet-counted.json`): the listing it is counted under, its part of that listing's
// number, that number, the ids counted (told, or waived at the baseline), and the stamp of the observation the hub holds.
//
// The confirmed entry moves only at the hub link's word that the hub's relay took a frame (`confirmed`), or where what was
// observed is already what the hub holds (`settle`). So its stamp is the watch's proof that nothing on disk is untold
// (sheet-watch.ts): it advances only where the sheet's placement, its part and its counted ids are what the hub holds,
// or with the frame that makes them so. Anything else observed and not yet told (no connection, a listing not listed
// now, a sheet placed nowhere with questions waiting) is held in this process alone (`seen`, which the watch reads
// first) and told when it can be; after a restart its stamp is behind the disk, the watch loads the spine, and the
// first scan observes it again. A sheet placed nowhere with questions waiting is never confirmed for that reason: its
// placement may come once sminos restates the session, and a new process learns it only from a scan.
//
// A frame tells one listing. A sheet that leaves listing A for B (a `/clear`, or placed nowhere now) is told in two legs,
// A first: each leg is in flight on its own frame; A's leg, confirmed, leaves the sheet counted nowhere with no stamp (the
// hub holds the sheet at neither), and B's, confirmed, under B with its stamp. A connection that ends with either leg in
// flight has each listing told again (`ended`).
//
// The baseline (V19): with nothing kept (no file, or `sheets: null`), the first whole set counts every live id observed
// as told without a push (waived), each sheet at no listing with no stamp, and is then written; the numbers are told as
// any change is, and each sheet's stamp is confirmed as above.
import type { SheetCountedFile } from './state/store';

export type SheetKept = NonNullable<SheetCountedFile['sheets']>[string];

/**
 * A frame sent for a sheet on the current connection: `frame`, its number (Infinity: one no confirmation names); `on`,
 * the listing it told; `listing`, where the sheet is counted once it is confirmed (null: a leg that told `on` without
 * it); its part, the ids it carried, and the number it told; `stamp`, the stamp the confirmed entry takes then.
 */
type SheetFlight = { frame: number; on: string; listing: string | null; part: number; ids: readonly string[]; live: readonly string[] | null; stamp: string | null; sum: number };

type SheetHold = {
  /** As the source last said it, under the listing id the resolver gave in this process; null until then. */
  observed: { listing: string | null; ids: readonly string[]; live: readonly string[] } | null;
  /** The record's stamp as last observed in this process (the watch's, before the confirmed one); null: none. */
  seen: string | null;
  /** Its record is gone: its part is zero, and its entry goes once that is confirmed. */
  gone: boolean;
  /** The frames sent for it on the current connection and not yet confirmed, oldest first. */
  flights: SheetFlight[];
  /**
   * The question sheet's C8 (M4; the fix round's finding 6, its re-review's 6): what frames in flight to a listing since
   * withdrawn carried, kept until this connection's confirmation names their frame (then counted, as any frame's ids
   * are) or the connection ends (then dropped: the push is retried as before). Meanwhile no listing reads them as fresh.
   */
  withdrawnFlights: Array<{ frame: number; ids: readonly string[] }>;
  kept: SheetKept | null;
};

export type SheetTallyStore = { read(): SheetCountedFile | null; write(file: SheetCountedFile): void };

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

export class SheetTally {
  readonly #store: SheetTallyStore | undefined;
  readonly #log: (line: string) => void;
  readonly #sheets = new Map<string, SheetHold>();
  /** The sheets given to `observe()` in this process, readable or not (the baseline waits for every listed one). */
  readonly #given = new Set<string>();
  #baseline = true;

  /** `store` absent: sheets are not counted, and nothing of them is ever held. */
  constructor(store: SheetTallyStore | undefined, log: (line: string) => void) {
    this.#store = store;
    this.#log = log;
  }

  /** Reads `sheet-counted.json` again, dropping what this process held: each sheet's confirmed entry, or the baseline still to take. */
  restore(): void {
    this.#sheets.clear();
    this.#given.clear();
    const kept = this.#store?.read()?.sheets ?? null;
    this.#baseline = kept === null;
    for (const [session, entry] of Object.entries(kept ?? {})) this.#sheets.set(session, { observed: null, seen: null, gone: false, flights: [], withdrawnFlights: [], kept: { ...entry, ids: [...entry.ids] } });
  }

  /**
   * Per listing, the confirmed snapshot: the number the hub's relay last took, and the sheets' part of it. Every frame to
   * a listing is in flight for every sheet counted there, so their entries carry the same number.
   */
  confirmedAt(): Map<string, { sum: number; part: number }> {
    const at = new Map<string, { sum: number; part: number }>();
    for (const { kept } of this.#sheets.values()) {
      if (kept === null || kept.listing === null) continue;
      const was = at.get(kept.listing);
      at.set(kept.listing, { sum: was?.sum ?? kept.sum, part: (was?.part ?? 0) + kept.told });
    }
    return at;
  }

  /** Every listing a sheet bears on: where it is observed, counted or in flight. */
  listings(): Set<string> {
    const listings = new Set<string>();
    for (const hold of this.#sheets.values()) {
      for (const listing of [hold.observed?.listing, hold.kept?.listing, ...hold.flights.map((flight) => flight.on)]) if (typeof listing === 'string') listings.add(listing);
    }
    return listings;
  }

  /** The sheets' part of `listing`'s number now: each one's observed part where it was observed in this process, else its confirmed one. */
  partAt(listing: string): number {
    let part = 0;
    for (const hold of this.#sheets.values()) part += this.#partOf(hold, listing);
    return part;
  }

  /** The waiting ids of the sheets observed at `listing` that are neither counted nor in flight. */
  fresh(listing: string): string[] {
    if (this.#baseline) return [];
    const fresh: string[] = [];
    for (const hold of this.#sheets.values()) {
      if (hold.observed?.listing !== listing) continue;
      for (const id of hold.observed.ids) if (!hold.kept?.ids.includes(id) && !hold.flights.some((flight) => flight.ids.includes(id)) && !hold.withdrawnFlights.some((flight) => flight.ids.includes(id))) fresh.push(id);
    }
    return fresh;
  }

  /** Whether a sheet observed in this process bears on `listing` (observed there, or counted or in flight there). */
  bears(listing: string): boolean {
    if (this.#baseline) return false;
    for (const hold of this.#sheets.values()) {
      if (hold.observed !== null && (hold.observed.listing === listing || hold.kept?.listing === listing || hold.flights.some((flight) => flight.on === listing))) return true;
    }
    return false;
  }

  /**
   * The listings that may still hold a part of a sheet observed at `listing` now (where it was confirmed, or last sent,
   * with no leg sent since): each is told before `listing`, so a move's legs go in that order.
   */
  leftFor(listing: string): string[] {
    const left = new Set<string>();
    for (const hold of this.#sheets.values()) {
      if (hold.observed?.listing !== listing) continue;
      const last = hold.flights.at(-1);
      const held = last !== undefined ? (last.part > 0 ? last.listing : null) : hold.kept !== null && hold.kept.told > 0 ? hold.kept.listing : null;
      if (held !== null && held !== listing) left.add(held);
    }
    return [...left];
  }

  /** A frame numbered `frame` told `listing` `sum`: each sheet it speaks for is in flight with what it said of it. */
  sent(listing: string, frame: number, sum: number): void {
    if (this.#baseline) return;
    for (const hold of this.#sheets.values()) {
      const placement = hold.observed !== null ? hold.observed.listing : (hold.kept?.listing ?? null);
      if (placement === listing) {
        const stamp = hold.observed !== null ? hold.seen : (hold.kept?.stamp ?? null);
        hold.flights.push({ frame, on: listing, listing, part: this.#partOf(hold, listing), ids: [...(hold.observed?.ids ?? [])], live: hold.observed?.live ?? null, stamp, sum });
      } else if (hold.kept?.listing === listing || hold.flights.at(-1)?.listing === listing) {
        // a leg: `listing` told without the sheet, placed elsewhere now; its stamp only where nowhere is where it ends
        const ends = hold.observed !== null && hold.observed.listing === null && hold.observed.ids.length === 0;
        hold.flights.push({ frame, on: listing, listing: null, part: 0, ids: [], live: hold.observed?.live ?? null, stamp: ends ? hold.seen : null, sum: 0 });
      }
    }
  }

  /** The connection ended: what was in flight on it is dropped; the listings it told, to be told again. */
  ended(): Set<string> {
    const again = new Set<string>();
    for (const hold of this.#sheets.values()) {
      for (const flight of hold.flights) again.add(flight.on);
      hold.flights = [];
      hold.withdrawnFlights = [];
    }
    return again;
  }

  /**
   * A sheet as the source reads it now, under the listing id the resolver gave in this process (null: it places nowhere).
   * `ids` null: unknown (V20): the hub keeps what it holds, and the stamp is taken (a disposition). Returns the listings
   * to tell, those it leaves first; none in the baseline. `settle` follows once they were told.
   */
  observe(session: string, listing: string | null, ids: readonly string[] | null, live: readonly string[] | null, stamp: string | null): string[] {
    this.#given.add(session);
    const hold = this.#hold(session);
    if (ids === null || live === null) {
      if (stamp === null) return [];
      hold.seen = stamp;
      if (this.#baseline) return [];
      const last = hold.flights.at(-1);
      if (last === undefined) this.#keep(session, hold, { stamp });
      else if (last.listing !== null) hold.flights[hold.flights.length - 1] = { ...last, stamp };
      return [];
    }
    const before = hold.observed?.listing;
    hold.observed = { listing, ids: [...ids], live: [...live] };
    hold.gone = false;
    if (stamp !== null) hold.seen = stamp;
    if (this.#baseline) return [];
    return this.#around(hold, before);
  }

  /** A sheet whose record is gone: its part is zero. Returns the listings to tell. */
  gone(session: string): string[] {
    const hold = this.#sheets.get(session);
    if (hold === undefined) return [];
    this.#given.add(session);
    const before = hold.observed?.listing;
    hold.observed = { listing: before ?? hold.kept?.listing ?? null, ids: [], live: [] };
    hold.gone = true;
    hold.seen = null;
    if (this.#baseline) {
      this.#sheets.delete(session);
      return [];
    }
    return this.#around(hold, before);
  }

  /**
   * After the listings `observe` or `gone` returned were told: a sheet whose observation the hub already holds is
   * confirmed with its stamp now; one whose last frame in flight says what was observed takes its stamp with that
   * frame's confirmation; any other is held in this process alone. A gone sheet's entry goes once nothing of it is held.
   */
  settle(session: string): void {
    const hold = this.#sheets.get(session);
    if (hold === undefined || hold.observed === null || this.#baseline) return;
    if (hold.gone) {
      if (hold.flights.length === 0 && (hold.kept?.told ?? 0) === 0) {
        this.#sheets.delete(session);
        this.#write();
      }
      return;
    }
    const { listing, ids } = hold.observed;
    const part = listing === null ? 0 : ids.length;
    if (listing === null && ids.length > 0) return; // placed nowhere with questions waiting: a new process learns its placement from a scan
    const counted = (told: readonly string[]) => ids.every((id) => told.includes(id) || hold.kept?.ids.includes(id));
    const last = hold.flights.at(-1);
    if (last !== undefined) {
      if (last.listing === listing && last.part === part && counted(last.ids)) hold.flights[hold.flights.length - 1] = { ...last, stamp: hold.seen };
      return;
    }
    if ((hold.kept?.told ?? 0) !== part || (part > 0 && hold.kept?.listing !== listing) || !counted([])) return;
    this.#keep(session, hold, { stamp: hold.seen });
  }

  /**
   * The baseline, from a whole set listing `listed`, once every listed record was given in this process: every live id
   * observed is waived, nothing is counted under a listing yet, and the file is written. Returns the listings to tell
   * (each sheet to `settle` after), or null: no baseline to take, or not yet.
   */
  takeBaseline(listed: ReadonlySet<string>): string[] | null {
    if (!this.#baseline) return null;
    for (const session of listed) if (!this.#given.has(session)) return null;
    this.#baseline = false;
    for (const [session, hold] of this.#sheets) {
      if (hold.observed === null && hold.seen === null) {
        this.#sheets.delete(session);
        continue;
      }
      // a record read as unknown is a disposition (V20); any other's stamp waits for the hub to hold what was observed
      hold.kept = { listing: null, told: 0, sum: 0, ids: [...(hold.observed?.live ?? [])], stamp: hold.observed === null ? hold.seen : null };
    }
    this.#write();
    return [...this.listings()];
  }

  /** Whether the baseline is still to take. */
  get baseline(): boolean {
    return this.#baseline;
  }

  /** The sheets held now, their records not gone. */
  sessions(): string[] {
    return [...this.#sheets].flatMap(([session, hold]) => (hold.gone ? [] : [session]));
  }

  /** The hub link's word that the hub's relay has every frame numbered up to `upTo` on this connection (V16). */
  confirmed(upTo: number): void {
    let moved = false;
    for (const [session, hold] of this.#sheets) {
      // C8: a withdrawn listing's frame the hub took: its ids are counted now, its listing's part stays zero
      const taken = hold.withdrawnFlights.filter((flight) => flight.frame <= upTo);
      if (taken.length > 0) {
        hold.withdrawnFlights = hold.withdrawnFlights.filter((flight) => flight.frame > upTo);
        const live = hold.observed?.live ?? null;
        const ids = union(hold.kept?.ids ?? [], taken.flatMap((flight) => flight.ids)).filter((id) => live === null || live.includes(id));
        hold.kept = { ...(hold.kept ?? { listing: null, told: 0, sum: 0, stamp: null }), ids };
        moved = true;
      }
      while (hold.flights.length > 0 && hold.flights[0]!.frame <= upTo) {
        const flight = hold.flights.shift()!;
        moved = true;
        if (flight.listing === null) {
          // a leg: `on` holds nothing of it now; counted nowhere unless a later leg already counted it elsewhere
          if (hold.kept === null || hold.kept.listing === null || hold.kept.listing === flight.on) hold.kept = { listing: null, told: 0, sum: 0, ids: [...(hold.kept?.ids ?? [])], stamp: flight.stamp };
          continue;
        }
        const live = hold.observed?.live ?? flight.live;
        const ids = union(hold.kept?.ids ?? [], flight.ids).filter((id) => live === null || live.includes(id));
        hold.kept = { listing: flight.listing, told: flight.part, sum: flight.sum, ids, stamp: flight.stamp };
      }
      if (hold.gone && hold.flights.length === 0 && (hold.kept === null || hold.kept.told === 0)) {
        this.#sheets.delete(session); // its part is zero at the hub: its entry goes
        moved = true;
      }
    }
    if (moved) this.#write();
  }

  /**
   * `listing` was withdrawn: what the sheets held of it is zero at the hub, and nothing of them is in flight there. Their
   * counted ids stay (listed again, it restates its number without a push); a stamp goes where the hub held a part, since
   * the hub holds that observation nowhere now. The question sheet's C8 (M4, the fix round's finding 6): the ids a frame
   * in flight there carried are kept apart (`withdrawnFlights`) until that frame's confirmation counts them or the
   * connection's end drops them, so a sheet that moves to another listing meanwhile (a keeper change) does not push the
   * same question there again, and a push the hub never took is retried as before.
   */
  withdrawn(listing: string): void {
    let moved = false;
    for (const hold of this.#sheets.values()) {
      for (const flight of hold.flights) if (flight.on === listing && flight.ids.length > 0) hold.withdrawnFlights.push({ frame: flight.frame, ids: flight.ids });
      hold.flights = hold.flights.filter((flight) => flight.on !== listing);
      if (hold.kept?.listing !== listing || (hold.kept.told === 0 && hold.kept.sum === 0)) continue;
      hold.kept = { ...hold.kept, told: 0, sum: 0, stamp: hold.kept.told > 0 ? null : hold.kept.stamp };
      moved = true;
    }
    if (moved) this.#write();
  }

  /**
   * For the watch: per engine session, the stamp of what this process observed, else the confirmed one; null with
   * nothing kept and nothing observed.
   */
  stamps(): ReadonlyMap<string, string> | null {
    if (this.#baseline && this.#sheets.size === 0) return null;
    const stamps = new Map<string, string>();
    for (const [session, hold] of this.#sheets) {
      if (hold.gone) continue;
      const stamp = hold.seen ?? hold.kept?.stamp ?? null;
      if (stamp !== null) stamps.set(session, stamp);
    }
    return stamps;
  }

  /** The listing id confirmed for an engine session with a part above zero (V21's hold); null otherwise, and for a sheet known gone. */
  listingOf(session: string): string | null {
    const hold = this.#sheets.get(session);
    if (hold === undefined || hold.gone || hold.kept === null) return null;
    return hold.kept.told > 0 ? hold.kept.listing : null;
  }

  #hold(session: string): SheetHold {
    let hold = this.#sheets.get(session);
    if (hold === undefined) {
      hold = { observed: null, seen: null, gone: false, flights: [], withdrawnFlights: [], kept: null };
      this.#sheets.set(session, hold);
    }
    return hold;
  }

  /** The listings `hold` bears on, where it was before first and where it is now last (a move's legs in that order). */
  #around(hold: SheetHold, before: string | null | undefined): string[] {
    const now = hold.observed?.listing ?? null;
    const left = [before, hold.kept?.listing, ...hold.flights.map((flight) => flight.on)].filter((listing): listing is string => typeof listing === 'string' && listing !== now);
    return [...new Set(left), ...(now === null ? [] : [now])];
  }

  /** A sheet's part of `listing`'s number: the observed one where it was observed in this process, else the confirmed one. */
  #partOf(hold: SheetHold, listing: string): number {
    if (this.#baseline) return 0;
    if (hold.observed !== null) return hold.observed.listing === listing ? hold.observed.ids.length : 0;
    return hold.kept?.listing === listing ? hold.kept.told : 0;
  }

  /** `hold`'s confirmed takes `change` (made from nothing kept), its counted ids pruned to what is live. */
  #keep(session: string, hold: SheetHold, change: Partial<SheetKept>): void {
    const base: SheetKept = hold.kept ?? { listing: null, told: 0, sum: 0, ids: [], stamp: null };
    const live = hold.observed?.live ?? null;
    const next: SheetKept = { ...base, ...change, ids: live === null ? base.ids : base.ids.filter((id) => live.includes(id)) };
    if (JSON.stringify(next) === JSON.stringify(hold.kept)) return;
    hold.kept = next;
    this.#sheets.set(session, hold);
    this.#write();
  }

  /** `sheet-counted.json` written whole (the watch's backoff as it stands); nothing before the baseline. */
  #write(): void {
    const store = this.#store;
    if (store === undefined || this.#baseline) return;
    const sheets: Record<string, SheetKept> = {};
    for (const [session, hold] of this.#sheets) if (hold.kept !== null) sheets[session] = hold.kept;
    try {
      store.write({ v: 1, sheets, retry: store.read()?.retry ?? null });
    } catch (error) {
      this.#log(`endpoint: the sheets' counts could not be kept: ${(error as Error).message}`);
    }
  }
}

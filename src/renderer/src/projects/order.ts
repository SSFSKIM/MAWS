// The order of one project's list (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar": "The
// order holds while the pointer or the keyboard is in the list"): while the person is in it, no row moves but by an act
// of theirs, and what is new comes after the rows already there. Each row is drawn from its session as it is now. A
// session that comes to need them is not kept from them: it is listed, or the heading says that it waits.
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { Triage } from '@shared/triage/state';
import { useWhileShown, type ReadableStore } from '../app/shown';
import { placements, type Placement, type PlacementKey } from '../triage/groups';
import { placesStore, type GroupKey, type Listing, type Places } from '../triage/places';
import { triageOf, useTriage } from '../triage/store';
import { usePeople } from '../stores/people';
import { drawnAlike, listedIn, minuteOf } from './grid';

type Rows = ReadonlyMap<AppSessionId, Listing>;
/** Who is in the list. */
export interface Hold {
  pointer: boolean; // or a drag, which has the pointer
  keyboard: boolean;
  focused: AppSessionId | null; // the row the keyboard is on, which never moves by itself
  staying: AppSessionId | null; // the row acted on by key, which stays until it is left (`useStay`)
}
// What the list showed last: each row's listing as it is placed by, its rank, and what the person had done with it. While
// the person is in the list, the next is made from this one and not from how things stood when they came: the keyboard can
// be in it for hours while rows arrive, and the pointer that then comes must find each where it is.
interface Shown { from: Rows; hold: Hold; of: Rows; rank: ReadonlyMap<AppSessionId, number>; acts: ReadonlyMap<AppSessionId, Triage | null>; unlisted: number }

function shownAs(from: Rows, hold: Hold, was: Shown | null): Shown {
  const triage = useTriage.getState();
  const before = hold.pointer || hold.keyboard ? was : null;
  const of = new Map<AppSessionId, Listing>();
  const acts = new Map<AppSessionId, Triage | null>();
  const kept = new Map<Listing, number>();
  let unlisted = 0;
  for (const [id, live] of from) {
    const staying = id === hold.staying;
    const then = before?.of.get(id);
    const acted = !staying && then !== undefined && before!.acts.get(id) !== triageOf(triage, id);
    const calls = !staying && !acted && before !== null && live.placed.place === 'attention' && then?.placed.place !== 'attention';
    const waits = calls && (hold.pointer || id === hold.focused);
    if (waits) unlisted += 1;
    if (waits && then === undefined) continue;
    const holds = then !== undefined && !acted && (!calls || waits);
    const row = holds ? then : live;
    if (holds) kept.set(row, before!.rank.get(id)!);
    of.set(id, row);
    if (!staying) acts.set(id, triageOf(triage, id)); // none for one that stays: it goes to its new place once it is left
  }
  const placed = placements(of.values());
  const rank = new Map<AppSessionId, number>();
  for (const rows of Object.values(placed) as Listing[][]) {
    const at = (row: Listing) => kept.get(row) ?? Number.MAX_SAFE_INTEGER;
    for (const row of [...rows].sort((a, b) => at(a) - at(b))) rank.set(row.id, rank.size);
  }
  return { from, hold, of, rank, acts, unlisted };
}
const sameHold = (a: Hold, b: Hold): boolean => a.pointer === b.pointer && a.keyboard === b.keyboard && a.focused === b.focused && a.staying === b.staying;

/**
 * The rows by place, held while the person is in the list. One that comes to need them is listed at once under the
 * keyboard alone, where nothing is under a pointer to move; under the pointer `unlisted` counts it.
 */
export function useHeldPlacement(of: Rows, hold: Hold): { placed: Placement; unlisted: number } {
  const [last, setLast] = useState(() => shownAs(of, hold, null));
  const same = last.from === of && sameHold(last.hold, hold);
  const shown = same ? last : shownAs(of, hold, last);
  if (!same) setLast(shown);
  const placed = placements(shown.of.values());
  for (const key of Object.keys(placed) as PlacementKey[]) {
    placed[key] = placed[key].sort((a, b) => shown.rank.get(a.id)! - shown.rank.get(b.id)!).map((row) => of.get(row.id)!);
  }
  return { placed, unlisted: shown.unlisted };
}

// One project's sessions, the same map until one of them changes: another project's draw nothing here, and one that
// streams, whose last activity moves with every line, draws the list again once a minute.
const unchanged = (a: Listing, b: Listing | undefined): boolean => b !== undefined && drawnAlike(a, b) && a.inProject === b.inProject && minuteOf(a.activeAt) === minuteOf(b.activeAt);
function rowsOf(key: GroupKey): (places: Places, people: ReadonlySet<string>) => Rows {
  let last: { of: Places['of']; people: ReadonlySet<string>; rows: Rows } | null = null;
  return ({ of }, people) => {
    if (last !== null && last.of === of && last.people === people) return last.rows;
    const rows = new Map([...of].flatMap(([id, listing]) => {
      if (listing.group !== key || !listedIn(listing, people)) return [];
      const was = last?.rows.get(id);
      return [[id, unchanged(listing, was) ? was! : listing] as const];
    }));
    const same = last !== null && last.rows.size === rows.size && [...rows].every(([id, listing]) => last!.rows.get(id) === listing);
    last = { of, people, rows: same ? last!.rows : rows };
    return last.rows;
  };
}

export function useProjectRows(key: GroupKey): Rows {
  const people = usePeople((s) => s.on);
  const [select, setSelect] = useState(() => ({ key, of: rowsOf(key) }));
  if (select.key !== key) setSelect({ key, of: rowsOf(key) });
  return useWhileShown(placesStore as ReadableStore<Places>, (places) => select.of(places, people));
}

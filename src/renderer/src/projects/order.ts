// The order of one project's list (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar": "The
// order holds while the pointer or the keyboard is in the list"): while the person is in it, no row moves but by an act
// of theirs, and what is new comes after the rows already there. Each row is drawn from its session as it is now.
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
interface Settled { of: Rows; rank: ReadonlyMap<AppSessionId, number>; acts: ReadonlyMap<AppSessionId, Triage | null> }

const actsOn = (of: Rows): Map<AppSessionId, Triage | null> => {
  const state = useTriage.getState();
  return new Map([...of.keys()].map((id) => [id, triageOf(state, id)]));
};
function settledAs(of: Rows): Settled {
  const placed = placements(of.values());
  return { of, rank: new Map(Object.values(placed).flat().map((row: Listing, at) => [row.id, at])), acts: actsOn(of) };
}

export function useHeldPlacement(of: Rows, holding: boolean): Placement {
  const [settled, setSettled] = useState(() => settledAs(of));
  if (!holding && settled.of !== of) setSettled(settledAs(of));
  if (!holding || settled.of === of) return placements(of.values());
  const acts = actsOn(of);
  const held = (id: AppSessionId): Listing | undefined => (settled.acts.get(id) === acts.get(id) ? settled.of.get(id) : undefined);
  const out = placements([...of.values()].map((row) => held(row.id) ?? row));
  const rank = (row: Listing) => (held(row.id) === undefined ? Number.POSITIVE_INFINITY : settled.rank.get(row.id)!);
  for (const key of Object.keys(out) as PlacementKey[]) {
    const at = new Map(out[key].map((row) => [row, rank(row)]));
    out[key] = out[key].sort((a, b) => (at.get(a) === at.get(b) ? 0 : at.get(a)! - at.get(b)!)).map((row) => of.get(row.id)!);
  }
  return out;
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

// The record Back and Forward walk, pure (UX wave U6b-5a, M3; since session tabs, 2026-12-22, it steps through spaces). A
// place is a space (a session's, or the home space), a page beside the sidebar, or the Overview over one of these; which
// tab a space has in front, a side surface and the Settings dialog are not places, so a step shows a space as it was
// left. The record lives in the window's memory for the run and is never stored. Its one reader is `visits.ts`, which
// reads the layout through `projectionOf`, the part of it that navigation is and nothing else.
import type { Destination } from '@shared/ipc/schema/layout';
import { shownKey, spaceKeys, type SpaceKey } from '../stores/spaces';
import type { LayoutState } from '../stores/layout';

export type Under = { kind: 'space'; key: SpaceKey } | { kind: 'page'; destination: Destination };
export type Place = Under | { kind: 'overview'; over: Under };
export interface PlaceRecord { entries: readonly Place[]; at: number } // at: the entry the window is at; -1 while empty
export const PLACES_MAX = 50;
export const EMPTY_RECORD: PlaceRecord = { entries: [], at: -1 };

// What the record reads of a layout, and all it reads: a layout write that changes none of these is no event for it.
export interface Projection {
  page: Destination | null; // the open page
  overview: boolean;
  shown: SpaceKey;
  spaces: ReadonlySet<SpaceKey>; // every space kept
}

export const projectionOf = (layout: Pick<LayoutState, 'shown' | 'main' | 'spaces' | 'panelBySession' | 'destination' | 'overviewOpen'>): Projection => ({
  page: layout.destination,
  overview: layout.overviewOpen,
  shown: shownKey(layout),
  spaces: new Set(spaceKeys(layout)),
});

// The page, else the space shown; the Overview over that when it is open.
export function placeOf(p: Projection): Place {
  const under: Under = p.page !== null ? { kind: 'page', destination: p.page } : { kind: 'space', key: p.shown };
  return p.overview ? { kind: 'overview', over: under } : under;
}

// A page by its kind (what its `Destination` carries besides, Customize's view and filter, is the entry's state, not
// another place; the Library's query lives in its own store and is not the record's, Decision Log 12); the Overview by what
// it is over.
export function samePlace(a: Place, b: Place): boolean {
  if (a.kind === 'space') return b.kind === 'space' && a.key === b.key;
  if (a.kind === 'page') return b.kind === 'page' && a.destination.kind === b.destination.kind;
  return b.kind === 'overview' && samePlace(a.over, b.over);
}

const replaced = (entries: readonly Place[], index: number, place: Place): Place[] => entries.map((entry, i) => (i === index ? place : entry));

// The first rule that applies:
// 1. the entry the record is at: it is replaced (a page's `Destination` follows), nothing else changes;
// 2. leaving the Overview, or a page, for the place before it is a step back, the entry kept ahead (P5; card K2's
//    answer: Esc was a step back);
// 3. a new visit: what was ahead leaves, the place is appended and the record is at it; past PLACES_MAX the oldest leaves.
export function seen(record: PlaceRecord, place: Place): PlaceRecord {
  const { entries, at } = record;
  const current = entries[at];
  if (current !== undefined && samePlace(current, place)) return { entries: replaced(entries, at, place), at };
  const before = entries[at - 1];
  const leaving = current !== undefined && ((current.kind === 'overview' && samePlace(current.over, place)) || (current.kind === 'page' && place.kind === 'space'));
  if (leaving && before !== undefined && samePlace(before, place)) return { entries: replaced(entries, at - 1, place), at: at - 1 };
  const next = [...entries.slice(0, at + 1), place].slice(-PLACES_MAX);
  return { entries: next, at: next.length - 1 };
}

// Spaces that went take their entries with them, and every Overview entry over one. What is left keeps its order,
// neighbours that are the same place made one; `at` is the new index of the entry it was on, else of the nearest one
// before it. A merged group keeps the value of the entry `at` was on when it holds it (what the window shows: a page's
// view), else of its newest.
export function gone(record: PlaceRecord, spaces: ReadonlySet<SpaceKey>): PlaceRecord {
  const leaves = (place: Place) => {
    const under = place.kind === 'overview' ? place.over : place;
    return under.kind === 'space' && spaces.has(under.key);
  };
  if (!record.entries.some(leaves)) return record;
  const entries: Place[] = [];
  let next = -1;
  let heldAt = false; // the last entry pushed holds the entry `at` was on
  record.entries.forEach((place, from) => {
    if (leaves(place)) return;
    const merges = entries.length > 0 && samePlace(entries.at(-1)!, place);
    if (!merges) {
      entries.push(place);
      heldAt = false;
    } else if (!heldAt) entries[entries.length - 1] = place;
    if (from === record.at) {
      entries[entries.length - 1] = place;
      heldAt = true;
    }
    if (from <= record.at) next = entries.length - 1;
  });
  return { entries, at: next };
}

export function target(record: PlaceRecord, delta: 1 | -1): { place: Place; at: number } | null {
  const at = record.at + delta;
  const place = record.entries[at];
  return place === undefined || at < 0 ? null : { place, at };
}

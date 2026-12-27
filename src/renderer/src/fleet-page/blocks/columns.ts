// Where the blocks stand (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Fleet"): in columns, where the person
// put them, for each number of columns its own arrangement. Nothing moves by itself: a block keeps its place while it is
// not shown, and one with no place yet comes at the end of the shortest column. Pure.
import type { GroupKey } from '../../triage/places';

export type Columns = readonly (readonly string[])[];

const COLUMN_MIN = 380;
const GAP = 14; // as drawn (./BlocksPart.tsx)
/** As many as fit in a page that wide, one at least. */
export const columnsIn = (width: number): number => Math.max(1, Math.floor((width + GAP) / (COLUMN_MIN + GAP)));

/** `stored` with every block of `shown` in it, the new ones by `weight` (about how tall each is), the tallest first. The same object where all are there. */
export function withBlocks(stored: Columns | undefined, count: number, shown: readonly GroupKey[], weight: (key: string) => number): Columns {
  const columns = Array.from({ length: count }, (_, n) => [...(stored?.[n] ?? [])]);
  const placed = new Set(columns.flat());
  const fresh = shown.filter((key) => !placed.has(key));
  if (stored?.length === count && fresh.length === 0) return stored;
  const there = new Set<string>(shown);
  const heights = columns.map((column) => column.reduce((sum, key) => sum + (there.has(key) ? weight(key) : 0), 0));
  for (const key of [...fresh].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const shortest = heights.indexOf(Math.min(...heights));
    columns[shortest]!.push(key);
    heights[shortest]! += weight(key);
  }
  return columns;
}

/** `key` put before `before` in that column, or at its end. */
export function moved(columns: Columns, key: string, to: { column: number; before: string | null }): Columns {
  if (key === to.before) return columns;
  return columns.map((column, n) => {
    const left = column.filter((each) => each !== key);
    if (n !== to.column) return left;
    const at = to.before === null ? -1 : left.indexOf(to.before);
    return at === -1 ? [...left, key] : [...left.slice(0, at), key, ...left.slice(at)];
  });
}

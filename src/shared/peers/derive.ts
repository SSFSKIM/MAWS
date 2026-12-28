// Who spawned whom (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §1, §4, §6's order). Pure, over the rows
// of one listing, and knowing nothing of readers or refs: main projects what it answers (§3), and Fleet View's package
// may derive the same edges from the store's copy (§11).
//
// A row names its spawner by `origin.spawnerSession`: the row whose session, or one of whose `former` ids, is the id, on
// whichever machine shows it. `by_machine`, the machine the spawner was on, is not followed: a session moves between
// machines under its one id (docs/doperpowers/plans/2026-12-27-session-transfer.md), and what it spawned names the
// machine it left. An id the listing shows on two machines (as a session or a `former` one), the spawner's or the
// spawned row's own, gives no edge: sminos keeps audiences by bare id, so the rule that let the edge be published may
// have been answered for the other machine's session. `by` is read nowhere.
//
// A key `spawnerSession` absent is a spawn no session made (a terminal's); present and null, a spawner sminos withheld.
import type { SminosRow } from './model';

export interface DerivedEdges {
  self: SminosRow | null;
  spawner: SminosRow | 'withheld' | null;
  spawned: SminosRow[];
}

/** The resolution of every row's spawner, made once per listing (a listing's rows are not changed after it is read). */
interface Index {
  byMachine: Map<string, SminosRow[]>;
  spawnerOf: Map<SminosRow, SminosRow | 'withheld' | null>;
  children: Map<SminosRow, SminosRow[]>;
  gone: Map<SminosRow, string>; // a row whose spawner reads withheld, to the id it names where no row of the listing holds it
  localMachine: string | null;
}

const indexes = new WeakMap<readonly SminosRow[], Index>();
/** A machine name as it is compared: a machine name is unique in the org without regard to case. */
export const machineKey = (name: string): string => name.toLowerCase();

function indexOf(rows: readonly SminosRow[]): Index {
  const known = indexes.get(rows);
  if (known !== undefined) return known;
  const byMachine = new Map<string, SminosRow[]>();
  const holders = new Map<string, SminosRow[]>(); // an id to the rows that hold it, as a session or a former one
  let localMachine: string | null = null;
  for (const row of rows) {
    const key = machineKey(row.machine);
    if (row.local && localMachine === null) localMachine = key;
    const list = byMachine.get(key) ?? [];
    list.push(row);
    byMachine.set(key, list);
    for (const id of [row.session, ...row.former]) {
      const held = holders.get(id) ?? [];
      held.push(row);
      holders.set(id, held);
    }
  }
  const onTwo = (id: string) => new Set((holders.get(id) ?? []).map((row) => machineKey(row.machine))).size > 1;
  const spawnerOf = new Map<SminosRow, SminosRow | 'withheld' | null>();
  const children = new Map<SminosRow, SminosRow[]>();
  const gone = new Map<SminosRow, string>();
  for (const row of rows) {
    const origin = row.origin;
    if (origin === null || origin.spawnerSession === undefined) {
      spawnerOf.set(row, null); // no session spawned it
      continue;
    }
    const id = origin.spawnerSession;
    if (id === null || id === '' || onTwo(id) || onTwo(row.session) || row.former.some(onTwo)) {
      spawnerOf.set(row, 'withheld');
      continue;
    }
    const on = holders.get(id) ?? []; // on one machine, all of them
    const exact = on.filter((candidate) => candidate.session === id);
    const handed = on.filter((candidate) => candidate.former.includes(id));
    // the row that is the id, else the one row that took it over by a hand-off; several that took it over name no one
    const found = exact.length === 1 ? exact[0]! : exact.length === 0 && handed.length === 1 ? handed[0]! : null;
    if (found === null || found === row) {
      if (on.length === 0) gone.set(row, id);
      spawnerOf.set(row, 'withheld');
      continue;
    }
    spawnerOf.set(row, found);
    children.set(found, [...(children.get(found) ?? []), row]);
  }
  const index = { byMachine, spawnerOf, children, gone, localMachine };
  indexes.set(rows, index);
  return index;
}

/** One row's spawner; `gone`, the id it names where no row of the listing holds that session (it has ended). */
export function spawnerIn(rows: readonly SminosRow[], row: SminosRow): SminosRow | { gone: string } | 'withheld' | null {
  const { spawnerOf, gone } = indexOf(rows);
  const id = gone.get(row);
  return id !== undefined ? { gone: id } : (spawnerOf.get(row) ?? null);
}

const timeOf = (row: SminosRow): number | null => {
  const at = row.first_joined ?? row.seat?.created;
  if (at === undefined) return null;
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
};

/** §6's order: by `first_joined`, else `seat.created`, oldest first; a row with neither after the rest, by alias. */
export function bySpawnOrder(a: SminosRow, b: SminosRow): number {
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (ta !== null && tb !== null && ta !== tb) return ta - tb;
  if (ta !== null && tb === null) return -1;
  if (ta === null && tb !== null) return 1;
  return a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : a.session < b.session ? -1 : a.session > b.session ? 1 : 0;
}

/**
 * The machine whose rows `deriveEdges` looks on: this machine's (the rows marked `local`, whatever its name), or the one
 * a sminos machine name names. Tagged, since any string, `local` included, can be an enrolled machine's name.
 */
export type MachineSelector = { local: true } | { name: string };

/** Who spawned whom among `rows`, for the session `self` names. Pure; knows nothing of readers or refs. */
export function deriveEdges(
  rows: readonly SminosRow[],
  self: { machine: MachineSelector; sessions: readonly string[] },
): { self: SminosRow | null; spawner: SminosRow | 'withheld' | null; spawned: SminosRow[] } {
  const index = indexOf(rows);
  const here = 'local' in self.machine;
  const machine = 'name' in self.machine ? machineKey(self.machine.name) : index.localMachine;
  const on = machine === null ? [] : (index.byMachine.get(machine) ?? []);
  // the conversation's row: the first of its ids that has one (the record's current id comes first)
  let selfRow: SminosRow | null = null;
  for (const id of self.sessions) {
    selfRow = on.find((row) => row.session === id && (!here || row.local)) ?? null;
    if (selfRow !== null) break;
  }
  if (selfRow === null) return { self: null, spawner: null, spawned: [] };
  // ids(S): the conversation's own and the ones its row took over by a hand-off (§4)
  const ids = new Set<string>([...self.sessions, ...selfRow.former]);
  const mine = on.filter((row) => ids.has(row.session));
  const spawned = [...new Set(mine.flatMap((row) => index.children.get(row) ?? []))].filter((row) => row !== selfRow).sort(bySpawnOrder);
  return { self: selfRow, spawner: index.spawnerOf.get(selfRow) ?? null, spawned };
}

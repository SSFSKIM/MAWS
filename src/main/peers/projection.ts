// What one reader may see of the machine's listing (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3, §4).
// Pure over what main holds when it answers: the listing's rows, the mirror's local records, the reader's verified
// listings (`OrgRows`), main's remote lane B records, and the org state's names. Nothing of it is kept across answers.
//
// - The shown session is found by MAWS's own id for it, never by ids a window supplies: this Mac's record; a held lane A
//   listing of another machine (its id is the engine's); or another machine's session MAWS runs there, by its held
//   listing under its `appSessionId` and main's remote record, which binds that id to the engine id sminos knows.
// - A row is shown only when MAWS already shows the reader that session: a row of this Mac through a mirrored record
//   whose engine id, or a continued one, is the row's session; a row of another machine through a held listing of
//   exactly its machine's ref (its name mapped through the org state to one ref, or the row is dropped) and its session,
//   or through a remote record on that machine with the row's engine id and a held listing under its `appSessionId`.
//   Anything else is dropped, with no word of it. A spawner that does not pass reads `withheld`, as one sminos withheld.
//   The shown session of another machine is its row under its current id, which must pass as any other row does; the ids
//   it continued from are its row's own `former`, as sminos gives them, never the record's.
// - A target is that machine's address and never another's: the same engine id on another machine opens nothing here.
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgRows } from '@shared/ipc/schema/org';
import type { AppSessionId } from '@shared/graph/ids';
import { deriveEdges, machineKey, type MachineSelector } from '@shared/peers/derive';
import { peerStateOf, type Peer, type SminosRow, type Spawner } from '@shared/peers/model';

/** A held lane's record of another machine's session MAWS runs there (main's remote lane B adapter). */
export type RemoteRecord = { machine: MachineRef; appSessionId: string; engineSessionId: string | null; continuedFrom: readonly string[] };
/** A local record as the join reads it. */
export type LocalRecord = { appId: string; engineSessionId: string | null; continuedFrom?: readonly string[] };

export interface ProjectionInputs {
  local: MachineRef;
  /** The mirror's records (`SpineView.records()`). */
  records: readonly LocalRecord[];
  /** The reader's verified listings (`RemoteRows.rows().rows`): only the current reader's. */
  held: OrgRows['rows'];
  remote: readonly RemoteRecord[];
  /** A sminos machine name's one ref in the org state, or null (none, or more than one). */
  refOf(name: string): MachineRef | null;
}

/** The shown session: its machine, the machine its rows are on, and its conversation's ids. */
export type Shown = { machine: MachineRef; on: MachineSelector; ids: string[] };

/** The joins an answer reads, made once per answer. */
export interface Joins {
  inputs: ProjectionInputs;
  localByEngine: Map<string, string>; // an engine id, current or continued, to its record's appId
  held: Map<string, OrgRows['rows'][number]>; // `<ref>/<session>` to the reader's listing
  remoteByEngine: Map<string, RemoteRecord>; // `<ref>/<engine id>` to the record
}

export function joinsOf(inputs: ProjectionInputs): Joins {
  const localByEngine = new Map<string, string>();
  // a record's own id first, so a continued id another record holds as its own stays that record's
  for (const record of inputs.records) if (record.engineSessionId !== null) localByEngine.set(record.engineSessionId, record.appId);
  for (const record of inputs.records) for (const id of record.continuedFrom ?? []) if (!localByEngine.has(id)) localByEngine.set(id, record.appId);
  const held = new Map(inputs.held.map((row) => [`${row.machine}/${row.session}`, row] as const));
  const remoteByEngine = new Map<string, RemoteRecord>();
  for (const record of inputs.remote) if (record.engineSessionId !== null) remoteByEngine.set(`${record.machine}/${record.engineSessionId}`, record);
  return { inputs, localByEngine, held, remoteByEngine };
}

/** The shown session, from the machine a window's command went to and the bare id it named; null: no peers shown. */
export function shownOf(joins: Joins, machine: MachineRef, bare: string, rows: readonly SminosRow[]): Shown | null {
  const { inputs } = joins;
  if (machine === inputs.local) {
    const record = inputs.records.find((r) => r.appId === bare);
    if (record === undefined || record.engineSessionId === null) return null;
    return { machine, on: { local: true }, ids: [record.engineSessionId, ...(record.continuedFrom ?? [])] };
  }
  const listing = joins.held.get(`${machine}/${bare}`);
  if (listing === undefined) return null;
  let id: string;
  if (listing.lane === 'A') id = bare;
  else {
    const record = inputs.remote.find((r) => r.machine === machine && r.appSessionId === bare);
    if (record === undefined || record.engineSessionId === null) return null;
    id = record.engineSessionId;
  }
  // its row: the current id's, on a machine whose name maps to exactly this one, and one this reader may see
  const own = rows.find((row) => !row.local && row.session === id && inputs.refOf(row.machine) === machine && targetOf(joins, row)?.machine === machine);
  return own === undefined ? null : { machine, on: { name: own.machine }, ids: [id] };
}

/** A row as this reader may see it, with its target; null where MAWS does not already show the reader that session. */
export function targetOf(joins: Joins, row: SminosRow): { target: AppSessionId; machine: MachineRef } | null {
  const { local, refOf } = joins.inputs;
  if (row.local) {
    const appId = joins.localByEngine.get(row.session);
    return appId === undefined ? null : { target: addressOf(local, appId) as AppSessionId, machine: local };
  }
  const ref = refOf(row.machine);
  if (ref === null || ref === local) return null;
  if (joins.held.get(`${ref}/${row.session}`)?.lane === 'A') return { target: addressOf(ref, row.session) as AppSessionId, machine: ref };
  const record = joins.remoteByEngine.get(`${ref}/${row.session}`);
  if (record !== undefined && joins.held.get(`${ref}/${record.appSessionId}`)?.lane === 'B') return { target: addressOf(ref, record.appSessionId) as AppSessionId, machine: ref };
  return null;
}

const selfOf = (row: SminosRow) => ({ machine: row.local ? ({ local: true } as const) : { name: row.machine }, sessions: [row.session] });

/** A row as a peer, its own spawned sessions counted; null where the reader may not see it. */
function peerOf(joins: Joins, rows: readonly SminosRow[], row: SminosRow, shownMachine: MachineRef): Peer | null {
  const target = targetOf(joins, row);
  if (target === null) return null;
  const own = deriveEdges(rows, selfOf(row)).spawned;
  const spawned = own.filter((child) => peerStateOf(child.state) !== 'ended' && targetOf(joins, child) !== null).length;
  return {
    target: target.target,
    machine: target.machine,
    alias: row.alias,
    worksOn: row.charge,
    state: peerStateOf(row.state),
    released: row.released === true,
    thread: row.thread !== null,
    local: row.local,
    sameMachine: target.machine === shownMachine,
    firstJoined: row.first_joined ?? row.seat?.created ?? null,
    spawned,
  };
}

/** The answer's body for the shown session: its spawner, and what it spawned in §6's order (the ended after, newest first). */
export function project(joins: Joins, rows: readonly SminosRow[], shown: Shown): { spawner: Spawner; spawned: Peer[] } {
  const edges = deriveEdges(rows, { machine: shown.on, sessions: shown.ids });
  let spawner: Spawner = null;
  if (edges.spawner === 'withheld') spawner = { kind: 'withheld' };
  else if (edges.spawner !== null) {
    const peer = peerOf(joins, rows, edges.spawner, shown.machine);
    spawner = peer === null ? { kind: 'withheld' } : { kind: 'peer', peer };
  }
  const peers = edges.spawned.map((row) => peerOf(joins, rows, row, shown.machine)).filter((peer): peer is Peer => peer !== null);
  const live = peers.filter((peer) => peer.state !== 'ended');
  const ended = peers.filter((peer) => peer.state === 'ended').reverse();
  return { spawner, spawned: [...live, ...ended] };
}

/**
 * Whether the answer needs this machine's history (§5): the shown session is this Mac's and has no live row; or its
 * spawner ran on this Mac (its row names no `by_machine` and is this Mac's, or its `by_machine` is this Mac's name) and
 * is in no row of the live listing, on any machine (a person's session that has ended; one that moved is on another). This Mac's name is the one its live rows carry;
 * with none live it is not known, and the history is read (at most once in ten minutes, and only its rows are taken).
 */
export function wantsHistory(rows: readonly SminosRow[], shown: Shown): boolean {
  const edges = deriveEdges(rows, { machine: shown.on, sessions: shown.ids });
  if (edges.self === null) return 'local' in shown.on;
  const id = edges.self.origin?.spawnerSession;
  if (typeof id !== 'string') return false;
  const by = edges.self.by_machine ?? null;
  const here = rows.find((row) => row.local)?.machine ?? null;
  const spawnedHere = by === null ? edges.self.local : here === null || machineKey(by) === machineKey(here);
  if (!spawnedHere) return false;
  return !rows.some((row) => row.session === id || row.former.includes(id));
}

/**
 * The live rows with this machine's ended rows from the history beside them; a session the live listing has keeps its
 * live row. A history row is taken as a spawner, a target and the shown session's own row, never for its own spawn: the
 * history is kept for ten minutes, and the spawner's publication sminos decided when it was read may since have been
 * withdrawn (§2), so a history row's spawner reads withheld. A spawn that no session made stays one.
 */
export function withHistory(live: readonly SminosRow[], history: readonly SminosRow[]): SminosRow[] {
  // this machine's live rows only: another machine's row of the same id leaves the collision for the derivation to see
  const known = new Set(live.filter((row) => row.local).map((row) => row.session));
  const ended = history.filter((row) => row.local && !known.has(row.session));
  const decided = (row: SminosRow): SminosRow => {
    const origin = row.origin;
    return origin === null || origin.spawnerSession === undefined ? row : { ...row, origin: { ...origin, spawnerSession: null } };
  };
  return [...live, ...ended.map(decided)];
}


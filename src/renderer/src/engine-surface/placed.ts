// The rows each session's mods placed in its conversation (`$.ui.place`; mod client repair, U4), as the transcript draws
// them (`transcript/model/placed.ts`). The engine pushes the whole roster of its own rows (`session.ui.placed`), and a
// window that comes later reads it once (`session.ui.held`). The rows of an engine that has gone stay, each until the
// next engine's mods place the same one again: at rest a row shows its last drawing, and the engine draws a row it did
// not place itself from the row's name and plugin alone. An empty roster is a cleared conversation, or the last row
// withdrawn: no row of any engine stays.
import { useMemo } from 'react';
import { create } from 'zustand';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { PlacedRow } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { remoteUnavailableOf } from '../lane-b/remote-unavailable';
import { useSessions } from '../stores/sessions';

interface Placed {
  past: readonly PlacedRow[]; // of engines that have gone
  now: readonly PlacedRow[];
}
const NOTHING: Placed = { past: [], now: [] };
const NONE: readonly PlacedRow[] = [];

export const usePlaced = create<ReadonlyMap<AppSessionId, Placed>>(() => new Map());

const nameOf = (row: PlacedRow): string => `${row.plugin}\u0000${row.id}`;
const same = (a: PlacedRow, b: PlacedRow): boolean => a.requestId === b.requestId && a.afterUuid === b.afterUuid && nameOf(a) === nameOf(b);

/** The roster with each row once (after a compaction the engine lists a kept row again under one request id), the rows
 *  already held kept as the objects they are. */
function rosterOf(rows: readonly PlacedRow[], before: readonly PlacedRow[]): PlacedRow[] {
  const byRequest = new Map<string, PlacedRow>();
  for (const row of rows) byRequest.set(row.requestId, before.find((held) => same(held, row)) ?? row);
  return [...byRequest.values()];
}

const put = (appSessionId: AppSessionId, next: Placed | null): void =>
  usePlaced.setState((s) => {
    if (next === null && !s.has(appSessionId)) return s;
    const map = new Map(s);
    if (next === null || (next.past.length === 0 && next.now.length === 0)) map.delete(appSessionId);
    else map.set(appSessionId, next);
    return map;
  }, true);

export function placeRows(appSessionId: AppSessionId, rows: readonly PlacedRow[]): void {
  if (rows.length === 0) return put(appSessionId, null);
  const held = usePlaced.getState().get(appSessionId) ?? NOTHING;
  const now = rosterOf(rows, [...held.now, ...held.past]);
  const names = new Set(now.map(nameOf));
  put(appSessionId, { now, past: held.past.filter((row) => !names.has(nameOf(row))) });
}

/** The session's engine has gone: what its mods placed stays, as past rows. */
export function restPlaced(appSessionId: AppSessionId): void {
  const held = usePlaced.getState().get(appSessionId);
  if (held !== undefined && held.now.length > 0) put(appSessionId, { past: [...held.past, ...held.now], now: [] });
}

export const forgetPlaced = (appSessionId: AppSessionId): void => put(appSessionId, null);

/** Every row to draw for a session, the oldest engine's first. */
export function usePlacedRows(appSessionId: AppSessionId | null): readonly PlacedRow[] {
  const held = usePlaced((s) => (appSessionId === null ? undefined : s.get(appSessionId)));
  return useMemo(() => (held === undefined ? NONE : [...held.past, ...held.now]), [held]);
}

const attached = (status: EngineSessionStatus | undefined): boolean => status?.process === 'ready' && status.uiSurface !== undefined;

export function connectPlacedRows(client: MawsBridge): () => void {
  const live = new Set<AppSessionId>();
  const pushes = new Map<AppSessionId, number>(); // a push that lands while the roster is read is the later word
  const read = async (id: AppSessionId): Promise<void> => {
    if (remoteUnavailableOf(id, 'session.ui.held') !== null) return;
    const at = pushes.get(id);
    const result = await client.invoke('session.ui.held', { appSessionId: id });
    const rows = result.ok ? result.value.placed : undefined;
    if (rows?.length && live.has(id) && pushes.get(id) === at) placeRows(id, rows);
  };
  const look = (): void => {
    const { engine, records } = useSessions.getState();
    for (const [id, status] of engine) {
      if (!attached(status) || live.has(id)) continue;
      live.add(id);
      void read(id);
    }
    for (const id of live) {
      if (attached(engine.get(id))) continue;
      live.delete(id);
      restPlaced(id);
    }
    for (const id of usePlaced.getState().keys()) if (!live.has(id) && records.get(id)?.archived) forgetPlaced(id);
  };
  look();
  const offSessions = useSessions.subscribe((s, prev) => {
    if (s.engine !== prev.engine || s.records !== prev.records) look();
  });
  const offPlaced = client.on('session.ui.placed', ({ appSessionId, rows }) => {
    const id = appSessionId as AppSessionId;
    pushes.set(id, (pushes.get(id) ?? 0) + 1);
    placeRows(id, rows);
  });
  const offRemoved = client.on('session.removed', ({ appSessionId }) => {
    pushes.delete(appSessionId as AppSessionId);
    forgetPlaced(appSessionId as AppSessionId);
  });
  return () => {
    offSessions();
    offPlaced();
    offRemoved();
  };
}

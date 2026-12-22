// Where the person had a mod's pane, by the plugin and the pane's own id (session tabs, 2026-12-22): its place, its spot in
// the row, and whether it was in front. A pane's tab goes when the engine closes the pane or, after a rest, has not opened it
// yet (panes.ts); one the mod opens again returns to where it was. Kept in the layout file under a key of its own.
import type { SurfacePane } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { PANE_SESSIONS_MAX, PANES_PER_SESSION_MAX, PanePlacesSchema, type PanePlaces, type PaneSpot } from '@shared/ipc/schema/layout';
import { sideGroups } from '../panel/surface-model';
import { useLayout, type LayoutState } from '../stores/layout';
import { locateTab } from '../stores/layout-model';
import { stripOfSpace, type Place } from '../stores/spaces';

export const PLACES_KEY = 'panes.places';
export const PLACES_WRITE_DELAY_MS = 250;

export type PaneName = Pick<SurfacePane, 'plugin' | 'id'>;
const keyOf = ({ plugin, id }: PaneName): string => JSON.stringify([plugin, id]);

let sessions: PanePlaces['sessions'] = {};
let changed: () => void = () => {};

const layout = () => useLayout.getState();
const without = <T>(record: Readonly<Record<string, T>> | undefined, key: string): [string, T][] => Object.entries(record ?? {}).filter(([other]) => other !== key);

// The tab in front in a spot's own pane or group.
function frontAt(state: LayoutState, session: AppSessionId, { place, group }: Pick<PaneSpot, 'place' | 'group'>): string | null {
  if (place === 'main') return stripOfSpace(state, session)?.panes[group]?.activeTabId || null;
  const groups = sideGroups(state, session);
  return (group === 0 ? groups.upper : groups.lower)?.shown?.id ?? null;
}

/** Remembers where the pane's tab stands, as it is about to go. `resting`: it rested with its session and the engine, back, has not opened it, so nobody closed it. */
export function rememberPlace(session: AppSessionId, pane: PaneName, tabId: string, resting: boolean): void {
  const state = layout();
  const strip = stripOfSpace(state, session);
  const inMain = strip === undefined ? null : locateTab(strip, tabId);
  let at: Pick<PaneSpot, 'place' | 'group' | 'index'>;
  if (inMain !== null) at = { place: 'main', group: inMain.pane, index: inMain.index };
  else {
    const groups = sideGroups(state, session);
    const lower = groups.lower?.tabs.findIndex((tab) => tab.id === tabId) ?? -1;
    const index = lower !== -1 ? lower : groups.upper.tabs.findIndex((tab) => tab.id === tabId);
    if (index === -1) return;
    at = { place: 'side', group: lower !== -1 ? 1 : 0, index };
  }
  const spot: PaneSpot = { ...at, ...(resting && { front: frontAt(state, session, at) === tabId, heir: tabId }) };
  // the last remembered last, so the bounds let the oldest go
  const spots = Object.fromEntries([...without(sessions[session], keyOf(pane)).slice(1 - PANES_PER_SESSION_MAX), [keyOf(pane), spot]]);
  sessions = Object.fromEntries([...without(sessions, session).slice(1 - PANE_SESSIONS_MAX), [session, spots]]);
  changed();
}

export interface PaneReturn {
  at: Place;
  front: boolean | null; // null: it was closed, so its opening shows it as a new pane's does
}

/** Where a pane being opened had been, if it was here before; asked once, as it opens. In front again only when nothing else was brought there meanwhile. */
export function takePlace(session: AppSessionId, pane: PaneName): PaneReturn | null {
  const spot = sessions[session]?.[keyOf(pane)];
  if (spot === undefined) return null;
  sessions = { ...sessions, [session]: Object.fromEntries(without(sessions[session], keyOf(pane))) };
  changed();
  const at: Place = spot.place === 'main' ? { place: 'main', pane: spot.group, index: spot.index } : { place: 'side', group: spot.group === 1 ? 'lower' : 'upper', index: spot.index };
  return { at, front: spot.front === undefined ? null : spot.front && (spot.heir ?? null) === frontAt(layout(), session, spot) };
}

// The tab that came to front as a pane in front went is not the person's choice: a spot knows it, so the pane can take its
// front back. When that tab goes too (several panes going together), the one after it.
function followHeirs(state: LayoutState): void {
  let next = sessions;
  for (const [session, spots] of Object.entries(sessions)) {
    for (const [key, spot] of Object.entries(spots)) {
      if (spot.front !== true || (spot.heir !== null && spot.heir !== undefined && standsIn(state, session as AppSessionId, spot.heir))) continue;
      const heir = frontAt(state, session as AppSessionId, spot);
      if (heir === (spot.heir ?? null)) continue;
      next = { ...next, [session]: { ...next[session], [key]: { ...spot, heir } } };
    }
  }
  if (next === sessions) return;
  sessions = next;
  changed();
}
const standsIn = (state: LayoutState, session: AppSessionId, id: string): boolean => {
  const strip = stripOfSpace(state, session);
  return (strip !== undefined && locateTab(strip, id) !== null) || [...sideGroups(state, session).upper.tabs, ...(sideGroups(state, session).lower?.tabs ?? [])].some((tab) => tab.id === id);
};

/** Reads the places once and keeps the file with them. What was remembered before the read answered wins over it. */
export function connectPanePlaces(client: MawsBridge): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    const value: PanePlaces = { version: 1, sessions };
    void client.invoke('layout.set', { key: PLACES_KEY, value }).then((result) => !result.ok && console.error(`[panes] layout.set ${PLACES_KEY} failed`, result.error));
  };
  changed = () => (timer ??= setTimeout(write, PLACES_WRITE_DELAY_MS));
  void client.invoke('layout.get', { key: PLACES_KEY }).then((result) => {
    const stored = result.ok && result.value !== null && result.value !== undefined ? PanePlacesSchema.safeParse(result.value.value) : null;
    if (stored?.success) sessions = { ...stored.data.sessions, ...sessions };
  });
  const off = useLayout.subscribe((state, before) => {
    if (state.main !== before.main || state.spaces !== before.spaces || state.panelBySession !== before.panelBySession || state.panelSurfaces !== before.panelSurfaces) followHeirs(state);
  });
  window.addEventListener('beforeunload', write);
  return () => {
    write();
    off();
    window.removeEventListener('beforeunload', write);
    changed = () => {};
  };
}

// Tests.
export const resetPanePlaces = (): void => void (sessions = {});

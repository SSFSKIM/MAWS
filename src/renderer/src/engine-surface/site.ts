// A render site as React holds it (R2): whether the session is attached as the engine's desktop surface (the status's
// `uiSurface` while its process is ready), the instance's answer, and the connection that re-asks a session's mounted
// instances when the engine invalidates them and forgets a session's answers when its surface goes. Mod client repair,
// U3: a session at rest keeps its last drawings (registry.ts), so its sites draw them as an attached session's do and ask
// nothing, a site with none kept drawing as no plugin hooked it; they go when the session is archived or removed.
import { useEffect, useMemo } from 'react';
import type { AskedSite, SurfaceViewport } from '@shared/engine/surface';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { connectModSaid, dropPast, forgetSaid, saidByPast } from './mod-said';
import { dropClients } from './client-instance';
import { heldPane } from './held-panes';
import { usePaneRosters } from './pane-roster';
import { connectPlacedRows } from './placed';
import { connectSavedDrawings } from './saved-drawings';
import { dropWaiting } from './wake';
import { useSurfaceViewport } from './viewport';
import { assistantDrawingKey, useAssistantDrawings } from './assistant-drawings';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { forgetRenderSiteRefusal, forgetSession, hookKey, invalidateSession, isResting, retainSite, restSession, setSiteProps, siteKey, stillTrue, useSurfaceAnswers, wokenSession, type SiteAnswer } from './registry';

const attachedNow = (status: EngineSessionStatus | undefined): boolean => status?.process === 'ready' && status.uiSurface !== undefined;

// Attached and live: the only state in which a site asks the engine.
export function useSurfaceLive(appSessionId: AppSessionId | null): boolean {
  return useSessions((s) => {
    if (appSessionId === null) return false;
    return attachedNow(s.engine.get(appSessionId));
  });
}

// U3: whether the session's mods draw here: attached, or at rest with drawings kept.
export function useSurfaceAttached(appSessionId: AppSessionId | null): boolean {
  const live = useSurfaceLive(appSessionId);
  const rested = useSurfaceAnswers((s) => appSessionId !== null && s.rested.has(appSessionId));
  return live || rested;
}

export interface SiteOptions {
  appSessionId: AppSessionId | null;
  component: AskedSite;
  instanceId: string;
  props: Record<string, unknown>;
  viewport?: SurfaceViewport;
  enabled?: boolean; // the site is on screen (default true)
  client?: MawsBridge;
}

// The instance's latest answer while the session's mods draw here, else null (draw MAWS's own).
export function useSurfaceSite({ appSessionId, component, instanceId, props, viewport, enabled = true, client = ipc }: SiteOptions): SiteAnswer | null {
  const envelope = useSurfaceViewport();
  viewport ??= envelope;
  const live = useSurfaceLive(appSessionId);
  const attached = useSurfaceAttached(appSessionId);
  const on = enabled && live && appSessionId !== null;
  const address = useMemo(() => (appSessionId === null ? null : { appSessionId, component, instanceId }), [appSessionId, component, instanceId]);
  const propsKey = JSON.stringify([props, viewport ?? null]);
  useEffect(() => (on && address ? retainSite(client, address) : undefined), [on, address, client]);
  useEffect(() => {
    if (on && address) setSiteProps(address, props, viewport);
    // `props` and `viewport` are read through their key, so an equal object built anew asks nothing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, address, propsKey]);
  const last = useSurfaceAnswers((s) => (address ? s.resting.get(siteKey(address)) : undefined));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `props` through its key, as above
  const resting = useMemo(() => stillTrue(component, last, props), [component, last, propsKey]);
  return useSurfaceAnswers((s) => {
    if (!enabled || !attached || !address) return null;
    if (live && s.hooked.get(hookKey(address.appSessionId, component)) === false) return UNHOOKED;
    return s.answers.get(siteKey(address)) ?? resting ?? (live ? null : UNHOOKED);
  });
}

const UNHOOKED: SiteAnswer = { tree: { type: 'engine', ref: 0 }, props: {}, rewritten: false, hooked: false };

export function useSurfaceHooked(appSessionId: AppSessionId | null, component: AskedSite): boolean | undefined {
  return useSurfaceAnswers((s) => appSessionId === null ? undefined : s.hooked.get(hookKey(appSessionId, component)));
}

// Live batches only (never a snapshot): an invalidate re-asks the session's mounted instances; a session whose status
// no longer carries the surface forgets its answers. UX wave U2b (the execution document, §E, "After a reload MAWS
// re-asks by itself"; check 1's C4: `reload_plugins` may push no invalidation): a status whose plugins were observed at
// another time than the last one this window knew for the session (a reload, a new launch's report) re-asks its
// mounted instances exactly as an invalidation does. What the window knows is the sessions store's, which both routes
// of a status fill: an event, and the snapshot of `engine.sessions` a window reads at its start for sessions already
// running (M5's fix wave 1), so the first reload after that snapshot is one too.
export function connectEngineSurface(client: MawsBridge = ipc): () => void {
  const observed = new Map<AppSessionId, string | null>();
  // Mounted rows must survive until React hands their presentation back to the detached renderer.
  // Unmounted surface drawings have no such owner and are cleared immediately.
  const clearInk = (id: AppSessionId) => {
    const drawings = useAssistantDrawings.getState();
    useTranscriptStore.getState().clearAssistantInk(id, 'surface', (row) => drawings.has(assistantDrawingKey(id, row)));
  };
  const forget = (id: AppSessionId) => {
    dropWaiting((address) => address.appSessionId === id);
    dropClients((site) => site.appSessionId === id);
    forgetSession(id);
    forgetSaid(id);
    clearInk(id);
  };
  const rest = (id: AppSessionId) => {
    if (useSessions.getState().records.get(id)?.archived) return forget(id);
    restSession(id);
  };
  const look = (engine: ReadonlyMap<AppSessionId, EngineSessionStatus>) => {
    for (const [id, status] of engine) {
      if (!attachedNow(status)) {
        if (observed.delete(id)) {
          rest(id);
          saidByPast(id);
        }
        continue;
      }
      const before = observed.get(id);
      if (before === undefined) {
        wokenSession(id);
        dropPast(id);
      }
      observed.set(id, status.pluginsObservedAt);
      if (before !== undefined && before !== status.pluginsObservedAt) invalidateSession(id);
    }
    for (const id of observed.keys()) {
      if (engine.has(id)) continue;
      // UX wave U2b (panel finding 2): a status gone from the store is a departed engine host's (`engine.hostState`
      // leaving ready, ipc/events.ts), which sends no `session.status` of the session's: its refusal goes with it
      observed.delete(id);
      forgetRenderSiteRefusal(id);
      rest(id);
      saidByPast(id);
    }
  };
  look(useSessions.getState().engine);
  const offSessions = useSessions.subscribe((s, prev) => {
    if (s.engine !== prev.engine) look(s.engine);
    if (s.records !== prev.records) for (const id of useSurfaceAnswers.getState().rested) if (!observed.has(id) && s.records.get(id)?.archived) forget(id);
  });
  const offRemoved = client.on('session.removed', ({ appSessionId }) => forget(appSessionId as AppSessionId));
  const offEvents = listenToLaunch(client, { kinds: ['plugin.invalidate'] }, { events({ how, appSessionId, events }) {
    if (how === 'whole') return; // what is drawn was asked for since
    const stale = events.filter((event) => event.kind === 'plugin.invalidate');
    if (stale.length === 0) return;
    // the mod client repair's U2: only the instances named, unless one of them names none
    const instances = stale.flatMap((event) => event.instances ?? []);
    invalidateSession(appSessionId as AppSessionId, stale.every((event) => event.instances !== undefined) ? instances : undefined);
  }, part() {} /* as the whole */, readAgain: (appSessionId) => invalidateSession(appSessionId) });
  const offStatus = client.on('session.status', ({ appSessionId, status }) => {
    if (!attachedNow(status)) {
      rest(appSessionId as AppSessionId);
      // U3: drawings kept at rest keep the rows they opened
      if (!useSurfaceAnswers.getState().rested.has(appSessionId as AppSessionId)) clearInk(appSessionId as AppSessionId);
    }
  });
  const offSaid = connectModSaid(client);
  // U5: a pane closed ends its live drawings, on screen or not; one of a session at rest waits for the next engine to open it
  const offPanes = usePaneRosters.subscribe(({ rosters }) =>
    dropClients((site) => site.component === 'Pane' && observed.has(site.appSessionId) && !isResting(site) && heldPane(site) === undefined && rosters.get(site.appSessionId)?.panes.some((pane) => pane.id === site.instanceId) === false));
  const offPlaced = connectPlacedRows(client);
  const offSaved = connectSavedDrawings(client);
  return () => {
    offSaved();
    offPanes();
    offSaid();
    offPlaced();
    offSessions();
    offRemoved();
    offEvents();
    offStatus();
  };
}

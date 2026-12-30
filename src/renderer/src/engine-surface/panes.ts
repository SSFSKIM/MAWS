// A plugin's panes in MAWS's panel (R2; charter D-9 as amended 2026-10-01, the waves plan's R2 rulings: "Pane as an X5
// panel tool per roster entry ('Plugin panes'), opened by the roster pushes and closed by `ui_close`"). The roster per
// session comes from the engine: read with `session.ui.panes` when a session becomes attached in this renderer (what a
// surface that places panes reads on mount), then followed through the live `plugin.panes` events; it is forgotten when
// the session's surface goes. Every roster change reconciles the session's `plugin-pane` tabs with it: a pane with no
// tab gets one (selected only when it is the pane the engine shows and its session is on screen), a tab whose pane left
// the roster closes without asking the engine, and a standing focus request selects and focuses its pane's tab.
// Session tabs, Binding 3 (the owner, 2026-12-22): a pane's tab does not go with its session's process. With no engine
// there it rests where it is. An engine awake a moment (`PANES_BACK_MS`) that does not have the pane is asked to draw it all
// the same (held-panes.ts): the tab stays where its mod does, and goes where it does not, or when the person closes it.
import type { PaneRoster } from '@shared/engine/surface';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { remoteUnavailableOf } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { requestCloseTab } from '../keymap/actions-runtime';
import { instanceOf, panelHost, registerPanelTool, setName, shownSession } from '../panel/host';
import { pageOpen, useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { mainInView, sessionOfSpace, sideInView, spaceKeys, toolRefs } from '../stores/spaces';
import { shortNames } from './pane-names';
import { connectPanePlaces, takePlace, rememberPlace, resetPanePlaces, type PaneName } from './pane-places';
import { panesClient, setPanesClient, usePaneRosters } from './pane-roster';
import { siteKey, type SiteAddress } from './registry';
import { heldPane, holdPane, letGo, letGoAll, useHeldPanes } from './held-panes';
import { useWaking } from './wake';
import { markDropped, PLUGIN_PANE_TOOL, pluginPaneTool, type PluginPaneParams, type PluginPaneState } from './PaneTool';

export { usePaneRoster, usePanes } from './pane-roster';

const paneTabs = (appSessionId: AppSessionId) => toolRefs(useLayout.getState(), appSessionId).filter((t) => t.toolId === PLUGIN_PANE_TOOL);
const stateOf = (tabId: string) => instanceOf(tabId)?.state as PluginPaneState | undefined;

// The pane a tab is of: its instance's, or, for one its space has not shown in this run, what its params hold.
const heldBy = (tabId: string): PluginPaneParams['pane'] | null => (useLayout.getState().panelParams[tabId] as Partial<PluginPaneParams> | undefined)?.pane ?? null;
const keptTitle = (tabId: string): string | undefined => heldBy(tabId)?.title;
const paneOf = (tabId: string): PluginPaneParams['pane'] | null => {
  const state = stateOf(tabId);
  if (state === undefined) return heldBy(tabId);
  return state.pane === null ? null : { ...state.pane, title: keptTitle(tabId) ?? state.pane.title };
};

// The tab showing `paneId` in the session's panel, if any.
export function paneTab(appSessionId: AppSessionId, paneId: string): string | null {
  return paneTabs(appSessionId).find((t) => paneOf(t.id)?.id === paneId)?.id ?? null;
}

// Every pane's tab called by the pane's title, else its id (the engine's own rule for a tab label), the plugin beside it in
// its tooltip and accessible name. The title is kept with the tab, which is called by it while its pane is at rest.
function nameTabs(appSessionId: AppSessionId): void {
  const panes = usePaneRosters.getState().rosters.get(appSessionId)?.panes ?? [];
  const named = paneTabs(appSessionId).flatMap(({ id }) => {
    const kept = paneOf(id);
    const open = panes.find((entry) => entry.id === kept?.id);
    const pane = open ?? kept;
    return pane === null ? [] : [{ id, pane, title: pane.title || pane.id, dialog: open?.closeOnEscape ?? heldBy(id)?.dialog === true }];
  });
  const short = shortNames(named.map(({ title }) => title));
  named.forEach(({ id, pane, title, dialog }, index) => {
    setName(id, { title, by: pane.plugin, short: short[index]! });
    if (keptTitle(id) !== title || (heldBy(id)?.dialog === true) !== dialog) useLayout.getState().setPanelParams(id, { pane: { plugin: pane.plugin, id: pane.id, title, ...(dialog && { dialog }) } });
  });
}
const nameAll = () => spaceKeys(useLayout.getState()).forEach((key) => { const session = sessionOfSpace(key); if (session !== null) nameTabs(session); });

// A new tab for a pane, where the person had the pane's last one. `returned`: it had one that went with its engine, and
// whether that one was in front; null for a pane opened anew.
function addPane(appSessionId: AppSessionId, { plugin, id }: PaneName, opts: { activate: boolean; asked?: 'agent' }): { tab: string; returned: boolean | null } {
  const back = takePlace(appSessionId, { plugin, id });
  const pane = { plugin, id };
  const tab = panelHost.addTool<PluginPaneParams>(PLUGIN_PANE_TOOL, { appSessionId, params: { pane }, ...(back !== null && { at: back.at }), ...opts });
  useLayout.getState().setPanelParams(tab, { pane });
  return { tab, returned: back?.front ?? null };
}

const addressOf = (appSessionId: AppSessionId, instanceId: string): SiteAddress => ({ appSessionId, component: 'Pane', instanceId });

// Selects the pane's tab, adding it when it has none. `asked`: a mod asked, not the person (UX wave U7b, Interfaces §F).
export function openPaneTab(appSessionId: AppSessionId, paneId: string, asked?: 'agent'): void {
  const tab = paneTab(appSessionId, paneId);
  if (tab !== null) return panelHost.selectTab(tab);
  const pane = usePaneRosters.getState().rosters.get(appSessionId)?.panes.find((p) => p.id === paneId);
  if (pane === undefined) return;
  addPane(appSessionId, pane, { activate: true, asked });
  nameTabs(appSessionId);
}

const said = new Map<AppSessionId, Set<string>>(); // the panes each session's engine has named since it started
const answered = new Map<AppSessionId, string>(); // the focus request each session's roster carried and this window answered
const shownSeen = new Map<AppSessionId, string | null>(); // the pane each session's last roster said the surface shows

// How long an engine just awake may take to open a pane that was at rest: the mods open theirs in turn as the session
// starts, some a moment after it says it is ready, and a tab that went and came back would shut the sidebar under the
// person's eyes. The tab waits at rest meanwhile, and as long as a press in it waits for its pane (wake.ts), so that it goes
// with the sentence that says so.
export const PANES_BACK_MS = 3_000;
const waits = new Map<AppSessionId, ReturnType<typeof setTimeout> | null>(); // null: that time is over
function stillOpening(appSessionId: AppSessionId): boolean {
  if (!waits.has(appSessionId)) {
    waits.set(appSessionId, setTimeout(() => {
      waits.set(appSessionId, null);
      reconcile(appSessionId);
    }, PANES_BACK_MS));
  }
  return waits.get(appSessionId) !== null;
}
function forgetWait(appSessionId: AppSessionId): void {
  clearTimeout(waits.get(appSessionId) ?? undefined);
  waits.delete(appSessionId);
}

function reconcile(appSessionId: AppSessionId): void {
  if (!useLayout.getState().hydrated) return; // the barrier passes hydration's tabs first; reconciled again once it has
  const roster = usePaneRosters.getState().rosters.get(appSessionId) ?? null;
  if (roster === null) return; // no engine: its panes' tabs rest where they are
  const open = new Set(roster.panes.map((p) => p.id));
  const named = said.get(appSessionId) ?? new Set();
  said.set(appSessionId, named);
  open.forEach((id) => named.add(id));
  const awake = isAttached(appSessionId);
  const kept = new Set<string>();
  for (const tab of paneTabs(appSessionId)) {
    const state = stateOf(tab.id);
    const pane = paneOf(tab.id);
    // a tab whose pane is there stays where it is, a restored one too (the window reloaded, its engine running on)
    if (pane !== null && open.has(pane.id) && !kept.has(pane.id)) {
      kept.add(pane.id);
      letGo(addressOf(appSessionId, pane.id));
      continue;
    }
    // The engine has no such pane. One it never named since it started was at rest: it may only not be open yet, or be one
    // its mod draws unopened; if the mod opens it later it takes this tab's place.
    const rested = pane !== null && !kept.has(pane.id) && !named.has(pane.id);
    if (rested) {
      const address = addressOf(appSessionId, pane.id);
      if (!awake || stillOpening(appSessionId) || useWaking.getState().has(siteKey(address))) continue;
      if (remoteUnavailableOf(appSessionId, 'session.ui.render') === null) holdPane(panesClient(), address, pane.title ?? pane.id);
      if (![undefined, 'gone'].includes(heldPane(address))) continue;
    }
    if (pane !== null && !kept.has(pane.id)) letGo(addressOf(appSessionId, pane.id));
    if (state) markDropped(state, rested);
    else if (pane !== null) rememberPlace(appSessionId, pane, tab.id, rested); // never shown in this run, so nothing asks it
    if (shownSession() === appSessionId) void requestCloseTab(tab.id); // the keyboard, if it was in there, goes where a close puts it
    else void panelHost.closeTab(tab.id);
  }
  // UX wave U7b (§N): not behind a page. Nor while a press at rest waits for its mod's place: the person is there, and the
  // panes other mods open as they start stay behind it
  const shown = shownSession() === appSessionId && !pageOpen(useLayout.getState());
  const selects = shown && ![...useWaking.getState()].some((place) => place.startsWith(`${appSessionId}\u0000`));
  for (const pane of roster.panes) {
    if (kept.has(pane.id)) continue;
    const { tab, returned } = addPane(appSessionId, pane, { activate: false, asked: 'agent' });
    // in front where it was before its engine went; else, as a new one, when it is the pane the engine shows: one opened
    // this long after the start was asked for, or its tab would still be there (`stillOpening`)
    if (returned === true || (selects && pane.id === roster.shownId)) panelHost.selectTab(tab, { focus: false });
  }
  nameTabs(appSessionId);
  // the engine moved the shown pane (a plugin's open or show of one that already has a tab): on screen, its tab is
  // selected, the keyboard left where it is (a focus request is the roster's own field); only on a change, so an
  // unchanged roster never overrides the person's own selection
  const previous = shownSeen.get(appSessionId);
  shownSeen.set(appSessionId, roster.shownId);
  if (selects && roster.shownId !== null && previous !== undefined && previous !== roster.shownId && kept.has(roster.shownId)) {
    const tab = paneTab(appSessionId, roster.shownId);
    const layout = useLayout.getState();
    if (tab !== null && ![...mainInView(layout), ...sideInView(layout)].some((ref) => ref.id === tab)) panelHost.selectTab(tab, { focus: false });
  }
  // a plugin's `$.ui.open({ focus: true })`: honoured on screen (its tab selected, its body takes the keyboard and says
  // so), refused for a session this window does not show
  const request = roster.focusRequestedId;
  if (request === null) {
    answered.delete(appSessionId);
    return;
  }
  if (answered.get(appSessionId) === request) return;
  answered.set(appSessionId, request);
  // P5 O7 M8: a session on another machine reached over RL2 is not offered the pane commands; its tab still opens
  const answers = remoteUnavailableOf(appSessionId, 'session.ui.paneFocus') === null;
  if (shown && open.has(request)) {
    openPaneTab(appSessionId, request, 'agent');
    if (answers) void panesClient().invoke('session.ui.paneFocus', { appSessionId, id: request });
  } else if (answers) void panesClient().invoke('session.ui.paneFocus', { appSessionId, id: null });
}

function setRoster(appSessionId: AppSessionId, roster: PaneRoster | null): void {
  usePaneRosters.setState((s) => {
    const rosters = new Map(s.rosters);
    if (roster === null) rosters.delete(appSessionId);
    else rosters.set(appSessionId, roster);
    return { rosters };
  });
  if (roster === null) {
    answered.delete(appSessionId);
    shownSeen.delete(appSessionId);
    said.delete(appSessionId);
    forgetWait(appSessionId);
    letGoAll(appSessionId);
  }
  reconcile(appSessionId);
}

const isAttached = (appSessionId: AppSessionId): boolean => {
  const status = useSessions.getState().engine.get(appSessionId);
  return status?.process === 'ready' && status.uiSurface !== undefined;
};

// Registers the tool (never unregistered: a registration's disposer closes the tool's tabs, which StrictMode's effect
// replay would do) and follows the rosters. Returns the disconnect.
export function connectPluginPanes(client: MawsBridge = ipc): () => void {
  setPanesClient(client);
  registerPanelTool(pluginPaneTool);
  const offPlaces = connectPanePlaces(client);
  const attached = new Set<AppSessionId>();
  const pushed = new Map<AppSessionId, number>(); // pushes seen per session, so a read older than a push is dropped
  let disposed = false; // a read this connection made after it was replaced (a remount) never applies
  const read = (appSessionId: AppSessionId) => {
    if (remoteUnavailableOf(appSessionId, 'session.ui.panes') !== null) return reconcile(appSessionId); // P5 O7 M8: its pushes alone say its roster
    const before = pushed.get(appSessionId) ?? 0;
    void client.invoke('session.ui.panes', { appSessionId }).then((result) => {
      if (disposed || !result.ok || !attached.has(appSessionId) || (pushed.get(appSessionId) ?? 0) !== before) return;
      setRoster(appSessionId, result.value);
    });
  };
  const follow = () => {
    const now = new Set([...useSessions.getState().engine.keys()].filter(isAttached));
    for (const id of now) {
      if (attached.has(id)) continue;
      attached.add(id);
      read(id);
    }
    // The host reads panes before initialization reaches ready, so a pushed roster need never enter `attached`.
    for (const id of new Set([...attached, ...usePaneRosters.getState().rosters.keys()])) {
      if (now.has(id)) continue;
      const process = useSessions.getState().engine.get(id)?.process;
      if (!attached.has(id) && (process === 'starting' || process === 'initializing')) continue;
      attached.delete(id);
      pushed.delete(id);
      setRoster(id, null);
    }
  };
  if (useLayout.getState().hydrated) nameAll();
  follow();
  const offSessions = useSessions.subscribe((s, prev) => {
    if (s.engine !== prev.engine) follow();
  });
  const offLayout = useLayout.subscribe((s, prev) => {
    if (!s.hydrated || prev.hydrated) return;
    nameAll();
    for (const id of usePaneRosters.getState().rosters.keys()) reconcile(id);
  });
  // each telling's last roster is the one that stands
  const hear = (id: AppSessionId, events: readonly SessionEvent[]) => {
    const process = useSessions.getState().engine.get(id)?.process;
    if (process === 'exiting' || process === 'exited') return; // a buffered batch cannot revive the ended surface
    let latest: PaneRoster | null = null;
    for (const event of events) if (event.kind === 'plugin.panes') latest = { panes: event.panes, shownId: event.shownId, focusedId: event.focusedId, focusRequestedId: event.focusRequestedId };
    if (latest === null) return;
    pushed.set(id, (pushed.get(id) ?? 0) + 1);
    setRoster(id, latest);
  };
  const offEvents = listenToLaunch(client, { kinds: ['plugin.panes'] }, {
    events: ({ appSessionId, events }) => hear(appSessionId, events),
    part: ({ appSessionId, launch }) => hear(appSessionId, launch.events), // the newest list is in it, however old
    readAgain: (appSessionId) => void (attached.has(appSessionId) && read(appSessionId)), // another machine's has no read: the launch, told next, says its last one
  });
  const offWaking = useWaking.subscribe(() => {
    for (const id of usePaneRosters.getState().rosters.keys()) reconcile(id);
  });
  const offHeld = useHeldPanes.subscribe((held, before) => {
    if ([...held].some(([key, state]) => state === 'gone' && before.get(key) !== 'gone')) for (const id of usePaneRosters.getState().rosters.keys()) reconcile(id);
  });
  return () => {
    disposed = true;
    offHeld();
    letGoAll(null);
    offWaking();
    offPlaces();
    offSessions();
    offLayout();
    offEvents();
    for (const id of [...waits.keys()]) forgetWait(id);
  };
}

// Tests.
export function resetPaneRosters(): void {
  usePaneRosters.setState({ rosters: new Map() });
  answered.clear();
  said.clear();
  for (const id of [...waits.keys()]) forgetWait(id);
  shownSeen.clear();
  resetPanePlaces();
  setPanesClient(ipc);
}

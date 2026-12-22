// Which sessions are on screen (residue *Unread*; §5.7): a session is visible while its conversation, in its own space or
// as a guest in another's, is the active tab of a pane or of the open right sidebar, the main region is not covered by a
// maximized panel or a sheet, the window has the focus (the in-app browser holding the keys included:
// ../app/window-active.ts, ticket 979) and the page is visible. Every change
// is reported to main as `session.setVisible`, which the source turns into the unread rule and `lastSeen`. A session
// tab with no record yet (an unstarted session) is reported once its record arrives. E3: a side thread the Side pane
// draws is visible too while the panel is open on its parent, maximized or not (the pane publishes it only while its
// tab is selected), or the thread's unread mark would never clear. P2-E1: so is the thread a comment card draws while
// its host is on screen (the card publishes it only then). P3-G (§D1.3): a floating panel covers the main region as a
// maximized one does, and the floating card draws the shown session on screen while it is open (not as its pill).
// P4-B3: likewise the main split's card, whose pane is not on screen while it floats. UX wave U7b (its execution
// document, §N): behind a page nothing is on screen, of the main area, the side column or a card; behind the Settings
// dialog everything is, as under any dialog. Performance under load M12 (board 951): what the page draws goes to main as
// `attention.onScreen` too, for the engine host's release of a quiet follow: drawn while the page is not hidden, focused
// or not; this machine's sessions alone. M14 (board 951) reads it for the idle release as well; what is attended main
// reads from the native window's focus, which the browser view holding the keys does not take away
// (src/main/sessions/on-screen.ts).
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { MawsBridge } from '@shared/ipc/schema';
import { isAddress, machineOf } from '@shared/machine/address'; // board 951
import { isWindowActive, onWindowActivity } from '../app/window-active'; // ticket 979
import { ipc } from '../ipc/client';
import { surfaceSession } from '../panel/surface-model';
import { pageOpen, useLayout, type LayoutState } from '../stores/layout';
import { SIDE_TOOL_ID } from '../side/actions';
import { activeTab, currentSet, floatingPane } from '../stores/layout-model';
import { sideInView, toolInView } from '../stores/spaces';
import { useSessions } from '../stores/sessions';
import { isRemoteLaneB } from '../lane-b/remote-session'; // P5 O7 M2
import { showRemote } from '../lane-b/remote-reading'; // P5 O8 M6a
import { sideChildrenShown, useSidePane } from '../side/store'; // E3
import { useCommentCard } from '../side/card/store'; // P2-E1
import { mainAreaOnScreen } from '../app/shell-view';
import { inputOf } from '../triage/places'; // the attention sidebar
import { show } from '../triage/shown';
import { cardHost, openCardSession, useFloatingCard } from '../shell/floating'; // P3-G

export function visibleSessions(
  layout: LayoutState,
  records: ReadonlyMap<AppSessionId, SessionRecord>,
  windowActive: boolean,
  sideChildren: ReadonlyMap<AppSessionId, AppSessionId> = new Map(), // E3: parent → the child its Side pane draws
  purpose: 'reading' | 'mounted' = 'reading',
): Set<AppSessionId> {
  const visible = new Set<AppSessionId>();
  if (!windowActive || pageOpen(layout)) return visible;
  const { main } = layout;
  const context = surfaceSession(layout);
  const mainShown = mainAreaOnScreen(layout, window.innerWidth); // the shell's own reading: false under a sheet too
  // Overview covers the main conversations, not independent side threads. Keep the underlying
  // feed warm, but neither report it as viewed nor mark an arrival read until the user returns.
  if ((purpose === 'mounted' || !layout.overviewOpen) && mainShown) {
    const set = currentSet(main); // W12: the strips show the current set
    const floated = floatingPane(set); // P4-B3: a pane that yielded into the split's card is not on screen; its card is
    set.panes.forEach((pane, i) => {
      const tab = pane.tabs.find((t) => t.id === pane.activeTabId);
      if (i !== floated && tab?.kind === 'session' && records.has(tab.appSessionId)) visible.add(tab.appSessionId);
    });
  }
  // A conversation in the open right sidebar is read there, its session's own chat or a guest (session tabs, Binding 4)
  for (const tab of sideInView(layout)) if (tab.kind === 'session' && records.has(tab.appSessionId)) visible.add(tab.appSessionId);
  // E3 start: the open panel shows the session of the focused pane's active tab (a file tab's included, C5's region),
  // maximized or not; the child its Side pane draws is on screen
  if (toolInView(layout, SIDE_TOOL_ID)) {
    const child = context === null ? undefined : sideChildren.get(context);
    if (child !== undefined && records.has(child)) visible.add(child);
  }
  // E3 end
  // P2-E1 start (2026-10-09): the thread a comment card draws on screen (its host visible); read from the card's store.
  // A main tab's card is covered by Overview as the panes are: mounted, not read; a side column's card is not covered.
  const card = useCommentCard.getState().shownThread;
  const coveredCard = purpose === 'reading' && layout.overviewOpen && card?.mode === 'tab';
  if (card !== null && !coveredCard && records.has(card.child)) visible.add(card.child);
  // P2-E1 end
  // Peers M3: the peers whose conversation a Peers drill-in draws on screen (it publishes one only then)
  for (const peer of useCommentCard.getState().shownPeers.keys()) if (records.has(peer)) visible.add(peer);
  // P3-G start: the session the open floating card draws (either card, P4-B3). The split's card holds a main
  // conversation, so under Overview it stays mounted but is not read, as the panes are.
  const floating = openCardSession(layout);
  const coveredSplit = purpose === 'reading' && layout.overviewOpen && cardHost(layout) === 'split';
  if (floating !== null && !coveredSplit && (mainShown || cardHost(layout) !== 'split') && records.has(floating)) visible.add(floating);
  // P3-G end
  return visible;
}

export function connectVisibility(client: MawsBridge = ipc, stores = { layout: useLayout, sessions: useSessions, side: useSidePane /* E3 */ }): () => void {
  let viewing: AppSessionId | null = null;
  let reported = new Set<AppSessionId>();
  let onScreen = ''; // board 951: the last `attention.onScreen`, joined
  const tellOnScreen = (shown: Iterable<AppSessionId>) => {
    const input = { shown: [...shown].filter((id) => isAddress(id) && machineOf(id) === client.localMachine).sort() };
    const key = JSON.stringify(input);
    if (key === onScreen) return;
    onScreen = key;
    void client.invoke('attention.onScreen', input).then((result) => {
      if (!result.ok) console.warn('[shell] attention.onScreen failed', result.error);
    });
  };
  // P5 O7 M2: a lane B session on another machine is marked in this app's memory instead (lane-b/read-marks.ts): its read
  // marks are the owner's on that machine's index until O8 M6 keys them per member, and `session.setVisible` is not offered
  // over its link. P5 O8 M6a: on a machine that keeps each member's own reading, coming on screen marks it read there too
  // (lane-b/remote-reading.ts)
  const send = (appSessionId: AppSessionId, visible: boolean) => {
    if (isRemoteLaneB(appSessionId)) return showRemote(appSessionId, visible, client);
    void client.invoke('session.setVisible', { appSessionId, visible }).then((result) => {
      if (!result.ok) console.warn('[shell] session.setVisible failed', result.error);
    });
  };

  const update = () => {
    const layout = stores.layout.getState();
    const windowActive = isWindowActive();
    const next = visibleSessions(layout, stores.sessions.getState().records, windowActive, sideChildrenShown(stores.side.getState()));
    tellOnScreen(visibleSessions(layout, stores.sessions.getState().records, document.visibilityState === 'visible', sideChildrenShown(stores.side.getState()), 'mounted')); // board 951: focused or not
    // P5 O8 M6a (Task 3's review, H2): the set is published before any send, since a send can change what this follows (a
    // remote session shown read at once is a records change) and the nested update must find it reported already
    const before = reported;
    reported = next;
    show(next, (id) => inputOf(id) ?? { lookAt: null, addressedAt: null }); // the attention sidebar: before main is told of the look, which moves it
    for (const id of before) if (!next.has(id)) send(id, false);
    for (const id of next) if (!before.has(id)) send(id, true);
    const front = layout.focusedPlace === 'main' ? [activeTab(layout.main)] : sideInView(layout);
    const focused = front.flatMap((tab) => (tab?.kind === 'session' && next.has(tab.appSessionId) ? [tab.appSessionId] : []))[0] ?? null;
    if (viewing !== focused) {
      viewing = focused;
      void client.invoke('attention.viewing', { appSessionId: focused });
    }
  };

  const offLayout = stores.layout.subscribe((state, before) => {
    if (state.overviewOpen !== before.overviewOpen || state.shown !== before.shown || state.focusedPlace !== before.focusedPlace || state.panelHome !== before.panelHome || state.main !== before.main || state.regions !== before.regions || state.panelPinned !== before.panelPinned || state.panelBySession !== before.panelBySession || state.panelActiveNoSession !== before.panelActiveNoSession || state.panelSurfaces !== before.panelSurfaces || state.knownSession !== before.knownSession || state.destination !== before.destination) update();
  });
  const offSessions = stores.sessions.subscribe((state, before) => state.records !== before.records && update());
  const offSide = stores.side.subscribe((state, before) => state.panes !== before.panes && update()); // E3
  const offCard = useCommentCard.subscribe((state, before) => (state.shownThread !== before.shownThread || state.shownPeers !== before.shownPeers) && update()); // P2-E1; Peers M3: shownPeers
  const offFloating = useFloatingCard.subscribe((state, before) => state.closed !== before.closed && update()); // P3-G
  const offWindow = onWindowActivity(update);
  window.addEventListener('resize', update); // a narrow window's side column is a sheet over main
  update();
  return () => {
    offLayout();
    offSessions();
    offSide(); // E3
    offCard(); // P2-E1
    offFloating(); // P3-G
    offWindow();
    window.removeEventListener('resize', update);
    for (const id of reported) send(id, false);
    void client.invoke('attention.viewing', { appSessionId: null });
    tellOnScreen([]); // board 951
  };
}

import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { pageOpen, useLayout, type LayoutState } from '../stores/layout';
import { currentSet, floatingPane } from '../stores/layout-model';
import { chatId } from '../stores/spaces';
import { isSavedShown, useIsSavedShown } from '../lane-b/saved-copy'; // RW5
import { useSessions, type SessionsState } from '../stores/sessions';
import { surfaceSession, surfaceTabs } from '../panel/surface-model';
import { cardsFitBeside, cardsPlace, isWideColumn, narrowAutomatic, shellGeometry, type CardsPlace } from './shell-geometry';
import { useWindowWidth } from './regions';

// What the shell shows for now, none of it kept. The cards: `cardsOverlay`, opened over the main area in too little room;
// `cardsFolded`, put away beside a tab, so the line over it stands for them; `cardsOver`, the session whose cards are open
// over the tab in view.
export interface ShellView { sidebarOverlay: boolean; cardsOverlay: boolean; cardsFolded: boolean; cardsOver: AppSessionId | null; fleetSidebar: boolean }
export const useShellView = create<ShellView>(() => ({ sidebarOverlay: false, cardsOverlay: false, cardsFolded: false, cardsOver: null, fleetSidebar: false }));
// The Fleet page folds the sidebar away while it is open beside it (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// "The page"), whatever the person has stored, which stands again when they leave; `fleetSidebar`, that they had it shown there.
const onFleet = (state: Pick<LayoutState, 'destination'>): boolean => state.destination?.kind === 'taskBoard';
useLayout.subscribe((state, before) => onFleet(state) !== onFleet(before) && useShellView.getState().fleetSidebar && useShellView.setState({ fleetSidebar: false }));
export { WIDE_SURFACES } from './shell-geometry';
// A column is wide while a tool of `WIDE_SURFACES` is among the tabs in view; its width is the one remembered for that class.
export function shellGeometryOf(state: LayoutState, width: number, fleetSidebar = useShellView.getState().fleetSidebar) {
  const tabs = surfaceTabs(state, surfaceSession(state));
  const regions = onFleet(state) ? { ...state.regions, sidebar: { ...state.regions.sidebar, collapsed: !fleetSidebar } } : state.regions;
  return shellGeometry(regions, width, tabs.length > 0, isWideColumn(tabs), state.panelWidths, narrowAutomatic(tabs));
}

// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Decision Log 35): whether the main area is
// on screen. Three things take it off screen and keep it mounted (the shell's main section inert, or its wrapper behind a
// page invisible and inert): the side column maximized or floating over it, the side column as a sheet over a narrow
// window, and a page covering it. A main-area file tab's framed file reads it, and draws no element while it is false.
export const mainAreaOnScreen = (state: LayoutState, width: number): boolean => {
  const geometry = shellGeometryOf(state, width);
  return !pageOpen(state) && !geometry.mainHidden && !geometry.sheet;
};
export function useShellGeometry() {
  const width = useWindowWidth();
  const state = useLayout();
  const fleetSidebar = useShellView((s) => s.fleetSidebar);
  return shellGeometryOf(state, width, fleetSidebar);
}

// UX wave U8b (UC-9, §C.2): the cards now, from the one place their rule's inputs are gathered. The shell's column, the
// line over a tab, the Session cards icon and `toggleSessionCards` read this and nothing else, so none of them can say
// the cards are drawn while another says they are not. `session`: the session they speak of
// (`cardColumnSession`); `place`: where they are (`cardsPlace`), as if no page were open; `placed`, whether the column
// keeps its place (the shell mounts it and pads the main area by it: UX wave U7b, M5, decision 4); `shown`, whether that
// column is drawn: a page hides it without taking its place (decision 2). `roomBeside`: with a tab in view, whether the
// column would stand beside it were it not put away.
export interface CardColumn { session: AppSessionId | null; sessionTab: boolean; room: number; place: CardsPlace | null; placed: boolean; shown: boolean; roomBeside: boolean }
// The column speaks of a session that has a record in this window, or of another machine's terminal session that is
// only listed (it has the column's slots, its running work and its listing's card, and none of the cards a record feeds).
// RW5: and of one drawn from the copy this Mac kept of it (`saved`), so that the column is there with the conversation,
// and not once its machine answers, which would move what the person reads.
export const cardsSpeakOf = (sessions: Pick<SessionsState, 'records' | 'listed'>, session: AppSessionId | null, saved: boolean): boolean =>
  session !== null && (sessions.records.has(session) || sessions.listed.get(session)?.lane === 'A' || (saved && sessions.listed.has(session)));
// The session the cards speak of: the one whose space is shown, as the right side's tabs and icons do, whatever tab of it
// is in front (the spec's Binding 1). None while another session's conversation is in front in its place, beside which the cards
// would read as that session's.
export function cardColumnSession(state: Pick<LayoutState, 'main' | 'shown'>): AppSessionId | null {
  const { shown } = state;
  if (shown === null) return null;
  const front = state.main.panes.map((pane) => pane.tabs.find((tab) => tab.id === pane.activeTabId));
  if (front.some((tab) => tab?.id === chatId(shown))) return shown;
  return front.some((tab) => tab?.kind === 'session') ? null : shown;
}
type CardFacts = { known: boolean; opened: boolean; folded: boolean; pageOpen: boolean };
function cardFactsNow(state: LayoutState): CardFacts {
  const view = useShellView.getState();
  return { known: cardsSpeakOf(useSessions.getState(), cardColumnSession(state), isSavedShown(cardColumnSession(state))), opened: view.cardsOverlay, folded: view.cardsFolded, pageOpen: pageOpen(state) };
}
export function cardColumnNow(state: LayoutState, width: number, facts: CardFacts = cardFactsNow(state)): CardColumn {
  const session = cardColumnSession(state);
  const sessionTab = session !== null && facts.known;
  const geometry = shellGeometryOf(state, width);
  const room = width - geometry.sidebar;
  const set = currentSet(state.main);
  const beside = { room, panel: geometry.panel, panes: set.panes.length - (floatingPane(set) === null ? 0 : 1), mainOnScreen: !geometry.mainHidden && !geometry.sheet };
  const tabsInView = surfaceTabs(state, surfaceSession(state)).length;
  const place = cardsPlace({ speaks: sessionTab, tabsInView, collapsed: state.regions.panel.collapsed, ...beside, opened: facts.opened, folded: facts.folded });
  const placed = place === 'column' || place === 'over';
  return { session, sessionTab, room, place, placed, shown: placed && !facts.pageOpen, roomBeside: tabsInView > 0 && cardsFitBeside(beside) };
}
// The hook: subscribed to every fact `cardColumnNow` reads, and handing them to it.
export function useCardColumn(): CardColumn {
  const width = useWindowWidth();
  const state = useLayout();
  const session = cardColumnSession(state);
  const saved = useIsSavedShown(session);
  const known = useSessions((s) => cardsSpeakOf(s, session, saved));
  const opened = useShellView((s) => s.cardsOverlay);
  const folded = useShellView((s) => s.cardsFolded);
  return cardColumnNow(state, width, { known, opened, folded, pageOpen: pageOpen(state) });
}

export function showSidebar() {
  const fleetSidebar = onFleet(useLayout.getState());
  if (!fleetSidebar) useLayout.getState().setSidebar({ collapsed: false });
  useShellView.setState({ sidebarOverlay: true, fleetSidebar });
}
export function toggleSidebar() {
  const state = useLayout.getState();
  const geometry = shellGeometryOf(state, window.innerWidth);
  if (geometry.sidebarAside) useShellView.setState((s) => ({ sidebarOverlay: !s.sidebarOverlay }));
  else if (onFleet(state)) useShellView.setState((s) => ({ fleetSidebar: !s.fleetSidebar }));
  else state.setSidebar({ collapsed: !state.regions.sidebar.collapsed });
}

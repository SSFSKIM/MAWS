import type { LayoutRegions, PanelTabRef, PanelWidths } from '@shared/ipc/schema/layout';

// UX wave U8b (O-09, X-165): the side column remembers two widths, one while it shows a reading tool or a terminal and
// one otherwise. A terminal opens wide, like Review (the owner's answer, the execution document's Decision Log 23).
export const WIDE_SURFACES = new Set(['review', 'files', 'browser', 'terminal']);
export const isWideColumn = (inView: readonly PanelTabRef[]): boolean => inView.some((tab) => WIDE_SURFACES.has(tab.toolId));
// The automatic width of a column for any other tool (a wide one's, `WIDE_SURFACES`, is 60 % of the room).
export const NARROW_AUTOMATIC_WIDTH = 360;
// A pull request reads from about 390 px on (docs/doperpowers/specs/2026-12-22-pull-requests-design.md); the drawing's width.
const PULL_AUTOMATIC_WIDTH = 520;
export const narrowAutomatic = (inView: readonly PanelTabRef[]): number => (inView.some((tab) => tab.toolId === 'pull-request') ? PULL_AUTOMATIC_WIDTH : NARROW_AUTOMATIC_WIDTH);

// UX2: the approved mockup's 240px sidebar, content-sized surfaces, and temporary narrow-window yielding.
// Rendering never writes the user's remembered widths or collapse preference. UX wave U8b: the column's preferred width
// is the one remembered for its class (`widths`), or the automatic one; `regions.panel.width` is build F's and not read.
export function shellGeometry(regions: LayoutRegions, width: number, hasSurface: boolean, wide: boolean, widths: Pick<PanelWidths, 'wide' | 'narrow'>, narrow = NARROW_AUTOMATIC_WIDTH) {
  const open = hasSurface && !regions.panel.collapsed;
  const sidebarAside = width < 700 || (width < 1100 && open);
  const sidebar = regions.sidebar.collapsed || sidebarAside ? 0 : Math.min(480, Math.max(200, regions.sidebar.width));
  const sheet = width < 700 && open;
  const mainHidden = open && (regions.panel.maximized || regions.panel.floating);
  const room = width - sidebar;
  const panelMax = Math.max(280, room - 360);
  const automatic = wide ? Math.round(room * 0.6) : narrow;
  const preferred = (wide ? widths.wide : widths.narrow) ?? automatic;
  const panel = !open ? 0 : mainHidden ? room : sheet ? Math.max(280, width - 24) : Math.max(280, Math.min(panelMax, preferred));
  const columns = mainHidden ? `${sidebar}px 0px minmax(0, 1fr)` : `${sidebar}px minmax(0, 1fr) ${sheet ? 0 : panel}px`;
  // With no rail to absorb the traffic lights a short header clips even the active title.
  // Stack the dock below the window header instead of taking width from either reading pane.
  const sharedHeader = mainHidden || (open && !sheet && width - panel < 480);
  const chrome = sheet || sharedHeader ? width : width - panel;
  return { sidebar, sidebarAside, sheet, mainHidden, panel, panelMax, columns, chrome, sharedHeader };
}

// Where a session's cards are (UX wave U8b, UC-9; docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 1). The
// one rule, pure, a function of the facts it is given; `cardColumnNow` in `shell-view.ts` gathers them, and every reader
// asks through it. The cards never go because a tab opened: `column`, a column of their own at the main area's right
// (between the chat and an open tab); `over`, that column laid over the main area, which the person opened in too little
// room; `line`, one line over the tab in view that opens them over it; null, no cards: the right side is closed, no
// session is in view, or nothing asked for them in too little room.
export const CARD_COLUMN_WIDTH = 296; // the cards' column, its padding and its edge
export const CARD_COLUMN_ROOM = 960; // with no tab in view: the room right of the sidebar a chat and the column take
export const CHAT_BESIDE_CARDS = 540; // with a tab in view: what the chat keeps when both stand beside it, each pane of a split its own
export type CardsPlace = 'column' | 'over' | 'line';
export interface CardsFacts {
  speaks: boolean; // a session in view the cards can speak of
  tabsInView: number; // the side column's
  collapsed: boolean; // the person closed the right side
  room: number; // right of the sidebar
  panel: number; // the side column's own width
  panes: number; // side by side in the main area
  mainOnScreen: boolean; // no sheet, maximized or floating side column over the chat
  opened: boolean; // the person opened the cards in too little room, with no tab in view
  folded: boolean; // the person put the cards away beside a tab: the line stands for them
}
export function cardsPlace({ speaks, tabsInView, collapsed, room, panel, panes, mainOnScreen, opened, folded }: CardsFacts): CardsPlace | null {
  if (!speaks || collapsed) return null;
  if (tabsInView === 0) return room >= CARD_COLUMN_ROOM ? 'column' : opened ? 'over' : null;
  return cardsFitBeside({ room, panel, panes, mainOnScreen }) && !folded ? 'column' : 'line';
}
/** Whether a chat of its own width stands beside both an open tab and the cards. */
export const cardsFitBeside = ({ room, panel, panes, mainOnScreen }: Pick<CardsFacts, 'room' | 'panel' | 'panes' | 'mainOnScreen'>): boolean =>
  mainOnScreen && room - panel - CARD_COLUMN_WIDTH >= CHAT_BESIDE_CARDS * Math.max(1, panes);

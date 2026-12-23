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

// UX wave U8b (UC-9; its execution document, Interfaces §C.2): whether the card column is shown. Pure, a function of the
// facts it is given; `cardColumnNow` in `shell-view.ts` gathers them, and every reader asks through it. `sessionTab`:
// the tab in front is a session's the column can speak of; `tabsInView`: the side column's; `room`: right of the
// sidebar; `opened`: the person opened the cards in too little room; `pageOpen`: a page hides the column (U7).
export const CARD_COLUMN_ROOM = 960;
export function cardColumnShown(input: { sessionTab: boolean; tabsInView: number; collapsed: boolean; room: number; opened: boolean; pageOpen: boolean }): boolean {
  return input.sessionTab && input.tabsInView === 0 && !input.collapsed && !input.pageOpen && (input.room >= CARD_COLUMN_ROOM || input.opened);
}

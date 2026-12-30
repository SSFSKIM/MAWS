// The layout store (C5 execution document, Renderer stores; §4.1: layout state lives in the renderer, persistence is
// main's through `layout.*`). Since session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md) it holds a space
// for every session: `main`, `regions.panel` and `panelWidths` are the shown space's, `spaces` the others', and the side
// tabs of each are where they were (`panelBySession`). The transitions are the pure functions of `spaces.ts` and
// `layout-model.ts`; every act here lands one of their results in one write. Reading `layout.json` is `layout-read.ts`'s,
// and writing it `layout-persist.ts`'s, which this module never imports (`layout-stored.ts` says why).
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import {
  CARD_IDS,
  CARDS_OPEN_DEFAULT,
  LAYOUT_DEFAULTS,
  PANEL_GROUPS_DEFAULT,
  MAIN_CARD_PREFIX,
  type CardId,
  type ClosedTab,
  type Destination,
  type FloatingCardSize,
  type LayoutRegions,
  type PanelGroups,
  type PanelSessionState,
  type PanelSurfaces,
  type PanelWidths,
  type PanelTabRef,
  type Strip,
  type TabRef,
  type TabTarget,
} from '@shared/ipc/schema/layout';
import { machineOf } from '@shared/machine/address';
import type { DepartureMark, Departures } from '@shared/machine/departures';
import type { MachineRef } from '@shared/machine/ref';
import * as model from './layout-model';
import * as space from './spaces';
import { sameJson, sameRefs } from './side-scopes';
import { clampShare, groupOf, sideGroups, surfaceRefs, surfaceSession, surfaceTabs, type SideGroupName } from '../panel/surface-model'; // UX wave U8b
import { isWideColumn, shellGeometry } from '../app/shell-geometry'; // UX wave U8b
import type { SettingsSection } from '../settings-tab/SettingsView'; // UX wave U7b: a type only, so no view loads with the store
import { readLayout, type ReadOptions, type Unstored } from './layout-read';
import type { StoredSpace } from '@shared/layout/spaces';
import { restoreSpace, storedSpace } from './spaces-stored';
import { openProjectOf } from './layout-stored';

export { groupsAfterMove } from './side-scopes';
export { storedLayout } from './layout-stored';
export { PANEL_WIDTHS_DEFAULT } from './spaces';

type Pane = 0 | 1;

export interface LayoutState {
  regions: LayoutRegions; // `regions.panel`: the shown space's
  // The session whose space is shown; null: the home space.
  shown: AppSessionId | null;
  // The shown space's main area, with the tabs closed in it. Everything that draws the main area reads this; what may be
  // dropped, closed or followed is asked of every space (`spaces.ts`'s `heldTabs`).
  main: Strip;
  // Every space kept that is not shown.
  spaces: ReadonlyMap<space.SpaceKey, space.ParkedSpace>;
  // The sessions shown, the last first (⌃Tab's list, ⌘W's way back; the first few count as open for main).
  recent: AppSessionId[];
  // The place the keyboard or a press last was in: the main area, or the right sidebar.
  focusedPlace: space.PlaceName;
  // The right sidebar's group the keyboard, a press or an act on a tab last was in.
  focusedGroup: SideGroupName;
  // The tools shown in every session (D-10): from the main area, and from the right sidebar.
  mainPins: PanelTabRef[];
  panelPinned: PanelTabRef[];
  panelBySession: Map<AppSessionId, PanelSessionState>;
  // The home space's own side tabs.
  panelHome: PanelTabRef[];
  // The home space's selected side tab. A session's own selection is in `panelBySession`.
  panelActiveNoSession: string | null;
  // P4-B3 (its Decision Log 22; X5 as amended): what each panel tool persisted of a tab, by panel tab id
  // (`panelTools.params`), handed back as the restored instance's `init.params`.
  panelParams: Record<string, unknown>;
  panelSurfaces: PanelSurfaces;
  // UX wave U8b (its execution document, Interfaces §A and §B): the lower group of each scope that has one
  // (`panelTools.groups`), the side column's two remembered widths (`panelTools.widths`), and the open folding cards
  // (`cards.open`).
  panelGroups: PanelGroups;
  panelWidths: PanelWidths;
  cardsOpen: CardId[];
  // Hydration's live record/intent resolver.
  knownSession(appSessionId: AppSessionId): boolean;
  hydrated: boolean;
  // A New chat opened on another machine belongs to the member who chose it. Its own space stays on disk,
  // but no tab of it (including a guest in another space) is part of another member's layout.
  withheldSpaces: ReadonlyMap<AppSessionId, StoredSpace>;
  showChats(visible: (id: AppSessionId) => boolean): void;
  unstored: Unstored | null; // what hydration left the file without (`persistLayout` reads it, nothing else)
  // The tab being dragged (P4-B3, X38; its Decision Log 16), from either place, or a session's row. Transient; the drop
  // targets decide acceptance from it (`shell/transfer.ts`).
  dragging: { source: space.PlaceName; tabId: string } | { source: 'session'; appSessionId: AppSessionId } | null;
  // UX wave U7b (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, Interfaces §F; the wave's
  // UC-12): the page open beside the sidebar in place of the tabs (stored under `destination`), and the Settings dialog
  // (never stored). Each is apart from the strip: opening or closing either leaves `main` as it
  // is, and every act that brings a tab to the front (`commitShown`) closes both in the write that lands it.
  destination: Destination | null;
  settings: { section: SettingsSection | null; target?: 'resign' } | null;
  openDestination(target: Destination): void; // replaces an open one; the same kind again changes only its fields; closes the dialog
  closeDestination(): void;
  openSettings(section?: SettingsSection, target?: 'resign'): void; // over the tabs or a page; open already: only a section that is given changes
  closeSettings(): void;
  closeFront(): boolean; // ⌘W: the dialog if it is open, else the page; false when neither was
  // `settle` runs once the reads are in, before `known` is first asked and the early changes are captured (debt wave 5:
  // the shell drains its batched record events there, and the removals that makes are replayed with the rest).
  // P5 O6 M5: `rekeyOf` answers what a project key from before M5 (a project's address) becomes (`model.RekeyOf`); every
  // expanded row keyed by one migrates at hydration and again at `rekeyProjects`.
  // P5 O6 M2 (M6's scene): `titleOf` answers a held session's title, which its tabs keep (`refreshTabTitles`).
  hydrate(client: MawsBridge, known: (appSessionId: AppSessionId) => boolean, opts?: ReadOptions): Promise<void>;
  // Opens a tab, or brings it forward where it stands. A session goes to its space (`openSession`). A file, a page, a diff or
  // an agent opens in its own session's space, shown or not; anything else in the shown one, or in `space`.
  // `activate: false` brings nothing forward.
  openTab(ref: TabTarget, opts?: { pane?: model.PaneTarget; activate?: boolean; space?: space.SpaceKey }): void;
  // Goes to a session's space, shown as it was left (Binding 5). `here`: the session's conversation as a tab of the shown space
  // instead, at `to` or in the main area; for an explicit act alone (⌘-click, "Open here", a drop, "+").
  openSession(appSessionId: AppSessionId, opts?: { here?: boolean | space.Place }): void;
  // Goes to a space: a session's, or the home space (null).
  goTo(session: AppSessionId | null): void;
  // The session's own chat in view in its space, which is shown: for a visit for something in it (a notification, a link to a message).
  goToChat(session: AppSessionId): void;
  // The session shown before this one; one that is `passed` over is not gone back to (after an archive, an archived one).
  goBackFrom(session: AppSessionId, passed?: (session: AppSessionId) => boolean): void;
  // P5 O6 M2 (M6's scene): session tabs take their sessions' titles where they differ (the shell calls it when records
  // change); nothing differs, nothing changes, so nothing is written.
  refreshTabTitles(): void;
  // P5 O6 M5 ("Migrating project-keyed state"): the sidebar's expanded rows still keyed from before M5 migrate, as far as
  // `rekeyOf` now knows (the shell calls it when a machine's projects arrive). Before hydration, nothing: hydration
  // migrates what it reads.
  rekeyProjects(): void;
  // Closes a tab of the shown space, or of `at`. The own chat never closes. A tool closes through the panel host, which asks it first.
  closeTab(id: string, opts?: { remember?: boolean; at?: space.SpaceKey }): void;
  retargetTab(id: string, target: TabTarget): void; // cua #90: the tab shows `target` in its place, wherever it is
  // An unstarted chat that began on another machine: its space, shown or not, is `to`'s from now on (`space.handedOver`).
  handOver(from: AppSessionId, to: AppSessionId): void;
  // The tab closed last in the shown space, back where it was; what came back, for the caller to give its focus.
  reopenClosed(): ClosedTab | null;
  // Moves a tab of the shown space, or of `at` (Binding 1): the same tab, in another place. False when the move is refused.
  moveTo(id: string, to: space.Place, at?: space.SpaceKey): boolean;
  moveTab(id: string, toPane: Pane, index: number): void; // within the main area
  reorderTab(id: string, index: number): void;
  selectTab(n: number): void;
  cycleTab(delta: 1 | -1): void; // the focused place's tabs
  activateTab(id: string): void; // in either place
  togglePinned(id: string): void;
  splitWithActive(): void;
  // U13a (rule 7; the plan's §C): `focusPane` follows where the keyboard or a press already is (a pane's focus and
  // pointer capture, the compact composer, a pane's own cycle); `showPane` is a pane the person chose (`pane.focusOther`,
  // the split card's float, dock, open and close). They make the same change of the strip; only `showPane` is an act
  // that shows the tabs (`shown`).
  focusPane(i: Pane): void;
  focusPlace(place: space.PlaceName, group?: SideGroupName): void;
  showPane(i: Pane): void;
  setSplitRatio(r: number): void;
  // P4-B3 (X37): the split's float, `model.floatSplit` / `model.dockSplit`. P4-B3x: `foldPanel`
  // (Expand's) also folds an open right panel in the same change, marking the float as its fold (`reconcileFold`).
  floatSplit(sessionTabId: string, opts?: { foldPanel?: boolean }): void;
  dockSplit(): void;
  // A session removed: its space goes, and its tabs in every other. What was unsaved in it moves to the home space
  // (`registerUnsaved`).
  dropSession(appSessionId: AppSessionId): void;
  // P5 O6 M4 ("The layout across machines"): run after the first snapshot of each of a machine's link generations. The
  // machine's tabs and panel states whose session `knownSession` (hydration's) no longer knows go, as hydration drops a
  // local one's: what that machine does not list, unless the registered retention keeps it. Before hydration, nothing:
  // hydration judges every tab against what is known then. `gone` says which of them went: one its machine only leaves out
  // of its list is archived, and stays. After a first start a file or page of one that went is kept, in the home space:
  // the older build's strip held it whatever became of its session.
  settleMachine(machine: MachineRef, gone?: (sessions: AppSessionId[]) => Promise<ReadonlySet<AppSessionId>>): Promise<void>;
  // RW11 H3 (../ipc/departures.ts): what became of the org's machines, told once: `mark` is stored in the write that holds
  // what it cleared. The tabs, spaces and folder rows of a removed machine go; what is unsaved in them moves to the home
  // space, as when a session is removed. What `holds` answers for stays: a session (`tab` null), with its chat alone, or a
  // tab. Which machines lost a tab.
  tellDepartures(told: Departures, mark: DepartureMark, holds: (space: space.SpaceKey, tab: TabRef | null) => boolean): MachineRef[];
  departed: DepartureMark | null;
  // A patch, or an updater for a change that depends on the sidebar it lands on (an early one is replayed over the
  // hydrated value, not the default it was made against).
  setSidebar(patch: Partial<LayoutRegions['sidebar']> | ((sidebar: LayoutRegions['sidebar']) => Partial<LayoutRegions['sidebar']>)): void;
  // P3-G (§D1.1): every writer of the panel's state comes here, which keeps `floating` and `maximized` exclusive and both
  // off while collapsed (`panelAfter`).
  setPanel(patch: Partial<LayoutRegions['panel']>): void;
  // P3-G (§D1.2): brings the main area back from under the right sidebar: a maximized or floating one docks, and one that
  // stands as a sheet over a narrow window closes (an open or a visit whose tab stands in main).
  revealMain(): void;
  // P3-G (§D1.5): the floating card's size over a panel tab (its id, or 'summary'), or (P4-B3) the split card's over a
  // main tab (`mainCardKey`); entries of tabs no longer open in a panel list or in main are dropped and at most
  // FLOATING_CARD_SIZES_MAX kept, the oldest first out.
  setFloatingCardSize(key: string, size: FloatingCardSize): void;
  // A tool of a space shown in every session, in the place it stands, or in that space alone again (D-10).
  setPanelTabPinned(appSessionId: AppSessionId | null, tabId: string, pinned: boolean): void;
  // The panel host's `onChange` (PanelHostProps): pinned refs go to `panelPinned` (D-10), the rest to the space's own list.
  // UX wave U8b (M2): maintenance of the refs only: what is in view changes by `showSurfaceTab` and its kin alone, and every
  // scope the change reaches is repaired (`repairScope`). M3: `opts.group` 'lower' places the refs the write adds in the
  // writer's lower group, when its scope has one.
  setPanelTabs(appSessionId: AppSessionId | null, next: PanelSessionState, opts?: { group?: SideGroupName }): void;
  // A tool instance's new tab put into a place of a session's space, the space shown or not (the panel host).
  placeTab(appSessionId: AppSessionId | null, tab: TabRef, to: space.Place, activate: boolean): void;
  // Tool instances gone from every place that holds them; `remember`: kept for Reopen closed tab in the space given.
  removeTools(ids: ReadonlySet<string>, remember?: space.SpaceKey): void;
  // A tool instance takes the id and declaration of another where it stands (the panel host's barrier).
  replaceTool(id: string, ref: PanelTabRef): void;
  // A tool of `session`'s space in view where it stands, the space shown or not; the sidebar opens for a tab in it.
  revealTab(session: AppSessionId | null, tabId: string): void;
  toggleSurfacePin(toolId: string): void; // the icon-row preference, separate from the tools shown in every session
  effectivePanelTabs(appSessionId: AppSessionId | null): PanelTabRef[]; // a space's side tabs, the ones shown in every session first
  panelTabsOf(appSessionId: AppSessionId): PanelTabRef[];
  updatePanelTabs(appSessionId: AppSessionId, fn: (refs: PanelTabRef[]) => PanelTabRef[], opts?: { activate?: string; group?: SideGroupName }): void;
  // P4-B3 (Decision Log 22): a tool's persistable params for one of its tabs, null clearing them. Every write keeps only
  // the params of tools some space holds, and the tab written (whose instance exists before its ref is written).
  setPanelParams(tabId: string, params: unknown): void;
  setDragging(dragging: LayoutState['dragging']): void;
  // UX wave U8b (Interfaces §B): the acts that change what the side column has in view, these and only these. Each reads
  // the scope through `sideGroups` and writes `stacks`, the selection and the lower entry together.
  showSurfaceTab(appSessionId: AppSessionId | null, tabId: string): void; // in view in its own group; a hidden column is shown, each group with its remembered tab
  hideSurfaces(appSessionId: AppSessionId | null): void; // stacks[scope] = []; the selection and the lower entry kept
  moveSurfaceTab(appSessionId: AppSessionId | null, tabId: string, to: 'upper' | 'lower'): void;
  setGroupShare(appSessionId: AppSessionId | null, share: number): void; // clamped to 0.2..0.8
  setPanelWidth(px: number | null): void; // the width in use (wide or narrow) and regions.panel.width; null: automatic again
  setCardOpen(card: CardId, open: boolean): void;
}

// P5 O6 M2: a held session's title, undefined for a session the page does not hold
export type TitleOf = (appSessionId: AppSessionId) => string | undefined;
const WAIT: model.RekeyOf = () => 'wait';

// What of a space must outlive its session's removal, which cannot be refused: a tab with unsaved work answers the tab the
// home space takes in its place (a file's, in the main area's form), any other null. Each kind of work answers for itself
// (`tools/code/files/tabs.ts`, `shell/unsaved.ts`).
export type Unsaved = (tab: TabRef, session: AppSessionId) => TabRef | null;
const unsaved = new Set<Unsaved>();
export function registerUnsaved(fn: Unsaved): () => void {
  unsaved.add(fn);
  return () => void unsaved.delete(fn);
}
function outliving(tab: TabRef, session: AppSessionId): TabRef | null {
  for (const fn of unsaved) {
    const kept = fn(tab, session);
    if (kept !== null) return kept;
  }
  return null;
}

// The person opened something that belongs to a session whose space is not shown (from its conversation, a guest here): it
// is there and nothing came forward, so the shell says where it went.
let elsewhere: ((session: AppSessionId) => void) | null = null;
export function registerElsewhere(fn: (session: AppSessionId) => void): () => void {
  elsewhere = fn;
  return () => {
    if (elsewhere === fn) elsewhere = null;
  };
}
/** Says that an act of the person's landed in `session`'s space, unless that is the one shown or the act was not theirs. */
export function landedIn(session: AppSessionId | null): void {
  if (session !== null && quiet === 0 && session !== useLayout.getState().shown) elsewhere?.(session);
}

// P3-G (§D1.1): the panel after a patch. Collapsing clears both maximized and floating; floating or maximizing clears
// the other and shows a collapsed panel (the action table's transitions, §D1.2).
type PanelRegionState = LayoutRegions['panel'];
export function panelAfter(panel: PanelRegionState, patch: Partial<PanelRegionState>): PanelRegionState {
  const next = { ...panel, ...patch };
  if (patch.collapsed === true) return { ...next, maximized: false, floating: false };
  if (patch.floating === true) return { ...next, collapsed: false, maximized: false };
  if (patch.maximized === true) return { ...next, collapsed: false, floating: false };
  return next;
}

// U13a (the plan's §B): the id of the tab in front, the active tab of the focused pane; '' while that pane is empty.
export const frontOf = (state: Pick<LayoutState, 'main'>): string => model.activeTab(state.main)?.id ?? '';

// ---- UX wave U7b: the page and the dialog (its execution document, Interfaces §F and §N) -------------------------------

/** The logical answer the readers of §N ask: a page is open, so nothing behind it is on screen. It decides the size of nothing and unmounts nothing a page hides: what is hidden stays mounted at its box (M5, decision 2). */
export const pageOpen = (state: Pick<LayoutState, 'destination'>): boolean => state.destination !== null;

/** What the person is looking at: 'settings', 'page:<kind>', a project's list and a machine's page by whose it is too, or the shown space and its tab in front. */
export function placeOf(state: Pick<LayoutState, 'shown' | 'main' | 'destination' | 'settings'>): string {
  if (state.settings !== null) return 'settings';
  if (state.destination !== null) {
    const at = state.destination.kind === 'machine' ? state.destination.ref : openProjectOf(state.destination);
    return `page:${state.destination.kind}${at === null ? '' : `:${at}`}`;
  }
  return `${space.shownKey(state)} ${frontOf(state)}`;
}

/** The tab an act of the person's applies to when the act shows nothing: the tab in front, or null while a page covers it (§N, the second table). */
export const tabOnScreen = (state: Pick<LayoutState, 'main' | 'destination'>): TabRef | null => (pageOpen(state) ? null : (model.activeTab(state.main) ?? null));

// The side column docked: neither maximized nor floating, its width and collapsed as they were.
const docked = (r: LayoutRegions): LayoutRegions => (r.panel.maximized || r.panel.floating ? { ...r, panel: { ...r.panel, maximized: false, floating: false } } : r);

// The main area with nothing of the right sidebar over it: docked, and closed where the window is so narrow that the shell
// draws it as a sheet.
function uncovered(state: Pick<LayoutState, 'regions' | 'panelWidths' | 'shown'> & Parameters<typeof surfaceTabs>[0]): LayoutRegions {
  const regions = docked(state.regions);
  const inView = surfaceTabs(state, surfaceSession(state));
  const { sheet } = shellGeometry(regions, window.innerWidth, inView.length > 0, isWideColumn(inView), state.panelWidths);
  return sheet ? { ...regions, panel: panelAfter(regions.panel, { collapsed: true }) } : regions;
}

let quiet = 0;
/** Runs `run` as something that is not the person's act: a tab it brings to the front closes neither the page nor the dialog. It holds only for what runs synchronously inside it. */
export function quietly<T>(run: () => T): T {
  quiet += 1;
  try {
    return run();
  } finally {
    quiet -= 1;
  }
}

export const FLOATING_CARD_SIZES_MAX = 64;
// The panel tab key of the resting summary (no tab selected), in `regions.floatingCard`.
export const SUMMARY_CARD_KEY = 'summary';
// P4-B3 (its Decision Log 10): the key of the split card's size over a main tab (the pane beside the card), pruned with
// the open main tabs as a panel tab's key is with the panel lists.
export const mainCardKey = (tabId: string): string => `${MAIN_CARD_PREFIX}${tabId}`;


// A summary is no longer a panel surface. If the current context has no tool to show, main keeps its place;
// hidden refs, params and sizing preferences remain available when that surface is opened again.
function surfaceRegions(state: LayoutState): LayoutRegions {
  const { regions } = state;
  if (!state.hydrated || (!regions.panel.floating && !regions.panel.maximized) || surfaceTabs(state, surfaceSession(state)).length > 0) return regions;
  return { ...regions, panel: { ...regions.panel, floating: false, maximized: false } };
}

// Build F's automatic width, which `regions.panel.width` holds while this build's width in use is automatic (Interfaces §G).
export const F_AUTOMATIC_WIDTH = LAYOUT_DEFAULTS.regions.panel.width;
// The class of the side column's width now: wide while a tool of `WIDE_SURFACES` is among the tabs in view (`shellGeometryOf`).
export const panelWidthClass = (state: Parameters<typeof surfaceTabs>[0] & Pick<LayoutState, 'shown'>): 'wide' | 'narrow' => (isWideColumn(surfaceTabs(state, surfaceSession(state))) ? 'wide' : 'narrow');

const HELD: readonly (keyof space.Held)[] = ['shown', 'main', 'regions', 'panelWidths', 'spaces', 'recent', 'mainPins', 'panelPinned', 'panelHome', 'panelBySession', 'panelActiveNoSession', 'panelParams', 'panelSurfaces', 'panelGroups'];
/** What an act changed of the spaces, as a patch: one write for the whole of it. */
const patchOf = (before: space.Held, after: space.Held): Partial<space.Held> => Object.fromEntries(HELD.flatMap((key) => (before[key] === after[key] ? [] : [[key, after[key]]])));

export function createLayoutStore() {
  return create<LayoutState>()((write, get) => {
    const set = (patch: Partial<LayoutState>) => write((state) => ({ ...patch, regions: surfaceRegions({ ...state, ...patch }) }));
    // Acts made before the persisted layout is read (a row click, a card, a menu action or a new session racing the first
    // read) apply at once and are kept, then replayed over what was read, so hydration never wipes what the person just
    // did. After hydration an act simply applies.
    let early: ((state: space.Held) => space.Held)[] = [];
    let titleOf: TitleOf = () => undefined;
    const titled = (state: space.Held): space.Held => {
      const main = model.titleTabs(state.main, titleOf);
      return main === state.main ? state : { ...state, main };
    };
    type Also = Partial<Pick<LayoutState, 'destination' | 'settings' | 'focusedPlace'>>;
    // Every act on the spaces lands here, in one write with what it closes (`also`).
    // `tab`: the tab the act is on, whose group is the one used from now on when it is in the right sidebar.
    const act = (change: (state: space.Held) => space.Held, also?: Also, tab?: string) => {
      const state = get();
      if (!state.hydrated) early.push(change);
      const next = titled(change(state));
      const focusedGroup = (tab === undefined ? null : groupOf(sideGroups(next, next.shown), tab)) ?? state.focusedGroup;
      const patch = { ...patchOf(state, next), ...(focusedGroup === state.focusedGroup ? null : { focusedGroup }) };
      if (also !== undefined || Object.keys(patch).length > 0) set({ ...patch, ...also });
    };
    // UX wave U7b ("At hydration", rules 1 and 2): what the person did before the layout was read. `pageEarly`: a page
    // opened or closed; `shownEarly`: an act that shows a tab, outside `quietly`.
    let pageEarly = false;
    let shownEarly = false;
    // U13a (rule 7; the plan's §C and its table): every act that brings a tab to the front lands here, and nothing else
    // does; it stands for the act, whether or not the spaces change with it. U7b: it closes the page and the dialog in the
    // same write, unless it runs inside `quietly` (an agent's or a mod's act, Interfaces §F).
    const show = (change: (state: space.Held) => space.Held, also?: Also, tab?: string) => {
      if (quiet > 0) return act(change);
      if (!get().hydrated) shownEarly = true;
      act(change, { destination: null, settings: null, ...also }, tab);
    };
    const withRegions = (state: space.Held, change: (r: LayoutRegions) => LayoutRegions): space.Held => {
      const regions = change(state.regions);
      if (regions === state.regions) return state;
      const { main, panel } = space.reconcileFold(state.main, { main: state.main, panel: regions.panel });
      return { ...state, main, regions: panel === regions.panel ? regions : { ...regions, panel } };
    };
    const inMain = (change: (main: Strip) => Strip) => (state: space.Held) => space.writeMain(state, space.shownKey(state), change);
    // UX wave U8b: a card opened or folded before the stored folds are read is replayed over them likewise.
    const earlyCards: ((open: CardId[]) => CardId[])[] = [];
    // P5 O6 M5: hydration's answer to what a pre-M5 project key becomes, and this machine (for `'other'`)
    let rekeyOf: model.RekeyOf = WAIT;
    let archived: (session: AppSessionId) => boolean = () => false;
    let visible: (id: AppSessionId) => boolean = () => true;
    const forReader = (held: space.Held) => {
      const withheldSpaces = new Map(get().withheldSpaces);
      for (const [id, saved] of withheldSpaces) if (visible(id)) {
        held = restoreSpace(held, id, saved, visible);
        withheldSpaces.delete(id);
      }
      const sessions = new Set([...space.spaceKeys(held).flatMap((key) => space.sessionOfSpace(key) ?? []), ...held.recent]);
      for (const { tab } of space.heldTabs(held)) if (tab.kind === 'session') sessions.add(tab.appSessionId);
      for (const id of sessions) if (!visible(id)) {
        const saved = storedSpace(held, id);
        if (saved !== null) withheldSpaces.set(id, saved);
        held = space.withoutSession(held, id);
      }
      const live = space.heldToolIds(held);
      const panelParams = Object.fromEntries(Object.entries(held.panelParams).filter(([id]) => live.has(id)));
      return { ...held, panelParams, withheldSpaces };
    };
    let divided = false; // this run began with a first start (`LayoutRead.divided`)
    let localMachine: MachineRef | null = null;
    const rekeyRegions = (r: LayoutRegions): LayoutRegions => {
      if (localMachine === null) return r;
      const expandedProjects = model.rekeyExpanded(r.sidebar.expandedProjects, rekeyOf, localMachine);
      return sameJson(expandedProjects, r.sidebar.expandedProjects) ? r : { ...r, sidebar: { ...r.sidebar, expandedProjects } };
    };
    // The space a tab opens in: its own session's, else the shown one.
    const spaceFor = (state: space.Held, ref: TabTarget): space.SpaceKey => model.sessionOfTab(ref) ?? space.shownKey(state);
    // A tab opened in a space: brought forward where it stands, else put into the main area. A file there takes the line
    // and the session of this open (C8's tenth ask).
    const openIn = (state: space.Held, key: space.SpaceKey, ref: TabTarget, { pane, activate = true }: { pane?: model.PaneTarget; activate?: boolean }): space.Held => {
      const tab = model.toRef(ref);
      const place = space.placeOfTab(state, key, tab.id);
      if (place === null) return space.placed(space.withSpace(state, key), key, tab, { place: 'main', pane }, activate);
      const updated = place === 'main' ? space.writeMain(state, key, (main) => model.openTab(main, ref, { activate: false })) : space.withSideTab(state, key, tab);
      return activate ? space.reveal(updated, key, tab.id) : updated;
    };
    return {
      regions: LAYOUT_DEFAULTS.regions,
      shown: null,
      main: LAYOUT_DEFAULTS.main,
      spaces: new Map(),
      recent: [],
      focusedPlace: 'main',
      focusedGroup: 'upper',
      mainPins: [],
      panelPinned: LAYOUT_DEFAULTS.panelPinned,
      panelBySession: new Map(),
      panelHome: [],
      panelActiveNoSession: null,
      panelParams: {},
      panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} },
      panelGroups: PANEL_GROUPS_DEFAULT, // UX wave U8b
      panelWidths: space.PANEL_WIDTHS_DEFAULT,
      cardsOpen: [...CARDS_OPEN_DEFAULT],
      knownSession: () => true,
      hydrated: false,
      withheldSpaces: new Map(),
      showChats(allow) {
        visible = allow;
        if (get().hydrated) set(forReader(get()));
      },
      unstored: null,
      dragging: null,
      destination: null,
      settings: null,
      departed: null,

      async hydrate(client, known, opts = {}) {
        set({ knownSession: known });
        rekeyOf = opts.rekeyOf ?? WAIT;
        titleOf = opts.titleOf ?? titleOf;
        archived = opts.archived ?? archived;
        localMachine = client.localMachine;
        const read = await readLayout(client, (id) => !visible(id) || known(id), { ...opts, rekey: rekeyRegions });
        divided = read.divided;
        const acts = early;
        early = [];
        const held = titled(acts.reduce((state, change) => change(state), read.held));
        const cardsOpen = earlyCards.splice(0).reduce((open, change) => change(open), read.cardsOpen); // the branch review's finding 3
        const destination = pageEarly ? get().destination : shownEarly ? null : read.destination;
        const view = forReader({ ...held, panelParams: { ...held.panelParams, ...get().panelParams } });
        set({ ...view, cardsOpen, destination, departed: read.departed, hydrated: true });
        read.write(get(), (unstored) => set({ unstored }));
      },

      openTab(ref, opts = {}) {
        if (ref.kind === 'session') {
          if (opts.activate === false) return act((state) => space.withSpace(state, ref.appSessionId));
          return get().openSession(ref.appSessionId);
        }
        const key = opts.space ?? spaceFor(get(), ref);
        const change = (state: space.Held) => openIn(state, key === space.shownKey(get()) ? space.shownKey(state) : key, ref, opts);
        if (opts.activate === false) return act(change);
        if (key === space.shownKey(get()) || !get().hydrated) return show(change, { focusedPlace: 'main' });
        act(change);
        landedIn(space.sessionOfSpace(key));
      },
      openSession(appSessionId, { here = false } = {}) {
        if (here === false) return get().goTo(appSessionId);
        show((state) => space.openGuest(state, appSessionId, here === true ? undefined : here), { focusedPlace: here !== true && here.place === 'side' ? 'side' : 'main' }, space.chatId(appSessionId));
      },
      goTo: (session) => show((state) => space.visit(state, space.spaceKeyOf(session)), session === get().shown ? {} : { focusedPlace: 'main' }),
      goToChat(session) {
        const inSide = space.placeOfTab(get(), session, space.chatId(session)) === 'side';
        show((state) => space.reveal(space.visit(state, session), session, space.chatId(session)), { focusedPlace: inSide ? 'side' : 'main' }, space.chatId(session));
        if (!inSide) get().revealMain();
      },
      goBackFrom(session, passed) {
        // not a visit: a page over the space stays (a session archived from a page's list), and the space under it changes
        act((state) => (state.shown === session ? space.visit(state, space.before(state, session, passed)) : state), get().shown === session ? { focusedPlace: 'main' } : undefined);
      },
      // Called on every records change, so nothing is set (and no subscriber woken) when nothing changes.
      refreshTabTitles() {
        if (!get().hydrated) return;
        const main = model.titleTabs(get().main, titleOf);
        if (main !== get().main) set({ main });
      },
      rekeyProjects() {
        if (!get().hydrated) return;
        const regions = rekeyRegions(get().regions);
        if (regions !== get().regions) set({ regions });
      },
      closeTab: (id, { remember = true, at } = {}) => act((state) => space.closed(state, at ?? space.shownKey(state), id, { remember })),
      retargetTab: (id, target) => act((state) => space.retargetedAll(state, id, target)), // cua #90
      handOver: (from, to) => act((state) => space.handedOver(state, from, to, (tab) => outliving(tab, from))),
      reopenClosed() {
        const back = space.reopened(get(), space.shownKey(get()));
        if (back === null) return null;
        show(() => {
          const { params, tab } = back.entry;
          return params === undefined ? back.state : { ...back.state, panelParams: { ...back.state.panelParams, [tab.id]: params } };
        }, { focusedPlace: back.entry.place }, back.entry.tab.id);
        return back.entry;
      },
      moveTo(id, to, at = space.shownKey(get())) {
        const state = get();
        if (space.placeOfTab(state, at, id) === null || space.moveRefusal(state, id, to.place, at) !== null) return false;
        const move = (s: space.Held) => space.moved(s, id, to, at);
        if (at === space.shownKey(state)) show(move, { focusedPlace: to.place }, id);
        else act(move); // nothing comes forward for another session's space
        return true;
      },
      moveTab: (id, toPane, index) => show(inMain((main) => model.moveTab(main, id, toPane, index)), { focusedPlace: 'main' }),
      reorderTab(id, index) {
        const at = model.locateTab(get().main, id);
        if (at !== null) get().moveTab(id, at.pane, index);
      },
      selectTab: (n) => show(inMain((main) => model.selectTab(main, n)), { focusedPlace: 'main' }),
      cycleTab(delta) {
        if (get().focusedPlace === 'main') return show(inMain((main) => model.cycleTab(main, delta)));
        show((state) => space.cycledSide(state, delta));
      },
      activateTab: (id) => show((state) => space.reveal(state, space.shownKey(state), id), { focusedPlace: space.placeOfTab(get(), space.shownKey(get()), id) ?? get().focusedPlace }, id),
      togglePinned: (id) => act(inMain((main) => (model.allTabs(main).some((tab) => tab.id === id && tab.kind === 'tool') ? main : model.togglePinned(main, id)))),
      splitWithActive: () => show(inMain(model.splitWithActive)),
      focusPane(i) {
        if (get().focusedPlace !== 'main') set({ focusedPlace: 'main' });
        act(inMain((main) => model.focusPane(main, i)));
      },
      focusPlace(focusedPlace, focusedGroup = get().focusedGroup) {
        if (get().focusedPlace !== focusedPlace || get().focusedGroup !== focusedGroup) set({ focusedPlace, focusedGroup });
      },
      showPane: (i) => show(inMain((main) => model.focusPane(main, i)), { focusedPlace: 'main' }),
      setSplitRatio: (r) => act(inMain((main) => model.setSplitRatio(main, r))),
      floatSplit(sessionTabId, opts = {}) {
        // P4-B3x: Expand's fold, over an open panel and a float that happens (not one the model refuses or docks), lands
        // with the float in one change (the collapse clears a maximized or floating panel too). An open panel means no
        // fold stands, so any fold in the result is this one. Before the layout is read nothing folds: nothing is on
        // screen to expand.
        const { main: before, regions: r, hydrated } = get();
        const folded = model.floatSplit(before, sessionTabId, { foldedPanel: true });
        if (opts.foldPanel && hydrated && !r.panel.collapsed && model.foldOf(folded) !== null) act((state) => ({ ...state, main: folded, regions: { ...r, panel: panelAfter(r.panel, { collapsed: true }) } }));
        else act(inMain((main) => model.floatSplit(main, sessionTabId)));
      },
      dockSplit: () => act(inMain(model.dockSplit)),
      dropSession(appSessionId) {
        if (get().withheldSpaces.has(appSessionId)) {
          const withheldSpaces = new Map(get().withheldSpaces);
          withheldSpaces.delete(appSessionId);
          set({ withheldSpaces });
        }
        act((state) => space.withoutSession(state, appSessionId, (tab) => outliving(tab, appSessionId), archived));
      },
      async settleMachine(machine, gone) {
        const state = get();
        if (!state.hydrated) return;
        const sessions = new Set<AppSessionId>([...space.spaceKeys(state).flatMap((key) => space.sessionOfSpace(key) ?? []), ...state.recent]);
        for (const { tab } of space.heldTabs(state)) if (tab.kind === 'session' || tab.kind === 'agent') sessions.add(tab.appSessionId);
        const unlisted = [...sessions].filter((id) => machineOf(id) === machine && !state.knownSession(id));
        if (unlisted.length === 0) return;
        const left = gone === undefined ? new Set(unlisted) : await gone(unlisted);
        const keep = (tab: TabRef) => (divided && tab.kind !== 'session' && tab.kind !== 'agent' && tab.kind !== 'tool' ? tab : null);
        for (const id of unlisted) if (left.has(id) && !get().knownSession(id)) act((s) => space.withoutSession(s, id, (tab) => outliving(tab, id) ?? keep(tab), archived));
      },

      tellDepartures(told, mark, holds) {
        const lost: MachineRef[] = [];
        const withheldSpaces = new Map(get().withheldSpaces);
        for (const [ref, { is }] of told) {
          if (is !== 'removed') continue;
          const machine = ref as MachineRef;
          const before = space.heldTabs(get()).length;
          const moved = new Set<string>();
          // one session after another: what is unsaved in two of them is handed from the first to the second. Those with words
          // of the person's last, the one shown before the others, which come into its space: nothing else lists them any more
          const ids = space.sessionsOn(get(), machine);
          const held = new Set(ids.filter((id) => holds(id, null)));
          const left = new Set([...ids.filter((id) => !held.has(id)), ...held]);
          while (left.size > 0) {
            const [next] = left;
            const now = get().shown;
            const id = held.has(next!) && now !== null && left.has(now) ? now : next!;
            left.delete(id);
            const [stays, shown] = [held.has(id), now === id];
            act((s) => {
              const at = space.shownKey(s);
              const [place, front] = [space.placeOfTab(s, at, space.chatId(id)), [...space.mainInView(s), ...space.sideInView(s)].some((tab) => tab.id === space.chatId(id))];
              const without = space.withoutSession(s, id, (tab) => {
                const kept = outliving(tab, id);
                if (kept !== null) moved.add(kept.id);
                return kept;
              }, archived);
              return !stays ? without : shown ? space.visit(without, id) : space.placed(without, at, model.toRef({ kind: 'session', appSessionId: id }), { place: place ?? 'main' }, front); // its chat alone
            });
          }
          act((s) => space.withoutMachine(s, machine, (at, tab) => (at === space.HOME && moved.has(tab.id)) || (tab.kind === 'session' && held.has(tab.appSessionId)) || holds(at, tab)));
          if (space.heldTabs(get()).length < before) lost.push(machine);
          // A hidden New chat is still stored. Remove the same tabs before advancing the mark, without
          // publishing the space or counting its tabs in the notice for the current reader.
          if (withheldSpaces.size > 0) {
            let hidden: space.Held = get();
            for (const [id, saved] of withheldSpaces) hidden = restoreSpace(hidden, id, saved, () => true);
            hidden = space.withoutMachine(hidden, machine, holds);
            for (const id of withheldSpaces.keys()) {
              const saved = storedSpace(hidden, id);
              if (saved === null) withheldSpaces.delete(id);
              else withheldSpaces.set(id, saved);
            }
          }
        }
        set({ departed: mark, withheldSpaces }); // in the same step as what went, so in the same write (./layout-persist.ts)
        return lost;
      },

      setSidebar: (patch) => act((s) => withRegions(s, (r) => ({ ...r, sidebar: { ...r.sidebar, ...(typeof patch === 'function' ? patch(r.sidebar) : patch) } }))),
      setPanel: (patch) => act((s) => withRegions(s, (r) => ({ ...r, panel: panelAfter(r.panel, patch) }))),
      revealMain: () => act((s) => withRegions(s, () => uncovered(s))),
      setFloatingCardSize(key, size) {
        act((s) => withRegions(s, (r) => {
          const live = new Set([SUMMARY_CARD_KEY, ...space.heldTabs(s).flatMap(({ tab }) => [tab.id, mainCardKey(tab.id)])]); // P4-B3: main keys
          const kept = Object.entries(r.floatingCard).filter(([k]) => k !== key && live.has(k));
          return { ...r, floatingCard: Object.fromEntries([...kept, [key, size]].slice(-FLOATING_CARD_SIZES_MAX)) };
        }));
      },
      setPanelTabPinned: (session, id, pinned) =>
        act((state) => (pinned && model.paramsHoldFile(state.panelParams[id]) ? state : space.shownEverywhere(state, space.spaceKeyOf(session), id, pinned))), // UX wave U6b-1 (Decision 16): a file's tab is never pinned
      setPanelTabs(appSessionId, next, opts) {
        const patch = patchOf(get(), space.settled(space.writeSide(get(), space.spaceKeyOf(appSessionId), next.tabs, opts?.group), space.spaceKeyOf(appSessionId)));
        if (Object.keys(patch).length > 0) set(patch);
      },
      placeTab: (session, tab, to, activate) => act((state) => space.placed(space.withSpace(state, space.spaceKeyOf(session)), space.spaceKeyOf(session), tab, to, activate)),
      removeTools(ids, remember) {
        const state = get();
        const patch = patchOf(state, space.withoutTools(state, ids, remember === undefined ? undefined : { key: remember, params: (id) => state.panelParams[id] }));
        if (Object.keys(patch).length > 0) set(patch);
      },
      replaceTool(id, ref) {
        set(patchOf(get(), space.replacedTool(get(), id, ref)));
      },
      revealTab(session, tabId) {
        const patch = patchOf(get(), space.reveal(get(), space.spaceKeyOf(session), tabId));
        if (Object.keys(patch).length > 0) set(patch);
      },
      toggleSurfacePin(toolId) {
        act((state) => {
          const { pinnedTools } = state.panelSurfaces;
          return { ...state, panelSurfaces: { ...state.panelSurfaces, pinnedTools: pinnedTools.includes(toolId) ? pinnedTools.filter((id) => id !== toolId) : [...pinnedTools, toolId] } };
        });
      },
      effectivePanelTabs: (appSessionId) => surfaceRefs(get(), appSessionId),
      panelTabsOf: (appSessionId) => surfaceRefs(get(), appSessionId),
      updatePanelTabs(appSessionId, fn, opts) {
        const before = surfaceRefs(get(), appSessionId);
        const after = fn(before);
        if (!sameRefs(before, after)) get().setPanelTabs(appSessionId, { tabs: after, activeTabId: null }, { group: opts?.group });
        if (opts?.activate !== undefined) get().showSurfaceTab(appSessionId, opts.activate);
      },
      setPanelParams(tabId, params) {
        const held = get().panelParams;
        if (params === null ? !(tabId in held) : sameJson(held[tabId], params)) return;
        const live = space.heldToolIds(get());
        const kept = Object.entries(held).filter(([id]) => id !== tabId && live.has(id));
        set({ panelParams: Object.fromEntries(params === null ? kept : [...kept, [tabId, params]]) });
      },
      setDragging: (dragging) => set({ dragging }),

      // ---- UX wave U7b (Interfaces §F): the page and the dialog; none of these touches the strip ----
      openDestination(target) {
        if (!get().hydrated) pageEarly = true;
        const { destination: now, settings } = get();
        const destination = now !== null && sameJson(now, target) ? now : target;
        if (destination !== now || settings !== null) set({ destination, settings: null });
      },
      closeDestination() {
        if (get().destination === null) return;
        if (!get().hydrated) pageEarly = true;
        set({ destination: null });
      },
      openSettings(section, target) {
        // Each request for a section is a new value, so the view lands on it even when it is the section already asked
        // for: the person may have moved in the view since (the branch review). Open already, no section changes nothing.
        if (get().settings === null || section !== undefined) set({ settings: { section: section ?? null, target } });
      },
      closeSettings() {
        if (get().settings !== null) set({ settings: null });
      },
      closeFront() {
        if (get().settings !== null) get().closeSettings();
        else if (get().destination !== null) get().closeDestination();
        else return false;
        return true;
      },

      // ---- UX wave U8b (Interfaces §B): the acts that change what the side column has in view ----
      showSurfaceTab: (appSessionId, tabId) => act((state) => space.showInSide(state, space.spaceKeyOf(appSessionId), tabId)),
      hideSurfaces: (appSessionId) => act((state) => space.hideSide(state, appSessionId)),
      moveSurfaceTab: (appSessionId, tabId, to) => act((state) => space.movedGroup(state, appSessionId, tabId, to)),
      setGroupShare: (appSessionId, share) => act((state) => space.withShare(state, appSessionId, clampShare(share))),
      setPanelWidth(px) {
        const state = get();
        const width = px === null ? null : Math.round(px);
        const key = panelWidthClass(state);
        if (state.panelWidths[key] !== width) set({ panelWidths: { ...state.panelWidths, [key]: width } });
        state.setPanel({ width: width ?? F_AUTOMATIC_WIDTH });
      },
      setCardOpen(card, open) {
        const change = (now: CardId[]) => (now.includes(card) === open ? now : CARD_IDS.filter((id) => (id === card ? open : now.includes(id))));
        if (!get().hydrated) earlyCards.push(change); // replayed over the stored folds (the branch review's finding 3)
        const next = change(get().cardsOpen);
        if (next !== get().cardsOpen) set({ cardsOpen: next });
      },
    };
  });
}

export const useLayout = createLayoutStore();


// The spaces (docs/doperpowers/specs/2026-12-22-session-tabs-design.md): what every session shows, kept whether it is
// shown or not, and the transitions that go from one state of them to the next. Pure; `layout.ts` holds the state and
// lands each result in one write, so nothing ever sees a tab in no place or in two.
//
// Three questions, asked of three things. What may be dropped, disposed or forgotten is asked of every retained space
// (`heldTabs`). What is on screen is asked of the shown one (`main`, and the side column of `shown`). What a key or an act
// applies to is asked of the focused place.
//
// The shown space's strip and side-column state are the store's own fields (`main`, `regions.panel`, `panelWidths`); every
// other space is in `spaces`, which never holds the shown one. A space's side tabs are where they were before spaces: a
// session's in `panelBySession`, the home space's in `panelHome`, the ones shown in every session in `panelPinned`. The tools
// shown in every session from the main area are `mainPins`, which every strip holds in its own order (`withMainPins`).
import type { AppSessionId } from '@shared/graph/ids';
import { HOME, RECENT_MAX, sessionOfSpace, spaceKeyOf, toMain, toSide, type SpaceKey } from '@shared/layout/spaces';
import {
  EMPTY_STRIP, LAYOUT_DEFAULTS, tabId as idOf, type ClosedTab, type LayoutRegions, type MainTabRef, type PanelTabRef, type PanelWidths, type Strip, type TabRef,
} from '@shared/ipc/schema/layout';
import { groupOf, sideGroups, surfaceRefs, surfaceScope, surfaceTabs, valuesOf, type ScopeValues, type SideGroupName, type SideGroups } from '../panel/surface-model';
import * as model from './layout-model';
import { groupsAfterMove, liveGroups, placedBelow, renamedIn, repairedScopes, sameRefs, scopePatch, withStacks } from './side-scopes';
import type { LayoutState } from './layout';

export { HOME, spaceKeyOf, sessionOfSpace, type SpaceKey };

/** A space that is not shown: its strip, and how its right sidebar stands. */
export interface ParkedSpace { main: Strip; panel: LayoutRegions['panel']; widths: PanelWidths }

/** What the spaces are made of in the layout store's state. */
export type Held = Pick<LayoutState,
  'shown' | 'main' | 'regions' | 'panelWidths' | 'spaces' | 'recent' | 'mainPins' | 'panelPinned' | 'panelHome' | 'panelBySession' | 'panelActiveNoSession' | 'panelParams' | 'panelSurfaces' | 'panelGroups'>;

/** Where a tab goes: `index` counts the row's tabs as drawn, without the tab itself; none: after the tab in front (main), at the end (side). */
export type Place = { place: 'main'; pane?: model.PaneTarget; index?: number | null } | { place: 'side'; group?: SideGroupName; index?: number | null };
export type PlaceName = Place['place'];

export const PANEL_WIDTHS_DEFAULT: PanelWidths = { version: 1, wide: null, narrow: null };

// ---- reading ---------------------------------------------------------------------------------------------------------------

type Strips = Pick<Held, 'shown' | 'main' | 'spaces'>;
type Sides = Pick<Held, 'panelHome' | 'panelBySession'>;

export const shownKey = (state: Pick<Held, 'shown'>): SpaceKey => spaceKeyOf(state.shown);

/** The main area's strip of a space; none for a space nothing was opened in yet. */
export const stripOfSpace = (state: Strips, key: SpaceKey): Strip | undefined => (key === shownKey(state) ? state.main : state.spaces.get(key)?.main);

/** A space's own side tabs, without the ones shown in every session. */
export const sideOf = (state: Sides, key: SpaceKey): readonly PanelTabRef[] => (key === HOME ? state.panelHome : (state.panelBySession.get(key as AppSessionId)?.tabs ?? []));

/** Every space kept, the shown one first. */
export function spaceKeys(state: Strips & Pick<Held, 'panelBySession'>): SpaceKey[] {
  return [...new Set<SpaceKey>([shownKey(state), ...state.spaces.keys(), ...state.panelBySession.keys()])];
}

export interface HeldTab { space: SpaceKey; place: PlaceName; tab: TabRef }

/** Every tab some space keeps, shown or not: what the work behind a tab is alive for. A tab shown in every session is answered for each space that has a strip. */
export function heldTabs(state: Strips & Sides & Pick<Held, 'panelPinned'>): HeldTab[] {
  const out: HeldTab[] = [];
  for (const space of spaceKeys(state)) {
    for (const tab of model.allTabs(stripOfSpace(state, space) ?? EMPTY_STRIP)) out.push({ space, place: 'main', tab });
    for (const ref of sideOf(state, space)) out.push({ space, place: 'side', tab: toMain(ref) });
  }
  for (const ref of state.panelPinned) out.push({ space: shownKey(state), place: 'side', tab: toMain(ref) });
  return out;
}

/** The ids of every tool instance some space keeps. */
export function heldToolIds(state: Strips & Sides & Pick<Held, 'panelPinned' | 'mainPins'>): Set<string> {
  const ids = new Set([...state.panelPinned, ...state.mainPins].map((ref) => ref.id));
  for (const { tab } of heldTabs(state)) if (tab.kind === 'tool') ids.add(tab.id);
  return ids;
}

/** Where tab `id` is in a space, the tabs shown in every session among them. */
export function placeOfTab(state: Strips & Sides & Pick<Held, 'panelPinned'>, key: SpaceKey, id: string): PlaceName | null {
  const strip = stripOfSpace(state, key);
  if (strip !== undefined && model.isOpen(strip, id)) return 'main';
  return [...state.panelPinned, ...sideOf(state, key)].some((ref) => ref.id === id) ? 'side' : null;
}

/** A space's tab `id` in the main area's form, wherever it stands. */
export function tabOf(state: Strips & Sides & Pick<Held, 'panelPinned'>, key: SpaceKey, id: string): TabRef | null {
  const inMain = model.allTabs(stripOfSpace(state, key) ?? EMPTY_STRIP).find((tab) => tab.id === id);
  if (inMain) return inMain;
  const ref = [...state.panelPinned, ...sideOf(state, key)].find((entry) => entry.id === id);
  return ref ? toMain(ref) : null;
}

/** A space's tool instances, in either place (the ones shown in every session first). */
export function toolRefs(state: Strips & Sides & Pick<Held, 'panelPinned' | 'mainPins'>, key: SpaceKey): PanelTabRef[] {
  const main = model.allTabs(stripOfSpace(state, key) ?? EMPTY_STRIP).flatMap((tab) => (tab.kind === 'tool' && !tab.pinned ? [toSide(tab)] : []));
  return [...state.panelPinned, ...state.mainPins, ...sideOf(state, key).filter((ref) => ref.tab === undefined), ...main];
}

export const chatId = (session: AppSessionId): string => idOf({ kind: 'session', appSessionId: session });
export const isOwnChat = (key: SpaceKey, tab: TabRef): boolean => tab.kind === 'session' && tab.appSessionId === key;

/** The tabs a space has in either place. */
const countOf = (state: Held, key: SpaceKey): number => model.allTabs(stripOfSpace(state, key) ?? EMPTY_STRIP).length + sideOf(state, key).length + state.panelPinned.length;

/** Why tab `id` of the shown space cannot leave its place, or null. The one case: a chat with nothing beside it, which would leave the main area empty. */
export function moveRefusal(state: Held, id: string, to: PlaceName, key: SpaceKey = shownKey(state)): 'alone' | null {
  if (to === 'main') return null;
  const tab = tabOf(state, key, id);
  if (tab === null) return null;
  if (key === HOME) return !tab.pinned && lastInMain(state, key, id) && !sideOf(state, key).some((ref) => !ref.pinned) ? 'alone' : null;
  return isOwnChat(key, tab) && countOf(state, key) === 1 ? 'alone' : null;
}
const lastInMain = (state: Held, key: SpaceKey, id: string): boolean => {
  const tabs = model.allTabs(stripOfSpace(state, key) ?? EMPTY_STRIP);
  return tabs.length === 1 && tabs[0]!.id === id;
};

/** The tab in front in a place: the main area's focused pane's, or the side column's upper group's (else its lower one's). */
export function frontIn(state: Held, place: PlaceName, key: SpaceKey = shownKey(state)): TabRef | null {
  if (place === 'main') return model.activeTab(stripOfSpace(state, key) ?? EMPTY_STRIP);
  const groups = sideGroups(state, sessionOfSpace(key));
  const shown = groups.hidden ? null : (groups.upper.shown ?? groups.lower?.shown ?? null);
  return shown === null ? null : toMain(shown);
}

/** The tabs in view in the shown space's right sidebar, the upper group's first; none while it is closed. */
export const sideInView = (state: Held): TabRef[] => (state.regions.panel.collapsed ? [] : surfaceTabs(state, state.shown).map(toMain));

/** The tab in front of each pane of the main area, the focused pane's first; the pane that has yielded into the floating card among them. */
export function mainInView({ main }: Pick<Held, 'main'>): TabRef[] {
  const order = main.panes.length === 2 && main.focusedPane === 1 ? [main.panes[1]!, main.panes[0]] : main.panes;
  return order.flatMap((pane) => pane?.tabs.find((tab) => tab.id === pane.activeTabId) ?? []);
}

/** The conversations the shown space has in view, the main area's first. */
export const conversationsInView = (state: Held): AppSessionId[] =>
  [...new Set([...mainInView(state), ...sideInView(state)].flatMap((tab) => (tab.kind === 'session' ? [tab.appSessionId] : [])))];

/** Whether a tool of the shown space is in view, in either place. */
export const toolInView = (state: Held, toolId: string): boolean => [...mainInView(state), ...sideInView(state)].some((tab) => tab.kind === 'tool' && tab.toolId === toolId);

// ---- writing ---------------------------------------------------------------------------------------------------------------

// The fold rule (P4-B3x, P4 Decision Log 40) between a strip and its side column, at every change of either. Expand folds
// an open column with its float, the fold marked on the float; the mark stands only while the column stays folded: the
// column opening by any path drops it, and the float ending by any path opens the column the fold closed.
export function reconcileFold<P extends LayoutRegions['panel']>(before: Strip, next: { main: Strip; panel: P }): { main: Strip; panel: P } {
  if (!next.panel.collapsed) {
    const main = model.unfold(next.main);
    return main === next.main ? next : { ...next, main };
  }
  if (!model.foldEnded(before, next.main)) return next;
  return { main: next.main, panel: { ...next.panel, collapsed: false } };
}

/** The state of a space nothing was opened in: its chat alone, the tools shown in every session where they stand. */
export function freshSpace(state: Pick<Held, 'mainPins' | 'regions'>, key: SpaceKey): ParkedSpace {
  const session = sessionOfSpace(key);
  const alone: Strip = session === null ? EMPTY_STRIP : model.openTab(EMPTY_STRIP, { kind: 'session', appSessionId: session });
  const { width } = LAYOUT_DEFAULTS.regions.panel;
  return { main: model.withMainPins(alone, state.mainPins), panel: { width, collapsed: false, maximized: false, floating: false }, widths: PANEL_WIDTHS_DEFAULT };
}

/** The state with a space kept for `key`, whether or not anything was opened in it. */
export function withSpace<S extends Held>(state: S, key: SpaceKey): S {
  if (key === shownKey(state) || state.spaces.has(key)) return state;
  return { ...state, spaces: new Map(state.spaces).set(key, freshSpace(state, key)) };
}

/** A space's strip and column changed, wherever the space is kept. */
export function writeSpace<S extends Held>(state: S, key: SpaceKey, change: (space: ParkedSpace) => ParkedSpace): S {
  if (key === shownKey(state)) {
    const now: ParkedSpace = { main: state.main, panel: state.regions.panel, widths: state.panelWidths };
    const next = change(now);
    const { main, panel } = reconcileFold(now.main, next);
    const regions = panel === now.panel ? state.regions : { ...state.regions, panel };
    return main === now.main && regions === state.regions && next.widths === now.widths ? state : { ...state, main, regions, panelWidths: next.widths };
  }
  const now = state.spaces.get(key) ?? freshSpace(state, key);
  const next = change(now);
  if (next === now && state.spaces.has(key)) return state;
  return { ...state, spaces: new Map(state.spaces).set(key, { ...next, ...reconcileFold(now.main, next) }) };
}

export const writeMain = <S extends Held>(state: S, key: SpaceKey, change: (main: Strip) => Strip): S =>
  writeSpace(state, key, (space) => {
    const main = change(space.main);
    return main === space.main ? space : { ...space, main };
  });

/** Scopes' values written into a state (`scopePatch`). */
export function withScopes<S extends Held>(state: S, entries: Iterable<[AppSessionId | null, ScopeValues]>): S {
  const { stacks, ...patch } = scopePatch(state, entries);
  return { ...state, ...patch, panelSurfaces: withStacks(state.panelSurfaces, stacks) };
}

/** A space's side tabs written (`tabs`: its whole list, the ones shown in every session among them), every scope the write reaches repaired. */
export function writeSide<S extends Held>(state: S, key: SpaceKey, tabs: readonly PanelTabRef[], group: SideGroupName = 'upper'): S {
  const session = sessionOfSpace(key);
  const before = surfaceRefs(state, session);
  const pinned = tabs.filter((ref) => ref.pinned);
  const own = tabs.filter((ref) => !ref.pinned);
  const panelPinned = sameRefs(state.panelPinned, pinned) ? state.panelPinned : pinned;
  let next: S = { ...state, panelPinned };
  if (session === null) next = { ...next, panelHome: sameRefs(state.panelHome, own) ? state.panelHome : own };
  else next = { ...withSpace(next, key), panelBySession: new Map(state.panelBySession).set(session, { tabs: own, activeTabId: state.panelBySession.get(session)?.activeTabId ?? null }) };
  const renamed = renamedIn(before, tabs);
  const repaired = repairedScopes(state, next, renamed);
  return withScopes(next, group === 'lower' ? placedBelow(state, next, repaired, session, before, renamed) : repaired);
}

const showGroups = <S extends Held>(state: S, key: SpaceKey, groups: SideGroups): S => {
  const session = sessionOfSpace(key);
  return withScopes(state, [[session, valuesOf(groups, false, state.panelGroups.lower[surfaceScope(session)]?.tabs)]]);
};

/** A side tab in view in its own group, the column shown with what each group remembers. Whether the column is open (`regions.panel.collapsed`) is `openSide`'s. */
export function showInSide<S extends Held>(state: S, key: SpaceKey, id: string): S {
  const groups = sideGroups(state, sessionOfSpace(key));
  const group = groupOf(groups, id);
  if (group === null) return state;
  const tab = (group === 'upper' ? groups.upper : groups.lower!).tabs.find((ref) => ref.id === id)!;
  return showGroups(state, key, group === 'upper'
    ? { ...groups, upper: { ...groups.upper, shown: tab }, hidden: false }
    : { ...groups, lower: { ...groups.lower!, shown: tab }, hidden: false });
}

export const openSide = <S extends Held>(state: S, key: SpaceKey): S =>
  writeSpace(state, key, (space) => (space.panel.collapsed ? { ...space, panel: { ...space.panel, collapsed: false } } : space));

/** The shown space's column hidden, its tabs and what each group remembers kept. */
export const hideSide = <S extends Held>(state: S, session: AppSessionId | null): S => {
  const groups = sideGroups(state, session);
  return showGroups(state, spaceKeyOf(session), { ...groups, hidden: true });
};

/** The lower group's part of the column's height. */
export const withShare = <S extends Held>(state: S, session: AppSessionId | null, share: number): S => {
  const groups = sideGroups(state, session);
  return groups.lower === null ? state : showGroups(state, spaceKeyOf(session), { ...groups, lower: { ...groups.lower, share } });
};

/** The next or previous tab of the upper group in view (the lower group's, when the upper one has none beside it). */
export function cycledSide<S extends Held>(state: S, delta: 1 | -1): S {
  const key = shownKey(state);
  const groups = sideGroups(state, state.shown);
  const group = groups.lower !== null && groups.upper.tabs.length < 2 ? groups.lower : groups.upper;
  if (groups.hidden || group.shown === null || group.tabs.length < 2) return state;
  const at = group.tabs.findIndex((ref) => ref.id === group.shown!.id);
  return showInSide(state, key, group.tabs[(at + delta + group.tabs.length) % group.tabs.length].id);
}

/** A side tab of the main area's kinds taking what an open of it now names (a file's line and session). */
export function withSideTab<S extends Held>(state: S, key: SpaceKey, tab: MainTabRef): S {
  const list = surfaceRefs(state, sessionOfSpace(key));
  if (tab.kind !== 'file' || !list.some((ref) => ref.id === tab.id)) return state;
  return writeSide(state, key, list.map((ref) => (ref.id === tab.id ? { ...ref, tab } : ref)));
}

/** Tab `id` in view where it stands: the front of its pane, or in view in the open side column. */
export function reveal<S extends Held>(state: S, key: SpaceKey, id: string): S {
  const place = placeOfTab(state, key, id);
  if (place === 'main') return writeMain(state, key, (main) => model.activateTab(main, id));
  return place === 'side' ? openSide(showInSide(state, key, id), key) : state;
}

// ---- the rules every space keeps (Binding 3) ----------------------------------------------------------------------------------

/** The space as the rules want it: a session's own chat in exactly one place, and the main area never empty while the space has a tab. */
export function settled<S extends Held>(state: S, key: SpaceKey): S {
  const session = sessionOfSpace(key);
  const strip = stripOfSpace(state, key);
  if (strip === undefined) return state;
  // the home space has no chat to come back: what it holds of its own on the right comes
  if (session === null) return model.allTabs(strip).length === 0 && sideOf(state, key).some((ref) => !ref.pinned) ? exchanged(state, key) : state;
  const id = chatId(session);
  const side = surfaceRefs(state, session);
  const inMain = model.isOpen(strip, id);
  const beside = side.find((ref) => ref.id === id);
  if (inMain) return beside === undefined ? state : writeSide(state, key, side.filter((ref) => ref !== beside));
  if (beside !== undefined && model.allTabs(strip).length > 0) return state;
  const cleared = beside === undefined ? state : writeSide(state, key, side.filter((ref) => ref !== beside));
  const chat = beside?.tab ?? model.toRef({ kind: 'session', appSessionId: session });
  return writeMain(cleared, key, (main) => model.insertTab(main, chat, { pane: 0, index: beside === undefined ? 0 : null, activate: model.allTabs(main).length === 0 }));
}

const settledAll = <S extends Held>(state: S): S => [...state.spaces.keys(), shownKey(state)].reduce<S>(settled, state);

/** Every strip holding exactly the tools shown in every session from the main area. */
const withPins = <S extends Held>(state: S): S =>
  settledAll([...state.spaces.keys(), shownKey(state)].reduce<S>((next, key) => writeMain(next, key, (main) => model.withMainPins(main, next.mainPins)), state));

// ---- going from space to space (Binding 5) --------------------------------------------------------------------------------------

/** The space of `key` shown as it was left; the one shown until now kept as it stands. */
export function visit<S extends Held>(state: S, key: SpaceKey): S {
  const from = shownKey(state);
  if (key === from) return state;
  const to = state.spaces.get(key) ?? freshSpace(state, key);
  const spaces = new Map(state.spaces);
  spaces.delete(key);
  spaces.set(from, { main: state.main, panel: state.regions.panel, widths: state.panelWidths });
  const session = sessionOfSpace(key);
  const next: S = {
    ...state, shown: session, spaces, main: to.main, regions: { ...state.regions, panel: to.panel }, panelWidths: to.widths,
    recent: session === null ? state.recent : [session, ...state.recent.filter((id) => id !== session)].slice(0, RECENT_MAX),
  };
  return pinsInView(settled(next, key), key);
}

// A side column that never held anything shows what is shown in every session; one the person hid stays hidden.
function pinsInView<S extends Held>(state: S, key: SpaceKey): S {
  const session = sessionOfSpace(key);
  const active = session === null ? state.panelActiveNoSession : (state.panelBySession.get(session)?.activeTabId ?? null);
  const pin = state.panelPinned.at(-1);
  if (pin === undefined || active !== null || state.panelSurfaces.stacks[surfaceScope(session)] !== undefined || sideOf(state, key).length > 0) return state;
  return withScopes(state, [[session, { stack: undefined, activeTabId: pin.id, lower: undefined }]]);
}

/** The space to show when the shown one goes: the session shown before it, else the home space. */
export const before = (state: Held, leaving: SpaceKey = shownKey(state)): SpaceKey => state.recent.find((id) => id !== leaving) ?? HOME;

/** Another session's conversation as a tab of the shown space (Binding 4): once, brought forward or moved when it is there already. The space's own session is its own chat. */
export function openGuest<S extends Held>(state: S, session: AppSessionId, to?: Place): S {
  const key = shownKey(state);
  const id = chatId(session);
  if (placeOfTab(state, key, id) !== null) return to === undefined ? reveal(state, key, id) : moved(state, id, to);
  return placed(state, key, model.toRef({ kind: 'session', appSessionId: session }), to ?? { place: 'main' });
}

// ---- moves (Binding 1) ------------------------------------------------------------------------------------------------------------

// A tab in no place of the space put into one, in view there.
export function placed<S extends Held>(state: S, key: SpaceKey, tab: TabRef, to: Place, activate = true): S {
  if (to.place === 'main') {
    const next = tab.pinned && tab.kind === 'tool' ? withPins({ ...state, mainPins: [...state.mainPins, toSide(tab)] }) : state;
    const inserted = writeMain(next, key, (main) =>
      model.isOpen(main, tab.id)
        ? model.moveTab(main, tab.id, paneFor(main, to.pane, tab.id), to.index ?? Number.MAX_SAFE_INTEGER)
        : model.insertTab(main, tab, { pane: to.pane, index: to.index, activate }));
    return settled(inserted, key);
  }
  const ref = toSide(tab);
  const list = surfaceRefs(state, sessionOfSpace(key));
  const row = to.index == null ? null : rowOf(state, key, to.group ?? 'upper', tab.id);
  // the drawn row may be one group's part of the list: the tab goes before the row's tab at that index
  const next = row?.[to.index ?? 0];
  const at = next === undefined ? list.length : list.findIndex((entry) => entry.id === next.id);
  // in a home space with nothing else open it stands in the main area instead (`settled`)
  const side = writeSide(state, key, [...list.slice(0, at), ref, ...list.slice(at)], to.group);
  const below = to.group === 'lower' && sideGroups(side, sessionOfSpace(key)).lower === null; // the group a drop below makes
  const written = settled(below ? movedGroup(side, sessionOfSpace(key), tab.id, 'lower') : side, key);
  return activate ? reveal(written, key, tab.id) : written;
}

// The pane a move of tab `id` within the main area names: `other` is the one it does not stand in, made when there is one ("Open in split").
const paneFor = (main: Strip, target: model.PaneTarget | undefined, id: string): 0 | 1 =>
  typeof target === 'number' ? target : target === 'other' ? (model.locateTab(main, id)?.pane === 1 ? 0 : 1) : main.focusedPane;

// The tabs a group's row draws, less the one being moved.
function rowOf(state: Held, key: SpaceKey, group: SideGroupName, id: string): readonly PanelTabRef[] {
  const groups = sideGroups(state, sessionOfSpace(key));
  return (group === 'lower' && groups.lower !== null ? groups.lower : groups.upper).tabs.filter((ref) => ref.id !== id);
}

// A tab taken out of its place in the space, nothing left behind for Reopen closed tab.
function lifted<S extends Held>(state: S, key: SpaceKey, id: string): S {
  const strip = stripOfSpace(state, key);
  if (strip !== undefined && model.isOpen(strip, id)) {
    if (state.mainPins.some((pin) => pin.id === id)) return withoutMainPin(state, id);
    return writeMain(state, key, (main) => model.closeTab(main, id, { remember: false }));
  }
  return writeSide(state, key, surfaceRefs(state, sessionOfSpace(key)).filter((ref) => ref.id !== id));
}

const withoutMainPin = <S extends Held>(state: S, id: string): S => {
  const next = { ...state, mainPins: state.mainPins.filter((pin) => pin.id !== id) };
  return [...next.spaces.keys(), shownKey(next)].reduce<S>((s, key) => writeMain(s, key, (main) => model.withMainPins(main, s.mainPins)), next);
};

/** Tab `id` of a space moved: into the other place, the other pane or group, or along its row. The tab is the same one before and after, and is never closed on the way. A refused move is the state as it was. */
export function moved<S extends Held>(state: S, id: string, to: Place, key: SpaceKey = shownKey(state)): S {
  const from = placeOfTab(state, key, id);
  const tab = tabOf(state, key, id);
  if (from === null || tab === null || moveRefusal(state, id, to.place, key) !== null) return state;
  if (from === 'main' && to.place === 'main') {
    return writeMain(state, key, (main) => model.moveTab(main, id, paneFor(main, to.pane, id), to.index ?? Number.MAX_SAFE_INTEGER));
  }
  if (from === 'side' && to.place === 'side') return movedAlong(state, key, id, to);
  // The tab in front on the right comes to the main area when what leaves it (the chat; anything, in the home space) leaves it empty.
  const comes = isOwnChat(key, tab) || (key === HOME && sideOf(state, key).some((ref) => !ref.pinned));
  const next = to.place === 'side' && comes && lastInMain(state, key, id) ? exchanged(state, key) : state;
  return settledAll(placed(lifted(next, key, id), key, tab, to));
}

// The side tab in front (one shown in every session only when there is no other) brought into the main area, beside what is about to leave it.
function exchanged<S extends Held>(state: S, key: SpaceKey): S {
  const groups = sideGroups(state, sessionOfSpace(key));
  const refs = surfaceRefs(state, sessionOfSpace(key));
  const inFront = [groups.upper.shown, groups.lower?.shown ?? null].filter((ref) => ref !== null);
  const comes = [...inFront, ...refs].find((ref) => !ref.pinned) ?? [...inFront, ...refs][0];
  return placed(lifted(state, key, comes.id), key, toMain(comes), { place: 'main', index: Number.MAX_SAFE_INTEGER });
}

// Within the side column: into the other group, and to an index of its row.
function movedAlong<S extends Held>(state: S, key: SpaceKey, id: string, to: Extract<Place, { place: 'side' }>): S {
  const session = sessionOfSpace(key);
  const groups = sideGroups(state, session);
  const across = to.group === undefined ? null : groupsAfterMove(groups, surfaceRefs(state, session), id, to.group);
  const next = across === null ? state : showGroups(state, key, across);
  if (to.index == null) return next;
  const list = surfaceRefs(next, session);
  const ref = list.find((entry) => entry.id === id)!;
  const row = rowOf(next, key, to.group ?? groupOf(sideGroups(next, session), id) ?? 'upper', id);
  const rest = list.filter((entry) => entry.id !== id);
  const before = row[to.index];
  const at = before === undefined ? rest.length : rest.findIndex((entry) => entry.id === before.id);
  return showInSide(writeSide(next, key, [...rest.slice(0, at), ref, ...rest.slice(at)]), key, id);
}

/** A side tab moved between the column's groups; the state itself when nothing moves. */
export function movedGroup<S extends Held>(state: S, session: AppSessionId | null, id: string, to: SideGroupName): S {
  const groups = groupsAfterMove(sideGroups(state, session), surfaceRefs(state, session), id, to);
  return groups === null ? state : showGroups(state, spaceKeyOf(session), groups);
}

// ---- shown in every session (D-10) ---------------------------------------------------------------------------------------------------

/** A tool of a space shown in every session, where it stands, or kept in that space alone again. */
export function shownEverywhere<S extends Held>(state: S, key: SpaceKey, id: string, on: boolean): S {
  const tab = tabOf(state, key, id);
  if (tab === null || tab.kind !== 'tool' || tab.pinned === on) return state;
  const flipped = { ...tab, pinned: on };
  if (placeOfTab(state, key, id) === 'main') {
    // the space's own strip keeps the tab where it stands; the others gain or lose it
    const own = writeMain(state, key, (main) => model.togglePinned(main, id));
    return withPins({ ...own, mainPins: on ? [...state.mainPins, toSide(flipped)] : state.mainPins.filter((pin) => pin.id !== id) });
  }
  const list = surfaceRefs(state, sessionOfSpace(key)).map((ref) => (ref.id === id ? { ...ref, pinned: on } : ref));
  const written = writeSide(state, key, [...list.filter((ref) => ref.pinned), ...list.filter((ref) => !ref.pinned)]);
  return on ? spaceKeys(written).reduce<S>(pinsInView, written) : written;
}

// ---- closing and dropping --------------------------------------------------------------------------------------------------------------

/** Tab `id` of a space closed, kept for Reopen closed tab with `params` unless `remember` is false. The own chat is never closed. */
export function closed<S extends Held>(state: S, key: SpaceKey, id: string, { remember = true, params }: { remember?: boolean; params?: unknown } = {}): S {
  const tab = tabOf(state, key, id);
  if (tab === null || isOwnChat(key, tab)) return state;
  const entry = remember ? entryOf(state, key, tab, params) : null;
  const next = lifted(state, key, id);
  const remembered = entry === null ? next : writeMain(next, key, (main) => ({ ...main, closedTabs: model.withClosed(main.closedTabs, entry) }));
  return settledAll(remembered);
}

function entryOf(state: Held, key: SpaceKey, tab: TabRef, params: unknown): ClosedTab {
  const at = model.locateTab(stripOfSpace(state, key) ?? EMPTY_STRIP, tab.id);
  const held = params === undefined ? {} : { params };
  if (at !== null) return { tab, place: 'main', ...at, ...held };
  return { tab, place: 'side', pane: 0, index: surfaceRefs(state, sessionOfSpace(key)).findIndex((ref) => ref.id === tab.id), ...held };
}

/** The tab closed last in a space back where it was; a tool comes back in that space alone. Null when the space has none. */
export function reopened<S extends Held>(state: S, key: SpaceKey): { state: S; entry: ClosedTab } | null {
  const popped = model.popClosed(stripOfSpace(state, key) ?? EMPTY_STRIP);
  if (popped === null) return null;
  const { entry, rest } = popped;
  const next = writeMain(state, key, () => rest);
  if (placeOfTab(next, key, entry.tab.id) !== null) return { state: reveal(next, key, entry.tab.id), entry };
  const tab = entry.tab.kind === 'tool' ? { ...entry.tab, pinned: false } : entry.tab;
  const to: Place = entry.place === 'main' ? (entry.pane < rest.panes.length ? { place: 'main', pane: entry.pane, index: entry.index } : { place: 'main', pane: 0 }) : { place: 'side', index: entry.index };
  return { state: placed(next, key, tab, to), entry };
}

/** The panel host's barrier: a restored tool's tab under the id and declaration of the instance that takes it, where it stands. */
export function replacedTool<S extends Held>(state: S, id: string, ref: PanelTabRef): S {
  for (const key of spaceKeys(state)) {
    const list = surfaceRefs(state, sessionOfSpace(key));
    if (list.some((entry) => entry.id === id)) return writeSide(state, key, list.map((entry) => (entry.id === id ? ref : entry)));
  }
  const mainPins = state.mainPins.map((pin) => (pin.id === id ? { ...ref, pinned: true } : pin));
  const swapped = { ...state, mainPins };
  return spaceKeys(swapped).reduce<S>((next, key) => writeMain(next, key, (main) => model.renameTool(main, id, ref)), swapped);
}

/** Tool instances gone from every place that holds them. `at`: the space the person closed them in, which remembers them. */
export function withoutTools<S extends Held>(state: S, ids: ReadonlySet<string>, at?: { key: SpaceKey; params: (id: string) => unknown }): S {
  let next = state;
  for (const id of ids) {
    if (at !== undefined && tabOf(next, at.key, id) !== null) {
      next = closed(next, at.key, id, { params: at.params(id) });
      continue;
    }
    for (const key of spaceKeys(next)) if (placeOfTab(next, key, id) !== null) next = lifted(next, key, id);
  }
  return next === state ? state : settledAll(next);
}

/**
 * A session's space and its tabs in every other space, gone. `keep` answers what of the space must outlive it (unsaved
 * work), in the main area's kinds, which the home space takes. The next space shown is the one shown before.
 */
export function withoutSession<S extends Held>(state: S, session: AppSessionId, keep: (tab: TabRef) => TabRef | null = () => null): S {
  const saved = [...model.allTabs(stripOfSpace(state, session) ?? EMPTY_STRIP), ...sideOf(state, session).map(toMain)].flatMap((tab) => keep(tab) ?? []);
  const left = state.shown === session ? visit(state, before(state, session)) : state;
  const spaces = new Map(left.spaces);
  spaces.delete(session);
  const panelBySession = new Map(left.panelBySession);
  panelBySession.delete(session);
  const { [surfaceScope(session)]: _stack, ...stacks } = left.panelSurfaces.stacks;
  void _stack;
  const lower = liveGroups(left.panelGroups.lower, panelBySession);
  let next: S = {
    ...left, spaces, panelBySession,
    recent: left.recent.includes(session) ? left.recent.filter((id) => id !== session) : left.recent,
    panelSurfaces: surfaceScope(session) in left.panelSurfaces.stacks ? { ...left.panelSurfaces, stacks } : left.panelSurfaces,
    panelGroups: lower === left.panelGroups.lower ? left.panelGroups : { version: 1, lower },
  };
  for (const key of spaceKeys(next)) {
    next = writeMain(next, key, (main) => model.dropSession(main, session));
    const refs = surfaceRefs(next, sessionOfSpace(key));
    const stays = refs.filter((ref) => !((ref.tab?.kind === 'session' || ref.tab?.kind === 'agent') && ref.tab.appSessionId === session));
    if (stays.length < refs.length) next = writeSide(next, key, stays);
  }
  next = saved.reduce<S>((s, tab) => (placeOfTab(s, HOME, tab.id) === null ? placed(withSpace(s, HOME), HOME, tab, { place: 'main', index: Number.MAX_SAFE_INTEGER }) : s), next);
  return settledAll(next);
}

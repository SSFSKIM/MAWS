// The spaces between the store and `layout.json` (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 7 and 8):
// what each key is written as, a stored state read back, what the person did in the older build joined to it, and the
// one strip of that build divided among its sessions at the first start. Pure.
import type { AppSessionId } from '@shared/graph/ids';
import {
  HOME, projectedOf, projectMain, projectSide, RECENT_MAX, sessionOfSpace, spaceKeyOf, StoredSpaceSchema,
  type OlderChanges, type SpaceKey, type StoredSpace, type StoredSpaces,
} from '@shared/layout/spaces';
import {
  EMPTY_STRIP, LAYOUT_DEFAULTS, NO_PROJECT, NO_SESSION_SCOPE, tabId, type LayoutKey, type LayoutRegions, type PaneState, type PanelTabRef, type StoredPanelTabRef, type Strip, type TabRef,
} from '@shared/ipc/schema/layout';
import { machineOf } from '@shared/machine/address';
import { scopeValues, surfaceRefs } from '../panel/surface-model';
import * as model from './layout-model';
import { sameJson } from './side-scopes';
import { freshSpace, heldTabs, isOwnChat, placeOfTab, placed, reconcileFold, settled, sideOf, stripOfSpace, visit, withScopes, withSpace, writeSide, spaceKeys, shownKey, toolRefs, type Held, type ParkedSpace } from './spaces';

export const spaceStoreKey = (key: SpaceKey): LayoutKey => `space.${key}`;
const SPACE_KEY = /^space\.([^.]+)$/;
/** The space a key of `layout.json` holds; null for any other key. */
export const spaceOfStoreKey = (key: string): SpaceKey | null => (SPACE_KEY.exec(key)?.[1] as SpaceKey | undefined) ?? null;

// ---- written ---------------------------------------------------------------------------------------------------------------

const paramsOf = (params: Readonly<Record<string, unknown>>, ids: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(ids.flatMap((id) => (id in params ? [[id, params[id]]] : [])));

const parkedOf = (state: Held, key: SpaceKey): ParkedSpace =>
  key === shownKey(state) ? { main: state.main, panel: state.regions.panel, widths: state.panelWidths } : (state.spaces.get(key) ?? freshSpace(state, key));

/** A space as `space.<key>` holds it; null for one nothing was opened in, which reads back the same from nothing. */
export function storedSpace(state: Held, key: SpaceKey): StoredSpace | null {
  const { main: { closedTabs, ...main }, panel, widths } = parkedOf(state, key);
  const session = sessionOfSpace(key);
  const { stack, activeTabId, lower } = scopeValues(state, session);
  const tabs = [...sideOf(state, key)];
  const only = model.allTabs(main as Strip);
  // the title is what names the chat of a machine that is not reached yet: kept for the sessions shown lately
  const plain = (tab: TabRef) => isOwnChat(key, tab) && !tab.pinned && (tab.kind !== 'session' || tab.title === undefined || !state.recent.includes(tab.appSessionId));
  if (tabs.length === 0 && closedTabs.length === 0 && stack === undefined && activeTabId === null && !panel.collapsed && only.every(plain) && sameJson(widths, freshSpace(state, key).widths)) return null;
  return {
    version: 1, main, panel, widths, closed: closedTabs,
    side: { tabs, activeTabId, ...(stack !== undefined && { stack }), ...(lower !== undefined && { lower }) },
    params: paramsOf(state.panelParams, [...tabs, ...only].map((tab) => tab.id)),
  };
}

export const storedIndex = (state: Held): StoredSpaces => ({
  version: 1, shown: state.shown, recent: [...state.recent], pins: { main: [...state.mainPins], side: [...state.panelPinned] },
  params: paramsOf(state.panelParams, [...state.mainPins, ...state.panelPinned].map((ref) => ref.id)),
});

// Each session's list as the older build keeps it.
const olderLists = (state: Held): Map<string, StoredPanelTabRef[]> =>
  new Map(spaceKeys(state).flatMap((key): [string, StoredPanelTabRef[]][] => {
    const session = sessionOfSpace(key);
    return session === null ? [] : [[session, projectSide({ main: stripOfSpace(state, key) ?? EMPTY_STRIP, side: sideOf(state, key) })]];
  }));

const shownProjected = (state: Held) => projectMain({ main: state.main, side: surfaceRefs(state, state.shown) }, state.recent.filter((id) => id !== state.shown));

/** The sessions main counts as open once this state is stored (`open-session-tabs.ts`). */
export const openSessions = (state: Held): AppSessionId[] =>
  shownProjected(state).sets[NO_PROJECT]!.panes.flatMap((pane) => pane.tabs.flatMap((tab) => (tab.kind === 'session' || tab.kind === 'agent' ? [tab.appSessionId] : [])));

/** Every key the spaces are written under: their own, and what the older build is given to read. */
export function spaceValues(state: Held): Map<LayoutKey, unknown> {
  const out = new Map<LayoutKey, unknown>();
  for (const key of spaceKeys(state)) out.set(spaceStoreKey(key), storedSpace(state, key));
  out.set('spaces', storedIndex(state));
  const main = shownProjected(state);
  const lists = olderLists(state);
  const pins: StoredPanelTabRef[] = [...state.panelPinned, ...state.mainPins].map(({ id, toolId, pinned }) => ({ id, toolId, pinned }));
  const { params } = { params: paramsOf(state.panelParams, [...pins, ...[...lists.values()].flat()].map((ref) => ref.id)) };
  out.set('main.tabs', main);
  out.set('panel.pinned', pins);
  for (const [session, tabs] of lists) {
    const active = state.panelBySession.get(session as AppSessionId)?.activeTabId ?? null;
    out.set(`panel.${session}`, tabs.length === 0 && active === null ? null : { tabs, activeTabId: active });
  }
  out.set('panelTools.params', { version: 1, params });
  out.set('panelTools.activeNoSession', { version: 1, activeTabId: state.panelActiveNoSession });
  out.set('panelTools.surfaces', { ...state.panelSurfaces, contexts: state.shown === null ? {} : { [NO_PROJECT]: state.shown } });
  out.set('panelTools.groups', state.panelGroups);
  out.set('panelTools.widths', state.panelWidths);
  out.set('spaces.projected', projectedOf(main, lists, pins, params));
  return out;
}

// ---- read back ---------------------------------------------------------------------------------------------------------------

export const BLANK: Held = {
  shown: null, main: EMPTY_STRIP, regions: LAYOUT_DEFAULTS.regions, panelWidths: { version: 1, wide: null, narrow: null }, spaces: new Map(), recent: [],
  mainPins: [], panelPinned: [], panelHome: [], panelBySession: new Map(), panelActiveNoSession: null, panelParams: {},
  panelSurfaces: { version: 2, stacks: {}, pinnedTools: [], contexts: {} }, panelGroups: { version: 1, lower: {} },
};

// The home space shown, with nothing opened in it: where every state read from the file starts.
function atHome(state: Held): Held {
  const { main, panel, widths } = freshSpace(state, HOME);
  return { ...state, shown: null, main, regions: { ...state.regions, panel }, panelWidths: widths };
}

// A space as it was read, put where the state holds it: the shown one in the state's own fields, any other among `spaces`.
const withRead = (state: Held, key: SpaceKey, { main, panel, widths }: ParkedSpace): Held =>
  key === shownKey(state)
    ? { ...state, main, regions: { ...state.regions, panel }, panelWidths: widths }
    : { ...state, spaces: new Map(state.spaces).set(key, { main, panel, widths }) };

/** The state this build stored. `known`: whether a session still exists (its space is dropped otherwise). A space that cannot be read is as one nothing was opened in. */
export function fromStored(index: StoredSpaces | null, values: ReadonlyMap<SpaceKey, unknown>, regions: LayoutRegions, pinnedTools: readonly string[], known: (session: AppSessionId) => boolean, shownElse: AppSessionId | null, unread: (key: SpaceKey) => void = () => {}): Held {
  let state = atHome({
    ...BLANK, regions, panelSurfaces: { ...BLANK.panelSurfaces, pinnedTools: [...pinnedTools] },
    mainPins: (index?.pins.main ?? []).map((ref) => ({ ...ref, pinned: true })), panelPinned: (index?.pins.side ?? []).map((ref) => ({ ...ref, pinned: true })), panelParams: { ...index?.params },
  });
  for (const [key, value] of values) {
    const session = sessionOfSpace(key);
    if (session !== null && !known(session)) continue;
    const parsed = StoredSpaceSchema.safeParse(value);
    if (!parsed.success) {
      console.warn('[layout] a stored space is not a valid value; it starts again with its chat');
      unread(key);
      continue;
    }
    const { main, side, panel, widths, params, closed } = parsed.data;
    const strip = model.withMainPins(model.repairMain({ ...main, closedTabs: closed } as Strip, known), state.mainPins);
    const tabs = side.tabs.filter((ref) => !((ref.tab?.kind === 'session' || ref.tab?.kind === 'agent') && !known(ref.tab.appSessionId)));
    state = withRead({ ...state, panelParams: { ...state.panelParams, ...params } }, key, { main: strip, panel, widths });
    if (session === null) state = { ...state, panelHome: tabs };
    else state = { ...state, panelBySession: new Map(state.panelBySession).set(session, { tabs, activeTabId: null }) };
    state = withScopes(state, [[session, { stack: side.stack, activeTabId: side.activeTabId, lower: side.lower }]]);
    state = settled(state, key);
  }
  // the home space was in front: it is again
  if (index !== null && index.shown === null) return { ...state, recent: index.recent.filter(known) };
  const wanted = index === null ? shownElse : index.shown;
  const recent = (index?.recent ?? []).filter(known);
  const shown = wanted !== null && known(wanted) ? wanted : (recent[0] ?? null);
  return visit({ ...state, recent }, spaceKeyOf(shown));
}

// ---- the older build's acts (Binding 7) -------------------------------------------------------------------------------------------

// The session whose space a tab stored without one goes to: none when that session is gone.
function ownerAmong(tab: TabRef, known: (session: AppSessionId) => boolean): AppSessionId | null {
  const owner = tab.kind === 'tool' ? null : model.sessionOfTab(tab);
  return owner !== null && known(owner) ? owner : null;
}

// Whether a space shows the file a Files tab of the older build holds.
function showsFile(state: Held, key: SpaceKey, params: unknown): boolean {
  if (!model.paramsHoldFile(params) || key === HOME) return false;
  const id = tabId({ kind: 'file', path: (params as { file: string }).file, line: null, appSessionId: null, machine: machineOf(key as AppSessionId) });
  return placeOfTab(state, key, id) !== null || toolRefs(state, key).some((ref) => model.paramsHoldFile(state.panelParams[ref.id]) && (state.panelParams[ref.id] as { file: string }).file === (params as { file: string }).file);
}

/**
 * What the person opened in the older build, each tab in its session's space, and the session that came to be in front there
 * shown. `remembered`: the session in front there last, whose a new tab of no session is when it is in front.
 */
export function joinOlder(state: Held, changes: OlderChanges, remembered: AppSessionId | null, known: (session: AppSessionId) => boolean): Held {
  let next: Held = changes.params.size === 0 ? state : { ...state, panelParams: { ...state.panelParams, ...Object.fromEntries(changes.params) } };
  const { front: inFront } = changes;
  const beside = inFront !== null && changes.main.includes(inFront) && remembered !== null && known(remembered) ? remembered : null;
  const front: SpaceKey = (inFront === null ? null : ownerAmong(inFront, known)) ?? beside ?? shownKey(state);
  for (const [list, came] of changes.side) {
    const pins = list === '@pins';
    const key = pins ? shownKey(next) : (list as SpaceKey);
    if (!pins && !known(list as AppSessionId)) continue;
    const held = new Set(heldTabs(next).map(({ tab }) => tab.id));
    const news = came.filter(({ ref, params }) => !held.has(ref.id) && !showsFile(next, key, params));
    if (news.length === 0) continue;
    next = { ...next, panelParams: { ...next.panelParams, ...Object.fromEntries(news.flatMap(({ ref, params }) => (params === undefined ? [] : [[ref.id, params]]))) } };
    const refs = news.map(({ ref }): PanelTabRef => ({ ...ref, pinned: pins }));
    const list_ = surfaceRefs(next, sessionOfSpace(key));
    next = settled(writeSide(next, key, pins ? [...refs, ...list_] : [...list_, ...refs]), key);
  }
  for (const tab of changes.main) {
    if ((tab.kind === 'session' || tab.kind === 'agent') && !known(tab.appSessionId)) continue;
    const key = ownerAmong(tab, known) ?? front;
    if (tab.kind === 'session') next = opened(next, tab.appSessionId);
    else if (placeOfTab(next, key, tab.id) === null && !(tab.kind === 'file' && showsFile(next, key, { file: tab.path }))) next = placed(withSpace(next, key), key, tab, { place: 'main', index: Number.MAX_SAFE_INTEGER }, inFront?.id === tab.id);
  }
  return front === shownKey(next) ? next : visit(next, front);
}

// A session opened there counts as shown after the ones shown here, the oldest of which makes room for it.
const opened = (state: Held, session: AppSessionId): Held =>
  state.recent.includes(session) ? state : { ...withSpace(state, session), recent: [...state.recent.slice(0, RECENT_MAX - 1), session] };

// ---- the first start (Binding 8) ------------------------------------------------------------------------------------------------------

/**
 * One strip divided among the sessions its tabs belong to: each tab goes to the space of its session, with its order, its
 * pin and its being in front; a tab of no session, or of one that is gone (a file opened from it), to the space that was in
 * front. `side`: the side columns, a session's own already. The one column's folding was undone by the end of the float it was
 * for, so a space without that float has it open. No tab is dropped.
 */
export function firstStart(strip: Strip, columns: Held, remembered: AppSessionId | null, known: (session: AppSessionId) => boolean): Held {
  // A session whose side tabs were all closed has no list left, only what its column last showed, which its space keeps
  // (hidden, for one); a gone session's goes.
  const { stacks } = columns.panelSurfaces;
  const left = Object.keys(stacks).filter((scope) => scope !== NO_SESSION_SCOPE) as AppSessionId[];
  const side: Held = left.every(known) ? columns : { ...columns, panelSurfaces: { ...columns.panelSurfaces, stacks: Object.fromEntries(Object.entries(stacks).filter(([scope]) => scope === NO_SESSION_SCOPE || known(scope as AppSessionId))) } };
  const ownerOf = (tab: TabRef) => ownerAmong(tab, known);
  const inFront = model.activeTab(strip);
  const others = model.allTabs(strip).map(ownerOf);
  const front = spaceKeyOf((inFront === null ? null : ownerOf(inFront)) ?? model.sessionsInView(strip).find(known) ?? (others.includes(remembered) ? remembered : null) ?? others.find((owner) => owner !== null) ?? null);
  const ownerKey = (tab: TabRef): SpaceKey => (ownerOf(tab) === null ? front : spaceKeyOf(ownerOf(tab)));
  const keys = [...new Set<SpaceKey>([front, ...model.allTabs(strip).map(ownerKey), ...side.panelBySession.keys(), ...left.filter(known)])];
  const { panel } = side.regions;
  let state = atHome(side);
  for (const key of keys) {
    const panes = strip.panes.map((pane): PaneState => {
      const tabs = pane.tabs.filter((tab) => ownerKey(tab) === key);
      const chat = tabs.find((tab) => isOwnChat(key, tab));
      return { tabs, activeTabId: tabs.some((tab) => tab.id === pane.activeTabId) ? pane.activeTabId : (chat ?? tabs[0])?.id ?? '' };
    }).filter((pane) => pane.tabs.length > 0);
    const closedTabs = strip.closedTabs.filter(({ tab }) => tab.kind !== 'session' && ownerKey(tab) === key);
    const both = panes.length === 2;
    const main: Strip = panes.length === 0
      ? { ...freshSpace(state, key).main, closedTabs }
      : model.repairMain({
        panes: (both ? [panes[0], panes[1]] : [panes[0]]) as Strip['panes'], focusedPane: both ? strip.focusedPane : 0, splitRatio: strip.splitRatio,
        ...(strip.floating !== undefined && both && { floating: strip.floating }), closedTabs,
      }, () => true);
    const column = reconcileFold(strip, { main, panel: key === front ? panel : { ...panel, maximized: false, floating: false } });
    state = settled(withRead(state, key, { ...column, widths: side.panelWidths }), key);
  }
  const order = [...new Set([sessionOfSpace(front), ...others])].filter((id): id is AppSessionId => id !== null);
  return visit({ ...state, recent: order }, front);
}


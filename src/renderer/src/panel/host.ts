// X5, canonical (C8a execution document, Interfaces *X5, canonical* and *The host's state and transitions*): the tool
// registry, the tab instances and every transition of the host's table that is not a fact about what the strip is
// about to show (those live in `PanelHost.tsx`). Two stores, deliberately split: the instance map is module state,
// never React state, so a tab's live state survives visibility, collapse, session switches under a pin and re-renders;
// `usePanelHost` carries only what React draws, with `version` bumped whenever the instance map changes.
//
// Refs are written only through C5's layout store, which says where each tab is: in a session's right sidebar or its main
// area, shown or not (session tabs, 2026-12-22). A tool lives while some space holds it, so a move, a switch of sessions
// and a hidden sidebar end nothing. An add lands in its session's space and never brings that space forward (Binding 6). Nothing is written before
// C5's hydration: an `addTool` made earlier is a pending add, applied when `hydrated` turns true (the barrier), because
// `hydrate` replaces the panel lists wholesale. UX wave U8b (M2): a write of refs maintains them and the store repairs
// every scope it reaches; what is in view changes only by the store's `showSurfaceTab` and `hideSurfaces`, which this
// host calls where its caller asked for a tab (`activate`, `selectTab`) or for none (`showSummary`).
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import { toMain } from '@shared/layout/spaces';
import { currentTabRetention } from '../keymap/actions-runtime';
import { useLayout, type LayoutState, landedIn } from '../stores/layout';
import { foldEnded } from '../stores/layout-model'; // P4-B3x: foldEnded
import { heldToolIds, placeOfTab, sessionOfSpace, spaceKeyOf, spaceKeys, toolRefs, type Place, type SpaceKey } from '../stores/spaces';
import { heldRecord } from '../lane-a/terminal-records';
import { useSessions } from '../stores/sessions';
import { askEditorHostClose, clearEditorHost } from './editor-host'; // P3-G
import { groupForOpen, sideGroups, surfaceRefs, surfaceScope, surfaceSession, surfaceTabs, type SideGroupName } from './surface-model';
import type { PanelTool, PanelToolInit } from './tool';

type AnyTool = PanelTool<unknown, unknown>;

// `addTool`'s options (C9's name for the spec's inline type, adopted): `appSessionId` is the target session, null for the
// space with no session in front, which takes a tab that is told its place.
export interface AddToolOptions<P> {
  appSessionId: AppSessionId | null;
  params?: P;
  pin?: boolean;
  activate?: boolean;
  // UX wave U8b (M3, decision 3): the group the open comes from, while the column has two (a strip's "+"). Without it the
  // tab goes where `groupForOpen` says: the group holding a tab of its tool, else the one holding the keyboard, else above.
  group?: SideGroupName;
  // A new tab goes into this place instead (a row's "+", a pane back where it was); none: the end of the right sidebar.
  at?: Place;
  // UX wave U7b (its execution document, Interfaces §F, "Not the person's act"; M6, decision 5): an agent or a mod asked,
  // not the person. Kept on a queued add and on each queued open until the open is made.
  asked?: 'agent';
}

export interface Instance {
  ref: PanelTabRef; // as created; the ref's `pinned` is read from the layout store, never from here
  tool: AnyTool; // the declaration it was created under (a re-registration of the same id replaces it)
  state: unknown;
  closing: Promise<boolean> | null;
}

interface QueuedOpen {
  appSessionId: AppSessionId | null;
  params: unknown;
  activate: boolean;
  asked: 'agent' | undefined;
}

export interface PendingAdd {
  id: string;
  toolId: string;
  appSessionId: AppSessionId | null;
  params: unknown;
  pin: boolean;
  activate: boolean;
  group: SideGroupName | undefined;
  at: AddToolOptions<unknown>['at'];
  asked: 'agent' | undefined;
  opens: QueuedOpen[]; // later single-instance calls that resolved to this reservation, in call order
}

export interface TabName { title: string; by: string; short?: string; icon?: AnyTool['icon'] }

export interface PanelHostState {
  tools: Map<string, AnyTool>; // registration order
  titles: Record<string, string | null>; // setTitle suffixes by tab id
  names: Record<string, TabName>; // by tab id: a tab called by its content rather than by its tool
  focus: Record<string, number>; // focusRequest by tab id
  closing: Set<string>;
  version: number; // bumped when the instance map changes
  numbers: Record<string, number>; // by tab id: which of its space's tabs of one tool it is, from 1; kept through a move
}

const initialState = (): PanelHostState => ({ tools: new Map(), titles: {}, names: {}, focus: {}, closing: new Set(), version: 0, numbers: {} });

export const usePanelHost = create<PanelHostState>()(initialState);

const instances = new Map<string, Instance>();
const registrations = new Map<string, symbol>(); // the current registration of each tool id
let pending: PendingAdd[] = [];
let barrierPassed = false; // the barrier runs once per module lifetime (an HMR reload of this file starts again)
// A pending add whose reservation landed on another tab at the barrier (two scopes' reservations of one single-instance
// tool meeting on one restored pin): its caller's id resolves to that tab, and a restored tab's id to the one that
// replaced it there.
const aliases = new Map<string, string>();
function resolveId(tabId: string): string {
  const now = aliases.get(tabId);
  return now === undefined ? tabId : resolveId(now);
}
// An open asked of a tool shown in every session for a session that is not on screen (Binding 6): made when that session's
// space is shown, so nothing of the one on screen changes.
let later = new Map<AppSessionId, { tabId: string; params: unknown; activate: boolean }[]>();

const LOG_TOOL = 'log';

const layout = () => useLayout.getState();
const bump = () => usePanelHost.setState((s) => ({ version: s.version + 1 }));

// The session whose space is shown: the one definition every module imports.
export const shownSession = (state: Pick<LayoutState, 'shown'> = layout()): AppSessionId | null => state.shown;

const selectionOf = (appSessionId: AppSessionId | null): string | null =>
  appSessionId === null ? layout().panelActiveNoSession : (layout().panelBySession.get(appSessionId)?.activeTabId ?? null);

// UX wave U8b: the upper (or only) group's tab in view; none while the column is hidden.
const selectedPanelTabId = (state: LayoutState = layout()): string | null => surfaceTabs(state, surfaceSession(state))[0]?.id ?? null;

// C5's own test for which sessions keep a layout list (`ipc/events.ts`, the predicate handed to `hydrate`).
const known = (appSessionId: AppSessionId): boolean =>
  useSessions.getState().records.has(appSessionId) || (currentTabRetention()?.retains(appSessionId) ?? false);

// Every tool instance some space holds, in either place, each once.
const allRefs = (state: LayoutState = layout()): PanelTabRef[] =>
  [...new Map(spaceKeys(state).flatMap((key) => toolRefs(state, key)).map((ref) => [ref.id, ref])).values()];

// ---- instances ---------------------------------------------------------------------------------------------------------

export const instanceOf = (tabId: string): Instance | undefined => instances.get(resolveId(tabId));
export const instanceIds = (): string[] => [...instances.keys()];

function createInstance(ref: PanelTabRef, tool: AnyTool, init: PanelToolInit<unknown>): Instance {
  const instance: Instance = { ref, tool, state: tool.createState(init), closing: null };
  instances.set(ref.id, instance);
  bump();
  return instance;
}

// P4-B3 (its Decision Log 22; X5 as amended): a restored tab's params are what its tool persisted for it through
// `setPanelParams`, undefined when it persisted none.
const restoredParams = (tabId: string): unknown => layout().panelParams[tabId];

// A tab the strip shows for the first time: its state is created with the shown session and the params its tool
// persisted for it, marked restored (a restored tab, or a pinned one re-adopting at launch). Called by the host
// component; idempotent.
export function ensureShownInstances(tabs: PanelTabRef[], appSessionId: AppSessionId | null): void {
  const { tools } = usePanelHost.getState();
  for (const ref of tabs) {
    const tool = tools.get(ref.toolId);
    if (!tool || instances.has(ref.id)) continue;
    createInstance(ref, tool, { appSessionId, session: heldRecord(appSessionId), instanceId: ref.id, params: restoredParams(ref.id), restored: true });
  }
}

// Ensure-instance for a re-target: a restored ref whose list was never shown has none yet.
function ensureInstance(ref: PanelTabRef, tool: AnyTool, target: AppSessionId | null): Instance {
  return instances.get(ref.id) ?? createInstance(ref, tool, { appSessionId: target, session: heldRecord(target), instanceId: ref.id, params: restoredParams(ref.id), restored: true });
}


function disposeInstance(tabId: string): void {
  const instance = instances.get(tabId);
  if (!instance) return;
  instances.delete(tabId);
  try {
    instance.tool.dispose(instance.state);
  } catch (error) {
    console.error(`[panel] ${instance.tool.id} dispose failed`, error);
  }
  clearEditorHost({ surface: 'panel', tabId }); // P3-G: the tab's X32 registration lives until its instance goes
  usePanelHost.setState((s) => {
    const titles = { ...s.titles };
    const names = { ...s.names };
    const focus = { ...s.focus };
    delete titles[tabId];
    delete names[tabId];
    delete focus[tabId];
    const closing = new Set(s.closing);
    closing.delete(tabId);
    return { titles, names, focus, closing, version: s.version + 1 };
  });
}

// The strip's label for a tab, which the header shows too for a tool that registers nothing (P3-G §D2.3): the tool's
// title (a placeholder's tool id) and its `setTitle` suffix. A tab whose tool was unregistered while its veto kept it
// reads the declaration it was created under.
export function useToolTitle(tab: PanelTabRef): { tool: AnyTool | undefined; title: string; suffix: string | null } {
  const registered = usePanelHost((s) => s.tools.get(tab.toolId));
  const created = usePanelHost((s) => (s.version >= 0 ? instanceOf(tab.id)?.tool : undefined));
  const tool = registered ?? created;
  const suffix = usePanelHost((s) => s.titles[tab.id] ?? null);
  return { tool, title: tool?.title ?? tab.toolId, suffix };
}

export function setTitle(tabId: string, suffix: string | null): void {
  if ((usePanelHost.getState().titles[tabId] ?? null) === suffix) return;
  usePanelHost.setState((s) => ({ titles: { ...s.titles, [tabId]: suffix } }));
}

/** Calls a tab by its content: `title` is drawn, `by` (who made it) is in its tooltip and accessible name, `short`, or else its icon, stands for it in a tight row, and `icon` for its tool's. */
export function setName(tabId: string, name: TabName): void {
  const now = usePanelHost.getState().names[tabId];
  if (now !== undefined && now.title === name.title && now.by === name.by && now.short === name.short && now.icon === name.icon) return;
  usePanelHost.setState((s) => ({ names: { ...s.names, [tabId]: name } }));
}

export function requestFocus(tabId: string): void {
  usePanelHost.setState((s) => ({ focus: { ...s.focus, [tabId]: (s.focus[tabId] ?? 0) + 1 } }));
}

function setClosing(tabId: string, on: boolean): void {
  usePanelHost.setState((s) => {
    const closing = new Set(s.closing);
    if (on) closing.add(tabId);
    else closing.delete(tabId);
    return { closing };
  });
}

// ---- writes through C5's store -----------------------------------------------------------------------------------------

// Writes one list: the pins alone (`null`) or a session's effective list, `fn` mapping it (the pins ride through). It
// maintains the refs only (UX wave U8b, M2): the store repairs every scope the write reaches, and nothing comes into
// view by it; the selection passed along is the current one, which the store does not read as a request.
function writeRefs(appSessionId: AppSessionId | null, fn: (refs: PanelTabRef[]) => PanelTabRef[], group: SideGroupName = 'upper'): void {
  const l = layout();
  const activeTabId = selectionOf(appSessionId);
  l.setPanelTabs(appSessionId, { tabs: fn(l.effectivePanelTabs(appSessionId)), activeTabId }, group === 'lower' ? { group } : undefined);
}

// UX wave U8b (M3, decision 3): where the keyboard is in the side column. `menu`: inside a menu drawn in a portal from a
// group's strip (marked `data-side-group-menu`), whose item is an open from that group, so it counts as the opener's
// origin even when the item's opener names none (a plugin pane's, `openPaneTab`). `section`: inside a group's section,
// the weaker fallback after a group that holds the tool.
function keyboardGroup(): { menu: SideGroupName | null; section: SideGroupName | null } {
  const at = typeof document === 'undefined' ? null : document.activeElement;
  const name = (value: string | undefined) => (value === 'upper' || value === 'lower' ? value : null);
  return {
    menu: name(at?.closest<HTMLElement>('[data-side-group-menu]')?.dataset.sideGroupMenu),
    section: name(at?.closest<HTMLElement>('section[data-side-group]')?.dataset.sideGroup),
  };
}

// Where a new tab of `toolId` goes in its target's column: the opener's group (said, or the strip menu it was chosen
// from), else `groupForOpen`'s answer; the keyboard is read only when the target's column is the one on screen.
function groupFor(target: AppSessionId | null, toolId: string, origin: SideGroupName | undefined): SideGroupName {
  const state = layout();
  const keyboard = surfaceSession(state) === target ? keyboardGroup() : { menu: null, section: null };
  return groupForOpen(sideGroups(state, target), toolId, origin ?? keyboard.menu, keyboard.section);
}

// The space that holds a tool instance (the shown one, for one shown in every session), and the place it stands in there.
function locate(tabId: string): { key: SpaceKey; place: 'main' | 'side'; everywhere: boolean } | null {
  const state = layout();
  const everywhere = [...state.panelPinned, ...state.mainPins].some((ref) => ref.id === tabId);
  for (const key of spaceKeys(state)) {
    const place = placeOfTab(state, key, tabId);
    if (place !== null) return { key, place, everywhere };
  }
  return null;
}

// Brings a tool into view in its session's space, in the place it stands. The space itself is not brought forward (Binding
// 6): what is on screen changes only when it is the one shown, which the tool may then take the keyboard in.
function activateIn(target: AppSessionId | null, tabId: string): void {
  layout().revealTab(target, tabId);
  if (target === layout().shown) requestFocus(tabId);
}

// ---- tab ids -----------------------------------------------------------------------------------------------------------

function mintTabId(toolId: string): string {
  const taken = new Set([...allRefs().map((t) => t.id), ...instances.keys(), ...pending.map((p) => p.id)]);
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const id = `${toolId}:${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
    if (!taken.has(id)) return id;
  }
}

// ---- addTool -----------------------------------------------------------------------------------------------------------

// The refs a single-instance lookup reads: the target's space, in either place, with the ones shown in every session; never
// another session's.
const scopeRefs = (target: AppSessionId | null): PanelTabRef[] =>
  toolRefs(layout(), spaceKeyOf(target));

// The pre-hydration counterpart: a reservation in the same scope (targeting the same session unpinned, or any pin).
const inPendingScope = (entry: PendingAdd, target: AppSessionId | null) => entry.pin || (target !== null && entry.appSessionId === target);

interface Add {
  tool: AnyTool;
  target: AppSessionId | null;
  params: unknown;
  pin: boolean;
  activate: boolean;
  group?: SideGroupName;
  at?: AddToolOptions<unknown>['at'];
  asked?: 'agent';
}

// A tool shown in every session has one state for all of them, so an open for a session that is not on screen waits for it.
const waitsFor = (ref: PanelTabRef, { target }: Add): AppSessionId | null => (ref.pinned && target !== layout().shown ? target : null);

// Opens an existing single-instance tab: its state first when it has none, then `open`, then the call's activation.
function retarget(ref: PanelTabRef, add: Add): string {
  const session = waitsFor(ref, add);
  if (session !== null) {
    later.set(session, [...(later.get(session) ?? []), { tabId: ref.id, params: add.params, activate: add.activate }]);
    return ref.id;
  }
  const instance = ensureInstance(ref, add.tool, add.target);
  add.tool.open?.(instance.state, add.params);
  if (add.activate) activateIn(add.target, ref.id);
  return ref.id;
}

function openWaiting(shown: AppSessionId | null): void {
  const opens = shown === null ? undefined : later.get(shown);
  if (shown === null || opens === undefined) return;
  later.delete(shown);
  for (const { tabId, params, activate } of opens) {
    const ref = toolRefs(layout(), shown).find((entry) => entry.id === resolveId(tabId));
    const tool = ref && usePanelHost.getState().tools.get(ref.toolId);
    if (!ref || !tool) continue;
    tool.open?.(ensureInstance(ref, tool, shown).state, params); // one not drawn yet in this run has no state until now
    if (activate) activateIn(shown, ref.id);
  }
}

// One path for every add, now (after the barrier) or at the barrier: `id` is the reservation's when it was minted
// earlier, and `restored` the refs the barrier found, which a reservation may replace in place.
function applyAdd(add: Add, id?: string, restored?: ReadonlySet<string>): string {
  const { tool, target, params, pin, activate } = add;
  if (!tool.multiInstance) {
    const existing = scopeRefs(target).find((t) => t.toolId === tool.id);
    if (existing && id !== undefined && restored?.has(existing.id) && !instances.has(existing.id) && waitsFor(existing, add) === null) return replaceRestored(existing, add, id);
    if (existing) return retarget(existing, add);
  } else if (tool.reuse) {
    // UX wave U6b-1 (Decision 21): a multi-instance tool may name the tab of its own an add re-targets
    const own = scopeRefs(target).filter((t) => t.toolId === tool.id);
    const reused = own.find((t) => t.id === tool.reuse!(own, params));
    if (reused) return retarget(reused, add);
  }
  const tabId = id ?? mintTabId(tool.id);
  const ref: PanelTabRef = { id: tabId, toolId: tool.id, pinned: pin };
  createInstance(ref, tool, { appSessionId: target, session: heldRecord(target), instanceId: tabId, params });
  // Without `activate` the tab joins the strip and replaces nothing (a plugin roster's passive add; UX wave U8b, M2, decision 2). With two groups
  // it joins the one `groupFor` names (M3).
  if (add.at === undefined) writeRefs(target, (refs) => [...refs, ref], groupFor(target, tool.id, add.group));
  else layout().placeTab(target, toMain(ref), add.at, activate);
  if (activate) activateIn(target, tabId);
  return tabId;
}

// The barrier's in-place replacement: the reservation takes a restored, never-instantiated slot of its tool (position
// and `pinned` kept; `pin: true` on the call wins). The store reads the write as a replacement (same position, same tool,
// a new id) and moves the restored id's place in every scope, in view or remembered, to it.
function replaceRestored(existing: PanelTabRef, add: Add, id: string): string {
  const ref: PanelTabRef = { id, toolId: add.tool.id, pinned: add.pin || existing.pinned };
  createInstance(ref, add.tool, { appSessionId: add.target, session: heldRecord(add.target), instanceId: id, params: add.params });
  layout().replaceTool(existing.id, ref);
  aliases.set(existing.id, id);
  if (add.activate) activateIn(add.target, id);
  return id;
}

function addTool<P>(toolId: string, opts: AddToolOptions<P>): string {
  const tool = usePanelHost.getState().tools.get(toolId);
  if (!tool) throw new Error(`panel: no tool registered as ${toolId}`);
  const target = opts.appSessionId;
  const pin = opts.pin ?? false;
  const activate = opts.activate ?? true;
  if (target === null && !pin && opts.at === undefined) throw new Error('panel: a tab with no session must be pinned, or have a place');
  if (pin && !tool.pinnable) throw new Error(`panel: ${toolId} is not pinnable`);
  if (!layout().hydrated) {
    if (!tool.multiInstance) {
      const reserved = pending.find((p) => p.toolId === toolId && inPendingScope(p, target));
      if (reserved) {
        reserved.opens.push({ appSessionId: target, params: opts.params, activate, asked: opts.asked });
        return reserved.id;
      }
    }
    const id = mintTabId(toolId);
    pending.push({ id, toolId, appSessionId: target, params: opts.params, pin, activate, group: opts.group, at: opts.at, asked: opts.asked, opens: [] });
    return id;
  }
  const id = applyAdd({ tool, target, params: opts.params, pin, activate, group: opts.group, at: opts.at, asked: opts.asked });
  if (activate && opts.asked === undefined) landedIn(target); // the person's own, from a conversation shown as a guest
  return id;
}

// ---- the barrier -------------------------------------------------------------------------------------------------------

function passBarrier(): void {
  barrierPassed = true;
  const l = layout();
  const restored = new Set(allRefs(l).map((t) => t.id));
  // A Log reads a file of the run it was opened in, so none comes back: gone from every space before anything is drawn.
  l.removeTools(new Set(allRefs(l).flatMap((t) => (t.toolId === LOG_TOOL ? [t.id] : []))));
  const entries = pending;
  pending = [];
  for (const entry of entries) {
    // A target C5's hydration would not keep a list for cancels the entry whole, its queued opens with it.
    if (entry.appSessionId !== null && !known(entry.appSessionId)) continue;
    const tool = usePanelHost.getState().tools.get(entry.toolId);
    if (!tool) continue; // unregistered while it waited
    const tabId = applyAdd({ tool, target: entry.appSessionId, params: entry.params, pin: entry.pin, activate: entry.activate, group: entry.group, at: entry.at, asked: entry.asked }, entry.id, restored);
    if (tabId !== entry.id) aliases.set(entry.id, tabId);
    for (const queued of entry.opens) {
      if (queued.appSessionId !== null && !known(queued.appSessionId)) continue;
      const ref = allRefs().find((t) => t.id === tabId);
      if (ref) retarget(ref, { tool, target: queued.appSessionId, params: queued.params, pin: false, activate: queued.activate, asked: queued.asked });
    }
  }
}

// UX wave U8b (M2, decision 3): the tab of each tool last in view in this run, by scope, which a click on the tool's icon
// brings back while it is still a ref of that scope (`toggleSurface`). Noted from every change of a scope's stack.
const lastInView = new Map<string, Map<string, string>>();

function noteInView(state: LayoutState, prev: LayoutState): void {
  const { stacks } = state.panelSurfaces;
  if (stacks === prev.panelSurfaces.stacks) return;
  for (const [scope, ids] of Object.entries(stacks)) {
    if (ids === prev.panelSurfaces.stacks[scope] || ids.length === 0) continue;
    const session = scope === surfaceScope(null) ? null : (scope as AppSessionId);
    const byTool = lastInView.get(scope) ?? new Map<string, string>();
    for (const tab of surfaceTabs(state, session)) byTool.set(tab.toolId, tab.id);
    lastInView.set(scope, byTool);
  }
}

export function lastInViewOf(appSessionId: AppSessionId | null, toolId: string): PanelTabRef | undefined {
  const id = lastInView.get(surfaceScope(appSessionId))?.get(toolId);
  return id === undefined ? undefined : surfaceRefs(layout(), appSessionId).find((t) => t.id === id);
}

// Reconciliation: an instance no space holds (a removed session's, through C5's `dropSession`) is disposed without
// `beforeClose`, since no ref remains for a veto to keep.
function reconcile(): void {
  const live = heldToolIds(layout());
  for (const id of [...instances.keys()]) if (!live.has(id)) disposeInstance(id);
}

// Two tabs of one tool are told apart by a number, the lowest free one in the space as the tab comes to it, which it
// keeps wherever it goes.
function numberTools(state: LayoutState): void {
  const { numbers } = usePanelHost.getState();
  const next: Record<string, number> = {};
  for (const key of spaceKeys(state)) {
    const byTool = Map.groupBy(toolRefs(state, key), (ref) => ref.toolId);
    for (const refs of byTool.values()) {
      const taken = new Set(refs.flatMap((ref) => next[ref.id] ?? numbers[ref.id] ?? []));
      for (const ref of refs) {
        let number = next[ref.id] ?? numbers[ref.id];
        for (let free = 1; number === undefined; free += 1) if (!taken.has(free)) taken.add((number = free));
        next[ref.id] = number;
      }
    }
  }
  const ids = Object.keys(next);
  if (ids.length !== Object.keys(numbers).length || ids.some((id) => numbers[id] !== next[id])) usePanelHost.setState({ numbers: next });
}

const HOLDERS = ['panelPinned', 'mainPins', 'panelBySession', 'panelHome', 'main', 'spaces'] as const;

// The store-driven transitions: the barrier on `hydrated`'s false → true edge, reconciliation, and the collapsed → open
// focus request. Mount once, after `persistLayout` has subscribed (the barrier's flush runs inside the hydration
// notification, and persistence baselines on the first hydrated state it hears).
export function connectPanelHost(): () => void {
  const off = useLayout.subscribe((state, prev) => {
    if (state.hydrated && !prev.hydrated) passBarrier();
    if (HOLDERS.some((key) => state[key] !== prev[key])) {
      reconcile();
      numberTools(layout()); // what the barrier wrote just above included
    }
    noteInView(state, prev);
    if (state.shown !== prev.shown) openWaiting(state.shown);
    // P4-B3x: not when the panel opens because an Expand that folded it ended: the dock hands the keyboard to the
    // session's composer (P4-B3's Decision Log 7), which a tool taking it here would undo.
    if (state.shown === prev.shown && prev.regions.panel.collapsed && !state.regions.panel.collapsed && !foldEnded(prev.main, state.main)) {
      const selected = selectedPanelTabId();
      if (selected !== null) requestFocus(selected);
    }
  });
  // Connected after hydration (an HMR reload of this module): the barrier runs now, once, and anything pending lands.
  if (layout().hydrated && !barrierPassed) passBarrier();
  numberTools(layout());
  return off;
}

// ---- showing in every session -------------------------------------------------------------------------------------------

// Shown in every session, in the place it stands, or in this one alone again (D-10).
export function togglePinned(id: string): void {
  const tabId = resolveId(id);
  const everywhere = [...layout().panelPinned, ...layout().mainPins].some((ref) => ref.id === tabId);
  layout().setPanelTabPinned(layout().shown, tabId, !everywhere);
}

// ---- registration and the public surface ---------------------------------------------------------------------------------

export function registerPanelTool<S, P>(tool: PanelTool<S, P>): () => void {
  const declared = tool as unknown as AnyTool;
  const token = Symbol(tool.id);
  registrations.set(tool.id, token);
  for (const instance of instances.values()) if (instance.tool.id === tool.id) instance.tool = declared;
  usePanelHost.setState((s) => ({ tools: new Map(s.tools).set(tool.id, declared), version: s.version + 1 }));
  return () => {
    if (registrations.get(tool.id) !== token) return;
    registrations.delete(tool.id);
    usePanelHost.setState((s) => {
      const tools = new Map(s.tools);
      tools.delete(tool.id);
      return { tools };
    });
    // Every ref of the tool closes as closeTab closes it: an instance asks `beforeClose` first (a veto keeps the tab,
    // rendered with the declaration it was created under); a ref with no instance goes as a placeholder does.
    const refs = allRefs().filter((t) => t.toolId === tool.id);
    const bare = new Set(refs.flatMap((t) => (instances.has(t.id) ? [] : [t.id])));
    layout().removeTools(bare);
    for (const ref of refs) if (!bare.has(ref.id)) void panelHost.closeTab(ref.id);
  };
}

export const panelHost = {
  addTool,
  // Shows the tab in place of its group's (UX wave U8b: `showSurfaceTab`, which shows a hidden column) and, on screen,
  // asks it to take the keyboard; `focus: false` shows it alone (a move the person did not make, which leaves the
  // keyboard where it is).
  selectTab(id: string, { focus = true }: { focus?: boolean } = {}): void {
    const tabId = resolveId(id);
    const at = locate(tabId);
    if (!at) return;
    const owner = sessionOfSpace(at.key);
    if (focus) activateIn(owner, tabId); // passive roster changes open no hidden sidebar and take no keyboard
    else if (at.place === 'side') layout().showSurfaceTab(owner, tabId);
    else layout().revealTab(owner, tabId);
  },
  // Whether the tab may close, asked of the person where there is something to ask, and nothing ended by it.
  async mayClose(id: string): Promise<boolean> {
    const instance = instanceOf(id);
    if (!instance) return true;
    try {
      const editor = askEditorHostClose({ surface: 'panel', tabId: instance.ref.id });
      return (editor === null || (await editor)) && (await (instance.tool.mayClose?.(instance.state) ?? true));
    } catch (error) {
      console.error(`[panel] ${instance.tool.id} mayClose failed`, error);
      return false;
    }
  },
  closeTab(id: string): Promise<boolean> {
    const tabId = resolveId(id);
    const instance = instances.get(tabId);
    const remove = () => layout().removeTools(new Set([tabId]), locate(tabId)?.key);
    if (!instance) {
      remove();
      return Promise.resolve(true);
    }
    if (instance.closing) return instance.closing;
    const closing = (async () => {
      let allowed = false;
      try {
        // P3-G (§D2.3): an editor's X32 closeGuard first; its veto stops before the tool is asked.
        const editor = askEditorHostClose({ surface: 'panel', tabId });
        allowed = (editor === null || (await editor)) && (await instance.tool.beforeClose(instance.state));
      } catch (error) {
        console.error(`[panel] ${instance.tool.id} beforeClose failed`, error);
      }
      if (instances.get(tabId) !== instance) return true; // reconciliation disposed it meanwhile
      instance.closing = null;
      if (!allowed) {
        setClosing(tabId, false);
        return false;
      }
      remove(); // reconciliation disposes it as the last space lets it go
      disposeInstance(tabId);
      return true;
    })();
    instance.closing = closing;
    setClosing(tabId, true);
    return closing;
  },
  // Lets go of what a session's own tools keep running with nothing in it, their tabs staying (`PanelTool.rest`), while
  // `still` says that is wanted. False while one of them runs something.
  async rest(session: AppSessionId, still: () => boolean): Promise<boolean> {
    const answers = await Promise.all(toolRefs(layout(), session).filter((ref) => !ref.pinned).map(async ({ id }) => {
      const instance = instances.get(id);
      if (instance?.tool.rest === undefined || instance.closing) return true;
      const ended = await instance.tool.rest(instance.state, still);
      if (!ended || instances.get(id) !== instance) return ended;
      const params = layout().panelParams[id];
      disposeInstance(id);
      if (params !== undefined) layout().setPanelParams(id, params); // what its return starts from
      if (layout().shown === session) ensureShownInstances(toolRefs(layout(), session).filter((ref) => ref.id === id), session); // shown as it ended
      return true;
    }));
    return answers.every(Boolean);
  },
  handOver(to: { chat: AppSessionId; session: AppSessionId; was: string; now: string }): void {
    for (const { tool, state } of instances.values()) tool.handOver?.(state, to);
  },
  // Hides the side column for the shown scope (the cards show); its tabs and what each group shows are kept.
  showSummary(): void {
    const shown = surfaceSession(layout());
    if (surfaceTabs(layout(), shown).length > 0) layout().hideSurfaces(shown);
  },
  tools(): PanelTool<unknown, unknown>[] {
    return [...usePanelHost.getState().tools.values()];
  },
};

// Tests and the harness's debug strip.
export const pendingAdds = (): readonly PendingAdd[] => pending;

// Tests: forget every tool, instance and pending add without disposing anything.
export function resetPanelHost(): void {
  instances.clear();
  registrations.clear();
  pending = [];
  barrierPassed = false;
  aliases.clear();
  lastInView.clear();
  later = new Map();
  usePanelHost.setState(initialState());
}

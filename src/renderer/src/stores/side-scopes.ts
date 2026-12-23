// What the right sidebar has in view, per scope (UX wave U8b,
// docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md): how a change of a scope's tabs is repaired, and how the
// repaired values are written back. Pure; the store and the spaces' transitions (`spaces.ts`) write through these.
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelGroups, PanelSessionState, PanelSurfaces, PanelTabRef } from '@shared/ipc/schema/layout';
import { groupOf, joinLower, repairScope, scopeValues, surfaceRefs, surfaceScope, type ScopeValues, type SideGroup, type SideGroups } from '../panel/surface-model';
import type { LayoutState } from './layout';

// Two JSON values alike, whatever order their keys were written in (a key holding undefined counts as absent, as JSON
// drops it): what the reader made of a stored value against the value itself, and a tool's params against those held.
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => sameJson(v, (b as unknown[])[i]));
  const keys = (o: object) => Object.entries(o).filter(([, v]) => v !== undefined);
  const left = keys(a);
  const right = new Map(keys(b));
  return left.length === right.size && left.every(([k, v]) => right.has(k) && sameJson(v, right.get(k)));
}

export type Scoped = Pick<LayoutState, 'panelPinned' | 'panelHome' | 'panelBySession' | 'panelActiveNoSession' | 'panelSurfaces' | 'panelGroups'>;
type ScopePatch = Pick<LayoutState, 'panelBySession' | 'panelActiveNoSession' | 'panelGroups'> & { stacks: Record<string, string[] | undefined> };

export const sameRefs = (a: readonly PanelTabRef[], b: readonly PanelTabRef[]) =>
  a.length === b.length && a.every((t, i) => t.id === b[i].id && t.toolId === b[i].toolId && t.pinned === b[i].pinned && t.tab === b[i].tab);

// The ids one write of a list replaced in place (the host's barrier gives a restored ref a new id where it stands): at a
// position of the writer's list, a ref of the same tool under an id the list did not hold, the old id gone from it.
export function renamedIn(before: readonly PanelTabRef[], after: readonly PanelTabRef[]): Map<string, string> | undefined {
  if (before.length !== after.length) return undefined;
  const was = new Set(before.map((t) => t.id));
  const is = new Set(after.map((t) => t.id));
  const renamed = new Map<string, string>();
  before.forEach((tab, i) => {
    const next = after[i];
    if (tab.id !== next.id && tab.toolId === next.toolId && !is.has(tab.id) && !was.has(next.id)) renamed.set(tab.id, next.id);
  });
  return renamed.size > 0 ? renamed : undefined;
}

// Decision 7 of M1: `panelTools.groups` keeps the entries of scopes some list holds (`@none`, and each session with a list).
export function liveGroups(lower: PanelGroups['lower'], bySession: ReadonlyMap<AppSessionId, PanelSessionState>): PanelGroups['lower'] {
  const kept = Object.entries(lower).filter(([scope]) => scope === surfaceScope(null) || bySession.has(scope as AppSessionId));
  return kept.length === Object.keys(lower).length ? lower : Object.fromEntries(kept);
}

// Writes scopes' values into a state: the stacks to set (undefined: the key removed), each selection, each lower entry.
export function scopePatch(state: Scoped, entries: Iterable<[AppSessionId | null, ScopeValues]>): ScopePatch {
  let panelBySession = state.panelBySession;
  let panelActiveNoSession = state.panelActiveNoSession;
  let lower = state.panelGroups.lower;
  const stacks: Record<string, string[] | undefined> = {};
  for (const [session, values] of entries) {
    const scope = surfaceScope(session);
    const now = scopeValues(state, session);
    if (!sameJson(now.stack, values.stack)) stacks[scope] = values.stack;
    if (session === null) panelActiveNoSession = values.activeTabId;
    else if (now.activeTabId !== values.activeTabId || !panelBySession.has(session)) {
      if (panelBySession === state.panelBySession) panelBySession = new Map(panelBySession);
      const own = panelBySession.get(session) ?? { tabs: [], activeTabId: null };
      panelBySession.set(session, { ...own, activeTabId: values.activeTabId });
    }
    if (!sameJson(now.lower, values.lower)) {
      lower = { ...lower };
      if (values.lower === undefined) delete lower[scope];
      else lower[scope] = values.lower;
    }
  }
  lower = liveGroups(lower, panelBySession);
  const panelGroups = lower === state.panelGroups.lower ? state.panelGroups : { version: 1 as const, lower };
  return { stacks, panelBySession, panelActiveNoSession, panelGroups };
}

export const withStacks = (surfaces: PanelSurfaces, stacks: Record<string, string[] | undefined>): PanelSurfaces => {
  if (Object.keys(stacks).length === 0) return surfaces;
  const next = { ...surfaces.stacks };
  for (const [scope, ids] of Object.entries(stacks)) {
    if (ids === undefined) delete next[scope];
    else next[scope] = ids;
  }
  return { ...surfaces, stacks: next };
};

// Decision 5 of M1: after a writer changed refs (`prev` to `next`), every scope whose refs changed has its values repaired
// (`repairScope`), each session with a list and `@none`; the writer's own scope among them (M2: no writer of refs sets
// what is in view).
export function repairedScopes(prev: Scoped, next: Scoped, renamed?: ReadonlyMap<string, string>): [AppSessionId | null, ScopeValues][] {
  const repaired: [AppSessionId | null, ScopeValues][] = [];
  const pinsSame = prev.panelPinned === next.panelPinned || sameRefs(prev.panelPinned, next.panelPinned);
  for (const session of [null, ...next.panelBySession.keys()]) {
    const refs = surfaceRefs(next, session);
    const own = (s: Scoped) => (session === null ? s.panelHome : s.panelBySession.get(session)?.tabs);
    if (pinsSame && own(prev) === own(next)) continue;
    const before = surfaceRefs(prev, session);
    if (sameRefs(before, refs)) continue;
    const values = repairScope({ refs: before, ...scopeValues(prev, session) }, refs, renamed);
    if (!sameJson(values, scopeValues(next, session))) repaired.push([session, values]);
  }
  return repaired;
}

// M3: the refs one write added to its writer's scope (`before` its refs then) join that scope's lower group, when it has
// one; an id the write renamed in place is no new ref.
export function placedBelow(prev: Scoped, after: Scoped, repaired: [AppSessionId | null, ScopeValues][], session: AppSessionId | null, before: readonly PanelTabRef[], renamed?: ReadonlyMap<string, string>): [AppSessionId | null, ScopeValues][] {
  const held = new Set([...before.map((t) => t.id), ...(renamed?.values() ?? [])]);
  const added = surfaceRefs(after, session).flatMap((t) => (held.has(t.id) ? [] : [t.id]));
  const at = repaired.findIndex(([scope]) => scope === session);
  const values = at === -1 ? scopeValues(prev, session) : repaired[at][1];
  const joined = joinLower(values, added);
  if (joined === values) return repaired;
  return at === -1 ? [...repaired, [session, joined]] : repaired.map((entry, i) => (i === at ? [session, joined] : entry));
}

// A group's tab that takes the place of `tabId` leaving it: the next tab to its right that stays, else the last one.
function neighbour(group: SideGroup, tabId: string, left: readonly PanelTabRef[]): PanelTabRef | null {
  const ids = new Set(left.map((t) => t.id));
  return group.tabs.slice(group.tabs.findIndex((t) => t.id === tabId) + 1).find((t) => ids.has(t.id)) ?? left.at(-1) ?? null;
}

// `moveSurfaceTab`'s groups: the tab joins the other group and is in view there, the group it left shows its neighbour;
// moving a group's only tab leaves one group; moving below with one group makes the second group with that tab alone,
// refused (null) when the group has one tab.
export function groupsAfterMove(groups: SideGroups, refs: readonly PanelTabRef[], tabId: string, to: 'upper' | 'lower'): SideGroups | null {
  const from = groupOf(groups, tabId);
  const tab = refs.find((t) => t.id === tabId);
  if (from === null || from === to || tab === undefined) return null;
  if (groups.lower === null) {
    const left = groups.upper.tabs.filter((t) => t.id !== tabId);
    if (left.length === 0) return null;
    const shown = groups.upper.shown !== null && groups.upper.shown.id !== tabId ? groups.upper.shown : neighbour(groups.upper, tabId, left);
    return { upper: { tabs: left, shown }, lower: { tabs: [tab], shown: tab, share: 0.5 }, hidden: false };
  }
  const source = from === 'upper' ? groups.upper : groups.lower;
  const target = from === 'upper' ? groups.lower : groups.upper;
  const left = source.tabs.filter((t) => t.id !== tabId);
  if (left.length === 0) return { upper: { tabs: [...refs], shown: tab }, lower: null, hidden: false };
  const moved: SideGroup = { tabs: refs.filter((t) => t.id === tabId || target.tabs.includes(t)), shown: tab };
  const stayed: SideGroup = { tabs: left, shown: source.shown !== null && source.shown.id !== tabId ? source.shown : neighbour(source, tabId, left) };
  const [upper, lower] = from === 'upper' ? [stayed, moved] : [moved, stayed];
  return { upper, lower: { ...lower, share: groups.lower.share }, hidden: false };
}


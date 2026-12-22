// X32, the editor host contract (the P3-G execution document §D2.3; ledger §5): what an editor body tells the header
// above it about itself, the same in a panel tab and in a main tab. One registration per scope, a scope being the tab
// the body renders in; a body learns its scope from context (`useEditorHostScope`: ToolBody provides the panel tab's,
// the main pane the main tab's) or, outside React, from `PanelToolContext.editorHost`. Today's tools register nothing
// and the header shows their strip label; P3-L, B, C, D and E register their editors here.
// A registration lives as long as its tab, not its mounted body (§D2.3, M3's review): only the active body is mounted,
// and an inactive tab's closeGuard must still veto its close, so a guard or an action reads the tab's own state (X5),
// never a body's component state. The panel host clears a scope when it disposes the tab's instance; a main tab's scope
// is cleared here when the tab leaves `main` (closed, replaced, dropped), whatever registered it.
import { createContext, useContext, useLayoutEffect, useRef, type ComponentType } from 'react';
import { create } from 'zustand';
import type { TabRef } from '@shared/ipc/schema/layout';
import { useLayout } from '../stores/layout';
import { heldTabs, type SpaceKey } from '../stores/spaces';
import type { TipSide } from '../ui/tip';

export type SavedState = 'saved' | 'saving' | 'unsaved' | 'reconnecting' | 'readonly';
// P4-B5: `pinned`, drawn in the row beside the first three rather than counted among them (the header's Send to); folded
// into "More actions" only under the narrow header, as every action is.
// The word cut (M5's G558): `unavailable`, why the action cannot act now; the header draws it greyed and still in the
// keyboard's reach, its reason the tooltip and the description, and its press does nothing. `disabled` takes the control
// out of the Tab order and says nothing; prefer a reason.
// `tipSide`: where its tooltip opens, when not above (Tip's rule; the design system's Check against law, G558).
export interface EditorHostAction { id: string; label: string; icon?: ComponentType<{ className?: string }>; onSelect(): void; disabled?: boolean; unavailable?: string | null; pressed?: boolean; pinned?: boolean; tipSide?: TipSide }
// UX wave U10b (§B.5 of docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md): `checked`, an entry drawn as a
// checkbox item (a document's page: Letter, A4, Compact) after the menu's other rows and a separator.
export interface EditorHostExport { id: string; label: string; onSelect(): void; disabled?: boolean; children?: readonly EditorHostExport[]; description?: string; checked?: boolean }
export interface EditorHostRegistration {
  title: string;
  /** An editor-owned toolbar can host the saved state/actions and region controls instead of a duplicate metadata row. */
  toolbarHost?: { element: HTMLElement; menuLabel: string } | null;
  breadcrumb?: readonly string[];
  saved?: SavedState | null; // absent or null: no indicator
  unresolved?: number; // 0 or absent: no count
  actions?: readonly EditorHostAction[]; // version history, Open in tab, comments, …
  exports?: readonly EditorHostExport[];
  closeGuard?: (() => Promise<boolean>) | null; // false keeps the tab open (the editor shows its own confirmation)
}
// Named by the tab and not by where it stands: `panel`, a tool instance, whose id is its own everywhere; `main`, a tab of
// the main area's kinds, whose id says what it shows, so its space tells two tabs of one file apart. A tab keeps its scope
// through a move.
export type EditorHostScope = { surface: 'panel'; tabId: string } | { surface: 'main'; space: SpaceKey; tabId: string };
export interface EditorHostHandle { update(patch: Partial<EditorHostRegistration>): void; dispose(): void }

// The header's copy for each saved state (Claude Desktop's words; `unsaved` is MAWS's "not yet saved").
export const SAVED_COPY: Record<SavedState, string> = {
  saved: 'All changes saved',
  saving: 'Saving…',
  unsaved: 'Unsaved changes',
  reconnecting: 'Reconnecting…',
  readonly: 'Read-only',
};

export const editorHostKey = (scope: EditorHostScope): string => (scope.surface === 'panel' ? `panel:${scope.tabId}` : `main:${scope.space}|${scope.tabId}`);
const keyOf = editorHostKey;
/** The scope a tab of a space registers under, wherever it stands. */
export const scopeOfTab = (space: SpaceKey, tab: Pick<TabRef, 'id' | 'kind'>): EditorHostScope => (tab.kind === 'tool' ? { surface: 'panel', tabId: tab.id } : { surface: 'main', space, tabId: tab.id });

// What the headers draw, by scope key; `tokens` names each scope's current registration, so a replaced or cleared
// registration's handle is recognised as stale. `unmounted` holds the tokens whose registering hook's body has unmounted
// (the tab is inactive): a registration replacing one of those is that tab's body remounting, not a second editor.
const useEditorHosts = create<{ entries: Readonly<Record<string, EditorHostRegistration>> }>()(() => ({ entries: {} }));
const tokens = new Map<string, symbol>();
const unmounted = new WeakSet<symbol>();

function write(key: string, registration: EditorHostRegistration | null): void {
  useEditorHosts.setState((s) => {
    const entries = { ...s.entries };
    if (registration) entries[key] = registration;
    else delete entries[key];
    return { entries };
  });
}

const sameFields = (a: EditorHostRegistration, b: EditorHostRegistration): boolean => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof EditorHostRegistration)[]);
  return [...keys].every((k) => a[k] === b[k]);
};

export function registerEditorHost(scope: EditorHostScope, host: EditorHostRegistration): EditorHostHandle {
  return register(scope, host).handle;
}

function register(scope: EditorHostScope, host: EditorHostRegistration): { handle: EditorHostHandle; token: symbol } {
  const key = keyOf(scope);
  const previous = tokens.get(key);
  if (previous && !unmounted.has(previous) && import.meta.env.DEV) console.warn(`[editor-host] a second registration for ${key} replaces the first`);
  const token = Symbol(key);
  tokens.set(key, token);
  if (scope.surface === 'main') mainScopes.set(key, scope);
  write(key, { ...host });
  const live = () => tokens.get(key) === token;
  const handle: EditorHostHandle = {
    update(patch) {
      if (!live()) return;
      const current = useEditorHosts.getState().entries[key];
      const next = { ...current, ...patch };
      if (!sameFields(current, next)) write(key, next);
    },
    dispose() {
      if (!live()) return;
      tokens.delete(key);
      write(key, null);
    },
  };
  return { handle, token };
}

/**
 * A registration that goes with an editor's state to the tab that takes it (`artifacts/registry.ts`), so the tab's close
 * asks the editor before its body has been drawn there. A body mounted in the scope already says its own.
 */
export function inheritEditorHost(scope: EditorHostScope, host: EditorHostRegistration): void {
  const current = tokens.get(keyOf(scope));
  if (current !== undefined && !unmounted.has(current)) return;
  unmounted.add(register(scope, { ...host, toolbarHost: undefined }).token); // the toolbar is the body's that was left
}

// The scope's registration goes and its handle with it: the tab itself went (the panel host disposing its instance, a
// main tab leaving `main`).
export function clearEditorHost(scope: EditorHostScope): void {
  const key = keyOf(scope);
  mainScopes.delete(key);
  if (!tokens.delete(key)) return;
  write(key, null);
}

// A main-kind tab's registration whose tab no space holds any more (closed, dropped with its session) is cleared, whatever
// made it; a tab moving between places, or whose space is not shown, keeps it.
const mainScopes = new Map<string, EditorHostScope>();
useLayout.subscribe((state, before) => {
  if (state.main === before.main && state.spaces === before.spaces && state.panelBySession === before.panelBySession && state.panelHome === before.panelHome) return;
  if (mainScopes.size === 0) return;
  const held = new Set(heldTabs(state).map(({ space, tab }) => keyOf({ surface: 'main', space, tabId: tab.id })));
  for (const [key, scope] of [...mainScopes]) if (!held.has(key)) clearEditorHost(scope);
});

export const editorHostOf = (scope: EditorHostScope): EditorHostRegistration | null => useEditorHosts.getState().entries[keyOf(scope)] ?? null;

export function useEditorHostRegistration(scope: EditorHostScope | null): EditorHostRegistration | null {
  const key = scope ? keyOf(scope) : null;
  return useEditorHosts((s) => (key === null ? null : (s.entries[key] ?? null)));
}

// Asked by both close paths before the tab's own guard: the registration's closeGuard answer, a guard that throws keeping
// the tab as the shell's kind guards do; null when the tab has no closeGuard, so a caller with nothing to ask awaits
// nothing and its own guard runs in the same tick as before X32.
export function askEditorHostClose(scope: EditorHostScope): Promise<boolean> | null {
  const guard = editorHostOf(scope)?.closeGuard;
  if (!guard) return null;
  return (async () => {
    try {
      return await guard();
    } catch (error) {
      console.error(`[editor-host] closeGuard for ${keyOf(scope)} failed; keeping the tab`, error);
      return false;
    }
  })();
}

export const EditorHostScopeContext = createContext<EditorHostScope | null>(null);

export const useEditorHostScope = (): EditorHostScope | null => useContext(EditorHostScopeContext);

// Every optional field named, so a render that drops one clears it from the registration.
const CLEARED: Partial<EditorHostRegistration> = { breadcrumb: undefined, saved: undefined, unresolved: undefined, actions: undefined, exports: undefined, closeGuard: undefined };

// Registers on mount, updates with each render's fields. The registration outlives the body: an unmount (a tab switch)
// keeps it for the tab, and the tab's body mounting again replaces it. A mounted body that changes its scope moves its
// registration (the old scope's goes); a null scope (rendered outside any tab, or an editor withdrawing) registers nothing.
export function useEditorHost(scope: EditorHostScope | null, host: EditorHostRegistration): void {
  const surface = scope?.surface ?? null;
  const space = scope?.surface === 'main' ? scope.space : null;
  const tabId = scope?.tabId ?? null;
  const handle = useRef<EditorHostHandle | null>(null);
  const latest = useRef(host);
  useLayoutEffect(() => {
    latest.current = host;
    handle.current?.update({ ...CLEARED, ...host });
  });
  useLayoutEffect(() => {
    // A scope change while mounted: the body withdraws from the scope it registered under.
    handle.current?.dispose();
    handle.current = null;
    if (surface === null || tabId === null) return;
    const registered = register(surface === 'main' ? { surface, space: space!, tabId } : { surface, tabId }, latest.current);
    handle.current = registered.handle;
    return () => {
      // Unmounting, or about to register again: the registration stays with the tab, marked as having no body.
      unmounted.add(registered.token);
    };
  }, [surface, space, tabId]);
}

// P3-L start (M6b fix wave 1; X32, additive): focus back to an action's control in the header drawn over a scope, for
// an editor whose own UI an action opened and that is done with it (a dismissed comment card gives focus back to
// Comment, as E2's viewer did). The header over the scope answers: the action's button when it is drawn, "More actions"
// when the action is folded there; false when no header is over the scope, the action is not in it, or its control is
// disabled, so the editor can focus something of its own instead.
const headerFocus = new Map<string, (actionId: string) => boolean>();

export const focusEditorHostAction = (scope: EditorHostScope, actionId: string): boolean => headerFocus.get(keyOf(scope))?.(actionId) ?? false;

// The header's side: `focus` answers for the scope while the header is mounted over it (its latest render's).
export function useEditorHeaderFocus(scope: EditorHostScope | null, focus: (actionId: string) => boolean): void {
  const latest = useRef(focus);
  useLayoutEffect(() => {
    latest.current = focus;
  });
  const key = scope ? keyOf(scope) : null;
  useLayoutEffect(() => {
    if (key === null) return;
    const entry = (actionId: string) => latest.current(actionId);
    headerFocus.set(key, entry);
    return () => {
      if (headerFocus.get(key) === entry) headerFocus.delete(key);
    };
  }, [key]);
}
// P3-L end

// Tests: forget every registration.
export function resetEditorHosts(): void {
  tokens.clear();
  mainScopes.clear();
  useEditorHosts.setState({ entries: {} });
}

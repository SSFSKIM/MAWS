// Where a page is drawn: beside the sidebar in place of the tabs, or as a tab of a session's space. The page is one
// component in both. What it shows (its address, `Destination`) and how it was left (its filters, its search) belong to
// the place, so a tab and the page change nothing of each other's; what it lists is read from the stores both read.
import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { create, createStore, useStore, type StoreApi, type UseBoundStore } from 'zustand';
import type { Destination } from '@shared/ipc/schema/layout';
import { useLayout } from '../stores/layout';

export type PageKind = Destination['kind'];

export interface PagePlace {
  tab: string | null; // the tab's id; null: the page beside the sidebar
  go(to: Destination): void; // the page shows something else of its own: a task's card, a project's list
}

const BESIDE: PagePlace = { tab: null, go: (to) => useLayout.getState().openDestination(to) };
export const PagePlaceContext = createContext<PagePlace>(BESIDE);
export const usePagePlace = (): PagePlace => useContext(PagePlaceContext);

/** What of a page's state a tab keeps across a restart, and how it is read again: `read` is handed whatever was stored. */
interface Kept<T> { keep(state: T): unknown; read(stored: unknown): Partial<T> }

/**
 * A page's state, one for each place it is drawn in: `[useIt, useItHere]`. In a component `useIt` reads that place's, and
 * `useItHere` is its store, for a component's writes. `useIt.getState` and `setState` are the page's beside the sidebar,
 * for what opens it there; the third gives a place's store outside a component. (Two names, and no hook on a hook, which the React Compiler refuses.)
 */
export type PageState<T> = readonly [UseBoundStore<StoreApi<T>>, () => StoreApi<T>, (tab: string | null) => StoreApi<T>];

interface Tab { kind: PageKind; left: Map<string, unknown>; stores: Map<string, StoreApi<unknown>>; stored: Record<string, unknown>; write(stored: Record<string, unknown>): void }
const tabs = new Map<string, Tab>();
const beside = new Map<string, unknown>(); // what `useKept` holds on the page as it stands now, by its name
const copies: { kind: PageKind; copy(tab: string): void }[] = [];

/** `page`: where the page beside the sidebar keeps this, when that is another store. */
export function pageState<T extends object>(kind: PageKind, name: string, initial: T, { kept, page: pageOwn }: { kept?: Kept<T>; page?: () => T } = {}): PageState<T> {
  const page = create<T>()(() => initial);
  const of = (id: string | null): StoreApi<T> => {
    const tab = id === null ? undefined : tabs.get(id);
    if (tab === undefined) return page;
    const held = tab.stores.get(name) as StoreApi<T> | undefined;
    if (held !== undefined) return held;
    const store = createStore<T>()(() => ({ ...initial, ...(name in tab.stored ? kept?.read(tab.stored[name]) : undefined) }));
    tab.stores.set(name, store as StoreApi<unknown>);
    if (kept !== undefined) store.subscribe((state) => {
      tab.stored = { ...tab.stored, [name]: kept.keep(state) };
      tab.write(tab.stored);
    });
    return store;
  };
  copies.push({ kind, copy: (id) => of(id).setState(pageOwn?.() ?? page.getState(), true) });
  const usePageState = <U,>(selector: (state: T) => U): U => useStore(of(usePagePlace().tab), selector);
  const useWhole = ((selector?: (state: T) => unknown) => usePageState(selector ?? ((state) => state))) as UseBoundStore<StoreApi<T>>;
  const usePlaceStore = (): StoreApi<T> => of(usePagePlace().tab);
  return [Object.assign(useWhole, page), usePlaceStore, of];
}

/** A tab begins to hold a page, as `stored` left it; `write` is told what to store as it changes. */
export function holdPage(id: string, kind: PageKind, stored: unknown, write: Tab['write']): void {
  tabs.set(id, { kind, left: new Map(), stores: new Map(), stored: typeof stored === 'object' && stored !== null ? { ...stored } : {}, write });
}
export const letPageGo = (id: string): void => void tabs.delete(id);
/** The tab's page becomes as the page beside the sidebar, which is open, stands now: its filters, its search and what its parts hold. */
export function likeThePage(id: string): void {
  const tab = tabs.get(id);
  if (tab === undefined) return;
  for (const each of copies) if (each.kind === tab.kind) each.copy(id);
  for (const [name, value] of beside) tab.left.set(name, value);
}

// On the page a value is there while its component is: the page starts again each time it is opened.
function leave(tab: string | null, name: string, value: unknown): (() => void) | undefined {
  const left = tab === null ? beside : tabs.get(tab)?.left;
  left?.set(name, value);
  return tab === null ? () => void beside.delete(name) : undefined;
}
/** A component's own state, kept in a tab while the tab is behind another and has no body; on the page it goes with the page. */
export function useKept<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const { tab } = usePagePlace();
  const [value, set] = useState<T>(() => {
    const left = tab === null ? undefined : tabs.get(tab)?.left;
    return left?.has(name) === true ? (left.get(name) as T) : initial;
  });
  useEffect(() => leave(tab, name, value), [tab, name, value]);
  return [value, set];
}

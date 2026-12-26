// Whether a surface is on screen (perf-under-load M7, board 951; the spec's Design §6 and Interfaces §H). A surface that
// is not shown does no work: it reads nothing again, holds no watch past its grace, and draws its current state once
// when it is shown again, never what it missed in between.
//
// Not shown: the document is hidden (a minimized window, another Space), or a host has covered or collapsed what is under
// it: a page over the main region and the side column (`Shell`, `PanelRegion`), the side column collapsed to no width,
// the card column off. Settings is a dialog over the window, through which the main region stays visible, so it covers
// nothing. `session.setVisible` still reports what it reports (focus-gated, main's attended set); this is the renderer's
// own reading of the same screen, with the document's and the covering page's state added.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

/**
 * Whether what is under a host is on screen, as a store: a host's scope is the same object while it is mounted, so what
 * follows it without drawing it (the row clock's listener) hears the change and nothing re-renders for it. What draws
 * from it reads `useShown`, a context value, so it renders in the host's own pass: one commit for a host's change.
 */
export interface ShownScope {
  get(): boolean;
  subscribe(listener: () => void): () => void;
}

// the document's: hidden while minimized, on another Space, or its window hidden
const DOCUMENT: ShownScope = {
  get: () => !document.hidden,
  subscribe(listener) {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

function scopeUnder(outer: ShownScope, placed: boolean): ShownScope & { place(placed: boolean): void } {
  const listeners = new Set<() => void>();
  const get = () => placed && outer.get();
  let last = get();
  let off: (() => void) | null = null;
  const changed = () => {
    const now = get();
    if (now === last) return;
    last = now;
    for (const listener of [...listeners]) listener();
  };
  return {
    get,
    subscribe(listener) {
      listeners.add(listener);
      if (off === null) {
        last = get();
        off = outer.subscribe(changed);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || off === null) return;
        off();
        off = null;
      };
    },
    place(next) {
      placed = next;
      changed();
    },
  };
}

const Scope = createContext<ShownScope>(DOCUMENT);
const Placed = createContext(true); // the hosts' say alone, the document's apart

/** Marks what is under it shown or not; under a host that is not shown, nothing is, whatever this one says. */
export function ShownProvider({ shown, children }: { shown: boolean; children: ReactNode }) {
  const outer = useContext(Scope);
  const placed = useContext(Placed) && shown;
  const [scope] = useState(() => scopeUnder(outer, shown));
  // The scope is set once the host's change commits, before paint: its followers (the row clock) draw nothing for it,
  // and what draws reads the boolean context, which changes in the host's own render.
  useLayoutEffect(() => scope.place(shown), [scope, shown]);
  return (
    <Scope.Provider value={scope}>
      <Placed.Provider value={placed}>{children}</Placed.Provider>
    </Scope.Provider>
  );
}

/** The scope of what calls it, for a reader that follows it without drawing it (`useSecondClock`). */
export const useShownScope = (): ShownScope => useContext(Scope);

const documentShown = () => !document.hidden;
/** False while the document is hidden. */
export const useDocumentShown = (): boolean => useSyncExternalStore(DOCUMENT.subscribe, documentShown, () => true);

/** Whether its hosts have it on screen, whatever the document's window does. */
export const usePlaced = (): boolean => useContext(Placed);

/** Whether what calls it is on screen: its hosts have not covered or collapsed it, and the document is not hidden. */
export function useShown(): boolean {
  const placed = useContext(Placed);
  return useDocumentShown() && placed;
}

/** A store a surface reads from: a zustand store's `getState` and `subscribe`. */
export interface ReadableStore<S> {
  getState(): S;
  subscribe(listener: () => void): () => void;
}

/**
 * A zustand store as `useWhileShown` reads it, taken at module scope (`const sessions = readable(useSessions)`): the
 * React Compiler skips a component that passes a hook (a `use…` name) as a value.
 */
export const readable = <S,>(store: ReadableStore<S>): ReadableStore<S> => ({ getState: () => store.getState(), subscribe: (listener) => store.subscribe(listener) });

/**
 * `select` over `store`, followed while what calls it is shown. Hidden, it hears no write, so a write draws nothing; a
 * render something else starts reads the store as it is, and shown again, it reads it once. `select` must give an equal
 * (`Object.is`) value for an unchanged state, as a zustand selector does.
 */
export function useWhileShown<S, T>(store: ReadableStore<S>, select: (state: S) => T): T {
  const shown = useShown();
  const subscribe = useCallback((listener: () => void) => (shown ? store.subscribe(listener) : () => {}), [store, shown]);
  const snapshot = () => select(store.getState());
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * `useWhileShown` for what a store replaces whole at every read, a list asked for again on return or at a machine's word:
 * an answer that says the same as the one drawn draws nothing.
 */
export function useSameWhileShown<S, T>(store: ReadableStore<S>, select: (state: S) => T): T {
  const [keep] = useState(() => {
    let last: { value: T } | null = null;
    return (value: T): T => {
      if (last === null || (last.value !== value && JSON.stringify(last.value) !== JSON.stringify(value))) last = { value };
      return last.value;
    };
  });
  return useWhileShown(store, (state) => keep(select(state)));
}

/** What a hold gives back: with `keep`, what it read stays as it was (a surface that is hidden); without, it goes. */
export type Release = (keep?: boolean) => void;

/**
 * Holds what `take` takes for each of `keys` while the surface is shown (a watch, a read kept current). Hidden, each is
 * given back keeping what it read, and taken again on return, which reads once; a key that goes, or an unmount, gives
 * its hold back plainly. A key names everything its hold depends on, since `take` is called only when a key is taken.
 */
export function useHoldsWhileShown(keys: readonly string[], take: (key: string) => Release): void {
  const shown = useShown();
  const held = useRef(new Map<string, { release: Release; kept: boolean }>());
  const wanted = JSON.stringify(keys); // a value, so the effect runs when the keys change, not when the array does
  useEffect(() => {
    const want = new Set(JSON.parse(wanted) as string[]);
    for (const [key, hold] of held.current) {
      if (want.has(key)) continue;
      hold.release(); // gone: plainly, a kept one too
      held.current.delete(key);
    }
    for (const key of want) {
      const hold = held.current.get(key);
      if (!shown) {
        if (hold !== undefined && !hold.kept) {
          hold.release(true);
          hold.kept = true;
        }
        continue;
      }
      if (hold !== undefined && !hold.kept) continue;
      held.current.set(key, { release: take(key), kept: false }); // taken again first, so what the kept one read stays drawn
      hold?.release();
    }
  }, [wanted, shown]); // eslint-disable-line react-hooks/exhaustive-deps -- `take` is read when a key is taken; the key names what it depends on
  useEffect(() => {
    const holds = held.current;
    return () => {
      for (const hold of holds.values()) hold.release();
      holds.clear();
    };
  }, []);
}

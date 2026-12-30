// A transcript's older pages, for a source that answers its history one window at a time (the long-transcript window,
// docs/doperpowers/plans/2026-10-30-long-transcript-window.md; `source.older`, transcript/source/older.ts): lane A's
// rules, lifted as they are — a page asked when the reader reaches the top (here two screens before it, RW10 G13), while what is drawn does not fill the pane,
// and again after a page that drew nothing new (`useOlderPages`), and the reader's place kept through each
// (`useKeepPlaceThroughOlderRows`). A source without pages (a live session, a replay, a plane transcript) asks none.
import { useCallback, useEffect, useMemo, useRef, useLayoutEffect, type RefObject } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { useKeepPlaceThroughOlderRows } from '../../lane-a/view/keep-place';
import { useOlderPages, type OlderPagesController, type OlderPagesView } from '../../lane-a/view/older-pages';
import type { Row } from '../model/rows';
import type { OlderPages, OlderPagesState, TranscriptSource } from '../source/types';
import type { TranscriptListHandle } from './Transcript';
import type { FindPages } from './find/controller';
import { RETURN_MS } from './scroll-carry';

export const NO_PAGES: OlderPages = {
  state: createStore<OlderPagesState>(() => ({ more: false, loadingOlder: false, olderFailed: null, revision: 0 })),
  loadOlder: () => {},
};

// The pager's state as the lane A hook reads it: a source's history is always live, and its revision is what changes
// when a page's rows go to the store.
const viewOf = (state: OlderPagesState): OlderPagesView => ({ phase: 'live', more: state.more, loadingOlder: state.loadingOlder, olderFailed: state.olderFailed, source: state.revision });

/** The pager's state, with its pages asked for as the reader reaches the top; `rows` are the rows the list draws. And
 *  the pager as find walks it (UX wave U3b, landing 2, M10; decision 33): its state's listeners told of each change, so
 *  find's "Search earlier messages" follows it at once; null for a source without pages. */
export function useSourcePages(source: TranscriptSource, storeKey: string, list: RefObject<TranscriptListHandle | null>, rows: readonly Row[], atRest: boolean): { state: OlderPagesState; retry: () => void; pager: FindPages | null } {
  const pages = source.older ?? NO_PAGES;
  const state = useStore(pages.state);
  // A source without pages reads no key: the lane A hook then counts no drawn rows on every change for nothing.
  const key = pages === NO_PAGES ? '' : storeKey;
  const controller = useMemo<OlderPagesController & FindPages>(() => ({ key, state: { getState: () => viewOf(pages.state.getState()), subscribe: (listener: () => void) => pages.state.subscribe(() => listener()) }, loadOlder: () => pages.loadOlder(), ahead: 2 }), [key, pages]);
  const drawn = useRef(rows);
  useLayoutEffect(() => {
    drawn.current = rows;
  }, [rows]);
  const indexOf = useCallback((id: string) => drawn.current.findIndex((row) => row.id === id), []);
  useKeepPlaceThroughOlderRows(list, rows, state.loadingOlder, indexOf, state.grewAtStart === true, state.revision);
  useOlderPages(controller, list, viewOf(state), atRest);
  return { state, retry: controller.loadOlder, pager: pages === NO_PAGES ? null : controller };
}

/** RW5: what is older is read a step at a time while the list waits for the row the reader left (`returning`); a frame after each, by which the list has looked. */
export function useReadBack(pager: FindPages | null, returning: boolean): void {
  useEffect(() => {
    if (!returning || pager === null) return;
    const until = performance.now() + RETURN_MS;
    let frame = 0;
    const next = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { more, loadingOlder, olderFailed } = pager.state.getState();
        if (more && !loadingOlder && olderFailed === null && performance.now() < until) pager.loadOlder();
      });
    };
    const off = pager.state.subscribe?.(next);
    next();
    return () => {
      cancelAnimationFrame(frame);
      off?.();
    };
  }, [pager, returning]);
}

/** Whether the source has earlier messages it has not read: the first row drawn is then not the conversation's first. */
export const useMoreAbove = (source: TranscriptSource): boolean => useStore((source.older ?? NO_PAGES).state, (state) => state.more);

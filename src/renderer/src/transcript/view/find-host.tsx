// UX wave U3b, landing 2 (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 32 and 34,
// Interfaces §K): a mounted transcript's find, loaded at first use. The pane's ⌘F, ⌘G and ⇧⌘G reach `controls`; the first
// of them imports find's chunk (`find/index.ts`), makes the mount's controller and draws its bar, and nothing of find is
// loaded before. ⌘F opens the bar with the caret in its field, or selects its text when open; ⌘G and ⇧⌘G step, reopening a
// closed bar on its last query and leaving the keyboard where it is. Closing the bar gives the keyboard back to where it
// was when ⌘F took it. Esc acts for the open bar wherever in the pane the keyboard is (`keyDown`, on the pane's root),
// since ⌘G leaves it where it was, a message row among the places. A new store key (another session in the same mount)
// closes the old controller; the next key press makes one for the new key.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useTranscriptStore } from '../../stores/transcript';
import { useShown } from '../../app/shown'; // the review of the merge with performance under load (2026-12-04)
import type { Row, RowId } from '../model/rows';
import { rowElementId, type Disclosures, type FindMarks } from './context';
import { onFindArrival, useFindBeyond } from './find-beyond';
import type { FindPages } from './find/controller';
import type { FindMount } from './find/index';
import type { TranscriptListHandle } from './Transcript';

type Chunk = typeof import('./find/index');
let chunk: Promise<Chunk> | null = null;
const load = () => (chunk ??= import('./find/index'));

export interface FindHostDeps {
  storeKey: string;
  disclosures: Disclosures;
  list: RefObject<TranscriptListHandle | null>;
  drawn: RefObject<readonly Row[]>; // the rows the list draws
  idPrefix: string;
  pages: () => FindPages | null;
  queueOnly: (row: Row) => boolean; // a stored row the mount leaves to the queue (`queueOnly` in model/derive.ts); a new function when that changes
  marks: FindMarks;
  root: RefObject<HTMLElement | null>;
}

export interface FindControls {
  open(): void;
  step(direction: -1 | 1): void;
}

export function useFindHost(deps: FindHostDeps): { controls: FindControls; bar: ReactNode; keyDown: (event: KeyboardEvent) => void } {
  const beyond = useFindBeyond();
  const latest = useRef({ ...deps, beyond });
  useLayoutEffect(() => {
    latest.current = { ...deps, beyond };
  });
  const [loaded, setLoaded] = useState<{ chunk: Chunk; mount: FindMount; storeKey: string } | null>(null);
  const current = useRef(loaded);
  const [focusRequest, setFocusRequest] = useState(0);
  const wantsFocus = useRef<'select' | 'keep' | null>(null);
  const returnTo = useRef<Element | null>(null);
  const alive = useRef(true);
  const shownNow = useRef(true);

  // The mount's controller for the store key of the moment, made once its chunk is in
  const ready = useCallback(async (): Promise<FindMount | null> => {
    const { storeKey } = latest.current;
    const module = await load();
    if (!alive.current || latest.current.storeKey !== storeKey) return null;
    if (current.current?.storeKey === storeKey) return current.current.mount;
    const { disclosures, list, drawn, idPrefix } = latest.current;
    const mount = module.mountFind({
      storeKey,
      store: useTranscriptStore,
      disclosures,
      list: () => list.current,
      drawn: () => drawn.current,
      mounted: (row: RowId) => document.getElementById(rowElementId(idPrefix, row)),
      pages: () => latest.current.pages(),
      beyond: () => latest.current.beyond,
      queueOnly: (row: Row) => latest.current.queueOnly(row),
    });
    mount.controller.setShown(shownNow.current);
    current.current?.mount.controller.close();
    current.current = { chunk: module, mount, storeKey };
    latest.current.marks.set(mount.attach);
    setLoaded(current.current);
    return mount;
  }, []);

  // A key acts at once on a mount that has loaded; the first one waits for the chunk
  const withMount = useCallback((act: (mount: FindMount) => void) => {
    const now = current.current;
    if (now !== null && now.storeKey === latest.current.storeKey) return act(now.mount);
    void ready().then((mount) => {
      if (mount !== null) act(mount);
    });
  }, [ready]);
  const controls = useMemo<FindControls>(() => ({
    open() {
      // where the keyboard goes back to when the bar closes: where it was, unless that is the bar itself
      const root = latest.current.root.current;
      const active = document.activeElement;
      const inBar = active !== null && root !== null && root.contains(active) && active.closest('[data-transcript-find]') !== null;
      if (!inBar) returnTo.current = active;
      withMount((mount) => {
        mount.controller.open();
        wantsFocus.current = 'select';
        setFocusRequest((n) => n + 1);
      });
    },
    step(direction) {
      withMount((mount) => mount.controller.step(direction));
    },
  }), [withMount]);

  const takeFocus = useCallback(() => {
    const asked = wantsFocus.current;
    wantsFocus.current = null;
    return asked;
  }, []);
  const list = useCallback(() => latest.current.list.current, []);
  const close = useCallback(() => {
    current.current?.mount.controller.close();
    const back = returnTo.current;
    returnTo.current = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
  }, []);

  // A change of which stored rows the mount's queue draws is a change of what find counts, as a new row is
  const { queueOnly } = deps;
  useLayoutEffect(() => {
    current.current?.mount.controller.queueChanged();
  }, [queueOnly]);

  // The list reads no jump while its pane is not shown (perf-under-load M7's `useWhileShown`): find is told when the pane
  // hides and shows, and shown again it reveals a jump it made meanwhile
  const shown = useShown();
  useEffect(() => {
    shownNow.current = shown;
    current.current?.mount.controller.setShown(shown);
  }, [shown]);

  // Esc in the pane while the bar is open (decision 32): first it stops a search of earlier messages, then it closes the
  // bar. A key something in the pane took first (an inline editor's own Esc) is not the bar's.
  const keyDown = useCallback((event: KeyboardEvent) => {
    const controller = current.current?.mount.controller;
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (controller === undefined || !controller.state().open) return;
    event.preventDefault();
    if (controller.state().phase === 'walking') controller.stopEarlier();
    else close();
  }, [close]);

  // RW10: a search that went on from another transcript comes to its match here, with the keyboard if the field had it
  const { storeKey: arrivesAt } = deps;
  useEffect(() => onFindArrival(arrivesAt, ({ words, at, keyboard }) => {
    returnTo.current = latest.current.root.current?.closest('[tabindex="-1"]') ?? null;
    withMount((mount) => {
      if (keyboard) {
        wantsFocus.current = 'keep';
        setFocusRequest((n) => n + 1);
      }
      mount.controller.arrive(words, at);
    });
  }), [arrivesAt, withMount]);

  // Another session in this mount: the old key's find closes, and its marks with it
  const { storeKey, marks } = deps;
  useEffect(() => {
    if (current.current === null || current.current.storeKey === storeKey) return;
    current.current.mount.controller.close();
    current.current = null;
    marks.set(null);
    setLoaded(null);
  }, [storeKey, marks]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      current.current?.mount.controller.close();
      marks.set(null);
    };
  }, [marks]);

  const bar = loaded === null ? null : <loaded.chunk.FindBar controller={loaded.mount.controller} focusRequest={focusRequest} takeFocus={takeFocus} list={list} onClose={close} />;
  return { controls, bar, keyDown };
}

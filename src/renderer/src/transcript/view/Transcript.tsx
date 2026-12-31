// The transcript (C6 execution document, Public surface; residue *Virtualisation and anchoring*): `Transcript` attaches
// its source to the store under a key, derives nothing itself, and renders the store's rows through the virtualised
// `TranscriptList` with one component per row kind, plus the "Jump to latest" control, and says so with a Retry when
// the source's history could not be loaded (the store's failed hydration phase).
//
// TanStack Virtual in chat mode: stable X3 keys, `anchorTo: 'end'` (a change at either edge keeps the row under the
// reader where it was), measured rows in normal DOM order, and browser scroll anchoring off because the virtualiser
// owns it. Follow mode belongs to the list: wheel/touch intent or witnessed keyboard/scrollbar movement releases it;
// only returning to the bottom or Jump to latest resumes it. While following, structural changes and measurements
// keep the end pinned.
import { elementScroll, measureElement, useVirtualizer } from '@tanstack/react-virtual';
import { flushSync } from 'react-dom';
import { memo, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import 'katex/dist/katex.min.css';
import 'streamdown/styles.css';
import type { AgentId } from '@shared/graph/ids';
import { useTranscriptStore, type JumpRequest } from '../../stores/transcript';
import { HYDRATION, OLDER, REACH } from '../model/copy';
import { QuietSpinner } from '../../ui/spinner'; // the word cut (T111)
import { Mark } from '../../ui/Mark';
import { NamedGlyph } from '../../ui/glyph'; // ticket 815
import { Tip } from '../../ui/tip'; // ticket 815
import { TouchFact } from '../../ui/touch-fact'; // ticket 815
import { queueOnly, restingRows, withPlacedRows, withQueueTail } from '../model/derive';
import { answerActionsOf, compactionLaunchesOf, discardedBranchOf } from '../model/answer-actions'; // UX wave U3b
import { compactingRow } from './compacting'; // UX wave U3b (M4)
import { EARLIER_ROW, earlierRow, useEarlier } from './earlier'; // RW5
import { withModRows } from '../model/placed'; // mod client repair, U4
import { usePlacedRows } from '../../engine-surface/placed'; // mod client repair, U4
import type { CellId, Row, RowId, RowKind, TurnId } from '../model/rows';
import type { TranscriptSource } from '../source/types';
import { DEFAULT_ACTIONS } from './default-actions';
import { AnswerActionsStore, EditAboveStore, FindMarks, listElementId, NO_ACTIONS, rowElementId, sessionOfStoreKey, TranscriptProvider, useDisclosures, type RewindInterface, type TranscriptActions, type TranscriptContextValue } from './context';
import { WorkMotion } from './motion';
import { aboveIn, keepInPlace, visibleGap } from './keep-in-place'; // board ticket 789
import { VOLATILE } from '../../lane-a/view/keep-place'; // RW5
import { LIST_COMMANDED } from '../../lane-a/view/reader-intent'; // UX wave U3b, landing 2's panel (scalpel-3#2)
import { listMounted, RETURN_MS, recordRowSizes, recordTranscriptScroll, rowSizesOf, transcriptScrollOf, type MountedList, type TranscriptScroll } from './scroll-carry'; // P4-B3
import { RowView } from './rows/Row';
import { useMoreAbove, useReadBack, useSourcePages } from './source-pages'; // the long-transcript window; mod client repair, U4: `useMoreAbove`
import { useTranscriptWaiting, WaitingViewProvider } from './waiting-view'; // UX wave U1b
import { END_ROW } from '../model/keys'; // UX wave U1b
import { useBrowserActivityAttachment } from './rows/BrowserActivity'; // E13
import { listBrowserActivity } from '../../tools/browser/agent/activity'; // E13
import { withBrowserActivityRows, type BrowserActivityAttachment } from '../model/browser-activity'; // E13
import type { TranscriptState } from '../model/reduce';
import type { AppSessionId, EventId } from '@shared/graph/ids'; // E13; UX wave U3b: EventId
import type { SessionEvent } from '@shared/graph/events'; // UX wave U3b
import { useSessions } from '../../stores/sessions'; // UX wave U6b-4c (the branch panel)
import type { SheetSessionKnown } from '../../stores/sheet'; // the question sheet's C6.2
import { holdsMessage, liveMarkedRowIds, liveMarksOf, mirrorRows, mirrorsView } from '../../owner/view/mirror'; // UX wave U2b
import { doneIn, labelsOf } from '../../owner/view/label'; // UX wave U2b (M7)
import { foldMoments, momentWatch, type FoldMoments } from '../../stores/folds'; // UX wave U2b (M7)
import type { StoredRun } from '@shared/owner/folds'; // UX wave U2b (M7)
import { followsOf, publishFollows } from '../surface/follow'; // UX wave U2b (M5)
import { isMessageStop, isPromptStop, stepFrom } from '../model/navigation'; // UX wave U3b, landing 2 (M7)
import { registerPaneControls } from './pane-controls'; // UX wave U3b, landing 2 (M7)
import { TranscriptMenu } from './menu/TranscriptMenu'; // mod client repair, U4
import { useFindHost } from './find-host'; // UX wave U3b, landing 2 (M10): find, loaded at first use
import type { FindPages } from './find/controller'; // UX wave U3b, landing 2 (M10)
import './transcript.css';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

// Leaving the end, and the logical end (the virtualiser's total against the committed sizer), are read within a pixel:
// an animated key scroll's first frames move only 2-3px, and a wider band would pin them back to a grown end.
export const SCROLL_END_THRESHOLD = 1;
// Returning is read within a wider slack. scrollHeight and clientHeight are integers while the offset the browser lets a
// reader reach is not, so at a zoom other than 100% a reader at the very bottom can sit short of
// scrollHeight - clientHeight: measured in Chrome up to 1.73px at 110%, 2px at 80% and 50%, 2.09px at 33%. Only a
// downward move resumes (upward intent re-bases it below), so the slack cannot pull back a reader turning away.
const DOM_END_SLACK = 3;
const domEndGap = (element: HTMLElement, scrollHeight = element.scrollHeight) => scrollHeight - element.clientHeight - element.scrollTop;
// The list's sizer as React last committed it, and whether neither it nor the rendered content reaches the measured end yet
const committedSize = (element: HTMLElement) => Number.parseFloat((element.firstElementChild as HTMLElement).style.height);
const extentPending = (element: HTMLElement, size: number) => committedSize(element) + SCROLL_END_THRESHOLD < size && element.scrollHeight + SCROLL_END_THRESHOLD < size;
// Each mounted row at the offset `startOf` gives its index, where it gives one (board ticket 789)
function placeRows(element: HTMLElement, startOf: (index: number) => number | undefined): void {
  for (const row of Array.from((element.firstElementChild as HTMLElement).children) as HTMLElement[]) {
    const start = startOf(Number(row.dataset.index));
    if (start !== undefined && row.style.top !== `${start}px`) row.style.top = `${start}px`;
  }
}
export const OVERSCAN = 6;
// UX wave U3b, landing 2 (Mac shake-out 1): how long a jump to a row's start holds the row at its gap
const JUMP_HOLD_MS = 1000;
const STAND_STEPS = 12; // RW10 P4: how often a row brought to a place may be moved on by what is measured around it
// Native key/scrollbar motion can finish after its input event; read that tail before retiring its short witness.
const INPUT_SCROLL_SETTLE_MS = 250;

// Per-kind first guesses, replaced by measurement as rows render.
const ESTIMATES: Record<RowKind, number> = {
  time: 56, user: 96, assistant_text: 140, divider: 40, group: 32, cell: 28, receipt: 150, subagent: 32, agent_message: 76, // a message: its line and two of its words
  thinking: 32, plan: 260, question: 64, request_slot: 48, error: 36, boundary: 36, bash: 120, local_command: 48,
  ask: 72, delivery: 88, // E1
  side_thread: 36, // E3
  agent_list: 96, // E7: the self line and one short section
  artifact: 44, // E2
  browser_action: 34, // E4c: one line and its bottom padding
  browser_activity: 34, // E13: as a browser action's
  record_fold: 32, // UX wave U2b: one line
  to_human: 96, // P4-R7: a message card, its label and a few lines
  relayed: 96, // a message under a subagent's task, as one of the session's own
  sheet: 104, // the question sheet's C3 M5: its head line and three question lines of 24 px
  gap: 36, // P5 O7 M2: one bar
  notice: 32, // UX wave U3: one line, as a message's
  activity: 40, // UX wave U3b (Interfaces §E): the divider's, whose type and height it has
  mod_row: 42, // mod client repair, U4: a line and the room about it
};
// UX wave U3b (ruled R15): an answer's action row is 20 px with 8 px under it, 12 of them in the answer's own bottom
// padding, so an answer that carries one is 16 px taller.
const ANSWER_ACTIONS_HEIGHT = 16;
const END_ESTIMATE = 220; // UX wave U1b (§C): the end row, one card and its lines
export function estimateRow(row: Row, answerActions = false): number {
  if (row.id === END_ROW) return END_ESTIMATE;
  // Review and one line of files; More opens outside the virtual list.
  if (row.kind === 'divider' && row.state !== 'working' && row.files?.length) return 76;
  if (row.kind === 'group' && row.expanded) return 280;
  if (row.kind === 'cell' && row.expanded) return 220;
  return ESTIMATES[row.kind] + (answerActions ? ANSWER_ACTIONS_HEIGHT : 0);
}

export interface TranscriptListHandle {
  // UX wave U3b, landing 2 (M7; Interfaces §G): `gap`, with 'start', lands the row's top that many pixels under the top
  // inset; with no gap and no inset it does what it did
  scrollToIndex(index: number, align: 'start' | 'center' | 'end', gap?: number): void;
  scrollToEnd(): void;
  readonly following: boolean;
  readonly returning?: boolean; // RW5: the reader's row is waited for, so where the list stands meanwhile is not their place
  readonly scrollElement: HTMLDivElement | null;
  // board ticket 789: keep a row where it is on screen for the given time while rows above it open or close; mounted or
  // not, it is placed by the list's own offset for it (keep-in-place.ts)
  keepInPlace(rowId: string, ms: number): void;
  // RW10 G13: the row's `edge` put back `y` px under the scroller's top, what is drawn around it measured, before the
  // screen is; false where the list has no such row. Not to be called in a commit
  putBack?(rowId: string, y: number, edge: 'top' | 'bottom'): boolean;
  /** RW10 G13: what stands over the list in its pane, in px, as the rows were last kept on screen through it (`keepOnScreen`). */
  above?(): number;
  // UX wave U3b, landing 2 (M7; Interfaces §G): the index in the drawn list of the first row whose box reaches below the
  // pane's top inset, -1 for an empty list; the visible band in viewport coordinates (under the top inset, above the
  // list's bottom edge); and the pixels at the pane's top that an overlay covers, under which a jump to `start` lands
  firstVisibleIndex(): number;
  band(): { top: number; bottom: number; left: number; right: number };
  setTopInset(px: number): void;
  // UX wave U3b, landing 2 (M10; Interfaces §G): the list's own step of a find reveal: a rectangle (viewport coordinates)
  // not wholly inside the band is brought a third down it; one that `avoid` covers (a sticky box that stays where it is
  // as the list moves) is brought a third down the band under it. It opens nothing and scrolls nothing nested
  reveal(rect: { top: number; bottom: number }, avoid?: { top: number; bottom: number }): void;
}

export interface TranscriptListProps {
  rows: Row[];
  renderRow: (row: Row) => ReactNode;
  onFollowChange?: (following: boolean) => void;
  handle?: Ref<TranscriptListHandle>;
  className?: string;
  id?: string; // the scroll container's element id
  // P4-B3 (its Decision Log 14): where the last mount left the reader, read as the list mounts
  takeCarried?: () => TranscriptScroll | null;
  // where this list leaves the reader as it unmounts, and its rows' heights as it last measured them, by row id
  onLeave?: (scroll: TranscriptScroll, sizes: ReadonlyMap<string, number>) => void;
  asMounted?: (list: MountedList) => () => void; // RW5: told of the list as it mounts, for a place asked for or brought between
  // ticket 1046, additive: the heights an earlier mount of the same transcript measured, its rows' first guesses here;
  // read once, as the list mounts
  sizes?: ReadonlyMap<string, number>;
  // UX wave U3b, additive: a row's first guess, `estimateRow` when omitted; a new function invalidates the measurements,
  // so it changes only with the rows
  estimate?: (row: Row) => number;
  // UX wave U2b (M5, R6), additive: the ids of the rows the list has mounted (the virtual items, overscan included) and
  // the rows they are of, told whenever the mounted ids change
  onMounted?: (ids: readonly string[], rows: readonly Row[]) => void;
  // UX wave U3b, landing 2 (M7's review), additive: the list was moved by the reader (a wheel or a touch it scrolls, a
  // press on its scroll bar, a key whose scroll it saw) or by a command of its handle; never by the virtualiser re-aiming
  // at its rows as they measure, nor by following its end
  onMoved?: () => void;
  // RW5, additive: the carried place's row is not among the first rows; it is gone back to when it comes, for `RETURN_MS`
  // or until the reader or a command moves the list. Told again once that is over
  onReturning?: (returning: boolean) => void;
  // RW10 P3, additive: false for a list that ends where its reader's window of history does, and not at anything's
  // present: it follows no end and is pinned to none
  follows?: boolean;
  foot?: ReactNode; // RW10 P4: under the last row, inside the scroller
}

// A nested tool/group scroller owns input it can consume. Containment blocks chaining even when its contents fit.
function nestedScrollerOwns(target: EventTarget | null, scroller: HTMLElement, up = true): boolean {
  for (let element = target instanceof Element ? target : null; element && element !== scroller; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (!['auto', 'scroll'].includes(style.overflowY)) continue;
    const room = up ? element.scrollTop > 0 : element.scrollTop < element.scrollHeight - element.clientHeight - 1;
    if (room || ['contain', 'none'].includes(style.overscrollBehaviorY || style.overscrollBehavior)) return true;
  }
  return false;
}

export function TranscriptList({ rows, renderRow, onFollowChange, handle, className, id, takeCarried, onLeave, asMounted, sizes, estimate = estimateRow, onMounted, onMoved, onReturning, follows = true, foot = null }: TranscriptListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(follows);
  const scrollbarPointer = useRef<number | null>(null);
  const movementWitness = useRef(false);
  // board ticket 789: the stop of the row kept in place while a turn's work opens or folds above it, until it ends; an
  // explicit jump ends it first, or the next frame would put the reader back at the row
  const anchor = useRef<(() => void) | null>(null);
  // UX wave U3b, landing 2 (Mac shake-out 1): a jump's hold of its row at its gap, and that row; it yields to every
  // other owner of the scroll: what ends an anchor, and any key, a focus moved in the list to anything but the row it
  // holds, and the find bar's inset
  const hold = useRef<{ stop: () => void; row: string } | null>(null);
  const above = useRef(0); // RW5: what stood above the scroller in its pane, as the reader saw it last
  const dropHold = useCallback(() => {
    hold.current?.stop();
    hold.current = null;
  }, []);
  // Ticket 1046: whether the list is still being placed at the end it opens at (the layout effect below): `empty`, no row
  // drawn yet; `placed`, once a frame or the browser's first scroll event has come, or anything else moves the list
  const opening = useRef<'empty' | 'placing' | 'placed'>('empty');
  const endOpening = useCallback(() => {
    if (opening.current === 'placing') opening.current = 'placed';
  }, []);
  // P4-B3: the carried place, and whether the list is there. RW5: it is given up at the reader's first move, at any
  // command, and `RETURN_MS` after the first rows; until then its row is gone to when it comes, or comes back
  const goal = useRef<{ at: TranscriptScroll; there: boolean; until: number | null } | null>(null);
  const lastSeen = useRef<TranscriptScroll | null>(null); // where the reader was at the list's last scroll, until it is moved
  const returning = useRef(onReturning);
  useLayoutEffect(() => {
    returning.current = onReturning;
  });
  const giveUp = useCallback(() => {
    const waited = goal.current?.there === false;
    goal.current = null;
    if (waited) returning.current?.(false);
  }, []);
  const dropAnchor = useCallback(() => {
    giveUp();
    lastSeen.current = null;
    endOpening();
    anchor.current?.();
    anchor.current = null;
    dropHold();
  }, [dropHold, endOpening, giveUp]);
  useEffect(() => dropAnchor, [dropAnchor]);
  const placedByReader = useRef(false); // RW5: the reader, or a command, has said where the list stands
  const changeFollow = useCallback((next: boolean) => {
    if (!next) placedByReader.current = true;
    if (followingRef.current === next || !follows) return;
    followingRef.current = next;
    onFollowChange?.(next);
  }, [onFollowChange, follows]);
  const movedBy = useRef(onMoved); // UX wave U3b, landing 2 (M7's review): told from listeners bound once
  useLayoutEffect(() => {
    movedBy.current = onMoved;
  });
  const moved = useCallback(() => {
    placedByReader.current = true;
    giveUp();
    lastSeen.current = null;
    movedBy.current?.();
  }, [giveUp]);
  // A command of the handle that moves the list (a jump, a find reveal) tells its scroller, so what holds the reader's
  // place through an older page gives way to it (`keep-place.ts`; the U3b landing 2 panel's scalpel-3#2)
  const commanded = () => {
    moved();
    scrollRef.current?.dispatchEvent(new Event(LIST_COMMANDED));
  };
  // UX wave U3b, landing 2 (M7; Interfaces §G): what a jump to `start` keeps clear above its row, the virtualiser's
  // `scrollPaddingStart`: the pane's top inset (an overlay over it) and the last such jump's own gap
  const topInset = useRef(0);
  const startGap = useRef(0);
  const [paddingStart, setPaddingStart] = useState(0); // the same sum, for the options each render gives
  // UX wave U3b, landing 2 (M10's fix wave): while an overlay covers the pane's top (the find bar), the list's start
  // keeps that much room before its first row, so a match in the first rows can be brought out from under it; the
  // offset moves with the room, so nothing the reader sees moves as the bar opens or closes. None while nothing covers it.
  const [clearance, setClearance] = useState(0);
  // RW5: a launch that opened light may hold less than a pane of rows until the work before them comes. The list then
  // stands on the pane's bottom, where its last row will be once it is full, so what comes above moves nothing. It keeps
  // to that for as long as it is mounted: the work that came may not fill the pane either.
  const [fromEnd, setFromEnd] = useState(false);
  if (!fromEnd && rows[0]?.id === EARLIER_ROW) setFromEnd(true);
  // the offset the room's change asks for, read before the list grows or shrinks (a shrink clamps the browser's offset)
  const shifted = useRef<number | null>(null);
  // P2-C start (2026-10-09): the geometry as the follow rule last knew it. The end can move before a queued native
  // scroll event arrives; reaching the end observed before that movement still means the reader returned to latest.
  const known = useRef({ offset: 0, end: 0 });
  const remember = useCallback(() => {
    const element = scrollRef.current;
    if (element) known.current = { offset: element.scrollTop, end: Math.max(0, element.scrollHeight - element.clientHeight) };
  }, []);
  // Explicit row navigation opts out when it lands away from the end.
  const leaveIfAway = useCallback((measuredSize: number) => {
    const element = scrollRef.current;
    // A measurement can shrink the logical list before React commits its smaller sizer. The old DOM scrollHeight
    // must not turn the browser's clamp to that new end into an apparent scroll away from it.
    const away = element !== null && domEndGap(element, Math.min(element.scrollHeight, measuredSize)) > SCROLL_END_THRESHOLD;
    if (away) changeFollow(false);
    return away;
  }, [changeFollow]);
  // Movement releases only with a witness and a real gap: a key may be consumed elsewhere while this list clamps
  // to its new end. Upward wheel/touch intent releases immediately below.
  // RW5: a line above that comes or goes (that its machine doesn't answer) moves the scroller's top, and with it all a
  // reader reads. One who isn't at the end keeps it where it was on screen, in the frame of the change: this runs in the
  // resize the change makes, and before that wherever new rows or a scroll event could take the offset the browser clamped
  // to a taller pane's end for theirs. Nothing can be done for one who has nothing left to scroll to.
  const keepOnScreen = useRef<(element: HTMLElement) => void>(() => {});
  /** A place as what stands above the list now has it: on screen it is the same. */
  const asAbove = (at: TranscriptScroll): TranscriptScroll => ({ ...at, within: at.within + above.current - (at.above ?? above.current), above: above.current });
  const readScroll = useCallback((measuredSize: number) => {
    const element = scrollRef.current;
    if (!element) return;
    if ((scrollbarPointer.current !== null || movementWitness.current) && element.scrollTop < known.current.offset) leaveIfAway(measuredSize);
    const movedDown = element.scrollTop > known.current.offset;
    const reachedEnd = element.scrollTop >= Math.min(known.current.end, Math.max(0, element.scrollHeight - element.clientHeight)) - DOM_END_SLACK;
    remember();
    if (movedDown && reachedEnd) changeFollow(true);
  }, [changeFollow, leaveIfAway, remember]);
  // P2-C end
  // A row's size as last measured, by id, which stays its first guess (W8): the virtualiser keeps a measurement only
  // where it differs from the guess, so a group measured closed at exactly its closed guess would be guessed at the open
  // 280 px the moment it opens, and the rows below would jump there and back while the disclosure motion starts it
  // from its closed height.
  // Ticket 1046: it starts from what an earlier mount measured, so a transcript shown again is placed at its own heights
  // and not at guesses that its rows then correct one by one.
  const [measured] = useState(() => new Map(sizes));
  const growthPending = useRef(false); // an observed growth whose follow runs once the observer's delivery is done
  const followGrowth = useRef<() => void>(() => undefined);
  // New functions invalidate the virtualiser's measurements, so they change only with the rows.
  const getItemKey = useCallback((index: number) => rows[index].id, [rows]);
  const estimateSize = useCallback((index: number) => measured.get(rows[index].id) ?? estimate(rows[index]), [rows, estimate, measured]);
  const measure = useCallback((element: Element, entry: ResizeObserverEntry | undefined, instance: Parameters<typeof measureElement>[2]) => {
    // Notice a return or browser clamp to the DOM end before measurement moves it or anchoring replaces the offset.
    const scroller = scrollRef.current;
    if (scroller && domEndGap(scroller) <= DOM_END_SLACK) readScroll(instance.getTotalSize());
    const size = measureElement(element, entry, instance);
    const id = element.getAttribute('data-row-id');
    const before = id === null ? undefined : measured.get(id);
    if (id !== null && size > 0) measured.set(id, size); // 0: measured while an ancestor was not displayed (ticket 1046)
    // A row the observer saw grow while the reader follows is followed once this observer delivery has been measured
    // whole (a microtask: before the frame paints, and after every row of the delivery is in the virtualiser's total),
    // not after the sizer's height commits on a re-render a frame or two later, while a streamed answer overflowing it
    // would sit that far from the end. A shrink is left to the browser's clamp and the content observer, as before.
    if (entry !== undefined && before !== undefined && size > before && followingRef.current && !growthPending.current) {
      growthPending.current = true;
      queueMicrotask(() => {
        growthPending.current = false;
        followGrowth.current();
      });
    }
    return size;
  }, [readScroll, measured]);

  // React Compiler skips this component (the hook returns functions it cannot memoise); the list memoises by hand.
  // eslint-disable-next-line react-hooks/incompatible-library -- see above
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    getItemKey, // stable X3 ids; index keys are what breaks prepend and re-derivation
    estimateSize,
    measureElement: measure,
    overscan: OVERSCAN,
    anchorTo: 'end',
    // One follow policy: the list handles appends and insertions alike below. The virtualiser still anchors a reader
    // through prepends and measurements, but cannot decide to resume following from a stale near-end offset.
    followOnAppend: false,
    // End-follow deltas must not enter the virtualiser's iOS-deferred anchor accumulator: a later upward gesture
    // needs real above-reader compensation, but must never replay growth below the reader. The list owns end-follow.
    scrollEndThreshold: -1,
    scrollPaddingStart: paddingStart, // UX wave U3b, landing 2 (M7): set at once by the handle below
    paddingStart: clearance, // UX wave U3b, landing 2 (M10's fix wave)
    // Anchoring and explicit row jumps remain the virtualiser's; remember their clamped DOM offset immediately.
    scrollToFn: (offset, options, instance) => {
      readScroll(instance.getTotalSize());
      // A floating pane has an outer scroller for reaching the composer. Virtual's end is
      // clamped to integer CSS pixels; even half a pixel left over consumes the next wheel
      // gesture in the transcript. Let Chromium clamp a following end to its actual extent.
      const el = scrollRef.current;
      const target = el && followingRef.current && options.adjustments === undefined && el.closest('[data-pane="card"]') &&
        offset === el.scrollHeight - el.clientHeight ? el.scrollHeight : offset;
      elementScroll(target, options, instance);
      remember();
    },
  });
  // Ticket 1046: the virtualiser learns where the list was scrolled to only from the browser's scroll event, after the
  // next render, so a list that opens away from its start would first mount its start's rows and drop them. It is told
  // here instead: as the list mounts by the layout effects below that place it, and, where a mounted list goes from no
  // rows to some while the reader follows, before the render that first draws them.
  const empty = useRef(rows.length === 0); // as last committed
  if (empty.current && rows.length > 0 && followingRef.current && virtualizer.scrollRect !== null) {
    virtualizer.scrollOffset = Math.max(0, virtualizer.getTotalSize() - virtualizer.scrollRect.height);
  }
  useLayoutEffect(() => {
    empty.current = rows.length === 0;
  }, [rows]);
  // A compensation for a row resizing above a follower clamps at the end, and virtual-core re-issues its absolute
  // target once the sizer grows, cancelling it only on a later scroll event away from that end (TanStack Virtual issue
  // 1258). The follower leaving makes it obsolete: a commit landing after they scroll away but before their scroll
  // event would put them back on the end. Only that departure drops it; a reader already released near the end keeps
  // a clamped anchor correction, which is ordinary anchoring. virtual-core has no public cancel (3.17:
  // `_clampedAdjustment`); the scroll tests' "clamped compensation" case fails if that changes.
  const releaseFollow = useCallback(() => {
    if (followingRef.current) (virtualizer as unknown as { _clampedAdjustment: unknown })._clampedAdjustment = null;
    changeFollow(false);
  }, [changeFollow, virtualizer]);

  // Release on intent, before the native scroll event: a streamed render can otherwise win that race. Capture the
  // scroll itself too, before the virtualiser's listener can synchronously render/measure against the old follow mode.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    remember();
    const scrolled = () => {
      keepOnScreen.current(element);
      endOpening();
      // a key's scroll the list saw: the virtualiser's own scrolls (`scrollToFn`) leave the offset remembered
      if (movementWitness.current && element.scrollTop !== known.current.offset) moved();
      readScroll(virtualizer.getTotalSize());
      lastSeen.current = followingRef.current ? null : placeNow.current(element); // RW5
    };
    // Growth before an input belongs to that input's current end, not an obsolete end from an earlier gesture.
    const observeEnd = () => { known.current.end = Math.max(0, element.scrollHeight - element.clientHeight); };
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const armMovement = () => {
      movementWitness.current = true;
      if (settleTimer !== undefined) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        readScroll(virtualizer.getTotalSize());
        movementWitness.current = false;
        settleTimer = undefined;
      }, INPUT_SCROLL_SETTLE_MS);
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.target === element && event.button === 0 && event.pointerType !== 'touch') {
        dropAnchor(); // board ticket 789: the reader's own scroll input on this transcript ends a turn line's anchor
        moved();
        scrollbarPointer.current = event.pointerId;
        observeEnd();
        releaseFollow();
      }
    };
    const pointerEnd = (event: PointerEvent) => {
      if (scrollbarPointer.current !== event.pointerId) return;
      armMovement(); // pointerup can precede the final native offset, not just its scroll event
      readScroll(virtualizer.getTotalSize());
      scrollbarPointer.current = null;
    };
    // Upward intent is the latest movement: a return to the end not yet read as a scroll event must not resume
    // following once the reader has turned back up, so the movement baseline is where the intent found them.
    const releaseUpward = () => {
      known.current.offset = element.scrollTop;
      releaseFollow();
    };
    const wheel = (event: WheelEvent) => {
      observeEnd();
      if (event.deltaY !== 0 && !nestedScrollerOwns(event.target, element, event.deltaY < 0)) {
        dropAnchor();
        moved();
      }
      if (event.deltaY < 0 && !nestedScrollerOwns(event.target, element)) releaseUpward();
    };
    let touchY: number | null = null;
    const touchStart = (event: TouchEvent) => { observeEnd(); touchY = event.touches.length === 1 ? event.touches[0].clientY : null; };
    const touchMove = (event: TouchEvent) => {
      observeEnd();
      const next = event.touches.length === 1 ? event.touches[0].clientY : null;
      if (next !== null && touchY !== null && next !== touchY && !nestedScrollerOwns(event.target, element, next > touchY)) {
        dropAnchor();
        moved();
      }
      if (next !== null && touchY !== null && next > touchY && !nestedScrollerOwns(event.target, element)) releaseUpward();
      touchY = next;
    };
    const key = (event: KeyboardEvent) => {
      dropHold(); // any key: a Tab may bring a row's action into view, a key may scroll another list
      const editor = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]');
      const pageKey = ['PageUp', 'PageDown', 'Home', 'End'].includes(event.key);
      const navigation = !editor && (event.key.startsWith('Arrow') || event.key === ' ');
      if (!pageKey && !navigation) return;
      // a key that scrolls this transcript ends a turn line's anchor: not one typed into an editor (the composer, a
      // row's own) or in another list, nor one a nested scroller here consumes
      const here = event.target === document.body || (event.target instanceof Node && element.contains(event.target));
      if (here && !editor && !nestedScrollerOwns(event.target, element, ['PageUp', 'Home', 'ArrowUp'].includes(event.key))) dropAnchor();
      observeEnd();
      armMovement(); // body/editor focus and nested containment do not tell us which list the browser will scroll
    };
    // a focus moved to anything in the list but the row a jump holds (which the jump focuses itself) ends the hold
    const focusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== null && target.hasAttribute('data-message') && target.closest('[data-row-id]')?.getAttribute('data-row-id') === hold.current?.row) return;
      dropHold();
    };
    element.addEventListener('focusin', focusIn, true);
    const observer = new ResizeObserver(() => {
      keepOnScreen.current(element);
      readScroll(virtualizer.getTotalSize());
    });
    observer.observe(element);
    element.addEventListener('scroll', scrolled, { passive: true, capture: true });
    element.addEventListener('pointerdown', pointerDown, { passive: true, capture: true });
    window.addEventListener('pointerup', pointerEnd, { passive: true, capture: true });
    window.addEventListener('pointercancel', pointerEnd, { passive: true, capture: true });
    element.addEventListener('wheel', wheel, { passive: true, capture: true });
    element.addEventListener('touchstart', touchStart, { passive: true, capture: true });
    element.addEventListener('touchmove', touchMove, { passive: true, capture: true });
    window.addEventListener('keydown', key, { capture: true });
    return () => {
      observer.disconnect();
      if (settleTimer !== undefined) clearTimeout(settleTimer);
      movementWitness.current = false;
      element.removeEventListener('scroll', scrolled, true);
      element.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerEnd, true);
      window.removeEventListener('pointercancel', pointerEnd, true);
      scrollbarPointer.current = null;
      element.removeEventListener('wheel', wheel, true);
      element.removeEventListener('touchstart', touchStart, true);
      element.removeEventListener('touchmove', touchMove, true);
      window.removeEventListener('keydown', key, true);
      element.removeEventListener('focusin', focusIn, true);
    };
  }, [dropAnchor, dropHold, endOpening, moved, readScroll, releaseFollow, remember, virtualizer]);

  // Follow the committed DOM end with an absolute offset, not an index target that can chase later measurements.
  // This command accounts for current sizes, retiring any anchor compensation it already absorbed. Releasing follow
  // sends no command at all, so compensation accumulated after the reader leaves is preserved for the virtualiser.
  const pinEnd = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const size = virtualizer.getTotalSize();
    const committed = committedSize(element);
    // A clamped command cannot absorb positive compensation before the larger extent commits. Keep it pending;
    // the content observer will follow that commit unless reader input has already released following.
    if (extentPending(element, size)) return;
    // A pending shrink is already reachable. Otherwise use the browser's actual end, including overflowing content
    // or rounding beyond the logical sizer (the virtualiser's last-row/end alignment does the same).
    const end = committed > size + SCROLL_END_THRESHOLD ? Math.max(0, size - element.clientHeight) : element.scrollHeight;
    virtualizer.scrollToOffset(end, { behavior: 'instant' });
  }, [virtualizer]);
  // As the content observer below: movement the reader made first (a witnessed key, a reversed scrollbar drag) is read
  // before the end is followed. Board ticket 789: the running turn's line is the last row, so the streamed answer grows
  // in the row above it, and its growth reaches the DOM's end only past the line, which stands where the last commit put
  // it. Where neither the sizer nor the rendered content reaches the measured end, the mounted rows are put at their
  // measured offsets here, before the frame paints: the line moves below the answer, overflowing the sizer to the
  // measured end, which is followed. Only their offsets change, which no observer watches: this runs inside a row's
  // observer delivery, and a resize there (the sizer, or a row re-rendered) is left undelivered, an error on the window.
  // The virtualiser's own re-render commits the same offsets and the sizer's height after.
  useLayoutEffect(() => {
    followGrowth.current = () => {
      readScroll(virtualizer.getTotalSize());
      if (!followingRef.current) return;
      const element = scrollRef.current;
      if (element && extentPending(element, virtualizer.getTotalSize())) placeRows(element, (index) => virtualizer.measurementsCache[index]?.start);
      pinEnd();
    };
  }, [pinEnd, readScroll, virtualizer]);

  // UX wave U3b, landing 2 (M7): the padding takes effect at once, since the handle's callers scroll before a render
  const padStart = () => {
    const padding = topInset.current + startGap.current;
    virtualizer.options.scrollPaddingStart = padding;
    setPaddingStart(padding);
  };
  useLayoutEffect(() => {
    keepOnScreen.current = (element) => {
      if (element.clientHeight === 0) return; // not drawn now
      const now = aboveIn(element);
      const by = now - above.current;
      if (by === 0) return;
      above.current = now;
      if (goal.current !== null) goal.current = { ...goal.current, at: asAbove(goal.current.at) }; // also one whose row hasn't come, while the list stands at its end
      if (followingRef.current || scrollbarPointer.current !== null) return;
      // As the virtualiser makes a row's growth good, so the two add up: from the offset it knows, which is the reader's
      // still where the browser has clamped this one. It has no public way to it (3.17: `applyScrollAdjustment`)
      if (element.scrollTop < element.scrollHeight - element.clientHeight - 1) virtualizer.scrollOffset = element.scrollTop;
      (virtualizer as unknown as { applyScrollAdjustment(delta: number, behavior: ScrollBehavior): boolean }).applyScrollAdjustment(by, 'instant');
    };
  }, [virtualizer]);
  /** Keeps the row at `gap` under the top while the rows around it settle, whichever index it has by then. */
  const holdRow = (id: RowId, gap: number, kind: 'jump' | 'return' = 'jump') => {
    const element = scrollRef.current;
    if (element === null || scrollbarPointer.current !== null) return;
    dropHold();
    const stop = keepInPlace(element, kind === 'return' ? RETURN_MS : JUMP_HOLD_MS, {
      place: topInset.current + gap,
      carried: kind === 'return',
      above: () => above.current,
      element: () => element.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`),
      start: () => {
        const at = rowsRef.current.findIndex((row) => row.id === id);
        return at === -1 ? null : (virtualizer.measurementsCache[at]?.start ?? null);
      },
      scrollTo: (offset) => virtualizer.scrollToOffset(offset, { behavior: 'instant' }),
      yielded: () => scrollbarPointer.current !== null,
    });
    hold.current = { stop, row: id };
  };
  /** Moves the list until the row's top, or its bottom, is at `y` of the screen, all that is drawn there measured, in one step nobody sees. Its element, or null where the list has no such row. Not inside a commit. */
  const broughtTo = (element: HTMLElement, id: string, y: number, edge: 'top' | 'bottom' = 'top'): HTMLElement | null => {
    const drawn = () => element.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`);
    const tell = () => {
      virtualizer.scrollOffset = element.scrollTop; // before the browser's scroll event tells it
      flushSync(lookForGoal);
      // The virtualiser leaves a row that comes while it scrolls to its observer, which reports once this is over
      for (const row of element.querySelectorAll<HTMLElement>('[data-index]')) virtualizer.resizeItem(Number(row.dataset.index), measureElement(row, undefined, virtualizer));
      flushSync(lookForGoal);
    };
    if (drawn() !== null) tell(); // one that stands there may do so by the guesses of rows not measured yet
    // its rows are measured as they are drawn, and each measurement can move it
    for (let step = 0; step < STAND_STEPS; step += 1) {
      const row = drawn();
      if (row === null) {
        const start = virtualizer.measurementsCache[rowsRef.current.findIndex((each) => each.id === id)]?.start;
        if (start === undefined) return null;
        element.scrollTop = start - (y - element.getBoundingClientRect().top);
        tell();
        continue;
      }
      const off = row.getBoundingClientRect()[edge] - y;
      if (Math.abs(off) < 0.5) break;
      const before = element.scrollTop;
      element.scrollTop = before + off;
      tell();
      if (element.scrollTop === before) break; // at an end: no nearer
    }
    return drawn();
  };
  /** Where the reader is: by a row that keeps its id when the session is read anew, where one is in view; it may begin below the top. */
  const placeNow = useRef<(element: HTMLElement) => TranscriptScroll | null>(() => null);
  useLayoutEffect(() => {
    placeNow.current = (element) => {
      const drawn = rowsRef.current;
      const offset = element.scrollTop;
      const top = virtualizer.getVirtualItemForOffset(offset);
      if (top === undefined || drawn[top.index] === undefined) return null;
      let at = top;
      for (let next: typeof top | undefined = top; next !== undefined && next.start < offset + element.clientHeight; next = virtualizer.measurementsCache[next.index + 1]) {
        if (drawn[next.index] === undefined || VOLATILE.test(drawn[next.index]!.id)) continue;
        at = next;
        break;
      }
      return { following: followingRef.current, anchor: drawn[at.index]!.id, within: offset - at.start, above: above.current };
    };
  }, [virtualizer]);
  // A transcript opens at its end, and a following reader stays there through every structural change, including a
  // row inserted above the last one (the live answer above its turn's receipt). P4-B3: a reader who had scrolled up when
  // the last mount left comes back to that place instead, out of follow mode (scroll-carry.ts). The virtualiser keeps
  // re-aiming a scroll to a row as the rows measure, where an offset would stay fixed on estimates; but it aims at an
  // index, which is another row's once what came meanwhile is in, and only until one frame is steady, so the row is held
  // by its id beside that, until the reader or anything else moves the list.
  // P4-B3: the place is read here, as the list mounts, not while it renders: a dock renders the pane's transcript in
  // the same commit that removes the card's, and the card's record is made by its unmount's layout cleanup, which runs
  // in that commit before any layout effect mounts (and after every render of it). RW5: it waits for the first rows, and for
  // its own row, which a session read anew has among its older ones.
  useLayoutEffect(() => {
    const carried = takeCarried?.() ?? null;
    if (scrollRef.current !== null) above.current = aboveIn(scrollRef.current);
    const at = carried === null ? null : asAbove(carried);
    goal.current = at === null || at.following ? null : { at, there: false, until: null };
    const since = at === null ? performance.now() : -Infinity;
    return asMounted?.({
      now: () => whereNow.current(),
      opened: () => !placedByReader.current && goal.current === null && (rowsRef.current.length === 0 || performance.now() - since < RETURN_MS),
      bring(place) {
        if (place.following) {
          dropAnchor();
          changeFollow(true);
          return pinEnd();
        }
        goal.current = { at: asAbove(place), there: false, until: null };
        lookForGoal();
      },
      stand: (id, y) => {
        const element = scrollRef.current;
        if (element === null || !rowsRef.current.some((row) => row.id === id)) return null;
        dropAnchor();
        commanded();
        changeFollow(false);
        const row = broughtTo(element, id, y);
        remember();
        if (row === null) return null;
        holdRow(id as RowId, y - element.getBoundingClientRect().top - topInset.current);
        return row.getBoundingClientRect().top - y;
      },
      settle: () => {
        const element = scrollRef.current;
        if (element !== null && domEndGap(element) <= DOM_END_SLACK) {
          dropAnchor();
          changeFollow(true);
        }
      },
      get element() {
        return scrollRef.current;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the list mounts
  }, []);
  const [looked, lookForGoal] = useReducer((n: number) => n + 1, 0);
  const whereNow = useRef<() => TranscriptScroll | null>(() => null);
  const opened = useRef(false);
  const rowsRef = useRef(rows); // as last committed, until the last of the rows' layout effects
  useLayoutEffect(() => {
    // RW5: the reader's row can go with all above it for a while: what a session missed hides them until its content is
    // read, and a session read again starts from its newest rows. One that went from among those that stay, as by a fold,
    // is not waited for. A session that starts over is without rows for a moment
    if (scrollRef.current !== null) keepOnScreen.current(scrollRef.current);
    if (goal.current?.there === true && performance.now() >= (goal.current.until ?? Infinity)) goal.current = null;
    if (rows.length === 0) {
      const at = goal.current?.at ?? (followingRef.current ? null : lastSeen.current);
      if (at !== null) goal.current = { at: asAbove(at), there: false, until: null };
    }
    const seen = goal.current?.at ?? (followingRef.current ? null : lastSeen.current);
    const before = seen === null ? -1 : rowsRef.current.findIndex((row) => row.id === seen.anchor);
    if (before >= 0 && rows.length > 0 && !rows.some((row) => row.id === seen!.anchor)) {
      const first = rows.find((row) => !VOLATILE.test(row.id));
      const stays = rowsRef.current.findIndex((row) => row.id === first?.id);
      if (stays >= 0 && stays <= before) giveUp();
      else goal.current ??= { at: asAbove(seen!), there: true, until: null };
    }
    const to = rows.length === 0 ? null : goal.current;
    if (to !== null) to.until ??= performance.now() + RETURN_MS;
    if (to !== null && performance.now() >= to.until!) giveUp();
    const index = to === null || goal.current === null ? -1 : rows.findIndex((row) => row.id === to.at.anchor);
    const comes = index >= 0 && !to!.there;
    if (to !== null && goal.current !== null) {
      to.there = index >= 0;
      onReturning?.(!to.there);
    }
    if (comes) {
      if (opened.current) scrollRef.current?.dispatchEvent(new Event(LIST_COMMANDED)); // else the older page that brought it keeps the end in place
      changeFollow(false);
      // Aim within the initial estimate; the hold below tries the original offset against the measured row.
      startGap.current = visibleGap(-to!.at.within, virtualizer.measurementsCache[index]?.size ?? 0);
      padStart();
      virtualizer.scrollToIndex(index, { align: 'start', behavior: 'instant' });
      holdRow(rows[index]!.id, -to!.at.within, 'return');
    } else {
      readScroll(virtualizer.getTotalSize());
      if (followingRef.current) pinEnd();
    }
    if (opened.current || rows.length === 0) return;
    opened.current = true;
    if (index >= 0 && scrollRef.current) virtualizer.scrollOffset = scrollRef.current.scrollTop; // ticket 1046; the end's is below
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per row list, reading the follow mode of the moment
  }, [rows, looked]);

  // Ticket 1046: the end a list opens at is first placed on its rows' guesses, and the rows mounted there then measure:
  // each commit moves the end, and the virtualiser's own correction covers the rows above its old offset alone. So until
  // the first frame, every commit of a list that follows puts both the scroller and the virtualiser's offset at the end
  // as measured so far; a measurement that moved it has already asked for the next render, which mounts the rows of the
  // new end before the browser paints, until no row is left to measure. From the first scroll event on (reported at that
  // frame's start), or a move of the reader's or of the handle's, the list keeps its place as it always does.
  useLayoutEffect(() => {
    if (rows.length === 0) {
      opening.current = 'empty';
      return;
    }
    if (opening.current === 'empty') {
      opening.current = 'placing';
      requestAnimationFrame(() => requestAnimationFrame(endOpening)); // a list that fits its pane reports no scroll
    }
    if (opening.current !== 'placing' || virtualizer.scrollRect === null) return;
    readScroll(virtualizer.getTotalSize()); // a reader's own move in these frames comes first
    if (!followingRef.current) return;
    pinEnd();
    virtualizer.scrollOffset = Math.max(0, virtualizer.getTotalSize() - virtualizer.scrollRect.height);
  });

  // P4-B3: where the reader is as the list goes (a card's float or dock remounts it elsewhere): whether they followed,
  // the offset, the content and the first visible row. Read before the scroller is removed.
  useLayoutEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    whereNow.current = () => (goal.current?.there === false ? goal.current.at : placeNow.current(element));
    if (!onLeave) return;
    const left = () => {
      const at = whereNow.current();
      if (at !== null) onLeave(at, measured);
    };
    // RW5: and as the reader comes to rest there, for a window that ends with no unmount
    let rest: ReturnType<typeof setTimeout> | undefined;
    const rests = () => {
      clearTimeout(rest);
      rest = setTimeout(left, RESTS_MS);
    };
    element.addEventListener('scroll', rests, { passive: true });
    return () => {
      clearTimeout(rest);
      element.removeEventListener('scroll', rests);
      left();
    };
  }, [onLeave, virtualizer, measured]);

  // E11 (W-C): the viewport changing height with no scroll and no row change (the composer below growing with an
  // attention notice) moves the end out of view; a following reader is kept at the end. Only a change of height acts:
  // the observer's first report (at observe) is the height the list opened at, which the layout effect above handled,
  // and acting on it could undo a jump made since.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    let height: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const next = entries.at(-1)?.contentRect.height ?? height;
      const changed = height !== null && next !== height;
      height = next;
      if (changed) {
        readScroll(virtualizer.getTotalSize());
        if (followingRef.current) pinEnd();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pinEnd, readScroll, virtualizer]);

  // Measured growth can happen without a new rows array (disclosures, fonts, asynchronous Markdown). Follow the
  // committed sizer only while the reader follows; virtual-core keeps ordinary anchoring independent of this policy.
  useEffect(() => {
    const content = scrollRef.current?.firstElementChild;
    if (!content) return;
    let height: number | null = null;
    const observer = new ResizeObserver((entries) => {
      const next = entries.at(-1)?.contentRect.height ?? height;
      const changed = height === null || next !== height;
      height = next;
      if (changed) {
        readScroll(virtualizer.getTotalSize());
        if (followingRef.current) pinEnd();
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [pinEnd, readScroll, virtualizer]);

  // UX wave U3b, landing 2 (M10's fix wave): the room at the start drawn, the offset moves by what it changed
  useLayoutEffect(() => {
    const to = shifted.current;
    shifted.current = null;
    if (to !== null) virtualizer.scrollToOffset(to, { behavior: 'instant' });
  }, [clearance, virtualizer]);

  useImperativeHandle(handle, () => ({
    scrollToIndex: (index, align, gap) => {
      dropAnchor();
      commanded();
      remember();
      startGap.current = align === 'start' ? (gap ?? 0) : 0;
      padStart();
      virtualizer.scrollToIndex(index, { align, behavior: 'instant' });
      leaveIfAway(virtualizer.getTotalSize()); // P2-C
      // UX wave U3b, landing 2 (Mac shake-out 1): a jump to a row's start at its gap holds the row there while the rows
      // around it settle. The virtualiser's own reconcile ends after one steady frame, and it leaves a row across the top
      // edge that measures again (its growth is below its anchor point), which pushed a prompt off its 20 px. Held for
      // the tint's time at most, and never against another owner of the scroll (`hold`): not armed while the list
      // follows its end (a jump the end clamps) or the reader drags the scroll bar, which also ends it.
      const id = rowsRef.current[index]?.id;
      if (align === 'start' && gap !== undefined && id !== undefined && !followingRef.current) holdRow(id, gap);
    },
    scrollToEnd: () => {
      dropAnchor();
      commanded();
      remember();
      changeFollow(true);
      pinEnd();
    },
    get following() {
      return followingRef.current;
    },
    get returning() {
      return goal.current?.there === false;
    },
    get scrollElement() {
      return scrollRef.current;
    },
    above: () => above.current,
    putBack: (rowId, y, edge) => {
      const element = scrollRef.current;
      return element !== null && broughtTo(element, rowId, element.getBoundingClientRect().top + y, edge) !== null;
    },
    keepInPlace: (rowId, ms) => {
      const element = scrollRef.current;
      if (!element) return;
      const start = () => {
        const index = rowsRef.current.findIndex((row) => row.id === rowId);
        return index === -1 ? null : (virtualizer.measurementsCache[index]?.start ?? null);
      };
      dropAnchor();
      anchor.current = keepInPlace(element, ms, {
        element: () => element.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(rowId)}"]`),
        above: () => above.current,
        start,
        scrollTo: (offset) => virtualizer.scrollToOffset(offset, { behavior: 'instant' }),
      });
    },
    firstVisibleIndex: () => {
      const element = scrollRef.current;
      if (!element || rowsRef.current.length === 0) return -1;
      return virtualizer.getVirtualItemForOffset(element.scrollTop + topInset.current)?.index ?? rowsRef.current.length - 1;
    },
    band: () => {
      const rect = scrollRef.current?.getBoundingClientRect();
      return rect ? { top: rect.top + topInset.current, bottom: rect.bottom, left: rect.left, right: rect.right } : { top: 0, bottom: 0, left: 0, right: 0 };
    },
    setTopInset: (px) => {
      dropHold(); // the hold's place was under the old inset
      const element = scrollRef.current;
      if (element && px !== topInset.current) shifted.current = Math.max(0, (shifted.current ?? element.scrollTop) + px - topInset.current);
      topInset.current = px;
      padStart();
      virtualizer.options.paddingStart = px;
      setClearance(px);
    },
    reveal: (rect, avoid) => {
      const element = scrollRef.current;
      if (!element) return;
      const view = element.getBoundingClientRect();
      // the band, under what still covers the match where it covers it (it stays where it is as the list moves)
      const covered = avoid !== undefined && avoid.top < rect.bottom && avoid.bottom > rect.top;
      const top = Math.max(view.top + topInset.current, covered ? avoid.bottom : -Infinity);
      if (!covered && rect.top >= top && rect.bottom <= view.bottom) return;
      dropAnchor();
      commanded();
      remember();
      // the rectangle's middle a third down the band
      const offset = element.scrollTop + (rect.top + rect.bottom) / 2 - (top + (view.bottom - top) / 3);
      virtualizer.scrollToOffset(Math.max(0, offset), { behavior: 'instant' });
      leaveIfAway(virtualizer.getTotalSize());
    },
  }));

  // Board ticket 789: a row the growth follow placed takes the offset this render gave it, even where React's own prop
  // did not change since (a growth undone before the virtualiser re-rendered)
  const virtualItems = virtualizer.getVirtualItems();
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const rendered = new Map(virtualItems.map((item) => [item.index, item.start]));
    if (element) placeRows(element, (index) => rendered.get(index));
  });

  // UX wave U2b (R6): what is mounted, for the end of a jump's reveal
  const mountedIds = virtualItems.map((item) => rows[item.index]?.id ?? '').join('\n');
  useLayoutEffect(() => onMounted?.(mountedIds === '' ? [] : mountedIds.split('\n'), rows), [mountedIds, rows, onMounted]);

  return (
    <div className={`min-h-0 ${className ?? ''}`}>
      <div ref={scrollRef} id={id} className={`h-full overflow-y-auto [overflow-anchor:none] ${fromEnd ? 'flex flex-col' : ''}`} data-transcript-scroller="">
        <div className={`relative w-full ${fromEnd ? 'mt-auto shrink-0' : ''}`} style={{ height: virtualizer.getTotalSize() }}>
          {virtualItems.map((item) => {
            const row = rows[item.index];
            return (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                data-row-id={row.id}
                className="absolute left-0 w-full"
                // placed by `top`, not a transform: Chromium places a sticky box inside (a code block's actions row) from
                // the untransformed position, so under a translateY it slid to the bottom of its frame (ruling R8)
                style={{ top: item.start }}
              >
                <RowSlot row={row} renderRow={renderRow} />
              </div>
            );
          })}
        </div>
        {foot}
      </div>
    </div>
  );
}

// A row re-renders only when its X3 row object changes (per-turn derivation keeps unchanged rows by reference).
const RowSlot = memo(function RowSlot({ row, renderRow }: { row: Row; renderRow: (row: Row) => ReactNode }) {
  return renderRow(row);
});

export interface TranscriptProps {
  source: TranscriptSource;
  place?: string; // RW5, additive: the source is a saved copy, drawn in the place of the transcript with this key, whose reader's place it keeps
  variant: 'session' | 'child';
  actions?: Partial<TranscriptActions>;
  rewind?: RewindInterface;
  renderRequest?: (slot: Extract<Row, { kind: 'request_slot' }>) => ReactNode; // C7's X4 card; default placeholder
  onFollowChange?: (following: boolean) => void;
  className?: string;
  handle?: Ref<TranscriptListHandle>; // additive: the list's imperative handle (the harness and tests)
  sessionDirectory?: string | null; // additive: the session's directory, shown on a shell call whose input names no cwd
  sessionCwd?: string | null; // additive (UX wave U8c-2, §K): the agent's folder while the session is in its launch folder
  // W1, additive: rows after the derived ones (the messages held in MAWS's queue, as dimmed bubbles), and the uuids of
  // prompts whose waiting or dropped bubble is not shown (held back into that queue)
  tail?: readonly Row[];
  withdrawn?: ReadonlySet<string>;
  // P2-E1, additive: the index of the first row shown, told whether the history is loaded (null: none yet); and the
  // presentation the rows' context carries ('local': the owner channel through MAWS's presenter)
  startAt?: (rows: readonly Row[], loaded: boolean) => number | null;
  presentation?: 'local';
  ownerLane?: boolean; // P2-C, additive: the session's owner-channel lane as main reports it; absent, the store's stays
  // DC9, additive (the desk): the host's word that the session runs no turn (its machine reports it idle, or no
  // process) though no row ended its turn: the turn draws closed (`restingRows`), and the jump control its arrow
  atRest?: boolean;
  // P5 O6 M6, additive (the desk): false where the host has no MAWS browser and no MAWS bridge, so the session's browser
  // activity is neither listed nor drawn. The desk's keys (`desk:<project>:<session>`) are no addresses, and the client
  // refuses a non-address in that slot; the desk is frozen at O13 and retired at cutover (P5 Decision Log 1).
  browserActivity?: boolean;
  // P5 O9, additive: rows kept outside the store, each placed after the last row of its turn (`withPlacedRows`): a
  // terminal session's reply its interrupt cut before the engine wrote it
  placed?: readonly Row[];
  // board 525, additive: who wrote a prompt, as the reader names them (null: theirs); absent, every prompt is theirs
  promptAuthor?: (row: { id: string; messageUuid: string | null }) => string | null;
  // UX wave U4a (decision 12), additive: the mount has a stack that draws a waiting message while it is unread, so the
  // transcript draws no row marked unread (`withQueueTail`); absent, every row as before
  waiting?: 'stacked';
  // UX wave U3b (decision 16, Interfaces §E), additive: since when the session compacts, by this window's clock (ms),
  // which the drawn list's last row then says; null or absent: no such row (the desk gives none)
  compacting?: number | null;
  // UX wave U2b (M5, §A "What a window draws", §E), additive: the to-human mod draws the session's view in this window
  // (its published `drawnBy` is `mod` and its surface is attached here): MAWS draws no mirror, no switch and no message
  // of its own beside the mod's, and folds no turn once the session holds a message; absent, the store's stays
  modDraws?: boolean;
  // UX wave U2b (M7, §M), additive: what the record lines read where MAWS draws the view: the runs the mod's file holds,
  // as the window last read them (none for a session another machine runs: its lines read their live call alone), and
  // what to tell when a stretch closes or the turn ends (a round of reads). Absent (the desk, a child's transcript),
  // every closed line reads `working record`
  summaries?: { stored: readonly StoredRun[]; moved?: () => void };
  // the question sheet's C6.2 (Z13), additive: what the session's sheet rows hand the sheet store's selector (the
  // context's `sheetSession`); absent, a row finds its sheet by its summary alone
  sheetSession?: SheetSessionKnown;
  // UX wave U3b, landing 2 (M7; decisions 24 and 25, Interfaces §I), additive: the mount is a session pane's in MAWS, so
  // its transcript offers the pane's keys their controls (`pane-controls.ts`) and takes ↑ and ↓ between messages; absent
  // (the desk, a child's transcript, the harnesses), neither
  navigationKeys?: boolean;
  acts?: 'answers' | 'none'; // Peers M3: the mount withholds the rows' acts that change the session (context.tsx's `acts`)
  // UX wave U3b, landing 2 (M10; decision 33), additive: the pager find walks for earlier messages where the mount pages
  // its history itself (lane A's plane transcript); absent, the source's own pager, if it has one
  findPages?: FindPages;
  // RW10 P3, additive: the source is a far window's, a stretch of history that ends where nothing is happening: the list
  // follows no end and offers no jump to the latest; `foot`, what stands under its last row
  history?: { foot: ReactNode };
}

const NO_ROWS: Row[] = [];
const NO_EVENTS: SessionEvent[] = []; // UX wave U3b: no loose event, and no placement of one
const NO_PLACEMENT: Map<EventId, TurnId | null> = new Map();
const CHILD = 'child' as AgentId; // a child transcript's state treats its events as top-level (Derivation, *Child traffic*)

// The store key of a source: its own (`ipcSource` names the app session and agent), else one per source object.
const generatedKeys = new WeakMap<TranscriptSource, string>();
let generated = 0;
export function storeKeyOf(source: TranscriptSource): string {
  if (source.key) return source.key;
  let key = generatedKeys.get(source);
  if (!key) {
    key = `source:${++generated}`;
    generatedKeys.set(source, key);
  }
  return key;
}

const renderRow = (row: Row) => <RowView row={row} />;

// Focus is inside the transcript, or on nothing in particular (the page itself).
const focusIsHereOrNowhere = (root: HTMLElement | null) => {
  const active = document.activeElement;
  return active === null || active === document.body || (root?.contains(active) ?? false);
};

// UX wave U3b, landing 2 (M7; decisions 24 and 25): the pixels kept above a prompt or message the keyboard brought to
// the top; how long after a pointer press on a message its focus counts as the pointer's (Desktop's test); how long the
// prompt's tint lasts, past its 1.2 s fade, before it is taken off where no animation ended it
const KEYED_GAP = 20;
const RESTS_MS = 500; // RW5: how long a list is still before its reader's place is recorded
const POINTER_FOCUS_MS = 500;
const TINT_MS = 1300;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const NO_POINTER = { row: null, at: -Infinity };
// The tint on a row's bubble (`transcript.css`), taken off when its fade ends, or after it where no animation ran
function tint(element: HTMLElement): void {
  element.setAttribute('data-tint', '');
  const ended = (event: AnimationEvent) => {
    if (event.animationName === 'transcript-prompt-tint') off();
  };
  const timer = setTimeout(() => off(), TINT_MS);
  element.addEventListener('animationend', ended);
  function off() {
    clearTimeout(timer);
    element.removeEventListener('animationend', ended);
    element.removeAttribute('data-tint');
  }
}

const NO_TAIL: readonly Row[] = [];
const NOTHING_WITHDRAWN: ReadonlySet<string> = new Set();

// The rows the mirror runs over (UX wave U2b): the key's rows as a mount composes them, at rest or not, with its placed
// rows, then the session's browser activity and the queue's tail. The list draws them; the store's jump reads the same
// composition (`mountView`), so it opens the stretch the list draws.
interface Composition { atRest: boolean; asOf: boolean; placed: readonly Row[]; activity: BrowserActivityAttachment; withdrawn: ReadonlySet<string>; tail: readonly Row[]; waiting?: 'stacked' }
const placedRows = (state: TranscriptState | undefined, stored: Row[], { atRest, asOf, placed }: Pick<Composition, 'atRest' | 'asOf' | 'placed'>) => withPlacedRows(atRest && state ? restingRows(state, stored, asOf) : stored, placed);
const queuedRows = (rows: Row[], { activity, withdrawn, tail, waiting }: Omit<Composition, 'atRest' | 'asOf' | 'placed'>) => withQueueTail(withBrowserActivityRows(rows, activity), withdrawn, tail, waiting);

// UX wave U2b (the flag's outside term, R5): whether the rows each mounted view of a key hands in from outside the store
// hold a message. The key's term is any mount's, so a mount holding none never clears another's, and a mount that
// unmounts takes its part with it.
const outsideMessages = new Map<string, Map<symbol, boolean>>();
const outsideHolds = (key: string) => [...(outsideMessages.get(key)?.values() ?? [])].some(Boolean);

// UX wave U3b, landing 2 (decision 35, Interfaces §P): the mount's own reader of the session's running launch, through the
// hook its actions give, told to the mount's Edit store as it changes. A component of its own, so that a mount whose
// actions give no hook calls none, and a change of the launch or of its process re-renders the rows whose entry changed,
// never the transcript.
function RunningLaunch({ actions, appSessionId, store }: { actions: TranscriptActions; appSessionId: AppSessionId; store: EditAboveStore }) {
  const launch = actions.useRunningLaunch!(appSessionId); // rendered only where the actions give the hook
  useLayoutEffect(() => store.setRunningLaunch(launch), [store, launch]);
  useLayoutEffect(() => () => store.setRunningLaunch(null), [store]);
  return null;
}

export function Transcript({ source, place, variant, actions, rewind, renderRequest, onFollowChange, className, handle, sessionDirectory, sessionCwd, tail = NO_TAIL, withdrawn = NOTHING_WITHDRAWN, startAt, presentation, ownerLane, atRest = false, browserActivity = true, placed = NO_TAIL, promptAuthor, waiting, compacting = null, modDraws, summaries, sheetSession, navigationKeys = false, findPages, history, acts: withheld }: TranscriptProps) {
  const storeKey = storeKeyOf(source);
  const stored = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.rows ?? NO_ROWS);
  const asOf = place !== undefined; // RW5: a saved copy, in its session's place
  const derived = useMemo(() => {
    const state = atRest ? useTranscriptStore.getState().entries[storeKey]?.state : undefined; // read when the rows change, as the rows are
    return placedRows(state, stored, { atRest, asOf, placed });
  }, [stored, atRest, asOf, storeKey, placed]);
  // E13: a session's browser activity as rows, under the `js` call each happened in or at its time (a child's transcript
  // shows none: the session's rows carry them); what main kept is listed on mount, so a reload shows them again
  const activitySession = browserActivity && variant === 'session' && source.key ? (source.key as AppSessionId) : null;
  const activity = useBrowserActivityAttachment(storeKey, activitySession);
  useEffect(() => {
    if (activitySession !== null) void listBrowserActivity(activitySession);
  }, [activitySession]);
  // RW5: a launch whose earlier work is not read yet is drawn from the first whole row on: what the browser did before that
  // row waits with the rows it stands among
  const earlier = useEarlier(source);
  const firstDrawn = earlier === null ? null : (derived[0]?.at ?? null);
  const drawnActivity = useMemo(() => (firstDrawn === null ? activity : { ...activity, standalone: activity.standalone.filter((entry) => Date.parse(entry.at) >= Date.parse(firstDrawn)) }), [activity, firstDrawn]);
  const queued = useMemo(() => queuedRows(derived, { activity: drawnActivity, withdrawn, tail, waiting }), [derived, drawnActivity, withdrawn, tail, waiting]);
  // The same composition, handed to the store for its jumps while this view is mounted (read when a jump is asked for)
  const composition = useRef<Composition>({ atRest, asOf, placed, activity: drawnActivity, withdrawn, tail, waiting });
  useLayoutEffect(() => {
    composition.current = { atRest, asOf, placed, activity: drawnActivity, withdrawn, tail, waiting };
  });
  useLayoutEffect(
    () =>
      useTranscriptStore.getState().mountView(storeKey, (entry) => {
        const parts = composition.current;
        return { rows: queuedRows(placedRows(entry.state, entry.rows, parts), parts), liveMarked: liveMarksOf(liveMarkedRowIds(entry.state), parts.tail) };
      }),
    [storeKey],
  );
  // UX wave U2b (the execution document, M1, "The flag"; R5): the session's owner-channel lane, when the mount knows
  // it, and whether the rows handed in from outside the store hold a message (a streaming reply's open mark included),
  // told to the store before paint, which sets `noTurnFold` from them in the same update; again whenever the key's state
  // starts over (an attach, a source's reset), which starts its ui afresh. This mount's reading is its own part of the
  // key's outside term (`outsideMessages`), and what it writes is the term, any mount's part, so two mounts of one key
  // never undo each other; its part goes when it unmounts. While the flag is set, the view is the report and MAWS draws
  // it, the rows are mirrored: a render that sees a first mark in the tail before the flag is written draws them as they
  // are, with the turn fold, and is replaced before paint.
  const outsideMessage = useMemo(() => holdsMessage(tail) || holdsMessage(placed), [tail, placed]);
  const storedView = useWhileShown(transcriptStore, (state) => {
    const ui = state.entries[storeKey]?.state.ui;
    return ui ? `${ui.ownerLane ?? false} ${ui.tailMessage ?? 'unset'} ${ui.modDraws ?? 'unset'}` : null;
  });
  const [mount] = useState(() => Symbol('transcript mount'));
  useLayoutEffect(() => {
    let parts = outsideMessages.get(storeKey);
    if (!parts) outsideMessages.set(storeKey, (parts = new Map()));
    parts.set(mount, outsideMessage);
    const ui = useTranscriptStore.getState().entries[storeKey]?.state.ui;
    if (!ui || storedView === null) return;
    const lane = ownerLane ?? ui.ownerLane ?? false;
    const tailMessage = outsideHolds(storeKey);
    const draws = modDraws ?? ui.modDraws ?? false; // UX wave U2b (M5): who draws joins the flag in the same update
    if (lane !== (ui.ownerLane ?? false) || tailMessage !== (ui.tailMessage ?? false) || draws !== (ui.modDraws ?? false)) useTranscriptStore.getState().setToHumanView(storeKey, { lane, tailMessage, modDraws: draws });
  }, [storeKey, ownerLane, outsideMessage, storedView, mount, modDraws]);
  useLayoutEffect(
    () => () => {
      const parts = outsideMessages.get(storeKey);
      parts?.delete(mount);
      if (parts?.size === 0) outsideMessages.delete(storeKey);
      const ui = useTranscriptStore.getState().entries[storeKey]?.state.ui;
      const tailMessage = outsideHolds(storeKey);
      if (ui && tailMessage !== (ui.tailMessage ?? false)) useTranscriptStore.getState().setToHumanView(storeKey, { lane: ui.ownerLane ?? false, tailMessage });
    },
    [storeKey, mount],
  );
  const mirrored = useWhileShown(transcriptStore, (state) => mirrorsView(state.entries[storeKey]?.state.ui));
  const openStretches = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.openStretches);
  const storedMarks = useWhileShown(transcriptStore, (state) => (mirrored ? liveMarkedRowIds(state.entries[storeKey]?.state) : ''));
  const working = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.working ?? false) && !atRest;
  // UX wave U2b (M7; §M): each closed line's words, from the rows the mirror runs over and the session's turns (read when
  // the rows change, as the rows are), the stored runs and whether the turn runs
  const labels = useMemo(
    () => (mirrored && summaries !== undefined ? labelsOf(queued, { stored: summaries.stored, running: working, turns: useTranscriptStore.getState().entries[storeKey]?.state.turns }) : undefined),
    [mirrored, summaries, queued, working, storeKey],
  );
  // RW5: the first stretch of a launch whose earlier work is not read yet may have begun before it: its line says nothing of what it did
  const partOf = earlier === null ? undefined : queued.find((row) => row.kind !== 'time');
  const merged = useMemo(
    () => (mirrored ? mirrorRows(queued, { openStretches }, liveMarksOf(storedMarks, tail), (stretch, last) => (partOf !== undefined && (stretch.head === partOf || stretch.rows.includes(partOf)) ? undefined : (labels?.(stretch, last) ?? doneIn(stretch)))) : queued),
    [queued, mirrored, openStretches, storedMarks, tail, labels, partOf],
  );
  // P2-E1: a mount that starts later in the session shows the rows from `startAt`'s index, none while it answers null
  const loaded = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.phase === 'live');
  // UX wave U2b (M7; §M, "The reads"; the review's finding 1): a round of reads of the mod's summaries at each close of
  // a stretch and each end of a turn, the two moments at which the mod asks, told by their own identities (a stretch
  // newly closed, a turn newly ended), so a batch that brings several, or ends a turn and starts the next, still starts
  // one; what the loaded view first shows is the mount's own round's to read
  const foldsMoved = summaries?.moved;
  const watch = useRef<((moments: FoldMoments) => boolean) | null>(null);
  useEffect(() => {
    if (!mirrored || !loaded || foldsMoved === undefined) {
      watch.current = null;
      return;
    }
    watch.current ??= momentWatch();
    // the turns and whether one runs, read from one entry of the store as the effect runs; `working` is its trigger
    const entry = useTranscriptStore.getState().entries[storeKey];
    if (watch.current(foldMoments(merged, entry?.state.turns, (entry?.working ?? false) && !atRest))) foldsMoved();
  }, [mirrored, loaded, foldsMoved, merged, working, atRest, storeKey]);
  const shown = useMemo(() => {
    if (startAt === undefined) return merged;
    const start = startAt(merged, loaded);
    return start === null ? NO_ROWS : start === 0 ? merged : merged.slice(start);
  }, [merged, startAt, loaded]);
  // Mod client repair, U4: the rows the session's mods placed, after the folds, so a folded message's row stays in sight;
  // the store's events, which say where, are read when the rows change, as the rows are. A mount that withholds the acts
  // that change the session draws none: a mod's row is mostly its buttons
  const modPlaced = usePlacedRows(variant === 'session' && presentation !== 'local' && withheld === undefined && source.key ? (source.key as AppSessionId) : null);
  const moreAbove = useMoreAbove(source);
  const whole = loaded && !moreAbove && startAt === undefined;
  const marked = useMemo(
    () => withModRows(shown, mirrored ? queued : shown, modPlaced.length === 0 ? undefined : useTranscriptStore.getState().entries[storeKey]?.state, modPlaced, whole),
    [shown, queued, mirrored, modPlaced, whole, storeKey],
  );
  // UX wave U3b (M4; decisions 16 and 17): while the session compacts, its row at the end, the last projection
  const compacted = useMemo(() => compactingRow(marked, compacting) as Row[], [marked, compacting]);
  // RW5: and above the first of them, the line of a launch's work that is not read yet
  const rows = useMemo(() => (earlier === null || startAt !== undefined ? compacted : (earlierRow(compacted, earlier) as Row[])), [compacted, earlier, startAt]);
  // UX wave U3b (decision 12, Interfaces §C): which drawn answers carry Copy, Fork from here and the time, placed once per
  // change of the list and published to the rows through this mount's store; a rewound branch's rows are skipped, revealed
  // or not (the branch panel's finding 1); in the to-human view, told the rows before its fold, so a closed stretch's head
  // text carries its turn's folded answer (statement 13)
  // (M7a's review, finding 1): and the boundaries that landed between a rewound branch's turns, drawn with no turn of
  // their own, by the store's placement of them; read when the branch or the loose events change
  const hidden = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.hidden ?? null);
  const loose = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.loose ?? NO_EVENTS);
  const discarded = useMemo(() => discardedBranchOf({ hidden, loose, placement: useTranscriptStore.getState().entries[storeKey]?.state.placement ?? NO_PLACEMENT }), [hidden, loose, storeKey]);
  const placement = useMemo(() => answerActionsOf(rows, discarded, mirrored ? queued : undefined), [rows, discarded, mirrored, queued]);
  const [answerActions] = useState(() => new AnswerActionsStore());
  useLayoutEffect(() => answerActions.publish(placement), [answerActions, placement]);
  // UX wave U3b, landing 2 (decision 35, Interfaces §P): beside it, which processes made the compaction boundaries each
  // message's rewind would cross, read over the rows before the view's own fold, so a closed stretch hides none; the
  // mount's store weighs them against the session's running launch, which `RunningLaunch` follows
  const crossed = useMemo(() => compactionLaunchesOf(queued, discarded), [queued, discarded]);
  const [editAbove] = useState(() => new EditAboveStore());
  const [findMarks] = useState(() => new FindMarks()); // UX wave U3b, landing 2 (M10): the rows' marks, once find has loaded
  useLayoutEffect(() => editAbove.publish(crossed), [editAbove, crossed]);
  const estimate = useCallback((row: Row) => estimateRow(row, placement.has(row.id)), [placement]);
  const jump = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.jump ?? null);
  const failed = useWhileShown(transcriptStore, (state) => (state.entries[storeKey]?.phase === 'failed' ? (state.entries[storeKey].error ?? '') : null));
  // The UX wave, U9 (O-39, A3): a read with nothing to draw says so, on every route; the word cut (T111): by the quiet
  // spinner, which shows nothing for its first half second
  const reading = useWhileShown(transcriptStore, (state) => state.entries[storeKey] === undefined || state.entries[storeKey].phase === 'hydrating');
  const waitingForHistory = reading && rows.length === 0;
  const reach = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.reach ?? null);
  const [following, setFollowing] = useState(true);
  const listRef = useRef<TranscriptListHandle>(null);
  const keepRow = useCallback((rowId: RowId, ms: number) => listRef.current?.keepInPlace(rowId, ms), []); // board ticket 789
  // The long-transcript window: a source whose history comes one window at a time pages older ones in as the reader
  // reaches the top, the reader's place kept through each (lane A's rules, source-pages.ts)
  const pages = useSourcePages(source, storeKey, listRef, rows, atRest);
  // Reader movement is local to each list, even when two views share a key. Only an accepted send requests follow.
  const sendFollowRequest = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.sendFollowRequest ?? 0);
  const lastSendFollow = useRef({ storeKey, request: sendFollowRequest });
  useLayoutEffect(() => {
    const requested = lastSendFollow.current.storeKey === storeKey && sendFollowRequest > lastSendFollow.current.request;
    lastSendFollow.current = { storeKey, request: sendFollowRequest };
    if (requested) listRef.current?.scrollToEnd();
  }, [storeKey, sendFollowRequest]);
  const disclosures = useDisclosures();
  const [motion] = useState(() => new WorkMotion());
  // UX wave U2b (R5): no turn folds while the view is in force, so a fold the reader started is settled at once, before
  // paint, as the flag sets: the view draws no row that waits on its close, and the turn is folded once the flag clears
  const noTurnFold = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.noTurnFold === true);
  useLayoutEffect(() => {
    if (noTurnFold) motion.settleFolds();
  }, [noTurnFold, motion]);
  const idPrefix = `transcript${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  // UX wave U1b (Interfaces §C, §D): the session's waiting requests, each in its call's row or at the end row appended
  // last, after the tail, the projection and the first-row cut; and the transcript's one way to show one of them
  const requests = useTranscriptWaiting({ storeKey, agent: variant === 'child' ? (source.agentId ?? CHILD) : null, rows, list: listRef, idPrefix });
  // UX wave U2b (§E): which row each time separator and each browser activity under a call follows, over the rows drawn
  useLayoutEffect(() => publishFollows(idPrefix, followsOf(requests.rows)), [idPrefix, requests.rows]);
  useLayoutEffect(() => () => publishFollows(idPrefix, null), [idPrefix]);
  // UX wave U2b (R6; decision 15): a jump's reveal ends when the row that holds its target (looked up again among the
  // drawn rows at each change of them: a cell's is the run that holds it) has been in the list's mounted range since the
  // jump and no longer is; a jump whose row has not yet mounted keeps it. The next jump replaces it in the store.
  const revealed = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.revealed);
  const reveal = useRef<{ id: RowId | CellId | undefined; seen: boolean; mounted: ReadonlySet<string>; rows: readonly Row[] }>({ id: undefined, seen: false, mounted: new Set(), rows: NO_ROWS });
  const checkReveal = useCallback(() => {
    const at = reveal.current;
    const id = useTranscriptStore.getState().entries[storeKey]?.state.ui.revealed;
    if (at.id !== id) Object.assign(at, { id, seen: false });
    if (id === undefined) return;
    const holder = at.rows.find((row) => row.id === id || (row.kind === 'group' && row.cells.some((cell) => cell.id === id)));
    if (holder !== undefined && at.mounted.has(holder.id)) at.seen = true;
    else if (at.seen) useTranscriptStore.getState().clearRevealed(storeKey, id);
  }, [storeKey]);
  const mountedChanged = useCallback((ids: readonly string[], drawn: readonly Row[]) => {
    Object.assign(reveal.current, { mounted: new Set(ids), rows: drawn });
    checkReveal();
  }, [checkReveal]);
  useLayoutEffect(checkReveal, [revealed, checkReveal]);
  // P4-B3 (its Decision Log 14): where the last mount left the reader, and where this one does (RW5: a mount that shows
  // part of the session, or another's in the Peers tool, has a place of its own, which is not kept)
  const keepsPlace = startAt === undefined && (withheld === undefined || place !== undefined);
  const placeKey = place ?? storeKey; // RW5
  const takeCarried = useCallback(() => (keepsPlace ? transcriptScrollOf(placeKey) : null), [placeKey, keepsPlace]);
  const asMounted = useCallback((list: MountedList) => (keepsPlace ? listMounted(placeKey, list) : () => {}), [placeKey, keepsPlace]);
  // Ticket 1046: and the heights its rows had, which the next mount places them at
  const leave = useCallback((scroll: TranscriptScroll, sizes: ReadonlyMap<string, number>) => {
    if (keepsPlace) recordTranscriptScroll(placeKey, scroll);
    recordRowSizes(placeKey, sizes);
  }, [placeKey, keepsPlace]);

  useEffect(() => {
    const store = useTranscriptStore.getState();
    void store.attach(storeKey, source, { agentId: variant === 'child' ? (source.agentId ?? CHILD) : null });
    return () => store.detach(storeKey);
  }, [storeKey, source, variant]);

  useImperativeHandle(handle, () => listRef.current!, []);

  // Whether the reader has scrolled, clicked, typed in the transcript or put focus elsewhere since the last jump they
  // asked for: a jump re-resolved when a staged restart installs (`reissued`) then leaves them where they are. Only
  // when this view handled that jump itself (`handledFocus`, the id it focused): a jump whose target the old rows did
  // not hold (a notification opening an item the fresh history brings) was never shown, so it is performed. P3-F
  // (tracker row 199, the must-read): `handledFocus` names a focus actually given for the current request, recorded
  // when its target takes focus and cleared by each new request, so a request whose frame the install cancelled (or an
  // earlier focus of the same target) does not count as shown.
  const readerMoved = useRef(false);
  const handledFocus = useRef<string | null>(null);
  // RW10 P2: the last jump, whose row is marked where it was to a place, while its reveal lasts
  const [landing, setLanding] = useState<JumpRequest | null>(null);
  if (jump !== null && jump.nonce !== landing?.nonce) setLanding(jump);
  const rootRef = useRef<HTMLDivElement>(null);
  const moved = useCallback(() => {
    readerMoved.current = true;
  }, []);

  // UX wave U3b, landing 2 (M7; decisions 24 and 25, Interfaces §I): the prompt chords and the message arrows, over the
  // rows the list draws. A chord steps from the prompt it last jumped to while nothing has moved the list since (the
  // reader's input on it, another jump, any other command of its handle: `listMoved`), else from the first row in view.
  const drawn = useRef<readonly Row[]>(NO_ROWS);
  useLayoutEffect(() => {
    drawn.current = requests.rows; // UX wave U3b, landing 2 (M7): what the keys step over
  }, [requests.rows]);
  const lastPrompt = useRef<{ id: RowId; asked: boolean } | null>(null);
  const tinted = useRef<RowId | null>(null);
  const pointed = useRef<{ row: Element | null; at: number }>(NO_POINTER);
  const pointerFocused = useRef<Element | null>(null);
  const prompt = useCallback((direction: -1 | 1, from: 'transcript' | 'elsewhere') => {
    const list = listRef.current;
    if (!list) return;
    const rows = drawn.current;
    const last = lastPrompt.current;
    const at = last === null || last.asked ? -1 : rows.findIndex((row) => row.id === last.id);
    const to = stepFrom(rows, isPromptStop, at === -1 ? list.firstVisibleIndex() : at, direction);
    if (to === -1) {
      // past the last prompt, the list's end; at the first loaded one, the top of what is loaded
      lastPrompt.current = null;
      if (direction === 1) list.scrollToEnd();
      else if (rows.length > 0) list.scrollToIndex(0, 'start');
      return;
    }
    const id = rows[to]!.id;
    lastPrompt.current = { id, asked: true };
    tinted.current = id;
    useTranscriptStore.getState().jumpTo(storeKey, id, { align: 'start', gap: KEYED_GAP, ...(from === 'elsewhere' && { focus: false as const }) });
  }, [storeKey]);
  const listMoved = useCallback(() => {
    lastPrompt.current = null;
  }, []);
  const pointerDown = useCallback((event: ReactPointerEvent) => {
    moved();
    pointed.current = { row: event.target instanceof Element ? event.target.closest('[data-message]') : null, at: performance.now() };
  }, [moved]);
  // A message's focus is the pointer's when a pointer press on that message came in the 500 ms before it
  const focused = useCallback((event: ReactFocusEvent) => {
    const target = event.target;
    if (!target.hasAttribute('data-message')) return;
    const { row, at } = pointed.current;
    pointerFocused.current = row === target && performance.now() - at <= POINTER_FOCUS_MS ? target : null;
  }, []);
  // UX wave U3b, landing 2 (M10; decisions 32 to 34): find, loaded at the pane's first ⌘F or ⌘G; it walks the mount's
  // pager for earlier messages, or the source's own, and counts no row the mount leaves to the queue
  const pager = findPages ?? pages.pager;
  const [returning, setReturning] = useState(false);
  useReadBack(pager, returning); // RW5
  const pagerRef = useRef(pager);
  useLayoutEffect(() => {
    pagerRef.current = pager;
  }, [pager]);
  const queueOnlyRow = useCallback((row: Row) => queueOnly(row, withdrawn, waiting), [withdrawn, waiting]);
  const find = useFindHost({ storeKey, disclosures, list: listRef, drawn, idPrefix, pages: () => pagerRef.current, queueOnly: queueOnlyRow, marks: findMarks, root: rootRef });
  const findKeyDown = find.keyDown;
  const keyDown = useCallback((event: ReactKeyboardEvent) => {
    moved();
    findKeyDown(event); // Esc for the open find bar, wherever in the pane the keyboard is
    // ↑ and ↓ between messages: only on a message's own wrapper, focused from the keyboard (a jump), never the pointer
    if (!navigationKeys || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const target = event.target as Element;
    if (target !== document.activeElement || !target.hasAttribute('data-message') || pointerFocused.current === target) return;
    const rows = drawn.current;
    const at = rows.findIndex((row) => rowElementId(idPrefix, row.id) === target.id);
    if (at === -1) return;
    event.preventDefault();
    const to = stepFrom(rows, isMessageStop, at, event.key === 'ArrowUp' ? -1 : 1);
    if (to !== -1) useTranscriptStore.getState().jumpTo(storeKey, rows[to]!.id, { align: 'start', gap: KEYED_GAP });
  }, [moved, findKeyDown, navigationKeys, idPrefix, storeKey]);
  // A MAWS session pane's transcript offers the pane's keys its controls while mounted
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!navigationKeys || root === null) return;
    return registerPaneControls({ root, prompt, find: find.controls });
  }, [navigationKeys, prompt, find.controls]);
  // Where the keyboard was when a jump that leaves it alone was shown, to tell a later move of it from where it was kept
  const keptFocus = useRef<Element | null>(null);

  // A jump (store.jumpTo): the store has already opened what holds the row; scroll it into place, then focus it once
  // the virtualiser has mounted it. A fold of its turn still running is called off (W8), or it would take the row away.
  useLayoutEffect(() => {
    if (!jump) return;
    // UX wave U3b, landing 2 (M7): the chord's place is the prompt it asked for, and no other jump's
    const chord = lastPrompt.current;
    const place = chord !== null && chord.id === jump.rowId ? { id: chord.id, asked: false } : null;
    lastPrompt.current = place;
    // UX wave U3b, landing 2 (M7's review): a jump that left the keyboard where it was is moved on from once the keyboard
    // went elsewhere since it was shown; the place it was kept is no move
    const keyboardStayed = jump.keepFocus ? document.activeElement === keptFocus.current : focusIsHereOrNowhere(rootRef.current);
    if (!jump.reissued) {
      readerMoved.current = false;
      handledFocus.current = null;
    } else if (handledFocus.current === jump.focus && (readerMoved.current || !keyboardStayed)) {
      useTranscriptStore.getState().jumpHandled(storeKey, jump.nonce);
      return;
    }
    const index = rows.findIndex((row) => row.id === jump.rowId);
    const turn = index >= 0 ? rows[index].turnId : null;
    if (turn !== null) motion.unfold(turn);
    if (index >= 0) motion.unfoldRowsHolding(rows[index]); // board ticket 850: and a fold of the stretch or branch holding it
    if (index >= 0) listRef.current?.scrollToIndex(index, jump.align, jump.gap);
    lastPrompt.current = place; // the list tells of its own command as a move; this one is the chord's
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(rowElementId(idPrefix, jump.rowId));
      // UX wave U3b, landing 2 (M7; decision 24): a prompt a chord brought to the top is tinted, fading in 1.2 s
      if (tinted.current === jump.rowId) {
        tinted.current = null;
        if (element && !reducedMotion()) tint(element);
      }
      // UX wave U3b, landing 2 (M7; Interfaces §G): a jump that leaves the keyboard where it is counts as shown once the
      // list has scrolled to its target
      if (jump.keepFocus) {
        if (index >= 0 && element) {
          handledFocus.current = jump.focus;
          keptFocus.current = document.activeElement;
        }
        useTranscriptStore.getState().jumpHandled(storeKey, jump.nonce);
        return;
      }
      if (jump.place && element && !reducedMotion()) tint(element); // RW10 P2
      // A cell, standalone (its id is also the row id) or inside a group, takes focus itself when it is focusable
      // (M4's denied cell), else through its own disclosure button; any other row focuses its wrapper.
      const cell = element?.querySelector<HTMLElement>(`[data-cell-id="${CSS.escape(jump.focus)}"]`);
      const target = cell ? (cell.hasAttribute('tabindex') ? cell : cell.querySelector<HTMLElement>('button')) : element;
      const focused = target ?? element;
      pointed.current = NO_POINTER; // UX wave U3b, landing 2 (M7's review): a focus a jump gives is the keyboard's
      focused?.focus({ preventScroll: true });
      pointerFocused.current = null;
      if (focused && document.activeElement === focused) handledFocus.current = jump.focus;
      useTranscriptStore.getState().jumpHandled(storeKey, jump.nonce);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, rows, storeKey, idPrefix, motion]);

  const landed = useMemo(() => (landing?.place !== undefined && revealed === landing.focus ? { row: landing.rowId, words: landing.place.words ?? null } : null), [landing, revealed]);
  const followChange = useCallback(
    (next: boolean) => {
      setFollowing(next);
      useTranscriptStore.getState().setFollowing(storeKey, next);
      onFollowChange?.(next);
    },
    [storeKey, onFollowChange],
  );

  // Every row reads this context: it changes only with the props, never with the rows.
  // UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, decision 9): a subagent's rows open a
  // file with the agent's id, which the window's follow names as the link's source; given here, so every click source of
  // the mount carries it and none has to (a path link, a read's chip, an edit's chip, an anchored comment's chip).
  const childAgent = variant === 'child' && typeof source.agentId === 'string' ? source.agentId : null;
  // The branch panel: and the conversation (the engine session) the session was in when this mount took the child's source,
  // read once per source and not followed, so a click in a drill-in left on screen after `/clear` names the conversation
  // that drew it, which the daemon refuses (Q11)
  const childConversation = useMemo(() => {
    const session = childAgent === null ? null : sessionOfStoreKey(storeKey);
    return session === null ? null : (useSessions.getState().records.get(session)?.engineSessionId ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `source` keys the read: a new child source reads the record anew
  }, [childAgent, storeKey, source]);
  const context = useMemo<TranscriptContextValue>(() => {
    const merged: TranscriptActions = { ...DEFAULT_ACTIONS, ...actions };
    // a mount that opens no file keeps the no-op itself, which tells the rows (an image's chip) that nothing opens here
    const acts: TranscriptActions =
      childAgent === null || merged.openFile === NO_ACTIONS.openFile ? merged : { ...merged, openFile: (path, line, appSessionId, options) => merged.openFile(path, line, appSessionId, { ...options, agent: childAgent, ...(childConversation !== null && { conversation: childConversation }) }) };
    return { storeKey, variant, actions: acts, rewind: rewind ?? null, renderRequest: renderRequest ?? null, disclosures, idPrefix, sessionDirectory: sessionDirectory ?? null, sessionCwd: sessionCwd ?? null, motion, answerActions, editAbove, findMarks, keepInPlace: keepRow, ...(presentation && { presentation }), ...(promptAuthor && { promptAuthor }), ...(sheetSession && { sheetSession }), ...(withheld && { acts: withheld }), landed };
  }, [landed, storeKey, variant, actions, childAgent, childConversation, rewind, renderRequest, disclosures, idPrefix, sessionDirectory, sessionCwd, motion, answerActions, editAbove, findMarks, presentation, promptAuthor, keepRow, sheetSession, withheld]);
  const launchSession = sessionOfStoreKey(storeKey);

  return (
    <TranscriptProvider value={context}>
      {context.actions.useRunningLaunch !== undefined && launchSession !== null && <RunningLaunch actions={context.actions} appSessionId={launchSession} store={editAbove} />}
      <WaitingViewProvider view={requests.view} settling={requests.settling}>
      {/* the history read's state, for a scene to settle on: `loading` from the read's start, not from the spinner's half second */}
      <div ref={rootRef} className={`transcript relative min-h-0 ${className ?? ''}`} data-hydration={failed !== null ? 'failed' : reading ? 'loading' : 'ready'} onWheel={moved} onTouchMove={moved} onPointerDown={pointerDown} onKeyDown={keyDown} onFocus={focused}>
        <TranscriptList id={listElementId(idPrefix)} rows={requests.rows} renderRow={renderRow} onFollowChange={followChange} handle={listRef} className="h-full" takeCarried={takeCarried} onLeave={leave} asMounted={asMounted} sizes={rowSizesOf(placeKey)} estimate={estimate} onMounted={mountedChanged} onMoved={listMoved} onReturning={setReturning} follows={history === undefined} foot={history?.foot} />
        <TranscriptMenu root={rootRef} rows={drawn} />
        {/* UX wave U3b, landing 2 (M10; card 1, A): the pane's top, over the list: the pager's line across it, and the find
            bar at its right, under that line when one shows; what it does not cover takes no press */}
        <div className="transcript-top">
        {reach !== null ? (
          // A jump to a message older than what is loaded: its pages on their way, with the reader able to give up, or
          // how it ended when it did not land (the store's `reachMessage`)
          <div role="status" data-testid="reach" data-phase={reach.phase} className="flex items-center gap-2 border-b border-border bg-bg px-4 py-1.5 text-ui-sm text-fg-muted">
            <span className="min-w-0 flex-1">{reach.phase === 'loading' ? REACH.loading(reach.progress) : reach.phase === 'missing' ? REACH.missing : REACH.failed(reach.error)}</span>
            {reach.phase === 'failed' && (
              <button type="button" onClick={() => void useTranscriptStore.getState().reachMessage(storeKey, reach.anchor)} className="shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
                {REACH.retry}
              </button>
            )}
            <button type="button" onClick={() => useTranscriptStore.getState().stopReach(storeKey)} className="shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
              {reach.phase === 'loading' ? REACH.stop : REACH.dismiss}
            </button>
          </div>
        ) : pages.state.olderFailed !== null && pages.state.unread !== true /* RW5: the line above the first row says it */ && (
          // An older page that did not load: asked again here, since a pane too short to scroll has no other way to ask
          // (lane A's bar, RemoteTranscriptSlot.tsx)
          <div role="status" data-testid="older-failed" className="flex items-center gap-2 border-b border-border bg-bg px-4 py-1.5 text-ui-sm text-fg-muted">
            <span className="min-w-0 flex-1">{OLDER.failed(pages.state.olderFailed)}</span>
            <button type="button" onClick={pages.retry} className="shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
              {OLDER.retry}
            </button>
          </div>
        )}
        {find.bar}
        </div>
        {waitingForHistory && (
          // the word cut (T111): the quiet spinner, from half a second of the read on, its name the wait's words
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <QuietSpinner label={HYDRATION.loading} />
          </div>
        )}
        {failed !== null && (
          // ticket 815: why it failed is the words' tip, which the keyboard reaches, and stands after them where nothing points
          <div className="transcript-failed" role="alert">
            <Tip content={failed} description={failed}>
              <span tabIndex={0} className="rounded-sm outline-accent focus-visible:outline-2">
                {HYDRATION.failed}
              </span>
            </Tip>
            <TouchFact>{failed}</TouchFact>
            <button type="button" className="transcript-button" onClick={() => void useTranscriptStore.getState().retry(storeKey)}>
              {HYDRATION.retry}
            </button>
          </div>
        )}
        {!following && history === undefined && (
          // W2 (B3): Codex's round scroll-to-bottom button, right of the column; its dots while the turn works
          <NamedGlyph label="Jump to latest" className="transcript-jump" onClick={() => listRef.current?.scrollToEnd()}>
            {working ? (
              <span className="transcript-working-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            ) : (
              <Mark className="size-4">
                <path d="M10 3v13.4M3.9 10.3l6.1 6.2 6.1-6.2" strokeWidth="2" />
              </Mark>
            )}
          </NamedGlyph>
        )}
      </div>
      </WaitingViewProvider>
    </TranscriptProvider>
  );
}

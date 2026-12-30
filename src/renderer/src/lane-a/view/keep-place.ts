// The reader's place through an older page. MAWS's list keeps the reader where they were across a change at its top
// edge by the row under the reader's offset (TanStack's `anchorTo: 'end'`, keyed by row id). An older page rebuilds the
// transcript, and the rows at the top of what was held — the oldest turn's time and divider rows, keyed by its turn —
// change id once the page holds the turn's prompt (`turn:e<event>` becomes `turn:<uuid>`): the row under a reader at
// the top is exactly the one whose key goes, the list finds no anchor, and the reader is thrown to the top of the page.
// So the pane keeps its own anchor: the first row that begins in view and whose id outlives a rebuild, and how far below the viewport's
// top it sat, read when the page is answered. The page's rows are the first rows drawn after the answer (rows that land
// while it is out are live ones, beneath the reader, and settle nothing here); when they are, the scroller moves by
// however far that row moved (nothing, when the list's anchor held), and is held there frame by frame while the list
// measures the page's rows at their sizes, each of which, above the reader, moves them again. A row the list has not
// rendered (a page longer than its overscan) is jumped to by index first, then held the same way: its index among the
// rows the list draws (`indexOf`), which in the report are not the held rows (a closed working record stands for the
// rows it folds). A reader's own move, or a jump the list's handle was asked for, ends the hold.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { Row } from '../../transcript/model/rows';
import { runHolding } from '../../transcript/model/groups';
import type { TranscriptListHandle } from '../../transcript/view/Transcript';
import { LIST_COMMANDED, watchReaderIntent } from './reader-intent';

/** Rows keyed by their turn (which a rebuild can rename), a record line of the to-human view (whose id changes as it opens or folds), drawn by the stream (which a row replaces), or a line of the list itself, which stays at its top (view/earlier.ts). */
export const VOLATILE = /^(time|divider|record-fold|desk-stream|activity):/;
/** Frames the offset must hold, after an index jump, before the place is the list's again; and the most it waits. */
const STEADY_FRAMES = 5;
const MAX_FRAMES = 120;

/**
 * `end`: where the row ended; it is kept by that where a page grew it at its start (RW10 P3, a prompt longer than an answer).
 * `above`: what stood over the list then (`TranscriptListHandle.above`): as a line there comes or goes, the row stays where it was on screen.
 */
export type Place = { id: string; offset: number; end: number; above: number; byEnd?: boolean };
type Kept = Omit<Place, 'above'>; // in the list as it stands now

// RW10 G13: the first row that begins in view. What is above it, the row across the view's top edge with it, can grow with
// a page (a text or a run that was cut) or have rows put in under it; that one is kept only where no other is in view.
function placeOf(scroller: HTMLElement, above: number): Place | null {
  const { top, bottom } = scroller.getBoundingClientRect();
  const height = bottom > top ? bottom - top : Infinity;
  let [best, across]: [Place | null, Place | null] = [null, null];
  for (const element of scroller.querySelectorAll<HTMLElement>('[data-row-id]')) {
    const id = element.getAttribute('data-row-id')!;
    if (VOLATILE.test(id)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.bottom <= top) continue; // above the viewport
    const offset = rect.top - top;
    const place = { id, offset, end: rect.bottom - top, above };
    if (offset > -1 && offset < height) best = best === null || offset < best.offset ? place : best;
    else if (offset <= -1) across = across === null || offset < across.offset ? place : across;
  }
  return best ?? across;
}

/** RW10 G13: whether the page brought the beginning of the row's own text: of an answer still being written, held from a word in it on. */
function hasGrownAtStart(id: string, before: readonly Row[], after: readonly Row[]): boolean {
  const [was, is] = [before, after].map((rows) => rows.find((row) => row.id === id)).map((row) => (row !== undefined && 'text' in row && typeof row.text === 'string' ? row.text : ''));
  return was !== '' && is!.length > was!.length && is!.indexOf(was!) > 0;
}

/** How far the kept row sits from where it was, or null while the list has not drawn it. */
function driftOf(scroller: HTMLElement, kept: Kept): number | null {
  const element = scroller.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(kept.id)}"]`);
  if (element === null) return null;
  const rect = element.getBoundingClientRect();
  return (kept.byEnd === true ? rect.bottom - kept.end : rect.top - kept.offset) - scroller.getBoundingClientRect().top;
}

const aboveOf = (list: RefObject<TranscriptListHandle | null>): number => list.current?.above?.() ?? 0;

/** The place as it is in a list with `above` over it. */
const under = ({ above: then, ...place }: Place, above: number): Kept => ({ ...place, offset: place.offset + then - above, end: place.end + then - above });

/** Moves the scroller back by the kept row's drift; whether the row was drawn to move by. */
function settle(scroller: HTMLElement, kept: Kept): boolean {
  const drift = driftOf(scroller, kept);
  if (drift === null) return false;
  if (drift !== 0) scroller.scrollBy({ top: drift, behavior: 'instant' });
  return true;
}

/**
 * `rows` are the held rows, whose change says a page's rows are in; `indexOf` is a row's index in what the list draws
 * now (-1 when it draws none by that id). `revision` changes with each page that goes to the store, whoever asked for it.
 */
export function useKeepPlaceThroughOlderRows(list: RefObject<TranscriptListHandle | null>, rows: readonly Row[], loadingOlder: boolean, indexOf: (id: string) => number, grewAtStart = false, revision = 0): void {
  const place = useRef<Place | null>(null);
  const asked = useRef(false); // an older page is on its way
  const landed = useRef(false); // it was answered; its rows are the next drawn
  const taken = useRef(revision); // RW10 G13: of the last page: a list beside the transcript asks for pages too, and says nothing of it here
  const correcting = useRef<number | null>(null); // the frame request of an offset being held after a page
  const drawn = useRef(rows); // the rows the last layout below handled: the ones the list draws now

  // The reader's place as of their last scroll (rows drawn beneath it, the stream included, do not move it).
  useEffect(() => {
    const scroller = list.current?.scrollElement;
    if (!scroller) return;
    // A reader who wheels, touches, presses on the list or its scrollbar, or pages with the keys takes their place back
    // (`reader-intent.ts`): a correction still running stops, and their scroll is their place. The list's own scrolling
    // (its jump, its realignments while it measures) is none of that, so it never stops one.
    const yieldToReader = () => {
      if (correcting.current === null) return;
      cancelAnimationFrame(correcting.current);
      correcting.current = null;
    };
    const stopWatching = watchReaderIntent(scroller, yieldToReader); // ahead of `scrolled`: a reader's scroll stops the hold first
    // and so does a jump the list was asked for (find's, a prompt's): where it took the reader is their place
    const commanded = () => {
      yieldToReader();
      place.current = null; // of a page that lands with it, too: read again at the scroll, or the answer, that follows
    };
    scroller.addEventListener(LIST_COMMANDED, commanded);
    const scrolled = () => {
      if (correcting.current === null) place.current = placeOf(scroller, aboveOf(list));
    };
    scrolled();
    scroller.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      stopWatching();
      scroller.removeEventListener(LIST_COMMANDED, commanded);
      scroller.removeEventListener('scroll', scrolled);
      yieldToReader();
    };
  }, [list]);

  // Before the rows' layout effect below, so a render that brings both the answer and its rows restores at once. The
  // place is armed at the answer, from what is drawn then: since the reader's last scroll a row above them may have
  // been measured at its size rather than its guess (MAWS's list guesses a turn's time row at 56 px), which moves no
  // scroll position and so leaves no scroll event to read it by. The page's own rows are not drawn yet when the answer
  // comes alone (the rebuilt source installs later); when they come in the same render, the place stays as it was.
  useLayoutEffect(() => {
    const came = taken.current !== revision;
    taken.current = revision;
    if (loadingOlder) {
      asked.current = true;
      return;
    }
    if (!asked.current && !came) return;
    asked.current = false;
    landed.current = true;
    const scroller = list.current?.scrollElement;
    if (scroller && correcting.current === null && rows === drawn.current) place.current = placeOf(scroller, aboveOf(list)) ?? place.current;
  }, [list, loadingOlder, rows, revision]);

  // After the list's own layout for the new rows (a child's layout effects run first).
  useLayoutEffect(() => {
    const handle = list.current;
    const scroller = handle?.scrollElement;
    if (!handle || !scroller) return;
    let kept = place.current === null ? null : { ...place.current, byEnd: grewAtStart || (landed.current && hasGrownAtStart(place.current.id, drawn.current, rows)) };
    if (landed.current && kept !== null && indexOf(kept.id) < 0) { // RW10 G13: a run the page lengthened at its start is another row, and ends where it did
      const run = runHolding(rows, kept.id);
      if (run !== null) kept = { ...kept, id: run.id, byEnd: true };
    }
    if (landed.current) {
      // These are the page's rows. A reader the list holds at the end, or one with no row in view, is the list's.
      landed.current = false;
      const index = kept === null || handle.following || handle.returning === true ? -1 : indexOf(kept.id);
      if (kept !== null && index >= 0) {
        // Drawn or not, the page's rows go on being measured over the next frames (the list draws them at its guesses,
        // then at their size), each measurement above the reader moving them: the place is held until it holds.
        const { putBack } = handle;
        const now = under(kept, aboveOf(list));
        if (!settle(scroller, now) && putBack === undefined) handle.scrollToIndex(index, 'start');
        holdPlace(scroller, kept);
        // RW10 G13: and before anything of it is seen: this commit placed the rows it brought by their guesses
        const held = correcting.current;
        if (putBack !== undefined) queueMicrotask(() => correcting.current === held && putBack(now.id, now.byEnd === true ? now.end : now.offset, now.byEnd === true ? 'bottom' : 'top'));
        drawn.current = rows;
        return;
      }
    }
    if (correcting.current === null) place.current = placeOf(scroller, aboveOf(list));
    drawn.current = rows;

    // The list draws the page over the next frames (measuring rows it had guessed, and scrolling again while a jump's
    // target moves): the offset is moved back each frame until it holds.
    function holdPlace(scroller: HTMLElement, kept: Place): void {
      if (correcting.current !== null) cancelAnimationFrame(correcting.current);
      let frames = 0;
      let steady = 0;
      const frame = () => {
        frames += 1;
        const drift = driftOf(scroller, under(kept, aboveOf(list)));
        if (drift !== null && Math.abs(drift) < 1) steady += 1;
        else {
          steady = 0;
          if (drift !== null) scroller.scrollBy({ top: drift, behavior: 'instant' });
        }
        if (steady >= STEADY_FRAMES || frames >= MAX_FRAMES) {
          correcting.current = null;
          place.current = placeOf(scroller, aboveOf(list));
        } else correcting.current = requestAnimationFrame(frame);
      };
      settle(scroller, under(kept, aboveOf(list))); // drawn at once when the list renders it in the jump's own pass
      correcting.current = requestAnimationFrame(frame);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `indexOf` is read when the rows change, as the list draws them then
  }, [list, rows]);
}

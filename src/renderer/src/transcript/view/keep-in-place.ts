// A row that stays where it is on screen while rows above it open or close (board ticket 789: a turn's line ends its
// turn, so a click on it opens or folds the work above it, and the line must not move away from the pointer). For the
// given time after the click, each frame scrolls the list by however far the row has moved since the click, whatever
// moved it (the fold's motion, the list's measurements, its own anchoring). While the row is not mounted (the work that
// opened pushed it out of the list's window), the list's own offset for the row places it, and the next frame, with the
// row mounted again, refines that. It returns its stop: the list calls it at the reader's own scroll input on the
// transcript (from then on the place is theirs, Transcript.tsx) and before it moves on purpose (a jump to the end or to
// a row).

export interface Anchored {
  element: () => HTMLElement | null; // the row's element, while the list mounts it
  start?: () => number | null; // the row's offset in the list's content, read where no element is mounted
  scrollTo?: (offset: number) => void; // how the list scrolls; the scroller's scrollTop by default
  frame?: (step: () => void) => unknown;
  // UX wave U3b, landing 2 (Mac shake-out 1): where to keep the row, in px under the scroller's top (a jump's landing),
  // instead of where it stands now; kept within what the list can scroll, so a row the list's end holds lower stays
  place?: number;
  carried?: boolean; // a saved position in a row that can rewrap, not a jump to a fixed point on screen
  above?: () => number; // what stands above the scroller now (`aboveIn`): as that comes or goes the row stays where it was on screen
  yielded?: () => boolean; // another owner has the scroll (the reader's drag of the scroll bar): it ends at that frame
}

// A negative gap puts the reader partway into a row. A wider pane can wrap the row so much
// shorter that the old position is past its end. Show the row from its start then, not the next one.
// Until the row mounts, its start is also the one place we know will bring it in to measure.
export function visibleGap(gap: number, height: number): number {
  return -gap >= height ? 0 : gap;
}

/** What stands above a scroller in its pane, in px: the lines that say something of its session come and go there. */
export function aboveIn(scroller: HTMLElement): number {
  const pane = scroller.closest('[data-pane-top]');
  return pane === null ? 0 : scroller.getBoundingClientRect().top - pane.getBoundingClientRect().top;
}

export function keepInPlace(scroller: HTMLElement, ms: number, { element, start = () => null, scrollTo = (offset) => { scroller.scrollTop = offset; }, frame = (step) => requestAnimationFrame(step), place, carried = false, above = () => 0, yielded = () => false }: Anchored): () => void {
  const offsetOf = (row: HTMLElement) => row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const mounted = element();
  const first = start();
  const began = above();
  const gone = () => above() - began;
  const target = (gap: number, row?: HTMLElement) => {
    const adjusted = gap - gone();
    return carried ? visibleGap(adjusted, row?.offsetHeight ?? 0) : adjusted;
  };
  let rendered = place ?? (mounted === null ? null : offsetOf(mounted)); // the row's place on screen, as the reader saw it
  const placed = place ?? (first === null ? null : first - scroller.scrollTop); // the same place, in the list's offsets
  // a given place is kept within the list's range: a write the browser would clamp to where the list already is is none
  const to = (offset: number) => {
    if (place === undefined) return scrollTo(offset);
    const within = Math.max(0, Math.min(offset, scroller.scrollHeight - scroller.clientHeight));
    if (Math.abs(within - scroller.scrollTop) >= 0.5) scrollTo(within);
  };
  if (rendered === null && placed === null) return () => undefined;
  const until = performance.now() + ms;
  let done = false;
  const stop = () => { done = true; };
  const step = () => {
    // past its time, or once another owner has the scroll, a frame reads and writes nothing (a frame delayed in a hidden
    // window would put back a place the reader has long left)
    if (done || performance.now() >= until || yielded()) return stop();
    const row = element();
    if (row !== null && rendered !== null) {
      const moved = offsetOf(row) - target(rendered, row);
      if (moved !== 0) to(scroller.scrollTop + moved);
    } else if (row !== null) {
      rendered = offsetOf(row) + gone(); // mounted again after the list placed it: kept from here
    } else {
      const at = placed === null ? null : start();
      if (at === null || placed === null) return stop(); // gone from the list
      const offset = at - target(placed);
      if (offset !== scroller.scrollTop) to(offset);
    }
    frame(step);
  };
  frame(step);
  return stop;
}

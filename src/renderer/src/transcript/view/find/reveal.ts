// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 28 and its R8
// note, Interfaces §K's `revealMatch`): the current match brought into view through everything that clips it, from the
// match outward. A fold that cuts it (the match outside its box, or a label cut sideways by its ellipsis, under which a
// match's box can lie inside the label's) is opened through the disclosure it names (`data-find-clip`), and the pass
// starts again in the next frame, once the fold has drawn what it held; a nested scroller is scrolled so that the match is
// centred on each axis it lies outside on; then the list places it in its band. A range the browser has not rendered
// (a code block under `content-visibility: auto`) has no rectangle: its nearest drawn ancestor is brought into the band,
// and it is read again a frame later. The match's range is resolved again at each pass, since a drawing can be replaced
// between frames (a code block's highlighted body takes its plain one's place). Three passes at most, and none after the
// reveal went stale (a keystroke, a step or the bar's close moved find on): it then scrolls nothing more. A fold the
// reveal opened grows over its opening motion, and the list below it cannot scroll past its end meanwhile: once the fold
// has opened (`settle`), the match is placed once more, unless the reader moved the list meanwhile or a command of its
// handle did (a prompt jump): their place is then theirs. A collapsed preview whose last lines fade out shows a match under
// its fade almost not at all: the faded band counts as outside the fold's box, so the fold opens. Once placed, the match
// is watched frame by frame and placed again while it moves, since content above it can still change size (a code block
// laid out at its 200 px placeholder shrinks when it first paints, and the list does not correct a row that spans its
// top edge); the reveal is done when the match holds still for three frames in a row, or after twelve frames.
//
// The geometry is an argument: the app gives the DOM's, the tests a fake (the unit environment has no layout).
import type { Disclosures } from '../context';
import { LIST_COMMANDED, watchReaderIntent } from '../../../lane-a/view/reader-intent';
import { FIND_CLIP } from './scope';

export interface Box { top: number; bottom: number; left: number; right: number }

export interface RevealGeometry {
  /** The range's rectangle in viewport coordinates; null where it has none (a block the browser has not rendered). */
  rect(range: Range): Box | null;
  /** An element's border box; null where it draws none. */
  box(element: Element): Box | null;
  /** What an element that scrolls shows of its content (its client box) and the axes it scrolls on; null for one that
   *  scrolls on neither. */
  scroller(element: Element): { view: Box; x: boolean; y: boolean } | null;
  /** Whether an element cuts what it draws sideways (a label's ellipsis). */
  truncated(element: Element): boolean;
  /** The share of an element's box, at its bottom, that its fade hides (`--find-fade` beside a preview's mask), 0 for
   *  one that does not fade. */
  faded(element: Element): number;
  /** Moves an element's scroll offset on an axis by that many pixels. */
  scrollBy(element: Element, axis: 'x' | 'y', px: number): void;
}

export interface RevealDeps {
  /** The list's step: its scroller, where the walk ends, and its `reveal` (Interfaces §G), told what still covers the
   *  match in the band (a code block's sticky copy control) so it moves the match clear of it. */
  list: { readonly scrollElement: HTMLElement | null; reveal(rect: { top: number; bottom: number }, avoid?: { top: number; bottom: number }): void };
  /** Whether a fold is open, and its opening (find's `open`, so the match holds what it opened). */
  disclosures: Pick<Disclosures, 'isOpen' | 'open'>;
  frame(): Promise<void>;
  /** Resolves once a fold opened now has finished opening (its motion, `OPEN_MOTION`): true when the reader or a command
   *  of the list's handle moved the list meanwhile (`settleWatching`). */
  settle(): Promise<boolean>;
  /** Find moved on since this reveal began: it does nothing more. */
  stale(): boolean;
  geometry?: RevealGeometry;
}

const PASSES = 3;
const SLACK = 1; // a pixel of rounding between a range's rectangle and its holder's box

const centre = (low: number, high: number) => (low + high) / 2;
const within = (low: number, high: number, from: number, to: number) => low >= from - SLACK && high <= to + SLACK;
const inside = (rect: Box, box: Box | null) => box !== null && within(rect.top, rect.bottom, box.top, box.bottom) && within(rect.left, rect.right, box.left, box.right);
// What a fold shows legibly of its box: all of it but the band its fade hides at its bottom
const legible = (box: Box | null, fade: number): Box | null => (box === null || fade <= 0 ? box : { ...box, bottom: box.bottom - fade * (box.bottom - box.top) });
const across = (a: Box, b: Box) => a.left < b.right && a.right > b.left; // overlapping sideways
const overlaps = (a: Box, b: Box) => across(a, b) && a.top < b.bottom && a.bottom > b.top;

// From the range's start up to the list's scroller, innermost first
function* ancestors(range: Range, end: Element | null): Generator<Element> {
  const start = range.startContainer;
  for (let element = start instanceof Element ? start : start.parentElement; element !== null && element !== end; element = element.parentElement) yield element;
}

// R8: a code block's copy control stays at its frame's top right, sticky over a later line while the block is scrolled
// past; its box covers what lies under it, so it is an inset of the block's own viewport and of the list's band there
function coverOf(range: Range, end: Element | null, geometry: RevealGeometry): Box | null {
  for (const element of ancestors(range, end)) {
    if (element.getAttribute('data-streamdown') !== 'code-block') continue;
    const control = element.querySelector('[data-streamdown="code-block-actions"]');
    return control === null ? null : geometry.box(control);
  }
  return null;
}

// One pass, from the match outward: 'opened' when a fold was opened, 'again' when the range has no rectangle yet
function pass(range: Range, deps: RevealDeps, geometry: RevealGeometry): 'done' | 'opened' | 'again' {
  const end = deps.list.scrollElement;
  let rect = geometry.rect(range);
  const cover = coverOf(range, end, geometry);
  for (const element of ancestors(range, end)) {
    const clip = element.getAttribute(FIND_CLIP);
    if (clip !== null) {
      // a fold already open is drawing what it held (its opening may still be under way): the range is where it will be
      if (!deps.disclosures.isOpen(clip) && (rect === null || !inside(rect, legible(geometry.box(element), geometry.faded(element))) || geometry.truncated(element))) {
        deps.disclosures.open(clip);
        return 'opened';
      }
      continue;
    }
    if (rect === null) continue;
    const scroller = geometry.scroller(element);
    if (scroller === null) continue;
    let { view } = scroller;
    if (cover !== null && across(cover, rect) && cover.bottom > view.top && cover.top < view.bottom) view = { ...view, top: Math.max(view.top, cover.bottom) };
    let moved = false;
    if (scroller.y && !within(rect.top, rect.bottom, view.top, view.bottom)) {
      geometry.scrollBy(element, 'y', centre(rect.top, rect.bottom) - centre(view.top, view.bottom));
      moved = true;
    }
    if (scroller.x && !within(rect.left, rect.right, view.left, view.right)) {
      geometry.scrollBy(element, 'x', centre(rect.left, rect.right) - centre(view.left, view.right));
      moved = true;
    }
    if (moved) rect = geometry.rect(range);
  }
  if (rect === null) {
    for (const element of ancestors(range, end)) {
      const box = geometry.box(element);
      if (box === null) continue;
      deps.list.reveal(box);
      break;
    }
    return 'again';
  }
  // a match the sticky control still covers: the list keeps it clear of the control
  if (cover !== null && overlaps(rect, cover)) deps.list.reveal(rect, { top: cover.top, bottom: cover.bottom });
  else deps.list.reveal(rect);
  return 'done';
}

/** How a reveal ended: how many times it asked the list to place something (`list.reveal`, the first time included),
 *  and whether the match held still at the end (false when it was still moving at the frame cap, or never
 *  had a rectangle). */
export interface Revealed { placements: number; steady: boolean }

const close = (a: Box | null, b: Box | null) => a !== null && b !== null && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.bottom - b.bottom) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.right - b.right) < 0.5;

/** Brings the match into view through everything that clips it (decision 28), its range read again from `resolve` at
 *  each pass (null while it cannot be). Once it is inside every clipping ancestor and the list's band (placed once more
 *  after a fold it opened has finished opening), it watches the match frame by frame, placing it again while it moves,
 *  and resolves once its rectangle has stayed the same for `STILL_FRAMES` frames in a row, or after `STEADY_FRAMES`
 *  frames. Content above the
 *  match can still change size after it is placed (a code block laid out at its 200 px placeholder shrinks when it first
 *  paints), and when that content is in a row that spans the list's top edge the list does not correct for it.
 *  If the match moves under a closed fold while it is watched, the fold is opened and waited for, and the match placed,
 *  before it can count as still. Resolves to null, with nothing more placed, as soon as the reveal went stale, the reader
 *  moved the list, or another command of the list moved it (anything but the reveal's own placements, such as Jump to
 *  latest): the list's place is then theirs. */
export async function revealMatch(resolve: () => Range | null, deps: RevealDeps): Promise<Revealed | null> {
  const geometry = deps.geometry ?? DOM_GEOMETRY;
  let placements = 0;
  let placing = false; // true while the reveal's own `list.reveal` runs: the list command it raises is the reveal's
  const counted: RevealDeps = {
    ...deps,
    list: {
      get scrollElement() {
        return deps.list.scrollElement;
      },
      reveal: (rect, avoid) => {
        placements += 1;
        placing = true;
        try {
          deps.list.reveal(rect, avoid);
        } finally {
          placing = false;
        }
      },
    },
  };
  let opened = false;
  let placed: Range | null = null;
  for (let at = 0; at < PASSES && placed === null; at += 1) {
    if (deps.stale()) return null;
    const range = resolve();
    const result = range === null ? 'again' : pass(range, counted, geometry);
    if (result === 'done') placed = range;
    else {
      if (result === 'opened') opened = true;
      await deps.frame();
    }
  }
  if (placed === null) return deps.stale() ? null : { placements, steady: false };
  if (opened) {
    if (await deps.settle()) return null; // the list was moved while the fold opened: it stays where it was put
    if (deps.stale()) return null;
    const settled = resolve();
    if (settled !== null) pass(settled, counted, geometry);
  }
  return steady(resolve, counted, geometry, () => placements, () => placing);
}

/** Frames a placed match is watched for, at most, before the reveal says it is done though it still moves. */
export const STEADY_FRAMES = 12;
/** Frames in a row the match must stay where it is before the reveal says it is done. Code blocks use
 *  `content-visibility: auto` with a 200 px placeholder height, and after a scroll the browser keeps that placeholder for
 *  two more frames before it gives each block its real height (checked in Chromium: a placed target holds still for two
 *  frames, then jumps, at the same scroll offset). One still frame is not enough to know the content above has settled. */
export const STILL_FRAMES = 3;

// The match watched until it holds still for `STILL_FRAMES` frames in a row, placed again each frame it moved. The watch ends, with nothing
// more placed, when the reader moves the list, or when any command of the list's handle that is not the reveal's own
// placement moves it (Jump to latest is a button outside the scroller: its command is the only sign of it). A move that
// puts the match under a closed fold opens the fold, waits for it to finish opening as the first placement does, and
// places the match; only a frame after that can say it holds still.
async function steady(resolve: () => Range | null, deps: RevealDeps, geometry: RevealGeometry, placements: () => number, placing: () => boolean): Promise<Revealed | null> {
  let moved = false;
  const heard = () => void (moved = true);
  const commanded = () => {
    if (!placing()) moved = true;
  };
  const scroller = deps.list.scrollElement;
  const stop = scroller === null ? () => {} : watchReaderIntent(scroller, heard);
  scroller?.addEventListener(LIST_COMMANDED, commanded);
  const rectOf = (range: Range | null) => (range === null ? null : geometry.rect(range));
  try {
    let last = rectOf(resolve());
    let still = 0; // frames in a row the match has stayed where it is
    for (let frame = 0; frame < STEADY_FRAMES; frame += 1) {
      await deps.frame();
      if (moved || deps.stale()) return null;
      let range = resolve();
      if (close(rectOf(range), last)) {
        still += 1;
        if (still >= STILL_FRAMES) return { placements: placements(), steady: true };
        continue;
      }
      still = 0;
      if (range === null) {
        last = null;
        continue;
      }
      let result = pass(range, deps, geometry);
      if (result === 'opened') {
        if (await deps.settle()) return null; // the reader or a command moved the list while the fold opened
        if (moved || deps.stale()) return null;
        range = resolve();
        result = range === null ? 'again' : pass(range, deps, geometry);
      }
      // only a match placed whole can be held still; one still under a fold or with no rectangle is looked at again
      last = result === 'done' ? rectOf(range) : null;
    }
    return { placements: placements(), steady: false };
  } finally {
    stop();
    scroller?.removeEventListener(LIST_COMMANDED, commanded);
  }
}

/** Raised on the list's scroller, as a `CustomEvent` whose `detail` is the `Revealed`, when a jump's reveal has finished
 *  and is still current: the match is placed, placed again after any fold it opened has finished opening, and has held
 *  still for a frame (or `steady` is false: it was still moving at the frame cap). The measured scenes end their window
 *  here (acceptance 26: a window ends at a completion the page acknowledges). It does not bubble. */
export const FIND_LANDED = 'transcript-find-landed';

/** `revealMatch`, then `FIND_LANDED` on the list's scroller, unless the reveal went stale (a keystroke, a step or a close
 *  moved find on) or the reader took the list before it finished. */
export async function revealAndTell(resolve: () => Range | null, deps: RevealDeps): Promise<void> {
  const revealed = await revealMatch(resolve, deps);
  if (revealed !== null && !deps.stale()) deps.list.scrollElement?.dispatchEvent(new CustomEvent<Revealed>(FIND_LANDED, { detail: revealed }));
}

/** Waits for `opened` (a fold's opening motion), and says whether the list was moved meanwhile by its reader (a wheel, a
 *  touch, a press, a key that pages) or by a command of its handle (a prompt jump, Jump to latest). A fold that grows
 *  and the list's own scrolling are neither. */
export async function settleWatching(scroller: HTMLElement | null, opened: () => Promise<void>): Promise<boolean> {
  if (scroller === null) {
    await opened();
    return false;
  }
  let moved = false;
  const heard = () => void (moved = true);
  const stop = watchReaderIntent(scroller, heard);
  scroller.addEventListener(LIST_COMMANDED, heard);
  try {
    await opened();
  } finally {
    stop();
    scroller.removeEventListener(LIST_COMMANDED, heard);
  }
  return moved;
}

// The DOM's geometry: a box with no size is one the browser does not draw
const drawn = (rect: DOMRect): Box | null => (rect.width === 0 && rect.height === 0 ? null : rect);
const SCROLLS = new Set(['auto', 'scroll']);
export const DOM_GEOMETRY: RevealGeometry = {
  rect: (range) => (range.getClientRects().length === 0 ? null : drawn(range.getBoundingClientRect())),
  box: (element) => drawn(element.getBoundingClientRect()),
  scroller(element) {
    const style = getComputedStyle(element);
    const x = SCROLLS.has(style.overflowX) && element.scrollWidth > element.clientWidth;
    const y = SCROLLS.has(style.overflowY) && element.scrollHeight > element.clientHeight;
    if (!x && !y) return null;
    const rect = element.getBoundingClientRect();
    const left = rect.left + element.clientLeft;
    const top = rect.top + element.clientTop;
    return { view: { top, left, bottom: top + element.clientHeight, right: left + element.clientWidth }, x, y };
  },
  truncated: (element) => element.scrollWidth > element.clientWidth + SLACK,
  faded: (element) => Number.parseFloat(getComputedStyle(element).getPropertyValue('--find-fade')) || 0,
  scrollBy(element, axis, px) {
    if (axis === 'y') element.scrollTop += px;
    else element.scrollLeft += px;
  },
};

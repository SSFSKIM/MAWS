// P2-F W-V (L95, §2 item 6): the sizing of an image or a video in its viewer. Fit, the default, draws the media at its
// largest size inside the pane with its aspect kept, so a small image grows and a large one shrinks; a zoom is a scale
// against the media's natural size (1 is actual size), stepped through a fixed ladder from wherever the view stands.
export interface Size {
  width: number;
  height: number;
}

export type Zoom = 'fit' | number;

export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16] as const;

// A fit that lands within rounding of a rung is on it, so a step from it moves to the next rung, never to itself.
const EPSILON = 1e-3;

export const fitScale = (media: Size, box: Size): number => Math.min(box.width / media.width, box.height / media.height);

export const scaleOf = (zoom: Zoom, media: Size, box: Size): number => (zoom === 'fit' ? fitScale(media, box) : zoom);

export const zoomedIn = (scale: number): number => ZOOM_STEPS.find((step) => step > scale + EPSILON) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];

export const zoomedOut = (scale: number): number => ZOOM_STEPS.findLast((step) => step < scale - EPSILON) ?? ZOOM_STEPS[0];

// Whole pixels, rounded down, so a fit never overflows the pane by a fraction and draws a scrollbar; never under 1 px,
// so thin media (a 2000 × 1 strip at fit) stays drawn rather than collapsing to nothing.
const pixels = (length: number): number => Math.max(1, Math.floor(length));
export const drawnSize = (media: Size, scale: number): Size => ({ width: pixels(media.width * scale), height: pixels(media.height * scale) });

// The owner, 2026-12-01: a trackpad pinch zooms continuously, and so does a ⌘ or Ctrl scroll wheel; Chromium delivers a pinch
// as `wheel` events with `ctrlKey` set, each `deltaY` −100 × ln of that event's scale, so e^(−deltaY / 100) per event makes
// the picture follow the fingers one to one. A mouse wheel's notch is far larger than a pinch's event, so one event moves
// the scale by at most e^(±0.5). A gesture stops at the ladder's end it moves toward, and never moves against its own
// direction: from a fit outside the ladder (a large picture in a small pane fits under 10 %, a small one over 1600 %) a
// gesture toward the ladder moves by its own factor and one away from it leaves the scale as it is.
const PINCH_DELTA_MAX = 50; // px of one event
const LINE_PX = 16; // a delta in lines (deltaMode 1), as pixels
export function pinchedScale(scale: number, deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaY;
  const next = scale * Math.exp(-Math.max(-PINCH_DELTA_MAX, Math.min(PINCH_DELTA_MAX, px)) / 100);
  return next > scale ? Math.max(scale, Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], next)) : Math.min(scale, Math.max(ZOOM_STEPS[0], next));
}

// Along one axis, how far the stage scrolls so the point of the media that was under the pointer is under it again: `at`
// is that point as a fraction of the media's box before the zoom, `start` and `length` the box after it, all in the
// window's px. Where the stage cannot scroll that far (the media smaller than the pane, centred) the browser holds it at the
// edge, as Preview does.
export const anchorShift = (pointer: number, at: number, start: number, length: number): number => start + at * length - pointer;

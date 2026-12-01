// P2-F W-V (L95, §2 item 6): the media viewers' sizing arithmetic: fit grows or shrinks the media into the pane with its
// aspect kept, zoom steps move through a fixed ladder from wherever the view is (fit included), actual size is 1.
import { describe, expect, it } from 'vitest';
import { anchorShift, drawnSize, fitScale, pinchedScale, scaleOf, ZOOM_STEPS, zoomedIn, zoomedOut } from './zoom';

describe('media zoom', () => {
  it('fits by the tighter side: a small image grows, a large one shrinks, the aspect kept', () => {
    expect(fitScale({ width: 64, height: 64 }, { width: 600, height: 400 })).toBe(400 / 64);
    expect(fitScale({ width: 160, height: 120 }, { width: 800, height: 300 })).toBe(300 / 120);
    expect(fitScale({ width: 4000, height: 1000 }, { width: 800, height: 600 })).toBe(0.2);
  });

  it('reads the scale of fit from the pane and of a step as itself', () => {
    expect(scaleOf('fit', { width: 64, height: 64 }, { width: 640, height: 640 })).toBe(10);
    expect(scaleOf(1, { width: 64, height: 64 }, { width: 640, height: 640 })).toBe(1);
    expect(scaleOf(2, { width: 64, height: 64 }, { width: 640, height: 640 })).toBe(2);
  });

  it('steps in to the next rung above the current scale, and out to the next below', () => {
    expect(zoomedIn(1)).toBe(1.5);
    expect(zoomedOut(1)).toBe(0.75);
    expect(zoomedIn(2.4)).toBe(3); // from a fit between rungs
    expect(zoomedOut(2.4)).toBe(2);
    expect(zoomedIn(0.01)).toBe(ZOOM_STEPS[0]);
  });

  it('holds at the ladder’s ends, and a fit beyond them steps back onto it', () => {
    const top = ZOOM_STEPS.at(-1)!;
    expect(zoomedIn(top)).toBe(top);
    expect(zoomedOut(ZOOM_STEPS[0])).toBe(ZOOM_STEPS[0]);
    expect(zoomedOut(top * 3)).toBe(top);
    expect(zoomedIn(ZOOM_STEPS[0] / 4)).toBe(ZOOM_STEPS[0]);
  });

  it('treats a scale within rounding of a rung as that rung', () => {
    expect(zoomedIn(1.4999999)).toBe(2);
    expect(zoomedOut(1.5000001)).toBe(1);
  });

  it('draws the media at its natural size times the scale, in whole pixels never past the fit (no scrollbar at fit)', () => {
    expect(drawnSize({ width: 64, height: 48 }, 6.25)).toEqual({ width: 400, height: 300 });
    expect(drawnSize({ width: 333, height: 101 }, 0.5)).toEqual({ width: 166, height: 50 });
    const box = { width: 400.5, height: 300.75 };
    expect(drawnSize({ width: 64, height: 48 }, fitScale({ width: 64, height: 48 }, box))).toEqual({ width: 400, height: 300 });
  });

  it('never draws a positive side at 0 px: thin media keeps at least a pixel across', () => {
    const pane = { width: 600, height: 400 };
    expect(drawnSize({ width: 2000, height: 1 }, fitScale({ width: 2000, height: 1 }, pane))).toEqual({ width: 600, height: 1 });
    expect(drawnSize({ width: 1, height: 4000 }, fitScale({ width: 1, height: 4000 }, pane))).toEqual({ width: 1, height: 400 });
    expect(drawnSize({ width: 3, height: 3 }, ZOOM_STEPS[0])).toEqual({ width: 1, height: 1 });
  });

  // The owner, 2026-12-01: a pinch (Chromium's wheel with ctrlKey, deltaY −100 × ln of the event's scale) or a ⌘/Ctrl wheel
  it('moves the scale by e^(−deltaY / 100) per event, so a pinch’s events compound to its own factor', () => {
    expect(pinchedScale(1, -10)).toBeCloseTo(Math.exp(0.1), 10);
    expect(pinchedScale(2, 10)).toBeCloseTo(2 * Math.exp(-0.1), 10);
    let scale = 1;
    for (let event = 0; event < 20; event++) scale = pinchedScale(scale, -100 * Math.log(1.05)); // spread to 1.05× twenty times
    expect(scale).toBeCloseTo(1.05 ** 20, 8);
    expect(pinchedScale(3, 0)).toBe(3);
  });

  it('takes a delta in lines as 16 px each, and moves at most e^(±0.5) for one event (a mouse wheel’s notch)', () => {
    expect(pinchedScale(1, -1, 1)).toBeCloseTo(Math.exp(0.16), 10);
    expect(pinchedScale(1, -500)).toBeCloseTo(Math.exp(0.5), 10);
    expect(pinchedScale(1, 120)).toBeCloseTo(Math.exp(-0.5), 10);
  });

  it('holds the pinched scale within the ladder’s first and last rungs', () => {
    const [first, top] = [ZOOM_STEPS[0], ZOOM_STEPS.at(-1)!];
    expect(pinchedScale(top * 0.99, -50)).toBe(top);
    expect(pinchedScale(top, -10)).toBe(top);
    expect(pinchedScale(first * 1.01, 50)).toBe(first);
    expect(pinchedScale(first, 10)).toBe(first);
  });

  // Review finding 1: fit can stand outside the ladder (a 6000 × 4000 picture in a 480 × 320 stage fits at 8 %, a 16 × 16
  // one in it at 2000 %); a gesture from there never moves against its own direction
  it('from a fit outside the ladder, moves toward it smoothly and never away from it, nor back against the gesture', () => {
    const [first, top] = [ZOOM_STEPS[0], ZOOM_STEPS.at(-1)!];
    const small = fitScale({ width: 6000, height: 4000 }, { width: 480, height: 320 });
    expect(small).toBeCloseTo(0.08, 10);
    expect(pinchedScale(small, 10), 'a zoom-out from 8 % stays at 8 %').toBe(small);
    expect(pinchedScale(small, -10), 'a zoom-in from 8 % grows by its own factor').toBeCloseTo(small * Math.exp(0.1), 10);
    expect(pinchedScale(first * 0.99, -50), 'crossing into the ladder is not held at its end').toBeCloseTo(first * 0.99 * Math.exp(0.5), 10);
    const large = fitScale({ width: 16, height: 16 }, { width: 480, height: 320 });
    expect(large).toBe(20);
    expect(pinchedScale(large, -10), 'a zoom-in from 2000 % stays at 2000 %').toBe(large);
    expect(pinchedScale(large, 10), 'a zoom-out from 2000 % shrinks by its own factor').toBeCloseTo(20 * Math.exp(-0.1), 10);
    expect(pinchedScale(top * 1.01, 50)).toBeCloseTo(top * 1.01 * Math.exp(-0.5), 10);
  });

  it('scrolls by how far the point that was under the pointer has moved from it', () => {
    // a 400 px wide picture at x = 16, the pointer at 116: a quarter in; drawn 2× wider from the same left edge, that point is
    // at 216, so the stage scrolls 100 px and the point is at 116 again
    const at = (116 - 16) / 400;
    expect(anchorShift(116, at, 16, 800)).toBe(100);
    expect(16 - 100 + at * 800).toBe(116);
    // drawn smaller, the shift is back the other way; the same box, none
    expect(anchorShift(116, at, 16, 200)).toBe(-50);
    expect(anchorShift(116, at, 16, 400)).toBe(0);
  });
});


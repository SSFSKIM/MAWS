// P2-F W-V (L95, §2 item 6): the media viewers' sizing arithmetic at its edges: rounding onto a rung, whole pixels never
// past the fit nor under one, and a gesture from a fit outside the ladder. MediaZoom.test.tsx drives the rest.
import { describe, expect, it } from 'vitest';
import { drawnSize, fitScale, pinchedScale, ZOOM_STEPS, zoomedIn, zoomedOut } from './zoom';

describe('media zoom', () => {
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
});


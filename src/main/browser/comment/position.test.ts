// P2-E2: the pick's position in pane pixels, from the preload's rect in CSS px of the viewport and the page's zoom.
import { describe, expect, it } from 'vitest';
import { pickPosition } from './position';

const VIEWPORT = { width: 800, height: 600 };

describe('pickPosition', () => {
  it('clamps the span and the bottom to the viewport: an element wider than the page, or running off it, pins where it shows', () => {
    expect(pickPosition({ x: -200, y: 500, width: 1400, height: 300 }, VIEWPORT, 1)).toEqual({ x: 400, y: 600 });
    expect(pickPosition({ x: 700, y: -50, width: 400, height: 40 }, VIEWPORT, 1)).toEqual({ x: 750, y: 0 });
  });
});

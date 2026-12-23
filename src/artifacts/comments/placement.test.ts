// P2-E1 (M1): the comment card's anchored placement (P2-E1 document, D4's table), Claude Desktop's card adapted to a host
// box and an element rectangle: 300 px wide, 4 px under the element's bottom edge, clamped 8 px inside the right edge,
// flipped above the element near the bottom, capped at 60 % of the host, docked when the host is too small, and the
// top-right corner when there is no pin. P4-B1: moved here from the renderer's side/card/ with its module.
import { describe, expect, it } from 'vitest';
import { CARD_MIN_HEIGHT, pinOf, placeCard } from './placement';

const BOX = { width: 600, height: 800 };
const IDENTITY = { scale: 1, offset: { x: 0, y: 0 } };
const pin = (x: number, top: number, height: number) => pinOf({ x, y: top, width: 120, height }, IDENTITY);

describe('pinOf', () => {
  it('is the element’s bottom-left corner and its top edge, mapped by the frame’s scale and offset', () => {
    expect(pinOf({ x: 10, y: 20, width: 50, height: 30 }, IDENTITY)).toEqual({ x: 10, y: 50, top: 20 });
    expect(pinOf({ x: 10, y: 20, width: 50, height: 30 }, { scale: 2, offset: { x: 5, y: 7 } })).toEqual({ x: 25, y: 107, top: 47 });
  });
});

describe('placeCard', () => {
  it('opens below the element with room, 4 px under its bottom edge at its left, the top-left corner at the pin', () => {
    expect(placeCard(BOX, pin(24, 0, 90))).toEqual({ mode: 'below', left: 24, top: 94, width: 300, maxHeight: 480 });
  });

  it('opens above an element near the bottom when the room above is larger, its bottom edge 4 px over the element’s top', () => {
    // the element 600..700: 96 px below it, 596 above
    expect(placeCard(BOX, pin(24, 600, 100))).toEqual({ mode: 'above', left: 24, bottom: 204, width: 300, maxHeight: 480 });
  });

  it('stays below when neither side has the minimum height, overlapping the element so the minimum fits', () => {
    // a 200 px host, an element 100..110: 86 below, 96 above (under 120 each)
    expect(placeCard({ width: 600, height: 200 }, pin(0, 100, 10))).toEqual({ mode: 'below', left: 0, top: 200 - CARD_MIN_HEIGHT, width: 300, maxHeight: CARD_MIN_HEIGHT });
  });

  it('clamps the left edge so the card’s right edge stays 8 px inside the host, and never past the left edge', () => {
    expect(placeCard(BOX, pin(500, 0, 10))).toMatchObject({ left: 600 - 300 - 8 });
    expect(placeCard(BOX, pinOf({ x: -40, y: 0, width: 10, height: 10 }, IDENTITY))).toMatchObject({ left: 0 });
  });

  it('narrows to the host less 16 px, and docks at the bottom under 200 px wide or 160 px high', () => {
    expect(placeCard({ width: 260, height: 800 }, pin(0, 0, 10))).toMatchObject({ mode: 'below', width: 244, left: 0 });
    expect(placeCard({ width: 210, height: 800 }, pin(0, 0, 10))).toEqual({ mode: 'docked', width: 194, maxHeight: 320 });
    expect(placeCard({ width: 600, height: 150 }, pin(0, 0, 10))).toEqual({ mode: 'docked', width: 584, maxHeight: 134 });
    expect(placeCard({ width: 210, height: 800 }, null)).toMatchObject({ mode: 'docked' });
  });

  it('with no pin, or a pin with a non-finite value, takes the host’s top-right corner', () => {
    expect(placeCard(BOX, null)).toEqual({ mode: 'below', left: 600 - 300 - 8, top: 8, width: 300, maxHeight: 480 });
    expect(placeCard(BOX, { x: Number.NaN, y: 10, top: 0 })).toEqual(placeCard(BOX, null));
    expect(placeCard(BOX, { x: 0, y: Number.POSITIVE_INFINITY, top: 0 })).toEqual(placeCard(BOX, null));
  });
});

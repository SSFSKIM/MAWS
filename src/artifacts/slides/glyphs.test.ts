// P3-C M4 (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, D8 "Canvas"): the geometry the canvas draws the
// dialect's own elements with: the x-icon glyphs, x-connector routes and heads, borders and shadows.
import { describe, expect, it } from 'vitest';
import { connectorRoute, dropShadows, headPolygon, ICON_GLYPHS, splitBorder } from './glyphs';
import { ICON_NAMES } from './parse';

describe('x-icon glyphs', () => {
  it('draws every one of the dialect’s thirty names, and nothing else', () => {
    expect(Object.keys(ICON_GLYPHS).sort()).toEqual([...ICON_NAMES].sort());
    for (const d of Object.values(ICON_GLYPHS)) expect(d).toMatch(/^M /);
  });
});

describe('x-connector routes and heads', () => {
  it('routes straight, across then down, down then across, and elbow at the longer run’s midpoint', () => {
    expect(connectorRoute('straight', 0, 0, 100, 50)).toEqual([[0, 0], [100, 50]]);
    expect(connectorRoute('hv', 0, 0, 100, 50)).toEqual([[0, 0], [100, 0], [100, 50]]);
    expect(connectorRoute('vh', 0, 0, 100, 50)).toEqual([[0, 0], [0, 50], [100, 50]]);
    expect(connectorRoute('elbow', 0, 0, 100, 50)).toEqual([[0, 0], [50, 0], [50, 50], [100, 50]]);
    expect(connectorRoute('elbow', 0, 0, 40, 200)).toEqual([[0, 0], [0, 100], [40, 100], [40, 200]]);
  });

  // fix wave 1, finding 6: a width token was read as a colour; slots come from a token's fallback, else its position
  it('places a width token by its fallback, and one with no fallback by its place before the style word', () => {
    expect(splitBorder('var(--ds-line, 4px) solid #000000')).toEqual({ width: 'var(--ds-line, 4px)', style: 'solid', color: '#000000' });
    expect(splitBorder('var(--ds-line) dashed var(--ds-ink)')).toEqual({ width: 'var(--ds-line)', style: 'dashed', color: 'var(--ds-ink)' });
    expect(splitBorder('solid var(--ds-ink, #2b7a78)')).toEqual({ width: null, style: 'solid', color: 'var(--ds-ink, #2b7a78)' });
  });

  // fix wave 1, finding 5: an aligned hv or vh route has a zero-length leg; the head points along the last real leg
  it('drops repeated points from a route, so every leg has a length and the heads a direction', () => {
    expect(connectorRoute('hv', 0, 50, 100, 50)).toEqual([[0, 50], [100, 50]]);
    expect(connectorRoute('vh', 0, 0, 0, 80)).toEqual([[0, 0], [0, 80]]);
    expect(connectorRoute('elbow', 0, 0, 100, 0)).toEqual([[0, 0], [50, 0], [100, 0]]); // collinear legs keep their direction
    const route = connectorRoute('hv', 0, 50, 100, 50);
    const head = headPolygon(route[route.length - 2]!, route[route.length - 1]!, 2);
    expect(head.map(([x, y]) => [Math.round(x), Math.round(y)])).toEqual([[100, 50], [92, 54], [92, 46]]);
  });
});

describe('shadows on an outline (M5)', () => {
  it('reads a box-shadow list as drop-shadow filters: outer shadows only, spread dropped', () => {
    expect(dropShadows('4px 6px 12px #00000040')).toBe('drop-shadow(4px 6px 12px #00000040)');
    expect(dropShadows('0px 2px 4px 2px rgba(0, 0, 0, 0.2), inset 0px 0px 4px #ffffff')).toBe('drop-shadow(0px 2px 4px rgba(0, 0, 0, 0.2))');
    expect(dropShadows('#000000 1px 1px')).toBe('drop-shadow(1px 1px 0px #000000)');
    expect(dropShadows('2px 2px var(--ds-color-text, #1a1a1a)')).toBe('drop-shadow(2px 2px 0px var(--ds-color-text, #1a1a1a))');
    expect(dropShadows('inset 0px 0px 4px #ffffff')).toBeNull();
    expect(dropShadows('none')).toBeNull();
  });
});

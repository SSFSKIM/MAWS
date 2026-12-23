// P3-C M5 (docs/doperpowers/plans/2026-10-12-p3-c-presentations.md, D8 "Transform layer"): the transform layer's math,
// portable and DOM-free: resizing from each handle (rotated, aspect-locked, from the centre), snapping to siblings and
// equal gaps, right/bottom pins converted on a first drag, transforms composed with a rotation, flow insertion.
import { describe, expect, it } from 'vitest';
import {
  apply,
  invert,
  placement,
  corners,
  flowSlot,
  pinToLeftTop,
  resizeBox,
  slideLines,
  snapMove,
  snapResize,
  withRotation,
  type Box,
} from './geometry';
import { loadSlide } from './parse';

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

describe('resizing', () => {
  const start = box(100, 100, 200, 100);

  it('moves the dragged edges and keeps the opposite ones', () => {
    expect(resizeBox(start, 'se', { x: 50, y: 20 }, {})).toEqual(box(100, 100, 250, 120));
    expect(resizeBox(start, 'nw', { x: 50, y: 20 }, {})).toEqual(box(150, 120, 150, 80));
    expect(resizeBox(start, 'e', { x: 50, y: 999 }, {})).toEqual(box(100, 100, 250, 100));
    expect(resizeBox(start, 'n', { x: 999, y: -30 }, {})).toEqual(box(100, 70, 200, 130));
  });

  it('Alt resizes from the centre', () => {
    expect(resizeBox(start, 'se', { x: 10, y: 10 }, { fromCentre: true })).toEqual(box(90, 90, 220, 120));
  });

  it('never goes below the minimum size, the opposite edge staying put', () => {
    const r = resizeBox(start, 'e', { x: -500, y: 0 }, { min: 8 });
    expect(r).toEqual(box(100, 100, 8, 100));
    const l = resizeBox(start, 'w', { x: 500, y: 0 }, { min: 8 });
    expect(l).toEqual(box(292, 100, 8, 100));
  });

  it('a rotated box resizes along its own axes, its opposite corner fixed on the slide', () => {
    const b = box(0, 0, 200, 100);
    const rot = 90;
    const before = corners(b, rot);
    // the se handle of a box turned 90° sits at the bottom-left on screen; dragging it 30 px left is +30 along its x axis
    const se = before[2]!;
    const r = resizeBox(b, 'se', { x: -30, y: 0 }, { rotation: rot });
    expect(r.w).toBeCloseTo(200);
    expect(r.h).toBeCloseTo(130);
    const after = corners(r, rot);
    expect(near(after[0]!.x, before[0]!.x) && near(after[0]!.y, before[0]!.y)).toBe(true); // the nw corner held
    expect(after[2]!.x).toBeCloseTo(se.x - 30);
    expect(after[2]!.y).toBeCloseTo(se.y);
  });
});

describe('snapping', () => {
  const lines = slideLines();

  it('snaps to a sibling’s edges and centre', () => {
    const sib = box(600, 600, 300, 200);
    const r = snapMove(box(902, 300, 100, 100), { lines: { x: [], y: [] }, siblings: [sib] }, 6);
    expect(r.x).toBe(900); // left to the sibling's right edge
    const g = r.guides.find((x) => x.axis === 'x' && x.at === 900)!;
    expect(g.kind).toBe('edge');
    expect(g.from).toBe(300);
    expect(g.to).toBe(800); // the guide spans both boxes
    expect(snapMove(box(698, 300, 100, 100), { lines: { x: [], y: [] }, siblings: [sib] }, 6).x).toBe(700); // centres
  });

  it('snaps to equal gaps between siblings in a row', () => {
    const a = box(100, 400, 200, 100);
    const b = box(700, 400, 200, 100);
    // between a (ends 300) and b (starts 700) a 200 px box sits with 100 px each side at x = 400
    const r = snapMove(box(404, 410, 200, 80), { lines: { x: [], y: [] }, siblings: [a, b] }, 6);
    expect(r.x).toBe(400);
    expect(r.guides.filter((g) => g.kind === 'gap')).toHaveLength(2);
    // after a pair with a 100 px gap: a (100..300), c (400..600), the next at 700
    const c = box(400, 400, 200, 100);
    const after = snapMove(box(703, 420, 50, 50), { lines: { x: [], y: [] }, siblings: [a, c] }, 6);
    expect(after.x).toBe(700);
    // a sibling in another row does not make a gap
    const off = snapMove(box(404, 800, 200, 80), { lines: { x: [], y: [] }, siblings: [a, b] }, 6);
    expect(off.x).toBe(404);
  });
});

describe('pins', () => {
  it('converts a right/bottom pin to left/top at the element’s place on its first drag', () => {
    expect(pinToLeftTop({ position: 'absolute', right: '128px', bottom: '64px' }, box(1632, 952, 160, 64))).toEqual({ left: '1632px', top: '952px', right: null, bottom: null });
    expect(pinToLeftTop({ position: 'absolute', left: '50%', top: 'calc(50% - 20px)' }, box(960, 520, 10, 10))).toEqual({ left: '960px', top: '520px' });
    expect(pinToLeftTop({ position: 'absolute', left: '10px', top: '20px' }, box(10, 20, 1, 1))).toEqual({});
    // left and right together stretch: the width is written so it keeps its size once the right pin goes
    expect(pinToLeftTop({ position: 'absolute', left: '0px', right: '0px', top: '0px' }, box(0, 0, 1920, 40))).toEqual({ right: null, width: '1920px' });
  });
});

describe('flow insertion', () => {
  const ROW = { main: 'x', reverse: false } as const;
  const COLUMN = { main: 'y', reverse: false } as const;
  const at = (boxes: Box[], x: number, y: number, flow: Parameters<typeof flowSlot>[2]) => flowSlot(boxes, { x, y }, flow)!.index;

  // the final fix wave's B8: both axes, and the direction the flow runs in
  it('in a grid, the row under the pointer and the column in it; the bar at the slot chosen', () => {
    // three columns, two rows, a 20 px gap
    const grid = [box(0, 0, 100, 100), box(120, 0, 100, 100), box(240, 0, 100, 100), box(0, 120, 100, 100), box(120, 120, 100, 100)];
    expect(at(grid, 150, 50, ROW)).toBe(1); // row 1, column 2's left half
    expect(at(grid, 200, 170, ROW)).toBe(5); // row 2, right of its last
    expect(at(grid, 30, 160, ROW)).toBe(3); // row 2, column 1's left half
    expect(at(grid, 60, 160, ROW)).toBe(4);
    expect(at(grid, 210, 110, ROW)).toBe(2); // the gap between the rows: the nearer row's (the first on a tie)
    // one slot, after the first row's end or before the second row's start: the bar where the pointer is
    expect(flowSlot(grid, { x: 330, y: 50 }, ROW)).toEqual({ index: 3, bar: box(340, 0, 4, 100) });
    expect(flowSlot(grid, { x: 10, y: 170 }, ROW)).toEqual({ index: 3, bar: box(-4, 120, 4, 100) });
    // between two of a row: in their gap, the row's height
    expect(flowSlot(grid, { x: 150, y: 170 }, ROW)).toEqual({ index: 4, bar: box(108, 120, 4, 100) });
  });

  it('in a row-reverse the first child is the rightmost; in a column-reverse the bottom one', () => {
    const rowReverse = [box(400, 0, 100, 50), box(200, 0, 100, 50), box(0, 0, 100, 50)];
    const RR = { main: 'x', reverse: true } as const;
    expect(at(rowReverse, 480, 10, RR)).toBe(0);
    expect(at(rowReverse, 420, 10, RR)).toBe(1);
    expect(at(rowReverse, 150, 10, RR)).toBe(2);
    expect(flowSlot(rowReverse, { x: 10, y: 10 }, RR)).toEqual({ index: 3, bar: box(-4, 0, 4, 50) });
    expect(flowSlot(rowReverse, { x: 600, y: 10 }, RR)).toEqual({ index: 0, bar: box(500, 0, 4, 50) });
    const columnReverse = [box(0, 200, 80, 50), box(0, 100, 80, 50), box(0, 0, 80, 50)];
    const CR = { main: 'y', reverse: true } as const;
    expect(at(columnReverse, 40, 240, CR)).toBe(0);
    expect(at(columnReverse, 40, 210, CR)).toBe(1);
    expect(at(columnReverse, 40, 10, CR)).toBe(3);
    expect(flowSlot(columnReverse, { x: 40, y: 175 }, CR)).toEqual({ index: 1, bar: box(0, 173, 80, 4) });
  });

  it('one line whatever its children’s sizes across it: a narrow child beside the pointer does not split it', () => {
    // a column of a wide title and a narrow body: the pointer far right of the body's lower half is after the body
    const column = [box(0, 0, 1600, 80), box(0, 100, 300, 50)];
    expect(at(column, 1000, 140, COLUMN)).toBe(2);
  });
});

describe('fix wave 1: resize shrinks and never goes below its minimum', () => {
  it('Shift on a corner follows the larger relative change, shrinking too', () => {
    expect(resizeBox(box(100, 100, 200, 100), 'se', { x: -100, y: 0 }, { keepAspect: true, min: 8 })).toEqual(box(100, 100, 100, 50));
  });
  it('the aspect and the minimum together: the box stops at the minimum on its smaller side, keeping its shape', () => {
    expect(resizeBox(box(100, 100, 200, 100), 'se', { x: -400, y: 0 }, { keepAspect: true, min: 8 })).toEqual(box(100, 100, 16, 8));
  });
  it('a snap that would cross the minimum is dropped', () => {
    const s = snapResize(box(130, 100, 8, 100), 'e', { lines: slideLines(), siblings: [] }, 12, 8);
    expect(s.box.w).toBe(8);
    expect(s.guides).toEqual([]);
  });
});

describe('fix wave 1: transforms as matrices', () => {
  it('composes the dialect’s transform about the box’s centre, scale and skew included', () => {
    const m = placement({ x: 100, y: 100, w: 100, h: 50 }, 'scale(2)');
    expect(apply(m, { x: 0, y: 0 })).toEqual({ x: 50, y: 75 });
    expect(apply(m, { x: 100, y: 50 })).toEqual({ x: 250, y: 175 });
    const t = placement({ x: 0, y: 0, w: 100, h: 100 }, 'translate(-50%, -50%) rotate(90deg)');
    const p = apply(t, { x: 100, y: 0 });
    expect([Math.round(p.x), Math.round(p.y)]).toEqual([50, 50]);
    expect(apply(invert(m), apply(m, { x: 7, y: 9 }))).toEqual({ x: 7, y: 9 });
  });
});

describe('fix wave 2: transforms as the loader writes them (lowercase names)', () => {
  const loaded = (transform: string) => {
    const l = loadSlide(`<section id="s"><div id="a" style="position:absolute; left:100px; top:100px; width:200px; height:100px; transform:${transform}; background:#ff0000"></div></section>`);
    if (!l.ok) throw new Error('fixture');
    return l.slide.children[0]!.style.transform!;
  };

  it('composes a rotation into a loaded skew in the dialect’s order, so the file keeps both', () => {
    const next = withRotation(loaded('skewX(20deg)'), 30)!;
    expect(next).toBe('rotate(30deg) skewx(20deg)');
    const again = loadSlide(`<section id="s"><div id="a" style="position:absolute; left:100px; top:100px; width:200px; height:100px; transform:${next}; background:#ff0000"></div></section>`);
    expect(again.ok && again.diagnostics).toEqual([]);
    expect(again.ok && again.slide.children[0]!.style.transform).toBe(next);
  });
});

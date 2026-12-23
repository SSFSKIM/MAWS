// P3-E1 M3: a board frame's move and resize gestures, pure: snapping to a sibling's edge within six screen pixels at the
// zoom, the dragged edges alone, and the model's cap named (never clamped). Centres, equal gaps and ⌘ to place freely are
// e2e/design.spec.ts's.
import { describe, expect, it } from 'vitest';
import { movedFrame, resizedFrame } from './board-gestures';

const phone = { x: 0, y: 0, w: 390, h: 844 };
const desktop = { x: 600, y: 0, w: 1440, h: 1024 };

describe('a board moved', () => {
  it('snaps an edge to a sibling’s edge within 6 screen px at the zoom, with its guide', () => {
    // phone's right edge 4 world px short of the desktop's left edge (zoom 1: within 6)
    const moved = movedFrame(phone, { x: 600 - 390 - 4, y: 300 }, [desktop], 1, true);
    expect(moved.frame.x).toBe(600 - 390);
    expect(moved.guides.some((g) => g.axis === 'x' && g.at === 600 && g.kind === 'edge')).toBe(true);
    // at 10 % the same 4 world px is 0.4 screen px: still snapped; 100 world px is 10 screen px: not
    expect(movedFrame(phone, { x: 600 - 390 - 4, y: 300 }, [desktop], 0.1, true).frame.x).toBe(600 - 390);
    expect(movedFrame(phone, { x: 600 - 390 - 100, y: 3000 }, [desktop], 1, true).frame.x).toBe(600 - 390 - 100);
  });
});

describe('a board resized', () => {
  it('moves only the dragged edges', () => {
    expect(resizedFrame(phone, 'e', { x: 10, y: 99 }, [], 1, true)).toEqual({ frame: { x: 0, y: 0, w: 400, h: 844 }, guides: [], faults: [] });
    expect(resizedFrame(phone, 'nw', { x: 10, y: 20 }, [], 1, true).frame).toEqual({ x: 10, y: 20, w: 380, h: 824 });
    expect(resizedFrame(phone, 's', { x: 50, y: -44 }, [], 1, true).frame).toEqual({ x: 0, y: 0, w: 390, h: 800 });
  });

  it('keeps at least one pixel a side', () => {
    expect(resizedFrame(phone, 'w', { x: 1000, y: 0 }, [], 1, true).frame).toEqual({ x: 389, y: 0, w: 1, h: 844 });
  });

  it('names the cap it would pass, the frame unchanged from the request (never clamped)', () => {
    const tall = { x: 0, y: 0, w: 1080, h: 16_000 };
    const over = resizedFrame(tall, 's', { x: 0, y: 1000 }, [], 1, true);
    expect(over.frame.h).toBe(17_000);
    expect(over.faults).toEqual([{ kind: 'side', key: 'h', value: 17_000 }]);
    const wide = resizedFrame({ x: 0, y: 0, w: 8192, h: 8192 }, 'e', { x: 10, y: 0 }, [], 1, true);
    expect(wide.faults).toEqual([{ kind: 'area', w: 8202, h: 8192 }]);
  });
});

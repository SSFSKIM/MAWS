// test/support/load-diag-math.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's diagnostics): what a
// replay moved in the stubs' counts, the two halves of the appends contrast held to one replay, the deltas a stub
// delivered, and a least-squares slope.
import { describe, expect, test } from 'vitest';
import { countsMoved, deliveredDeltas, replayMismatch, slope, type DiagCounts } from './load-diag-math';

const c = (pid: number, frames: Record<string, number>, images = 0, toolWrites = 0): DiagCounts => ({ pid, frames, images, toolWrites });

describe('countsMoved', () => {
  test('each process from its own earlier counts, a process new since from zero, summed', () => {
    const before = new Map([['e1', [c(1, { ping: 10, 'stream_event:content_block_delta:text_delta': 5 }, 1, 2)]]]);
    const after = new Map([['e1', [c(1, { ping: 16, 'stream_event:content_block_delta:text_delta': 9 }, 2, 3), c(2, { ping: 4 }, 0, 1)]], ['e2', [c(3, { ping: 1 })]]]);
    expect(countsMoved(before, after, ['e1'])).toEqual({ frames: { ping: 10, 'stream_event:content_block_delta:text_delta': 4 }, images: 1, toolWrites: 2 });
  });
});

describe('replayMismatch', () => {
  const a = { frames: { ping: 10, x: 4 }, images: 1, toolWrites: 3 };
  test('none when both halves played the same replay', () => {
    expect(replayMismatch(a, { frames: { x: 4, ping: 10 }, images: 1, toolWrites: 3 })).toEqual([]);
  });
  test('each difference named: a frame kind, the images, the tool writes', () => {
    expect(replayMismatch(a, { frames: { ping: 10, x: 5, y: 1 }, images: 0, toolWrites: 3 })).toEqual(['frames x 4 against 5', 'frames y 0 against 1', 'images 1 against 0']);
  });
});

describe('deliveredDeltas and slope', () => {
  test('the content deltas a stub wrote, of every subtype', () => {
    expect(deliveredDeltas({ ping: 3, 'stream_event:content_block_delta:text_delta': 7, 'stream_event:content_block_delta:input_json_delta': 2, 'stream_event:content_block_start': 1 })).toBe(9);
  });
  test('the least-squares slope, null with fewer than two distinct x', () => {
    expect(slope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toBe(2);
    expect(slope([{ x: 1, y: 1 }])).toBeNull();
    expect(slope([{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
  });
});

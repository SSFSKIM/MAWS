// UX wave U3b, landing 2 (acceptance 26): the measured find scenes' split of a window's tasks at the jump (e2e/support/task-split.ts)
import { describe, expect, it } from 'vitest';
import { splitAtJump } from '../../e2e/support/task-split';

describe('a window’s tasks split at find’s jump', () => {
  it('gives the jump a task that starts after its edge: the big turn’s 29.5 ms of Proof 14 run 10', () => {
    // run 10 at f80fb7898: ready 275.4, the jump's list command at 293.1 inside a gap under a millisecond that a ping
    // closed at 293.9, then 29.5 ms from 293.9 and 78.8 ms from 329.5
    const gaps = [{ at: 14.7, ms: 16.3 }, { at: 31, ms: 16 }, { at: 275, ms: 0.9 }, { at: 293, ms: 0.9 }, { at: 293.9, ms: 29.5 }, { at: 329.5, ms: 78.8 }];
    const split = splitAtJump(gaps, { ready: { at: 275, ms: 0.9 }, jump: { at: 293, ms: 0.9 } });
    expect(split.find).toBe(16.3);
    expect(split.jump).toBe(78.8);
    expect(split.mixed).toBe(false);
    expect(split.gaps.find((gap) => gap.at === 293.9)?.side).toBe('jump');
  });

  it('gives the jump the gap its edge falls in, and find every gap that ends before it', () => {
    const gaps = [{ at: -3, ms: 20 }, { at: 40, ms: 25 }, { at: 65, ms: 30 }, { at: 95, ms: 12 }];
    const split = splitAtJump(gaps, { ready: { at: 40, ms: 25 }, jump: { at: 65, ms: 30 } });
    expect([split.find, split.toCount, split.jump, split.mixed]).toEqual([25, 25, 30, false]);
    // listed: each gap of a frame or more, the two edges' gaps, and each side's longest; the 12 ms gap is none of these
    expect(split.gaps).toEqual([{ at: -3, ms: 20, side: 'find' }, { at: 40, ms: 25, side: 'find' }, { at: 65, ms: 30, side: 'jump' }]);
  });

  it('gives find a gap between the count and the jump, which `toCount` leaves out', () => {
    const split = splitAtJump([{ at: 0, ms: 6 }, { at: 30, ms: 21 }, { at: 70, ms: 33 }], { ready: { at: 0, ms: 6 }, jump: { at: 70, ms: 33 } });
    expect([split.toCount, split.find, split.jump]).toEqual([6, 21, 33]);
  });

  it('calls a gap that holds both the count and the jump mixed, which neither side can take', () => {
    const split = splitAtJump([{ at: 10, ms: 18 }, { at: 50, ms: 40 }], { ready: { at: 50, ms: 40 }, jump: { at: 50, ms: 40 } });
    expect(split.mixed).toBe(true);
  });

  it('reads the jump’s gap even when it is shorter than a millisecond and so not among the gaps the watch kept', () => {
    const split = splitAtJump([{ at: 5, ms: 17 }, { at: 60, ms: 22 }], { ready: { at: 30, ms: 0.4 }, jump: { at: 59.5, ms: 0.5 } });
    expect(split.gaps.map((gap) => [gap.at, gap.side])).toEqual([[5, 'find'], [30, 'find'], [59.5, 'jump'], [60, 'jump']]);
    expect([split.find, split.jump]).toEqual([17, 22]);
  });

  it('reads a reference with no count from the gap of its first list command on, that gap whole, and no gap before it', () => {
    const split = splitAtJump([{ at: 0, ms: 40 }, { at: 41, ms: 2 }, { at: 43, ms: 35 }], { jump: { at: 41, ms: 2 } });
    expect([split.find, split.jump, split.mixed, split.toCount]).toEqual([40, 35, false, 0]);
    expect(split.gaps.map((gap) => [gap.at, gap.side])).toEqual([[0, 'find'], [41, 'jump'], [43, 'jump']]);
  });
});

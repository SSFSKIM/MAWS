// UX wave U3b, landing 2 (M9; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 29 and
// Interfaces §K): find's resumable pass. It does units until its task has run 8 ms, then yields to the event loop, takes
// its units afresh (the caller reads the store again there) and goes on; it stops when its generation moves.
import { describe, expect, it } from 'vitest';
import { runPass, SLICE_MS } from './pass';

// A clock the test moves: `now` is read by the pass, `yield` resolves when the test releases it
function steppedClock(step = 0) {
  let now = 0;
  const waiting: (() => void)[] = [];
  return {
    clock: {
      now: () => (now += step),
      yield: () => new Promise<void>((resolve) => waiting.push(resolve)),
    },
    release() {
      waiting.shift()?.();
    },
    get yields() {
      return waiting.length;
    },
  };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Work the pass resumes: each unit takes one item; the units are taken afresh after a yield, from what is left
function work(count: number) {
  const done: number[] = [];
  const tasks: number[][] = [[]];
  return {
    done,
    tasks,
    units: () => (function* () {
      for (let i = done.length; i < count; i += 1) yield () => {
        done.push(i);
        tasks.at(-1)!.push(i);
      };
    })(),
    newTask() {
      tasks.push([]);
    },
  };
}

describe('the resumable pass (decision 29)', () => {
  it('runs every unit in one task while the clock is not late, and says it is done', async () => {
    const { clock } = steppedClock(0);
    const items = work(5);
    await expect(runPass(items.units, clock, () => false)).resolves.toBe('done');
    expect(items.done).toEqual([0, 1, 2, 3, 4]);
  });

  it('reads the clock after every unit: with a clock always late, each task runs one unit, and the units are taken afresh after each yield', async () => {
    const stepped = steppedClock(SLICE_MS); // every reading is a slice past the last
    const items = work(3);
    let taken = 0;
    const result = runPass(() => {
      taken += 1;
      return items.units();
    }, stepped.clock, () => false);
    for (let task = 0; task < 3; task += 1) {
      await settle();
      expect(stepped.yields, `task ${task} ends in a yield`).toBe(1);
      items.newTask();
      stepped.release();
    }
    await expect(result).resolves.toBe('done');
    expect(items.tasks.filter((units) => units.length > 0)).toEqual([[0], [1], [2]]);
    expect(taken, 'the units are taken once per task, and once more to find none left').toBe(4);
  });

  it('yields once 8 ms have passed in its task, and not before', async () => {
    const stepped = steppedClock(3); // 3 ms per reading: the start, then one per unit
    const items = work(6);
    const result = runPass(items.units, stepped.clock, () => false);
    await settle();
    expect(items.done, 'the third unit takes the task past 8 ms (3 ms a reading after the start’s)').toEqual([0, 1, 2]);
    stepped.release();
    await settle();
    expect(items.done).toEqual([0, 1, 2, 3, 4, 5]);
    stepped.release(); // the last unit also ended late: one more task finds none left
    await expect(result).resolves.toBe('done');
    expect(items.done).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('stops when its generation moves, at the next unit or after a yield, and runs nothing more', async () => {
    const stepped = steppedClock(SLICE_MS);
    const items = work(4);
    let stale = false;
    const result = runPass(items.units, stepped.clock, () => stale);
    await settle();
    expect(items.done).toEqual([0]);
    stale = true; // a new query while the yield is held
    stepped.release();
    await expect(result).resolves.toBe('stale');
    expect(items.done).toEqual([0]);
  });
});

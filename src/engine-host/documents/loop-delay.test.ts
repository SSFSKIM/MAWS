// P3-F L158: the engine host's run-wide loop-delay sampler behind A's `artifacts.testLoopDelay`. Its own interval timer
// at A's 10 ms cadence records each whole gap between two of its ticks, so a block shows in the gap it stretches
// wherever it starts (the M9 review saw `monitorEventLoopDelay` read an 80 ms block as 1.3 ms in Electron's utility
// process; that miss is Electron's and is not reproduced here: these cases pin the sampler's own reading, and the
// native proof is document-scale's row 5).
import { afterEach, describe, expect, it } from 'vitest';
import { LoopDelaySampler, type LoopDelayClock } from './loop-delay';

/** A clock the test moves by hand: `tick(ms)` advances time by `ms` and then runs the interval's callback. */
function manualClock(): LoopDelayClock & { tick(ms: number): void } {
  let now = 1_000;
  let callback: (() => void) | null = null;
  return {
    now: () => now,
    every(_ms: number, fn: () => void) {
      callback = fn;
      return { unref: () => {}, close: () => void (callback = null) };
    },
    tick(ms: number) {
      now += ms;
      callback?.();
    },
  };
}

let sampler: LoopDelaySampler | null = null;
afterEach(() => {
  sampler?.close();
  sampler = null;
});

describe('the host loop-delay sampler (P3-F L158)', () => {
  it('records each whole gap between its ticks, a block included in full wherever in the gap it starts, read in ms', () => {
    const clock = manualClock();
    sampler = new LoopDelaySampler(clock);
    sampler.read({ reset: true });
    for (let k = 0; k < 98; k++) clock.tick(10);
    clock.tick(10.4);
    // a block that starts right after the sampler's own tick holds the loop 80 ms: the next tick comes 80 ms late
    clock.tick(90);
    const answer = sampler.read({});
    expect(answer.max).toBeCloseTo(90, 1);
    expect(answer.p50).toBeCloseTo(10, 1);
    expect(answer.p99).toBeGreaterThanOrEqual(10);
    expect(answer.mean).toBeCloseTo((98 * 10 + 10.4 + 90) / 100, 1);
  });

  it('a reset empties the histogram and restarts the gap from the reset, so time before it is not counted', () => {
    const clock = manualClock();
    sampler = new LoopDelaySampler(clock);
    sampler.read({});
    clock.tick(10);
    clock.tick(200);
    expect(sampler.read({ reset: true }).max).toBeCloseTo(200, 1);
    expect(sampler.read({})).toEqual({ p50: 0, p99: 0, max: 0, mean: 0 });
    clock.tick(10);
    clock.tick(12);
    expect(sampler.read({}).max).toBeCloseTo(12, 1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayClock } from './clock';

// Every row is scheduled up front; `fired` records the real (fake) time each one fired, relative to the start.
function run(clock: ReplayClock, rows: number[]) {
  const start = Date.now();
  const fired: number[] = [];
  for (const at of rows) clock.schedule(at, () => fired.push(Date.now() - start));
  return fired;
}

const near = (actual: number | undefined, expected: number) => {
  expect(actual).toBeDefined();
  expect(Math.abs(actual! - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(50);
};

describe('replay clock paces recorded rows in real time', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('a speed change part-way through a gap keeps the part already played', () => {
    const clock = new ReplayClock({ speed: 1, maxGapMs: 10_000 });
    const fired = run(clock, [0, 4000]);
    vi.advanceTimersByTime(1000); // a quarter of the gap played at speed 1
    clock.setSpeed(3); // the remaining 3000 recorded ms take 1000 ms
    vi.advanceTimersByTime(999);
    expect(fired).toHaveLength(1);
    vi.advanceTimersByTime(1);
    near(fired[1], 2000);
  });

  it('shortens a 60 s recorded gap to 2 s at speed 1', () => {
    const fired = run(new ReplayClock({ speed: 1, maxGapMs: 2000 }), [0, 60_000, 60_500]);
    vi.advanceTimersByTime(1999);
    expect(fired).toHaveLength(1);
    vi.advanceTimersByTime(1);
    near(fired[1], 2000);
    vi.advanceTimersByTime(500);
    near(fired[2], 2500);
  });

  it('pause then resume after 300 ms shifts every remaining deadline by 300 ms', () => {
    const clock = new ReplayClock({ speed: 1, maxGapMs: 2000 });
    const fired = run(clock, [0, 1000, 2000]);
    vi.advanceTimersByTime(400);
    clock.pause();
    expect(clock.state).toBe('paused');
    vi.advanceTimersByTime(300);
    expect(fired).toHaveLength(1);
    clock.resume();
    expect(clock.state).toBe('running');
    vi.advanceTimersByTime(2000);
    near(fired[1], 1300);
    near(fired[2], 2300);
  });
});

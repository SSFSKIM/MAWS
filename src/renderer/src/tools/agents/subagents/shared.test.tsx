// E7 (M7): the agent tools' wall clock, which the `#panel` harness's `setClock` fixes so the widget's elapsed, the
// Scheduled rows' next runs and expiries read a known now.
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { secondClockTimers } from '../../../app/second-clock';
import { setAgentsClock, SLOW_TICK_MS, useTicker, wallClock } from './shared';

function Now({ active }: { active: boolean }) {
  return <span data-testid="now">{useTicker(active)}</span>;
}
const shown = () => Number(screen.getByTestId('now').textContent);

afterEach(() => {
  setAgentsClock(null);
  cleanup();
});

describe('the agent tools’ clock', () => {
  it('reads the wall clock until fixed, the fixed time while fixed, and the wall clock again once released', () => {
    const before = Date.now();
    expect(wallClock()).toBeGreaterThanOrEqual(before);
    setAgentsClock(Date.parse('2026-10-06T11:12:30.000Z'));
    expect(wallClock()).toBe(Date.parse('2026-10-06T11:12:30.000Z'));
    setAgentsClock(null);
    expect(wallClock()).toBeGreaterThanOrEqual(before);
  });

  it('gives a mounted ticker the fixed time at once, whether or not it ticks', () => {
    render(<Now active={false} />);
    act(() => setAgentsClock(Date.parse('2026-10-06T11:12:30.000Z')));
    expect(shown()).toBe(Date.parse('2026-10-06T11:12:30.000Z'));
    act(() => setAgentsClock(Date.parse('2026-10-07T00:00:00.000Z')));
    expect(shown()).toBe(Date.parse('2026-10-07T00:00:00.000Z'));
  });

  it('mounts on the fixed time', () => {
    setAgentsClock(Date.parse('2026-10-06T11:12:30.000Z'));
    render(<Now active />);
    expect(shown()).toBe(Date.parse('2026-10-06T11:12:30.000Z'));
  });

  // perf-under-load M7, review round 1 (finding 7): the agent rows tick on the rows' one clock, no timer of their own
  it('ticks on the one shared clock, the slow ticker drawing once per its period', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-02T10:00:00.400Z') });
    let slowDraws = 0;
    function Slow() {
      return <span data-testid="slow">{useTicker(true, SLOW_TICK_MS)}</span>;
    }
    render(<><Now active /><Profiler id="slow" onRender={() => void (slowDraws += 1)}><Slow /></Profiler></>);
    expect(secondClockTimers(), 'one timer for both').toBe(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    expect(shown()).toBe(Date.parse('2026-12-02T10:00:01.000Z'));
    const before = slowDraws;
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(slowDraws, 'the slow label within its period').toBe(before);
    await act(async () => void (await vi.advanceTimersByTimeAsync(SLOW_TICK_MS)));
    expect(slowDraws).toBe(before + 1);
    vi.useRealTimers();
  });
});

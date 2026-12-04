// perf-under-load M7 (board 951; the spec's Design §6): the row timers' one clock, aligned to whole seconds, running only
// while a label that ticks is mounted and shown.
import { act, cleanup, render, screen } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShownProvider } from './shown';
import { secondClockTimers, useSecondClock } from './second-clock';

function Label({ id, active = true }: { id: string; active?: boolean }) {
  return <output data-testid={id}>{useSecondClock(active)}</output>;
}
const read = (id: string) => Number(screen.getByTestId(id).textContent);

beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-12-02T10:00:00.400Z') }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useSecondClock', () => {
  it('ticks every label together at each whole second, on one timer', async () => {
    render(<><Label id="a" /><Label id="b" /><Label id="c" /></>);
    expect(secondClockTimers()).toBe(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    expect(read('a')).toBe(Date.parse('2026-12-02T10:00:01.000Z'));
    expect(read('b')).toBe(read('a'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(read('c')).toBe(Date.parse('2026-12-02T10:00:02.000Z'));
  });

  it('runs no timer while no label ticks, and none for a label that is not shown, which reads the clock again when drawn', async () => {
    const { rerender } = render(<Label id="idle" active={false} />);
    expect(secondClockTimers()).toBe(0);
    rerender(<ShownProvider shown={false}><Label id="idle" /></ShownProvider>);
    expect(secondClockTimers()).toBe(0);
    const before = read('idle');
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(read('idle')).toBe(before);
    rerender(<ShownProvider shown><Label id="idle" /></ShownProvider>);
    expect(secondClockTimers()).toBe(1);
    expect(read('idle')).toBe(Date.parse('2026-12-02T10:00:05.000Z'));
  });

  it('draws nothing when its host is shown again: it moves at the next tick', async () => {
    let draws = 0;
    // the same element each time: only the host's change, or the clock, can draw it
    const label = <Profiler id="t" onRender={() => void (draws += 1)}><Label id="t" /></Profiler>;
    const { rerender } = render(<ShownProvider shown>{label}</ShownProvider>);
    rerender(<ShownProvider shown={false}>{label}</ShownProvider>);
    expect(secondClockTimers()).toBe(0);
    await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
    rerender(<ShownProvider shown>{label}</ShownProvider>);
    expect(draws).toBe(1);
    expect(secondClockTimers()).toBe(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    expect(draws).toBe(2);
    expect(read('t')).toBe(Date.parse('2026-12-02T10:00:04.000Z'));
  });
});

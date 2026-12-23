import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastSeen, SLOW_MS, Standing, STANDING_COPY } from './standing';

beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 23, 15, 0) }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('the five states', () => {
  it('a read shows its bars only once it has lasted, keeps their room, and never waits without a word', () => {
    const retry = vi.fn();
    render(<Standing state={{ kind: 'reading', what: 'Reading the files', held: 4, retry }} inCard />);
    const box = screen.getByRole('status');
    const bars = box.querySelector('[aria-hidden]')!;
    expect(box.textContent).toBe('Reading the files');
    expect([bars.childElementCount, bars.classList.contains('invisible')]).toEqual([4, true]);
    pass(600);
    expect(bars.classList.contains('invisible')).toBe(false);
    pass(SLOW_MS);
    expect(screen.getByText(new RegExp(STANDING_COPY.slow))).toBeTruthy();
    act(() => screen.getByRole('button', { name: STANDING_COPY.retry }).click());
    expect(retry).toHaveBeenCalledOnce();
  });

  it('says what could not be read, why, and offers it again', () => {
    const retry = vi.fn();
    render(<Standing state={{ kind: 'failed', title: 'Couldn’t open the terminal', reason: 'studio answered: the folder is gone.', retry }} />);
    expect(screen.getByRole('alert').textContent).toContain('studio answered: the folder is gone.');
    act(() => screen.getByRole('button').click());
    expect(retry).toHaveBeenCalledOnce();
  });

  it('says the machine is away, when it was last seen and what comes back', () => {
    render(<Standing state={{ kind: 'away', machine: 'studio', since: new Date(2026, 11, 23, 14, 2).toISOString(), returns: 'Files opens again when it is back.' }} />);
    expect(screen.getByText('studio is offline')).toBeTruthy();
    expect(screen.getByText(/^Last seen at 2:02.PM\. Files opens again when it is back\.$/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('dates a machine last seen on another day, and says nothing of a time it does not know', () => {
    const now = new Date(2026, 11, 23, 15, 0).getTime();
    expect(lastSeen(new Date(2026, 11, 21, 9, 5).toISOString(), now)).toMatch(/^Last seen Dec 21, 9:05.AM\.$/);
    expect(lastSeen(null, now)).toBeNull();
    expect(lastSeen('not a time', now)).toBeNull();
  });
});

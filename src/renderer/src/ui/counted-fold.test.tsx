// The counted fold (the word cut, "What the cut builds"): a block folded to one line that keeps its count and opens in
// place. The line is a disclosure named by its words; opening it shows the block under it and leaves the line as it was.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTimeouts, realTimeouts } from '../test-support/fake-timeouts';
import { CountedFold } from './counted-fold';
import { CLOSE_MOTION } from './disclosure';

beforeEach(fakeTimeouts);
afterEach(() => {
  cleanup();
  realTimeouts();
});
const user = () => userEvent.setup({ delay: null });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const line = () => screen.getByRole('button', { name: 'Listed 9 agents' });

describe('CountedFold', () => {
  // Task 2 fix round 1: what a closing fold still draws is out of reach, and the line names no body that is gone
  it('puts its body out of reach the moment it folds, while the close still runs, and names a body only while it is open', async () => {
    render(
      <CountedFold summary="Listed 9 agents">
        <button type="button">Message repo-b</button>
      </CountedFold>,
    );
    const keys = user();
    expect(line().hasAttribute('aria-controls')).toBe(false);
    await keys.click(line());
    const message = screen.getByRole('button', { name: 'Message repo-b' });
    expect(document.getElementById(line().getAttribute('aria-controls')!)?.contains(message)).toBe(true);
    expect(message.closest('[inert]')).toBeNull();
    await keys.click(line());
    expect(message.isConnected).toBe(true); // the close is still running
    expect(message.closest('[inert]')).not.toBeNull();
    expect(line().hasAttribute('aria-controls')).toBe(false);
    await keys.tab();
    expect(document.activeElement).not.toBe(message);
    wait(CLOSE_MOTION.ms);
    expect(message.isConnected).toBe(false);
  });
});

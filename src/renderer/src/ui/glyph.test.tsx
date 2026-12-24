// The named glyph (the word cut, rule 4): an icon button whose word stays its accessible name and its tooltip, with its
// shortcut in the tooltip. The tooltip's own opening and closing are tip.test.tsx's.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTimeouts, realTimeouts } from '../test-support/fake-timeouts';
import { NamedGlyph } from './glyph';

beforeEach(fakeTimeouts);
afterEach(() => {
  cleanup();
  realTimeouts();
});
const user = () => userEvent.setup({ delay: null });
const tooltip = () => screen.queryByRole('tooltip')?.textContent ?? null;

const Plus = () => (
  <svg aria-hidden viewBox="0 0 16 16">
    <path d="M8 3v10M3 8h10" />
  </svg>
);

describe('NamedGlyph', () => {
  it('greyed, keeps the keyboard and says why, and does not act', async () => {
    const add = vi.fn();
    render(
      <NamedGlyph label="New slide" shortcut="⌘⇧N" unavailable="The deck has reached its slide limit" onClick={add}>
        <Plus />
      </NamedGlyph>,
    );
    const button = screen.getByRole('button', { name: 'New slide', description: 'The deck has reached its slide limit · ⌘⇧N' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const keys = user();
    await keys.tab();
    expect(document.activeElement).toBe(button);
    expect(tooltip()).toBe('New slide · ⌘⇧NThe deck has reached its slide limit');
    await keys.keyboard('{Enter}');
    await keys.click(button);
    expect(add).not.toHaveBeenCalled();
  });
});

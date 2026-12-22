// Ticket 979: each page is told whether its own native window is the focused one (window-focus.ts).
import { describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { WindowFocus } from '../sessions/on-screen';
import { tellWindowFocus } from './window-focus';

// One window per page, focused while its page's id is `focused`; `raise` tells the listeners as main's window events do
function windows(focused: string | null) {
  let now = focused;
  const listeners = new Set<() => void>();
  const focus: WindowFocus = { focused: (page) => page.id === now, onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) };
  const raise = (to: string | null) => {
    now = to;
    for (const listener of [...listeners]) listener();
  };
  return { focus, raise };
}

describe('the native window’s focus, told to its page', () => {
  it('answers a page that asks, then tells each page its own window’s changes alone', () => {
    const { focus, raise } = windows('one');
    const tell = vi.fn();
    const ask = tellWindowFocus(focus, (page, focused) => tell(page.id, focused));
    expect(ask(endableClientRef('one'))).toEqual({ focused: true });
    expect(ask(endableClientRef('two'))).toEqual({ focused: false });
    raise('two');
    expect(tell.mock.calls).toEqual([['one', false], ['two', true]]);
    raise(null); // another app in front
    expect(tell.mock.calls.slice(2)).toEqual([['two', false]]);
  });

  it('says nothing of an event that leaves the window as it was, nor to a page that has gone', () => {
    const { focus, raise } = windows('one');
    const tell = vi.fn();
    const page = endableClientRef('one');
    tellWindowFocus(focus, tell)(page);
    raise('one');
    expect(tell).not.toHaveBeenCalled();
    page.end();
    raise(null);
    expect(tell).not.toHaveBeenCalled();
  });
});

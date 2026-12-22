// perf-under-load M12 and M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52, Design §3): what
// the app's pages draw now (on-screen.ts), the shown and attended sets main's interest report sends beside its set.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import { createOnScreen, type WindowFocus } from './on-screen';

const ids = (...list: string[]) => list as AppSessionId[];
const sorted = (set: ReadonlySet<AppSessionId>) => [...set].sort();

// One window per page, focused while its page's id is in the set; `move` tells the listeners as main's window events do
function windows(...focused: string[]) {
  const listeners = new Set<() => void>();
  const now = new Set(focused);
  const focus: WindowFocus = { focused: (page) => now.has(page.id), onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) };
  const move = (...to: string[]) => {
    now.clear();
    for (const id of to) now.add(id);
    for (const listener of [...listeners]) listener();
  };
  return { focus, move };
}

describe('the pages on screen', () => {
  it('is the union of each page’s last report, each page’s replacing its previous one; attended, the focused window’s', () => {
    const screen = createOnScreen(windows('page-1').focus);
    const one = endableClientRef('page-1');
    const two = endableClientRef('page-2');
    screen.report(one, { shown: ids('a', 'b') });
    screen.report(two, { shown: ids('c') });
    expect(sorted(screen.shown())).toEqual(['a', 'b', 'c']);
    expect(sorted(screen.attended())).toEqual(['a', 'b']);
    screen.report(one, { shown: ids('b') }); // the window switched tab
    expect(sorted(screen.shown())).toEqual(['b', 'c']);
    expect(sorted(screen.attended())).toEqual(['b']);
  });

  // the M14 panel's scalpel-3#2: the browser is a view of its own in the same window and can hold the keys, the
  // page's document then reporting no focus; attention is the native window's focus, which main reads
  it('attends what a page shows while its window is focused, whatever its document’s focus, and nothing once it blurs', () => {
    const { focus, move } = windows('page-1');
    const screen = createOnScreen(focus);
    const page = endableClientRef('page-1');
    let told = 0;
    screen.onChange(() => void (told += 1));
    screen.report(page, { shown: ids('a') }); // the browser view holds the keys: the page reports what it draws
    expect(sorted(screen.attended())).toEqual(['a']);
    move(); // the window blurs
    expect(told).toBe(2);
    expect(sorted(screen.shown())).toEqual(['a']);
    expect(sorted(screen.attended())).toEqual([]);
    move('page-1');
    expect(told).toBe(3);
    expect(sorted(screen.attended())).toEqual(['a']);
  });

  it('ends a page’s sets with the page, and tells its listeners of each change', () => {
    const { focus, move } = windows('page-1');
    const screen = createOnScreen(focus);
    const page = endableClientRef('page-1');
    let told = 0;
    const off = screen.onChange(() => void (told += 1));
    move(); // no page has reported: nothing to tell
    expect(told).toBe(0);
    move('page-1');
    screen.report(page, { shown: ids('a') });
    screen.report(page, { shown: ids('a') }); // the same set: nothing to tell
    expect(told).toBe(1);
    page.end();
    expect(told).toBe(2);
    expect(sorted(screen.shown())).toEqual([]);
    expect(sorted(screen.attended())).toEqual([]);
    off();
    screen.report(endableClientRef('page-2'), { shown: ids('b') });
    expect(told).toBe(2);
  });

  it('takes nothing from a page already gone', () => {
    const screen = createOnScreen(windows('page-1').focus);
    const page = endableClientRef('page-1');
    page.end();
    screen.report(page, { shown: ids('a') });
    expect(sorted(screen.shown())).toEqual([]);
    expect(sorted(screen.attended())).toEqual([]);
  });
});

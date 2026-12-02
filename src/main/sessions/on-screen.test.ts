// perf-under-load M14: what the app's pages draw now (on-screen.ts), the shown and attended sets main's interest
// report sends beside its set.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import { createOnScreen } from './on-screen';

const ids = (...list: string[]) => list as AppSessionId[];
const sorted = (set: ReadonlySet<AppSessionId>) => [...set].sort();

describe('the pages on screen', () => {
  it('is the union of each page’s last report, each page’s replacing its previous one', () => {
    const screen = createOnScreen();
    const one = endableClientRef('page-1');
    const two = endableClientRef('page-2');
    screen.report(one, { shown: ids('a', 'b'), attended: ids('a') });
    screen.report(two, { shown: ids('c'), attended: [] });
    expect(sorted(screen.shown())).toEqual(['a', 'b', 'c']);
    expect(sorted(screen.attended())).toEqual(['a']);
    screen.report(one, { shown: ids('b'), attended: [] }); // the window lost focus and switched tab
    expect(sorted(screen.shown())).toEqual(['b', 'c']);
    expect(sorted(screen.attended())).toEqual([]);
  });

  it('ends a page’s sets with the page, and tells its listeners of each change', () => {
    const screen = createOnScreen();
    const page = endableClientRef('page-1');
    let told = 0;
    const off = screen.onChange(() => void (told += 1));
    screen.report(page, { shown: ids('a'), attended: ids('a') });
    screen.report(page, { shown: ids('a'), attended: ids('a') }); // the same sets: nothing to tell
    expect(told).toBe(1);
    page.end();
    expect(told).toBe(2);
    expect(sorted(screen.shown())).toEqual([]);
    expect(sorted(screen.attended())).toEqual([]);
    off();
    screen.report(endableClientRef('page-2'), { shown: ids('b'), attended: [] });
    expect(told).toBe(2);
  });

  it('takes nothing from a page already gone', () => {
    const screen = createOnScreen();
    const page = endableClientRef('page-1');
    page.end();
    screen.report(page, { shown: ids('a'), attended: ids('a') });
    expect(sorted(screen.shown())).toEqual([]);
  });
});

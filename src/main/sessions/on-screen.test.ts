// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): what the app's pages draw
// now (on-screen.ts), the shown set main's interest report sends beside its set.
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
    screen.report(one, { shown: ids('a', 'b') });
    screen.report(two, { shown: ids('c') });
    expect(sorted(screen.shown())).toEqual(['a', 'b', 'c']);
    screen.report(one, { shown: ids('b') }); // the window switched tab
    expect(sorted(screen.shown())).toEqual(['b', 'c']);
  });

  it('ends a page’s set with the page, and tells its listeners of each change', () => {
    const screen = createOnScreen();
    const page = endableClientRef('page-1');
    let told = 0;
    const off = screen.onChange(() => void (told += 1));
    screen.report(page, { shown: ids('a') });
    screen.report(page, { shown: ids('a') }); // the same set: nothing to tell
    expect(told).toBe(1);
    page.end();
    expect(told).toBe(2);
    expect(sorted(screen.shown())).toEqual([]);
    off();
    screen.report(endableClientRef('page-2'), { shown: ids('b') });
    expect(told).toBe(2);
  });

  it('takes nothing from a page already gone', () => {
    const screen = createOnScreen();
    const page = endableClientRef('page-1');
    page.end();
    screen.report(page, { shown: ids('a') });
    expect(sorted(screen.shown())).toEqual([]);
  });
});

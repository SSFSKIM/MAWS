// The session find's scenes' shared reads (UX wave U3b, landing 2, M11; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-
// transcript-rows-find.md, acceptance 16 to 18, 22 to 24 and 26): the bar and its count as drawn and spoken, the current
// match's rectangle against everything that clips it, a monitor of the page's longest task, and the five transcript keys
// fired in the product as a key fires them (an accelerator, which main sends only to the app page that holds the keyboard)
// or as a pick from the menu (a click, which goes to the focused window's page and acts on its active session pane).
// A scene's keys never reach the macOS menu (`./menu.ts`), so a key is its menu item clicked with the event an
// accelerator gives; the harness's transcript has no menu and runs the same handler through `__maws_harness.key`.
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';

export type TranscriptKey = 'transcript.find' | 'transcript.findNext' | 'transcript.findPrevious' | 'transcript.previousPrompt' | 'transcript.nextPrompt';

// The bar over a transcript (`[data-transcript-find]`, role search), inside `scope` (a pane, or the page).
export const findBar = (scope: Page | Locator): Locator => scope.locator('[data-transcript-find]');
export const findField = (bar: Locator): Locator => bar.getByRole('textbox', { name: 'Find in session…' });

// The count as drawn and as a screen reader hears it: `drawn` alone where both are the same ("Searching…"), and '' for
// a query below the minimum, which shows and says nothing.
export async function expectFindCount(bar: Locator, drawn: string, spoken: string = drawn): Promise<void> {
  const status = bar.getByRole('status');
  if (drawn === spoken) {
    await expect(status).toHaveText(drawn);
    await expect(status.locator('.sr-only')).toHaveCount(0);
    return;
  }
  await expect(status.locator('[aria-hidden="true"]')).toHaveText(drawn);
  await expect(status.locator('.sr-only')).toHaveText(spoken);
}

// `n / total` drawn and `n of total results` spoken, or `0` and `No results`.
export const expectFindAt = (bar: Locator, current: number, total: number): Promise<void> =>
  total === 0 ? expectFindCount(bar, '0', 'No results') : expectFindCount(bar, `${current} / ${total}`, `${current} of ${total} results`);

export interface CurrentMatch {
  text: string; // the current range's text
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  // each clipping ancestor between the range and the list (innermost first) whose box does not hold the rectangle on an
  // axis it clips on, then the list's band (under the find bar's dock, over the list's bottom edge) when the rectangle is
  // not inside it, then a code block's copy control when it covers the rectangle; empty when the match is in view
  outside: string[];
  clips: string[]; // every clipping ancestor met, innermost first (what the assertion walked)
}

// The current match (`transcript-find-current`'s one range) read against everything that clips it: the scenes of
// acceptance 18 assert `outside` is empty, never only that the row is mounted. Null while no current range is registered.
export function currentMatch(page: Page): Promise<CurrentMatch | null> {
  return page.evaluate(() => {
    const highlights = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
    const range = [...(highlights?.get('transcript-find-current') ?? [])][0];
    if (range === undefined) return null;
    const box = range.getBoundingClientRect();
    const rect = { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height };
    const outside: string[] = [];
    const clips: string[] = [];
    const name = (element: Element) => `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}${element.getAttribute('data-find-clip') ? `[${element.getAttribute('data-find-clip')}]` : ''}`;
    const slack = 1;
    if (rect.width === 0 || rect.height === 0) outside.push('the range has no rectangle');
    const scroller = (range.startContainer.parentElement ?? range.startContainer as Element).closest('[data-transcript-scroller]');
    if (scroller === null) return { text: range.toString(), rect, outside: ['the range is not inside a transcript list'], clips };
    for (let element: Element | null = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement; element !== null && element !== scroller; element = element.parentElement) {
      const style = getComputedStyle(element);
      const clipsX = style.overflowX !== 'visible';
      const clipsY = style.overflowY !== 'visible';
      if (!clipsX && !clipsY) continue;
      clips.push(name(element));
      const own = element.getBoundingClientRect();
      // the client box: inside the borders, without a scroll bar
      const left = own.left + element.clientLeft;
      const top = own.top + element.clientTop;
      const right = left + element.clientWidth;
      const bottom = top + element.clientHeight;
      if (clipsX && (rect.left < left - slack || rect.right > right + slack)) outside.push(`${name(element)} sideways: ${Math.round(rect.left)}..${Math.round(rect.right)} outside ${Math.round(left)}..${Math.round(right)}`);
      if (clipsY && (rect.top < top - slack || rect.bottom > bottom + slack)) outside.push(`${name(element)} downward: ${Math.round(rect.top)}..${Math.round(rect.bottom)} outside ${Math.round(top)}..${Math.round(bottom)}`);
    }
    const list = scroller.getBoundingClientRect();
    const root = scroller.closest('.transcript');
    const bar = root?.querySelector('[data-transcript-find]')?.getBoundingClientRect();
    const dock = root?.querySelector('.transcript-top')?.getBoundingClientRect();
    const bandTop = Math.max(list.top, bar?.bottom ?? list.top, dock && dock.height > 0 ? dock.bottom : list.top);
    const bandBottom = list.top + scroller.clientHeight;
    if (rect.top < bandTop - slack || rect.bottom > bandBottom + slack) outside.push(`the list's band: ${Math.round(rect.top)}..${Math.round(rect.bottom)} outside ${Math.round(bandTop)}..${Math.round(bandBottom)}`);
    const block = range.startContainer.parentElement?.closest('[data-streamdown="code-block"]');
    const control = block?.querySelector('[data-streamdown="code-block-actions"]')?.getBoundingClientRect();
    if (control && control.width > 0 && rect.left < control.right && control.left < rect.right && rect.top < control.bottom && control.top < rect.bottom) outside.push('under the code block’s copy control');
    return { text: range.toString(), rect, outside, clips };
  });
}

// The current match is in view: its words fold to `query`, and no clipping ancestor, nor the band under the bar, nor a
// copy control, hides any of it. Polled, since the reveal takes up to three frames and a fold's opening animates.
export async function expectCurrentInView(page: Page, query: string, message: string): Promise<CurrentMatch> {
  let seen: CurrentMatch | null = null;
  await expect.poll(async () => {
    seen = await currentMatch(page);
    return seen === null ? ['no current match is registered'] : [...(seen.text.toLowerCase() === query.toLowerCase() ? [] : [`the current range reads "${seen.text}"`]), ...seen.outside];
  }, { message, timeout: 5_000 }).toEqual([]);
  return seen!;
}

// The registered ranges of a highlight, by their text (`transcript-find` for every match, `transcript-find-current`).
export const markedTexts = (page: Page, name: 'transcript-find' | 'transcript-find-current'): Promise<string[]> =>
  page.evaluate((n) => [...((CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get(n) ?? [])].map((range) => range.toString()), name);

// ---- the longest task --------------------------------------------------------------------------------------------------

// The page's longest task while it runs: a message channel pings itself, and the gap between two pings bounds whatever
// task (and rendering step) ran between them. The longtask observer only sees tasks of 50 ms and more, and acceptance
// 26's budgets go down to one frame. `stop` answers the longest gap, the gaps of a frame or more, and the span watched.
export async function startTaskMonitor(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __findTasks?: { longest: number; long: number[]; started: number; stop(): void } };
    w.__findTasks?.stop();
    const channel = new MessageChannel();
    let running = true;
    let last = performance.now();
    const state = { longest: 0, long: [] as number[], started: last, stop: () => (running = false) };
    channel.port1.onmessage = () => {
      const now = performance.now();
      const gap = now - last;
      last = now;
      if (gap > state.longest) state.longest = gap;
      if (gap >= 16) state.long.push(Math.round(gap * 10) / 10);
      if (running) channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
    w.__findTasks = state;
  });
}
export async function stopTaskMonitor(page: Page): Promise<{ longest: number; long: number[]; spanMs: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __findTasks?: { longest: number; long: number[]; started: number; stop(): void } };
    const state = w.__findTasks;
    if (!state) throw new Error('no task monitor runs');
    state.stop();
    delete w.__findTasks;
    return { longest: Math.round(state.longest * 10) / 10, long: state.long, spanMs: Math.round(performance.now() - state.started) };
  });
}

// ---- the five keys in the product ------------------------------------------------------------------------------------

// The window's own page given the keyboard, as a person's click into the window does, and checked: main sends a key's
// row only to the app page that holds the keyboard (M7's gate).
export async function focusWindowPage(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) ?? BrowserWindow.getAllWindows()[0];
    win.focus();
    win.webContents.focus();
  });
  await expect.poll(() => app.evaluate(({ BrowserWindow, webContents }) => {
    const focused = webContents.getFocusedWebContents();
    return focused !== null && BrowserWindow.getAllWindows().some((w) => w.webContents === focused);
  }), { message: 'the window’s own page holds the keyboard (main sends a key’s transcript row only to it)' }).toBe(true);
}

// A transcript row fired as its key fires it: the menu item clicked with an accelerator's event, so main's gate decides
// where it goes as for the real key (nowhere while a guest page or nothing holds the keyboard). The caller gives the
// keyboard first (`focusWindowPage`, or a guest's focus for the case that asserts nothing happens).
export async function pressTranscriptKey(app: ElectronApplication, id: TranscriptKey): Promise<void> {
  const fired = await app.evaluate(({ Menu, BrowserWindow, webContents }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item?.enabled) return false;
    item.click({ triggeredByAccelerator: true }, BrowserWindow.getFocusedWindow() ?? undefined, webContents.getFocusedWebContents() ?? undefined);
    return true;
  }, id);
  expect(fired, `the menu item ${id} exists and is enabled`).toBe(true);
}

// A transcript row picked from the menu with the pointer: a click (no accelerator), which goes to the focused window's
// app page marked as picked and acts on the layout's active session pane wherever the focus sat.
export async function pickTranscriptRow(app: ElectronApplication, id: TranscriptKey): Promise<void> {
  const fired = await app.evaluate(({ Menu, BrowserWindow }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    if (!item?.enabled) return false;
    item.click({ triggeredByAccelerator: false }, BrowserWindow.getFocusedWindow() ?? undefined);
    return true;
  }, id);
  expect(fired, `the menu item ${id} exists and is enabled`).toBe(true);
}

// ---- what a key moved ----------------------------------------------------------------------------------------------------

// Every row frame that takes the prompt jump's tint (`data-tint`, set for about a second) from now on, counted in the page,
// so a scene that asserts no jump came can read zero after the tint would have gone; `tintsSeen` answers the count.
export async function watchTints(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __findTints?: { count: number; observer: MutationObserver } };
    w.__findTints?.observer.disconnect();
    const state = { count: 0, observer: new MutationObserver((records) => {
      for (const record of records) if (record.target instanceof Element && record.target.hasAttribute('data-tint')) state.count += 1;
    }) };
    state.observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-tint'] });
    w.__findTints = state;
  });
}
export const tintsSeen = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __findTints?: { count: number } }).__findTints?.count ?? 0);

// The pane's transcript list's offset (its scroller's scrollTop).
export const listOffset = (pane: Locator): Promise<number> => pane.locator('[data-transcript-scroller]').first().evaluate((element) => element.scrollTop);

// The active element, described (its tag, its role or name, and the region it stands in), for a focus assertion's message.
export const activeElementOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return 'body';
    const region = active.closest('[data-region]')?.getAttribute('data-region') ?? (active.closest('#region-panel') ? 'panel' : 'none');
    return `${active.tagName.toLowerCase()}${active.getAttribute('aria-label') ? `[${active.getAttribute('aria-label')}]` : ''} in ${region}`;
  });

// No session pane draws a find bar, after the half second a key's row takes to reach the page and the bar's chunk to load
// (a negative needs that wait; each scene follows its negatives with a positive case of the same path).
export async function expectNoSessionBar(page: Page, message: string): Promise<void> {
  await page.waitForTimeout(500);
  await expect(page.locator('[data-region="main"] [data-transcript-find]'), message).toHaveCount(0);
}

// The app made the active one, as a person's click into its window makes it, for a launch that is not in the foreground
// (a quiet group's): macOS gives no contents of an inactive app the keyboard, and main's gate reads which one holds it.
export async function activateApp(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron }) => electron.focus({ steal: true }));
}

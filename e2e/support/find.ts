// The session find's scenes' shared reads (UX wave U3b, landing 2, M11; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-
// transcript-rows-find.md, acceptance 16 to 18, 22 to 24 and 26): the bar and its count as drawn and spoken, the current
// match's rectangle against everything that clips it (and a target's, before find brings it in), and the five transcript keys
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
  text: string; // the range's text
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  // each clipping ancestor between the range and the list (innermost first) whose box does not hold the rectangle on an
  // axis it clips on, then the list's band (under the find bar's dock, over the list's bottom edge) when the rectangle is
  // not inside it, then a code block's copy control when it covers the rectangle; empty when the match is in view
  outside: string[];
  clips: string[]; // every clipping ancestor met, innermost first (what the assertion walked)
  row: string | null; // the `data-row-id` of the row the range starts in
  part: string | null; // the `data-find-part` scope it starts in (null outside a searched part)
  nth: number; // its place among the row's registered ranges of both highlights, in the drawing's order (-1 for a target)
}

// A range read against everything that clips it: the current match (`transcript-find-current`'s one range), or, given
// `target`, the first drawing of those words in the transcript's list (case folded), for a scene to show a match is out of
// view before find brings it in. Null while no current range is registered, or while no list draws the target's words.
function placeOf(page: Page, target: string | null): Promise<CurrentMatch | null> {
  return page.evaluate((phrase) => {
    const highlights = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
    let range: Range | undefined;
    if (phrase === null) range = [...(highlights?.get('transcript-find-current') ?? [])][0];
    else {
      // the words in the list's text, which may run over several text nodes (a code token, a bold run)
      const nodes: Text[] = [];
      const starts: number[] = [];
      let text = '';
      for (const list of Array.from(document.querySelectorAll('[data-transcript-scroller]'))) {
        const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
          nodes.push(node);
          starts.push(text.length);
          text += node.data;
        }
      }
      const at = text.toLowerCase().indexOf(phrase.toLowerCase());
      if (at !== -1) {
        const locate = (offset: number, end: boolean) => {
          let i = starts.length - 1;
          while (i > 0 && (starts[i] > offset || (end && starts[i] === offset))) i -= 1;
          return [nodes[i], offset - starts[i]] as const;
        };
        range = document.createRange();
        range.setStart(...locate(at, false));
        range.setEnd(...locate(at + phrase.length, true));
      }
    }
    if (range === undefined) return null;
    const box = range.getBoundingClientRect();
    const rect = { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height };
    const outside: string[] = [];
    const clips: string[] = [];
    const name = (element: Element) => `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? `.${element.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}${element.getAttribute('data-find-clip') ? `[${element.getAttribute('data-find-clip')}]` : ''}`;
    const slack = 1;
    const startElement = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const row = startElement?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null;
    const part = startElement?.closest('[data-find-part]')?.getAttribute('data-find-part') ?? null;
    let nth = -1;
    if (phrase === null && row !== null) {
      const holder = startElement!.closest('[data-row-id]')!;
      const own = ['transcript-find', 'transcript-find-current'].flatMap((n) => [...(highlights?.get(n) ?? [])]).filter((r) => holder.contains(r.startContainer));
      own.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
      nth = own.indexOf(range);
    }
    if (rect.width === 0 || rect.height === 0) outside.push('the range has no rectangle');
    const scroller = startElement?.closest('[data-transcript-scroller]') ?? null;
    if (scroller === null) return { text: range.toString(), rect, outside: ['the range is not inside a transcript list'], clips, row, part, nth };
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
    const block = startElement?.closest('[data-streamdown="code-block"]');
    const control = block?.querySelector('[data-streamdown="code-block-actions"]')?.getBoundingClientRect();
    if (control && control.width > 0 && rect.left < control.right && control.left < rect.right && rect.top < control.bottom && control.top < rect.bottom) outside.push('under the code block’s copy control');
    return { text: range.toString(), rect, outside, clips, row, part, nth };
  }, target);
}

// The current match read against everything that clips it: the scenes of acceptance 18 assert `outside` is empty, never
// only that the row is mounted. Null while no current range is registered.
export const currentMatch = (page: Page): Promise<CurrentMatch | null> => placeOf(page, null);

// What keeps a sample of the current match from being the expected one in view, empty when it is: no current range, its
// words not folding to `query`, each clipping diagnostic, and, given `at`, its row, place or scope differing
function currentProblems(seen: CurrentMatch | null, query: string, at?: { row: string; nth?: number; part?: string }): string[] {
  if (seen === null) return ['no current match is registered'];
  const problems = [...(seen.text.toLowerCase() === query.toLowerCase() ? [] : [`the current range reads "${seen.text}"`]), ...seen.outside];
  if (at !== undefined) {
    if (seen.row !== at.row) problems.push(`the current match is in row ${seen.row}, not ${at.row}`);
    if (at.nth !== undefined && seen.nth !== at.nth) problems.push(`the current match is the row's range ${seen.nth}, not ${at.nth}`);
    if (at.part !== undefined && seen.part !== at.part) problems.push(`the current match is in scope ${seen.part}, not ${at.part}`);
  }
  return problems;
}

// The current match is in view: its words fold to `query`, and no clipping ancestor, nor the band under the bar, nor a
// copy control, hides any of it. Polled, since the reveal takes up to three frames and a fold's opening animates; the
// sample returned is the one that passed.
export async function expectCurrentInView(page: Page, query: string, message: string): Promise<CurrentMatch> {
  let seen: CurrentMatch | null = null;
  await expect.poll(async () => {
    seen = await currentMatch(page);
    return currentProblems(seen, query);
  }, { message, timeout: 5_000 }).toEqual([]);
  return seen!;
}

// The current match is the expected one, in view: in `row`, given `nth` the row's nth registered range (0 for its first),
// and given `part` in that searched scope. Its identity, its words and its clipping are read in one sample, so a step is
// accepted only once the match it went to has landed in view; the sample returned is the one that passed.
export async function expectCurrentAt(page: Page, query: string, at: { row: string; nth?: number; part?: string }, message: string): Promise<CurrentMatch> {
  let seen: CurrentMatch | null = null;
  await expect.poll(async () => {
    seen = await currentMatch(page);
    return currentProblems(seen, query, at);
  }, { message: `${message}: the current match is ${JSON.stringify(at)}, in view`, timeout: 5_000 }).toEqual([]);
  return seen!;
}

// Before find runs: the target's words are out of view, each way that hides them named (`outside` of `CurrentMatch`), or
// not drawn at all ('not drawn', a fold that draws nothing of them). A scene asserts what hides them, so its reveal is shown.
export async function hiddenBefore(page: Page, target: string): Promise<string[]> {
  const seen = await placeOf(page, target);
  return seen === null ? ['not drawn'] : seen.outside;
}

// The registered ranges of a highlight, by their text (`transcript-find` for every match, `transcript-find-current`).
export const markedTexts = (page: Page, name: 'transcript-find' | 'transcript-find-current'): Promise<string[]> =>
  page.evaluate((n) => [...((CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights?.get(n) ?? [])].map((range) => range.toString()), name);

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

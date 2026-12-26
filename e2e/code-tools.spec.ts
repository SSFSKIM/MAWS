// C8c's code tools end to end (C8c execution document, acceptance items 3 and 5), run by `pnpm e2e:code` over the
// harness build. Two groups: the `#panel` harness (Review's layout by width over a scratch repository, through
// `window.__maws_harness.code`), and the product app in stub mode over the scratch repository `buildCodeScratch` makes
// (Files, the viewer and Review against real files and real git). The product has no harness API, so its cases read what
// they assert from the DOM and drive it with the clicks a reader makes; a line is reached through Review's `Open file ↗`
// on a hunk at that line (the product's own path to a line). UX wave U6b-1
// (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G): a file a session opens is a tab of
// its side column, beside the chat, with Files' tree at its right; the main strip gains a file tab only on ⌘-click.
// The rules behind each surface are their unit tests' (src/renderer/src/tools/code, src/services/files and git); what is
// here needs the real page's layout, the real processes, or the whole path through them.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { expect, type Frame, type Locator, type Page } from '@playwright/test';
import { slugOf } from '../src/engine-host/fs/paths';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import type { PanelHarnessApi } from '../src/renderer/src/harness/panel/api';
import type { CodeHarnessApi } from '../src/renderer/src/harness/code/api';
import {
  addTool, expectHeaderSticks, expectLandedOn, expectPlaceAtTop, expectViewMenuPlaced, hunkCounter, menu, numstat, openInViewer, openReview,
  otherThemeColours, reveal, reviewSection, scrollIntoSection, sectionPaths, selectReviewFile, settledTop, shortWindow, sideFileTab, toolbarLayout,
  treeRow, withProduct, type Product,
} from './support/code-product';
import { buildCodeScratch, SVG_TEXT, type CodeScratch } from './support/code-scratch';
import { markPixels, minimalPdf } from './support/media-fixtures'; // UX wave U6b-2
import { created } from './support/nothing-created'; // UX wave U6b-2
import { addressed, localRef } from './support/address';
import { goToFile } from './support/go-to-file'; // UX wave U6b-3b
import { launchMaws, test, type MawsLaunch } from './support/launch';
import { activeMainTab, hideSurfaces, mainTab, mainTabById, mountedTabs, openSurface, sessionCard, sideColumn, sideTab, surface, unfoldSessionCard } from './support/shell';
import { sidebarRow } from './support/sidebar';
import { windowFactors, zoomOfPage } from './support/zoom'; // the owner's pinch, 2026-12-01: the window's zoom as it was

const DIR_A = '/tmp/maws-harness/a'; // session A's directory in the harness scenario
const HARNESS_ENV = { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json' };

// The main strip's tab ids, in strip order (an inventory: hidden tabs included).
const stripIds = (page: Page) => mountedTabs(page).evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id') ?? ''));

// UX wave U6b-1, session tabs: what layout.json holds of the shown session's space: the files open beside the chat (each
// side tab's `file` among the space's params, sorted), and the ids of the main tabs that show a file, of its own or in Files.
async function storedFiles(page: Page): Promise<{ beside: string[]; main: string[] }> {
  return page.evaluate(async () => {
    type Tab = { id: string; kind?: string };
    type Space = { main: { panes: { tabs: Tab[] }[] }; side: { tabs: Tab[] }; params: Record<string, { file?: unknown } | null> };
    const spaces = await window.maws.invoke('layout.get', { key: 'spaces' });
    const shown = spaces.ok ? (spaces.value.value as { shown: string | null } | null)?.shown : null;
    const read = shown == null ? null : await window.maws.invoke('layout.get', { key: `space.${shown}` as never });
    const space = read?.ok ? (read.value.value as Space | null) : null;
    if (space === null) return { beside: [], main: [] };
    const fileOf = (tab: Tab) => (typeof space.params[tab.id]?.file === 'string' ? [space.params[tab.id]!.file as string] : []);
    return {
      beside: space.side.tabs.flatMap(fileOf).sort(),
      main: space.main.panes.flatMap((pane) => pane.tabs.filter((tab) => tab.kind === 'file' || fileOf(tab).length > 0).map((tab) => tab.id)),
    };
  });
}

// Where the keyboard is, as the page says: in Go to file's field; or inside a file's text, answered as the key of the file
// view whose text holds it. Anywhere else (a tab's button among them) it answers where the keyboard is instead, which a
// failed wait on a key prints: the active element's tag, its role and `data-key`, whether it is a file view's body
// (`[data-file-keyboard]`) or the document's body, the key of the file view it is in, and whether the page has the focus.
const fieldHasKeyboard = (page: Page) => page.evaluate(() => document.activeElement?.matches('[data-files-filter]') ?? false);
const keyboardInText = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const key = active?.closest('[data-file-keyboard]')?.getAttribute('data-key') ?? null;
    if (active !== null && active.getAttribute('role') !== 'tab' && active.closest('.cm-content') !== null && key !== null) return key;
    const where = active === null ? 'no active element' : `<${active.tagName.toLowerCase()}> role=${active.getAttribute('role')} data-key=${active.getAttribute('data-key')}`;
    const what = active === document.body ? 'the document’s body' : active?.matches('[data-file-keyboard]') ? 'a file view’s body' : key !== null ? `inside the file view ${key}, not its text` : 'outside every file view';
    // Decision Log 19: and what happened to the requests for the keyboard, as files/finder.ts traced them
    const seam = (window as unknown as { __maws_keyboard?: { trace(): { at: number; taker: string; event: string; detail?: string }[] } }).__maws_keyboard;
    const trace = (seam?.trace() ?? []).map((entry) => `${entry.at} ${entry.taker.slice(entry.taker.lastIndexOf('/') + 1)} ${entry.event}${entry.detail ? `: ${entry.detail}` : ''}`);
    return `not in a file’s text: ${where}, ${what}; the page ${document.hasFocus() ? 'has' : 'lacks'} the focus; the trace:\n${trace.join('\n')}`;
  });

// ---- UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6): a session's file in its frame --

const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'; // Chromium's PDF viewer, beneath a PDF's frame

// What Chromium's PDF viewer draws under the frame of `url` (a token's URL, no fragment): per viewer frame beneath it, its
// toolbar's height (0 when hidden: the viewer always builds the element) and its document's title, read in the viewer's
// own page; or `NOT_READY` for a viewer frame whose `pdf-viewer` or toolbar is not built yet, a value no matcher of the
// scenes accepts, so a poll asks again (a throw would end the poll at once). A failure to run or parse the read still throws.
const NOT_READY = 'not ready' as const;
type ViewerRead = { toolbar: number; title: string } | typeof NOT_READY;
async function pdfViewerOf(maws: MawsLaunch, url: string): Promise<ViewerRead[]> {
  const reads = await maws.app.evaluate(
    async ({ BrowserWindow }, { url, viewer }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!;
      const script = `(() => {
        const element = document.querySelector('pdf-viewer');
        const toolbar = element && element.shadowRoot && element.shadowRoot.querySelector('viewer-toolbar');
        return JSON.stringify(toolbar ? { toolbar: toolbar.getBoundingClientRect().height, title: document.title } : null);
      })()`;
      const shown: ({ toolbar: number; title: string } | null)[] = [];
      for (const frame of win.webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith(viewer) && (f.parent?.url ?? '').startsWith(url))) shown.push(JSON.parse(String(await frame.executeJavaScript(script, true))) as { toolbar: number; title: string } | null);
      return shown;
    },
    { url, viewer: PDF_VIEWER },
  );
  return reads.map((read) => read ?? NOT_READY);
}

// How many pixels of a PDF frame are its page's black square (`minimalPdf`): drawn, not just framed.
const drawnMark = (p: Product, frame: Locator) => markPixels(p.maws.app, p.page, frame);
const DRAWN = 2_000; // pixels of the square, on a page fitted to a tab's width: tens of thousands; none on an error or blank page

// The page drawn in a file viewer's HTML frame, as Playwright reaches it (its own document, another origin).
async function frameOfViewer(page: Page, viewer: Locator): Promise<Frame> {
  const src = (await viewer.locator('[data-artifact-frame="html"]').getAttribute('src'))!;
  let found: Frame | undefined;
  await expect.poll(() => (found = page.frames().find((frame) => frame.url() === src)) !== undefined, { message: `a frame at ${src}` }).toBe(true);
  return found!;
}

// What the open seam received, less the file frames' own lines (`frame-decision`, `frame-entry`), which share its log.
const openedFiles = (p: Product) => readFileSync(p.scratch.openLog, { encoding: 'utf8', flag: 'a+' }).split('\n').filter((line) => line !== '' && !line.startsWith('frame-'));

// What the case compares before and after, to show the file's frame created nothing (B8; support/nothing-created.ts).
const snapshot = (p: Product) => created(p.page, p.maws.userData, p.scratch.appSessionId);

// UX wave U5b (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, M6): Review is one stack of
// sections, every changed file a section whose header sticks to the scroller's top while its diff is under it, and the
// hunk counter counts across the stack. Over the scratch repository's Uncommitted it counts six once the untracked files
// near the top are read: src/app.ts's three hunks, src/staged.ts's one, link-out's and scratch.txt's one each (big.log
// is past the per-file cap and is not counted, §F). Three things only a real layout shows are measured (Decision Log
// 15 e): the sticky header ("the place survives"); the toolbar's wrap by measure, at a set width ("split and unified…")
// or as drawn (every product scene through `openReview`); the View menu against its button inside the window ("split and
// unified…").
const SCRATCH_HUNKS = 6;

// ---- the #panel harness ----------------------------------------------------------------------------------------------------

type HarnessWindow = { __maws_harness?: { page?: string; panel?: PanelHarnessApi; code?: CodeHarnessApi } };
type Fn<T> = { [M in keyof T]: T[M] extends (...args: never[]) => unknown ? M : never }[keyof T];

class Harness {
  constructor(readonly maws: MawsLaunch) {}
  get page(): Page {
    return this.maws.page;
  }
  get region(): Locator {
    return this.page.locator('[data-region="panel"]');
  }

  static async open(maws: MawsLaunch): Promise<Harness> {
    const h = new Harness(maws);
    await h.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness !== undefined, null, { timeout: 15_000 });
    await h.page.evaluate(() => (location.hash = '#panel'));
    await h.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness?.page === 'panel', null, { timeout: 15_000 });
    await h.panel('ready');
    await h.panel('hydrated');
    return h;
  }

  panel<M extends Fn<PanelHarnessApi>>(method: M, ...args: Parameters<PanelHarnessApi[M]>): Promise<Awaited<ReturnType<PanelHarnessApi[M]>>> {
    return this.page.evaluate(([m, a]) => ((window as unknown as HarnessWindow).__maws_harness!.panel![m] as (...x: unknown[]) => unknown)(...a), [method, args] as const) as never;
  }
  code<M extends Fn<CodeHarnessApi>>(method: M, ...args: Parameters<CodeHarnessApi[M]>): Promise<Awaited<ReturnType<CodeHarnessApi[M]>>> {
    return this.page.evaluate(([m, a]) => ((window as unknown as HarnessWindow).__maws_harness!.code![m] as (...x: unknown[]) => unknown)(...a), [method, args] as const) as never;
  }
  review = (surface?: 'panel' | 'tab') => this.code('review', surface);
  expectQuietConsole(): void {
    expect(this.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  }
}

// A scratch repository for the test's body, with fake session A's record pointed at it (git takes a directory, so
// Review and the summary read it; `files.*` still judges A against the harness scenario's directory).
async function withScratch(h: Harness, body: (scratch: CodeScratch) => Promise<void>): Promise<void> {
  const scratch = buildCodeScratch();
  try {
    await h.panel('setSession', 'A', { directory: scratch.dir });
    await body(scratch);
  } finally {
    scratch.cleanup();
  }
}

// Review on Uncommitted over the scratch repository, `src/app.ts`'s section at the top and the counter on its first hunk.
async function reviewAppTs(h: Harness): Promise<void> {
  await openSurface(h.page, 'Review');
  const uncommitted = h.region.locator('[data-chip="uncommitted"]');
  await uncommitted.click();
  await expect(uncommitted).toHaveAttribute('aria-pressed', 'true');
  // UX wave U5b (card 1 at its default): the totals no longer name the scope; the pressed chip above them does. The word
  // cut (T356): nor "changed".
  await expect.poll(async () => (await h.review('panel'))?.header).toBe('5 files · +4 −0');
  await h.code('selectFile', 'src/app.ts', 'panel');
  await expect.poll(async () => (await h.review('panel'))?.hunk).toEqual({ index: 1, count: SCRATCH_HUNKS });
}

// The panel's Review at one of the harness's widths (UX wave U8b (M1): the width set is the width of the class in view,
// so it is set with Review, a wide tool, in view).
async function reviewAt(h: Harness, width: 280 | 640): Promise<void> {
  await h.panel('setWidth', width);
  await expect.poll(async () => Math.round((await h.region.boundingBox())?.width ?? 0), `Review at ${width} px`).toBe(width);
}

// A line too long for any of the harness's widths (invented words), and Wrap as drawn on it in scratch.txt's section,
// measured: wrapped, its row stands several times as high as the short line's row above it and nothing in the file's body
// scrolls sideways; unwrapped, it is one line high and the body scrolls sideways.
const LONG_LINE = `A long line for Wrap to fold: ${Array.from({ length: 40 }, (_, i) => `word${i + 1}`).join(' ')}.`;
async function expectWrap(h: Harness, wrapped: boolean, message: string): Promise<void> {
  await h.code('selectFile', 'scratch.txt', 'panel');
  const body = h.region.locator('[data-review-file="scratch.txt"] [data-review-body]');
  const drawn = () =>
    body.evaluate((el, long) => {
      const cells = Array.from(el.querySelectorAll<HTMLElement>('td')).filter((td) => td.querySelector('td') === null);
      // A cell's text without the add-a-comment widget, which the library draws inside the content cell of a wrapped
      // split row (its "+"), and in the number cell elsewhere.
      const textOf = (td: HTMLElement) => {
        const copy = td.cloneNode(true) as HTMLElement;
        for (const widget of Array.from(copy.querySelectorAll('.diff-add-widget-wrapper'))) widget.remove();
        return copy.textContent ?? '';
      };
      const longCell = cells.find((td) => textOf(td).includes(long));
      const shortCell = cells.find((td) => /^[+-]?\s*scratch$/.test(textOf(td).trim()));
      if (!longCell || !shortCell) return null;
      const overflow = Math.max(0, ...Array.from(el.querySelectorAll<HTMLElement>('*')).map((each) => (getComputedStyle(each).overflowX === 'visible' ? 0 : each.scrollWidth - each.clientWidth)));
      return { wraps: longCell.getBoundingClientRect().height >= 2 * shortCell.getBoundingClientRect().height, overflows: overflow > 0 };
    }, LONG_LINE.slice(0, 28));
  await expect.poll(drawn, { message }).toEqual({ wraps: wrapped, overflows: !wrapped });
}

test.describe('the #panel harness: Review’s layout by width', () => {
  test.use({ mawsEnv: HARNESS_ENV });
  test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));

  test('split and unified show the same hunks and Wrap toggles in each; the toolbar wraps by measure and Split needs room', async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async (scratch) => {
      writeFileSync(scratch.path('scratch.txt'), `scratch\n${LONG_LINE}\n`); // untracked: one hunk still, the totals unchanged
      await reviewAppTs(h);
      const review = h.region.locator('[data-review]');
      await reviewAt(h, 640);
      // one line where everything fits: the totals and the controls share it (measured)
      await expect.poll(async () => (await toolbarLayout(review)).lines, 'the toolbar on one line at 640 px').toBe(1);
      const wide = await toolbarLayout(review);
      expect(Math.abs(wide.totals.middle - wide.controls.middle), 'the totals beside the controls').toBeLessThanOrEqual(2);
      const unified = (await h.review('panel'))!;
      expect(unified.mode).toBe('unified');
      await h.code('setMode', 'split', 'panel');
      await expect.poll(async () => (await h.review('panel'))?.mode).toBe('split');
      const split = (await h.review('panel'))!;
      expect(split.hunk).toEqual(unified.hunk);
      expect(split.header).toBe(unified.header);
      expect(split.hunks).toEqual(unified.hunks);
      await expect(h.region.locator('[data-review-body] tr[data-state="diff"]').first(), 'split draws the rows').toBeVisible();

      // at 280 px (D9): below SPLIT_MIN_WIDTH the stack draws Unified, the stored choice kept; the View menu opens against
      // its button inside the window, its Split disabled with its reason; the toolbar wraps, the totals above the controls
      await reviewAt(h, 280);
      await expect.poll(async () => (await h.review('panel'))?.mode, 'unified where Split has no room').toBe('unified');
      await expect.poll(async () => (await toolbarLayout(review)).lines, 'the toolbar wraps at 280 px').toBe(2);
      const narrow = await toolbarLayout(review);
      expect(narrow.controls.top, 'the controls on the line under the totals').toBeGreaterThanOrEqual(narrow.totals.bottom - 0.5);
      expect(narrow.controls.right, 'the controls inside the toolbar').toBeLessThanOrEqual(narrow.bar.right + 0.5);
      const menuOpen = await expectViewMenuPlaced(review);
      await expect(menuOpen.locator('[data-review-view-item="split"]')).toHaveAttribute('aria-disabled', 'true');
      await expect(menuOpen.locator('[data-review-view-item="split"]')).toHaveAccessibleDescription('Split needs a wider column'); // board ticket 815
      await expect(menuOpen.locator('[data-review-view-item="unified"]')).toHaveAttribute('aria-checked', 'true');
      await h.page.keyboard.press('Escape');
      await expect(menuOpen).toHaveCount(0);
      // a closed menu gives its button the focus on a timer: on a loaded Mac that lands after the next menu opened and closes it
      const viewButton = review.locator('[data-review-view]');
      await expect(viewButton).toBeFocused();
      const toggleWrap = async (wrap: boolean) => {
        await h.code('toggleWrap', 'panel');
        await expect.poll(async () => (await h.review('panel'))?.wrap).toBe(wrap);
        await expect(viewButton).toBeFocused();
      };

      // Wrap in Unified at 280 px, measured on scratch.txt's long line: unwrapped it is one line high and its body scrolls
      // sideways; wrapped it takes several lines and nothing scrolls sideways
      await expectWrap(h, false, 'unified at 280 px without Wrap');
      await toggleWrap(true);
      await expectWrap(h, true, 'unified at 280 px with Wrap');
      await toggleWrap(false);
      await expectWrap(h, false, 'unified at 280 px with Wrap off again');

      // wide again, the stored choice is drawn; and Wrap in Split, the same measures
      await reviewAt(h, 640);
      await expect.poll(async () => (await h.review('panel'))?.mode, 'Split again at 640 px').toBe('split');
      await expectWrap(h, false, 'split at 640 px without Wrap');
      await toggleWrap(true);
      expect((await h.review('panel'))?.mode, 'Wrap keeps Split').toBe('split');
      await expectWrap(h, true, 'split at 640 px with Wrap');
      await toggleWrap(false);
      await expectWrap(h, false, 'split at 640 px with Wrap off again');
    });
    h.expectQuietConsole();
  });
});

// ---- the product in stub mode over the scratch repository ------------------------------------------------------------------

test.describe('the product in stub mode over a scratch repository', () => {
  // The owner, 2026-12-01: a trackpad pinch over a picture zooms it continuously, around the point under the pointer, as a
  // Ctrl or ⌘ scroll wheel does; a plain scroll still pans; and no pinch, over the picture or anywhere else, zooms the page
  // (its visual viewport) or the window (main's factor and the window's zoom store). The pinch is Chromium's own, made by
  // DevTools' `Input.synthesizePinchGesture` (a touchpad's, which the page hears as wheels with ctrlKey); the wheels are
  // Playwright's, a modifier held.
  // Scale review D scalpel-4#1: the lead keeps a basename's width (up to 40 characters) and the bar is one line high, so
  // in a narrow pane an image's zoom group and an SVG's Source ran past the bar's end, where the pane clips them.
  test('an image: a pinch zooms it smoothly around the pointer, a plain scroll pans and nothing else zooms, wherever the pinch is; in a narrow pane its zoom controls and Source stay inside the bar, the basename whole', async () => {
    test.setTimeout(120_000);
    const SQUARE = 'img/square.svg';
    const NAME = 'img/architecture-overview-diagram-v2.svg';
    await withProduct(
      async (p) => {
        await test.step('the pinch, the wheels and a plain scroll', async () => {
          const { page } = p;
          const viewer = await openInViewer(p, SQUARE);
          const stage = viewer.locator('[data-zoom-stage]');
          const img = viewer.locator('[data-image-view] img');
          const percent = viewer.locator('[data-zoom-percent]');
          await expect(img).toHaveCount(1);
          await expect(stage).toHaveAttribute('data-zoom', 'fit');
          await expect(percent).toHaveText(/^\d+%$/);
          const percentNow = async () => Number((await percent.textContent())!.slice(0, -1));
          const fitPercent = await percentNow();
          const scaleNow = async () => Number(await stage.getAttribute('data-zoom'));
          const windowZoom = async () => ({ visual: await page.evaluate(() => window.visualViewport?.scale ?? 1), factors: (await windowFactors(p.maws.app)).map((w) => w.factor), store: await zoomOfPage(page) });
          const before = await windowZoom();
          expect(before.visual).toBe(1);
          const cdp = await page.context().newCDPSession(page);
          const centreOf = async (target: Locator) => {
            const box = (await target.boundingBox())!;
            return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
          };
          const wheels = async (at: { x: number; y: number }, deltaY: number, events: number, key: 'Control' | 'Meta') => {
            await page.mouse.move(at.x, at.y);
            await page.keyboard.down(key);
            for (let i = 0; i < events; i++) await page.mouse.wheel(0, deltaY);
            await page.keyboard.up(key);
          };

          // a touchpad's pinch over the picture, spread to twice: the picture grows with it, off the ladder's rungs, the scale
          // read live and rounded; the page and the window as they were
          await cdp.send('Input.synthesizePinchGesture', { ...(await centreOf(stage)), scaleFactor: 2, gestureSourceType: 'mouse' });
          await expect(stage).not.toHaveAttribute('data-zoom', 'fit');
          await expect.poll(percentNow, { message: 'the pinch grew the picture' }).toBeGreaterThan(fitPercent * 1.3);
          const pinched = await scaleNow();
          expect([0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16], 'a scale between the rungs').not.toContain(pinched);
          await expect(percent).toHaveText(`${Math.round(pinched * 100)}%`);
          expect(await windowZoom(), 'the pinch zoomed neither the page nor the window').toEqual(before);

          // grown past the pane both ways (+ goes on to the next rung), a Ctrl wheel keeps the point under the pointer under it
          const overflows = () => stage.evaluate((el) => el.scrollWidth > el.clientWidth + 1 && el.scrollHeight > el.clientHeight + 1);
          for (let i = 0; i < 6 && !(await overflows()); i++) await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click();
          expect(await overflows(), 'the picture past the pane both ways').toBe(true);
          const stageBox = (await stage.boundingBox())!;
          const pointer = { x: Math.round(stageBox.x + stageBox.width * 0.3), y: Math.round(stageBox.y + stageBox.height * 0.6) };
          const under = async () => {
            const box = (await img.boundingBox())!;
            return { x: (pointer.x - box.x) / box.width, y: (pointer.y - box.y) / box.height, width: box.width, height: box.height };
          };
          const start = await under();
          const rung = await scaleNow();
          await wheels(pointer, -15, 4, 'Control');
          await expect.poll(scaleNow, { message: 'the wheel zoomed in' }).toBeGreaterThan(rung);
          await expect
            .poll(async () => {
              const now = await under();
              return Math.max(Math.abs(now.x - start.x) * now.width, Math.abs(now.y - start.y) * now.height);
            }, { message: 'the point under the pointer stays under it, within 2 px' })
            .toBeLessThan(2);

          // a plain scroll pans the stage and zooms nothing; ⌘ with the wheel zooms out
          const scale = await stage.getAttribute('data-zoom');
          const top = await stage.evaluate((el) => el.scrollTop);
          await page.mouse.move(pointer.x, pointer.y);
          await page.mouse.wheel(0, 80);
          await expect.poll(() => stage.evaluate((el) => el.scrollTop), { message: 'a plain scroll pans' }).toBeGreaterThan(top);
          await expect(stage).toHaveAttribute('data-zoom', scale!);
          await wheels(pointer, 30, 2, 'Meta');
          await expect.poll(scaleNow, { message: '⌘ and the wheel zoomed out' }).toBeLessThan(Number(scale));

          // Fit is as it was
          await viewer.getByRole('button', { name: 'Fit', exact: true }).click();
          await expect(stage).toHaveAttribute('data-zoom', 'fit');
          await expect(percent).toHaveText(`${fitPercent}%`);

          // a pinch and a Ctrl wheel anywhere else (over the session's transcript) zoom nothing: not the picture, not the page,
          // not the window
          const elsewhere = await centreOf(page.locator('[data-region="main"]'));
          await cdp.send('Input.synthesizePinchGesture', { ...elsewhere, scaleFactor: 2, gestureSourceType: 'mouse' });
          await wheels(elsewhere, -40, 4, 'Control');
          await expect(stage).toHaveAttribute('data-zoom', 'fit');
          expect(await windowZoom(), 'a pinch elsewhere zoomed neither the page nor the window').toEqual(before);
          await cdp.detach();
        });

        await test.step('a narrow pane', async () => {
          const viewer = await openInViewer(p, NAME);
          await expect(viewer.locator('[data-image-view] img')).toHaveCount(1);
          await viewer.evaluate((el: HTMLElement) => (el.style.width = '420px')); // a split pane's width
          const frame = (await viewer.boundingBox())!;
          expect(Math.round(frame.width)).toBe(420);
          for (const name of ['Zoom out', 'Zoom in', 'Actual size', 'Fit', 'Source']) {
            const box = (await viewer.getByRole('button', { name, exact: true }).boundingBox())!;
            expect(box.x + box.width, `${name} inside the pane`).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
          }
          const name = viewer.locator('[data-path-name]');
          const shown = await name.evaluate((el) => ({ width: el.getBoundingClientRect().width, needed: el.scrollWidth }));
          expect(shown.width, 'the basename drawn whole').toBeGreaterThanOrEqual(shown.needed - 0.5);
          // narrower than the zoom group itself (review round 1): the group wraps among its own buttons
          const group = viewer.getByRole('group', { name: 'Zoom' });
          const intrinsic = await group.evaluate((el: HTMLElement) => {
            const probe = el.cloneNode(true) as HTMLElement;
            probe.style.cssText = 'position:absolute;visibility:hidden;width:max-content;flex-wrap:nowrap';
            document.body.append(probe);
            const width = probe.getBoundingClientRect().width;
            probe.remove();
            return width;
          });
          const narrow = Math.floor(intrinsic * 0.7);
          await viewer.evaluate((el: HTMLElement, width) => (el.style.width = `${width}px`), narrow);
          const tight = (await viewer.boundingBox())!;
          expect(Math.round(tight.width)).toBe(narrow);
          for (const name of ['Zoom out', 'Zoom in', 'Actual size', 'Fit', 'Source']) {
            const box = (await viewer.getByRole('button', { name, exact: true }).boundingBox())!;
            expect(box.x, `${name} starts inside the pane at ${narrow} px`).toBeGreaterThanOrEqual(tight.x - 0.5);
            expect(box.x + box.width, `${name} inside the pane at ${narrow} px`).toBeLessThanOrEqual(tight.x + tight.width + 0.5);
          }
          await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click();
          await expect(viewer.locator('[data-zoom-stage]')).not.toHaveAttribute('data-zoom', 'fit');
          await viewer.getByRole('button', { name: 'Fit', exact: true }).click();
          await expect(viewer.locator('[data-zoom-stage]')).toHaveAttribute('data-zoom', 'fit');
          await viewer.getByRole('button', { name: 'Source', exact: true }).click();
          await expect(viewer.locator('[data-code-view] .cm-content')).toContainText(SVG_TEXT);
        });
      },
      (scratch) => {
        writeFileSync(scratch.path(SQUARE), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#d0d0d0"/><rect x="40" y="110" width="30" height="30" fill="#303030"/></svg>\n');
        writeFileSync(scratch.path(NAME), readFileSync(scratch.path('img/label.svg')));
      },
    );
  });

  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6; B1, B3, B8). An HTML file by a path
  // is drawn in the artifact store's sandboxed frame, alone: its inline script runs, the stylesheet and the script beside it
  // are not loaded and one line under the bar says so (card 2). A PDF a session's path names is drawn in its own tab by
  // Chromium's viewer, from a token whose URL ends in the file's name; its toolbar is hidden in a tab of Files and shown in a
  // tab of the file's own (card 4); a tab that moves keeps its frame, the page it was read to with it (session tabs,
  // Binding 1); Open externally is the bar's; no artifact is made. The ranges a video and a sound are read by are
  // e2e/deliverables.spec.ts's ("a token's requests").
  test("a session's files in their frames: an HTML file runs its own script without the files beside it, and says so; a PDF is drawn by Chromium's viewer with no toolbar beside the chat, keeps its frame moved to the main area, and shows the toolbar in a tab of its own; nothing new in the Library", async () => {
    test.setTimeout(120_000);
    await withProduct(
      async (p) => {
        const before = await snapshot(p);
        await test.step('an HTML file', async () => {
          const viewer = await openInViewer(p, 'web/page.html');
          await expect(viewer).toHaveAttribute('data-frame', 'html');
          const pageFrame = await frameOfViewer(p.page, viewer);
          await expect(pageFrame.locator('#marker'), 'its inline script ran').toHaveText('SCRIPT_RAN');
          await expect(viewer.locator('[data-beside-files]'), 'the line under the bar').toHaveText('Shown without the files beside it');
          expect(await pageFrame.evaluate(() => getComputedStyle(document.getElementById('marker')!).color), 'the stylesheet beside it is not loaded').not.toBe('rgb(255, 0, 0)');
          expect(await pageFrame.evaluate(() => document.documentElement.dataset.external ?? 'none'), 'nor the script beside it').toBe('none');
        });

        await test.step('a PDF', async () => {
          const path = p.scratch.path('doc.pdf');
          const viewer = await openInViewer(p, 'doc.pdf');
          await expect(viewer).toHaveAttribute('data-kind', 'frame');
          await expect(viewer).toHaveAttribute('data-frame', 'pdf');
          await expect(viewer.locator('[data-external-row]')).toHaveCount(0);
          const frame = viewer.locator('[data-artifact-frame="pdf"]');
          await expect(frame, 'a token and the file’s name, with the side tab’s fragment').toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/doc\.pdf#toolbar=0&navpanes=0$/);
          const side = (await frame.getAttribute('src'))!;
          const url = side.slice(0, side.indexOf('#'));
          await expect.poll(async () => (await pdfViewerOf(p.maws, url)).map((shown) => (shown === NOT_READY ? shown : shown.toolbar)), { message: 'Chromium’s viewer in the frame, drawing no toolbar beside the chat' }).toEqual([0]);
          await expect.poll(() => drawnMark(p, frame), { timeout: 15_000, message: 'the page drawn: its black square' }).toBeGreaterThan(DRAWN);

          // Open externally in the bar, above the frame, handing the file itself to the system
          const open = viewer.getByRole('button', { name: 'Open externally', exact: true });
          const [button, drawn] = [(await open.boundingBox())!, (await frame.boundingBox())!];
          expect(button.y + button.height, 'the button above the frame, in the bar').toBeLessThanOrEqual(drawn.y + 0.5);
          await open.click();
          await expect.poll(() => openedFiles(p)).toEqual([path]);

          // moved to the main area: the same tab and the same frame element, with the fragment it was given
          await frame.evaluate((element) => void ((element as unknown as { u6b2Side?: boolean }).u6b2Side = true));
          await sideColumn(p.page).locator(`[data-files-tab][data-file="${path}"] [data-move-to-main]`).click();
          const inMain = p.page.locator(`[data-region="main"] [data-file-viewer][data-path="${path}"] [data-artifact-frame="pdf"]`);
          await expect(inMain, 'the frame in the main area, its URL as it was').toHaveAttribute('src', side, { timeout: 20_000 });
          expect(await inMain.evaluate((element) => (element as unknown as { u6b2Side?: boolean }).u6b2Side === true), 'the same frame element').toBe(true);
          await expect.poll(() => drawnMark(p, inMain), { timeout: 15_000, message: 'the page drawn in the main area' }).toBeGreaterThan(DRAWN);

          // a tab of the file's own (that tab closed, the file ⌘-clicked in the tree): the main area's fragment, the viewer's
          // toolbar shown and titled with the file's name
          await mainTab(p.page, 'doc.pdf').getByRole('button', { name: 'Close doc.pdf', exact: true }).click();
          await expect(inMain).toHaveCount(0);
          await (await reveal(p, 'doc.pdf')).click({ modifiers: ['Meta'] });
          await expect(mainTabById(p.page, `file:${await localRef(p.page)}:${path}`), 'a main tab of the file').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
          await expect(inMain, 'the main area’s fragment').toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/doc\.pdf#navpanes=0$/, { timeout: 20_000 });
          const own = (await inMain.getAttribute('src'))!;
          await expect.poll(async () => (await pdfViewerOf(p.maws, own.slice(0, own.indexOf('#')))).map((shown) => (shown === NOT_READY ? shown : [shown.toolbar > 0, shown.title])), { message: 'the viewer’s toolbar, titled with the file’s name' }).toEqual([[true, 'doc.pdf']]);
          await expect.poll(() => drawnMark(p, inMain), { timeout: 15_000, message: 'the page drawn in the file’s own tab' }).toBeGreaterThan(DRAWN);
        });

        // nothing created: the Library, the session's artifacts and every artifact as they were, and nothing written
        // under the profile's artifacts folder
        expect(await snapshot(p), 'nothing created').toEqual(before);
      },
      (scratch) => {
        writeFileSync(scratch.path('doc.pdf'), minimalPdf());
        mkdirSync(scratch.path('web'));
        writeFileSync(scratch.path('web/page.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Styled page</title><link rel="stylesheet" href="style.css"><script src="app.js"></script></head><body><p id="marker">waiting</p><script>document.getElementById("marker").textContent = "SCRIPT_RAN";</script></body></html>');
        writeFileSync(scratch.path('web/style.css'), '#marker { color: rgb(255, 0, 0); }\n');
        writeFileSync(scratch.path('web/app.js'), 'document.documentElement.dataset.external = "ran";\n');
      },
      // the page's own console: the stylesheet and the script beside it, each refused by the frame's CSP; nothing else (in
      // the pinned Electron's wording, "Loading the … '<url>' violates", which replaced Chromium's "Refused to load the …")
      { frames: [/^maws-artifact:\/\/[0-9a-f]{32}\/page\.html Loading the stylesheet '[^']*\/style\.css' violates the following Content Security Policy directive: "style-src /, /^maws-artifact:\/\/[0-9a-f]{32}\/page\.html Loading the script '[^']*\/app\.js' violates the following Content Security Policy directive: "script-src /] },
    );
  });

  test('Review Uncommitted matches numstat and lists the untracked files; Open file lands at the first changed line, highlighted, and a second Open moves the line', async () => {
    test.setTimeout(120_000);
    await withProduct(async (p) => {
      const review = await openReview(p);
      const sum = numstat(p.scratch);
      expect(sum).toEqual({ files: 2, added: 4, removed: 0 });
      // UX wave U5b-2 (§I; Decision Log 29, 4): the new files' lines are counted (scratch.txt's one line and link-out's
      // target, one line), and big.log, past the per-file cap, is named after the totals; the scope is the pressed chip's
      await expect(review.locator('[data-review-header]')).toHaveText(`5 files · +${sum.added + 2} −${sum.removed} · 1 untracked not counted`); // the word cut (T356, N35)
      // every file a section, in the list's order: its kind, and its counts (a new file +N alone, an untracked one too once
      // counted; big.log, not counted, none)
      const rows = await review.locator('[data-review-stack] > [data-review-file]').evaluateAll((sections) =>
        sections.map((s) => ({ path: s.getAttribute('data-review-file'), kind: s.getAttribute('data-kind'), counts: s.querySelector('[data-review-counts]')?.textContent?.replace(/\s+/g, ' ').trim() ?? null })),
      );
      expect(rows).toEqual([
        { path: 'src/app.ts', kind: 'modified', counts: '+3 −0' },
        { path: 'src/staged.ts', kind: 'added', counts: '+1' },
        { path: 'big.log', kind: 'untracked', counts: null },
        { path: 'link-out', kind: 'untracked', counts: '+1' },
        { path: 'scratch.txt', kind: 'untracked', counts: '+1' },
      ]);
      await expect.poll(() => hunkCounter(review)).toEqual({ index: 1, count: SCRATCH_HUNKS });
      const staged = await selectReviewFile(review, 'src/staged.ts');
      await expect(staged.locator('[data-review-badge]')).toHaveText('Added');
      // P5 O7 M8: an untracked file is read as Source control reads it (`git.diff`'s untracked scope, what `git add` would
      // stage), so it shows as added: its one hunk drawn, no note
      const scratch = await selectReviewFile(review, 'scratch.txt');
      await expect(scratch.locator('[data-review-badge]')).toHaveText('Untracked');
      await expect(scratch.locator('[data-review-body] table').first()).toBeVisible();
      await expect(scratch.locator('[data-review-body]')).toContainText('scratch');
      await expect(review.locator('[data-review-note]')).toHaveCount(0);
      // a symlink diffs as git shows one (mode 120000): its one added line is the target's path, never the target's content
      const link = await selectReviewFile(review, 'link-out');
      await expect(link.locator('[data-review-body]')).toContainText(p.scratch.outsideFile);
      await expect(link.locator('[data-review-body]')).not.toContainText('outside the repository');
      // big.log (20 MiB, one hunk of 327,680 added lines) is past Review's file cap: it says so and offers the file
      const big = await selectReviewFile(review, 'big.log');
      await expect(big.locator('[data-review-too-large]')).toHaveText('Diff too large to display. Open the file', { timeout: 30_000 });
      await expect(big.locator('[data-review-body] table'), 'no diff drawn').toHaveCount(0);
      await expect(review.locator('[data-review-note]')).toHaveCount(0);

      // Open file, on the hunk the counter is at
      const strip = await stripIds(p.page);
      const app = await selectReviewFile(review, 'src/app.ts');
      await expect.poll(() => hunkCounter(review)).toEqual({ index: 1, count: SCRATCH_HUNKS });
      await app.locator('[data-open-file]').click();
      await expectLandedOn(p.page, '// added at line 5');
      const viewer = p.page.locator(`[data-file-viewer][data-path="${p.scratch.path('src/app.ts')}"]`);
      await expect(viewer.locator('[data-code-view]')).toHaveAttribute('data-language', 'TypeScript');
      // A keyword token painted with --code-keyword (the grammar loads after the first paint).
      await expect
        .poll(() =>
          viewer.evaluate((root) => {
            const probe = document.createElement('span');
            probe.style.color = 'var(--code-keyword)';
            root.append(probe);
            const want = getComputedStyle(probe).color;
            probe.remove();
            const keyword = Array.from(root.querySelectorAll<HTMLElement>('.cm-content span')).find((span) => span.textContent === 'export');
            return keyword ? getComputedStyle(keyword).color === want : false;
          }),
        )
        .toBe(true);
      // UX wave U6b-1: the file opens beside the chat, in Review's place in its group (one tab in view per group); Review's
      // tab stays in the strip, and brings Review back on its hunk
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${p.scratch.path('src/app.ts')}"]`)).toBeVisible();
      const reviewTab = sideTab(sideColumn(p.page), /^Review/);
      await expect(reviewTab, 'Review’s tab still in its strip').toHaveCount(1);
      await reviewTab.click();
      await review.getByRole('button', { name: 'Next hunk' }).click();
      await expect.poll(async () => (await hunkCounter(review))?.index).toBe(2);
      await app.locator('[data-open-file]').click(); // the counter's hunk, in this file
      await expectLandedOn(p.page, '// added at line 14');
      await expect(p.page.locator('[data-file-viewer]')).toHaveCount(1);
      await expect(sideFileTab(p.page, 'app.ts'), 'one side tab of the file').toHaveCount(1);
      await expect(reviewTab).toHaveCount(1);
      expect(await stripIds(p.page), 'no main file tab').toEqual(strip);
      await expect.poll(() => storedFiles(p.page), { message: 'one side tab of the file is stored, and no main file tab' }).toEqual({ beside: [p.scratch.path('src/app.ts')], main: [] });
    });
  });

  // X-072 (the U5b execution document's §F; M4): the place is the file and the line at the reading edge, kept through
  // whatever moves around it: a section drawn above it, another tool, a resize, a wheel's momentum. What a held scroll bar
  // and the gesture's window decide is Stack.test.tsx's.
  test('the place survives: the same file and line at the top after git.changed draws a file above it, another tool, a resize and a wheel’s momentum', async () => {
    test.setTimeout(150_000); // the scene, and a lost file event's 65 s
    const added = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} added for the scene.`).join('\n');
    const lengthen = (scratch: CodeScratch, file: string) => writeFileSync(scratch.path(file), `${readFileSync(scratch.path(file), 'utf8')}${added}\n`);
    await withProduct(
      async (p) => {
        await shortWindow(p); // so the stack scrolls
        const review = await openReview(p);
        await expect.poll(() => sectionPaths(review)).toEqual(['notes/guide.md', 'src/app.ts', 'src/staged.ts', 'big.log', 'link-out', 'scratch.txt']);
        const stack = review.locator('[data-review-stack]');
        // the window resized, and the page laid out at its new size before the place is read
        const resize = async (width: number, height: number) => {
          const inner = () => p.page.evaluate(() => [window.innerWidth, window.innerHeight]);
          const was = await inner();
          await p.maws.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height), [width, height] as const);
          await expect.poll(() => p.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), `the window at ${width} × ${height}`).toEqual([width, height]);
          await expect.poll(async () => JSON.stringify(await inner()) !== JSON.stringify(was), 'the page at its new size').toBe(true);
        };

        // scrolled by hand into src/app.ts's diff: its header sticks over its body (measured)
        await scrollIntoSection(review, 'src/app.ts', 150);
        await expect(reviewSection(review, 'src/app.ts').locator('[data-review-body] table').first()).toBeVisible();
        const read = await settledTop(review);
        expect(read.path).toBe('src/app.ts');
        expectHeaderSticks(read, 'src/app.ts read in its middle');

        // a change above the place: README.md's section is drawn before every other (up to 65 s: a lost file event is found
        // by the shown root's timed re-read, once a minute on a Mac with no recent miss)
        lengthen(p.scratch, 'README.md');
        await expect(reviewSection(review, 'README.md')).toHaveCount(1, { timeout: 65_000 });
        expect((await sectionPaths(review))[0], 'the new section stands above the place').toBe('README.md');
        await expectPlaceAtTop(review, read, 'the same file and line at the top after the refresh');

        // the Files tool shown in Review's place, then Review again
        await openSurface(p.page, 'Files');
        await expect(surface(p.page, 'files').locator('[role="treeitem"]').first()).toBeVisible();
        await openSurface(p.page, 'Review');
        await expectPlaceAtTop(review, read, 'the same file and line after Files was shown');
        await resize(1100, 540);
        await expectPlaceAtTop(review, read, 'the same file and line after a resize');

        // further into the file, then a wheel's momentum: a series of wheel events over the stack, each smaller than the last;
        // then a resize
        await scrollIntoSection(review, 'src/app.ts', 270);
        const deeper = await settledTop(review);
        const box = (await stack.boundingBox())!;
        await p.page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.6);
        for (const delta of [-40, -30, -24, -18, -12, -8, -4, -2, -1]) {
          await p.page.mouse.wheel(0, delta);
          await p.page.waitForTimeout(16);
        }
        const wheeled = await settledTop(review);
        expect({ path: wheeled.path, row: wheeled.row }, 'the wheel moved the place').not.toEqual({ path: deeper.path, row: deeper.row });
        await resize(1280, 460);
        await expectPlaceAtTop(review, wheeled, 'the same file and line after the wheel and a resize');
      },
      (scratch) => lengthen(scratch, 'notes/guide.md'),
    );
  });

  test('the Files tree, the viewer and Review use tokens only in both themes', async () => {
    test.setTimeout(120_000);
    await withProduct(async (p) => {
      for (const theme of ['dark', 'light'] as const) {
        await menu(p.maws, `theme.${theme}`);
        await expect(p.page.locator('html')).toHaveAttribute('data-theme', theme);
        for (const [file, ready] of [
          ['src/app.ts', '[data-code-view] .cm-line'],
          ['README.md', '[data-markdown-view] h1'],
          ['img/dot.png', '[data-image-view] img'],
        ] as const) {
          const viewer = await openInViewer(p, file);
          await expect(viewer.locator(ready).first()).toBeVisible();
          // the scan covers the tree's column beside the file, with its Changed group, letters and dots
          await expect(p.panel.locator('[data-files-tree][data-place="beside"]')).toBeVisible();
          await expect(p.panel.locator('[data-tool="files"] [data-changed-row]').first()).toBeVisible();
          expect(await otherThemeColours(p.page), `${theme}: the tree with the Changed group and its marks beside ${file}`).toEqual([]);
        }
        const review = await openReview(p);
        await expect(review.locator('[data-review-body] table').first()).toBeVisible();
        expect(await otherThemeColours(p.page), `${theme}: Review over the stack`).toEqual([]);
      }
    });
  });
});

// ---- UX wave U8c-2 (§L, scene 1): the card and the code surfaces follow the agent -------------------------------------
// docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md. A session discovered from a transcript of
// invented rows in a scratch engine store, over a scratch repository with a worktree under `.claude/worktrees/`. No
// engine runs: a move by `cd` is rows appended with another `cwd` (the engine's rows then keep the launch branch); a move
// by the tool is the transcript and its folder renamed into the worktree's project folder with a `relocated` row and a
// row there, as the engine does (engine 2.1.322, cli.pretty.js:381469-381548). Every step settles on what the screen
// shows (a row's text, a mark, a listed file), never on two reads agreeing or on a read taken straight after a layout
// change.

// The app id of the session the index lists for the engine's session id, once it does.
async function indexedSession(page: Page, sid: string): Promise<string> {
  const find = () =>
    page.evaluate(async (sid) => {
      const listed = await window.maws.invoke('session.list', {});
      if (!listed.ok) throw new Error(listed.error.message);
      return listed.value.sessions.find((r) => r.engineSessionId === sid)?.appId ?? null;
    }, sid);
  await expect.poll(find, { timeout: 20_000, message: 'the session is indexed' }).not.toBeNull();
  return (await find())!;
}

test.describe('the product over a session discovered from its transcript', () => {
  test('the card and the code surfaces follow the agent', async () => {
    const repo = await ScratchRepo.create({ sentinels: false });
    const store = await StoreFixture.create();
    const answers = mkdtempSync(join(tmpdir(), 'maws-u8c2-shell-')); // the terminals' answers, outside both checkouts
    let asked = 0;
    let maws: MawsLaunch | null = null;
    try {
      const sid = '5e551011-0000-4000-8000-0000000000d1';
      const worktree = await repo.addManagedWorktree('w1');
      // The repository as the engine leaves one it makes a managed worktree in: its runtime-exclude block (which MAWS
      // writes too, RUNTIME_EXCLUDE_BLOCK in src/services/git/worktrees.ts) excludes `.claude/worktrees/`, so the main
      // checkout does not read the worktree's folder as an untracked `.claude/`
      mkdirSync(repo.path('.git/info'), { recursive: true });
      appendFileSync(repo.path('.git/info/exclude'), '**/.claude/worktrees/\n');
      // One change in each checkout, so Review and Source control say which checkout they read.
      writeFileSync(repo.path('README.md'), 'hello\nchanged in the repository\n');
      writeFileSync(join(worktree, 'worktree-note.txt'), 'made in the worktree\n');
      let turn = 0;
      let parent: string | null = null;
      const row = (cwd: string, gitBranch: string, text: string) => {
        const uuid = `u8c-${String(++turn).padStart(4, '0')}`;
        const made = { type: 'user', uuid, parentUuid: parent, cwd, gitBranch, sessionId: sid, timestamp: `2026-11-13T10:${String(turn).padStart(2, '0')}:00.000Z`, message: { role: 'user', content: text } };
        parent = uuid;
        return made;
      };
      const lines = (rows: object[]) => rows.map((r) => `${JSON.stringify(r)}\n`).join('');
      let transcript = await store.addTranscript(repo.root, sid, [row(repo.root, 'main', 'Written in the repository')]);
      writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: { [repo.root]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: '', CLAUDE_CONFIG_DIR: store.configHome, MAWS_HARNESS: '0' } });
      const { page } = maws;
      const appId = await indexedSession(page, sid);
      // Every record the window is sent for the session from here on, and any removal: the row is never absent.
      await page.evaluate((id) => {
        const seen: string[] = [];
        (window as unknown as { __u8c2: string[] }).__u8c2 = seen;
        window.maws.on('session.changed', ({ record }) => void (record.appId === id && seen.push(record.archived ? 'archived' : 'listed')));
        window.maws.on('session.removed', ({ appSessionId }) => void (appSessionId === id && seen.push('removed')));
      }, appId);
      const sessionRow = () => sidebarRow(page, { appSessionId: appId });
      await (await sessionRow()).click();

      const moved = `moved from ${basename(repo.root)}`;
      const card = () => unfoldSessionCard(page, 'Environment');
      const folderRow = () => sessionCard(page, 'Environment').getByTestId('card-folder');
      const movedFrom = () => sessionCard(page, 'Environment').getByTestId('moved-from');
      const branchRow = (branch: string) => sessionCard(page, 'Environment').getByText(`⎇ ${branch}`, { exact: true });
      const mark = async () => (await sessionRow()).getByRole('img', { name: 'Worktree', exact: true });
      const review = async () => {
        await openSurface(page, 'Review');
        const body = surface(page, 'review').locator('[data-review]');
        const uncommitted = body.locator('[data-chip="uncommitted"]');
        await expect(uncommitted).toBeVisible({ timeout: 20_000 });
        if ((await uncommitted.getAttribute('aria-pressed')) !== 'true') await uncommitted.click();
        await expect(uncommitted).toHaveAttribute('aria-pressed', 'true');
        return body;
      };
      const reviewRow = (body: Locator, path: string) => reviewSection(body, path); // UX wave U5b: a file is a section of the stack
      const firstRoot = async () => {
        await openSurface(page, 'Files');
        return surface(page, 'files').locator('[role="treeitem"][data-kind="root"]').first();
      };
      const sourceControl = async () => {
        await openSurface(page, 'Source control');
        return surface(page, 'source-control');
      };
      // UX wave U5b-2: Source control is a page that reads only; its Where line names the checkout (the session's folder as
      // its title, "· worktree" for a linked one) and its Uncommitted line counts that checkout's changed files.
      const where = (tool: Locator) => tool.locator('[data-scm-where]');
      const uncommittedCount = (tool: Locator) => tool.locator('[data-scm-uncommitted] [data-scm-count]');
      // The terminals: a tab of the side column's strip by its id, its worktree warning when in view.
      const shownTab = () => sideColumn(page).locator('section[data-side-group]:has([data-surface="terminal"]) [data-side-strip] [data-tab-id]:has([role="tab"][aria-selected="true"])');
      const showTerminal = async (tabId: string) => {
        await openSurface(page, 'Terminal');
        await sideColumn(page).locator(`[data-side-strip] [data-tab-id="${tabId}"] [role="tab"]`).click();
        await expect(shownTab()).toHaveAttribute('data-tab-id', tabId);
        return surface(page, 'terminal').getByRole('status', { name: 'worktree warning' });
      };
      // The shown terminal's own shell asked where it runs: an invented marker and `pwd -P` typed into it, its answer
      // written to a file outside both checkouts (the terminal draws on a canvas). A tab whose shell never starts, or
      // whose spawn stays pending, never answers. A keystroke lost to a focus the click had not yet given is typed again.
      const shellAnswer = async () => {
        const file = join(answers, `answer-${++asked}.txt`);
        const marker = `U8C2-SHELL-${asked}`;
        const said = () => (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');
        await expect(surface(page, 'terminal').getByText('Starting shell…', { exact: true }), 'the shell has started').toHaveCount(0, { timeout: 20_000 });
        await expect(async () => {
          await surface(page, 'terminal').locator('[data-testid="terminal-surface"]').filter({ visible: true }).click();
          await page.keyboard.type(`printf '%s:%s\\n' ${marker} "$(pwd -P)" > '${file}'\n`);
          await expect.poll(said, { timeout: 5_000 }).toMatch(new RegExp(`^${marker}:`));
        }).toPass({ timeout: 30_000 });
        return said().slice(marker.length + 1);
      };
      const append = (rows: object[]) => appendFileSync(transcript, lines(rows));

      // At the launch folder: the card names the repository, nothing says moved, no mark; Files' root and Review are the
      // repository's. A terminal is opened here, before any move.
      await card();
      await expect(folderRow()).toHaveText(repo.root, { timeout: 20_000 });
      await expect(branchRow('main')).toBeVisible({ timeout: 20_000 });
      await expect(movedFrom()).toHaveCount(0);
      await expect(await mark()).toHaveCount(0);
      await openSurface(page, 'Terminal');
      await expect(shownTab()).toHaveCount(1);
      const before = (await shownTab().getAttribute('data-tab-id'))!;
      expect(await shellAnswer(), 'the first terminal’s shell runs in the repository').toBe(repo.root);
      await expect(surface(page, 'terminal').getByRole('status', { name: 'worktree warning' })).toHaveCount(0);

      // `cd` into the worktree.
      append([row(worktree, 'main', 'Working in the worktree')]);
      await card();
      await expect(folderRow(), 'the folder row names the worktree').toHaveText(worktree, { timeout: 20_000 });
      await expect(movedFrom()).toHaveText(moved);
      await expect(movedFrom(), 'the launch folder whole, its tooltip and description').toHaveAccessibleDescription(repo.root);
      await expect(branchRow('worktree-w1'), 'the branch git reports at the worktree').toBeVisible({ timeout: 20_000 });
      let body = await review();
      await expect(reviewRow(body, 'worktree-note.txt'), 'Review lists the worktree’s change').toBeVisible({ timeout: 20_000 });
      await expect(reviewRow(body, 'README.md'), 'and not the repository’s').toHaveCount(0);
      let root = await firstRoot();
      await expect(root).toHaveAttribute('data-path', worktree, { timeout: 20_000 });
      await expect(root).toContainText('working folder');
      let scm = await sourceControl();
      await expect(where(scm), 'the page reads the worktree (its path the Where line’s tip, the word cut N57)').toHaveAccessibleDescription(worktree, { timeout: 20_000 });
      await expect(where(scm).locator('[data-scm-where-branch]')).toHaveText('⎇ worktree-w1');
      await expect(where(scm).locator('[data-scm-where-worktree]')).toHaveText('· worktree');
      await expect(uncommittedCount(scm), 'its one change, worktree-note.txt, and not the repository’s').toHaveText('1');
      await expect(await showTerminal(before), 'the terminal opened before stays in the repository').toContainText(`This terminal is in ${repo.root}; the session now runs in ${worktree}.`);
      expect(await shellAnswer(), 'and its shell is still there').toBe(repo.root);
      await sideColumn(page).locator('section[data-side-group]:has([data-surface="terminal"]) [data-side-strip]').getByRole('button', { name: 'Add a tool', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
      await expect(shownTab()).not.toHaveAttribute('data-tab-id', before);
      const after = (await shownTab().getAttribute('data-tab-id'))!;
      expect(await shellAnswer(), 'a new terminal’s shell starts in the worktree').toBe(worktree);
      await expect(surface(page, 'terminal').getByRole('status', { name: 'worktree warning' }), 'and warns of nothing').toHaveCount(0);
      await expect(await mark(), 'the sidebar row carries the worktree mark').toBeVisible({ timeout: 20_000 });

      // `cd` back into the repository: all of it returns, the mark included.
      append([row(repo.root, 'main', 'Back in the repository')]);
      await card();
      await expect(folderRow()).toHaveText(repo.root, { timeout: 20_000 });
      await expect(movedFrom()).toHaveCount(0);
      await expect(branchRow('main')).toBeVisible({ timeout: 20_000 });
      body = await review();
      await expect(reviewRow(body, 'README.md')).toBeVisible({ timeout: 20_000 });
      await expect(reviewRow(body, 'worktree-note.txt')).toHaveCount(0);
      root = await firstRoot();
      await expect(root).toHaveAttribute('data-path', repo.root, { timeout: 20_000 });
      await expect(root, 'the session’s own folder is its name alone (the word cut, T314)').not.toContainText('directory');
      scm = await sourceControl();
      await expect(where(scm), 'the page reads the repository again').toHaveAccessibleDescription(repo.root, { timeout: 20_000 });
      await expect(where(scm).locator('[data-scm-where-branch]')).toHaveText('⎇ main');
      await expect(where(scm).locator('[data-scm-where-worktree]'), 'no worktree word').toHaveCount(0);
      await expect(uncommittedCount(scm), 'its one change, README.md').toHaveText('1');
      await expect(await showTerminal(before), 'the first terminal is where the session is again').toHaveCount(0);
      await expect(await showTerminal(after), 'the second says it is in the worktree').toContainText(`This terminal is in ${worktree}; the session now runs in ${repo.root}.`);
      expect(await shellAnswer(), 'where its shell still is').toBe(worktree);
      await expect(await mark()).toHaveCount(0, { timeout: 20_000 });

      // The tool's way: the transcript and its folder renamed into the worktree's project folder, a `relocated` row and a
      // row there. The same card and the same mark; then back the same way.
      const moveTranscript = (to: string, branch: string, text: string) => {
        const project = join(store.paths.projects, slugOf(to));
        const target = join(project, `${sid}.jsonl`);
        mkdirSync(project, { recursive: true });
        renameSync(transcript, target);
        if (existsSync(join(dirname(transcript), sid))) renameSync(join(dirname(transcript), sid), join(project, sid));
        transcript = target;
        append([{ type: 'relocated', relocatedCwd: to, sessionId: sid }, row(to, branch, text)]);
      };
      moveTranscript(worktree, 'worktree-w1', 'Entered the worktree with the tool');
      await card();
      await expect(folderRow()).toHaveText(worktree, { timeout: 20_000 });
      await expect(movedFrom()).toHaveText(moved);
      await expect(branchRow('worktree-w1')).toBeVisible({ timeout: 20_000 });
      await expect(await mark()).toBeVisible({ timeout: 20_000 });
      moveTranscript(repo.root, 'main', 'Left the worktree with the tool');
      await card();
      await expect(folderRow()).toHaveText(repo.root, { timeout: 20_000 });
      await expect(movedFrom()).toHaveCount(0);
      await expect(await mark()).toHaveCount(0, { timeout: 20_000 });

      const seen = await page.evaluate(() => (window as unknown as { __u8c2: string[] }).__u8c2);
      expect(seen, 'never told archived or removed across the moves').not.toContain('archived');
      expect(seen).not.toContain('removed');
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws?.cleanup();
      repo.dispose();
      await store.dispose();
      rmSync(answers, { recursive: true, force: true });
    }
  });
});

// ---- UX wave U6b-1 (A1, L1, L3): a file opens beside the chat ---------------------------------------------------------
// docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G. A session discovered from a
// transcript of invented rows in a scratch engine store, its reply linking two files of its folder, over a scratch
// repository with one change for Review. No engine runs. Every open is read on what the screen shows: the file's tab of
// the side column with Files' tree at its right, the main strip as it was, the session's tab in front and the reply in view.

test.describe('UX wave U6b-1: a file opens beside the chat', () => {
  test('a file opens beside the chat: from a path link, from Review and from the tree; the preview tab is reused, a double-click keeps it, ⌘-click takes the file’s tab to the main area', async () => {
    const repo = await ScratchRepo.create({ sentinels: false });
    const store = await StoreFixture.create();
    let maws: MawsLaunch | null = null;
    try {
      const sid = '5e551011-0000-4000-8000-0000000000b6';
      for (const name of ['alpha.txt', 'beta.txt', 'gamma.txt', 'delta.txt']) writeFileSync(repo.path(name), `An invented file, ${name}.\n`);
      writeFileSync(repo.path('README.md'), 'hello\nchanged in the repository\n'); // the change Review opens
      const at = '2026-11-14T10:00:00.000Z';
      const row = { cwd: repo.root, sessionId: sid, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300' };
      const reply = `Read [alpha](${repo.path('alpha.txt')}) first, then [delta](${repo.path('delta.txt')}).`;
      await store.addTranscript(repo.root, sid, [
        { ...row, type: 'user', uuid: 'u-u6b1-1', parentUuid: null, message: { role: 'user', content: 'Which files should I read?' } },
        {
          ...row, type: 'assistant', uuid: 'a-u6b1-1', parentUuid: 'u-u6b1-1',
          message: { id: 'msg_u6b10001', type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
        },
      ]);
      writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: { [repo.root]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: '', CLAUDE_CONFIG_DIR: store.configHome, MAWS_HARNESS: '0' } });
      const { page } = maws;
      const appId = await indexedSession(page, sid);
      await (await sidebarRow(page, { appSessionId: appId })).click();
      const main = page.locator('[data-region="main"]');
      const link = (name: string) => main.locator(`[data-chip="path"][data-path="${repo.path(name)}"]`);
      await expect(link('alpha.txt')).toBeVisible({ timeout: 20_000 });
      const sessionTab = `session:${await addressed(page, appId)}`;
      await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', sessionTab);
      const strip = await stripIds(page);

      // The Files tab that holds `name`, in the side column; the one preview tab of the strip; a row of the tree drawn in
      // the Files tab in view (one group here, so one tree is drawn).
      const holding = (name: string) => sideColumn(page).locator(`[data-files-tab][data-file="${repo.path(name)}"]`);
      const preview = sideColumn(page).locator('[data-side-strip] [data-tab-id][data-preview="true"]');
      // UX wave U6b-3a (Decision Log 14, ruling 1): a tree row by its `data-kind`, which a Changed row of the same path lacks
      const treeRowOf = (name: string) => sideColumn(page).locator(`[data-files-tab] [data-files-tree] [role="treeitem"][data-kind][data-path="${repo.path(name)}"]`);
      const titleOf = (name: string) => sideFileTab(page, name).getByRole('tab').getByText(name, { exact: true });
      const besideTheChat = async (name: string, by: string) => {
        await expect(holding(name).locator(`[data-file-viewer][data-path="${repo.path(name)}"]`), `${name} beside the chat, from ${by}`).toBeVisible({ timeout: 20_000 });
        await expect(holding(name).locator('[data-files-tree][data-place="beside"]'), 'Files’ tree at its right').toBeVisible();
        expect(await stripIds(page), 'the main strip gains nothing').toEqual(strip);
        await expect(activeMainTab(page), 'the session’s tab still in front').toHaveAttribute('data-tab-id', sessionTab);
        await expect(link('alpha.txt'), 'the transcript keeps its place').toBeVisible();
      };

      // a path link in the transcript: a kept tab of its own, its title upright (the owner, 2026-12-01: U6b-1's Decision
      // Log 27; before it, the session's preview tab)
      await link('alpha.txt').click();
      await besideTheChat('alpha.txt', 'a path link');
      await expect(preview, 'the transcript’s open is no preview').toHaveCount(0);
      await expect(titleOf('alpha.txt')).toHaveCSS('font-style', 'normal');

      // Review's Open: the session's preview tab, its title in italics, beside the link's kept tab; Review's tab stays in its
      // strip
      await openSurface(page, 'Review');
      const review = surface(page, 'review').locator('[data-review]');
      const uncommitted = review.locator('[data-chip="uncommitted"]');
      await expect(uncommitted).toBeVisible({ timeout: 20_000 });
      if ((await uncommitted.getAttribute('aria-pressed')) !== 'true') await uncommitted.click();
      const readme = await selectReviewFile(review, 'README.md'); // UX wave U5b: each section of the stack has its Open file
      await readme.locator('[data-open-file]').click();
      await besideTheChat('README.md', 'Review’s Open');
      await expect(preview).toHaveCount(1);
      const previewId = await preview.getAttribute('data-tab-id');
      await expect(sideFileTab(page, 'README.md')).toHaveAttribute('data-preview', 'true');
      await expect(titleOf('README.md'), 'the preview’s title in italics').toHaveCSS('font-style', 'italic');
      await expect(sideFileTab(page, 'alpha.txt'), 'the path link’s tab stays').toHaveCount(1);
      await expect(sideTab(sideColumn(page), /^Review/), 'Review’s tab still in its strip').toHaveCount(1);

      // a row of Files' tree: the preview tab reused, the path link's tab left as it is
      await treeRowOf('beta.txt').click();
      await besideTheChat('beta.txt', 'a row of the tree');
      await expect(preview, 'the preview tab reused').toHaveAttribute('data-tab-id', previewId!);
      await expect(sideFileTab(page, 'README.md'), 'the file it showed is no longer beside the chat').toHaveCount(0);
      await expect(sideFileTab(page, 'alpha.txt'), 'the path link’s tab stays').toHaveCount(1);
      await expect(treeRowOf('beta.txt'), 'its row marked').toHaveAttribute('aria-selected', 'true');

      // a double-click on the tab keeps it: its title no longer italic, and the next single click opens a second tab
      await sideFileTab(page, 'beta.txt').getByRole('tab').dblclick();
      await expect(preview, 'no preview tab once kept').toHaveCount(0);
      await expect(titleOf('beta.txt')).toHaveCSS('font-style', 'normal');
      await treeRowOf('gamma.txt').click();
      await besideTheChat('gamma.txt', 'a row of the tree, after the keep');
      await expect(sideFileTab(page, 'beta.txt'), 'the kept tab stays').toHaveCount(1);
      await expect(sideFileTab(page, 'gamma.txt')).toHaveAttribute('data-preview', 'true');
      expect(await preview.getAttribute('data-tab-id'), 'a second tab, not the kept one').not.toBe(previewId);

      // a second path link: another kept tab, added; the preview tab keeps its file and the first link's tab stays
      await link('delta.txt').click();
      await besideTheChat('delta.txt', 'a second path link');
      await expect(sideFileTab(page, 'delta.txt'), 'a kept tab').not.toHaveAttribute('data-preview', 'true');
      await expect(sideFileTab(page, 'gamma.txt'), 'the preview tab keeps its file').toHaveAttribute('data-preview', 'true');
      await expect(sideFileTab(page, 'alpha.txt')).toHaveCount(1);
      await expect(sideFileTab(page, 'beta.txt')).toHaveCount(1);

      // ⌘-click on a path link whose file is beside the chat: its tab goes to the main area as itself (session tabs,
      // Binding 1), in front, and nothing of it is left beside the chat
      const [deltaTab, gammaTab] = [(await sideFileTab(page, 'delta.txt').getAttribute('data-tab-id'))!, (await sideFileTab(page, 'gamma.txt').getAttribute('data-tab-id'))!];
      await link('delta.txt').click({ modifiers: ['Meta'] });
      await expect(mainTabById(page, deltaTab), 'the file’s tab in the main area, in front').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
      await expect(main.locator(`[data-file-viewer][data-path="${repo.path('delta.txt')}"]`)).toBeVisible();
      await expect(sideFileTab(page, 'delta.txt')).toHaveCount(0);

      // ⌘-click on a row of the tree, whose file is beside the chat: the same (one view of a file)
      await treeRowOf('gamma.txt').click({ modifiers: ['Meta'] });
      await expect(mainTabById(page, gammaTab), 'the file’s tab in the main area, in front').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
      await expect(sideFileTab(page, 'gamma.txt'), 'no side tab of it is left').toHaveCount(0);
      await expect(sideFileTab(page, 'beta.txt')).toHaveCount(1);
      expect((await stripIds(page)).sort(), 'the main row gained the two files’ tabs, and only them').toEqual([...strip, deltaTab, gammaTab].sort());
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws?.cleanup();
      repo.dispose();
      await store.dispose();
    }
  });
});

// ---- UX wave U6b-3a: Files shows what changed ------------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md (Interfaces §C and §F, scene G2; acceptance
// B3). The stub-mode product over the scratch repository, reshaped before the launch so that git's status lists
// exactly what a scene reads; every name in it is invented. Files draws a Changed group above the tree (its heading
// `[data-files-changed]` with `data-count`; a row `[data-changed-row]` with `data-path` and `data-letter`), the letters
// and dots on the tree's rows (`data-letter`, `data-dot`) and the entries git ignores muted (`data-ignored`); a tree row
// is found by its `data-kind` (`treeRow`), which a Changed row does not carry. The scene neither sleeps nor reads a time:
// it waits on the marker it then reads, under the ordinary timeout.

const filesOf = (p: Product) => surface(p.page, 'files');
const changedRow = (p: Product, relative: string) => filesOf(p).locator(`[data-changed-row][data-path="${p.scratch.path(relative)}"]`);

// A measured box as a failure message prints it
const boxText = (name: string, box: { x: number; y: number; width: number; height: number } | null) =>
  box === null ? `${name}: not drawn` : `${name}: x ${Math.round(box.x)}, y ${Math.round(box.y)}, ${Math.round(box.width)} × ${Math.round(box.height)}`;

// G2's repository: a committed .gitignore naming *.keep-out (an invented extension), two files it ignores side by side
// (debug.keep-out, trace.keep-out), whose ignoring the scene's own rule decides alone: the scratch's `gitHome` sets the
// repository's core.excludesFile to an empty file, so the runner's global ignore file reaches no reader of it;
// and the scratch's big.log removed; the rest as the scratch leaves it (src/app.ts modified, src/staged.ts staged, scratch.txt and
// link-out untracked).
function g2Repository(scratch: CodeScratch): void {
  rmSync(scratch.path('big.log'));
  writeFileSync(scratch.path('.gitignore'), '*.keep-out\n');
  scratch.git('add', '.gitignore');
  scratch.git('commit', '--quiet', '-m', 'An invented ignore file', '--', '.gitignore'); // that path alone: src/staged.ts stays staged
  writeFileSync(scratch.path('debug.keep-out'), 'An invented debug line.\n');
  writeFileSync(scratch.path('trace.keep-out'), 'An invented trace line.\n');
}

test.describe('UX wave U6b-3a: Files shows what changed', () => {
  // G2 (B3). Waits on the first status's rows and the two ignored files' marks before it writes anything; after each act
  // on the disk, on the row or attribute that act should bring or take away: notes/guide.md's row after its write, its
  // absence after the restore with src/app.ts's row still there (the control); debug.keep-out's `data-letter="A"` and its
  // `data-ignored` gone after `git add -f`, trace.keep-out still muted beside it (the control). No act is made in the
  // window between. A line added to .gitignore is files.test.tsx's and src/services/files/ignored.test.ts's.
  test('G2: the group and the dimming follow the disk: a write and its restore, an ignored file added to the index by force', async () => {
    await withProduct(async (p) => {
      await addTool(p, 'Files');
      const control = changedRow(p, 'src/app.ts');
      await expect(control, 'the group drawn from the first status').toHaveAttribute('data-letter', 'M');
      for (const name of ['debug.keep-out', 'trace.keep-out']) await expect(treeRow(p, p.scratch.path(name)), `${name}: ignored at first`).toHaveAttribute('data-ignored', '');

      // a file another process writes appears in the group, and goes once it is restored
      const guide = p.scratch.path('notes/guide.md');
      const committed = readFileSync(guide, 'utf8');
      await expect(changedRow(p, 'notes/guide.md'), 'notes/guide.md clean at first').toHaveCount(0);
      writeFileSync(guide, `${committed}An invented line another process wrote.\n`);
      await expect(changedRow(p, 'notes/guide.md'), 'its row comes with no act in the window').toHaveAttribute('data-letter', 'M');
      writeFileSync(guide, committed);
      await expect(changedRow(p, 'notes/guide.md'), 'restored: its row goes').toHaveCount(0);
      await expect(control, 'while another row stays').toBeVisible();

      // an ignored file added to the index by force: A, and muted no longer; the ignored file beside it stays muted
      p.scratch.git('add', '-f', 'debug.keep-out');
      const debug = treeRow(p, p.scratch.path('debug.keep-out'));
      await expect(debug, 'added by force: A').toHaveAttribute('data-letter', 'A');
      await expect(debug, 'and no longer ignored').not.toHaveAttribute('data-ignored');
      await expect(changedRow(p, 'debug.keep-out')).toHaveAttribute('data-letter', 'A');
      await expect(treeRow(p, p.scratch.path('trace.keep-out')), 'trace.keep-out still muted').toHaveAttribute('data-ignored', '');
    }, g2Repository, { gitHome: true });
  });
});

// ---- UX wave U6b-3b: Go to file ------------------------------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md (Interfaces §A to §C and §G, scenes G1, G8 and G9;
// acceptance B1 and B5). The stub-mode product over the scratch repository, with invented files
// committed before the launch (`goToFileRepository`). Go to file is reached by its menu row's own click (`goToFile`,
// e2e/support/go-to-file.ts); its field is `[data-files-filter]`, the list in the tree's place `[data-files-results]`
// (`aria-busy` while an answer is awaited over earlier rows), a result `[data-files-result]` with its absolute
// `data-path`, and a file view's body `[data-file-keyboard]` with its key in `data-key`. "The keyboard is in the file"
// is read as the page's active element inside that view's text, never a tab's button (`keyboardInText`). Each scene
// runs alone: it launches the product over a repository of its own and reads nothing another scene left. No scene
// sleeps or reads a time: each waits on what it then reads, and a position it claims prints its boxes when it fails.

// G1's query, `pier`, matches these three files, the folder pier/ and the submodule pier-dock (a gitlink, which the lister
// names as the folder it is), and nothing else of the scratch; the list holds the three files alone.
const PIER_FILES = ['docs/pier-ledger.txt', 'pier/ledger.ts', 'src/pier-ledger.test.ts'];
const CHART_FILES = 60; // under charts/, so that the tree, that folder open, scrolls
// The block's repository: the scratch's, with these committed (the scratch's own staged and untracked entries left as
// they are): G1's three files and its clean submodule at pier-dock, made from a repository of its own beside the scratch's;
// the charts; harbor/berth-log.ts (G9's file).
function goToFileRepository(scratch: CodeScratch): void {
  const files: [string, string][] = [
    ...PIER_FILES.map((relative): [string, string] => [relative, `An invented file for Go to file, ${relative}.\n`]),
    ...Array.from({ length: CHART_FILES }, (_, i): [string, string] => [`charts/chart-${String(i + 1).padStart(2, '0')}.txt`, `An invented chart, number ${i + 1}.\n`]),
    ['harbor/berth-log.ts', "export const berthLog = 'an invented log';\n"],
  ];
  for (const [relative, text] of files) {
    mkdirSync(dirname(scratch.path(relative)), { recursive: true });
    writeFileSync(scratch.path(relative), text);
  }
  const dock = join(scratch.root, 'dock-origin');
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: scratch.gitEnv, encoding: 'utf8' }).trim();
  mkdirSync(dock);
  gitIn(dock, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(dock, 'moorings.txt'), 'An invented list of moorings.\n');
  gitIn(dock, 'add', '-A');
  gitIn(dock, 'commit', '--quiet', '-m', 'An invented dock');
  scratch.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', dock, 'pier-dock');
  const paths = files.map(([relative]) => relative);
  scratch.git('add', '--', ...paths);
  scratch.git('commit', '--quiet', '-m', 'Invented files for Go to file', '--', '.gitmodules', 'pier-dock', ...paths); // these alone: src/staged.ts stays staged
}

// The list for the text as it stands (not busy), a result of it, and the paths it holds in order.
const answered = (p: Product) => filesOf(p).locator('[data-files-results]:not([aria-busy])');
const resultOf = (p: Product, path: string) => answered(p).locator(`[data-files-result][data-path="${path}"]`);
const resultPaths = (p: Product) => answered(p).locator('[data-files-result]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-path') ?? ''));
const fieldOf = (p: Product) => filesOf(p).locator('[data-files-filter]');
const composerOf = (p: Product) => p.page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' });
// G8 and G9 (Decision Log 15): the window narrower than the shell's 700 px, so a side column is a sheet over an inert main
// area (the native window resized, as ux2-shell's 620 px scene does, and waited on in the page); the sheet's dismissal and
// the main area.
const NARROW_WIDTH = 640;
async function narrowWindow(p: Product): Promise<void> {
  await p.maws.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setContentSize(width, height), [NARROW_WIDTH, 820] as const);
  await expect.poll(() => p.page.evaluate(() => window.innerWidth), { message: `the page at ${NARROW_WIDTH} px` }).toBe(NARROW_WIDTH);
}
const sheetDismissalOf = (p: Product) => p.page.getByRole('button', { name: 'Close surface sheet', exact: true });
const mainRegionOf = (p: Product) => p.page.locator('[data-region="main"]');

test.describe('UX wave U6b-3b: Go to file', () => {
  // G1 (B1, B5). Starts with the side column closed (waits on no panel) and the composer's editor the active element; after
  // Go to file, waits on Files in view and the field being the active element; on the list not busy and holding the three
  // expected rows before it reads them (files only: no folder, no submodule) and the first's highlight; after Esc, on the
  // field emptied and the tree's list drawn again; after the second Esc, on the composer's editor being the active element.
  // Then, Files open, on the tree's scroller holding room past the offset it sets and reads back, and after the same
  // search and one Esc, on the tree's list drawn again before it compares that offset. Then on the second row's highlight
  // after ↓; after Enter, on the file's tab marker (kept) and the active element inside that file's text. After Go to
  // file from the file, on the field holding the keyboard with its text selected; after `app.ts:25`, on the list's one
  // row; after Enter, on the line's witness the Review scene's Open file uses (`expectLandedOn`) and the keyboard in that
  // file's text.
  test('G1: Go to file from the composer: the field has the keyboard; a name lists files; ↓ and Enter open the second as a kept tab with the keyboard in the file; `name:line` lands on the line; Esc twice returns the tree and the keyboard', async () => {
    await withProduct(async (p) => {
      const machine = await localRef(p.page);
      const expected = PIER_FILES.map((relative) => p.scratch.path(relative));
      const searchPier = async (message: string) => {
        await goToFile(p.maws.app);
        await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
        await p.page.keyboard.type('pier');
        await expect.poll(async () => (await resultPaths(p)).sort(), { message }).toEqual([...expected].sort());
      };

      // the side column closed, the keyboard in the composer: Go to file opens Files with the keyboard in the field, and a
      // name lists the files that match it, files only
      await hideSurfaces(p.page);
      const composer = composerOf(p);
      await composer.click();
      await expect(composer, 'the keyboard in the composer').toBeFocused();
      await goToFile(p.maws.app);
      await expect(filesOf(p), 'Files opened').toBeVisible();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('pier');
      await expect.poll(async () => (await resultPaths(p)).sort(), { message: 'the three files, and no folder or submodule' }).toEqual([...expected].sort());
      const first = answered(p).locator('[data-files-result]').first();
      await expect(first, 'the first row highlighted').toHaveAttribute('aria-selected', 'true');
      await expect(fieldOf(p), 'the field names it').toHaveAttribute('aria-activedescendant', (await first.getAttribute('id'))!);

      // Esc with text: the field emptied, the keyboard kept, the tree drawn again; Esc again: the composer
      const scroller = filesOf(p).locator('[data-files-scroller]');
      await p.page.keyboard.press('Escape');
      await expect(fieldOf(p), 'Esc empties the field').toHaveValue('');
      await expect(filesOf(p).locator('[data-files-results], [data-files-line]'), 'the list gone').toHaveCount(0);
      await expect(scroller, 'the tree’s list drawn').toBeVisible();
      expect(await fieldHasKeyboard(p.page), 'the keyboard still in the field').toBe(true);
      await p.page.keyboard.press('Escape');
      await expect(composer, 'Esc again: the keyboard back in the composer').toBeFocused();

      // the tree, charts/ open, scrolled down: after a search and Esc it is at the offset it had
      await reveal(p, 'charts/chart-01.txt');
      const OFFSET = 300;
      await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight), { message: 'the tree scrolls past the offset' }).toBeGreaterThan(OFFSET);
      const offset = await scroller.evaluate((el, at) => {
        el.scrollTop = at;
        return el.scrollTop;
      }, OFFSET);
      expect(offset, 'the tree scrolled').toBe(OFFSET);
      await composer.click();
      await expect(composer, 'the keyboard in the composer').toBeFocused();
      await searchPier('the three files again');
      await p.page.keyboard.press('Escape');
      await expect(fieldOf(p), 'Esc empties the field').toHaveValue('');
      await expect(scroller, 'the tree’s list drawn again').toBeVisible();
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { message: 'the tree at the offset it had' }).toBe(offset);
      await p.page.keyboard.press('Escape');
      await expect(composer, 'Esc again: the keyboard back in the composer').toBeFocused();

      // ↓ and Enter: the second row opens as a kept tab beside the chat, and the keyboard is in its text
      await searchPier('the three files again');
      const second = (await resultPaths(p))[1]!;
      await p.page.keyboard.press('ArrowDown');
      const secondRow = resultOf(p, second);
      await expect(secondRow, '↓: the second row highlighted').toHaveAttribute('aria-selected', 'true');
      await expect(fieldOf(p), 'the field names it').toHaveAttribute('aria-activedescendant', (await secondRow.getAttribute('id'))!);
      await p.page.keyboard.press('Enter');
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${second}"]`), `${basename(second)} beside the chat`).toBeVisible({ timeout: 20_000 });
      await expect(sideFileTab(p.page, basename(second)), 'a kept tab').not.toHaveAttribute('data-preview', 'true');
      await expect.poll(() => keyboardInText(p.page), { message: `the keyboard in ${basename(second)}’s text` }).toBe(`file:${machine}:${second}`);

      // Go to file from the file: the field's text selected, so typing replaces it; `name:line` lands on that line
      await goToFile(p.maws.app);
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      expect(await fieldOf(p).evaluate((el: HTMLInputElement) => [el.value, el.selectionStart, el.selectionEnd]), 'its text selected').toEqual(['pier', 0, 4]);
      await p.page.keyboard.type('app.ts:25');
      await expect(fieldOf(p)).toHaveValue('app.ts:25');
      const app = p.scratch.path('src/app.ts');
      await expect.poll(() => resultPaths(p), { message: 'src/app.ts alone' }).toEqual([app]);
      await expect(resultOf(p, app)).toHaveAttribute('aria-selected', 'true');
      await p.page.keyboard.press('Enter');
      await expectLandedOn(p.page, '// added at line 25');
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in app.ts’s text' }).toBe(`file:${machine}:${app}`);
    }, goToFileRepository, { gitHome: true });
  });

  // G8 and G9 (Decision Log 15: Esc's second step, and Enter on a file whose tab is in the main area, over a narrow
  // window's sheet), over one launch. At full width: harbor/berth-log.ts opened in a main tab by ⌘-click, the session's
  // tab brought in front, the side column closed; then the window at 640 px (`narrowWindow`, waited on in the page).
  // G8: after Go to file, waits on the sheet's dismissal in view, main inert and the field being the active element; on the
  // list holding the three files; after Esc, on the field emptied and still the active element; after the second Esc, on no
  // sheet (its dismissal gone, the side column's width 0, main no longer inert) and the composer's editor being the active
  // element. Then Files shown again as a sheet by its own command and the field clicked (nothing recorded to give the
  // keyboard back to): after Esc, on no sheet again.
  // G9: after Go to file from the composer, waits on the sheet in view and the list holding the file; after Enter, on no
  // sheet, the file's main tab selected, main no longer inert and the active element inside that tab's text in the main
  // area. The control: Go to file again, `app.ts` typed over the selected text; after Enter (src/app.ts opens beside the
  // tree, in the sheet), on the keyboard in its text, inside the side column, with the sheet still in view and main inert.
  test('G8, G9: in a narrow window, Go to file opens Files as a sheet; Esc twice closes it and gives the composer the keyboard, and an Esc with nowhere to give it back closes it; Enter on a file whose tab is in the main area closes it with the keyboard in the file’s text, and a file that opens beside the tree keeps it', async () => {
    test.setTimeout(120_000);
    await withProduct(async (p) => {
      const expected = PIER_FILES.map((relative) => p.scratch.path(relative));
      const machine = await localRef(p.page);
      const log = p.scratch.path('harbor/berth-log.ts');
      const key = `file:${machine}:${log}`;
      const fileTab = mainTabById(p.page, key);
      await (await reveal(p, 'harbor/berth-log.ts')).click({ modifiers: ['Meta'] });
      await expect(fileTab, '⌘-click: a main tab of the file, in front').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
      const sessionTab = mainTabById(p.page, `session:${await addressed(p.page, p.scratch.appSessionId)}`);
      await sessionTab.click();
      await expect(sessionTab, 'the session’s tab in front').toHaveAttribute('aria-selected', 'true');
      await hideSurfaces(p.page);
      await narrowWindow(p);
      const composer = composerOf(p);
      await composer.click();
      await expect(composer, 'the keyboard in the composer').toBeFocused();

      await goToFile(p.maws.app);
      await expect(sheetDismissalOf(p), 'Files a sheet').toBeVisible();
      await expect(mainRegionOf(p), 'main inert under it').toHaveJSProperty('inert', true);
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('pier');
      await expect.poll(async () => (await resultPaths(p)).sort(), { message: 'the three files' }).toEqual([...expected].sort());
      await p.page.keyboard.press('Escape');
      await expect(fieldOf(p), 'Esc empties the field').toHaveValue('');
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the keyboard still in the field' }).toBe(true);
      await p.page.keyboard.press('Escape');
      await expect(sheetDismissalOf(p), 'Esc again: the sheet closed').toHaveCount(0);
      // the side column's box as the page measures it, printed when it is not folded away
      const panelBox = () => p.page.locator('[data-region="panel"]').evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      });
      await expect.poll(async () => { const box = await panelBox(); return box.width === 0 ? 'folded away' : boxText('the side column', box); }, { message: 'the side column folded away' }).toBe('folded away');
      await expect(mainRegionOf(p), 'main no longer inert').toHaveJSProperty('inert', false);
      await expect(composer, 'the keyboard back in the composer').toBeFocused();

      // nothing recorded: Files shown as a sheet by its own command, the field clicked; Esc reaches the sheet's dismissal
      await openSurface(p.page, 'Files');
      await expect(sheetDismissalOf(p), 'Files a sheet again').toBeVisible();
      await fieldOf(p).click();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.press('Escape');
      await expect(sheetDismissalOf(p), 'Esc: the sheet closed, not swallowed by the field').toHaveCount(0);
      await expect(mainRegionOf(p), 'main no longer inert').toHaveJSProperty('inert', false);

      // Enter on the file whose tab is in the main area
      await composer.click();
      await goToFile(p.maws.app);
      await expect(sheetDismissalOf(p), 'Files a sheet').toBeVisible();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('berthlog');
      await expect.poll(() => resultPaths(p), { message: 'the file alone' }).toEqual([log]);
      await p.page.keyboard.press('Enter');
      await expect(sheetDismissalOf(p), 'Enter: the sheet closed').toHaveCount(0);
      await expect(fileTab, 'its main tab in front').toHaveAttribute('aria-selected', 'true');
      await expect(mainRegionOf(p), 'main no longer inert').toHaveJSProperty('inert', false);
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in the main tab’s text' }).toBe(key);
      expect(await p.page.evaluate(() => document.activeElement?.closest('[data-region="main"]') !== null), 'in the main area').toBe(true);

      // the control: a file that opens beside the tree, in the sheet, which stays
      const app = p.scratch.path('src/app.ts');
      await goToFile(p.maws.app);
      await expect(sheetDismissalOf(p), 'Files a sheet again').toBeVisible();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('app.ts');
      await expect.poll(() => resultPaths(p), { message: 'src/app.ts alone' }).toEqual([app]);
      await p.page.keyboard.press('Enter');
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in app.ts’s text' }).toBe(`file:${machine}:${app}`);
      expect(await p.page.evaluate(() => document.activeElement?.closest('[data-region="panel"]') !== null), 'in the side column').toBe(true);
      await expect(sheetDismissalOf(p), 'the sheet stays').toBeVisible();
      await expect(mainRegionOf(p), 'main still inert under it').toHaveJSProperty('inert', true);
    }, goToFileRepository, { gitHome: true });
  });
});

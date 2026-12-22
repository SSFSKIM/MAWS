// C8c's code tools end to end (C8c execution document, acceptance items 3 and 5), run by `pnpm e2e:code` over the
// harness build. Two groups: the `#panel` harness (Review and its hand-offs over C6's receipt fixture and a scratch
// repository, through `window.__maws_harness.code`), and the product app in stub mode over the scratch repository
// `buildCodeScratch` makes (Files, the viewer, `files.*` and Review against real files and real git). The product has
// no harness API, so its cases read what they assert from the DOM and drive it with the clicks a reader makes; a line
// is reached through Review's `Open file ↗` on a hunk at that line (the product's own path to a line), and a diff tab
// is opened by writing it into layout.json and reloading (C5's restore path). UX wave U6b-1
// (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G): a file a session opens is a tab of
// its side column, beside the chat, with Files' tree at its right; the main strip gains a file tab only on ⌘-click.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { expect, type Frame, type Locator, type Page } from '@playwright/test';
import { slugOf } from '../src/engine-host/fs/paths';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import type { AppSessionId } from '../src/shared/graph/ids';
import type { PanelHarnessApi } from '../src/renderer/src/harness/panel/api';
import type { CodeHarnessApi } from '../src/renderer/src/harness/code/api';
import {
  addTool, documentEnd, expectHeaderSticks, expectLandedOn, expectPlaceAtTop, expectToolbarAsDrawn, expectViewMenuPlaced, hunkCounter, invoke, menu, notice, numstat, openInViewer, openReview,
  otherThemeColours, recordNotices, restoreWithTab, reveal, reviewSection, scrollIntoSection, sectionPaths, selectReviewFile, settledTop, shortWindow, sideFileTab, stackTop, toolbarLayout,
  treeRow, withProduct, type Product,
} from './support/code-product';
import { buildCodeScratch, CONFLICT_BLOCK, GENERATED_LINES, generatedLine, MARKER_LINE, SVG_TEXT, type CodeScratch } from './support/code-scratch';
import { INVENTED_RED, markPixels, minimalPdf, recordedWebm, silentWav, type Rgb } from './support/media-fixtures'; // UX wave U6b-2
import { created } from './support/nothing-created'; // UX wave U6b-2
import { addressed, localRef } from './support/address';
import { goToFile, goToFileRow } from './support/go-to-file'; // UX wave U6b-3b
import { launchMaws, test, type MawsLaunch } from './support/launch';
import { latencyBudgets, MEASURED_WAIT_MS } from './support/latency';
import { activeMainTab, hideSurfaces, mainTab, mainTabById, mainTabs, mountedTabs, moveSideTab, openSurface, pinSurfaceForSessions, sessionCard, sideColumn, sideGroup, sideTab, surface, unfoldSessionCard } from './support/shell';
import { sidebarRow } from './support/sidebar';
import { windowFactors, zoomOfPage } from './support/zoom'; // the owner's pinch, 2026-12-01: the window's zoom as it was

const REFUSAL = "path outside the session's directories";
const FOLDER_OUTSIDE = 'This folder is outside the folders this session works in.'; // UX wave U6b-4b: the Files list's notice of REFUSAL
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
const UNLABELLED_WORDS = 'Café, naïve, Ελληνικά, 東京'; // an invented line of non-ASCII text, in a page that declares no charset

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

// How many pixels of a PDF frame are its page's square of `mark` (`minimalPdf`): drawn, not just framed.
const drawnMark = (p: Product, frame: Locator, mark?: Rgb) => markPixels(p.maws.app, p.page, frame, mark);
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

// The responder's entries for `url` (the e2e seam's `frame-entry <method> <range|-> <url>` lines): each request's range.
const entryRanges = (p: Product, url: string) =>
  readFileSync(p.scratch.openLog, { encoding: 'utf8', flag: 'a+' })
    .split('\n')
    .filter((line) => line.startsWith('frame-entry ') && line.endsWith(` ${url}`))
    .map((line) => line.split(' ')[2]!);

// The themes' scan (`otherThemeColours`) and the stub-mode product helpers live in `support/code-product.ts` (E5 M4),
// shared with the editor spec.

// UX wave U5b (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, M6): Review is one stack of
// sections, every changed file a section whose header sticks to the scroller's top while its diff is under it, and the
// hunk counter counts across the stack. Over the scratch repository's Uncommitted it counts six once the untracked files
// near the top are read: src/app.ts's three hunks, src/staged.ts's one, link-out's and scratch.txt's one each (big.log
// is past the per-file cap and is not counted, §F). Every scene over the stack measures at least one of the three things
// only a real layout shows (Decision Log 15 e): the sticky header ("hunk navigation…", "git.changed…", "the place
// survives"); the toolbar's wrap by measure, at a set width ("split and unified…", "the diff tab…") or as drawn ("viewed
// markers…", "Review with a path outside the roots…", and every product scene through `openReview`); the View menu
// against its button inside the window ("Last turn", "split and unified…", "both themes…", "Review Uncommitted…").
const SCRATCH_HUNKS = 6;
// A wait longer than the stack's gesture window (500 ms, stack-place.ts), in milliseconds: a pointer held this long and
// then moved again is still the person's only while the stack tracks the held pointer.
const PAST_THE_GESTURE = 800;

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
  // The transcript's store view of fake session A, through `page.evaluate` of the code probes.
  transcript(id: 'A' | 'B') {
    return { expandAll: () => this.page.evaluate((id) => (window as unknown as HarnessWindow).__maws_harness!.panel!.transcript(id).expandAll(), id) };
  }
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
async function reviewAppTs(h: Harness, opts: { pin?: boolean } = {}): Promise<void> {
  await openSurface(h.page, 'Review');
  if (opts.pin) await pinSurfaceForSessions(h.page, 'Review');
  // Opening an existing surface preserves its scope, including Last turn from the previous theme scan.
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

test.describe('the #panel harness: Review and its hand-offs', () => {
  test.use({ mawsEnv: HARNESS_ENV });
  test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));

  test("Review Last turn shows the turn's files without a receipt card", async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.panel('loadTranscript', 'A', 'transcript/edit-and-receipt');
    await expect(h.page.locator('[data-code-harness-transcript] .transcript-receipt')).toHaveCount(0);
    const root = '/tmp/maws-synth-edit-and-receipt/src';
    const turnFiles = [
      { path: `${root}/app.ts`, added: 1, removed: 1 },
      { path: `${root}/store.ts`, added: 3, removed: 3 },
      { path: `${root}/util/rows.ts`, added: 3, removed: 0 },
    ];
    await h.page.locator('[data-code-harness-transcript]').getByRole('button', { name: 'Turn summary' }).click();
    await h.page.getByRole('button', { name: 'Review changes', exact: true }).click();
    await expect(h.region.locator('[data-chip="turn"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(h.region.locator('[data-chip="turn"]')).toHaveText('Last turn');
    await expect.poll(async () => (await h.review('panel'))?.files.length).toBe(3);
    const collapsed = (await h.review('panel'))!;
    expect(collapsed.scope).toBe('turn');
    expect(collapsed.files.map(({ path, added, removed }) => ({ path, added, removed }))).toEqual(turnFiles);
    const sum = turnFiles.reduce((a, f) => ({ added: a.added + f.added, removed: a.removed + f.removed }), { added: 0, removed: 0 });
    expect(collapsed.header).toBe(`3 files · +${sum.added} −${sum.removed}`); // the scope is the pressed chip's (card 1)
    expect(collapsed.selected, 'the first file’s section is at the top').toBe(turnFiles[0].path);
    expect(collapsed.hunks?.length, 'the file at the top has hunks').toBeGreaterThan(0);
    expect(collapsed.files.map((f) => f.folded), 'every section unfolded').toEqual([false, false, false]);
    // over the turn's stack, the View menu opens against its button inside the window (measured)
    await expectViewMenuPlaced(h.region.locator('[data-review]'));
    await h.page.keyboard.press('Escape');
    await expect(h.page.getByRole('menu')).toHaveCount(0);

    // Every file's hunks, each read from its own section (a short last section never reaches the top), the turn collapsed
    // (a closed turn's default), then expanded: identical.
    const everyFile = async () => {
      const out: Record<string, string[] | null> = {};
      for (const file of turnFiles) {
        await expect.poll(async () => ((await h.code('section', file.path, 'panel'))?.hunks?.length ?? 0) > 0, `${file.path}'s hunks`).toBe(true);
        out[file.path] = (await h.code('section', file.path, 'panel'))!.hunks;
      }
      return out;
    };
    const before = await everyFile();
    for (const hunks of Object.values(before)) expect(hunks?.length).toBeGreaterThan(0);
    await h.transcript('A').expandAll();
    expect(await everyFile(), 'the same hunks with the turn expanded').toEqual(before);
    expect((await h.review('panel'))!.files).toEqual(collapsed.files);

    // The column's Transcript renders over the loaded HarnessSession's own keyed source (never an unkeyed `source:`),
    // and Review read the turn under 'A', where C8a's loadTranscript attached the same player.
    const key = await h.code('transcriptKey');
    expect(key).toMatch(/^[^/]+\/harness:\d+$/); // P5 O6 M2: an address of the local machine
    const keys = await h.code('storeKeys');
    const a = await addressed(h.page, 'A'); // the page keys A's transcript by its address
    expect(keys).toEqual(expect.arrayContaining([a, key!]));
    expect(keys.filter((k) => k.startsWith('source:'))).toEqual([]);
    expect(await h.code('changedTurns', a)).toContain(collapsed.turnId);
    expect(await h.code('changedTurns', key!)).toEqual(await h.code('changedTurns', a));
    h.expectQuietConsole();
  });

  test('an inline edit discloses its diff and opens the changed file', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.panel('loadTranscript', 'A', 'transcript/edit-and-receipt');
    const transcript = h.page.locator('[data-code-harness-transcript]');
    // The visible transcript has its own harness:<n> disclosure state, distinct from Review's source A.
    const divider = transcript.locator('[data-kind="divider"] button[aria-expanded]').first();
    if (await divider.getAttribute('aria-expanded') === 'false') await divider.click();
    // UX wave U2 (O-29): the edit's run is folded until it is opened onto its calls' rows
    const folded = transcript.locator('.transcript-run-line[aria-expanded="false"]');
    for (let guard = 0; guard < 20 && (await folded.count()) > 0; guard += 1) await folded.first().click();
    await expect(folded).toHaveCount(0);
    await expect(transcript.locator('.transcript-receipt')).toHaveCount(0);
    const cell = transcript.locator('.transcript-cell').filter({ has: h.page.getByRole('button', { name: /^Edited.*app.ts.*\+1.*−1/ }) });
    await cell.locator('.transcript-cell-line').click();
    await expect(cell.locator('.transcript-diff-line[data-diff="add"]').first()).toBeVisible();
    await expect(cell.locator('.transcript-diff-line[data-diff="del"]').first()).toBeVisible();
    const file = cell.getByRole('button', { name: '/tmp/maws-synth-edit-and-receipt/src/app.ts', exact: true });
    await expect(file).toHaveAttribute('title', '/tmp/maws-synth-edit-and-receipt/src/app.ts');
    await file.click();
    // UX wave U6b-1 (A1): beside the chat, a tab of the side column; the transcript keeps its place in the main area
    await expect(h.region.locator('[data-file-viewer][data-path="/tmp/maws-synth-edit-and-receipt/src/app.ts"]'), 'the file beside the chat').toBeVisible();
    await expect(h.region.locator('[data-files-tab][data-file="/tmp/maws-synth-edit-and-receipt/src/app.ts"]')).toBeVisible();
    await expect(cell, 'the transcript keeps its place').toBeVisible();
    h.expectQuietConsole();
  });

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

      // Wrap in Unified at 280 px, measured on scratch.txt's long line: unwrapped it is one line high and its body scrolls
      // sideways; wrapped it takes several lines and nothing scrolls sideways
      await expectWrap(h, false, 'unified at 280 px without Wrap');
      await h.code('toggleWrap', 'panel');
      await expect.poll(async () => (await h.review('panel'))?.wrap).toBe(true);
      await expectWrap(h, true, 'unified at 280 px with Wrap');
      await h.code('toggleWrap', 'panel');
      await expect.poll(async () => (await h.review('panel'))?.wrap).toBe(false);
      await expectWrap(h, false, 'unified at 280 px with Wrap off again');

      // wide again, the stored choice is drawn; and Wrap in Split, the same measures
      await reviewAt(h, 640);
      await expect.poll(async () => (await h.review('panel'))?.mode, 'Split again at 640 px').toBe('split');
      await expectWrap(h, false, 'split at 640 px without Wrap');
      await h.code('toggleWrap', 'panel');
      await expect.poll(async () => (await h.review('panel'))?.wrap).toBe(true);
      expect((await h.review('panel'))?.mode, 'Wrap keeps Split').toBe('split');
      await expectWrap(h, true, 'split at 640 px with Wrap');
      await h.code('toggleWrap', 'panel');
      await expect.poll(async () => (await h.review('panel'))?.wrap).toBe(false);
      await expectWrap(h, false, 'split at 640 px with Wrap off again');
    });
    h.expectQuietConsole();
  });

  test('hunk navigation counts across the stack, crosses into the next file and unfolds it', async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async () => {
      await reviewAppTs(h); // every file near the top read at the window's own size
      await shortWindow(h); // then short, so the stack scrolls and a file's body passes under its header
      const review = h.region.locator('[data-review]');
      const counter = async () => (await h.review('panel'))?.hunk;
      await expect(h.region.getByRole('button', { name: 'Previous hunk' })).toBeDisabled();
      // src/staged.ts folded: its hunk is still counted (§F), and ↓ unfolds it when it lands there
      await h.code('setFolded', 'src/staged.ts', true, 'panel');
      await expect.poll(async () => (await h.code('section', 'src/staged.ts', 'panel'))?.folded).toBe(true);
      await expect.poll(counter).toEqual({ index: 1, count: SCRATCH_HUNKS });
      await h.code('nextHunk', 'panel');
      await expect.poll(counter).toEqual({ index: 2, count: SCRATCH_HUNKS });
      // inside src/app.ts: its header sticks at the scroller's top while its body scrolls under it (measured)
      const inside = await settledTop(review);
      expect(inside.path).toBe('src/app.ts');
      expectHeaderSticks(inside, 'src/app.ts at its second hunk');
      await h.code('nextHunk', 'panel');
      await expect.poll(counter).toEqual({ index: 3, count: SCRATCH_HUNKS });
      await h.code('nextHunk', 'panel');
      await expect.poll(counter, 'the fourth hunk is src/staged.ts’s').toEqual({ index: 4, count: SCRATCH_HUNKS });
      await expect.poll(async () => (await h.code('section', 'src/staged.ts', 'panel'))?.folded, 'the jump unfolded it').toBe(false);
      await expect(h.region.locator('[data-review-file="src/staged.ts"] [data-review-body] tr[data-state="diff"]').first(), 'its hunk in view').toBeInViewport();
      for (let index = 5; index <= SCRATCH_HUNKS; index++) {
        await h.code('nextHunk', 'panel');
        await expect.poll(counter).toEqual({ index, count: SCRATCH_HUNKS });
      }
      await expect(h.region.getByRole('button', { name: 'Next hunk' })).toBeDisabled();
      await h.code('prevHunk', 'panel');
      await expect.poll(counter).toEqual({ index: SCRATCH_HUNKS - 1, count: SCRATCH_HUNKS });
    });
    h.expectQuietConsole();
  });

  test('viewed markers and the mode survive a session switch under a pin', async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async () => {
      await reviewAppTs(h, { pin: true });
      await reviewAt(h, 640); // Split has room (D9)
      await expectToolbarAsDrawn(h.region.locator('[data-review]'), 'the toolbar at 640 px under a pin');
      await h.code('markViewed', 'src/app.ts', 'panel');
      await h.code('setMode', 'split', 'panel');
      const appTs = async () => (await h.review('panel'))?.files.find((f) => f.path === 'src/app.ts');
      await expect.poll(async () => (await appTs())?.viewed).toBe(true);
      await expect.poll(async () => (await appTs())?.folded, 'Viewed folds the file').toBe(true);
      await expect.poll(async () => (await h.review('panel'))?.mode).toBe('split');

      await h.panel('switchSession', 'B');
      await expect.poll(async () => (await h.review('panel'))?.files.some((f) => f.path === 'src/app.ts') ?? false, 'B shows its own directory').toBe(false);
      await h.panel('switchSession', 'A');
      await expect.poll(async () => (await appTs())?.viewed).toBe(true);
      await expect.poll(async () => (await appTs())?.folded, 'and folded').toBe(true);
      await expect.poll(async () => (await h.review('panel'))?.mode).toBe('split');
    });
    h.expectQuietConsole();
  });

  test('the diff tab renders Review for a ref', async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async () => {
      await reviewAppTs(h);
      const panel = (await h.review('panel'))!;
      await h.code('openTab', { kind: 'diff', ref: 'uncommitted @ src/app.ts', appSessionId: await addressed(h.page, 'A') } as never);
      const tabReview = h.page.locator('[data-diff-tab="uncommitted @ src/app.ts"] [data-review]');
      await expect(tabReview).toBeVisible();
      await expect.poll(async () => (await h.review('tab'))?.selected).toBe('src/app.ts');
      await expect.poll(async () => (await h.review('tab'))?.hunk).toEqual({ index: 1, count: SCRATCH_HUNKS });
      const tab = (await h.review('tab'))!;
      expect(tab.scope).toBe('uncommitted');
      expect(tab.header).toBe(panel.header);
      expect(tab.files).toEqual(panel.files);
      expect(tab.hunks).toEqual(panel.hunks);
      await expect(h.page.locator('[data-diff-tab] [data-chip]'), 'a ref fixes the scope: no chips').toHaveCount(0);
      // The main area beside Review's wide column (at the window's 1280 px, 416 px: 1280 less the sidebar's 240 and the
      // column's 624) is narrower than the toolbar's parts on one line: the toolbar as drawn at that width. With the
      // column at its narrowest the main area holds them on one line, its totals beside its controls (measured).
      await expectToolbarAsDrawn(tabReview, 'the tab’s toolbar beside the wide column');
      await reviewAt(h, 280);
      await expect.poll(async () => (await toolbarLayout(tabReview)).lines, 'the tab’s toolbar on one line').toBe(1);
      const line = await toolbarLayout(tabReview);
      expect(Math.abs(line.totals.middle - line.controls.middle), 'the totals beside the controls').toBeLessThanOrEqual(2);
      // Their own view state: moving the tab's hunk leaves the panel's where it was.
      await h.code('nextHunk', 'tab');
      await expect.poll(async () => (await h.review('tab'))?.hunk?.index).toBe(2);
      expect((await h.review('panel'))?.hunk?.index).toBe(1);
    });
    h.expectQuietConsole();
  });

  test("the Environment row shows Review's diff stats", async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async () => {
      await hideSurfaces(h.page);
      const environment = await unfoldSessionCard(h.page, 'Environment');
      // the word cut (P36, T364): the line reads the counted lines and files; the untracked count is its tooltip and the end
      // of its description, and the staged count is gone
      await expect(environment.getByTestId('change-line')).toHaveText('+4 −0 · 5 files');
      // UX wave U8b (M4 decision 4, A8): the change line is the card's control into Review, named Open changes with its
      // counts as its description; the branch row's Review button is gone.
      const changes = environment.getByRole('button', { name: 'Open changes', exact: true });
      await expect(changes).toHaveAccessibleDescription('+4 −0 · 5 files 3 untracked');
      await expect(environment.getByRole('button', { name: 'Review', exact: true })).toHaveCount(0);
      await changes.click();
      await expect.poll(async () => (await h.review('panel'))?.scope).toBe('uncommitted');
      await expect(h.region.locator('[data-chip="uncommitted"]')).toHaveAttribute('aria-pressed', 'true');
    });
    h.expectQuietConsole();
  });

  test('both themes use tokens only', async ({ maws }) => {
    const h = await Harness.open(maws);
    await withScratch(h, async (scratch) => {
      await h.panel('loadTranscript', 'A', 'transcript/edit-and-receipt');
      const scan = async (theme: 'light' | 'dark') => {
        await h.panel('setTheme', theme);
        await expect(h.page.locator('html')).toHaveAttribute('data-theme', theme);
        const views: [string, () => Promise<void>][] = [
          [
            'Review split over the stack, the chips',
            async () => {
              if ((await h.review('panel'))?.scope !== 'uncommitted') await reviewAppTs(h);
              await reviewAt(h, 640); // Split has room (D9)
              await h.code('setMode', 'split', 'panel');
              await expect.poll(async () => (await h.review('panel'))?.mode).toBe('split');
              await expect(h.region.locator('[data-review-body] tr[data-state="diff"]').first()).toBeVisible();
            },
          ],
          [
            'the View menu, open against its button inside the window',
            async () => {
              await expectViewMenuPlaced(h.region.locator('[data-review]'));
            },
          ],
          [
            "Last turn over the tool rows’ hunks",
            async () => {
              await h.page.locator('[data-code-harness-transcript]').getByRole('button', { name: 'Turn summary' }).click();
              await h.page.getByRole('button', { name: 'Review changes', exact: true }).click();
              await expect(h.region.locator('[data-chip="turn"]')).toHaveAttribute('aria-pressed', 'true');
              await expect.poll(async () => (await h.review('panel'))?.scope).toBe('turn');
              await expect(h.region.locator('[data-review-body] tr[data-state="diff"]').first()).toBeVisible();
            },
          ],
          [
            'a viewer tab (a refusal: A reads its harness directory) and the diff tab',
            async () => {
              await h.code('openTab', { kind: 'file', path: scratch.path('src/app.ts'), line: 5, appSessionId: await addressed(h.page, 'A'), machine: await localRef(h.page) } as never);
              await expect(h.page.locator('[data-file-viewer] [data-refusal]')).toBeVisible();
              await h.code('openTab', { kind: 'diff', ref: 'uncommitted @ src/app.ts', appSessionId: await addressed(h.page, 'A') } as never);
              await expect(h.page.locator('[data-diff-tab] [data-review-body] tr[data-state="diff"]').first()).toBeVisible();
            },
          ],
          [
            'the Files tool',
            async () => {
              await openSurface(h.page, 'Files');
              await expect(h.region.locator('[data-tool="files"] [role="treeitem"]').first()).toBeVisible();
            },
          ],
        ];
        for (const [view, show] of views) {
          await show();
          expect(await otherThemeColours(h.page), `${theme}: ${view}`).toEqual([]);
          const viewMenu = h.page.getByRole('menu').filter({ has: h.page.locator('[data-review-view-item]') });
          if (await viewMenu.count()) {
            await h.page.keyboard.press('Escape'); // the View menu closes before the next view
            await expect(viewMenu).toHaveCount(0);
          }
        }
        await mainTabById(h.page, `session:${await addressed(h.page, 'A')}`).click(); // back to the transcript for the next theme
      };
      await scan('dark');
      await scan('light');
    });
    h.expectQuietConsole();
  });
});

// ---- the product in stub mode over the scratch repository ------------------------------------------------------------------

test.describe('the product in stub mode over a scratch repository', () => {
  test('Files lists one node per root and opens the viewer', async () => {
    await withProduct(async (p) => {
      await addTool(p, 'Files');
      const roots = p.panel.locator('[data-tool="files"] [role="treeitem"][data-kind="root"]');
      await expect(roots).toHaveCount(1);
      await expect(roots).toHaveAttribute('data-path', p.scratch.dir);
      await expect(roots).toContainText('repo');
      await expect(roots, 'the session’s own folder is its name alone (the word cut, T314)').not.toContainText('directory');
      await expect(roots).toHaveAttribute('aria-expanded', 'true');
      const dotfile = treeRow(p, p.scratch.path('.editorconfig'));
      await expect(dotfile, 'dotfiles shown without an opening click').toBeVisible();
      await expect(treeRow(p, p.scratch.path('.git')), '.git hidden').toHaveCount(0);
      await roots.click();
      await expect(roots).toHaveAttribute('aria-expanded', 'false');
      await expect(dotfile).not.toBeVisible();
      await roots.click();
      await expect(roots).toHaveAttribute('aria-expanded', 'true');
      await expect(dotfile).toBeVisible();
      await treeRow(p, p.scratch.path('src')).click();
      const children = p.panel.locator(`[data-tool="files"] [role="treeitem"][aria-level="3"]`);
      await expect(children).toHaveCount(3);
      expect(await children.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-path')))).toEqual(['app.ts', 'generated.ts', 'staged.ts'].map((name) => p.scratch.path(`src/${name}`)));
      const sessionTab = await activeMainTab(p.page).getAttribute('data-tab-id');
      const strip = await stripIds(p.page);
      await treeRow(p, p.scratch.path('src/app.ts')).click();
      // UX wave U6b-1 (A1): the file opens beside the chat, in the tab the tree was drawn in (its preview, the title in
      // italics), the tree at its right; the main strip holds the session's tab alone, still in front
      const app = p.scratch.path('src/app.ts');
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${app}"] [data-file-viewer][data-path="${app}"]`)).toBeVisible();
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${app}"] [data-files-tree][data-place="beside"]`), 'the tree at the file’s right').toBeVisible();
      await expect(sideFileTab(p.page, 'app.ts')).toHaveAttribute('data-preview', 'true');
      await expect(sideFileTab(p.page, 'app.ts').getByRole('tab').getByText('app.ts', { exact: true }), 'the preview’s title in italics').toHaveCSS('font-style', 'italic');
      expect(await stripIds(p.page), 'the main strip gains nothing').toEqual(strip);
      await expect(activeMainTab(p.page)).toHaveAttribute('data-tab-id', sessionTab!);
      await expect.poll(() => storedFiles(p.page), { message: 'layout.json holds the file beside the chat, and no main file tab' }).toEqual({ beside: [app], main: [] });
    });
  });

  test('a markdown file renders with a Source toggle', async () => {
    await withProduct(async (p) => {
      const viewer = await openInViewer(p, 'README.md');
      await expect(viewer.locator('[data-markdown-view] h1')).toHaveText('Scratch readme');
      await expect(viewer.locator('[data-markdown-view] li')).toHaveCount(2);
      await expect(viewer.locator('[data-streamdown="code-block"] pre span[style*="--shiki-dark"]').first(), 'the fence is highlighted').toBeVisible();
      await viewer.getByRole('button', { name: 'Source' }).click();
      await expect(viewer.locator('[data-code-view] .cm-content')).toContainText('# Scratch readme');
      await expect(viewer.locator('[data-code-view] .cm-content')).toContainText('```ts');
      await viewer.getByRole('button', { name: 'Rendered' }).click();
      await expect(viewer.locator('[data-markdown-view] h1')).toHaveText('Scratch readme');
    });
  });

  test('a TypeScript file highlights and jumps to the line', async () => {
    await withProduct(async (p) => {
      const review = await openReview(p);
      await selectReviewFile(review, 'src/app.ts');
      await expect.poll(() => hunkCounter(review)).toEqual({ index: 1, count: SCRATCH_HUNKS });
      await review.getByRole('button', { name: 'Next hunk' }).click();
      await review.getByRole('button', { name: 'Next hunk' }).click();
      await expect.poll(() => hunkCounter(review), 'src/app.ts’s third hunk').toEqual({ index: 3, count: SCRATCH_HUNKS });
      await reviewSection(review, 'src/app.ts').locator('[data-open-file]').click(); // openFile(A, src/app.ts, 25): the counter's hunk is in this file
      const viewer = p.page.locator(`[data-file-viewer][data-path="${p.scratch.path('src/app.ts')}"]`);
      await expect(viewer.locator('[data-code-view]')).toHaveAttribute('data-language', 'TypeScript');
      await expectLandedOn(p.page, '// added at line 25');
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
    });
  });

  test('an image renders inline', async () => {
    await withProduct(async (p) => {
      const viewer = await openInViewer(p, 'img/dot.png');
      const img = viewer.locator('[data-image-view] img');
      await expect(img).toHaveCount(1);
      expect(await img.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
    });
  });

  test('an SVG with non-ASCII text renders inline and keeps its Source', async () => {
    await withProduct(async (p) => {
      const path = p.scratch.path('img/label.svg');
      const read = await invoke(p.page, 'files.read', { appSessionId: p.scratch.appSessionId, path });
      expect(read.ok && read.value.encoding).toBe('utf8');
      const viewer = await openInViewer(p, 'img/label.svg');
      const img = viewer.locator('[data-image-view] img');
      await expect(img).toHaveCount(1);
      const src = (await img.getAttribute('src'))!;
      expect(src).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').equals(readFileSync(path)), 'the payload is the file’s exact bytes').toBe(true);
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
      await viewer.getByRole('button', { name: 'Source' }).click();
      await expect(viewer.locator('[data-code-view] .cm-content')).toContainText(SVG_TEXT);
      await viewer.getByRole('button', { name: 'Rendered' }).click();
      await expect(viewer.locator('[data-image-view] img')).toHaveCount(1);
    });
  });

  // Scale review D scalpel-4#1: the lead keeps a basename's width (up to 40 characters) and the bar is one line high, so
  // in a narrow pane an image's zoom group and an SVG's Source ran past the bar's end, where the pane clips them.
  test('in a narrow pane an image’s zoom controls and Source stay inside the bar, the basename whole', async () => {
    const NAME = 'img/architecture-overview-diagram-v2.svg';
    await withProduct(
      async (p) => {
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
      },
      (scratch) => writeFileSync(scratch.path(NAME), readFileSync(scratch.path('img/label.svg'))),
    );
  });

  // The owner, 2026-12-01: a trackpad pinch over a picture zooms it continuously, around the point under the pointer, as a
  // Ctrl or ⌘ scroll wheel does; a plain scroll still pans; and no pinch, over the picture or anywhere else, zooms the page
  // (its visual viewport) or the window (main's factor and the window's zoom store). The pinch is Chromium's own, made by
  // DevTools' `Input.synthesizePinchGesture` (a touchpad's, which the page hears as wheels with ctrlKey); the wheels are
  // Playwright's, a modifier held.
  test('a pinch over an image zooms it smoothly around the pointer; a plain scroll pans; nothing else zooms, wherever the pinch is', async () => {
    const SQUARE = 'img/square.svg';
    await withProduct(
      async (p) => {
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
      },
      (scratch) =>
        writeFileSync(scratch.path(SQUARE), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#d0d0d0"/><rect x="40" y="110" width="30" height="30" fill="#303030"/></svg>\n'),
    );
  });

  // UX wave U6b-4a (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, A3): a file's bar hands the file to an
  // editor at the cursor's line, and a terminal the file's folder (never the file), each by the path the daemon admits.
  test('Open in, in a file’s bar, hands the file at the cursor’s line to an editor and its folder to a terminal', async () => {
    await withProduct(
      async (p) => {
        const viewer = await openInViewer(p, 'src/app.ts');
        const logged = () => readFileSync(p.scratch.openLog, { encoding: 'utf8', flag: 'a+' });
        await viewer.locator('[data-code-view] .cm-content').click();
        await p.page.keyboard.press('Meta+ArrowUp'); // the document's start
        for (let i = 0; i < 4; i++) await p.page.keyboard.press('ArrowDown'); // line 5, in view
        await viewer.getByRole('button', { name: 'Open in', exact: true }).click();
        const apps = p.page.getByRole('menu').filter({ has: p.page.getByRole('menuitem', { name: 'Finder', exact: true }) });
        await expect(apps.getByRole('menuitem')).toHaveText(['Zed', 'Terminal', 'Finder']);
        await apps.getByRole('menuitem', { name: 'Zed', exact: true }).click();
        await expect.poll(logged).toBe(`open-in zed ${p.scratch.path('src/app.ts')}:5\n`);
        await viewer.getByRole('button', { name: 'Open in', exact: true }).click();
        await p.page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
        await expect.poll(logged).toBe(`open-in zed ${p.scratch.path('src/app.ts')}:5\nopen-in terminal ${p.scratch.path('src')}\n`);
      },
      (scratch) => void (scratch.env.MAWS_E2E_OPEN_IN_APPS = 'zed'),
    );
  });

  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6; B1, B8): a PDF a session's path
  // names is drawn in its own tab by Chromium's viewer, from a token whose URL ends in the file's name; its toolbar is
  // hidden in a tab of Files and shown in a tab of the file's own (card 4); a tab that moves keeps its frame, the page it
  // was read to with it (session tabs, Binding 1); Open externally is the bar's; no artifact is made.
  test("a PDF is drawn in its tab: Chromium's viewer in the frame with no toolbar beside the chat, its URL ending in the file's name; Open externally in the bar; nothing new in the Library; moved to the main area its frame is the same one, and a tab of the file's own there shows the viewer's toolbar", async () => {
    await withProduct(
      async (p) => {
        const path = p.scratch.path('doc.pdf');
        const before = await snapshot(p);
        const viewer = await openInViewer(p, 'doc.pdf');
        await expect(viewer).toHaveAttribute('data-kind', 'frame');
        await expect(viewer).toHaveAttribute('data-frame', 'pdf');
        await expect(viewer.locator('[data-external-row]')).toHaveCount(0);
        await expect(viewer.getByText(/^PDF · /), 'no kind-and-size line (the word cut, T327)').toHaveCount(0);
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

        // nothing created: the Library, the session's artifacts and every artifact as they were, and nothing written
        // under the profile's artifacts folder
        expect(await snapshot(p), 'nothing created').toEqual(before);
      },
      (scratch) => writeFileSync(scratch.path('doc.pdf'), minimalPdf()),
    );
  });

  // UX wave U6b-2 (M6; B3): an HTML file by a path is drawn in the artifact store's sandboxed frame, alone: its inline
  // script runs, the stylesheet and the script beside it are not loaded and one line under the bar says so (card 2); a
  // self-contained page has no line; an unlabelled UTF-8 page is served as UTF-8 and a labelled one decoded by its label.
  test('an HTML file by a path runs its own script and is drawn without the stylesheet beside it, with the line that says so; a self-contained page has no line; a UTF-8 page with no declared charset reads right', async () => {
    await withProduct(
      async (p) => {
        const besideFiles = (viewer: Locator) => viewer.locator('[data-beside-files]');
        const before = await snapshot(p);
        const page = await openInViewer(p, 'web/page.html');
        await expect(page).toHaveAttribute('data-frame', 'html');
        const pageFrame = await frameOfViewer(p.page, page);
        await expect(pageFrame.locator('#marker'), 'its inline script ran').toHaveText('SCRIPT_RAN');
        await expect(besideFiles(page), 'the line under the bar').toHaveText('Shown without the files beside it');
        expect(await pageFrame.evaluate(() => getComputedStyle(document.getElementById('marker')!).color), 'the stylesheet beside it is not loaded').not.toBe('rgb(255, 0, 0)');
        expect(await pageFrame.evaluate(() => document.documentElement.dataset.external ?? 'none'), 'nor the script beside it').toBe('none');
        await page.getByRole('button', { name: 'Open externally', exact: true }).click();
        await expect.poll(() => openedFiles(p), { message: 'the page handed to the system whole' }).toEqual([p.scratch.path('web/page.html')]);

        const alone = await openInViewer(p, 'web/alone.html');
        await expect(alone).toHaveAttribute('data-frame', 'html');
        await expect((await frameOfViewer(p.page, alone)).locator('#marker')).toHaveText('SCRIPT_RAN');
        await expect(besideFiles(alone), 'a self-contained page has no line').toHaveCount(0);

        const unlabelled = await openInViewer(p, 'web/unlabelled.html');
        await expect((await frameOfViewer(p.page, unlabelled)).locator('#words'), 'an unlabelled UTF-8 page reads right').toHaveText(UNLABELLED_WORDS);
        await expect(besideFiles(unlabelled)).toHaveCount(0);
        const labelled = await openInViewer(p, 'web/labelled.html');
        await expect((await frameOfViewer(p.page, labelled)).locator('#words'), 'a labelled page decoded by its own label').toHaveText('Café naïve');
        expect(await snapshot(p), 'nothing created').toEqual(before);
      },
      (scratch) => {
        mkdirSync(scratch.path('web'));
        writeFileSync(scratch.path('web/page.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Styled page</title><link rel="stylesheet" href="style.css"><script src="app.js"></script></head><body><p id="marker">waiting</p><script>document.getElementById("marker").textContent = "SCRIPT_RAN";</script></body></html>');
        writeFileSync(scratch.path('web/style.css'), '#marker { color: rgb(255, 0, 0); }\n');
        writeFileSync(scratch.path('web/app.js'), 'document.documentElement.dataset.external = "ran";\n');
        writeFileSync(scratch.path('web/alone.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Alone</title><style>#marker { font-weight: 600; }</style></head><body><p id="marker">waiting</p><script>document.getElementById("marker").textContent = "SCRIPT_RAN";</script></body></html>');
        writeFileSync(scratch.path('web/unlabelled.html'), `<!doctype html><html><head><title>Unlabelled</title></head><body><p id="words">${UNLABELLED_WORDS}</p></body></html>`);
        writeFileSync(scratch.path('web/labelled.html'), Buffer.from('<!doctype html><html><head><meta charset="windows-1252"><title>Labelled</title></head><body><p id="words">Café naïve</p></body></html>', 'latin1'));
      },
      // the page's own console: the stylesheet and the script beside it, each refused by the frame's CSP; nothing else (in
      // the pinned Electron's wording, "Loading the … '<url>' violates", which replaced Chromium's "Refused to load the …")
      { frames: [/^maws-artifact:\/\/[0-9a-f]{32}\/page\.html Loading the stylesheet '[^']*\/style\.css' violates the following Content Security Policy directive: "style-src /, /^maws-artifact:\/\/[0-9a-f]{32}\/page\.html Loading the script '[^']*\/app\.js' violates the following Content Security Policy directive: "script-src /] },
    );
  });

  // UX wave U6b-2 (M6; B2): a video by a path plays and seeks in the artifact store's player and starts by itself never;
  // its position is the tab's, so moved to the main area it is at the time it left, paused. A sound plays,
  // and seeks to a time it has not loaded: two minutes of WAV at 44.1 kHz (10.6 MB, as the scene of record's), of which
  // the player, preloading metadata, holds the start; the seek near its end is answered by a ranged request for it.
  // Playing, hidden by the tree in its place, it leaves no element, and comes back paused at its time (Decision Log 29).
  test('a video by a path plays and seeks, and a sound plays and seeks to a time not yet loaded by a ranged request; moved to the main area the video is at the time it left', async () => {
    await withProduct(async (p) => {
      writeFileSync(p.scratch.path('clip.webm'), await recordedWebm(p.page));
      writeFileSync(p.scratch.path('long.wav'), silentWav(120, 44_100));
      const before = await snapshot(p);
      const path = p.scratch.path('clip.webm');
      const viewer = await openInViewer(p, 'clip.webm');
      await expect(viewer).toHaveAttribute('data-frame', 'video');
      const video = viewer.locator('video[data-artifact-media="video"]');
      await expect(video).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/clip\.webm$/);
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
      expect(await video.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime]), 'it does not start by itself').toEqual([true, 0]);
      await video.evaluate(async (v: HTMLVideoElement) => {
        v.muted = true;
        await v.play();
      });
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { message: 'it plays' }).toBeGreaterThan(1.2);
      const seeked = await video.evaluate(
        (v: HTMLVideoElement) =>
          new Promise<number>((resolve) => {
            v.pause();
            v.addEventListener('seeked', () => resolve(v.currentTime), { once: true });
            v.currentTime = 1;
          }),
      );
      expect(seeked).toBeCloseTo(1, 1);

      await sideColumn(p.page).locator(`[data-files-tab][data-file="${path}"] [data-move-to-main]`).click();
      const moved = p.page.locator(`[data-region="main"] [data-file-viewer][data-path="${path}"] video[data-artifact-media="video"]`);
      await expect.poll(() => moved.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
      await expect.poll(() => moved.evaluate((v: HTMLVideoElement) => v.currentTime), { message: 'at the time it left' }).toBeCloseTo(1, 1);
      // paused (Decision Log 33): once it could play (HAVE_FUTURE_DATA), an observation window as B15's, bounded and no
      // barrier (no event says that playback is not coming), across which it stays paused at the same time
      await expect.poll(() => moved.evaluate((v: HTMLVideoElement) => v.readyState), { message: 'it could play' }).toBeGreaterThanOrEqual(3);
      const movedStill = await moved.evaluate((v: HTMLVideoElement) => v.currentTime);
      await p.page.waitForTimeout(2_000);
      expect(await moved.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime]), 'paused').toEqual([true, movedStill]);

      const sound = await openInViewer(p, 'long.wav');
      await expect(sound).toHaveAttribute('data-frame', 'audio');
      const audio = sound.locator('audio[data-artifact-media="audio"]');
      const src = (await audio.getAttribute('src'))!;
      expect(src).toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/long\.wav$/);
      await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(120, 0);
      // it does not start by itself (Decision Log 33): once it could (HAVE_FUTURE_DATA), an observation window as B15's,
      // bounded and no barrier (no event says that playback is not coming), across which it stays paused at the same time
      await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.readyState), { message: 'it could play' }).toBeGreaterThanOrEqual(3);
      const soundStill = await audio.evaluate((a: HTMLAudioElement) => a.currentTime);
      await p.page.waitForTimeout(2_000);
      expect(await audio.evaluate((a: HTMLAudioElement) => [a.paused, a.currentTime]), 'it does not start by itself').toEqual([true, soundStill]);
      await audio.evaluate(async (a: HTMLAudioElement) => {
        a.muted = true;
        await a.play();
      });
      await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime), { message: 'it plays' }).toBeGreaterThan(0);

      // staged: paused, and the target outside every range the element holds
      const target = 108;
      const held = await audio.evaluate((a: HTMLAudioElement, target) => {
        a.pause();
        const ranges: [number, number][] = [];
        for (let k = 0; k < a.buffered.length; k++) ranges.push([a.buffered.start(k), a.buffered.end(k)]);
        return { ranges, holds: ranges.some(([start, end]) => start <= target && target <= end) };
      }, target);
      expect(held.holds, `the target, ${target} s, is not loaded yet: ${JSON.stringify(held.ranges)}`).toBe(false);
      const entriesBefore = entryRanges(p, src).length; // a request made before the seek (a metadata tail read) does not count
      const landed = await audio.evaluate(
        (a: HTMLAudioElement, target) =>
          new Promise<number>((resolve) => {
            a.addEventListener('seeked', () => resolve(a.currentTime), { once: true });
            a.currentTime = target;
          }),
        target,
      );
      expect(landed, 'the seek succeeded').toBeCloseTo(target, 0);
      // a ranged request, made after the seek, from at least 90 s into the file's bytes (44-byte header, 88,200 bytes a second)
      const from = 44 + 90 * 88_200;
      await expect
        .poll(() => entryRanges(p, src).slice(entriesBefore).some((range) => Number(/^bytes=(\d+)-/.exec(range)?.[1] ?? -1) >= from), { message: `a ranged request from byte ${from} or later reached the responder` })
        .toBe(true);

      // Decision Log 29: the sound playing, the tree shown in the file's place takes its element out of the document; shown
      // again it is paused at the time it left. The side column at its least width leaves the tab room for the file alone,
      // so the tree's button shows the tree in the file's place. The time is read and the button pressed in one turn of the
      // page, so the time the tab keeps (the element's last report while it played) is at most that time.
      await audio.evaluate(async (a: HTMLAudioElement) => {
        a.muted = true;
        await a.play();
      });
      await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.paused), { message: 'the sound plays' }).toBe(false);
      await p.page.getByRole('separator', { name: 'Resize right panel' }).press('Home');
      const soundTab = `[data-files-tab][data-file="${p.scratch.path('long.wav')}"]`;
      await expect(sideColumn(p.page).locator(`${soundTab} [data-files-tree]`), 'a tab too narrow for the tree beside the file').toHaveCount(0);
      const left = await p.page.evaluate((tab) => {
        const time = document.querySelector<HTMLAudioElement>(`${tab} audio[data-artifact-media="audio"]`)!.currentTime;
        document.querySelector<HTMLElement>(`${tab} [data-files-tree-toggle]`)!.click();
        return time;
      }, soundTab);
      await expect(sideColumn(p.page).locator(`${soundTab} [data-files-tree][data-place="instead"]`), 'the tree in the file’s place').toBeVisible();
      await expect(p.page.locator('audio[data-artifact-media="audio"]'), 'no audio element left').toHaveCount(0);
      // the tree's own button (the file's bar keeps its copy, hidden and inert with the file, while the tree stands in its place)
      await sideColumn(p.page).locator(`${soundTab} [data-files-tree][data-place="instead"] [data-files-tree-toggle]`).click();
      const back = sound.locator('audio[data-artifact-media="audio"]');
      await expect.poll(() => back.evaluate((a: HTMLAudioElement) => a.readyState), { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
      await expect.poll(() => back.evaluate((a: HTMLAudioElement) => a.currentTime), { message: 'at the time it left' }).toBeCloseTo(left, 0);
      // paused (Decision Log 33's form): once it could play (HAVE_FUTURE_DATA), an observation window as B15's, bounded and
      // no barrier (no event says that playback is not coming), across which it stays paused at the same time
      await expect.poll(() => back.evaluate((a: HTMLAudioElement) => a.readyState), { message: 'it could play' }).toBeGreaterThanOrEqual(3);
      const backStill = await back.evaluate((a: HTMLAudioElement) => a.currentTime);
      await p.page.waitForTimeout(2_000);
      expect(await back.evaluate((a: HTMLAudioElement) => [a.paused, a.currentTime]), 'paused').toEqual([true, backStill]);
      expect(await snapshot(p), 'nothing created').toEqual(before);
    });
  });

  // UX wave U6b-2 (M6; B16): a clip the player cannot play is no disabled player: its row says so and keeps Open
  // externally (decision 16; card 3).
  test('a clip the player cannot play shows its sentence and Open externally', async () => {
    await withProduct(
      async (p) => {
        const before = await snapshot(p);
        const viewer = await openInViewer(p, 'broken.mp4');
        await expect(viewer).toHaveAttribute('data-kind', 'frame');
        await expect(viewer, 'the row in the player’s place').toHaveAttribute('data-frame', 'row', { timeout: 20_000 });
        const row = viewer.locator('[data-external-row]');
        await expect(row.getByText('This video can’t be played here.', { exact: true })).toBeVisible();
        await expect(viewer.locator('video, [data-artifact-media]')).toHaveCount(0);
        await row.getByRole('button', { name: 'Open externally', exact: true }).click();
        await expect.poll(() => openedFiles(p)).toEqual([p.scratch.path('broken.mp4')]);
        expect(await snapshot(p), 'nothing created').toEqual(before);
      },
      (scratch) => writeFileSync(scratch.path('broken.mp4'), Buffer.from('These invented bytes are no video at all.\n'.repeat(64))),
    );
  });

  // UX wave U6b-2 (M6; B7): a PDF replaced on disk is read again on its folder's event, which asks for a new token: the
  // frame is made again from it, the bar flashes Updated, and the new version is what is drawn (its square red, the first's
  // black).
  test('a PDF replaced on disk is drawn again', async () => {
    await withProduct(
      async (p) => {
        const before = await snapshot(p);
        const viewer = await openInViewer(p, 'doc.pdf');
        await expect(viewer).toHaveAttribute('data-frame', 'pdf');
        const frame = viewer.locator('[data-artifact-frame="pdf"]');
        await expect.poll(() => drawnMark(p, frame), { timeout: 15_000, message: 'the first version drawn: its black square' }).toBeGreaterThan(DRAWN);
        const first = (await frame.getAttribute('src'))!;
        await expect(viewer.locator('[data-updated]')).toHaveCount(0);
        writeFileSync(p.scratch.path('doc.pdf'), minimalPdf(undefined, INVENTED_RED));
        await expect.poll(() => frame.getAttribute('src'), { timeout: 20_000, message: 'the frame drawn from a new token' }).not.toBe(first);
        await expect(frame).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/doc\.pdf#toolbar=0&navpanes=0$/);
        await expect(viewer.locator('[data-updated]')).toHaveText('Updated');
        await expect(viewer).toHaveAttribute('data-frame', 'pdf');
        const after = (await frame.getAttribute('src'))!;
        await expect.poll(async () => (await pdfViewerOf(p.maws, after.slice(0, after.indexOf('#')))).filter((shown) => shown !== NOT_READY).length, { message: 'Chromium’s viewer, built, in the new frame' }).toBe(1);
        await expect.poll(() => drawnMark(p, frame, INVENTED_RED), { timeout: 15_000, message: 'the new version drawn: its red square' }).toBeGreaterThan(DRAWN);
        expect(await drawnMark(p, frame), 'the first version’s black square gone').toBeLessThan(DRAWN / 10);
        expect(await snapshot(p), 'nothing created').toEqual(before);
      },
      (scratch) => writeFileSync(scratch.path('doc.pdf'), minimalPdf()),
    );
  });

  test('a binary is an Open externally row', async () => {
    await withProduct(async (p) => {
      const viewer = await openInViewer(p, 'data.bin');
      await expect(viewer.locator('[data-external-row]')).toContainText('Binary · 12 B'); // the word cut (T327): its kind and its size
      await expect(viewer.getByRole('button', { name: 'Open externally' }), 'MAWS hands the OS no unknown binary').toHaveCount(0);
    });
  });

  test('a 20 MB file opens as a bounded head', async () => {
    const within = latencyBudgets();
    await withProduct(async (p) => {
      const row = await reveal(p, 'big.log');
      const started = Date.now();
      await row.click();
      const viewer = p.page.locator(`[data-file-viewer][data-path="${p.scratch.path('big.log')}"]`);
      await expect(notice(viewer)).toHaveText('1.0 MB of 20.0 MB', { timeout: MEASURED_WAIT_MS }); // the word cut (T322): the two sizes, beside Load more
      await expect(viewer.locator('[data-code-view] .cm-line').first()).toBeVisible({ timeout: MEASURED_WAIT_MS });
      within('big.log head shown after', Date.now() - started, 2_000, 'the read completed within two seconds');
      await expect(viewer.getByRole('button', { name: 'Load more' })).toBeVisible();
      await expect(viewer.getByRole('button', { name: 'Open externally' })).toBeVisible();
    });
  });

  test('a 2 MB text file loads whole and jumps past the first chunk', async () => {
    // Line 30,000 edited in place (same length), so Review's hunk opens the viewer there.
    const marker = generatedLine(MARKER_LINE).replace("'target'", "'TARGET'");
    const within = latencyBudgets();
    await withProduct(
      async (p) => {
        const review = await openReview(p);
        const generated = await selectReviewFile(review, 'src/generated.ts');
        const notices = await recordNotices(p.page);
        const started = Date.now();
        await generated.locator('[data-open-file]').click(); // openFile(A, src/generated.ts, 30000): its first hunk, the counter's being src/app.ts's
        const viewer = p.page.locator(`[data-file-viewer][data-path="${p.scratch.path('src/generated.ts')}"]`);
        await expectLandedOn(p.page, marker, MEASURED_WAIT_MS);
        await expect(notice(viewer)).toHaveCount(0, { timeout: MEASURED_WAIT_MS });
        within('generated.ts complete after', Date.now() - started, 2_000, 'the file loaded whole and landed within two seconds');
        const seen = await notices();
        // the word cut (T324): the arrival is a ring named by these words; a bounded head's notice is the two sizes alone (T322)
        expect(seen.some((text) => /^Loading .+ of 2\.1 MB$/.test(text)), `a Loading notice was shown: ${JSON.stringify(seen)}`).toBe(true);
        expect(seen.filter((text) => /^[\d.]+ [KM]?B of /.test(text)), 'never a bounded head').toEqual([]);
        await expect.poll(async () => (await documentEnd(viewer)).number).toBe(GENERATED_LINES + 1); // the empty line after the last newline
        const end = await documentEnd(viewer);
        expect(end.last).toBe('');
        expect(end.beforeLast, "the document's last line is the file's").toBe(generatedLine(GENERATED_LINES));
      },
      (scratch) => {
        const path = scratch.path('src/generated.ts');
        const lines = readFileSync(path, 'utf8').split('\n');
        lines[MARKER_LINE - 1] = marker;
        writeFileSync(path, lines.join('\n'));
      },
    );
  });

  test('a symlink out of the root is refused with the path', async () => {
    await withProduct(async (p) => {
      const row = await reveal(p, 'link-out');
      await expect(row).toContainText(`Symbolic link → ${p.scratch.outsideFile}`);
      for (const path of [p.scratch.path('link-out'), `${p.scratch.dir}/../`, p.scratch.siblingFile]) {
        const result = await invoke(p.page, 'files.read', { appSessionId: p.scratch.appSessionId, path });
        expect(result, path).toEqual({ ok: false, error: { code: 'internal', message: REFUSAL } });
      }
      // The row opens nothing.
      await row.click();
      await expect(p.page.locator('[data-file-viewer]')).toHaveCount(0);
    });
  });

  test('Review Uncommitted matches numstat and lists the untracked files', async () => {
    await withProduct(async (p) => {
      const review = await openReview(p);
      const sum = numstat(p.scratch);
      expect(sum).toEqual({ files: 2, added: 4, removed: 0 });
      // UX wave U5b-2 (§I; Decision Log 29, 4): the new files' lines are counted (scratch.txt's one line and link-out's
      // target, one line), and big.log, past the per-file cap, is named after the totals; the scope is the pressed chip's
      await expect(review.locator('[data-review-header]')).toHaveText(`5 files · +${sum.added + 2} −${sum.removed} · 1 untracked not counted`); // the word cut (T356, N35)
      // over the product's stack, the View menu opens against its button inside the window (measured)
      await expectViewMenuPlaced(review);
      await p.page.keyboard.press('Escape');
      await expect(p.page.getByRole('menu')).toHaveCount(0);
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
      // the counter across the stack: src/app.ts's three hunks (the TypeScript and Open file scenes land on its first and
      // third), then one each for src/staged.ts, link-out and scratch.txt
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
      // the word cut (T357): what the scope reads left the foot line for the pressed chip's tooltip and description
      await expect(review.locator('[data-chip="uncommitted"]')).toHaveAccessibleDescription('main · Working tree against HEAD');
    });
  });

  test('Staged appears only when the index differs', async () => {
    const within = latencyBudgets();
    await withProduct(async (p) => {
      const review = await openReview(p);
      const staged = review.locator('[data-chip="staged"]');
      await expect(staged).toBeVisible();
      p.scratch.git('reset', '--quiet');
      const reset = Date.now();
      await expect.poll(() => staged.count(), { timeout: MEASURED_WAIT_MS, intervals: [25] }).toBe(0);
      within('Staged gone after git reset', Date.now() - reset, 1_000, 'Staged gone within a second of the reset');
      // src/staged.ts, untracked now, keeps its one line in the totals (UX wave U5b-2: a new file's lines are counted)
      await expect(review.locator('[data-review-header]')).toHaveText('5 files · +6 −0 · 1 untracked not counted');
      await expect(reviewSection(review, 'src/staged.ts')).toHaveAttribute('data-kind', 'untracked');
    });
  });

  test('Open file lands at the first changed line and a second Open moves the line', async () => {
    await withProduct(async (p) => {
      const review = await openReview(p);
      const strip = await stripIds(p.page);
      const app = await selectReviewFile(review, 'src/app.ts');
      await app.locator('[data-open-file]').click();
      await expectLandedOn(p.page, '// added at line 5');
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

  test('git.changed refreshes the stack and keeps the file and line at the top', async () => {
    await withProduct(async (p) => {
      await shortWindow(p); // so the stack scrolls
      const review = await openReview(p);
      const app = reviewSection(review, 'src/app.ts');
      await expect(app.locator('[data-review-body] table').first()).toBeVisible();
      // a reader's scroll into src/app.ts's diff: its header sticks at the scroller's top over its body (measured)
      await scrollIntoSection(review, 'src/app.ts', 150);
      const before = await settledTop(review);
      expect(before.path).toBe('src/app.ts');
      expectHeaderSticks(before, 'src/app.ts read in its middle');
      test.info().annotations.push({ type: 'the place before the change', description: `${before.path} · ${before.row} · ${Math.round(before.offset)} px` });
      // a change above the place: README.md's section is drawn before src/app.ts's
      writeFileSync(p.scratch.path('README.md'), `${readFileSync(p.scratch.path('README.md'), 'utf8')}One more line.\n`);
      await expect(reviewSection(review, 'README.md')).toHaveCount(1, { timeout: 5_000 });
      await expect(review.locator('[data-review-header]')).toHaveText('6 files · +7 −0 · 1 untracked not counted');
      expect((await sectionPaths(review))[0], 'the new section stands above the place').toBe('README.md');
      await expectPlaceAtTop(review, before, 'the same file and line at the top after the refresh');
    });
  });

  // X-072 (the U5b execution document's §F; M4): the place is the file and the line at the reading edge, kept through
  // whatever moves around it. The third file, src/app.ts, stands under two longer diffs made for the scene.
  test('the place survives: the same file and line at the top after another tool, a resize, a drag of the scroll bar and a wheel’s momentum', async () => {
    const added = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} added for the scene.`).join('\n');
    await withProduct(
      async (p) => {
        await shortWindow(p); // so the stack scrolls
        const review = await openReview(p);
        await expect.poll(() => sectionPaths(review)).toEqual(['README.md', 'notes/guide.md', 'src/app.ts', 'src/staged.ts', 'big.log', 'link-out', 'scratch.txt']);
        const stack = review.locator('[data-review-stack]');
        // the window resized, and the page laid out at its new size before the place is read
        const resize = async (width: number, height: number) => {
          const inner = () => p.page.evaluate(() => [window.innerWidth, window.innerHeight]);
          const was = await inner();
          await p.maws.app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setSize(width, height), [width, height] as const);
          await expect.poll(() => p.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), `the window at ${width} × ${height}`).toEqual([width, height]);
          await expect.poll(async () => JSON.stringify(await inner()) !== JSON.stringify(was), 'the page at its new size').toBe(true);
        };

        // scrolled by hand into the third file: its header sticks over its body (measured)
        await scrollIntoSection(review, 'src/app.ts', 150);
        await expect(reviewSection(review, 'src/app.ts').locator('[data-review-body] table').first()).toBeVisible();
        const read = await settledTop(review);
        expect(read.path).toBe('src/app.ts');
        expectHeaderSticks(read, 'the third file read in its middle');

        // the Files tool shown in Review's place, then Review again
        await openSurface(p.page, 'Files');
        await expect(surface(p.page, 'files').locator('[role="treeitem"]').first()).toBeVisible();
        await openSurface(p.page, 'Review');
        await expectPlaceAtTop(review, read, 'the same file and line after Files was shown');
        await resize(1100, 540);
        await expectPlaceAtTop(review, read, 'the same file and line after a resize');

        // a drag of the scroll bar's thumb with the mouse, held past the placer's gesture window before each further move
        // (stack-place.ts: a scroll is the person's within 500 ms of their input, or while a pointer is held), so only its
        // tracking of the held pointer keeps the later scrolls the person's; then a resize. The launch asks for classic
        // scroll bars, as on a Mac with a mouse: an overlay one takes no width and shows only while the stack scrolls,
        // so there is no thumb standing still to press.
        const scrollTop = () => stack.evaluate((el) => el.scrollTop);
        const bar = await stack.evaluate((el: HTMLElement) => {
          const box = el.getBoundingClientRect();
          const gutter = el.offsetWidth - el.clientLeft - el.clientWidth - parseFloat(getComputedStyle(el).borderRightWidth);
          const track = el.clientHeight; // no buttons on a Mac's scroll bar, and no horizontal one here
          const length = (track * el.clientHeight) / el.scrollHeight; // a longer minimum thumb still covers this middle
          const travel = (track - length) * (el.scrollTop / (el.scrollHeight - el.clientHeight));
          return { gutter, x: box.left + el.clientLeft + el.clientWidth + gutter / 2, y: box.top + el.clientTop + travel + length / 2, scrollTop: el.scrollTop };
        });
        expect(bar.gutter, "the stack's scroll bar takes width (classic scroll bars)").toBeGreaterThan(0);
        let pointer = bar.y;
        const pull = async (pixels: number, message: string) => {
          // the thumb moved down a pixel at a time until the stack has scrolled `pixels` further
          const from = await scrollTop();
          for (let step = 0; step < 120 && (await scrollTop()) - from < pixels; step++) await p.page.mouse.move(bar.x, ++pointer);
          expect((await scrollTop()) - from, message).toBeGreaterThanOrEqual(pixels);
        };
        await p.page.mouse.move(bar.x, bar.y);
        await p.page.mouse.down();
        await p.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(Math.abs((await scrollTop()) - bar.scrollTop), 'the press is on the thumb (one on the track would page)').toBeLessThanOrEqual(1);
        await pull(40, 'the thumb’s first move scrolls the stack');
        await p.page.waitForTimeout(PAST_THE_GESTURE);
        await pull(40, 'held past the gesture window, the thumb’s move still scrolls the stack');
        await p.page.waitForTimeout(PAST_THE_GESTURE);
        await pull(40, 'and again');
        let last = NaN;
        let held = NaN;
        await expect
          .poll(async () => {
            [last, held] = [held, await scrollTop()];
            return held === last;
          }, 'the held thumb comes to rest')
          .toBe(true);
        await p.page.mouse.up();
        const dragged = await settledTop(review);
        expect(Math.abs((await scrollTop()) - held), 'the scrolls made while held stand after the release').toBeLessThanOrEqual(1);
        expect({ path: dragged.path, row: dragged.row }, 'the drag moved the place').not.toEqual({ path: read.path, row: read.row });
        await resize(1280, 460);
        await expectPlaceAtTop(review, dragged, 'the same file and line after the drag and a resize');

        // a wheel's momentum: a series of wheel events over the stack, each smaller than the last; then a resize
        const box = (await stack.boundingBox())!;
        await p.page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.6);
        for (const delta of [-40, -30, -24, -18, -12, -8, -4, -2, -1]) {
          await p.page.mouse.wheel(0, delta);
          await p.page.waitForTimeout(16);
        }
        const wheeled = await settledTop(review);
        expect({ path: wheeled.path, row: wheeled.row }, 'the wheel moved the place').not.toEqual({ path: dragged.path, row: dragged.row });
        await resize(1100, 540);
        await expectPlaceAtTop(review, wheeled, 'the same file and line after the wheel and a resize');
      },
      (scratch) => {
        for (const file of ['README.md', 'notes/guide.md']) writeFileSync(scratch.path(file), `${readFileSync(scratch.path(file), 'utf8')}${added}\n`);
      },
      { appKitDefaults: { AppleShowScrollBars: 'Always' } }, // classic scroll bars, whatever the desktop's setting
    );
  });

  test('the viewer follows an edit to its file', async () => {
    const within = latencyBudgets();
    await withProduct(async (p) => {
      await shortWindow(p); // so the code view scrolls
      const viewer = await openInViewer(p, 'src/app.ts');
      const firstLine = () => viewer.locator('.cm-content .cm-line').first().textContent();
      await expect.poll(firstLine).toBe('export function f1(): number {');
      const scroller = viewer.locator('.cm-scroller');
      const offset = await scroller.evaluate((el) => {
        el.scrollTop = Math.min(40, el.scrollHeight - el.clientHeight);
        return el.scrollTop;
      });
      expect(offset, 'the code view scrolled, so keeping the offset means something').toBeGreaterThan(0);
      const path = p.scratch.path('src/app.ts');
      const started = Date.now();
      writeFileSync(path, `// a new first line\n${readFileSync(path, 'utf8')}`);
      await expect.poll(async () => viewer.locator('.cm-content').textContent(), { timeout: MEASURED_WAIT_MS, intervals: [25] }).toContain('// a new first line');
      within('viewer updated after', Date.now() - started, 1_000, 'the viewer updated within a second of the write');
      expect(await scroller.evaluate((el) => el.scrollTop), 'the scroll is kept').toBe(offset);
    });
  });

  test('Review with a path outside the roots is refused', async () => {
    await withProduct(async (p) => {
      const id = await addressed(p.page, p.scratch.appSessionId); // the page's tabs hold the session's address
      await restoreWithTab(p, [
        { id: `diff:${id}:uncommitted @ src/app.ts`, kind: 'diff', appSessionId: id as AppSessionId, ref: 'uncommitted @ src/app.ts', pinned: false },
        { id: `diff:${id}:uncommitted @ /etc/hosts`, kind: 'diff', appSessionId: id as AppSessionId, ref: 'uncommitted @ /etc/hosts', pinned: false },
      ]);
      const tabs = mainTabs(p.page);
      await expect(tabs.getByRole('tab', { name: /^Diff · uncommitted @ \/etc\/hosts/ })).toBeVisible({ timeout: 15_000 });
      const outside = p.page.locator('[data-diff-tab="uncommitted @ /etc/hosts"]');
      await expect(outside.locator('[data-review-refused]')).toContainText(`Refused: ${REFUSAL}`);
      await expect(outside.locator('[data-review-refused]')).toContainText('/etc/hosts');
      // the refused path is never a section and never opened; the stack under the refusal is the scope's
      await expect(outside.locator('[data-review-file="/etc/hosts"]')).toHaveCount(0);
      await expect(outside.locator('[data-review-refused] [data-open-file]')).toHaveCount(0);
      // The other ref renders the same Review with its file's section at the top, under C5's title.
      await tabs.getByRole('tab', { name: /^Diff · uncommitted @ src\/app\.ts/ }).click();
      const inside = p.page.locator('[data-diff-tab="uncommitted @ src/app.ts"] [data-review]');
      await expect(reviewSection(inside, 'src/app.ts').locator('[data-review-body] table').first()).toBeVisible();
      await expect.poll(async () => (await stackTop(inside))?.path, 'its section at the top').toBe('src/app.ts');
      await expectToolbarAsDrawn(inside, "the diff tab's toolbar as drawn at the main area's width");
      await expect.poll(() => hunkCounter(inside)).toEqual({ index: 1, count: SCRATCH_HUNKS });
    });
  });

  test('the Files tree and the viewer use tokens only in both themes', async () => {
    await withProduct(
      async (p) => {
        // A refused row: an in-root directory the service cannot open is answered with the refusal. UX wave U6b-4b (§G;
        // L11): the row reads the folder's first sentence in place of the command's words. Its title holds the sentence whole
        // (a narrow row cuts it); the word cut (N11) drops the command's words under a notice that names its cause.
        const locked = await reveal(p, 'locked');
        await locked.click();
        const refusedRow = p.panel.locator('[data-tool="files"] [data-notice="refused"]');
        await expect(refusedRow).toContainText(FOLDER_OUTSIDE);
        await expect(refusedRow).toHaveAttribute('data-notice-cause', 'outside');
        await expect(refusedRow, 'the sentence whole, in the row’s title, without the service’s words (N11)').toHaveAttribute('title', FOLDER_OUTSIDE);
        await expect(refusedRow).not.toContainText(REFUSAL);
        await expect(refusedRow, 'no “Refused: …”').not.toContainText('Refused');
        // UX wave U6b-2 (M6; Interfaces §H): a framed file whose load failed, its body the sentence and Open again. A PDF
        // kept in its tab is removed (its folder's watch says so, and its frame, already drawn, stays); shown again after
        // another tab, its frame asks its URL once more and the read for it fails.
        const stopped = await openInViewer(p, 'gone.pdf');
        await expect(stopped).toHaveAttribute('data-frame', 'pdf');
        await sideFileTab(p.page, 'gone.pdf').getByRole('tab').dblclick();
        await expect(sideFileTab(p.page, 'gone.pdf'), 'kept').not.toHaveAttribute('data-preview', 'true');
        rmSync(p.scratch.path('gone.pdf'));
        await expect(notice(stopped)).toHaveText('File removed');
        for (const theme of ['dark', 'light'] as const) {
          await menu(p.maws, `theme.${theme}`);
          await expect(p.page.locator('html')).toHaveAttribute('data-theme', theme);
          for (const [file, ready] of [
            ['src/app.ts', '[data-code-view] .cm-line'],
            ['README.md', '[data-markdown-view] h1'],
            ['img/dot.png', '[data-image-view] img'],
            ['doc.pdf', '[data-artifact-frame="pdf"]'], // UX wave U6b-2: drawn in its frame, the bar judged with Open externally in it
          ] as const) {
            const viewer = await openInViewer(p, file);
            await expect(viewer.locator(ready).first()).toBeVisible();
            if (file === 'doc.pdf') await expect(viewer.getByRole('button', { name: 'Open externally', exact: true }), 'the bar’s Open externally').toBeVisible();
            // UX wave U6b-1: the scan covers the tree's column at the file's left and the preview tab's italic title
            await expect(p.panel.locator('[data-files-tree][data-place="beside"]')).toBeVisible();
            await expect(sideFileTab(p.page, basename(file))).toHaveAttribute('data-preview', 'true');
            // UX wave U6b-3a: the scan covers the Changed group, a letter, a dot and an entry git ignores in the tree
            await expect(p.panel.locator('[data-tool="files"] [data-files-changed]')).toBeVisible();
            await expect(p.panel.locator('[data-tool="files"] [data-changed-row]').first()).toBeVisible();
            await expect(treeRow(p, p.scratch.path('scratch.txt'))).toHaveAttribute('data-letter', 'U');
            await expect(treeRow(p, p.scratch.path('src'))).toHaveAttribute('data-dot', 'M');
            await expect(treeRow(p, p.scratch.path('big.log'))).toHaveAttribute('data-ignored', '');
            expect(await otherThemeColours(p.page), `${theme}: the tree with a refused row, the Changed group and its marks beside ${file}, its tab the preview`).toEqual([]);
          }
          // UX wave U6b-3b (§G): the scan covers Go to file's field (drawn in every tree column, here with the keyboard),
          // its list in the tree's place with its first row highlighted, and its line for no match (the line's one drawing
          // that the searching and the offline lines share; the failure's own is scanned last). Esc empties the field.
          const files = surface(p.page, 'files');
          const field = files.locator('[data-files-filter]');
          await goToFile(p.maws.app);
          await expect.poll(() => fieldHasKeyboard(p.page), { message: `${theme}: the field has the keyboard` }).toBe(true);
          await field.fill('app.ts');
          await expect(files.locator(`[data-files-results]:not([aria-busy]) [data-files-result][data-path="${p.scratch.path('src/app.ts')}"]`), `${theme}: the list, its first row highlighted`).toHaveAttribute('aria-selected', 'true');
          expect(await otherThemeColours(p.page), `${theme}: Go to file’s field, and its list with a highlighted row in the tree’s place`).toEqual([]);
          await field.fill('zzqx');
          await expect(files.locator('[data-files-line][data-line="none"]'), `${theme}: the line for no match`).toHaveText('No matching files');
          expect(await otherThemeColours(p.page), `${theme}: Go to file’s line for no match`).toEqual([]);
          await field.press('Escape');
          await expect(field, 'Esc empties the field').toHaveValue('');
          await expect(files.locator('[data-files-results], [data-files-line]'), 'the tree back in the list’s place').toHaveCount(0);
          // UX wave U6b-2: the failure body and its button
          await sideFileTab(p.page, 'gone.pdf').getByRole('tab').click();
          await expect(stopped, 'the read for its frame failed').toHaveAttribute('data-frame', 'failed', { timeout: 20_000 });
          await expect(stopped.locator('[data-frame-stopped]').getByRole('button', { name: 'Open again', exact: true })).toBeVisible();
          expect(await otherThemeColours(p.page), `${theme}: the failure body of a framed file, and its Open again`).toEqual([]);
        }
        // UX wave U6b-3b (§G): Go to file's line for a search that failed, in both themes, last of all: the repository's
        // configuration is given a line git cannot read (and given back after). The lister keeps a folder's list for ten
        // seconds from its load, so the text is changed until an ask loads the folder again and fails.
        const config = p.scratch.path('.git/config');
        const readable = readFileSync(config, 'utf8');
        writeFileSync(config, `${readable}[core\n\tan invented line git cannot read\n`);
        try {
          const files = surface(p.page, 'files');
          const field = files.locator('[data-files-filter]');
          const failed = files.locator('[data-files-line][data-line="failed"]');
          await goToFile(p.maws.app);
          await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
          let attempt = 0;
          await expect(async () => {
            attempt += 1;
            await field.fill(`zzqx${attempt}`);
            const settled = files.locator('[data-files-line][data-line="none"], [data-files-line][data-line="failed"]');
            await expect(settled, 'the text’s answer or its failure').toHaveCount(1);
            expect(await settled.getAttribute('data-line'), 'an ask that read the folder again').toBe('failed');
          }).toPass({ timeout: 30_000, intervals: [1_000] });
          for (const theme of ['dark', 'light'] as const) {
            await menu(p.maws, `theme.${theme}`);
            await expect(p.page.locator('html')).toHaveAttribute('data-theme', theme);
            await expect(failed, `${theme}: the line for a search that failed`).toHaveText('Files could not be searched.');
            expect(await otherThemeColours(p.page), `${theme}: Go to file’s line for a search that failed`).toEqual([]);
          }
        } finally {
          writeFileSync(config, readable);
        }
      },
      (scratch) => {
        mkdirSync(scratch.path('locked'), { mode: 0o000 });
        // UX wave U6b-3a: an entry git ignores, by the repository's own exclude file, so no tracked file changes
        mkdirSync(scratch.path('.git/info'), { recursive: true });
        appendFileSync(scratch.path('.git/info/exclude'), '*.log\n');
        // UX wave U6b-2: a PDF the viewer can draw in place of the scratch's placeholder, and one to remove
        writeFileSync(scratch.path('doc.pdf'), minimalPdf());
        writeFileSync(scratch.path('gone.pdf'), minimalPdf());
      },
      // UX wave U6b-2: the removed PDF's frame asking its URL again, answered 404 before a byte (the responder's one answer)
      { frames: [/^maws-artifact:\/\/[0-9a-f]{32}\/gone\.pdf(#\S*)? Failed to load resource: the server responded with a status of 404 \(Not Found\)$/], gitHome: true }, // UX wave U6b-3a: gitHome
    );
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
      const sub = join(worktree, 'sub');
      mkdirSync(sub);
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
      const hoverPlace = async () => {
        const hover = page.locator('[data-hover-card]');
        await expect(async () => {
          await page.mouse.move(700, 20);
          await (await sessionRow()).hover();
          await expect(hover).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 10_000 });
        return hover.getByTestId('hover-place');
      };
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
      // the word cut (W73): the hover card's place line is the branch ("worktree w1" where it knows none), the worktree's
      // folder its tooltip and description
      const place = await hoverPlace();
      await expect(place).toHaveText(/^(⎇ \S+|worktree w1)$/);
      await expect(place).toHaveAccessibleDescription(worktree);
      await page.mouse.move(700, 20);

      // `cd` into a sub-folder of the worktree: the folder row's text ends with it, at the same height; nothing else moves.
      await card();
      await expect(branchRow('worktree-w1')).toBeVisible();
      await expect(folderRow()).toHaveText(worktree); // the card as it shows the worktree, before the height is read
      const heightOf = async () => (await sessionCard(page, 'Environment').boundingBox())!.height;
      const heightIn = await heightOf();
      append([row(sub, 'main', 'Working in a sub-folder')]);
      await expect(folderRow(), 'the folder row ends with the sub-folder').toHaveText(/\/sub$/, { timeout: 20_000 });
      await expect(folderRow()).toHaveText(sub);
      await expect.poll(heightOf, { message: 'the card keeps its height' }).toBe(heightIn);
      await expect(movedFrom()).toHaveText(moved);
      await expect(branchRow('worktree-w1')).toBeVisible();
      await expect(await mark()).toBeVisible();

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

// ---- UX wave U6b-4b: the notice of a file that cannot be read --------------------------------------------------------

test.describe('UX wave U6b-4b: the notice of a file that cannot be read', () => {
  // L8 (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, §G): a path link to a file that is not there opens its
  // tab beside the chat, which reads the notice of its cause in place of the command's words: "No file at this path." and the
  // path under it, with neither Copy path nor Retry; the word cut (N11) drops the service's words under a notice that names
  // its cause. Waits on the notice's cause.
  test('a path with no file reads “No file at this path.”', async () => {
    const repo = await ScratchRepo.create({ sentinels: false });
    const store = await StoreFixture.create();
    let maws: MawsLaunch | null = null;
    try {
      const sid = '5e551011-0000-4000-8000-0000000000b7';
      const missing = repo.path('never-written.txt');
      const at = '2026-11-18T10:00:00.000Z';
      const row = { cwd: repo.root, sessionId: sid, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300' };
      await store.addTranscript(repo.root, sid, [
        { ...row, type: 'user', uuid: 'u-u6b4b-code-1', parentUuid: null, message: { role: 'user', content: 'Where are the notes?' } },
        {
          ...row, type: 'assistant', uuid: 'a-u6b4b-code-1', parentUuid: 'u-u6b4b-code-1',
          message: { id: 'msg_u6b4bc01', type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text: `They would be in [the notes](${missing}).` }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
        },
      ]);
      writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: { [repo.root]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: '', CLAUDE_CONFIG_DIR: store.configHome, MAWS_HARNESS: '0' } });
      const { page } = maws;
      const appId = await indexedSession(page, sid);
      await (await sidebarRow(page, { appSessionId: appId })).click();
      const link = page.locator(`[data-region="main"] [data-chip="path"][data-path="${missing}"]`);
      await expect(link).toBeVisible({ timeout: 20_000 });
      await link.click();
      const notice = sideColumn(page).locator(`[data-file-viewer][data-path="${missing}"] [data-refusal]`);
      await expect(notice, 'the notice of a missing file').toHaveAttribute('data-notice-cause', 'not-found', { timeout: 20_000 });
      await expect(notice).toHaveAttribute('role', 'alert');
      expect(await notice.locator('p').allTextContents(), 'the sentence and the path').toEqual(['No file at this path.', missing]);
      await expect(notice.locator('[data-notice-detail]'), 'no service words under a notice that names its cause (N11)').toHaveCount(0);
      await expect(notice.locator('[data-notice-copy], [data-notice-retry]'), 'neither Copy path nor Retry').toHaveCount(0);
      expect(existsSync(missing), 'nothing created').toBe(false);
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws?.cleanup();
      repo.dispose();
      await store.dispose();
    }
  });
});

// ---- UX wave U6b-3a: Files shows what changed ------------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md (Interfaces §C and §F, scenes G1 and G2; acceptance B1
// to B3). The stub-mode product over the scratch repository, reshaped before the launch so that git's status lists
// exactly what a scene reads; every name in it is invented. Files draws a Changed group above the tree (its heading
// `[data-files-changed]` with `data-count`; a row `[data-changed-row]` with `data-path` and `data-letter`), the letters
// and dots on the tree's rows (`data-letter`, `data-dot`) and the entries git ignores muted (`data-ignored`); a tree row
// is found by its `data-kind` (`treeRow`), which a Changed row does not carry. Each scene runs alone: it launches the
// product over a repository of its own and reads nothing another scene left. No scene sleeps or reads a time: each
// waits on the marker it then reads, under the ordinary timeout.

const filesOf = (p: Product) => surface(p.page, 'files');
const changedHeading = (p: Product) => filesOf(p).locator('[data-files-changed]');
const changedRows = (p: Product) => filesOf(p).locator('[data-changed-row]');
const changedRow = (p: Product, relative: string) => filesOf(p).locator(`[data-changed-row][data-path="${p.scratch.path(relative)}"]`);

// The token an element is drawn in: the first of `TONES` whose colour is the element's computed `color`, else that colour
// itself, so a failure says what was drawn.
const TONES = ['--danger', '--warning', '--success', '--fg-muted', '--fg'];
const drawnIn = (element: Locator) =>
  element.evaluate((node, names) => {
    const own = getComputedStyle(node).color;
    const probe = document.createElement('span');
    document.body.append(probe);
    try {
      for (const name of names) {
        probe.style.color = `var(${name})`;
        if (getComputedStyle(probe).color === own) return name;
      }
      return own;
    } finally {
      probe.remove();
    }
  }, TONES);
// Decision 10 (R1): the token each letter is drawn in
const LETTER_TOKEN = { M: '--warning', A: '--success', U: '--success', R: '--success', D: '--danger', '!': '--danger' } as const;
// A measured box as a failure message prints it
const boxText = (name: string, box: { x: number; y: number; width: number; height: number } | null) =>
  box === null ? `${name}: not drawn` : `${name}: x ${Math.round(box.x)}, y ${Math.round(box.y)}, ${Math.round(box.width)} × ${Math.round(box.height)}`;

// The three stages a merge leaves for a conflicted path (base, ours, theirs), written into the index with
// `git update-index --index-info`, the working tree's file left as it is: `git status` then lists the path as unmerged
// (UU), with its file on disk.
function unmerged(scratch: CodeScratch, relative: string): void {
  const git = (args: string[], input: string) => execFileSync('git', args, { cwd: scratch.dir, env: scratch.gitEnv, input, encoding: 'utf8' }).trim();
  const [base, ours, theirs] = [CONFLICT_BLOCK.base, CONFLICT_BLOCK.mine, CONFLICT_BLOCK.theirs].map((line) => git(['hash-object', '-w', '--stdin'], `${line}\n`));
  git(['update-index', '--index-info'], [`0 ${'0'.repeat(40)}\t${relative}`, `100644 ${base} 1\t${relative}`, `100644 ${ours} 2\t${relative}`, `100644 ${theirs} 3\t${relative}`, ''].join('\n'));
}

// G1's repository: the scratch's own modified src/app.ts (M), staged src/staged.ts (A) and untracked scratch.txt (U), and
// four more: README.md deleted from the working tree (D), notes/guide.md renamed in the index (R), the three stages of a
// conflict on conflicts/merge.ts (!, its file still on disk) and a new folder of two files (one entry, U). The scratch's
// other untracked entries (big.log, link-out) are removed. What git ignores is in the repository's own exclude file, so
// that no tracked file changes: the folder build/ and the files *.bin, which name the untracked cache.bin and the tracked
// data.bin, which stays plain (git never ignores a tracked file).
const G1_ROWS = [
  ['conflicts/merge.ts', '!', false],
  ['README.md', 'D', false],
  ['drafts', 'U', true],
  ['notes/handbook.md', 'R', false],
  ['scratch.txt', 'U', false],
  ['src/app.ts', 'M', false],
  ['src/staged.ts', 'A', false],
] as const;
function g1Repository(scratch: CodeScratch): void {
  for (const name of ['big.log', 'link-out', 'README.md']) rmSync(scratch.path(name));
  scratch.git('mv', 'notes/guide.md', 'notes/handbook.md');
  unmerged(scratch, 'conflicts/merge.ts');
  mkdirSync(scratch.path('drafts'));
  writeFileSync(scratch.path('drafts/one.md'), '# An invented first draft\n');
  writeFileSync(scratch.path('drafts/two.md'), '# An invented second draft\n');
  mkdirSync(scratch.path('.git/info'), { recursive: true });
  appendFileSync(scratch.path('.git/info/exclude'), 'build/\n*.bin\n');
  mkdirSync(scratch.path('build'));
  writeFileSync(scratch.path('build/out.js'), 'export const built = true;\n');
  writeFileSync(scratch.path('cache.bin'), Buffer.from([0x00, 0x01, 0x02]));
}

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
  // G1 (B1, B2). Waits on the heading's `data-count="7"` before it reads a row; then reads the rows, their letters and
  // tones and the tree's marks, each by its marker. After the folder's row, waits on that folder's tree row being open and
  // selected; after the deleted row, on Review's chip and on the deleted file's section in view; after the modified row,
  // on the file's viewer in its Files tab and the tab's preview mark. The heading's press waits on the rows' absence with
  // the heading still there before it measures the tree under it, and a second press on the seven rows; Refresh is
  // measured on the first root's row while the group is drawn. Each measured claim prints its boxes when it fails.
  test('G1: the Changed group lists a modified, an added, an untracked, a deleted, a renamed and a conflicted file and an untracked folder with their letters; a click opens each where it should; the tree carries the letters, the dots and the muted entries', async () => {
    await withProduct(async (p) => {
      await addTool(p, 'Files');
      const heading = changedHeading(p);
      await expect(heading, 'the group drawn from the status, its count').toHaveAttribute('data-count', '7');
      await expect(heading).toHaveText('Changed 7');
      await expect(heading).toHaveAttribute('aria-expanded', 'true');
      const listed = await changedRows(p).evaluateAll((rows) => rows.map((row) => [row.getAttribute('data-path'), row.getAttribute('data-letter'), row.hasAttribute('data-folder')]));
      expect(listed, 'one row per entry with its letter, the conflict first, then by path').toEqual(G1_ROWS.map(([relative, letter, folder]) => [p.scratch.path(relative), letter, folder]));
      for (const [relative, letter] of G1_ROWS) expect(await drawnIn(changedRow(p, relative).locator('[data-mark]')), `${relative}: ${letter} in its tone`).toBe(LETTER_TOKEN[letter]);

      // the tree: a dot on each folder above a change in the weightiest change's tone, the letters, and what git ignores muted
      const root = filesOf(p).locator('[role="treeitem"][data-kind="root"]');
      await expect(root, 'the root: a dot, its weightiest change the conflict').toHaveAttribute('data-dot', '!');
      expect(await drawnIn(root.locator('[data-mark]')), 'the root’s dot in the conflict’s tone').toBe('--danger');
      await expect(treeRow(p, p.scratch.path('conflicts'))).toHaveAttribute('data-dot', '!');
      await expect(treeRow(p, p.scratch.path('notes'))).toHaveAttribute('data-dot', 'R');
      const drafts = treeRow(p, p.scratch.path('drafts'));
      await expect(drafts, 'the untracked folder carries its own letter, no dot').toHaveAttribute('data-letter', 'U');
      await expect(drafts).not.toHaveAttribute('data-dot');
      await expect(treeRow(p, p.scratch.path('scratch.txt'))).toHaveAttribute('data-letter', 'U');
      await expect(treeRow(p, p.scratch.path('README.md')), 'a deleted file has no row in the tree').toHaveCount(0);
      for (const name of ['build', 'cache.bin']) {
        const row = treeRow(p, p.scratch.path(name));
        await expect(row, `${name}: git ignores it`).toHaveAttribute('data-ignored', '');
        expect(await drawnIn(row.locator('[data-name]')), `${name}: its name muted`).toBe('--fg-muted');
      }
      const tracked = treeRow(p, p.scratch.path('data.bin'));
      await expect(tracked).toBeVisible();
      await expect(tracked, 'a tracked file a rule names is not ignored').not.toHaveAttribute('data-ignored');
      expect(await drawnIn(tracked.locator('[data-name]')), 'data.bin: its name in the text colour').toBe('--fg');
      const src = treeRow(p, p.scratch.path('src'));
      await expect(src, 'src: a dot, its weightiest change the modified file').toHaveAttribute('data-dot', 'M');
      expect(await drawnIn(src.locator('[data-mark]')), 'src’s dot in the modified tone').toBe('--warning');
      const appRow = await reveal(p, 'src/app.ts');
      await expect(appRow).toHaveAttribute('data-letter', 'M');
      expect(await drawnIn(appRow.locator('[data-mark]')), 'src/app.ts: M in its tone').toBe('--warning');
      await expect(treeRow(p, p.scratch.path('src/staged.ts'))).toHaveAttribute('data-letter', 'A');

      // the folder's row: that folder opened and selected in the tree, and a file in it marked as the folder is
      await changedRow(p, 'drafts').click();
      await expect(drafts, 'drafts opened in the tree').toHaveAttribute('aria-expanded', 'true');
      await expect(drafts, 'and selected').toHaveAttribute('aria-selected', 'true');
      await expect(treeRow(p, p.scratch.path('drafts/one.md')), 'a file of the untracked folder').toHaveAttribute('data-letter', 'U');

      // the deleted row: Review on Uncommitted at that file, and no file's tab
      await changedRow(p, 'README.md').click();
      const review = surface(p.page, 'review').locator('[data-review]');
      await expect(review.locator('[data-chip="uncommitted"]'), 'Review on Uncommitted').toHaveAttribute('aria-pressed', 'true');
      await expect(reviewSection(review, 'README.md'), 'at the deleted file’s section').toBeInViewport();
      await expect(reviewSection(review, 'README.md')).toHaveAttribute('data-kind', 'deleted');
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${p.scratch.path('README.md')}"]`), 'no file’s tab for it').toHaveCount(0);

      // back in Files: the heading folds the group to its one line, the tree rising under it, and opens it again
      await openSurface(p.page, 'Files');
      await heading.click();
      await expect(heading).toHaveAttribute('aria-expanded', 'false');
      await expect(changedRows(p), 'folded: no Changed row').toHaveCount(0);
      await expect(heading, 'the heading and its count stay').toHaveText('Changed 7');
      const [folded, under] = [await heading.boundingBox(), await root.boundingBox()];
      expect(folded !== null && under !== null && Math.abs(under.y - (folded.y + folded.height)) <= 1, `the root’s row right under the folded heading: ${boxText('the heading', folded)}; ${boxText('the root’s row', under)}`).toBe(true);
      await heading.click();
      await expect(heading).toHaveAttribute('aria-expanded', 'true');
      await expect(changedRows(p), 'open again: the seven rows').toHaveCount(7);

      // Refresh stays on the first root's row, in its room at the row's end, with the group above it
      const refresh = filesOf(p).getByRole('button', { name: 'Refresh', exact: true });
      await expect(refresh).toHaveCount(1);
      await expect(refresh).toBeVisible();
      const [row, button] = [await root.boundingBox(), await refresh.boundingBox()];
      const onRow = row !== null && button !== null && button.y >= row.y - 1 && button.y + button.height <= row.y + row.height + 1 && button.x >= row.x + row.width - 1;
      expect(onRow, `Refresh on the first root’s row: ${boxText('the root’s row', row)}; ${boxText('Refresh', button)}; ${boxText('the heading', await heading.boundingBox())}`).toBe(true);

      // the modified row: the file beside the chat in the session's preview tab; only the tree's row of it is selected
      const app = p.scratch.path('src/app.ts');
      await changedRow(p, 'src/app.ts').click();
      await expect(sideColumn(p.page).locator(`[data-files-tab][data-file="${app}"] [data-file-viewer][data-path="${app}"]`), 'src/app.ts beside the chat').toBeVisible();
      await expect(sideFileTab(p.page, 'app.ts'), 'in the preview tab').toHaveAttribute('data-preview', 'true');
      await expect(treeRow(p, app), 'the tree’s row of the file in view selected').toHaveAttribute('aria-selected', 'true');
      await expect(changedRow(p, 'src/app.ts'), 'its Changed row stays plain').toHaveAttribute('aria-selected', 'false');
    }, g1Repository, { gitHome: true });
  });

  // G2 (B3). Waits on the first status's rows and the two ignored files' marks before it writes anything; after each act
  // on the disk, on the row or attribute that act should bring or take away: notes/guide.md's row after its write, its
  // absence after the restore with src/app.ts's row still there (the control); `data-ignored` on scratch.txt's tree row
  // after the line added to .gitignore; debug.keep-out's `data-letter="A"` and its `data-ignored` gone after `git add -f`,
  // trace.keep-out still muted beside it (the control). No act is made in the window between.
  test('G2: the group and the dimming follow the disk: a write and its restore, a line added to .gitignore, an ignored file added to the index by force', async () => {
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

      // a line added to .gitignore mutes the entry it names, with no Refresh
      const scratchTxt = treeRow(p, p.scratch.path('scratch.txt'));
      await expect(scratchTxt, 'scratch.txt untracked').toHaveAttribute('data-letter', 'U');
      await expect(scratchTxt, 'and not ignored').not.toHaveAttribute('data-ignored');
      appendFileSync(p.scratch.path('.gitignore'), 'scratch.txt\n');
      await expect(scratchTxt, 'named by the new line: muted').toHaveAttribute('data-ignored', '');
      await expect(changedRow(p, 'scratch.txt'), 'and gone from the group').toHaveCount(0);
      await expect(scratchTxt, 'with no letter').not.toHaveAttribute('data-letter');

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
// docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md (Interfaces §A to §C and §G, scenes G1 to G4, and G1b,
// B1's terminal; acceptance B1, B3, B5 and B6). The stub-mode product over the scratch repository, with invented files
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
// the charts; harbor/berth-log.ts (G3's file); quay/berth.ts and quay/berth-plan.txt (G4's query, `quayberth`, in a
// folder git tracks, so that a file written there later is an entry of the status of its own).
function goToFileRepository(scratch: CodeScratch): void {
  const files: [string, string][] = [
    ...PIER_FILES.map((relative): [string, string] => [relative, `An invented file for Go to file, ${relative}.\n`]),
    ...Array.from({ length: CHART_FILES }, (_, i): [string, string] => [`charts/chart-${String(i + 1).padStart(2, '0')}.txt`, `An invented chart, number ${i + 1}.\n`]),
    ['harbor/berth-log.ts', "export const berthLog = 'an invented log';\n"],
    ['quay/berth.ts', "export const berth = 'an invented berth';\n"],
    ['quay/berth-plan.txt', 'An invented plan of the berths.\n'],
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
// files.tree as the layout's own read answers it, for this session (its key the session's address)
type StoredTree = { sessions: Record<string, { width: number | null; folded: boolean; expanded: string[] }> };
async function storedTreeOf(p: Product): Promise<StoredTree['sessions'][string] | null> {
  const tree = await p.page.evaluate(async () => {
    const read = await window.maws.invoke('layout.get', { key: 'files.tree' });
    return read.ok ? (read.value.value as StoredTree | null) : null;
  });
  return tree?.sessions[await addressed(p.page, p.scratch.appSessionId)] ?? null;
}

test.describe('UX wave U6b-3b: Go to file', () => {
  // G1 (B1, B5). Starts with the side column closed (waits on no panel) and the composer's editor the active element; after
  // Go to file, waits on Files in view and the field being the active element; on the list not busy and holding the three
  // expected rows before it reads them (files only: no folder, no submodule) and the first's highlight; after Esc, on the
  // field emptied and the tree's list drawn again; after the second Esc, on the composer's editor being the active element.
  // Then, Files open, on the tree's scroller holding room past the offset it sets and reads back, and after the same
  // search and one Esc, on the tree's list drawn again before it compares that offset. Then on the second row's highlight
  // after ↓; after Enter, on the file's tab marker (kept) and the active element inside that file's text. After Go to
  // file from the file, on the field holding the keyboard with its text selected; after `app.ts:25`, on the list's one
  // row; after Enter, on the line's witness the scene "a TypeScript file highlights and jumps to the line" uses
  // (`expectLandedOn`) and the keyboard in that file's text.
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

  // G1b (B1, its last sentence: the same from a terminal that holds the keyboard). Puts a terminal in view in the upper
  // group and Files in the lower one (so the terminal stays in view while Files shows the search); waits on the terminal
  // (`[data-terminal-id]`) in view, then on its input being the active element; after Go to file, on the field being the
  // active element and the list not busy holding the three files; after Esc, on the field emptied; after the second Esc,
  // on the terminal's input being the active element again.
  test('G1b: Go to file from a terminal that holds the keyboard: the field has it; Esc twice gives it back to the terminal', async () => {
    await withProduct(async (p) => {
      const expected = PIER_FILES.map((relative) => p.scratch.path(relative));
      await openSurface(p.page, 'Terminal');
      await openSurface(p.page, 'Files');
      await moveSideTab(p.page, 'Files', 'below');
      await expect(sideGroup(p.page, 'lower').locator('[data-surface="files"]'), 'Files in the lower group').toBeVisible();
      await sideTab(sideGroup(p.page, 'upper'), /^Terminal/).click();
      const terminal = surface(p.page, 'terminal').locator('[data-terminal-id]');
      await expect(terminal, 'the terminal in view in the upper group').toBeVisible({ timeout: 15_000 });
      const input = terminal.locator('textarea');
      await input.focus();
      await expect(input, 'the keyboard in the terminal').toBeFocused();

      await goToFile(p.maws.app);
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('pier');
      await expect.poll(async () => (await resultPaths(p)).sort(), { message: 'the three files' }).toEqual([...expected].sort());
      await p.page.keyboard.press('Escape');
      await expect(fieldOf(p), 'Esc empties the field').toHaveValue('');
      expect(await fieldHasKeyboard(p.page), 'the keyboard still in the field').toBe(true);
      await p.page.keyboard.press('Escape');
      await expect(input, 'Esc again: the keyboard back in the terminal').toBeFocused();
      await expect(terminal, 'the terminal still in view').toBeVisible();
    }, goToFileRepository, { gitHome: true });
  });

  // G2 (B3). Waits on `[data-files-tree][data-place]` in the tab that holds the file at each step: beside, then none once
  // folded, beside again for the search, none after Enter; in the narrow tab none, then instead for the search, then none
  // after Esc twice. Reads files.tree through the layout's own read once the fold is written, and again after each search:
  // the session's entry as it was, folded. In the narrow tab it measures the "Files" bar above the field (the boxes
  // printed when it fails) and waits on the keyboard in the file's text before Go to file and again after the second Esc.
  test('G2: a folded tree is shown for the search and folded again; in a narrow tab the column stands in the file’s place', async () => {
    await withProduct(async (p) => {
      const machine = await localRef(p.page);
      const app = p.scratch.path('src/app.ts');
      const key = `file:${machine}:${app}`;
      const viewer = await openInViewer(p, 'src/app.ts');
      const tab = sideColumn(p.page).locator(`[data-files-tab][data-file="${app}"]`);
      const column = tab.locator('[data-files-tree]');
      const resizer = p.page.locator('[data-region="panel"]').getByRole('separator', { name: 'Resize right panel', exact: true });
      await resizer.focus();
      await resizer.press('End'); // the side column at its widest: room for the tree beside the file
      await expect(tab.locator('[data-files-tree][data-place="beside"]'), 'the tree beside the file').toBeVisible();

      // folded by its button: the fold stored
      await tab.locator('[data-files-tree-toggle]').click();
      await expect(column, 'folded: no column').toHaveCount(0);
      await expect.poll(async () => (await storedTreeOf(p))?.folded ?? null, { message: 'the fold stored' }).toBe(true);
      const stored = await storedTreeOf(p);

      // Go to file shows the column for the search; Enter opens the file and the tab is the file's again
      await goToFile(p.maws.app);
      await expect(tab.locator('[data-files-tree][data-place="beside"]'), 'the column shown for the search').toBeVisible();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('app.ts');
      await expect(resultOf(p, app), 'src/app.ts, highlighted').toHaveAttribute('aria-selected', 'true');
      await p.page.keyboard.press('Enter');
      await expect(column, 'after Enter: folded again').toHaveCount(0);
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in the file’s text' }).toBe(key);
      expect(await storedTreeOf(p), 'the stored tree as it was: folded, never written').toEqual(stored);

      // a tab too narrow for both: the column stands in the file's place for the search, the bar first, then the field
      await resizer.focus();
      await resizer.press('Home');
      await expect(resizer, 'the side column at its least').toHaveAttribute('aria-valuenow', '280');
      await expect(column, 'too narrow for both: no column').toHaveCount(0);
      await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in the file’s text' }).toBe(key);
      await goToFile(p.maws.app);
      const instead = tab.locator('[data-files-tree][data-place="instead"]');
      await expect(instead, 'the column in the file’s place').toBeVisible();
      await expect(viewer, 'the file hidden under it').toBeHidden();
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      const [bar, field] = [await instead.locator('[data-files-tree-toggle]').boundingBox(), await instead.locator('[data-files-filter]').boundingBox()];
      expect(bar !== null && field !== null && field.y >= bar.y + bar.height - 0.5, `the "Files" bar above the field: ${boxText('the tree’s button', bar)}; ${boxText('the field', field)}`).toBe(true);

      // Esc twice: the field emptied, then the search over: the file back in the tab, the keyboard in its text
      await p.page.keyboard.press('Escape');
      await expect(fieldOf(p), 'Esc empties the field').toHaveValue('');
      await p.page.keyboard.press('Escape');
      await expect(column, 'the search over: no column').toHaveCount(0);
      await expect(viewer, 'the file in the tab again').toBeVisible();
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard back in the file’s text' }).toBe(key);
      expect(await storedTreeOf(p), 'the stored tree as it was: folded, never written').toEqual(stored);
    }, goToFileRepository, { gitHome: true });
  });

  // G3 (B5). Waits on the file's main tab being selected after the ⌘-click, then on the session's tab being selected; on
  // the field holding the keyboard and the list holding the file, highlighted; after Enter, on the main tab being selected
  // and on the active element being inside the text of `[data-file-keyboard]` with that file's key, in the main area;
  // after one typed character, on the main tab's unsaved mark.
  test('G3: a file already open in the main area: found and entered, its tab comes forward and typing goes into its text', async () => {
    await withProduct(async (p) => {
      const machine = await localRef(p.page);
      const log = p.scratch.path('harbor/berth-log.ts');
      const key = `file:${machine}:${log}`;
      const fileTab = mainTabById(p.page, key);
      await (await reveal(p, 'harbor/berth-log.ts')).click({ modifiers: ['Meta'] });
      await expect(fileTab, '⌘-click: a main tab of the file, in front').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
      const sessionTab = mainTabById(p.page, `session:${await addressed(p.page, p.scratch.appSessionId)}`);
      await sessionTab.click();
      await expect(sessionTab, 'the session’s tab in front').toHaveAttribute('aria-selected', 'true');
      await expect(fileTab).toHaveAttribute('aria-selected', 'false');

      await composerOf(p).click();
      await goToFile(p.maws.app);
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await p.page.keyboard.type('berthlog');
      await expect.poll(() => resultPaths(p), { message: 'the file alone' }).toEqual([log]);
      await expect(resultOf(p, log), 'highlighted').toHaveAttribute('aria-selected', 'true');
      await p.page.keyboard.press('Enter');
      await expect(fileTab, 'its main tab comes forward').toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => keyboardInText(p.page), { message: 'the keyboard in the main tab’s text, not on its button' }).toBe(key);
      expect(await p.page.evaluate(() => document.activeElement?.closest('[data-region="main"]') !== null), 'in the main area').toBe(true);
      await expect(sideFileTab(p.page, 'berth-log.ts'), 'no side tab of it: one view of a file').toHaveCount(0);
      await p.page.keyboard.type('x');
      await expect(fileTab, 'typed into its text: the unsaved mark').toHaveAttribute('data-dirty', 'true');
    }, goToFileRepository, { gitHome: true });
  });

  // G4 (B6). After Go to file, waits on the field holding the keyboard and, its text still empty, on the tree's Changed row
  // of src/app.ts (the scratch's modified file) with its letter M: the witness that the working folder's status has reached
  // the window, which the finder takes as its baseline without a refresh (a first status that already held the new file
  // would set nothing off). Then waits on the list not busy and holding the two files of `quayberth`, then on the second
  // row's highlight after ↓; writes a third matching file from the test's process, presses no key, and waits up to 65 s
  // (a refresh's two asks and the status that sets it off) on its row; then reads the highlighted row's path.
  test('G4: an open filter follows a new file', async () => {
    test.setTimeout(150_000); // the setup and a lost event's 65 s
    await withProduct(async (p) => {
      const quay = ['quay/berth.ts', 'quay/berth-plan.txt'].map((relative) => p.scratch.path(relative));
      await goToFile(p.maws.app);
      await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
      await expect(changedRow(p, 'src/app.ts'), 'the working folder’s status arrived: src/app.ts modified').toHaveAttribute('data-letter', 'M');
      await p.page.keyboard.type('quayberth');
      await expect.poll(async () => (await resultPaths(p)).sort(), { message: 'the two files' }).toEqual([...quay].sort());
      const held = (await resultPaths(p))[1]!;
      await p.page.keyboard.press('ArrowDown');
      await expect(resultOf(p, held), '↓: the second row highlighted').toHaveAttribute('aria-selected', 'true');

      const annex = p.scratch.path('quay/berth-annex.ts');
      writeFileSync(annex, "export const annex = 'an invented annex';\n");
      // perf-under-load M19 (Design §7a, DL-53): up to 65 s, since a lost file event is found by the shown root's timed
      // re-read, once a minute on a Mac with no recent miss (#908's merge saw this case pass under event loss by it)
      await expect(resultOf(p, annex), 'the file written in the working folder joins the list, no key pressed').toBeVisible({ timeout: 65_000 });
      expect((await resultPaths(p)).sort(), 'the three files').toEqual([...quay, annex].sort());
      await expect(answered(p).locator('[data-files-result][aria-selected="true"]'), 'the highlight on the row it was on').toHaveAttribute('data-path', held);
    }, goToFileRepository, { gitHome: true });
  });

  // G8 (Decision Log 15, Esc's second step over a narrow window's sheet). The side column closed at full width, then the
  // window at 640 px (`narrowWindow`, waited on in the page). After Go to file, waits on the sheet's dismissal in view, main
  // inert and the field being the active element; on the list holding the three files; after Esc, on the field emptied and
  // still the active element; after the second Esc, on no sheet (its dismissal gone, the side column's width 0, main no
  // longer inert) and the composer's editor being the active element. Then Files shown again as a sheet by its own
  // command and the field clicked (nothing recorded to give the keyboard back to): after Esc, on no sheet again.
  test('G8: in a narrow window, Go to file opens Files as a sheet; Esc twice closes the sheet and gives the composer the keyboard; an Esc with nowhere to give it back closes the sheet', async () => {
    await withProduct(async (p) => {
      const expected = PIER_FILES.map((relative) => p.scratch.path(relative));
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
    }, goToFileRepository, { gitHome: true });
  });

  // G9 (Decision Log 15, Enter on a file whose tab is in the main area, over a narrow window's sheet; G3 in a narrow
  // window). At full width: harbor/berth-log.ts opened in a main tab by ⌘-click, the session's tab brought in front, the
  // side column closed; then the window at 640 px. After Go to file from the composer, waits on the sheet in view and the
  // list holding the file; after Enter, on no sheet, the file's main tab selected, main no longer inert and the active
  // element inside that tab's text in the main area. The control: Go to file again, `app.ts` typed over the selected
  // text; after Enter (src/app.ts opens beside the tree, in the sheet), on the keyboard in its text, inside the side
  // column, with the sheet still in view and main inert.
  test('G9: in a narrow window, Enter on a file whose tab is in the main area closes the Files sheet and the keyboard is in its text; a file that opens beside the tree keeps the sheet', async () => {
    await withProduct(async (p) => {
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

      await composerOf(p).click();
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

  // G10 (Decision Log 16, Go to file while a modal holds the keyboard). For the Command palette and then Keyboard shortcuts,
  // each opened by its menu row with the side column closed and the composer's editor the active element: waits on the
  // modal holding the keyboard; Go ▸ Go to file (whose helper waits on the row enabled); then waits on the modal gone, Files
  // in view and the field being the active element; after Esc in the empty field, on the composer's editor being the active
  // element, the modal's opener. Then a sheet this launch has (the Mac run's finding: the stub-mode launch registers no
  // Rename, Decision Log 17): src/app.ts opened beside the chat and a line typed into it, waited on the view being dirty;
  // its tab's close asks "Save changes to app.ts?"; waits on that sheet in view and polls the menu row to disabled; after
  // Esc, on the sheet gone and the tab still dirty, and polls the row to enabled. Then Don’t save, so no edit outlives it.
  test('G10: Go to file while the Command palette or Keyboard shortcuts holds the keyboard closes it and puts the keyboard in the field, Esc giving it back to the composer; while a sheet is open the menu row is disabled', async () => {
    await withProduct(async (p) => {
      const composer = composerOf(p);
      for (const [action, name] of [['palette.open', 'Command palette'], ['shortcuts.open', 'Keyboard shortcuts']] as const) {
        await hideSurfaces(p.page);
        await composer.click();
        await expect(composer, 'the keyboard in the composer').toBeFocused();
        await menu(p.maws, action);
        const modal = p.page.getByRole('dialog', { name, exact: true });
        await expect.poll(() => modal.evaluate((element) => element.contains(document.activeElement)), { message: `${name} holds the keyboard` }).toBe(true);
        await goToFile(p.maws.app);
        await expect(modal, `${name} closed`).toHaveCount(0);
        await expect(filesOf(p), 'Files opened').toBeVisible();
        await expect.poll(() => fieldHasKeyboard(p.page), { message: 'the field has the keyboard' }).toBe(true);
        await p.page.keyboard.press('Escape');
        await expect(composer, `Esc in the empty field: the keyboard back in the composer, ${name}’s opener`).toBeFocused();
      }

      // a sheet holds what a person types into it: Go to file is disabled while it is open (the sheet a dirty file's close
      // asks with, a Sheet as every other is)
      const viewer = await openInViewer(p, 'src/app.ts');
      await expect(viewer.locator('.cm-content'), 'app.ts editable').toHaveAttribute('contenteditable', 'true');
      await viewer.locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
      await p.page.keyboard.type('// an invented edit');
      await expect(viewer, 'app.ts dirty').toHaveAttribute('data-dirty', 'true');
      const closeApp = () => sideFileTab(p.page, 'app.ts').getByRole('button', { name: 'Close app.ts', exact: true }).click();
      await closeApp();
      const sheet = p.page.getByRole('dialog', { name: 'Save changes to app.ts?', exact: true });
      await expect(sheet, 'the close sheet').toBeVisible();
      await expect.poll(() => goToFileRow(p.maws.app), { message: 'Go ▸ Go to file disabled under the sheet' }).toEqual({ enabled: false, accelerator: 'Cmd+P' });
      await p.page.keyboard.press('Escape');
      await expect(sheet, 'the sheet closed').toHaveCount(0);
      await expect(viewer, 'Esc: the tab kept, still dirty').toHaveAttribute('data-dirty', 'true');
      await expect.poll(() => goToFileRow(p.maws.app), { message: 'Go ▸ Go to file enabled again' }).toEqual({ enabled: true, accelerator: 'Cmd+P' });
      await closeApp();
      await sheet.getByRole('button', { name: 'Don’t save', exact: true }).click();
      await expect(sheet, 'Don’t save: the sheet closed').toHaveCount(0);
    }, goToFileRepository, { gitHome: true });
  });
});

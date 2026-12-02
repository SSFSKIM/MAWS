// E4a's scene for `e2e/browser.spec.ts` (E4a execution document, Task 4.1): E2's scene (a scratch project the sidebar
// shows, the product app over the replay with the e2e seam log; imported from support/maws-tools.ts, not
// copied) plus a local web server, the folder main saves downloads into under the e2e (MAWS_E2E_SAVE_PATH), and the
// Browser tool's locators and readers:
//
// - `openBrowser` shows the optional Browser surface; `browserIn` is a surface's view (the panel tool or a
//   `browser` main tab), `paneIn` its pane, `chipsIn` its tab strip's chips, `address` types into its address field;
// - `tabState` reads a tab as main records it (`browser.tabs.list`) and its view as Electron holds it (the seam's
//   `__maws_browser.tab`, which reports the view's own state alone: visible, bounds, attached, window, owner);
// - `pageAt` is the Playwright page of a view (a WebContentsView's page is one of `electronApp.windows()`), matched by URL,
//   so a case reads the page's own DOM; `preloadRuns` counts the browser preload's runs in each of its frames (over CDP);
// - `shootBrowser` writes `e4a-<surface>-<theme>.png` under docs/doperpowers/evidence/p1-e4a/ when MAWS_E4A_SHOTS=1. A
//   view is not in the renderer's screenshot, so the shown page's own screenshot is laid into the pane first, where the
//   view draws, and taken out after.
import { openSurface } from './shell';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { invoke, value } from './c7-replay';
import { clearToasts, closeScene, launchScene, scratchProject, type Scene, type Scratch } from './maws-tools';
import { REPO_ROOT } from './launch';
import { startBrowserServer, type BrowserServer } from './browser-server';
import { blinkInner, displayScale, timesFactor } from './zoom'; // UX wave U6b-5b: decision 27's rule; Blink's reading

export type Surface = 'panel' | 'main';
type Rect = { x: number; y: number; width: number; height: number };

// What `__maws_browser.tab` answers (src/main/browser/inspect.ts `InspectedTab`; the e2e does not import main's code).
export interface InspectedView {
  visible: boolean;
  bounds: Rect | null;
  attached: boolean;
  windowId: number | null;
  owner: { paneId: string; surface: Surface; windowId: number } | null;
  // UX wave U6b-5b M1: the last rect main acted on from `browser.view.place` for the tab, as received, and how many
  // reports it has acted on; null before the first (src/main/browser/view.ts `placedOf`)
  placed: { rect: Rect | null; count: number } | null;
}
interface BrowserInspector {
  tab(tabId: string): InspectedView | null;
  showPane(request: unknown): boolean;
  metrics(): { loaded: number; sampled: number };
}

export interface BrowserScene extends Scene {
  server: BrowserServer;
  saveDir: string; // where main saves a download under the e2e
}

// The product app over the scratch profile with downloads saved into `<scratch>/downloads` (main reads the variable at
// start; launchMaws passes the runner's environment on), and `env` for this launch alone (perf-under-load M8: the
// unseen tabs' period).
export async function launchBrowserScene(scratch: Scratch, server: BrowserServer, known?: AppSessionId[], env: Record<string, string> = {}): Promise<BrowserScene> {
  const saveDir = join(scratch.root, 'downloads');
  mkdirSync(saveDir, { recursive: true });
  const set = { ...env, MAWS_E2E_SAVE_PATH: saveDir };
  const before = Object.fromEntries(Object.keys(set).map((key) => [key, process.env[key]]));
  Object.assign(process.env, set);
  try {
    return Object.assign(await launchScene(scratch, known), { server, saveDir });
  } finally {
    for (const [key, was] of Object.entries(before)) {
      if (was === undefined) delete process.env[key];
      else process.env[key] = was;
    }
  }
}

// One launch over a fresh scratch project and a fresh server, closed (console clean) and removed after the body.
export async function browserScene(titles: string[], body: (s: BrowserScene) => Promise<void>, options: { env?: Record<string, string> } = {}): Promise<void> {
  const scratch = scratchProject({ titles });
  const server = await startBrowserServer();
  try {
    const s = await launchBrowserScene(scratch, server, undefined, options.env);
    try {
      await body(s);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
}

// ---- the surfaces ---------------------------------------------------------------------------------------------------

export const browserIn = (s: Scene, surface: Surface): Locator =>
  surface === 'panel' ? s.panel.locator('[data-browser-view="panel"]') : s.page.locator('[data-region="main"] [data-browser-view="main"]');
export const paneIn = (view: Locator): Locator => view.locator('[data-browser-pane]');
export const chipsIn = (view: Locator): Locator => view.locator('[data-browser-chip]');
export const chipOf = (view: Locator, tabId: string): Locator => view.locator(`[data-browser-chip="${tabId}"]`);
export const addressOf = (view: Locator): Locator => view.getByRole('combobox', { name: 'Address' });
export const noticesIn = (view: Locator): Locator => view.locator('[data-browser-notice]');

// The optional Browser surface (it shows the shown session's tabs).
export async function openBrowser(s: Scene): Promise<Locator> {
  await openSurface(s.page, 'Browser');
  const view = browserIn(s, 'panel');
  await expect(view).toBeVisible();
  return view;
}

// Text typed into the surface's address field and run with Enter (the typed address is the first suggestion): the field
// lets go once the address goes to main. A refused address keeps the field and its text (Design §5); Esc then puts the
// page's URL back.
export async function address(view: Locator, text: string, opts: { refused?: boolean } = {}): Promise<void> {
  const field = addressOf(view);
  await field.click();
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press('Enter');
  if (opts.refused) {
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(text);
    await field.press('Escape');
  }
  await expect(field).not.toBeFocused();
}

// The chrome's overflow menu, one item chosen.
export async function overflow(s: Scene, view: Locator, item: string): Promise<void> {
  await view.getByRole('button', { name: 'Browser options' }).click();
  await s.page.getByRole('menuitem', { name: item, exact: true }).click();
}

// ---- main's records -------------------------------------------------------------------------------------------------

export async function tabsOf(s: Scene, appSessionId: AppSessionId): Promise<{ tabs: BrowserTab[]; selected: string | null }> {
  const listed = value(await invoke(s.page, 'browser.tabs.list', { appSessionId }));
  return { tabs: listed.tabs, selected: listed.selected[appSessionId] ?? null };
}

export async function viewOf(s: Scene, tabId: string): Promise<InspectedView | null> {
  return s.maws.app.evaluate((_electron, id) => (globalThis as unknown as { __maws_browser: BrowserInspector }).__maws_browser.tab(id), tabId);
}

// A tab as main records it and its view as Electron holds it (Decision Log 44 (e)).
export async function tabState(s: Scene, tabId: string): Promise<{ tab: BrowserTab | null; view: InspectedView | null }> {
  const { tabs } = value(await invoke(s.page, 'browser.tabs.list', {}));
  return { tab: tabs.find((tab) => tab.tabId === tabId) ?? null, view: await viewOf(s, tabId) };
}

export async function metrics(s: Scene): Promise<{ loaded: number; sampled: number }> {
  return s.maws.app.evaluate(() => (globalThis as unknown as { __maws_browser: BrowserInspector }).__maws_browser.metrics());
}

// `show_pane 'browser' {target}` as the engine host hands it to the windows (the e2e runs no engine).
export async function showPane(s: Scene, request: { appSessionId: AppSessionId; requestId: string; target: string | null }): Promise<void> {
  const sent = await s.maws.app.evaluate(
    (_electron, r) => (globalThis as unknown as { __maws_browser: BrowserInspector }).__maws_browser.showPane(r),
    { ...request, pane: 'browser', line: null },
  );
  expect(sent, 'maws.pane.show was valid and sent').toBe(true);
}

// The id of the session's tab whose URL is `url` (after its page committed there).
export async function tabAt(s: Scene, appSessionId: AppSessionId, url: string): Promise<string> {
  let id: string | undefined;
  await expect.poll(async () => (id = (await tabsOf(s, appSessionId)).tabs.find((tab) => tab.url === url)?.tabId), { message: `a tab at ${url}` }).toBeDefined();
  return id!;
}

// ---- pages and rects ------------------------------------------------------------------------------------------------

// The Playwright page of a view whose document is at `url` (a WebContentsView's page is a window to Playwright).
export async function pageAt(s: Scene, url: string): Promise<Page> {
  let found: Page | undefined;
  await expect.poll(() => (found = s.maws.app.windows().find((p) => p !== s.page && !p.isClosed() && p.url() === url)) !== undefined, { message: `a page at ${url}` }).toBe(true);
  return found!;
}

// How many times the browser preload ran in a page's current document, in its main frame and in each subframe (by URL),
// read over a CDP session: the preload counts its runs on its isolated world's global (src/preload/browser.ts), which
// the page's own world cannot see. A frame without such a world counts 0. Same-process frames only.
export interface PreloadRuns {
  main: number;
  subframes: { url: string; runs: number }[];
}
export async function preloadRuns(page: Page): Promise<PreloadRuns> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const isolated: { id: number; frameId: string }[] = [];
    cdp.on('Runtime.executionContextCreated', ({ context }) => {
      const aux = context.auxData as { type?: string; frameId?: string } | undefined;
      if (aux?.type === 'isolated' && aux.frameId) isolated.push({ id: context.id, frameId: aux.frameId });
    });
    await cdp.send('Runtime.enable'); // reports every existing context first
    const runsIn = async (frameId: string) => {
      let runs = 0;
      for (const { id } of isolated.filter((context) => context.frameId === frameId)) {
        const { result } = await cdp.send('Runtime.evaluate', { expression: 'globalThis.__mawsBrowserPreloadRuns ?? 0', contextId: id, returnByValue: true });
        runs += result.value as number;
      }
      return runs;
    };
    const { frameTree } = await cdp.send('Page.getFrameTree');
    type Tree = typeof frameTree;
    const children = (tree: Tree): Tree[] => (tree.childFrames ?? []).flatMap((child) => [child, ...children(child)]);
    const subframes = [];
    for (const { frame } of children(frameTree)) subframes.push({ url: frame.url, runs: await runsIn(frame.id) });
    return { main: await runsIn(frameTree.frame.id), subframes };
  } finally {
    await cdp.detach();
  }
}

// The preload's runs in every page at `url` (two tabs may show one URL).
export async function preloadRunsAt(s: Scene, url: string): Promise<PreloadRuns[]> {
  const pages = s.maws.app.windows().filter((p) => p !== s.page && !p.isClosed() && p.url() === url);
  return Promise.all(pages.map(preloadRuns));
}

// The pane's rect as the renderer lays it out, rounded per edge as the pane reports it (Decision Log 48).
export async function paneRect(pane: Locator): Promise<Rect> {
  return pane.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left);
    const y = Math.round(r.top);
    return { x, y, width: Math.round(r.right) - x, height: Math.round(r.bottom) - y };
  });
}

// UX wave U6b-5b M1 (decision 36): the acknowledgment of a placement. Polls until the rect main last acted on for the tab
// is the pane's rect as the window rounds it now, and answers that rect: a scene that changed the layout or the zoom
// reads the view's native bounds only after it, never after a number of frames (the pane reports from its own
// measuring, and an unchanged rect sends nothing).
export async function placedOn(s: Scene, tabId: string, pane: Locator, timeout = 5_000): Promise<Rect> {
  let rect: Rect | null = null;
  await expect
    .poll(
      async () => {
        const [view, now] = await Promise.all([viewOf(s, tabId), paneRect(pane)]);
        rect = now;
        const placed = view?.placed?.rect ?? null;
        return placed !== null && placed.x === now.x && placed.y === now.y && placed.width === now.width && placed.height === now.height ? 'acknowledged' : JSON.stringify({ placed: view?.placed ?? null, pane: now });
      },
      { timeout, intervals: [16, 33, 50, 100], message: 'main acknowledged the pane’s rect for the tab' },
    )
    .toBe('acknowledged');
  return rect!;
}

const within1 = (a: Rect, b: Rect) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
// Each of the four edges (left, top, right, bottom) of `a` within a point of `b`'s.
const edgesWithin1 = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.x + a.width - (b.x + b.width)) <= 1 && Math.abs(a.y + a.height - (b.y + b.height)) <= 1;

// The tab's view is visible and lies on the pane's rect, polled until it settles. UX wave U6b-5b (decision 36;
// Interfaces §G): in one sample, main's acknowledged rect (`placed`, as `placedOn` reads it) is the rect the pane
// measures now, and the view's bounds have each edge within a point of that rect times the window's zoom `factor`, as
// main places it (decision 27's edges): a window point is `factor` CSS pixels. At factor 1 the rect is its own product.
export async function expectOnPane(s: Scene, tabId: string, pane: Locator, surface: Surface, timeout = 2_000, factor = 1): Promise<void> {
  await expect
    .poll(
      async () => {
        const [view, rect] = await Promise.all([viewOf(s, tabId), paneRect(pane)]);
        const placed = view?.placed?.rect ?? null;
        const on = view !== null && view.visible && view.attached && view.owner?.surface === surface && placed !== null && sameRect(placed, rect) && view.bounds !== null && edgesWithin1(view.bounds, timesFactor(rect, factor));
        return on ? 'on the pane' : JSON.stringify({ view, rect, factor });
      },
      { timeout, intervals: [16, 16, 33, 50, 100], message: 'main acknowledged the pane’s rect for the tab, and the view lies on it' },
    )
    .toBe('on the pane');
}

// UX wave U6b-5b (the branch review's fix wave; the architect's rule): what the tab's page should read as its size,
// worked out apart from the renderer: Blink's rule (support/zoom.ts `blinkInner`) over main's native bounds of the view,
// the display's actual scale and the tab's zoom, all from one sample. Answers 'as Blink' when the page's own
// `innerWidth × innerHeight` is that, and, given the chip, the chip's text and its accessible name too; else what was
// read. Poll it after the scene's `expectOnPane`.
export async function readsAsBlink(s: Scene, tabId: string, page: Page, chip?: Locator): Promise<string> {
  const [{ tab, view }, scale, inner] = await Promise.all([tabState(s, tabId), displayScale(s.maws.app), page.evaluate(() => `${window.innerWidth} × ${window.innerHeight}`)]);
  if (tab === null || view === null || view.bounds === null) return JSON.stringify({ tab: tab?.tabId ?? null, bounds: view?.bounds ?? null });
  const want = `${blinkInner(view.bounds.width, tab.zoom, scale)} × ${blinkInner(view.bounds.height, tab.zoom, scale)}`;
  const [text, name] = chip ? [(await chip.textContent())?.trim() ?? null, await chip.getAttribute('aria-label')] : [want, `Viewport: ${want}`];
  return inner === want && text === want && name === `Viewport: ${want}` ? 'as Blink' : JSON.stringify({ want, page: inner, chip: text, name, bounds: view.bounds, zoom: tab.zoom, scale });
}

// Where the view lies against the pane two animation frames after the call (the pane reports from a frame callback,
// main applies at once): null when it is on the pane within 1 px, else what was read.
export async function offPaneAfterFrames(s: Scene, tabId: string, pane: Locator): Promise<string | null> {
  await s.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const [view, rect] = await Promise.all([viewOf(s, tabId), paneRect(pane)]);
  return view?.visible && view.bounds && within1(view.bounds, rect) ? null : JSON.stringify({ bounds: view?.bounds, visible: view?.visible, rect });
}

// The app window resized by dx × dy, once `pane` has re-laid out (setSize returns before the renderer does, so a check
// right after it could pass on the old rect): the pane's new rect.
export async function resizeWindow(s: Scene, pane: Locator, dx: number, dy: number): Promise<Rect> {
  const before = await paneRect(pane);
  await s.maws.app.evaluate(
    ({ BrowserWindow }, [dx, dy]) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!; // the app's one window
      const [width, height] = win.getSize();
      win.setSize(width! + dx!, height! + dy!);
    },
    [dx, dy],
  );
  let after = before;
  await expect.poll(async () => JSON.stringify((after = await paneRect(pane))), { message: 'the pane re-laid out after the resize' }).not.toBe(JSON.stringify(before));
  return after;
}

// How long main took to hide the view after `act` ran in main (one evaluate, so no round trip is counted): ms, or null
// if the menu item is missing or disabled, or the view stayed visible for 2 s.
export async function hiddenAfter(s: Scene, tabId: string, act: 'palette' | 'overview'): Promise<number | null> {
  const id = act === 'palette' ? 'palette.open' : 'tab.overview';
  return s.maws.app.evaluate(
    ({ Menu }, { id, tabId }) =>
      new Promise<number | null>((resolve) => {
        const browser = (globalThis as unknown as { __maws_browser: BrowserInspector }).__maws_browser;
        const item = Menu.getApplicationMenu()?.getMenuItemById(id);
        if (!item?.enabled) return resolve(null);
        const start = performance.now();
        item.click();
        const check = () => {
          const elapsed = performance.now() - start;
          if (browser.tab(tabId)?.visible === false) return resolve(elapsed);
          if (elapsed > 2_000) return resolve(null);
          setTimeout(check, 2);
        };
        check();
      }),
    { id, tabId },
  );
}

// ---- evidence -------------------------------------------------------------------------------------------------------

export const SHOTS = process.env.MAWS_E4A_SHOTS === '1' ? join(REPO_ROOT, 'docs/doperpowers/evidence/p1-e4a') : null;
const THEMES = ['light', 'dark'] as const;

// `e4a-<surface>-<theme>.png` in each theme, then back to light. With `page`, that view's own screenshot is laid into
// `pane` for the shot (where the view draws over the renderer), and removed after.
export async function shootBrowser(s: Scene, surface: string, opts: { pane?: Locator; page?: Page } = {}): Promise<void> {
  if (SHOTS === null) return;
  mkdirSync(SHOTS, { recursive: true });
  await clearToasts(s.page);
  await s.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // no focus ring left from the last click
  for (const theme of THEMES) {
    value(await invoke(s.page, 'settings.set', { theme }));
    await expect(s.page.locator('html')).toHaveAttribute('data-theme', theme);
    if (opts.page && opts.pane) {
      const picture = `data:image/png;base64,${(await opts.page.screenshot()).toString('base64')}`;
      await opts.pane.evaluate(
        (el, src) =>
          new Promise<void>((resolve) => {
            const img = document.createElement('img');
            img.dataset.e4aShot = '';
            img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:5;pointer-events:none';
            img.onload = () => resolve();
            img.src = src;
            el.appendChild(img);
          }),
        picture,
      );
    }
    await s.page.waitForTimeout(250);
    await s.page.screenshot({ path: join(SHOTS, `e4a-${surface}-${theme}.png`) });
    if (opts.pane) await opts.pane.evaluate((el) => el.querySelector('img[data-e4a-shot]')?.remove());
  }
  value(await invoke(s.page, 'settings.set', { theme: 'light' }));
  await expect(s.page.locator('html')).toHaveAttribute('data-theme', 'light');
}

// U12a: the window's picture with the view's page laid into `pane`, where the view draws (a view is not in the
// renderer's screenshot), attached to the running test as `name`; the laid picture is taken out after.
export async function attachShot(s: Scene, name: string, pane: Locator, page: Page): Promise<void> {
  const picture = `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;
  await pane.evaluate(
    (el, src) =>
      new Promise<void>((resolve) => {
        const img = document.createElement('img');
        img.dataset.u12aShot = '';
        img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:5;pointer-events:none';
        img.onload = () => resolve();
        img.src = src;
        el.appendChild(img);
      }),
    picture,
  );
  try {
    await test.info().attach(name, { body: await s.page.screenshot(), contentType: 'image/png' });
  } finally {
    await pane.evaluate((el) => el.querySelector('img[data-u12a-shot]')?.remove());
  }
}

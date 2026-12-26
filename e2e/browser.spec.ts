// E4a's `browser` group (docs/doperpowers/plans/2026-10-06-e4a-browser-view.md, Acceptance G1 to G5): the in-app browser
// on the real Electron, against a local server on loopback (support/browser-server.ts), in the product app over the
// replay (no engine). The first live run of main's browser code: views laid over panes, the cover, adoption of a page's
// window.open, the attribution seams behind the pop-up gate and the clipboard carve-out, errors, persistence.
//
// (1) show_pane, links and window.open, the browser preload once per page and never in a subframe, a main tab and the one
// owner, a popup closing itself; (2) error pages; (4) the cover, and the floating card's column and Mark up over a page;
// (6) a relaunch restores tabs suspended; (7) permissions, the clipboard, a download, find, Esc; (9) Copy screenshot; the
// window's zoom; a tab unseen for a while. Refused addresses, the sizes' rules and when a reload is
// withheld are the units' beside the code.
// Runs under `pnpm e2e:browser` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); each launch passes
// MAWS_HARNESS=0, so the window is the product app.
import { hideSurface, openSurface, sideGroup, surfaceRow } from './support/shell';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { connectFakeHost } from '../test/support/cua-fake-host';
import type { AppSessionId } from '@shared/graph/ids';
import { invoke, value } from './support/c7-replay';
import { closedPort, startBrowserServer } from './support/browser-server';
import { closeScene, scratchProject, seamLines, show, type Scene } from './support/maws-tools';
import { menu } from './support/menu';
import { withNativeClipboard } from './support/clipboard';
import { latencyBudgets } from './support/latency';
import { displayScale, zoomLineGone, zoomTo } from './support/zoom'; // UX wave U6b-5b
import { CROP_MAX_EDGE } from '@shared/browser/comment'; // UX wave U6b-5b: Mark up's still's cap
import {
  address, browserIn, browserScene, chipOf, chipsIn, expectOnPane, hiddenAfter, launchBrowserScene, metrics, noticesIn, offPaneAfterFrames, openBrowser, overflow, pageAt, paneIn, preloadRuns,
  preloadRunsAt, readsAsBlink, resizeWindow, showPane, tabAt, tabState, tabsOf, viewOf,
} from './support/browser-scene';

test.describe.configure({ timeout: 180_000 });

// ---- (1) G1 -----------------------------------------------------------------------------------------------------------

test('show_pane opens one tab for two windows’ worth of one request, and loads a page already open again; links and window.open open tabs, gated without input; a main tab owns the view until Show here', async () => {
  await browserScene(['E4a: browse'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    const A = s.server.url('/a.html');
    await show(s, id);
    for (let k = 0; k < 2; k++) await showPane(s, { appSessionId: id, requestId: 'e4a-show-1', target: A });
    const panel = browserIn(s, 'panel');
    await expect(panel).toBeVisible();
    const a = await tabAt(s, id, A);
    await expect(chipsIn(panel)).toHaveCount(1);
    const pageA = await pageAt(s, A);
    await expect(pageA.locator('#heading')).toHaveText('Page A');
    await expectOnPane(s, a, paneIn(panel), 'panel');
    expect(await tabsOf(s, id)).toMatchObject({ selected: a });
    // the chip reads the page's title, beside the favicon main fetched on the partition and handed over as data
    await expect(chipOf(panel, a).getByRole('tab')).toHaveText('Page A');
    await expect.poll(async () => (await tabState(s, a)).tab?.favicon?.slice(0, 22)).toBe('data:image/png;base64,');
    await expect(chipOf(panel, a).locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
    expect(s.server.hits('/favicon.ico')).toBeGreaterThan(0);

    // The chrome's layout.openExternal hand-off stays in the scratch seam log, never the real system browser.
    await overflow(s, panel, 'Open in external browser');
    await expect.poll(() => seamLines(s)).toContain(`openExternal ${A}`);
    await expectOnPane(s, a, paneIn(panel), 'panel');
    expect((await tabState(s, a)).tab?.url).toBe(A);

    // ten window.open calls on a timer with no input to the page: none honoured, each counted, the line shown
    await pageA.evaluate(() => (window as unknown as { popupLoop(): void }).popupLoop());
    await expect.poll(async () => (await tabState(s, a)).tab?.blockedPopups).toBe(10);
    await expect(chipsIn(panel)).toHaveCount(1);
    await expect(noticesIn(panel).filter({ hasText: '10 pop-ups blocked' })).toBeVisible();
    expect(seamLines(s).filter((line) => line.startsWith('browser-blocked-popup '))).toHaveLength(10);

    // a target="_blank" link: a second tab, selected, with no opener (Chromium's noopener for _blank)
    await pageA.locator('#blank').click();
    await expect(chipsIn(panel)).toHaveCount(2);
    const B = s.server.url('/b.html');
    const b = await tabAt(s, id, B);
    expect((await tabsOf(s, id)).selected).toBe(b);
    await expect((await pageAt(s, B)).locator('#opener')).toHaveText('false');
    await expectOnPane(s, b, paneIn(panel), 'panel');
    expect((await viewOf(s, a))?.visible).toBe(false);

    // the window.open button: a third tab, selected (a click's disposition is foreground-tab), its opener set
    await chipOf(panel, a).getByRole('tab').click();
    await expectOnPane(s, a, paneIn(panel), 'panel');
    await pageA.locator('#open-c').click();
    const C = s.server.url('/c.html');
    const c = await tabAt(s, id, C);
    expect((await tabsOf(s, id)).selected).toBe(c);
    const pageC = await pageAt(s, C);
    await expect(pageC.locator('#opener')).toHaveText('true');
    // safeDialogs: a tab's own page reports it; Electron 44.4.5 reports an adopted child's as false (a control run's
    // override of nodeIntegrationInSubFrames was not reported on the child either, while a probe's defaultFontSize did
    // apply), and a per-page preference has no session-level route, so the child's is recorded only; E4c's dialog wrap
    // (A-42) is the lever (Decision Log 56)
    const [ownDialogs, childDialogs] = await s.maws.app.evaluate(({ webContents }, urls) =>
      urls.map((url) => (webContents.getAllWebContents().find((w) => w.getURL() === url) as unknown as { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences().safeDialogs), [A, C]);
    expect(ownDialogs).toBe(true);
    test.info().annotations.push({ type: 'adopted child safeDialogs as reported', description: String(childDialogs) });

    // a ⌘-click on the link: a fourth tab in the background, the selection unmoved
    await chipOf(panel, a).getByRole('tab').click();
    await expectOnPane(s, a, paneIn(panel), 'panel');
    await pageA.locator('#blank').click({ modifiers: ['Meta'] });
    await expect(chipsIn(panel)).toHaveCount(4);
    expect((await tabsOf(s, id)).selected).toBe(a);
    expect((await viewOf(s, a))?.visible).toBe(true);

    // the browser preload ran exactly once in each page's document: the tab's own (A), the target="_blank" and ⌘-click
    // tabs (both at B) and the window.open child (C); the page's own world cannot see its count (Decision Log 56)
    const pagesAtB = () => s.maws.app.windows().filter((p) => !p.isClosed() && p.url() === B);
    await expect.poll(() => pagesAtB().length).toBe(2);
    for (const page of pagesAtB()) await expect(page.locator('#heading')).toHaveText('Page B');
    const once = { main: 1, subframes: [] };
    expect({ A: await preloadRunsAt(s, A), B: await preloadRunsAt(s, B), C: await preloadRunsAt(s, C) }).toEqual({ A: [once], B: [once, once], C: [once] });
    expect(await pageA.evaluate(() => '__mawsBrowserPreloadRuns' in globalThis)).toBe(false);
    // it is the partition session's, named in no page's preferences, which keep MAWS's sandbox and isolation with Node in
    // no frame, adopted children included, all in the opener's partition
    expect(
      await s.maws.app.evaluate(
        ({ webContents }, urls) =>
          webContents
            .getAllWebContents()
            .filter((wc) => urls.includes(wc.getURL()))
            .map((wc) => {
              const prefs = (wc as unknown as { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences(); // not in the typings
              return {
                url: wc.getURL(),
                sandbox: prefs.sandbox,
                contextIsolation: prefs.contextIsolation,
                nodeIntegration: prefs.nodeIntegration,
                nodeIntegrationInSubFrames: prefs.nodeIntegrationInSubFrames,
                webSecurity: prefs.webSecurity,
                storage: wc.session.storagePath?.split('/').pop(),
                sessionPreloads: wc.session.getPreloadScripts().map(({ id, type, filePath }) => `${id} ${type} ${filePath.split('/').slice(-3).join('/')}`),
              };
            })
            .sort((x, y) => x.url.localeCompare(y.url)),
        [A, B, C],
      ),
    ).toEqual(
      [A, B, B, C].map((url) => ({
        url,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        storage: 'maws-browser',
        sessionPreloads: ['maws-browser frame out/preload/browser.js'],
      })),
    );

    // Open in tab: a browser main tab shows the same tab; the panel's pane says where it went
    await overflow(s, panel, 'Open in tab');
    const main = browserIn(s, 'main');
    await expect(main).toBeVisible();
    await expect(paneIn(panel).locator('[data-browser-page="elsewhere"]')).toHaveText(/Shown in another pane/);
    await expectOnPane(s, a, paneIn(main), 'main');
    // a window resize moves the view with the main tab's pane, not the panel's
    await resizeWindow(s, paneIn(main), 100, 60);
    await expectOnPane(s, a, paneIn(main), 'main');
    // Show here takes it back into the panel
    await paneIn(panel).getByRole('button', { name: 'Show here' }).click();
    await expectOnPane(s, a, paneIn(panel), 'panel');
    await expect(paneIn(main).locator('[data-browser-page="elsewhere"]')).toBeVisible();
    // the menu's round trip moves the page though both panes stay mounted on the tab: Open in tab, Show in panel, again
    for (let round = 0; round < 2; round++) {
      await overflow(s, panel, 'Open in tab');
      await expectOnPane(s, a, paneIn(main), 'main');
      await expect(paneIn(panel).locator('[data-browser-page="elsewhere"]')).toBeVisible();
      await overflow(s, main, 'Show in right sidebar');
      await expectOnPane(s, a, paneIn(panel), 'panel');
      await expect(paneIn(main).locator('[data-browser-page="elsewhere"]')).toBeVisible();
    }
    // Hiding the side column with Browser in view unmounts its pane (its tab stays in the strip); the main tab takes the
    // view back.
    await hideSurface(s.page, 'Browser');
    await expectOnPane(s, a, paneIn(main), 'main');
    expect((await viewOf(s, a))?.owner?.surface).toBe('main');

    // the opener closed: its window.open child lives on as its own tab (outlivesOpener)
    await openSurface(s.page, 'Browser');
    await expect(panel).toBeVisible();
    await chipOf(panel, a).getByRole('button', { name: /^Close / }).click();
    await expect.poll(async () => (await tabsOf(s, id)).tabs.map((tab) => tab.tabId)).toEqual([b, c, expect.any(String)]);
    await expect(paneIn(main).locator('[data-browser-page="empty"]')).toContainText('That tab was closed');
    expect(pageC.isClosed()).toBe(false);
    await expect(pageC.locator('#heading')).toHaveText('Page C');
    expect((await tabState(s, c)).tab).toMatchObject({ crashed: null, suspended: false, url: C });

    // a popup that closes itself (an OAuth sign-in once it has posted back): its tab goes, its opener is selected again
    await chipOf(panel, c).getByRole('tab').click();
    await expectOnPane(s, c, paneIn(panel), 'panel');
    await pageC.locator('#open-popup').click();
    const P = s.server.url('/c.html?popup=1');
    const popup = await tabAt(s, id, P);
    expect((await tabsOf(s, id)).selected).toBe(popup);
    const pagePopup = await pageAt(s, P);
    await expectOnPane(s, popup, paneIn(panel), 'panel');
    // #close calls window.close(), so the click races its own effect: Playwright may reject it with "Target page, context
    // or browser has been closed" when the page goes before the click resolves. Wait for the close beside the click, and
    // let the click's rejection pass only when the page did close.
    const closed = pagePopup.waitForEvent('close');
    await pagePopup
      .locator('#close')
      .click({ noWaitAfter: true })
      .catch((error: unknown) => {
        if (!pagePopup.isClosed()) throw error;
      });
    await closed;
    await expect.poll(async () => (await tabsOf(s, id)).tabs.map((tab) => tab.tabId)).toEqual([b, c, expect.any(String)]);
    expect((await tabsOf(s, id)).selected).toBe(c);
    await expect(chipsIn(panel)).toHaveCount(3);
    await expectOnPane(s, c, paneIn(panel), 'panel');

    // a subframe runs no preload (nodeIntegrationInSubFrames stays off): a page with a same-origin frame runs it once, in
    // its main frame
    const F = s.server.url('/framed.html');
    const PLAIN = s.server.url('/plain.html');
    await showPane(s, { appSessionId: id, requestId: 'e4a-show-framed', target: F });
    await tabAt(s, id, F);
    const framed = await pageAt(s, F);
    await expect(framed.frameLocator('#sub').locator('#plain')).toHaveText('A page with no title');
    expect(await preloadRuns(framed)).toEqual({ main: 1, subframes: [{ url: PLAIN, runs: 0 }] });

    // U12a (A2): show_pane on a page already open selects its tab and loads it again (a page the agent has just changed);
    // a link's open of the same address selects the tab and loads nothing
    const M = s.server.url('/marker.html');
    await showPane(s, { appSessionId: id, requestId: 'u12a-reload-1', target: M });
    const m = await tabAt(s, id, M);
    const marker = (await pageAt(s, M)).locator('#marker');
    await expect(marker).toHaveText('marker-1');
    await chipOf(panel, c).getByRole('tab').click();
    await expect.poll(async () => (await tabsOf(s, id)).selected).toBe(c);
    await showPane(s, { appSessionId: id, requestId: 'u12a-reload-2', target: M });
    await expect.poll(async () => (await tabsOf(s, id)).selected).toBe(m);
    await expect(marker).toHaveText('marker-2');
    await expect.poll(async () => (await tabState(s, m)).tab?.loading).toBe(false);
    await expectOnPane(s, m, paneIn(panel), 'panel');
    await chipOf(panel, c).getByRole('tab').click();
    await expect.poll(async () => (await tabsOf(s, id)).selected).toBe(c);
    const linked = value(await invoke(s.page, 'browser.tabs.open', { appSessionId: id, url: M, select: true, reuse: 'url' }));
    expect(linked).toMatchObject({ reused: true, tab: { tabId: m, loading: false } });
    expect(linked.page).toBeUndefined();
    await expectOnPane(s, m, paneIn(panel), 'panel');
    await expect(marker).toHaveText('marker-2');
    expect(s.server.hits('/marker.html')).toBe(2);
  });
});

// ---- (2) G2: error pages -------------------------------------------------------------------------------------------

const errorPage = (view: Locator) => paneIn(view).locator('[data-browser-page^="error-"]');

test('error pages: refused, dns and generic, the summary and Reload; Back from an error commits the page and shows the view; a second failure replaces the first', async () => {
  await browserScene(['E4a: errors'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    await expectOnPane(s, t, paneIn(panel), 'panel');

    // refused: the error page with its summary and Reload, the failed URL in the address field, the view hidden
    const REFUSED = `http://127.0.0.1:${await closedPort()}/`;
    const REFUSED_TOO = `http://localhost:${await closedPort()}/`;
    await address(panel, REFUSED);
    await expect(errorPage(panel)).toHaveAttribute('data-browser-page', 'error-refused');
    await expect(errorPage(panel).getByRole('heading', { name: '127.0.0.1 refused to connect' })).toBeVisible();
    await expect(errorPage(panel)).toContainText('ERR_CONNECTION_REFUSED');
    await expect(errorPage(panel).getByRole('button', { name: 'Reload' })).toBeVisible();
    let state = await tabState(s, t);
    expect(state.tab).toMatchObject({ url: REFUSED, loading: false, canGoBack: true, loadError: { kind: 'refused', host: '127.0.0.1' } });
    expect(state.view?.visible).toBe(false);

    // Back commits /a.html again: no error, the view visible on the pane
    await panel.getByRole('button', { name: 'Back' }).click();
    await expect(errorPage(panel)).toHaveCount(0);
    await expect.poll(async () => (await tabState(s, t)).tab).toMatchObject({ url: A, loadError: null });
    await expectOnPane(s, t, paneIn(panel), 'panel');

    // a failure after a failure: the second's summary
    await address(panel, REFUSED);
    await expect(errorPage(panel)).toContainText('127.0.0.1 refused to connect');
    await address(panel, REFUSED_TOO);
    await expect(errorPage(panel)).toContainText('localhost refused to connect');
    await expect.poll(async () => (await tabState(s, t)).tab?.loadError).toMatchObject({ kind: 'refused', host: 'localhost', url: REFUSED_TOO });

    // a name that does not resolve: dns (or offline, on a Mac with no network)
    await address(panel, 'http://e4a.invalid/');
    await expect(errorPage(panel)).toHaveAttribute('data-browser-page', /^error-(dns|offline)$/);

    // an empty response: generic, and Reload asks the server again
    const DROP = s.server.url('/drop');
    await address(panel, DROP);
    await expect(errorPage(panel)).toHaveAttribute('data-browser-page', 'error-generic');
    await expect(errorPage(panel)).toContainText('127.0.0.1 could not be loaded');
    await expect(errorPage(panel)).toContainText('ERR_EMPTY_RESPONSE');
    const hits = s.server.hits('/drop');
    await errorPage(panel).getByRole('button', { name: 'Reload' }).click();
    await expect.poll(() => s.server.hits('/drop')).toBeGreaterThan(hits);
    await expect(errorPage(panel)).toHaveAttribute('data-browser-page', 'error-generic');
    state = await tabState(s, t);
    expect(state.tab).toMatchObject({ url: DROP, loading: false, loadError: { kind: 'generic' } });
    expect(state.view?.visible).toBe(false);
  });
});

// ---- (4) G3: the cover -------------------------------------------------------------------------------------------

test('the cover: the palette hides the view within 200 ms behind its picture and Esc restores it; a menu, a toast and the Overview over the pane cover, a menu beside it does not; the app window’s reload', async () => {
  const within = latencyBudgets();
  await browserScene(['E4a: cover'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pane = paneIn(panel);
    await expectOnPane(s, t, pane, 'panel');
    const placeholder = pane.locator('img');
    const covered = async (yes: boolean, what: string) => {
      await expect.poll(async () => (await tabState(s, t)).tab?.covered, { message: `covered under ${what}` }).toBe(yes);
      // cua #90: a covered page stays on screen until its still is in the pane, then hides
      await expect.poll(async () => (await viewOf(s, t))?.visible, { message: `visible under ${what}`, timeout: 1_000 }).toBe(!yes);
    };

    // the palette (a modal dialog): hidden within 200 ms, the page's picture in the pane; Esc: back, picture gone
    const ms = await hiddenAfter(s, t, 'palette');
    expect(ms, 'the view is hidden after the palette opens').not.toBeNull();
    within('palette hides the view (ms)', Math.round(ms! * 10) / 10, 200, 'the view is hidden within 200 ms of the palette');
    await expect(s.page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await expect(placeholder).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
    await covered(true, 'palette');
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
    await covered(false, 'palette closed');
    await expect(placeholder).toHaveCount(0);
    await expectOnPane(s, t, pane, 'panel');

    // The shell toolbar ends before the right surface: its More surfaces menu is beside the page, not over it.
    await surfaceRow(s.page).getByRole('button', { name: 'More surfaces' }).click();
    await expect(s.page.getByRole('menuitem', { name: 'Session info', exact: true })).toBeVisible();
    await s.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const [surfacesMenuBox, pageBox] = [(await s.page.getByRole('menu').boundingBox())!, (await pane.boundingBox())!];
    expect(surfacesMenuBox.x + surfacesMenuBox.width, 'the shell menu stays left of the Browser page').toBeLessThanOrEqual(pageBox.x);
    await covered(false, 'the disjoint More surfaces menu');
    await s.page.keyboard.press('Escape');
    await expect(s.page.getByRole('menu')).toHaveCount(0);

    // Browser's own options menu does overlap its page: the native view must yield to that menu.
    await panel.getByRole('button', { name: 'Browser options', exact: true }).click();
    await expect(s.page.getByRole('menuitem', { name: 'Open in tab', exact: true })).toBeVisible();
    await covered(true, 'the Browser options menu');
    const optionsBox = (await s.page.getByRole('menu').boundingBox())!;
    expect(Math.min(optionsBox.x + optionsBox.width, pageBox.x + pageBox.width) - Math.max(optionsBox.x, pageBox.x), 'the Browser menu overlaps the page horizontally').toBeGreaterThan(0);
    expect(Math.min(optionsBox.y + optionsBox.height, pageBox.y + pageBox.height) - Math.max(optionsBox.y, pageBox.y), 'the Browser menu overlaps the page vertically').toBeGreaterThan(0);
    await s.page.keyboard.press('Escape');
    await covered(false, 'the Browser options menu closed');

    // a toast, under the toolbar at the window's middle, over the main area's pane: covers until it is dismissed. The toast
    // is a plugin's (`plugin.toast` in the session's event batch, as the engine host sends it), sent to the window directly
    // since the e2e runs no engine; it is raised only while its session is shown, so it comes before the page takes the tab.
    // A short one ends over the address bar and covers nothing of the page.
    await s.maws.app.evaluate(
      ({ BrowserWindow }, { appSessionId, sessionId }) => {
        const event = { id: 'e4a-toast', sessionId, at: new Date().toISOString(), seq: null, agentId: null, parentToolUseId: null, kind: 'plugin.toast', plugin: 'e4a', text: `A toast over the pane${', in several lines so that it reaches below the address bar'.repeat(4)}`, timeoutMs: 60_000 };
        for (const win of BrowserWindow.getAllWindows()) if (win.isVisible()) win.webContents.send('maws:evt:session.eventBatch', { appSessionId, events: [event] });
      },
      { appSessionId: id, sessionId: s.scratch.engineIds[0]! },
    );
    const toast = s.page.getByRole('region', { name: /^Notifications/ }).locator('li').filter({ hasText: 'A toast over the pane' });
    await expect(toast).toBeVisible();
    await overflow(s, panel, 'Open in tab');
    const main = browserIn(s, 'main');
    await expect(main).toBeVisible();
    await covered(true, 'a toast');
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect(toast).toHaveCount(0);
    await covered(false, 'the toast dismissed');
    await expectOnPane(s, t, paneIn(main), 'main');

    // the Overview floats over the main area: it covers a browser main tab
    expect(await hiddenAfter(s, t, 'overview')).not.toBeNull();
    await covered(true, 'the Overview');
    await s.page.getByRole('dialog', { name: 'Overview' }).getByRole('button', { name: 'Close Overview' }).click();
    await covered(false, 'the Overview closed');
    await expectOnPane(s, t, paneIn(main), 'main');

    // the app window's own page reloads: main lets go of its views at once (hidden where they are), and a pane of the
    // fresh page places the view again; both surfaces mount and claim, and the last claim holds it
    const released = s.maws.app.evaluate(
      ({ BrowserWindow }, tabId) =>
        new Promise<boolean>((resolve) => {
          const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
          const browser = (globalThis as unknown as { __maws_browser: { tab(id: string): { visible: boolean; owner: unknown } | null } }).__maws_browser;
          win.webContents.once('did-start-navigation', () => setImmediate(() => resolve(browser.tab(tabId)?.visible === false && browser.tab(tabId)?.owner === null)));
        }),
      t,
    );
    await s.page.reload();
    expect(await released, 'hidden and released as the reload starts').toBe(true);
    let surface: 'panel' | 'main' | undefined;
    await expect.poll(async () => (surface = (await viewOf(s, t))?.owner?.surface), { timeout: 2_000 }).toBeDefined();
    await expectOnPane(s, t, paneIn(browserIn(s, surface!)), surface!, 2_000);
    expect((await tabState(s, t)).tab?.covered).toBe(false);
  });
});

// ---- P3-G: the floating card's column over a Browser tab (docs/doperpowers/plans/2026-10-12-p3-g-shell.md, M2) ----------

// P4-B3 (parent Decision Log 15.7, its Decision Log 9 and 26): the column moved to the pane's right with the card, its
// inner (left) edge the one that resizes it
test('P3-G acceptance 6: over a Browser tab the floating card is a live column at the pane’s right, the view beside it and never covered; its left edge moves the page; closed, the pill sits in the chrome’s tab row and the page keeps its full height', async () => {
  await browserScene(['P3-G: column'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pane = paneIn(panel);
    await expectOnPane(s, t, pane, 'panel');
    const card = s.panel.getByRole('region', { name: 'Session card' });
    const column = s.panel.locator('[data-browser-reserved-column]');
    const pill = s.panel.getByRole('button', { name: 'Show session card' });
    const box = async (locator: Locator) => (await locator.boundingBox())!;
    // the view's right edge as main holds it, against the column's left edge
    const edges = async () => {
      const [view, c] = await Promise.all([viewOf(s, t), box(column)]);
      return { view: view?.bounds ? view.bounds.x + view.bounds.width : null, column: Math.round(c.x) };
    };
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;

    // The menu item by id: Playwright's synthetic ⌥⌘B reaches the page, never the menu's key equivalent (e2e/panel.spec.ts)
    await menu(s.maws.app, 'panel.float');
    await expect(card).toHaveAttribute('data-floating-card', 'column');
    await expectOnPane(s, t, pane, 'panel');
    const at = await edges();
    expect(near(at.view!, at.column), JSON.stringify(at)).toBe(true);
    // the card lies on the column, the pane's full height from its top
    const [c, k, p] = [await box(column), await box(card), await box(pane)];
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(k[key] - c[key]), `the card's ${key} on the column's`).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - p.y)).toBeLessThanOrEqual(1);
    expect(c.y + c.height).toBeGreaterThanOrEqual(p.y + p.height - 1);
    expect(c.width).toBe(420);
    expect(await offPaneAfterFrames(s, t, pane)).toBeNull();

    // The column's left edge, dragged 80 px left in 8 steps: the page moves with the drag, not only on release
    const handle = card.locator('[data-card-resize="left"]');
    await expect(card.locator('[data-card-resize]')).toHaveCount(1); // the left edge only
    const h = await box(handle);
    const [x, y] = [h.x + h.width / 2, h.y + h.height / 2];
    await s.page.mouse.move(x, y);
    await s.page.mouse.down();
    for (let k = 1; k <= 8; k++) await s.page.mouse.move(x - 10 * k, y);
    expect(await offPaneAfterFrames(s, t, pane), 'mid-drag').toBeNull();
    await s.page.mouse.up();
    await expectOnPane(s, t, pane, 'panel');
    const moved = await edges();
    expect(near(moved.view!, at.view! - 80), JSON.stringify({ at, moved })).toBe(true);
    expect(near(moved.view!, moved.column)).toBe(true);
    expect(Math.round((await box(card)).width)).toBe(500);
    expect((await tabState(s, t)).tab?.covered, 'the card is DOM inside #root: no cover was raised').toBe(false);

    // Close: the column goes and the page takes the pane's whole box; the pill sits at the right end of the chrome's tab
    // row (DOM, above the page), never over the view (the coordinator's ruling on M2)
    const pageBottom = async () => Math.round((await box(panel)).y + (await box(panel)).height);
    await card.getByRole('button', { name: 'Close session card' }).click();
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText('P3-G: column');
    await expect(column).toHaveCount(0);
    await expect(s.panel.locator('[data-floating-layer] [data-floating-pill]'), 'the layer draws no second pill').toHaveCount(0);
    await expectOnPane(s, t, pane, 'panel');
    const [view, chip, row] = [(await viewOf(s, t))!, await box(pill), await box(panel.locator('[data-browser-chrome] > div').first())];
    expect(chip.y).toBeGreaterThanOrEqual(row.y);
    expect(chip.y + chip.height, 'the pill inside the tab row').toBeLessThanOrEqual(row.y + row.height);
    expect(Math.abs(chip.x + chip.width - (row.x + row.width)), 'at the row’s right end').toBeLessThanOrEqual(8);
    expect(view.bounds!.y, 'the view below the pill').toBeGreaterThanOrEqual(chip.y + chip.height);
    expect(Math.abs(view.bounds!.y + view.bounds!.height - (await pageBottom())), 'the view’s bottom at the pane’s bottom').toBeLessThanOrEqual(1);
    // the pill brings the card back as the column, at the width the drag left
    await pill.click();
    await expect(pill).toHaveCount(0);
    await expect(card).toHaveAttribute('data-floating-card', 'column');
    await expectOnPane(s, t, pane, 'panel');
    expect(Math.round((await box(column)).width)).toBe(500);

    // Dock: no card, no column, the view on the whole pane again
    await menu(s.maws.app, 'panel.float');
    await expect(card).toHaveCount(0);
    await expect(column).toHaveCount(0);
    await expectOnPane(s, t, pane, 'panel');
    expect((await tabState(s, t)).tab?.covered).toBe(false);
  });
});

// ---- P3-G: Mark-up over a Browser tab (docs/doperpowers/plans/2026-10-12-p3-g-shell.md, M4) ---------------------------

test('P3-G acceptance 11: Mark up freezes the page to a still under the overlay; Pen, Box, Arrow and Text leave marks; Add to chat attaches one PNG and the label, the page untouched; Escape attaches nothing; the view is live after either', async () => {
  await browserScene(['P3-G: mark-up'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const B = s.server.url('/b.html');
    await address(panel, B);
    const t = await tabAt(s, id, B);
    const pane = paneIn(panel);
    await expectOnPane(s, t, pane, 'panel');
    const page = await pageAt(s, B);
    await expect(page.locator('#opener')).toHaveText('false');
    const dom = () => page.evaluate(() => document.documentElement.outerHTML);
    const before = await dom();

    // UX wave U8b (M2): the Browser registers no header row, so its Mark up sits at the end of its group's strip
    const markUp = sideGroup(s.page, 'upper').locator('[data-side-strip]').getByRole('button', { name: 'Mark up', exact: true });
    const layer = s.page.getByRole('region', { name: 'Mark-up' });
    const marks = layer.locator('[data-markup-canvas] > *');
    const strip = s.pane.getByRole('list', { name: 'attachments' });
    const message = s.pane.getByRole('textbox', { name: 'Message', exact: true });
    const box = async (locator: Locator) => (await locator.boundingBox())!;
    const drag = async (from: [number, number], to: [number, number]) => {
      const l = await box(layer);
      await s.page.mouse.move(l.x + from[0], l.y + from[1]);
      await s.page.mouse.down();
      for (let k = 1; k <= 4; k++) await s.page.mouse.move(l.x + from[0] + ((to[0] - from[0]) * k) / 4, l.y + from[1] + ((to[1] - from[1]) * k) / 4);
      await s.page.mouse.up();
    };

    // Mark up: the still over the page's box, the page held covered beneath it (frozen, never changed)
    await markUp.click();
    await expect(layer).toBeVisible();
    // P3-F L128: main answers the cover once the page is hidden and the overlay draws only after that answer, so the
    // live page is already hidden the moment the layer shows (read at once, never polled)
    expect((await viewOf(s, t))?.visible, 'the page hidden before the overlay showed').toBe(false);
    await expect(layer.locator('img')).toHaveAttribute('src', /^data:image\/(png|jpeg);base64,/);
    const [l, p] = [await box(layer), await box(pane)];
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(l[key] - p[key]), `the layer's ${key} on the page's`).toBeLessThanOrEqual(1);
    await expect.poll(async () => (await tabState(s, t)).tab?.covered).toBe(true);
    await expect(markUp).toHaveAttribute('aria-pressed', 'true');

    // Pen (the default), Box, Arrow, Text in another ink
    await drag([40, 40], [120, 70]);
    await layer.getByRole('radio', { name: 'Box' }).click();
    await drag([60, 100], [180, 160]);
    await layer.getByRole('radio', { name: 'Arrow' }).click();
    await layer.getByRole('radio', { name: 'Blue' }).click();
    await drag([200, 60], [140, 120]);
    await layer.getByRole('radio', { name: 'Text' }).click();
    await s.page.mouse.click(l.x + 60, l.y + 190);
    await layer.getByRole('textbox', { name: 'Mark-up text' }).fill('this one');
    await s.page.keyboard.press('Enter');
    await expect(marks).toHaveCount(4);
    await expect(layer.locator('text')).toHaveText('this one');
    await expect(layer.getByRole('button', { name: 'Undo' })).toBeEnabled();

    // Add to chat: one image in the composer's strip, the page's label in the draft, the overlay gone, the page live
    await layer.getByRole('button', { name: 'Add to chat' }).click();
    await expect(layer).toHaveCount(0);
    await expect(strip.getByRole('listitem')).toHaveCount(1);
    await expect(strip.getByText('mark-up.png')).toBeVisible();
    await expect(strip.locator('img')).toHaveAttribute('src', /^data:image\/(png|jpeg);base64,/);
    await expect(message).toContainText(`Mark-up of "Page B" — ${B}`);
    await expect(message).toBeFocused();
    await expect.poll(async () => (await tabState(s, t)).tab?.covered).toBe(false);
    await expectOnPane(s, t, pane, 'panel');
    expect(await dom(), 'the page’s DOM is unchanged').toBe(before);

    // Escape: everything discarded, nothing attached, the page live again
    await markUp.click();
    await expect(layer).toBeVisible();
    await drag([40, 40], [140, 90]);
    await expect(marks).toHaveCount(1);
    await s.page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);
    await expect(strip.getByRole('listitem')).toHaveCount(1);
    await expect.poll(async () => (await tabState(s, t)).tab?.covered).toBe(false);
    await expectOnPane(s, t, pane, 'panel');
    expect(await dom()).toBe(before);
  });
});

// ---- (6) G4: persistence ------------------------------------------------------------------------------------------

test('a relaunch restores the tabs suspended: both chips muted, the selected one offering its last URL, nothing loaded until Open', async () => {
  const scratch = scratchProject({ titles: ['E4a: relaunch'] });
  const server = await startBrowserServer();
  const A = server.url('/a.html');
  const B = server.url('/b.html');
  try {
    const first = await launchBrowserScene(scratch, server);
    const [id] = first.ids as [AppSessionId];
    let a: string;
    let b: string;
    try {
      await show(first, id);
      const panel = await openBrowser(first);
      await address(panel, A);
      a = await tabAt(first, id, A);
      await panel.getByRole('button', { name: 'New tab', exact: true }).click();
      await expect(chipsIn(panel)).toHaveCount(2);
      await address(panel, B);
      b = await tabAt(first, id, B);
      await chipOf(panel, a).getByRole('tab').click();
      await expectOnPane(first, a, paneIn(panel), 'panel');
      expect(await tabsOf(first, id)).toMatchObject({ selected: a });
      expect((await metrics(first)).loaded).toBe(2);
    } catch (error) {
      await first.maws.cleanup();
      throw error;
    }
    await closeScene(first);

    const second = await launchBrowserScene(scratch, server, first.ids);
    try {
      await show(second, id);
      const panel = browserIn(second, 'panel');
      // the panel comes back as it was (the Browser tool), or the tool is added afresh
      await openBrowser(second);
      await expect(chipsIn(panel)).toHaveCount(2);
      for (const tabId of [a, b]) await expect(chipOf(panel, tabId)).toHaveAttribute('data-suspended', 'true');
      await expect(chipOf(panel, a).getByRole('tab')).toHaveText('Page A');
      const suspended = paneIn(panel).locator('[data-browser-page="suspended"]');
      // the word cut (T412, T413): Load, its address its tooltip and description
      await expect(suspended.getByRole('button', { name: 'Load', exact: true })).toBeVisible();
      await expect(suspended.getByRole('button', { name: 'Load', exact: true })).toHaveAccessibleDescription(A);
      expect(await tabsOf(second, id)).toMatchObject({ selected: a });
      expect((await tabState(second, a)).tab).toMatchObject({ suspended: true, url: A, loading: false });
      expect(await metrics(second)).toMatchObject({ loaded: 0 });
      expect(second.maws.app.windows().some((page) => page.url() === A || page.url() === B)).toBe(false);

      // Open loads it, alone
      await suspended.getByRole('button', { name: 'Load', exact: true }).click();
      await expect((await pageAt(second, A)).locator('#heading')).toHaveText('Page A');
      await expectOnPane(second, a, paneIn(panel), 'panel');
      await expect(chipOf(panel, a)).not.toHaveAttribute('data-suspended', 'true');
      await expect(chipOf(panel, b)).toHaveAttribute('data-suspended', 'true');
      expect(await metrics(second)).toMatchObject({ loaded: 1 });
    } catch (error) {
      await second.maws.cleanup();
      throw error;
    }
    await closeScene(second);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// ---- (7) G5: permissions, the clipboard, a download, find, Esc -----------------------------------------------------

// A key pressed as the system delivers it (`sendInputEvent`), which passes the view's `before-input-event` as a person's
// keystroke does; Playwright's keys arrive over CDP, which that hook never sees.
async function nativeKey(s: Scene, url: string, keyCode: string, modifiers: ('meta' | 'shift')[] = []): Promise<void> {
  await s.maws.app.evaluate(
    ({ webContents }, { url, keyCode, modifiers }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)!;
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    },
    { url, keyCode, modifiers },
  );
}

const findBar = (view: Locator) => view.getByRole('search', { name: 'Find in page' });

// The word cut (T454, T455): the find count draws its numbers ("1 / 3", hidden from a screen reader) and speaks its
// words ("1 of 3 results", screen-reader text), inside one status that has no name of its own.
async function expectFindCount(bar: Locator, drawn: string, spoken: string): Promise<void> {
  const status = bar.getByRole('status');
  await expect(status.locator('[aria-hidden="true"]')).toHaveText(drawn);
  await expect(status.locator('.sr-only')).toHaveText(spoken);
}

test('the page’s guards: a permission request denied with the line; the clipboard written only on a real click; a download to the save path with Reveal; find in page; Esc reaches the page when the find bar is closed', async () => {
  await browserScene(['E4a: guards'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pageA = await pageAt(s, A);
    await expectOnPane(s, t, paneIn(panel), 'panel');
    const clipboardLine = pageA.locator('#clipboard');

    // the clipboard: a write from a timer with no input is refused; the page's Copy button, really clicked, writes
    await withNativeClipboard(s.maws.app, ['e4a'], async () => {
      await pageA.evaluate(() => (window as unknown as { copyLater(): void }).copyLater());
      // Chromium's own refusal when the permission is denied (MAWS's carve-out), not a focus or availability failure
      await expect(clipboardLine).toHaveText(/^refused: NotAllowedError: .*Write permission denied\.$/);
      await pageA.locator('#copy').click();
      await expect(clipboardLine).toHaveText('copied', { timeout: 2_000 });
      expect(await s.maws.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('e4a');
    });

    // a notification request: denied in the page, the line in the chrome
    await pageA.locator('#notify').click();
    await expect(pageA.locator('#notification')).toHaveText('denied');
    expect(await pageA.evaluate(() => Notification.permission)).toBe('denied');
    await expect(noticesIn(panel).filter({ hasText: '127.0.0.1 asked to show notifications · blocked' })).toBeVisible();
    await expect.poll(async () => (await tabState(s, t)).tab?.denied).toContainEqual({ host: '127.0.0.1', permission: 'notifications' });

    // a download: saved where MAWS_E2E_SAVE_PATH says (the dialog under the e2e), the done line, Reveal through the seam
    await pageA.locator('#download').click({ noWaitAfter: true });
    const saved = join(s.saveDir, 'file.bin');
    const line = noticesIn(panel).filter({ hasText: 'Downloaded file.bin' });
    await expect(line).toBeVisible();
    expect((await tabState(s, t)).tab?.download).toMatchObject({ name: 'file.bin', state: 'done', received: 4096, total: 4096, path: saved });
    expect(existsSync(saved) && readFileSync(saved).length).toBe(4096);
    await line.getByRole('button', { name: 'Reveal in Finder' }).click();
    await expect.poll(() => seamLines(s)).toContain(`reveal ${saved}`);
    expect((await tabState(s, t)).tab).toMatchObject({ url: A, loadError: null });

    // find in page: three needles, the first then the second
    await overflow(s, panel, 'Find in page');
    const bar = findBar(panel);
    await expect(bar.getByRole('textbox', { name: 'Find in page' })).toBeFocused();
    await bar.getByRole('textbox', { name: 'Find in page' }).fill('needle');
    await expectFindCount(bar, '1 / 3', '1 of 3 results');
    await bar.getByRole('button', { name: 'Next result' }).click();
    await expectFindCount(bar, '2 / 3', '2 of 3 results');
    await bar.getByRole('button', { name: 'Close find' }).click();
    await expect(bar).toHaveCount(0);

    // Esc with the find bar closed is the page's; ⌘F pressed in the page opens the find bar, and Esc then closes it
    await nativeKey(s, A, 'Escape');
    await expect(pageA.locator('#keys')).toHaveText('Escape');
    await nativeKey(s, A, 'F', ['meta']);
    await expect(findBar(panel)).toBeVisible();
    await nativeKey(s, A, 'Escape');
    await expect(findBar(panel)).toHaveCount(0);
    await expect(pageA.locator('#keys')).toHaveText('Escape');
  });
});

// cua #103: the human control slot must not push the trailing controls out of the 380 px panel.
test('cua #103: human control in a 380 px panel keeps the icon, Hand back and every toolbar control in bounds', async () => {
  const scratch = scratchProject({ titles: ['cua #103: control chrome'] });
  scratch.userData = mkdtempSync('/tmp/m103-'); // a short Unix socket path for cua's real lease
  const server = await startBrowserServer();
  const s = await launchBrowserScene(scratch, server);
  try {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    // Keep this regression at its original 379 px chrome width despite the Browser's wide default (60 % of the room).
    const resizer = s.page.getByRole('separator', { name: 'Resize right panel' });
    const chromeBox = (await panel.locator('[data-browser-chrome]').boundingBox())!;
    const handle = (await resizer.boundingBox())!;
    await s.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await s.page.mouse.down();
    await s.page.mouse.move(handle.x + handle.width / 2 + chromeBox.width - 379, handle.y + handle.height / 2);
    await s.page.mouse.up();
    await expect.poll(async () => Math.round((await panel.locator('[data-browser-chrome]').boundingBox())!.width)).toBe(379);
    // opened as show_pane opens it, which is no input of the person's: the agent's first command waits out no grace
    const url = s.server.url('/a.html');
    await showPane(s, { appSessionId: id, requestId: 'cua-103-show', target: url });
    const tab = await tabAt(s, id, url);
    await expect((await pageAt(s, url)).locator('#heading')).toHaveText('Page A');
    await expectOnPane(s, tab, paneIn(panel), 'panel');
    interface ControlSeam {
      __maws_browser: {
        cua: { socketPathFor(id: string): string; trustRoot(pid: number): boolean };
        agent: { sendInput(tab: string, input: Record<string, unknown>): boolean };
      };
    }
    const socket = await s.maws.app.evaluate((_electron, id) => (globalThis as unknown as ControlSeam).__maws_browser.cua.socketPathFor(id), id);
    // cua #95: the socket's peer check (PR #7) admits only the session's engine's descendants; the test process is trusted through the e2e seam, as browser-cua.spec.ts does.
    expect(await s.maws.app.evaluate((_electron, pid) => (globalThis as unknown as ControlSeam).__maws_browser.cua.trustRoot(pid), process.pid)).toBe(true);
    const host = await connectFakeHost(socket);
    try {
      const native = (await host.request<{ id: number; url: string }[]>('tabs.query')).find((t) => t.url === url)!;
      await host.request('debugger.attach', { tabId: native.id });
      await host.request('debugger.sendCommand', { debuggee: { tabId: native.id }, method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x: 10, y: 10 } });
      await s.maws.app.evaluate((_electron, tab) => (globalThis as unknown as ControlSeam).__maws_browser.agent.sendInput(tab, { type: 'mouseDown', x: 10, y: 10, button: 'left', clickCount: 1 }), tab);
      const slot = panel.locator('[data-browser-control="human"]');
      await expect(slot).toBeVisible();
      await expect(slot.locator('svg')).toBeVisible();
      await expect(slot).not.toContainText('You have the page');
      const chrome = panel.locator('[data-browser-chrome]');
      const bounds = (await chrome.boundingBox())!;
      expect(Math.round(bounds.width)).toBe(379); // one panel border pixel
      const controls = chrome.locator('button:visible');
      let right = bounds.x;
      for (const button of await controls.all()) {
        const box = (await button.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(bounds.x);
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        // Only compare buttons sharing the navigation row; tab-strip buttons live above it.
        if (await button.evaluate((el) => el.closest('[data-browser-nav]') !== null)) {
          expect(box.x).toBeGreaterThanOrEqual(right);
          right = box.x + box.width;
        }
      }
      await slot.getByRole('button', { name: 'Hand back' }).click();
      await expect(slot).toHaveCount(0);
    } finally {
      await host.close();
    }
  } finally {
    await closeScene(s);
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
    rmSync(scratch.userData, { recursive: true, force: true });
  }
});

// ---- (9) U12a: Copy screenshot -------------------------------------------------------------------------------------
// (the UX wave's U12a execution document, docs/doperpowers/plans/2026-11-12-ux-wave-U12a-browser-computer-use-delivery.md, M5)

// Browser options › Viewport, opened: the submenu's item for a size (`data-viewport`, Interfaces §D).
async function viewportItem(s: Scene, view: Locator, id: 'responsive' | 'mobile' | 'tablet'): Promise<Locator> {
  await view.getByRole('button', { name: 'Browser options' }).click();
  await s.page.getByRole('menuitem', { name: 'Viewport', exact: true }).click();
  const item = s.page.locator(`[data-viewport="${id}"]`);
  await expect(item).toBeVisible();
  return item;
}
async function closeMenus(s: Scene): Promise<void> {
  for (let k = 0; k < 3 && (await s.page.getByRole('menu').count()) > 0; k++) await s.page.keyboard.press('Escape');
  await expect(s.page.getByRole('menu')).toHaveCount(0);
}
const rectOf = async (target: Locator) => {
  const r = (await target.boundingBox())!;
  return { x: r.x, y: r.y, width: r.width, height: r.height };
};
const near = (a: number, b: number, slack = 1) => Math.abs(a - b) <= slack;

// What the Mac's pasteboard holds after Copy screenshot, read back in main: the kinds of its first item, the PNG's own
// size from its header, the size of the image Electron decodes from it, and whether the pasteboard reports macOS's own
// PNG type (what another app's paste reads).
interface CopiedImage {
  types: string[];
  png: { signature: string; width: number; height: number } | null;
  decoded: { width: number; height: number } | null;
  pasteboardPng: boolean | string;
}
// On the pasteboard before the click, and again once the case is done with the image it copied, so `withNativeClipboard`
// writes back what the pasteboard held before the scene whether or not the copy happened. Written the second time only
// while the pasteboard still holds that image's bytes: a copy by anything else since is left alone, and so is an image
// whose bytes cannot be read, which the case cannot tell from another's.
const SCREENSHOT_SCENE_MARK = 'u12a-copy-screenshot-scene';

test('U12a (copy screenshot, A4): Copy screenshot puts the page the pane shows on the clipboard as a PNG image at the view’s device pixels, and the chrome says so', async () => {
  await browserScene(['U12a: copy screenshot'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pageA = await pageAt(s, A);
    await expectOnPane(s, t, paneIn(panel), 'panel');
    const bounds = (await viewOf(s, t))!.bounds!;
    const dpr = await pageA.evaluate(() => window.devicePixelRatio);
    const expected = { width: Math.round(bounds.width * dpr), height: Math.round(bounds.height * dpr) };

    await withNativeClipboard(s.maws.app, [SCREENSHOT_SCENE_MARK], async () => {
      await s.maws.app.evaluate(({ clipboard }, mark) => clipboard.writeText(mark), SCREENSHOT_SCENE_MARK);
      await overflow(s, panel, 'Copy screenshot');
      try {
        // The image is read off the pasteboard on its own, not after the notice, so a build that copies without saying so
        // still leaves the case knowing which bytes are its own.
        const arrived = () =>
          s.maws.app.evaluate(async ({ clipboard }, mark) => {
            if ((await clipboard.readText()) === mark) return 'waiting';
            const item = (await clipboard.read()).find((candidate) => candidate.types.includes('image/png'));
            if (!item) return 'no image';
            (globalThis as { __u12aCopiedPng?: Buffer }).__u12aCopiedPng = Buffer.from(await ((await item.getType('image/png')) as Blob).arrayBuffer());
            return 'image';
          }, SCREENSHOT_SCENE_MARK);
        await expect.poll(arrived, { message: 'Copy screenshot replaces the pasteboard with an image' }).toBe('image');
        await expect(noticesIn(panel).filter({ has: s.page.getByText('Copied', { exact: true }) })).toBeVisible(); // the word cut (T464)
        const copied: CopiedImage = await s.maws.app.evaluate(async ({ clipboard, nativeImage }) => {
          const items = await clipboard.read();
          const types = items.flatMap((item) => item.types);
          const item = items.find((candidate) => candidate.types.includes('image/png'));
          const pasteboardPng = await clipboard.has('electron application/osclipboard;format="public.png"').catch((error: unknown) => String(error));
          if (!item) return { types, png: null, decoded: null, pasteboardPng };
          const bytes = Buffer.from(await ((await item.getType('image/png')) as Blob).arrayBuffer());
          const image = nativeImage.createFromBuffer(bytes);
          return {
            types,
            png: { signature: bytes.subarray(0, 8).toString('hex'), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) },
            decoded: image.isEmpty() ? null : image.getSize(),
            pasteboardPng,
          };
        });
        test.info().annotations.push({ type: 'the pasteboard after Copy screenshot', description: JSON.stringify(copied) });
        expect(copied.types).toContain('image/png');
        expect(copied.png?.signature, 'a PNG').toBe('89504e470d0a1a0a');
        expect(copied.decoded, 'Electron reads the item back as an image').not.toBeNull();
        for (const read of [copied.png!, copied.decoded!]) {
          expect(near(read.width, expected.width) && near(read.height, expected.height), `${JSON.stringify(read)} is the view at device pixels, ${JSON.stringify(expected)}`).toBe(true);
        }
      } finally {
        // Checked and written in one call into main, so nothing else's copy lands between the two. Best-effort: a failure
        // here is reported on its own and leaves the case's first failure the one that stands.
        await s.maws.app
          .evaluate(async ({ clipboard }, mark) => {
            const store = globalThis as { __u12aCopiedPng?: Buffer };
            const wrote = store.__u12aCopiedPng;
            delete store.__u12aCopiedPng;
            if (!wrote) return;
            const item = (await clipboard.read()).find((candidate) => candidate.types.includes('image/png'));
            const now = item ? Buffer.from(await ((await item.getType('image/png')) as Blob).arrayBuffer()) : null;
            if (now?.equals(wrote)) await clipboard.writeText(mark);
          }, SCREENSHOT_SCENE_MARK)
          .catch((error: unknown) => console.warn(`[e2e] could not tell whether the pasteboard still holds the copied screenshot; left as it is: ${String(error)}`));
      }
    });
  });
});

// ---- UX wave U6b-5b: zoom (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, §I; B11, B12) ---------------------
// The window zoomed by View's items (support/zoom.ts) to a factor under 1 and one over it, on a window as large as its
// display's work area. At each, once the zoom's line is gone (a toast over the pane puts the page's still in the view's
// place) and main has acknowledged the rect the pane now measures (`expectOnPane` calls `placedOn` first, decision 36):
// the view covers the pane's rect times the factor, each edge within a point, so a press lands on the page wherever the
// frame draws it and on the app everywhere else; with the Browser options menu open over it the page yields to its
// still, which lies on the pane, and the view comes back on its frame after; the traffic lights stand centred in the
// toolbar's height and clear of its first control. Mark up's still at 150 % is laid on the pane: the whole view at its
// device pixels, the longer edge brought down to the cap (`stillOfView`), so that it holds what the view shows. At the
// Mobile size, in a room the panel's Expand surface makes ample: the page reads its view as Blink does over the view's
// native bounds at the display's scale (`readsAsBlink`: 375 or 376 wide, as the element's edges round), and the chip
// says exactly that. Which sizes the chip's menu offers in a room is chrome.test.tsx's and viewport.test.ts's. Every
// read is polled; no time is asserted.

// macOS's standard window buttons, in points (three 14-point circles, 54 points from the first's left to the last's
// right): Electron reports only the group's position; M1's look confirmed where they stand
const LIGHTS = { diameter: 14, span: 54 };
const ZOOM_FACTORS = [0.5, 1.25] as const;
// Mark up's still of a view as main takes it (src/main/browser/capture.ts, `encodeCrop`): the view's whole capture at
// the display's device pixels, its longer edge brought down to CROP_MAX_EDGE when it is longer, the other side in
// proportion. It is computed from the view's native bounds and the display's scale, never a constant: whether the cap
// applies depends on the display and on how many points the view has at the factor.
const stillOfView = (bounds: { width: number; height: number }, scale: number) => {
  const device = { width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) };
  const longest = Math.max(device.width, device.height);
  if (longest <= CROP_MAX_EDGE) return { ...device, capped: false };
  const k = CROP_MAX_EDGE / longest;
  return { width: Math.max(1, Math.round(device.width * k)), height: Math.max(1, Math.round(device.height * k)), capped: true };
};
const lightsOf = (s: Scene) =>
  s.maws.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
    return typeof win.getWindowButtonPosition === 'function' ? win.getWindowButtonPosition() : null;
  });

test('zoom: the page stays under its frame at 50 % and 125 %, with a menu over it; the lights in the title bar; Mark up’s still at 150 %; the Mobile size and its chip at each', async () => {
  test.setTimeout(360_000);
  await browserScene(['U6b-5b: zoom'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    const { app } = s.maws;
    await show(s, id);
    const panel = await openBrowser(s);
    const A = s.server.url('/a.html');
    await address(panel, A);
    const t = await tabAt(s, id, A);
    const pageA = await pageAt(s, A);
    const pane = paneIn(panel); // the page element: what the placement measures
    await expectOnPane(s, t, pane, 'panel');
    await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!;
      win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
    });
    await expectOnPane(s, t, pane, 'panel');

    // the view, the cover's still under a menu, and the lights, at each factor
    for (const f of ZOOM_FACTORS) {
      await zoomTo(app, s.page, f);
      await zoomLineGone(s.page, f);
      await expectOnPane(s, t, pane, 'panel', 5_000, f);

      await panel.getByRole('button', { name: 'Browser options', exact: true }).click();
      await expect.poll(async () => (await tabState(s, t)).tab?.covered, { message: `covered under the Browser options menu at ${f}` }).toBe(true);
      const still = pane.locator('img');
      await expect(still).toBeVisible();
      const [picture, frame] = [await rectOf(still), await rectOf(pane)];
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(near(picture[key], frame[key]), `at ${f} the still's ${key} on the pane's: ${JSON.stringify({ picture, frame })}`).toBe(true);
      await closeMenus(s);
      await expect.poll(async () => (await tabState(s, t)).tab?.covered).toBe(false);
      await expectOnPane(s, t, pane, 'panel', 5_000, f);

      const lights = await lightsOf(s);
      expect(lights, 'the window reports its buttons’ position').not.toBeNull();
      const toolbar = await rectOf(s.page.locator('[data-toolbar]'));
      const first = await rectOf(s.page.locator('[data-toolbar]').getByRole('button', { name: 'Toggle sidebar', exact: true }));
      const centre = (toolbar.y + toolbar.height / 2) * f;
      expect(Math.abs(lights!.y + LIGHTS.diameter / 2 - centre), `at ${f} the lights' centre on the title bar's: ${JSON.stringify({ lights, toolbar })}`).toBeLessThanOrEqual(1);
      expect(lights!.x + LIGHTS.span, `at ${f} the lights clear of the first control: ${JSON.stringify({ lights, first })}`).toBeLessThanOrEqual(first.x * f);
    }

    // Mark up's still at 150 %: the layer on the pane, its picture the whole view at its device pixels or the cap,
    // whichever is smaller (B12). Pixels per view point are no measure of that: under the cap they fall as the view grows.
    const markUp = sideGroup(s.page, 'upper').locator('[data-side-strip]').getByRole('button', { name: 'Mark up', exact: true });
    const layer = s.page.getByRole('region', { name: 'Mark-up' });
    await zoomTo(app, s.page, 1.5);
    await zoomLineGone(s.page, 1.5);
    await expectOnPane(s, t, pane, 'panel', 5_000, 1.5);
    const bounds = (await viewOf(s, t))!.bounds!;
    await markUp.click();
    await expect(layer).toBeVisible();
    const image = layer.locator('img');
    await expect(image).toHaveAttribute('src', /^data:image\/(png|jpeg);base64,/);
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: 'the still decoded' }).toBe(true);
    const natural = await image.evaluate((el: HTMLImageElement) => ({ width: el.naturalWidth, height: el.naturalHeight }));
    const [l, i, p] = [await rectOf(layer), await rectOf(image), await rectOf(pane)];
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(near(l[key], p[key]), `the layer's ${key} on the pane's`).toBe(true);
      expect(near(i[key], p[key]), `the still's own ${key} on the pane's: ${JSON.stringify({ still: i, pane: p })}`).toBe(true);
    }
    await s.page.keyboard.press('Escape');
    await expect(layer).toHaveCount(0);
    await expect.poll(async () => (await tabState(s, t)).tab?.covered).toBe(false);
    const expected = stillOfView(bounds, await displayScale(app));
    for (const side of ['width', 'height'] as const) {
      expect(near(natural[side], expected[side]), `the still's ${side} is the whole view's at device pixels or the cap of ${CROP_MAX_EDGE}: ${JSON.stringify({ natural, bounds, expected })}`).toBe(true);
    }

    // the Mobile size and its chip, in an ample room
    await zoomTo(app, s.page, 1);
    await zoomLineGone(s.page, 1);
    await (await viewportItem(s, panel, 'mobile')).click();
    await expect.poll(async () => (await tabState(s, t)).tab?.viewport).toEqual({ width: 375, height: 812 });
    const chip = panel.locator('[data-browser-viewport-chip]');
    const box = panel.locator('[data-browser-page-box]'); // the room
    await s.page.locator('[data-region="panel"]').getByRole('button', { name: 'Expand surface', exact: true }).click();
    for (const f of ZOOM_FACTORS) {
      await zoomTo(app, s.page, f);
      await zoomLineGone(s.page, f);
      await expectOnPane(s, t, pane, 'panel', 5_000, f);
      const room = (await rectOf(box)).width;
      expect(room, `at ${f} the room holds Mobile's ${375 / f} CSS pixels`).toBeGreaterThanOrEqual(375 / f);
      // the page's both sides and the chip's text and name, against Blink's rule over the view's native bounds at the
      // display's actual scale, never a constant (the architect's rule of the branch review's fix wave)
      await expect.poll(() => readsAsBlink(s, t, pageA, chip), { message: `at ${f} the page and the chip read the view as Blink does` }).toBe('as Blink');
    }
    // the chip opens the choices: Responsive takes the size away and the page fills its room again
    await chip.click();
    await s.page.locator('[data-viewport="responsive"]').click();
    await expect(chip).toHaveCount(0);
    await expect.poll(async () => (await tabState(s, t)).tab?.viewport).toBeNull();
    await expect.poll(async () => near((await rectOf(pane)).width, (await rectOf(box)).width), { message: 'the page fills its room' }).toBe(true);
  });
});

// ---- perf-under-load M8 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §4, Acceptance 2) ---------
// A tab in no pane for the period is suspended on the memory sample's 15 s tick. The period is shortened for these
// launches (MAWS_E2E_BROWSER_IDLE_SUSPEND_MS, read under MAWS_E2E alone); the tick is the product's, so a case waits up to
// one period and one tick for it.
const UNSEEN_ENV = { MAWS_E2E_BROWSER_IDLE_SUSPEND_MS: '2000' };
const UNSEEN_WAIT = { timeout: 45_000, intervals: [500] };
// Whether a page at `url` is open in the app (a tab's view's webContents).
const pageOpenAt = (s: Scene, url: string) => s.maws.app.evaluate(({ webContents }, at) => webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL() === at), url);
// The OS pid of the renderer showing the page at `url`.
const rendererOf = (s: Scene, url: string) => s.maws.app.evaluate(({ webContents }, at) => webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === at)?.getOSProcessId() ?? null, url);
// Whether a process is running (signal 0 tests for it without signalling it).
const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

test('perf-under-load M8 (acceptance 2): a tab hidden past the period is suspended, its renderer process gone and the loaded count down by it; shown again it loads at the scroll offset it was left at, and Back works', async () => {
  await browserScene(['M8: a tab unseen'], async (s) => {
    const [id] = s.ids as [AppSessionId];
    await show(s, id);
    const A = s.server.url('/a.html');
    // the long page on another site of the same server (localhost, not 127.0.0.1), so site isolation gives it a renderer
    // no other tab shares, whose exit the case can see
    const L = s.server.url('/long.html').replace('//127.0.0.1:', '//localhost:');
    await showPane(s, { appSessionId: id, requestId: 'm8-unseen-1', target: A });
    const panel = browserIn(s, 'panel');
    await expect(panel).toBeVisible();
    const t = await tabAt(s, id, A);
    await expect((await pageAt(s, A)).locator('#heading')).toHaveText('Page A');
    expect(value(await invoke(s.page, 'browser.tabs.navigate', { tabId: t, to: { url: L } })).accepted).toBe(true);
    const long = await pageAt(s, L);
    await expect(long.locator('#heading')).toHaveText('Long');
    await expectOnPane(s, t, paneIn(panel), 'panel');
    await long.evaluate(() => window.scrollTo(0, 1500));
    await expect.poll(() => long.evaluate(() => window.scrollY)).toBe(1500);
    const renderer = await rendererOf(s, L);
    expect(renderer, 'the long page’s renderer').not.toBeNull();

    // another tab takes the pane: the first is in no pane from now
    value(await invoke(s.page, 'browser.tabs.open', { appSessionId: id, url: s.server.url('/b.html'), select: true }));
    const b = await tabAt(s, id, s.server.url('/b.html'));
    await expectOnPane(s, b, paneIn(panel), 'panel');
    expect((await viewOf(s, t))?.owner).toBeNull();
    expect(await rendererOf(s, s.server.url('/b.html')), 'the other site’s page has a renderer of its own').not.toBe(renderer);
    const loaded = (await metrics(s)).loaded;
    await expect.poll(async () => (await tabState(s, t)).tab?.suspended, { ...UNSEEN_WAIT, message: 'suspended on a tick past the period' }).toBe(true);
    expect((await metrics(s)).loaded).toBe(loaded - 1);
    expect(await pageOpenAt(s, L)).toBe(false);
    await expect.poll(() => running(renderer!), { message: 'its renderer process exited' }).toBe(false);
    expect((await tabState(s, t)).tab).toMatchObject({ url: L, title: 'Long', memoryKiB: null });
    await expect(chipOf(panel, t)).toBeVisible(); // a suspended chip, as a tab the cap unloaded shows
    const loads = s.server.hits('/long.html');

    // shown again: loaded at once, at the offset it was left at, with its history
    value(await invoke(s.page, 'browser.tabs.select', { appSessionId: id, tabId: t }));
    await expect.poll(async () => (await tabState(s, t)).tab?.suspended).toBe(false);
    const again = await pageAt(s, L);
    await expect(again.locator('#heading')).toHaveText('Long');
    expect(s.server.hits('/long.html')).toBe(loads + 1);
    await expectOnPane(s, t, paneIn(panel), 'panel');
    await expect.poll(() => again.evaluate(() => window.scrollY), { message: 'the offset it was left at' }).toBe(1500);
    await expect.poll(async () => (await tabState(s, t)).tab?.canGoBack).toBe(true);
    expect(value(await invoke(s.page, 'browser.tabs.navigate', { tabId: t, to: 'back' })).accepted).toBe(true);
    await expect((await pageAt(s, A)).locator('#heading')).toHaveText('Page A');
    await expect.poll(async () => (await tabState(s, t)).tab?.url).toBe(A);
  }, { env: UNSEEN_ENV });
});

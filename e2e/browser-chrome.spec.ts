// cua board #90's `browser-chrome` group (the in-app browser's Chrome-like top chrome; its spec's Acceptance), against the
// synthetic Chrome user data directory (test/support/chrome-profile.ts; Default has a `Bookmarks` file: A, B, a
// bookmarklet, folder F with F1, F2 and folder G with G1, N01 to N40, and O1 under Other bookmarks), never the owner's
// Chrome or Keychain, in the product app over the replay (no engine). Two scenes, each the whole path of one surface:
//
// (2, 3, 5) the bookmarks bar under the address row of an imported profile's tab: the chips that fit then », the » menu
// the hidden chips then Other bookmarks; a chip's click in the tab and the address field showing it, ⌘-click in a new
// unselected tab, folder F's native menu (F1, F2, G › G1, Open all (2)), choosing F1, Open all, a narrower window's »
// listing exactly the hidden chips; "Open all" above 20 asking first; an edited file synced showing at once. Native menus
// go through main's seam (support/native-menu.ts).
//
// (9) the extensions action bar in a main tab: the probe extension's popup under its icon, whose page reaches the service
// worker and is not answered the page tab by `chrome.tabs.query`, a second click and the window's cover closing it, the
// browser preload doing nothing in extension pages, the action's native menu's Options opening `options.html` as an
// internal tab titled "MAWS probe extension · Options" with a read-only address field, and that tab left for a page.
//
// The import of bookmarks is e2e/browser-import.spec.ts's and service.test.ts's; the mirror sync.test.ts's; ⌘⇧B keys.test.ts's
// and BookmarksBar.test.tsx's; the profile popover ProfilePopover.test.tsx's; the cover's still view.test.ts's and
// e2e/browser.spec.ts's; the popup and the menus under the window's zoom popup.test.ts's and menu.test.ts's; the fold and
// the inert action ActionBar.test.tsx's; what a removal closes remove.test.ts's and pages.test.ts's.
// Runs under `pnpm e2e:browser-chrome` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); each launch
// passes MAWS_HARNESS=0, so the window is the product app.
import { mainTabById, mainTabs as chromeTabs } from './support/shell';
import { addressed } from './support/address';
import { rmSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
import { profilePartition } from '@shared/browser/tab';
import { writeChromeBookmarks, type ChromeUserData } from '../test/support/chrome-profile';
import type { AppSessionId } from '@shared/graph/ids';
import { startBrowserServer, type BrowserServer } from './support/browser-server';
import { closeSettings, closeSheet, expectNothingLogged, importScratch, importThrough, launchImportScene, settingsFile, type ImportScene, type ImportSeams } from './support/browser-import-scene';
import { address, addressOf, browserIn, chipOf, openBrowser, overflow, pageAt, paneIn, preloadRunsAt, resizeWindow, tabAt, tabsOf, viewOf } from './support/browser-scene';
import { invoke, value } from './support/c7-replay';
import { closeScene, show, type Scratch } from './support/maws-tools';
import { menuAfter, menuIds, menuShape, openAllAsked, pickMenu } from './support/native-menu';

test.describe.configure({ timeout: 240_000 });

const DEFAULT = profilePartition('Default');
const N = Array.from({ length: 40 }, (_, k) => `N${String(k + 1).padStart(2, '0')}`);

// ---- (2, 3, 5) the bar ---------------------------------------------------------------------------------------------------

// The import scene launched with "Open all"'s answer set (main reads it at start).
async function launchBarScene(scratch: Scratch, server: BrowserServer, chrome: ChromeUserData, seams: ImportSeams): Promise<ImportScene> {
  const before = process.env.MAWS_E2E_OPEN_ALL_ANSWER;
  process.env.MAWS_E2E_OPEN_ALL_ANSWER = 'cancel';
  try {
    return await launchImportScene(scratch, server, chrome, seams);
  } finally {
    if (before === undefined) delete process.env.MAWS_E2E_OPEN_ALL_ANSWER;
    else process.env.MAWS_E2E_OPEN_ALL_ANSWER = before;
  }
}

// The session shown and its Browser tool in the panel. UX wave U7b: Settings is a dialog over the window, and a click on
// the dimmed window closes it and goes nowhere, so a Settings left open by `importThrough` is closed before the row is clicked.
async function browserPanel(s: ImportScene, id: AppSessionId): Promise<Locator> {
  await closeSettings(s);
  await show(s, id);
  return openBrowser(s);
}

const barIn = (view: Locator) => view.locator('[data-bookmarks-bar]');
const chipNamed = (view: Locator, name: string) => barIn(view).locator('[data-bookmark], [data-bookmark-folder]').filter({ hasText: new RegExp(`^${name}$`) });
const moreIn = (view: Locator) => barIn(view).locator('[data-bookmarks-more]');
// The bar's chips as the person sees them (the ones that fit) and the ones handed to the », by name and by menu id.
async function chipsOf(view: Locator): Promise<{ shown: string[]; hidden: string[]; hiddenIds: string[] }> {
  return barIn(view).evaluate((bar) => {
    const chips = Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-bookmark], [data-bookmark-folder]'));
    const id = (chip: HTMLElement) => (chip.dataset.bookmark !== undefined ? `bookmark:${chip.dataset.bookmark}` : `folder:${chip.dataset.bookmarkFolder}`);
    return {
      shown: chips.filter((chip) => !chip.inert).map((chip) => chip.textContent ?? ''),
      hidden: chips.filter((chip) => chip.inert).map((chip) => chip.textContent ?? ''),
      hiddenIds: chips.filter((chip) => chip.inert).map(id),
    };
  });
}

test('2, 3, 5: the bar in an imported profile\'s tab: chips and », a chip in the tab or a new one, native folder and » menus, Open all and its question, a narrower window, an edited file synced at once', async () => {
  const server = await startBrowserServer();
  const { scratch, chrome } = importScratch(['cua #90: the bar'], { bookmarksOrigin: server.origin });
  const bookmarks = chrome.profiles.Default.bookmarks!;
  const urls = bookmarks.urls;
  try {
    const s = await launchBarScene(scratch, server, chrome, { keychain: `file:${chrome.passwordFile}` });
    const [id] = s.ids as [AppSessionId];
    const app = s.maws.app;
    try {
      await importThrough(s, { history: false, cookies: false, extensions: false });
      await closeSheet(s);
      await expect.poll(() => settingsFile(s.maws.userData).browser.profile).toBe('Default');

      // (2) a tab of the imported profile, in the panel, then in a main tab: the bar under the address row
      const panel = await browserPanel(s, id);
      await address(panel, server.url('/a.html'));
      const tabId = await tabAt(s, id, server.url('/a.html'));
      await expect(barIn(panel)).toBeVisible();
      await overflow(s, panel, 'Open in tab');
      const main = browserIn(s, 'main');
      await expect(barIn(main)).toBeVisible();
      const bar = await barIn(main).boundingBox();
      const nav = await addressOf(main).boundingBox();
      expect(bar!.y).toBeGreaterThan(nav!.y);
      expect(bar!.height).toBe(28);
      let chips = await chipsOf(main);
      expect(chips.shown.slice(0, 4)).toEqual(['A', 'B', 'F', 'N01']);
      expect(chips.hidden.length).toBeGreaterThan(0); // forty N chips never fit
      expect([...chips.shown, ...chips.hidden]).toEqual(['A', 'B', 'F', ...N]);
      await expect(moreIn(main)).toBeVisible();
      const overflowMenu = await menuAfter(app, () => moreIn(main).click());
      expect(menuIds(overflowMenu)).toEqual([...chips.hiddenIds, '—', 'root:other']);
      expect(menuShape(overflowMenu).at(-1)).toEqual(['Other bookmarks', ['O1', '—', 'Open all (1)']]);

      // (3) A in the tab, the address field showing it; ⌘-click B: a new tab, not selected
      await chipNamed(main, 'A').click();
      await expect.poll(async () => (await tabsOf(s, id)).tabs.find((tab) => tab.tabId === tabId)?.url).toBe(urls.A);
      await expect(main.locator('[data-address-display]')).toContainText('/bookmark/A/');
      const count = (await tabsOf(s, id)).tabs.length;
      await chipNamed(main, 'B').click({ modifiers: ['Meta'] });
      await expect.poll(async () => (await tabsOf(s, id)).tabs.map((tab) => tab.url)).toContain(urls.B);
      expect((await tabsOf(s, id)).tabs).toHaveLength(count + 1);
      expect((await tabsOf(s, id)).selected).toBe(tabId);

      // folder F: F1, F2, G › G1, a separator, Open all (2); F1 loads in the tab
      const folder = await menuAfter(app, () => chipNamed(main, 'F').click());
      expect(menuShape(folder)).toEqual(['F1', 'F2', ['G', ['G1', '—', 'Open all (1)']], '—', 'Open all (2)']);
      const f1 = folder.find((node) => 'label' in node && node.label === 'F1') as { id: string };
      await pickMenu(app, [f1.id]);
      await expect.poll(async () => (await tabsOf(s, id)).tabs.find((tab) => tab.tabId === tabId)?.url).toBe(urls.F1);
      // Open all: two new unselected tabs, F1 and F2, in order
      await menuAfter(app, () => chipNamed(main, 'F').click());
      await pickMenu(app, ['open-all']);
      await expect.poll(async () => (await tabsOf(s, id)).tabs.length).toBe(count + 3);
      expect((await tabsOf(s, id)).tabs.slice(-2).map((tab) => tab.url)).toEqual([urls.F1, urls.F2]);
      expect((await tabsOf(s, id)).selected).toBe(tabId);

      // a narrower window hides more chips; » lists exactly the hidden ones, then Other bookmarks
      const before = chips.hidden.length;
      await resizeWindow(s, paneIn(main), -300, 0);
      await expect.poll(async () => (await chipsOf(main)).hidden.length).toBeGreaterThan(before);
      chips = await chipsOf(main);
      expect(menuIds(await menuAfter(app, () => moreIn(main).click()))).toEqual([...chips.hiddenIds, '—', 'root:other']);
      await resizeWindow(s, paneIn(main), 300, 0);

      // (5, the visible half) Chrome renames A and adds a large folder: a sync shows it now, without a relaunch
      const many = Array.from({ length: 21 }, (_, k) => ({ name: `M${k + 1}`, url: server.url(`/many/${k + 1}`) }));
      writeChromeBookmarks(bookmarks.file, { ...bookmarks.roots, bar: [{ name: 'A2', url: server.url('/a2') }, bookmarks.roots.bar[1]!, { name: 'Many', children: many }, ...bookmarks.roots.bar.slice(2)] });
      expect(value(await invoke(s.page, 'browser.bookmarks.sync', { profileDir: 'Default' }))).toMatchObject({ count: 46 + 21 });
      await expect(chipNamed(main, 'A2')).toBeVisible();
      await expect(chipNamed(main, 'A')).toHaveCount(0);
      // Open all (21) asks first; the e2e's answer is Cancel: no tab opens
      const manyMenu = await menuAfter(app, () => chipNamed(main, 'Many').click());
      expect(menuShape(manyMenu).at(-1)).toBe('Open all (21)');
      await pickMenu(app, ['open-all']);
      await expect.poll(() => openAllAsked(app)).toEqual([21]);
      expect((await tabsOf(s, id)).tabs).toHaveLength(count + 3);
      await expectNothingLogged(s);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// ---- (9) the extensions action bar -----------------------------------------------------------------------------

interface PopupSeam {
  __maws_browser: { extensions: { popup(): { windowId: number; tabId: string; extensionId: string; url: string; bounds: { x: number; y: number; width: number; height: number }; visible: boolean } | null } };
}
const popupOf = (s: ImportScene) => s.maws.app.evaluate(() => (globalThis as unknown as PopupSeam).__maws_browser.extensions.popup());
const actionIn = (view: Locator, extensionId: string) => view.locator(`[data-extension-action="${extensionId}"]`);
type PopupResult = { ping: { value?: { echo?: unknown; swSawMessage?: boolean } }; tabsActive: { value?: { url: string }[] }; tabsAll: { value?: { url: string }[] } };

test('9: the extensions action bar: the probe\'s icon right of the address field, its popup under it reaching its background, Options as a tab of its own that a page replaces', async () => {
  const server = await startBrowserServer();
  const { scratch, chrome } = importScratch(['cua #90: the action bar'], { bookmarksOrigin: server.origin });
  const probeId = chrome.extensions.probe.id;
  const popupUrl = `chrome-extension://${probeId}/popup.html`;
  const optionsUrl = `chrome-extension://${probeId}/options.html`;
  const OPTIONS_TITLE = 'MAWS probe extension · Options';
  try {
    const s = await launchBarScene(scratch, server, chrome, { keychain: `file:${chrome.passwordFile}` });
    const [id] = s.ids as [AppSessionId];
    try {
      await importThrough(s, { history: false, cookies: false, bookmarks: false });
      await closeSheet(s);
      await expect.poll(() => settingsFile(s.maws.userData).browser.profile).toBe('Default');
      const panel = await browserPanel(s, id);
      await address(panel, server.url('/a.html'));
      const pageTab = await tabAt(s, id, server.url('/a.html'));
      // the panel narrowed, so the main tab beside it has the room to show the icons inline (the Browser opens at 60 %)
      const resizer = s.page.getByRole('separator', { name: 'Resize right panel' });
      const panelChrome = panel.locator('[data-browser-chrome]');
      const before = (await panelChrome.boundingBox())!;
      const handle = (await resizer.boundingBox())!;
      await s.page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await s.page.mouse.down();
      await s.page.mouse.move(handle.x + handle.width / 2 + before.width - 379, handle.y + handle.height / 2);
      await s.page.mouse.up();
      await expect.poll(async () => Math.round((await panelChrome.boundingBox())!.width)).toBe(379);

      // a main tab: the icons inline, right of the address field and before the pill
      await overflow(s, panel, 'Open in tab');
      const main = browserIn(s, 'main');
      const probe = actionIn(main, probeId);
      await expect(probe).toBeVisible();
      const [field, icon, pill] = await Promise.all([main.locator('[data-address-box]').boundingBox(), probe.boundingBox(), main.locator('[data-browser-partition]').boundingBox()]);
      expect(icon!.x).toBeGreaterThanOrEqual(field!.x + field!.width);
      expect(icon!.x + icon!.width).toBeLessThanOrEqual(pill!.x);

      // the popup, the button pressed meanwhile: under the icon, its right edge on the icon's. Its size is not observed
      // here: Playwright's attachment to every page keeps Chromium from reporting a preferred size (measured on a bare Electron app under `_electron.launch`:
      // no `preferred-size-changed`; the same app without Playwright reports it), so the popup stays at Chrome's 25 px
      // minimum in this run; the resize on every report is the unit tests' and S1's (spikes/extension-popup)
      await probe.click();
      // the view's URL is read once its load committed: under load the seam can answer before it does
      await expect.poll(async () => (await popupOf(s))?.url).toBe(popupUrl);
      const popup = (await popupOf(s))!;
      expect(popup).toMatchObject({ tabId: pageTab, extensionId: probeId, url: popupUrl });
      expect(popup.bounds.y).toBe(Math.round(icon!.y + icon!.height));
      expect(popup.bounds.x + popup.bounds.width).toBe(Math.round(icon!.x + icon!.width));
      expect(popup.visible).toBe(true);
      await expect(probe).toHaveAttribute('aria-pressed', 'true');
      // its page reached the service worker, and the page tab is not what tabs.query answers it (S1)
      const popupPage = await pageAt(s, popupUrl);
      await expect.poll(() => popupPage.evaluate(() => (window as unknown as { __popupResult?: unknown }).__popupResult !== undefined)).toBe(true);
      const result = (await popupPage.evaluate(() => (window as unknown as { __popupResult: unknown }).__popupResult)) as PopupResult;
      expect(result.ping.value).toMatchObject({ echo: { ping: 1 }, swSawMessage: true });
      expect((result.tabsActive.value ?? []).map((tab) => tab.url)).not.toContain(server.url('/a.html'));
      // the browser preload does nothing in an extension's page
      expect((await preloadRunsAt(s, popupUrl)).map((runs) => runs.main)).toEqual([0]);
      // a second click on the action closes it
      await probe.click();
      await expect.poll(() => popupOf(s)).toBeNull();
      await expect(probe).toHaveAttribute('aria-pressed', 'false');
      // the window's cover closes it: a layer freezes the page, and no live popup floats over the layer
      await probe.click();
      await expect.poll(async () => (await popupOf(s))?.extensionId).toBe(probeId);
      value(await invoke(s.page, 'browser.view.cover', { covered: true }));
      await expect.poll(() => popupOf(s)).toBeNull();
      value(await invoke(s.page, 'browser.view.cover', { covered: false }));

      // the action's context menu: Options opens the options page as a tab, the main tab moving to it
      const context = await menuAfter(s.maws.app, () => probe.click({ button: 'right' }));
      expect(menuIds(context)).toEqual(['name', '—', `options:${probeId}`, 'manage']);
      await pickMenu(s.maws.app, [`options:${probeId}`]);
      await expect.poll(async () => (await tabsOf(s, id)).tabs.length).toBe(2);
      const opened = (await tabsOf(s, id)).tabs.find((tab) => tab.tabId !== pageTab)!;
      const optionsTab = opened.tabId;
      expect(opened).toMatchObject({ partition: DEFAULT, url: optionsUrl, title: OPTIONS_TITLE, internal: { kind: 'extension', extensionId: probeId, title: OPTIONS_TITLE } });
      expect((await tabsOf(s, id)).selected).toBe(optionsTab);
      await expect(chipOf(main, optionsTab).locator('[aria-selected]')).toHaveAttribute('aria-selected', 'true');
      const optionsField = main.locator('[data-address-internal] input');
      await expect(optionsField).toHaveValue(OPTIONS_TITLE);
      await expect(optionsField).toHaveJSProperty('readOnly', true);
      const optionsPage = await pageAt(s, optionsUrl);
      await expect.poll(() => optionsPage.evaluate(() => document.title)).toBe('MAWS probe options');
      expect(await optionsPage.evaluate(() => (window as unknown as { __optionsResult: unknown }).__optionsResult)).toEqual({ name: 'MAWS probe extension', href: optionsUrl });
      expect((await preloadRunsAt(s, optionsUrl)).map((runs) => runs.main)).toEqual([0]);

      // leaving the options tab (the person's navigation, as a bookmark chip's): it closes, and the page opens as a new
      // ordinary tab that the options tab's main tab shows in place (one main tab where there was one), with no Back
      // into the options page
      const mainTabs = () => chromeTabs(s.page).locator('[role="tab"][data-tab-id^="browser:"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id')));
      const session = await addressed(s.page, id); // a browser main tab's id names its session's address
      expect(await mainTabs()).toEqual([`browser:${session}:${pageTab}`, `browser:${session}:${optionsTab}`]);
      value(await invoke(s.page, 'browser.tabs.navigate', { tabId: optionsTab, to: { url: server.url('/b.html'), typed: false } }));
      await expect.poll(async () => (await tabsOf(s, id)).tabs.some((tab) => tab.tabId === optionsTab)).toBe(false);
      const left = (await tabsOf(s, id)).tabs.find((tab) => tab.tabId !== pageTab)!;
      expect(left).toMatchObject({ url: server.url('/b.html'), internal: null, partition: DEFAULT });
      await expect.poll(mainTabs).toEqual([`browser:${session}:${pageTab}`, `browser:${session}:${left.tabId}`]);
      await expect(mainTabById(s.page, `browser:${session}:${left.tabId}`)).toHaveAttribute('aria-selected', 'true');
      expect((await tabsOf(s, id)).selected).toBe(left.tabId);
      await expect(chipOf(main, left.tabId).locator('[aria-selected]')).toHaveAttribute('aria-selected', 'true');
      await expect.poll(async () => (await viewOf(s, left.tabId))?.visible).toBe(true);
      expect(value(await invoke(s.page, 'browser.tabs.navigate', { tabId: left.tabId, to: 'back' })).accepted).toBe(false);
      await expectNothingLogged(s);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// E4b's `browser-import` group (docs/doperpowers/plans/2026-10-06-e4b-profile-import.md, Acceptance G1): the Chrome
// profile import on the real Electron against the synthetic Chrome user data directory (test/support/chrome-profile.ts),
// never the owner's Chrome or Keychain (the Keychain is the MAWS_E2E_KEYCHAIN seam), in the product app over the replay
// (no engine), with a loopback server that echoes the cookies a page sends (support/browser-server.ts `/echo-cookies`).
//
// (1) the full import: the picker, the consent, the run's phases, the report, the profile made active, the cookies sent
// by a Browser tab of the partition, the extension's content script in its pages and not in MAWS's, the history in the
// suggestions; a relaunch keeps all of it, reads the active profile's edited `Bookmarks` again and sweeps a staging copy a
// crash left, and a profile that is not the active one holds its first page until its extensions are loaded; nothing logs
// a value; (4) removal with a tab open. A wrong password, the Keychain denied and a cancelled run are service.test.ts's and
// cookies-import.test.ts's, the sheet's states ImportSheet.test.tsx's, the toggles extensions-loader.test.ts's and what else
// the boot's sweep removes sweep.test.ts's.
// Runs under `pnpm e2e:browser-import` (a harness build, MAWS_HARNESS=1 for playwright.config.ts's list); each launch
// passes MAWS_HARNESS=0, so the window is the product app.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { profilePartition } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { writeChromeBookmarks } from '../test/support/chrome-profile';
import { address, chipsIn, openBrowser, pageAt } from './support/browser-scene';
import { startBrowserServer } from './support/browser-server';
import {
  closeSettings, closeSheet, echoedCookies, expectContentScript, expectNothingLogged, importScratch, importThrough, launchImportScene, openImportSheet, openSettingsBrowser, phasesHeard,
  profilesFile, recordIn, recordOf, recordPhases, report, settingsFile, sheetOf, stagingLeft, suggest, type ImportScene,
} from './support/browser-import-scene';
import { invoke, value } from './support/c7-replay';
import { closeScene, show } from './support/maws-tools';

test.describe.configure({ timeout: 240_000 });

const DEFAULT = profilePartition('Default');
const WORK = profilePartition('Profile 1');
// cua #90: the fixture's Default has a Bookmarks file (46 kept, a bookmarklet skipped), checked by default. The word cut
// (P388): the summary ends at the skipped count, each reason a line under it.
const REPORT_DONE = '4 cookies, 4 history entries, 46 bookmarks, 3 extensions · 4 skipped';
// The word cut (P388): each skip reason with its count, a line under the summary (a fold's summary where main named
// sites, a plain line where it named none), in the report's order; the summary above holds their total.
const HISTORY_SKIPS = ['History · Hidden pages (1)', "History · Pages MAWS's browser can't open (1)"];
async function expectSkipLines(report: Locator, lines: string[]): Promise<void> {
  const drawn = report.locator(':scope p:not([data-import-summary]):not([data-import-keychain]), :scope details > summary').filter({ hasText: / · .+ \(\d+\)$/ });
  await expect(drawn).toHaveText(lines);
}
const FAILS_STATUS = 'Loaded · background failed: chrome.contextMenus.onClicked is not available in MAWS';

const pill = (view: Locator) => view.locator('[data-browser-partition] [data-browser-partition-name]'); // cua #90: the name, beside the avatar

// The session shown and its Browser tool in the panel (the tool comes back after a relaunch, or is added afresh).
// UX wave U7b: Settings is a dialog over the window, and a click on the dimmed window closes it and goes nowhere, so a
// Settings left open by `importThrough`, `openImportSheet` or `openSettingsBrowser` is closed before the row is clicked.
async function browserPanel(s: ImportScene, id: AppSessionId): Promise<Locator> {
  await closeSettings(s);
  await show(s, id);
  return openBrowser(s);
}

// A new tab in the panel (in the active profile's partition) loading `url`; its page.
async function newTabAt(s: ImportScene, panel: Locator, url: string) {
  if ((await chipsIn(panel).count()) > 0) await panel.getByRole('button', { name: 'New tab', exact: true }).click();
  await address(panel, url);
  return pageAt(s, url);
}

const titlesOf = (s: ImportScene, profileDir: 'Default' | 'Profile 1') =>
  s.chrome.profiles[profileDir].history.entries.filter((entry) => entry.expected === 'imported').map((entry) => entry.title).sort();
const cookieValue = (s: ImportScene, name: string) => s.chrome.profiles.Default.cookies.entries.find((cookie) => cookie.name === name)!.value;

// ---- (1) the full import --------------------------------------------------------------------------------------------

test('the full import: picker, consent, phases, report, active profile, cookies, content script, history; a relaunch keeps it, reads an edited Bookmarks again, sweeps what a crash left staged and holds a non-active profile’s first page for its extensions; nothing logs a value', async () => {
  const { scratch, chrome } = importScratch(['E4b: import']);
  const server = await startBrowserServer();
  const keychain = `file:${chrome.passwordFile}`;
  const { probe, fails, wallet, disabled, workProbe } = chrome.extensions;
  try {
    const s = await launchImportScene(scratch, server, chrome, { keychain });
    const [id] = s.ids as [AppSessionId];
    try {
      await recordPhases(s);
      const sheet = await openImportSheet(s);
      // the picker: both profiles by Chrome's names, the owner's account muted, the last used preselected
      const person = sheet.locator('[data-chrome-profile="Default"]');
      await expect(person).toContainText('Person 1');
      await expect(person).toContainText('Probe Owner');
      await expect(person.getByRole('radio')).toBeChecked();
      await expect(sheet.locator('[data-chrome-profile="Profile 1"]')).toContainText('Work');
      await expect(sheet.locator('[data-chrome-profile]')).toHaveCount(2);
      await sheet.getByRole('button', { name: 'Continue' }).click();

      // the consent: counts from the staged copies, no Saved passwords row (the word cut, T511), the agents line, four extensions
      await expect(sheet).toHaveAttribute('data-browser-import', 'consent');
      await expect(s.page.getByRole('dialog', { name: 'What to import from Person 1' })).toBeVisible();
      await expect(sheet.locator('[data-category="history"]')).toContainText('6 pages');
      await expect(sheet.locator('[data-category="cookies"]')).toContainText('5 cookies (1 partitioned)');
      await expect(sheet.locator('[data-cookies-agents]')).toContainText('signed in as Person 1');
      await expect(sheet.getByRole('checkbox', { name: /^Saved passwords/ })).toHaveCount(0);
      await expect(sheet.locator('[data-extension-id]')).toHaveCount(4);
      await expect(sheet.locator(`[data-extension-id="${wallet.id}"]`)).toContainText('Wallet · off until you turn it on');
      await expect(sheet.getByRole('checkbox', { name: 'Import Disabled in Chrome' })).not.toBeChecked();
      await expect(sheet.locator(`[data-extension-id="${disabled.id}"]`)).toContainText('Disabled in Chrome');
      for (const extension of [probe, fails, wallet]) await expect(sheet.getByRole('checkbox', { name: `Import ${extension.name}` })).toBeChecked();
      const importButton = sheet.getByRole('button', { name: 'Import', exact: true });
      await expect(importButton).toBeDisabled(); // the unverified-files acknowledgement first
      await sheet.getByRole('checkbox', { name: /^MAWS can't verify these extensions/ }).check();
      await expect(importButton).toBeEnabled();
      await importButton.click();

      // the run: the sheet shows it, and main reports its phases in order
      await expect(sheet).toHaveAttribute('data-browser-import', 'running');
      const done = await report(s);
      expect(await phasesHeard(s)).toEqual(['copying', 'history', 'keychain', 'cookies', 'verifying', 'bookmarks', 'extensions', 'cleaning']);

      // the report
      await expect(s.page.getByRole('dialog', { name: 'Imported from Person 1' })).toBeVisible();
      await expect(done.locator('[data-import-summary]')).toHaveText(REPORT_DONE);
      await expectSkipLines(done, ['Cookies · Rejected by Chromium (SameSite=None without Secure) (1)', ...HISTORY_SKIPS, 'Bookmarks · Not imported (1)']);
      // the word cut (T527): every partitioned cookie was confirmed, so no partitioned line
      await expect(done).not.toContainText('confirmed in the partition');
      await expect(done.locator(`[data-extension-id="${probe.id}"] [data-extension-status]`)).toHaveText('Loaded · background running');
      await expect(done.locator(`[data-extension-id="${fails.id}"] [data-extension-status]`)).toHaveText(FAILS_STATUS);
      await expect(done.locator(`[data-extension-id="${wallet.id}"] [data-extension-status]`)).toHaveText('Off (wallet)');
      await expect(done).toContainText('New tabs browse as Person 1');
      await expect.poll(() => settingsFile(s.maws.userData).browser.profile).toBe('Default');
      const file = profilesFile(s.maws.userData)!;
      expect(file.profiles.map((record) => record.profileDir)).toEqual(['Default']);
      expect(file.profiles[0]!.report).toMatchObject({ outcome: 'done', cookies: { imported: 3, partitioned: { imported: 1, verified: 1 }, keychain: 'allowed' }, history: { imported: 4 } });
      expect(stagingLeft(s.maws.userData)).toEqual([]);
      const record = await recordOf(s, 'Default');
      expect(Object.fromEntries(record!.extensions.map((e) => [e.id, [e.status, e.background, e.backgroundError]]))).toEqual({
        [probe.id]: ['loaded', 'running', null],
        [fails.id]: ['loaded', 'failed', 'chrome.contextMenus.onClicked is not available in MAWS'],
        [wallet.id]: ['off', 'none', null],
      });
      await closeSheet(s);

      // a Browser tab: the pill names the profile, the partition sends the imported cookies, the content script runs
      const panel = await browserPanel(s, id);
      const echo = await newTabAt(s, panel, s.server.url('/echo-cookies?first'));
      await expect(pill(panel)).toHaveText('Person 1');
      expect(await echoedCookies(echo)).toEqual({ probe_session: cookieValue(s, 'probe_session'), probe_pref: cookieValue(s, 'probe_pref') });
      expect(await echo.evaluate(() => document.cookie)).toBe(`probe_pref=${cookieValue(s, 'probe_pref')}`);
      await expectContentScript(echo);
      expect(await s.page.evaluate(() => document.documentElement.dataset.probeContentScript ?? null)).toBeNull();
      expect((await suggest(s, DEFAULT, 'e4b-sentinel-title')).map((row) => row.title).sort()).toEqual(titlesOf(s, 'Default'));

      // the second profile imported too (it becomes the active one), then Default made active again, so the relaunch
      // boots Default's partition and leaves Work's to its first tab
      await importThrough(s, { profileDir: 'Profile 1' });
      await expect(sheetOf(s).locator('[data-import-summary]')).toHaveText('1 cookie, 2 history entries, 1 extension');
      await closeSheet(s);
      await expect.poll(() => settingsFile(s.maws.userData).browser.profile).toBe('Profile 1');
      value(await invoke(s.page, 'settings.set', { browser: { profile: 'Default' } }));
      expect(profilesFile(s.maws.userData)!.profiles.map((r) => r.profileDir)).toEqual(['Default', 'Profile 1']);
      await expectNothingLogged(s);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);

    // while MAWS is closed: a staging copy as a crash mid-import leaves one, and Chrome renames a bookmark of Default's
    const staged = join(scratch.userData, 'browser', 'import', 'left-by-a-crash');
    mkdirSync(staged, { recursive: true });
    writeFileSync(join(staged, 'Cookies'), 'a staged copy');
    const { file: bookmarksFile, roots } = chrome.profiles.Default.bookmarks!;
    writeChromeBookmarks(bookmarksFile, { ...roots, bar: [{ name: 'A2', url: server.url('/a2') }, ...roots.bar.slice(1)] });

    // the relaunch: the records, the live storage directories (Chromium's lower-cased, escaped names), the cookies, the
    // history and the extensions loaded again
    const again = await launchImportScene(scratch, server, chrome, { keychain }, s.ids);
    try {
      const listed = value(await invoke(again.page, 'browser.import.list', undefined));
      expect(listed.profiles.map((r) => r.profileDir)).toEqual(['Default', 'Profile 1']);
      expect(listed.fileBroken).toBe(false);
      // app.ts's boot sweep, and the mirror hooked in before the boot prepares the active profile's partition (import/index.ts)
      expect(stagingLeft(again.maws.userData), 'the staging copy swept at boot').toEqual([]);
      await expect.poll(async () => value(await invoke(again.page, 'browser.bookmarks.tree', { partition: DEFAULT })).tree.bar.children[0]?.name, { message: 'the edited Bookmarks read again at boot' }).toBe('A2');
      for (const name of ['maws-chrome-default', 'maws-chrome-profile%201']) expect(existsSync(join(again.maws.userData, 'Partitions', name)), name).toBe(true);
      const panel = await browserPanel(again, id);
      const echo = await newTabAt(again, panel, again.server.url('/echo-cookies?relaunched'));
      await expect(pill(panel)).toHaveText('Person 1');
      // probe_pref was a Chrome session cookie, so it ended with the app (Decision Log 10); probe_session persists
      expect(await echoedCookies(echo)).toEqual({ probe_session: cookieValue(again, 'probe_session') });
      await expectContentScript(echo);
      expect((await suggest(again, DEFAULT, 'e4b-sentinel-title')).map((row) => row.title).sort()).toEqual(titlesOf(again, 'Default'));

      // Work is not the active profile, so its partition opens with this tab: the first page waits for its extensions
      value(await invoke(again.page, 'settings.set', { browser: { profile: 'Profile 1' } }));
      const work = await newTabAt(again, panel, again.server.url('/echo-cookies?work'));
      await expect(pill(panel)).toHaveText('Work');
      expect(Object.keys(await echoedCookies(work))).toEqual(['work_session']);
      await expectContentScript(work);
      await expect.poll(async () => (await recordOf(again, 'Profile 1'))?.extensions.map((e) => [e.id, e.status, e.background])).toEqual([[workProbe.id, 'loaded', 'running']]);
      expect((await suggest(again, WORK, 'e4b-sentinel-title')).map((row) => row.title).sort()).toEqual(titlesOf(again, 'Profile 1'));
      await expectNothingLogged(again);
    } catch (error) {
      await again.maws.cleanup();
      throw error;
    }
    await closeScene(again);
  } finally {
    await server.close();
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// ---- (4) removal -----------------------------------------------------------------------------------------------------

test('Remove closes the profile’s tab and drops its storage, history, extensions and record; new tabs browse as Default', async () => {
  const { scratch, chrome } = importScratch(['E4b: removal']);
  const server = await startBrowserServer();
  try {
    const s = await launchImportScene(scratch, server, chrome, { keychain: `file:${chrome.passwordFile}` });
    const [id] = s.ids as [AppSessionId];
    try {
      await importThrough(s);
      await closeSheet(s);
      let panel = await browserPanel(s, id);
      await newTabAt(s, panel, s.server.url('/echo-cookies'));
      await expect(pill(panel)).toHaveText('Person 1');

      const region = await openSettingsBrowser(s);
      const record = recordIn(region, 'Default');
      // the word cut (G73): the profile's actions are one menu, named by the profile
      await record.getByRole('button', { name: 'Actions for Person 1', exact: true }).click();
      await s.page.getByRole('menu').getByRole('menuitem', { name: 'Remove imported profile', exact: true }).click();
      const confirm = s.page.locator('[data-browser-import-remove="Default"]');
      await expect(confirm).toContainText('1 open tab');
      const remove = confirm.getByRole('button', { name: 'Remove', exact: true });
      await expect(remove).toBeDisabled();
      await confirm.getByRole('checkbox', { name: 'Remove everything MAWS imported from Person 1' }).check();
      await remove.click();
      await expect(confirm).toHaveCount(0);
      await expect(record).toHaveCount(0);
      expect(profilesFile(s.maws.userData)).toEqual({ version: 2, profiles: [] }); // cua #90: profiles.json version 2
      await expect.poll(() => settingsFile(s.maws.userData).browser.profile).toBeNull();
      expect(await suggest(s, DEFAULT, '')).toEqual([]);
      expect(existsSync(join(s.maws.userData, 'browser', 'maws-chrome-Default'))).toBe(false);
      expect(existsSync(join(s.maws.userData, 'Partitions', 'maws-chrome-default')), 'the emptied shell stays until the next boot').toBe(true);
      expect(value(await invoke(s.page, 'browser.tabs.list', {})).tabs.filter((tab) => tab.partition === DEFAULT)).toEqual([]);

      panel = await browserPanel(s, id);
      await expect(chipsIn(panel)).toHaveCount(0);
      await newTabAt(s, panel, s.server.url('/echo-cookies?after-removal'));
      await expect(pill(panel)).toHaveText('Default');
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

// E4b Task 3.1: the import sheet (Design §3, §10; Decision Log 21, 28; P-17, P-23): the picker's preselection and the
// chosen-folder route, the consent's rule (a category, the acknowledgement only with extensions), the reports of runs that
// left something out, and the lifecycle per state (pick and consent discard on close, running ignores it, a remounted
// sheet shows the run). The full import is e2e/browser-import.spec.ts's.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { CANCELLED_REPORT, NO_SKIPS, WRONG_KEY_REPORT } from '../../../../../../test/support/import-reports';
import { useSettings } from '../../../stores/settings';
import { DONE, FAILS_ID, IMPORT_ID, importBridge, INSPECTION, INSPECTION_ID, PROFILES_ANSWER, RECORD, WALLET_ID, type ImportBridge } from '../../../test-support/browser-import';
import { ImportSheet } from './ImportSheet';
import { browserImport, connectBrowserImport, resetBrowserImport, showReport } from './store';
import { formatDate } from '@shared/app/date-format';

let b: ImportBridge;
let disconnect = () => {};
const calls = (name: string) => b.calls.filter((c) => c.name === name).map((c) => c.input);
const sheet = () => screen.getByRole('dialog');
const button = (name: string | RegExp) => within(sheet()).getByRole('button', { name }) as HTMLButtonElement;
const box = (name: string | RegExp) => within(sheet()).getByRole('checkbox', { name }) as HTMLInputElement;

function renderSheet(answers: ImportBridge['answers'] = {}) {
  Object.assign(b.answers, answers);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect = connectBrowserImport(undefined, queries);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queries}>
      <ImportSheet onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

async function toConsent() {
  const rendered = renderSheet();
  await within(sheet()).findByRole('radio', { name: /Person 1/ }); // Local State answered
  fireEvent.click(button('Continue'));
  await within(sheet()).findByText(/6 pages/);
  return rendered;
}

beforeEach(() => {
  b = importBridge();
  window.maws = b.bridge;
});
afterEach(() => {
  cleanup();
  disconnect();
  resetBrowserImport();
  useSettings.setState({ state: null });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('pick', () => {
  it('an imported profile is shown with its date and cannot be chosen; the next one is preselected', async () => {
    const profiles = PROFILES_ANSWER.profiles.map((p) => (p.profileDir === 'Default' ? { ...p, imported: true } : p));
    b.answers['browser.import.list'] = () => ({ profiles: [RECORD], fileBroken: false, running: null });
    renderSheet({ 'browser.import.profiles': () => ({ ...PROFILES_ANSWER, profiles }) });
    const person = (await within(sheet()).findByRole('radio', { name: /Person 1/ })) as HTMLInputElement;
    expect(person.disabled).toBe(true);
    await within(sheet()).findByText(`Imported ${formatDate(Date.parse(RECORD.importedAt))}`);
    expect((within(sheet()).getByRole('radio', { name: /Work/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('"Choose another Chrome folder…" re-lists from the chosen folder and inspects there; a folder without Local State says so', async () => {
    const other = '/Users/owner/Other Chrome';
    renderSheet({ 'browser.import.chooseUserData': () => ({ userDataDir: other }) });
    await within(sheet()).findByRole('radio', { name: /Person 1/ });
    fireEvent.click(button('Choose another Chrome folder…'));
    await within(sheet()).findByText(other);
    expect(calls('browser.import.profiles')).toContainEqual({ userDataDir: other });
    fireEvent.click(button('Continue'));
    await vi.waitFor(() => expect(calls('browser.import.inspect')).toEqual([{ userDataDir: other, profileDir: 'Default' }]));

    cleanup();
    disconnect();
    resetBrowserImport();
    renderSheet({ 'browser.import.profiles': () => ({ ...PROFILES_ANSWER, userDataDir: other, found: false, profiles: [] }) });
    await within(sheet()).findByText(`No Chrome folder at ${other}`);
    expect(button('Continue').disabled).toBe(true);
  });

  it('a failed Local State read and a refused folder are said in words, never an endless "Reading…"', async () => {
    renderSheet({
      'browser.import.profiles': () => {
        throw new Error('the Chrome folder must be an absolute, normal path');
      },
      'browser.import.chooseUserData': () => {
        throw new Error('the Chrome folder must be an absolute, normal path');
      },
    });
    await within(sheet()).findByText("Couldn't list Chrome's profiles: the Chrome folder must be an absolute, normal path");
    expect(within(sheet()).queryByText("Reading Chrome's profiles…")).toBeNull();
    fireEvent.click(button('Choose another Chrome folder…'));
    await within(sheet()).findByText("Couldn't use that folder: the Chrome folder must be an absolute, normal path");
  });
});

describe('consent', () => {
  it('Import needs a category, and the acknowledgement only while an extension is chosen; it sends exactly what is checked', async () => {
    await toConsent();
    expect(button('Import').disabled).toBe(true); // extensions are checked: the acknowledgement is required
    fireEvent.click(box('Extensions'));
    expect(button('Import').disabled).toBe(false);
    fireEvent.click(box('History'));
    fireEvent.click(box('Cookies'));
    fireEvent.click(box('Bookmarks')); // cua #90
    expect(button('Import').disabled).toBe(true); // nothing chosen
    fireEvent.click(box('Extensions'));
    expect(button('Import').disabled).toBe(true);
    fireEvent.click(box(/MAWS can't verify these extensions/));
    expect(button('Import').disabled).toBe(false);
    fireEvent.click(box('Import Fails'));
    fireEvent.click(button('Import'));
    await vi.waitFor(() =>
      expect(calls('browser.import.start')).toEqual([
        {
          inspectionId: INSPECTION_ID,
          categories: { history: false, cookies: false, extensions: true, bookmarks: false },
          extensionIds: [INSPECTION.extensions[0]!.id, WALLET_ID],
          allowUnverifiedExtensions: true,
        },
      ]),
    );
  });

  it('without extensions chosen it never sends the acknowledgement', async () => {
    await toConsent();
    for (const name of ['Import Probe', 'Import Fails', 'Import Probe Wallet']) fireEvent.click(box(name));
    fireEvent.click(button('Import'));
    await vi.waitFor(() =>
      expect(calls('browser.import.start')).toEqual([{ inspectionId: INSPECTION_ID, categories: { history: true, cookies: true, extensions: false, bookmarks: true }, extensionIds: [], allowUnverifiedExtensions: false }]),
    );
  });

  it('a store the inspection could not read disables its row and says why in words', async () => {
    renderSheet({ 'browser.import.inspect': () => ({ ...INSPECTION, history: { error: 'SQLITE_NOTADB' }, cookies: { error: 'missing' } }) });
    await within(sheet()).findByRole('radio', { name: /Person 1/ });
    fireEvent.click(button('Continue'));
    await within(sheet()).findByText("History couldn't be read from the copy. Chrome may have been writing it; quit Chrome and try again.");
    expect(within(sheet()).getByText('This profile has no Cookies file.')).toBeTruthy();
    expect([box('History').disabled, box('History').checked, box('Cookies').disabled, box('Cookies').checked]).toEqual([true, false, true, false]);
  });
});

describe('running', () => {
  it('cannot be dismissed (Escape does nothing), and a remounted sheet shows the run', async () => {
    const { onClose } = await toConsent();
    fireEvent.click(box('Extensions'));
    fireEvent.click(button('Import'));
    await vi.waitFor(() => expect(sheet().dataset.browserImport).toBe('running'));
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(calls('browser.import.discard')).toEqual([]);
    cleanup(); // Settings closed mid-run
    disconnect();
    b.emit('browser.import.progress', { importId: IMPORT_ID, phase: 'history', done: 6, total: 6 }); // not heard: no store connection
    renderSheet();
    expect(sheet().dataset.browserImport).toBe('running');
    expect(screen.getByText('Importing from Person 1…')).toBeTruthy();
  });
});

describe('close', () => {
  it('in pick just closes; in consent it discards the inspection, then closes', async () => {
    const { onClose } = renderSheet();
    await within(sheet()).findByRole('radio', { name: /Person 1/ });
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(calls('browser.import.discard')).toEqual([]);
    cleanup();
    disconnect();

    const again = await toConsent();
    fireEvent.click(button('Cancel'));
    expect(again.onClose).toHaveBeenCalledTimes(1);
    expect(calls('browser.import.discard')).toEqual([{ inspectionId: INSPECTION_ID }]);
    expect(browserImport.getState().stage).toEqual({ kind: 'pick' });
  });

  it('unmounting in consent (Settings closed) discards the inspection; unmounting in report discards nothing', async () => {
    await toConsent();
    cleanup();
    expect(calls('browser.import.discard')).toEqual([{ inspectionId: INSPECTION_ID }]);
    expect(browserImport.getState().stage).toEqual({ kind: 'pick' });
    disconnect();
    showReport(DONE);
    renderSheet();
    cleanup();
    expect(calls('browser.import.discard')).toHaveLength(1);
    expect(browserImport.getState().stage).toEqual({ kind: 'report', report: DONE });
  });
});

describe('report', () => {
  const extensionRow = (id: string) => sheet().querySelector(`[data-extension-id="${id}"]`) as HTMLElement;

  it('a partitioned cookie not confirmed keeps its line; a reason main named no host for is a line of its own', () => {
    const cookies = { ...DONE.cookies, imported: 3, partitioned: { imported: 2, verified: 1 }, skipped: { ...NO_SKIPS.cookies, notVerified: 1, corruptRow: 2 }, hosts: { notVerified: ['embed.test'] } };
    showReport({ ...DONE, cookies, bookmarks: { imported: 46, skipped: 1, error: null } });
    renderSheet();
    expect(sheet().querySelector('[data-import-summary]')!.textContent).toBe('4 cookies, 4 history entries, 46 bookmarks, 3 extensions · 6 skipped'); // 3 set and 1 confirmed
    expect(within(sheet()).getByText('2 partitioned cookies set, 1 confirmed in the partition')).toBeTruthy();
    expect(within(sheet()).getByText('Cookies · Partitioned cookies not confirmed in the partition (1)').closest('details')).not.toBeNull();
    expect(within(sheet()).getByText('Cookies · Unreadable rows (2)').closest('details')).toBeNull();
    expect(within(sheet()).getByText('Bookmarks · Not imported (1)')).toBeTruthy();
  });

  // fix round 1 (P388): the extensions counted as skipped have a counted line per reason, each still shown in the list
  it('extensions that could not be copied or loaded: a counted line per reason under the summary', () => {
    const [first, second, third] = DONE.extensions!;
    const extensions = [
      { ...first!, status: 'copyFailed' as const, error: 'EACCES' },
      { ...second!, status: 'loadFailed' as const, error: 'Manifest file is missing or unreadable' },
      { ...third!, status: 'loadFailed' as const, error: 'Manifest file is missing or unreadable' },
    ];
    showReport({ ...DONE, extensions });
    renderSheet();
    expect(sheet().querySelector('[data-import-summary]')!.textContent).toBe('4 cookies, 4 history entries, 0 extensions · 6 skipped');
    expect(within(sheet()).getByText("Extensions · Couldn't be copied (1)")).toBeTruthy();
    expect(within(sheet()).getByText("Extensions · Couldn't load (2)")).toBeTruthy();
    expect(within(extensionRow(FAILS_ID)).getByText("Couldn't load: Manifest file is missing or unreadable")).toBeTruthy();
  });

  it('the wrong key: the summary names it and the Keychain line says the password did not match', async () => {
    useSettings.setState({ state: { settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' } });
    showReport(WRONG_KEY_REPORT);
    renderSheet();
    expect(sheet().querySelector('[data-import-summary]')!.textContent).toBe('0 cookies, 4 history entries, 3 extensions · 7 skipped');
    expect(within(sheet()).getByText('Cookies · Could not be decrypted (5)')).toBeTruthy();
    expect(sheet().querySelector('[data-import-keychain="wrongKey"]')!.textContent).toBe('The Safe Storage password did not match this profile; no cookie was imported');
    expect(within(sheet()).queryByText(/New tabs browse as/)).toBeNull(); // the setting names another profile
  });

  // the word cut (P398): a run that kept nothing says so, without the counts it had reached
  it('a cancelled run is framed as nothing kept, with no counts, extension state or active line', () => {
    showReport({ ...CANCELLED_REPORT, extensions: DONE.extensions });
    renderSheet();
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(within(sheet()).getByText('Nothing from Person 1 was kept: what the import reached was removed again.')).toBeTruthy();
    expect(sheet().querySelector('[data-import-summary]')).toBeNull();
    expect(within(sheet()).queryByText(/Before it stopped/)).toBeNull();
    expect(within(sheet()).queryByText(/Loaded ·/)).toBeNull();
    expect(button('Close')).toBeTruthy();
  });
});

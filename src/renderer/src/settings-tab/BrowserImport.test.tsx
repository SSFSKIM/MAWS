// Settings › Browser's imported-profiles block (E4b Design §11, §12): the extension toggles through `setExtension`, and
// Sync bookmarks now in a record's "…" menu. The import store's own suite (tools/browser/import/store.test.ts) and
// e2e/browser-import.spec.ts hold the import, its report and the removal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useNotices } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { FAILS_ID, importBridge, RECORD, WALLET_ID, type ImportBridge } from '../test-support/browser-import';
import { connectBrowserImport, resetBrowserImport } from '../tools/browser/import/store';
import { BrowserImport } from './BrowserImport';

let b: ImportBridge;
let disconnect = () => {};
const calls = (name: string) => b.calls.filter((c) => c.name === name).map((c) => c.input);
const profile = () => screen.getByRole('region', { name: 'Person 1' });
const row = (name: string) => within(profile()).getByRole('group', { name });
// the record's "…" menu, opened, and one of its items chosen
async function choose(item: string) {
  const region = await screen.findByRole('region', { name: 'Person 1' });
  await userEvent.setup().click(within(region).getByRole('button', { name: 'Actions for Person 1' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}
const switchOf = (name: string) => within(row(name)).getByRole('switch', { name });

function renderBlock(answers: ImportBridge['answers']) {
  b = importBridge(SETTINGS_DEFAULTS_V21);
  Object.assign(b.answers, answers);
  window.maws = b.bridge;
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect = connectBrowserImport(undefined, queries);
  render(
    <QueryClientProvider client={queries}>
      <BrowserImport />
    </QueryClientProvider>,
  );
}
const withRecord = { 'browser.import.list': () => ({ profiles: [RECORD], fileBroken: false, running: null }) };

beforeEach(() => resetBrowserImport());
afterEach(() => {
  cleanup();
  disconnect();
  resetBrowserImport();
  useSettings.setState({ state: null });
  useNotices.setState({ notices: [] });
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('an imported profile', () => {
  it('a toggle writes through setExtension and the row shows main’s answer', async () => {
    renderBlock({
      ...withRecord,
      'browser.import.setExtension': (input) => {
        const { extensionId, enabled } = input as { extensionId: string; enabled: boolean };
        const extension = RECORD.extensions.find((e) => e.id === extensionId)!;
        return { extension: enabled ? { ...extension, enabled, status: 'loaded', background: 'none' } : { ...extension, enabled, status: 'off', background: 'none', backgroundError: null } };
      },
    });
    await screen.findByRole('region', { name: 'Person 1' });
    fireEvent.click(switchOf('Probe Wallet'));
    await within(row('Probe Wallet')).findByText('Loaded · no background');
    fireEvent.click(switchOf('Fails'));
    await within(row('Fails')).findByText('Off');
    expect(calls('browser.import.setExtension')).toEqual([
      { profileDir: 'Default', extensionId: WALLET_ID, enabled: true },
      { profileDir: 'Default', extensionId: FAILS_ID, enabled: false },
    ]);
    expect(b.sets).toEqual([]); // the toggles live in profiles.json, never in settings (Decision Log 1)
  });

  it('a toggle shows its pending state until main answers, and a refusal names the extension', async () => {
    let answer!: () => void;
    renderBlock(withRecord);
    const invoke = b.bridge.invoke;
    b.bridge.invoke = (async (name: string, input: unknown) => {
      if (name === 'browser.import.setExtension') await new Promise<void>((resolve) => (answer = resolve));
      return invoke(name as never, input as never);
    }) as PreloadBridge['invoke'];
    b.answers['browser.import.setExtension'] = () => {
      throw new Error('not an imported profile');
    };
    await screen.findByRole('region', { name: 'Person 1' });
    fireEvent.click(switchOf('Probe Wallet'));
    await within(row('Probe Wallet')).findByText('Turning on…');
    expect(switchOf('Probe Wallet').closest('[aria-busy]')!.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(switchOf('Probe Wallet')); // ignored while pending
    answer();
    await within(row('Probe Wallet')).findByText('Off (wallet)');
    expect(calls('browser.import.setExtension')).toHaveLength(1);
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(["Couldn't turn Probe Wallet on: not an imported profile"]);
  });

  // cua #90: beside Show report, for a profile whose bookmarks were imported
  it('Sync bookmarks now, in the menu, asks main for the profile, the last sync’s time in the row’s note; none without bookmarks', async () => {
    const syncedAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const consented = { ...RECORD, bookmarks: { consentedAt: RECORD.importedAt, syncedAt, count: 46, error: null, errorAt: null } };
    renderBlock({ 'browser.import.list': () => ({ profiles: [consented], fileBroken: false, running: null }), 'browser.bookmarks.sync': () => ({ syncedAt, count: 46 }) });
    await screen.findByRole('region', { name: 'Person 1' });
    expect(within(profile()).getByRole('group', { name: 'Person 1', description: 'Last synced 2 hours ago' })).toBe(row('Person 1'));
    await choose('Sync bookmarks now');
    await vi.waitFor(() => expect(calls('browser.bookmarks.sync')).toEqual([{ profileDir: 'Default' }]));
    cleanup();
    disconnect();
    resetBrowserImport();
    renderBlock(withRecord);
    await userEvent.setup().click(within(await screen.findByRole('region', { name: 'Person 1' })).getByRole('button', { name: 'Actions for Person 1' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Show report', 'Remove imported profile']);
  });
});

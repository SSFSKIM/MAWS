// cua #90: the bookmarks bar (cua board #90's spec, "The bar"): ⌘⇧B from the chrome and from the page. The chips, their
// clicks, the native menus, the » and a synced edit are e2e/browser-chrome.spec.ts's (2, 3, 5).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBookmarkTree, type BookmarkTree } from '@shared/browser/bookmarks';
import type { ImportedProfile } from '@shared/browser/profiles';
import { profilePartition, type BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import type { Settings } from '@shared/ipc/schema';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { browserTab, T1 } from '../../../test-support/browser';
import { RECORD } from '../../../test-support/browser-import';
import { installFakeMain, ok } from '../../../test-support/code';
import { createClient } from '../../../ipc/client';
import { useSettings } from '../../../stores/settings';
import { browserImport, resetBrowserImport } from '../import/store';
import { connectBrowser, resetBrowser } from '../store';
import { Chrome } from './Chrome';

const A = 'app-a' as AppSessionId;
const WORK = profilePartition('Profile 1');

function fixtureTree(): BookmarkTree {
  const tree = emptyBookmarkTree();
  tree.bar.id = 1;
  tree.bar.children = [{ kind: 'url', id: 2, name: 'A', url: 'https://a.example/A', addedAt: null }];
  return tree;
}

let main: ReturnType<typeof installFakeMain>;
let disconnect: () => void;
const record = (over: Partial<ImportedProfile> = {}): ImportedProfile => ({ ...RECORD, profileDir: 'Profile 1', partition: WORK, bookmarks: { consentedAt: RECORD.importedAt, syncedAt: RECORD.importedAt, count: 6, error: null, errorAt: null }, ...over });
const setSettings = (browser: Partial<Settings['browser']> = {}) =>
  useSettings.setState({ state: { settings: { ...SETTINGS_DEFAULTS_V21, browser: { ...SETTINGS_DEFAULTS_V21.browser, ...browser } }, resolvedTheme: 'light' } });

beforeEach(() => {
  resetBrowser();
  resetBrowserImport();
  main = installFakeMain((name) => {
    switch (name) {
      case 'browser.tabs.list':
        return ok({ tabs: [], selected: {} });
      case 'browser.profiles.list':
        return ok({ profiles: [{ profileDir: 'Profile 1', name: 'Work', gaiaName: null, userName: null, avatar: { kind: 'initials', letter: 'W' } }] });
      case 'browser.import.list':
        return ok({ profiles: [record()], fileBroken: false, running: null });
      case 'browser.bookmarks.tree':
        return ok({ tree: fixtureTree() });
      case 'browser.bookmarks.favicons':
        return ok({ icons: {} });
      case 'settings.set':
        return ok({ settings: SETTINGS_DEFAULTS_V21, resolvedTheme: 'light' });
      default:
        return ok();
    }
  });
  browserImport.setState({ records: [record()], listed: true });
  setSettings();
  disconnect = connectBrowser(createClient(() => main.bridge)); // P5 O6 M2: main's fake behind the page's client
});
afterEach(() => {
  disconnect();
  cleanup();
  vi.restoreAllMocks();
});

function show(tab: BrowserTab = browserTab(T1, A, { partition: WORK })) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Chrome appSessionId={A} surface="main" tab={tab} tabs={[tab]} owns />
    </QueryClientProvider>,
  );
}
const bar = () => document.querySelector<HTMLElement>('[data-bookmarks-bar]');

describe('⌘⇧B: the bookmarks bar\'s chord', () => {
  it('flips the setting when pressed with the chrome focused, and when main tells the chrome it was pressed in the page', async () => {
    show();
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    const address = screen.getByRole('combobox', { name: 'Address' });
    expect(fireEvent.keyDown(address, { key: 'B', metaKey: true, shiftKey: true })).toBe(false); // taken from the menu's Toggle right panel
    await vi.waitFor(() => expect(main.callsOf('settings.set')).toEqual([{ browser: { bookmarksBar: 'hidden' } }]));
    fireEvent.keyDown(address, { key: 'b', metaKey: true }); // ⌘B is the sidebar's
    fireEvent.keyDown(address, { key: 'b', metaKey: true, shiftKey: true, altKey: true });
    setSettings({ bookmarksBar: 'hidden' });
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'toggleBookmarksBar' }));
    await vi.waitFor(() => expect(main.callsOf('settings.set')).toEqual([{ browser: { bookmarksBar: 'hidden' } }, { browser: { bookmarksBar: 'shown' } }]));
  });

  // the spec's Decision Log, 2026-10-09: the chord narrowed to tabs that can show a bar, and Toggle right panel's elsewhere
  it('passes ⌘⇧B on, unprevented and unwritten, in a Default tab and in a profile imported without bookmarks', async () => {
    const def = show(browserTab(T1, A));
    const field = () => screen.getByRole('combobox', { name: 'Address' });
    expect(fireEvent.keyDown(field(), { key: 'B', metaKey: true, shiftKey: true })).toBe(true); // not prevented: the menu's
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'toggleBookmarksBar' }));
    def.unmount();
    browserImport.setState({ records: [record({ bookmarks: null })] });
    show();
    expect(fireEvent.keyDown(field(), { key: 'B', metaKey: true, shiftKey: true })).toBe(true);
    act(() => main.emit('browser.chrome.command', { tabId: T1, command: 'toggleBookmarksBar' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(main.callsOf('settings.set')).toEqual([]);
  });
});

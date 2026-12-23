// cua #90: the extensions action bar (its spec's "The extensions action bar"): an inert action, the fold into the puzzle
// button when the address field would drop under 160 px, the list read again when main says it changed, and a menu's
// choice carried on by the chrome (the options tab shown in a main tab, Settings › Browser opened). The icons, the popup
// and the native menu are e2e/browser-chrome.spec.ts's (9).
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionAction } from '@shared/browser/extensions';
import { profilePartition, type BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { browserTab, T1, T2 } from '../../../test-support/browser';
import { RECORD } from '../../../test-support/browser-import';
import { accessibleDescription } from '../../../test-support/accessible-text';
import { installFakeMain, ok } from '../../../test-support/code';
import { createClient } from '../../../ipc/client';
import { useLayout } from '../../../stores/layout';
import { browserImport, connectBrowserImport, resetBrowserImport } from '../import/store';
import { connectBrowser, resetBrowser } from '../store';
import { Chrome } from './Chrome';

const A = 'app-a' as AppSessionId;
const WORK = profilePartition('Profile 1');
const PROBE = 'nenbjdahllkkbfanbpfmmdacjencdfpg';

let main: ReturnType<typeof installFakeMain>;
let actions: ExtensionAction[];
let disconnect: () => void;
let addressWidth: number;

beforeEach(() => {
  resetBrowser();
  resetBrowserImport();
  useLayout.setState({ destination: null, settings: null });
  actions = [
    { extensionId: PROBE, name: 'MAWS probe extension', title: 'MAWS probe', icon: null, hasPopup: true, hasOptions: true },
  ];
  main = installFakeMain((name) => {
    switch (name) {
      case 'browser.tabs.list':
        return ok({ tabs: [], selected: {} });
      case 'browser.profiles.list':
        return ok({ profiles: [] });
      case 'browser.import.list':
        return ok({ profiles: [{ ...RECORD, profileDir: 'Profile 1', partition: WORK }], fileBroken: false, running: null });
      case 'browser.extensions.actions':
        return ok({ actions });
      default:
        return ok();
    }
  });
  browserImport.setState({ records: [{ ...RECORD, profileDir: 'Profile 1', partition: WORK }], listed: true });
  disconnect = connectBrowser(createClient(() => main.bridge)); // P5 O6 M2: main's fake behind the page's client
  addressWidth = 400;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('[data-address-box]')) return DOMRect.fromRect({ x: 100, y: 30, width: addressWidth, height: 36 });
    return DOMRect.fromRect({ x: 600.4, y: 36.2, width: 24, height: 24 });
  });
});
afterEach(() => {
  disconnect();
  cleanup();
  vi.restoreAllMocks();
});

function show(tab: BrowserTab = browserTab(T1, A, { partition: WORK })) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queries}>
      <Chrome appSessionId={A} surface="main" tab={tab} tabs={[tab]} owns />
    </QueryClientProvider>,
  );
  return { ...view, queries };
}
const bar = () => document.querySelector<HTMLElement>('[data-extension-actions]');
const action = (id: string) => document.querySelector<HTMLButtonElement>(`[data-extension-action="${id}"]`)!;
const puzzle = () => document.querySelector<HTMLButtonElement>('[data-extensions-puzzle]');

describe('the extensions action bar', () => {
  it('mutes a background-failed action even with a declared popup, explains it, and retains its right-click menu', async () => {
    actions[0] = { ...actions[0]!, inert: 'Loaded · background failed: unsupported API' };
    show();
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    const button = action(PROBE);
    expect(accessibleDescription(button)).toBe(actions[0]!.inert);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.querySelector('.opacity-50')).not.toBeNull();
    fireEvent.click(button);
    expect(main.callsOf('browser.extensions.action.click')).toEqual([]);
    fireEvent.contextMenu(button);
    expect(main.callsOf('browser.extensions.action.menu')).toHaveLength(1);
  });

  it('folds into the puzzle button when the address field would drop under 160 px, and unfolds when it has the room again', async () => {
    addressWidth = 150;
    show();
    await vi.waitFor(() => expect(puzzle()).not.toBeNull());
    expect(bar()).toBeNull();
    fireEvent.click(puzzle()!);
    expect(main.callsOf('browser.extensions.puzzle')).toEqual([{ tabId: T1, anchor: { x: 600, y: 36, width: 24, height: 24 } }]);
    act(() => main.emit('browser.extensions.popup', { tabId: T1, extensionId: PROBE }));
    expect(puzzle()!.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows nothing for the Default partition or a profile with no extension loaded, and reads the list again when main says it changed', async () => {
    const { unmount } = show(browserTab(T1, A));
    await act(async () => {});
    expect(bar()).toBeNull();
    expect(main.callsOf('browser.extensions.actions')).toEqual([]);
    unmount();
    actions = [];
    const { queries } = show();
    const off = connectBrowserImport(createClient(() => main.bridge), queries);
    await vi.waitFor(() => expect(main.callsOf('browser.extensions.actions')).toHaveLength(1));
    expect(bar()).toBeNull();
    actions = [{ extensionId: PROBE, name: 'MAWS probe extension', title: 'MAWS probe', icon: null, hasPopup: true, hasOptions: true }];
    act(() => main.emit('browser.extensions.actions.changed', { partition: profilePartition('Default') })); // another partition's
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(main.callsOf('browser.extensions.actions')).toHaveLength(1);
    act(() => main.emit('browser.extensions.actions.changed', { partition: WORK }));
    await vi.waitFor(() => expect(main.callsOf('browser.extensions.actions')).toHaveLength(2));
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    off();
  });

  it('carries on a menu\'s choice: the options tab main opened becomes the main tab; Manage extensions… opens Settings › Browser', async () => {
    const openTab = vi.spyOn(useLayout.getState(), 'openTab');
    show();
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    const options = browserTab(T2, A, { partition: WORK, url: `chrome-extension://${PROBE}/options.html`, internal: { kind: 'extension', extensionId: PROBE, title: 'MAWS probe extension · Options' } });
    act(() => main.emit('browser.extensions.reveal', { tabId: T2, show: { kind: 'settings' } })); // not this chrome's tab
    expect(openTab).not.toHaveBeenCalled();
    act(() => main.emit('browser.extensions.reveal', { tabId: T1, show: { kind: 'tab', tab: options } }));
    expect(openTab).toHaveBeenLastCalledWith({ kind: 'browser', appSessionId: A, browserTabId: T2 });
    const tabs = openTab.mock.calls.length;
    act(() => main.emit('browser.extensions.reveal', { tabId: T1, show: { kind: 'settings' } }));
    expect(useLayout.getState().settings).toEqual({ section: 'browser' }); // UX wave U7b: the Settings dialog, no tab
    expect(openTab).toHaveBeenCalledTimes(tabs);
  });
});

describe('the fold follows the address field on screen (M3 review)', () => {
  it('re-observes the field when it swaps its element (an options tab\'s for a page\'s), never folding on a detached one', async () => {
    const observers: { callback: () => void; targets: Element[] }[] = [];
    vi.stubGlobal('ResizeObserver', class {
      readonly targets: Element[] = [];
      constructor(readonly callback: () => void) {
        observers.push(this);
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      disconnect() {
        observers.splice(observers.indexOf(this), 1);
      }
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = this.matches('[data-address-box]') ? (this.isConnected ? 400 : 0) : 24; // a detached element measures 0
      return DOMRect.fromRect({ x: 100, y: 30, width, height: 24 });
    });
    const options = browserTab(T1, A, { partition: WORK, url: `chrome-extension://${PROBE}/options.html`, internal: { kind: 'extension', extensionId: PROBE, title: 'MAWS probe extension · Options' } });
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const shown = (tab: BrowserTab) => (
      <QueryClientProvider client={queries}>
        <Chrome appSessionId={A} surface="main" tab={tab} tabs={[tab]} owns />
      </QueryClientProvider>
    );
    const { rerender } = render(shown(options));
    await vi.waitFor(() => expect(bar()).not.toBeNull());
    rerender(shown(browserTab(T1, A, { partition: WORK }))); // the options tab left for a page: the field's root swapped
    act(() => observers.forEach((observer) => observer.callback()));
    expect(observers.flatMap((observer) => observer.targets).every((target) => target.isConnected)).toBe(true);
    expect(bar()).not.toBeNull();
    expect(puzzle()).toBeNull();
    vi.unstubAllGlobals();
  });
});

import type { WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import type { CommandName } from '@shared/ipc/schema';
import { contextOf, fakePage } from '../../../test/support/fake-page';

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, BrowserWindow: { fromWebContents: () => null }, WebContentsView: class {} }));

const { CommandFailure } = await import('../ipc/router');
const { TabStore } = await import('./tabs');
const { mergeSuggestions, registerBrowserHandlers } = await import('./register');
const { Navigator } = await import('./navigation');
const { BookmarkBar } = await import('./bookmarks/bar'); // cua #90
const { SessionMachines } = await import('./machines');

const A = 'App-A' as AppSessionId;

type Views = Parameters<typeof registerBrowserHandlers>[0]['views'];

function setup(views: Views = { place: vi.fn(), cover: vi.fn(async () => {}) }) {
  const store = new TabStore({
    emit: () => {},
    createView: () => ({ webContents: { loadURL: () => Promise.resolve(), close: () => {}, isDestroyed: () => false } }) as unknown as WebContentsView,
    resolvePartition: () => DEFAULT_PARTITION,
    schedule: () => {},
  });
  const handlers = new Map<CommandName, (input: unknown, context?: unknown) => unknown>();
  const navigator = { navigate: vi.fn(() => true), zoom: vi.fn(() => 1.1), find: vi.fn(), dismiss: vi.fn(), devtools: vi.fn() };
  const history = { suggest: vi.fn(() => [{ url: 'https://a.test/', title: 'A' }]), suggestElsewhere: vi.fn((): { url: string; title: string | null }[] => []) };
  const bookmarks = { suggest: vi.fn((): { url: string; title: string | null }[] => []) }; // cua #90
  registerBrowserHandlers({
    store,
    views,
    navigator,
    downloads: { reveal: vi.fn() },
    history,
    bookmarks,
    bar: { open: vi.fn(), menu: vi.fn() }, // cua #90
    favicons: { forOrigins: vi.fn() },
    windowOf: () => null,
    profiles: () => [],
    avatars: { list: () => [] },
    register: (name, handler) => void handlers.set(name, handler as (input: unknown) => unknown),
    openExternal: vi.fn(),
    storageOf: (machine) => `persist:maws-machine-${machine}`, // RW9 F5
    writeImage: vi.fn(async () => {}), // U12a
  });
  const call = (name: CommandName, input: unknown) => handlers.get(name)!(input, contextOf(fakePage()));
  return { store, history, bookmarks, handlers, call };
}

// What a handler threw, as the router's CommandFailure (undefined when it did not throw one).
function failure(fn: () => unknown): InstanceType<typeof CommandFailure> | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof CommandFailure) return error;
    throw error;
  }
  return undefined;
}

describe('browser.* handlers in main (E4a Interfaces "IPC")', () => {
  // U12a (M2; Interfaces §C, ruling R2): the window about to open the Browser by itself asks main for the agent's tab
  describe('browser.agent.show', () => {
    const opened = (call: (name: CommandName, input: unknown) => unknown, appSessionId: AppSessionId, url: string, select: boolean) =>
      (call('browser.tabs.open', { appSessionId, url, select }) as { tab: { tabId: string } }).tab.tabId;
    const selectedOf = (call: (name: CommandName, input: unknown) => unknown, appSessionId: AppSessionId) =>
      (call('browser.tabs.list', { appSessionId }) as { selected: Record<string, string | null> }).selected[appSessionId];

    // the answer names the session's selected tab, whole, so the window can list the selection before its panel mounts
    const answeredTab = (answer: unknown) => (answer as { selected: { tabId: string } | null }).selected?.tabId ?? null;

    it('leaves the selection while the person uses the selected tab, and answers with the person’s tab', () => {
      const { call, store } = setup();
      const theirs = opened(call, A, 'https://a.test/', true);
      const agents = opened(call, A, 'https://b.test/', false);
      store.require(theirs).input.emit({ kind: 'key', source: 'human', at: Date.now() });
      expect(answeredTab(call('browser.agent.show', { tabId: agents }))).toBe(theirs);
      expect(selectedOf(call, A)).toBe(theirs);
    });
  });

  it('each navigator command for an unknown tab answers invalid_input (the real navigator over the store)', () => {
    const store = new TabStore({ emit: () => {}, createView: () => ({}) as never, resolvePartition: () => DEFAULT_PARTITION, schedule: () => {} });
    const navigator = new Navigator({ store, history: { visit: vi.fn(), setTitle: vi.fn() }, favicons: { resolve: vi.fn() }, emit: () => {}, seam: { line: vi.fn(), openExternal: vi.fn() } });
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    registerBrowserHandlers({
      store,
      views: { place: vi.fn(), cover: vi.fn(async () => {}) },
      navigator,
      downloads: { reveal: vi.fn() },
      history: { suggest: vi.fn(() => []), suggestElsewhere: vi.fn(() => []) },
      bookmarks: { suggest: vi.fn(() => []) },
      // cua #90: the real bar over the store
      bar: new BookmarkBar({ tabs: store, navigator, bookmarks: { tree: vi.fn() }, menus: { present: vi.fn() }, confirmOpenAll: vi.fn() }),
      favicons: { forOrigins: vi.fn() },
      windowOf: () => ({}) as never,
      profiles: () => [],
      avatars: { list: () => [] },
      register: (name, handler) => void handlers.set(name, handler as (input: unknown, context: unknown) => unknown),
      openExternal: vi.fn(),
      writeImage: vi.fn(async () => {}),
    });
    const tabId = 'b_ffffffffffff';
    const inputs: [string, unknown][] = [
      ['browser.bookmarks.open', { tabId, nodeId: 1, how: 'current' }], // cua #90
      ['browser.bookmarks.menu', { tabId, request: { kind: 'folder', nodeId: 1 }, anchor: { x: 0, y: 0 } }], // cua #90
      ['browser.tabs.navigate', { tabId, to: 'reload' }],
      ['browser.tabs.zoom', { tabId, action: 'in' }],
      ['browser.tabs.find', { tabId, text: 'x' }],
      ['browser.tabs.dismiss', { tabId, notice: 'popups' }],
      ['browser.tabs.devtools', { tabId }],
    ];
    for (const [name, input] of inputs) {
      const thrown = failure(() => handlers.get(name)!(input, contextOf(fakePage())));
      expect(thrown, name).toBeInstanceOf(CommandFailure);
      expect(thrown?.error, name).toMatchObject({ code: 'invalid_input', message: 'unknown browser tab' });
    }
  });

  // cua #90 start: bookmarks beside history
  it('suggests the partition’s bookmarks first (at most 3), then its history, and one failing store leaves the other', () => {
    const { call, history, bookmarks } = setup();
    const P = 'persist:maws-chrome-Default';
    bookmarks.suggest.mockReturnValue([{ url: 'https://f1.test/', title: 'F1' }]);
    expect(call('browser.history.suggest', { partition: P, query: 'f1' })).toEqual({
      suggestions: [{ url: 'https://f1.test/', title: 'F1', kind: 'bookmark' }, { url: 'https://a.test/', title: 'A', kind: 'history' }],
    });
    expect(bookmarks.suggest).toHaveBeenCalledWith(P, 'f1', 3);
    expect(history.suggest).toHaveBeenCalledWith(P, 'f1');
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      bookmarks.suggest.mockImplementation(() => {
        throw new Error('index unavailable: busy');
      });
      expect(call('browser.history.suggest', { partition: P, query: 'a' })).toEqual({ suggestions: [{ url: 'https://a.test/', title: 'A', kind: 'history' }] });
      bookmarks.suggest.mockReturnValue([{ url: 'https://f1.test/', title: 'F1' }]);
      history.suggest.mockImplementation(() => {
        throw new Error('index unavailable: busy');
      });
      expect(call('browser.history.suggest', { partition: P, query: 'f' })).toEqual({ suggestions: [{ url: 'https://f1.test/', title: 'F1', kind: 'bookmark' }] });
    } finally {
      warned.mockRestore();
    }
  });

  // RW9 F5
  it('suggests another machine’s pages only for a tab that means that machine', () => {
    const { call, history } = setup();
    const P = 'persist:maws-browser';
    history.suggestElsewhere.mockReturnValue([{ url: 'http://localhost:5173/', title: 'B’s' }]);
    expect(call('browser.history.suggest', { partition: P, query: 'l', machine: 'OtherMachineRef0000' })).toEqual({ suggestions: [{ url: 'http://localhost:5173/', title: 'B’s', kind: 'history' }] });
    expect([history.suggest.mock.calls, history.suggestElsewhere.mock.calls]).toEqual([[], [[P, 'persist:maws-machine-OtherMachineRef0000', 'l']]]);
  });

  describe('mergeSuggestions', () => {
    const rows = (prefix: string, n: number) => Array.from({ length: n }, (_, k) => ({ url: `https://${prefix}${k}.test/`, title: `${prefix}${k}` }));

    it('shows a bookmarked URL once, as the bookmark, and lets history fill the rows bookmarks leave', () => {
      const history = [{ url: 'https://same.test/', title: 'Same page (history)' }, ...rows('h', 9)];
      const merged = mergeSuggestions([{ url: 'https://same.test/', title: 'Same' }], history);
      expect(merged).toHaveLength(8);
      expect(merged.filter((row) => row.url === 'https://same.test/')).toEqual([{ url: 'https://same.test/', title: 'Same', kind: 'bookmark' }]);
      expect(merged.slice(1).every((row) => row.kind === 'history')).toBe(true);
    });
  });
  // cua #90 end

  // P3-F L128: the view manager's cover settles once every shown page's still is sent and the page hidden, so answering
  // then makes the renderer's coverAcknowledged a full barrier: Mark up's overlay never draws under a live page
  it('answers a cover only once the view manager has hidden the pages', async () => {
    let hidden!: () => void;
    const cover = vi.fn(() => new Promise<void>((resolve) => void (hidden = resolve)));
    const { handlers } = setup({ place: vi.fn(), cover });
    let answered = false;
    const answer = Promise.resolve(handlers.get('browser.view.cover')!({ covered: true }, contextOf(fakePage()))).then(() => void (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cover).toHaveBeenCalledTimes(1);
    expect(answered).toBe(false);
    hidden();
    await answer;
    expect(answered).toBe(true);
  });

  // Seen 2026-11-23: tabs.json's selection held this machine's sessions by bare id and one of another machine's by its
  // address, written without its machine (its last tab had closed). Read back, that key was said as this machine's, and
  // the renderer's lift refused the address it already was, so listing tabs failed for every session.
  it('lists a selection mixing bare and address keys from tabs.json: the address key is another machine\'s, kept as is', async () => {
    const { addressOf } = await import('@shared/machine/address');
    const LOCAL = 'LocalMachineRef0000' as never;
    const OTHER = 'OtherMachineRef0000' as never;
    const away = addressOf(OTHER, 'App-R') as AppSessionId;
    const selected = { [A]: null, [away]: null };
    const store = new TabStore({
      emit: () => {},
      createView: () => ({}) as never,
      resolvePartition: () => DEFAULT_PARTITION,
      schedule: () => {},
      restored: { tabs: [], selected },
    });
    const sessions = new SessionMachines(LOCAL, {}, Object.keys(selected));
    const handlers = new Map<CommandName, (input: unknown, context?: unknown) => unknown>();
    registerBrowserHandlers({ store, sessions, register: (name: CommandName, handler: unknown) => void handlers.set(name, handler as (input: unknown) => unknown) } as never);
    const list = (target: unknown) => handlers.get('browser.tabs.list')!({}, { ...contextOf(fakePage()), target });
    expect(list(LOCAL)).toEqual({ tabs: [], selected: { [A]: null } });
    expect(list(OTHER)).toEqual({ tabs: [], selected: { 'App-R': null } });
    // and the file written back names the key's machine, the selection's keys included
    expect(sessions.kept(Object.keys(store.snapshot().selected))).toEqual({ machines: { [away]: OTHER } });
  });
});

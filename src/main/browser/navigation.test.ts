import { EventEmitter } from 'node:events';
import type { WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { Navigator, ZOOM_PRESETS, stepZoom } from './navigation';
import { TabStore, type TabEntry } from './tabs';
import { TabControls } from './agent/control'; // U12a
import { WINDOW_OPEN_BURST, WINDOW_OPEN_INPUT_MS } from './window-open';

const A = 'App-A' as AppSessionId;

// A webContents as the navigation wiring uses it: Electron's events on an emitter, its commands recorded.
class FakeWebContents extends EventEmitter {
  url = '';
  zoom = 1;
  back = false;
  forward = false;
  entryTitle = '';
  readonly navigationHistory = {
    canGoBack: () => this.back,
    canGoForward: () => this.forward,
    goBack: vi.fn(),
    goForward: vi.fn(),
    getActiveIndex: () => 0,
    getEntryAtIndex: () => ({ url: this.url, title: this.entryTitle }),
  };
  readonly loadURL = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  readonly reload = vi.fn();
  readonly stop = vi.fn();
  readonly close = vi.fn();
  destroyed = false;
  readonly isDestroyed = () => this.destroyed;
  loading = false;
  readonly isLoading = () => this.loading;
  readonly getZoomFactor = () => this.zoom;
  readonly setZoomFactor = vi.fn((factor: number) => void (this.zoom = factor));
  readonly findInPage = vi.fn(() => 1);
  readonly stopFindInPage = vi.fn();
  readonly openDevTools = vi.fn();
  readonly forcefullyCrashRenderer = vi.fn();
  readonly setBackgroundThrottling = vi.fn(); // U12a: the agent's control turns it off
}

// A cancellable Electron event.
const cancellable = <T extends object>(fields: T) => ({ ...fields, preventDefault: vi.fn() });

function harness(options: { historyThrows?: boolean; mayFetch?: (entry: TabEntry, icon: string) => boolean; storageFor?: (entry: TabEntry, url: string) => string } = {}) {
  const emitted: { name: EventName; payload: unknown }[] = [];
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload });
  let ids = 0;
  let clock = 1_000_000;
  const store: TabStore = new TabStore({
    emit,
    createView: () => {
      const webContents = new FakeWebContents();
      return { webContents } as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    ...(options.storageFor && { storageFor: options.storageFor }),
    newTabId: () => `b_${(++ids).toString(16).padStart(12, '0')}`,
    schedule: () => {},
  });
  const fail = () => {
    throw new Error('index unavailable: busy');
  };
  const write = options.historyThrows ? fail : () => {};
  const history = {
    visit: vi.fn<(partition: string, url: string, visit: { typed: boolean; at: number }) => void>(write),
    setTitle: vi.fn<(partition: string, url: string, title: string) => void>(write),
  };
  const favicons = { resolve: vi.fn(() => Promise.resolve<string | null>(null)) };
  const seam = { line: vi.fn(), openExternal: vi.fn() };
  const navigator = new Navigator({ store, history, favicons, emit, seam, now: () => clock, ...(options.mayFetch && { mayFetch: options.mayFetch }) });
  store.onViewCreated((entry) => navigator.attach(entry));
  const open = (url: string | null = 'https://a.test/') => store.open({ appSessionId: A, url, select: true }).tab.tabId;
  const wc = (tabId: string) => store.entry(tabId)!.view!.webContents as unknown as FakeWebContents;
  const tab = (tabId: string) => store.entry(tabId)!.tab;
  const entry = (tabId: string) => store.entry(tabId) as TabEntry;
  const notices = () => emitted.filter((e) => e.name === 'browser.notice').map((e) => e.payload);
  return { store, navigator, history, favicons, seam, emitted, notices, open, wc, tab, entry, tick: (ms: number) => void (clock += ms) };
}

// Chromium's main-frame commit of `url`.
const commit = (wc: FakeWebContents, url: string, { back = false, forward = false } = {}) => {
  wc.url = url;
  wc.back = back;
  wc.forward = forward;
  wc.emit('did-navigate', {}, url, 200, 'OK');
};
const fail = (wc: FakeWebContents, url: string, code: number, description: string, isMainFrame = true) => wc.emit('did-fail-load', {}, code, description, url, isMainFrame, 1, 1);

describe('navigation: the view\'s own events into the tab (E4a Design §5, §7)', () => {
  // Electron 44.4.5 titles an untitled entry with its URL as Chromium's url_formatter shows it, not the URL itself (the
  // e2e's untitled page read "127.0.0.1:<port>/plain.html"): no "http://", no trailing slash on a bare host, unescaped.
  it('an entry titled with its URL as Chromium formats it reads as untitled; a real title that merely looks like a host stays', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    for (const [url, formatted] of [
      ['http://127.0.0.1:62317/plain.html', '127.0.0.1:62317/plain.html'],
      ['http://a.test/', 'a.test'],
      ['https://a.test/', 'https://a.test'],
      ['https://a.test/caf%C3%A9?q=1#x', 'https://a.test/café?q=1#x'],
    ] as const) {
      wc.emit('page-title-updated', {}, 'Old', true);
      wc.entryTitle = formatted;
      commit(wc, url);
      expect(h.tab(id).title, url).toBe('');
    }
    wc.entryTitle = 'b.test';
    commit(wc, 'http://a.test/');
    expect(h.tab(id).title).toBe('b.test');
  });

  it('in-page navigations of the main frame move the URL and count as visits; a subframe\'s do nothing', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    wc.back = true;
    wc.emit('did-navigate-in-page', {}, 'https://a.test/#two', true, 1, 1);
    expect(h.tab(id)).toMatchObject({ url: 'https://a.test/#two', canGoBack: true });
    wc.emit('did-navigate-in-page', {}, 'https://frame.test/#x', false, 1, 2);
    expect(h.tab(id).url).toBe('https://a.test/#two');
    expect(h.history.visit.mock.calls.map(([, url]) => url)).toEqual(['https://a.test/', 'https://a.test/#two']);
  });

  it('events from a view the tab no longer has change nothing (a suspended or closed tab\'s late events)', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    h.store.suspend(id);
    wc.emit('did-start-loading');
    wc.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
    expect(h.tab(id)).toMatchObject({ loading: false, crashed: null });
    h.store.close(id);
    expect(() => commit(wc, 'https://a.test/late')).not.toThrow();
  });

  // RW9 F5
  it('keeps a visit to another machine’s page, and its title, under its storage, and every other under the person’s profile; asks for no icon that isn’t the page’s to name', () => {
    const THERE = 'persist:maws-machine-0123456789abcdef';
    const h = harness({ storageFor: () => THERE, mayFetch: (_entry, icon) => !icon.includes('localhost') });
    const id = h.open('http://localhost:5173/');
    commit(h.wc(id), 'http://localhost:5173/');
    h.wc(id).emit('page-title-updated', {}, 'B’s page');
    commit(h.wc(id), 'https://login.test/'); // a sign-in in a pop-up beside its opener
    expect(h.history.visit.mock.calls.map(([partition, url]) => [partition, url])).toEqual([[THERE, 'http://localhost:5173/'], [DEFAULT_PARTITION, 'https://login.test/']]);
    expect(h.history.setTitle.mock.calls).toEqual([[THERE, 'http://localhost:5173/', 'B’s page']]);
    h.wc(id).emit('page-favicon-updated', {}, ['http://localhost:9000/i.png', 'https://login.test/i.png']);
    expect(h.favicons.resolve).toHaveBeenLastCalledWith(THERE, ['https://login.test/i.png'], 'https://login.test/');
  });

  it('history: http(s) commits only; a typed navigation counts as typed once; a failing index drops the visit', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    expect(h.navigator.navigate(id, { url: 'https://typed.test/', typed: true })).toBe(true);
    commit(wc, 'https://www.typed.test/'); // after a redirect: still the typed navigation
    commit(wc, 'https://www.typed.test/next');
    wc.emit('did-navigate', {}, 'about:blank', 200, 'OK');
    expect(h.history.visit.mock.calls).toEqual([
      [DEFAULT_PARTITION, 'https://www.typed.test/', { typed: true, at: 1_000_000 }],
      [DEFAULT_PARTITION, 'https://www.typed.test/next', { typed: false, at: 1_000_000 }],
    ]);
    expect(h.tab(id).url).toBe(''); // about:blank is the empty document, never a URL to offer back

    const broken = harness({ historyThrows: true });
    const other = broken.open();
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    expect(() => commit(broken.wc(other), 'https://a.test/')).not.toThrow();
    expect(broken.tab(other).url).toBe('https://a.test/');
  });
});

describe('navigation: the load-error lifecycle (E4a Design §5, Decision Log 23)', () => {
  it('-3 and a subframe\'s failure are never errors', () => {
    const h = harness();
    const id = h.open('https://a.test/');
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    fail(wc, 'https://a.test/slow', -3, 'ERR_ABORTED');
    fail(wc, 'https://ads.test/', -105, 'ERR_NAME_NOT_RESOLVED', false);
    expect(h.tab(id).loadError).toBeNull();
    expect(h.entry(id).committed).toBe(true);
  });
});

// U12a (M1; Interfaces §B, review finding 2): the reload `show_pane` asks for is the reload's body without the stamp on
// the input seam, so it is never the person's input: a tab the agent controls stays the agent's, and the next request
// is not `kept` because of the one before.
describe('navigation: the agent’s reload (reloadForAgent, U12a)', () => {
  it('reloads a live document as Reload does, and leaves lastHumanAt and the control as they were, on an idle tab and one the agent controls', () => {
    const h = harness();
    const controls = new TabControls({ store: h.store, now: () => 1_000_000 });
    const id = h.open();
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    const heard: unknown[] = [];
    h.entry(id).input.on((emission) => heard.push(emission));
    expect(h.navigator.reloadForAgent(id)).toBe(true);
    expect(wc.reload).toHaveBeenCalledTimes(1);
    expect(h.tab(id)).toMatchObject({ loading: true, control: 'idle' });
    controls.markActing(h.entry(id));
    expect(h.navigator.reloadForAgent(id)).toBe(true);
    expect(h.tab(id).control).toBe('agent');
    expect(heard).toEqual([]);
    expect(h.entry(id).input.lastHumanAt).toBeNull();
    // the person's Reload, for contrast: stamped as theirs, which takes the page from the agent
    expect(h.navigator.navigate(id, 'reload')).toBe(true);
    expect(h.entry(id).input.lastHumanAt).toBe(1_000_000);
    expect(h.tab(id).control).toBe('human');
    controls.dispose();
  });

  it('after a load error loads the failed address again; after a crash, and with no view, the tab’s own', () => {
    const h = harness();
    const id = h.open('http://127.0.0.1:1/');
    const wc = h.wc(id);
    fail(wc, 'http://127.0.0.1:1/', -102, 'ERR_CONNECTION_REFUSED');
    wc.loadURL.mockClear();
    expect(h.navigator.reloadForAgent(id)).toBe(true);
    expect(wc.loadURL).toHaveBeenCalledWith('http://127.0.0.1:1/');
    expect(wc.reload).not.toHaveBeenCalled();
    commit(wc, 'https://a.test/');
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 });
    wc.loadURL.mockClear();
    expect(h.navigator.reloadForAgent(id)).toBe(true);
    expect(wc.loadURL).toHaveBeenCalledWith('https://a.test/');
    expect(h.tab(id).crashed).toBeNull();
    h.store.suspend(id);
    expect(h.navigator.reloadForAgent(id)).toBe(true);
    expect(h.wc(id).loadURL).toHaveBeenCalledWith('https://a.test/');
    expect(h.entry(id).input.lastHumanAt).toBeNull();
  });
});

describe('navigation: a navigation that never lands (Stop, Esc, a download, an abort)', () => {
  it('navigate → stop → did-stop-loading: the address returns to the committed page', () => {
    const h = harness();
    const id = h.open('https://a.test/');
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    h.navigator.navigate(id, { url: 'https://slow.test/' });
    expect(h.tab(id).url).toBe('https://slow.test/');
    h.navigator.navigate(id, 'stop');
    fail(wc, 'https://slow.test/', -3, 'ERR_ABORTED');
    wc.emit('did-stop-loading');
    expect(h.tab(id)).toMatchObject({ url: 'https://a.test/', loading: false, loadError: null });
    expect(h.entry(id).committed).toBe(true);
    // Reload now reloads the page shown, and the next commit is not counted as the cancelled typed navigation
    expect(h.navigator.navigate(id, 'reload')).toBe(true);
    expect(wc.reload).toHaveBeenCalled();
  });

  it('error → navigate → stop: the error page comes back with its URL', () => {
    const h = harness();
    const id = h.open('http://127.0.0.1:1/');
    const wc = h.wc(id);
    fail(wc, 'http://127.0.0.1:1/', -102, 'ERR_CONNECTION_REFUSED');
    const error = h.tab(id).loadError;
    h.navigator.navigate(id, { url: 'https://slow.test/' });
    expect(h.tab(id).loadError).toBeNull();
    h.navigator.navigate(id, 'stop');
    wc.emit('did-stop-loading');
    expect(h.tab(id)).toMatchObject({ url: 'http://127.0.0.1:1/', loadError: error, loading: false });
    expect(h.entry(id).committed).toBe(false);
  });

  it('a title that arrives while a navigation is pending names the committed page\'s row, not the target\'s', () => {
    const h = harness();
    const id = h.open('https://a.test/');
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    h.navigator.navigate(id, { url: 'https://b.test/' });
    wc.emit('page-title-updated', {}, 'Page A', true);
    expect(h.history.setTitle).toHaveBeenLastCalledWith(DEFAULT_PARTITION, 'https://a.test/', 'Page A');
  });

  it('a title raised for the error page after a failed load relabels no history row', () => {
    const h = harness();
    const id = h.open('https://a.test/');
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    wc.emit('page-title-updated', {}, 'Page A', true);
    h.navigator.navigate(id, { url: 'https://b.test/' });
    fail(wc, 'https://b.test/', -105, 'ERR_NAME_NOT_RESOLVED');
    wc.emit('page-title-updated', {}, 'b.test', true); // Chromium's error document titles itself
    expect(h.history.setTitle.mock.calls).toEqual([[DEFAULT_PARTITION, 'https://a.test/', 'Page A']]);
  });

  it('a same-document move reads loading from the view; a typed fragment counts as typed, a page\'s pushState does not', () => {
    const h = harness();
    const id = h.open('https://a.test/');
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    wc.emit('did-start-loading');
    wc.loading = false; // Back within the document: no did-stop-loading follows
    wc.emit('did-navigate-in-page', {}, 'https://a.test/#one', true, 1, 1);
    expect(h.tab(id).loading).toBe(false);

    h.navigator.navigate(id, { url: 'https://b.test/', typed: true });
    wc.emit('did-navigate-in-page', {}, 'https://a.test/#pushed', true, 1, 1); // the old page's own pushState
    expect(h.history.visit).toHaveBeenLastCalledWith(DEFAULT_PARTITION, 'https://a.test/#pushed', { typed: false, at: 1_000_000 });
    commit(wc, 'https://b.test/');
    expect(h.history.visit).toHaveBeenLastCalledWith(DEFAULT_PARTITION, 'https://b.test/', { typed: true, at: 1_000_000 });

    h.navigator.navigate(id, { url: 'https://b.test/#two', typed: true });
    wc.emit('did-navigate-in-page', {}, 'https://b.test/#two', true, 1, 1);
    expect(h.history.visit).toHaveBeenLastCalledWith(DEFAULT_PARTITION, 'https://b.test/#two', { typed: true, at: 1_000_000 });
  });
});

describe('navigation: commands (browser.tabs.navigate, zoom, find, dismiss, devtools)', () => {
  // cua board #98: the person's Reload from the chrome on a tab an agent leased was told to the transcript as the agent's
  it('every command is the person\'s: it stamps the tab\'s input seam as their input, never as an activation', () => {
    const h = harness();
    const id = h.open();
    const { input } = h.entry(id);
    const heard: unknown[] = [];
    input.on((emission) => heard.push(emission));
    h.tick(5);
    expect(h.navigator.navigate(id, 'reload')).toBe(true);
    expect(heard).toEqual([{ kind: 'chrome', source: 'human', at: 1_000_005, activation: false }]);
    expect(input).toMatchObject({ lastHumanAt: 1_000_005, lastHumanActivationAt: null, lastActivationAt: null });
    h.tick(5);
    h.navigator.navigate(id, { url: 'https://b.test/', typed: true });
    h.navigator.navigate(id, 'back');
    expect(heard).toHaveLength(3);
    expect(input.lastHumanAt).toBe(1_000_010);
  });

  // RW9 F5: Chromium could not take the page into another partition's storage
  it('Back and Forward to a page of another storage take the tab there, and to one of its own stay the view’s', () => {
    const h = harness({ storageFor: (_entry, url) => (url.includes('localhost') ? 'persist:maws-machine-b' : DEFAULT_PARTITION) });
    const id = h.open();
    const wc = h.wc(id);
    commit(wc, 'https://a.test/', { back: true, forward: true });
    const travel = vi.spyOn(h.store, 'travel').mockReturnValue(true);
    const entries = ['http://localhost:5173/', 'https://a.test/', 'https://b.test/'];
    Object.assign(wc.navigationHistory, { getActiveIndex: () => 1, getEntryAtIndex: (at: number) => ({ url: entries[at]!, title: '' }) });
    expect(h.navigator.navigate(id, 'back')).toBe(true);
    expect([travel.mock.calls, wc.navigationHistory.goBack.mock.calls]).toEqual([[[id, 0]], []]);
    expect(h.navigator.navigate(id, 'forward')).toBe(true);
    expect([travel.mock.calls.length, wc.navigationHistory.goForward.mock.calls.length]).toEqual([1, 1]);
  });

  it('Stop on an unresponsive page kills its renderer and reloads, and the kill is not shown as a crash', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    commit(wc, 'https://a.test/');
    wc.emit('unresponsive');
    expect(h.navigator.navigate(id, 'stop')).toBe(true);
    expect(wc.forcefullyCrashRenderer).toHaveBeenCalled();
    expect(wc.reload).toHaveBeenCalled();
    expect(wc.stop).not.toHaveBeenCalled();
    wc.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 });
    expect(h.tab(id)).toMatchObject({ crashed: null, unresponsive: false, loading: true });
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 11 }); // a later crash is one
    expect(h.tab(id).crashed).toEqual({ reason: 'crashed' });
  });

  it('zoom steps through Chrome\'s presets, resets to 1, and re-reads the partition\'s other tabs (one host zoom map)', () => {
    expect(stepZoom(1, 'in')).toBe(1.1);
    expect(stepZoom(1, 'out')).toBe(0.9);
    expect(stepZoom(3, 'in')).toBe(3);
    expect(stepZoom(0.5, 'out')).toBe(0.5);
    expect(stepZoom(1.2, 'in')).toBe(1.25);
    expect(stepZoom(0.666, 'in')).toBe(0.75);
    expect(stepZoom(2.5, 'reset')).toBe(1);
    expect(ZOOM_PRESETS[0]).toBe(0.5);

    const h = harness();
    const id = h.open('https://a.test/');
    const other = h.open('https://a.test/other');
    expect(h.navigator.zoom(id, 'in')).toBe(1.1);
    h.wc(other).zoom = 1.1; // Chromium applied the host's level to the other tab
    expect(h.navigator.zoom(id, 'in')).toBe(1.25);
    expect(h.tab(other).zoom).toBe(1.1);
    expect(h.navigator.zoom(id, 'reset')).toBe(1);
    h.store.suspend(id);
    expect(h.navigator.zoom(id, 'in')).toBe(1); // no page to zoom: the tab's own value
  });
});

describe('navigation: the page\'s own navigations and handlers (E4a Design §8, §14; Decision Log 26, 27)', () => {
  it('will-navigate admits http(s), and refuses any other scheme with the seam line and one chrome notice per burst', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    const ok = cancellable({ url: 'https://b.test/' });
    wc.emit('will-navigate', ok);
    expect(ok.preventDefault).not.toHaveBeenCalled();

    for (const url of ['zoommtg://x', 'file:///etc/hosts', 'about:blank']) {
      const refused = cancellable({ url });
      wc.emit('will-navigate', refused);
      expect(refused.preventDefault).toHaveBeenCalled();
      h.tick(1000);
    }
    expect(h.seam.line.mock.calls.map(([line]) => line)).toEqual([
      'browser-blocked-navigation zoommtg://x',
      'browser-blocked-navigation file:///etc/hosts',
      'browser-blocked-navigation about:blank',
    ]);
    // a script's loop of refusals is one burst: told once, not once per attempt
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: id, kind: 'refusedScheme', name: 'zoommtg:' }]);
    h.tick(WINDOW_OPEN_INPUT_MS + 1); // the burst over: the next refusal is told again
    wc.emit('will-navigate', cancellable({ url: 'slack://x' }));
    expect(h.notices().at(-1)).toEqual({ appSessionId: A, tabId: id, kind: 'refusedScheme', name: 'slack:' });
    expect(h.notices()).toHaveLength(2);
    expect(h.seam.openExternal).not.toHaveBeenCalled();
  });

  it('will-navigate hands mailto: out only after a recent activation, at most three per 5 s; anything else is refused like a scheme', () => {
    const h = harness();
    const id = h.open();
    const wc = h.wc(id);
    const mail = (n: number) => {
      const event = cancellable({ url: `mailto:e4a+${n}@example.test` });
      wc.emit('will-navigate', event);
      return event;
    };
    // a script's mailto: with no input to the page: refused, launching nothing
    expect(mail(0).preventDefault).toHaveBeenCalled();
    expect(h.seam.openExternal).not.toHaveBeenCalled();
    expect(h.seam.line).toHaveBeenLastCalledWith('browser-blocked-navigation mailto:e4a+0@example.test');
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: id, kind: 'refusedScheme', name: 'mailto:' }]);

    h.tick(WINDOW_OPEN_INPUT_MS + 1);
    h.entry(id).input.emit({ kind: 'mouse', source: 'human', at: 1_000_000 + WINDOW_OPEN_INPUT_MS + 1 }); // a click on the link
    for (let n = 1; n <= WINDOW_OPEN_BURST + 2; n++) expect(mail(n).preventDefault).toHaveBeenCalled();
    expect(h.seam.openExternal.mock.calls.map(([url]) => url)).toEqual(['mailto:e4a+1@example.test', 'mailto:e4a+2@example.test', 'mailto:e4a+3@example.test']);
    expect(h.seam.line.mock.calls.slice(-2).map(([line]) => line)).toEqual(['browser-blocked-navigation mailto:e4a+4@example.test', 'browser-blocked-navigation mailto:e4a+5@example.test']);
    expect(h.notices()).toHaveLength(2); // the over-cap pair is one burst

    // a wheel is no activation; an activation older than 5 s opens nothing
    h.tick(WINDOW_OPEN_INPUT_MS + 1);
    h.entry(id).input.emit({ kind: 'wheel', source: 'human', at: 1_000_000 + 2 * (WINDOW_OPEN_INPUT_MS + 1) });
    mail(6);
    expect(h.seam.openExternal).toHaveBeenCalledTimes(3);
  });

  // cua #90: an extension's options page MAWS opened as a tab
  const PROBE = 'nenbjdahllkkbfanbpfmmdacjencdfpg';
  const OTHER = 'ofmpefonpiifpjlopbcacdiahhnegimn';
  const openInternal = (h: ReturnType<typeof harness>) =>
    h.store.open({
      appSessionId: A,
      url: `chrome-extension://${PROBE}/options.html`,
      select: true,
      partition: 'persist:maws-chrome-Default',
      internal: { kind: 'extension', extensionId: PROBE, title: 'MAWS probe · Options' },
    }).tab.tabId;

  const reveals = (h: ReturnType<typeof harness>) => h.emitted.filter((e) => e.name === 'browser.extensions.reveal').map((e) => e.payload);
  const others = (h: ReturnType<typeof harness>, id: string) => h.store.all().filter((entry) => entry.tab.tabId !== id);

  it('cua #90: an internal tab admits its own extension\'s pages; another extension\'s is refused like any scheme; a web link without an activation is a blocked pop-up', () => {
    const h = harness();
    const id = openInternal(h);
    const wc = h.wc(id);
    const own = cancellable({ url: `chrome-extension://${PROBE}/advanced.html` });
    wc.emit('will-navigate', own);
    expect(own.preventDefault).not.toHaveBeenCalled();
    const other = cancellable({ url: `chrome-extension://${OTHER}/options.html` });
    wc.emit('will-navigate', other);
    expect(other.preventDefault).toHaveBeenCalled();
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: id, kind: 'refusedScheme', name: 'chrome-extension:' }]);
    const early = cancellable({ url: 'https://docs.test/help' });
    wc.emit('will-navigate', early);
    expect(early.preventDefault).toHaveBeenCalled();
    expect(h.store.all()).toHaveLength(1);
    expect(h.tab(id)).toMatchObject({ blockedPopups: 1, internal: { extensionId: PROBE } });
  });

  // The author session's ruling (M3 review): whatever takes an options tab outside its extension closes it and opens the
  // page as a new ordinary tab, with no history to go back into.
  const leaves: [string, (h: ReturnType<typeof harness>, id: string) => void][] = [
    ['the person\'s navigation (a bookmark chip, how current)', (h, id) => expect(h.navigator.navigate(id, { url: 'https://docs.test/help', typed: false })).toBe(true)],
    ['a link after an activation', (h, id) => {
      h.entry(id).input.emit({ kind: 'mouse', source: 'human', at: 1_000_000 });
      const link = cancellable({ url: 'https://docs.test/help' });
      h.wc(id).emit('will-navigate', link);
      expect(link.preventDefault).toHaveBeenCalled();
    }],
  ];
  for (const [route, leave] of leaves) {
    it(`cua #90: ${route} closes the options tab and opens the page as a new ordinary tab in its place`, () => {
      const h = harness();
      const page = h.open('https://a.test/');
      const id = openInternal(h);
      const optionsContents = h.wc(id);
      leave(h, id);
      expect(h.store.entry(id)).toBeUndefined();
      expect(optionsContents.close).toHaveBeenCalled();
      expect(optionsContents.loadURL).not.toHaveBeenCalledWith('https://docs.test/help'); // never loaded in the options tab
      const [opened] = others(h, page);
      expect(opened!.tab).toMatchObject({ appSessionId: A, url: 'https://docs.test/help', partition: 'persist:maws-chrome-Default', internal: null });
      expect(opened!.openerTabId).toBeNull(); // no opener relation to the options document
      expect(h.store.list(A).selected[A]).toBe(opened!.tab.tabId);
      expect(reveals(h)).toEqual([{ tabId: id, show: { kind: 'replacement', tab: expect.objectContaining({ tabId: opened!.tab.tabId }) } }]);
      // its own page, with a fresh history: Back has nothing to return to, least of all the options page
      const fresh = h.wc(opened!.tab.tabId);
      expect(fresh).not.toBe(optionsContents);
      commit(fresh, 'https://docs.test/help');
      expect(h.tab(opened!.tab.tabId).canGoBack).toBe(false);
      expect(h.navigator.navigate(opened!.tab.tabId, 'back')).toBe(false);
      // and the full ordinary treatment: history, the snapshot, the cap's suspension
      expect(h.history.visit).toHaveBeenCalledWith('persist:maws-chrome-Default', 'https://docs.test/help', expect.objectContaining({ typed: false }));
      expect(h.store.snapshot().tabs.map((tab) => tab.tabId)).toContain(opened!.tab.tabId);
      expect(h.store.evict(opened!.tab.tabId)).toBe('suspended');
    });
  }

  it('cua #90: an internal tab keeps the extension\'s title and favicon through its page\'s own, and visits no history; a document committed outside (about:blank) leaves it', async () => {
    const h = harness();
    const id = openInternal(h);
    const wc = h.wc(id);
    h.store.update(id, { favicon: 'data:image/png;base64,QUJD' });
    wc.entryTitle = 'MAWS probe options';
    commit(wc, `chrome-extension://${PROBE}/options.html`);
    wc.emit('page-title-updated', {}, 'MAWS probe options');
    wc.emit('page-favicon-updated', {}, [`chrome-extension://${PROBE}/f.png`]);
    expect(h.favicons.resolve).not.toHaveBeenCalled();
    expect(h.tab(id)).toMatchObject({ title: 'MAWS probe · Options', favicon: 'data:image/png;base64,QUJD' });
    expect(h.history.visit).not.toHaveBeenCalled();
    commit(wc, 'about:blank'); // a document the request rule cannot see
    expect(h.store.entry(id)).toBeUndefined();
    expect(h.store.all().map((entry) => entry.tab)).toEqual([expect.objectContaining({ url: '', internal: null })]);
  });

  it('a page that closes itself (window.close()) drops its tab as a close does; a view the store closed or suspended changes nothing', () => {
    const h = harness();
    const first = h.open('https://a.test/');
    const second = h.open('https://b.test/');
    const wc = h.wc(second);
    wc.destroyed = true;
    wc.emit('destroyed');
    expect(h.store.entry(second)).toBeUndefined();
    expect(wc.close).not.toHaveBeenCalled();
    expect(h.store.list(A)).toMatchObject({ selected: { [A]: first }, tabs: [expect.objectContaining({ tabId: first })] });

    const third = h.open('https://c.test/');
    const suspended = h.wc(third);
    h.store.suspend(third);
    suspended.destroyed = true;
    suspended.emit('destroyed');
    expect(h.store.entry(third)).toBeDefined();
    const closing = h.wc(first);
    h.store.close(first);
    closing.emit('destroyed');
    expect(h.store.list(A).tabs.map((tab) => tab.tabId)).toEqual([third]);
  });

  it('will-frame-navigate refuses a subframe\'s file:, app scheme, chrome: and devtools:, and leaves the main frame to will-navigate', () => {
    const h = harness();
    const wc = h.wc(h.open());
    for (const url of ['file:///etc/hosts', 'maws-deliverable://x/y/1', 'chrome://settings', 'devtools://devtools/x']) {
      const event = cancellable({ url, isMainFrame: false });
      wc.emit('will-frame-navigate', event);
      expect(event.preventDefault).toHaveBeenCalled();
    }
    const allowed = [cancellable({ url: 'https://frame.test/', isMainFrame: false }), cancellable({ url: 'file:///x', isMainFrame: true })];
    for (const event of allowed) wc.emit('will-frame-navigate', event);
    expect(allowed.map((event) => event.preventDefault.mock.calls.length)).toEqual([0, 0]);
  });

  it('a certificate error is never overridden, a client certificate is never chosen, and beforeunload never blocks', () => {
    const h = harness();
    const wc = h.wc(h.open());
    const certificate = vi.fn();
    const certEvent = cancellable({});
    wc.emit('certificate-error', certEvent, 'https://bad.test/', 'net::ERR_CERT_DATE_INVALID', {}, certificate, true);
    expect(certificate).toHaveBeenCalledWith(false);

    const client = vi.fn();
    const clientEvent = cancellable({});
    wc.emit('select-client-certificate', clientEvent, 'https://mtls.test/', [{ subjectName: 'owner' }], client);
    expect(clientEvent.preventDefault).toHaveBeenCalled();
    expect(client).toHaveBeenCalledWith();

    const unload = cancellable({});
    wc.emit('will-prevent-unload', unload);
    expect(unload.preventDefault).toHaveBeenCalled();
  });
});

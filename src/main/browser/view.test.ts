import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents, WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_LOADED_TABS_MAX, BROWSER_PLACEHOLDER_MAX_BYTES, DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';

// cua #90: the hidden staging window a page that never painted is captured in
const stages: { options: unknown; children: Set<unknown>; destroyed: boolean }[] = [];
vi.mock('electron', () => ({
  WebContentsView: class {
    // P3-F1: the view's webContents, as Electron's: the adopted child's own, else a new page's, which says what was asked of it
    readonly webContents: unknown;
    constructor(readonly options?: { webContents?: unknown }) {
      this.webContents = options?.webContents ?? fakePage();
    }
  },
  BaseWindow: class {
    readonly children = new Set<unknown>();
    destroyed = false;
    isDestroyed = () => this.destroyed;
    readonly contentView = {
      addChildView: (view: { calls: string[] }) => {
        view.calls.push('staged');
        this.children.add(view);
      },
      removeChildView: (view: { calls: string[] }) => {
        if (this.destroyed) throw new TypeError('Object has been destroyed'); // Electron's, once the window closed
        view.calls.push('unstaged');
        this.children.delete(view);
      },
    };
    constructor(readonly options: unknown) {
      stages.push(this);
    }
    destroy() {
      this.destroyed = true;
    }
  },
}));

// P3-F1: a new page's webContents, the calls TabStore and createTabView make on it in order
function fakePage() {
  const calls: string[] = [];
  return {
    calls,
    setWebRTCIPHandlingPolicy: (policy: string) => void calls.push(`policy ${policy}`),
    loadURL: (url: string) => (calls.push(`load ${url}`), Promise.resolve()),
    close: () => void calls.push('close'),
    isDestroyed: () => false,
  };
}

const { TabStore } = await import('./tabs');
const { BROWSER_PRELOAD, ViewManager, createTabView, registerBrowserPreload, shown, tabWebPreferences } = await import('./view');
const { focusEmulationMode } = await import('./visibility');

const A = 'App-A' as AppSessionId;

type Rect = { x: number; y: number; width: number; height: number };

function fakeImage(jpegBytes: number, empty = false) {
  const image = {
    isEmpty: () => empty,
    resize: vi.fn(() => image),
    toJPEG: vi.fn(() => Buffer.alloc(jpegBytes, 7)),
  };
  return image;
}

class FakeView {
  bounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  visible = true; // a new WebContentsView is visible until told otherwise
  readonly calls: string[] = [];
  focused = false;
  destroyed = false; // the page closed itself (window.close()): Electron's destroyed webContents throws on use
  capture: () => Promise<unknown> = async () => fakeImage(1000);
  readonly webContents = {
    loadURL: vi.fn(() => Promise.resolve()),
    close: vi.fn(),
    isDestroyed: () => this.destroyed,
    isFocused: () => {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return this.focused;
    },
    capturePage: () => {
      this.calls.push('capture');
      return this.capture();
    },
    // perf-under-load M8: what the unseen suspension reads, and the return's restore
    isCurrentlyAudible: () => false,
    executeJavaScriptInIsolatedWorld: vi.fn(() => Promise.resolve([0, 0])),
    navigationHistory: { getAllEntries: () => [{ url: 'https://a.test/', title: 'A', pageState: 'state' }], getActiveIndex: () => 0, restore: vi.fn(() => Promise.resolve()) },
  };
  setBounds(rect: Rect) {
    this.bounds = rect;
    this.calls.push(`bounds ${rect.x},${rect.y},${rect.width},${rect.height}`);
  }
  setVisible(visible: boolean) {
    this.visible = visible;
    this.calls.push(`visible ${visible}`);
  }
  getBounds() {
    return this.bounds;
  }
}

let windowIds = 0;
class FakeWindow extends EventEmitter {
  readonly id = ++windowIds;
  readonly children = new Set<FakeView>();
  readonly contentView = {
    addChildView: (view: FakeView) => void this.children.add(view),
    removeChildView: (view: FakeView) => void this.children.delete(view),
  };
  readonly webContents = Object.assign(new EventEmitter(), { focus: vi.fn(), isDestroyed: () => false, getURL: () => 'file:///app/out/renderer/index.html#/s' });
  minimized = false;
  shownOnScreen = true;
  isDestroyed = () => false;
  isMinimized = () => this.minimized;
  isVisible = () => this.shownOnScreen;
}

// U6b-5b (placement 1): `zoom` is the app windows' factor, read by the manager at each placement (main's `zoomOf`)
function harness(options: { focus?: 'on' | 'off'; zoom?: { factor: number } } = {}) {
  const emitted: { name: EventName; payload: unknown }[] = [];
  const views: FakeView[] = [];
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload });
  const store = new TabStore({
    emit,
    createView: () => {
      const view = new FakeView();
      views.push(view);
      return view as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    schedule: () => {},
    now: () => Date.parse('2026-10-06T12:00:00.000Z'),
  });
  const senders = new Map<object, FakeWindow>();
  const win = () => {
    const w = new FakeWindow();
    const sender = {};
    senders.set(sender, w);
    return { w, sender: sender as WebContents };
  };
  const focusCalls: [string, boolean][] = [];
  let clock = Date.parse('2026-10-06T12:00:00.000Z');
  const manager = new ViewManager({
    store,
    emit,
    windowOf: (sender) => (senders.get(sender) as unknown as BrowserWindow) ?? null,
    focusEmulation: options.focus ?? 'off',
    setFocusEmulation: (entry, enabled) => void focusCalls.push([entry.tab.tabId, enabled]),
    now: () => clock,
    ...(options.zoom && { zoomOf: () => options.zoom!.factor }),
  });
  // a loaded tab whose page has committed (shown unless something hides it)
  const loaded = (url = 'https://a.test/') => {
    const { tabId } = store.open({ appSessionId: A, url, select: true }).tab;
    store.navigationCommitted(tabId, { url, canGoBack: false, canGoForward: false });
    return { tabId, view: views.at(-1)! };
  };
  const place = (sender: WebContents, tabId: string, paneId: string, rect: Rect | null, claim = false, surface: 'panel' | 'main' = 'panel') =>
    manager.place({ tabId, paneId, surface, rect, claim }, sender);
  const covered = () => emitted.filter((e) => e.name === 'browser.view.covered').map((e) => e.payload as EventPayload<'browser.view.covered'>);
  const tick = (ms: number) => void (clock += ms);
  return { store, manager, views, win, loaded, place, covered, focusCalls, tick };
}

const R = { x: 10, y: 20, width: 300, height: 200 };

describe('the view manager: placement (E4a Design §3, Decision Log 22)', () => {
  it('a new view starts hidden and unattached; a claim attaches it, sets the bounds and shows it', () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    expect(view.visible).toBe(false);
    expect(w.children.size).toBe(0);
    h.tick(5000);
    h.place(sender, tabId, 'p1', R, true);
    expect(w.children.has(view)).toBe(true);
    expect(view.bounds).toEqual(R);
    expect(view.visible).toBe(true);
    expect(h.store.entry(tabId)!.tab).toMatchObject({ placedIn: { paneId: 'p1', surface: 'panel' }, covered: false, lastShownAt: '2026-10-06T12:00:05.000Z' });
  });

  it('rounds the rect to integers', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', { x: 10.4, y: 20.6, width: 300.5, height: 199.49 }, true);
    expect(view.bounds).toEqual({ x: 10, y: 21, width: 301, height: 199 });
  });

  it('a report from a pane that is not the owner is ignored, null included; the owner\'s null hides and releases', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.place(sender, tabId, 'p2', { ...R, x: 99 });
    expect(view.bounds).toEqual(R);
    h.place(sender, tabId, 'p2', null);
    expect(view.visible).toBe(true);
    h.place(sender, tabId, 'p2', null, true); // a collapsed pane's claim never steals the view
    expect(view.visible).toBe(true);
    expect(h.store.entry(tabId)!.tab.placedIn).toEqual({ paneId: 'p1', surface: 'panel' });
    h.place(sender, tabId, 'p1', null);
    expect(view.visible).toBe(false);
    expect(h.store.entry(tabId)!.tab.placedIn).toBeNull();
  });

  it('a claim takes the view from another pane; the last claim wins', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.place(sender, tabId, 'p2', { x: 0, y: 0, width: 800, height: 600 }, true, 'main');
    expect(view.bounds).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    expect(h.store.entry(tabId)!.tab.placedIn).toEqual({ paneId: 'p2', surface: 'main' });
    h.place(sender, tabId, 'p1', R); // the former owner's resize no longer moves it
    expect(view.bounds).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });

  it('a claim from another window moves the view there: removed from the first contentView, added to the second', () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const { tabId, view } = h.loaded();
    h.place(one.sender, tabId, 'p1', R, true);
    h.place(two.sender, tabId, 'p2', R, true);
    expect(one.w.children.has(view)).toBe(false);
    expect(two.w.children.has(view)).toBe(true);
    expect(view.visible).toBe(true);
  });

  it('a placement from a window main does not know is ignored', () => {
    const h = harness();
    const { tabId, view } = h.loaded();
    h.place({} as WebContents, tabId, 'p1', R, true);
    expect(view.visible).toBe(false);
    expect(h.store.entry(tabId)!.tab.placedIn).toBeNull();
  });

  it('a tab placed before its view exists is attached where its pane is when the view is created', () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId } = h.store.open({ appSessionId: A, url: null, select: true }).tab;
    h.place(sender, tabId, 'p1', R, true);
    expect(h.views).toHaveLength(0); // an empty tab has no view
    h.store.load(tabId, 'https://a.test/');
    const view = h.views[0]!;
    expect(w.children.has(view)).toBe(true);
    expect(view.bounds).toEqual(R);
    expect(view.visible).toBe(false); // nothing committed yet
    h.store.navigationCommitted(tabId, { url: 'https://a.test/', canGoBack: false, canGoForward: false });
    expect(view.visible).toBe(true);
  });
});

// UX wave U6b-5b M1 (Interfaces §G, the e2e seam; decision 36): what main last took from `browser.view.place` for a tab,
// as received, and how many such reports it has acted on: the acknowledgment a scene waits on before it reads bounds.
describe('the view manager: the placement main acknowledged (U6b-5b M1)', () => {
  it('is null before any report, then the last rect acted on as received and how many were', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId } = h.loaded();
    const entry = () => h.store.entry(tabId)!;
    expect(h.manager.placedOf(entry())).toBeNull();
    h.place(sender, tabId, 'p1', R, true);
    expect(h.manager.placedOf(entry())).toEqual({ rect: R, count: 1 });
    const unrounded = { x: 10.4, y: 20.6, width: 300.5, height: 199.49 };
    h.place(sender, tabId, 'p1', unrounded);
    expect(h.manager.placedOf(entry())).toEqual({ rect: unrounded, count: 2 }); // as received; the view takes it rounded
    h.place(sender, tabId, 'p1', null);
    expect(h.manager.placedOf(entry())).toEqual({ rect: null, count: 3 }); // the owner's release is acted on too
  });

  it('a report the manager ignores (another pane, no claim; an unknown window) is not acknowledged', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId } = h.loaded();
    const entry = () => h.store.entry(tabId)!;
    h.place(sender, tabId, 'p1', R, true);
    h.place(sender, tabId, 'p2', { ...R, x: 99 });
    h.place(sender, tabId, 'p2', null);
    h.place({} as WebContents, tabId, 'p1', { ...R, x: 7 }, true);
    expect(h.manager.placedOf(entry())).toEqual({ rect: R, count: 1 });
    h.place(sender, tabId, 'p2', { ...R, x: 99 }, true); // the control: the same pane's claim is acted on
    expect(h.manager.placedOf(entry())).toEqual({ rect: { ...R, x: 99 }, count: 2 });
  });
});

// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, placement 1; decision 27): the pane reports
// its rect in the window's CSS pixels, and `setBounds` takes window points. The pairs are the Mac's: the pane main received
// at each factor, and the view's bounds that should have followed it, where today's bounds were the pane's rect itself.
describe('the view manager: the app window’s zoom (U6b-5b, placement 1)', () => {
  it.each([
    [0.5, { x: 1173, y: 141, width: 1380, height: 1492 }, { x: 587, y: 71, width: 690, height: 746 }],
    [0.8, { x: 789, y: 140, width: 804, height: 878 }, { x: 631, y: 112, width: 643, height: 702 }],
    [1.25, { x: 415, y: 158, width: 602, height: 491 }, { x: 519, y: 198, width: 752, height: 613 }],
    [2, { x: 29, y: 203, width: 604, height: 200 }, { x: 58, y: 406, width: 1208, height: 400 }],
  ])('at %s places the view on the pane’s rect times the factor, edge by edge', (factor, pane, points) => {
    const h = harness({ zoom: { factor } });
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', pane, true);
    expect(view.bounds).toEqual(points);
    expect(h.manager.placedOf(h.store.entry(tabId)!)).toEqual({ rect: pane, count: 1 }); // the acknowledgment is the rect as received
  });

  it('places every view of a window again when the factor changes, where the window sent no new rect, and no other window’s', () => {
    const zoom = { factor: 1 };
    const h = harness({ zoom });
    const one = h.win();
    const two = h.win();
    const a = h.loaded();
    const b = h.loaded('https://b.test/');
    h.place(one.sender, a.tabId, 'p1', R, true);
    h.place(two.sender, b.tabId, 'p2', R, true);
    expect([a.view.bounds, b.view.bounds]).toEqual([R, R]);
    zoom.factor = 2;
    h.manager.placeAgain(one.w as unknown as BrowserWindow);
    expect(a.view.bounds).toEqual({ x: 20, y: 40, width: 600, height: 400 });
    expect(b.view.bounds).toEqual(R); // the control: the other window's view, placed alike, stays until its window is placed again
    expect(h.manager.placedOf(h.store.entry(a.tabId)!)).toEqual({ rect: R, count: 1 }); // no report was acted on
    zoom.factor = 1;
    h.manager.placeAgain(one.w as unknown as BrowserWindow);
    expect(a.view.bounds).toEqual(R);
  });

  // a view in the staging window for its still is placed back by staging's own return, at the factor of that moment
  it('leaves a view staged for its still where it is, across a new factor and a new rect, and the return from staging places it at both', async () => {
    const zoom = { factor: 1 };
    const h = harness({ zoom });
    const { w, sender } = h.win();
    const { tabId } = h.store.open({ appSessionId: A, url: 'https://late.test/', select: true }).tab;
    const view = h.views.at(-1)!;
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    let captures = 0;
    let answer!: (image: unknown) => void;
    view.capture = () => (++captures === 1 ? Promise.resolve(fakeImage(10, true)) : new Promise((resolve) => (answer = resolve)));
    h.store.navigationCommitted(tabId, { url: 'https://late.test/', canGoBack: false, canGoForward: false });
    h.store.update(tabId, { loading: false });
    await vi.waitFor(() => expect(captures).toBe(2)); // in the staging window
    expect(view.bounds).toEqual({ x: 0, y: 0, width: R.width, height: R.height });
    zoom.factor = 2;
    h.manager.placeAgain(w as unknown as BrowserWindow);
    expect(view.bounds).toEqual({ x: 0, y: 0, width: R.width, height: R.height }); // still staged, at the stage's origin
    // a device-sized pane redrawn at the new factor sends a new rect meanwhile: recorded and acknowledged, the stage left be
    const moved = { x: 30, y: 40, width: 200, height: 100 };
    h.place(sender, tabId, 'p1', moved);
    expect(h.manager.placedOf(h.store.entry(tabId)!)).toMatchObject({ rect: moved });
    expect(view.bounds).toEqual({ x: 0, y: 0, width: R.width, height: R.height });
    answer(fakeImage(10));
    await vi.waitFor(() => expect(h.covered()).toHaveLength(1));
    expect(w.children.has(view)).toBe(true);
    expect(view.bounds).toEqual({ x: 60, y: 80, width: 400, height: 200 }); // the control: back in its window, the latest rect at 200 %
  });

  it('places nothing again for a released tab', () => {
    const zoom = { factor: 1 };
    const h = harness({ zoom });
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.place(sender, tabId, 'p1', null);
    const calls = view.calls.length;
    zoom.factor = 2;
    h.manager.placeAgain(w as unknown as BrowserWindow);
    expect(view.calls.length).toBe(calls);
  });
});

describe('the view manager: lastShownAt and the cap (Design §2)', () => {
  it('a showing stamps lastShownAt when it starts and when it ends, so the cap evicts the tab released first', () => {
    const h = harness();
    const { sender } = h.win();
    const x = h.loaded('https://x.test/');
    const y = h.loaded('https://y.test/');
    for (let i = 2; i < BROWSER_LOADED_TABS_MAX; i++) h.store.setControl(h.loaded(`https://${i}.test/`).tabId, 'agent'); // ineligible
    for (const { tab } of h.store.all()) h.store.update(tab.tabId, { loading: false });
    h.tick(1000);
    h.place(sender, x.tabId, 'px', R, true); // x claimed first
    h.tick(1000);
    h.place(sender, y.tabId, 'py', R, true);
    h.tick(1000);
    h.place(sender, y.tabId, 'py', null); // y released first
    h.tick(1000);
    h.place(sender, x.tabId, 'px', null); // x was on screen until now
    expect(h.store.entry(x.tabId)!.tab.lastShownAt).toBe('2026-10-06T12:00:04.000Z');
    expect(h.store.entry(y.tabId)!.tab.lastShownAt).toBe('2026-10-06T12:00:03.000Z');
    h.store.open({ appSessionId: A, url: 'https://new.test/', select: true });
    expect(h.store.entry(y.tabId)!.tab.suspended).toBe(true);
    expect(h.store.entry(x.tabId)!.tab.suspended).toBe(false);
  });

  it('a window\'s reload and its closing end the showings in it, stamped', () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const a = h.loaded('https://a.test/');
    const b = h.loaded('https://b.test/');
    h.place(one.sender, a.tabId, 'pa', R, true);
    h.place(two.sender, b.tabId, 'pb', R, true);
    h.tick(7000);
    one.w.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(h.store.entry(a.tabId)!.tab.lastShownAt).toBe('2026-10-06T12:00:07.000Z');
    h.tick(1000);
    two.w.emit('close');
    expect(h.store.entry(b.tabId)!.tab.lastShownAt).toBe('2026-10-06T12:00:08.000Z');
  });
});

describe('the view manager: a tab suspended unseen (perf-under-load M8, Design §4)', () => {
  it('a pane that claims it loads it again from its kept history, on screen; its owner\'s later reports load nothing more', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.store.update(tabId, { loading: false });
    expect(await h.store.suspendUnseen(tabId, 0)).toBe(true);
    expect(view.webContents.close).toHaveBeenCalled();
    const made = h.views.length;
    h.place(sender, tabId, 'p1', R, true);
    expect(h.views).toHaveLength(made + 1);
    const fresh = h.views.at(-1)!;
    expect(fresh.webContents.navigationHistory.restore).toHaveBeenCalledWith({ entries: [{ url: 'https://a.test/', title: 'A', pageState: 'state' }], index: 0 });
    expect(w.children.has(fresh)).toBe(true);
    expect(fresh.bounds).toEqual(R);
    h.store.navigationCommitted(tabId, { url: 'https://a.test/', canGoBack: false, canGoForward: false });
    expect(fresh.visible).toBe(true);
    h.place(sender, tabId, 'p1', { ...R, width: 320 });
    expect(h.views).toHaveLength(made + 1);
  });

  it('a tab the cap suspended, or one restored at launch, is not loaded by a claim: its page offers Load', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId } = h.loaded();
    h.store.suspend(tabId);
    const made = h.views.length;
    h.place(sender, tabId, 'p1', R, true);
    expect(h.views).toHaveLength(made);
    expect(h.store.entry(tabId)!.tab.suspended).toBe(true);
  });
});

describe('the view manager: shown (Design §3, §5)', () => {
  it('a load error or a crash hides the view until the next commit; a suspended tab has no view', () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.store.loadFailed(tabId, { url: 'http://127.0.0.1:1/', code: -102, description: 'ERR_CONNECTION_REFUSED', canGoBack: true, canGoForward: false });
    expect(view.visible).toBe(false);
    h.store.beginNavigation(tabId);
    expect(view.visible).toBe(false); // Chromium's error document is still there until the commit
    h.store.navigationCommitted(tabId, { url: 'https://a.test/', canGoBack: false, canGoForward: false });
    expect(view.visible).toBe(true);
    h.store.rendererGone(tabId, 'crashed');
    expect(view.visible).toBe(false);
    expect(shown(h.store.entry(tabId)!)).toBe(false);
  });

  it('suspending a placed tab removes its view from the window and keeps the placement', () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.store.suspend(tabId);
    expect(w.children.has(view)).toBe(false);
    expect(view.webContents.close).toHaveBeenCalled();
    expect(h.store.entry(tabId)!.tab.placedIn).toEqual({ paneId: 'p1', surface: 'panel' });
  });
});

describe('the view manager: cover (Design §3, Decision Log 4, 20)', () => {
  // cua #90: captured first, hidden after (hiding first left the pane empty until the still arrived)
  it('captures every placed view of the sender\'s window and no other, sends each its placeholder, then hides it', async () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const a = h.loaded('https://a.test/');
    const b = h.loaded('https://b.test/');
    const c = h.loaded('https://c.test/');
    h.place(one.sender, a.tabId, 'pa', R, true);
    h.place(one.sender, b.tabId, 'pb', { x: 400, y: 0, width: 100, height: 100 }, true);
    h.place(two.sender, c.tabId, 'pc', R, true);
    a.view.calls.length = 0;
    await h.manager.cover(true, one.sender);
    expect(a.view.visible).toBe(false);
    expect(b.view.visible).toBe(false);
    expect(c.view.visible).toBe(true);
    expect(a.view.calls).toEqual(['capture', 'visible false']); // captured on screen, then hidden
    expect(h.covered().map((p) => p.tabId).sort()).toEqual([a.tabId, b.tabId].sort());
    expect(h.covered()[0]!.placeholder).toMatch(/^data:image\/jpeg;base64,/);
    expect(h.store.entry(a.tabId)!.tab.covered).toBe(true);
    expect(h.store.entry(c.tabId)!.tab.covered).toBe(false);
    await h.manager.cover(false, one.sender);
    expect(a.view.visible).toBe(true);
    expect(b.view.visible).toBe(true);
    expect(h.store.entry(a.tabId)!.tab.covered).toBe(false);
  });

  it('resizes the capture to the view\'s CSS size and encodes JPEG at quality 80', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    const image = fakeImage(10);
    view.capture = async () => image;
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    expect(image.resize).toHaveBeenCalledWith({ width: 300, height: 200 });
    expect(image.toJPEG).toHaveBeenCalledWith(80);
  });

  it('a capture that throws, comes out empty, or exceeds 400 KiB yields a null placeholder', async () => {
    for (const capture of [
      async () => {
        throw new Error('Current display surface not available');
      },
      async () => fakeImage(10, true),
      async () => fakeImage(BROWSER_PLACEHOLDER_MAX_BYTES + 1),
    ]) {
      const h = harness();
      const { sender } = h.win();
      const { tabId, view } = h.loaded();
      view.capture = capture;
      h.place(sender, tabId, 'p1', R, true);
      await h.manager.cover(true, sender);
      expect(h.covered()).toEqual([{ tabId, placeholder: null }]);
    }
  });

  it('moves focus to the window\'s own page first when a covered view had it', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    view.focused = true;
    const order: string[] = [];
    w.webContents.focus.mockImplementation(() => {
      order.push('focus window');
      view.focused = false; // the window's own page took it
    });
    const setVisible = view.setVisible.bind(view);
    view.setVisible = (visible: boolean) => {
      order.push(`visible ${visible}`);
      setVisible(visible);
    };
    await h.manager.cover(true, sender);
    expect(order).toEqual(['focus window', 'visible false']);
  });

  it('moves focus to the window when a placed view that is not showing (its error page drawn) held it; never otherwise', async () => {
    const quiet = harness();
    const q = quiet.win();
    const shown = quiet.loaded();
    quiet.place(q.sender, shown.tabId, 'p1', R, true);
    await quiet.manager.cover(true, q.sender);
    expect(q.w.webContents.focus).not.toHaveBeenCalled(); // no placed page had the focus

    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    h.store.loadFailed(tabId, { url: 'http://127.0.0.1:1/', code: -102, description: 'ERR_CONNECTION_REFUSED', canGoBack: false, canGoForward: false });
    view.focused = true;
    await h.manager.cover(true, sender);
    expect(w.webContents.focus).toHaveBeenCalledTimes(1);
    expect(h.covered()).toEqual([]); // nothing was showing, so nothing is captured
  });

  it('a placeholder whose tab moved to another window during the capture is not sent', async () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const { tabId, view } = h.loaded();
    h.place(one.sender, tabId, 'p1', R, true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const pending = h.manager.cover(true, one.sender);
    h.place(two.sender, tabId, 'p2', R, true);
    answer(fakeImage(10));
    await pending;
    expect(h.covered()).toEqual([]);
    expect(view.visible).toBe(true);
  });

  it('a pane claiming while its window is covered stays hidden; a cover that lifts before the capture answers sends nothing', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    await h.manager.cover(true, sender);
    h.place(sender, tabId, 'p1', R, true);
    expect(view.visible).toBe(false);
    expect(h.store.entry(tabId)!.tab.covered).toBe(true);
    await h.manager.cover(false, sender);
    expect(view.visible).toBe(true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const pending = h.manager.cover(true, sender);
    await h.manager.cover(false, sender);
    answer(fakeImage(10));
    await pending;
    expect(h.covered()).toEqual([]);
    expect(view.visible).toBe(true);
  });

  it('a placed view whose page closed itself (its webContents destroyed) does not break the window\'s cover', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const gone = h.loaded('https://gone.test/');
    const live = h.loaded('https://live.test/');
    h.place(sender, gone.tabId, 'p1', R, true);
    h.place(sender, live.tabId, 'p2', { ...R, x: 400 }, true);
    gone.view.destroyed = true;
    gone.view.capture = () => Promise.reject(new TypeError('Object has been destroyed'));
    await h.manager.cover(true, sender);
    expect(live.view.visible).toBe(false);
    expect(gone.view.visible).toBe(false);
    expect(w.webContents.focus).not.toHaveBeenCalled();
    expect(h.covered()).toHaveLength(2);
    expect(h.covered()).toContainEqual({ tabId: gone.tabId, placeholder: null });
    expect(h.covered()).toContainEqual({ tabId: live.tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) });
  });

  it('a tab dropped because its page closed itself leaves its window, its view never touched through the destroyed contents', () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    view.destroyed = true;
    h.store.pageClosed(tabId);
    expect(h.store.entry(tabId)).toBeUndefined();
    expect(w.children.has(view)).toBe(false);
    expect(view.webContents.close).not.toHaveBeenCalled();
  });

  it('a second cover while covered changes nothing and keeps the first cover\'s placeholder', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const first = h.manager.cover(true, sender);
    await h.manager.cover(true, sender);
    answer(fakeImage(10));
    await first;
    expect(h.covered()).toEqual([{ tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) }]);
    expect(view.calls.filter((c) => c === 'capture')).toHaveLength(1);
  });
});

// cua #90: the pane never shows a hole while a layer covers the page
describe('the view manager: the cover\'s still (cua board #90)', () => {
  it('keeps a page on screen, already listed covered, until its still is sent; hides it only after', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const pending = h.manager.cover(true, sender);
    expect(view.visible).toBe(true); // the page stays up while it is captured
    expect(h.store.entry(tabId)!.tab.covered).toBe(true); // the pane keeps the still it is about to get
    h.store.update(tabId, { title: 'meanwhile' }); // any other change meanwhile keeps it up too
    expect(view.visible).toBe(true);
    answer(fakeImage(10));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.covered()).toHaveLength(1);
    expect(view.visible).toBe(true); // the frames the pane needs to draw the still
    await pending;
    expect(view.visible).toBe(false);
    expect(view.calls.slice(-2)).toEqual(['capture', 'visible false']);
  });

  // Chromium's compositor now and then refuses a copy of a page on screen (capturePage rejects with UnknownVizError; the
  // hosted Macs, 2026-10-26): the page stays up and is captured again, so the pane gets its still rather than a hole.
  it('a page on screen whose capture failed is captured again while it stays up, then hidden behind its still', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let captures = 0;
    view.capture = () => (++captures === 1 ? Promise.reject(new Error('UnknownVizError')) : Promise.resolve(fakeImage(10)));
    view.calls.length = 0;
    await h.manager.cover(true, sender);
    expect(h.covered()).toEqual([{ tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) }]);
    expect(view.calls).toEqual(['capture', 'capture', 'visible false']);
    expect(view.visible).toBe(false);
  });

  it('a page whose captures keep failing is hidden without a still after its retries, never left over the layer', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    view.capture = () => Promise.reject(new Error('UnknownVizError'));
    view.calls.length = 0;
    await h.manager.cover(true, sender);
    expect(h.covered()).toEqual([{ tabId, placeholder: null }]);
    expect(view.calls.filter((c) => c === 'capture').length).toBeGreaterThan(1);
    expect(view.calls.at(-1)).toBe('visible false');
  });

  it('a still too large for the pane is not taken again: the page hides at once without one', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    view.capture = async () => fakeImage(BROWSER_PLACEHOLDER_MAX_BYTES + 1);
    view.calls.length = 0;
    await h.manager.cover(true, sender);
    expect(h.covered()).toEqual([{ tabId, placeholder: null }]);
    expect(view.calls).toEqual(['capture', 'visible false']);
  });

  it('a cover lifted between a failed capture and its retry leaves the page up and sends nothing', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let captures = 0;
    view.capture = () => (++captures === 1 ? Promise.reject(new Error('UnknownVizError')) : Promise.resolve(fakeImage(10)));
    const pending = h.manager.cover(true, sender);
    await vi.waitFor(() => expect(captures).toBe(1));
    await h.manager.cover(false, sender);
    await pending;
    expect(captures).toBe(1);
    expect(h.covered()).toEqual([]);
    expect(view.visible).toBe(true);
  });

  it('a cover lifted while the still is taken leaves the page up and sends nothing', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const pending = h.manager.cover(true, sender);
    await h.manager.cover(false, sender);
    answer(fakeImage(10));
    await pending;
    expect(h.covered()).toEqual([]);
    expect(view.visible).toBe(true);
    expect(h.store.entry(tabId)!.tab.covered).toBe(false);
  });

  it('a page that commits under the cover gets its still once its load stopped, captured hidden', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId } = h.store.open({ appSessionId: A, url: 'https://late.test/', select: true }).tab;
    const view = h.views.at(-1)!;
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    expect(h.covered()).toEqual([]); // nothing on screen to capture yet
    h.store.navigationCommitted(tabId, { url: 'https://late.test/', canGoBack: false, canGoForward: false });
    expect(view.calls).not.toContain('capture'); // still loading
    h.store.update(tabId, { loading: false });
    await vi.waitFor(() => expect(h.covered()).toEqual([{ tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) }]));
    expect(view.visible).toBe(false);
    h.store.update(tabId, { title: 'again' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.calls.filter((c) => c === 'capture')).toHaveLength(1); // once per cover
  });

  it('a still from an earlier cover never hides the page a newer cover is still capturing', async () => {
    const h = harness();
    const { sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    const answers: ((image: unknown) => void)[] = [];
    view.capture = () => new Promise((resolve) => answers.push(resolve));
    const first = h.manager.cover(true, sender); // a menu opens
    await h.manager.cover(false, sender); // it closes
    const second = h.manager.cover(true, sender); // as another opens
    answers[0]!(fakeImage(10)); // the first cover's capture answers late
    await first;
    expect(view.visible).toBe(true); // still up: the second cover's still is not in the pane yet
    expect(h.covered()).toEqual([]);
    answers[1]!(fakeImage(10));
    await second;
    expect(h.covered()).toEqual([{ tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) }]);
    expect(view.visible).toBe(false);
  });

  it('a page clicked while it stayed up for its capture gives the focus back to the window when it hides', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    let answer!: (image: unknown) => void;
    view.capture = () => new Promise((resolve) => (answer = resolve));
    const pending = h.manager.cover(true, sender);
    expect(w.webContents.focus).not.toHaveBeenCalled(); // the page did not hold it at the cover
    view.focused = true; // a click on the page, still on top during the capture
    answer(fakeImage(10));
    await pending;
    expect(view.visible).toBe(false);
    expect(w.webContents.focus).toHaveBeenCalledTimes(1);
  });

  it('a staged capture whose staging window closed meanwhile (the app quitting) settles without throwing', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId } = h.store.open({ appSessionId: A, url: 'https://late.test/', select: true }).tab;
    const view = h.views.at(-1)!;
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    let captures = 0;
    let answer!: (image: unknown) => void;
    view.capture = () => (++captures === 1 ? Promise.resolve(fakeImage(10, true)) : new Promise((resolve) => (answer = resolve)));
    stages.length = 0;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.store.navigationCommitted(tabId, { url: 'https://late.test/', canGoBack: false, canGoForward: false });
    h.store.update(tabId, { loading: false });
    await vi.waitFor(() => expect(captures).toBe(2)); // in the staging window
    stages[0]!.destroyed = true; // Electron closed it on quit
    answer(fakeImage(10));
    await vi.waitFor(() => expect(h.covered()).toHaveLength(1));
    expect(warn).not.toHaveBeenCalled();
    expect(w.children.has(view)).toBe(true);
    expect(view.visible).toBe(false);
    warn.mockRestore();
  });

  it('a page that never painted is captured in a hidden staging window, then put back in its window, hidden, at its rect', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId } = h.store.open({ appSessionId: A, url: 'https://late.test/', select: true }).tab;
    const view = h.views.at(-1)!;
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    let captures = 0;
    view.capture = async () => fakeImage(10, ++captures === 1); // empty while it never painted, then the page
    stages.length = 0;
    view.calls.length = 0;
    h.store.navigationCommitted(tabId, { url: 'https://late.test/', canGoBack: false, canGoForward: false });
    h.store.update(tabId, { loading: false });
    await vi.waitFor(() => expect(h.covered()).toEqual([{ tabId, placeholder: expect.stringMatching(/^data:image\/jpeg;base64,/) }]));
    expect(stages).toHaveLength(1);
    expect(stages[0]!.options).toEqual({ show: false, width: R.width, height: R.height });
    expect(stages[0]!.destroyed).toBe(true);
    expect(view.calls).toEqual(['capture', 'staged', 'bounds 0,0,300,200', 'visible true', 'capture', 'unstaged', 'visible false', `bounds ${R.x},${R.y},${R.width},${R.height}`]);
    expect(w.children.has(view)).toBe(true);
    expect(view.visible).toBe(false);
    expect(h.store.entry(tabId)!.tab.covered).toBe(true);
  });
});

// cua #90: an extension's popup view sits above the page views of its window; it is told when a page view joins a window
// (and would rise above it) and when the window's cover goes on (and it must close)
describe('the view manager: what the extension popup hears (cua #90)', () => {
  it('tells its listeners each time a page view is added to a window: a first claim, a move, a view made for a placed tab, a page back from staging', async () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const added: number[] = [];
    h.manager.onViewAdded((win) => void added.push(win.id));
    const { tabId } = h.loaded();
    h.place(one.sender, tabId, 'p1', R, true);
    h.place(one.sender, tabId, 'p1', { ...R, x: 40 }); // a move within its window adds nothing
    h.place(two.sender, tabId, 'p2', R, true);
    expect(added).toEqual([one.w.id, two.w.id]);
    const late = h.store.open({ appSessionId: A, url: null, select: true }).tab.tabId;
    h.place(one.sender, late, 'p3', R, true);
    h.store.load(late, 'https://late.test/');
    expect(added).toEqual([one.w.id, two.w.id, one.w.id]);
    // a page that never painted, staged for its still and put back in its window
    await h.manager.cover(true, one.sender);
    const view = h.views.at(-1)!;
    let captures = 0;
    view.capture = async () => fakeImage(10, ++captures === 1);
    h.store.navigationCommitted(late, { url: 'https://late.test/', canGoBack: false, canGoForward: false });
    h.store.update(late, { loading: false });
    await vi.waitFor(() => expect(h.covered()).toHaveLength(1));
    expect(added).toEqual([one.w.id, two.w.id, one.w.id, one.w.id]);
  });

  it('tells the cover the moment it goes on, before the still is taken and the page hidden, and answers whether a window is covered', async () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    const heard: { window: number; visible: boolean; captured: boolean; covered: boolean }[] = [];
    h.manager.onCovered((win) => void heard.push({ window: win.id, visible: view.visible, captured: view.calls.includes('capture'), covered: h.manager.isCovered(win.id) }));
    expect(h.manager.isCovered(w.id)).toBe(false);
    const pending = h.manager.cover(true, sender);
    expect(heard).toEqual([{ window: w.id, visible: true, captured: false, covered: true }]);
    await pending;
    await h.manager.cover(true, sender); // already covered: not told again
    await h.manager.cover(false, sender);
    expect(h.manager.isCovered(w.id)).toBe(false);
    expect(heard).toHaveLength(1);
  });
});

describe('the view manager: windows (Design §3 "reloading or crashing", §15)', () => {
  it('the app renderer\'s reload clears that window\'s cover and owners and hides its views, and no other window\'s', async () => {
    const h = harness();
    const one = h.win();
    const two = h.win();
    const a = h.loaded('https://a.test/');
    const c = h.loaded('https://c.test/');
    h.place(one.sender, a.tabId, 'pa', R, true);
    h.place(two.sender, c.tabId, 'pc', R, true);
    await h.manager.cover(true, one.sender);
    await h.manager.cover(true, two.sender);
    const page = 'file:///app/out/renderer/index.html';
    one.w.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: page });
    expect(h.store.entry(a.tabId)!.tab.placedIn).not.toBeNull(); // a same-document navigation is not a reload
    one.w.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'file:///Users/me/dropped.png' });
    expect(h.store.entry(a.tabId)!.tab).toMatchObject({ placedIn: { paneId: 'pa' }, covered: true }); // one will-navigate refuses
    one.w.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: page });
    expect(h.store.entry(a.tabId)!.tab).toMatchObject({ placedIn: null, covered: false });
    expect(a.view.visible).toBe(false);
    expect(one.w.children.has(a.view)).toBe(true); // still attached, hidden
    expect(h.store.entry(c.tabId)!.tab).toMatchObject({ placedIn: { paneId: 'pc' }, covered: true });
    // the fresh renderer's pane claims again, uncovered
    h.place(one.sender, a.tabId, 'pa2', R, true);
    expect(a.view.visible).toBe(true);
    two.w.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(h.store.entry(c.tabId)!.tab).toMatchObject({ placedIn: null, covered: false });
  });

  it('a closing window detaches its views; the tabs live on unplaced', () => {
    const h = harness();
    const { w, sender } = h.win();
    const { tabId, view } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    w.emit('close');
    expect(w.children.has(view)).toBe(false);
    expect(view.webContents.close).not.toHaveBeenCalled();
    expect(h.store.entry(tabId)!.tab.placedIn).toBeNull();
    const other = h.win();
    h.place(other.sender, tabId, 'p2', R, true);
    expect(other.w.children.has(view)).toBe(true);
    expect(view.visible).toBe(true);
  });
});

describe('focus emulation (Design §3, Decision Log 1; M0: off)', () => {
  it('the flag defaults to off and MAWS_BROWSER_FOCUS_EMULATION overrides it', () => {
    expect(focusEmulationMode({})).toBe('off');
    expect(focusEmulationMode({ MAWS_BROWSER_FOCUS_EMULATION: '1' })).toBe('on');
    expect(focusEmulationMode({ MAWS_BROWSER_FOCUS_EMULATION: '0' })).toBe('off');
    expect(focusEmulationMode({ MAWS_BROWSER_FOCUS_EMULATION: 'yes' })).toBe('off');
  });

  it('off: never asked', async () => {
    const h = harness({ focus: 'off' });
    const { sender } = h.win();
    const { tabId } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    await h.manager.cover(true, sender);
    expect(h.focusCalls).toEqual([]);
  });

  it('on: enabled while the view shows, disabled while covered, unplaced, or its window minimized', async () => {
    const h = harness({ focus: 'on' });
    const { w, sender } = h.win();
    const { tabId } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    expect(h.focusCalls).toEqual([[tabId, true]]);
    expect(h.manager.focusEmulationWanted(h.store.entry(tabId)!)).toBe(true); // what a navigation re-sends (visibility.ts)
    await h.manager.cover(true, sender);
    await h.manager.cover(false, sender);
    w.minimized = true;
    w.emit('minimize');
    w.minimized = false;
    w.emit('restore');
    h.place(sender, tabId, 'p1', null);
    expect(h.focusCalls).toEqual([
      [tabId, true],
      [tabId, false],
      [tabId, true],
      [tabId, false],
      [tabId, true],
      [tabId, false],
    ]);
    expect(h.manager.focusEmulationWanted(h.store.entry(tabId)!)).toBe(false);
  });

  it('on: the window\'s hide and show re-evaluate it', () => {
    const h = harness({ focus: 'on' });
    const { w, sender } = h.win();
    const { tabId } = h.loaded();
    h.place(sender, tabId, 'p1', R, true);
    w.shownOnScreen = false;
    w.emit('hide');
    w.shownOnScreen = true;
    w.emit('show');
    expect(h.focusCalls).toEqual([
      [tabId, true],
      [tabId, false],
      [tabId, true],
    ]);
  });
});

describe('createTabView: the page\'s webPreferences (Design §3, §14)', () => {
  it('builds a view in the tab\'s prepared partition, sandboxed, isolated, without Node, naming no preload (the partition\'s)', () => {
    const session = vi.fn();
    const make = createTabView({ session } as never);
    const view = make({ partition: 'persist:maws-chrome-Profile 1' } as never) as unknown as { options: unknown };
    expect(session).toHaveBeenCalledWith('persist:maws-chrome-Profile 1');
    expect(view.options).toEqual({
      webPreferences: {
        partition: 'persist:maws-chrome-Profile 1',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: true,
        safeDialogs: true,
      },
    });
    // safeDialogs: a page's dialog loop is offered Chrome's "prevent additional dialogs"; adopted children get these too.
    // No preload: the session's registration runs it, and naming it here as well would run it twice in every tab
    // (Decision Log 56); nodeIntegrationInSubFrames is left off, so no subframe runs it.
    const preferences = tabWebPreferences();
    expect(preferences).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: true, safeDialogs: true });
    expect(preferences).not.toHaveProperty('preload');
    expect(preferences).not.toHaveProperty('nodeIntegrationInSubFrames');
  });

  it('adopts a window.open child\'s own webContents (its preferences came through the open handler\'s override)', () => {
    const child = { id: 7, setWebRTCIPHandlingPolicy: vi.fn() }; // P3-F1: a webContents has the policy's setter
    const view = createTabView({ session: vi.fn() } as never)({ partition: DEFAULT_PARTITION } as never, child as never) as unknown as { options: unknown };
    expect(view.options).toEqual({ webContents: child });
  });

  // P3-F1 (docs/doperpowers/ledgers/2026-10-17-P3-F1.md): main turns WebRtcHideLocalIpsWithMdns off app-wide
  // (chromium-features.ts), so a page's host candidates are no longer hidden behind .local names; every tab's webContents
  // therefore gathers only on the default route's public interface, which keeps a site's WebRTC working and puts no local
  // address in its candidates. Through the store's own tab setup, as index.ts wires it.
  const tabStore = () =>
    new TabStore({ emit: () => {}, createView: createTabView({ session: vi.fn() } as never), resolvePartition: () => DEFAULT_PARTITION, schedule: () => {}, now: () => 0 });

  it('gives a new tab\'s page the default-public-interface WebRTC policy before its first load', () => {
    const store = tabStore();
    const { tabId } = store.open({ appSessionId: A, url: 'https://a.test/', select: true }).tab;
    const page = store.entry(tabId)!.view!.webContents as unknown as ReturnType<typeof fakePage>;
    expect(page.calls).toEqual(['policy default_public_interface_only', 'load https://a.test/']);
  });

  it('gives an adopted window.open child the same policy, on Chromium\'s child itself, before the adoption returns', () => {
    const store = tabStore();
    const opener = store.entry(store.open({ appSessionId: A, url: 'https://a.test/', select: true }).tab.tabId)!;
    const child = fakePage();
    const adopted = store.adoptChild(opener, { url: 'https://b.test/', select: true, webContents: child as never });
    expect(adopted.view!.webContents).toBe(child);
    expect(child.calls, 'Chromium navigates the child itself, after createWindow returns').toEqual(['policy default_public_interface_only']);
  });
});

describe('registerBrowserPreload: the browser preload is the partition session\'s (Decision Log 56)', () => {
  // A session as Electron keeps its preloads: a repeated id throws ("Cannot register preload script with existing ID").
  const fakeSession = () => {
    const scripts: { id: string; type: string; filePath: string }[] = [];
    return {
      scripts,
      getPreloadScripts: vi.fn(() => [...scripts]),
      registerPreloadScript: vi.fn((script: { id?: string; type: string; filePath: string }) => {
        if (scripts.some((known) => known.id === script.id)) throw new Error(`Cannot register preload script with existing ID '${script.id}'`);
        scripts.push({ id: script.id ?? 'random', type: script.type, filePath: script.filePath });
        return script.id;
      }),
    };
  };

  it('registers the built browser preload for frames, under its own id, at the path the views used', () => {
    const ses = fakeSession();
    registerBrowserPreload(ses as never);
    expect(ses.scripts).toEqual([{ id: 'maws-browser', type: 'frame', filePath: BROWSER_PRELOAD }]);
    expect(BROWSER_PRELOAD).toMatch(/^\/.*\/preload\/browser\.js$/); // absolute (Electron refuses a relative path), beside index.js
  });

  it('is a no-op for a session that already has it, and once per session', () => {
    const one = fakeSession();
    const two = fakeSession();
    registerBrowserPreload(one as never, '/out/preload/browser.js');
    registerBrowserPreload(one as never, '/out/preload/browser.js');
    registerBrowserPreload(two as never, '/out/preload/browser.js');
    expect(one.registerPreloadScript).toHaveBeenCalledTimes(1);
    expect([one.scripts, two.scripts]).toEqual([[{ id: 'maws-browser', type: 'frame', filePath: '/out/preload/browser.js' }], [{ id: 'maws-browser', type: 'frame', filePath: '/out/preload/browser.js' }]]);
  });

  it('leaves a session\'s other preloads alone', () => {
    const ses = fakeSession();
    ses.scripts.push({ id: 'e4x-other', type: 'frame', filePath: '/other.js' });
    registerBrowserPreload(ses as never, '/out/preload/browser.js');
    expect(ses.scripts.map((script) => script.id)).toEqual(['e4x-other', 'maws-browser']);
  });
});

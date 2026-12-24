import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents, WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_LOADED_TABS_MAX, DEFAULT_PARTITION } from '@shared/browser/tab';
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
const { ViewManager, createTabView, shown, tabWebPreferences } = await import('./view');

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
  isDestroyed = () => false;
}

// U6b-5b (placement 1): `zoom` is the app windows' factor, read by the manager at each placement (main's `zoomOf`)
function harness(options: { zoom?: { factor: number } } = {}) {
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
  let clock = Date.parse('2026-10-06T12:00:00.000Z');
  const manager = new ViewManager({
    store,
    emit,
    windowOf: (sender) => (senders.get(sender) as unknown as BrowserWindow) ?? null,
    focusEmulation: 'off',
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
  return { store, manager, views, win, loaded, place, covered, tick };
}

const R = { x: 10, y: 20, width: 300, height: 200 };

describe('the view manager: placement (E4a Design §3, Decision Log 22)', () => {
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
});

// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, placement 1; decision 27): the pane reports
// its rect in the window's CSS pixels, and `setBounds` takes window points.
describe('the view manager: the app window’s zoom (U6b-5b, placement 1)', () => {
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
});

describe('the view manager: a tab suspended unseen (perf-under-load M8, Design §4)', () => {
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

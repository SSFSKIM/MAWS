import type { WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_HANDBACK_IDLE_MS, BROWSER_IDLE_SUSPEND_MS, BROWSER_LOADED_TABS_MAX, DEFAULT_PARTITION, type BrowserTab } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { PersistedTabSchema } from './persist'; // U12a
import { TabStore, type TabEntry } from './tabs';

const A = 'App-A' as AppSessionId;
const B = 'App-B' as AppSessionId;

// A WebContentsView as the store uses it: a webContents that loads and closes.
function fakeView() {
  const webContents = {
    loadURL: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
    close: vi.fn(),
    isDestroyed: () => false,
    // perf-under-load M8: the unseen suspension's reads, and the return's restore of the history it kept
    isCurrentlyAudible: () => false,
    executeJavaScriptInIsolatedWorld: vi.fn<(world: number, scripts: { code: string }[]) => Promise<unknown>>(() => Promise.resolve([0, 900])),
    url: '',
    getURL: () => webContents.url,
    finished: [] as (() => void)[],
    once: vi.fn((event: string, listener: () => void) => void (event === 'did-finish-load' && webContents.finished.push(listener))),
    navigationHistory: {
      getAllEntries: vi.fn(() => [
        { url: 'https://a.test/one', title: 'One', pageState: 'one-state' },
        { url: 'https://a.test/two', title: 'Two', pageState: 'two-state' },
      ]),
      getActiveIndex: vi.fn(() => 1),
      restore: vi.fn<(options: { entries: unknown[]; index?: number }) => Promise<void>>(() => Promise.resolve()),
    },
  };
  return { webContents } as unknown as WebContentsView & { webContents: typeof webContents };
}

function harness(options: { restored?: ConstructorParameters<typeof TabStore>[0]['restored']; fileBroken?: boolean; createView?: (tab: BrowserTab) => WebContentsView; driven?: (tabId: string) => boolean; reloadForAgent?: (tabId: string) => boolean } = {}) {
  const emitted: { name: EventName; payload: unknown }[] = [];
  const views: ReturnType<typeof fakeView>[] = [];
  let clock = Date.parse('2026-10-06T12:00:00.000Z');
  let ids = 0;
  const store = new TabStore({
    emit: <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload }),
    createView:
      options.createView ??
      (() => {
        const view = fakeView();
        views.push(view);
        return view;
      }),
    resolvePartition: () => DEFAULT_PARTITION,
    restored: options.restored,
    fileBroken: options.fileBroken,
    now: () => clock,
    newTabId: () => `b_${(++ids).toString(16).padStart(12, '0')}`,
    schedule: () => {},
    driven: options.driven,
    reloadForAgent: options.reloadForAgent,
  });
  const notices = () => emitted.filter((e) => e.name === 'browser.notice').map((e) => e.payload as EventPayload<'browser.notice'>);
  const tick = (ms: number) => void (clock += ms);
  const entry = (tabId: string) => store.entry(tabId) as TabEntry;
  return { store, views, notices, tick, entry };
}

const open = (h: ReturnType<typeof harness>, url: string | null, more: { appSessionId?: AppSessionId; select?: boolean; reuse?: 'url' } = {}) =>
  h.store.open({ appSessionId: more.appSessionId ?? A, url, select: more.select ?? true, reuse: more.reuse });

// U12a: show_pane's open (the window's `browser.tabs.open` with `reload`)
const show = (h: ReturnType<typeof harness>, url: string, more: { requestId?: string } = {}) =>
  h.store.open({ appSessionId: A, url, select: true, reuse: 'url', reload: true, ...(more.requestId !== undefined && { requestId: more.requestId }) });

describe('TabStore: opening (E4a Design §2)', () => {
  // RW9 F5
  it('gives the selection back to the page a form is in when the new tab it was not sent in closes; any other close gives it to the neighbour', () => {
    const h = harness();
    const opener = open(h, 'https://a.test/').tab;
    open(h, 'https://b.test/');
    const from = () => h.store.open({ appSessionId: A, url: 'https://c.test/', select: true, opener: h.entry(opener.tabId) }).tab.tabId;
    const unsent = from();
    h.store.update(unsent, { failed: { message: 'm', unsent: 'part' } });
    h.store.close(unsent);
    expect(h.store.list(A).selected[A]).toBe(opener.tabId);
    h.store.close(from());
    expect(h.store.list(A).selected[A]).not.toBe(opener.tabId);
  });

  it('reuse "url" selects the session\'s tab at the same normalised URL and loads it when it is suspended', () => {
    const h = harness({
      restored: {
        tabs: [{ tabId: 'b_aaaaaaaaaaaa', appSessionId: A, partition: DEFAULT_PARTITION, url: 'https://wikipedia.org/', title: 'W', favicon: null, zoom: 1, createdAt: 't', lastShownAt: 't' }],
        selected: {},
      },
    });
    const other = open(h, 'https://example.com/', { select: true }).tab;
    const { tab, reused } = open(h, 'https://WIKIPEDIA.org', { reuse: 'url' });
    expect(reused).toBe(true);
    expect(tab.tabId).toBe('b_aaaaaaaaaaaa');
    expect(tab).toMatchObject({ suspended: false, loading: true });
    expect(h.store.list(A).selected[A]).toBe('b_aaaaaaaaaaaa');
    expect(other.tabId).not.toBe(tab.tabId);
    // another session's tab at that URL is never reused (P-21)
    expect(open(h, 'https://wikipedia.org/', { appSessionId: B, reuse: 'url' }).reused).toBe(false);
  });
});

// U12a (M1; Interfaces §B's table): `show_pane` on an address already open reloads the tab unless the person is using it
// (`personUses`), and says which happened. The reload itself is the navigator's (`reloadForAgent`; navigation.test.ts).
describe('TabStore: show_pane’s open, with reload (U12a)', () => {
  const reloading = () => {
    const reloads: string[] = [];
    const h = harness({ reloadForAgent: (tabId) => (reloads.push(tabId), true) });
    return { h, reloads };
  };
  const loaded = (h: ReturnType<typeof harness>, url = 'https://a.test/page') => open(h, url).tab.tabId;
  const human = (h: ReturnType<typeof harness>, tabId: string, agoMs: number) => h.entry(tabId).input.emit({ kind: 'key', source: 'human', at: Date.parse('2026-10-06T12:00:00.000Z') - agoMs });

  it('loaded, and the person’s input within three seconds: selected, nothing reloaded, kept', () => {
    const { h, reloads } = reloading();
    const tabId = loaded(h);
    loaded(h, 'https://other.test/');
    human(h, tabId, BROWSER_HANDBACK_IDLE_MS - 1);
    expect(show(h, 'https://a.test/page')).toMatchObject({ reused: true, page: 'kept', tab: { tabId } });
    expect(h.store.list(A).selected[A]).toBe(tabId);
    expect(reloads).toEqual([]);
  });

  it('a repeated request id answers the first call’s tab and page and commands no second reload; a new id reloads again', () => {
    const { h, reloads } = reloading();
    const tabId = loaded(h);
    const first = show(h, 'https://a.test/page', { requestId: 'r1' });
    const second = show(h, 'https://a.test/page', { requestId: 'r1' });
    expect(first).toMatchObject({ page: 'reloaded', tab: { tabId } });
    expect(second).toEqual({ tab: expect.objectContaining({ tabId }), reused: true, page: 'reloaded' });
    expect(reloads).toEqual([tabId]);
    const opened = show(h, 'https://b.test/', { requestId: 'r2' });
    expect(show(h, 'https://b.test/', { requestId: 'r2' })).toEqual({ tab: expect.objectContaining({ tabId: opened.tab.tabId }), reused: true, page: 'opened' });
    expect(show(h, 'https://a.test/page', { requestId: 'r3' }).page).toBe('reloaded');
    expect(reloads).toEqual([tabId, tabId]);
  });
});

describe('TabStore: closing and selecting', () => {
  it('close destroys the view, drops the entry and selects the next tab, else the previous', () => {
    const h = harness();
    const t1 = open(h, 'https://1.test/').tab;
    const t2 = open(h, 'https://2.test/').tab;
    const t3 = open(h, 'https://3.test/').tab;
    const destroying = vi.fn();
    h.store.onViewDestroying(destroying);
    h.store.select(A, t2.tabId);
    h.store.close(t2.tabId);
    expect(h.views[1]!.webContents.close).toHaveBeenCalled();
    expect(destroying).toHaveBeenCalledWith(expect.objectContaining({ tab: expect.objectContaining({ tabId: t2.tabId }) }));
    expect(h.store.entry(t2.tabId)).toBeUndefined();
    expect(h.store.list(A).selected[A]).toBe(t3.tabId); // the next
    h.store.close(t3.tabId);
    expect(h.store.list(A).selected[A]).toBe(t1.tabId); // the previous
    h.store.close(t1.tabId);
    expect(h.store.list(A)).toEqual({ tabs: [], selected: { [A]: null } });
  });
});

describe('TabStore: the loaded-tab cap (Design §2, Decision Log 6)', () => {
  const fill = (h: ReturnType<typeof harness>) => {
    const tabs: BrowserTab[] = [];
    for (let i = 0; i < BROWSER_LOADED_TABS_MAX; i++) {
      tabs.push(open(h, `https://${i}.test/`).tab);
      h.tick(1000);
    }
    return tabs;
  };

  it('opening past the count suspends the least recently shown eligible tab, with no notice', () => {
    const h = harness();
    const tabs = fill(h);
    for (const t of tabs) h.store.update(t.tabId, { loading: false });
    h.store.update(tabs[0]!.tabId, { lastShownAt: '2026-10-06T13:00:00.000Z' }); // shown recently: not the victim
    h.store.update(tabs[2]!.tabId, { placedIn: { paneId: 'p', surface: 'panel' } }); // placed: protected
    h.store.setControl(tabs[3]!.tabId, 'agent'); // the agent's: protected
    h.store.update(tabs[4]!.tabId, { download: { name: 'f', state: 'progressing', received: 1, total: 2, path: null } }); // downloading
    const added = open(h, 'https://new.test/', { appSessionId: B }).tab;
    expect(added.suspended).toBe(false);
    const victim = h.store.entry(tabs[1]!.tabId)!;
    expect(victim.view).toBeNull();
    expect(victim.tab).toMatchObject({ suspended: true, url: 'https://1.test/', loading: false, memoryKiB: null });
    expect(h.views[1]!.webContents.close).toHaveBeenCalled();
    // the word cut (T462): the unloaded tab's greyed chip says it; the opened tab loaded, so nothing is told on it
    expect(h.notices()).toEqual([]);
  });

  it('cua #103: caps protect takeover grace, renewed input, placement, leases and other active resources', () => {
    const driven = new Set<string>();
    const h = harness({ driven: (tabId) => driven.has(tabId) });
    const entries = fill(h).map(({ tabId }) => {
      h.store.update(tabId, { loading: false });
      h.store.setControl(tabId, 'human');
      return h.entry(tabId);
    });
    expect(h.store.capVictim()).toBeUndefined();
    expect(h.store.hasRoomForView()).toBe(false);
    h.tick(BROWSER_HANDBACK_IDLE_MS - 1);
    expect(h.store.capVictim()).toBeUndefined();
    h.tick(1);
    const [recent, placed, leased, loading, downloading, acting, eligible, next] = entries;
    recent!.input.emit({ kind: 'wheel', source: 'human', at: Date.parse(recent!.tab.controlSince) + BROWSER_HANDBACK_IDLE_MS });
    h.store.update(placed!.tab.tabId, { placedIn: { paneId: 'p', surface: 'panel' } });
    driven.add(leased!.tab.tabId);
    h.store.update(loading!.tab.tabId, { loading: true });
    h.store.update(downloading!.tab.tabId, { download: { name: 'f', state: 'progressing', received: 1, total: 2, path: null } });
    h.store.setControl(acting!.tab.tabId, 'agent');
    expect(h.store.capVictim()?.tab.tabId).toBe(eligible!.tab.tabId);
    expect(h.store.capVictim(eligible!)?.tab.tabId).toBe(next!.tab.tabId); // the spared tab remains protected too
    expect(h.store.hasRoomForView()).toBe(true);
    const added = open(h, 'https://new.test/').tab;
    expect(added.suspended).toBe(false);
    expect(eligible!.view).toBeNull();
    expect(entries.slice(0, 6).every((entry) => entry.view !== null)).toBe(true);
  });

  it('with no eligible victim a commanded open opens suspended, its URL kept, and nothing is closed', () => {
    const h = harness();
    fill(h); // all twelve still loading
    const added = open(h, 'https://new.test/').tab;
    expect(added).toMatchObject({ suspended: true, url: 'https://new.test/', loading: false });
    expect(h.store.entry(added.tabId)!.view).toBeNull();
    expect(h.views.every((v) => v.webContents.close.mock.calls.length === 0)).toBe(true);
    expect(h.store.loadedCount()).toBe(BROWSER_LOADED_TABS_MAX);
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: added.tabId, kind: 'tabsCap', count: BROWSER_LOADED_TABS_MAX }]);
  });
});

describe('TabStore: restore (G4) and the view hooks', () => {
  it('a broken tabs file is announced once, to the first session that lists or opens', () => {
    const h = harness({ fileBroken: true });
    h.store.list();
    expect(h.notices()).toEqual([]); // no session named yet
    h.store.list(B);
    h.store.list(A);
    open(h, null);
    expect(h.notices()).toEqual([{ appSessionId: B, tabId: null, kind: 'tabsFileBroken' }]);
  });
});

// U12a (the UX wave's U12, l9-browser-delivery-06; Interfaces §D): the tab's device size, main's and never persisted
describe('TabStore: the device size (U12a)', () => {
  const MOBILE = { width: 375, height: 812 };

  it('the file written with a Mobile tab has exactly the keys build F’s reader knows', () => {
    // build F (`f1852de3a`) reads tabs.json strictly, with these ten keys (`forward` only for a forwarded port's tab)
    const KNOWN = ['tabId', 'appSessionId', 'partition', 'url', 'title', 'favicon', 'zoom', 'createdAt', 'lastShownAt', 'forward'];
    expect(Object.keys(PersistedTabSchema.shape)).toEqual(KNOWN);
    const h = harness();
    const t = open(h, 'https://a.test/').tab;
    h.store.setViewport(t.tabId, MOBILE);
    const [kept] = h.store.snapshot().tabs;
    expect(Object.keys(kept!)).toEqual(KNOWN.filter((key) => key !== 'forward'));
    expect(PersistedTabSchema.safeParse(kept).success).toBe(true);
  });
});

// cua #90: an extension's options page MAWS opened as a tab (its spec's "The popup view", options)
describe('TabStore: internal tabs (cua #90)', () => {
  const PROBE = 'nenbjdahllkkbfanbpfmmdacjencdfpg';
  const OPTIONS = `chrome-extension://${PROBE}/options.html`;
  const internal = { kind: 'extension' as const, extensionId: PROBE, title: 'MAWS probe · Options' };
  const openOptions = (h: ReturnType<typeof harness>, select = true) =>
    h.store.open({ appSessionId: A, url: OPTIONS, select, partition: 'persist:maws-chrome-Default', internal }).tab;

  it('is left out of the snapshot, and so of the next launch; a selection on it is kept as the neighbour its closing would select', () => {
    const h = harness();
    const page = open(h, 'https://a.test/').tab;
    const options = openOptions(h);
    expect(h.store.list(A).selected[A]).toBe(options.tabId);
    let snapshot = h.store.snapshot();
    expect(snapshot.tabs.map((tab) => tab.tabId)).toEqual([page.tabId]);
    expect(snapshot.selected).toEqual({ [A]: page.tabId }); // the previous, none being next
    const next = open(h, 'https://b.test/', { select: false }).tab;
    snapshot = h.store.snapshot();
    expect(snapshot.selected).toEqual({ [A]: next.tabId }); // the next first
    h.store.close(page.tabId);
    h.store.close(next.tabId);
    expect(h.store.snapshot().selected).toEqual({ [A]: null }); // no ordinary tab left
  });

  it('the cap closes an internal tab rather than suspending it: no empty-state tab is left', () => {
    const h = harness();
    const options = openOptions(h);
    h.store.update(options.tabId, { loading: false });
    h.tick(1000);
    for (let i = 1; i < BROWSER_LOADED_TABS_MAX; i++) {
      h.store.update(open(h, `https://${i}.test/`).tab.tabId, { loading: false });
      h.tick(1000);
    }
    open(h, 'https://new.test/');
    expect(h.store.entry(options.tabId)).toBeUndefined();
    expect(h.views[0]!.webContents.close).toHaveBeenCalled();
    expect(h.store.loadedCount()).toBe(BROWSER_LOADED_TABS_MAX);
    // evict: an ordinary tab is suspended, an internal one closed
    const other = openOptions(h, false);
    expect(h.store.evict(other.tabId)).toBe('closed');
    const page = h.store.all().find((entry) => entry.view && !entry.tab.internal)!;
    expect(h.store.evict(page.tab.tabId)).toBe('suspended');
    expect(page.tab.suspended).toBe(true);
  });
});

describe('TabStore: adopting a page\'s window.open child (Design §14, Decision Log 24)', () => {
  // A createView that adopts the child webContents it is given, as view.ts does.
  function adopting() {
    const made: { tab: BrowserTab; adopted: unknown }[] = [];
    const h = harness({
      createView: (tab, adopted?: unknown) => {
        made.push({ tab, adopted });
        const view = fakeView();
        return (adopted ? { webContents: adopted } : view) as WebContentsView;
      },
    });
    return { h, made };
  }
  const child = () => fakeView().webContents;

  it('adopts Chromium\'s child as a new tab of the opener\'s session and partition, selected, wired before it returns', () => {
    const { h, made } = adopting();
    const opener = h.entry(open(h, 'https://a.test/').tab.tabId);
    h.store.update(opener.tab.tabId, { partition: 'persist:maws-chrome-Profile 1' });
    const created = vi.fn((entry: TabEntry) => entry.view?.webContents);
    h.store.onViewCreated(created);
    const webContents = child();
    const adopted = h.store.adoptChild(opener, { url: 'https://a.test/c.html', select: true, webContents: webContents as never });
    expect(adopted.view!.webContents).toBe(webContents);
    expect(made.at(-1)).toMatchObject({ adopted: webContents, tab: { partition: 'persist:maws-chrome-Profile 1', appSessionId: A } });
    expect(created).toHaveReturnedWith(webContents);
    expect(adopted.tab).toMatchObject({ url: 'https://a.test/c.html', loading: true, suspended: false });
    expect(adopted.committed).toBe(false); // hidden until the child's own page commits
    expect(webContents.loadURL).not.toHaveBeenCalled(); // Chromium navigates the child itself
    expect(h.store.list(A).selected[A]).toBe(adopted.tab.tabId);
  });

  it('a background child keeps the selection; an about:blank child is shown at once (its opener may write into it)', () => {
    const { h } = adopting();
    const opener = h.entry(open(h, 'https://a.test/').tab.tabId);
    const background = h.store.adoptChild(opener, { url: 'https://a.test/b.html', select: false, webContents: child() as never });
    expect(h.store.list(A).selected[A]).toBe(opener.tab.tabId);
    expect(background.tab.tabId).not.toBe(opener.tab.tabId);
    const blank = h.store.adoptChild(opener, { url: 'about:blank', select: true, webContents: child() as never });
    expect(blank.committed).toBe(true);
    expect(blank.tab).toMatchObject({ url: '', loading: false });
  });

  it('a child whose view cannot be made, or whose wiring throws, is a failed tab with no view, and the child is left open', () => {
    let refuse = false;
    const own: ReturnType<typeof fakeView>[] = [];
    const h = harness({
      createView: (_tab, adopted?: unknown) => {
        if (refuse && adopted) throw new Error('no view');
        if (adopted) return { webContents: adopted } as WebContentsView;
        own.push(fakeView());
        return own.at(-1)!;
      },
    });
    const opener = h.entry(open(h, 'https://a.test/').tab.tabId);
    refuse = true;
    const unmade = child();
    const failed = h.store.adoptChild(opener, { url: 'https://a.test/c.html', select: true, webContents: unmade as never });
    expect(failed.view).toBeNull();
    expect(failed.tab.failed).toEqual({ message: 'no view' });
    expect(unmade.close).not.toHaveBeenCalled(); // the caller closes it once Electron has it back

    refuse = false;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhook = h.store.onViewCreated(() => {
      throw new Error('wiring broke');
    });
    try {
      const unwired = child();
      const broken = h.store.adoptChild(opener, { url: 'https://a.test/d.html', select: true, webContents: unwired as never });
      expect(broken.view).toBeNull();
      expect(broken.tab.failed).toEqual({ message: 'wiring broke' });
      expect(unwired.close).not.toHaveBeenCalled();
      // a tab's own view whose wiring throws is closed at once
      const plain = open(h, 'https://b.test/').tab;
      expect(h.store.entry(plain.tabId)!.view).toBeNull();
      expect(own.at(-1)!.webContents.close).toHaveBeenCalled();
    } finally {
      unhook();
      logged.mockRestore();
    }
  });

  it('adopting at the cap suspends the least recently shown eligible tab; with none, the child is adopted over the cap', () => {
    const { h } = adopting();
    const tabs: BrowserTab[] = [];
    for (let i = 0; i < BROWSER_LOADED_TABS_MAX; i++) {
      tabs.push(open(h, `https://${i}.test/`).tab);
      h.tick(1000);
    }
    expect(h.store.hasRoomForView()).toBe(false); // all twelve loading: nothing eligible
    const opener = h.entry(tabs[0]!.tabId);
    const over = h.store.adoptChild(opener, { url: 'https://a.test/c.html', select: true, webContents: child() as never });
    expect(over.view).not.toBeNull();
    expect(h.store.loadedCount()).toBe(BROWSER_LOADED_TABS_MAX + 1);

    for (const t of tabs) h.store.update(t.tabId, { loading: false });
    h.store.update(over.tab.tabId, { loading: false, lastShownAt: '2026-10-06T13:00:00.000Z' });
    expect(h.store.hasRoomForView()).toBe(true);
    h.store.adoptChild(opener, { url: 'https://a.test/d.html', select: true, webContents: child() as never });
    expect(h.store.entry(tabs[0]!.tabId)!.view).not.toBeNull(); // the opener, though least recently shown, is spared
    expect(h.store.entry(tabs[1]!.tabId)!.view).toBeNull(); // the next least recently shown idle, unplaced tab
    expect(h.notices()).toEqual([]); // the child loaded: only a page left suspended is told
  });

  it('a popup that closes itself (an OAuth sign-in posting back) returns the selection to its opener, as Chrome does', () => {
    const { h } = adopting();
    const opener = h.entry(open(h, 'https://a.test/').tab.tabId);
    const between = open(h, 'https://b.test/').tab;
    const popup = h.store.adoptChild(opener, { url: 'https://a.test/c.html', select: true, webContents: child() as never });
    h.store.pageClosed(popup.tab.tabId);
    expect(h.store.list(A).selected[A]).toBe(opener.tab.tabId); // not the neighbour, `between`
    // an opener gone meanwhile: the neighbour, as any close
    const orphan = h.store.adoptChild(opener, { url: 'https://a.test/d.html', select: true, webContents: child() as never });
    h.store.close(opener.tab.tabId);
    h.store.select(A, orphan.tab.tabId);
    h.store.pageClosed(orphan.tab.tabId);
    expect(h.store.list(A).selected[A]).toBe(between.tabId);
    // the person's own close keeps the neighbour rule
    const third = h.entry(open(h, 'https://e.test/').tab.tabId);
    const shut = h.store.adoptChild(third, { url: 'https://e.test/f.html', select: true, webContents: child() as never });
    open(h, 'https://g.test/', { select: false });
    h.store.close(shut.tab.tabId);
    expect(h.store.list(A).selected[A]).not.toBe(third.tab.tabId);
  });
});

describe('TabStore: a tab suspended unseen, and its return (perf-under-load M8, Design §4)', () => {
  // a loaded tab at /two, Back to /one, in no pane since its view was made
  const unseen = (h: ReturnType<typeof harness>) => {
    const { tabId } = open(h, 'https://a.test/two').tab;
    h.store.navigationCommitted(tabId, { url: 'https://a.test/two', canGoBack: true, canGoForward: false });
    h.store.loadStopped(tabId, { canGoBack: true, canGoForward: false });
    return { tabId, view: h.views.at(-1)! };
  };

  it('the typed mark (keys.ts sets it): a new document or the view\'s end clears it; an in-page navigation keeps it', () => {
    const h = harness();
    const { tabId } = unseen(h);
    const entry = h.entry(tabId);
    expect(entry.typed).toBe(false);
    entry.typed = true;
    h.store.navigatedInPage(tabId, { url: 'https://a.test/two#b', canGoBack: true, canGoForward: false, loading: false });
    expect(entry.typed).toBe(true); // the same document: what was typed is still in it
    h.store.navigationCommitted(tabId, { url: 'https://a.test/three', canGoBack: true, canGoForward: false });
    expect(entry.typed).toBe(false);
    entry.typed = true;
    h.store.suspend(tabId);
    expect(entry.typed).toBe(false);
  });

  it('keeps the page\'s history and offsets; a pane\'s return makes a new view and restores the history into it, the active entry with its page state', async () => {
    const h = harness();
    const { tabId, view } = unseen(h);
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    expect(h.store.unseen(BROWSER_IDLE_SUSPEND_MS).map((entry) => entry.tab.tabId)).toEqual([tabId]);
    expect(await h.store.suspendUnseen(tabId, BROWSER_IDLE_SUSPEND_MS)).toBe(true);
    expect(view.webContents.close).toHaveBeenCalled();
    expect(h.entry(tabId).tab).toMatchObject({ suspended: true, url: 'https://a.test/two', canGoBack: false });
    expect(h.store.resume(tabId)).toBe(true);
    const fresh = h.views.at(-1)!;
    expect(fresh).not.toBe(view);
    expect(fresh.webContents.navigationHistory.restore).toHaveBeenCalledWith({ entries: view.webContents.navigationHistory.getAllEntries(), index: 1 });
    expect(fresh.webContents.loadURL).not.toHaveBeenCalled();
    expect(h.entry(tabId).tab).toMatchObject({ suspended: false, loading: true, url: 'https://a.test/two' });
    expect(h.entry(tabId).unseen).toBeNull();
    expect(h.store.resume(tabId)).toBe(false); // loaded: nothing to return to
  });

  it('Load on the suspended page restores as the return does; a load of another address drops what was kept', async () => {
    const h = harness();
    const one = unseen(h);
    const two = unseen(h);
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    for (const { tabId } of [one, two]) await h.store.suspendUnseen(tabId, BROWSER_IDLE_SUSPEND_MS);
    h.store.load(one.tabId, 'https://a.test/two');
    expect(h.views.at(-1)!.webContents.navigationHistory.restore).toHaveBeenCalledTimes(1);
    h.store.load(two.tabId, 'https://b.test/');
    const other = h.views.at(-1)!;
    expect(other.webContents.navigationHistory.restore).not.toHaveBeenCalled();
    expect(other.webContents.loadURL).toHaveBeenCalledWith('https://b.test/');
    expect(h.entry(two.tabId).unseen).toBeNull();
  });

  it('never suspends a page with no address to load it again from: an about:blank popup its opener fills, a page at about:blank, an empty address (board 951 panel)', async () => {
    const h = harness();
    const opener = h.entry(open(h, 'https://a.test/').tab.tabId);
    const popup = h.store.adoptChild(opener, { url: 'about:blank', select: false, webContents: fakeView().webContents as never });
    const blank = unseen(h);
    h.store.navigationCommitted(blank.tabId, { url: 'about:blank', canGoBack: true, canGoForward: false });
    const plain = unseen(h);
    h.store.update(opener.tab.tabId, { loading: false, placedIn: { paneId: 'p', surface: 'panel' } });
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    expect(h.store.unseen(BROWSER_IDLE_SUSPEND_MS).map((entry) => entry.tab.tabId)).toEqual([plain.tabId]);
    for (const tabId of [popup.tab.tabId, blank.tabId]) {
      expect(await h.store.suspendUnseen(tabId, BROWSER_IDLE_SUSPEND_MS)).toBe(false);
      expect(h.entry(tabId).view).not.toBeNull();
    }
  });

  it('a history restore that brings the page back at the top (its own manual scroll restoration) is scrolled once to the offsets read before the suspension; one that restored them is left alone', async () => {
    for (const restored of [[0, 0], [0, 900]] as const) {
      const h = harness();
      const { tabId } = unseen(h);
      h.tick(BROWSER_IDLE_SUSPEND_MS);
      expect(await h.store.suspendUnseen(tabId, BROWSER_IDLE_SUSPEND_MS)).toBe(true);
      expect(h.store.resume(tabId)).toBe(true);
      const fresh = h.views.at(-1)!;
      fresh.webContents.url = 'https://a.test/two';
      fresh.webContents.executeJavaScriptInIsolatedWorld.mockImplementation((_world, [{ code }]) => Promise.resolve(code === '[scrollX, scrollY]' ? [...restored] : undefined));
      for (let i = 0; i < 6; i++) await Promise.resolve();
      const scripts = fresh.webContents.executeJavaScriptInIsolatedWorld.mock.calls.map(([, [{ code }]]) => code);
      expect(scripts).toEqual(restored[1] === 0 ? ['[scrollX, scrollY]', 'scrollTo(0, 900)'] : ['[scrollX, scrollY]']);
    }
  });

  // The fallback: a view whose restore throws (Electron refused the entries) or rejects later (its load failed)
  const fallingBack = (how: 'throw' | 'later') => {
    let restoring = false;
    let reject: (error: Error) => void = () => {};
    const made: ReturnType<typeof fakeView>[] = [];
    const h = harness({
      createView: () => {
        const view = fakeView();
        if (restoring) {
          view.webContents.navigationHistory.restore.mockImplementation(() => {
            if (how === 'throw') throw new Error('Failed to restore navigation history');
            return new Promise<void>((_resolve, rejectIt) => (reject = rejectIt));
          });
        }
        made.push(view);
        return view;
      },
    });
    return { h, made, start: () => void (restoring = true), fail: (message = 'ERR_CONNECTION_REFUSED (-102) loading \'https://a.test/two\'') => reject(new Error(message)) };
  };
  const suspendedAtTwo = async (h: ReturnType<typeof harness>) => {
    const { tabId } = open(h, 'https://a.test/two').tab;
    h.store.navigationCommitted(tabId, { url: 'https://a.test/two', canGoBack: true, canGoForward: false });
    h.store.loadStopped(tabId, { canGoBack: true, canGoForward: false });
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    expect(await h.store.suspendUnseen(tabId, BROWSER_IDLE_SUSPEND_MS)).toBe(true);
    return tabId;
  };
  const appliedOffsets = (view: ReturnType<typeof fakeView>) => {
    view.webContents.url = 'https://a.test/two';
    for (const finished of view.webContents.finished) finished();
    return view.webContents.executeJavaScriptInIsolatedWorld.mock.calls.map(([, scripts]) => scripts);
  };

  it('where the restore is refused, the URL loads and the offsets read before the suspension are applied once it has', async () => {
    const { h, made, start } = fallingBack('throw');
    const tabId = await suspendedAtTwo(h);
    start();
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(h.store.resume(tabId)).toBe(true);
    expect(warned).toHaveBeenCalledTimes(1);
    warned.mockRestore();
    const fallback = made.at(-1)!;
    expect(fallback.webContents.loadURL).toHaveBeenCalledWith('https://a.test/two');
    expect(h.entry(tabId).tab).toMatchObject({ suspended: false, loading: true, failed: null });
    expect(fallback.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    expect(appliedOffsets(fallback)).toEqual([[{ code: 'scrollTo(0, 900)' }]]);
  });

  it('Stop on a pending restore cancels it: its abort starts no plain load, nor does a bare abort', async () => {
    for (const how of ['stop', 'abort'] as const) {
      const { h, made, start, fail } = fallingBack('later');
      const tabId = await suspendedAtTwo(h);
      start();
      h.store.resume(tabId);
      const view = made.at(-1)!;
      if (how === 'stop') {
        h.store.loadStopRequested(tabId); // navigation.ts's Stop (the chrome's button, Esc)
        fail(); // whatever the rejection says
      } else fail('ERR_ABORTED (-3) loading \'https://a.test/two\'');
      await Promise.resolve();
      await Promise.resolve();
      expect(view.webContents.loadURL).not.toHaveBeenCalled();
      expect(view.webContents.once).not.toHaveBeenCalled();
    }
  });

  it('a restore that fails after a newer navigation command, or after its page committed, loads nothing over it', async () => {
    for (const later of ['command', 'commit'] as const) {
      const { h, made, start, fail } = fallingBack('later');
      const tabId = await suspendedAtTwo(h);
      start();
      h.store.resume(tabId);
      const view = made.at(-1)!;
      if (later === 'command') h.store.beginNavigation(tabId, { url: 'https://a.test/one' }); // Back, an address, a reload
      else h.store.navigationCommitted(tabId, { url: 'https://a.test/two', canGoBack: true, canGoForward: false });
      fail();
      await Promise.resolve();
      await Promise.resolve();
      expect(view.webContents.loadURL).not.toHaveBeenCalled();
      expect(view.webContents.once).not.toHaveBeenCalled();
    }
  });
});

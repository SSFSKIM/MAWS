import type { WebContentsView } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_HANDBACK_IDLE_MS, BROWSER_IDLE_SUSPEND_MS, BROWSER_TABS_MEMORY_MAX_MIB, DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { holdProbe, readProbe } from '@shared/perf/counters';
import { MEMORY_SAMPLE_MS, MemorySampler, unseenSuspendMs } from './memory';
import { TabStore } from './tabs';

const A = 'App-A' as AppSessionId;
const B = 'App-B' as AppSessionId;
const GIB = 1024 * 1024; // in KiB

function harness(options: { driven?: (tabId: string) => boolean } = {}) {
  const emitted: { name: EventName; payload: unknown }[] = [];
  let ids = 0;
  let pids = 100;
  let clock = Date.parse('2026-10-06T12:00:00.000Z');
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload });
  const store = new TabStore({
    emit,
    createView: () => {
      const pid = ++pids;
      // perf-under-load M8: what the unseen suspension asks of a page: whether it plays sound, its scroll offsets (in
      // MAWS's own world) and its history
      const webContents = {
        loadURL: () => Promise.resolve(),
        close: vi.fn(),
        isDestroyed: () => false,
        getOSProcessId: vi.fn(() => pid),
        isCurrentlyAudible: vi.fn(() => false),
        executeJavaScriptInIsolatedWorld: vi.fn((): Promise<unknown> => Promise.resolve([0, 640])),
        navigationHistory: { getAllEntries: () => [{ url: `https://a.test/${pid}`, title: 'A', pageState: 'state' }], getActiveIndex: () => 0 },
      };
      return { webContents } as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    now: () => clock,
    newTabId: () => `b_${(++ids).toString(16).padStart(12, '0')}`,
    schedule: () => {},
    driven: options.driven,
  });
  const workingSets = new Map<number, number>(); // pid → KiB
  const metrics = vi.fn(() => [...workingSets].map(([pid, workingSetSize]) => ({ pid, memory: { workingSetSize } })));
  const sampler = new MemorySampler({ store, emit, metrics });
  // A loaded, idle, unplaced tab (the cap's kind of victim), shown at `shownAt` minutes past noon.
  const loaded = (shownAt: number, appSessionId: AppSessionId = A) => {
    clock += 1000;
    const { tab } = store.open({ appSessionId, url: `https://a.test/${shownAt}`, select: true });
    store.update(tab.tabId, { loading: false, lastShownAt: `2026-10-06T12:${String(shownAt).padStart(2, '0')}:00.000Z` });
    return store.entry(tab.tabId)!;
  };
  const pidOf = (entry: ReturnType<typeof loaded>) => entry.view!.webContents.getOSProcessId();
  const notices = () => emitted.filter((e) => e.name === 'browser.notice').map((e) => e.payload);
  const tick = (ms: number) => void (clock += ms);
  return { store, sampler, metrics, workingSets, loaded, pidOf, notices, tick };
}

describe('MemorySampler: the sample (E4a Design §12)', () => {
  it('writes each loaded tab\'s renderer working set, matched by pid, and null for a renderer the metrics do not list', () => {
    const h = harness();
    const one = h.loaded(1);
    const two = h.loaded(2);
    const gone = h.loaded(3);
    const empty = h.store.open({ appSessionId: A, url: null, select: false }).tab; // no view
    h.workingSets.set(h.pidOf(one), 120_000.4).set(h.pidOf(two), 250_000).set(999, 5_000_000); // 999: another process
    h.sampler.sample();
    expect(h.store.entry(one.tab.tabId)!.tab.memoryKiB).toBe(120_000);
    expect(h.store.entry(two.tab.tabId)!.tab.memoryKiB).toBe(250_000);
    expect(h.store.entry(gone.tab.tabId)!.tab.memoryKiB).toBeNull();
    expect(h.store.entry(empty.tabId)!.tab.memoryKiB).toBeNull();
    h.sampler.stop();
  });
});

describe('MemorySampler: the schedule', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('samples every 15 s while any tab is loaded, and stops once none is (each sample after the tick\'s unseen suspension settles)', async () => {
    const h = harness();
    await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS * 2);
    expect(h.metrics).not.toHaveBeenCalled(); // nothing loaded: no timer
    const tab = h.loaded(1);
    await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS - 1);
    expect(h.metrics).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(h.metrics).toHaveBeenCalledTimes(1);
    h.store.close(tab.tab.tabId);
    await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS * 3);
    expect(h.metrics).toHaveBeenCalledTimes(1); // the tick that found nothing loaded did not sample, and none followed
    expect(vi.getTimerCount()).toBe(0);
    h.loaded(2);
    await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS);
    expect(h.metrics).toHaveBeenCalledTimes(2);
    h.sampler.stop();
    expect(vi.getTimerCount()).toBe(0);
    h.loaded(3);
    expect(vi.getTimerCount()).toBe(0); // stopped for good
  });
});

describe('MemorySampler: the soft cap (Design §2, Decision Log 6)', () => {
  it('past the cap, suspends the least recently shown eligible tabs until the sum is within it, telling each tab\'s session', () => {
    const h = harness();
    const oldest = h.loaded(1, B);
    const middle = h.loaded(2);
    const newest = h.loaded(3);
    for (const entry of [oldest, middle, newest]) h.workingSets.set(h.pidOf(entry), 0.8 * GIB);
    expect(0.8 * GIB * 3).toBeGreaterThan(BROWSER_TABS_MEMORY_MAX_MIB * 1024);
    h.sampler.sample();
    expect(oldest.view).toBeNull();
    expect(h.store.entry(oldest.tab.tabId)!.tab).toMatchObject({ suspended: true, memoryKiB: null, url: 'https://a.test/1' });
    expect(middle.view).not.toBeNull();
    expect(newest.view).not.toBeNull();
    expect(h.notices()).toEqual([{ appSessionId: B, tabId: oldest.tab.tabId, kind: 'tabsCap' }]); // no count: the memory cap
  });

  it('cua #103: the memory cap reclaims a hidden human-owned tab only after takeover grace', () => {
    const h = harness();
    try {
      const human = h.loaded(1);
      const placed = h.loaded(2);
      h.store.setControl(human.tab.tabId, 'human');
      const controlSince = human.tab.controlSince;
      human.input.emit({ kind: 'key', source: 'human', at: Date.parse(controlSince) });
      h.store.update(placed.tab.tabId, { placedIn: { paneId: 'p', surface: 'main' } });
      h.workingSets.set(h.pidOf(human), 1.5 * GIB).set(h.pidOf(placed), 1.5 * GIB);
      h.sampler.sample();
      h.tick(BROWSER_HANDBACK_IDLE_MS - 1);
      h.sampler.sample();
      expect(human.view).not.toBeNull();
      expect(h.notices()).toEqual([]);
      h.tick(1);
      h.sampler.sample();
      expect(human.view).toBeNull();
      expect(human.tab).toMatchObject({ suspended: true, control: 'human', controlSince, memoryKiB: null });
      expect(placed.view).not.toBeNull();
      expect(h.notices()).toEqual([{ appSessionId: A, tabId: human.tab.tabId, kind: 'tabsCap' }]);
    } finally {
      h.sampler.stop();
    }
  });

  it('cua #90: closes an internal tab (an extension\'s options page) instead of suspending it', () => {
    const h = harness();
    const { tab } = h.store.open({
      appSessionId: A,
      url: 'chrome-extension://nenbjdahllkkbfanbpfmmdacjencdfpg/options.html',
      select: true,
      internal: { kind: 'extension', extensionId: 'nenbjdahllkkbfanbpfmmdacjencdfpg', title: 'Probe · Options' },
    });
    h.store.update(tab.tabId, { loading: false, lastShownAt: '2026-10-06T12:00:00.000Z' });
    const options = h.store.entry(tab.tabId)!;
    const newer = h.loaded(5);
    h.workingSets.set(h.pidOf(options), 1.5 * GIB);
    h.workingSets.set(h.pidOf(newer), 1.5 * GIB);
    h.sampler.sample();
    expect(h.store.entry(tab.tabId)).toBeUndefined();
    expect(newer.view).not.toBeNull();
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: null, kind: 'tabsCap' }]); // the tab is gone: told to its session
  });

  it('suspends as many as it takes, and never a placed, loading, downloading or driven tab', () => {
    const h = harness();
    const placed = h.loaded(1);
    const busy = h.loaded(2);
    const driven = h.loaded(3);
    const downloading = h.loaded(4);
    const first = h.loaded(5);
    const second = h.loaded(6);
    h.store.update(placed.tab.tabId, { placedIn: { paneId: 'p', surface: 'panel' } });
    h.store.update(busy.tab.tabId, { loading: true });
    h.store.setControl(driven.tab.tabId, 'agent');
    h.store.update(downloading.tab.tabId, { download: { name: 'f', state: 'progressing', received: 1, total: 2, path: null } });
    for (const entry of [placed, busy, driven, downloading, first, second]) h.workingSets.set(h.pidOf(entry), 0.5 * GIB);
    h.sampler.sample(); // 3 GiB: two must go, and only two may
    expect([first.view, second.view]).toEqual([null, null]);
    expect([placed, busy, driven, downloading].every((entry) => entry.view !== null)).toBe(true);
    expect(h.notices()).toHaveLength(2);
    h.sampler.sample(); // still 2 GiB: within the cap
    expect(h.notices()).toHaveLength(2);
  });

  it('with nothing eligible, suspends nothing', () => {
    const h = harness();
    const one = h.loaded(1);
    h.store.update(one.tab.tabId, { placedIn: { paneId: 'p', surface: 'main' } });
    h.workingSets.set(h.pidOf(one), 3 * GIB);
    h.sampler.sample();
    expect(one.view).not.toBeNull();
    expect(h.notices()).toEqual([]);
  });

  it('counts a renderer two tabs share once', () => {
    const h = harness();
    const one = h.loaded(1);
    const two = h.loaded(2);
    vi.mocked(two.view!.webContents.getOSProcessId).mockReturnValue(h.pidOf(one));
    h.workingSets.set(h.pidOf(one), 1.5 * GIB);
    h.sampler.sample();
    expect([one.tab.memoryKiB, two.tab.memoryKiB]).toEqual([1.5 * GIB, 1.5 * GIB]);
    expect(h.notices()).toEqual([]); // 1.5 GiB, not 3
  });
});

describe('MemorySampler: tabs unseen for ten minutes (perf-under-load M8, Design §4)', () => {
  type Harness = ReturnType<typeof harness>;
  type Entry = ReturnType<Harness['loaded']>;
  const audible = (entry: Entry) => vi.mocked(entry.view!.webContents.isCurrentlyAudible);

  it('suspends a tab in no pane for the period, measured from when it was last hidden; no notice; a placed tab is spared', async () => {
    const h = harness();
    const shown = h.loaded(1);
    const hidden = h.loaded(2);
    h.store.update(shown.tab.tabId, { placedIn: { paneId: 'p', surface: 'panel' } });
    h.store.update(hidden.tab.tabId, { placedIn: { paneId: 'q', surface: 'panel' } });
    h.tick(30 * 60_000); // on screen for half an hour: being shown long ago does not count
    h.store.update(hidden.tab.tabId, { placedIn: null });
    h.tick(BROWSER_IDLE_SUSPEND_MS - 1);
    await h.sampler.suspendUnseen();
    expect(hidden.view).not.toBeNull();
    h.tick(1);
    await h.sampler.suspendUnseen();
    expect(hidden.view).toBeNull();
    expect(hidden.tab).toMatchObject({ suspended: true, memoryKiB: null, url: 'https://a.test/2' });
    expect(shown.view).not.toBeNull();
    expect(h.notices()).toEqual([]); // the tab shows as suspended tabs do; nothing is told to the session
    h.sampler.stop();
  });

  it('a tab whose view was made in no pane counts from the view, not from an older stamp', async () => {
    const h = harness();
    const entry = h.loaded(1);
    h.store.suspend(entry.tab.tabId);
    h.tick(60 * 60_000);
    h.store.load(entry.tab.tabId, entry.tab.url); // loaded again unplaced (an agent, a link): seen afresh
    h.store.update(entry.tab.tabId, { loading: false });
    h.tick(BROWSER_IDLE_SUSPEND_MS - 1);
    await h.sampler.suspendUnseen();
    expect(entry.view).not.toBeNull();
    h.tick(1);
    await h.sampler.suspendUnseen();
    expect(entry.view).toBeNull();
    h.sampler.stop();
  });

  it('never suspends a tab that is loading, downloading, the agent\'s, under a lease, in takeover grace, internal, playing audio, or typed into', async () => {
    const driven = new Set<string>();
    const h = harness({ driven: (tabId) => driven.has(tabId) });
    const loading = h.loaded(1);
    const downloading = h.loaded(2);
    const agents = h.loaded(3);
    const leased = h.loaded(4);
    const human = h.loaded(5);
    const playing = h.loaded(6);
    const typed = h.loaded(7);
    const { tab } = h.store.open({
      appSessionId: A,
      url: 'chrome-extension://nenbjdahllkkbfanbpfmmdacjencdfpg/options.html',
      select: true,
      internal: { kind: 'extension', extensionId: 'nenbjdahllkkbfanbpfmmdacjencdfpg', title: 'Probe · Options' },
    });
    h.store.update(tab.tabId, { loading: false });
    const internal = h.store.entry(tab.tabId)!;
    const plain = h.loaded(8);
    h.store.update(loading.tab.tabId, { loading: true });
    h.store.update(downloading.tab.tabId, { download: { name: 'f', state: 'progressing', received: 1, total: 2, path: null } });
    h.store.setControl(agents.tab.tabId, 'agent');
    driven.add(leased.tab.tabId);
    audible(playing).mockReturnValue(true);
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    h.store.setControl(human.tab.tabId, 'human');
    human.input.emit({ kind: 'mouse', source: 'human', at: Date.parse(human.tab.controlSince) }); // within its 3 s grace
    typed.typed = true; // keys.ts's mark: a native key the chrome did not take (keys.test.ts)
    await h.sampler.suspendUnseen();
    expect(plain.view).toBeNull();
    const spared = { loading, downloading, agents, leased, human, playing, typed, internal };
    expect(Object.entries(spared).filter(([, entry]) => entry.view === null).map(([name]) => name)).toEqual([]);
    h.sampler.stop();
  });

  it('reads the page\'s scroll offsets in MAWS\'s own world before it goes, and keeps them with its history, in memory only', async () => {
    const h = harness();
    const entry = h.loaded(1);
    const page = entry.view!.webContents;
    const pid = h.pidOf(entry);
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    await h.sampler.suspendUnseen();
    expect(vi.mocked(page.executeJavaScriptInIsolatedWorld).mock.calls[0]![1]).toEqual([{ code: '[scrollX, scrollY]' }]);
    expect(vi.mocked(page.executeJavaScriptInIsolatedWorld).mock.calls[0]![0]).not.toBe(0); // never the page's own world
    expect(entry.unseen).toEqual({ history: { entries: [{ url: `https://a.test/${pid}`, title: 'A', pageState: 'state' }], index: 0 }, scroll: { x: 0, y: 640 } });
    expect(JSON.stringify(h.store.snapshot())).not.toContain('state"'); // tabs.json never holds page state
    h.sampler.stop();
  });

  it('a page that does not answer its offsets within a second is suspended all the same, with none kept', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      const entry = h.loaded(1);
      vi.mocked(entry.view!.webContents.executeJavaScriptInIsolatedWorld).mockReturnValue(new Promise(() => {}));
      h.tick(BROWSER_IDLE_SUSPEND_MS);
      const done = h.sampler.suspendUnseen();
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(entry.view).toBeNull();
      expect(entry.unseen).toMatchObject({ history: { index: 0 }, scroll: null });
      h.sampler.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a tab shown again, or typed into, while its offsets were read stays loaded', async () => {
    const h = harness();
    const placed = h.loaded(1);
    const typed = h.loaded(2);
    let answer!: () => void;
    const read = new Promise<unknown>((resolve) => (answer = () => resolve([0, 0])));
    for (const entry of [placed, typed]) vi.mocked(entry.view!.webContents.executeJavaScriptInIsolatedWorld).mockReturnValue(read);
    h.tick(BROWSER_IDLE_SUSPEND_MS);
    const done = h.sampler.suspendUnseen();
    h.store.update(placed.tab.tabId, { placedIn: { paneId: 'p', surface: 'main' } });
    typed.typed = true;
    answer();
    await done;
    expect([placed.view, typed.view].every((view) => view !== null)).toBe(true);
    expect([placed.unseen, typed.unseen]).toEqual([null, null]);
    h.sampler.stop();
  });

  it('runs on the sample\'s own 15 s tick, and the probe\'s views.loaded gauge falls by the tabs it suspended', async () => {
    vi.useFakeTimers();
    const release = holdProbe();
    try {
      const h = harness();
      const one = h.loaded(1);
      const two = h.loaded(2);
      const placed = h.loaded(3);
      h.store.update(placed.tab.tabId, { placedIn: { paneId: 'p', surface: 'panel' } });
      expect(readProbe()!.gauges['views.loaded']).toBe(3);
      h.tick(BROWSER_IDLE_SUSPEND_MS);
      await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS - 1);
      expect(one.view).not.toBeNull(); // no timer of its own: it waits for the sample
      await vi.advanceTimersByTimeAsync(1);
      expect([one.view, two.view]).toEqual([null, null]);
      expect(readProbe()!.gauges['views.loaded']).toBe(1);
      h.sampler.stop();
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it('the tick finishes the unseen suspension, history and offsets saved, before the soft cap picks a victim, and counts again after it (board 951 panel)', async () => {
    vi.useFakeTimers();
    try {
      const h = harness();
      const overdue = h.loaded(1); // the least recently shown: the cap's victim too
      h.tick(BROWSER_IDLE_SUSPEND_MS);
      const recent = h.loaded(2); // in no pane, but not for the period
      h.workingSets.set(h.pidOf(overdue), 1.5 * GIB);
      h.workingSets.set(h.pidOf(recent), 1 * GIB); // 2.5 GiB together: over the 2 GiB cap
      let answer!: () => void;
      vi.mocked(overdue.view!.webContents.executeJavaScriptInIsolatedWorld).mockReturnValue(new Promise((resolve) => (answer = () => resolve([0, 640]))));
      await vi.advanceTimersByTimeAsync(MEMORY_SAMPLE_MS);
      expect([overdue.view, recent.view].every((view) => view !== null)).toBe(true); // nothing evicted while the offsets are read
      expect(h.notices()).toEqual([]);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(overdue.view).toBeNull();
      expect(overdue.unseen).toMatchObject({ history: { index: 0 }, scroll: { x: 0, y: 640 } }); // it comes back where it was
      expect(recent.view).not.toBeNull(); // 1 GiB left: under the cap, so nothing else goes
      expect(h.notices()).toEqual([]);
      h.sampler.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the period is BROWSER_IDLE_SUSPEND_MS, and MAWS_E2E_BROWSER_IDLE_SUSPEND_MS sets it under MAWS_E2E alone', () => {
    expect(BROWSER_IDLE_SUSPEND_MS).toBe(600_000);
    expect(unseenSuspendMs({})).toBe(BROWSER_IDLE_SUSPEND_MS);
    expect(unseenSuspendMs({ MAWS_E2E_BROWSER_IDLE_SUSPEND_MS: '2000' })).toBe(BROWSER_IDLE_SUSPEND_MS);
    expect(unseenSuspendMs({ MAWS_E2E: '1', MAWS_E2E_BROWSER_IDLE_SUSPEND_MS: '2000' })).toBe(2000);
    for (const bad of ['', '0', '-5', 'soon']) expect(unseenSuspendMs({ MAWS_E2E: '1', MAWS_E2E_BROWSER_IDLE_SUSPEND_MS: bad })).toBe(BROWSER_IDLE_SUSPEND_MS);
  });
});

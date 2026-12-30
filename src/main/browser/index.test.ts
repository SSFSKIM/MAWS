import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { contextOf } from '../../../test/support/fake-page';

// A page's view as startBrowser's listeners use it, and an app window.
const fakes = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  const webContents = () => {
    const history = { getAllEntries: () => [], canGoBack: () => false, canGoForward: () => false, getActiveIndex: () => 0, getEntryAtIndex: () => ({ title: '' }) };
    return Object.assign(new EventEmitter(), {
      setWebRTCIPHandlingPolicy: () => {}, // P3-F1
      debugger: new EventEmitter(), // attached by nothing here
      navigationHistory: history,
      loadURL: () => Promise.resolve(),
      close: () => {},
      isDestroyed: () => false,
      isFocused: () => false,
      isCurrentlyAudible: () => false,
      isLoading: () => false,
      getURL: () => 'https://a.test/',
      getZoomFactor: () => 1,
      setWindowOpenHandler: () => {},
    });
  };
  class View {
    readonly webContents = webContents();
    visible = true;
    setVisible(visible: boolean) {
      this.visible = visible;
    }
    setBounds() {}
  }
  const win = Object.assign(new EventEmitter(), {
    id: 1,
    webContents: Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false, getURL: () => 'app://index.html', focus: () => {} }),
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
  });
  const app = Object.assign(new EventEmitter(), { getVersion: () => '9.9.9' }); // the app's own events (the client certificate a request with no page asks for); E13: its version
  return { View, win, app, request: null as ((details: object, callback: (answer: object) => void) => void) | null }; // request: the partition's request listener
});

const openExternal = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('electron', () => ({
  shell: { openExternal },
  app: fakes.app,
  ipcMain: { handle: () => {}, on: () => {}, removeListener: () => {} }, // E4d: on, removeListener
  BrowserWindow: { fromWebContents: () => fakes.win, getAllWindows: () => [] }, // E13: getAllWindows
  session: {
    fromPartition: () => ({
      getUserAgent: () => 'UA Electron/1',
      setUserAgent: () => {},
      webRequest: { onBeforeRequest: (listener: typeof fakes.request) => void (fakes.request = listener), onBeforeSendHeaders: () => {} },
      setProxy: async () => {}, clearStorageData: async () => {}, clearCache: async () => {}, clearAuthCache: async () => {}, closeAllConnections: async () => {},
      cookies: {},
      getPreloadScripts: () => [],
      registerPreloadScript: () => {},
      setPermissionRequestHandler: () => {},
      setPermissionCheckHandler: () => {},
      setDevicePermissionHandler: () => {},
      setDisplayMediaRequestHandler: () => {},
      on: () => {},
    }),
  },
  WebContentsView: fakes.View,
}));

const { startBrowser } = await import('./index');
const { readTabsFile } = await import('./persist');
const { fakeSpineView } = await import('../../../test/support/fake-spine-view');
const { record, status: engineStatus } = await import('../../../test/support/builders');
const { registerAppWindow } = await import('../windows');
registerAppWindow(fakes.win as never);

const A = 'App-A' as AppSessionId;
const GONE = 'App-Gone' as AppSessionId;
const tab = (tabId: string, appSessionId: string) => ({ tabId, appSessionId, partition: DEFAULT_PARTITION, url: 'https://a.test/', title: 'A', favicon: null, zoom: 1, createdAt: 'c', lastShownAt: 'l' });

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'maws-browser-start-'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

// P5 O3-C (readers R6, R7): the spine's view the browser reads, holding records for `known`; `change` is a record's change
// as the view reports it (a removal fires null)
function fakeIndex(known: string[], unavailable: string | null = null) {
  const view = fakeSpineView({ records: known.map((id) => record(id)), unavailable });
  const change = (appId: AppSessionId, cause: string) => (cause === 'removed' ? view.removeRecord(appId) : view.putRecord(record(appId)));
  return { index: view as never, view, change };
}

// P5 O3-A: the browser's data as startBrowser tells it the spine's sessions (its stores unused here)
function fakeData() {
  const told: unknown[][] = [];
  const data = {
    history: {
      visit: () => {}, setTitle: () => {}, suggest: () => [],
      removePartition: (partition: string) => void told.push(['history', partition]),
      removeImportedExcept: (prefix: string, keep: string[]) => void told.push(['history but', prefix, keep]),
    },
    reattach: (sessions: Iterable<string> | null) => void told.push(['reattach', sessions === null ? null : [...sessions]]),
    sessionChanged: (appSessionId: string, removed: boolean) => void told.push(['changed', appSessionId, removed]),
  };
  return { data: data as never, told };
}

function start(view: never, more: Partial<Parameters<typeof startBrowser>[0]> = {}) {
  return startBrowser({ userData, settings: () => SETTINGS_DEFAULTS_V21.browser, view, data: fakeData().data, register: () => {}, emit: () => {}, env: {}, ...more });
}

describe('startBrowser (E4a Design §2, G4)', () => {
  it('drops at boot the tabs of a session the spine does not know, and rewrites the file at stop', () => {
    mkdirSync(join(userData, 'browser'));
    const file = join(userData, 'browser', 'tabs.json');
    writeFileSync(file, JSON.stringify({ version: 1, tabs: [tab('b_aaaaaaaaaaaa', A), tab('b_bbbbbbbbbbbb', GONE)], selected: { [A]: 'b_aaaaaaaaaaaa', [GONE]: 'b_bbbbbbbbbbbb' } }));
    const browser = start(fakeIndex([A]).index);
    expect(browser.store.list().tabs.map((t) => [t.tabId, t.suspended])).toEqual([['b_aaaaaaaaaaaa', true]]);
    browser.stop();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ tabs: [{ tabId: 'b_aaaaaaaaaaaa' }], selected: { [A]: 'b_aaaaaaaaaaaa' } });
  });

  it('a page that closes itself after stop (every page is closed there) leaves tabs.json as stop wrote it', () => {
    mkdirSync(join(userData, 'browser'));
    const file = join(userData, 'browser', 'tabs.json');
    const browser = start(fakeIndex([A]).index);
    const { tab } = browser.store.open({ appSessionId: A, url: 'https://a.test/', select: true });
    const wc = browser.store.entry(tab.tabId)!.view!.webContents as unknown as import('node:events').EventEmitter;
    browser.stop();
    expect(JSON.parse(readFileSync(file, 'utf8')).tabs).toHaveLength(1);
    vi.useFakeTimers();
    try {
      wc.emit('destroyed'); // Electron destroys each closed page a moment later
      vi.advanceTimersByTime(1000);
    } finally {
      vi.useRealTimers();
    }
    expect(JSON.parse(readFileSync(file, 'utf8')).tabs).toHaveLength(1);
  });

  it('refuses a client certificate to a request no page made (a favicon fetch), and leaves a page\'s own to its handler', () => {
    const browser = start(fakeIndex([A]).index);
    expect(fakes.app.listenerCount('select-client-certificate')).toBe(1);
    const unowned = { preventDefault: vi.fn() };
    const refuse = vi.fn();
    fakes.app.emit('select-client-certificate', unowned, null, 'https://mtls.test/favicon.ico', [{ subjectName: 'owner' }], refuse);
    expect(unowned.preventDefault).toHaveBeenCalled();
    expect(refuse).toHaveBeenCalledWith();
    const paged = { preventDefault: vi.fn() };
    const pick = vi.fn();
    fakes.app.emit('select-client-certificate', paged, { id: 3 }, 'https://mtls.test/', [{ subjectName: 'owner' }], pick);
    expect(paged.preventDefault).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    browser.stop();
    expect(fakes.app.listenerCount('select-client-certificate')).toBe(0);
  });

  it('keeps every tab while the view is unavailable', () => {
    mkdirSync(join(userData, 'browser'));
    writeFileSync(join(userData, 'browser', 'tabs.json'), JSON.stringify({ version: 1, tabs: [tab('b_bbbbbbbbbbbb', GONE)], selected: {} }));
    const browser = start(fakeIndex([], 'newer').index);
    expect(browser.store.list().tabs).toHaveLength(1);
    browser.stop();
  });

  // P5 O3-C (the O3 document §4; O3 Decision Log 11's flow-back): the data is reconciled again at each change of the view's
  // availability, which in process never comes after start, and at O3-D comes at each reattach
  it('reconciles the browser\'s data again when the view becomes available, and with nothing when it becomes unavailable', () => {
    const { index, view } = fakeIndex([A], 'mawsd is not reachable');
    const { data, told } = fakeData();
    const browser = start(index, { data });
    view.setUnavailable(null);
    view.putRecord(record(GONE));
    view.setUnavailable('mawsd is not reachable');
    expect(told).toEqual([['reattach', null], ['reattach', [A]], ['changed', GONE, false], ['reattach', null]]);
    browser.stop();
    view.setUnavailable(null);
    expect(told).toHaveLength(4);
  });

  it('closes a session\'s tabs when its record is removed, and only then', () => {
    const { index, change, view } = fakeIndex([A]);
    const browser = start(index);
    browser.store.open({ appSessionId: A, url: null, select: true });
    change(A, 'update');
    expect(browser.store.list(A).tabs).toHaveLength(1);
    change(A, 'removed');
    expect(browser.store.list(A).tabs).toEqual([]);
    browser.stop();
    expect(view.listeners()).toBe(0);
  });
});

// E4c start: the agent's presence started inside startBrowser (E4c Design §4; Decision Log 36; P1 A-54)
describe("startBrowser: the agent's presence (E4c's, re-homed when the browser tools left; P1 A-54)", () => {
  // P5 O17 M9b fix wave: the app is a tab engine only where a machine host runs (the daemon shape); the embedded shapes'
  // supervisor runs engine-host and pty-host alone, and its onState and dispatch throw for an owner it does not run
  it('on an embedded shape (no machine host) starts no tab engine and touches no machine host', () => {
    const events = new Map<string, unknown>();
    const states = new Map<string, unknown>();
    const hosts = {
      onEvent: vi.fn((name: string, listener: unknown) => {
        events.set(name, listener);
        return () => void events.delete(name);
      }),
      dispatch: vi.fn(async () => ({ ok: true })),
      onState: vi.fn((owner: string, listener: unknown) => {
        if (owner !== 'engine-host' && owner !== 'pty-host') throw new Error(`no ${owner} host runs in this process`);
        states.set(owner, listener);
        return () => void states.delete(owner);
      }),
    };
    const browser = start(fakeIndex([A]).index, { hosts: hosts as never });
    expect([...events.keys()]).toEqual(['session.status']);
    expect(states.size).toBe(0);
    browser.stop();
  });
});
// E4c end

// E13 start: cua's primitive server (the in-app browser spec of 2026-10-08, M2)
describe("startBrowser: cua's primitive server (E13)", () => {
  it('serves a socket per session from a status of its live engine (never a trust bootstrap\'s), closed with its record and at stop', async () => {
    userData = mkdtempSync('/tmp/mbs-'); // a Unix socket path must stay short
    const listeners = new Set<(payload: { appSessionId: AppSessionId; status: { process: string } }) => void>();
    const hosts = {
      onEvent: vi.fn((name: string, listener: never) => {
        if (name !== 'session.status') return () => {};
        listeners.add(listener);
        return () => void listeners.delete(listener);
      }),
      dispatch: vi.fn(async () => ({ ok: true })),
      onState: vi.fn(() => () => {}),
    };
    const { index, change } = fakeIndex([A]);
    const browser = start(index, { hosts: hosts as never });
    const dir = join(userData, 'browser', 'cua');
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const status = (appSessionId: string, process: string) => listeners.forEach((l) => l({ appSessionId: appSessionId as AppSessionId, status: { process, pid: null } as never }));
    status('a-bootstrap-id', 'ready');
    status(A, 'exited');
    expect(readdirSync(dir)).toEqual([]);
    status(A, 'ready'); // an engine that outlived the app's relaunch (D-16)
    await vi.waitFor(() => expect(readdirSync(dir)).toEqual([`${A}.sock`]));
    expect(browser.cua.socketPathFor(A)).toBe(join(dir, `${A}.sock`));
    change(A, 'removed');
    expect(readdirSync(dir)).toEqual([]);
    browser.cua.socketPathFor(A);
    browser.stop();
    expect(readdirSync(dir)).toEqual([]);
  });

  // P5 O3-D M5b fix round 1: at a reattach the mirror's follow can deliver a kept session's status before its snapshot
  // holds the record, and the snapshot fires no record event; the records' arrival sets the socket and the engine up from
  // the statuses the view kept, with no further status
  it('sets up a kept session\'s socket and engine from its retained status when the records become available', async () => {
    userData = mkdtempSync('/tmp/mbs-');
    const listeners = new Set<(payload: { appSessionId: AppSessionId; status: EngineSessionStatus }) => void>();
    const hosts = {
      onEvent: vi.fn((name: string, listener: never) => {
        if (name !== 'session.status') return () => {};
        listeners.add(listener);
        return () => void listeners.delete(listener);
      }),
      dispatch: vi.fn(async () => ({ ok: true })),
      onState: vi.fn(() => () => {}),
    };
    const view = fakeSpineView({ unavailable: 'the machine daemon’s spine is loading' });
    const browser = start(view as never, { hosts: hosts as never });
    const named = vi.spyOn(browser.cua, 'engineProcess');
    const dir = join(userData, 'browser', 'cua');
    const kept = { ...engineStatus(A), pid: 4242 };
    view.setStatus(kept); // the mirror keeps every status it hears
    listeners.forEach((l) => l({ appSessionId: A, status: kept }));
    expect(readdirSync(dir)).toEqual([]);
    expect(named).not.toHaveBeenCalled();

    view.putRecord(record(A)); // the snapshot's records (the real one fires no record event; this one's changes nothing here)
    view.setStatus({ ...engineStatus(GONE), pid: 4343 }); // a status whose session the spine does not know stays ignored
    view.setUnavailable(null);
    await vi.waitFor(() => expect(readdirSync(dir)).toEqual([`${A}.sock`]));
    expect(named.mock.calls).toEqual([[A, 4242]]);
    browser.stop();
  });

  // the socket peer authentication spec of 2026-10-09 (M2, Acceptance 4): every status of a known session names its engine
  // to the socket's peer check; the committed addon loads from the repository root (vitest's working directory)
  // macOS: the server's peer module is the committed peer identity addon, a darwin-arm64 prebuild loaded only on Apple
  // silicon macOS.
  it.skipIf(process.platform !== 'darwin')('names each known session\'s engine from its statuses: the pid while it runs, none once it exited, nothing for an unknown id', async () => {
    userData = mkdtempSync('/tmp/mbs-');
    const listeners = new Set<(payload: { appSessionId: AppSessionId; status: { process: string; pid: number | null } }) => void>();
    const hosts = {
      onEvent: vi.fn((name: string, listener: never) => {
        if (name !== 'session.status') return () => {};
        listeners.add(listener);
        return () => void listeners.delete(listener);
      }),
      dispatch: vi.fn(async () => ({ ok: true })),
      onState: vi.fn(() => () => {}),
    };
    const browser = start(fakeIndex([A]).index, { hosts: hosts as never });
    const named = vi.spyOn(browser.cua, 'engineProcess');
    const status = (appSessionId: string, process: string, pid: number | null) => listeners.forEach((l) => l({ appSessionId: appSessionId as AppSessionId, status: { process, pid } }));
    expect(browser.cua.inspect().peerModule).toBe('loaded');
    status('a-bootstrap-id', 'initializing', 4242);
    expect(named).not.toHaveBeenCalled();
    status(A, 'initializing', process.pid); // this test process stands for the engine
    expect(named).toHaveBeenLastCalledWith(A, process.pid);
    const { connectFakeHost } = await import('../../../test/support/cua-fake-host');
    const host = await connectFakeHost(browser.cua.socketPathFor(A)!); // the engine itself connects: accepted
    expect(host.hello).toMatchObject({ extensionInstanceId: `maws:${A}` });
    expect(browser.cua.inspect().sessions[A]).toMatchObject({ connections: 1, refused: 0 });
    status(A, 'exited', process.pid);
    expect(named).toHaveBeenLastCalledWith(A, null);
    await host.close();
    browser.stop();
  });
});
// E13 end

// P5 O7 M3: the in-app browser for a session on another machine (src/main/browser/machines.ts, forwarded.ts): its tabs
// are this Mac's, keyed by the session's address, kept across a relaunch, said from its machine with its bare id; a page
// of the machine's opens its port again lazily.
describe('startBrowser: a session on another machine', () => {
  const LOCAL = 'LocalMachineRef0000' as never;
  const OTHER = 'OtherMachineRef0000' as never;
  const THIRD = 'ThirdMachineRef0000' as never;
  const R = 'App-Remote' as AppSessionId;
  const R_KEY = `${OTHER}/${R}`; // the store's key of OTHER's session R (machines.ts)
  const FORWARDED = { tabId: 'b_cccccccccccc', appSessionId: R_KEY, partition: DEFAULT_PARTITION, url: 'http://127.0.0.1:49152/app/?q=1', title: 'Dev', favicon: null, zoom: 1, createdAt: 'c', lastShownAt: 'l', forward: { machine: OTHER, port: 5173, localPort: 49152 } };
  type Handler = (input: unknown, context: unknown) => unknown;
  const PAGE = 'http://localhost:5173/app/?q=1'; // what that file says, written by a build that loaded it from a listener
  type Listed = { tabs: { tabId: string; appSessionId: string }[]; selected: Record<string, string | null> };

  function lab(answer: () => Promise<unknown> = async () => ({ ok: true, value: undefined }), listen: (n: number) => Promise<unknown> = async () => ({ ok: true, value: { localPort: 50001 } })) {
    let listens = 0;
    mkdirSync(join(userData, 'browser'));
    const file = join(userData, 'browser', 'tabs.json');
    writeFileSync(file, JSON.stringify({ version: 1, tabs: [tab('b_aaaaaaaaaaaa', A), FORWARDED], selected: { [A]: 'b_aaaaaaaaaaaa', [R_KEY]: FORWARDED.tabId }, machines: { [R_KEY]: OTHER } }));
    const handlers = new Map<string, Handler>();
    const here: Array<[string, unknown]> = [];
    const fromThere: Array<[unknown, string, unknown]> = [];
    let live = false;
    const opens: Array<[unknown, number]> = [];
    const forwards = {
      grant: async (machine: never, port: number) => {
        opens.push([machine, port]);
        const result = (await answer()) as { ok: boolean };
        live = result.ok;
        return result as never;
      },
      granted: () => live,
      release: () => {},
      refusal: () => null,
      connect: () => {},
      open: async () => (await listen(++listens)) as never,
    };
    let enrolled: (now: Map<never, string>) => void = () => {};
    const { data, told } = fakeData();
    const browser = start(fakeIndex([A]).index, {
      data,
      register: ((name: string, handler: Handler) => void handlers.set(name, handler)) as never,
      emit: ((name: string, payload: unknown) => void here.push([name, payload])) as never,
      remote: { local: LOCAL, emitFrom: ((machine: unknown, name: string, payload: unknown) => void fromThere.push([machine, name, payload])) as never, forwards, onEnrolled: (listener) => ((enrolled = listener as never), () => {}), nameOf: () => 'Other' },
    });
    const call = (name: string, input: unknown, target: unknown) => handlers.get(name)!(input, { ...contextOf(fakes.win.webContents), target });
    let requests = 0;
    const request = (url: string, webContents: unknown) => new Promise((resolve) => fakes.request!({ id: ++requests, url, resourceType: 'mainFrame', webContents }, resolve));
    return { file, browser, call, here, fromThere, opens, request, told, settled: (...of: [never, string][]) => enrolled(new Map(of)) };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const changed = (events: Array<[unknown, string, unknown]>) =>
    events.filter(([, name]) => name === 'browser.tabs.changed').map(([machine, , payload]) => {
      const { appSessionId, tabs } = payload as { appSessionId: string; tabs: { tabId: string; appSessionId: string }[] };
      return [machine, appSessionId, tabs.map((t) => `${t.tabId}@${t.appSessionId}`)];
    });

  it('keeps its tabs at boot, lists them only for its machine with its bare id, and says their changes from it', async () => {
    const l = lab();
    expect(l.browser.store.list().tabs.map((t) => t.tabId)).toEqual(['b_aaaaaaaaaaaa', FORWARDED.tabId]); // the spine knows only A
    expect(l.opens).toEqual([]); // restored suspended, its port not opened
    const mine = l.call('browser.tabs.list', {}, LOCAL) as Listed;
    expect([mine.tabs.map((t) => t.tabId), mine.selected]).toEqual([['b_aaaaaaaaaaaa'], { [A]: 'b_aaaaaaaaaaaa' }]);
    const theirs = l.call('browser.tabs.list', { appSessionId: R }, OTHER) as Listed;
    expect(theirs).toMatchObject({ tabs: [{ tabId: FORWARDED.tabId, appSessionId: R, url: PAGE, machine: OTHER }], selected: { [R]: FORWARDED.tabId } });
    l.browser.store.update(FORWARDED.tabId, { title: 'Dev server' });
    l.browser.store.update('b_aaaaaaaaaaaa', { title: 'Local' });
    await settle();
    expect(changed(l.fromThere)).toEqual([[OTHER, R, [`${FORWARDED.tabId}@${R}`]]]);
    expect(l.here.map(([name, payload]) => [name, (payload as { appSessionId: string }).appSessionId])).toEqual([['browser.tabs.changed', A]]);
    l.browser.stop();
    expect(JSON.parse(readFileSync(l.file, 'utf8'))).toMatchObject({ machines: { [R_KEY]: OTHER }, tabs: [{ tabId: 'b_aaaaaaaaaaaa' }, { tabId: FORWARDED.tabId, appSessionId: R_KEY, url: 'http://127.0.0.1:5173/app/?q=1', forward: { machine: OTHER, port: 5173, localPort: 5173 } }] }); // for a build from before
  });

  // RW11 H3: ../machines/departures.ts tells it
  it('a removed machine’s tabs close, and a chat’s here that mean it; one enrolled again keeps its own; the mark goes with them', async () => {
    const l = lab();
    const opened = (session: string, machine: never) => (l.call('browser.tabs.open', { appSessionId: session, url: 'https://a.test/', select: true }, machine) as { tab: { tabId: string } }).tab.tabId;
    const third = opened(R, THIRD);
    const meant = opened(A, LOCAL);
    l.browser.store.update(meant, { machine: OTHER });
    expect(await l.browser.departures.mark()).toBeNull();
    const mark = { version: 4, hash: 'h', certified: {} };
    await l.browser.departures.tell(new Map([[OTHER as string, { is: 'removed', name: 'o' }], [THIRD as string, { is: 'enrolled', name: 't' }]]), mark);
    expect(l.browser.store.list().tabs.map((t) => t.tabId)).toEqual(['b_aaaaaaaaaaaa', third]);
    await settle();
    expect(changed(l.fromThere).at(-1)).toEqual([OTHER, R, []]); // the windows hear it
    l.browser.stop();
    const { file } = readTabsFile(l.file);
    expect([file.mark, file.tabs.map((t) => t.tabId), file.machines]).toEqual([mark, ['b_aaaaaaaaaaaa', third], { [`${THIRD}/${R}`]: THIRD }]);
  });

  it('keeps two machines’ sessions of one bare id apart: their tabs, selections and events, whichever is listed last', async () => {
    const l = lab();
    const TWIN = 'App-Twin' as AppSessionId;
    const a = (l.call('browser.tabs.open', { appSessionId: TWIN, url: 'https://a.test/', select: true }, OTHER) as { tab: { tabId: string; appSessionId: string } }).tab;
    const b = (l.call('browser.tabs.open', { appSessionId: TWIN, url: 'https://b.test/', select: true }, THIRD) as { tab: { tabId: string; appSessionId: string } }).tab;
    expect([a.appSessionId, b.appSessionId]).toEqual([TWIN, TWIN]); // each said by its bare id
    const listedOn = (machine: never) => l.call('browser.tabs.list', { appSessionId: TWIN }, machine) as Listed;
    expect(listedOn(OTHER)).toMatchObject({ tabs: [{ tabId: a.tabId }], selected: { [TWIN]: a.tabId } });
    expect(listedOn(THIRD)).toMatchObject({ tabs: [{ tabId: b.tabId }], selected: { [TWIN]: b.tabId } });
    expect(listedOn(OTHER).tabs).toHaveLength(1); // a list never moves a session to another machine
    // a tab of THIRD's session can't be selected for OTHER's
    expect(() => l.call('browser.tabs.select', { appSessionId: TWIN, tabId: b.tabId }, OTHER)).toThrow();
    l.fromThere.length = 0;
    l.browser.store.update(a.tabId, { title: 'A' });
    l.browser.store.update(b.tabId, { title: 'B' });
    await settle();
    expect(changed(l.fromThere)).toEqual([
      [OTHER, TWIN, [`${a.tabId}@${TWIN}`]],
      [THIRD, TWIN, [`${b.tabId}@${TWIN}`]],
    ]);
    l.browser.stop();
    expect(JSON.parse(readFileSync(l.file, 'utf8')).machines).toMatchObject({ [R_KEY]: OTHER, [`${OTHER}/${TWIN}`]: OTHER, [`${THIRD}/${TWIN}`]: THIRD });
  });

  it('reuses an old local tab whose machine was implicit', () => {
    const l = lab();
    const tabId = 'b_aaaaaaaaaaaa';
    l.browser.store.update(tabId, { url: PAGE });
    const opened = l.browser.store.open({ appSessionId: A, url: PAGE, reuse: 'url', select: true });
    expect(opened.tab.tabId).toBe(tabId);
    l.browser.stop();
  });

  it('keeps this Mac as the localhost of a web tab after Send and a restart', async () => {
    const l = lab();
    l.browser.store.handOver(A, R_KEY as AppSessionId);
    l.browser.stop();
    const { readTabsFile } = await import('./persist');
    const { withMachines } = await import('./forwarded');
    const restored = withMachines(readTabsFile(l.file).file, LOCAL, () => OTHER);
    expect(restored.tabs.find((tab) => tab.tabId === 'b_aaaaaaaaaaaa')?.machine).toBe(LOCAL);
  });

  it('forgets a legacy forwarded address when the machine changes before the tab’s first load', () => {
    const l = lab();
    l.settled([OTHER, 'mine']);
    l.settled([OTHER, 'replaced']);
    expect(l.browser.store.require(FORWARDED.tabId).tab.url).toBe('');
    expect(l.opens).toHaveLength(0);
    l.browser.stop();
  });

  it('never resumes an unseen page of a retired enrollment or keeps its private address', async () => {
    const l = lab();
    const { store } = l.browser;
    const { tabId } = FORWARDED;
    l.settled([OTHER, 'mine']);
    store.load(tabId, PAGE);
    Object.assign(store.require(tabId).view!.webContents.navigationHistory, { getAllEntries: () => [{ url: PAGE, title: 'Dev' }] });
    store.navigationCommitted(tabId, { url: PAGE, canGoBack: false, canGoForward: false });
    store.loadStopped(tabId, { canGoBack: false, canGoForward: false });
    expect(await store.suspendUnseen(tabId, 0)).toBe(true);
    l.settled([OTHER, 'enrolled anew']);
    expect(store.resume(tabId)).toBe(false);
    expect(store.require(tabId).unseen).toBeNull();
    expect(store.require(tabId).tab.url).toBe('');
    l.browser.stop();
    expect(readFileSync(l.file, 'utf8')).not.toContain('?q=1');
  });

  it('an aborted navigation cannot put a retired machine’s address back', () => {
    const l = lab();
    const { store } = l.browser;
    const { tabId } = FORWARDED;
    l.settled([OTHER, 'mine']);
    store.load(tabId, PAGE);
    store.navigationCommitted(tabId, { url: PAGE, canGoBack: false, canGoForward: false });
    store.cross(tabId, 'https://a.test/');
    l.settled([OTHER, 'enrolled anew']);
    store.loadStopped(tabId, { canGoBack: false, canGoForward: false });
    expect(store.require(tabId).tab.url).not.toBe(PAGE);
    l.browser.stop();
  });

  it('clears Back to a retired machine without closing the web page in front', () => {
    const l = lab();
    const { store } = l.browser;
    const { tabId } = FORWARDED;
    l.settled([OTHER, 'mine']);
    store.load(tabId, PAGE);
    store.suspend(tabId);
    const url = 'https://a.test/';
    store.load(tabId, url);
    const { view } = store.require(tabId);
    const clear = vi.fn();
    Object.assign(view!.webContents.navigationHistory, { getAllEntries: () => [{ url: PAGE, title: 'Dev' }, { url, title: 'Site' }], clear });
    store.navigationCommitted(tabId, { url, canGoBack: true, canGoForward: false });
    l.settled([OTHER, 'enrolled anew']);
    expect(clear).toHaveBeenCalledOnce();
    expect(store.require(tabId).view).toBe(view);
    expect(store.require(tabId).tab).toMatchObject({ url, canGoBack: false });
    l.browser.stop();
  });

  it('forgets what was visited on a machine with what its pages stored: when it goes, and at a start what one before left', async () => {
    const l = lab();
    expect(l.told).toContainEqual(['history but', 'persist:maws-machine-', []]);
    l.settled([OTHER, 'mine']);
    l.call('browser.tabs.navigate', { tabId: FORWARDED.tabId, to: 'reload' }, LOCAL);
    const { storage } = l.browser.store.entry(FORWARDED.tabId)!;
    expect(storage).toMatch(/^persist:maws-machine-/);
    l.settled([OTHER, 'enrolled anew']);
    expect(l.told).toContainEqual(['history', storage]);
    expect(l.browser.store.entry(FORWARDED.tabId)!.view).toBeNull();
    l.browser.stop();
  });

  it('loads a restored tab by the partition’s rule, which opens its port again for the page as it is', async () => {
    const l = lab();
    expect(l.call('browser.tabs.navigate', { tabId: FORWARDED.tabId, to: 'reload' }, LOCAL)).toEqual({ accepted: true });
    const { view } = l.browser.store.require(FORWARDED.tabId);
    expect(await l.request(PAGE, view!.webContents)).toEqual({});
    expect(l.browser.store.require(FORWARDED.tabId).storage).toMatch(/^persist:maws-machine-/);
    expect(l.opens).toEqual([[OTHER, 5173]]);
    l.browser.stop();
  });

  it('marks the tab failed with why when its port can’t be opened, and asks again only when asked', async () => {
    const l = lab(async () => ({ ok: false, error: { code: 'host_unavailable', message: 'machine Other is not connected' } }));
    l.call('browser.tabs.navigate', { tabId: FORWARDED.tabId, to: 'reload' }, LOCAL);
    const wc = l.browser.store.require(FORWARDED.tabId).view!.webContents as unknown as import('node:events').EventEmitter;
    expect(await l.request(PAGE, wc)).toEqual({ cancel: true });
    wc.emit('did-fail-load', {}, -20, 'ERR_BLOCKED_BY_CLIENT', PAGE, true);
    expect(l.browser.store.require(FORWARDED.tabId).tab).toMatchObject({ failed: { forward: { machine: OTHER, port: 5173, why: 'unreachable' } }, loading: false, url: PAGE });
    expect(l.opens).toHaveLength(1);
    l.call('browser.tabs.navigate', { tabId: FORWARDED.tabId, to: 'reload' }, LOCAL); // the error page's Retry
    await l.request(PAGE, wc);
    expect(l.opens).toHaveLength(2);
    expect(l.browser.store.require(FORWARDED.tabId).tab.failed).toBeNull();
    l.browser.stop();
  });

  // RW9 F5: a chat set to start on another machine, and the session it becomes there
  it('gives a chat’s tabs to its session there, said from its machine; a tab moved to this Mac’s own localhost loads from it', async () => {
    const l = lab();
    const { tab: made } = l.call('browser.tabs.open', { appSessionId: A, url: 'https://a.test/', select: true, machine: OTHER }, LOCAL) as { tab: { tabId: string } };
    l.call('browser.tabs.handOver', { chat: A, appSessionId: 'App-New' }, OTHER);
    await settle();
    expect(changed(l.fromThere)).toEqual([[OTHER, 'App-New', [`b_aaaaaaaaaaaa@App-New`, `${made.tabId}@App-New`]]]);
    l.call('browser.tabs.setMachine', { tabId: FORWARDED.tabId, machine: LOCAL }, LOCAL);
    const { tab: moved } = l.browser.store.require(FORWARDED.tabId);
    expect([moved.machine, moved.url]).toEqual([LOCAL, PAGE]);
    l.browser.stop();
  });

  it('opens a page of it in the default browser by a port of this Mac’s, never this Mac’s own of that number, and says when it can’t', async () => {
    const l = lab(undefined, async (n) => (n === 1 ? { ok: false, error: { code: 'internal', message: 'no' } } : { ok: true, value: { localPort: 50001 } }));
    const out = async () => (l.call('browser.tabs.openExternal', { tabId: FORWARDED.tabId }, LOCAL), await settle());
    await out();
    expect(openExternal).not.toHaveBeenCalled();
    expect(l.fromThere.at(-1)).toEqual([OTHER, 'browser.notice', { appSessionId: R, tabId: FORWARDED.tabId, kind: 'forwardRefused', name: 'Other' }]);
    await out();
    l.call('browser.tabs.setMachine', { tabId: FORWARDED.tabId, machine: LOCAL }, LOCAL);
    await out();
    expect(openExternal.mock.calls).toEqual([['http://127.0.0.1:50001/app/?q=1'], [PAGE]]);
    l.browser.stop();
  });

  it('drops the tabs of a chat discarded before it started, and keeps those of one that started', async () => {
    vi.useFakeTimers();
    try {
      const index = fakeIndex([A]);
      const browser = start(index.index);
      const chat = 'App-Chat' as AppSessionId;
      for (const id of [A, chat]) browser.store.open({ appSessionId: id, url: null, select: true });
      for (const id of [A, chat]) index.view.removeIntent(id);
      vi.advanceTimersByTime(1000);
      expect([A, chat].map((id) => browser.store.list(id).tabs.length)).toEqual([1, 0]);
      browser.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

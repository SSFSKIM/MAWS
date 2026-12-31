// Whose `localhost` a tab means, over the real tab store and storages (forwarded.ts, machine-storage.ts): every request of
// its page sent to its machine's port or nowhere, in its machine's storage (RW9 F5). A view is stood in for by one that
// keeps its partition and history; `ask` is the request Chromium would make of it, answered by the rule.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session, WebContents, WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import type { IpcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { forwardedTabs, OWN_PORTS_MAX, withMachines, type BrowserForwards } from './forwarded';
import { MachineStorage } from './machine-storage';
import { Navigator } from './navigation';
import { TabStore } from './tabs';

const S = 'OtherMachineRef0000/App-R' as AppSessionId; // a remote session's key (machines.ts)
const LOCAL = 'LocalMachineRef0000' as MachineRef;
const OTHER = 'OtherMachineRef0000' as MachineRef;
const THIRD = 'ThirdMachineRef0000' as MachineRef;
const WEB = 'https://example.com/';
const PAGE = 'http://localhost:5173/';
type Entry = { url: string; title: string; pageState?: string };
type Granted = CommandResult<CommandName>;
const YES: Granted = { ok: true, value: undefined };

const originOf = (url: string) => new URL(url).origin;

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** A page's contents, its history as Chromium keeps it. */
function contents(partition: string, opener: object | null = null) {
  const history = { entries: [] as Entry[], index: -1 };
  return {
    partition,
    history,
    opener,
    destroyed: false,
    loadURL: vi.fn<(url: string, load?: object) => Promise<void>>(() => Promise.resolve()),
    close() {
      this.destroyed = true;
    },
    isDestroyed() {
      return this.destroyed;
    },
    navigationHistory: {
      getAllEntries: () => [...history.entries],
      getActiveIndex: () => history.index,
      getEntryAtIndex: (at: number) => history.entries[at],
      canGoBack: () => history.index > 0,
      canGoForward: () => history.index < history.entries.length - 1,
      goBack: () => void (history.index -= 1),
      restore: (to: { entries: Entry[]; index: number }) => {
        history.entries = [...to.entries];
        history.index = to.index;
        return Promise.resolve();
      },
    },
  };
}
type Contents = ReturnType<typeof contents>;

function world({ answer: first = async () => YES }: { answer?: (machine: MachineRef, port: number) => Promise<Granted> } = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'maws-forwarded-'));
  stops.push(() => rmSync(userData, { recursive: true, force: true }));
  const live = new Set<string>();
  const asked: [MachineRef, number][] = [];
  const released: [MachineRef, number][] = [];
  const lost: string[] = [];
  const refusals = new Map<string, IpcError>(); // a port's, by its machine
  let clock = 1_000_000;
  const world = { answer: first };
  const forwards: BrowserForwards = {
    async grant(machine, port) {
      asked.push([machine, port]);
      const result = await world.answer(machine, port);
      if (result.ok) live.add(`${machine} ${port}`);
      return result;
    },
    granted: (machine, port) => live.has(`${machine} ${port}`),
    release: (machine, port) => void released.push([machine, port]),
    refusal: (machine, port) => refusals.get(`${machine} ${port}`) ?? null,
    open: async (machine, port) => (await world.answer(machine, port)).ok ? { ok: true, value: { localPort: 50000 + port } } : ({ ok: false, error: { code: 'internal', message: 'no' } } as never),
  };
  const storages = new MachineStorage({ userData, allowed: () => true, connect: () => {}, log: () => {}, startProxy: async () => ({ port: 1, credentials: { username: 'u', password: 'p' }, close: () => {} }) });
  const opened = new Set<string>();
  const store: TabStore = new TabStore({
    emit: (name, payload) => void (name === 'browser.notice' && (payload as { kind: string }).kind === 'openerLost' && lost.push((payload as { tabId: string }).tabId)),
    createView: (tab, adopted?: WebContents, partition = tab.partition) => {
      if (!opened.has(partition)) storages.prepare({ setProxy: async () => {}, clearStorageData: async () => {}, clearCache: async () => {}, clearAuthCache: async () => {}, closeAllConnections: async () => {} } as unknown as Session, partition);
      opened.add(partition);
      return { webContents: adopted ?? contents(partition) } as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    storageFor: (entry, url) => forwarded.storageFor(entry, url),
    schedule: () => {},
    machineOf: (id) => (id === S ? OTHER : undefined),
  });
  const forwarded = forwardedTabs({ store, forwards, storages, local: LOCAL, log: () => {}, now: () => clock });
  const open = (url: string | null, more: { machine?: MachineRef; appSessionId?: AppSessionId } = {}) => store.open({ appSessionId: S, url, select: true, ...more }).tab.tabId;
  const entry = (tabId: string) => store.require(tabId);
  const page = (tabId: string) => entry(tabId).view!.webContents as unknown as Contents;
  let requests = 0;
  const ask = async (tabId: string, url: string, { kind = 'mainFrame', id = ++requests, from, ...more }: { kind?: string; id?: number; from?: string } & Record<string, unknown> = {}) =>
    forwarded.rule({ id, url, resourceType: kind as 'mainFrame', webContents: page(tabId) as unknown as WebContents, ...(from !== undefined && { initiatorOrigin: from }), ...more }, entry(tabId).storage);
  /** The page came: as Chromium says it, with its place in the history. */
  const commit = (tabId: string, url: string) => {
    const { history } = page(tabId);
    if (history.entries[history.index]?.url !== url) {
      history.entries = [...history.entries.slice(0, history.index + 1), { url, title: '' }];
      history.index += 1;
    }
    store.update(tabId, { loading: true });
    store.navigationCommitted(tabId, { url, canGoBack: history.index > 0, canGoForward: false });
    store.loadStopped(tabId, { canGoBack: false, canGoForward: false });
  };
  /** Loaded and shown: the rule asked, the page come. */
  const show = async (tabId: string, url: string) => {
    expect(await ask(tabId, url)).toBeUndefined();
    commit(tabId, url);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const machines = (tabId: string) => storages.machineOf(entry(tabId).storage);
  const why = (tabId: string, url: string) => forwarded.refused(entry(tabId), url)?.forward;
  /** A page's form on its way: let through to its headers, which say the type of its body, and stopped there. */
  const send = async (tabId: string, url: string, uploadData: object[], type: string, id = ++requests) => {
    expect(await ask(tabId, url, { id, from: originOf(entry(tabId).tab.url), method: 'POST', uploadData })).toBeUndefined();
    const details = { id, url, method: 'POST', requestHeaders: { 'Content-Type': type }, webContents: page(tabId) as unknown as WebContents };
    expect(await forwarded.sent(details, { get: async () => [] })).toEqual({ cancel: true });
    await settle();
  };
  const navigator = new Navigator({
    store, history: { visit: () => {}, setTitle: () => {} }, favicons: { resolve: async () => null }, emit: () => {}, seam: { line: () => {}, openExternal: () => {} },
    resend: (one, url) => forwarded.resend(one, url),
  });
  /** As `browser.tabs.setMachine` does it (register.ts), of a tab that shows no loopback address. */
  const setMachine = (tabId: string, machine: MachineRef) => void store.update(tabId, { machine });
  return Object.assign(world, { store, navigator, setMachine, forwarded, storages, refusals, send, live, asked, released, lost, open, entry, page, ask, commit, show, settle, machines, why, userData, pass: (ms: number) => void (clock += ms), used: (tabId: string) => entry(tabId).input.emit({ kind: 'key', source: 'human', at: clock, activation: true } as never) });
}

it('leaves an internal Options page to the extension rules at both request stages', async () => {
  const w = world();
  const extensionId = 'nenbjdahllkkbfanbpfmmdacjencdfpg';
  const url = `chrome-extension://${extensionId}/options.html`;
  const { tab } = w.store.open({ appSessionId: S, url, select: true, internal: { kind: 'extension', extensionId, title: 'Options' } });
  expect(await w.ask(tab.tabId, url, { id: 41 })).toBeUndefined();
  const details = { id: 41, url, method: 'GET', requestHeaders: {}, webContents: w.page(tab.tabId) as unknown as WebContents };
  expect(await w.forwarded.sent(details, { get: async () => [] })).toBeUndefined();
  expect(w.asked).toEqual([]);
});

describe('a page of a tab of another machine is that machine’s or is not shown', () => {
  it.each([['localhost', PAGE], ['127.0.0.1', 'http://127.0.0.1:5173/a?q=1'], ['IPv6', 'http://[::1]:5173/'], ['https', 'https://localhost:5173/']])('opens the port and loads %s at its own address, in the machine’s storage', async (_what, url) => {
    const w = world();
    const id = w.open(url);
    expect([w.machines(id), w.page(id).partition]).toEqual([OTHER, w.storages.partitionOf(OTHER)]);
    expect(await w.ask(id, url)).toBeUndefined();
    expect(w.asked).toEqual([[OTHER, 5173]]);
    expect(await w.ask(id, url)).toBeUndefined();
    expect(w.asked, 'once').toHaveLength(1);
  });

  it('asks 0.0.0.0 and [::], as a server prints them, as localhost', async () => {
    const w = world();
    const id = w.open('http://0.0.0.0:5173/x');
    expect(await w.ask(id, 'http://0.0.0.0:5173/x')).toEqual({ redirectURL: 'http://localhost:5173/x' });
    expect(await w.ask(id, 'http://[::]:5173/')).toEqual({ redirectURL: PAGE });
  });

  it.each([
    ['this person may not', { ok: false, error: { code: 'internal', message: 'refused', issues: { refusal: 'grade' } } }, 'grade'],
    ['the machine is away', { ok: false, error: { code: 'host_unavailable', message: 'not connected' } }, 'unreachable'],
  ])('shows nothing when %s, and says why once', async (_what, refusal, why) => {
    const w = world({ answer: async () => refusal as Granted });
    const id = w.open(PAGE);
    expect(await w.ask(id, PAGE)).toEqual({ cancel: true });
    expect([w.why(id, PAGE), w.why(id, PAGE)]).toEqual([{ machine: OTHER, port: 5173, why }, undefined]);
  });

  it('refuses a loopback address no port can be opened for', async () => {
    const w = world();
    const id = w.open('http://127.0.0.2:3000/');
    expect(await w.ask(id, 'http://127.0.0.2:3000/')).toEqual({ cancel: true });
    expect(w.why(id, 'http://127.0.0.2:3000/')).toEqual({ machine: OTHER, port: null, why: 'unnamed' });
  });

  it('keeps a tab of this Mac, and two machines’ pages of one address, apart', async () => {
    const w = world();
    const [mine, theirs, thirds] = [w.open(PAGE, { machine: LOCAL }), w.open(PAGE), w.open(PAGE, { machine: THIRD })];
    expect(await w.ask(mine, PAGE)).toBeUndefined();
    expect(w.asked).toEqual([]);
    expect(w.entry(mine).storage).toBe(DEFAULT_PARTITION);
    expect(new Set([mine, theirs, thirds].map((id) => w.entry(id).storage)).size).toBe(3);
    expect(w.store.open({ appSessionId: S, url: PAGE, select: true, reuse: 'url' }).tab.tabId).toBe(theirs);
  });

  it('asks nothing while the storage has no way to its machine', async () => {
    const w = world();
    const broken = w.storages.ready;
    w.storages.ready = async () => false;
    const id = w.open(PAGE);
    expect(await w.ask(id, PAGE)).toEqual({ cancel: true });
    expect(w.why(id, PAGE)).toEqual({ machine: OTHER, port: 5173, why: null });
    w.storages.ready = broken;
  });
});

describe('who opens a port', () => {
  const site = async () => {
    const w = world();
    const id = w.open(WEB);
    await w.show(id, WEB);
    return { w, id };
  };

  it('stops a page that goes to a port of the machine by itself; Try again is the person’s, and opens it', async () => {
    const { w, id } = await site();
    expect(await w.ask(id, 'http://localhost:9200/', { from: WEB.slice(0, -1) })).toEqual({ cancel: true });
    expect([w.asked, w.why(id, 'http://localhost:9200/')?.why]).toEqual([[], 'unasked']);
    w.store.load(id, 'http://localhost:9200/');
    expect(await w.ask(id, 'http://localhost:9200/')).toBeUndefined();
    expect(w.asked).toEqual([[OTHER, 9200]]);
  });

  it('opens it for a page the person has just used, and not for where a site they asked for sends them', async () => {
    const { w, id } = await site();
    w.used(id);
    expect(await w.ask(id, 'http://localhost:3000/', { from: 'https://example.com' })).toEqual({ cancel: true }); // and is loaded where it belongs
    expect(w.asked).toEqual([[OTHER, 3000]]);
    w.pass(6000);
    w.store.beginNavigation(id, { url: 'https://t.co/x' });
    expect(await w.ask(id, 'https://t.co/x', { id: 77 })).toBeUndefined();
    expect(await w.ask(id, 'http://localhost:9200/', { id: 77 })).toEqual({ cancel: true });
    expect(w.asked).toHaveLength(1);
  });

  it('lets a sign-in elsewhere come back by itself to the port the tab had', async () => {
    const w = world();
    const id = w.open(PAGE);
    await w.show(id, PAGE);
    expect(await w.ask(id, 'https://login.example/', { from: 'http://localhost:5173' })).toEqual({ cancel: true });
    await w.settle();
    expect([w.machines(id), w.released]).toEqual([null, []]);
    await w.show(id, 'https://login.example/');
    w.pass(60_000);
    expect(await w.ask(id, 'https://login.example/next', { id: 900 })).toBeUndefined();
    expect(await w.ask(id, 'http://localhost:5173/back?code=1', { id: 900 })).toEqual({ cancel: true });
    await w.settle();
    expect(w.machines(id)).toBe(OTHER);
    expect(await w.ask(id, 'http://localhost:5173/back?code=1')).toBeUndefined();
    expect(w.asked).toHaveLength(1);
  });

  it('is no way for a site in another tab of the machine to a port it never had; one asked for there is not asked of the machine again', async () => {
    const w = world();
    await w.show(w.open(PAGE), PAGE);
    const site = w.open(WEB);
    await w.show(site, WEB);
    expect(await w.ask(site, PAGE, { from: 'https://example.com' })).toEqual({ cancel: true });
    expect(w.why(site, PAGE)?.why).toBe('unasked');
    const other = w.open('http://localhost:5173/other');
    expect(await w.ask(other, 'http://localhost:5173/other')).toBeUndefined();
  });

  it('lets a sign-in in a pop-up come back by itself to the port of the page that opened it', async () => {
    const w = world();
    const app = w.open(PAGE);
    await w.show(app, PAGE);
    const popup = w.store.adoptChild(w.entry(app), { url: 'https://login.example/', select: true, webContents: contents(w.entry(app).storage, {}) as unknown as WebContents }).tab.tabId;
    await w.show(popup, 'https://login.example/');
    expect(await w.ask(popup, 'http://localhost:9200/', { from: 'https://login.example' })).toEqual({ cancel: true });
    expect(await w.ask(popup, 'http://localhost:5173/back?code=1', { from: 'https://login.example' })).toBeUndefined();
    expect(w.asked).toEqual([[OTHER, 5173]]);
  });

  it('says the machine’s no for a port that was open, where the load came to a reset', async () => {
    const w = world();
    const id = w.open(PAGE);
    await w.show(id, PAGE);
    expect(await w.ask(id, PAGE)).toBeUndefined();
    expect(w.forwarded.refused(w.entry(id), PAGE)).toBeNull(); // nothing listens
    w.refusals.set(`${OTHER} 5173`, { code: 'internal', message: 'refused grade', issues: { refusal: 'grade' } });
    expect(w.why(id, PAGE)).toEqual({ machine: OTHER, port: 5173, why: 'grade' });
    expect(w.forwarded.refused(w.entry(id), WEB)).toBeNull();
  });

  it('ends a port with the last tab that asked for it: closed, unloaded, or set to this Mac', async () => {
    const w = world();
    const [one, two, three] = [w.open(PAGE), w.open('http://localhost:5173/two'), w.open('http://localhost:8000/')];
    await w.show(one, PAGE);
    await w.show(two, 'http://localhost:5173/two');
    await w.show(three, 'http://localhost:8000/');
    w.store.close(one);
    await w.settle();
    expect([w.released, w.forwarded.inUse(OTHER, 5173)]).toEqual([[], true]);
    w.store.suspend(two);
    await w.settle();
    expect([w.released, w.forwarded.inUse(OTHER, 5173)]).toEqual([[[OTHER, 5173]], false]);
    w.store.update(three, { machine: LOCAL });
    expect(w.forwarded.inUse(OTHER, 8000)).toBe(false);
  });
});

describe('what a page of the machine asks besides', () => {
  const OWN = 'http://localhost:5173';
  const page = async (answer?: (machine: MachineRef, port: number) => Promise<Granted>) => {
    const w = world(answer && { answer });
    const id = w.open(PAGE);
    await w.show(id, PAGE);
    const besides = (url: string, kind = 'xhr', from: string | undefined = OWN, more: object = {}) => w.ask(id, url, { kind, from, ...more });
    return { w, id, besides };
  };

  it('opens another port of that machine under the same right: an API, a socket, a frame; and says no when the right is missing', async () => {
    const { w, id, besides } = await page(async (_machine, port) => (port === 6666 ? ({ ok: false, error: { code: 'internal', message: 'no' } } as Granted) : YES));
    expect(await besides('http://localhost:5173/app.js', 'script')).toBeUndefined();
    expect(await besides('http://localhost:8000/api')).toBeUndefined();
    expect(await besides('ws://127.0.0.1:24678/hmr', 'webSocket')).toBeUndefined();
    expect(await besides('http://0.0.0.0:8000/api')).toEqual({ redirectURL: 'http://localhost:8000/api' });
    expect(await besides('ws://0.0.0.0:8000/', 'webSocket')).toEqual({ cancel: true });
    expect(await besides('http://127.0.0.2/', 'subFrame')).toEqual({ cancel: true });
    expect(await besides('http://localhost:6666/')).toEqual({ cancel: true });
    expect(await besides('https://cdn.example/x.js', 'script')).toBeUndefined();
    expect(w.asked).toEqual([[OTHER, 5173], [OTHER, 8000], [OTHER, 24678], [OTHER, 6666]]);
    w.store.close(id);
    await w.settle();
    expect(w.released).toEqual([[OTHER, 5173], [OTHER, 8000], [OTHER, 24678]]);
  });

  it('opens at most so many for a tab, however many are asked for at once', async () => {
    const { w, besides } = await page();
    const answers = await Promise.all(Array.from({ length: OWN_PORTS_MAX + 4 }, (_, i) => besides(`http://localhost:${9000 + i}/`)));
    expect(answers.filter((answer) => answer === undefined)).toHaveLength(OWN_PORTS_MAX);
    expect(w.asked).toHaveLength(OWN_PORTS_MAX + 1);
    expect(await besides('http://localhost:9000/again')).toBeUndefined();
  });

  it('opens and reaches nothing for a page from elsewhere inside it, nor for a frame of no origin beyond the ports in use', async () => {
    const { w, besides } = await page();
    const frame = (...origins: string[]) => origins.reduceRight<object | null>((parent, origin) => ({ origin, parent }), null);
    expect(await besides('http://localhost:5173/', 'xhr', 'https://ads.example')).toEqual({ cancel: true });
    expect(await besides('http://localhost:8000/', 'xhr', 'https://ads.example')).toEqual({ cancel: true });
    expect(await besides('http://localhost:5173/x.png', 'image', 'null', { frame: frame('null', OWN) })).toBeUndefined();
    expect(await besides('http://localhost:8000/x.png', 'image', 'null', { frame: frame('null', OWN) })).toEqual({ cancel: true });
    expect(await besides('http://localhost:5173/x.png', 'image', 'null', { frame: frame('null', 'https://ads.example', OWN) })).toEqual({ cancel: true });
    expect(w.asked).toHaveLength(1);
  });

  it('reaches neither machine for a site, whose tab’s localhost is not this Mac’s; in a tab of this Mac it is the site’s own business', async () => {
    const w = world();
    const id = w.open(WEB);
    await w.show(id, WEB);
    const asks: [string, string][] = [['http://127.0.0.1:44950/fonts', 'xhr'], ['ws://localhost:5173/', 'webSocket'], ['http://127.0.0.2/', 'image'], [PAGE, 'subFrame']];
    for (const [url, kind] of asks) expect(await w.ask(id, url, { kind, from: 'https://example.com' }), url).toEqual({ cancel: true });
    expect(await w.ask(id, 'https://cdn.example/x.js', { kind: 'script', from: 'https://example.com' })).toBeUndefined();
    const mine = w.open(WEB, { machine: LOCAL });
    await w.show(mine, WEB);
    for (const [url, kind] of asks) expect(await w.ask(mine, url, { kind, from: 'https://example.com' }), url).toBeUndefined();
    expect(w.asked).toEqual([]);
  });

  it('has its icon fetched by main from its own machine alone', async () => {
    const { w, id } = await page();
    const icon = 'http://localhost:9000/icon.png';
    const [site, mine] = [w.open(WEB), w.open(WEB, { machine: LOCAL })];
    await w.show(site, WEB);
    await w.show(mine, WEB);
    expect([id, site, mine].map((tab) => w.forwarded.mayFetch(w.entry(tab), icon))).toEqual([true, false, true]);
    expect(w.forwarded.mayFetch(w.entry(site), 'https://example.com/icon.png')).toBe(true);
  });

  it('with no tab behind it reaches the ports in use, and only for the machine’s own', async () => {
    const { w } = await page();
    let id = 900;
    const there = w.storages.partitionOf(OTHER);
    const fetched = async (url: string, more: object = {}, partition = there) => w.forwarded.rule({ id: ++id, url, resourceType: 'other', webContents: undefined, ...more } as never, partition);
    expect(await fetched('http://localhost:5173/icon.png')).toBeUndefined();
    expect(await fetched('http://localhost:5173/api', { initiatorOrigin: OWN })).toBeUndefined(); // a service worker's
    expect(await fetched('http://localhost:8000/api', { initiatorOrigin: OWN })).toEqual({ cancel: true });
    expect(await fetched('http://localhost:5173/api', { initiatorOrigin: 'https://login.example' })).toEqual({ cancel: true });
    expect(await fetched('https://example.com/icon.png')).toBeUndefined();
    expect(await fetched('http://localhost:5173/icon.png', { id })).toEqual({ cancel: true }); // where that one was sent on to
    expect(await fetched('http://localhost:5173/icon.png', {}, DEFAULT_PARTITION)).toBeUndefined(); // of a page of this Mac
    expect(await fetched('http://localhost:5173/icon.png', {}, w.storages.partitionOf(THIRD))).toEqual({ cancel: true });
  });
});

describe('from one storage into another', () => {
  const urls = (w: ReturnType<typeof world>, id: string) => [w.page(id).history.entries.map((e) => e.url), w.page(id).history.index];
  const both = async () => {
    const w = world();
    const id = w.open(PAGE);
    await w.show(id, PAGE);
    const before = w.page(id);
    expect(await w.ask(id, WEB, { from: 'http://localhost:5173' })).toEqual({ cancel: true });
    await w.settle();
    expect(before.destroyed).toBe(true);
    await w.show(id, WEB);
    return { w, id };
  };

  it('loads the page again where it belongs, the tab’s history behind it', async () => {
    const { w, id } = await both();
    expect([w.page(id).partition, ...urls(w, id)]).toEqual([DEFAULT_PARTITION, [PAGE, WEB], 1]);
    expect(w.entry(id).tab).toMatchObject({ url: WEB, partition: DEFAULT_PARTITION, loading: false });
  });

  it('takes a page’s own move back through the history as one', async () => {
    const { w, id } = await both();
    expect(await w.ask(id, PAGE)).toEqual({ cancel: true }); // Chromium names no sender for it
    await w.settle();
    expect([w.machines(id), ...urls(w, id)]).toEqual([OTHER, [PAGE, WEB], 0]);
    expect(await w.ask(id, PAGE)).toBeUndefined();
  });

  it.each([
    ['its fields', [{ bytes: Buffer.from('a=b') }], 'multipart/form-data; boundary=----WebKitFormBoundaryAb12'],
    ['plain text', [{ bytes: Buffer.from('a=b\r\n') }], 'text/plain'],
    ['nothing at all', [], 'application/x-www-form-urlencoded'],
  ])('keeps what a form sends, and its type: %s', async (_what, parts, type) => {
    const { w, id } = await both();
    await w.send(id, 'http://localhost:5173/callback', parts, type);
    expect(w.page(id).loadURL.mock.calls).toEqual([['http://localhost:5173/callback', { postData: parts.map(({ bytes }) => ({ type: 'rawData', bytes })), extraHeaders: `content-type: ${type}` }]]);
  });

  it.each([
    ['made by the page', { type: 'blob', blobUUID: '1' }],
    ['that is gone', { file: '/nowhere/at/all.txt' }],
  ])('sends no part of a form with a file %s, and says so', async (_what, part) => {
    const { w, id } = await both();
    const url = 'http://localhost:5173/upload';
    expect(await w.ask(id, url, { from: 'https://example.com', method: 'POST', uploadData: [{ bytes: Buffer.from('x') }, part] })).toEqual({ cancel: true });
    await w.settle();
    expect([w.machines(id), w.page(id).loadURL.mock.calls]).toEqual([null, []]);
    expect(w.forwarded.refused(w.entry(id), url)).toMatchObject({ unsent: 'part' });
  });

  it('lets nothing go out of the wrong storage that has gone on since it was asked', async () => {
    const { w, id } = await both();
    const details = { id: 4000, url: PAGE, method: 'POST', requestHeaders: {}, webContents: w.page(id) as unknown as WebContents };
    expect(await w.forwarded.sent(details, { get: async () => [] })).toEqual({ cancel: true });
  });

  it('gives a page what was typed in it only on the machine it was typed for: not once the tab means another, nor once the storage is gone', async () => {
    const states = (w: ReturnType<typeof world>, id: string) => w.page(id).history.entries.map(({ url, pageState }) => [url, pageState]);
    const typed = async () => {
      const w = world();
      const id = w.open(PAGE);
      await w.show(id, PAGE);
      w.page(id).history.entries[0]!.pageState = 'typed on B';
      await w.ask(id, WEB, { from: 'http://localhost:5173' });
      await w.settle();
      await w.show(id, WEB);
      w.page(id).history.entries[1]!.pageState = 'typed at the site';
      return { w, id };
    };
    const { w: b, id: tab } = await typed();
    expect(states(b, tab), 'the view of the site’s page holds nothing that was typed on B').toEqual([[PAGE, undefined], [WEB, 'typed at the site']]);
    expect(b.navigator.navigate(tab, 'back')).toBe(true);
    expect([b.machines(tab), states(b, tab)], 'and B’s page has it again').toEqual([OTHER, [[PAGE, 'typed on B'], [WEB, undefined]]]);
    for (const [machine, change] of [
      [THIRD, (w: ReturnType<typeof world>, id: string) => w.setMachine(id, THIRD)],
      [null, (w: ReturnType<typeof world>, id: string) => w.setMachine(id, LOCAL)],
      [OTHER, (w: ReturnType<typeof world>) => w.storages.settle(new Map())],
    ] as const) {
      const { w, id } = await typed();
      change(w, id);
      expect(w.navigator.navigate(id, 'back')).toBe(true);
      expect(w.machines(id)).toBe(machine);
      expect([w.page(id).history.index, states(w, id)[0]]).toEqual([0, [PAGE, undefined]]);
    }
    // gone from the history, then visited anew: a visit of its own, which holds nothing
    const c = await typed();
    c.w.page(c.id).history.entries.shift();
    c.w.page(c.id).history.index = 0;
    await c.w.ask(c.id, PAGE);
    await c.w.settle();
    expect([c.w.machines(c.id), states(c.w, c.id)]).toEqual([OTHER, [[WEB, undefined], [PAGE, undefined]]]);
    // a tab unloaded unseen, its page state kept in memory
    const w = world();
    const id = w.open(PAGE);
    await w.show(id, PAGE);
    w.page(id).history.entries[0]!.pageState = 'typed on B';
    const { entries, index } = w.page(id).history;
    w.store.suspend(id);
    w.entry(id).unseen = { history: { entries, index, storage: w.storages.partitionOf(OTHER) }, scroll: { x: 0, y: 9 } };
    w.storages.settle(new Map());
    w.store.resume(id);
    expect(states(w, id)).toEqual([[PAGE, undefined]]);
  });

  // what waits for the machine's yes, or for its headers, is for whom it was sent
  it.each(['while the port is opened', 'before it is loaded again', 'once it is'])('sends a form to nobody else when the tab is set to another machine %s, and says so', async (when) => {
    const w = world();
    const id = w.open(WEB);
    await w.show(id, WEB);
    w.used(id);
    const url = 'http://localhost:5173/pay';
    let opened: () => void = () => {};
    if (when === 'while the port is opened') w.answer = () => new Promise((resolve) => (opened = () => resolve(YES)));
    const asked = w.ask(id, url, { id: 700, from: 'https://example.com', method: 'POST', uploadData: [{ bytes: Buffer.from('a=b') }] });
    const headers = async () => w.forwarded.sent({ id: 700, url, method: 'POST', requestHeaders: { 'Content-Type': 'text/plain' }, webContents: w.page(id) as unknown as WebContents }, { get: async () => [] });
    if (when === 'while the port is opened') {
      w.setMachine(id, THIRD);
      opened();
      expect(await asked).toEqual({ cancel: true });
    } else {
      expect(await asked).toBeUndefined();
      const stopped = headers();
      if (when === 'before it is loaded again') w.setMachine(id, THIRD);
      expect(await stopped).toEqual({ cancel: true });
      await w.settle();
      if (when === 'once it is') {
        expect(w.machines(id)).toBe(OTHER);
        w.store.update(id, { machine: THIRD });
        expect(await w.ask(id, url, { method: 'POST', uploadData: [{ bytes: Buffer.from('a=b') }] })).toEqual({ cancel: true });
      }
    }
    await w.settle();
    expect(w.forwarded.refused(w.entry(id), url)).toMatchObject({ unsent: 'moved' });
    expect([...w.asked.map(([machine]) => machine)]).toEqual([OTHER]);
  });

  it('leaves an address a site went to for the person to open when the tab was set to another machine meanwhile', async () => {
    const w = world();
    const id = w.open(WEB);
    await w.show(id, WEB);
    w.used(id);
    let opened: () => void = () => {};
    w.answer = () => new Promise((resolve) => (opened = () => resolve(YES)));
    const asked = w.ask(id, 'http://localhost:5173/back?code=1', { from: 'https://example.com' });
    w.setMachine(id, THIRD);
    opened();
    expect(await asked).toEqual({ cancel: true });
    await w.settle();
    expect(w.why(id, 'http://localhost:5173/back?code=1')).toEqual({ machine: THIRD, port: 5173, why: 'unasked' });
    expect(w.entry(id).storage).toBe(DEFAULT_PARTITION);
  });

  describe('a form that a site sends to a port the tab doesn’t have', () => {
    const url = 'http://localhost:5173/callback';
    const parts = [{ bytes: Buffer.from('code=1') }];
    const refusedForm = async (w = world()) => {
      const id = w.open(WEB);
      await w.show(id, WEB);
      await w.send(id, url, parts, 'text/plain');
      expect([w.page(id).loadURL.mock.calls.length, w.why(id, url)]).toEqual([1, { machine: OTHER, port: 5173, why: 'unasked' }]);
      w.store.loadFailed(id, { url, code: -20, description: 'ERR_BLOCKED_BY_CLIENT', canGoBack: true, canGoForward: false });
      return { w, id };
    };

    it('is sent as it was once the person says Open, from the page that sent it, and once', async () => {
      const { w, id } = await refusedForm();
      expect(w.navigator.navigate(id, 'reload')).toBe(true);
      expect([w.machines(id), w.page(id).loadURL.mock.calls]).toEqual([OTHER, [[url, { postData: [{ type: 'rawData', bytes: parts[0]!.bytes }], extraHeaders: 'content-type: text/plain' }]]]);
      expect(await w.ask(id, url, { id: 800, method: 'POST', uploadData: parts })).toBeUndefined();
      expect(await w.forwarded.sent({ id: 800, url, method: 'POST', requestHeaders: {}, webContents: w.page(id) as unknown as WebContents }, { get: async () => [] })).toMatchObject({ requestHeaders: { Origin: 'https://example.com', 'Sec-Fetch-Site': 'cross-site' } });
      w.store.loadFailed(id, { url, code: -101, description: 'ERR_CONNECTION_RESET', canGoBack: true, canGoForward: false });
      w.navigator.navigate(id, 'reload');
      expect(w.page(id).loadURL).toHaveBeenLastCalledWith(url);
    });

    it('is kept over a no of the machine’s, too, and dropped once the tab goes anywhere else, or is reloaded for the agent', async () => {
      const { w, id } = await refusedForm();
      w.answer = async () => ({ ok: false, error: { code: 'host_unavailable', message: 'not connected' } });
      w.navigator.navigate(id, 'reload');
      await w.send(id, url, parts, 'text/plain');
      expect(w.why(id, url)?.why).toBe('unreachable');
      w.store.loadFailed(id, { url, code: -20, description: 'ERR_BLOCKED_BY_CLIENT', canGoBack: true, canGoForward: false });
      w.answer = async () => YES;
      w.navigator.navigate(id, 'reload');
      expect(w.page(id).loadURL.mock.calls.at(-1)).toHaveLength(2);
      const gone = await refusedForm();
      await gone.w.show(gone.id, WEB);
      expect(gone.w.forwarded.resend(gone.w.entry(gone.id), url)).toBe(false);
      const agent = await refusedForm();
      agent.w.navigator.reloadForAgent(agent.id);
      expect([agent.w.page(agent.id).loadURL.mock.calls, urls(agent.w, agent.id)]).toEqual([[], [[WEB, url], 1]]); // by its address
    });

    it('keeps its tab loaded, however long unseen, until the tab goes elsewhere', async () => {
      const { w, id } = await refusedForm();
      w.pass(3_600_000);
      expect([w.store.capVictim(), w.store.unseen(1)]).toEqual([undefined, []]);
      await w.ask(id, WEB, { from: 'https://example.com' });
      await w.show(id, WEB);
      w.pass(3_600_000);
      expect(w.store.capVictim()).toBe(w.entry(id));
    });

    it('is not sent where the storage it was for is gone, and is said not to be sent, not to be opened, where a part of it can’t be', async () => {
      const { w, id } = await refusedForm();
      w.storages.settle(new Map());
      w.navigator.navigate(id, 'reload');
      expect([w.entry(id).tab.failed, w.page(id).loadURL.mock.calls.length]).toMatchObject([{ unsent: 'moved' }, 1]);
      const other = world();
      const tab = other.open(WEB);
      await other.show(tab, WEB);
      const dir = mkdtempSync(join(tmpdir(), 'maws-form-'));
      stops.push(() => rmSync(dir, { recursive: true, force: true }));
      expect(await other.ask(tab, url, { from: 'https://example.com', method: 'POST', uploadData: [{ file: join(dir, 'x'.repeat(5000)) }] })).toEqual({ cancel: true }); // a file that can't be read at all: ENAMETOOLONG
      expect(other.forwarded.refused(other.entry(tab), url)).toMatchObject({ unsent: 'part' });
    });
  });

  it('goes back to the page it left when nothing comes of it: stopped, or a file', async () => {
    const { w, id } = await both();
    expect(await w.ask(id, 'http://localhost:5173/report.zip', { from: 'https://example.com' })).toEqual({ cancel: true });
    await w.settle();
    expect(w.machines(id)).toBe(OTHER);
    w.store.loadStopped(id, { canGoBack: true, canGoForward: false });
    expect([w.machines(id), ...urls(w, id)]).toEqual([null, [PAGE, WEB], 1]);
    expect(w.entry(id).tab.url).toBe(WEB);
  });

  it('sends the machine what it would have had of the site’s page: its origin, and no cookie a site may not bring', async () => {
    const { w, id } = await both();
    const cookies = { get: async () => [['strict', 'strict'], ['lax', 'lax'], ['plain', 'unspecified'], ['none', 'no_restriction']].map(([name, sameSite]) => ({ name, value: '1', sameSite })) } as never;
    const headers = { Cookie: 'strict=1; lax=1; plain=1; none=1', 'Sec-Fetch-Site': 'none', Accept: '*/*' };
    const crossed = async (method: string) => {
      if (method === 'POST') await w.send(id, 'http://localhost:5173/act', [{ bytes: Buffer.from('a=b') }], 'text/plain');
      else await w.ask(id, 'http://localhost:5173/act', { from: 'https://example.com', referrer: 'https://example.com/form' });
      await w.settle();
      await w.ask(id, 'http://localhost:5173/act', { id: 5000 + method.length });
      return w.forwarded.sent({ id: 5000 + method.length, url: 'http://localhost:5173/act', method, requestHeaders: headers }, cookies);
    };
    expect(await crossed('GET')).toEqual({ requestHeaders: { Accept: '*/*', 'Sec-Fetch-Site': 'cross-site', Cookie: 'lax=1; plain=1; none=1' } });
    w.store.load(id, WEB);
    await w.show(id, WEB);
    expect(await crossed('POST')).toEqual({ requestHeaders: { Accept: '*/*', 'Sec-Fetch-Site': 'cross-site', Origin: 'https://example.com', Cookie: 'none=1' } });
    expect(w.forwarded.sent({ id: 1, url: PAGE, method: 'GET', requestHeaders: headers }, cookies)).toBeUndefined(); // the person's own
  });

  it('keeps a pop-up beside the page that opened it, and says when it can’t', async () => {
    const w = world();
    const app = w.open(PAGE);
    await w.show(app, PAGE);
    const child = (opener: string, url: string, held = true) => w.store.adoptChild(w.entry(opener), { url, select: true, webContents: contents(w.entry(opener).storage, held ? {} : null) as unknown as WebContents }).tab.tabId;
    const signIn = child(app, 'https://login.example/');
    expect(await w.ask(signIn, 'https://login.example/', { from: 'http://localhost:5173' })).toBeUndefined();
    expect([w.machines(signIn), w.lost]).toEqual([OTHER, []]);
    const link = child(app, WEB, false); // `target=_blank` holds nothing
    expect(await w.ask(link, WEB, { from: 'http://localhost:5173' })).toEqual({ cancel: true });
    await w.settle();
    expect([w.entry(link).storage, w.lost]).toEqual([DEFAULT_PARTITION, []]);
    const site = w.open(WEB);
    await w.show(site, WEB);
    const there = child(site, PAGE);
    expect(await w.ask(there, PAGE, { from: 'https://example.com' })).toEqual({ cancel: true });
    await w.settle();
    expect([w.machines(there), w.lost]).toEqual([OTHER, [there]]);
  });

  it('gives a pop-up the localhost it is set to, and says once that it lost its opener, by whatever way it crosses', async () => {
    const w = world();
    const app = w.open(PAGE);
    await w.show(app, PAGE);
    const child = () => w.store.adoptChild(w.entry(app), { url: PAGE, select: true, webContents: contents(w.entry(app).storage, {}) as unknown as WebContents }).tab.tabId;
    const set = child();
    await w.show(set, PAGE);
    w.store.update(set, { machine: LOCAL });
    w.store.load(set, PAGE);
    expect([w.entry(set).storage, w.lost]).toEqual([DEFAULT_PARTITION, [set]]);
    expect(await w.ask(set, PAGE)).toBeUndefined();
    const site = w.open(WEB);
    await w.show(site, WEB);
    const typed = w.store.adoptChild(w.entry(site), { url: WEB, select: true, webContents: contents(DEFAULT_PARTITION, {}) as unknown as WebContents }).tab.tabId;
    await w.show(typed, WEB);
    w.store.load(typed, PAGE);
    w.store.load(typed, WEB);
    expect(w.lost).toEqual([set, typed]);
  });
});

describe('what leaves the browser', () => {
  it('is a page of another machine by a listener of this Mac’s, opened for it, and any other page as it is', async () => {
    const w = world();
    const { tab } = w.entry(w.open('http://localhost:5173/p?q'));
    expect(await w.forwarded.outside(tab, tab.url)).toEqual({ url: 'http://127.0.0.1:55173/p?q' });
    expect(await w.forwarded.outside(tab, WEB)).toEqual({ url: WEB });
    expect(await w.forwarded.outside(tab, 'http://127.0.0.2/')).toHaveProperty('refused');
    const mine = w.entry(w.open('http://localhost:8000/', { machine: LOCAL })).tab;
    expect(await w.forwarded.outside(mine, mine.url)).toEqual({ url: mine.url });
    const refused = world({ answer: async () => ({ ok: false, error: { code: 'internal', message: 'no' } }) as Granted });
    expect(await refused.forwarded.outside(tab, tab.url)).toEqual({ refused: 'no' });
  });
});

describe('whose localhost a tab means', () => {
  it('is its session’s machine’s, unless it is said, and a tab out of its page has it too', () => {
    const w = world();
    const machine = (more: object = {}) => w.entry(w.open(null, more)).tab.machine;
    const chat = 'chat-here' as AppSessionId;
    expect([machine(), machine({ machine: LOCAL }), machine({ appSessionId: chat, machine: THIRD }), machine({ appSessionId: chat })]).toEqual([OTHER, LOCAL, THIRD, undefined]);
  });

  it('for a file from before it was kept: this Mac for a page already on its port, else the session’s machine', () => {
    const at = (appSessionId: string, url: string, more: object = {}) => ({ appSessionId, url, ...more });
    const file = { tabs: [at(S, 'http://localhost:3000/'), at(S, WEB), at('here', 'http://localhost:3000/'), at(S, 'http://localhost:3000/', { machine: OTHER })] };
    const read = withMachines(file as Parameters<typeof withMachines>[0], LOCAL, (id) => (id === S ? OTHER : LOCAL));
    expect(read.tabs.map((tab) => tab.machine)).toEqual([LOCAL, OTHER, LOCAL, OTHER]);
  });
});

describe('a chat’s tabs given to the session it became', () => {
  it('are the same pages in the same views, selected as they were, and nothing is loaded', async () => {
    const w = world();
    const chat = 'chat-here' as AppSessionId;
    const first = w.open(PAGE, { appSessionId: chat, machine: OTHER });
    const second = w.open(WEB, { appSessionId: chat, machine: OTHER });
    await w.show(first, PAGE);
    w.store.select(chat, first);
    const views = [first, second].map((id) => w.page(id));
    w.store.handOver(chat, S);
    await w.settle();
    expect(w.store.list(S)).toMatchObject({ tabs: [{ tabId: first, machine: OTHER, url: PAGE }, { tabId: second }], selected: { [S]: first } });
    expect(w.store.list(chat)).toEqual({ tabs: [], selected: {} });
    expect([first, second].map((id) => w.page(id))).toEqual(views);
    expect(views.map((view) => view.loadURL.mock.calls.length)).toEqual([1, 1]);
    expect(w.released).toEqual([]);
  });
});

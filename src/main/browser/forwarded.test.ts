// Whose `localhost` a tab means, over the real tab store (forwarded.ts): its provenance read from the listeners at each
// move of its page (P5 O7 M3), and every request of its page sent to its machine's port or nowhere (RW9 F5). A browser's
// view is stood in for by `ask`: the request Chromium would make, answered by the rule.
import type { WebContents, WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DEFAULT_PARTITION, type BrowserTab } from '@shared/browser/tab';
import type { CommandResult } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { forwardedTabs, withMachines, type BrowserForwards } from './forwarded';
import type { TabsFile } from './persist';
import { TabStore } from './tabs';

const S = 'OtherMachineRef0000/App-R' as AppSessionId; // a remote session's key (machines.ts)
const LOCAL = 'LocalMachineRef0000' as MachineRef;
const OTHER = 'OtherMachineRef0000' as MachineRef;
const THIRD = 'ThirdMachineRef0000' as MachineRef;
const A = { machine: OTHER, port: 5173 };
const B = { machine: OTHER, port: 8000 };
type Answer = CommandResult<'remote.forward.open'>;
const opened = (localPort: number): Answer => ({ ok: true, value: { localPort } });

const contents = () => ({ loadURL: vi.fn(() => Promise.resolve()), close: () => {}, isDestroyed: () => false });

/** A store and its forwarded tabs over `listeners` (local port → the machine's port); `restored`: a relaunch's tabs.json. */
function world(listeners: Record<number, { machine: MachineRef; port: number }> = {}, restored?: Pick<TabsFile, 'tabs' | 'selected'>) {
  const live = new Map(Object.entries(listeners).map(([port, forward]) => [Number(port), forward]));
  const opens: Array<{ machine: MachineRef; port: number; answer(result: Answer): void }> = [];
  let clock = 1_000_000;
  const forwards: BrowserForwards = {
    // an answered open listens from then on, as remote lane B's forwards do
    open: (machine, port) =>
      new Promise((resolve) =>
        opens.push({
          machine,
          port,
          answer: (result) => {
            if (result.ok) live.set(result.value.localPort, { machine, port });
            resolve(result);
          },
        }),
      ),
    listening: (machine, port) => [...live].find(([, f]) => f.machine === machine && f.port === port)?.[0] ?? null,
    at: (localPort) => live.get(localPort) ?? null,
  };
  const store = new TabStore({
    emit: () => {},
    createView: (_tab, adopted?: WebContents) => ({ webContents: adopted ?? contents() }) as unknown as WebContentsView,
    resolvePartition: () => DEFAULT_PARTITION,
    restored,
    schedule: () => {},
    machineOf: (id) => (id === S ? OTHER : undefined),
  });
  const forwarded = forwardedTabs({ store, forwards, local: LOCAL, log: () => {}, now: () => clock });
  const open = (url: string | null, more: { machine?: MachineRef; appSessionId?: AppSessionId } = {}) => {
    const { tab } = store.open({ appSessionId: S, url, select: true, ...more });
    forwarded.opened(tab);
    return tab.tabId;
  };
  const commit = (tabId: string, url: string) => store.navigationCommitted(tabId, { url, canGoBack: true, canGoForward: false });
  const tab = (tabId: string) => store.require(tabId).tab;
  let requests = 0;
  const ask = async (tabId: string, url: string, { kind = 'mainFrame', id = ++requests }: { kind?: string; id?: number } = {}) =>
    forwarded.rule({ id, url, resourceType: kind as 'mainFrame', webContents: store.require(tabId).view!.webContents });
  /** Past a relaunch: tabs.json read back, every listener gone (or `listeners`). */
  const relaunch = (after: Record<number, { machine: MachineRef; port: number }> = {}) => world(after, store.snapshot());
  const asked = () => opens.map(({ machine, port }) => ({ machine, port }));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { store, forwarded, opens, asked, live, open, commit, tab, ask, relaunch, settle, pass: (ms: number) => void (clock += ms), at: () => clock };
}

describe('a forwarded tab’s provenance, read from the listeners at each move of its page', () => {
  it('names the second forward after a navigation from one forward’s page to another’s, and none once its page leaves every forward', () => {
    const w = world({ 49001: A, 49002: B });
    const id = w.open('http://127.0.0.1:49001/');
    expect(w.tab(id).forward).toEqual({ ...A, localPort: 49001 });
    w.commit(id, 'http://127.0.0.1:49002/b?x=1');
    expect(w.tab(id).forward).toEqual({ ...B, localPort: 49002 });
    w.commit(id, 'https://example.com/docs');
    expect(w.tab(id).forward).toBeUndefined();
    expect(w.relaunch().tab(id)).toMatchObject({ machine: OTHER, url: 'https://example.com/docs' });
  });

  it('keeps the forward of a page moving within its own listener’s port after that listener went (its link dropped)', () => {
    const w = world({ 49001: A });
    const id = w.open('http://127.0.0.1:49001/');
    w.live.delete(49001);
    w.store.navigatedInPage(id, { url: 'http://127.0.0.1:49001/#route', canGoBack: true, canGoForward: false, loading: false });
    expect(w.tab(id).forward).toEqual({ ...A, localPort: 49001 });
  });

  it('gives a child made after its opener’s listener went its opener’s forward and machine', () => {
    const w = world({ 49001: A });
    const opener = w.open('http://127.0.0.1:49001/');
    w.live.delete(49001); // the link dropped: its listener closed
    const adopt = (url: string) => w.store.adoptChild(w.store.require(opener), { url, select: false, webContents: contents() as unknown as WebContents }).tab;
    expect(adopt('http://127.0.0.1:49001/popup')).toMatchObject({ forward: { ...A, localPort: 49001 }, machine: OTHER });
    const other = adopt('http://127.0.0.1:49555/');
    expect([other.forward, other.machine]).toEqual([undefined, OTHER]); // off the opener's port: no forward
  });
});

describe('a page of a tab of another machine is that machine’s or is not shown', () => {
  const listen = { 49001: A, 49009: { machine: THIRD, port: 5173 } };
  it.each([
    ['a typed address', 'http://localhost:5173/x?q=1#top', 'http://127.0.0.1:49001/x?q=1#top'],
    ['127.0.0.1 with the port the server printed', 'http://127.0.0.1:5173/', 'http://127.0.0.1:49001/'],
    ['0.0.0.0', 'http://0.0.0.0:5173/', 'http://127.0.0.1:49001/'],
    ['IPv6', 'http://[::1]:5173/', 'http://127.0.0.1:49001/'],
  ])('takes %s to the machine’s listener', async (_what, url, there) => {
    const w = world(listen);
    const id = w.open(url);
    expect(await w.ask(id, url)).toEqual({ redirectURL: there });
    expect(await w.ask(id, there)).toBeUndefined();
    expect(w.asked()).toEqual([]);
  });

  it('opens a port that isn’t open, holding the page until it is', async () => {
    const w = world();
    const id = w.open('http://localhost:5173/a');
    const answer = w.ask(id, 'http://localhost:5173/a');
    await w.settle();
    expect(w.asked()).toEqual([A]);
    w.opens[0]!.answer(opened(50001));
    expect(await answer).toEqual({ redirectURL: 'http://127.0.0.1:50001/a' });
  });

  it.each([
    ['this person may not', { ok: false, error: { code: 'internal', message: 'refused', issues: { refusal: 'grade' } } }, 'grade'],
    ['the machine is away', { ok: false, error: { code: 'host_unavailable', message: 'not connected' } }, 'unreachable'],
  ])('shows nothing when %s, and says why: this Mac’s port is never the fallback', async (_what, refusal, why) => {
    const w = world();
    const id = w.open('http://localhost:5173/');
    const answer = w.ask(id, 'http://localhost:5173/');
    await w.settle();
    w.opens[0]!.answer(refusal as Answer);
    expect(await answer).toEqual({ cancel: true });
    const entry = w.store.require(id);
    expect(w.forwarded.refused(entry, 'http://localhost:5173/')).toMatchObject({ forward: { ...A, why } });
    expect(w.forwarded.refused(entry, 'http://localhost:5173/')).toBeNull(); // once
  });

  it('refuses a loopback address no port can be opened for', async () => {
    const w = world();
    const id = w.open('http://app.localhost:3000/');
    expect(await w.ask(id, 'http://app.localhost:3000/')).toEqual({ cancel: true });
    expect(w.forwarded.refused(w.store.require(id), 'http://app.localhost:3000/')).toMatchObject({ forward: { machine: OTHER, port: null, why: 'unnamed' } });
  });

  it('takes a listener of a third machine under the number for the machine’s own port of that number', async () => {
    const w = world(listen);
    const id = w.open('http://127.0.0.1:49009/');
    void w.ask(id, 'http://127.0.0.1:49009/');
    await w.settle();
    expect(w.asked()).toEqual([{ machine: OTHER, port: 49009 }]);
  });

  it('reads an address of a listener that is gone as the port it was of: a reload, Back, a tab past a relaunch', async () => {
    const w = world({ 49001: A, 49002: B });
    const id = w.open('http://127.0.0.1:49001/');
    w.commit(id, 'http://127.0.0.1:49001/');
    w.commit(id, 'http://127.0.0.1:49002/b');
    w.live.clear();
    w.store.beginNavigation(id);
    void w.ask(id, 'http://127.0.0.1:49001/'); // Back
    void w.ask(id, 'http://127.0.0.1:49002/b'); // Forward
    await w.settle();
    expect(w.asked()).toEqual([A, B]);
    // a relaunch, the number now the listener of another port of the machine
    const next = w.relaunch({ 49002: A });
    next.store.load(id, next.tab(id).url);
    const answer = next.ask(id, 'http://127.0.0.1:49002/b');
    await next.settle();
    expect(next.asked()).toEqual([B]);
    next.opens[0]!.answer(opened(50002));
    expect(await answer).toEqual({ redirectURL: 'http://127.0.0.1:50002/b' });
    next.commit(id, 'http://127.0.0.1:50002/b');
    expect(next.tab(id).forward).toEqual({ ...B, localPort: 50002 });
  });

  it('leaves a tab of this Mac, and a page that isn’t on a loopback, alone', async () => {
    const w = world({ 49001: A });
    const mine = w.open('http://localhost:5173/', { machine: LOCAL });
    expect(await w.ask(mine, 'http://localhost:5173/')).toBeUndefined();
    const theirs = w.open('https://example.com/');
    expect(await w.ask(theirs, 'https://example.com/')).toBeUndefined();
    expect(w.asked()).toEqual([]);
  });
});

describe('who opens a port', () => {
  const site = () => {
    const w = world();
    const id = w.open('https://example.com/');
    w.commit(id, 'https://example.com/');
    return { w, id };
  };
  const why = (w: ReturnType<typeof world>, id: string, url: string) => w.forwarded.refused(w.store.require(id), url)?.forward?.why;

  it('stops a page that goes to a port of the machine by itself; Try again is the person’s, and opens it', async () => {
    const { w, id } = site();
    expect(await w.ask(id, 'http://localhost:9200/')).toEqual({ cancel: true });
    expect([w.asked(), why(w, id, 'http://localhost:9200/')]).toEqual([[], 'unasked']);
    w.store.beginNavigation(id, { url: 'http://localhost:9200/' });
    void w.ask(id, 'http://localhost:9200/');
    await w.settle();
    expect(w.asked()).toEqual([{ machine: OTHER, port: 9200 }]);
  });

  it('opens it for a page the person has just used, and not for where a site they asked for sends them', async () => {
    const { w, id } = site();
    w.store.require(id).input.emit({ kind: 'key', source: 'human', at: w.at(), activation: true } as never);
    void w.ask(id, 'http://localhost:3000/');
    await w.settle();
    expect(w.asked()).toHaveLength(1);
    w.pass(6000);
    w.store.beginNavigation(id, { url: 'https://t.co/x' });
    expect(await w.ask(id, 'https://t.co/x', { id: 77 })).toBeUndefined();
    expect(await w.ask(id, 'http://localhost:9200/', { id: 77 })).toEqual({ cancel: true });
  });

  it('takes no page for the machine’s own that never came: refused, stopped or saved as a file', async () => {
    const { w, id } = site();
    expect(await w.ask(id, 'http://localhost:9200/')).toEqual({ cancel: true });
    expect(await w.ask(id, 'http://localhost:9201/')).toEqual({ cancel: true });
    w.store.beginNavigation(id, { url: 'http://localhost:3000/file' });
    const answer = w.ask(id, 'http://localhost:3000/file');
    await w.settle();
    w.opens[0]!.answer(opened(50003));
    await answer;
    w.store.update(id, { loading: true });
    w.store.update(id, { loading: false });
    w.store.require(id).pending = null;
    expect(await w.ask(id, 'http://localhost:9202/')).toEqual({ cancel: true });
    expect(w.asked()).toHaveLength(1);
  });

  it('opens it for a page of the machine’s own', async () => {
    const w = world({ 49001: A });
    const id = w.open('http://127.0.0.1:49001/');
    w.commit(id, 'http://127.0.0.1:49001/');
    void w.ask(id, 'http://localhost:6006/');
    await w.settle();
    expect(w.asked()).toEqual([{ machine: OTHER, port: 6006 }]);
  });
});

describe('what a page of the machine loads besides', () => {
  const page = async () => {
    const w = world({ 49001: A, 49002: B });
    const id = w.open('http://127.0.0.1:49001/');
    await w.ask(id, 'http://127.0.0.1:49001/'); // on its way: what it loads may be asked before it is known to have landed
    return { w, id };
  };
  it('goes to that machine’s open port, and nowhere when it isn’t open: no port is opened for it', async () => {
    const { w, id } = await page();
    const besides = (url: string, kind = 'xhr') => w.ask(id, url, { kind });
    expect(await besides('http://127.0.0.1:49001/app.js', 'script')).toBeUndefined();
    expect(await besides('http://localhost:8000/api')).toEqual({ redirectURL: 'http://127.0.0.1:49002/api' });
    expect(await besides('http://localhost:9999/api')).toEqual({ cancel: true });
    expect(await besides('http://127.0.0.2/', 'subFrame')).toEqual({ cancel: true });
    expect(await besides('ws://127.0.0.1:49001/hmr', 'webSocket')).toBeUndefined();
    expect(await besides('ws://localhost:5173/hmr', 'webSocket')).toEqual({ cancel: true });
    expect(await besides('https://cdn.example/x.js', 'script')).toBeUndefined();
    expect(w.asked()).toEqual([]);
  });
  it('of a site’s page in such a tab is the site’s own business, as in any tab', async () => {
    const w = world();
    const id = w.open('https://example.com/');
    await w.ask(id, 'https://example.com/');
    w.commit(id, 'https://example.com/');
    expect(await w.ask(id, 'http://127.0.0.1:44950/fonts', { kind: 'xhr' })).toBeUndefined();
  });
});

describe('what leaves the tab', () => {
  it('names the machine’s page to an outside program and to main’s own fetches by its open listener, or not at all', () => {
    const w = world({ 49001: A });
    const { tab } = w.store.require(w.open('http://localhost:5173/'));
    expect(w.forwarded.outside(tab, 'http://localhost:5173/icon.png')).toBe('http://127.0.0.1:49001/icon.png');
    expect(w.forwarded.outside(tab, 'http://localhost:8000/')).toBeNull();
    expect(w.forwarded.outside(tab, 'http://127.0.0.2/')).toBeNull();
    expect(w.forwarded.outside(tab, 'https://example.com/')).toBe('https://example.com/');
    const mine = w.store.require(w.open('http://localhost:8000/', { machine: LOCAL })).tab;
    expect(w.forwarded.outside(mine, 'http://localhost:8000/')).toBe('http://localhost:8000/');
  });

  it('holds a fetch with no tab behind it to the listener it began on', () => {
    const w = world({ 49001: A });
    let id = 900;
    const fetched = (url: string, more: object = {}) => w.forwarded.rule({ id: ++id, url, resourceType: 'other', webContents: undefined, ...more } as never);
    expect(fetched('http://127.0.0.1:49001/icon.png')).toBeUndefined();
    expect(fetched('http://localhost:8000/icon.png', { id })).toEqual({ cancel: true }); // where the listener's page sent it on to
    expect(fetched('https://example.com/icon.png')).toBeUndefined();
    expect(fetched('http://localhost:8000/icon.png', { id })).toEqual({ cancel: true });
    expect(fetched('http://localhost:8000/api', { referrer: 'http://127.0.0.1:49001/worker.js' })).toEqual({ cancel: true }); // a service worker's
    expect(fetched('http://localhost:8000/icon.png')).toBeUndefined(); // of a page of this Mac
    expect(fetched('http://localhost:8001/icon.png', { id })).toBeUndefined();
    const worker = { initiatorOrigin: 'http://127.0.0.1:49001', referrer: '' }; // one that sends no referrer
    expect(fetched('http://localhost:8000/api', worker)).toEqual({ cancel: true });
    expect(fetched('http://127.0.0.1:49001/api', worker)).toBeUndefined();
    w.live.delete(49001);
    expect(fetched('http://127.0.0.1:49001/api', worker)).toEqual({ cancel: true }); // whoever has that port now
  });
});

describe('whose localhost a tab means', () => {
  it('is its session’s machine’s, unless it is said, and a tab out of its page has it too', () => {
    const w = world();
    expect(w.tab(w.open(null)).machine).toBe(OTHER);
    expect(w.tab(w.open(null, { machine: LOCAL })).machine).toBe(LOCAL);
    const chat = 'chat-here' as AppSessionId;
    expect(w.tab(w.open(null, { appSessionId: chat, machine: THIRD })).machine).toBe(THIRD);
    expect(w.tab(w.open(null, { appSessionId: chat })).machine).toBeUndefined();
  });

  it('keeps one loopback address of two machines two tabs', () => {
    const w = world();
    const [mine, theirs] = [w.open('http://localhost:3000/', { machine: LOCAL }), w.open('http://localhost:3000/')];
    const again = (machine?: MachineRef) => w.store.open({ appSessionId: S, url: 'http://localhost:3000/', select: true, reuse: 'url', ...(machine && { machine }) }).tab.tabId;
    expect([again(LOCAL), again()]).toEqual([mine, theirs]);
  });

  it('says a page’s address as its machine has it, and an address as the tab would hold it', () => {
    const w = world({ 49001: A });
    expect(w.forwarded.meant({ url: 'http://127.0.0.1:49001/p?q', forward: { ...A, localPort: 49001 } } as BrowserTab)).toBe('http://127.0.0.1:5173/p?q');
    expect(w.forwarded.meant({ url: 'http://localhost:3000/' } as BrowserTab)).toBe('http://localhost:3000/');
    expect([w.forwarded.here(OTHER, 'http://localhost:5173/p'), w.forwarded.here(LOCAL, 'http://localhost:5173/p'), w.forwarded.here(OTHER, 'http://localhost:1/')]).toEqual([
      'http://127.0.0.1:49001/p',
      'http://localhost:5173/p',
      'http://localhost:1/',
    ]);
  });

  it('for a file from before it was kept: this Mac for a page already on its port, else the session’s machine', () => {
    const at = (appSessionId: string, url: string, more: object = {}) => ({ appSessionId, url, ...more });
    const file = { tabs: [at(S, 'http://localhost:3000/'), at(S, 'http://127.0.0.1:49001/', { forward: { ...A, localPort: 49001 } }), at(S, 'https://example.com/'), at('here', 'http://localhost:3000/'), at(S, 'http://localhost:3000/', { machine: OTHER })] };
    const read = withMachines(file as Parameters<typeof withMachines>[0], LOCAL, (id) => (id === S ? OTHER : LOCAL));
    expect(read.tabs.map((tab) => tab.machine)).toEqual([LOCAL, OTHER, OTHER, undefined, OTHER]);
  });
});

describe('a chat’s tabs given to the session it became', () => {
  it('are the same pages in the same views, selected as they were, and nothing is loaded', () => {
    const w = world({ 49001: A });
    const chat = 'chat-here' as AppSessionId;
    const first = w.open('http://127.0.0.1:49001/', { appSessionId: chat, machine: OTHER });
    const second = w.open('https://example.com/', { appSessionId: chat, machine: OTHER });
    w.store.select(chat, first);
    const views = [first, second].map((id) => w.store.require(id).view!.webContents as unknown as ReturnType<typeof contents>);
    w.store.handOver(chat, S);
    expect(w.store.list(S)).toMatchObject({ tabs: [{ tabId: first, machine: OTHER, forward: { ...A, localPort: 49001 } }, { tabId: second }], selected: { [S]: first } });
    expect(w.store.list(chat)).toEqual({ tabs: [], selected: {} });
    expect([first, second].map((id) => w.store.require(id).view!.webContents)).toEqual(views);
    expect(views.map((view) => view.loadURL.mock.calls.length)).toEqual([1, 1]);
  });
});

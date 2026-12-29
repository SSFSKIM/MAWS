// A tab's pages on another machine's loopback (P5 O7 M3; RW9 F5, docs/protocol/folder-binding.md, "Pages"). `localhost` in
// an address means the machine the tab was opened for (`BrowserTab.machine`), and a page of that machine is loaded from
// this Mac's listener of its port (src/main/lane-b/remote-forward.ts). The tab keeps which forward it shows
// (`BrowserTab.forward`: the machine, its port and the listener's port), persisted with it.
//
// - `rule` holds that for every request, whoever began it: a typed address, a link, a redirect, Reload, Back, a popup, a
//   tab restored after a relaunch. The page is the machine's or it is not shown: a request for a loopback address of a tab
//   of another machine goes to the live listener of that machine's port, waits while the port is opened and goes there, or
//   is refused with why (`refused`, which the navigation's failure takes to the tab). It never reaches this Mac's own port
//   under the same number, nor a listener of a third machine. An address on a listener that is gone means the port it was
//   the listener of (`gone`, and the tab's own forward past a relaunch).
// - A port is opened for the person: for a load they asked (a command is `pending`), a page of that machine's own, or one
//   they have just used. Any other page that goes to a port not open by itself is stopped, and the person can open it.
// - What a page of the machine loads besides (an API beside it, a frame) goes to that machine's listener when one is
//   there and is refused otherwise: no port is opened for it, since every program of this Mac can reach an open one.
// - A program outside the browser, and what main itself fetches for a page (its icon), are given a loopback address of the
//   machine only as its open listener's (`outside`). A fetch with no tab behind it, main's or a service worker's, is held to
//   the listener its page or its first address is on.
// - Provenance is main's listener ownership, read again whenever the tab's page moves: at `browser.tabs.open` (`opened`),
//   at each committed navigation (a new document or an in-page move), and when a page's `window.open` child is made. A
//   URL on a live listener of the tab's machine (any machine's, in a tab of this Mac) takes that forward; a URL on the tab's own listener's port while that listener is gone keeps
//   the forward it has (a child: its opener's); any other URL clears it.
import type { CallbackResponse, OnBeforeRequestListenerDetails } from 'electron';
import { ipcError } from '@shared/ipc/errors';
import type { CommandResult } from '@shared/ipc/schema';
import { forwardRefusal, type ForwardRefusal } from '@shared/browser/forward-refusal';
import type { BrowserTab, BrowserTabForward } from '@shared/browser/tab';
import { isLoopbackLink, loopbackPort } from '@shared/machine/loopback-link';
import type { MachineRef } from '@shared/machine/ref';
import type { TabEntry, TabStore } from './tabs';
import { WINDOW_OPEN_INPUT_MS } from './window-open';

/** Remote lane B's forwards (src/main/lane-b/remote-forward.ts), as the browser reads and opens them. */
export interface BrowserForwards {
  open(machine: MachineRef, port: number): Promise<CommandResult<'remote.forward.open'>>;
  /** The port of this Mac's listener of the machine's port, while one listens. */
  listening(machine: MachineRef, port: number): number | null;
  /** The machine's port the listener at `localPort` forwards, while it listens. */
  at(localPort: number): { machine: MachineRef; port: number } | null;
}

type Failed = NonNullable<BrowserTab['failed']>;
type Answer = CallbackResponse | undefined;
type Asked = Pick<OnBeforeRequestListenerDetails, 'id' | 'url' | 'resourceType' | 'webContents' | 'initiatorOrigin'> & { referrer?: string };

export interface ForwardedTabs {
  opened(tab: BrowserTab): void;
  rule(details: Asked): Answer | Promise<Answer>;
  /** Why the tab's load of `url` was refused here, once. */
  refused(entry: TabEntry, url: string): Failed | null;
  /** The address the tab shows as its machine knows it: a forwarded page's under the machine's own port. */
  meant(tab: BrowserTab): string;
  /** The address an outside program, or main itself, may load for `url` out of the tab; null: none reaches it. */
  outside(tab: BrowserTab, url: string): string | null;
  /** The URL as a tab of `machine` holds it while its port is open here. */
  here(machine: MachineRef | undefined, url: string): string;
}

/** The listener's port a URL on this Mac's loopback names, or null for any other URL. */
function localPortOf(url: string): number | null {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname !== '127.0.0.1' || parsed.port === '') return null;
    return Number(parsed.port);
  } catch {
    return null;
  }
}

function onPort(url: string, localPort: number): string {
  const parsed = new URL(url);
  parsed.hostname = '127.0.0.1';
  parsed.port = String(localPort);
  return parsed.toString();
}

/** A socket's address as its page's is read: `ws:` as `http:`. */
const asPage = (url: string): string => url.replace(/^ws(s?):/i, 'http$1:');
const same = (a: BrowserTabForward | undefined, b: BrowserTabForward | undefined) => a?.machine === b?.machine && a?.port === b?.port && a?.localPort === b?.localPort;

type Store = Pick<TabStore, 'entry' | 'entryOf' | 'update' | 'onUpdated' | 'onViewCreated' | 'all'>;

export interface ForwardedTabsDeps {
  store: Store;
  forwards: BrowserForwards;
  local: MachineRef;
  log(line: string): void;
  now?(): number;
}

export function forwardedTabs({ store, forwards, local, log, now = Date.now }: ForwardedTabsDeps): ForwardedTabs {
  /** What each listener's port stood for, kept past the listener: a page's history still names it. */
  const gone = new Map<number, { machine: MachineRef; port: number }>();
  for (const { tab } of store.all()) if (tab.forward) gone.set(tab.forward.localPort, tab.forward);
  /** The machine whose page each tab last asked for (null: no other machine's), until that load has ended. */
  const asking = new WeakMap<TabEntry, MachineRef | null>();
  /** Each tab's last page request: seen again under its number, it was redirected. */
  const requests = new WeakMap<TabEntry, number>();
  const refusals = new WeakMap<TabEntry, { url: string; failed: Failed }>();

  function ownerOf(localPort: number): { machine: MachineRef; port: number } | null {
    const owner = forwards.at(localPort);
    if (owner !== null) gone.set(localPort, owner);
    return owner;
  }

  /** The forward a page at `url` shows, read from the listeners; see the module comment for a gone listener. */
  function provenance(url: string, was: BrowserTabForward | undefined, of: MachineRef | undefined): BrowserTabForward | undefined {
    const localPort = localPortOf(url);
    if (localPort === null) return undefined;
    const owner = ownerOf(localPort);
    if (owner !== null && (of === undefined || of === local || owner.machine === of)) return { ...owner, localPort };
    return was?.localPort === localPort ? was : undefined;
  }
  function reread(entry: TabEntry, url: string, was: BrowserTabForward | undefined = entry.tab.forward): void {
    const forward = provenance(url, was, entry.tab.machine);
    if (!same(forward, entry.tab.forward)) store.update(entry.tab.tabId, { forward });
  }
  // every committed navigation (TabStore sets `committedUrl` before it patches the tab); a restored tab has none yet
  const committed = new WeakMap<TabEntry, string>();
  const loading = new WeakSet<TabEntry>(); // seen loading since it last asked
  store.onUpdated((entry) => {
    if (entry.tab.loading) loading.add(entry);
    else if (loading.delete(entry)) asking.delete(entry); // it came, failed, was stopped or was a download: only a page that came is the machine's
    const url = entry.committedUrl;
    if (url === null || committed.get(entry) === url) return;
    committed.set(entry, url);
    reread(entry, url);
  });
  // a page's `window.open` child, at its first URL: a live listener's forward, else its opener's while the URL is on the
  // opener's listener's port (that listener gone, the child re-forwards past a relaunch as its opener does)
  store.onViewCreated((entry) => {
    if (entry.openerTabId === null || entry.tab.url === '') return;
    reread(entry, entry.tab.url, store.entry(entry.openerTabId)?.tab.forward);
  });

  /** The machine a loopback address of the tab means; null: this Mac. The tab's own forward's port is that forward's. */
  function machineFor({ forward, machine }: BrowserTab, url: string): MachineRef | null {
    if (forward !== undefined && localPortOf(url) === forward.localPort) return forward.machine;
    return machine === undefined || machine === local ? null : machine;
  }

  /** The port of `machine` a forwardable address of the tab means: a listener's stands for the one it is of. */
  function portFor(tab: BrowserTab | null, machine: MachineRef, url: string): number {
    const localPort = localPortOf(url);
    if (localPort !== null) {
      if (tab?.forward?.localPort === localPort && tab.forward.machine === machine) return tab.forward.port;
      for (const owner of [ownerOf(localPort), gone.get(localPort)]) if (owner?.machine === machine) return owner.port;
    }
    return loopbackPort(url)!;
  }

  const shows = (entry: TabEntry, machine: MachineRef) => entry.committedUrl !== null && entry.tab.forward?.machine === machine && localPortOf(entry.committedUrl) === entry.tab.forward.localPort;

  /** Whether the person is behind the page's going to a port that isn't open (the module comment). Where a site they asked for sends them on to is the site's. */
  function askedFor(entry: TabEntry, machine: MachineRef, redirected: boolean): boolean {
    if (redirected ? asking.get(entry) === machine : entry.pending !== null || entry.committedUrl === null || shows(entry, machine)) return true;
    const { lastActivationAt } = entry.input;
    return lastActivationAt !== null && now() - lastActivationAt <= WINDOW_OPEN_INPUT_MS;
  }

  function refuse(entry: TabEntry, url: string, forward: { machine: MachineRef; port: number | null; why: ForwardRefusal | null }, message: string): CallbackResponse {
    asking.delete(entry);
    log(`[browser] tab ${entry.tab.tabId}: ${forward.port === null ? 'a loopback address' : `port ${forward.port}`} on ${forward.machine} is not opened: ${message}`);
    refusals.set(entry, { url, failed: { message, forward } });
    return { cancel: true };
  }

  async function open(entry: TabEntry, url: string, machine: MachineRef, port: number): Promise<Answer> {
    const result = await forwards.open(machine, port).catch(
      (error: unknown): CommandResult<'remote.forward.open'> => ({ ok: false, error: ipcError('internal', error instanceof Error ? error.message : String(error)) }),
    );
    if (!result.ok) return refuse(entry, url, { machine, port, why: forwardRefusal(result.error) }, result.error.message);
    gone.set(result.value.localPort, { machine, port });
    return { redirectURL: onPort(url, result.value.localPort) };
  }

  function page(entry: TabEntry, url: string, id: number): Answer | Promise<Answer> {
    const redirected = requests.get(entry) === id;
    requests.set(entry, id);
    const machine = isLoopbackLink(url) ? machineFor(entry.tab, url) : null;
    const asked = machine === null || askedFor(entry, machine, redirected);
    asking.set(entry, machine);
    loading.delete(entry);
    refusals.delete(entry);
    if (machine === null) return undefined;
    if (loopbackPort(url) === null) return refuse(entry, url, { machine, port: null, why: 'unnamed' }, 'no port of it can be opened');
    const port = portFor(entry.tab, machine, url);
    const live = forwards.listening(machine, port);
    if (live !== null) return live === localPortOf(url) ? undefined : { redirectURL: onPort(url, live) };
    return asked ? open(entry, url, machine, port) : refuse(entry, url, { machine, port, why: 'unasked' }, 'a page went there by itself');
  }

  function besides(entry: TabEntry, url: string): Answer {
    const read = asPage(url);
    if (!isLoopbackLink(read)) return undefined;
    const machine = machineFor(entry.tab, read) ?? asking.get(entry) ?? null;
    if (machine === null || !(asking.get(entry) === machine || shows(entry, machine))) return undefined;
    if (loopbackPort(read) === null) return { cancel: true };
    const live = forwards.listening(machine, portFor(entry.tab, machine, read));
    if (live !== null && live === localPortOf(read)) return undefined;
    return live === null || read !== url ? { cancel: true } : { redirectURL: onPort(url, live) }; // Chromium follows no redirect of a socket
  }

  /** Each fetch with no tab behind it, by its number: the page or the address it is out of, and the listener that is on. Seen again, it was redirected. */
  const fetches = new Map<number, { loopback: boolean; localPort: number | null; owner: { machine: MachineRef; port: number } | null }>();
  function tabless({ id, url, referrer, initiatorOrigin }: Asked): Answer {
    let from = fetches.get(id);
    const redirected = from !== undefined;
    if (from === undefined) {
      const base = initiatorOrigin !== undefined && initiatorOrigin !== 'null' ? initiatorOrigin : referrer || url;
      const localPort = localPortOf(base);
      fetches.set(id, (from = { loopback: isLoopbackLink(base), localPort, owner: localPort === null ? null : (ownerOf(localPort) ?? gone.get(localPort) ?? null) }));
      if (fetches.size > 256) fetches.delete(fetches.keys().next().value!);
    }
    if (!isLoopbackLink(url)) return undefined;
    const { loopback, localPort, owner } = from;
    if (owner === null) return redirected && !loopback ? { cancel: true } : undefined;
    const now = localPortOf(url) === localPort ? forwards.at(localPort!) : null;
    return now?.machine === owner.machine && now.port === owner.port ? undefined : { cancel: true };
  }

  return {
    opened(tab) {
      const entry = store.entry(tab.tabId);
      if (entry !== undefined) reread(entry, tab.url);
    },
    rule(details) {
      const { id, url, resourceType, webContents } = details;
      if (!/^(?:https?|wss?):/i.test(url)) return undefined;
      if (!webContents) return tabless(details);
      const entry = store.entryOf(webContents);
      if (entry === undefined) return undefined;
      return resourceType === 'mainFrame' ? page(entry, url, id) : besides(entry, url);
    },
    refused(entry, url) {
      const refusal = refusals.get(entry);
      if (refusal?.url !== url) return null;
      refusals.delete(entry);
      return refusal.failed;
    },
    meant({ url, forward }) {
      return forward !== undefined && localPortOf(url) === forward.localPort ? onPort(url, forward.port) : url;
    },
    outside(tab, url) {
      const machine = isLoopbackLink(url) ? machineFor(tab, url) : null;
      if (machine === null) return url;
      const live = loopbackPort(url) === null ? null : forwards.listening(machine, portFor(tab, machine, url));
      return live === null ? null : onPort(url, live);
    },
    here(machine, url) {
      if (machine === undefined || machine === local || loopbackPort(url) === null) return url;
      const live = forwards.listening(machine, portFor(null, machine, url));
      return live === null ? url : onPort(url, live);
    },
  };
}

/**
 * tabs.json as it says whose `localhost` each tab means (RW9 F5). A file from before that says it of none: a tab of another
 * machine's session that shows a page of this Mac's own port keeps meaning this Mac; every other means the machine of its
 * session, which is where the next loopback address in it goes.
 */
export function withMachines<T extends { tabs: readonly { appSessionId: string; url: string; forward?: BrowserTabForward; machine?: MachineRef }[] }>(file: T, local: MachineRef, machineOf: (appSessionId: string) => MachineRef): T {
  const tabs = file.tabs.map((tab) => {
    const machine = machineOf(tab.appSessionId);
    if (tab.machine !== undefined || machine === local) return tab;
    return { ...tab, machine: tab.forward === undefined && isLoopbackLink(tab.url) ? local : machine };
  });
  return { ...file, tabs };
}


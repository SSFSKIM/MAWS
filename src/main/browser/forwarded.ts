// Whose `localhost` a tab's addresses mean (RW9 F5, docs/protocol/folder-binding.md, "Pages"; P5 O7 M3). A tab opened for
// another machine (`BrowserTab.machine`) means that machine's by every loopback address in it. Such a page keeps its
// address and lives in its machine's own storage (machine-storage.ts), whose session reaches loopback hosts through the
// machine's proxy (machine-proxy.ts) and never this Mac's own port under the same number.
//
// `rule` holds that for every request, whoever began it: a typed address, a link, a redirect, Reload, Back, a popup, a
// restored tab.
// - A page's port is opened for the person (`remote.forward.open`'s right): for a load they asked (a command is `pending`),
//   for a page of that machine's own, or for one they have just used. Any other page that goes to a port not open by itself
//   is stopped and the person can open it. A refusal is kept for the tab (`refused`).
// - A page from elsewhere in such a tab reaches no loopback address by what it asks besides: not that machine's, and not
//   this Mac's, whose `localhost` the tab does not mean.
// - What a page of the machine asks besides (an API on another port, a socket, a frame) opens that port under the same
//   right, at most OWN_PORTS_MAX of them for a tab. A page from elsewhere that is in the machine's storage (a sign-in
//   popup, a frame) opens and reaches nothing there, and a request with no tab behind it (a service worker's, an icon's)
//   reaches the ports some tab has open.
// - A port is in use until the last tab that asked for it is closed, unloaded or set to another machine; then its
//   connections end. The proxy lets through those ports alone (`inUse`). A tab that left the machine's pages keeps them: a
//   sign-in elsewhere comes back to one by itself, in that tab or in the pop-up it opened, and no other tab's site does.
// - A page belongs in one storage (`storageFor`): a loopback address of such a tab in its machine's, any other in the
//   tab's own partition. A main-frame request in the wrong one is stopped and made again in the right one with the tab's
//   history (`TabStore.load`, `.travel`), carrying what the server would have seen of a page that sent it (`sent`). What a
//   form sends goes along whole, with its type, to where it was sent, or not at all, and the tab says so; one refused is
//   kept for the person's yes (`resend`). A web page in a popup whose opener still holds it stays where its opener is,
//   since `window.opener` can't reach into another storage.
// - A program outside the browser is given a page of the machine by a listener of this Mac's (`outside`).
import { statSync } from 'node:fs';
import type { BeforeSendResponse, CallbackResponse, Cookies, LoadURLOptions, OnBeforeRequestListenerDetails, OnBeforeSendHeadersListenerDetails } from 'electron';
import { ipcError, type IpcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { forwardRefusal, type ForwardRefusal } from '@shared/browser/forward-refusal';
import type { BrowserTab } from '@shared/browser/tab';
import { askableUrl, forwardedUrl, isLoopbackLink, loopbackPort } from '@shared/machine/loopback-link';
import type { MachineRef } from '@shared/machine/ref';
import type { MachineStorage } from './machine-storage';
import type { TabEntry, TabStore } from './tabs';
import { WINDOW_OPEN_INPUT_MS } from './window-open';

/** Remote lane B's ports of other machines (src/main/lane-b/remote-forward.ts), as the browser opens them. */
export interface BrowserForwards {
  grant(machine: MachineRef, port: number): Promise<CommandResult<CommandName>>;
  granted(machine: MachineRef, port: number): boolean;
  release(machine: MachineRef, port: number): void;
  /** Why connections to a port that was open are refused now. */
  refusal(machine: MachineRef, port: number): IpcError | null;
  /** A listener on this Mac's loopback, for a program outside the browser. */
  open(machine: MachineRef, port: number): Promise<CommandResult<'remote.forward.open'>>;
}

/** Ports the pages of one tab may open by themselves. */
export const OWN_PORTS_MAX = 16;

type Failed = NonNullable<BrowserTab['failed']>;
type Answer = CallbackResponse | undefined;
type Asked = Pick<OnBeforeRequestListenerDetails, 'id' | 'url' | 'resourceType' | 'webContents' | 'initiatorOrigin'> & Partial<Pick<OnBeforeRequestListenerDetails, 'referrer' | 'method' | 'uploadData' | 'frame'>>;
type Use = { machine: MachineRef; port: number; own: boolean };
/** A page's request made again in another storage: the page that sent it. */
type Sender = { origin: string; referrer: string };
/** Whose page a request is for, fixed when it was asked: the tab may be set to another machine, or the storage deleted, while it waits. */
type Bound = { machine: MachineRef | null; storage: string };
type Going = Bound & { details: Asked; sender: Sender | null };
/** What a page sent, made again by us: to where it was sent, or not at all. */
type Again = Bound & { url: string; form?: LoadURLOptions; sender: Sender | null };
export type RefusedForm = Again;

export interface ForwardedTabs {
  rule(details: Asked, partition: string): Answer | Promise<Answer>;
  /** The partition a page at `url` in the tab belongs to. */
  storageFor(entry: TabEntry, url: string): string;
  /** A page's request about to go, with its headers: as its page would have sent it, where it was made again in another storage; stopped, where it is to be. undefined: as it is. */
  sent(details: Pick<OnBeforeSendHeadersListenerDetails, 'id' | 'url' | 'method' | 'requestHeaders'> & Partial<Pick<OnBeforeSendHeadersListenerDetails, 'webContents'>>, cookies: Pick<Cookies, 'get'>): BeforeSendResponse | Promise<BeforeSendResponse> | undefined;
  /** Whether main may fetch an icon the tab's page names: one on another machine's loopback for that machine's page alone. */
  mayFetch(entry: TabEntry, icon: string): boolean;
  /** The person asked again for what was refused: a form that went there is sent as it was. False: nothing was kept, it is loaded by its address. */
  resend(entry: TabEntry, url: string): boolean;
  /** Why the tab's load of `url` was refused here, once. */
  refused(entry: TabEntry, url: string): Failed | null;
  /** Whether a tab has the machine's port open. */
  inUse(machine: MachineRef, port: number): boolean;
  /** Whether `url` in the tab is on another machine's loopback. */
  elsewhere(tab: BrowserTab, url: string): MachineRef | null;
  /** The address a program outside the browser reaches `url` out of the tab by; or why there is none. */
  outside(tab: BrowserTab, url: string): Promise<{ url: string } | { refused: string }>;
}

// Both hooks see internal URLs too. Only requests this rule tracks have a current id at the headers stage.
const NETWORK = /^(?:https?|wss?):/i;

/** A socket's address as its page's is read: `ws:` as `http:`. */
const asPage = (url: string): string => url.replace(/^ws(s?):/i, 'http$1:');
const withoutHash = (url: string) => url.split('#', 1)[0]!;
const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
};

/** What a form sends, as it can be loaded again: null where a part of it can't be (a file the page made, or one that is gone). */
function bodyOf({ uploadData }: Asked): NonNullable<LoadURLOptions['postData']> | null {
  if (uploadData === undefined) return null; // Chromium gives an empty body as no parts
  const parts = uploadData.map((part): NonNullable<LoadURLOptions['postData']>[number] | null => {
    if (!part.file) return part.bytes ? { type: 'rawData', bytes: part.bytes } : null;
    try {
      return { type: 'file', filePath: part.file, offset: 0, length: -1, modificationTime: statSync(part.file).mtimeMs / 1000 }; // Chromium sends no file that has changed since
    } catch {
      return null; // gone, or not to be read
    }
  });
  return parts.every((part) => part !== null) ? parts : null;
}

type Store = Pick<TabStore, 'entry' | 'entryOf' | 'onUpdated' | 'onViewDestroying' | 'all' | 'load' | 'travel' | 'update'>;

export interface ForwardedTabsDeps {
  store: Store;
  forwards: BrowserForwards;
  storages: Pick<MachineStorage, 'partitionOf' | 'machineOf' | 'isMachines' | 'ready'>;
  local: MachineRef;
  log(line: string): void;
  now?(): number;
  later?(run: () => void): void; // after the request's answer was given
}

export function forwardedTabs({ store, forwards, storages, local, log, now = Date.now, later = (run) => void setImmediate(run) }: ForwardedTabsDeps): ForwardedTabs {
  /** The machine whose page each tab last asked for (null: no other machine's), until that load has ended. */
  const asking = new WeakMap<TabEntry, MachineRef | null>();
  const loading = new WeakSet<TabEntry>(); // seen loading since it last asked
  /** Each tab's last page request: seen again under its number, it was redirected. */
  const requests = new WeakMap<TabEntry, number>();
  const refusals = new WeakMap<TabEntry, { url: string; failed: Failed }>();
  /** A form's request on its way to be stopped once its headers say what type its body is. */
  const forms = new WeakMap<TabEntry, { id: number; stopped(contentType: string | undefined): void }>();
  const cameFrom = new WeakMap<TabEntry, Sender | null>(); // who sent each tab's last page request, for where it is redirected
  const agains = new WeakMap<TabEntry, Again & { view: TabEntry['view'] }>(); // on its way, in the view it was loaded in
  const uses = new Map<TabEntry, Map<string, Use>>();
  const senders = new WeakMap<TabEntry, Sender & { url: string }>(); // of the request about to be made again
  const sentAs = new Map<number, Sender>(); // and by its number, once it was
  /** The first address of each fetch with no tab behind it: seen again under its number, it was redirected. */
  const fetches = new Map<number, string>();
  const keyOf = (machine: MachineRef, port: number) => `${machine}\n${port}`;

  function remember<T>(map: Map<number, T>, id: number, value: T): void {
    map.set(id, value);
    if (map.size > 256) map.delete(map.keys().next().value!);
  }

  const meant = ({ machine }: BrowserTab): MachineRef | null => (machine === undefined || machine === local ? null : machine);

  // ---- ports in use ---------------------------------------------------------------------------------------------------

  /** Whether the page that opened the tab can still speak to it. */
  const opens = ({ view }: TabEntry): boolean => view !== null && !view.webContents.isDestroyed() && Boolean(view.webContents.opener);

  const inUse = (machine: MachineRef, port: number): boolean => {
    const key = keyOf(machine, port);
    return forwards.granted(machine, port) && [...uses.values()].some((ports) => ports.has(key));
  };
  function use(entry: TabEntry, machine: MachineRef, port: number, own: boolean): void {
    let ports = uses.get(entry);
    if (ports === undefined) uses.set(entry, (ports = new Map()));
    const key = keyOf(machine, port);
    if (!ports.has(key) || !own) ports.set(key, { machine, port, own });
  }
  /** Whether the tab itself has the port open, or the page it is a pop-up of. */
  function holds(entry: TabEntry, machine: MachineRef, port: number): boolean {
    const key = keyOf(machine, port);
    const opener = opens(entry) && entry.openerTabId !== null ? store.entry(entry.openerTabId) : undefined;
    return forwards.granted(machine, port) && (uses.get(entry)?.has(key) === true || (opener !== undefined && uses.get(opener)?.has(key) === true));
  }
  /** The ports of a tab that is gone, or means another machine now, are let go of. */
  function settle(entry: TabEntry): void {
    const ports = uses.get(entry);
    if (ports === undefined) return;
    const still = entry.view === null || store.entry(entry.tab.tabId) !== entry ? null : meant(entry.tab);
    for (const [key, { machine, port }] of ports) {
      if (machine === still) continue;
      ports.delete(key);
      if (![...uses.values()].some((others) => others.has(key))) forwards.release(machine, port);
    }
    if (ports.size === 0) uses.delete(entry);
  }
  store.onUpdated((entry) => {
    if (entry.tab.loading) loading.add(entry);
    else if (loading.delete(entry)) asking.delete(entry); // it came, failed, was stopped or was a download: only a page that came is the machine's
    if (entry.view !== null) settle(entry);
  });
  store.onViewDestroying((entry) => {
    entry.refusedForm = null;
    forms.delete(entry);
  });
  store.onViewDestroying((entry) => queueMicrotask(() => settle(entry))); // a page going into another storage has its new view by then

  // ---- the rule -------------------------------------------------------------------------------------------------------

  const elsewhere = (tab: BrowserTab, url: string): MachineRef | null => (isLoopbackLink(url) ? meant(tab) : null);
  const shows = (entry: TabEntry, machine: MachineRef) => entry.committedUrl !== null && isLoopbackLink(entry.committedUrl) && storages.machineOf(entry.storage) === machine;

  function storageFor(entry: TabEntry, url: string): string {
    const machine = elsewhere(entry.tab, url);
    if (machine !== null) return storages.partitionOf(machine);
    const held = !isLoopbackLink(url) && storages.machineOf(entry.storage) !== null && opens(entry);
    return held ? entry.storage : entry.tab.partition;
  }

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

  /** A form that will not be sent: `part`, a part of it can't be sent again; `moved`, it was for where the tab no longer goes. */
  function unsent(entry: TabEntry, url: string, why: NonNullable<Failed['unsent']>): CallbackResponse {
    log(`[browser] tab ${entry.tab.tabId}: a form is not sent to ${originOf(url)}: ${why}`);
    refusals.set(entry, { url, failed: { message: 'the form was not sent', unsent: why } });
    return { cancel: true };
  }

  const stands = (entry: TabEntry, url: string, { machine, storage }: Bound): boolean => elsewhere(entry.tab, url) === machine && (machine === null || storageFor(entry, url) === storage);

  /** The tab means another machine than the request was for: a form isn't sent there, and an address is the person's to open. */
  function moved(entry: TabEntry, { url, method }: Pick<Asked, 'url' | 'method'>): CallbackResponse {
    if (method === 'POST') return unsent(entry, url, 'moved');
    return refuse(entry, url, { machine: elsewhere(entry.tab, url) ?? local, port: loopbackPort(url), why: 'unasked' }, 'the tab was set to another machine meanwhile');
  }

  /** The form's request is let through to its headers, which say the type of its body, and stopped there (`sent`); before anything is sent. */
  function formOf(entry: TabEntry, details: Asked, then: (form: LoadURLOptions) => void): Answer {
    const postData = bodyOf(details);
    if (postData === null) return unsent(entry, details.url, 'part');
    forms.set(entry, { id: details.id, stopped: (type) => then({ postData, ...(type !== undefined && { extraHeaders: `content-type: ${type}` }) }) });
    return undefined;
  }

  const senderOf = ({ url, initiatorOrigin, referrer }: Asked): Sender | null =>
    initiatorOrigin !== undefined && initiatorOrigin !== originOf(url) ? { origin: initiatorOrigin, referrer: referrer ?? '' } : null;

  /** A refusal the person can lift: what a form sent is kept for then. */
  function refuseFor(entry: TabEntry, { details, machine, storage, sender }: Going, forward: Parameters<typeof refuse>[2], message: string): Answer {
    const { url } = details;
    if (details.method !== 'POST') return refuse(entry, url, forward, message);
    return formOf(entry, details, (form) => {
      refuse(entry, url, forward, message);
      entry.refusedForm = { url, machine, storage, form, sender };
    });
  }

  function again(entry: TabEntry, what: Again): void {
    const url = askableUrl(what.url);
    if (what.sender !== null) senders.set(entry, { ...what.sender, url });
    store.load(entry.tab.tabId, url, what.form);
    agains.set(entry, { ...what, url, view: entry.view });
  }

  const grant = (machine: MachineRef, port: number) =>
    forwards.grant(machine, port).catch((error: unknown): CommandResult<CommandName> => ({ ok: false, error: ipcError('internal', error instanceof Error ? error.message : String(error)) }));

  /** The request as it is, where its page belongs in this storage; else stopped, and the page loaded where it does. */
  function placed(entry: TabEntry, going: Going, redirected: boolean): Answer | Promise<Answer> {
    const { details, machine, storage, sender: from } = going;
    const { id, url, initiatorOrigin } = details;
    const sender = senders.get(entry);
    if (sender !== undefined) {
      senders.delete(entry);
      if (withoutHash(sender.url) === withoutHash(url)) remember(sentAs, id, sender);
    }
    if (storageFor(entry, url) === entry.storage) {
      if (!storages.isMachines(entry.storage)) return undefined;
      const askable = askableUrl(url);
      return storages.ready(entry.storage).then((ready) => {
        if (ready) return askable === url ? undefined : { redirectURL: askable };
        const there = storages.machineOf(entry.storage);
        return there === null ? { cancel: true } : refuseFor(entry, going, { machine: there, port: loopbackPort(url), why: null }, 'this Mac could not make a way to it');
      });
    }
    const { view } = entry;
    // Chromium names no sender for a move through the page's own history
    const at = redirected || initiatorOrigin !== undefined ? null : pastOf(view!.webContents.navigationHistory, url);
    const go = (form?: LoadURLOptions) =>
      later(() => {
        if (store.entry(entry.tab.tabId) !== entry || entry.view !== view || requests.get(entry) !== id) return; // it has gone on since
        if (!stands(entry, url, going)) return void moved(entry, details); // said once Chromium tells that it was stopped
        if (at !== null) return void store.travel(entry.tab.tabId, at);
        again(entry, { url, machine, storage, form, sender: from });
      });
    if (at === null && details.method === 'POST') return formOf(entry, details, go);
    go();
    return { cancel: true };
  }

  function page(entry: TabEntry, details: Asked): Answer | Promise<Answer> {
    const { id, url } = details;
    const redirected = requests.get(entry) === id;
    requests.set(entry, id);
    entry.refusedForm = null;
    forms.delete(entry);
    const last = agains.get(entry);
    agains.delete(entry);
    const made = last !== undefined && last.view === entry.view && withoutHash(last.url) === withoutHash(url) ? last : null;
    if (made !== null && !stands(entry, url, made)) return moved(entry, details);
    const machine = elsewhere(entry.tab, url);
    const going: Going = { details, machine, storage: storageFor(entry, url), sender: made?.sender ?? (redirected ? cameFrom.get(entry) : null) ?? senderOf(details) };
    cameFrom.set(entry, going.sender);
    const asked = machine === null || askedFor(entry, machine, redirected);
    asking.set(entry, machine);
    loading.delete(entry);
    refusals.delete(entry);
    if (machine === null) return placed(entry, going, redirected);
    const port = loopbackPort(url);
    if (port === null) return refuse(entry, url, { machine, port: null, why: 'unnamed' }, 'no port of it can be opened');
    if (holds(entry, machine, port)) {
      use(entry, machine, port, false);
      return placed(entry, going, redirected);
    }
    if (!asked) return refuseFor(entry, going, { machine, port, why: 'unasked' }, 'a page went there by itself');
    return grant(machine, port).then((result) => {
      if (requests.get(entry) !== id || entry.view === null || store.entry(entry.tab.tabId) !== entry) return { cancel: true };
      if (!stands(entry, url, going)) return moved(entry, details);
      if (!result.ok) return refuseFor(entry, going, { machine, port, why: forwardRefusal(result.error) }, result.error.message);
      use(entry, machine, port, false);
      return placed(entry, going, redirected);
    });
  }

  /** Whether what the page asks is asked by a page of the machine's own: by its sender, or for one without an origin (a sandboxed frame) by every frame around it. */
  function byOwnPage(entry: TabEntry, machine: MachineRef, { initiatorOrigin, frame }: Asked): 'own' | 'within' | null {
    if (initiatorOrigin !== undefined && initiatorOrigin !== 'null') return isLoopbackLink(initiatorOrigin) ? 'own' : null;
    if (asking.get(entry) !== machine && !shows(entry, machine)) return null;
    for (let at = frame ?? null; at !== null; at = at.parent) if (at.origin !== 'null' && !isLoopbackLink(at.origin)) return null;
    return frame ? 'within' : null;
  }

  function besides(entry: TabEntry, details: Asked): Answer | Promise<Answer> {
    const { url } = details;
    const read = asPage(url);
    if (!isLoopbackLink(read)) return undefined;
    if (!storages.isMachines(entry.storage)) return elsewhere(entry.tab, read) === null ? undefined : { cancel: true };
    const machine = storages.machineOf(entry.storage);
    const port = loopbackPort(read);
    const by = machine === null ? null : byOwnPage(entry, machine, details);
    if (machine === null || port === null || by === null) return { cancel: true };
    const askable = askableUrl(read);
    if (askable !== read && read !== url) return { cancel: true }; // Chromium follows no redirect of a socket
    const go = (): Answer => (askable === read ? undefined : { redirectURL: askable });
    if (inUse(machine, port)) {
      if (by === 'own') use(entry, machine, port, true);
      return go();
    }
    const key = keyOf(machine, port);
    const opened = [...(uses.get(entry) ?? [])].filter(([held, { own }]) => own && held !== key).length;
    if (by !== 'own' || opened >= OWN_PORTS_MAX) {
      log(`[browser] tab ${entry.tab.tabId}: port ${port} on ${machine} is not opened for its page: ${by === 'own' ? `it has opened ${opened}` : 'a frame of no origin asked'}`);
      return { cancel: true };
    }
    use(entry, machine, port, true);
    return grant(machine, port).then((result) => {
      if (result.ok && uses.get(entry)?.has(key)) return go();
      if (uses.get(entry)?.get(key)?.own) uses.get(entry)!.delete(key);
      if (!result.ok) log(`[browser] tab ${entry.tab.tabId}: port ${port} on ${machine} is not opened for its page: ${result.error.message}`);
      return { cancel: true };
    });
  }

  function tabless({ id, url, initiatorOrigin }: Asked, partition: string): Answer | Promise<Answer> {
    const first = fetches.get(id);
    if (first === undefined) remember(fetches, id, url);
    const read = asPage(url);
    if (!isLoopbackLink(read)) return undefined;
    const from = initiatorOrigin !== undefined && initiatorOrigin !== 'null' ? initiatorOrigin : (first ?? url);
    if (!isLoopbackLink(asPage(from))) return { cancel: true }; // a site's icon that leads to a port here, or its worker
    if (!storages.isMachines(partition)) return undefined;
    const machine = storages.machineOf(partition);
    const port = loopbackPort(read);
    if (machine === null || port === null || !inUse(machine, port)) return { cancel: true };
    return storages.ready(partition).then((ready) => (ready ? undefined : { cancel: true }));
  }

  return {
    storageFor,
    inUse,
    elsewhere,
    rule(details, partition) {
      const { url, resourceType, webContents } = details;
      if (!NETWORK.test(url)) return undefined;
      if (!webContents) return tabless(details, partition);
      const entry = store.entryOf(webContents);
      if (entry === undefined) return storages.isMachines(partition) && isLoopbackLink(asPage(url)) ? { cancel: true } : undefined;
      return resourceType === 'mainFrame' ? page(entry, details) : besides(entry, details);
    },
    mayFetch(entry, icon) {
      const machine = elsewhere(entry.tab, icon);
      return machine === null || shows(entry, machine);
    },
    sent({ id, url, method, requestHeaders, webContents }, cookies) {
      if (!NETWORK.test(url)) return undefined;
      const entry = webContents ? store.entryOf(webContents) : undefined;
      if (entry && requests.get(entry) !== id) return { cancel: true }; // the tab has gone on since
      const form = entry && forms.get(entry);
      if (entry && form?.id === id) {
        forms.delete(entry);
        form.stopped(Object.entries(requestHeaders).find(([name]) => name.toLowerCase() === 'content-type')?.[1]);
        return { cancel: true };
      }
      if (entry && storageFor(entry, url) !== entry.storage) return moved(entry, { url, method });
      const sender = sentAs.get(id);
      if (sender === undefined) return undefined;
      return (async () => {
        const headers = Object.fromEntries(Object.entries(requestHeaders).filter(([name]) => !['origin', 'referer', 'sec-fetch-site', 'cookie'].includes(name.toLowerCase())));
        headers['Sec-Fetch-Site'] = 'cross-site';
        if (method !== 'GET' && method !== 'HEAD') headers.Origin = sender.origin;
        if (sender.referrer !== '' && !(sender.origin.startsWith('https:') && url.startsWith('http:'))) headers.Referer = `${sender.origin}/`;
        const cookie = Object.entries(requestHeaders).find(([name]) => name.toLowerCase() === 'cookie')?.[1];
        if (cookie !== undefined) {
          // Chromium took the load for the person's own, which gets every cookie: a site's page brings those alone that the server lets one bring
          const admitted = new Set(['no_restriction', ...(method === 'GET' || method === 'HEAD' ? ['lax', 'unspecified'] : [])]);
          const held = await cookies.get({ url });
          const kept = cookie.split('; ').filter((pair) => held.some(({ name, value, sameSite }) => pair === `${name}=${value}` && admitted.has(sameSite)));
          if (kept.length > 0) headers.Cookie = kept.join('; ');
        }
        return { requestHeaders: headers };
      })();
    },
    resend(entry, url) {
      const form = entry.refusedForm;
      entry.refusedForm = null;
      if (form?.url !== url) return false;
      if (stands(entry, url, form)) again(entry, form);
      else store.update(entry.tab.tabId, { failed: { message: 'the form was not sent', unsent: 'moved' } });
      return true;
    },
    refused(entry, url) {
      const refusal = refusals.get(entry);
      if (refusal?.url === url) {
        refusals.delete(entry);
        return refusal.failed;
      }
      // the port was open, and the machine has said no since: what came was a reset
      const machine = storages.machineOf(entry.storage);
      const port = loopbackPort(url);
      const error = machine !== null && port !== null ? forwards.refusal(machine, port) : null;
      return error === null ? null : { message: error.message, forward: { machine: machine!, port, why: forwardRefusal(error) } };
    },
    async outside(tab, url) {
      const machine = elsewhere(tab, url);
      if (machine === null) return { url };
      const port = loopbackPort(url);
      if (port === null) return { refused: 'no port of it can be opened' };
      const opened = await forwards.open(machine, port);
      return opened.ok ? { url: forwardedUrl(url, opened.value.localPort) } : { refused: opened.error.message };
    },
  };
}

/** Where in the tab's history `url` is, nearest to where it is now, before it rather than after; null: nowhere. */
function pastOf(history: Pick<Electron.NavigationHistory, 'getAllEntries' | 'getActiveIndex'>, url: string): number | null {
  const active = history.getActiveIndex();
  let best: number | null = null;
  history.getAllEntries().forEach((entry, at) => {
    if (at === active || withoutHash(entry.url) !== withoutHash(url)) return;
    if (best === null || Math.abs(at - active) < Math.abs(best - active)) best = at;
  });
  return best;
}

/**
 * tabs.json as it says whose `localhost` each tab means. A file from before RW9 F5 says it of none: a tab of another
 * machine's session that shows a page of this Mac's own port keeps meaning this Mac; every other means the machine of its
 * session, which is where the next loopback address in it goes.
 */
export function withMachines<T extends { tabs: readonly { appSessionId: string; url: string; machine?: MachineRef }[] }>(file: T, local: MachineRef, machineOf: (appSessionId: string) => MachineRef): T {
  const tabs = file.tabs.map((tab) => {
    const machine = machineOf(tab.appSessionId);
    if (tab.machine !== undefined) return tab;
    return { ...tab, machine: isLoopbackLink(tab.url) ? local : machine };
  });
  return { ...file, tabs };
}

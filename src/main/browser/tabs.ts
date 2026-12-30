// The browser's tab store (E4a execution document, Design §2): main's record of every browser tab, keyed by tab id,
// each belonging to one session (P-21), with each session's selected tab (what the panel tool shows). Every change goes
// through `update`, which marks the tab's session dirty and sends `browser.tabs.changed` with that session's whole list
// on the next macrotask, so a page load's dozen changes in a frame reach the renderer once.
//
// A tab is *loaded* when it has a view; the view is created when a URL is first loaded into the tab (opened with one,
// navigated, or resumed), never for an empty or suspended tab alone. At most BROWSER_LOADED_TABS_MAX tabs are loaded
// across the app: loading one more suspends the least recently shown eligible tab (unplaced, not loading, not
// downloading, lease-free, idle or human-owned past takeover grace), and with none eligible the tab being loaded is
// itself left suspended with its URL kept as the suggestion; nothing is ever force-closed (Decision Log 6).
//
// Later pieces attach through the entry hooks rather than through this file: `onViewCreated` is where a view's listeners
// are wired (navigation, keys, permissions, the debugger, the input seams), `onViewDestroying` where they are torn down
// before the webContents closes, and `onUpdated` where the view manager re-applies the view's visibility. The load-error
// lifecycle (Design §5, Decision Log 23) is held here as transitions the navigation listeners call, so every source of a
// navigation (the chrome, E4c's tools) shares one rule.
//
// perf-under-load M8 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §4, DL-9, DL-20): a loaded tab
// in no pane for a period is suspended as the cap suspends one, marked so (`unseen`) with its page's history and scroll
// offsets kept in memory (page-state.ts), and a pane's next claim of it loads its address again (`resume`): from that
// history when it has one at that address, else plainly. Spared, beside what the cap spares: an internal tab, a page
// playing sound, and one the person typed into since its last committed navigation (`typed`, which keys.ts sets), which a
// reload would lose. The memory sampler's tick asks (memory.ts).
//
// RW9 F5: a view lives in one Chromium partition for good, and a page of another machine has its own (machine-storage.ts),
// so a tab whose page goes from one to the other gets a new view (`cross`, `travel`): the old one destroyed and the new one
// made through the same hooks as a suspension's, with the tab's history carried over.
import { randomBytes } from 'node:crypto';
import type { BrowserWindow, LoadURLOptions, WebContents, WebContentsView } from 'electron';
import type { AppSessionId } from '@shared/graph/ids';
import { classifyLoadError } from '@shared/browser/errors';
import { BROWSER_LOADED_TABS_MAX, UNKNOWN_BROWSER_TAB, type BrowserControl, type BrowserOpenPage, type BrowserTab, type BrowserViewport } from '@shared/browser/tab';
import { hostOf, validateBrowserUrl } from '@shared/browser/url';
import { isLoopbackLink } from '@shared/machine/loopback-link';
import type { MachineRef } from '@shared/machine/ref';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { personHolds, personUses } from './agent/control';
import { TabDebugger } from './debugger';
import { TabInputSeam } from './input';
import { readHistory, readScroll, restoreHistory, scrollAfterLoad, scrollIfAtTop, type PageHistory, type ScrollOffsets } from './page-state'; // M8
import type { RefusedForm } from './forwarded';
import type { PersistedTab, TabsFile } from './persist';

const REQUEST_ID_MS = 10_000; // a repeated requestId within this answers the first call's tab (Design §2)

// The pane that owns a tab's placement (Design §3): its token, its surface, the window it reported from and its rect.
export interface TabPlacement {
  paneId: string;
  surface: 'panel' | 'main';
  window: BrowserWindow;
  rect: { x: number; y: number; width: number; height: number };
}

// What the input seam (input.ts `TabInputSeam`, Design §11) is read for, each in epoch ms and null until the first:
// the human's last input of any kind (wheels included; E4c's hand-back timer), the human's last activation (a key or a
// mouse press; the clipboard carve-out, permissions.ts), and anyone's last activation, the human's or the agent's (the
// `window.open` gate, window-open.ts). A wheel is never an activation, as in Chrome (Decision Log 45).
export interface TabInput {
  lastHumanAt: number | null;
  lastHumanActivationAt: number | null;
  lastActivationAt: number | null;
}

export interface TabEntry {
  tab: BrowserTab;
  view: WebContentsView | null;
  // The view manager's state (view.ts): the owning pane, the window whose contentView holds the view (it stays there,
  // hidden, after the owner lets go), and the visibility last applied.
  placement: TabPlacement | null;
  host: BrowserWindow | null;
  visible: boolean;
  // The view shows a document of the tab's own: false from creation, after a load error or a crash, until the next
  // committed navigation, so neither a blank view nor Chromium's own error page is ever shown in the pane. An adopted
  // `about:blank` child starts true: its opener may write into that document without ever navigating it.
  committed: boolean;
  // The URL of the document the view last committed (cross-document or in-page); null before the first commit. What a
  // navigation that never lands returns the address field to, and the URL a page's title belongs to.
  committedUrl: string | null;
  // RW9 F5: the partition the view was made in: the tab's own, or the storage of the machine whose pages it shows.
  storage: string;
  // RW9 F5: what was typed in the tab's pages in the storages its view has left since (`fitting`), in memory only.
  typedIn: { storage: string; url: string; pageState: string }[];
  // RW9 F5: what a form of the tab's page sends, whose port was refused: for the person's Open, until the tab goes
  // anywhere else or its view does (forwarded.ts). Such a tab isn't unloaded: its view alone could send it.
  refusedForm: RefusedForm | null;
  // RW9 F5: while a page goes into another storage: what the tab showed before, to go back to if nothing comes of it (a
  // Stop, a download); null once the page has committed or failed.
  crossing: { from: StoredHistory | null } | null;
  // What a navigation command cleared (the URL it replaced, the error or crash page), kept until that navigation commits
  // or fails; restored when loading stops with neither (Stop, Esc, a URL that became a download, an abort).
  pending: PendingNavigation | null;
  // The tab's one CDP attachment (debugger.ts), made with its view and gone with it; attached only when someone asks.
  debugger: TabDebugger | null;
  input: TabInputSeam;
  // The tab whose page opened this one (`window.open`, a modifier-clicked link); null for a tab the person or the agent
  // opened. A page that closes itself hands the selection back to it.
  openerTabId: string | null;
  // The chrome's find bar is open for this tab (main opened it on ⌘F in the page, or a find request arrived), so Esc in
  // the page closes it rather than reaching the page (keys.ts).
  findOpen: boolean;
  // perf-under-load M8: when the tab was last in no pane (epoch ms): its placement's end, or its view's making, whichever
  // came later. What the unseen suspension measures from, never from the last showing's start.
  hiddenAt: number;
  // M8: the person typed into the page since its document last committed: a key of theirs the chrome did not take
  // (keys.ts). A new document, or the view's end, clears it.
  typed: boolean;
  // M8: the tab was suspended by the unseen rule and has not loaded since: non-null exactly then, whether or not anything
  // of its page could be kept. A pane's claim loads it again (`resume`).
  unseen: UnseenSuspension | null;
}

// perf-under-load M8: what the unseen suspension kept of a page for its return: its history (null when it had none, or
// once a load of another address made it stale) and the offsets read before it went (null when the page did not answer),
// which are applied after a plain load of the history's address should the restore fail.
/** A history and the partition of the view it was read from. */
export type StoredHistory = PageHistory & { storage: string };

export interface UnseenSuspension {
  history: StoredHistory | null;
  scroll: ScrollOffsets | null;
}

export interface PendingNavigation {
  url: string;
  loadError: BrowserTab['loadError'];
  crashed: BrowserTab['crashed'];
}

// Who drives the page is not patchable: `setControl` is its one transition, so `browser.control.changed` always follows.
export type TabPatch = Partial<Omit<BrowserTab, 'tabId' | 'appSessionId' | 'control' | 'controlSince'>>;
export type BrowserEmit = <N extends EventName>(name: N, payload: EventPayload<N>) => unknown;

export class UnknownTabError extends Error {
  constructor(readonly tabId: string) {
    super(UNKNOWN_BROWSER_TAB);
  }
}

export interface TabStoreDeps {
  emit: BrowserEmit;
  // A view for the tab, in the tab's partition, with no listeners yet (view.ts `createTabView`); may throw. With
  // `adopted`, the view takes that webContents (a page's `window.open` child Chromium already created) instead.
  // `storage`: the partition the page is in, where that isn't the tab's own (RW9 F5).
  createView(tab: BrowserTab, adopted?: WebContents, storage?: string): WebContentsView;
  // RW9 F5: the partition a page at `url` in the tab belongs to (forwarded.ts); absent: the tab's own
  storageFor?(entry: TabEntry, url: string): string;
  // The partition a new tab of this session opens in (the Browser setting's profile, its fallbacks and their notices).
  resolvePartition(appSessionId: AppSessionId, tabId: string): string;
  restored?: Pick<TabsFile, 'tabs' | 'selected'>;
  fileBroken?: boolean; // tabs.json was moved aside at boot: told once, to the first session that lists or opens
  onDirty?(): void; // something tabs.json keeps may have changed
  now?(): number;
  newTabId?(): string;
  schedule?(fn: () => void): void; // the next macrotask
  // E13 (the in-app browser spec of 2026-10-08, Decision Log M2): a tab an agent drives through cua (under a debugger
  // lease) is never a cap victim: suspending it would end the agent's attachment under it
  driven?(tabId: string): boolean;
  // RW9 F5: whose `localhost` a new tab of the session means unless it is said; absent, or undefined: this Mac's
  machineOf?(appSessionId: AppSessionId): MachineRef | undefined;
  // U12a: the reload `show_pane` asks for (navigation.ts `reloadForAgent`), which is not the person's input. Absent where
  // nothing asks for one (the daemon's tab engine): a loaded tab is then shown without reloading.
  reloadForAgent?(tabId: string): boolean;
}

// A page's `window.open` child, adopted as a tab of its opener's session in its opener's partition (window-open.ts).
export interface AdoptRequest {
  url: string; // the child's first URL as the page gave it: http(s), or about:blank
  select: boolean;
  webContents: WebContents; // Chromium's child webContents (the `createWindow` options' own)
}

export interface OpenRequest {
  appSessionId: AppSessionId;
  url: string | null;
  select: boolean;
  reuse?: 'url';
  requestId?: string;
  reload?: true; // U12a: show_pane's open; the session's tab already at the URL is loaded again unless the person uses it
  partition?: string; // a tab opened from a page (its context menu) opens in that page's partition, not the setting's
  opener?: TabEntry; // a tab a page opened itself (a modifier-clicked link): that page's, never suspended for it
  machine?: MachineRef; // RW9 F5: whose `localhost` the tab means: a tab out of another's page is given that tab's
  load?: LoadURLOptions; // E11: such a tab's first load, with the link's referrer and post body (window-open.ts)
  // cua #90: an extension's options page (extensions/pages.ts): `url` is its `chrome-extension://` page, which only this
  // path loads in a tab, and the tab is titled and marked as `internal` says
  internal?: NonNullable<BrowserTab['internal']>;
}

const normalised = (url: string) => {
  const checked = validateBrowserUrl(url);
  return checked.ok ? checked.url : url;
};

export class TabStore {
  private readonly entries = new Map<string, TabEntry>();
  private readonly selected = new Map<AppSessionId, string | null>();
  private readonly requests = new Map<string, { tabId: string; at: number; page?: BrowserOpenPage }>(); // U12a: page
  private readonly dirtySessions = new Set<AppSessionId>();
  private emitScheduled = false;
  private fileBroken: boolean;
  private readonly created = new Set<(entry: TabEntry) => void>();
  private readonly destroying = new Set<(entry: TabEntry) => void>();
  private readonly suspending = new Set<TabEntry>(); // M8: tabs whose offsets are being read before they go
  private readonly navigations = new WeakMap<TabEntry, number>(); // M8: each tab's navigation commands so far
  private readonly updated = new Set<(entry: TabEntry) => void>();
  private readonly now: () => number;
  private readonly schedule: (fn: () => void) => void;

  constructor(private readonly deps: TabStoreDeps) {
    this.now = deps.now ?? Date.now;
    this.schedule = deps.schedule ?? ((fn) => void setTimeout(fn, 0));
    this.fileBroken = deps.fileBroken ?? false;
    for (const persisted of deps.restored?.tabs ?? []) this.entries.set(persisted.tabId, this.blankEntry(this.restoredTab(persisted)));
    for (const [appSessionId, tabId] of Object.entries(deps.restored?.selected ?? {})) {
      const owned = tabId !== null && this.entries.get(tabId)?.tab.appSessionId === appSessionId;
      this.selected.set(appSessionId as AppSessionId, owned ? tabId : null);
    }
  }

  // ---- hooks ----------------------------------------------------------------------------------------------------------

  onViewCreated(listener: (entry: TabEntry) => void): () => void {
    return this.hook(this.created, listener);
  }

  onViewDestroying(listener: (entry: TabEntry) => void): () => void {
    return this.hook(this.destroying, listener);
  }

  onUpdated(listener: (entry: TabEntry) => void): () => void {
    return this.hook(this.updated, listener);
  }

  // ---- reads ----------------------------------------------------------------------------------------------------------

  entry(tabId: string): TabEntry | undefined {
    return this.entries.get(tabId);
  }

  require(tabId: string): TabEntry {
    const entry = this.entries.get(tabId);
    if (!entry) throw new UnknownTabError(tabId);
    return entry;
  }

  all(): TabEntry[] {
    return [...this.entries.values()];
  }

  // The tab whose view holds this webContents.
  entryOf(webContents: WebContents): TabEntry | undefined {
    for (const entry of this.entries.values()) if (entry.view?.webContents === webContents) return entry;
    return undefined;
  }

  // The least recently shown loaded tab that may be unloaded: unplaced, not loading, not downloading, lease-free
  // (E13), and idle or human-owned past takeover grace (cua #103). Suspension preserves visible human ownership.
  // Never one of `spared` (the tab being loaded or its opener). The count and memory caps share this rule.
  capVictim(...spared: TabEntry[]): TabEntry | undefined {
    const now = this.now();
    const eligible = this.all().filter((entry) => !spared.includes(entry) && this.unloadable(entry, now));
    eligible.sort((a, b) => a.tab.lastShownAt.localeCompare(b.tab.lastShownAt) || a.tab.createdAt.localeCompare(b.tab.createdAt));
    return eligible[0];
  }

  // perf-under-load M8: the loaded tabs the cap's rule would let go that have been in no pane for `periodMs` and are none
  // of what M8 spares besides: an internal tab, a page with no address to load it again from (an about:blank popup its
  // opener wrote into, an empty address: suspended, its document would be gone for good), a page playing sound, a page
  // the person typed into since it committed.
  unseen(periodMs: number): TabEntry[] {
    const now = this.now();
    return this.all().filter((entry) => this.isUnseen(entry, periodMs, now));
  }

  // M8: suspends the tab if it is still unseen once its scroll offsets are read (page-state.ts), marking it with its
  // history and those offsets for its return. False when it was not, or no longer is, unseen (shown or typed into
  // meanwhile, gone), or is already being read. No notice: it shows as suspended tabs do.
  async suspendUnseen(tabId: string, periodMs: number): Promise<boolean> {
    const entry = this.require(tabId);
    const view = entry.view;
    if (!view || this.suspending.has(entry) || !this.isUnseen(entry, periodMs, this.now())) return false;
    this.suspending.add(entry);
    let scroll: ScrollOffsets | null;
    try {
      scroll = await readScroll(view.webContents);
    } finally {
      this.suspending.delete(entry);
    }
    if (this.entries.get(tabId) !== entry || entry.view !== view || view.webContents.isDestroyed() || !this.isUnseen(entry, periodMs, this.now())) return false;
    const history = this.historyOf(entry);
    this.suspend(tabId);
    entry.unseen = { history, scroll };
    return true;
  }

  // M8: a pane claimed a tab the unseen suspension let go: it loads its address again (the cap applies as for any load).
  // False for a tab with a view, one the unseen rule did not suspend (the cap's, a restored one), which waits for Load as
  // today, and one with no address.
  resume(tabId: string): boolean {
    const entry = this.require(tabId);
    if (entry.view || !entry.unseen || entry.tab.url === '') return false;
    return this.load(tabId, entry.tab.url);
  }

  // The cap's rule (both caps' and M8's): loaded, unplaced, not loading, not downloading, no form waiting, idle or human-owned past takeover
  // grace, lease-free.
  private unloadable(entry: TabEntry, now: number): boolean {
    return (
      entry.view !== null &&
      entry.tab.placedIn === null &&
      !entry.tab.loading &&
      entry.tab.download?.state !== 'progressing' &&
      entry.refusedForm === null &&
      (entry.tab.control === 'idle' || (entry.tab.control === 'human' && !personHolds(entry, now))) &&
      this.deps.driven?.(entry.tab.tabId) !== true
    );
  }

  private isUnseen(entry: TabEntry, periodMs: number, now: number): boolean {
    return (
      this.unloadable(entry, now) &&
      now - entry.hiddenAt >= periodMs &&
      entry.tab.internal === null &&
      reloadable(entry.tab.url) &&
      !entry.typed &&
      !entry.view!.webContents.isCurrentlyAudible()
    );
  }

  // Whether one more tab could be loaded now: under the cap, or with an eligible tab other than `spared` to suspend for it.
  hasRoomForView(spared?: TabEntry): boolean {
    return this.loadedCount() < BROWSER_LOADED_TABS_MAX || this.capVictim(...(spared ? [spared] : [])) !== undefined;
  }

  loadedCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.view) count++;
    return count;
  }

  // `browser.tabs.list`: every tab, or one session's, with the selected tab of each session listed.
  list(appSessionId?: AppSessionId): { tabs: BrowserTab[]; selected: Record<AppSessionId, string | null> } {
    if (appSessionId !== undefined) this.announceBrokenFile(appSessionId);
    const tabs = this.all()
      .map((entry) => entry.tab)
      .filter((tab) => appSessionId === undefined || tab.appSessionId === appSessionId);
    const sessions = appSessionId !== undefined ? [appSessionId] : [...new Set([...this.selected.keys(), ...tabs.map((tab) => tab.appSessionId)])];
    const selected: Record<AppSessionId, string | null> = {};
    for (const id of sessions) if (this.selected.has(id) || tabs.some((tab) => tab.appSessionId === id)) selected[id] = this.selected.get(id) ?? null;
    return { tabs, selected };
  }

  // What tabs.json keeps (Design §2). cua #90: never an internal tab (an extension's options page), which no launch
  // restores; a session whose selected tab is one keeps the tab its closing would select (the next, else the previous).
  snapshot(): TabsFile {
    const kept = this.all().filter(({ tab }) => tab.internal === null);
    const tabs = kept.map(({ tab }): PersistedTab => ({
      tabId: tab.tabId,
      appSessionId: tab.appSessionId,
      partition: tab.partition,
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      zoom: tab.zoom,
      createdAt: tab.createdAt,
      lastShownAt: tab.lastShownAt,
      ...(tab.machine !== undefined && { machine: tab.machine }),
    }));
    const selected = [...this.selected].map(([appSessionId, tabId]) => [appSessionId, tabId === null ? null : this.keptSelection(appSessionId, tabId)]);
    return { version: 1, tabs, selected: Object.fromEntries(selected) };
  }

  // cua #90: the session's selection as tabs.json keeps it: the tab itself unless it is internal, else its nearest
  // ordinary neighbour (the next, else the previous), as a close of it would select.
  private keptSelection(appSessionId: AppSessionId, tabId: string): string | null {
    const siblings = this.all().filter(({ tab }) => tab.appSessionId === appSessionId);
    const at = siblings.findIndex(({ tab }) => tab.tabId === tabId);
    if (at === -1 || siblings[at]!.tab.internal === null) return tabId;
    const ordinary = ({ tab }: TabEntry) => tab.internal === null;
    return (siblings.slice(at + 1).find(ordinary) ?? siblings.slice(0, at).reverse().find(ordinary))?.tab.tabId ?? null;
  }

  // ---- commands -------------------------------------------------------------------------------------------------------

  // `browser.tabs.open` (Design §2; Decision Log 7). U12a (Interfaces §B): with `reload`, the session's tab at the address
  // is loaded again unless the person uses it (`personUses`), decided and commanded here in one call, and `page` says
  // which; the outcome is remembered with the request id, so a second window's call reloads nothing more.
  open(request: OpenRequest): { tab: BrowserTab; reused: boolean; page?: BrowserOpenPage } {
    const { appSessionId, select, reuse, requestId, reload } = request;
    this.announceBrokenFile(appSessionId);
    const at = this.now();
    for (const [id, seen] of this.requests) if (at - seen.at > REQUEST_ID_MS) this.requests.delete(id);
    const earlier = requestId === undefined ? undefined : this.requests.get(requestId);
    if (earlier && this.entries.has(earlier.tabId)) return { tab: this.require(earlier.tabId).tab, reused: true, ...(earlier.page !== undefined && { page: earlier.page }) };

    const url = request.url === null ? null : normalised(request.url);
    const machine = request.machine ?? this.deps.machineOf?.(appSessionId);
    // RW9 F5: the same loopback address of two machines is two pages
    const samePage = (tab: BrowserTab) => tab.url !== '' && normalised(tab.url) === url && (tab.machine === machine || !isLoopbackLink(tab.url));
    const same = url !== null && reuse === 'url' ? this.all().find(({ tab }) => tab.appSessionId === appSessionId && samePage(tab)) : undefined;
    if (same) {
      if (select) this.setSelected(appSessionId, same.tab.tabId);
      let page: BrowserOpenPage | undefined;
      if (!same.view) {
        this.loadInto(same, url!, request.opener, request.load);
        if (reload) page = 'reloaded'; // a suspended tab is loaded as today
      } else if (reload) {
        page = personUses(same, at) || !this.deps.reloadForAgent ? 'kept' : 'reloaded';
        if (page === 'reloaded') this.deps.reloadForAgent!(same.tab.tabId); // `reloaded`: commanded; the answer does not wait for the load
      }
      this.remember(requestId, same.tab.tabId, at, page);
      return { tab: same.tab, reused: true, ...(page !== undefined && { page }) };
    }

    const tabId = this.mintTabId();
    const entry = this.blankEntry({ ...this.newTab(tabId, appSessionId, request.partition ?? this.deps.resolvePartition(appSessionId, tabId)), ...(machine !== undefined && { machine }) });
    if (request.internal) entry.tab = { ...entry.tab, internal: request.internal, title: request.internal.title }; // cua #90
    entry.openerTabId = request.opener?.tab.tabId ?? null;
    this.entries.set(tabId, entry);
    this.changed(entry);
    if (select || !this.selected.get(appSessionId)) this.setSelected(appSessionId, tabId);
    if (url !== null) this.loadInto(entry, url, request.opener, request.load);
    const page: BrowserOpenPage | undefined = reload ? 'opened' : undefined; // U12a
    this.remember(requestId, tabId, at, page);
    return { tab: entry.tab, reused: false, ...(page !== undefined && { page }) };
  }

  // A page's `window.open` child (Design §14; Decision Log 24): a new tab of the opener's session and partition whose
  // view adopts Chromium's child webContents, so `window.opener` works. The cap applies as for any load, never at the
  // opener's expense (the gate asked `hasRoomForView(opener)` first; should the room have gone meanwhile, the child is
  // adopted over the cap rather than refused, since Chromium has already created it). Its listeners are wired before
  // this returns, ahead of the child's first navigation, which Chromium starts itself. An `about:blank` child counts as committed (see `TabEntry.committed`).
  // When the view cannot be made or wired, the tab is marked failed with no view and the child is left open for the
  // caller to close once Electron has it back (closing it inside `createWindow` would pull it from under Electron).
  adoptChild(opener: TabEntry, { url, select, webContents }: AdoptRequest): TabEntry {
    const { appSessionId, partition, machine } = opener.tab;
    const blank = url === 'about:blank';
    const tabId = this.mintTabId();
    const entry = this.blankEntry({ ...this.newTab(tabId, appSessionId, partition), url: blank ? '' : url, loading: !blank, ...(machine !== undefined && { machine }) });
    entry.openerTabId = opener.tab.tabId;
    entry.storage = opener.storage; // Chromium made the child in its opener's session
    this.entries.set(tabId, entry);
    this.changed(entry);
    if (select || !this.selected.get(appSessionId)) this.setSelected(appSessionId, tabId);
    this.makeRoom(entry, opener); // no room: adopted over the cap all the same
    this.createViewFor(entry, webContents, blank);
    return entry;
  }

  // `browser.tabs.close`: the view destroyed, the entry dropped, and the session's selection moved to the neighbour (the
  // next tab, else the previous) when it was this tab; RW9 F5: a new tab whose form was not sent
  // gives it back to the page the form is in.
  close(tabId: string): void {
    const entry = this.require(tabId);
    this.drop(entry, { close: true, selectNext: entry.tab.failed?.unsent !== undefined && !entry.tab.canGoBack ? entry.openerTabId : null });
  }

  // The tab's page closed itself (`window.close()`, as an OAuth popup does once it has posted back): Chromium destroyed
  // its webContents, so the tab goes by the close path with nothing asked of the destroyed contents, and the selection
  // returns to the page that opened it while that is still open, as in Chrome (else the neighbour).
  pageClosed(tabId: string): void {
    const entry = this.require(tabId);
    this.drop(entry, { close: false, selectNext: entry.openerTabId });
  }

  // `browser.tabs.select`: the tab must be the session's.
  select(appSessionId: AppSessionId, tabId: string): void {
    const entry = this.require(tabId);
    if (entry.tab.appSessionId !== appSessionId) throw new UnknownTabError(tabId);
    this.setSelected(appSessionId, tabId);
  }

  // A session whose record was deleted: its tabs closed, its selection forgotten.
  removeSession(appSessionId: AppSessionId): void {
    for (const entry of this.all()) {
      if (entry.tab.appSessionId !== appSessionId) continue;
      this.destroyView(entry);
      this.entries.delete(entry.tab.tabId);
    }
    this.selected.delete(appSessionId);
    this.markSession(appSessionId);
  }

  // RW9 F5: one session's tabs as another's (a chat that has started on another machine): the same pages in the same views,
  // nothing loaded, after whatever the other has; what was selected stays so unless the other had a selection.
  handOver(from: AppSessionId, to: AppSessionId): void {
    const moving = this.all().filter(({ tab }) => tab.appSessionId === from);
    const selected = this.selected.get(from);
    this.selected.delete(from);
    this.markSession(from);
    for (const entry of moving) {
      // Earlier tabs can still mean this Mac by omission. Make that explicit before changing their session.
      const machine = entry.tab.machine ?? this.deps.machineOf?.(from);
      entry.tab = { ...entry.tab, appSessionId: to, ...(machine !== undefined && { machine }) };
      this.changed(entry);
    }
    if (selected != null && this.selected.get(to) == null) this.setSelected(to, selected);
  }

  // Loads a URL (already validated) into the tab: the view created first when there is none (the cap applies), then
  // the navigation commanded and `loadURL` voided, since tab state comes from the view's events alone (Decision Log 23).
  // False when the tab could not be loaded: left suspended by the cap, or its view could not be created.
  load(tabId: string, url: string, load?: LoadURLOptions): boolean {
    const entry = this.require(tabId);
    return this.loadInto(entry, url, undefined, load);
  }

  // cua #90: what a cap does to its victim: an ordinary tab is suspended; an internal tab, which has no page to come back
  // to, is closed (no empty-state tab is left behind).
  evict(tabId: string): 'suspended' | 'closed' {
    if (this.require(tabId).tab.internal === null) {
      this.suspend(tabId);
      return 'suspended';
    }
    this.close(tabId);
    return 'closed';
  }

  // Unloads the tab: its view closed, {url, title, favicon, zoom} kept, the page's transient state dropped.
  suspend(tabId: string): void {
    const entry = this.require(tabId);
    entry.crossing = null;
    this.destroyView(entry);
    this.update(tabId, {
      suspended: true,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      loadError: null,
      crashed: null,
      unresponsive: false,
      blockedPopups: 0,
      find: null,
      denied: [],
      memoryKiB: null,
    });
  }

  // Who drives the page (Design §11): stamped and told at once through `browser.control.changed` (E4c's waits read it),
  // and in the next tab list. E4a moves it only to `idle` (`browser.control.handBack`, from any state); E4c supplies
  // every other transition through here.
  setControl(tabId: string, control: BrowserControl): void {
    const controlSince = new Date(this.now()).toISOString();
    this.patch(this.require(tabId), { control, controlSince });
    this.deps.emit('browser.control.changed', { tabId, control, controlSince });
  }

  // U12a (Interfaces §D): the tab's device size (null: Responsive), the same in every pane that shows it, told in the next
  // tab list; never persisted (`snapshot` writes its own fields) and kept while the tab is suspended. False, with nothing
  // set, for an extension's options tab, whose page has no device size.
  setViewport(tabId: string, viewport: BrowserViewport | null): boolean {
    const entry = this.require(tabId);
    if (entry.tab.internal !== null) return false;
    this.patch(entry, { viewport });
    return true;
  }

  // The one way a tab changes (Design §2).
  update(tabId: string, patch: TabPatch): BrowserTab {
    return this.patch(this.require(tabId), patch);
  }

  // ---- pages of another machine (RW9 F5) -------------------------------------------------------------------------------

  // The same ref may name a different machine now. A URL can carry a private path or a sign-in
  // code just as page state can carry the person's words. Neither goes to the new enrollment.
  retire(partition: string, machine: MachineRef): void {
    for (const entry of this.all()) {
      const { tab, view } = entry;
      entry.typedIn = entry.typedIn.filter((past) => past.storage !== partition);
      if (entry.storage === partition || (tab.machine === machine && isLoopbackLink(tab.url))) {
        entry.unseen = null;
        this.suspend(tab.tabId);
        this.update(tab.tabId, { url: '', title: '', favicon: null, failed: null, suspended: false });
      } else if (tab.machine === machine) {
        // Back from a site, including after an unseen suspension, must not replay a machine address.
        entry.crossing = null;
        if (entry.unseen?.history?.entries.some(({ url }) => isLoopbackLink(url))) entry.unseen = null;
        if (view && !view.webContents.isDestroyed() && view.webContents.navigationHistory.getAllEntries().some(({ url }) => isLoopbackLink(url))) {
          view.webContents.navigationHistory.clear();
          this.update(tab.tabId, { canGoBack: false, canGoForward: false });
        }
      }
    }
  }

  // The tab's page goes to `url`, which belongs in another partition than its view: a new view there, the tab's history
  // behind it. A form's post (`load`) keeps its body and loses that history: Electron restores no body.
  cross(tabId: string, url: string, load?: LoadURLOptions): boolean {
    const entry = this.require(tabId);
    const from = this.historyOf(entry);
    if (!this.renewView(entry, this.storageOf(entry, url), from)) return false;
    if (from === null || load !== undefined) return this.navigateView(entry, url, load);
    const behind = from.entries.slice(0, from.index + (from.entries[from.index]!.url === url ? 0 : 1)).filter((entry) => entry.url !== 'about:blank');
    entry.typedIn = entry.typedIn.filter(({ url: past }) => behind.some((one) => one.url === past)); // the new page is a visit of its own, though its address was in the history once
    return this.showHistory(entry, { ...from, entries: [...behind, { url, title: '' }], index: behind.length });
  }

  // Back, Forward or a page's own history move to an entry that belongs in another partition than the view.
  travel(tabId: string, index: number): boolean {
    const entry = this.require(tabId);
    const from = this.historyOf(entry);
    const target = from?.entries[index];
    if (from === null || target === undefined || !this.renewView(entry, this.storageOf(entry, target.url), from)) return false;
    return this.showHistory(entry, { ...from, index });
  }

  storageOf(entry: TabEntry, url: string): string {
    return this.deps.storageFor?.(entry, url) ?? entry.tab.partition;
  }

  private historyOf({ view, storage }: TabEntry): StoredHistory | null {
    const history = view && !view.webContents.isDestroyed() ? readHistory(view.webContents) : null;
    return history && { ...history, storage };
  }

  // The history as it goes into the entry's new view. A page's state holds what was typed in it, and Chromium gives it to
  // whatever the address loads when it goes back there by itself, whoever's `localhost` the tab means by then: so a view
  // never holds one of another storage than its own. Those are kept here, and put back in a view of theirs.
  private fitting(entry: TabEntry, history: StoredHistory): StoredHistory {
    const { storage } = entry;
    if (history.storage === storage) return history;
    const at = (url: string) => history.entries.filter((past) => past.url === url).length;
    entry.typedIn = [
      ...entry.typedIn.filter((kept) => kept.storage !== history.storage && at(kept.url) > 0),
      ...history.entries.flatMap(({ url, pageState }) => (pageState === undefined ? [] : [{ storage: history.storage, url, pageState }])),
    ];
    const typed = (url: string) => {
      const kept = this.storageOf(entry, url) === storage ? entry.typedIn.filter((one) => one.storage === storage && one.url === url) : [];
      return kept.length === 1 && at(url) === 1 ? { pageState: kept[0]!.pageState } : {}; // of an address there twice, which one's isn't known
    };
    return { entries: history.entries.map(({ url, title }) => ({ url, title, ...typed(url) })), index: history.index, storage };
  }

  // A new view in `storage` in the old one's place, with its placement and, when the page had it, the keyboard. A page that
  // could speak to the one that opened it no longer can, and the tab says so.
  private renewView(entry: TabEntry, storage: string, from: StoredHistory | null): boolean {
    const { view } = entry;
    const live = view !== null && !view.webContents.isDestroyed();
    const focused = live && view.webContents.isFocused?.() === true;
    const opener = live && Boolean(view.webContents.opener);
    entry.crossing = { from };
    this.destroyView(entry);
    this.update(entry.tab.tabId, { find: null, unresponsive: false, memoryKiB: null });
    entry.storage = storage;
    const made = this.createViewFor(entry);
    if (!made) entry.crossing = null;
    else if (focused) entry.view!.webContents.focus();
    if (opener) this.deps.emit('browser.notice', { appSessionId: entry.tab.appSessionId, tabId: entry.tab.tabId, kind: 'openerLost' });
    return made;
  }

  private showHistory(entry: TabEntry, history: StoredHistory): boolean {
    const { url } = history.entries[history.index]!;
    this.beginNavigation(entry.tab.tabId, { url });
    try {
      restoreHistory(entry.view!.webContents, this.fitting(entry, history)).catch(() => {}); // a failure arrives as did-fail-load
      return true;
    } catch (error) {
      console.warn('[browser] a tab’s history could not be carried over; loading its address:', error instanceof Error ? error.message : error);
      return this.navigateView(entry, url);
    }
  }

  // ---- the load-error lifecycle (Design §5, Decision Log 23) -----------------------------------------------------------

  // Any navigation command (an address, Back, Forward, Reload, E4c's navigate): the error and crash pages give way at
  // once, and the view stays hidden until the new document commits when what it shows now is not the tab's own. What
  // the command cleared is kept until its navigation lands (`loadStopped`); a second command keeps the first's.
  beginNavigation(tabId: string, patch: TabPatch = {}): void {
    const entry = this.require(tabId);
    this.commanded(entry); // M8: a restore's fallback yields to a later command
    const { url, loadError, crashed } = entry.tab;
    entry.pending ??= { url, loadError, crashed };
    this.update(tabId, { ...patch, loading: true, loadError: null, crashed: null, failed: null });
  }

  // M8: the person stopped the tab's load (navigation.ts's Stop, Esc), which starts no navigation: a restore it cut short
  // is cancelled, not failed, so its fallback loads nothing, and a fallback's pending offsets are not applied.
  loadStopRequested(tabId: string): void {
    this.commanded(this.require(tabId));
  }

  // A main-frame `did-navigate`: a committed, non-error document.
  navigationCommitted(tabId: string, { url, canGoBack, canGoForward }: { url: string; canGoBack: boolean; canGoForward: boolean }): void {
    const entry = this.require(tabId);
    entry.committed = true;
    entry.committedUrl = url;
    entry.pending = null;
    entry.crossing = null;
    entry.typed = false; // M8: a new document holds nothing the person typed
    this.update(tabId, { url, canGoBack, canGoForward, loadError: null, crashed: null, denied: [], blockedPopups: 0 });
  }

  // A main-frame `did-navigate-in-page` (a fragment, `history.pushState`, Back or Forward within the document): the same
  // document at another URL. `loading` is read from the view: a same-document move may come with no loading events.
  navigatedInPage(tabId: string, { url, canGoBack, canGoForward, loading }: { url: string; canGoBack: boolean; canGoForward: boolean; loading: boolean }): void {
    const entry = this.require(tabId);
    entry.committedUrl = url;
    entry.pending = null;
    this.update(tabId, { url, canGoBack, canGoForward, loading });
  }

  // `did-stop-loading`. A navigation that ended with neither a commit nor a failure (Stop, Esc, a URL that became a
  // download, an abort) returns the tab to what it showed: the committed page's URL, else the error or crash page the
  // command cleared, with the URL it had.
  loadStopped(tabId: string, { canGoBack, canGoForward }: { canGoBack: boolean; canGoForward: boolean }): void {
    const entry = this.require(tabId);
    const { pending, crossing } = entry;
    entry.pending = null;
    entry.crossing = null;
    if (crossing?.from && !entry.committed && entry.tab.loadError === null) {
      // RW9 F5: nothing came of it (a Stop, a download), and the page it left is gone with its view: that one again
      const { from } = crossing;
      if (this.renewView(entry, this.storageOf(entry, from.entries[from.index]!.url), null)) return void this.showHistory(entry, from);
    }
    const restored: TabPatch = !pending ? {} : entry.committed && entry.committedUrl !== null ? { url: entry.committedUrl } : { ...pending };
    this.update(tabId, { loading: false, canGoBack, canGoForward, ...restored });
  }

  // A main-frame `did-fail-load`: the failed URL stays in the address field and the view is hidden; -3 is never an error.
  // The error page replaces the document as a commit does, so that document's denied permissions go with it.
  loadFailed(tabId: string, failure: { url: string; code: number; description: string; canGoBack: boolean; canGoForward: boolean }): void {
    const kind = classifyLoadError(failure.code, failure.description);
    if (kind === null) return;
    const entry = this.require(tabId);
    entry.committed = false;
    entry.pending = null;
    entry.crossing = null;
    const { url, code, description, canGoBack, canGoForward } = failure;
    this.update(tabId, { url, canGoBack, canGoForward, loading: false, loadError: { url, host: hostOf(url), kind, code, description }, denied: [] });
  }

  // `render-process-gone`: the crash page until the next committed navigation. The debugger's attachment ends with the
  // renderer (Design §15); whoever needs it next attaches again.
  rendererGone(tabId: string, reason: string): void {
    const entry = this.require(tabId);
    entry.committed = false;
    entry.crossing = null;
    entry.pending = null; // the crash page stands; a stop that follows restores nothing over it
    entry.debugger?.end();
    this.update(tabId, { crashed: { reason }, loading: false, unresponsive: false });
  }

  // ---- internals ------------------------------------------------------------------------------------------------------

  // The entry gone; when it was selected, the session selects `selectNext` if that is still one of its tabs, else the
  // neighbour (the next tab, else the previous).
  private drop(entry: TabEntry, { close, selectNext }: { close: boolean; selectNext: string | null }): void {
    const { appSessionId, tabId } = entry.tab;
    const siblings = this.all().filter(({ tab }) => tab.appSessionId === appSessionId);
    const index = siblings.indexOf(entry);
    this.destroyView(entry, { close });
    this.entries.delete(tabId);
    if (this.selected.get(appSessionId) === tabId) {
      const preferred = siblings.find((sibling) => sibling !== entry && sibling.tab.tabId === selectNext);
      const next = preferred ?? siblings[index + 1] ?? siblings[index - 1] ?? null;
      this.selected.set(appSessionId, next?.tab.tabId ?? null);
    }
    this.markSession(appSessionId);
  }

  // M8: a tab suspended unseen and loaded again at its own address with no load options (its return, Load) takes its kept
  // history when that history is at the address. A load of any other address makes the history stale, whether or not the
  // cap admits it: should it not, the tab stays suspended unseen at the new address, which its next return loads.
  private loadInto(entry: TabEntry, url: string, opener?: TabEntry, load?: LoadURLOptions): boolean {
    const unseen = entry.view ? null : entry.unseen;
    const back = unseen !== null && load === undefined && url === entry.tab.url ? unseen : null;
    if (unseen && !back) entry.unseen = { history: null, scroll: null };
    if (entry.view && this.storageOf(entry, url) !== entry.storage) return this.cross(entry.tab.tabId, url, load); // RW9 F5
    if (!this.ensureView(entry, url, opener)) return false; // E11: a tab suspended for room loads later without `load`
    entry.unseen = null;
    const history = back?.history;
    if (back && history && history.entries[history.index]!.url === url) {
      const fits = this.fitting(entry, history);
      return this.restoreView(entry, fits, fits === history ? back.scroll : null);
    }
    return this.navigateView(entry, url, load);
  }

  // M8: the kept history restored into the new view, which loads the active entry with its page state (its scroll, its
  // form contents), and the offsets read before the suspension applied once if the page came back at the top. Where Electron refuses the entries, or the restore's load fails while it is still the tab's latest
  // navigation command and nothing has committed since, the address loads plainly and the offsets read before the
  // suspension are applied once it has. True when the restore or that load was commanded.
  private restoreView(entry: TabEntry, history: PageHistory, scroll: ScrollOffsets | null): boolean {
    const view = entry.view!;
    const wc = view.webContents;
    const url = history.entries[history.index]!.url;
    this.beginNavigation(entry.tab.tabId, { url });
    const restoring = this.navigations.get(entry);
    const current = (attempt: number | undefined) => this.entries.get(entry.tab.tabId) === entry && entry.view === view && !wc.isDestroyed() && this.navigations.get(entry) === attempt;
    const fallback = (error: unknown): boolean => {
      if (!current(restoring) || entry.committed || aborted(error)) return false; // superseded, landed, or cancelled
      console.warn('[browser] a suspended page’s history could not be restored; loading its address:', error instanceof Error ? error.message : error);
      if (!this.navigateView(entry, url)) return false;
      const attempt = this.navigations.get(entry);
      if (scroll) scrollAfterLoad(wc, url, scroll, () => current(attempt)); // this load's alone: a later command drops them
      return true;
    };
    // A restore that lands with the page at the top though offsets were read (a page restoring its own scroll by hand,
    // which a fresh view gives it nothing to restore from) is scrolled to them once, while it is still this command's
    const landed = () => {
      if (scroll !== null && (scroll.x !== 0 || scroll.y !== 0)) scrollIfAtTop(wc, url, scroll, () => current(restoring));
    };
    try {
      restoreHistory(wc, history).then(landed, (error: unknown) => void fallback(error));
      return true;
    } catch (error) {
      return fallback(error);
    }
  }

  private commanded(entry: TabEntry): void {
    this.navigations.set(entry, (this.navigations.get(entry) ?? 0) + 1);
  }

  private navigateView(entry: TabEntry, url: string, load?: LoadURLOptions): boolean {
    const view = entry.view!;
    this.beginNavigation(entry.tab.tabId, { url });
    try {
      // a failure arrives as did-fail-load; the promise says nothing more
      (load === undefined ? view.webContents.loadURL(url) : view.webContents.loadURL(url, load)).catch(() => {});
    } catch (error) {
      this.failView(entry, error);
      return false;
    }
    return true;
  }

  private ensureView(entry: TabEntry, url: string, opener?: TabEntry): boolean {
    if (entry.view) return true;
    if (!this.makeRoom(entry, opener)) {
      if (entry.tab.internal) {
        // cua #90: an internal tab is never left suspended (it would be an empty-state tab on an extension's URL): it is
        // not kept, and its session is told without it (ExtensionPages checks the room first, so this is the backstop)
        this.drop(entry, { close: true, selectNext: null });
        this.deps.emit('browser.notice', { appSessionId: entry.tab.appSessionId, tabId: null, kind: 'tabsCap', count: BROWSER_LOADED_TABS_MAX });
        return false;
      }
      this.update(entry.tab.tabId, { suspended: true, url, loading: false });
      this.capNotice(entry);
      return false;
    }
    entry.storage = this.storageOf(entry, url);
    return this.createViewFor(entry);
  }

  // Room for one more loaded tab: true under the cap, or once the least recently shown eligible tab (never the page that
  // opened it) is suspended for it; false when no tab is eligible. cua #90: an internal
  // victim is closed instead, and its own session told without the tab that is gone (as the memory cap tells it).
  private makeRoom(entry: TabEntry, opener?: TabEntry): boolean {
    if (this.loadedCount() < BROWSER_LOADED_TABS_MAX) return true;
    const victim = this.capVictim(entry, ...(opener ? [opener] : []));
    if (!victim) return false;
    const { appSessionId, tabId } = victim.tab;
    if (this.evict(tabId) === 'closed') this.deps.emit('browser.notice', { appSessionId, tabId: null, kind: 'tabsCap', count: BROWSER_LOADED_TABS_MAX });
    return true;
  }

  // The view made (or Chromium's child adopted) and its listeners wired; false, with the tab failed and no view, when
  // either throws. An adopted child is never closed here (adoptChild).
  private createViewFor(entry: TabEntry, adopted?: WebContents, committed = false): boolean {
    try {
      entry.view = this.deps.createView(entry.tab, adopted, entry.storage);
    } catch (error) {
      this.failView(entry, error);
      return false;
    }
    entry.debugger = new TabDebugger(entry.view.webContents); // attaches only when someone first asks
    entry.committed = committed;
    entry.hiddenAt = this.now(); // M8: a new view is in no pane until one claims it
    this.update(entry.tab.tabId, { suspended: false, failed: null });
    try {
      for (const listener of [...this.created]) listener(entry);
    } catch (error) {
      console.error('[browser] a new view could not be wired:', error);
      this.failView(entry, error, { close: !adopted });
      return false;
    }
    return true;
  }

  // Told in the chrome of the session whose open or resume met the cap, on the tab it opened or resumed, when that tab
  // was itself left unloaded (Design §2). The word cut (T462): a tab unloaded to make room for it is told by its greyed
  // chip alone, so a tab that got its room is told nothing; the refusal is, since its Load did nothing.
  private capNotice(opened: TabEntry): void {
    const { appSessionId, tabId } = opened.tab;
    this.deps.emit('browser.notice', { appSessionId, tabId, kind: 'tabsCap', count: BROWSER_LOADED_TABS_MAX });
  }

  private failView(entry: TabEntry, error: unknown, options: { close?: boolean } = {}): void {
    this.destroyView(entry, options);
    this.update(entry.tab.tabId, { failed: { message: error instanceof Error ? error.message : String(error) }, loading: false });
  }

  private destroyView(entry: TabEntry, { close = true }: { close?: boolean } = {}): void {
    const view = entry.view;
    if (!view) return;
    for (const listener of [...this.destroying]) listener(entry);
    entry.debugger?.end();
    entry.view = null;
    entry.debugger = null;
    entry.committed = false;
    entry.committedUrl = null;
    entry.pending = null;
    entry.typed = false; // M8: what was typed went with the page
    if (close && !view.webContents.isDestroyed()) view.webContents.close();
  }

  private setSelected(appSessionId: AppSessionId, tabId: string): void {
    this.selected.set(appSessionId, tabId);
    this.markSession(appSessionId);
  }

  private remember(requestId: string | undefined, tabId: string, at: number, page?: BrowserOpenPage): void {
    if (requestId !== undefined) this.requests.set(requestId, { tabId, at, ...(page !== undefined && { page }) });
  }

  private announceBrokenFile(appSessionId: AppSessionId): void {
    if (!this.fileBroken) return;
    this.fileBroken = false;
    this.deps.emit('browser.notice', { appSessionId, tabId: null, kind: 'tabsFileBroken' });
  }

  private patch(entry: TabEntry, patch: Partial<BrowserTab>): BrowserTab {
    if (patch.placedIn === null && entry.tab.placedIn !== null) entry.hiddenAt = this.now(); // M8: its showing ended
    entry.tab = { ...entry.tab, ...patch };
    this.changed(entry);
    return entry.tab;
  }

  private changed(entry: TabEntry): void {
    this.markSession(entry.tab.appSessionId);
    for (const listener of [...this.updated]) listener(entry);
  }

  private markSession(appSessionId: AppSessionId): void {
    this.dirtySessions.add(appSessionId);
    this.deps.onDirty?.();
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    this.schedule(() => this.emitChanged());
  }

  private emitChanged(): void {
    this.emitScheduled = false;
    const sessions = [...this.dirtySessions];
    this.dirtySessions.clear();
    for (const appSessionId of sessions) {
      const tabs = this.all()
        .filter(({ tab }) => tab.appSessionId === appSessionId)
        .map(({ tab }) => tab);
      this.deps.emit('browser.tabs.changed', { appSessionId, tabs, selected: this.selected.get(appSessionId) ?? null });
    }
  }

  private hook(set: Set<(entry: TabEntry) => void>, listener: (entry: TabEntry) => void): () => void {
    set.add(listener);
    return () => void set.delete(listener);
  }

  private mintTabId(): string {
    for (;;) {
      const tabId = this.deps.newTabId?.() ?? `b_${randomBytes(6).toString('hex')}`;
      if (!this.entries.has(tabId)) return tabId;
    }
  }

  private blankEntry(tab: BrowserTab): TabEntry {
    return {
      tab, view: null, placement: null, host: null, visible: false, committed: false, committedUrl: null, storage: tab.partition, typedIn: [], refusedForm: null, crossing: null, pending: null, debugger: null, input: new TabInputSeam(), openerTabId: null, findOpen: false,
      hiddenAt: this.now(), typed: false, unseen: null, // M8
    };
  }

  private newTab(tabId: string, appSessionId: AppSessionId, partition: string): BrowserTab {
    const at = new Date(this.now()).toISOString();
    return {
      tabId,
      appSessionId,
      partition,
      url: '',
      title: '',
      favicon: null,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      zoom: 1,
      control: 'idle',
      controlSince: at,
      suspended: false,
      loadError: null,
      crashed: null,
      failed: null,
      unresponsive: false,
      blockedPopups: 0,
      find: null,
      denied: [],
      download: null,
      memoryKiB: null,
      placedIn: null,
      covered: false,
      createdAt: at,
      lastShownAt: at,
      agentBadge: null, // E13: an agent's badge is live, never restored
      internal: null, // cua #90: an extension's page is opened by MAWS only, never restored
      viewport: null, // U12a: Responsive; a device size is never restored
    };
  }

  // Every tab restores suspended: no view, idle, nothing in flight (G4).
  private restoredTab(persisted: PersistedTab): BrowserTab {
    return {
      ...this.newTab(persisted.tabId, persisted.appSessionId as AppSessionId, persisted.partition),
      ...persisted,
      appSessionId: persisted.appSessionId as AppSessionId,
      suspended: true,
    };
  }
}


// M8: a load that was aborted (ERR_ABORTED, -3: stopped, or replaced by another navigation) rather than failed; Electron's
// load rejections carry Chromium's error name and code
function aborted(error: unknown): boolean {
  const { code, errno, message } = (error ?? {}) as { code?: unknown; errno?: unknown; message?: unknown };
  return code === 'ERR_ABORTED' || errno === -3 || (typeof message === 'string' && /ERR_ABORTED|\(-3\)/.test(message));
}

// M8 (board 951 panel): whether a page has an address it can be loaded again from; about:blank and its kin hold only what
// was written into them
function reloadable(url: string): boolean {
  return url !== '' && !url.startsWith('about:');
}

import { EventEmitter } from 'node:events';
import type { WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_DIALOG_EXCERPT_MAX_CHARS } from '@shared/browser/dialog';
import { DEFAULT_PARTITION } from '@shared/browser/tab';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { TabStore, type TabEntry } from '../tabs';
import { DIALOG_BOUND_WINDOW_MS, PageDialogs, wrapRunDialog, type RunDialogInfo } from './dialogs';

// The `-run-dialog` wrap (E4c Decision Log 33, 35 and A-42's conditions 1 to 4; Decision Log 44 (a), 60): the guard (one
// listener, Electron's own, or no wrap), the routing table, the agent-held tab's defaults, the never-placed tab's
// `dialogAnswered` held until it is shown, the bound on an adopted pop-up's repeated dialogs, and cua's held route.

const A = 'App-A' as AppSessionId;
type Callback = (accept: boolean, text: string) => void;
const info = (dialogType: string, messageText = 'Hello', defaultPromptText = ''): RunDialogInfo => ({ frame: null, dialogType, messageText, defaultPromptText });

// A view's webContents as Electron 44.4.5 makes it: one `-run-dialog` listener of its own (the native dialog).
class FakeContents extends EventEmitter {
  safeDialogs = true;
  readonly native = vi.fn((_info: unknown, callback: Callback) => this.answerNative(callback));
  answerNative: (callback: Callback) => void = (callback) => callback(false, ''); // the person dismissed it at once
  constructor(listeners = 1) {
    super();
    for (let i = 0; i < listeners; i++) this.on('-run-dialog', this.native);
  }
  readonly loadURL = () => Promise.resolve();
  readonly close = () => {};
  readonly isDestroyed = () => false;
  readonly getLastWebPreferences = () => ({ safeDialogs: this.safeDialogs });
  dialog(type: string, message?: string): ReturnType<typeof vi.fn> {
    const callback = vi.fn<Callback>();
    this.emit('-run-dialog', info(type, message), callback);
    return callback;
  }
}

function harness({ listeners = 1, leased = new Set<string>(), staged = new Set<string>() }: { listeners?: number; leased?: Set<string>; staged?: Set<string> } = {}) {
  vi.useFakeTimers({ now: Date.parse('2026-10-07T09:00:00.000Z') });
  const emitted: { name: EventName; payload: unknown }[] = [];
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>) => void emitted.push({ name, payload });
  const contents: FakeContents[] = [];
  const store = new TabStore({
    emit,
    createView: () => {
      const wc = new FakeContents(listeners);
      contents.push(wc);
      return { webContents: wc } as unknown as WebContentsView;
    },
    resolvePartition: () => DEFAULT_PARTITION,
    schedule: () => {},
    now: Date.now,
  });
  const lines: string[] = [];
  const heldCalls: { tabId: string; type: string; message: string; callback: Callback }[] = [];
  const held = { holds: (tabId: string) => leased.has(tabId), hold: (entry: TabEntry, dialog: RunDialogInfo, callback: Callback) => void heldCalls.push({ tabId: entry.tab.tabId, type: dialog.dialogType, message: dialog.messageText, callback }) };
  const dialogs = new PageDialogs({ store, emit, log: (line) => void lines.push(line), held, staged: (entry) => staged.has(entry.tab.tabId) });
  const open = () => {
    const entry = store.entry(store.open({ appSessionId: A, url: 'https://a.test/', select: true }).tab.tabId)!;
    return { entry, wc: contents.at(-1)! };
  };
  const place = (entry: TabEntry, placed = true) => store.update(entry.tab.tabId, { placedIn: placed ? { paneId: 'p1', surface: 'panel' } : null });
  const notices = () => emitted.filter((e) => e.name === 'browser.notice').map((e) => e.payload);
  return { store, dialogs, open, place, notices, lines, contents, leased, heldCalls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('wrapRunDialog: the guard (A-42 condition 4)', () => {
  it('wraps exactly one listener: the wrapper replaces it and can hand a dialog to it', () => {
    const wc = new FakeContents(1);
    const handled = vi.fn((_dialog: RunDialogInfo, callback: Callback, native: (callback: Callback) => void) => native(callback));
    expect(wrapRunDialog(wc, handled)).toBe(true);
    expect(wc.listenerCount('-run-dialog')).toBe(1);
    const callback = wc.dialog('alert');
    expect(handled).toHaveBeenCalledTimes(1);
    expect(wc.native).toHaveBeenCalledTimes(1);
    expect(wc.native.mock.contexts[0]).toBe(wc); // Electron's listener runs as a method of its webContents
    expect(callback).toHaveBeenCalledWith(false, '');
  });

  it('a view whose webContents does not have exactly one listener is left native, with one log line', () => {
    const h = harness({ listeners: 2 });
    const { entry, wc } = h.open();
    expect(h.lines).toEqual([expect.stringContaining('-run-dialog')]);
    expect(h.lines[0]).toContain(entry.tab.tabId);
    h.store.setControl(entry.tab.tabId, 'agent');
    wc.dialog('alert');
    expect(wc.native).toHaveBeenCalledTimes(2); // both of the unexpected listeners, untouched
  });
});

describe('PageDialogs: an agent-held tab with no lease (A-42 condition 2)', () => {
  it('answers its alert and confirm with the page\'s defaults, never natively, with no notice', () => {
    const h = harness();
    const { entry, wc } = h.open();
    h.store.setControl(entry.tab.tabId, 'agent');
    const alert = wc.dialog('alert', 'Saved.');
    const confirm = wc.dialog('confirm', 'Leave this page?');
    expect(alert).toHaveBeenCalledWith(false, '');
    expect(confirm).toHaveBeenCalledWith(false, '');
    expect(wc.native).not.toHaveBeenCalled();
    expect(h.heldCalls).toEqual([]);
    expect(h.notices()).toEqual([]);
  });
});

describe('PageDialogs: a tab under a cua lease (A-53)', () => {
  it('hands the agent\'s alert and confirm to the held route unanswered, never natively; a prompt stays Electron\'s', () => {
    const h = harness();
    const { entry, wc } = h.open();
    h.leased.add(entry.tab.tabId);
    h.place(entry);
    const alert = wc.dialog('alert', 'Saved.'); // idle, nobody touched it: the agent's deferred page work
    h.store.setControl(entry.tab.tabId, 'agent');
    const confirm = wc.dialog('confirm', 'Leave?');
    expect(alert).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(wc.native).not.toHaveBeenCalled();
    expect(h.heldCalls.map(({ tabId, type, message }) => ({ tabId, type, message }))).toEqual([
      { tabId: entry.tab.tabId, type: 'alert', message: 'Saved.' },
      { tabId: entry.tab.tabId, type: 'confirm', message: 'Leave?' },
    ]);
    h.heldCalls[0]!.callback(false, '');
    expect(alert).toHaveBeenCalledWith(false, ''); // the held route answers with the page's own callback
    wc.dialog('prompt');
    expect(wc.native).toHaveBeenCalledTimes(1);
  });

  it('a leased tab the person holds (human, or touched within 3 s) keeps A-42\'s human rows: the placed tab\'s native box', () => {
    const h = harness();
    const { entry, wc } = h.open();
    h.leased.add(entry.tab.tabId);
    h.place(entry);
    h.store.setControl(entry.tab.tabId, 'human');
    wc.dialog('confirm', 'Leave?');
    expect(wc.native).toHaveBeenCalledTimes(1);
    h.store.setControl(entry.tab.tabId, 'idle');
    entry.input.emit({ kind: 'mouse', source: 'human', at: Date.now() });
    wc.dialog('alert', 'Typed into');
    expect(wc.native).toHaveBeenCalledTimes(2);
    expect(h.heldCalls).toEqual([]);
  });
});

describe('PageDialogs: the person\'s tabs (A-42 conditions 1 and 3; Decision Log 44 (a))', () => {
  it('a never-placed tab\'s dialogs are answered with their defaults and told once, when the tab is next shown', () => {
    const h = harness();
    const { entry, wc } = h.open();
    expect(wc.dialog('alert', 'First')).toHaveBeenCalledWith(false, '');
    expect(wc.dialog('confirm', `Leave? ${'y'.repeat(300)}`)).toHaveBeenCalledWith(false, '');
    expect(wc.native).not.toHaveBeenCalled();
    h.store.update(entry.tab.tabId, { title: 'still hidden' });
    expect(h.notices()).toEqual([]); // nothing while the tab stays unshown
    h.place(entry);
    expect(h.notices()).toEqual([
      { appSessionId: A, tabId: entry.tab.tabId, kind: 'dialogAnswered', dialogType: 'confirm', excerpt: `Leave? ${'y'.repeat(BROWSER_DIALOG_EXCERPT_MAX_CHARS - 7)}`, count: 2 },
    ]);
    h.place(entry, false);
    h.place(entry);
    expect(h.notices()).toHaveLength(1);
  });

  // cua #90: Electron's box would belong to the hidden staging window the view is in for its cover's still
  it('a placed tab whose view is in the staging window for its still is unplaced meanwhile: answered, told once it is out', () => {
    const staged = new Set<string>();
    const h = harness({ staged });
    const { entry, wc } = h.open();
    h.place(entry);
    staged.add(entry.tab.tabId);
    expect(wc.dialog('confirm', 'Leave?')).toHaveBeenCalledWith(false, '');
    expect(wc.native).not.toHaveBeenCalled();
    h.store.update(entry.tab.tabId, { title: 'still staged' });
    expect(h.notices()).toEqual([]);
    staged.delete(entry.tab.tabId);
    h.store.update(entry.tab.tabId, { covered: false });
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: entry.tab.tabId, kind: 'dialogAnswered', dialogType: 'confirm', excerpt: 'Leave?', count: 1 }]);
    wc.dialog('alert');
    expect(wc.native).toHaveBeenCalledTimes(1); // out again: Electron's own
  });

  it("a dialog from a view no longer the tab's is dismissed: it has no pane, and Electron's would be the parentless modal", () => {
    const h = harness();
    const { entry, wc } = h.open();
    h.store.setControl(entry.tab.tabId, 'agent');
    h.store.suspend(entry.tab.tabId);
    expect(wc.dialog('alert')).toHaveBeenCalledWith(false, '');
    expect(wc.dialog('confirm')).toHaveBeenCalledWith(false, '');
    expect(wc.native).not.toHaveBeenCalled();
    expect(h.notices()).toEqual([]);
  });
});

describe('PageDialogs: an adopted pop-up\'s repeated dialogs (Decision Log 60)', () => {
  const adopted = () => {
    const h = harness();
    const { entry, wc } = h.open();
    wc.safeDialogs = false; // what Electron 44.4.5 reports for an adopted window.open child, and reads itself
    h.place(entry);
    return { ...h, entry, wc };
  };

  it('the first two stay native; from the third within the window they are dismissed, told once', () => {
    const h = adopted();
    h.wc.dialog('alert', 'one');
    vi.advanceTimersByTime(1000);
    h.wc.dialog('confirm', 'two');
    expect(h.wc.native).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(h.wc.dialog('alert', 'three')).toHaveBeenCalledWith(false, '');
    expect(h.wc.dialog('confirm', 'four')).toHaveBeenCalledWith(false, '');
    expect(h.wc.native).toHaveBeenCalledTimes(2);
    expect(h.notices()).toEqual([{ appSessionId: A, tabId: h.entry.tab.tabId, kind: 'dialogAnswered', dialogType: 'alert', excerpt: 'three' }]);
  });

  it('the window slides: after 5 s without a dialog they are native again, and the next run is told again', () => {
    const h = adopted();
    for (let i = 0; i < 3; i++) h.wc.dialog('alert', `a${i}`);
    expect(h.wc.native).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(DIALOG_BOUND_WINDOW_MS);
    h.wc.dialog('alert', 'b0');
    h.wc.dialog('alert', 'b1');
    expect(h.wc.native).toHaveBeenCalledTimes(4);
    h.wc.dialog('alert', 'b2');
    expect(h.wc.native).toHaveBeenCalledTimes(4);
    expect(h.notices()).toHaveLength(2);
  });

  it('an ordinary tab (safeDialogs on) is left to Electron\'s own bound', () => {
    const h = harness();
    const { entry, wc } = h.open();
    h.place(entry);
    for (let i = 0; i < 5; i++) wc.dialog('alert');
    expect(wc.native).toHaveBeenCalledTimes(5);
  });
});

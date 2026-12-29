import { EventEmitter } from 'node:events';
import type { MenuItemConstructorOptions } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clientOf } from './ipc/clients';
import type { Settings } from '@shared/ipc/schema';
import { ACTIONS, ACTION_IDS, idsOf, type ActionId } from '@shared/keymap/actions';
import { EXTENDED_TABLE } from '@shared/keymap/sample-rows'; // U6a
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';

interface Contents {
  id: number;
  selectAll(): void;
  focus(): void;
  // P4-B2 K6: the native commands the Edit menu's Undo and Redo run, and the one page's event they send
  undo(): void;
  redo(): void;
  send(channel: string, payload: unknown): void;
  isDestroyed(): boolean;
}
const electron = vi.hoisted(() => ({
  setApplicationMenu: vi.fn(),
  windows: [] as { webContents: Contents; contentView?: { children: { webContents?: Contents }[] } }[],
  focused: null as Contents | null,
  focusedWindow: null as { webContents: Contents } | null, // UX wave U3b, landing 2 (M7): the key window, for a menu click
  handlers: new Map<string, (input: unknown, context: { client: unknown }) => unknown>(), // P4-B2 K6: main's handlers
}));
vi.mock('./windows', () => ({ appWindows: () => electron.windows })); // E2: the app-window registry Select All reads
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: (template: unknown) => ({ template }), setApplicationMenu: electron.setApplicationMenu },
  BrowserWindow: { getAllWindows: () => electron.windows, getFocusedWindow: () => electron.focusedWindow },
  webContents: { getFocusedWebContents: () => electron.focused },
}));
vi.mock('./ipc/router', () => ({ registerMainHandler: (name: string, handler: never) => electron.handlers.set(name, handler) })); // P4-B2 K6

const { emit } = await import('./ipc/events');
const { menuTemplate, registerMenuHandlers, startMenu } = await import('./menu');
const { eventChannel } = await import('@shared/ipc/schema'); // P4-B2 K6
const { PICKED_FROM_MENU } = await import('@shared/keymap/actions'); // UX wave U3b, landing 2 (M7)

type Item = MenuItemConstructorOptions;
const SETTINGS: Settings = SETTINGS_DEFAULTS_V21;
const ALL = new Set<ActionId>(ACTION_IDS);

function items(template: Item[]): Item[] {
  return template.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? items(item.submenu) : [])]);
}
const EDIT_ITEMS = new Set(['edit.selectAll', 'edit.undo', 'edit.redo']); // the Edit menu's own items, not actions (P4-B2 K6: Undo, Redo)
const actionItems = (template: Item[]) => items(template).filter((item) => item.id !== undefined && !EDIT_ITEMS.has(item.id));
const actionOf = (item: Item) => item.id!.split(':')[0] as ActionId;
const byId = (template: Item[], id: string) => items(template).find((item) => item.id === id);
const top = (template: Item[], label: string) => template.find((item) => item.label === label);

// Sitting finding (2026-09-30): Edit ▸ Select All left a focused terminal's buffer unselected. The `selectAll` role sends
// AppKit's `selectAll:` to the focused element (a terminal's is xterm's empty helper textarea) and ignores `click`
// (electron.d.ts, MenuItemConstructorOptions.role), so the item is the app's own.
describe('Edit ▸ Select All', () => {
  const selectAll = (send = vi.fn()) => (top(menuTemplate(ACTIONS, {}, ALL, send), 'Edit')!.submenu as Item[]).find((item) => item.label === 'Select All')!;
  const contents = (id: number): Contents => ({ id, selectAll: vi.fn(), focus: vi.fn(), undo: vi.fn(), redo: vi.fn(), send: vi.fn(), isDestroyed: () => false });
  afterEach(() => {
    electron.windows = [];
    electron.focused = null;
  });

  it('runs the editor command in the focused page, as the role did, and tells the page so a focused terminal selects its buffer', () => {
    const page = contents(1);
    electron.windows = [{ webContents: page }];
    electron.focused = page;
    const send = vi.fn();
    (selectAll(send).click as () => void)();
    expect(page.selectAll).toHaveBeenCalledTimes(1);
    expect(send.mock.calls).toEqual([['layout.selectAll', {}]]);
  });

  it('runs it in other focused contents (DevTools) and leaves the page alone', () => {
    const page = contents(1);
    const devtools = contents(2);
    electron.windows = [{ webContents: page }];
    electron.focused = devtools;
    const send = vi.fn();
    (selectAll(send).click as () => void)();
    expect(devtools.selectAll).toHaveBeenCalledTimes(1);
    expect(page.selectAll).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

// P4-B2 K6 (docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md, D10; finding 1 of spikes/p4-click-model): the
// Edit menu's Undo and Redo never reached a deck's or a design's own stack. The roles run Blink's Undo, which acts only
// while Blink's own undo stack can undo, and then on the newest undo step's element. The items are the app's own: a page
// is told which op and answers it from its focused editor, or asks for the native command back; any other contents run
// the native command as the roles did.
// RW9 F3: the page loaded again loses what was typed and not saved: main asks first
it('reloads the page through the question about unsaved files, at Electron’s own chords', () => {
  const reload = vi.fn();
  const rows = (items: Item[]): Item[] => items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? rows(item.submenu as Item[]) : [])]);
  const reloads = rows(menuTemplate(ACTIONS, {}, ALL, vi.fn(), null, true, reload)).filter((item) => item.label?.endsWith('Reload'));
  expect(reloads.map(({ label, accelerator }) => [label, accelerator])).toEqual([['Reload', 'Cmd+R'], ['Force Reload', 'Cmd+Shift+R']]);
  for (const item of reloads) (item.click as () => void)();
  expect(reload.mock.calls).toEqual([[false], [true]]);
});

describe('Edit ▸ Undo and Redo', () => {
  const editItem = (id: string, send = vi.fn()) => items(menuTemplate(ACTIONS, {}, ALL, send)).find((item) => item.id === id)!;
  const click = (id: string, send = vi.fn()) => (editItem(id, send).click as () => void)();
  const contents = (id: number): Contents => ({ id, selectAll: vi.fn(), focus: vi.fn(), undo: vi.fn(), redo: vi.fn(), send: vi.fn(), isDestroyed: () => false });
  const sent = (target: Contents) => vi.mocked(target.send).mock.calls;
  const calls = (...fns: (() => void)[]) => fns.map((fn) => vi.mocked(fn).mock.calls.length);
  afterEach(() => {
    electron.windows = [];
    electron.focused = null;
  });

  it('tell the focused app page alone which op, and run nothing natively', () => {
    const page = contents(1);
    const other = contents(2); // a second window's page: its own focused element is not this one's
    electron.windows = [{ webContents: page }, { webContents: other }];
    electron.focused = page;
    const send = vi.fn();
    click('edit.undo', send);
    click('edit.redo', send);
    expect(sent(page)).toEqual([
      [eventChannel('layout.edit'), { op: 'undo' }],
      [eventChannel('layout.edit'), { op: 'redo' }],
    ]);
    expect(sent(other)).toEqual([]);
    expect(send).not.toHaveBeenCalled(); // not broadcast
    expect(calls(page.undo, page.redo, other.undo, other.redo)).toEqual([0, 0, 0, 0]);
  });

  it('run the native command in other focused contents (DevTools, a webview) and leave the page alone, as the roles did', () => {
    const page = contents(1);
    const devtools = contents(2);
    electron.windows = [{ webContents: page }];
    electron.focused = devtools;
    click('edit.undo');
    click('edit.redo');
    expect(calls(devtools.undo, devtools.redo)).toEqual([1, 1]);
    expect(sent(page)).toEqual([]);
    expect(sent(devtools)).toEqual([]);
  });

  it('layout.nativeEdit runs the native command in the page that asked (no editor of its own claimed the op)', () => {
    registerMenuHandlers({ setEnabled: vi.fn(), stop: vi.fn() });
    const page = Object.assign(new EventEmitter(), contents(1));
    const nativeEdit = electron.handlers.get('layout.nativeEdit')!;
    nativeEdit({ op: 'undo' }, { client: clientOf(page as never) });
    nativeEdit({ op: 'redo' }, { client: clientOf(page as never) });
    expect(calls(page.undo, page.redo)).toEqual([1, 1]);
    page.isDestroyed = () => true;
    page.emit('destroyed'); // a page gone by the time its op arrives runs nothing
    nativeEdit({ op: 'undo' }, { client: clientOf(page as never) });
    expect(calls(page.undo, page.redo)).toEqual([1, 1]);
  });
});

describe('shell focus actions from native browser views', () => {
  const contents = (id: number): Contents => ({ id, selectAll: vi.fn(), focus: vi.fn(), undo: vi.fn(), redo: vi.fn(), send: vi.fn(), isDestroyed: () => false });
  afterEach(() => {
    electron.windows = [];
    electron.focused = null;
  });

  it('focuses the browser view’s actual shell host before delivering the action to that page alone', () => {
    const otherPage = contents(1);
    const hostPage = contents(2);
    const browserPage = contents(3);
    electron.windows = [
      { webContents: otherPage, contentView: { children: [] } },
      { webContents: hostPage, contentView: { children: [{}, { webContents: browserPage }] } },
    ];
    electron.focused = browserPage;
    const send = vi.fn();
    (byId(menuTemplate(ACTIONS, {}, ALL, send), 'palette.open')!.click as () => void)();
    expect(hostPage.focus).toHaveBeenCalledOnce();
    expect(hostPage.send).toHaveBeenCalledWith(eventChannel('layout.action'), { action: 'palette.open', arg: null });
    expect(vi.mocked(hostPage.focus).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(hostPage.send).mock.invocationCallOrder[0]!);
    expect(otherPage.focus).not.toHaveBeenCalled();
    expect(otherPage.send).not.toHaveBeenCalled();
    expect(browserPage.focus).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled(); // no broadcast to other windows
  });

  it('uses the menu callback’s actual app window when no contents hold focus', () => {
    const first = { webContents: contents(1), contentView: { children: [] } };
    const second = { webContents: contents(2), contentView: { children: [] } };
    electron.windows = [first, second];
    const send = vi.fn();
    (byId(menuTemplate(ACTIONS, {}, ALL, send), 'region.focusNext')!.click as (item: unknown, window: unknown) => void)({}, second);
    expect(second.webContents.focus).toHaveBeenCalledOnce();
    expect(second.webContents.send).toHaveBeenCalledWith(eventChannel('layout.action'), { action: 'region.focusNext', arg: null });
    expect(first.webContents.focus).not.toHaveBeenCalled();
    expect(first.webContents.send).not.toHaveBeenCalled();
  });

  it('does not pull native focus away for unrelated menu actions', () => {
    const hostPage = contents(1);
    const browserPage = contents(2);
    electron.windows = [{ webContents: hostPage, contentView: { children: [{ webContents: browserPage }] } }];
    electron.focused = browserPage;
    const send = vi.fn();
    (byId(menuTemplate(ACTIONS, {}, ALL, send), 'theme.light')!.click as () => void)();
    expect(hostPage.focus).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('layout.action', { action: 'theme.light', arg: null });
  });
});

// UX wave U3b, landing 2 (M7; the architect's key check of 2026-12-02, the controller's rulings on M7's review and the
// architect's on a click): a transcript row's key goes to the one app page that holds the keyboard, and to none while a
// browser page (or other contents) holds it or nothing does: a browser page passes ⌘G, ⇧⌘G and the ⌥⌘ arrows to the menu
// unhandled, and the window's page cannot tell (its document reads focused and its active element is stale), so main
// decides. A click on the item is the person asking for the session's own act in so many words: it goes to the focused
// window's app page, which takes the keyboard, marked as picked, so the page acts on its focused session pane wherever
// its focus sat.
describe('the transcript rows', () => {
  const contents = (id: number): Contents => ({ id, selectAll: vi.fn(), focus: vi.fn(), undo: vi.fn(), redo: vi.fn(), send: vi.fn(), isDestroyed: () => false });
  const id = 'transcript.find'; // one of the five: menu.ts holds them as one set
  const press = (send: Parameters<typeof menuTemplate>[3], accelerator: boolean) =>
    (byId(menuTemplate(ACTIONS, {}, ALL, send), id)!.click as (item: unknown, window: unknown, event: unknown) => void)({}, undefined, { triggeredByAccelerator: accelerator });
  // two app windows, the first holding a browser page
  const scene = () => {
    const hostPage = contents(1);
    const browserPage = contents(2);
    const otherPage = contents(3);
    electron.windows = [
      { webContents: hostPage, contentView: { children: [{ webContents: browserPage }] } },
      { webContents: otherPage, contentView: { children: [] } },
    ];
    return { hostPage, browserPage, otherPage, host: electron.windows[0]!, other: electron.windows[1]! };
  };
  const untouched = (...pages: Contents[]) => {
    for (const page of pages) {
      expect(page.send).not.toHaveBeenCalled();
      expect(page.focus).not.toHaveBeenCalled();
    }
  };
  afterEach(() => {
    electron.focused = null;
    electron.focusedWindow = null;
  });

  describe('from a key', () => {
    it('goes to the focused app page alone, another app window open', () => {
      const { hostPage, browserPage, otherPage, other } = scene();
      electron.focused = otherPage;
      electron.focusedWindow = other;
      const send = vi.fn();
      press(send, true);
      expect(otherPage.send).toHaveBeenCalledExactlyOnceWith(eventChannel('layout.action'), { action: id, arg: null });
      expect(otherPage.focus).not.toHaveBeenCalled(); // the page has the keyboard already
      expect(send).not.toHaveBeenCalled(); // no broadcast
      untouched(hostPage, browserPage);
    });

    it('goes nowhere while a browser page holds the keyboard', () => {
      const { hostPage, browserPage, otherPage, host } = scene();
      electron.focused = browserPage;
      electron.focusedWindow = host;
      const send = vi.fn();
      press(send, true);
      expect(send).not.toHaveBeenCalled();
      untouched(hostPage, browserPage, otherPage); // the page keeps the keyboard
    });
  });

  describe('from a click on the item', () => {
    it('goes to the focused window’s app page, picked, and that page takes the keyboard from its browser page', () => {
      const { hostPage, browserPage, otherPage, host } = scene();
      electron.focused = browserPage;
      electron.focusedWindow = host;
      const send = vi.fn();
      press(send, false);
      expect(hostPage.send).toHaveBeenCalledExactlyOnceWith(eventChannel('layout.action'), { action: id, arg: PICKED_FROM_MENU });
      expect(hostPage.focus).toHaveBeenCalledOnce();
      expect(send).not.toHaveBeenCalled(); // no broadcast
      untouched(browserPage, otherPage);
    });

    it('goes to the focused window alone, another app window open', () => {
      const { hostPage, browserPage, otherPage, other } = scene();
      electron.focused = otherPage;
      electron.focusedWindow = other;
      const send = vi.fn();
      press(send, false);
      expect(otherPage.send).toHaveBeenCalledExactlyOnceWith(eventChannel('layout.action'), { action: id, arg: PICKED_FROM_MENU });
      expect(send).not.toHaveBeenCalled();
      untouched(hostPage, browserPage);
    });
  });
});

describe('the installed menu', () => {
  beforeEach(() => electron.setApplicationMenu.mockClear());
  const installed = () => electron.setApplicationMenu.mock.calls.at(-1)![0].template as Item[];

  it('is installed at start with every action disabled until the page reports its handlers', () => {
    const menu = startMenu({ settings: () => SETTINGS, emit: vi.fn() });
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(1);
    expect(actionItems(installed()).every((item) => item.enabled === false)).toBe(true);
    menu.setEnabled(['panel.toggle']);
    expect(byId(installed(), 'panel.toggle')!.enabled).toBe(true);
    expect(byId(installed(), 'sidebar.toggle')!.enabled).toBe(false);
    menu.stop();
  });

  it('follows a view that swaps one available action for another', () => {
    const menu = startMenu({ settings: () => SETTINGS, emit: vi.fn() });
    menu.setEnabled(['panel.toggle']);
    menu.setEnabled(['sidebar.toggle']);
    expect(['panel.toggle', 'sidebar.toggle'].map((id) => byId(installed(), id)!.enabled)).toEqual([false, true]);
    menu.stop();
  });

  it('rebuilds when an override changes attention.next to Cmd+Alt+J', () => {
    let settings = SETTINGS;
    const menu = startMenu({ settings: () => settings, emit: vi.fn() });
    expect(byId(installed(), 'attention.next')!.accelerator).toBe('Cmd+Shift+J');
    settings = { ...SETTINGS, keymap: { 'attention.next': 'Cmd+Alt+J' } };
    emit('settings.changed', { settings, resolvedTheme: 'light' });
    expect(byId(installed(), 'attention.next')!.accelerator).toBe('Cmd+Alt+J');
    menu.stop();
    const calls = electron.setApplicationMenu.mock.calls.length;
    emit('settings.changed', { settings, resolvedTheme: 'light' });
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(calls);
  });

  // The panel's finding of 2026-11-12, "tab-chord expansion past F24": a valid stored Select tab chord whose key is not
  // the digit 1 is the first tab's alone, and the menu installs with it
  it('installs with a stored Select tab of F21: Select Tab 1 holds it and tabs 2 to 9 none; Cmd+Alt+1 still numbers, each its own tab', () => {
    const menu = startMenu({ settings: () => ({ ...SETTINGS, keymap: { 'tab.select': 'F21' } }), emit: vi.fn() });
    expect(electron.setApplicationMenu).toHaveBeenCalledTimes(1);
    const tabs = Array.from({ length: 9 }, (_, i) => byId(installed(), `tab.select:${i + 1}`)?.accelerator ?? null);
    expect(tabs).toEqual(['F21', null, null, null, null, null, null, null, null]);
    menu.stop();
    const send = vi.fn();
    const numbered = menuTemplate(ACTIONS, { 'tab.select': 'Cmd+Alt+1' }, ALL, send);
    expect(Array.from({ length: 9 }, (_, i) => byId(numbered, `tab.select:${i + 1}`)?.accelerator)).toEqual(Array.from({ length: 9 }, (_, i) => `Cmd+Alt+${i + 1}`));
    (byId(numbered, 'tab.select:4')!.click as () => void)();
    expect(send).toHaveBeenCalledWith('layout.action', { action: 'tab.select', arg: 4 });
  });
});

// U6a start (the UX wave's U6, first landing; A9, decisions 2 to 5): the menus drawn from the table's placements and
// submenus, over the table extended with sample rows of every shape a row may have.
describe('the menus drawn from the table', () => {
  const PLACEMENT_LABEL = { app: 'MAWS', file: 'File', edit: 'Edit', view: 'View', go: 'Go', help: 'Help' } as const;
  // Each top-level menu's action items with the submenu they sit in (null directly in the menu).
  const placed = (template: Item[]) =>
    template.flatMap((menu) =>
      (menu.submenu as Item[]).flatMap((item) =>
        Array.isArray(item.submenu)
          ? (item.submenu as Item[]).filter((child) => child.id !== undefined).map((child) => ({ menu: menu.label, submenu: item.label ?? null, id: child.id! }))
          : item.id !== undefined ? [{ menu: menu.label, submenu: null, id: item.id }] : [],
      ),
    );

  it('places every menu-sink row once (Select tab nine times) under its placement and its submenu', () => {
    const table = EXTENDED_TABLE;
    const where = placed(menuTemplate(table, {}, new Set(idsOf(table)), vi.fn())).filter((entry) => !EDIT_ITEMS.has(entry.id));
    for (const id of idsOf(table).filter((id) => table[id].sink === 'menu')) {
      const spec = table[id];
      const found = where.filter((entry) => actionOf({ id: entry.id }) === id);
      expect(found.length, id).toBe(id === 'tab.select' ? 9 : 1);
      for (const entry of found) expect({ menu: entry.menu, submenu: entry.submenu }, id).toEqual({ menu: PLACEMENT_LABEL[spec.menu!], submenu: spec.submenu ?? null });
    }
  });
});
// U6a end

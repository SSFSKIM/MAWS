import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../ipc/query';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { EMPTY_STRIP, LAYOUT_DEFAULTS, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { record, status } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf, bareOf } from '@shared/machine/address';
import { registerCloseGuard, runAction } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { persistLayout } from '../stores/layout-persist';
import { cardColumnNow, useShellView } from './shell-view';
import { useSessions } from '../stores/sessions';
import { useMachines } from '../stores/machines';
import { registerShellActions } from './shell-actions';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { connectQuitWait } from '../lifecycle/quit-wait';
import { connectAttention } from '../attention/navigation';
import { useNotices } from '../stores/notices';
import { Sheet } from '../sessions/Sheet';
import { SessionDialogs } from '../sessions/SessionDialogs';
import { useSetup } from '../sessions/store';
import { beforeCloseUnstarted } from '../sessions/setup-actions';
import { closeDialog } from '../sessions/dialogs';
import { ID, intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { useState } from 'react';
import { Shell } from './Shell';
import { useShown } from './shown';
import { registerSlot, resetSlots } from './slots';
import { resetShellStores } from '../test-support/shell-stores';
import { probeTool, ref, resetPanelStores } from '../test-support/panel';
import { registerPanelTool, usePanelHost } from '../panel/host';
import { surfaceTabs } from '../panel/surface-model';
import { PanelHost } from '../panel/PanelHost';
import { preloadOf } from '../test-support/preload-of';
import { installResizeObserver } from '../test-support/resize';
import { registerSidePane } from '../side/register';
import { foldBtwCard, openBtwCard, resetSideQuestions, setBtwQuestion } from '../side/store';
import { showing } from '../test-support/spaces';

vi.mock('./Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const A = at('app-a' as AppSessionId); // P5 O6 M2: the page's id
const sessionTab = (id: string): Extract<TabRef, { kind: 'session' }> => ({ id: `session:${id}`, kind: 'session', appSessionId: id as AppSessionId, pinned: false });
const withActive = (tab: TabRef): Strip => ({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [tab], activeTabId: tab.id }] });

const region = (name: string) => document.querySelector<HTMLElement>(`[data-region="${name}"]`)!;
const grid = () => region('main').parentElement!;
const offs: (() => void)[] = [];
const chromeTabs = () => screen.getByRole('banner').querySelector<HTMLElement>('[data-chrome-tabs]')!;
const renderShell = () => render(<QueryClientProvider client={queryClient}><Shell /></QueryClientProvider>);
// Geometry and maximize checks need a selected surface; an empty panel reserves no space.
// A narrow tool by default (UX wave U8b, Addendum 6: a terminal opens wide, so Background tasks stands for "any other tool").
function openSurface(toolId = 'background') {
  offs.push(registerPanelTool(probeTool(toolId).tool));
  registerSlot('panelHost', PanelHost);
  useSessions.setState({ records: new Map([[A, record(A)]]) });
  useLayout.setState({ ...showing(withActive(sessionTab(A))), panelBySession: new Map([[A, { tabs: [ref(`${toolId}:aaaaaaaa`)], activeTabId: `${toolId}:aaaaaaaa` }]]) });
}

// happy-dom's window, resized as a person resizes the app's (it dispatches `resize`).
const setWindowWidth = (width: number) => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width });

beforeEach(() => {
  useNotices.setState({ notices: [] });
  setWindowWidth(1440); // the app window's default size
  resetPanelStores();
  resetShellStores();
});
afterEach(() => {
  cleanup();
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

describe('shell frame', () => {
  it('a resizer writes its width to the layout store', async () => {
    const user = userEvent.setup();
    openSurface();
    renderShell();
    screen.getAllByRole('separator')[1].focus();
    await user.keyboard('{ArrowLeft}');
    // UX wave U8b: from the narrow automatic 360, written as the narrow width and as build F's one width
    expect(useLayout.getState().panelWidths).toMatchObject({ wide: null, narrow: 368 });
    expect(useLayout.getState().regions.panel.width).toBe(368);
    await user.keyboard('{Enter}'); // a reset is automatic again, which F reads as 380
    expect(useLayout.getState().panelWidths).toMatchObject({ wide: null, narrow: null });
    expect(useLayout.getState().regions.panel.width).toBe(380);
    screen.getAllByRole('separator')[0].focus();
    await user.keyboard('{Home}');
    expect(useLayout.getState().regions.sidebar.width).toBe(200);
  });

  it('temporarily sets the sidebar aside below 1100 while a surface is open and uses a sheet below 700', () => {
    openSurface('review');
    const regions = LAYOUT_DEFAULTS.regions;
    useLayout.setState({ regions: { ...regions, sidebar: { ...regions.sidebar, width: 480 }, panel: { ...regions.panel, width: 640 } }, panelWidths: { version: 1, wide: 640, narrow: null } });
    renderShell();
    expect(grid().style.gridTemplateColumns).toBe('480px minmax(0, 1fr) 600px');
    act(() => setWindowWidth(960));
    expect(grid().style.gridTemplateColumns).toBe('0px minmax(0, 1fr) 600px');
    expect(region('sidebar').inert).toBe(true);
    expect(screen.getAllByRole('separator').map((s) => [s.getAttribute('aria-valuenow'), s.getAttribute('aria-valuemax')])).toEqual([['600', '600']]);
    act(() => useLayout.getState().setPanel({ collapsed: true }));
    expect(grid().style.gridTemplateColumns).toBe('480px minmax(0, 1fr) 0px');
    act(() => useLayout.getState().setPanel({ collapsed: false }));
    act(() => setWindowWidth(680));
    expect(grid().style.gridTemplateColumns).toBe('0px minmax(0, 1fr) 0px');
    expect(region('panel').style.width).toBe('656px');
    expect(region('panel').inert).toBe(false);
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
    act(() => setWindowWidth(1440));
    expect(grid().style.gridTemplateColumns).toBe('480px minmax(0, 1fr) 600px');
    expect([useLayout.getState().regions.sidebar.width, useLayout.getState().regions.panel.width]).toEqual([480, 640]);
  });

  it('a drag-collapse of a clamped region keeps its remembered width for reopening', () => {
    openSurface('review');
    const regions = LAYOUT_DEFAULTS.regions;
    useLayout.setState({ regions: { ...regions, sidebar: { ...regions.sidebar, width: 900 }, panel: { ...regions.panel, width: 1000 } }, panelWidths: { version: 1, wide: 1000, narrow: null } });
    renderShell();
    const dragBy = (handle: HTMLElement, dx: number) => {
      act(() => void fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 }));
      act(() => void fireEvent.pointerMove(handle, { pointerId: 1, clientX: 500 + dx }));
    };
    dragBy(screen.getByRole('separator', { name: 'Resize sidebar' }), -330);
    expect(useLayout.getState().regions.sidebar).toMatchObject({ collapsed: true, width: 900 });
    dragBy(screen.getByRole('separator', { name: 'Resize right panel' }), 850);
    expect(useLayout.getState().regions.panel).toMatchObject({ collapsed: true, width: 1000 });
    act(() => useLayout.getState().setPanel({ collapsed: false }));
    expect(grid().style.gridTemplateColumns).toBe('0px minmax(0, 1fr) 1000px');
  });
});

// perf-under-load M7, review round 1 (finding 7): the main area is not shown while the side column is maximized or
// floating over it, which leaves it zero-width.
it('says the main area is not shown while the side column is maximized over it; floating, the session’s card in the column stays live', () => {
  registerSlot('transcript', () => <output data-testid="main-shown">{useShown() ? 'shown' : 'not shown'}</output>);
  openSurface();
  renderShell();
  const probe = () => screen.getByTestId('main-shown');
  expect(probe().textContent).toBe('shown');
  act(() => useLayout.getState().setPanel({ maximized: true }));
  expect(region('main').contains(probe())).toBe(true);
  expect(probe().textContent, 'maximized: main is zero-width').toBe('not shown');
  act(() => useLayout.getState().setPanel({ floating: true }));
  expect(probe().closest('[data-floating-layer]'), 'floating: the session draws in the column’s card').not.toBeNull();
  expect(probe().textContent, 'the floating card is on screen').toBe('shown');
});

it('a restored side tab whose tool registers after hydration gets its instance at the registration', () => {
  registerSlot('panelHost', PanelHost);
  useSessions.setState({ records: new Map([[A, record(A)]]) });
  useLayout.setState({ ...showing(withActive(sessionTab(A))), panelBySession: new Map([[A, { tabs: [ref('files:aaaaaaaa')], activeTabId: 'files:aaaaaaaa' }]]) });
  renderShell();
  expect(within(region('panel')).getByText('files is not available')).toBeTruthy();
  const files = probeTool('files');
  act(() => void offs.push(registerPanelTool(files.tool)));
  expect(files.probe.created).toEqual([expect.objectContaining({ appSessionId: A, instanceId: 'files:aaaaaaaa', restored: true })]);
  expect(screen.getByTestId('body:files:aaaaaaaa')).toBeTruthy();
});

describe('toolbar', () => {
  it('More omits session actions with no tab open and acts on the session in front from its submenu, an unregistered action disabled', async () => {
    const user = userEvent.setup();
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    renderShell();
    await user.click(screen.getByRole('button', { name: 'More surfaces' }));
    expect(screen.queryByRole('menuitem', { name: 'Session actions' })).toBeNull();
    await user.keyboard('{Escape}');
    const rename = vi.fn();
    offs.push(registerShellActions(fakeBridge()), (await import('./session-actions')).registerSessionAction('rename', rename));
    act(() => useLayout.setState({ ...showing(withActive(sessionTab(A))) }));
    await user.click(screen.getByRole('button', { name: 'More surfaces' }));
    const actions = await screen.findByRole('menuitem', { name: 'Session actions' });
    act(() => actions.focus());
    await user.keyboard('{ArrowRight}');
    const menu = (await screen.findByRole('menuitem', { name: 'Pin' })).closest<HTMLElement>('[role="menu"]')!;
    expect(within(menu).getByRole('menuitem', { name: 'Fork' }).getAttribute('aria-disabled')).toBe('true');
    await user.click(within(menu).getByRole('menuitem', { name: 'Rename…' }));
    expect(rename).toHaveBeenCalledWith(A);
  });

  // UX wave U6b-4a, review of 785e66161, finding 6: before its record arrives, the session's address alone says where its
  // folder is; Session actions stays reachable and holds the disabled Open in
  it('holds Open in for another machine’s session, disabled with the machine’s name, before its record arrives', async () => {
    const user = userEvent.setup();
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-13T10:00:00Z', generation: 1, capabilities: ['rl2.project-acts'], owner: true }]);
    offs.push(() => useMachines.setState({ roster: 'unread', machines: new Map() }));
    renderShell();
    act(() => useLayout.setState({ ...showing(withActive(sessionTab(REMOTE))) }));
    await user.click(screen.getByRole('button', { name: 'More surfaces' }));
    const actions = await screen.findByRole('menuitem', { name: 'Session actions' });
    expect(actions.getAttribute('aria-disabled')).toBeNull();
    act(() => actions.focus());
    await user.keyboard('{ArrowRight}');
    expect((await screen.findByRole('menuitem', { name: 'Open in (the folder is on Studio)' })).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('shell actions', () => {
  it('toggle the sidebar and panel, maximize and restore the panel', () => {
    openSurface('terminal'); // `surface.terminal` below selects it again
    offs.push(registerShellActions(fakeBridge()));
    runAction('sidebar.toggle');
    expect(useLayout.getState().regions.sidebar.collapsed).toBe(true);
    runAction('sidebar.toggle');
    expect(useLayout.getState().regions.sidebar.collapsed).toBe(false);
    runAction('panel.maximize');
    expect(useLayout.getState().regions.panel).toMatchObject({ maximized: true, collapsed: false });
    runAction('panel.toggle'); // the cards action opens the session's cards over a surface that leaves them no room, which stays as it was
    expect(useShellView.getState().cardsOver).toBe(A);
    expect(useLayout.getState().regions.panel).toMatchObject({ maximized: true, collapsed: false });
    runAction('panel.toggle'); // and closes them again
    expect(useShellView.getState().cardsOver).toBeNull();
    expect(useLayout.getState().regions.panel).toMatchObject({ maximized: true, collapsed: false });
    useLayout.getState().setPanel({ collapsed: true });
    runAction('panel.maximize'); // maximizing a hidden selected surface shows it
    expect(useLayout.getState().regions.panel).toMatchObject({ maximized: true, collapsed: false });
    runAction('panel.maximize');
    expect(useLayout.getState().regions.panel).toMatchObject({ maximized: false, collapsed: false });
  });

  it('the Overview action restores main and focuses the dialog already open in it', async () => {
    const user = userEvent.setup();
    offs.push(registerShellActions(fakeBridge()));
    openSurface();
    renderShell();
    act(() => runAction('tab.overview'));
    const previousDialog = screen.getByRole('dialog', { name: 'Overview' });
    await user.click(screen.getByRole('button', { name: 'Expand surface' }));
    expect(region('main').inert).toBe(true);
    act(() => runAction('tab.overview'));
    expect(region('main').inert).toBe(false);
    expect(grid().style.gridTemplateColumns).toBe('240px minmax(0, 1fr) 360px'); // UX wave U8b: a narrow tool's automatic width
    const dialog = within(region('main')).getByRole('dialog', { name: 'Overview' });
    expect(dialog).toBe(previousDialog);
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog));
    act(() => screen.getByRole('button', { name: 'Expand surface' }).focus());
    act(() => runAction('tab.overview'));
    expect(document.activeElement).toBe(dialog); // an ordinary bring-focus remains open, never toggles closed
    expect(useLayout.getState().overviewOpen).toBe(true);
  });
});

function fakeBridge() {
  return {
    invoke: vi.fn(async () => ({ ok: true, value: undefined })),
    on: vi.fn(() => () => {}),
  } as unknown as MawsBridge & { invoke: ReturnType<typeof vi.fn> };
}


it('keeps fallback notifications and quit-wait actions outside the hidden main region', async () => {
  const user = userEvent.setup();
  const fake = fakeClient({ 'layout.quitWait': { waiting: null }, 'layout.quitWaitAnswer': undefined, 'attention.pendingNavigate': { navigate: null } });
  offs.push(connectQuitWait(fake.client), connectAttention(fake.client));
  openSurface();
  useLayout.getState().setPanel({ maximized: true, collapsed: false });
  renderShell();
  act(() => {
    fake.event('layout.quitWait', { waiting: { midTurn: 1, backgroundWork: 0, busyTerminals: 0, terminalsUnknown: false, unsavedFiles: [] /* E5 */ } });
    fake.event('attention.notified', { appSessionId: A, attentionId: at('att-a'), delivery: 'fallback', at: '2026-10-02T10:00:00Z' });
  });
  const quit = screen.getByRole('button', { name: 'Quit now' });
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  const notification = screen.getByRole('region', { name: /Notifications/ });
  for (const node of [quit, cancel, notification]) {
    expect(node.closest('[inert]')).toBeNull();
    expect(region('main').contains(node)).toBe(false);
  }
  await user.click(cancel);
  await user.click(quit);
  expect(fake.invoked('layout.quitWaitAnswer')).toEqual([{ action: 'cancel' }, { action: 'quitNow' }]);
  expect(document.querySelectorAll('[data-banner-host]')).toHaveLength(1);
});

it('Cmd+W from inside a tab’s content gives the keyboard to the tab that takes its place', async () => {
  offs.push(registerShellActions(fakeBridge()));
  registerSlot('fileTab', () => <input aria-label="File content" />);
  useLayout.getState().openTab({ kind: 'file', path: '/one.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().openTab({ kind: 'file', path: '/two.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  renderShell();
  act(() => screen.getByRole('textbox', { name: 'File content' }).focus());
  act(() => runAction('tab.close'));
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tab', { name: /one.ts/ })));
});

it('closing the last split tab restores focus in the surviving pane; closing its last tab focuses empty-pane controls', async () => {
  offs.push(registerShellActions(fakeBridge()));
  useLayout.getState().openTab({ kind: 'file', path: '/left.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().openTab({ kind: 'file', path: '/right.ts', line: null, appSessionId: null, machine: TEST_MACHINE }, { pane: 'other' });
  renderShell();
  act(() => screen.getByRole('tab', { name: /right.ts/ }).focus());
  act(() => runAction('tab.close'));
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('tab', { name: /left.ts/ })));
  act(() => runAction('tab.close'));
  await vi.waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('tabpanel')).getByRole('button', { name: /Overview/ })));
});

it('Escape dismisses a triggerless sheet back to its opener, though a child took the keyboard as it mounted', async () => {
  function Example() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open sheet</button>{open && <Sheet title="Confirmation" onClose={() => setOpen(false)}><input aria-label="Name" autoFocus /></Sheet>}</>;
  }
  const user = userEvent.setup();
  render(<Example />);
  const opener = screen.getByRole('button', { name: 'Open sheet' });
  await user.click(opener);
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
  await user.keyboard('{Escape}');
  await vi.waitFor(() => expect(document.activeElement).toBe(opener));
});

// Session tabs (Binding 4; "A new chat is a space from the start"): an unstarted chat's tab in another space is a guest, so
// its close takes the tab alone; the chat and its draft are its own space's, where it is discarded.
it('Delete on an arrow-focused inactive draft tab closes that tab alone, asking nothing, and gives the focus to the tab in front', async () => {
  const user = userEvent.setup();
  resetSetupStore();
  const previousBridge = window.maws;
  const fake = fakeClient({ 'session.intent.discard': { leftover: null } });
  window.maws = preloadOf(fake); // P5 O6 M2: main's side, asked with the bare id
  offs.push(() => { window.maws = previousBridge; closeDialog(); resetSetupStore(); });
  offs.push(registerCloseGuard('session', async (ref) => ref.kind === 'session' && await beforeCloseUnstarted(ref.appSessionId) === 'closed'));
  putIntent(intent({ appSessionId: at(ID), draft: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'keep my draft' }] }] }, attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' } }));
  useLayout.getState().openSession(at(ID), { here: true });
  useLayout.getState().openTab({ kind: 'file', path: '/survivor.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  render(<QueryClientProvider client={queryClient}><Shell /><SessionDialogs /></QueryClientProvider>);
  const survivor = screen.getByRole('tab', { name: /survivor.ts/ });
  act(() => survivor.focus());
  await user.keyboard('{ArrowLeft}');
  const draft = screen.getByRole('tab', { name: 'New chat' });
  expect(document.activeElement).toBe(draft);
  expect(draft.getAttribute('aria-selected')).toBe('false');
  await user.keyboard('{Delete}');
  await vi.waitFor(() => expect(screen.queryByRole('tab', { name: 'New chat' })).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(survivor));
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  expect(fake.invoked('session.intent.discard')).toEqual([]);
  expect(useSetup.getState().intents.get(at(ID))?.draft?.doc).toMatchObject({ content: [{ content: [{ text: 'keep my draft' }] }] });
});

it('middle-closing the active left tab preserves the surviving right editor focus', async () => {
  registerSlot('fileTab', () => <input aria-label="File content" />);
  useLayout.getState().openTab({ kind: 'file', path: '/left-survivor.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().openTab({ kind: 'file', path: '/left-close.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().openTab({ kind: 'file', path: '/right.ts', line: null, appSessionId: null, machine: TEST_MACHINE }, { pane: 'other' });
  renderShell();
  const editor = within(screen.getByRole('region', { name: 'Right pane' })).getByRole('textbox');
  act(() => editor.focus());
  fireEvent(screen.getByRole('tab', { name: /left-close.ts/ }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  await vi.waitFor(() => expect(screen.queryByRole('tab', { name: /left-close.ts/ })).toBeNull());
  // Drain the close handoff frame before checking that it did not move focus.
  await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
  expect(screen.getByRole('tab', { name: /left-survivor.ts/ }).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(editor);
});

it('context-menu Close of the active tab restores pane focus', async () => {
  useLayout.getState().openTab({ kind: 'file', path: '/menu-close.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().openTab({ kind: 'file', path: '/menu-survivor.ts', line: null, appSessionId: null, machine: TEST_MACHINE });
  useLayout.getState().activateTab(`file:${TEST_MACHINE}:/menu-close.ts`);
  renderShell();
  const tab = screen.getByRole('tab', { name: 'menu-close.ts' });
  act(() => tab.focus());
  fireEvent.contextMenu(tab);
  const close = await screen.findByRole('menuitem', { name: 'Close' });
  act(() => close.focus());
  fireEvent.click(close);
  await vi.waitFor(() => expect(screen.queryByRole('tab', { name: 'menu-close.ts' })).toBeNull());
  // Drain Radix's trigger-restoration timeout and the close handoff frame.
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'menu-survivor.ts' }));
});

// UX wave U7b (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M5 decisions 2, 3 and 5):
// a page takes everything right of the sidebar. What it covers stays mounted at its box, invisible and inert, and nothing
// of the side column is written; Back shows it all again without a remount.
describe('a page beside the sidebar', () => {
  const PAGE = { kind: 'projects' } as const;
  // The shell's wrapper around the main area's content; the title bar by its mark (a page may hold a banner of its own).
  const mainArea = () => document.querySelector<HTMLElement>('[data-behind-page]')!;
  const hiddenNow = (element: HTMLElement) => [element.classList.contains('invisible'), element.hasAttribute('inert')];
  const header = () => document.querySelector<HTMLElement>('[data-toolbar]')!;

  it('with the card column drawn: the main area and the column keep their nodes, the grid and the padding, hidden; Back shows them', () => {
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    useLayout.setState({ ...showing(withActive(sessionTab(A))) });
    renderShell();
    const [area, cards, columns] = [mainArea(), region('cards'), grid().style.gridTemplateColumns];
    const padding = area.parentElement!.style.paddingRight;
    expect([columns, padding], 'no side column is kept for no tab').toEqual(['240px minmax(0, 1fr) 0px', '296px']);
    act(() => useLayout.getState().openDestination(PAGE));
    expect([mainArea(), region('cards')]).toEqual([area, cards]);
    expect([hiddenNow(area), hiddenNow(cards)]).toEqual([[true, true], [true, true]]);
    expect([grid().style.gridTemplateColumns, area.parentElement!.style.paddingRight]).toEqual([columns, padding]);
    expect(region('main').hasAttribute('inert'), 'the main region stays as it is: only its content is hidden').toBe(false);
    act(() => useLayout.getState().closeDestination());
    expect([mainArea(), region('cards')]).toEqual([area, cards]);
    expect([hiddenNow(area), hiddenNow(cards)]).toEqual([[false, false], [false, false]]);
  });

  it('with a side surface open: the side column is not drawn and nothing of it is written; Back restores it as it was', () => {
    openSurface();
    renderShell();
    const fake = fakeClient({ 'layout.set': undefined });
    offs.push(persistLayout(fake.client, useLayout)); // from here, what the visit writes
    const panel = region('panel');
    const columns = grid().style.gridTemplateColumns;
    const before = { regions: useLayout.getState().regions, surfaces: useLayout.getState().panelSurfaces, tabs: useLayout.getState().panelBySession.get(A)!.tabs };
    act(() => useLayout.getState().openDestination(PAGE));
    expect(region('panel')).toBe(panel);
    expect(hiddenNow(panel)).toEqual([true, true]);
    expect(grid().style.gridTemplateColumns).toBe(columns);
    // The first Mac run: the side column still holds column 3 of these rows, so a span of three with no start of its own is
    // placed past it, in columns the grid adds, which leave the page narrower than the window.
    for (const row of [header(), document.querySelector<HTMLElement>('[data-banner-host]')!]) expect([...row.classList]).toEqual(expect.arrayContaining(['col-start-1', 'col-span-3']));
    act(() => useLayout.getState().closeDestination());
    window.dispatchEvent(new Event('beforeunload'));
    const after = { regions: useLayout.getState().regions, surfaces: useLayout.getState().panelSurfaces, tabs: useLayout.getState().panelBySession.get(A)!.tabs };
    expect([after.regions === before.regions, after.surfaces === before.surfaces, after.tabs === before.tabs]).toEqual([true, true, true]);
    expect((fake.invoked('layout.set') as { key: string }[]).map((write) => write.key).filter((key) => key !== 'destination')).toEqual([]);
    expect(region('panel')).toBe(panel);
    expect(hiddenNow(panel)).toEqual([false, false]);
  });

  // The M5 review: a maximized or floating side column leaves the main track 0 px wide, so over a page the Overview's one
  // host is placed over the page's box (fixed, at the page region's rect); it stays in the main region and is never
  // remounted, and the main area keeps its node, its box and the grid.
  const PAGE_BOX = { left: 240, top: 40, width: 1200, height: 860 };
  const measured = () => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { left, top, width, height } = this.id === 'region-page' ? PAGE_BOX : { left: 0, top: 0, width: 0, height: 0 };
    return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) } as DOMRect;
  });
  const host = () => document.querySelector<HTMLElement>('[data-overview-host]')!;
  const overviewPanel = () => document.querySelector<HTMLElement>('[data-overview-panel]');

  it('with the side surface maximized, the Overview over a page is placed over the page’s box, not the main track', () => {
    const rect = measured();
    openSurface();
    useLayout.getState().setPanel({ collapsed: false, maximized: true });
    renderShell();
    const [area, columns] = [mainArea(), grid().style.gridTemplateColumns];
    const padding = area.parentElement!.style.paddingRight;
    expect(host().className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
    act(() => useLayout.getState().openDestination(PAGE));
    act(() => useLayout.getState().setOverviewOpen(true));
    expect(useLayout.getState().regions.panel.maximized, 'the Overview over a page docks nothing').toBe(true);
    const overview = overviewPanel()!;
    expect(overview.closest('[data-overview-host]')).toBe(host());
    expect(host().className.split(' ')).toEqual(expect.arrayContaining(['fixed', 'z-30']));
    expect([host().style.left, host().style.top, host().style.width, host().style.height]).toEqual(['240px', '40px', '1200px', '860px']);
    expect(region('main').contains(overview), 'still in the main region').toBe(true);
    expect(overview.closest('[inert]')).toBeNull();
    expect([mainArea(), grid().style.gridTemplateColumns, area.parentElement!.style.paddingRight]).toEqual([area, columns, padding]);
    act(() => useLayout.getState().setOverviewOpen(false));
    act(() => useLayout.getState().closeDestination());
    expect(useLayout.getState().regions.panel.maximized, 'Back shows the column as it was').toBe(true);
    expect(host().className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
    expect(host().getAttribute('style')).toBeNull();
    rect.mockRestore();
  });

  it('a page opened with the Overview open from a focused sidebar row leaves the keyboard on the row and the Overview the same node; Back does not pull the keyboard into it', () => {
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    useLayout.setState({ ...showing(withActive(sessionTab(A))) });
    renderShell();
    act(() => useLayout.getState().setOverviewOpen(true));
    const overview = overviewPanel()!;
    const row = within(region('sidebar')).getByRole('button', { name: 'Projects' });
    act(() => row.focus());
    act(() => useLayout.getState().openDestination(PAGE));
    expect(document.activeElement).toBe(row);
    expect(overviewPanel()).toBe(overview);
    act(() => useLayout.getState().closeDestination());
    expect(document.activeElement).toBe(row);
    expect(overviewPanel()).toBe(overview);
    expect(useLayout.getState().overviewOpen).toBe(true);
  });

  // The branch review: the Overview opened from what a page then covers cannot give the keyboard back there; it goes to
  // the page.
  it('the Overview closed while a page covers the element it opened from gives the keyboard to the page', () => {
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    useLayout.setState({ ...showing(withActive(sessionTab(A))) });
    renderShell();
    const tab = within(chromeTabs()).getByRole('tab', { selected: true });
    act(() => tab.focus());
    act(() => useLayout.getState().setOverviewOpen(true));
    expect(document.activeElement).toBe(overviewPanel());
    act(() => useLayout.getState().openDestination(PAGE));
    expect(tab.closest('[inert]'), 'the opener is under the page').not.toBeNull();
    act(() => useLayout.getState().setOverviewOpen(false));
    expect(overviewPanel()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('region-page'));
  });

  // §N, the second table: an act of the person's that shows nothing finds no tab in front behind a page.
  it('⌥⌘U marks nothing unread behind a page, and marks the session once the page is left', () => {
    const fake = fakeClient({ 'session.update': undefined });
    offs.push(registerShellActions(fake.client));
    useSessions.setState({ records: new Map([[A, record(A)]]) });
    useLayout.setState({ ...showing(withActive(sessionTab(A))) });
    useLayout.getState().openDestination(PAGE);
    runAction('session.markUnread');
    expect(fake.invoked('session.update')).toEqual([]);
    useLayout.getState().closeDestination();
    runAction('session.markUnread');
    expect(fake.invoked('session.update')).toEqual([{ appSessionId: A, patch: { unread: true } }]);
  });

  // M6, decision 6 (the owner's answer to question 4): with a page open the acts on the side column only show. The page
  // is left and what was asked for ends in view.
  describe('the side column’s acts with a page open', () => {
    const inView = (toolId: string) => !useLayout.getState().regions.panel.collapsed && surfaceTabs(useLayout.getState(), A).some((tab) => tab.toolId === toolId);
    beforeEach(() => offs.push(registerShellActions(fakeClient({}).client)));

    it('a surface’s key for a tool in view behind the page leaves the page, and the tool stays in view', async () => {
      openSurface('terminal');
      renderShell();
      expect(inView('terminal')).toBe(true);
      act(() => useLayout.getState().openDestination(PAGE));
      const asked = usePanelHost.getState().focus;
      const inColumn = () => document.getElementById('region-panel')?.contains(document.activeElement) ?? false;
      act(() => runAction('surface.terminal'));
      expect(useLayout.getState().destination).toBeNull();
      expect(inView('terminal')).toBe(true);
      // UX wave U6b-5a (M1, decision 3): leaving the page is all it does: no tool is asked for the keyboard, and the
      // keyboard is where the page's close leaves it, outside the side column, also once two frames have passed
      expect(usePanelHost.getState().focus).toBe(asked);
      await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(inColumn()).toBe(false);
      // the control: with no page, hidden and shown again by the same key, the tool is asked and the keyboard goes in
      act(() => runAction('surface.terminal'));
      act(() => runAction('surface.terminal'));
      expect(usePanelHost.getState().focus).not.toBe(asked);
      await waitFor(() => expect(inColumn()).toBe(true));
    });

    it('Session cards with the card column placed behind the page leaves the page, and the column is still shown', () => {
      useSessions.setState({ records: new Map([[A, record(A)]]) });
      useLayout.setState({ ...showing(withActive(sessionTab(A))) });
      renderShell();
      expect(cardColumnNow(useLayout.getState(), window.innerWidth).shown).toBe(true);
      act(() => useLayout.getState().openDestination(PAGE));
      expect(cardColumnNow(useLayout.getState(), window.innerWidth)).toMatchObject({ placed: true, shown: false });
      act(() => runAction('panel.toggle'));
      expect(useLayout.getState().destination).toBeNull();
      expect(cardColumnNow(useLayout.getState(), window.innerWidth).shown).toBe(true);
    });
  });
});

// UX wave U4b (M2; docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, decisions 4 and 5, Interfaces
// B; the child's A18): a session's `/btw` card is the card column's foot while the column is drawn for that session, and
// lies over its pane's corner otherwise; it is drawn once, and a move (a remount) loses neither a start in flight nor its
// refusal. The foot is registered as the app registers it (`registerSidePane`).
describe('the /btw card’s place', () => {
  const B = at('app-b' as AppSessionId);
  let fake: FakeClient;
  const column = () => screen.queryByRole('complementary', { name: 'Session cards' });
  // the title bar by its mark: the card's own header is a banner to the role query too
  const cardsButton = () => within(document.querySelector<HTMLElement>('[data-toolbar]')!).getByRole('button', { name: 'Session cards' });
  const btwCards = () => [...document.querySelectorAll<HTMLElement>('[data-btw-card]')];
  // Each card drawn, in the document's order: its place and the question its field holds (which says whose it is).
  const drawn = () => btwCards().map((card) => [card.dataset.btwCard, card.querySelector('textarea')!.value]);
  const field = () => screen.getByRole('textbox', { name: 'Ask a side question' }) as HTMLTextAreaElement;
  const mount = () => {
    registerSidePane();
    return renderShell();
  };
  const opened = (id: AppSessionId, question: string) =>
    act(() => {
      openBtwCard(id);
      setBtwQuestion(id, question);
    });

  beforeEach(() => {
    resetSideQuestions();
    fake = fakeClient({ 'side.question.list': { exchanges: [] } });
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)]]) });
    useLayout.setState({ ...showing(withActive(sessionTab(A))) });
  });
  afterEach(() => {
    cleanup(); // while main still answers: what the cards hold is given back at the unmount
    vi.unstubAllGlobals();
    delete (window as { maws?: unknown }).maws;
  });

  it('with the cards turned off, the card is over the pane’s corner; on again, it is the column’s foot', async () => {
    mount();
    opened(A, 'for A');
    await userEvent.click(cardsButton());
    expect(column()).toBeNull();
    expect(drawn()).toEqual([['corner', 'for A']]);
    expect(region('main').contains(btwCards()[0])).toBe(true);
    await userEvent.click(cardsButton());
    expect(drawn()).toEqual([['foot', 'for A']]);
    expect(column()!.contains(btwCards()[0])).toBe(true);
  });

  it('a session the split’s floating card draws keeps its card inside that card, whatever the column shows', () => {
    const { resize } = installResizeObserver();
    const split: Strip = { ...EMPTY_STRIP, panes: [{ tabs: [sessionTab(A)], activeTabId: sessionTab(A).id }, { tabs: [sessionTab(B)], activeTabId: sessionTab(B).id }], focusedPane: 0 };
    useLayout.setState({ ...showing(split) });
    mount();
    act(() => useLayout.getState().floatSplit(sessionTab(B).id));
    resize(document.querySelector('[data-floating-layer]')!, { width: 900, height: 700 });
    opened(A, 'for A');
    opened(B, 'for B');
    // each card drawn, by its question: its place and whether it is inside the floating card
    const placed = () => btwCards().map((card) => [card.querySelector('textarea')!.value, card.dataset.btwCard, card.closest('[data-pane="card"]') !== null]).sort();
    expect(placed()).toEqual([
      ['for A', 'foot', false],
      ['for B', 'corner', true],
    ]);
    act(() => useLayout.getState().focusPane(1)); // the column stays the space's own session's
    expect(placed()).toEqual([
      ['for A', 'foot', false],
      ['for B', 'corner', true],
    ]);
    act(() => useLayout.getState().dockSplit());
    act(() => useLayout.getState().floatSplit(sessionTab(A).id)); // the session the column speaks of, floated
    resize(document.querySelector('[data-floating-layer]')!, { width: 900, height: 700 });
    expect(placed()).toEqual([
      ['for A', 'corner', true],
      ['for B', 'corner', false],
    ]);
  });

  it('a start in flight is kept through a move: Enter where the card now stands asks nothing more, and the start’s answer asks one side question', async () => {
    useSessions.setState({ engine: new Map([[A, status(A, { process: 'exited' })]]) });
    mount();
    opened(A, '');
    await userEvent.type(field(), 'More?{Enter}');
    expect(fake.invoked('session.acquire')).toHaveLength(1);
    await userEvent.click(cardsButton()); // the cards off: the card moves to the pane's corner
    expect(drawn()).toEqual([['corner', 'More?']]);
    await userEvent.type(field(), '{Enter}');
    await userEvent.click(cardsButton()); // and on: back at the column's foot
    expect(drawn()).toEqual([['foot', 'More?']]);
    await userEvent.type(field(), '{Enter}');
    while (fake.pending('session.acquire') > 0) await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: bareOf(A), launched: true, joined: false }));
    expect(fake.invoked('session.sideQuestion')).toEqual([{ appSessionId: bareOf(A), question: 'More?' }]);
    expect(fake.invoked('session.acquire')).toHaveLength(1);
  });

  it('a refused start still says why after a move to the corner, back to the foot, and after a fold', async () => {
    useSessions.setState({ engine: new Map([[A, status(A, { process: 'exited' })]]) });
    mount();
    opened(A, '');
    await userEvent.type(field(), 'More?{Enter}');
    await act(() => fake.reply('session.acquire', { status: 'missing_directory', appSessionId: bareOf(A), directory: '/invented/gone' }));
    const refusal = () => [btwCards()[0].dataset.btwCard, within(btwCards()[0]).getByRole('alert').textContent];
    expect(refusal()).toEqual(['foot', 'Directory not found: /invented/gone']);
    await userEvent.click(cardsButton());
    expect(refusal()).toEqual(['corner', 'Directory not found: /invented/gone']);
    await userEvent.click(cardsButton());
    expect(refusal()).toEqual(['foot', 'Directory not found: /invented/gone']);
    act(() => foldBtwCard(A));
    act(() => openBtwCard(A));
    expect(refusal()).toEqual(['foot', 'Directory not found: /invented/gone']);
    expect(fake.invoked('session.sideQuestion')).toEqual([]);
  });
});

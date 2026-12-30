// The sidebar's pages as tabs of a session (`PageTab.tsx`): the ways in, one tab for each page in a space, what a tab
// keeps for itself and across a restart, and that the page and the tab never change each other's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { DEFAULT_BOARD_VIEW } from '@shared/task-board/view';
import { fakeClient } from '../../../../test/support/fake-client';
import { FleetPage } from '../fleet-page/FleetPage';
import { FleetRow } from '../fleet-page/FleetRow';
import { useFleetLeft } from '../fleet-page/left';
import { enabledActions, runAction } from '../keymap/actions-runtime';
import { AddTabMenu } from '../main/AddTabMenu';
import { panelHost, registerPanelTool, resetPanelHost } from '../panel/host';
import { ToolBody } from '../panel/ToolBody';
import type { MachineRef } from '@shared/machine/ref';
import { useMachines } from '../stores/machines';
import { useLayout } from '../stores/layout';
import { placeOfTab, toolRefs } from '../stores/spaces';
import { resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { pinTask } from '../task-board/test-support/pin';
import { A, B, resetPanelStores } from '../test-support/panel';
import { openPageTab, pageToolId } from './open';
import { pageTools } from './PageTab';
import { connectPageActions, PageAsTab } from './ways';

const TOOL = pageToolId('taskBoard');
const layout = () => useLayout.getState();
const boards = (session: AppSessionId) => toolRefs(layout(), session).filter(({ toolId }) => toolId === TOOL);
const paramsOf = (session: AppSessionId) => layout().panelParams[boards(session)[0]!.id];
const task = (n: number, over: Partial<Parameters<typeof pinTask>[0]> = {}) => pinTask({ id: `t${n}`, state: 'open', class: 'needed', title: `Task ${n}`, ...over });
const board = (...tasks: ReturnType<typeof task>[]) => {
  const state = { on: true, seq: 1, counts: { open: tasks.length, blocking: 0 }, why: null, wakesMaws: false } as const;
  act(() => useTaskBoard.setState({ state, board: { ok: true, board: { v: 1, seq: 1, set: 9, tasks } } as never, open: tasks }));
};
const Tab = ({ session = A as AppSessionId }) => <ToolBody tab={boards(session)[0]!} appSessionId={session} visible />;
const open = (...args: Parameters<typeof openPageTab>) => act(() => openPageTab(...args));

beforeEach(() => {
  resetPanelStores();
  resetTaskBoardStore();
  for (const tool of pageTools) registerPanelTool(tool);
  window.maws = fakeClient({}).client as unknown as PreloadBridge;
  board(task(1), task(2));
  useFleetLeft.setState({ ...useFleetLeft.getInitialState(), part: 'tasks' }, true);
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('the ways in', () => {
  it('a press on the sidebar’s row opens the page, ⌘-click, a middle click and its menu a tab at the right of the session in front', async () => {
    const user = userEvent.setup();
    render(<FleetRow />);
    const row = screen.getByRole('button', { name: /^Fleet/ });
    await user.click(row);
    expect([layout().destination, boards(A)]).toEqual([{ kind: 'taskBoard', task: null }, []]);
    fireEvent.click(row, { metaKey: true });
    expect([layout().destination, boards(A).length, placeOfTab(layout(), A, boards(A)[0]!.id)]).toEqual([null, 1, 'side']);
    fireEvent(row, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(boards(A), 'one in a space').toHaveLength(1);
    await act(() => panelHost.closeTab(boards(A)[0]!.id));
    await user.pointer({ target: row, keys: '[MouseRight]' });
    await user.click(await screen.findByRole('menuitem', { name: 'Open as a tab' }));
    expect(boards(A)).toHaveLength(1);
  });

  it('the control on the page opens it as it stands: at its task, with its filters', () => {
    const view = { ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'oldest' as const } } as typeof DEFAULT_BOARD_VIEW;
    act(() => useTaskBoard.setState({ view }));
    act(() => layout().openDestination({ kind: 'taskBoard', task: 't2' }));
    render(<PageAsTab destination={layout().destination!} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open as a tab' }));
    expect(layout().destination, 'the page gives way to it').toBeNull();
    expect(paramsOf(A)).toEqual({ at: { kind: 'taskBoard', task: 't2' }, state: { view: { version: 1, ...view }, inbox: { project: null, kind: 'tasks' } } });
  });

  it('the control on the page takes what is searched for there with it, over what the tab was left at', () => {
    const find = (words: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: words } });
    open('taskBoard');
    const tab = render(<Tab />);
    fireEvent.click(screen.getByRole('button', { name: /^Tasks/ }));
    find('Task 1');
    tab.unmount();
    act(() => layout().openDestination({ kind: 'taskBoard', task: null }));
    const page = render(<><FleetPage task={null} /><PageAsTab destination={layout().destination!} /></>);
    find('Task 2');
    fireEvent.click(screen.getByRole('button', { name: 'Open as a tab' }));
    page.unmount();
    render(<Tab />);
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('Task 2');
    cleanup();
    render(<FleetPage task={null} />);
    expect(screen.getByRole<HTMLInputElement>('searchbox').value, 'the page starts again').toBe('');
  });

  it('the “+” of either row lists it under the tools, apart, and not once the space has it', async () => {
    const user = userEvent.setup();
    render(<AddTabMenu place="main" pane={0} />);
    await user.click(screen.getByRole('button', { name: 'Add a tool' }));
    await user.click(within(screen.getByRole('group', { name: 'Pages' })).getByRole('menuitem', { name: 'Fleet' }));
    expect(placeOfTab(layout(), A, boards(A)[0]!.id)).toBe('main');
    await user.click(screen.getByRole('button', { name: 'Add a tool' }));
    expect(screen.queryByRole('menuitem', { name: 'Fleet' })).toBeNull();
  });

  it('the palette’s row is there while a session is in front', () => {
    const off = connectPageActions();
    expect(enabledActions()).toContain('page.taskBoard');
    act(() => runAction('page.taskBoard'));
    expect(boards(A)).toHaveLength(1);
    act(() => useLayout.setState({ shown: null }));
    expect(enabledActions()).not.toContain('page.taskBoard');
    off();
  });

  it('with no session in front there is none, and ⌘-click opens the page', () => {
    useLayout.setState({ shown: null });
    render(<><FleetRow /><PageAsTab destination={{ kind: 'taskBoard', task: null }} /></>);
    expect(screen.queryByRole('button', { name: 'Open as a tab' })).toBeNull();
    const row = screen.getByRole('button', { name: /^Fleet/ });
    fireEvent.contextMenu(row);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(row, { metaKey: true });
    expect(layout().destination).toEqual({ kind: 'taskBoard', task: null });
  });
});

describe('the tab', () => {
  const card = (n: number) => screen.queryByRole('heading', { name: `Task ${n}` });
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const at = (task: string | null) => expect(paramsOf(A)).toMatchObject({ at: { kind: 'taskBoard', task } });

  it('goes to a task and back by itself: the page stays where it was, and so does another session’s tab', () => {
    open('taskBoard');
    render(<Tab />);
    press(/^Tasks/);
    fireEvent.click(document.querySelector('[data-task-row="t1"] button')!);
    expect(card(1)).not.toBeNull();
    expect(layout().destination).toBeNull();
    at('t1');
    act(() => useLayout.setState({ shown: B }));
    open('taskBoard');
    expect(paramsOf(B)).toEqual({ at: { kind: 'taskBoard', task: null } });
    at('t1');
    press('Close');
    at(null);
  });

  it('goes back by Esc, the keyboard with it', () => {
    open('taskBoard', { at: { kind: 'taskBoard', task: 't2' } });
    render(<Tab />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    at(null);
    expect(document.querySelector('[data-page-tab]')!.contains(document.activeElement)).toBe(true);
  });

  it('comes back after a restart at its task with its filters, and at the start for a stored value it cannot read', () => {
    const view = { ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, filters: { project: null, class: 'needed', tag: null } } } as typeof DEFAULT_BOARD_VIEW;
    act(() => useTaskBoard.setState({ view }));
    open('taskBoard', { at: { kind: 'taskBoard', task: 't2' }, like: 'page' });
    const stored = paramsOf(A);
    const restart = () => {
      resetPanelHost();
      for (const tool of pageTools) registerPanelTool(tool);
      return pageTools[0]!.createState({ appSessionId: A, session: null, instanceId: boards(A)[0]!.id, params: layout().panelParams[boards(A)[0]!.id] as never, restored: true });
    };
    expect(restart().at.getState().to).toEqual({ kind: 'taskBoard', task: 't2' });
    open('taskBoard');
    expect(paramsOf(A), 'nothing lost by coming back').toEqual(stored);
    act(() => layout().setPanelParams(boards(A)[0]!.id, { at: { kind: 'library' }, state: 7 }));
    expect(restart().at.getState().to).toEqual({ kind: 'taskBoard', task: null });
  });

  it('keeps its search while it is behind another tab, and draws nothing while the page covers it', () => {
    open('taskBoard');
    const drawn = render(<Tab />);
    press(/^Tasks/);
    fireEvent.change(document.querySelector('[data-page-tab] input')!, { target: { value: 'Task 2' } });
    expect(document.querySelectorAll('[data-task-row]')).toHaveLength(1);
    drawn.unmount();
    render(<Tab />);
    expect(document.querySelectorAll('[data-task-row]')).toHaveLength(1);
    act(() => layout().openDestination({ kind: 'taskBoard', task: null }));
    expect(document.querySelector('[data-page-tab]')).toBeNull();
    render(<FleetPage task={null} />);
    expect(document.querySelectorAll('[data-task-row]'), 'the page has its own search').toHaveLength(2);
  });
});

it('one machine’s page opened in another’s tab begins anew: what was unfolded and read of the first stays with it', async () => {
  const [ONE, TWO] = ['StudioMachineRef000000', 'MiniMachineRef00000000'] as MachineRef[];
  useMachines.getState().applyRoster([ONE, TWO].map((ref) => ({ ref: ref!, name: ref!.slice(0, 4), local: false, state: 'up', since: '2026-12-30T10:00:00Z', generation: 1, owner: true })));
  const fake = fakeClient({});
  window.maws = fake.client as unknown as PreloadBridge;
  open('machine', { at: { kind: 'machine', ref: ONE! } });
  render(<ToolBody tab={toolRefs(layout(), A).find(({ toolId }) => toolId === pageToolId('machine'))!} appSessionId={A} visible />);
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: /Owners, who may use it/ })));
  expect(fake.invoked('org.view')).toHaveLength(1);
  open('machine', { at: { kind: 'machine', ref: TWO! } });
  expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('Mini');
  expect(screen.getByRole('button', { name: /Owners, who may use it/ }).getAttribute('aria-expanded')).toBe('false');
  expect(fake.invoked('org.view')).toHaveLength(1);
});

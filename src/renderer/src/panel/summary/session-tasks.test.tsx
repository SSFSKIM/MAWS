// The card of a session's open tasks for the person (./SessionTasks.tsx) in the card column: which tasks are the
// session's, by the identity the board records, and what a person sees and presses.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { boardItemsOf } from '@shared/attention/board-item';
import type { BoardTask } from '@shared/task-board/model';
import { item, record, remoteRow, T0 } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { queryClient } from '../../ipc/query';
import { pageTools } from '../../pages/PageTab';
import { registerPanelTool } from '../host';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useSessions, type ListedSession } from '../../stores/sessions';
import { resetTaskBoardStore, useTaskBoard } from '../../stores/task-board';
import { pinTask } from '../../task-board/test-support/pin';
import { A, B, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { Summary } from './Summary';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MINE = uuid(1);
const EARLIER = uuid(2);
const OTHER = uuid(3);
const task = (n: number, over: Partial<Omit<BoardTask, 'target'>> = {}, session = MINE, state: BoardTask['target']['state'] = 'running') =>
  pinTask({ id: `t${n}`, state: 'open', class: 'needed', due: null, title: `Task ${n}`, deferred: null, ...over, target: { session, state } });
const board = (...tasks: BoardTask[]) => act(() => useTaskBoard.setState({ state: { on: true, seq: 1, counts: null, why: null, wakesMaws: false }, open: tasks }));
const sessions = (...records: [AppSessionId, Partial<SessionRecord>][]) =>
  act(() => useSessions.setState((s) => ({ records: new Map(records.map(([id, over]) => [id, record(id, over)])), recordsVersion: s.recordsVersion + 1 })));
const mount = (id: AppSessionId = A) => render(<QueryClientProvider client={queryClient}><Summary appSessionId={id} /></QueryClientProvider>);
const card = () => screen.queryByRole('region', { name: 'Tasks for you' });
const lines = () => within(card()!).getAllByRole('button').map((button) => button.textContent);

beforeEach(() => {
  resetPanelStores();
  resetTaskBoardStore();
  useAttention.setState((s) => ({ bySession: new Map(), version: s.version + 1 }));
  useSessions.setState({ listed: new Map() });
  useLayout.setState({ destination: null });
  sessions([A, { engineSessionId: MINE as SessionId }], [B, { engineSessionId: OTHER as SessionId }]);
  window.maws = preloadOf(fakeClient({ 'git.unwatch': undefined }));
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  resetTaskBoardStore();
});

describe('what it lists', () => {
  it('stands only while the session has open tasks, of every class in the board’s order, with number, title and class', () => {
    mount();
    expect(card()).toBeNull();
    board(task(12, { class: 'optional' }), task(7), task(164, { class: 'blocking' }), task(9, {}, OTHER));
    expect(within(card()!).getByRole('heading').textContent).toBe('Tasks for you 3');
    expect(lines()).toEqual(['t164Task 164Blocking', 't7Task 7Needed', 't12Task 12Optional'].map((line) => expect.stringMatching(new RegExp(line.replace(/^(t\d+)(Task \d+)(\w+)$/, '^$1\\s*$2\\s*$3$')))));
    board();
    expect(card()).toBeNull();
  });

  it('leaves out done, declined, withdrawn and deferred tasks', () => {
    mount();
    board(task(1, { state: 'done' }), task(2, { state: 'declined' }), task(3, { state: 'withdrawn' }), task(4, { deferred: { until: '2099-01-01', at: '2026-01-01T00:00:00.000Z', via: 'maws' } as never }));
    expect(card()).toBeNull();
  });

  it('shows four and says how many more, which opens the Tasks page', () => {
    mount();
    board(...[1, 2, 3, 4, 5, 6].map((n) => task(n)));
    expect(lines()).toHaveLength(5);
    fireEvent.click(within(card()!).getByRole('button', { name: /^2 more/ }));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
  });

  it('a press opens that task on the Tasks page', () => {
    mount();
    board(task(163), task(164));
    fireEvent.click(within(card()!).getByRole('button', { name: /t164.*Task 164.*Needed/ }));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't164' });
  });

  it('a press opens that task beside the chat where the board can be a tab', () => {
    for (const tool of pageTools) registerPanelTool(tool);
    mount();
    board(task(163), task(164));
    fireEvent.click(within(card()!).getByRole('button', { name: /t164/ }));
    const { destination, panelParams } = useLayout.getState();
    expect([destination, Object.values(panelParams)]).toEqual([null, [{ at: { kind: 'taskBoard', task: 't164' } }]]);
  });

  it('leaves out a blocking task the “Waiting for you” card shows, and no other', () => {
    const asked = [task(1, { class: 'blocking' }), task(2, { class: 'blocking' }), task(3)];
    const items = boardItemsOf({ v: 1, seq: 1, tasks: [asked[0]!] }, () => A).get(A)!.map((one) => ({ ...one, id: addressOf(TEST_MACHINE, one.id) }));
    useAttention.setState((s) => ({ bySession: new Map([[A, [...items, item(A, 'permission', T0)]]]), version: s.version + 1 }));
    mount();
    board(...asked);
    expect(lines().map((line) => /^t\d+/.exec(line!)![0])).toEqual(['t2', 't3']);
  });
});

describe('whose it is', () => {
  it('is told by the asking session’s identity, running or not, never by a name', () => {
    sessions([A, { engineSessionId: MINE as SessionId, title: { text: 'web', source: 'user' } as never }], [B, { engineSessionId: OTHER as SessionId, title: { text: 'web', source: 'user' } as never }]);
    mount(B);
    board(task(1), task(2, {}, OTHER, 'stopped'), task(3, {}, OTHER, 'gone'), task(4, {}, OTHER, 'ended'));
    expect(lines()).toHaveLength(3);
  });

  it('follows a session that went on under a new id, and stays with the original of a fork', () => {
    sessions([A, { engineSessionId: MINE as SessionId, continuedFrom: [EARLIER as SessionId] }], [B, { engineSessionId: OTHER as SessionId, lineage: { kind: 'fork', parentAppSessionId: A, parentEngineSessionId: MINE as SessionId, openedBy: 'fork' } }]);
    const view = mount();
    board(task(1, {}, EARLIER), task(2));
    expect(lines()).toHaveLength(2);
    view.unmount();
    mount(B);
    expect(card()).toBeNull();
  });

  it('a session only listed is known by the engine session its listing names', () => {
    const id = addressOf(OTHER_MACHINE, MINE) as AppSessionId;
    sessions();
    act(() => useSessions.setState({ listed: new Map([[id, { ...remoteRow(OTHER_MACHINE, MINE, { lane: 'A' }), appId: id } as ListedSession]]) }));
    mount(id);
    board(task(1));
    expect(lines()).toHaveLength(1);
  });

  it('shows nothing while the board is off', () => {
    mount();
    board(task(1));
    act(() => useTaskBoard.setState({ state: { on: false } }));
    expect(card()).toBeNull();
  });
});

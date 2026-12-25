// The window's store of the Task Board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q4, Q5): the
// state read once the link is ready and taken from every change; the page's reads while it is open, at its opening, at
// each change that moved the store, every BOARD_SHOWN_MS while visible; the closed tasks while their tab shows; one task
// where the snapshot does not hold it and after an act; and what is current, by the link's generation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardTask, TaskRead } from '@shared/task-board/model';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { daemonLink } from '../test-support/daemon-link';
import { pinTask } from '../task-board/test-support/pin';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import { AGAIN_MS, BOARD_SHOWN_MS, chosenOf, connectTaskBoard, resetTaskBoardStore, taskBoard, useTaskBoard } from './task-board';

const ON = (seq: number, counts = { open: 2, blocking: 1 }, wakesMaws = false): BoardState => ({ on: true, seq, counts, why: null, wakesMaws });
const OFF: BoardState = { on: false };
const read = (tasks: BoardTask[], seq: number): BoardRead => ({ ok: true, board: { v: 1, seq, tasks } });
const T1 = pinTask({}, 't1');
const T2 = pinTask({}, 't2');
const DONE = pinTask({ state: 'done' }, 't1');
const taskRead = (task: BoardTask, seq: number): TaskRead => ({ ok: true, seq, task });
const s = () => useTaskBoard.getState();

let fake: FakeClient;
let off: () => void;
let visible: boolean;
let shown: (() => void) | null;

// Connected and linked: the machines' states answered the daemon's link up and the state read answered `state`
async function linked(state: BoardState = ON(3)): Promise<void> {
  await fake.reply('machines.list', daemonLink(true));
  await fake.reply('taskBoard.state', state);
}

beforeEach(() => {
  resetTaskBoardStore();
  fake = fakeClient();
  visible = true;
  shown = null;
  off = connectTaskBoard(fake.client, { visible: () => visible, watchVisibility: (listener) => ((shown = listener), () => (shown = null)) });
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

describe('the state', () => {
  it('subscribes first, asks the machines’ states, and reads the state once the link to this machine’s daemon is ready', async () => {
    expect(fake.calls).toEqual(['on taskBoard.changed', 'on machines.changed', 'invoke machines.list']);
    await fake.reply('machines.list', daemonLink(false));
    expect(fake.pending('taskBoard.state'), 'not before the link is ready').toBe(0);
    fake.event('machines.changed', daemonLink(true));
    expect(fake.pending('taskBoard.state')).toBe(1);
    await fake.reply('taskBoard.state', ON(3));
    expect(s().state).toEqual(ON(3));
    expect(fake.pending('taskBoard.board'), 'the page is not open: nothing but the state').toBe(0);
  });

  it('takes every change heard, and a state read answered after a change is not applied over it', async () => {
    await fake.reply('machines.list', daemonLink(true));
    fake.event('taskBoard.changed', ON(4));
    await fake.reply('taskBoard.state', ON(3));
    expect(s().state).toEqual(ON(4));
    fake.event('taskBoard.changed', OFF);
    expect(s().state).toEqual(OFF);
    fake.event('taskBoard.changed', ON(9), OTHER_MACHINE); // another machine's board is not this window's
    expect(s().state).toEqual(OFF);
  });

  it('reads the state again each time the link is ready after it was not, and only then', async () => {
    await linked();
    fake.event('machines.changed', daemonLink(true)); // up still, as main says at every machine's change
    expect(fake.pending('taskBoard.state')).toBe(0);
    fake.event('machines.changed', daemonLink(false));
    expect(s().live).toBeNull();
    fake.event('machines.changed', daemonLink(true));
    expect(fake.pending('taskBoard.state')).toBe(1);
  });
});

describe('the page’s reads', () => {
  it('reads nothing of the board with the page closed or the board off', async () => {
    await linked(OFF);
    taskBoard.show({ task: null });
    expect(fake.pending('taskBoard.board')).toBe(0);
    taskBoard.show(null);
    fake.event('taskBoard.changed', ON(4));
    expect(fake.pending('taskBoard.board'), 'on, the page closed').toBe(0);
  });

  it('reads the snapshot at the page’s opening, and again at a change that moved the store’s seq', async () => {
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T1, T2], 3));
    expect(s().board).toEqual(read([T1, T2], 3));
    fake.event('taskBoard.changed', ON(4)); // a write that moves no count, a `seen` or a `shown`
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([T1, T2], 4));
    fake.event('taskBoard.changed', { on: true, seq: 4, counts: null, why: 'failed', wakesMaws: false }); // a read failing: nothing new to read
    fake.event('taskBoard.changed', ON(4)); // and recovering, nothing written
    fake.event('taskBoard.changed', ON(4, { open: 1, blocking: 0 })); // the seq applied, whatever its counts say
    expect(fake.pending('taskBoard.board')).toBe(0);
  });

  // perf-under-load M7 (board 951): a read that finds the board as it was keeps the snapshot, so nothing re-derives
  it('keeps the snapshot it holds when a read answers the same board, and takes one that differs', async () => {
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T1, T2], 3));
    const held = s().board;
    fake.event('taskBoard.changed', ON(4));
    await fake.reply('taskBoard.board', read([T1, T2], 3));
    expect(s().board).toBe(held);
    fake.event('taskBoard.changed', ON(5));
    await fake.reply('taskBoard.board', read([T1], 5));
    expect(s().board).toEqual(read([T1], 5));
  });

  it('reads every BOARD_SHOWN_MS while the window is visible and the page open, and once when it is shown again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); // the fake client settles on a real timeout
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T1], 3));
    vi.advanceTimersByTime(BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([T1], 3));
    visible = false;
    vi.advanceTimersByTime(3 * BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.board'), 'hidden: the interval passes').toBe(0);
    visible = true;
    shown!();
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([T1], 3));
    taskBoard.show(null);
    vi.advanceTimersByTime(3 * BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.board'), 'closed: no interval').toBe(0);
  });

  it('keeps one read in flight and one queued, and applies no answer older than one applied', async () => {
    await linked();
    taskBoard.show({ task: null });
    fake.event('taskBoard.changed', ON(4));
    fake.event('taskBoard.changed', ON(5));
    fake.event('taskBoard.changed', ON(6));
    expect(fake.pending('taskBoard.board'), 'the queued ones are one').toBe(1);
    await fake.reply('taskBoard.board', read([T1], 3));
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([T1, T2], 6));
    expect(s().board).toEqual(read([T1, T2], 6));
    expect(fake.pending('taskBoard.board')).toBe(0);
  });

  it('reads the closed tasks while their tab shows, at its showing and at each change', async () => {
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T2], 3));
    expect(fake.pending('taskBoard.closed')).toBe(0);
    taskBoard.showClosed(true);
    await fake.reply('taskBoard.closed', read([DONE], 3));
    expect(s().closed).toEqual(read([DONE], 3));
    fake.event('taskBoard.changed', ON(4));
    expect(fake.pending('taskBoard.closed')).toBe(1);
    await fake.reply('taskBoard.closed', read([DONE], 4));
    taskBoard.showClosed(false);
    fake.event('taskBoard.changed', ON(5));
    expect(fake.pending('taskBoard.closed')).toBe(0);
  });

  it('reads the closed tasks again every BOARD_SHOWN_MS while their tab shows and they were not listed, by the wire or by sminos', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); // the fake client settles on a real timeout
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T2], 3));
    taskBoard.showClosed(true);
    await fake.fail('taskBoard.closed', 'no answer in time', 'timeout');
    vi.advanceTimersByTime(BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.closed'), 'the wire did not answer').toBe(1);
    await fake.reply('taskBoard.board', read([T2], 3));
    await fake.reply('taskBoard.closed', { ok: false, why: 'failed', detail: 'The closed tasks were too many to read.' });
    vi.advanceTimersByTime(BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.closed'), 'sminos could not list them').toBe(1);
    await fake.reply('taskBoard.board', read([T2], 3));
    await fake.reply('taskBoard.closed', read([DONE], 3));
    vi.advanceTimersByTime(BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.closed'), 'listed: read again at a change, not at the interval').toBe(0);
  });

  it('reads the page’s task where the snapshot does not hold it, after each snapshot read, and a task after an act on it', async () => {
    await linked();
    taskBoard.show({ task: 't2' });
    await fake.reply('taskBoard.board', read([T2], 3));
    expect(fake.pending('taskBoard.task'), 'the snapshot holds it').toBe(0);
    taskBoard.show({ task: 't1' });
    expect(fake.invoked('taskBoard.task')).toEqual([{ task: 't1' }]);
    await fake.reply('taskBoard.task', taskRead(DONE, 3));
    expect(chosenOf(s(), 't1')).toEqual({ task: DONE, seq: 3 });
    fake.event('taskBoard.changed', ON(4)); // a `shown` for its outcome: no count moved
    await fake.reply('taskBoard.board', read([T2], 4));
    expect(fake.invoked('taskBoard.task')).toHaveLength(2);
    await fake.reply('taskBoard.task', taskRead(pinTask({ state: 'done', title: 'shown since' }, 't1'), 4));
    expect(chosenOf(s(), 't1')).toMatchObject({ seq: 4, task: { title: 'shown since' } });
    taskBoard.acted('t2');
    expect(fake.invoked('taskBoard.task').at(-1)).toEqual({ task: 't2' });
  });

  // A snapshot that did not read (sminos's own word that it could not list, a list past the command's output bound among
  // them, or a read the wire did not answer) holds no task: the page's task is read through the task lane, as a closed
  // task's is
  it('reads the page’s task through its lane where the snapshot could not be read, and not before the first snapshot is in', async () => {
    const asked = () => (fake.invoked('taskBoard.task') as { task: string }[]).map((input) => input.task);
    await linked();
    taskBoard.show({ task: 't1' });
    expect(fake.pending('taskBoard.task'), 'the opening’s snapshot is out: it may hold it').toBe(0);
    await fake.reply('taskBoard.board', { ok: false, why: 'failed', detail: 'The board’s list was too long to read.' });
    expect(asked()).toEqual(['t1']);
    await fake.reply('taskBoard.task', taskRead(T1, 3));
    expect(chosenOf(s(), 't1')).toEqual({ task: T1, seq: 3 });
    expect(taskBoard.current('t1'), 'read in this generation: it offers its acts').toBe(true);
    taskBoard.show({ task: 't2' }); // chosen from Needs you, the Overview or a saved page
    expect(asked()).toEqual(['t1', 't2']);
    await fake.reply('taskBoard.task', taskRead(T2, 3));
    expect(chosenOf(s(), 't2')).toEqual({ task: T2, seq: 3 });
  });

  it('reads the page’s task through its lane where the wire did not answer the snapshot', async () => {
    await linked();
    taskBoard.show({ task: 't1' });
    await fake.fail('taskBoard.board', 'the services are away', 'host_unavailable');
    expect(fake.invoked('taskBoard.task')).toEqual([{ task: 't1' }]);
  });

  it('says why a task could not be read, and that the store holds none', async () => {
    await linked();
    taskBoard.show({ task: 't9' });
    await fake.reply('taskBoard.board', read([T1], 3));
    await fake.fail('taskBoard.task', 'no answer in time', 'timeout');
    expect(chosenOf(s(), 't9')).toEqual({ trouble: 'failed' });
    taskBoard.acted('t9');
    await fake.reply('taskBoard.task', { ok: true, task: null });
    expect(chosenOf(s(), 't9')).toBe('none');
  });

  it('keeps one task read out for the window: a newer choice takes a waiting one’s place, a choice no longer the page’s goes unread, and an act’s read back goes first, then the choice', async () => {
    const asked = () => (fake.invoked('taskBoard.task') as { task: string }[]).map((input) => input.task);
    const answerTask = (id: string) => fake.reply('taskBoard.task', taskRead(pinTask({ state: 'done', id }), 3)); // the pin's t1 under another id
    await linked();
    taskBoard.show({ task: 't3' });
    await fake.reply('taskBoard.board', read([T1], 3));
    expect(asked()).toEqual(['t3']); // held
    for (const id of ['t4', 't5', 't6']) taskBoard.show({ task: id });
    expect(fake.pending('taskBoard.task'), 'one out while the lookup is held').toBe(1);
    await answerTask('t3');
    expect(asked(), 'the newest choice alone').toEqual(['t3', 't6']);

    taskBoard.show({ task: 't7' }); // queued behind t6
    taskBoard.show({ task: 't1' }); // the snapshot holds it: no read of its own
    await answerTask('t6');
    expect(asked(), 't7 is no longer the page’s task').toEqual(['t3', 't6']);
    expect(fake.pending('taskBoard.task')).toBe(0);

    taskBoard.show({ task: 't8' });
    taskBoard.acted('t2'); // an act on t2 answered, waiting behind t8
    taskBoard.show({ task: 't9' }); // a choice made meanwhile waits behind the act's read back
    await answerTask('t8');
    expect(asked(), 'the act’s read back first').toEqual(['t3', 't6', 't8', 't2']);
    await answerTask('t2');
    expect(asked(), 'then the choice, with no timer and no change of the store').toEqual(['t3', 't6', 't8', 't2', 't9']);
    await answerTask('t9');
    expect(fake.pending('taskBoard.task')).toBe(0);
  });

  it('keeps the board as it was when a read is not had, and says why', async () => {
    await linked();
    taskBoard.show({ task: null });
    await fake.reply('taskBoard.board', read([T1], 3));
    fake.event('taskBoard.changed', ON(4));
    await fake.fail('taskBoard.board', 'the services are away', 'host_unavailable');
    expect(s().board).toEqual(read([T1], 3));
    expect(s().trouble).toBe('unavailable');
  });
});

describe('a card, and whether it is current (Q5)', () => {
  it('makes every task not current when the link leaves ready, the board staying; a read of the new generation makes it current again', async () => {
    await linked();
    taskBoard.show({ task: 't1' });
    await fake.reply('taskBoard.board', read([T1], 3));
    expect(taskBoard.current('t1')).toBe(true);
    fake.event('machines.changed', daemonLink(false)); // the daemon's link alone: the engine host stays ready
    expect(taskBoard.current('t1')).toBe(false);
    expect(s().board).toEqual(read([T1], 3));
    fake.event('machines.changed', daemonLink(true));
    expect(taskBoard.current('t1'), 'back, and its first read held').toBe(false);
    await fake.reply('taskBoard.state', ON(3));
    await fake.reply('taskBoard.board', read([T1], 3));
    expect(taskBoard.current('t1')).toBe(true);
  });

  it('never makes current a read started before the link was lost, whenever it lands', async () => {
    await linked();
    taskBoard.show({ task: null });
    fake.event('taskBoard.changed', ON(4));
    await fake.reply('taskBoard.board', read([T1], 3)); // the opening's read
    expect(fake.pending('taskBoard.board')).toBe(1); // the change's, still out
    fake.event('machines.changed', daemonLink(false));
    fake.event('machines.changed', daemonLink(true));
    await fake.reply('taskBoard.board', read([T1], 4), 0); // the old generation's read lands first
    expect(s().board).toEqual(read([T1], 4));
    expect(taskBoard.current('t1')).toBe(false);
    await fake.reply('taskBoard.state', ON(4));
    await fake.reply('taskBoard.board', read([T1], 4)); // the new generation's
    expect(taskBoard.current('t1')).toBe(true);
  });

  it('reads nothing while the link is not ready', async () => {
    await linked();
    fake.event('machines.changed', daemonLink(false));
    taskBoard.show({ task: 't1' });
    taskBoard.showClosed(true);
    taskBoard.acted('t1');
    expect([fake.pending('taskBoard.board'), fake.pending('taskBoard.closed'), fake.pending('taskBoard.task')]).toEqual([0, 0, 0]);
  });
});

// The Task Board's B6, M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27, W16, W17): the app
// keeps the whole view, its filters and its sort, under the layout key `taskBoard.view`, and never the search
describe('the view', () => {
  const CHOSEN: BoardView = { open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'newest' }, closed: { filters: { project: null, class: null, tag: 'fare' }, sort: 'oldest' } };

  it('is read once, from taskBoard.view, when the page first opens; what was kept is the window’s view', async () => {
    expect(s().view).toEqual(DEFAULT_BOARD_VIEW);
    expect(fake.invoked('layout.get'), 'nothing read before the page opens').toEqual([]);
    taskBoard.show({ task: null });
    taskBoard.show(null);
    taskBoard.show({ task: 't1' });
    expect(fake.invoked('layout.get')).toEqual([{ key: 'taskBoard.view' }]);
    await fake.reply('layout.get', { value: { version: 1, ...CHOSEN } });
    expect(s().view).toEqual(CHOSEN);
  });

  it('nothing kept, a value of another shape, or a read not answered, is the default view', async () => {
    for (const kept of [null, { version: 1, ...CHOSEN, search: 'proof' }, { ...CHOSEN }]) {
      resetTaskBoardStore();
      off();
      off = connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} });
      taskBoard.show({ task: null });
      await fake.reply('layout.get', { value: kept });
      expect(s().view, JSON.stringify(kept)).toEqual(DEFAULT_BOARD_VIEW);
    }
    resetTaskBoardStore();
    off();
    off = connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} });
    taskBoard.show({ task: null });
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fake.fail('layout.get', 'the layout could not be read');
    expect(s().view).toEqual(DEFAULT_BOARD_VIEW);
    expect(failed).toHaveBeenCalledTimes(1);
    failed.mockRestore();
  });

  it('a view chosen is the window’s at once and is written whole under taskBoard.view; one chosen before the read answered wins', async () => {
    taskBoard.show({ task: null });
    taskBoard.setView(CHOSEN);
    expect(s().view).toEqual(CHOSEN);
    expect(fake.invoked('layout.set')).toEqual([{ key: 'taskBoard.view', value: { version: 1, ...CHOSEN } }]);
    await fake.reply('layout.get', { value: { version: 1, ...DEFAULT_BOARD_VIEW, open: { ...DEFAULT_BOARD_VIEW.open, sort: 'due' } } });
    expect(s().view, 'the person’s choice stands').toEqual(CHOSEN);
  });
});

// Sessions' surfaces outside the page (a session's tasks on its cards, the task numbers in its messages)
describe('a session’s surfaces, watching with the page closed', () => {
  it('reads the snapshot once where it is stale, then at each change heard; never on an interval, nor a second time for a second watcher', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const release = taskBoard.watch(); // before the link: a surface mounts before the app connects
    await linked();
    await fake.reply('taskBoard.board', read([T1, T2], 3));
    expect(s().open.map((task) => task.id)).toEqual(['t1', 't2']);
    expect(fake.pending('taskBoard.closed'), 'the closed tasks are not a card’s').toBe(0);
    const second = taskBoard.watch();
    release();
    second();
    const again = taskBoard.watch();
    vi.advanceTimersByTime(3 * BOARD_SHOWN_MS);
    expect(fake.pending('taskBoard.board'), 'held still').toBe(0);
    fake.event('taskBoard.changed', ON(4));
    await fake.reply('taskBoard.board', read([T2], 4));
    expect(s().open.map((task) => task.id)).toEqual(['t2']);
    fake.event('taskBoard.changed', ON(4, { open: 0, blocking: 0 })); // no write: a deferral’s day, an asker that moved
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([], 4));
    again();
    fake.event('taskBoard.changed', ON(5));
    expect(fake.pending('taskBoard.board'), 'nobody watches').toBe(0);
    taskBoard.watch();
    expect(fake.pending('taskBoard.board'), 'stale since').toBe(1);
  });

  it('tries a read that failed again, with no page open', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    taskBoard.watch();
    const link = linked();
    await vi.advanceTimersByTimeAsync(0);
    await link;
    const failed = fake.fail('taskBoard.board');
    await vi.advanceTimersByTimeAsync(0);
    await failed;
    expect(s().trouble).toBe('failed');
    await vi.advanceTimersByTimeAsync(AGAIN_MS[0]);
    expect(fake.pending('taskBoard.board')).toBe(1);
  });

  it('reads nothing while the window is hidden, and once when it is shown', async () => {
    taskBoard.watch();
    await linked();
    await fake.reply('taskBoard.board', read([T1], 3));
    visible = false;
    fake.event('taskBoard.changed', ON(4));
    fake.event('taskBoard.changed', ON(5));
    expect(fake.pending('taskBoard.board')).toBe(0);
    visible = true;
    shown!();
    expect(fake.pending('taskBoard.board')).toBe(1);
    await fake.reply('taskBoard.board', read([T1], 5));
    shown!();
    expect(fake.pending('taskBoard.board'), 'nothing changed since').toBe(0);
  });

  it('keeps the open tasks through a read that could not be answered', async () => {
    taskBoard.watch();
    await linked();
    await fake.reply('taskBoard.board', read([T1], 3));
    fake.event('taskBoard.changed', ON(4));
    await fake.reply('taskBoard.board', { ok: false, why: 'failed', detail: '' });
    expect(s().open).toEqual([T1]);
  });

  it('knows every task by its number, a closed one too, reading the closed list again only after a change nobody watched', async () => {
    taskBoard.watch({ closed: true });
    await linked();
    await fake.reply('taskBoard.board', read([T2], 3));
    await fake.reply('taskBoard.closed', read([DONE], 3));
    expect([...s().titles.keys()].sort()).toEqual(['t1', 't2']);
    fake.event('taskBoard.changed', ON(4));
    expect(fake.pending('taskBoard.closed')).toBe(0);
    const held = s().titles;
    await fake.reply('taskBoard.board', read([], 4)); // t2 closed: it was read, so it is known still
    expect(s().titles).toBe(held);
    expect(held.get('t2')).toBe(T2.title);
    visible = false;
    fake.event('taskBoard.changed', ON(6)); // a task may have opened and closed unread
    visible = true;
    shown!();
    expect(fake.pending('taskBoard.closed')).toBe(1);
  });
});

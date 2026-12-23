// The board's store (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12; P8, P17, P21): when the page
// reads the snapshot, the closed tasks and one task; what `on` says; what a pairing's end leaves. What a card is drawn
// from and whether it is current is src/shared/task-board/reads.test.ts's and ./wiring.test.ts's. Over a stand-in of
// the page's requests whose answers the test holds and releases.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardRead } from '@shared/task-board/model';
import { EMPTY_BOARD_MEMORY } from '../../../../src/renderer/src/task-board';
import { PIN_LIST, pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import type { BoardAnswer, TaskAnswer } from '../api';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import { BOARD_EVERY_MS, cardOf, chosenOf, createBoardStore, wakesMawsOf, type BoardState, type BoardStore } from './store';

type Held<T> = { done(answer: T): void };
let reads: { board: Held<BoardAnswer>[]; closed: Held<BoardAnswer>[]; task: (Held<TaskAnswer> & { id: string })[] };
let visible: boolean;
let shown: (() => void) | null; // the store's listener for the document's visibility

const hold = <T,>(into: Held<T>[]) => new Promise<T>((done) => void into.push({ done }));
const api = {
  board: () => hold(reads.board),
  closed: () => hold(reads.closed),
  task: (id: string) => new Promise<TaskAnswer>((done) => void reads.task.push({ done, id })),
};
const snapshot = (seq: number, tasks = PIN_LIST.tasks, more: Partial<Extract<BoardRead, { ok: true }>> = {}): BoardAnswer => ({ ok: true, read: { ok: true, board: { v: 1, seq, tasks }, ...more } });
const oneTask = (seq: number, task = pinTask()): TaskAnswer => ({ ok: true, read: { ok: true, seq, task } });
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const taskOf = (state: BoardState, id: string) => cardOf(state, id)?.task ?? null;
const counts = () => ({ board: reads.board.length, closed: reads.closed.length, task: reads.task.length });

let store: BoardStore;
// a store on a connection that paired and was told the board is on, at the board's place
function onBoard(task: string | null = null): BoardStore {
  store.opened();
  store.show({ task });
  store.board('-');
  return store;
}

beforeEach(() => {
  vi.useFakeTimers();
  reads = { board: [], closed: [], task: [] };
  visible = true;
  shown = null;
  store = createBoardStore({ api, visible: () => visible, watchVisibility: (listener) => ((shown = listener), () => void (shown = null)) });
});
afterEach(() => {
  store.show(null);
  vi.useRealTimers();
});

describe('on (§12)', () => {
  it('is false until this connection has sent a `board` message, and nothing of the board is read meanwhile', async () => {
    store.opened();
    store.show({ task: 't1' });
    vi.advanceTimersByTime(3 * BOARD_EVERY_MS);
    expect(store.state().on).toBe(false);
    expect(counts()).toEqual({ board: 0, closed: 0, task: 0 });
    store.board('-');
    expect(store.state().on).toBe(true);
    expect(counts().board).toBe(1);
  });
});

describe('when the snapshot is read (P8)', () => {
  it('when the place becomes the board, at each `board` message there, and every BOARD_EVERY_MS while the tab is visible', async () => {
    store.opened();
    store.board('-'); // on, but on another place: nothing read
    expect(counts().board).toBe(0);
    store.show({ task: null });
    expect(counts().board).toBe(1);
    reads.board[0]!.done(snapshot(3));
    await flush();
    expect(store.state().board).toEqual({ ok: true, board: { v: 1, seq: 3, tasks: PIN_LIST.tasks } });
    store.board('a');
    expect(counts().board).toBe(2);
    reads.board[1]!.done(snapshot(4));
    await flush();
    vi.advanceTimersByTime(BOARD_EVERY_MS - 1);
    expect(counts().board).toBe(2);
    vi.advanceTimersByTime(1);
    expect(counts().board).toBe(3);
  });

  it('never on another place, and not at the interval while the tab is hidden', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.show(null);
    store.board('a');
    vi.advanceTimersByTime(6_000);
    expect(counts().board).toBe(1);
    store.show({ task: null });
    expect(counts().board).toBe(2);
    reads.board[1]!.done(snapshot(3));
    await flush();
    visible = false;
    vi.advanceTimersByTime(6_000);
    expect(counts().board).toBe(2);
    visible = true;
    vi.advanceTimersByTime(BOARD_EVERY_MS);
    expect(counts().board).toBe(3);
  });

  it('reads nothing in a hidden tab on any trigger, a `board` message among them, and once when it is shown again with the board on screen', async () => {
    onBoard();
    store.showClosed(true);
    reads.board[0]!.done(snapshot(3));
    reads.closed[0]!.done(snapshot(3, []));
    await flush();
    visible = false;
    shown!();
    store.board('a');
    store.resumed();
    vi.advanceTimersByTime(3 * BOARD_EVERY_MS);
    store.show(null);
    store.show({ task: 't9' });
    expect(counts()).toEqual({ board: 1, closed: 1, task: 0 });
    visible = true;
    shown!();
    expect(counts()).toEqual({ board: 2, closed: 2, task: 0 });
    store.show(null);
    visible = false;
    shown!();
    visible = true;
    shown!(); // shown again on another place: nothing of the board is on screen
    expect(counts()).toEqual({ board: 2, closed: 2, task: 0 });
  });

  it('reads nothing while the connection is not open, whatever the interval and the place say (T28)', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.ended();
    store.show(null);
    store.show({ task: null });
    vi.advanceTimersByTime(3 * BOARD_EVERY_MS);
    expect(counts()).toEqual({ board: 1, closed: 0, task: 0 });
  });

  it('keeps the board on screen through a read the spine could not serve, and says so', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.board('a');
    reads.board[1]!.done({ ok: false, why: 'unavailable' });
    await flush();
    expect(store.state()).toMatchObject({ board: { board: { seq: 3 } }, trouble: 'unavailable' });
    store.board('b');
    reads.board[2]!.done(snapshot(4));
    await flush();
    expect(store.state()).toMatchObject({ board: { board: { seq: 4 } }, trouble: null });
  });
});

describe('when one task is read (§12)', () => {
  it('for the task the path names, once the snapshot shown does not hold it, and at each read after while it does not', async () => {
    onBoard('t9');
    expect(counts().task).toBe(0);
    reads.board[0]!.done(snapshot(3));
    await flush();
    expect(reads.task.map((read) => read.id)).toEqual(['t9']);
    const closed = pinTask({ id: 't9', state: 'done' });
    reads.task[0]!.done(oneTask(3, closed));
    await flush();
    expect(store.state().tasks.t9).toEqual({ ok: true, seq: 3, task: closed });
    expect(taskOf(store.state(), 't9')).toEqual(closed);
    store.board('a');
    reads.board[1]!.done(snapshot(4));
    await flush();
    expect(reads.task.map((read) => read.id)).toEqual(['t9', 't9']);
  });

  it('a read of it not had over the wire is kept as its trouble, which the card draws, until its next read is had', async () => {
    onBoard('t9');
    reads.board[0]!.done(snapshot(3));
    await flush();
    reads.task[0]!.done({ ok: false, why: 'unavailable' });
    await flush();
    expect(store.state().taskTrouble).toEqual({ t9: 'unavailable' });
    expect(chosenOf(store.state(), 't9')).toEqual({ trouble: 'unavailable' });
    store.board('a');
    reads.board[1]!.done(snapshot(4));
    await flush();
    reads.task[1]!.done({ ok: false, why: 'failed' });
    await flush();
    expect(chosenOf(store.state(), 't9')).toEqual({ trouble: 'failed' });
    store.board('b');
    reads.board[2]!.done(snapshot(5));
    await flush();
    const read = pinTask({ id: 't9' });
    reads.task[2]!.done(oneTask(5, read));
    await flush();
    expect(store.state().taskTrouble).toEqual({});
    expect(chosenOf(store.state(), 't9')).toEqual({ task: read, seq: 5 });
  });

  it('after an act on a task was answered, so the card draws what the store has', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.acted('t1');
    expect(reads.task.map((read) => read.id)).toEqual(['t1']);
    const after = pinTask({ state: 'done', revision: 2 });
    reads.task[0]!.done(oneTask(5, after));
    await flush();
    expect(taskOf(store.state(), 't1')).toEqual(after); // newer than the snapshot's
  });
});

describe('the closed tasks (P17)', () => {
  it('are read while the Closed tab shows: at its showing and at each `board` message, never at the interval', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.board('a');
    expect(counts().closed).toBe(0);
    store.showClosed(true);
    expect(counts().closed).toBe(1);
    reads.closed[0]!.done(snapshot(4, []));
    await flush();
    expect(store.state().closed).toEqual({ ok: true, board: { v: 1, seq: 4, tasks: [] } });
    vi.advanceTimersByTime(3 * BOARD_EVERY_MS);
    expect(counts().closed).toBe(1);
    store.board('b');
    expect(counts().closed).toBe(2);
    store.showClosed(false);
    reads.closed[1]!.done(snapshot(5, []));
    await flush();
    store.board('c');
    expect(counts().closed).toBe(2);
  });

  it('a read of them not had is kept as their trouble, the rows as they were kept, and read again at the interval while their tab shows, until one is had', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.showClosed(true);
    reads.closed[0]!.done({ ok: false, why: 'unavailable' }); // the first opening's read, not had
    await flush();
    expect(store.state()).toMatchObject({ closed: null, closedTrouble: 'unavailable' });
    vi.advanceTimersByTime(BOARD_EVERY_MS);
    expect(counts().closed).toBe(2); // tried again at the interval
    reads.closed[1]!.done(snapshot(4, []));
    await flush();
    expect(store.state()).toMatchObject({ closed: { ok: true }, closedTrouble: null });
    vi.advanceTimersByTime(BOARD_EVERY_MS);
    expect(counts().closed).toBe(2); // had: no interval read again
    store.board('a');
    reads.closed[2]!.done({ ok: false, why: 'failed' });
    await flush();
    expect(store.state()).toMatchObject({ closed: { ok: true, board: { seq: 4 } }, closedTrouble: 'failed' }); // the rows as they were stay
    store.showClosed(false);
    vi.advanceTimersByTime(BOARD_EVERY_MS);
    expect(counts().closed).toBe(3); // the tab gone: not read again
  });
});

describe('a pairing’s end (reset)', () => {
  it('lets go of everything read under the pairing, the memory with it, and applies no read still out', async () => {
    onBoard('t9');
    reads.board[0]!.done(snapshot(3, PIN_LIST.tasks, { wakesMaws: true }));
    await flush();
    store.remember((memory) => ({ ...memory, second: [{ task: 't1', state: 'done' }] }));
    store.showClosed(true);
    store.board('a');
    expect(wakesMawsOf(store.state())).toBe(true);
    store.reset();
    expect(store.state()).toMatchObject({ on: false, board: null, closed: null, tasks: {}, trouble: null, memory: EMPTY_BOARD_MEMORY });
    reads.board[1]!.done(snapshot(9));
    reads.closed[0]!.done(snapshot(9, []));
    reads.task[0]!.done(oneTask(9, pinTask({ id: 't9' })));
    await flush();
    expect(store.state()).toMatchObject({ board: null, closed: null, tasks: {} });
    expect(store.current('t1')).toBe(false);
  });
});

// The Task Board's B6, M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §27, W17): the page's
// view lives in its store for the tab's life, and what the browser keeps of it is each tab's class and sort alone
describe('the view (W17)', () => {
  const CHOSEN: BoardView = { open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'newest' }, closed: { filters: { project: null, class: null, tag: 'fare' }, sort: 'oldest' } };
  const storage = () => {
    const map = new Map<string, string>();
    return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
  };
  const viewing = (kept: ReturnType<typeof storage>) => createBoardStore({ api, storage: kept, visible: () => true, watchVisibility: () => () => {} });

  it('a pairing’s end reads the view kept again: a project or a tag chosen under it goes with it', () => {
    const kept = storage();
    const viewed = viewing(kept);
    viewed.setView(CHOSEN);
    viewed.reset();
    expect(viewed.state().view).toEqual({ open: { filters: { project: null, class: 'needed', tag: null }, sort: 'newest' }, closed: { filters: { project: null, class: null, tag: null }, sort: 'oldest' } });
    kept.map.clear(); // the person's Unpair, which forgot every key of the page's prefix
    viewed.reset();
    expect(viewed.state().view).toEqual(DEFAULT_BOARD_VIEW);
  });
});

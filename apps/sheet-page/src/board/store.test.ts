// The board's store (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12; P8, P17, P21): when the page
// reads the snapshot, the closed tasks and one task; what `on` and `current` say; what an end of the connection and a
// pairing's end leave. Over a stand-in of the page's requests whose answers the test holds and releases.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardOutcome, BoardRead, BoardTask } from '@shared/task-board/model';
import { sentLine } from '../../../../src/renderer/src/task-board/words';
import { EMPTY_BOARD_MEMORY } from '../../../../src/renderer/src/task-board';
import { PIN_LIST, pinTask } from '../../../../src/renderer/src/task-board/test-support/pin';
import type { BoardAnswer, TaskAnswer } from '../api';
import { DEFAULT_BOARD_VIEW, type BoardView } from '@shared/task-board/view';
import { BOARD_EVERY_MS, cardOf, chosenOf, createBoardStore, wakesMawsOf, type BoardState, type BoardStore } from './store';
import { BOARD_VIEW_KEY } from './view';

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

  it('is false again at the next connection’s `paired`, until that connection says the board is on', () => {
    onBoard();
    store.ended();
    store.opened();
    expect(store.state().on).toBe(false);
    vi.advanceTimersByTime(2 * BOARD_EVERY_MS);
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

  it('keeps one read in flight and one queued: messages that come while one is out are answered by one read started after it', async () => {
    onBoard();
    store.board('a');
    store.board('b');
    vi.advanceTimersByTime(BOARD_EVERY_MS);
    expect(counts().board).toBe(1);
    reads.board[0]!.done(snapshot(3));
    await flush();
    expect(counts().board).toBe(2);
    reads.board[1]!.done(snapshot(5));
    await flush();
    expect(counts().board).toBe(2);
    expect(store.state().board).toMatchObject({ board: { seq: 5 } });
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

  it('reads again when the connection comes back from `unavailable` without a new pairing', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.ended();
    store.resumed();
    expect(counts().board).toBe(2);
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

  it('not for a task the snapshot holds, nor where the path names none', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.show({ task: null });
    store.show({ task: 't2' });
    expect(counts().task).toBe(0);
    store.show({ task: 't9' });
    expect(reads.task.map((read) => read.id)).toEqual(['t9']);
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

  it('draws a task from whichever read is the newer: an answer older than one already applied does not replace it', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.acted('t1');
    reads.task[0]!.done(oneTask(2, pinTask({ title: 'an older read' })));
    await flush();
    expect(taskOf(store.state(), 't1')).toEqual(PIN_LIST.tasks[0]);
    expect(taskOf(store.state(), 't404')).toBeNull();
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

  it('does not start a queued read of them once their tab has gone', async () => {
    onBoard();
    store.showClosed(true);
    store.board('a'); // queued behind the first
    store.showClosed(false);
    reads.closed[0]!.done(snapshot(3, []));
    await flush();
    expect(counts().closed).toBe(1);
  });
});

describe('current (P21)', () => {
  it('is true for a task once a read that carries it, started on this connection, has been applied', async () => {
    onBoard();
    expect(store.current('t1')).toBe(false);
    reads.board[0]!.done(snapshot(3));
    await flush();
    expect(store.current('t1')).toBe(true);
    expect(store.current('t2')).toBe(true);
    expect(store.current('t9')).toBe(false);
  });

  it('is false for every task from any end of the connection, the board staying on screen, until a read of the next connection is applied', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.ended();
    expect(store.current('t1')).toBe(false);
    expect(store.state().board).toMatchObject({ board: { seq: 3 } });
    store.opened();
    store.board('-');
    expect(store.current('t1')).toBe(false);
    reads.board[1]!.done(snapshot(3));
    await flush();
    expect(store.current('t1')).toBe(true);
  });

  it('is not made by a read started before the end of the connection, even when it is answered after the next `paired`', async () => {
    onBoard();
    store.ended();
    store.opened();
    store.board('-');
    reads.board[0]!.done(snapshot(3)); // the read of the connection before
    await flush();
    expect(store.current('t1')).toBe(false);
    reads.board[1]!.done(snapshot(3));
    await flush();
    expect(store.current('t1')).toBe(true);
  });

  it('is made by a task’s own read as by the snapshot', async () => {
    onBoard('t9');
    reads.board[0]!.done(snapshot(3));
    await flush();
    reads.task[0]!.done(oneTask(3, pinTask({ id: 't9' })));
    await flush();
    expect(store.current('t9')).toBe(true);
  });

  it('belongs to the read the card is drawn from: a reconnect’s detail read at the cached snapshot’s seq is drawn, with its changed asker, and is the one current', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3, [pinTask({ target: { state: 'running' } })]));
    await flush();
    store.ended();
    store.opened();
    store.board('-'); // the reconnect's first snapshot, held
    expect(cardOf(store.state(), 't1')).toMatchObject({ seq: 3, current: false, task: { target: { state: 'running' } } });
    store.acted('t1'); // a retry's answer came: the task read again, at the same seq, the asker stopped since
    const stopped = pinTask({ target: { state: 'stopped', wake: 'woken' } });
    reads.task[0]!.done(oneTask(3, stopped));
    await flush();
    expect(cardOf(store.state(), 't1')).toEqual({ task: stopped, seq: 3, current: true });
    expect(store.current('t1')).toBe(true);
    // the held snapshot lands at the same seq, started before the task's read: the card stays the task's read, current
    reads.board[1]!.done(snapshot(3, [stopped]));
    await flush();
    expect(cardOf(store.state(), 't1')).toEqual({ task: stopped, seq: 3, current: true });
  });

  it('does not count a read of the connection before as current when it is the one drawn', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.acted('t1'); // out when the connection ends
    store.ended();
    store.opened();
    store.board('-');
    reads.task[0]!.done(oneTask(4)); // the connection before's, at a later seq: drawn, and not current
    await flush();
    expect(cardOf(store.state(), 't1')).toMatchObject({ seq: 4, current: false });
  });

  it('breaks a tie of seq by the read started later, never the answer that arrived later: a held read of the connection before does not take the card back', async () => {
    onBoard('t1');
    reads.board[0]!.done(snapshot(3, [pinTask({ target: { state: 'running' } })]));
    await flush();
    store.acted('t1'); // out when the connection ends, the asker still running
    store.ended();
    store.opened();
    store.board('-');
    const stopped = pinTask({ target: { state: 'stopped', wake: 'woken' } });
    reads.board[1]!.done(snapshot(3, [stopped])); // the reconnect's snapshot, the asker stopped, the store unmoved
    await flush();
    expect(cardOf(store.state(), 't1')).toEqual({ task: stopped, seq: 3, current: true });
    reads.task[0]!.done(oneTask(3, pinTask({ target: { state: 'running' } }))); // the held read of the connection before
    await flush();
    expect(cardOf(store.state(), 't1')).toEqual({ task: stopped, seq: 3, current: true });
  });

  it('tells its subscribers at an end of the connection, so a card sees its acts go even when its data does not change', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    const heard = vi.fn();
    store.subscribe(heard);
    store.ended();
    expect(heard).toHaveBeenCalled();
    expect(store.current('t1')).toBe(false);
  });

  it('starts again when the connection comes back from `unavailable`', async () => {
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    store.ended();
    store.resumed();
    expect(store.current('t1')).toBe(false);
    reads.board[1]!.done(snapshot(3));
    await flush();
    expect(store.current('t1')).toBe(true);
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

describe('what the page’s host reads of it', () => {
  it('wakesMaws is the last snapshot read’s, false where it is absent (P12)', async () => {
    expect(wakesMawsOf(store.state())).toBe(false);
    onBoard();
    reads.board[0]!.done(snapshot(3));
    await flush();
    expect(wakesMawsOf(store.state())).toBe(false);
    store.board('a');
    reads.board[1]!.done(snapshot(4, PIN_LIST.tasks, { wakesMaws: true }));
    await flush();
    expect(wakesMawsOf(store.state())).toBe(true);
    store.board('b');
    const unreadable: BoardAnswer = { ok: true, read: { ok: false, why: 'failed', detail: 'MAWS could not read the board.' } };
    reads.board[2]!.done(unreadable);
    await flush();
    expect(wakesMawsOf(store.state())).toBe(false);
  });

  it('takesReopen: a snapshot read of the present connection carrying the set’s version 6 or more says so; an end of the connection, a reset or an older door unsays it (B6’s W19)', async () => {
    const six = (seq: number): BoardAnswer => ({ ok: true, read: { ok: true, board: { v: 1, seq, tasks: PIN_LIST.tasks, set: 6 } } });
    expect(store.takesReopen()).toBe(false);
    onBoard();
    reads.board[0]!.done(six(3));
    await flush();
    expect(store.takesReopen()).toBe(true);
    store.ended();
    expect(store.takesReopen(), 'the board kept, its door not vouched for').toBe(false);
    store.opened();
    store.board('-');
    expect(store.takesReopen(), 'the next connection’s first read held').toBe(false);
    reads.board[1]!.done(snapshot(3)); // an older door now: no `set`
    await flush();
    expect(store.takesReopen()).toBe(false);
    store.board('a');
    reads.board[2]!.done(six(4));
    await flush();
    expect(store.takesReopen()).toBe(true);
    store.reset();
    expect(store.takesReopen()).toBe(false);
  });

  it('takesFiles: a snapshot read of the present connection at the set’s version 7 with the service’s word says so; a read without the word, an end of the connection and a reset unsay it (B7’s Y23)', async () => {
    const seven = (seq: number, files: boolean): BoardAnswer => ({ ok: true, read: { ok: true, board: { v: 1, seq, tasks: PIN_LIST.tasks, set: 7 }, ...(files && { files: true as const }) } });
    expect(store.takesFiles()).toBe(false);
    onBoard();
    reads.board[0]!.done(seven(3, true));
    await flush();
    expect(store.takesFiles()).toBe(true);
    store.ended();
    expect(store.takesFiles(), 'the board kept, its service not vouched for').toBe(false);
    store.opened();
    store.board('-');
    reads.board[1]!.done(seven(3, false)); // a daemon of before B7 over a version 7 sminos
    await flush();
    expect(store.takesFiles()).toBe(false);
    store.board('a');
    reads.board[2]!.done(seven(4, true));
    await flush();
    expect(store.takesFiles()).toBe(true);
    store.reset();
    expect(store.takesFiles()).toBe(false);
  });

  // The Task Board's B10 (M2, §54, T9): what became of a notice rides the read; the store keeps it as it came, and a
  // daemon of before B10, whose model drops it, hands on reads at the set's version 11 that draw master's lines
  it('keeps an outcome’s `delivery` as the read gave it, and none where a daemon of before B10 dropped it: the card then draws master’s line (B10)', async () => {
    const t6 = pinTask({}, 't6');
    const at11 = (seq: number, task: BoardTask): BoardAnswer => ({ ok: true, read: { ok: true, board: { v: 1, seq, tasks: [task], set: 11 } } });
    onBoard('t6');
    reads.board[0]!.done(at11(3, t6));
    await flush();
    const kept = taskOf(store.state(), 't6')!;
    expect(kept.outcomes.map((outcome) => outcome.delivery?.state)).toEqual(['delivered', 'woken', 'owed', 'not-delivered', 'unknown']);
    expect(sentLine(kept, kept.outcomes[2]!, Date.now())).toBe('A notice to session 5eed0000 is waiting to be delivered');
    store.board('a');
    const handedOn = { ...t6, outcomes: t6.outcomes.map((outcome) => Object.fromEntries(Object.entries(outcome).filter(([name]) => name !== 'delivery')) as BoardOutcome) };
    reads.board[1]!.done(at11(4, handedOn));
    await flush();
    const older = taskOf(store.state(), 't6')!;
    expect(older.outcomes.map((outcome) => outcome.delivery)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    const owed = 'A notice to session 5eed0000 was recorded; its delivery was not confirmed then';
    expect(older.outcomes.map((outcome) => sentLine(older, outcome, Date.now()))).toEqual([owed, 'session 5eed0000 was woken for it', owed, owed, owed]);
  });

  it('remember keeps the memory the surface hands it, and tells its listeners', () => {
    const heard = vi.fn();
    store.subscribe(heard);
    store.remember((memory) => ({ ...memory, second: [{ task: 't3', state: 'withdrawn' }] }));
    expect(store.state().memory.second).toEqual([{ task: 't3', state: 'withdrawn' }]);
    expect(heard).toHaveBeenCalled();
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

  it('opens on the default view where nothing is kept, and on the class and sort kept where they are', () => {
    expect(viewing(storage()).state().view).toEqual(DEFAULT_BOARD_VIEW);
    const kept = storage();
    kept.setItem(BOARD_VIEW_KEY, JSON.stringify({ version: 1, open: { class: 'blocking', sort: 'due' }, closed: { class: null, sort: 'newest' } }));
    expect(viewing(kept).state().view).toEqual({ open: { filters: { project: null, class: 'blocking', tag: null }, sort: 'due' }, closed: { filters: { project: null, class: null, tag: null }, sort: 'newest' } });
  });

  it('holds the whole view chosen for the tab’s life, tells its listeners, and keeps in the browser nothing the board sent', () => {
    const kept = storage();
    const viewed = viewing(kept);
    const heard = vi.fn();
    viewed.subscribe(heard);
    viewed.setView(CHOSEN);
    expect(viewed.state().view).toEqual(CHOSEN);
    expect(heard).toHaveBeenCalled();
    expect(JSON.parse(kept.getItem(BOARD_VIEW_KEY)!)).toEqual({ version: 1, open: { class: 'needed', sort: 'newest' }, closed: { class: null, sort: 'oldest' } });
    expect([...kept.map.keys()]).toEqual([BOARD_VIEW_KEY]);
    for (const sent of ['quayside', 'keys', 'fare']) expect(kept.getItem(BOARD_VIEW_KEY)).not.toContain(sent);
  });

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

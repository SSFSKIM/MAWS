// One rule for a card (the Task Board's B6, M3; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §26, W14): the cases the local page's store (apps/sheet-page/src/board/store.test.ts) and the app's
// (src/renderer/src/stores/task-board.test.ts) state for the read a card is drawn from and for the reader that queues
// their reads, said once over the rule both stores now call.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardSnapshotSchema, type BoardRead, type BoardTask, type TaskRead } from './model';
import { cardOf, chosenOf, createReader, takesDeferOf, takesDismissOf, takesFilesOf, takesReopenOf, type CardReads, type ReadMark, type ReadTrouble } from './reads';

const LIST = BoardSnapshotSchema.parse(JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
const T1 = LIST.tasks.find((task) => task.id === 't1')!;
const task = (changes: Partial<BoardTask>): BoardTask => ({ ...T1, ...changes });
const STOPPED = task({ target: { ...T1.target, state: 'stopped' } });
const DONE = task({ state: 'done' });
const listed = (seq: number, tasks: BoardTask[]): BoardRead => ({ ok: true, board: { v: 1, seq, tasks } });
const own = (seq: number, read: BoardTask): TaskRead => ({ ok: true, seq, task: read });
const mark = (at: number, fresh: number | null = 1): ReadMark => ({ at, fresh });
const UNREAD: BoardRead = { ok: false, why: 'failed', detail: 'MAWS could not read the board.' };

// A store's reads on its connection's first generation, none applied unless named
const reads = (more: Partial<CardReads> = {}): CardReads => ({ live: 1, board: null, closed: null, tasks: {}, marks: { board: null, closed: null, tasks: {} }, ...more });

describe('cardOf', () => {
  it('draws a task from the read that carries it at the later seq: the snapshot, its own read or the closed list', () => {
    const later = task({ title: 'its own read, later' });
    const both = reads({ board: listed(3, [T1]), tasks: { t1: own(4, later) }, marks: { board: mark(1), closed: null, tasks: { t1: mark(2) } } });
    expect(cardOf(both, 't1')).toEqual({ task: later, seq: 4, current: true });
    expect(cardOf({ ...both, tasks: { t1: own(2, later) } }, 't1'), 'an older read does not replace a newer one').toEqual({ task: T1, seq: 3, current: true });
  });

  it('of two reads at one seq draws the one started later, never the one whose answer arrived later', () => {
    // a task's seq does not move when its asker stops, so equal seqs are the rule
    const snapshotLater = reads({ board: listed(3, [T1]), tasks: { t1: own(3, STOPPED) }, marks: { board: mark(5), closed: null, tasks: { t1: mark(4) } } });
    expect(cardOf(snapshotLater, 't1')).toEqual({ task: T1, seq: 3, current: true });
    const ownLater = { ...snapshotLater, marks: { board: mark(4), closed: null, tasks: { t1: mark(5) } } };
    expect(cardOf(ownLater, 't1')).toEqual({ task: STOPPED, seq: 3, current: true });
  });

  it('is current only where the read drawn was started and applied in the open connection’s generation', () => {
    const state = reads({ live: 2, board: listed(3, [T1]), tasks: { t1: own(4, STOPPED) }, marks: { board: mark(3, 2), closed: null, tasks: { t1: mark(1, 1) } } });
    expect(cardOf(state, 't1'), 'drawn from the connection before’s read, though the snapshot is this one’s').toEqual({ task: STOPPED, seq: 4, current: false });
    const fresh = { ...state, marks: { ...state.marks, tasks: { t1: mark(1, 2) } } };
    expect(cardOf(fresh, 't1')).toMatchObject({ seq: 4, current: true });
    expect(cardOf({ ...fresh, marks: { ...fresh.marks, tasks: { t1: mark(1, null) } } }, 't1'), 'applied with no connection open').toMatchObject({ current: false });
    expect(cardOf({ ...fresh, live: null }, 't1'), 'the connection gone: every task not current, the card still drawn').toEqual({ task: STOPPED, seq: 4, current: false });
  });

  it('never calls current a task drawn from the closed list: it offers no act', () => {
    const state = reads({ board: listed(3, [T1]), closed: listed(4, [DONE]), marks: { board: mark(1), closed: mark(2), tasks: {} } });
    expect(cardOf(state, 't1')).toEqual({ task: DONE, seq: 4, current: false });
  });

  it('carries the `set` of the one read the card is drawn from, and none where that read printed none (B6, §27; W18)', () => {
    const six = (read: BoardRead): BoardRead => (read.ok ? { ...read, board: { ...read.board, set: 6 } } : read);
    const later = task({ title: 'its own read, later' });
    const marks = { board: mark(1), closed: mark(3), tasks: { t1: mark(2) } };
    expect(cardOf(reads({ board: six(listed(3, [T1])), marks }), 't1')).toEqual({ task: T1, seq: 3, current: true, set: 6 });
    expect(cardOf(reads({ board: six(listed(3, [T1])), tasks: { t1: own(4, later) }, marks }), 't1'), 'the own read printed no set').toEqual({ task: later, seq: 4, current: true });
    expect(cardOf(reads({ board: listed(3, [T1]), tasks: { t1: { ok: true, seq: 4, task: later, set: 6 } }, marks }), 't1')).toEqual({ task: later, seq: 4, current: true, set: 6 });
    expect(cardOf(reads({ board: listed(3, [T1]), closed: six(listed(5, [DONE])), marks }), 't1')).toEqual({ task: DONE, seq: 5, current: false, set: 6 });
    expect(chosenOf({ ...reads({ board: six(listed(3, [T1])), marks }), taskTrouble: {} }, 't1')).toEqual({ task: T1, seq: 3, set: 6 });
  });

  it('allows files (B7’s Y23) only from a read that says set 7 and files, of the open connection’s generation, the closed list’s too', () => {
    const at7 = (files?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, set: 7, tasks: [T1] }, ...(files && { files }) });
    const fresh = reads({ board: at7(true), marks: { board: mark(1), closed: null, tasks: {} } });
    expect(cardOf(fresh, 't1')).toMatchObject({ files: true });
    expect(cardOf(reads({ board: at7(), marks: { board: mark(1), closed: null, tasks: {} } }), 't1'), 'a daemon of before B7').not.toHaveProperty('files');
    expect(cardOf({ ...fresh, live: 2 }, 't1'), 'a read of a connection gone').not.toHaveProperty('files');
    expect(cardOf({ ...fresh, live: null }, 't1'), 'no connection open').not.toHaveProperty('files');
    expect(cardOf(reads({ closed: at7(true), marks: { board: null, closed: mark(1), tasks: {} } }), 't1'), 'a closed task, not current').toMatchObject({ current: false, files: true });
  });

  it('allows linked copies (B9’s N17) only from a read that says set 11 and links, of the open connection’s generation, by the rule files have', () => {
    const at = (set: number, links?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, set, tasks: [T1] }, ...(links && { links }) });
    const marks = { board: mark(1), closed: null, tasks: {} };
    const fresh = reads({ board: at(11, true), marks });
    expect(cardOf(fresh, 't1')).toMatchObject({ links: true });
    expect(chosenOf({ ...fresh, taskTrouble: {} }, 't1')).toMatchObject({ links: true });
    expect(cardOf(reads({ board: at(11), marks }), 't1'), 'a daemon of before B9, which passes the set on').not.toHaveProperty('links');
    expect(cardOf(reads({ board: at(10, true), marks }), 't1'), 'an older sminos').not.toHaveProperty('links');
    expect(cardOf({ ...fresh, live: 2 }, 't1'), 'a read of a connection gone: a card kept across a reconnection').not.toHaveProperty('links');
    expect(chosenOf({ ...fresh, live: 2, taskTrouble: {} }, 't1')).not.toHaveProperty('links');
    expect(cardOf(reads({ board: at(11, true), tasks: { t1: { ok: true, seq: 4, task: T1, set: 11 } }, marks: { board: mark(1), closed: null, tasks: { t1: mark(2) } } }), 't1'), 'the read that won did not say it').not.toHaveProperty('links');
    expect(cardOf(reads({ tasks: { t1: { ok: true, seq: 4, task: T1, set: 11, links: true } }, marks: { board: null, closed: null, tasks: { t1: mark(2) } } }), 't1')).toMatchObject({ links: true });
    expect(cardOf(reads({ closed: at(11, true), marks: { board: null, closed: mark(1), tasks: {} } }), 't1'), 'a closed task, not current').toMatchObject({ current: false, links: true });
  });

  it('says a line may name the deferral shown (H8’s T7) only from a read that says set 12 and `namesDeferral`, of the open connection’s generation', () => {
    const at = (set: number, namesDeferral?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, set, tasks: [T1] }, ...(namesDeferral && { namesDeferral }) });
    const marks = { board: mark(1), closed: null, tasks: {} };
    const fresh = reads({ board: at(12, true), marks });
    expect(cardOf(fresh, 't1')).toMatchObject({ namesDeferral: true });
    expect(chosenOf({ ...fresh, taskTrouble: {} }, 't1')).toMatchObject({ namesDeferral: true });
    expect(cardOf(reads({ board: at(12), marks }), 't1'), 'a daemon of before H8').not.toHaveProperty('namesDeferral');
    expect(cardOf(reads({ board: at(11, true), marks }), 't1'), 'an older sminos').not.toHaveProperty('namesDeferral');
    expect(chosenOf({ ...fresh, live: 2, taskTrouble: {} }, 't1'), 'a read of a connection gone').not.toHaveProperty('namesDeferral');
    expect(cardOf(reads({ tasks: { t1: { ok: true, seq: 4, task: T1, set: 12, namesDeferral: true } }, marks: { board: null, closed: null, tasks: { t1: mark(2) } } }), 't1')).toMatchObject({ namesDeferral: true });
  });

  it('is null where no read carries the task; a read not had, and a task read that found none, carry nothing', () => {
    expect(cardOf(reads({ board: listed(3, [T1]), marks: { board: mark(1), closed: null, tasks: {} } }), 't404')).toBeNull();
    expect(cardOf(reads({ board: UNREAD, closed: UNREAD, tasks: { t1: { ok: true, task: null } } }), 't1')).toBeNull();
    expect(cardOf(reads(), 't1')).toBeNull();
  });
});

describe('chosenOf', () => {
  const chosen = (more: Partial<CardReads> = {}, taskTrouble: Readonly<Record<string, ReadTrouble>> = {}) => ({ ...reads({ board: listed(3, [T1]), marks: { board: mark(1), closed: null, tasks: {} }, ...more }), taskTrouble });
  const WORD: TaskRead = { ok: false, why: 'unreadable', detail: 'The board’s store could not be read.' };

  it('is the card’s task and seq, whatever trouble a later read of it met', () => {
    expect(chosenOf(chosen({}, { t1: 'failed' }), 't1')).toEqual({ task: T1, seq: 3 });
  });

  it('else why the task’s own last read was not had, before sminos’s word, then that word, then that the store holds none, else null while unread', () => {
    expect(chosenOf(chosen({ tasks: { t9: WORD } }, { t9: 'unavailable' }), 't9')).toEqual({ trouble: 'unavailable' });
    expect(chosenOf(chosen({ tasks: { t9: WORD } }), 't9')).toEqual(WORD);
    expect(chosenOf(chosen({ tasks: { t9: { ok: true, task: null } } }), 't9')).toBe('none');
    expect(chosenOf(chosen(), 't9')).toBeNull();
  });
});

describe('takesReopenOf (B6’s W19)', () => {
  const at = (set: number | undefined): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks: [T1], ...(set !== undefined && { set }) } });

  it('is true once a snapshot read carrying the set’s version 6 or more was started and applied in the open connection’s present generation', () => {
    expect(takesReopenOf(reads({ board: at(6), marks: { board: mark(1), closed: null, tasks: {} } }))).toBe(true);
    expect(takesReopenOf(reads({ board: at(7), marks: { board: mark(1), closed: null, tasks: {} } }))).toBe(true);
  });

  it('is false where that read says an older door: no set, or one under 6', () => {
    expect(takesReopenOf(reads({ board: at(undefined), marks: { board: mark(1), closed: null, tasks: {} } }))).toBe(false);
    expect(takesReopenOf(reads({ board: at(5), marks: { board: mark(1), closed: null, tasks: {} } }))).toBe(false);
  });

  it('is false for a read of an earlier generation, while no connection is open, and before any snapshot was had', () => {
    expect(takesReopenOf(reads({ live: 2, board: at(6), marks: { board: mark(1, 1), closed: null, tasks: {} } })), 'kept from before a reconnect').toBe(false);
    expect(takesReopenOf(reads({ board: at(6), marks: { board: mark(1, null), closed: null, tasks: {} } })), 'applied with no connection open').toBe(false);
    expect(takesReopenOf(reads({ live: null, board: at(6), marks: { board: mark(1, null), closed: null, tasks: {} } }))).toBe(false);
    expect(takesReopenOf(reads())).toBe(false);
    expect(takesReopenOf(reads({ board: UNREAD, marks: { board: mark(1), closed: null, tasks: {} } })), 'the last snapshot read not had').toBe(false);
  });

  it('is decided by the snapshot alone: a task’s own read or the closed list at 6 does not vouch for the door', () => {
    const closed = at(6);
    expect(takesReopenOf(reads({ board: at(5), closed, tasks: { t1: { ok: true, seq: 4, task: T1, set: 6 } }, marks: { board: mark(1), closed: mark(2), tasks: { t1: mark(3) } } }))).toBe(false);
  });
});

describe('takesDeferOf (B8’s L16)', () => {
  const at = (set: number | undefined, defers?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks: [T1], ...(set !== undefined && { set }) }, ...(defers && { defers }) });
  const fresh = { board: mark(1), closed: null, tasks: {} };

  it('is true once a snapshot read carrying the set’s version 8 or more and the service’s word was started and applied in the present generation', () => {
    expect(takesDeferOf(reads({ board: at(8, true), marks: fresh }))).toBe(true);
    expect(takesDeferOf(reads({ board: at(9, true), marks: fresh }))).toBe(true);
  });

  it('is false where the door is older, or the service did not say it takes a deferral (a daemon of before B8 over a version 8 sminos)', () => {
    expect(takesDeferOf(reads({ board: at(7, true), marks: fresh }))).toBe(false);
    expect(takesDeferOf(reads({ board: at(undefined, true), marks: fresh }))).toBe(false);
    expect(takesDeferOf(reads({ board: at(8), marks: fresh }))).toBe(false);
  });

  it('is false for a read of an earlier generation, while no connection is open, and before any snapshot was had', () => {
    expect(takesDeferOf(reads({ live: 2, board: at(8, true), marks: { ...fresh, board: mark(1, 1) } })), 'kept from before a reconnect').toBe(false);
    expect(takesDeferOf(reads({ live: null, board: at(8, true), marks: { ...fresh, board: mark(1, null) } }))).toBe(false);
    expect(takesDeferOf(reads())).toBe(false);
    expect(takesDeferOf(reads({ board: UNREAD, marks: fresh }))).toBe(false);
  });

  it('is decided by the snapshot alone: a task’s own read of a door at 8 does not vouch for the connection', () => {
    expect(takesDeferOf(reads({ board: at(7, true), tasks: { t1: { ok: true, seq: 4, task: T1, set: 8, defers: true } }, marks: { board: mark(1), closed: null, tasks: { t1: mark(2) } } }))).toBe(false);
  });
});

describe('takesFilesOf (B7’s Y23)', () => {
  const at = (set: number | undefined, files?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks: [T1], ...(set !== undefined && { set }) }, ...(files && { files }) });
  const fresh = { board: mark(1), closed: null, tasks: {} };

  it('is true once a snapshot read carrying the set’s version 7 or more and the service’s word was started and applied in the present generation', () => {
    expect(takesFilesOf(reads({ board: at(7, true), marks: fresh }))).toBe(true);
    expect(takesFilesOf(reads({ board: at(8, true), marks: fresh }))).toBe(true);
  });

  it('is false where the door is older, or the service did not say it takes files (a daemon of before B7 over a version 7 sminos)', () => {
    expect(takesFilesOf(reads({ board: at(6, true), marks: fresh }))).toBe(false);
    expect(takesFilesOf(reads({ board: at(undefined, true), marks: fresh }))).toBe(false);
    expect(takesFilesOf(reads({ board: at(7), marks: fresh }))).toBe(false);
  });

  it('is false for a read of an earlier generation, while no connection is open, and before any snapshot was had', () => {
    expect(takesFilesOf(reads({ live: 2, board: at(7, true), marks: { ...fresh, board: mark(1, 1) } })), 'kept from before a reconnect').toBe(false);
    expect(takesFilesOf(reads({ live: null, board: at(7, true), marks: { ...fresh, board: mark(1, null) } }))).toBe(false);
    expect(takesFilesOf(reads())).toBe(false);
    expect(takesFilesOf(reads({ board: UNREAD, marks: fresh }))).toBe(false);
  });

  it('is decided by the snapshot alone: a task’s own read that allows files does not vouch for the connection', () => {
    expect(takesFilesOf(reads({ board: at(7), tasks: { t1: { ok: true, seq: 4, task: T1, set: 7, files: true } }, marks: { board: mark(1), closed: null, tasks: { t1: mark(2) } } }))).toBe(false);
  });
});

describe('the reader', () => {
  type Held = { done(answer: string): void };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  // A store over the reader: its connection, one kind of read whose answers the test holds and releases, and what it applied
  function store() {
    const connection = { live: null as number | null, may: true };
    const reader = createReader(() => connection.live);
    const asks: Held[] = [];
    const applied: { answer: string; mark: ReadMark }[] = [];
    const ask = () => new Promise<string>((done) => void asks.push({ done }));
    const kind = (serial = reader.serial()) => () => reader.run(serial, () => connection.may, ask, (answer, at) => void applied.push({ answer, mark: at }));
    return {
      connection,
      reader,
      asks,
      applied,
      kind,
      read: kind(),
      open() {
        connection.live = reader.next();
        reader.letGo();
      },
      end() {
        reader.next();
        connection.live = null;
      },
      answers: () => applied.map((entry) => entry.answer),
    };
  }

  it('keeps one read of a kind in flight and one queued: reads asked while one is out are one read, started when it lands', async () => {
    const s = store();
    s.open();
    s.read();
    s.read();
    s.read();
    expect(s.asks).toHaveLength(1);
    s.asks[0]!.done('a');
    await flush();
    expect(s.asks).toHaveLength(2);
    s.asks[1]!.done('b');
    await flush();
    expect(s.asks).toHaveLength(2);
    expect(s.answers()).toEqual(['a', 'b']);
  });

  it('asks whether a read may go when it is asked for, and again when a queued one would start', async () => {
    const s = store();
    s.open();
    s.connection.may = false;
    s.read();
    expect(s.asks).toHaveLength(0);
    s.connection.may = true;
    s.read();
    s.read(); // queued
    s.connection.may = false;
    s.asks[0]!.done('a');
    await flush();
    expect(s.asks, 'the queued read did not start').toHaveLength(1);
    s.connection.may = true;
    s.read();
    expect(s.asks, 'nothing out: the next goes at once').toHaveLength(2);
  });

  it('applies an answer only where no read of its kind started after it has been: a read let go of at a connection’s start lands unapplied behind a later one', async () => {
    const s = store();
    s.open();
    s.read(); // out when the connection ends
    s.end();
    s.open();
    s.read(); // the new connection's, not held back by the one before
    expect(s.asks).toHaveLength(2);
    s.asks[1]!.done('new');
    await flush();
    s.asks[0]!.done('old');
    await flush();
    expect(s.answers()).toEqual(['new']);
  });

  it('applies a read let go of that lands first, and then the later one; a later read of another kind holds nothing back', async () => {
    const s = store();
    const other = s.kind();
    s.open();
    s.read();
    s.open();
    s.read();
    other();
    s.asks[2]!.done('other');
    await flush();
    s.asks[0]!.done('old');
    await flush();
    s.asks[1]!.done('new');
    await flush();
    expect(s.answers()).toEqual(['other', 'old', 'new']);
  });

  it('marks an answer with its start in one order every kind shares, and the generation it was started and applied in with the connection open', async () => {
    const s = store();
    const other = s.kind();
    s.open();
    s.read();
    other();
    const lane = s.reader.start(); // a read outside a kind, as the app's task lane makes
    s.asks[1]!.done('other');
    await flush();
    s.asks[0]!.done('first');
    await flush();
    expect(s.applied).toEqual([
      { answer: 'other', mark: { at: 2, fresh: 1 } },
      { answer: 'first', mark: { at: 1, fresh: 1 } },
    ]);
    expect(lane.at).toBe(3);
    expect(lane.mark()).toEqual({ at: 3, fresh: 1 });
    s.end();
    expect(lane.mark(), 'the connection ended since it started').toEqual({ at: 3, fresh: null });
  });

  it('marks no generation on a read started before an end of the connection, whenever it lands', async () => {
    const s = store();
    s.open();
    s.read();
    s.end();
    s.asks[0]!.done('while ended');
    await flush();
    s.read(); // the store asks while no connection is open only where its `may` lets it: here it does
    s.open();
    s.asks[1]!.done('after the next opening');
    await flush();
    expect(s.applied.map((entry) => entry.mark.fresh)).toEqual([null, null]);
    s.read();
    s.asks[2]!.done('this connection’s');
    await flush();
    expect(s.applied.at(-1)!.mark).toEqual({ at: 3, fresh: 3 });
  });

  it('applies nothing still out once the store has forgotten what it read, and reads again at once after, nothing queued behind the forgotten', async () => {
    const s = store();
    s.open();
    s.read();
    s.read(); // queued behind it
    const lane = s.reader.start();
    expect(lane.held()).toBe(true);
    s.reader.forget();
    expect(lane.held()).toBe(false);
    s.read(); // no new connection: the kind is free, and this read goes now
    expect(s.asks).toHaveLength(2);
    s.asks[0]!.done('forgotten');
    await flush();
    expect(s.asks, 'the read queued before the forget does not start').toHaveLength(2);
    s.asks[1]!.done('after');
    await flush();
    expect(s.answers()).toEqual(['after']);
    s.read();
    expect(s.asks, 'the kind is free once its read lands').toHaveLength(3);
  });
});

describe('takesDismissOf (B8’s L36, §47)', () => {
  const at = (set: number | undefined, dismisses?: true): BoardRead => ({ ok: true, board: { v: 1, seq: 3, tasks: [T1], ...(set !== undefined && { set }) }, defers: true, ...(dismisses && { dismisses }) });
  const fresh = { board: mark(1), closed: null, tasks: {} };

  it('is true once a snapshot read carrying the set’s version 9 or more and the service’s word was started and applied in the present generation', () => {
    expect(takesDismissOf(reads({ board: at(9, true), marks: fresh }))).toBe(true);
    expect(takesDismissOf(reads({ board: at(10, true), marks: fresh }))).toBe(true);
  });

  it('is false where the door is older, or the service did not say it sends a dismissal (a daemon of B8a over a version 9 sminos)', () => {
    expect(takesDismissOf(reads({ board: at(8, true), marks: fresh }))).toBe(false);
    expect(takesDismissOf(reads({ board: at(undefined, true), marks: fresh }))).toBe(false);
    expect(takesDismissOf(reads({ board: at(9), marks: fresh }))).toBe(false);
  });

  it('is false for a read of an earlier generation, while no connection is open, and before any snapshot was had', () => {
    expect(takesDismissOf(reads({ live: 2, board: at(9, true), marks: { ...fresh, board: mark(1, 1) } })), 'kept from before a reconnect').toBe(false);
    expect(takesDismissOf(reads({ live: null, board: at(9, true), marks: { ...fresh, board: mark(1, null) } }))).toBe(false);
    expect(takesDismissOf(reads())).toBe(false);
    expect(takesDismissOf(reads({ board: UNREAD, marks: fresh }))).toBe(false);
  });

  it('is decided by the snapshot alone: a task’s own read of a door at 9 does not vouch for the connection', () => {
    expect(takesDismissOf(reads({ board: at(8, true), tasks: { t1: { ok: true, seq: 4, task: T1, set: 9, defers: true, dismisses: true } }, marks: { board: mark(1), closed: null, tasks: { t1: mark(2) } } }))).toBe(false);
  });
});

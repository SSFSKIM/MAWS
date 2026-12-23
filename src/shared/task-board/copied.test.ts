// A part's reads from a store's copy (the hosted store's H7, M3: docs/doperpowers/plans/2026-12-06-hosted-store-h7-
// components.md, "The board's rules for a press and a copy", S11, S13, S14): over H3's own records of the pin's example
// tasks (`taskRecord`, `taskStub`, as a machine sends them), the reads give the tasks the reader printed, a stub is a row
// of its own, a record this build cannot read is counted and fails nothing, and the reads say what the part's set prints.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StoreRecord } from 'org-protocol';
import { TASK_BOARD_SET } from '../../../test/support/task-board-records';
import { readStoreTask, taskRecord, taskStub } from '@shared/task-store/records';
import { boardOfCopy } from './copied';
import { BoardSnapshotSchema, showsLater, type BoardRead } from './model';

type Task = Record<string, unknown>;
const LIST = JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', 'list.json'), 'utf8')) as { set: number; tasks: Task[] };
const SHOW = JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', 'show.json'), 'utf8')) as { set: number; task: Task };
const READ = BoardSnapshotSchema.parse(LIST); // the tasks as the board's reader reads them

/** A machine's record of a printed task, as H3 makes it. */
const recordOf = (printed: Task, set: number | null = LIST.set, wakesMaws = true): StoreRecord => taskRecord(printed, readStoreTask(printed, set)!, wakesMaws, set);
/** The same task's record too large to send, as the machine's list sends it: a stub, under the record's envelope less its files. */
const stubOf = (printed: Task, set: number | null = LIST.set): StoreRecord => {
  const record = recordOf(printed, set);
  return { envelope: { ...record.envelope, bytes: [] }, body: taskStub(readStoreTask(printed, set)!) };
};
const on = (set: number | null) => ({ on: true, readOnly: false, set });
const tasksOf = (read: BoardRead) => (read.ok ? read.board.tasks : []);

describe('boardOfCopy (M3)', () => {
  it('gives the open tasks, deferred among them, and the rest as closed, each as the reader printed it', () => {
    const copied = boardOfCopy(LIST.tasks.map((task) => recordOf(task)), on(LIST.set));
    expect(tasksOf(copied.board)).toEqual(READ.tasks.filter((task) => task.state === 'open'));
    expect(tasksOf(copied.closed)).toEqual(READ.tasks.filter((task) => task.state !== 'open'));
    expect(copied.board.ok && copied.board.board.set).toBe(LIST.set);
    expect(copied).toMatchObject({ stubs: [], unread: 0, wakesMaws: true });
  });

  it('says what the part’s set prints: Later and dismissals from their versions, and neither below', () => {
    const copied = boardOfCopy(LIST.tasks.map((task) => recordOf(task)), on(LIST.set));
    expect(copied.board).toMatchObject({ ok: true, defers: true, dismisses: true, namesDeferral: true });
    expect(showsLater(copied.board)).toBe(true);
    const old = boardOfCopy(LIST.tasks.map((task) => recordOf(task, 7)), on(7));
    expect(old.board.ok && 'defers' in old.board).toBe(false);
    expect(old.board.ok && 'dismisses' in old.board).toBe(false);
    expect(old.board.ok && 'namesDeferral' in old.board).toBe(false);
    expect(showsLater(old.board)).toBe(false);
    expect(boardOfCopy([], on(null)).board).toEqual({ ok: true, board: { v: 1, seq: 0, tasks: [] } });
  });

  it('hands a card its task at its `agentSeq`, under the part’s set, with its files from the set’s version 7 and its linked copies from 11', () => {
    const copied = boardOfCopy([recordOf(SHOW.task, SHOW.set)], on(SHOW.set));
    const card = copied.card('t1');
    expect(card).toMatchObject({ seq: (SHOW.task.agentSeq as number), set: SHOW.set, files: true, links: true });
    expect(card !== 'none' && 'task' in card! && card.task.files?.length).toBe((SHOW.task.files as unknown[]).length);
    expect(boardOfCopy([recordOf(SHOW.task, 6)], on(6)).card('t1')).toMatchObject({ set: 6, files: false, links: false });
    expect(copied.card('t99')).toBe('none');
  });

  it('offers a linked copy only where the record’s own envelope carries its bytes, the task’s and each comment’s', () => {
    const record = recordOf(SHOW.task, SHOW.set);
    const ids = (card: ReturnType<ReturnType<typeof boardOfCopy>['card']>) => {
      if (card === 'none' || !('task' in card)) throw new Error('no task');
      return { task: (card.task.links ?? []).map((link) => link.id), comments: card.task.comments.flatMap((comment) => (comment.links ?? []).map((link) => link.id)) };
    };
    const whole = ids(boardOfCopy([record], on(SHOW.set)).card('t1'));
    expect(whole.task).toHaveLength(1);
    expect(whole.comments).toHaveLength(1);
    // a record whose envelope does not carry them (a link past the files cap, a machine older than the set it advertises)
    const without = (gone: string) => ({ ...record, envelope: { ...record.envelope, bytes: record.envelope.bytes.filter((bytes) => bytes.sha256 !== gone) } });
    expect(ids(boardOfCopy([without(whole.task[0]!)], on(SHOW.set)).card('t1'))).toEqual({ task: [], comments: whole.comments });
    expect(ids(boardOfCopy([without(whole.comments[0]!)], on(SHOW.set)).card('t1'))).toEqual({ task: whole.task, comments: [] });
  });

  it('draws a record too large to send as a stub, blocking where its envelope carries a notice, and offers it as a card', () => {
    const blocking = LIST.tasks.find((task) => task.class === 'blocking' && task.state === 'open')!;
    const needed = LIST.tasks.find((task) => task.class === 'needed' && task.state === 'open')!;
    const copied = boardOfCopy([stubOf(blocking), stubOf(needed)], on(LIST.set));
    expect(copied.stubs).toEqual([
      { id: blocking.id, title: blocking.title, state: 'open', blocking: true },
      { id: needed.id, title: needed.title, state: 'open', blocking: false },
    ]);
    expect(copied.card(blocking.id as string)).toEqual({ stub: copied.stubs[0] });
    expect(tasksOf(copied.board)).toEqual([]);
  });

  it('counts a record that is neither a task this build reads nor a stub, and draws the rest', () => {
    const good = recordOf(LIST.tasks[0]!);
    const odd = (body: Record<string, unknown>): StoreRecord => ({ envelope: { ...good.envelope, id: 't40' }, body });
    const copied = boardOfCopy([good, odd({ v: 1, task: { id: 't40', state: 'open' }, wakesMaws: true }), odd({ v: 2, task: LIST.tasks[1]!, wakesMaws: true }), odd({ stub: 'too-large', title: '', state: 'open' })], on(LIST.set));
    expect(copied.unread).toBe(3);
    expect(tasksOf(copied.board).map((task) => task.id)).toEqual([LIST.tasks[0]!.id]);
    expect(copied.card('t40')).toBe('none');
  });

  it('reads whether the machine wakes a session MAWS runs from its records', () => {
    expect(boardOfCopy([recordOf(LIST.tasks[0]!, LIST.set, false)], on(LIST.set)).wakesMaws).toBe(false);
    expect(boardOfCopy([stubOf(LIST.tasks[0]!)], on(LIST.set)).wakesMaws).toBe(false); // nothing says it
  });
});

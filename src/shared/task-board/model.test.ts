// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what MAWS reads is parsed
// openly and what it sends exactly. A reader's answer from a sminos before the set's version 3 (no `project_name`) and
// one from a later sminos (a field the model does not know) both read; a field it knows must be of its type; a line is
// closed; lengths are code points. The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §25, W10 and W18): a reader of either side of the set's version 6 reads, and its answer's `set` alone says whether a
// task's `updatedAt` and `reopens` are kept current and the door takes a reopen.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardActLineSchema, BoardActResultSchema, BoardReadSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardTaskSchema, BoardWaitingSchema, SET_REOPENS, setTakesReopen, TaskReadSchema, type BoardTask } from './model';

const SET = join(__dirname, '../../../test/fixtures/task-board/set');
const list = JSON.parse(readFileSync(join(SET, 'examples/list.json'), 'utf8')) as { v: number; set?: number; seq: number; tasks: Record<string, unknown>[] };
const task = (): Record<string, unknown> & { target: Record<string, unknown> } => structuredClone(list.tasks[0]) as Record<string, unknown> & { target: Record<string, unknown> };
const without = <T extends Record<string, unknown>>(value: T, name: string): T => Object.fromEntries(Object.entries(value).filter(([field]) => field !== name)) as T;

describe('a reader’s task', () => {
  it('keeps the project’s name where the reader gives it, and reads a sminos that gives none', () => {
    const named = BoardTaskSchema.parse(task());
    expect([named.project_name, named.target.project_name]).toEqual(['web-console', 'web-console']);
    const older = task();
    const unnamed = BoardTaskSchema.parse({ ...without(older, 'project_name'), target: without(older.target, 'project_name') });
    expect([unnamed.project_name, unnamed.target.project_name]).toEqual([undefined, undefined]);
  });

  it('drops a field it does not know, on a task, its target, an outcome and the snapshot, and never fails on one', () => {
    const later = { ...task(), lately: 1, target: { ...task().target, lately: 'x' } };
    const parsed = BoardTaskSchema.parse(later) as BoardTask & { lately?: unknown };
    expect(parsed.lately).toBeUndefined();
    expect((parsed.target as Record<string, unknown>).lately).toBeUndefined();
    const snapshot = BoardSnapshotSchema.parse({ ...list, lately: true, tasks: [later] });
    expect(Object.keys(snapshot)).toEqual(['v', 'seq', 'tasks', 'set']);
  });

  it('fails on a known field of another type: a state the reader does not give, a number for a text, a null project name of the wrong type', () => {
    expect(BoardTaskSchema.safeParse({ ...task(), target: { ...task().target, state: 'idle' } }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task(), title: 7 }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task(), project_name: 7 }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task(), id: 't07' }).success).toBe(false); // an id has no leading zero
    expect(BoardTaskSchema.safeParse({ ...task(), id: 't1 ' }).success).toBe(false); // a pattern holds the whole string
  });

  it('counts a title’s length in code points, as the set does', () => {
    expect(BoardTaskSchema.safeParse({ ...task(), title: '😀'.repeat(200) }).success).toBe(true); // 400 UTF-16 units
    expect(BoardTaskSchema.safeParse({ ...task(), title: '😀'.repeat(201) }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task(), title: '' }).success).toBe(false);
  });
});

// What an older reader prints of a task: the set's version 5, with neither `updatedAt` nor `reopens`, and its outcomes
// with no `form`
const asOfFive = (value: Record<string, unknown>): Record<string, unknown> => {
  const older = without(without(value, 'updatedAt'), 'reopens');
  return { ...older, outcomes: (older.outcomes as Record<string, unknown>[]).map((outcome) => without(outcome, 'form')) };
};

describe('a reader of either side of the set’s version 6', () => {
  const v6 = list.tasks.find((entry) => entry.id === 't3')!; // reopened once, from a withdrawal

  it('reads a sminos of version 5: no `set`, no `updatedAt`, no `reopens`, no `form`, and says it takes no reopen', () => {
    const snapshot = BoardSnapshotSchema.parse({ v: 1, seq: 3, tasks: list.tasks.map(asOfFive) });
    expect(snapshot.set).toBeUndefined();
    expect(snapshot.tasks.map((entry) => [entry.updatedAt, entry.reopens])).toEqual(list.tasks.map(() => [undefined, undefined]));
    expect(setTakesReopen(snapshot.set)).toBe(false);
  });

  it('keeps all three from a sminos of version 6, and says it takes a reopen', () => {
    const snapshot = BoardSnapshotSchema.parse(list);
    expect(snapshot.set).toBe(6);
    const t3 = snapshot.tasks.find((entry) => entry.id === 't3')!;
    expect([t3.updatedAt, t3.reopens]).toEqual([v6.updatedAt, v6.reopens]);
    expect(setTakesReopen(snapshot.set)).toBe(true);
  });

  it('reads a version 5 reader over a store a version 6 command wrote, its tasks carrying `updatedAt` and `reopens`, as under 6', () => {
    const snapshot = BoardSnapshotSchema.parse(without(list as unknown as Record<string, unknown>, 'set'));
    expect(snapshot.tasks.find((entry) => entry.id === 't3')!.reopens).toHaveLength(1); // handed on as the store holds it
    expect(setTakesReopen(snapshot.set)).toBe(false); // and read only by the answer's `set`, never by the fields' presence
  });

  it('says a reopen is taken from the set’s version 6 on, and not before, nor where no version is said', () => {
    expect(SET_REOPENS).toBe(6);
    expect([undefined, 1, 5, 6, 7].map(setTakesReopen)).toEqual([false, false, false, true, true]);
  });

  it('holds the new fields to their types where they are given: a reopen’s closing, its reason’s length, a positive `set` and `form`', () => {
    const reopen = (v6.reopens as Record<string, unknown>[])[0]!;
    expect(BoardTaskSchema.safeParse({ ...v6, reopens: [{ ...reopen, was: null }] }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...v6, reopens: [{ ...reopen, text: '😀'.repeat(10_000) }] }).success).toBe(true);
    expect(BoardTaskSchema.safeParse({ ...v6, reopens: [{ ...reopen, text: '😀'.repeat(10_001) }] }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...v6, updatedAt: '2026-11-27 16:10' }).success).toBe(false);
    expect(BoardSnapshotSchema.safeParse({ ...list, set: 0 }).success).toBe(false);
    expect(BoardShownSchema.safeParse({ v: 1, seq: 3, set: 6.5, task: v6 }).success).toBe(false);
    const waiting = JSON.parse(readFileSync(join(SET, 'examples/waiting.json'), 'utf8')) as { waiting: Record<string, unknown>[] };
    expect(BoardWaitingSchema.safeParse({ ...waiting, waiting: [{ ...waiting.waiting[0], form: 0 }] }).success).toBe(false);
    expect(BoardWaitingSchema.safeParse({ ...waiting, waiting: waiting.waiting.map((row) => without(row, 'form')) }).success).toBe(true); // a row of version 5
  });
});

describe('a line', () => {
  const done = { v: 1, key: '5eed0000-0000-4000-8000-00000000c001', act: 'done', task: 't1', revision: 2, text: '', wake: null };

  it('is closed: a member its act does not list is refused', () => {
    expect(BoardActLineSchema.safeParse(done).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, by: 'page' }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, act: 'comment' }).success).toBe(false); // a comment names no revision
  });

  it('holds the pin’s rules: a decline and a comment say something, whitespace is something, a key is a lower-case UUID, a text is well formed', () => {
    expect(BoardActLineSchema.safeParse({ ...done, act: 'decline', text: '' }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, act: 'decline', text: ' ' }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, key: done.key.toUpperCase() }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, text: 'logged in \ud800' }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, text: '😀'.repeat(10_000) }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, text: '😀'.repeat(10_001) }).success).toBe(false);
  });

  it('takes the human’s reopen (the set’s version 6): a revision, a reason that may be empty, and no wake', () => {
    const reopen = { v: 1, key: done.key, act: 'reopen', task: 't1', revision: 2, text: '' };
    expect(BoardActLineSchema.safeParse(reopen).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...reopen, text: 'the console still asks for a login' }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...reopen, wake: null }).success).toBe(false); // a reopen wakes nobody
    expect(BoardActLineSchema.safeParse(without(reopen, 'revision')).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...reopen, revision: 0 }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...reopen, text: 'still \udfff' }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...reopen, text: '😀'.repeat(10_001) }).success).toBe(false);
  });

  it('is never a `shown` or a `tell`, a deliverer’s lines', () => {
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'shown', task: 't1', session: '5eed0000-0000-4000-8000-0000000000a2', keys: ['t1.1'] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'tell', task: 't1', session: '5eed0000-0000-4000-8000-0000000000a3', keys: ['t1.1'] }).success).toBe(false);
  });
});

describe('the door’s answer to a reopen', () => {
  const head = { v: 1, key: '5eed0000-0000-4000-8000-00000000c060', act: 'reopen' };

  it('reads each verdict §23 gives a reopen, and no other shape', () => {
    for (const verdict of [
      { ...head, verdict: 'applied', task: 't1', revision: 3, state: 'open' },
      { ...head, verdict: 'open', task: 't1', revision: 3, state: 'open' },
      { ...head, verdict: 'stale', task: 't1', revision: 2, state: 'withdrawn' },
      { ...head, verdict: 'unknown', task: 't9' },
      { ...head, verdict: 'refused', reason: 'too-many-open' },
      { ...head, verdict: 'refused', reason: 'key-reused' },
    ]) expect(BoardReopenVerdictSchema.parse(verdict), JSON.stringify(verdict)).toEqual(verdict);
    expect(BoardReopenVerdictSchema.safeParse({ ...head, verdict: 'applied', task: 't1', revision: 3, state: 'done' }).success).toBe(false); // applied is open
    expect(BoardReopenVerdictSchema.safeParse({ ...head, verdict: 'stale', task: 't1', revision: 2, state: 'open' }).success).toBe(false); // stale is closed
    expect(BoardReopenVerdictSchema.safeParse({ ...head, verdict: 'closed', task: 't1', revision: 2, state: 'done' }).success).toBe(false);
    expect(BoardReopenVerdictSchema.safeParse({ ...head, act: 'done', verdict: 'applied', task: 't1', revision: 3, state: 'open' }).success).toBe(false);
  });

  it('rides `reopened` beside the verdicts, which an answer with no reopen leaves out', () => {
    const applied = { ...head, verdict: 'applied', task: 't1', revision: 3, state: 'open' };
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [], reopened: [applied] })).toEqual({ ok: true, verdicts: [], reopened: [applied] });
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [] })).toEqual({ ok: true, verdicts: [] });
    expect(BoardActResultSchema.safeParse({ ok: true, verdicts: [applied] }).success).toBe(false); // a reopen's verdict is not among the others
  });
});

describe('the service’s answers', () => {
  it('read as the page parses them: a board, why it cannot be read, a task, no task', () => {
    expect(BoardReadSchema.safeParse({ ok: true, board: list }).success).toBe(true);
    expect(BoardReadSchema.safeParse({ ok: true, board: list, wakesMaws: true }).success).toBe(true);
    expect(BoardReadSchema.safeParse({ ok: false, why: 'old-sminos', detail: 'The installed sminos is older than the Task Board.' }).success).toBe(true);
    expect(BoardReadSchema.safeParse({ ok: false, why: 'gone', detail: '' }).success).toBe(false);
    expect(TaskReadSchema.parse({ ok: true, task: null })).toEqual({ ok: true, task: null });
    expect(TaskReadSchema.parse({ ok: true, seq: 3, task: task() })).toMatchObject({ ok: true, seq: 3, task: { id: 't1' } });
    expect(TaskReadSchema.parse({ ok: true, seq: 3, set: 6, task: task() })).toMatchObject({ ok: true, seq: 3, set: 6 }); // the reader's `set` (B6)
  });
});

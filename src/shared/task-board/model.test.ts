// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what MAWS reads is parsed
// openly and what it sends exactly. A reader's answer from a sminos before the set's version 3 (no `project_name`) and
// one from a later sminos (a field the model does not know) both read; a field it knows must be of its type; a line is
// closed; lengths are code points.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardActLineSchema, BoardReadSchema, BoardSnapshotSchema, BoardTaskSchema, TaskReadSchema, type BoardTask } from './model';

const SET = join(__dirname, '../../../test/fixtures/task-board/set');
const list = JSON.parse(readFileSync(join(SET, 'examples/list.json'), 'utf8')) as { v: number; seq: number; tasks: Record<string, unknown>[] };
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
    expect(Object.keys(snapshot)).toEqual(['v', 'seq', 'tasks']);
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

  it('is never a `shown` or a `tell`, a deliverer’s lines', () => {
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'shown', task: 't1', session: '5eed0000-0000-4000-8000-0000000000a2', keys: ['t1.1'] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'tell', task: 't1', session: '5eed0000-0000-4000-8000-0000000000a3', keys: ['t1.1'] }).success).toBe(false);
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
  });
});

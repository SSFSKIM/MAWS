// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what MAWS reads is parsed
// openly. A reader's answer from a sminos of an earlier version of the set (none of the fields later ones added) and one
// from a later sminos (a field the model does not know) both read, and what an older reader hands on unchecked (who closed
// a task, its linked copies, what became of a notice) is read as none where it does not read, never failing the board.
// pin.test.ts holds the lines MAWS sends and the verdicts it reads to the pinned set.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardClosingEntrySchema, BoardShownSchema, BoardSnapshotSchema, BoardTaskSchema, BoardWaitingSchema, type BoardTask } from './model';

const SET = join(__dirname, '../../../test/fixtures/task-board/set');
const list = JSON.parse(readFileSync(join(SET, 'examples/list.json'), 'utf8')) as { v: number; set?: number; seq: number; tasks: Record<string, unknown>[] };
const shown = JSON.parse(readFileSync(join(SET, 'examples/show.json'), 'utf8')) as { v: number; set: number; seq: number; task: Record<string, unknown> & { comments: Record<string, unknown>[]; outcomes: Record<string, unknown>[] } };
const task = (): Record<string, unknown> & { target: Record<string, unknown> } => structuredClone(list.tasks[0]) as Record<string, unknown> & { target: Record<string, unknown> };
const without = <T extends Record<string, unknown>>(value: T, ...names: string[]): T => Object.fromEntries(Object.entries(value).filter(([field]) => !names.includes(field))) as T;

describe('a reader’s task', () => {
  it('drops a field it does not know, on a task, its target, an outcome and the snapshot, and never fails on one', () => {
    const later = { ...task(), lately: 1, target: { ...task().target, lately: 'x' } };
    const parsed = BoardTaskSchema.parse(later) as BoardTask & { lately?: unknown };
    expect(parsed.lately).toBeUndefined();
    expect((parsed.target as Record<string, unknown>).lately).toBeUndefined();
    const snapshot = BoardSnapshotSchema.parse({ ...list, lately: true, tasks: [later] });
    expect(Object.keys(snapshot)).toEqual(['v', 'seq', 'tasks', 'set']);
  });

  it('counts a title’s length in code points, as the set does', () => {
    expect(BoardTaskSchema.safeParse({ ...task(), title: '😀'.repeat(200) }).success).toBe(true); // 400 UTF-16 units
    expect(BoardTaskSchema.safeParse({ ...task(), title: '😀'.repeat(201) }).success).toBe(false);
  });

  it('reads a sminos of the set’s first versions, which prints none of the fields later ones added', () => {
    type Printed = Record<string, unknown>;
    const strip = (value: unknown, ...names: string[]): unknown[] => (value as Printed[]).map((entry) => without(entry, ...names));
    const first = (value: Printed): Printed => ({
      ...without(value, 'project_name', 'updatedAt', 'reopens', 'files', 'deferred', 'closings', 'links'),
      target: without(value.target as Printed, 'project_name'),
      closed: value.closed === null ? null : without(value.closed as Printed, 'by', 'dismissed', 'press'),
      comments: strip(value.comments, 'files', 'wordless', 'links', 'press'),
      outcomes: strip(value.outcomes, 'retold', 'form', 'files', 'deferred', 'by', 'delivery', 'press'),
    });
    expect(BoardSnapshotSchema.safeParse({ v: 1, seq: 3, tasks: [...list.tasks, shown.task].map(first) }).error).toBeUndefined();
    const waiting = JSON.parse(readFileSync(join(SET, 'examples/waiting.json'), 'utf8')) as { waiting: Printed[] };
    const rows = waiting.waiting.map((row) => ({ ...without(row, 'shown', 'retold', 'form', 'deferred', 'by', 'press'), target: without(row.target as Printed, 'project_name') }));
    expect(BoardWaitingSchema.safeParse({ v: 1, seq: 3, waiting: rows }).error).toBeUndefined();
  });
});

const FILE = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', name: 'shot.png', kind: 'image/png', bytes: 28 };

describe('a file’s name', () => {
  it('is refused where it is a path, a control character or past 100 code points (Y5)', () => {
    const at = (file: Record<string, unknown>) => BoardTaskSchema.safeParse({ ...task(), files: [file] }).success;
    expect(at(FILE)).toBe(true);
    for (const name of ['', '.', '..', 'a/b.png', 'a\\b.png', 'a\u0000b', 'tab\there', 'del\u007f', 'c1\u0085', 'lone\ud800', 'x'.repeat(101)]) expect(at({ ...FILE, name }), JSON.stringify(name)).toBe(false);
    for (const name of ['...', '.hidden', 'console (2).png', '스크린샷 2026-12-02.png', '😀'.repeat(100)]) expect(at({ ...FILE, name }), name).toBe(true);
  });
});

// B8's M5 (§46, L35): who closed a task, read as the pin's readers read it
const A1 = '5eed0000-0000-4000-8000-0000000000a1';
const A2 = '5eed0000-0000-4000-8000-0000000000a2';
const closer = (session = A2): Record<string, unknown> => ({ thread: null, session, alias: 'relay-fix', project: '1c0de000-0000-5000-8000-0000000000aa' });
const sessionsDone = (): Record<string, unknown> & { closed: Record<string, unknown>; outcomes: Record<string, unknown>[] } =>
  structuredClone(list.tasks.find((entry) => entry.id === 't5')) as Record<string, unknown> & { closed: Record<string, unknown>; outcomes: Record<string, unknown>[] };
const AT = '2026-11-27T16:20:00.000Z';
const own = { how: 'done', seq: 5, at: '2026-11-27T16:15:00.000Z', text: 'ran the migration', by: closer(A1) };
const dismissal = { how: 'done', seq: 7, at: AT, text: 'already merged', dismissed: true };
const closingsOf = (closings: unknown[]) => BoardTaskSchema.parse({ ...sessionsDone(), closings }).closings;

describe('a reader of either side of the set’s version 9', () => {
  it('reads a `by` that does not read as none: absent on a closing, null on an outcome and a waiting row, and the board still reads', () => {
    for (const by of [{ ...closer(), thread: 'not-an-id' }, { ...closer(), alias: 7 }, without(closer(), 'project'), { ...closer(), session: 'A2' }, 'relay-fix', null]) {
      const task = sessionsDone();
      const parsed = BoardTaskSchema.safeParse({ ...task, closed: { ...task.closed, by }, outcomes: task.outcomes.map((outcome) => ({ ...outcome, by })) });
      expect(parsed.error, JSON.stringify(by)).toBeUndefined();
      expect([parsed.data?.closed?.by, parsed.data?.outcomes[0]?.by], JSON.stringify(by)).toEqual([undefined, null]);
    }
    const waiting = JSON.parse(readFileSync(join(SET, 'examples/waiting.json'), 'utf8')) as { waiting: Record<string, unknown>[] };
    const rows = BoardWaitingSchema.parse({ ...waiting, waiting: waiting.waiting.map((row) => ({ ...row, by: { thread: 7 } })) }).waiting;
    expect(rows.every((row) => row.by === null)).toBe(true);
    // a closer with a member of its own still reads, the member dropped
    expect(BoardTaskSchema.parse({ ...sessionsDone(), closed: { ...sessionsDone().closed, by: { ...closer(), later: 1 } } }).closed?.by).toEqual(closer());
  });

  it('reads an entry of `closings` as the pin’s `closing_entry` does: a dismissal or a session’s done, each left out where it does not read', () => {
    expect(closingsOf([own, dismissal])).toEqual([own, dismissal]);
    // a dismissal wins where both are there, given without `by`; a session's done without `dismissed`
    expect(closingsOf([{ ...dismissal, by: closer() }, { ...own, dismissed: false }])).toEqual([dismissal, own]);
    const left = [
      { how: 'withdrawn', seq: 3, at: AT, text: 'not needed', by: closer() },
      { how: 'done', seq: 3, at: AT, text: 'neither marker' },
      { ...own, by: { ...closer(), thread: 'x' } }, // a `by` that does not read and no dismissal
      { ...own, seq: 0 },
      { ...own, at: '2026-02-30T10:00:00.000Z' },
      { ...own, at: '2026-11-27T10:00:60.000Z' },
      { ...own, at: '2026-11-27T24:00:00.000Z' },
      { ...own, at: '0000-01-01T00:00:00.000Z' },
      { ...own, at: '2026-11-27T10:00:00Z' },
      { ...own, text: 'x'.repeat(10_001) },
      { ...own, text: 'a \ud800 b' },
      { ...dismissal, dismissed: 1 },
      'done',
      null,
    ];
    expect(closingsOf([...left, own])).toEqual([own]);
    expect(closingsOf([{ ...own, text: '😀'.repeat(10_000) }])).toHaveLength(1); // 10,000 code points, 20,000 UTF-16 units
    expect(BoardClosingEntrySchema.safeParse({ ...dismissal, text: '' }).success).toBe(true);
  });
});

// B9's §51 (N17, N20): a task's and an agent's comment's linked copies, read as the pin's readers read them
const LINK = { path: 'docs/report.md', id: 'f9fc403a985e010b8afe34715e3cbb7bcf4116b599b86bd5b3308df372b1b590', kind: 'text/plain', bytes: 41, at: '2026-11-27T16:00:00.000Z' };

describe('a reader of either side of the set’s version 11', () => {
  it('never fails a board for `links`: an entry that does not read is left out, a `links` that is no list is none, and the rest of the task reads (N20)', () => {
    const bad = [{ ...LINK, kind: 'text/html' }, { ...LINK, path: 'x'.repeat(1025) }, without(LINK, 'at'), 'docs/report.md', null];
    const parsed = BoardSnapshotSchema.parse({ ...list, tasks: [{ ...task(), links: [LINK, ...bad, LINK] }] });
    expect(parsed.tasks[0]!.links).toEqual([LINK, LINK]);
    const comment = { ...(shown.task.comments[0] as Record<string, unknown>), links: [...bad, LINK] };
    expect(BoardShownSchema.parse({ ...shown, task: { ...shown.task, comments: [comment] } }).task.comments[0]!.links).toEqual([LINK]);
    expect(BoardTaskSchema.parse({ ...task(), links: 'docs/report.md' }).links).toEqual([]);
    expect(BoardTaskSchema.parse({ ...task(), links: null }).links).toEqual([]);
    expect(BoardTaskSchema.parse(without(task(), 'links'))).not.toHaveProperty('links'); // absent stays absent
  });
});

// The Task Board's B10 (M2; docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9): from the set's version
// 10 each outcome carries its `delivery`, the reader's judgment of what became of its notice; a reader older than 10, or a
// daemon of before B10 that hands its reads on through a model that knows no `delivery`, gives none, and one that does
// not read is read as absent: the board is read whatever it holds
describe('a reader of either side of the set’s version 10', () => {
  const t6 = () => structuredClone(list.tasks.find((entry) => entry.id === 't6')) as Record<string, unknown> & { outcomes: Record<string, unknown>[] };

  it('reads a `delivery` that does not read as absent, and the board still reads', () => {
    const good = { state: 'delivered', at: '2026-11-27T16:40:00.000Z', answer: 'sent' };
    for (const delivery of [{ ...good, state: 'pushed' }, { ...good, at: '2026-11-27T16:40:00Z' }, { ...good, at: '2026-13-01T14:02:00.000Z' }, { ...good, at: '2026-02-30T14:02:00.000Z' }, { ...good, at: 7 }, { ...good, answer: 1 }, without(good, 'at'), without(good, 'answer'), without(good, 'state'), 'delivered', 1, []]) {
      const task = t6();
      const parsed = BoardTaskSchema.safeParse({ ...task, outcomes: task.outcomes.map((outcome) => ({ ...outcome, delivery })) });
      expect(parsed.error, JSON.stringify(delivery)).toBeUndefined();
      expect(parsed.data?.outcomes.map((outcome) => outcome.delivery), JSON.stringify(delivery)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    }
    const board = BoardSnapshotSchema.safeParse({ ...list, tasks: list.tasks.map((entry) => (entry.id === 't6' ? { ...t6(), outcomes: t6().outcomes.map((outcome) => ({ ...outcome, delivery: { state: 'lost' } })) } : entry)) });
    expect(board.success, 'the board is read').toBe(true);
    // a member of its own is dropped, as anywhere in a reader's answer, and the delivery kept
    expect(BoardTaskSchema.parse({ ...t6(), outcomes: [{ ...t6().outcomes[0], delivery: { ...good, later: 1 } }] }).outcomes[0]!.delivery).toEqual(good);
  });
});

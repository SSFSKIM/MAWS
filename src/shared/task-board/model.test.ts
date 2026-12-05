// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what MAWS reads is parsed
// openly and what it sends exactly. A reader's answer from a sminos before the set's version 3 (no `project_name`) and
// one from a later sminos (a field the model does not know) both read; a field it knows must be of its type; a line is
// closed; lengths are code points. The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §25, W10 and W18): a reader of either side of the set's version 6 reads, and its answer's `set` alone says whether a
// task's `updatedAt` and `reopens` are kept current and the door takes a reopen. The Task Board's B7 (M2;
// docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y21 to Y23): a reader of either side of the set's
// version 7 reads, and a task's files are drawn only from a read whose `set` is 7 or more and whose service said it
// reads and stages files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardActLineSchema, BoardActResultSchema, BoardFileMissingSchema, BoardFileReadSchema, BoardReadSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardStageSchema, BoardTaskSchema, BoardVerdictSchema, BoardWaitingSchema, isFileId, readTakesFiles, SET_FILES, SET_REOPENS, setTakesFiles, setTakesReopen, TaskReadSchema, type BoardTask } from './model';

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
    expect(snapshot.set).toBe(7); // the pin's readers are of version 7, which takes a reopen too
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

// B7's §32: what the pin's version 7 adds, read openly where MAWS reads and exactly where it sends
const shown = JSON.parse(readFileSync(join(SET, 'examples/show.json'), 'utf8')) as { v: number; set: number; seq: number; task: Record<string, unknown> & { comments: Record<string, unknown>[]; outcomes: Record<string, unknown>[] } };
const filesOff = (value: Record<string, unknown>): Record<string, unknown> => ({
  ...without(value, 'files'),
  comments: (value.comments as Record<string, unknown>[]).map((comment) => without(without(comment, 'files'), 'wordless')),
  outcomes: (value.outcomes as Record<string, unknown>[]).map((outcome) => without(outcome, 'files')),
});
const FILE = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', name: 'shot.png', kind: 'image/png', bytes: 28 };

describe('a reader of either side of the set’s version 7', () => {
  it('reads a sminos of version 6, with no files anywhere, and says it takes none', () => {
    const six = BoardShownSchema.parse({ ...shown, set: 6, task: filesOff(shown.task) });
    expect([six.task.files, six.task.comments.map((c) => c.files), six.task.outcomes.map((o) => o.files)]).toEqual([undefined, [undefined, undefined], [undefined, undefined]]);
    expect(setTakesFiles(six.set)).toBe(false);
    expect(readTakesFiles(six.set, true)).toBe(false);
  });

  it('keeps every file from a sminos of version 7: a task’s, a comment’s, an outcome’s, and a comment’s `wordless`', () => {
    const seven = BoardShownSchema.parse(shown);
    expect(seven.task.files).toEqual(shown.task.files);
    expect(seven.task.comments.map((c) => [c.files, c.wordless])).toEqual(shown.task.comments.map((c) => [c.files, c.wordless]));
    expect(seven.task.outcomes.map((o) => o.files)).toEqual(shown.task.outcomes.map((o) => o.files));
    expect(readTakesFiles(seven.set, true)).toBe(true);
  });

  it('reads a version 6 reader over a store a version 7 command wrote, its files handed on, and gives no files: only `set` and the service’s word decide (Y23)', () => {
    const older = BoardShownSchema.parse(without(shown as unknown as Record<string, unknown>, 'set'));
    expect(older.task.files).toEqual(shown.task.files); // handed on as the store holds them
    expect(readTakesFiles(older.set, true)).toBe(false);
    expect(readTakesFiles(6, true)).toBe(false);
    // a daemon of before B7 passes the reader's set 7 on and says nothing of files
    expect(readTakesFiles(7, undefined)).toBe(false);
    expect([SET_FILES, [undefined, 6, 7, 8].map(setTakesFiles)]).toEqual([7, [false, false, true, true]]);
  });

  it('holds a file’s record to the set’s forms: a 64-hex id, a name of Y5, one of the seven kinds, a size from 0', () => {
    const at = (file: Record<string, unknown>) => BoardTaskSchema.safeParse({ ...task(), files: [file] }).success;
    expect(at(FILE)).toBe(true);
    expect(at({ ...FILE, id: FILE.id.toUpperCase() })).toBe(false);
    expect(at({ ...FILE, kind: 'image/svg+xml' })).toBe(false);
    expect(at({ ...FILE, bytes: -1 })).toBe(false);
    for (const name of ['', '.', '..', 'a/b.png', 'a\\b.png', 'a\u0000b', 'tab\there', 'del\u007f', 'c1\u0085', 'lone\ud800', 'x'.repeat(101)]) expect(at({ ...FILE, name }), JSON.stringify(name)).toBe(false);
    for (const name of ['...', '.hidden', 'console (2).png', '스크린샷 2026-12-02.png', '😀'.repeat(100)]) expect(at({ ...FILE, name }), name).toBe(true);
    expect(BoardTaskSchema.safeParse({ ...task(), files: Array.from({ length: 21 }, () => FILE) }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task(), files: Array.from({ length: 20 }, () => FILE) }).success).toBe(true);
    expect([isFileId(FILE.id), isFileId(`${FILE.id}0`), isFileId('../x')]).toEqual([true, false, false]);
  });

  it('keeps a comment’s text read as it was, 1 to 10,000 characters: a wordless comment’s is the store’s own', () => {
    const comment = shown.task.comments[1]!;
    expect(comment).toMatchObject({ text: '(1 file)', wordless: true });
    expect(BoardShownSchema.safeParse({ ...shown, task: { ...shown.task, comments: [{ ...comment, text: '' }] } }).success).toBe(false);
  });
});

describe('a line with files (the set’s version 7)', () => {
  const files = [{ id: FILE.id, name: 'proof.png' }];
  const done = { v: 1, key: '5eed0000-0000-4000-8000-00000000c070', act: 'done', task: 't1', revision: 1, text: 'rotated', wake: null, files };

  it('takes one to eight files of an id and a name on a done, a decline and a comment, the names distinct', () => {
    expect(BoardActLineSchema.safeParse(done).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, act: 'decline', text: 'not mine' }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...without(done, 'revision'), act: 'comment' }).success).toBe(true);
    const eight = Array.from({ length: 8 }, (_, i) => ({ id: FILE.id, name: `${i}.png` }));
    expect(BoardActLineSchema.safeParse({ ...done, files: eight }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, files: [...eight, { id: FILE.id, name: '8.png' }] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, files: [] }).success).toBe(false); // "no files" has one form: none
    expect(BoardActLineSchema.safeParse({ ...done, files: [files[0], files[0]] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, files: [{ ...files[0], kind: 'image/png' }] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...done, files: [{ id: FILE.id }] }).success).toBe(false);
  });

  it('lets a comment say nothing only where it carries a file, and a decline never', () => {
    const comment = { v: 1, key: done.key, act: 'comment', task: 't1', text: '', wake: null };
    expect(BoardActLineSchema.safeParse(comment).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...comment, files }).success).toBe(true);
    expect(BoardActLineSchema.safeParse({ ...done, act: 'decline', text: '' }).success).toBe(false);
  });

  it('refuses files on a seen and a reopen', () => {
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'seen', task: 't1', seq: 1, files }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ v: 1, key: done.key, act: 'reopen', task: 't1', revision: 2, text: '', files }).success).toBe(false);
  });
});

describe('the service’s answers with files (B7’s §32)', () => {
  const missing = { v: 1, key: '5eed0000-0000-4000-8000-00000000c071', act: 'done', verdict: 'refused', reason: 'file-missing' };

  it('reads `file-missing` apart from every other verdict, and carries its key in `fileMissing` beside the verdicts', () => {
    expect(BoardFileMissingSchema.parse(missing)).toEqual(missing);
    expect(BoardVerdictSchema.safeParse(missing).success).toBe(false);
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [], fileMissing: [missing.key] })).toEqual({ ok: true, verdicts: [], fileMissing: [missing.key] });
    expect(BoardActResultSchema.safeParse({ ok: true, verdicts: [missing] }).success).toBe(false);
  });

  it('carries `files: true` on a board read and a task read where the service reads and stages files, and nothing else there', () => {
    expect(BoardReadSchema.parse({ ok: true, board: list, files: true })).toMatchObject({ files: true });
    expect(BoardReadSchema.safeParse({ ok: true, board: list, files: false }).success).toBe(false);
    expect(TaskReadSchema.parse({ ok: true, seq: 3, set: 7, task: task(), files: true })).toMatchObject({ files: true });
  });

  it('reads a page of a file and why there is none, and a staging’s steps', () => {
    expect(BoardFileReadSchema.parse({ ok: true, kind: 'video/mp4', bytes: 9, content: 'AAAA' })).toEqual({ ok: true, kind: 'video/mp4', bytes: 9, content: 'AAAA' });
    expect(BoardFileReadSchema.safeParse({ ok: true, kind: 'text/plain', bytes: 9, content: '' }).success).toBe(false);
    for (const why of ['gone', 'failed']) expect(BoardFileReadSchema.safeParse({ ok: false, why }).success, why).toBe(true);
    const staged = { ok: true, file: { id: FILE.id, kind: 'image/png', bytes: 28 } };
    expect(BoardStageSchema.parse(staged)).toEqual(staged);
    expect(BoardStageSchema.parse({ ok: true, upload: 'u1' })).toEqual({ ok: true, upload: 'u1' });
    expect(BoardStageSchema.parse({ ok: true })).toEqual({ ok: true });
    for (const why of ['busy', 'gone', 'too-large', 'kind', 'full', 'old-sminos', 'failed']) expect(BoardStageSchema.safeParse({ ok: false, why, message: 'm' }).success, why).toBe(true);
    // a malformed commit's or begin's answer is not taken for a bare acknowledgement
    for (const answer of [{ ok: true, file: { id: 'x', kind: 'image/png', bytes: 1 } }, { ok: true, file: null }, { ok: true, upload: 7 }, { ok: true, file: { ...(staged as { file: object }).file, extra: 1 } }, { ok: true, upload: 'u1', file: (staged as { file: object }).file }]) {
      expect(BoardStageSchema.safeParse(answer).success, JSON.stringify(answer)).toBe(false);
    }
  });
});

// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what MAWS reads is parsed
// openly and what it sends exactly. A reader's answer from a sminos before the set's version 3 (no `project_name`) and
// one from a later sminos (a field the model does not know) both read; a field it knows must be of its type; a line is
// closed; lengths are code points. The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §25, W10 and W18): a reader of either side of the set's version 6 reads, and its answer's `set` alone says whether a
// task's `updatedAt` and `reopens` are kept current and the door takes a reopen. The Task Board's B7 (M2;
// docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y21 to Y23): a reader of either side of the set's
// version 7 reads, and a task's files are drawn only from a read whose `set` is 7 or more and whose service said it
// reads and stages files. The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14
// to L16): a reader of either side of the set's version 8 reads, a task's and an outcome's `deferred` among it, a defer
// and an undefer are lines of their own, and their verdicts ride `deferred` beside the others. B8's M5 (§46, L35 and L36):
// a reader of either side of the set's version 9 reads, who closed a task among it, a `by` or an entry of `closings`
// that does not read read as none and never failing the board; a dismiss is a line of its own, its verdicts in `dismissed`.
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17 and N20): a reader of
// either side of the set's version 11 reads, a task's and a comment's `links` kept where they read and an entry that does
// not read left out, never failing the board; a surface takes them only from a read whose `set` is 11 or more and whose
// service said it hands them on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BoardActLineSchema, BoardActResultSchema, BoardClosingEntrySchema, BoardDeferVerdictSchema, BoardDeliverySchema, BoardDismissVerdictSchema, BoardFileMissingSchema, BoardFileReadSchema, BoardLinkedReadSchema, BoardLinkSchema, BoardReadSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardStageSchema, BoardTaskSchema, BoardVerdictSchema, BoardWaitingSchema, isCalendarDay, isDeferred, isFileId, readTakesFiles, readTakesLinks, SET_DEFERS, SET_DISMISS, SET_FILES, SET_LINKS, SET_REOPENS, setTakesDefer, setTakesDismiss, setTakesFiles, setTakesLinks, setTakesReopen, showsLater, TaskReadSchema, type BoardTask } from './model';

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
    expect(snapshot.set).toBe(11); // the pin's readers are of version 11, which takes a reopen too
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

// B8's §41: what the pin's version 8 adds, read openly where MAWS reads and exactly where it sends
const deferredTask = (): Record<string, unknown> & { deferred: Record<string, unknown>; outcomes: Record<string, unknown>[] } =>
  structuredClone(list.tasks.find((entry) => entry.id === 't4')) as Record<string, unknown> & { deferred: Record<string, unknown>; outcomes: Record<string, unknown>[] };
const deferralsOff = (value: Record<string, unknown>): Record<string, unknown> => ({ ...without(value, 'deferred'), outcomes: (value.outcomes as Record<string, unknown>[]).map((outcome) => without(outcome, 'deferred')) });

describe('a reader of either side of the set’s version 8', () => {
  it('reads a sminos of version 7, with no `deferred` anywhere, and says it takes no deferral', () => {
    const seven = BoardSnapshotSchema.parse({ ...list, set: 7, tasks: list.tasks.map(deferralsOff) });
    expect(seven.tasks.map((entry) => [entry.deferred, entry.outcomes.map((outcome) => outcome.deferred)])).toEqual(seven.tasks.map((entry) => [undefined, entry.outcomes.map(() => undefined)]));
    expect(seven.tasks.some(isDeferred)).toBe(false);
    expect(setTakesDefer(seven.set)).toBe(false);
  });

  it('keeps a task’s and an outcome’s `deferred` from a sminos of version 8, and says it takes a deferral', () => {
    const eight = BoardSnapshotSchema.parse(list);
    const t4 = eight.tasks.find((entry) => entry.id === 't4')!;
    expect([t4.deferred, t4.outcomes.map((outcome) => outcome.deferred)]).toEqual([deferredTask().deferred, [{ until: '2099-12-10' }]]);
    expect(eight.tasks.map((entry) => [entry.id, isDeferred(entry)])).toEqual([['t1', false], ['t2', false], ['t3', false], ['t4', true], ['t5', false], ['t6', false]]);
    expect(setTakesDefer(eight.set)).toBe(true);
  });

  it('reads a version 7 reader over a store a version 8 command wrote, its `deferred` handed on, and says it takes none: the service drops them (L14)', () => {
    const older = BoardSnapshotSchema.parse({ ...list, set: 7 });
    expect(older.tasks.find((entry) => entry.id === 't4')!.deferred).toEqual(deferredTask().deferred); // as the store holds it, unjudged
    expect(setTakesDefer(older.set)).toBe(false);
  });

  it('says a deferral is taken from the set’s version 8 on, and not before, nor where no version is said', () => {
    expect(SET_DEFERS).toBe(8);
    expect([undefined, 6, 7, 8, 9].map(setTakesDefer)).toEqual([false, false, false, true, true]);
  });

  it('holds a deferral to its forms where it is given: a day as the pin writes one or null, a positive `seq`, an outcome’s key, a note of at most 10,000', () => {
    const at = (deferred: unknown) => BoardTaskSchema.safeParse({ ...deferredTask(), deferred }).success;
    const record = deferredTask().deferred;
    expect([at(record), at({ ...record, until: null }), at(null), at({ ...record, text: '' })]).toEqual([true, true, true, true]);
    for (const deferred of [{ ...record, until: '2099-12-1' }, { ...record, until: 'next week' }, { ...record, seq: 0 }, { ...record, outcome: 't4' }, { ...record, at: '2026-11-27' }, { ...record, text: 'x'.repeat(10_001) }, without(record, 'until'), 'later']) {
      expect(at(deferred), JSON.stringify(deferred).slice(0, 80)).toBe(false);
    }
    const outcome = deferredTask().outcomes[0]!;
    const withOutcome = (deferred: unknown) => BoardTaskSchema.safeParse({ ...deferredTask(), outcomes: [{ ...outcome, deferred }] }).success;
    expect([withOutcome({ until: null }), withOutcome(null), withOutcome({ until: '2099-12-10', later: 1 })]).toEqual([true, true, true]);
    expect([withOutcome({}), withOutcome({ until: 'soon' })]).toEqual([false, false]);
  });

  it('tells a deferred task by its `deferred` alone: there and not null', () => {
    const parsed = BoardTaskSchema.parse(deferredTask());
    expect([isDeferred(parsed), isDeferred({ ...parsed, deferred: null }), isDeferred(BoardTaskSchema.parse(deferralsOff(deferredTask())))]).toEqual([true, false, false]);
  });

  it('draws Later from a read that carries the service’s word and a set of 8 or more, whatever the connection (B8’s L16, M3)', () => {
    const read = (set: number | undefined, defers?: true) => BoardReadSchema.parse({ ok: true, board: { ...list, set }, ...(defers && { defers }) });
    expect([showsLater(read(8, true)), showsLater(read(9, true))]).toEqual([true, true]);
    expect([showsLater(read(7, true)), showsLater(read(undefined, true)), showsLater(read(8))], 'an older door, or a daemon of before B8').toEqual([false, false, false]);
    expect([showsLater(null), showsLater({ ok: false, why: 'failed', detail: '' })]).toEqual([false, false]);
  });

  it('reads a waiting row’s `deferred`, and a row of version 7 with none', () => {
    const waiting = JSON.parse(readFileSync(join(SET, 'examples/waiting.json'), 'utf8')) as { waiting: Record<string, unknown>[] };
    expect(BoardWaitingSchema.parse(waiting).waiting.map((row) => row.deferred).filter((deferred) => deferred !== null)).toEqual([{ until: '2099-12-10' }]);
    expect(BoardWaitingSchema.safeParse({ ...waiting, waiting: waiting.waiting.map((row) => without(row, 'deferred')) }).success).toBe(true);
  });
});

describe('a defer and an undefer (the set’s version 8)', () => {
  const defer = { v: 1, key: '5eed0000-0000-4000-8000-00000000c080', act: 'defer', task: 't2', revision: 1, text: 'after the release', until: '2099-12-10', wake: null };
  const undefer = { v: 1, key: '5eed0000-0000-4000-8000-00000000c090', act: 'undefer', task: 't2' };

  it('takes a defer with a note or none, to a day or with no date, and a wake choice of either kind or none', () => {
    for (const line of [defer, { ...defer, text: '' }, { ...defer, until: null }, { ...defer, wake: true }, { ...defer, wake: false }, { ...defer, until: '2020-01-01' }]) {
      expect(BoardActLineSchema.safeParse(line).success, JSON.stringify(line)).toBe(true);
    }
  });

  it('holds a defer’s `until` to a day the calendar has, and leaves whether it has come to the door', () => {
    for (const until of ['2026-02-30', '2027-02-29', '2026-04-31', '2026-13-01', '0000-01-01', '2099-12-1', '']) expect(BoardActLineSchema.safeParse({ ...defer, until }).success, until).toBe(false);
    expect([isCalendarDay('2028-02-29'), isCalendarDay('2027-02-29'), isCalendarDay('0001-01-01'), isCalendarDay('9999-12-31'), isCalendarDay('2026-12-10T00:00')]).toEqual([true, false, true, true, false]);
  });

  it('is closed, as every line: a defer with no `until`, no revision, files or a member of its own, an undefer with anything but its task', () => {
    expect(BoardActLineSchema.safeParse(without(defer, 'until')).success).toBe(false);
    expect(BoardActLineSchema.safeParse(without(defer, 'revision')).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...defer, files: [{ id: FILE.id, name: 'a.png' }] }).success).toBe(false);
    expect(BoardActLineSchema.safeParse({ ...defer, text: 'x'.repeat(10_001) }).success).toBe(false);
    expect(BoardActLineSchema.safeParse(undefer).success).toBe(true);
    for (const more of [{ revision: 1 }, { text: '' }, { wake: null }, { until: null }]) expect(BoardActLineSchema.safeParse({ ...undefer, ...more }).success, JSON.stringify(more)).toBe(false);
  });
});

describe('the door’s answer to a defer and an undefer', () => {
  const head = { v: 1, key: '5eed0000-0000-4000-8000-00000000c080', task: 't2', revision: 1, state: 'open' };
  const applied = { ...head, act: 'defer', verdict: 'applied', outcome: 't2.1', told: 'next-start' };

  it('reads each verdict §38 gives the two acts, and no other shape', () => {
    const taken = [
      applied,
      { ...head, act: 'defer', verdict: 'stale' },
      { ...head, act: 'undefer', verdict: 'applied' },
      { ...head, act: 'undefer', verdict: 'open' },
      { ...head, act: 'defer', verdict: 'closed', state: 'done' },
      { ...head, act: 'undefer', verdict: 'closed', state: 'withdrawn' },
      { v: 1, key: head.key, act: 'undefer', verdict: 'unknown', task: 't9' },
      { v: 1, key: head.key, act: 'defer', verdict: 'refused', reason: 'until-past' },
      { v: 1, key: head.key, act: 'undefer', verdict: 'refused', reason: 'key-reused' },
    ];
    for (const verdict of taken) expect(BoardDeferVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(true);
    const refused = [
      { ...applied, told: 'later' },
      { ...applied, state: 'done' },
      { ...head, act: 'undefer', verdict: 'stale' }, // an undefer names no revision, so it is never stale
      { ...head, act: 'defer', verdict: 'open' },
      { ...head, act: 'defer', verdict: 'closed', state: 'open' },
      { v: 1, key: head.key, act: 'undefer', verdict: 'refused', reason: 'until-past' },
      { ...applied, act: 'done' },
    ];
    for (const verdict of refused) expect(BoardDeferVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(false);
  });

  it('rides `deferred` beside the verdicts, which an answer with neither act leaves out, and is never among the verdicts', () => {
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [], deferred: [applied] })).toEqual({ ok: true, verdicts: [], deferred: [applied] });
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [] })).not.toHaveProperty('deferred');
    expect(BoardActResultSchema.safeParse({ ok: true, verdicts: [applied] }).success).toBe(false);
    expect(BoardVerdictSchema.safeParse(applied).success).toBe(false);
  });

  it('carries `defers: true` on a board read and a task read where the service judges and sends deferrals, and nothing else there', () => {
    expect(BoardReadSchema.parse({ ok: true, board: list, files: true, defers: true })).toMatchObject({ files: true, defers: true });
    expect(BoardReadSchema.safeParse({ ok: true, board: list, defers: false }).success).toBe(false);
    expect(BoardReadSchema.parse({ ok: true, board: list })).not.toHaveProperty('defers'); // a service of before B8
    expect(TaskReadSchema.parse({ ok: true, seq: 3, set: 8, task: task(), files: true, defers: true })).toMatchObject({ defers: true });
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
// What a reader of the set's version 8 prints of a task a version 9 command never touched: no `closings`, no outcome's `by`
const asOfEight = (value: Record<string, unknown>): Record<string, unknown> => ({ ...without(value, 'closings'), outcomes: (value.outcomes as Record<string, unknown>[]).map((outcome) => without(outcome, 'by')) });
const closingsOf = (closings: unknown[]) => BoardTaskSchema.parse({ ...sessionsDone(), closings }).closings;

describe('a reader of either side of the set’s version 9', () => {
  it('reads a sminos of version 8 over a store of before version 9: no closing has `by` or `dismissed`, no outcome `by`, no task `closings`', () => {
    const eight = BoardSnapshotSchema.parse({ ...list, set: 8, tasks: list.tasks.map((entry) => asOfEight({ ...entry, closed: entry.closed === null ? null : without(entry.closed as Record<string, unknown>, 'by') })) });
    const t5 = eight.tasks.find((entry) => entry.id === 't5')!;
    expect([t5.closed, t5.closings, t5.outcomes.map((outcome) => outcome.by)]).toEqual([{ how: 'done', seq: 9, at: '2026-11-27T16:25:00.000Z', text: 'signed it' }, undefined, [undefined]]);
    expect(setTakesDismiss(eight.set)).toBe(false);
  });

  it('keeps a closing’s `by` and `dismissed`, an outcome’s `by` and a task’s `closings` from a sminos of version 9, and says it takes a dismissal', () => {
    const nine = BoardSnapshotSchema.parse(list);
    const t5 = nine.tasks.find((entry) => entry.id === 't5')!;
    expect([t5.closed?.by, t5.outcomes.map((outcome) => outcome.by), t5.closings]).toEqual([closer(), [closer()], []]);
    const both = BoardTaskSchema.parse({ ...sessionsDone(), closed: dismissal, closings: [own, dismissal] });
    expect([both.closed, both.closings]).toEqual([dismissal, [own, dismissal]]);
    expect(setTakesDismiss(nine.set)).toBe(true);
  });

  it('reads a version 8 reader over a store a version 9 command wrote and keeps all of it: no reader judges who closed a task (L35)', () => {
    // A reader of version 8 hands on the store's own: `closings`, a closing's members and an outcome's `by` as stored
    const stored = { ...sessionsDone(), closed: { ...dismissal, by: closer(A1) }, closings: [own, { ...dismissal, by: closer(A1) }] };
    const older = BoardSnapshotSchema.parse({ ...list, set: 8, tasks: [stored] });
    expect([older.tasks[0]!.closed, older.tasks[0]!.closings, older.tasks[0]!.outcomes.map((outcome) => outcome.by)]).toEqual([{ ...dismissal, by: closer(A1) }, [own, dismissal], [closer()]]);
    expect(setTakesDismiss(older.set)).toBe(false);
  });

  it('says a dismissal is taken from the set’s version 9 on, and not before, nor where no version is said', () => {
    expect(SET_DISMISS).toBe(9);
    expect([undefined, 7, 8, 9, 10].map(setTakesDismiss)).toEqual([false, false, false, true, true]);
  });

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

  it('fails the board on any other member of a closing that does not read, as before: who closed it is the one leniency (L35)', () => {
    const task = sessionsDone();
    expect(BoardTaskSchema.safeParse({ ...task, closed: { ...task.closed, dismissed: 'yes' } }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task, closed: { ...task.closed, how: 'dismissed' } }).success).toBe(false);
    expect(BoardTaskSchema.safeParse({ ...task, closings: 'none' }).success).toBe(false);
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

describe('a dismiss (the set’s version 9)', () => {
  const dismiss = { v: 1, key: '5eed0000-0000-4000-8000-00000000c120', act: 'dismiss', task: 't1', revision: 1, text: 'already merged' };

  it('takes a dismiss with a note or none', () => {
    for (const line of [dismiss, { ...dismiss, text: '' }]) expect(BoardActLineSchema.safeParse(line).success, JSON.stringify(line)).toBe(true);
  });

  it('is closed, as every line: a dismiss with a wake, files, no revision, a note past 10,000 or a lone surrogate, or a member of its own', () => {
    for (const line of [{ ...dismiss, wake: null }, { ...dismiss, files: [{ id: FILE.id, name: 'a.png' }] }, without(dismiss, 'revision'), without(dismiss, 'text'), { ...dismiss, text: 'x'.repeat(10_001) }, { ...dismiss, text: 'a \ud800 b' }, { ...dismiss, until: null }]) {
      expect(BoardActLineSchema.safeParse(line).success, JSON.stringify(line).slice(0, 80)).toBe(false);
    }
  });
});

describe('the door’s answer to a dismiss', () => {
  const head = { v: 1, key: '5eed0000-0000-4000-8000-00000000c120', act: 'dismiss', task: 't1', revision: 1 };
  const applied = { ...head, verdict: 'applied', state: 'done' };

  it('reads each verdict §43 gives a dismiss, and no other shape', () => {
    const taken = [applied, { ...head, verdict: 'stale', state: 'open' }, { ...head, verdict: 'closed', state: 'declined' }, { v: 1, key: head.key, act: 'dismiss', verdict: 'unknown', task: 't9' }, { v: 1, key: head.key, act: 'dismiss', verdict: 'refused', reason: 'key-reused' }];
    for (const verdict of taken) expect(BoardDismissVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(true);
    const refused = [{ ...applied, state: 'open' }, { ...head, verdict: 'stale', state: 'done' }, { ...head, verdict: 'closed', state: 'open' }, { ...head, verdict: 'open', state: 'open' }, { v: 1, key: head.key, act: 'dismiss', verdict: 'refused', reason: 'until-past' }, { ...applied, act: 'done' }];
    for (const verdict of refused) expect(BoardDismissVerdictSchema.safeParse(verdict).success, JSON.stringify(verdict)).toBe(false);
  });

  it('rides `dismissed` beside the verdicts, which an answer with no dismiss leaves out, and is never among the verdicts', () => {
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [], dismissed: [applied] })).toEqual({ ok: true, verdicts: [], dismissed: [applied] });
    expect(BoardActResultSchema.parse({ ok: true, verdicts: [] })).not.toHaveProperty('dismissed');
    expect(BoardActResultSchema.safeParse({ ok: true, verdicts: [applied] }).success).toBe(false);
    expect([BoardVerdictSchema, BoardDeferVerdictSchema, BoardReopenVerdictSchema].map((schema) => schema.safeParse(applied).success)).toEqual([false, false, false]);
  });

  it('carries `dismisses: true` on a board read and a task read where the service sends dismissals, and nothing else there', () => {
    expect(BoardReadSchema.parse({ ok: true, board: list, files: true, defers: true, dismisses: true })).toMatchObject({ defers: true, dismisses: true });
    expect(BoardReadSchema.safeParse({ ok: true, board: list, dismisses: false }).success).toBe(false);
    expect(BoardReadSchema.parse({ ok: true, board: list, defers: true })).not.toHaveProperty('dismisses'); // a service of B8a
    expect(TaskReadSchema.parse({ ok: true, seq: 3, set: 9, task: task(), files: true, defers: true, dismisses: true })).toMatchObject({ dismisses: true });
  });
});

// B9's §51 (N17, N20): a task's and an agent's comment's linked copies, read as the pin's readers read them
const LINK = { path: 'docs/report.md', id: 'f9fc403a985e010b8afe34715e3cbb7bcf4116b599b86bd5b3308df372b1b590', kind: 'text/plain', bytes: 41, at: '2026-11-27T16:00:00.000Z' };
const linksOff = (value: Record<string, unknown>): Record<string, unknown> => ({ ...without(value, 'links'), comments: (value.comments as Record<string, unknown>[]).map((comment) => without(comment, 'links')) });

describe('a reader of either side of the set’s version 11', () => {
  it('reads a sminos of version 10, with no `links` anywhere, and says it takes none', () => {
    const ten = BoardShownSchema.parse({ ...shown, set: 10, task: linksOff(shown.task) });
    expect([ten.task.links, ten.task.comments.map((comment) => comment.links)]).toEqual([undefined, [undefined, undefined]]);
    expect([setTakesLinks(ten.set), readTakesLinks(ten.set, true)]).toEqual([false, false]);
  });

  it('keeps every record from a sminos of version 11, a task’s and an agent’s comment’s, a human’s `[]`', () => {
    const eleven = BoardShownSchema.parse(shown);
    expect([eleven.task.links, eleven.task.comments.map((comment) => comment.links)]).toEqual([shown.task.links, shown.task.comments.map((comment) => comment.links)]);
    expect(eleven.task.comments.map((comment) => comment.links?.length)).toEqual([1, 0]);
    expect(readTakesLinks(eleven.set, true)).toBe(true);
  });

  it('gives a card no linked copy from an older reader or a daemon of before B9: only `set` and the service’s word decide (N17)', () => {
    const older = BoardShownSchema.parse({ ...shown, set: 10 });
    expect(older.task.links).toEqual(shown.task.links); // handed on as the store holds them
    expect(readTakesLinks(older.set, true)).toBe(false);
    expect(readTakesLinks(undefined, true)).toBe(false);
    expect(readTakesLinks(11, undefined)).toBe(false); // a daemon of before B9 passes the reader's set 11 on and says nothing of links
    expect([SET_LINKS, [undefined, 9, 10, 11, 12].map(setTakesLinks)]).toEqual([11, [false, false, false, true, true]]);
  });

  it('holds a record to the pin’s `is_link_record`: a path of 1 to 1,024 code points with no control character or lone surrogate, a 64-hex id, one of nine kinds, a size from 0, a time the calendar has', () => {
    const reads = (record: Record<string, unknown>) => BoardLinkSchema.safeParse(record).success;
    expect(reads(LINK)).toBe(true);
    for (const kind of ['image/png', 'video/webm', 'application/octet-stream']) expect(reads({ ...LINK, kind }), kind).toBe(true);
    for (const path of ['~/shots/a b.png', '/abs/x.md', '보고서.md', 'x'.repeat(1024), '😀'.repeat(1024)]) expect(reads({ ...LINK, path }), path.slice(0, 20)).toBe(true);
    for (const path of ['', 'x'.repeat(1025), 'a\u0000b', 'tab\there', 'del\u007f', 'c1\u0085', 'lone\ud800']) expect(reads({ ...LINK, path }), JSON.stringify(path.slice(0, 20))).toBe(false);
    expect(reads({ ...LINK, id: LINK.id.toUpperCase() })).toBe(false);
    expect(reads({ ...LINK, kind: 'text/html' })).toBe(false);
    expect(reads({ ...LINK, bytes: -1 })).toBe(false);
    expect(reads({ ...LINK, bytes: 1.5 })).toBe(false);
    for (const at of ['2026-02-30T00:00:00.000Z', '2026-11-27T24:00:00.000Z', '0000-01-01T00:00:00.000Z', '2026-11-27']) expect(reads({ ...LINK, at }), at).toBe(false);
    expect(reads(without(LINK, 'at'))).toBe(false);
  });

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

  it('carries `links: true` on a board read and a task read where the service hands on linked copies, and nothing else there', () => {
    expect(BoardReadSchema.parse({ ok: true, board: list, files: true, links: true })).toMatchObject({ links: true });
    expect(BoardReadSchema.safeParse({ ok: true, board: list, links: false }).success).toBe(false);
    expect(BoardReadSchema.parse({ ok: true, board: list })).not.toHaveProperty('links'); // a service of before B9
    expect(TaskReadSchema.parse({ ok: true, seq: 3, set: 11, task: task(), links: true })).toMatchObject({ links: true });
  });

  it('reads a page of a linked copy of any of the nine kinds, and nothing else', () => {
    for (const kind of ['image/png', 'video/mp4', 'text/plain', 'application/octet-stream']) expect(BoardLinkedReadSchema.safeParse({ ok: true, kind, bytes: 9, content: 'AAAA' }).success, kind).toBe(true);
    expect(BoardLinkedReadSchema.safeParse({ ok: true, kind: 'text/html', bytes: 9, content: '' }).success).toBe(false);
    expect(BoardLinkedReadSchema.parse({ ok: false, why: 'gone' })).toEqual({ ok: false, why: 'gone' });
    expect(BoardLinkedReadSchema.safeParse({ ok: false, why: 'missing' }).success).toBe(false);
  });
});

// The Task Board's B10 (M2; docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9): from the set's version
// 10 each outcome carries its `delivery`, the reader's judgment of what became of its notice; a reader older than 10, or a
// daemon of before B10 that hands its reads on through a model that knows no `delivery`, gives none, and one that does
// not read is read as absent: the board is read whatever it holds
describe('a reader of either side of the set’s version 10', () => {
  const t6 = () => structuredClone(list.tasks.find((entry) => entry.id === 't6')) as Record<string, unknown> & { outcomes: Record<string, unknown>[] };

  it('keeps each outcome’s `delivery` from the pin’s readers: one of each state, and null where nothing was sent as a notice', () => {
    const read = BoardSnapshotSchema.parse(list);
    const deliveries = read.tasks.find((entry) => entry.id === 't6')!.outcomes.map((outcome) => outcome.delivery);
    expect(deliveries).toEqual(t6().outcomes.map((outcome) => outcome.delivery));
    expect(deliveries.map((delivery) => delivery?.state)).toEqual(['delivered', 'woken', 'owed', 'not-delivered', 'unknown']);
    expect(read.tasks.find((entry) => entry.id === 't5')!.outcomes.map((outcome) => outcome.delivery)).toEqual([null]);
  });

  it('reads an outcome with no `delivery`, as a reader older than 10 and a daemon of before B10 give it', () => {
    const task = t6();
    const older = BoardTaskSchema.parse({ ...task, outcomes: task.outcomes.map((outcome) => without(outcome, 'delivery')) });
    expect(older.outcomes.map((outcome) => outcome.delivery)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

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

  it('holds a `delivery` to its forms: a state of the five, a time in the store’s form or null, an answer a string or null', () => {
    for (const state of ['delivered', 'woken', 'owed', 'not-delivered', 'unknown']) expect(BoardDeliverySchema.safeParse({ state, at: null, answer: null }).success, state).toBe(true);
    expect(BoardDeliverySchema.safeParse({ state: 'delivered', at: '2026-11-27T16:40:00.000Z', answer: 'sent?' }).success).toBe(true);
    expect(BoardDeliverySchema.safeParse({ state: 'delivered', at: '2026-11-27', answer: 'sent' }).success).toBe(false);
    expect(BoardDeliverySchema.safeParse({ state: 'delivered', at: '2026-13-01T14:02:00.000Z', answer: 'sent' }).success, 'a time of the store’s shape no calendar has').toBe(false);
  });
});

// A task's record in the hosted store (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3 to T5; M2's
// "What it proves"): the body is the task the reader printed, unchanged; the envelope's lapses, bytes and notice are
// read from a short list of its fields. Tasks are the pinned set's examples and steps (test/fixtures/task-board/set/),
// a store's task printed with the one reader field the kind reads that a store does not hold (`target`), and invented
// ones for what the pin cannot show (a deferral, at the set's version 8; seventy files). The Task Board's B9 (M2;
// docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): a record's bytes name the task's linked
// copies after its files, from a reader of the set's version 11.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isStoreKey, isStoreNotice, isStoreRecord, isStoreStub, STORE_RECORD_MAX_FILES } from 'org-protocol';
import { TASK_BOARD_FIXTURES, TASK_BOARD_SET } from '../../../test/support/task-board-records';
import { SET_LINKS } from '@shared/task-board/model';
import { cutTitle, privateNoticeId, readStoreTask, TASK_FILES_SET, TASK_KEPT_MS, TASK_KIND, TASK_PROJECTION, taskNotice, taskNoticeId, taskRecord, taskStub, type StoreTask, type TaskBody } from './records';

type Task = Record<string, unknown>;
const example = (name: 'list' | 'show') => JSON.parse(readFileSync(join(TASK_BOARD_SET, 'examples', `${name}.json`), 'utf8')) as { set: number; tasks?: Task[]; task?: Task };
/**
 * A task of a pinned step's store, as a reader of the set's version 7 prints it: with its `target`, the asker's session,
 * and `files` on the task, each comment and each outcome, `[]` where the store has none, as the stand-in prints them.
 */
function stepTask(step: string, side: 'before' | 'after', id: string): Task {
  const store = JSON.parse(readFileSync(join(TASK_BOARD_FIXTURES, step, side, 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, Task> };
  const task = store.tasks[id]!;
  const asker = (task.askers as Array<{ session: string; thread: string | null }>)[0]!;
  const withFiles = (holder: Task) => ({ ...holder, files: holder.files ?? [] });
  return {
    ...withFiles(task),
    comments: (task.comments as Task[]).map(withFiles),
    outcomes: (task.outcomes as Task[]).map(withFiles),
    target: { session: asker.session, thread: asker.thread, project: task.project, project_name: null, state: 'gone', runner: 'terminal', wake: null, why: '', via: 'self' },
  };
}
const read = (printed: Task, set: number | null = 7): StoreTask => {
  const task = readStoreTask(printed, set);
  expect(task).not.toBeNull();
  return task!;
};
const fileId = (n: number) => createHash('sha256').update(`file ${n}`).digest('hex');
const file = (n: number) => ({ id: fileId(n), name: `shot-${n}.png`, kind: 'image/png', bytes: 100 + n });
const bytesOf = (n: number) => ({ sha256: fileId(n), size: 100 + n, type: 'image/png' });

const LIST = example('list');
const SHOW = example('show');
const OPEN_BLOCKING = LIST.tasks![0]!; // t1, open, blocking, no files
const CLOSED_WITH_FILES = SHOW.task!; // t1, done, its own file, an agent's comment's, a human's comment's (its outcome's) and the done's
/** The same task as a reader below the set's version 8 prints it: no `deferred` on it or its outcomes. */
const undeferred = (holder: Task): Task => Object.fromEntries(Object.entries(holder).filter(([key]) => key !== 'deferred'));
const UNDEFERRED_WITH_FILES = { ...undeferred(CLOSED_WITH_FILES), outcomes: (CLOSED_WITH_FILES.outcomes as Task[]).map(undeferred) };

describe('taskRecord (T3)', () => {
  it('keeps each of the pin’s example tasks as its body, unchanged key for key, and makes a record the store takes', () => {
    for (const printed of [...LIST.tasks!, SHOW.task!]) {
      const record = taskRecord(printed, read(printed, LIST.set), true, LIST.set);
      expect(isStoreRecord(record)).toBe(true);
      expect(record.body).toEqual({ v: 1, task: printed, wakesMaws: true });
      expect(JSON.stringify(record.body.task)).toBe(JSON.stringify(printed));
      expect(record.envelope).toMatchObject({ v: 1, kind: TASK_KIND, id: printed.id, whose: { of: 'machine' } });
    }
  });

  it('carries a task of the set’s version 8 whole, its deferral among it, and its notice while deferred', () => {
    const deferred = { ...OPEN_BLOCKING, deferred: { until: '2027-01-05', at: '2026-11-27T16:20:00.000Z', seq: 6 } };
    const record = taskRecord(deferred, read(deferred, 8), false, 8);
    expect(isStoreRecord(record)).toBe(true);
    expect(record.body).toEqual({ v: 1, task: deferred, wakesMaws: false });
    expect(record.envelope.notice).toEqual(taskNotice(read(OPEN_BLOCKING)));
  });

  // The Task Board's B8 (L14): a reader below set 8 hands on a stored `deferred` unjudged, so a body from it holds none
  describe('an unjudged deferral (T3)', () => {
    const deferral = { until: '2027-01-05', at: '2026-11-27T16:20:00.000Z', seq: 6 };
    const outcome = { at: '2026-11-27T16:21:00.000Z', files: [], key: 't1.1', kind: 'comment', seq: 7, text: '' };
    const printed = { ...OPEN_BLOCKING, deferred: deferral, outcomes: [{ ...outcome, deferred: deferral }, outcome, { ...outcome, key: 't1.2', seq: 8, deferred: null }] };

    it.each([7, null, 1])('drops it from the task and from each outcome for a reader at set %s, and changes nothing else', (set) => {
      const record = taskRecord(printed, read(printed, set), true, set);
      expect(isStoreRecord(record)).toBe(true);
      const expected = { ...without(printed, 'deferred'), outcomes: [outcome, outcome, { ...outcome, key: 't1.2', seq: 8 }] };
      expect(record.body).toEqual({ v: 1, task: expected, wakesMaws: true });
      expect(Object.keys((record.body as TaskBody).task)).toEqual(Object.keys(printed).filter((key) => key !== 'deferred')); // the order of the rest is the printed one
      expect(printed.deferred).toBe(deferral); // the printed object is not touched
      expect(printed.outcomes[0]).toHaveProperty('deferred');
    });

    it('keeps it on the task and on each outcome for a reader at set 8 and after', () => {
      for (const set of [8, 9]) {
        const record = taskRecord(printed, read(printed, set), true, set);
        expect(record.body.task).toEqual(printed);
        expect(JSON.stringify(record.body.task)).toBe(JSON.stringify(printed));
      }
    });

    it('leaves the notice id and the envelope as the printed deferral left them', () => {
      const plain = taskRecord(OPEN_BLOCKING, read(OPEN_BLOCKING, 7), true, 7);
      const dropped = taskRecord(printed, read(printed, 7), true, 7);
      expect(dropped.envelope).toEqual(plain.envelope);
      expect(dropped.envelope.notice).toEqual({ id: taskNoticeId('t1', 1), line: 'Log in to the cloud console' });
    });
  });

  it('says an open task does not lapse, and a closed one lapses thirty days after it closed', () => {
    expect(taskRecord(OPEN_BLOCKING, read(OPEN_BLOCKING), true, 7).envelope.lapses).toBeNull();
    const closed = taskRecord(CLOSED_WITH_FILES, read(CLOSED_WITH_FILES), true, 7);
    expect(closed.envelope.lapses).toBe('2026-12-27T16:15:00.000Z'); // closed.at 2026-11-27T16:15:00.000Z
    expect(Date.parse(closed.envelope.lapses!) - Date.parse('2026-11-27T16:15:00.000Z')).toBe(TASK_KEPT_MS);
  });

  it('names a closed task’s files, each once, its own first and then its comments’ and outcomes’ from the newest back; and carries no notice', () => {
    const record = taskRecord(CLOSED_WITH_FILES, read(CLOSED_WITH_FILES), true, 7);
    expect(record.envelope.bytes).toEqual([
      { sha256: '0acd6e353997af8d678635792e41241275974019883408ce69af39a29fc6ab22', size: 30, type: 'image/png' }, // its own
      { sha256: 'e4e7ae067dd38a3ebdd3a3174713615992010da6f0a52c10e124048ec00fd858', size: 35, type: 'video/quicktime' }, // the done, seq 4
      { sha256: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', size: 28, type: 'image/png' }, // the human's comment and its outcome, seq 3
      { sha256: '68fb04cb554baa1c28d7cc16af22cdb00ebd622ac666a77644f9a9662319ec9c', size: 44, type: 'image/png' }, // the agent's comment, seq 2
    ]);
    expect(record.envelope).not.toHaveProperty('notice');
  });

  it('sends a file a task names three times once', () => {
    const printed = {
      ...OPEN_BLOCKING,
      files: [file(1)],
      comments: [{ at: '2026-11-27T16:05:00.000Z', by: 'human', files: [file(1)], n: 1, outcome: 't1.1', seq: 3, text: '(1 file)' }],
      outcomes: [{ at: '2026-11-27T16:05:00.000Z', files: [file(1)], key: 't1.1', kind: 'comment', seq: 3, text: '' }],
    };
    expect(taskRecord(printed, read(printed), true, 7).envelope.bytes).toEqual([bytesOf(1)]);
  });

  it('sends 64 of a task’s seventy files in T3’s order, and counts the rest', () => {
    // its own 20; three agents’ comments of 8, seq 2 to 4; three acts of 8, seq 5 to 7; one more comment of 2, seq 8
    const own = Array.from({ length: 20 }, (_, i) => file(i));
    const holder = (seq: number, from: number, count: number) => ({ seq, files: Array.from({ length: count }, (_, i) => file(from + i)) });
    const comments = [holder(2, 20, 8), holder(3, 28, 8), holder(4, 36, 8), holder(8, 68, 2)].map((c, n) => ({ ...c, at: '2026-11-27T16:05:00.000Z', by: { agent: null, alias: null, session: 'x' }, n: n + 1, outcome: null, text: 'c' }));
    const outcomes = [holder(5, 44, 8), holder(6, 52, 8), holder(7, 60, 8)].map((o, n) => ({ ...o, at: '2026-11-27T16:05:00.000Z', key: `t1.${n + 1}`, kind: 'comment', text: '' }));
    const printed = { ...OPEN_BLOCKING, files: own, comments, outcomes };
    const task = read(printed);
    const order = [...range(0, 20), ...range(68, 70), ...range(60, 68), ...range(52, 60), ...range(44, 52), ...range(36, 44), ...range(28, 36), ...range(20, 28)];
    expect(task.files).toEqual(order.slice(0, STORE_RECORD_MAX_FILES).map(bytesOf));
    expect(task.more).toBe(70 - STORE_RECORD_MAX_FILES);
    expect(isStoreRecord(taskRecord(printed, task, true, 7))).toBe(true);
  });

  it('names no file where the reader is older than the files, or printed no set, and still carries what it printed', () => {
    for (const set of [TASK_FILES_SET - 1, 5, null]) {
      const record = taskRecord(UNDEFERRED_WITH_FILES, read(UNDEFERRED_WITH_FILES, set), true, set);
      expect(record.envelope.bytes).toEqual([]);
      expect(record.body.task).toBe(UNDEFERRED_WITH_FILES);
    }
  });

  // B9 (J11): a linked copy's record as a reader of the set's version 11 gives it
  const link = (n: number, kind = 'text/plain') => ({ path: `notes/${n}.md`, id: fileId(n), kind, bytes: 100 + n, at: '2026-11-27T16:00:00.000Z' });
  const linkedBytes = (n: number, kind = 'text/plain') => ({ ...bytesOf(n), type: kind });
  const agentComment = (seq: number, extra: Task) => ({ at: '2026-11-27T16:05:00.000Z', by: { agent: null, alias: null, session: 'x' }, n: seq - 1, outcome: null, seq, text: 'c', ...extra });

  it('names a task’s linked copies after every file, its own and then each comment’s from the newest back, from a reader of the links’ version (J11)', () => {
    const printed = {
      ...OPEN_BLOCKING,
      files: [file(1), file(2)],
      links: [link(10)],
      comments: [agentComment(2, { files: [file(3)], links: [link(11, 'application/octet-stream')] }), agentComment(3, { files: [], links: [link(12, 'image/png')] })],
    };
    const task = read(printed, SET_LINKS);
    expect(task.files).toEqual([bytesOf(1), bytesOf(2), bytesOf(3), linkedBytes(10), linkedBytes(12, 'image/png'), linkedBytes(11, 'application/octet-stream')]);
    expect(isStoreRecord(taskRecord(printed, task, true, SET_LINKS))).toBe(true);
    for (const set of [SET_LINKS - 1, TASK_FILES_SET]) expect(read(printed, set).files, String(set)).toEqual([bytesOf(1), bytesOf(2), bytesOf(3)]); // a reader before the links' version
  });

  it('names the pin’s example task’s linked copies after its files', () => {
    const files = read(SHOW.task!, SHOW.set).files;
    expect(SHOW.set).toBeGreaterThanOrEqual(SET_LINKS);
    expect(files.slice(-2)).toEqual([
      { sha256: 'f9fc403a985e010b8afe34715e3cbb7bcf4116b599b86bd5b3308df372b1b590', size: 41, type: 'text/plain' }, // its own, notes.md
      { sha256: '502e8bbf7655fb5c21f24fd612fc05e36b8d49520425cfaed5da79b2421acb34', size: 32, type: 'text/plain' }, // the agent's comment's, run.log
    ]);
  });

  it('passes over an entry of `links` that does not read, and a `links` that is no list, and still reads the task (J11)', () => {
    const bad = [{ ...link(20), id: 'not-an-id' }, { ...link(21), kind: 'text/html' }, { ...link(22), path: '' }, { ...link(23), at: 'yesterday' }, 'notes.md', null];
    const printed = { ...OPEN_BLOCKING, links: [...bad, link(24)], comments: [agentComment(2, { files: [], links: 'notes.md' })] };
    expect(read(printed, SET_LINKS).files).toEqual([linkedBytes(24)]);
  });

  it('names a linked copy whose bytes a file already names, and one linked twice, once (J11)', () => {
    const printed = { ...OPEN_BLOCKING, files: [file(1)], links: [link(1, 'image/png'), link(30), link(30)], comments: [agentComment(2, { files: [], links: [link(30)] })] };
    expect(read(printed, SET_LINKS).files).toEqual([bytesOf(1), linkedBytes(30)]);
    expect(read(printed, SET_LINKS).linked).toEqual([fileId(30)]); // the file's id came from `files`, whatever a link says of it
  });

  it('counts linked copies toward the 64 after the files, the rest in `more` (J11)', () => {
    const own = Array.from({ length: 20 }, (_, i) => file(i));
    // its own 20 files and a link; five agents' comments, seq 2 to 6, each of 8 files and a link: 60 files, then 6 links
    const comments = Array.from({ length: 5 }, (_, c) => agentComment(c + 2, { files: Array.from({ length: 8 }, (_, i) => file(20 + 8 * c + i)), links: [link(100 + c)] }));
    const task = read({ ...OPEN_BLOCKING, files: own, links: [link(99)], comments }, SET_LINKS);
    expect(task.files).toHaveLength(STORE_RECORD_MAX_FILES);
    expect(task.files.slice(60)).toEqual([linkedBytes(99), linkedBytes(104), linkedBytes(103), linkedBytes(102)]); // the newest comment's first
    expect(task.more).toBe(2); // the links of the comments of seq 3 and 2
  });

  it('raises the projection for the linked copies a record names (T6)', () => {
    expect(TASK_PROJECTION).toBe(2);
  });

  it('cuts a blocking task’s title of 200 characters outside the basic plane between characters, in its line and its stub', () => {
    const title = '\u{1F600}'.repeat(200); // 400 UTF-16 units
    const printed = { ...OPEN_BLOCKING, title };
    const task = read(printed);
    const record = taskRecord(printed, task, true, 7);
    expect(isStoreRecord(record)).toBe(true);
    expect(record.envelope.notice!.line).toBe('\u{1F600}'.repeat(120));
    const stub = taskStub(task);
    expect(isStoreStub(stub)).toBe(true);
    expect(stub).toEqual({ stub: 'too-large', title: '\u{1F600}'.repeat(120), state: 'open' });
    expect(record.body.task).toMatchObject({ title }); // whole in the body
    // A cut that falls inside a character steps back before it; one that does not keeps 240 units
    expect(cutTitle(`a${'\u{1F600}'.repeat(200)}`)).toBe(`a${'\u{1F600}'.repeat(119)}`);
    expect(cutTitle('x'.repeat(300))).toBe('x'.repeat(240));
    expect(cutTitle('short')).toBe('short');
  });
});

const without = (task: Task, field: string): Task => {
  const out = { ...task };
  delete out[field];
  return out;
};
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

describe('the notice (T5)', () => {
  const idOf = (printed: Task) => taskNotice(read(printed))?.id;

  it('is carried by an open blocking task alone, under a store key, its line the title', () => {
    const notice = taskNotice(read(OPEN_BLOCKING));
    expect(isStoreNotice(notice)).toBe(true);
    expect(notice).toEqual({ id: taskNoticeId('t1', 1), line: 'Log in to the cloud console' });
    expect(taskNotice(read({ ...OPEN_BLOCKING, class: 'needed' }))).toBeUndefined();
    expect(taskNotice(read(CLOSED_WITH_FILES))).toBeUndefined();
    expect(taskNoticeId('t1', 1)).toBe(createHash('sha256').update('maws-task-notice-v1:t1:1').digest('hex').slice(0, 32));
  });

  it('keeps its id across a revise, a comment, a seen and a deferral', () => {
    const id = idOf(OPEN_BLOCKING);
    const comment = { at: '2026-11-27T16:12:00.000Z', by: { agent: null, alias: null, session: '5eed0000-0000-4000-8000-0000000000a1' }, files: [], n: 1, outcome: null, seq: 6, text: 'a note' };
    const changes: Task[] = [
      { ...OPEN_BLOCKING, revision: 3, title: 'Log in to the cloud console again', body: 'Revised.' }, // a revise that leaves it blocking
      { ...OPEN_BLOCKING, comments: [comment], agentSeq: 6 }, // an agent's comment
      { ...OPEN_BLOCKING, seenSeq: 3, updated: false }, // a seen
      { ...OPEN_BLOCKING, deferred: { until: null, at: '2026-11-27T16:20:00.000Z', seq: 7 } }, // a deferral
    ];
    for (const changed of changes) expect(idOf(changed)).toBe(id);
  });

  it('keeps its id across the human’s reopen of a done, a declined and a withdrawn task, and moves at the asker’s reopen (the pin’s steps)', () => {
    const before = idOf(stepTask('done-current', 'before', 't1')); // open, blocking, before any done
    expect(before).toBe(taskNoticeId('t1', 1));
    expect(idOf(stepTask('reopen-a-done', 'after', 't1'))).toBe(before); // the human's reopen of a done
    // the human's reopen of a declined and a withdrawn task: needed, so no notice; the opening read is the one before
    for (const step of ['reopen-a-declined', 'reopen-a-withdrawn']) {
      const task = read(stepTask(step, 'after', 't2'));
      expect([step, task.opening]).toEqual([step, 1]);
      expect(taskNotice({ ...task, blocking: true })?.id).toBe(taskNoticeId('t2', 1));
    }
    expect(idOf(stepTask('reopen', 'after', 't1'))).toBe(taskNoticeId('t1', 2)); // the asker's reopen
  });

  describe('set 9’s closings (R49: any session’s done and reopen, the human’s dismissal)', () => {
    // as sminos_tasks.py at version 9 writes them: the target's own done and a dismissal make no outcome and are kept in
    // `closings`; another session's done makes an outcome of kind `done` (form 5); a session's reopen is a comment and,
    // where it is not the target's, an outcome of a comment's kind (form 6), never an entry of `reopens`; the human's
    // reopen is an entry of `reopens` whose `was` is the closing it undid
    const TARGET = (OPEN_BLOCKING.target as { session: string }).session;
    const OTHER_SESSION = '5eed0000-0000-4000-8000-0000000000b7';
    const closer = (session: string) => ({ thread: null, session, alias: null, project: null });
    const at = '2026-11-27T16:20:00.000Z';
    const done = (seq: number, by: string) => ({ how: 'done', seq, at, text: 'ran the migration', by: closer(by) });
    const dismissal = (seq: number) => ({ how: 'done', seq, at, text: '', dismissed: true });
    const sessionComment = (seq: number, session: string, outcome: string | null) => ({ n: 1, seq, by: { agent: null, alias: null, session }, at, text: 'not yet', outcome, files: [] });
    const outcome = (key: string, seq: number, kind: string, form: number, by: string) => ({ key, seq, kind, at, revision: 1, text: '', wake: false, shown: null, send: null, endedLine: null, files: [], form, by: closer(by) });
    const humanReopen = (seq: number, was: Record<string, unknown>) => ({ seq, at, text: '', was });
    const v9 = (fields: Task): Task => ({ ...OPEN_BLOCKING, outcomes: [], comments: [], reopens: [], closings: [], ...fields });

    it('opens anew when the target closes its own task and reopens it', () => {
      expect(read(v9({ closings: [done(5, TARGET)], comments: [sessionComment(6, TARGET, null)] }), 9).opening).toBe(2);
    });

    it('opens anew when another session closes the task and reopens it', () => {
      const printed = v9({ outcomes: [outcome('t1.1', 5, 'done', 5, OTHER_SESSION), outcome('t1.2', 6, 'comment', 6, OTHER_SESSION)], comments: [sessionComment(6, OTHER_SESSION, 't1.2')] });
      expect(read(printed, 9).opening).toBe(2);
    });

    it('keeps its opening across the human’s reopen of a dismissal and of the target’s own done', () => {
      expect(read(v9({ closings: [dismissal(5)], reopens: [humanReopen(6, dismissal(5))] }), 9).opening).toBe(1);
      expect(read(v9({ closings: [done(5, TARGET)], reopens: [humanReopen(6, done(5, TARGET))] }), 9).opening).toBe(1);
    });

    it('counts each closing once across a history of all three, and reads a task of an older reader, which prints no closings, as before', () => {
      // the target's done (closings), reopened by it; another session's done (an outcome), reopened by the human; a
      // dismissal (closings), reopened by the human: two undone by the human, one by a session, so the fourth opening is 2
      const printed = v9({
        closings: [done(5, TARGET), dismissal(9)],
        outcomes: [outcome('t1.1', 7, 'done', 5, OTHER_SESSION)],
        comments: [sessionComment(6, TARGET, null)],
        reopens: [humanReopen(8, done(7, OTHER_SESSION)), humanReopen(10, dismissal(9))],
      });
      expect(read(printed, 9).opening).toBe(2);
      const older = { ...printed };
      delete older.closings;
      expect(read(older, 8).opening).toBe(1); // a reader before set 9: the done outcomes less the human's reopens of a done
    });
  });

  it('reads a task with more reopens of a done than done outcomes as opening 1', () => {
    const was = { at: '2026-11-27T16:05:00.000Z', how: 'done', seq: 4, text: '' };
    const printed = { ...OPEN_BLOCKING, outcomes: [], reopens: [{ at: '2026-11-27T16:06:00.000Z', seq: 5, text: '', was }, { at: '2026-11-27T16:07:00.000Z', seq: 6, text: '', was }] };
    expect(read(printed).opening).toBe(1);
  });

  it('keys a private count’s id: the same under the same key, another under another, and never the record’s', () => {
    const key = new Uint8Array(32).fill(7);
    const id = privateNoticeId(key, 't1', 1);
    expect(isStoreKey(id)).toBe(true);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(privateNoticeId(new Uint8Array(32).fill(7), 't1', 1)).toBe(id);
    expect(privateNoticeId(new Uint8Array(32).fill(8), 't1', 1)).not.toBe(id);
    expect(privateNoticeId(key, 't1', 2)).not.toBe(id);
    expect(id).not.toBe(taskNoticeId('t1', 1));
  });
});

describe('readStoreTask', () => {
  it('reads what the kind needs of a task, and the sessions it names as its own', () => {
    expect(read(LIST.tasks![1]!)).toEqual({ id: 't2', open: true, state: 'open', blocking: false, title: 'Rotate the signing key', opening: 1, closedAt: null, deferred: false, asker: '5eed0000-0000-4000-8000-0000000000a9', target: '5eed0000-0000-4000-8000-0000000000a2', authors: ['5eed0000-0000-4000-8000-0000000000a2', '5eed0000-0000-4000-8000-0000000000a9'], files: [], more: 0, linked: [] });
    expect(read(CLOSED_WITH_FILES)).toMatchObject({ open: false, state: 'done', closedAt: '2026-11-27T16:15:00.000Z', opening: 2 });
  });

  it('names every author the pinned set prints: each asker, the target, and an agent’s comment’s session, not the human’s', () => {
    const shown = read(CLOSED_WITH_FILES);
    const comments = CLOSED_WITH_FILES.comments as Task[];
    const agent = comments.find((comment) => typeof comment.by === 'object')!.by as { session: string };
    expect(comments.some((comment) => comment.by === 'human')).toBe(true);
    const askers = (CLOSED_WITH_FILES.askers as Array<{ session: string }>).map((asker) => asker.session);
    expect(new Set(shown.authors)).toEqual(new Set([...askers, (CLOSED_WITH_FILES.target as { session: string }).session, agent.session]));
  });

  it('names version 9’s closers: an outcome’s, the closing’s, each entry of closings’ and the closing a reopen undid; a by that is null or the human’s names none', () => {
    const closer = (n: number) => ({ thread: null, session: `5eed0000-0000-4000-8000-0000000009${String(n).padStart(2, '0')}`, alias: null, project: null });
    const v9 = {
      ...CLOSED_WITH_FILES,
      outcomes: [...(CLOSED_WITH_FILES.outcomes as Task[]).map((outcome) => ({ ...outcome, by: null })), { ...(CLOSED_WITH_FILES.outcomes as Task[])[0]!, key: 't1.9', seq: 90, by: closer(1) }],
      closed: { ...(CLOSED_WITH_FILES.closed as Task), by: closer(2) },
      closings: [{ how: 'done', seq: 91, at: '2026-11-27T16:15:00.000Z', text: 'ran it', by: closer(3) }, { how: 'done', seq: 92, at: '2026-11-27T16:15:00.000Z', text: '', dismissed: true }],
      reopens: [{ seq: 93, at: '2026-11-27T16:15:00.000Z', text: 'again', was: { how: 'done', seq: 80, at: '2026-11-27T16:15:00.000Z', text: '', by: closer(4) } }],
    };
    const authors = read(v9, 9).authors!;
    for (const n of [1, 2, 3, 4]) expect(authors).toContain(closer(n).session);
    expect(authors).toHaveLength(read(CLOSED_WITH_FILES).authors!.length + 4);
  });

  it('answers no authors, a task sent by no reading of it, where a by is present and names no session it can read', () => {
    const comments = CLOSED_WITH_FILES.comments as Task[];
    for (const by of ['agent', { agent: null, alias: null }, { session: 7 }, 3]) {
      expect(read({ ...CLOSED_WITH_FILES, comments: [{ ...comments[0]!, by }] }).authors).toBeNull();
      expect(read({ ...CLOSED_WITH_FILES, closed: { ...(CLOSED_WITH_FILES.closed as Task), by } }).authors).toBeNull();
    }
    expect(read({ ...CLOSED_WITH_FILES, closings: 'none' }).authors).toBeNull();
  });

  it('reads a task of an older reader, which prints no reopens', () => {
    expect(readStoreTask(without(without(OPEN_BLOCKING, 'reopens'), 'files'), null)).toMatchObject({ id: 't1', opening: 1 });
  });

  it('refuses a task with no target, no asker, an id out of shape, or a file of no media type', () => {
    const noTarget = { ...OPEN_BLOCKING };
    delete noTarget.target;
    const refused: Array<[string, unknown]> = [
      ['no target', noTarget],
      ['a target with no session', { ...OPEN_BLOCKING, target: {} }],
      ['no asker', { ...OPEN_BLOCKING, askers: [] }],
      ['an asker with no session', { ...OPEN_BLOCKING, askers: [{ agent: null }] }],
      ['an id out of shape', { ...OPEN_BLOCKING, id: 't01' }],
      ['an id that is no task’s', { ...OPEN_BLOCKING, id: 'x1' }],
      ['a file of no media type', { ...OPEN_BLOCKING, files: [{ ...file(1), kind: 'png' }] }],
      ['a comment’s file of no media type', { ...CLOSED_WITH_FILES, comments: [{ ...(CLOSED_WITH_FILES.comments as Task[])[0]!, files: [{ ...file(1), kind: '' }] }] }],
      ['a file whose id is no file’s', { ...OPEN_BLOCKING, files: [{ ...file(1), id: 'abc' }] }],
      ['a closed task with no time of closing', { ...CLOSED_WITH_FILES, closed: null }],
      ['no title', { ...OPEN_BLOCKING, title: '' }],
      ['outcomes that are not a list', { ...OPEN_BLOCKING, outcomes: {} }],
      ['no outcomes', without(OPEN_BLOCKING, 'outcomes')],
      ['no comments', without(OPEN_BLOCKING, 'comments')],
      ['no files of its own from a reader that prints them', without(OPEN_BLOCKING, 'files')],
      ['no files on a comment from a reader that prints them', { ...CLOSED_WITH_FILES, comments: [without((CLOSED_WITH_FILES.comments as Task[])[0]!, 'files')] }],
      ['not an object', [OPEN_BLOCKING]],
      ['a text RFC 8785 cannot write', { ...OPEN_BLOCKING, body: '\ud800' }],
    ];
    for (const [what, printed] of refused) expect([what, readStoreTask(printed, 7)]).toEqual([what, null]);
    // A file of no media type is no file only where files are read, and a reader older than the files prints none
    expect(readStoreTask({ ...OPEN_BLOCKING, files: [{ ...file(1), kind: 'png' }] }, 6)).not.toBeNull();
    expect(readStoreTask(without(OPEN_BLOCKING, 'files'), 6)).not.toBeNull();
  });
});

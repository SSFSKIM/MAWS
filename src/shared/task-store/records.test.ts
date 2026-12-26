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
import { isStoreNotice, isStoreRecord, isStoreStub, STORE_RECORD_MAX_FILES } from 'org-protocol';
import { TASK_BOARD_FIXTURES, TASK_BOARD_SET } from '../../../test/support/task-board-records';
import { SET_LINKS } from '@shared/task-board/model';
import { cutTitle, readStoreTask, TASK_FILES_SET, taskNotice, taskNoticeId, taskRecord, taskStub, type StoreTask, type TaskBody } from './records';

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

describe('taskRecord (T3)', () => {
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

    it.each([7, null])('drops it from the task and from each outcome for a reader at set %s, and changes nothing else', (set) => {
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
      // a decline the human then reopened is no done undone: were it counted, a later opening would repeat this one's id
      const declined = { how: 'declined', seq: 11, at, text: 'no', by: closer(TARGET) };
      expect(read({ ...printed, reopens: [...(printed.reopens as Task[]), humanReopen(12, declined)] }, 9).opening).toBe(2);
      const older = { ...printed };
      delete older.closings;
      expect(read(older, 8).opening).toBe(1); // a reader before set 9: the done outcomes less the human's reopens of a done
    });
  });
});

describe('readStoreTask', () => {
  it('reads a task whose closings do not read with no opening, so its record is sent as printed and carries no notice', () => {
    for (const closings of ['none', null, [null], [['done']]]) {
      const printed = { ...OPEN_BLOCKING, closings };
      const task = readStoreTask(printed, 9);
      expect(task).toMatchObject({ id: 't1', open: true, blocking: true, opening: null });
      expect(taskNotice(task!)).toBeUndefined();
      const record = taskRecord(printed, task!, false, 9);
      expect('notice' in record.envelope).toBe(false);
      expect((record.body as TaskBody).task).toEqual(printed);
    }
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

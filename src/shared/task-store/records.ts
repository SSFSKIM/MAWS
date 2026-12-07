// The board's records in the hosted store (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3 to T5;
// Interfaces, "The record"): a `task` record is one task as `sminos task list --all --json` printed it, its body that
// object unread and its envelope made from the few fields the kind reads of it (`readStoreTask`). Which tasks are sent,
// which are counted and when a read runs are the kind's (src/endpoint/tasks/), not these.
//
// The body is not read under MAWS's model of a task (`BoardTaskSchema`), which drops every field it does not know and is
// pinned at an older version of the set than the installed sminos prints: a page reads a body under the version of the
// set the kind's status carries (the Task Board's X3).
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): a record's bytes
// name a task's linked copies too, after every file, so that a link opens its copy on the hosted page (R52, R38): the
// task's own `links`, then each comment's, newest first, each once by its id, from a reader of SET_LINKS or more. An
// entry of `links` that does not read is passed over and fails no read: a linked copy is never worth an unsent board.
import { createHash, createHmac } from 'node:crypto';
import { isJsonObject, isStoreBytes, STORE_KINDS, STORE_RECORD_MAX_FILES, type StoreBytes, type StoreNotice, type StoreRecord, type StoreStub } from 'org-protocol';
import { BoardLinkSchema, isFileId, isTaskId, setTakesDefer, setTakesLinks } from '@shared/task-board/model';

export const TASK_KIND = STORE_KINDS.task;
/**
 * T6: the revision of what a record holds, raised with every change of T3 to T5, so a daemon that synced under the one
 * before reads again. 2: a record's bytes name the task's linked copies (B9, J11).
 */
export const TASK_PROJECTION = 2;
/** A closed task's thirty days, as its Mac keeps it. */
export const TASK_KEPT_MS = 30 * 86_400_000;
/** The reader's set from which a record names its files (T3): an older reader has no `sminos task file` to read one by. */
export const TASK_FILES_SET = 7;
/** What a notice's line and a stub's title are cut to (`isStoreNotice`, `isStoreStub`): UTF-16 units. */
const LINE_MAX = 240;

/** A record's body: the task as the reader printed it, and whether this machine's MAWS is set to start a session it runs. */
export type TaskBody = { v: 1; task: Record<string, unknown>; wakesMaws: boolean };

/** What the kind itself reads of a printed task (T3 to T5). */
export type StoreTask = {
  id: string; // t<n>
  open: boolean; // state === 'open'
  state: string; // for the stub
  blocking: boolean; // class === 'blocking'
  title: string;
  opening: number; // T5's e: one more than the done closings (outcomes of kind done, set 9's closings) less the human's reopens of a done
  closedAt: string | null; // closed.at
  /**
   * H5's MS14: a deferral stands at this read, as the reader judged it by the machine's date: `deferred` an object, from
   * a reader of the Task Board's SET_DEFERS or later. A reader older hands on a stored `deferred` it did not judge, which
   * says nothing; a deferral to a day that has come the reader prints as none.
   */
  deferred: boolean;
  asker: string; // askers[0].session
  target: string; // target.session
  /** T4: every session the task names as an author, the asker and the target among them; null where one does not read. */
  authors: string[] | null;
  files: StoreBytes[]; // T3: none below TASK_FILES_SET; else once by id, in order, at most 64; B9: the linked copies after the files, from SET_LINKS
  more: number; // files and linked copies named past 64
  /** B9 (J11): the ids of `files` that a `links` record named and no `files` entry did, the only ones read as linked copies. */
  linked: string[];
};

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value !== '' && value.length <= max;
/** The set's one form of a time, which `closed.at` is written in. */
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const isTime = (value: unknown): value is string => typeof value === 'string' && TIME.test(value) && Number.isFinite(Date.parse(value));
/** A list of objects; null where it is anything else, absent among it. */
const listOf = (value: unknown): Obj[] | null => (Array.isArray(value) && value.every(isObj) ? value : null);
/**
 * A list a reader of an older set leaves out, and the set's schema otherwise requires: `reopens`, before version 6.
 * (`files`, absent before 7, is read only from a reader of 7 or later, which prints it on every holder.)
 */
const laterListOf = (value: unknown): Obj[] | null => (value === undefined ? [] : listOf(value));

// One holder's files (the task's own, a comment's, an outcome's) as the store's bytes; null where one does not read
function filesOf(holder: Obj): StoreBytes[] | null {
  const files = listOf(holder.files);
  if (files === null) return null;
  const out: StoreBytes[] = [];
  for (const file of files) {
    const bytes = { sha256: file.id, size: file.bytes, type: file.kind };
    if (typeof file.id !== 'string' || !isFileId(file.id) || !isStoreBytes(bytes)) return null;
    out.push(bytes);
  }
  return out;
}

// One holder's linked copies (the task's own, an agent's comment's) as the store's bytes: each entry of its `links` that
// reads as a record and as the store's bytes, the others passed over; none where `links` is no list (B9, J11)
function linksOf(holder: Obj): StoreBytes[] {
  if (!Array.isArray(holder.links)) return [];
  const out: StoreBytes[] = [];
  for (const entry of holder.links) {
    const record = BoardLinkSchema.safeParse(entry);
    if (!record.success) continue;
    const bytes = { sha256: record.data.id, size: record.data.bytes, type: record.data.kind };
    if (isStoreBytes(bytes)) out.push(bytes);
  }
  return out;
}

/**
 * The files a task names, each once by its id, in T3's order: its own, then its comments' and outcomes' from the newest
 * back (by `seq`; a human's comment and its outcome name the same files and are counted once). Null where one does not
 * read. From a reader of SET_LINKS or more (`set`, the whole read's), its linked copies after every file (J11): the
 * task's own, then each comment's from the newest back, an id already named (a file of the same bytes, a copy linked
 * twice) not named again; an entry that does not read is passed over and fails nothing.
 */
function namedFiles(task: Obj, comments: Obj[], outcomes: Obj[], set: number | null): { files: StoreBytes[]; linked: Set<string> } | null {
  const seqOf = (holder: Obj) => (typeof holder.seq === 'number' ? holder.seq : 0);
  const holders = [task, ...[...comments, ...outcomes].sort((a, b) => seqOf(b) - seqOf(a))];
  const seen = new Set<string>();
  const out: StoreBytes[] = [];
  const add = (bytes: StoreBytes): void => {
    if (seen.has(bytes.sha256)) return;
    seen.add(bytes.sha256);
    out.push(bytes);
  };
  for (const holder of holders) {
    const files = filesOf(holder);
    if (files === null) return null;
    files.forEach(add);
  }
  const linked = new Set<string>(); // the ids a `links` record named first: where each entry came from, never its type
  if (setTakesLinks(set ?? undefined))
    for (const holder of [task, ...[...comments].sort((a, b) => seqOf(b) - seqOf(a))])
      for (const bytes of linksOf(holder)) {
        if (!seen.has(bytes.sha256)) linked.add(bytes.sha256);
        add(bytes);
      }
  return { files: out, linked };
}

/**
 * T4's authors: the session of each asker, of the target, and of each `by` of a comment, an outcome, a reopen and the
 * closing it undid (`was`), the closing and an entry of `closings` (R49's closers, the set's version 9). A `by` that is
 * the human's (`"human"`), null or absent adds none (a reader of an older set prints none); one that names a session adds
 * it; any other is an author whose privacy cannot be read, which answers null, so the task is sent by no reading of it.
 * Unlike the board's display (B8's L35), which reads a malformed `by` as the human's, this fails closed.
 */
function authorsOf(askers: Obj[], target: Obj, holders: Obj[]): string[] | null {
  const authors = new Set<string>([target.session as string]);
  for (const asker of askers) {
    if (!isText(asker.session, 128)) return null;
    authors.add(asker.session);
  }
  for (const holder of holders) {
    const by = holder.by;
    if (by === undefined || by === null || by === 'human') continue;
    if (!isObj(by) || !isText(by.session, 128)) return null;
    authors.add(by.session);
  }
  return [...authors];
}

/**
 * What the kind reads of one task the reader printed (T3 to T5); null where it does not read, which fails the whole
 * read. `set`: the reader's, null where it printed none. A task is read as a whole object RFC 8785 can write, since its
 * body is the record's.
 */
export function readStoreTask(printed: unknown, set: number | null): StoreTask | null {
  if (!isJsonObject(printed)) return null;
  const { id, state, title, askers, target, closed } = printed;
  if (typeof id !== 'string' || !isTaskId(id) || !isText(state, 64) || typeof title !== 'string' || title === '' || typeof printed.class !== 'string') return null;
  if (!Array.isArray(askers) || !isObj(askers[0]) || !isText(askers[0].session, 128)) return null;
  if (!isObj(target) || !isText(target.session, 128)) return null;
  const open = state === 'open';
  if (!open && !(isObj(closed) && isTime(closed.at))) return null; // a closed task's thirty days count from its closing
  const outcomes = listOf(printed.outcomes);
  const reopens = laterListOf(printed.reopens);
  const comments = listOf(printed.comments);
  if (outcomes === null || reopens === null || comments === null) return null;
  const closings = laterListOf(printed.closings);
  const authors =
    closings === null || !askers.every(isObj) ? null : authorsOf(askers as Obj[], target, [...comments, ...outcomes, ...reopens, ...reopens.map((reopen) => reopen.was).filter(isObj), ...closings, ...(isObj(closed) ? [closed] : [])]);

  // T5: every done of a task open now was undone by one reopen, the human's (in `reopens`) or a session's (not there).
  // A done is an outcome of kind `done` (the human's, another session's at set 9) or, at set 9, an entry of `closings`
  // (the target's own done and the human's dismissal, which make no outcome); the two never record the same closing,
  // and a reader before set 9 prints no `closings`
  const dones = outcomes.filter((outcome) => outcome.kind === 'done').length + (closings ?? []).filter((entry) => entry.how === 'done').length;
  const undone = reopens.filter((reopen) => isObj(reopen.was) && reopen.was.how === 'done').length;

  let files: StoreBytes[] = [];
  let linked = new Set<string>();
  if (set !== null && set >= TASK_FILES_SET) {
    const named = namedFiles(printed, comments, outcomes, set);
    if (named === null) return null;
    ({ files, linked } = named);
  }
  return {
    id,
    open,
    state,
    blocking: printed.class === 'blocking',
    title,
    opening: Math.max(0, dones - undone) + 1,
    closedAt: open ? null : ((closed as Obj).at as string),
    deferred: setTakesDefer(set ?? undefined) && isObj(printed.deferred),
    asker: askers[0].session,
    target: target.session,
    authors,
    files: files.slice(0, STORE_RECORD_MAX_FILES),
    more: Math.max(0, files.length - STORE_RECORD_MAX_FILES),
    linked: files.slice(0, STORE_RECORD_MAX_FILES).filter((file) => linked.has(file.sha256)).map((file) => file.sha256),
  };
}

/** A title cut to what a notice's line and a stub's title hold, never through a character outside the basic plane (T3). */
export function cutTitle(title: string): string {
  if (title.length <= LINE_MAX) return title;
  const high = title.charCodeAt(LINE_MAX - 1);
  return title.slice(0, high >= 0xd800 && high <= 0xdbff ? LINE_MAX - 1 : LINE_MAX);
}

const noticeText = (task: string, opening: number) => `maws-task-notice-v1:${task}:${opening}`;

/** T5: a record's notice id, the first 32 hexadecimal characters of the SHA-256 of the task's id and opening. */
export function taskNoticeId(task: string, opening: number): string {
  return createHash('sha256').update(noticeText(task, opening)).digest('hex').slice(0, 32);
}

/** T5: a private count's notice id, the same text under HMAC-SHA-256 with the endpoint's notice key, so it names no task to whoever tries each number. */
export function privateNoticeId(key: Uint8Array, task: string, opening: number): string {
  return createHmac('sha256', key).update(noticeText(task, opening)).digest('hex').slice(0, 32);
}

/** T5: a task's notice while it is open and blocking, a deferral standing or not; its line is the title, cut. */
export function taskNotice(task: StoreTask): StoreNotice | undefined {
  return task.open && task.blocking ? { id: taskNoticeId(task.id, task.opening), line: cutTitle(task.title) } : undefined;
}

/**
 * The task as a page is handed it: the printed object, but without `deferred` on the task and on each outcome where
 * the reader (`set`, null where it printed none) is below the Task Board's SET_DEFERS (B8; T3's "An unjudged deferral
 * is not carried"), whose `deferred` is not judged for a day that has come or a task since reopened. The printed object
 * itself, not a copy, where there is nothing to drop.
 */
function carried(printed: Obj, set: number | null): Obj {
  if (setTakesDefer(set ?? undefined)) return printed;
  const holds = (value: unknown): value is Obj => isObj(value) && 'deferred' in value;
  const outcomes = Array.isArray(printed.outcomes) ? printed.outcomes : null;
  if (!holds(printed) && !outcomes?.some(holds)) return printed;
  const dropped = (holder: Obj): Obj => Object.fromEntries(Object.entries(holder).filter(([key]) => key !== 'deferred'));
  const task = dropped(printed);
  if (outcomes !== null) task.outcomes = outcomes.map((outcome) => (holds(outcome) ? dropped(outcome) : outcome));
  return task;
}

/** The record of a task the reader printed (at `set`, null where it printed none), read as `read` (T3). It passes `isStoreRecord`. */
export function taskRecord(printed: Record<string, unknown>, read: StoreTask, wakesMaws: boolean, set: number | null): StoreRecord {
  const notice = taskNotice(read);
  const lapses = read.closedAt === null ? null : new Date(Date.parse(read.closedAt) + TASK_KEPT_MS).toISOString();
  const body: TaskBody = { v: 1, task: carried(printed, set), wakesMaws };
  return {
    envelope: { v: 1, kind: TASK_KIND, id: read.id, whose: { of: 'machine' }, lapses, bytes: read.files, ...(notice !== undefined && { notice }) },
    body,
  };
}

/** What a page can still say of a task whose record is too large to send (T3): its title, cut, and its state. */
export function taskStub(read: StoreTask): StoreStub {
  return { stub: 'too-large', title: cutTitle(read.title), state: read.state };
}

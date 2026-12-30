#!/usr/bin/env node
// The stand-in for the Task Board's verbs (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14): a test's
// `sminos`, named in MAWS_SMINOS_CLI, so that no test reaches an installed sminos. It answers `task list|show|waiting
// --json` from `<SMINOS_HOME>/tasks/state.json` and `task act` by replaying the pinned set's own door steps
// (test/fixtures/task-board/set/fixtures); every other verb, the locator's probe (`sheet show`) among them, is handed to
// C3's stand-in (./fake-sminos-cli.mjs) unchanged. It decides no verdict: D4's table has one implementation, the
// command's.
//
// The readers. A task is printed as stored, with `updated` (its `agentSeq` above its `seenSeq`) and its `target`: what
// the file FAKE_SMINOS_TARGETS names gives for its asker's session (`{ "<session>": { "state", "runner", "wake", "why",
// "via", "thread", "project", "project_name" } }`, each optional), else `gone` in a terminal, so a test moves an asker's
// state without writing the store. A `thread` given there stands for the thread sminos's records give the session (the
// pin's door steps all assign from a session with none), so a card can offer a stopped asker's wake. A `project_name`
// given there is printed on the task and on its target; none is printed where none is given, as a sminos before the
// set's version 3 prints none. Every outcome a reader prints carries `retold`, null where the store has none (the set's
// version 4). `list --json` gives the open tasks by their ids' numbers, `list --closed --json` the closed ones (all of
// them: the stand-in keeps no clock), `list --all --json` both from one read of the store, by their ids' numbers (the
// hosted store's H3, M2: docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md), `waiting --json` the outcomes no
// start has shown and, from the set's version 5, the shown ones still owed a telling, by `seq`, each row with its
// `shown`, its `retold` and its task's target. No store
// is `{"v":1,"set":6,"seq":0,"tasks":[]}`; a store that cannot be read is exit 1; `show` of an id the store does not
// hold is exit 3.
//
// The set's version 6 (the Task Board's B6, docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25):
// every reader's answer carries `set` beside `v`, every task its `updatedAt` (the later of the stored one and every time
// the task carries: its `createdAt`, each comment's, outcome's and reopen's `at`, its closing's) and its `reopens` (none
// where the store holds none), and every outcome and waiting row its `form` (1 where the store has none). Played at
// version 5 (FAKE_SMINOS_BOARD_SET), it is an older sminos as such a one really reads: no `set`, a task's `updatedAt`
// and `reopens` and an outcome's `form` handed on exactly as the store holds them and absent where it holds none, no
// `form` on a waiting row, and a call of the door that holds a `reopen` exits 2 with nothing applied, as a door refuses
// a line whose act it does not know. Its door writes a staged step's `after` as a door of version 5 does: no `updatedAt`
// or `form` added, a task's stored `updatedAt` and `reopens` and an outcome's stored `form` left as they were. A staged
// `reopen-*` step is replayed as any door step.
//
// The set's version 7 (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32): every
// reader's answer says `set` 7, and every task, comment and outcome carries `files`,
// `[]` where the store has none, a human's comment those of the outcome it names. `task stage [F|-]` copies the bytes it
// is handed (standard input unless a path is named) into `<SMINOS_HOME>/tasks/files/<sha256>.<ext>`, holding them to the
// set's seven kinds and their bounds, and prints the file's id, kind and size; `task file <id>` prints a held copy's
// bytes, exit 2 for an id that is not 64 hex and 3 for one the store does not hold. A line's `files` is part of the line
// a staged step holds, and a `file-missing` step is replayed as any other. Played at 6, it is a sminos of before B7:
// `set` 6, a task's stored `files` handed on as the store holds them and none added, `stage` and `file` unknown verbs
// (exit 2), and a call of the door that holds a line with `files` exit 2 with nothing applied. At 5, as at 6 and as
// above.
//
// The set's version 8 (the Task Board's B8, docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41): every reader's
// answer says `set` 8 or more, every task carries `deferred`, the stored record where its
// deferral stands by the pin's rule (the task open, the record whole, no done's or decline's outcome and no reopen after
// it, its day null or after today) and null otherwise, and every outcome and waiting row its own, `{ until }` where a
// deferral's outcome holds a day that reads and null otherwise; nothing is written when a day comes. Today is the date
// FAKE_SMINOS_BOARD_TODAY's file holds, read at each call, else the process's own local date. A staged `defer-*` or
// `undefer-*` step is replayed as any door step. Played at 7 (or 6, or 5), it is an older sminos as it really reads: a
// task's and an outcome's stored `deferred` handed on exactly as the store holds them, none on a waiting row, and a call
// of the door that holds a `defer` or an `undefer` exits 2 with nothing applied.
//
// The set's version 9 (the same document's §46): every reader's answer says `set` 9 or more,
// every outcome and waiting row carries `by`, the stored closer where it reads (the pin's `closer_reads`: every member
// there, a session id, a thread id or null, an alias and a project each a string or null) and null otherwise, every task
// its `closings`, each stored entry as the pin's `closing_entry` reads it and the others left out (`[]` where none), and
// its `closed` as stored but with `by` only where it reads and `dismissed` only where it is true. A staged `dismiss-*` step
// is replayed as any door step. Played at 8 (or below), it is an older sminos as it really reads: each of those members
// handed on exactly as the store holds it, none on a waiting row, and a call of the door that holds a `dismiss` exits 2
// with nothing applied.
//
// The set's version 10 (the Task Board's B10, docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54): every
// outcome a reader prints (never a waiting row) carries `delivery`, what became of its notice as the pin's readers judge it
// from sminos's receipt: the delivery FAKE_SMINOS_BOARD_RECEIPTS's file gives for the outcome's key, read at each call, so a
// test moves a notice from owed to delivered without writing the store; else, for a sent notice whose own answer was a
// push, the pin's two rows for it (`sent` or `sent?` delivered, `woken` or `woken?` woken, at the sending's time); else
// null. Played at 9 (or below), it prints no `delivery`, as a sminos of before B10 does. The door is the same at 9, 10
// and 11.
//
// The set's version 11 (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51):
// every reader's answer says `set` 11 or more, every task and agent's comment carries `links`, each
// stored record that reads as the pin's `is_link_record` reads one (`[]` where none), a human's comment `[]`; and `task
// file <id>` prints a linked copy, `<SMINOS_HOME>/tasks/files/<id>.linked`, where no file of the seven holds the id and
// the copy is a regular file within its kind's bound (its kind read from its bytes, as the pin's `linked_kind` reads it).
// Played at 10 (or below), it is a sminos of before B9 as it really reads: a stored `links` handed on as the store holds
// it, none added, and `file` exit 3 for a linked copy.
//
// The set's version 12 (the hosted store's H6, doperpowers #723; the hosted store's H8, T7), what it plays unless told
// otherwise: every reader's answer says `set` 12, every outcome, comment and waiting row carries `press`, the stored one
// where it reads and null otherwise, and a closing, an entry of `closings`, a reopen and a deferral theirs where one reads.
// The door takes a line's `press` and a deferral's `deferral`. A line's `press` is no part of what it is matched by, as it
// is no part of the door's digest: one the staged step does not have, or has with another time, is written on each record
// that step made (never later than the record's own `at`), and one that is not `{ at }` with a time is refused whole (exit
// 2). `kept` consults the store without replaying a step. Played at 11 (or below), it is a sminos of before the gate: a stored `press` handed on as the
// store holds it and none added, and a call that holds a line with `press` or `deferral` exits 2 with nothing applied.
//
// The door. A test stages one or more of the pin's steps, in order, under `<SMINOS_HOME>/tasks.next/<n>/` (each the
// step's `case.json`, its `after/tasks/state.json` and its `before/tasks/state.json`; test/support/task-board-records.ts).
// A call takes the first. The
// lines it is handed must be the step's own `stdin` lines with nothing changed but two things: the `key`, which the
// first staged step that names a key binds to the key received (`tasks.next/bindings.json`), every later step meeting
// it again under the same binding; and a `wake` the step has as null, which may come as `true` or `false` and is then
// written on the staged outcome, as the set's README reads it ("the line's when it is not null") and as its two steps
// with an explicit `wake` show it (`done-blocking-no-wake`, `decline-needed-wake`). A later step whose line is an
// earlier step's line again (`same-line-twice` after `done-current`) must be handed the very text that one was, wake and
// all, since the door answers a line sent again only when it is the same line. A call that does not meet its step
// prints nothing, exits 1 and changes nothing, so a test cannot pass on a line the pin did not describe. One that meets
// it prints the step's `stdout` and puts the step's `after` in place of the store (each of the step's keys replaced by
// its binding), and the step's staging is removed; where that `after` is the store as it stands, or is the step's own
// `before` (staged beside it), the store is not written at all, as the door writes nothing for a line it answers from
// its kept verdict, so its stamp stays. A step's
// `world` (the sessions and notices its door saw) is not read: the step's `stdout` and `after` already hold what the
// door made of it. With nothing staged, a `seen` is applied as the README reads it (`seenSeq` raised to the line's
// `seq`, never lowered and never past the store's; the verdict kept by its key), and any other line exits 1.
//
// Its knobs, read from its environment (the login shell's, as MAWS runs the command):
// - FAKE_SMINOS_BOARD_HEARD: a file every call appends one JSON line to, `{"argv":[…],"stdin":"…"}`: its arguments,
//   and for a `task act` its standard input as the UTF-8 text it read (`""` for any other verb, which reads none here).
// - FAKE_SMINOS_BOARD_EXIT: a file; while it exists, the next `act` takes the exit code it holds, removes it, and
//   exits with that code having applied nothing.
// - FAKE_SMINOS_TARGETS: the targets above.
// - FAKE_SMINOS_BOARD_SET: a file holding the set's version to play, 12, 11, 10, 9, 8, 7, 6 or 5, read at each call, so that
//   a test moves a running daemon's door between them; no file is 12.
// - FAKE_SMINOS_BOARD_RECEIPTS (B10): a file of `{ "<outcome key>": <a delivery> }`, read at each call: the `delivery` a
//   reader at 10 or more prints for each outcome it names; no file names none.
// - FAKE_SMINOS_BOARD_TODAY: a file holding the date, YYYY-MM-DD, the readers judge a deferral's day by, read at each
//   call; no file is the process's own local date.
// - FAKE_SMINOS_BOARD_SHIFT (the hosted store's H3, M5): a file holding a number of milliseconds, read at each call,
//   added to every time its readers print (each string that is the set's one form of a time), so that a pinned step's
//   store reads as of the day a suite runs; no file is 0.
// - FAKE_SMINOS_BOARD_HOLD (the same): a file; while it exists, a door's run that met its staged step, having put the
//   step's store in place, writes the first line's key to `<file>.at` and waits before it prints its verdict, so that a
//   suite ends MAWS between the door's application and MAWS hearing of it.
// And it exits 3 from `act` whenever CLAUDE_CODE_SESSION_ID is in its environment, as the door does.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { TextDecoder } from 'node:util';

const env = process.env;
const argv = process.argv.slice(2);
const stdin = argv[0] === 'task' && (argv[1] === 'act' || argv[1] === 'kept') ? readFileSync(0, 'utf8') : '';
// The set's version this call plays: 12, or 11 down to 5 (an older sminos), as FAKE_SMINOS_BOARD_SET's file says
const playing = process.env.FAKE_SMINOS_BOARD_SET && existsSync(process.env.FAKE_SMINOS_BOARD_SET) ? Number(readFileSync(process.env.FAKE_SMINOS_BOARD_SET, 'utf8').trim()) : 12;
if (env.FAKE_SMINOS_BOARD_HEARD) appendFileSync(env.FAKE_SMINOS_BOARD_HEARD, `${JSON.stringify({ argv, stdin })}\n`);

if (argv[0] !== 'task') {
  const handed = spawnSync(process.execPath, [join(import.meta.dirname, 'fake-sminos-cli.mjs'), ...argv], { stdio: 'inherit' });
  process.exit(handed.status ?? 1);
}

const die = (code, text) => {
  process.stderr.write(`${text}\n`);
  process.exit(code);
};
const home = env.SMINOS_HOME;
if (!home) die(1, 'stand-in board: no SMINOS_HOME');
const storePath = join(home, 'tasks', 'state.json');
const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'video/quicktime': 'mov', 'video/mp4': 'mp4', 'video/webm': 'webm' };
const boundOf = (kind) => (kind.startsWith('video/') ? 64 : 16) * 1024 * 1024;
const filesDir = join(home, 'tasks', 'files');
const next = join(home, 'tasks.next');

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
// The set's serialization of a document: Python's json.dumps(sort_keys=True, indent=1, ensure_ascii=False) and a newline.
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
};
const documentText = (value) => `${JSON.stringify(sorted(value), null, 1)}\n`;
// The door's digest of a line: canonical JSON (sorted members, compact), as sminos_tasks.digest writes it.
const digestOf = (line) => createHash('sha256').update(JSON.stringify(sorted(line))).digest('hex');
const VERDICT_ORDER = ['v', 'key', 'act', 'verdict', 'task', 'revision', 'state', 'outcome', 'told', 'keys', 'reason'];
const verdictText = (verdict) => JSON.stringify({ ...Object.fromEntries(VERDICT_ORDER.filter((name) => name in verdict).map((name) => [name, verdict[name]])), ...verdict });

function readStore() {
  if (!existsSync(storePath)) return null;
  try {
    const store = readJson(storePath);
    if (store === null || typeof store !== 'object' || typeof store.tasks !== 'object') throw new Error('not a store');
    return store;
  } catch {
    return die(1, 'stand-in board: the store could not be read');
  }
}
const replaceStore = (text) => {
  mkdirSync(join(home, 'tasks'), { recursive: true, mode: 0o700 });
  const temporary = join(home, 'tasks', `.tmp-${process.pid}`);
  writeFileSync(temporary, text, { mode: 0o600 });
  renameSync(temporary, storePath);
};

const number = (id) => BigInt(id.slice(1));
const byNumber = (a, b) => (number(a.id) < number(b.id) ? -1 : number(a.id) > number(b.id) ? 1 : 0);
const targets = () => (env.FAKE_SMINOS_TARGETS && existsSync(env.FAKE_SMINOS_TARGETS) ? readJson(env.FAKE_SMINOS_TARGETS) : {});
if (![5, 6, 7, 8, 9, 10, 11, 12].includes(playing)) die(1, `stand-in board: FAKE_SMINOS_BOARD_SET names version ${playing}, not 5 to 12`);
const SIX = playing >= 6; // a reader's `set`, a task's times and reopens, an outcome's form, and the door's reopen
const SEVEN = playing >= 7; // a line's files, the readers' files, `stage` and `file`
const EIGHT = playing >= 8; // the readers' judged `deferred`, and the door's `defer` and `undefer`
const NINE = playing >= 9; // the readers' `by` and `closings`, a closing's `by` and `dismissed` as they read, and the door's `dismiss`
const TEN = playing >= 10; // an outcome's `delivery` on the readers (B10)
const ELEVEN = playing >= 11; // the readers' `links`, and `file` for a linked copy
const TWELVE = playing >= 12; // the readers' `press`, and a line's `press` and `deferral`

// The set's version 8: the date the readers judge a deferral's day by, YYYY-MM-DD
function today() {
  const file = env.FAKE_SMINOS_BOARD_TODAY;
  if (file && existsSync(file)) return readFileSync(file, 'utf8').trim();
  const now = new Date();
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const OUTCOME_KEY = /^t[1-9][0-9]*\.[1-9][0-9]*$/;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// A YYYY-MM-DD the calendar has, as the pin's `_a_day` reads one
const aDay = (value) => {
  if (typeof value !== 'string' || !DAY.test(value) || Number(value.slice(0, 4)) < 1) return false;
  const at = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
};
// The deferral that stands on `task` on `day`, as stored, or null: the pin's `deferred_of` (B8's L3)
function deferredOf(task, day) {
  const d = task.deferred;
  if (!(task.state === 'open' && isRecord(d) && Number.isInteger(d.seq) && 'until' in d && typeof d.at === 'string' && typeof d.text === 'string' && typeof d.outcome === 'string' && OUTCOME_KEY.test(d.outcome))) return null;
  if (!(d.until === null || aDay(d.until))) return null;
  const later = [...(task.outcomes ?? []).filter((o) => isRecord(o) && (o.kind === 'done' || o.kind === 'declined')), ...(task.reopens ?? []).filter(isRecord)];
  if (later.some((x) => Number.isInteger(x.seq) && x.seq > d.seq)) return null;
  return d.until === null || d.until > day ? d : null;
}
// An outcome's `deferred` as the readers give it: `{ until }` where a deferral's outcome holds one that reads, else null
const deferralOf = (outcome) => (isRecord(outcome.deferred) && 'until' in outcome.deferred && (outcome.deferred.until === null || aDay(outcome.deferred.until)) ? { until: outcome.deferred.until } : null);
// The set's version 9: a closer as the pin's `closer_reads` reads one, and an outcome's or a closing's `by` where it reads
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const closerReads = (x) =>
  isRecord(x) && ['thread', 'session', 'alias', 'project'].every((name) => name in x) && typeof x.session === 'string' && UUID.test(x.session) && (x.thread === null || (typeof x.thread === 'string' && UUID.test(x.thread))) && ['alias', 'project'].every((name) => x[name] === null || typeof x[name] === 'string');
const byOf = (x) => (isRecord(x) && closerReads(x.by) ? x.by : null);
// A task's `closed` as the readers give it: as stored, its `by` only where it reads and its `dismissed` only where it is true
const readerClosed = (closed) => (isRecord(closed) ? Object.fromEntries(Object.entries(closed).filter(([name, value]) => !(name === 'by' && !closerReads(value)) && !(name === 'dismissed' && value !== true))) : closed);
// A time in the store's form that the calendar and the clock have, as the pin's `_stamp_reads` reads one
const STAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const stampReads = (value) => typeof value === 'string' && STAMP.test(value) && Number(value.slice(0, 4)) >= 1 && !Number.isNaN(new Date(value).getTime()) && new Date(value).toISOString() === value;
const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
// The set's version 12: a `press` as the pin's readers read one, `{ at }` with a time; and a record with its own where it
// reads and without it where it does not, as the readers give a closing, a reopen and a deferral
const pressReads = (x) => isRecord(x) && Object.keys(x).length === 1 && stampReads(x.at);
const pressOf = (x) => (isRecord(x) && pressReads(x.press) ? x.press : null);
const readerPressed = (x) => (TWELVE && isRecord(x) && 'press' in x && !pressReads(x.press) ? Object.fromEntries(Object.entries(x).filter(([name]) => name !== 'press')) : x);
// An entry of `closings` as the pin's `closing_entry` gives it, or null: a dismissal (without `by`) or a session's done
// (without `dismissed`), a dismissal winning where both are there
function closingEntry(x) {
  if (!(isRecord(x) && x.how === 'done' && Number.isInteger(x.seq) && x.seq >= 1 && stampReads(x.at) && typeof x.text === 'string' && [...x.text].length <= 10_000 && !loneSurrogate.test(x.text))) return null;
  const out = { how: 'done', seq: x.seq, at: x.at, text: x.text };
  const pressed = TWELVE && pressReads(x.press) ? { press: x.press } : {};
  if (x.dismissed === true) return { ...out, dismissed: true, ...pressed };
  return closerReads(x.by) ? { ...out, by: x.by, ...pressed } : null;
}
const closingsOf = (task) => (Array.isArray(task.closings) ? task.closings.map(closingEntry).filter((entry) => entry !== null) : []);
// The set's version 11: a linked copy's record as the pin's `is_link_record` reads one, and a holder's `links` as the
// readers give them (`links_of`)
const LINKED_KINDS = [...Object.keys(EXTENSION), 'text/plain', 'application/octet-stream'];
// a control character, C0 or C1, which a link's path never holds
const controlIn = (text) => [...text].some((c) => c.charCodeAt(0) <= 0x1f || (c.charCodeAt(0) >= 0x7f && c.charCodeAt(0) <= 0x9f));
const linkReads = (r) =>
  isRecord(r) && typeof r.path === 'string' && [...r.path].length >= 1 && [...r.path].length <= 1024 && !controlIn(r.path) && !loneSurrogate.test(r.path) && typeof r.id === 'string' && /^[0-9a-f]{64}$/.test(r.id) && LINKED_KINDS.includes(r.kind) && Number.isInteger(r.bytes) && r.bytes >= 0 && stampReads(r.at);
const linksOf = (holder) => (Array.isArray(holder?.links) ? holder.links.filter(linkReads) : []);
// The set's version 10: an outcome's `delivery`, the receipts' file's for its key where it names one, else the pin's two
// rows for a sent notice whose own answer was a push, else null
const receipts = () => (env.FAKE_SMINOS_BOARD_RECEIPTS && existsSync(env.FAKE_SMINOS_BOARD_RECEIPTS) ? readJson(env.FAKE_SMINOS_BOARD_RECEIPTS) : {});
function deliveryOf(outcome, given) {
  if (typeof outcome.key === 'string' && Object.hasOwn(given, outcome.key)) return given[outcome.key];
  const send = outcome.send;
  if (!isRecord(send) || send.state !== 'sent' || send.how !== 'notice') return null;
  if (send.answer === 'sent' || send.answer === 'sent?') return { state: 'delivered', at: send.at, answer: send.answer };
  if (send.answer === 'woken' || send.answer === 'woken?') return { state: 'woken', at: send.at, answer: send.answer };
  return null;
}
// When a task last changed, as a reader of the set's version 6 gives it: the later of the stored time and every time
// the task carries (each is the set's one form of a time, so the later is the greater string)
const changedAt = (task) =>
  [task.updatedAt, task.createdAt, ...(task.comments ?? []).map((c) => c.at), ...(task.outcomes ?? []).map((o) => o.at), ...(task.reopens ?? []).map((r) => r.at), task.closed?.at]
    .filter((at) => typeof at === 'string')
    .reduce((latest, at) => (at > latest ? at : latest));
// A reader's answer: `set` beside `v` from the set's version 6, none before it
const answer = (rest) => JSON.stringify(shiftTimes(SIX ? { v: 1, set: playing, ...rest } : { v: 1, ...rest }));

function targetOf(task, given) {
  const asker = task.askers[0];
  const set = given[asker.session] ?? {};
  const target = { session: asker.session, thread: 'thread' in set ? set.thread : asker.thread, project: 'project' in set ? set.project : task.project, state: set.state ?? 'gone', runner: set.runner ?? 'terminal', wake: set.wake ?? null, why: set.why ?? '', via: set.via ?? 'self' };
  return 'project_name' in set ? { ...target, project_name: set.project_name } : target;
}
function readerTask(task, given, day, delivered = {}) {
  const target = targetOf(task, given);
  const named = 'project_name' in target ? { project_name: target.project_name } : {};
  // Each outcome with its `retold`, null where the store has none, as the readers give it from the set's version 4, and
  // from version 6 its `form`, 1 where the store has none.
  // From version 7 each outcome, comment and task also carries its `files`, `[]` where the store has none, and a
  // human's comment those of the outcome it names.
  const filesOf = (holder) => (Array.isArray(holder?.files) ? holder.files : []);
  // From version 8 each outcome carries its `deferred`, and the task the deferral that stands on `day`; from version 9
  // each outcome its `by`, and the task its `closings` and its `closed` as they read.
  const outcomes = (task.outcomes ?? []).map((outcome) => ({ ...outcome, retold: outcome.retold ?? null, ...(SIX ? { form: outcome.form ?? 1 } : {}), ...(SEVEN ? { files: filesOf(outcome) } : {}), ...(EIGHT ? { deferred: deferralOf(outcome) } : {}), ...(NINE ? { by: byOf(outcome) } : {}), ...(TEN ? { delivery: deliveryOf(outcome, delivered) } : {}), ...(TWELVE ? { press: pressOf(outcome) } : {}) }));
  // From version 11 each task and comment carries its `links`, a human's comment `[]`.
  const comments = SEVEN ? (task.comments ?? []).map((comment) => ({ ...comment, files: comment.by === 'human' ? filesOf((task.outcomes ?? []).find((o) => o.key === comment.outcome)) : filesOf(comment), ...(ELEVEN ? { links: comment.by === 'human' ? [] : linksOf(comment) } : {}), ...(TWELVE ? { press: pressOf(comment) } : {}) })) : task.comments;
  const times = SIX ? { updatedAt: changedAt(task), reopens: TWELVE ? (task.reopens ?? []).map((reopen) => readerPressed({ ...reopen, was: readerPressed(reopen.was) })) : (task.reopens ?? []) } : {};
  return { ...task, ...(EIGHT ? { deferred: readerPressed(deferredOf(task, day)) } : {}), outcomes, comments, ...times, ...(SEVEN ? { files: filesOf(task) } : {}), ...(NINE ? { closed: readerPressed(readerClosed(task.closed)), closings: closingsOf(task) } : {}), ...(ELEVEN ? { links: linksOf(task) } : {}), ...named, target, updated: task.agentSeq > task.seenSeq };
}

const [, verb, ...rest] = argv;
if (verb === 'list' || verb === 'show' || verb === 'waiting') {
  if (!rest.includes('--json')) die(2, 'stand-in board: only the readers’ --json forms are answered');
  const store = readStore() ?? { seq: 0, tasks: {} };
  const given = targets();
  const day = today();
  const delivered = TEN ? receipts() : {};
  const tasks = Object.values(store.tasks).sort(byNumber);
  if (verb === 'list') {
    // `--all` (the hosted store's H3, M2): the open tasks and every closed one, from the one read, by their ids' numbers
    const listed = rest.includes('--all') ? tasks : tasks.filter((task) => (rest.includes('--closed') ? task.state !== 'open' : task.state === 'open'));
    process.stdout.write(`${answer({ seq: store.seq, tasks: listed.map((task) => readerTask(task, given, day, delivered)) })}\n`);
  } else if (verb === 'show') {
    const id = rest.find((word) => word !== '--json');
    if (!/^t[1-9][0-9]*$/.test(id ?? '')) die(2, 'stand-in board: show takes a task id');
    const task = store.tasks[id];
    if (task === undefined) die(3, `no task ${id} on this machine's board`);
    process.stdout.write(`${answer({ seq: store.seq, task: readerTask(task, given, day, delivered) })}\n`);
  } else {
    const rows = [];
    for (const task of tasks) {
      for (const outcome of task.outcomes ?? []) {
        // Unshown, or shown and still owed a telling (the set's version 5): its act asked for a wake, no `tell` has
        // reopened it, and nothing was sent for it
        const retold = outcome.retold ?? null;
        const owed = outcome.wake === true && retold === null && (outcome.send === null || outcome.send.state === 'none');
        if (outcome.shown !== null && !owed) continue;
        rows.push({ key: outcome.key, task: task.id, state: task.state, kind: outcome.kind, seq: outcome.seq, at: outcome.at, wake: outcome.wake, shown: outcome.shown, send: outcome.send, retold, ...(SIX ? { form: outcome.form ?? 1 } : {}), ...(EIGHT ? { deferred: deferralOf(outcome) } : {}), ...(NINE ? { by: byOf(outcome) } : {}), ...(TWELVE ? { press: pressOf(outcome) } : {}), target: targetOf(task, given) });
      }
    }
    rows.sort((a, b) => a.seq - b.seq || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    process.stdout.write(`${answer({ seq: store.seq, waiting: rows })}\n`);
  }
  process.exit(0);
}
if (SEVEN && verb === 'stage') stage(rest);
if (SEVEN && verb === 'file') file(rest);
// A sminos of before the set's version 7 knows neither, as argparse says of a verb it does not know
if (verb === 'stage' || verb === 'file') die(2, `sminos: task ${verb}: argument <verb>: invalid choice: '${verb}' (choose from 'assign', 'revise', 'comment', 'withdraw', 'reopen', 'show', 'list', 'waiting', 'done', 'decline', 'act', 'remind', 'shown', 'status')`);
if (TWELVE && verb === 'kept') {
  const line = JSON.parse(stdin);
  delete line.press;
  const { v, key, act } = line;
  const prior = readStore()?.applied?.[key];
  const verdict = !prior ? { v, key, act, verdict: 'not-kept' }
    : prior.digest === digestOf(line) ? prior.verdict : { v, key, act, verdict: 'refused', reason: 'key-reused' };
  process.stdout.write(verdictText(verdict) + '\n');
  process.exit(0);
}
if (verb !== 'act') die(2, `stand-in board: no verb ${verb ?? ''}`);

if (env.CLAUDE_CODE_SESSION_ID !== undefined) die(3, 'sminos: task act is the human’s door: a session may not act for them');
if (env.FAKE_SMINOS_BOARD_EXIT && existsSync(env.FAKE_SMINOS_BOARD_EXIT)) {
  const code = Number(readFileSync(env.FAKE_SMINOS_BOARD_EXIT, 'utf8').trim());
  rmSync(env.FAKE_SMINOS_BOARD_EXIT);
  die(code, `stand-in board: exit ${code}, as FAKE_SMINOS_BOARD_EXIT asks`);
}

const texts = stdin.split('\n').filter((line) => line !== '');
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// A door older than the set's version 6 knows no `reopen`: the whole call is refused, nothing applied
if (!SIX && texts.some((text) => parse(text)?.act === 'reopen')) die(2, 'stand-in board: a sminos of the set’s version 5 knows no reopen');
// One older than 7 knows no line's `files`: likewise
if (!SEVEN && texts.some((text) => parse(text)?.files !== undefined)) die(2, `stand-in board: a sminos of the set’s version ${playing} takes no line with files`);
// One older than 8 knows no `defer` and no `undefer`: likewise
if (!EIGHT && texts.some((text) => ['defer', 'undefer'].includes(parse(text)?.act))) die(2, `stand-in board: a sminos of the set’s version ${playing} knows no defer or undefer`);
// One older than 9 knows no `dismiss`: likewise
if (!NINE && texts.some((text) => parse(text)?.act === 'dismiss')) die(2, `stand-in board: a sminos of the set’s version ${playing} knows no dismiss`);
// One older than 12 knows no line's `press` and no `deferral`: likewise; and one of 12 takes only `{ at }` with a time
const holds = (text, member) => Object.hasOwn(parse(text) ?? {}, member);
if (!TWELVE && texts.some((text) => holds(text, 'press') || holds(text, 'deferral'))) die(2, `stand-in board: a sminos of the set’s version ${playing} takes no line with press or deferral`);
if (texts.some((text) => holds(text, 'press') && !pressReads(parse(text).press))) die(2, 'stand-in board: a line’s press is { at } with a time');

const staged = existsSync(next)
  ? readdirSync(next)
      .filter((name) => /^[0-9]+$/.test(name))
      .sort((a, b) => Number(a) - Number(b))
  : [];
if (staged.length > 0) replay(join(next, staged[0]));
else applySeen();

// The first staged step, met by the lines or refused with nothing changed.
// A step's after-image as a door of the set's version 5 writes it: it knows no `updatedAt`, `reopens` or outcome `form`,
// so it adds none and leaves what the store held of them (a door of version 6 wrote it) as it was
function asFive(text) {
  const store = JSON.parse(text);
  const held = readStore()?.tasks ?? {};
  const keep = (into, from, name) => {
    if (from !== undefined && name in from) into[name] = from[name];
    else delete into[name];
  };
  for (const [id, task] of Object.entries(store.tasks)) {
    const was = held[id];
    keep(task, was, 'updatedAt');
    keep(task, was, 'reopens');
    for (const outcome of task.outcomes ?? []) keep(outcome, was?.outcomes?.find((o) => o.key === outcome.key), 'form');
  }
  return documentText(store);
}

// A step's after-image with each line's `press` on the records the step made for it, as a door of the set's version 12
// writes them: every record of the line's task whose `seq` the step before did not hold, so a line answered from its kept
// verdict writes none.
function asPressed(text, was, stdout, presses) {
  const store = JSON.parse(text);
  const before = JSON.parse(was).seq;
  const verdicts = stdout.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
  for (const [key, press] of presses) {
    const verdict = verdicts.find((candidate) => candidate.key === key);
    const task = verdict?.verdict === 'applied' ? store.tasks[verdict.task] : undefined;
    if (task === undefined) continue;
    for (const made of [...(task.outcomes ?? []), ...(task.comments ?? []), ...(task.reopens ?? []), ...(task.closings ?? []), task.closed, task.deferred]) {
      if (isRecord(made) && made.seq > before) made.press = { at: press.at < made.at ? press.at : made.at };
    }
  }
  return documentText(store);
}

function replay(dir) {
  const step = readJson(join(dir, 'case.json'));
  const expected = (step.stdin ?? '').split('\n').filter((line) => line !== '');
  const bindingsPath = join(next, 'bindings.json');
  const bound = existsSync(bindingsPath) ? readJson(bindingsPath) : {};
  const bindings = bound.keys ?? {}; // each step key → the key received for it
  const sent = bound.lines ?? {}; // each step line's text → the text received for it
  if (texts.length !== expected.length) die(1, `stand-in board: ${texts.length} lines where ${step.name} has ${expected.length}`);
  const presses = []; // [the line's key as received, its press] for each line that carries one the step does not
  // a line's text less its `press`, which is written last, as the door's digest takes the line
  const unpressed = (text) => text.replace(/,"press":\{[^{}]*\}(?=\}$)/, '');
  const wakes = []; // [the line's key as received, its wake] for each line that carries a wake the step has as null
  for (const [i, text] of texts.entries()) {
    const want = JSON.parse(expected[i]);
    const got = parse(text);
    if (got === null || typeof got !== 'object' || typeof got.key !== 'string') die(1, `stand-in board: line ${i + 1} is not ${step.name}'s`);
    if (sent[expected[i]] !== undefined && sent[expected[i]] !== unpressed(text)) die(1, `stand-in board: line ${i + 1} is ${step.name}'s line again, sent otherwise than it was`);
    const boundKey = bindings[want.key];
    const taken = Object.entries(bindings).some(([from, to]) => to === got.key && from !== want.key);
    if ((boundKey !== undefined && boundKey !== got.key) || taken) die(1, `stand-in board: line ${i + 1}'s key is not the one ${step.name}'s key is bound to`);
    const rewritten = { ...want, key: got.key };
    if ('wake' in want && want.wake === null && typeof got.wake === 'boolean') {
      rewritten.wake = got.wake;
      wakes.push([got.key, got.wake]);
    }
    // A store press can put the key first. Compare as the door does; repeats above still need the original bytes.
    if (digestOf(JSON.parse(unpressed(JSON.stringify(rewritten)))) !== digestOf(JSON.parse(unpressed(text)))) die(1, `stand-in board: line ${i + 1} differs from ${step.name}'s in more than its key, its wake and its press`);
    if (got.press !== undefined && got.press.at !== want.press?.at) presses.push([got.key, got.press]);
    bindings[want.key] = got.key;
    sent[expected[i]] = unpressed(text);
  }
  const swap = (text) => Object.entries(bindings).reduce((out, [from, to]) => out.replaceAll(from, to), text);
  const stdout = swap(step.stdout);
  let after = swap(readFileSync(join(dir, 'after', 'tasks', 'state.json'), 'utf8'));
  if (wakes.length > 0) {
    const store = JSON.parse(after);
    const verdicts = stdout.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
    for (const [key, wake] of wakes) {
      const verdict = verdicts.find((candidate) => candidate.key === key);
      const outcome = verdict?.outcome === undefined ? undefined : store.tasks[verdict.task]?.outcomes.find((candidate) => candidate.key === verdict.outcome);
      if (outcome !== undefined) outcome.wake = wake;
    }
    after = documentText(store);
  }
  const was = join(dir, 'before', 'tasks', 'state.json');
  if (presses.length > 0) after = asPressed(after, existsSync(was) ? readFileSync(was, 'utf8') : '{"seq":0}', stdout, presses);
  if (!SIX) after = asFive(after);
  writeFileSync(bindingsPath, JSON.stringify({ keys: bindings, lines: sent }));
  // A step whose store the door left as it was (its `before` is its `after`: a line answered from its kept verdict, a
  // key reused) writes nothing, whatever the store holds: a step staged after another may start from a `before` an older
  // version of the set wrote, which the store as the earlier step left it is not, byte for byte
  const unwritten = existsSync(was) && readFileSync(was, 'utf8') === readFileSync(join(dir, 'after', 'tasks', 'state.json'), 'utf8');
  if (!unwritten && (!existsSync(storePath) || readFileSync(storePath, 'utf8') !== after)) replaceStore(after);
  rmSync(dir, { recursive: true });
  holdAfterApplying(texts);
  process.stdout.write(stdout);
  process.exit(0);
}

// FAKE_SMINOS_BOARD_SHIFT: every time in a reader's answer moved by the file's milliseconds (none without the file).
function shiftTimes(value) {
  const file = env.FAKE_SMINOS_BOARD_SHIFT;
  const by = file && existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) : 0;
  if (!Number.isFinite(by)) die(1, 'stand-in board: FAKE_SMINOS_BOARD_SHIFT holds no number');
  const move = (inner) => {
    if (typeof inner === 'string') return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(inner) ? new Date(Date.parse(inner) + by).toISOString() : inner;
    if (Array.isArray(inner)) return inner.map(move);
    if (inner === null || typeof inner !== 'object') return inner;
    return Object.fromEntries(Object.entries(inner).map(([name, held]) => [name, move(held)]));
  };
  return by === 0 ? value : move(value);
}

// FAKE_SMINOS_BOARD_HOLD: a run that applied its step waits here, its first line's key said, while the file exists (at
// most two minutes, so that no run outlives a suite that never removes it).
function holdAfterApplying(lines) {
  const file = env.FAKE_SMINOS_BOARD_HOLD;
  if (!file || !existsSync(file)) return;
  writeFileSync(`${file}.at`, parse(lines[0])?.key ?? '');
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + 120_000;
  while (existsSync(file) && Date.now() < until) Atomics.wait(pause, 0, 0, 20);
}

// With nothing staged: each line a `seen`, applied as the set's README reads it, which holds no decision.
function applySeen() {
  const lines = texts.map(parse);
  if (!lines.every((line) => line !== null && typeof line === 'object' && line.act === 'seen')) die(1, 'stand-in board: nothing staged for a line that is not a seen');
  const store = readStore() ?? { v: 1, version: 1, seq: 0, nextId: 1, tasks: {}, applied: {}, successors: {} };
  const at = new Date().toISOString();
  const out = [];
  let changed = false;
  for (const line of lines) {
    const head = { v: 1, key: line.key, act: line.act };
    const prior = store.applied[line.key];
    if (prior !== undefined) {
      out.push(prior.digest === digestOf(line) ? prior.verdict : { ...head, verdict: 'refused', reason: 'key-reused' });
      continue;
    }
    const task = store.tasks[line.task];
    let verdict;
    if (task === undefined) verdict = { ...head, verdict: 'unknown', task: line.task };
    else {
      task.seenSeq = Math.max(task.seenSeq, Math.min(line.seq, store.seq));
      verdict = { ...head, verdict: 'applied', task: line.task, revision: task.revision, state: task.state };
    }
    store.seq += 1;
    store.applied[line.key] = { task: line.task, at, digest: digestOf(line), verdict };
    changed = true;
    out.push(verdict);
  }
  if (changed) replaceStore(documentText(store));
  process.stdout.write(out.map((verdict) => `${verdictText(verdict)}\n`).join(''));
  process.exit(0);
}

// The set's seven kinds (§29), each told by its first bytes, with its extension and its bound.
function kindOf(head) {
  const at = (offset, text) => head.subarray(offset, offset + text.length).toString('latin1') === text;
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (head.length >= 12 && at(4, 'ftyp')) {
    const brand = head.subarray(8, 12).toString('latin1');
    if (brand === 'qt  ') return 'video/quicktime';
    return ['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand) ? null : 'video/mp4';
  }
  if (head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && head.subarray(0, 64).toString('latin1').includes('webm')) return 'video/webm';
  return null;
}

// A descriptor read to its end, and bytes written whole, a pipe's EAGAIN waited out: a pipe the parent opened may be
// non-blocking, where readFileSync and an exit after process.stdout.write lose bytes past what it held at once.
function readAll(fd) {
  const pieces = [];
  const piece = Buffer.alloc(1024 * 1024);
  for (;;) {
    let read;
    try {
      read = readSync(fd, piece, 0, piece.length, null);
    } catch (error) {
      if (error.code === 'EAGAIN') continue;
      throw error;
    }
    if (read === 0) return Buffer.concat(pieces);
    pieces.push(Buffer.from(piece.subarray(0, read)));
  }
}
function writeAll(fd, bytes) {
  for (let at = 0; at < bytes.length; ) {
    try {
      at += writeSync(fd, bytes, at, bytes.length - at);
    } catch (error) {
      if (error.code !== 'EAGAIN') throw error;
    }
  }
}

// `task stage [F|-]`: the bytes copied into the store by their SHA-256, and the file's id, kind and size printed.
function stage(args) {
  const source = args[0] ?? '-';
  const what = source === '-' ? 'standard input' : source;
  let bytes;
  try {
    bytes = source === '-' ? readAll(0) : readFileSync(source);
  } catch {
    die(2, `sminos: task stage: ${what} could not be read`);
  }
  const kind = kindOf(bytes.subarray(0, 64));
  if (kind === null) die(2, `sminos: task stage: ${what} is no image or video the board takes (PNG, JPEG, GIF, WebP; MP4, MOV, WebM)`);
  if (bytes.length > boundOf(kind)) die(2, `sminos: task stage: ${what} is larger than ${boundOf(kind) / 2 ** 20} MB, the most for ${kind.startsWith('video/') ? 'a video' : 'an image'}`);
  const id = createHash('sha256').update(bytes).digest('hex');
  mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  chmodSync(filesDir, 0o700);
  const temporary = join(filesDir, `.tmp-${process.pid}`);
  writeFileSync(temporary, bytes, { mode: 0o600 });
  renameSync(temporary, join(filesDir, `${id}.${EXTENSION[kind]}`));
  process.stdout.write(`${JSON.stringify({ v: 1, set: playing, file: { id, kind, bytes: bytes.length } })}\n`);
  process.exit(0);
}

// A linked copy's kind, read from its bytes as the pin's `linked_kind` reads it: one of the seven by its signature; else
// text where the whole is UTF-8 with no NUL byte; else other
function linkedKindOf(bytes) {
  const kind = kindOf(bytes.subarray(0, 64));
  if (kind !== null) return kind;
  if (bytes.includes(0)) return 'application/octet-stream';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'text/plain';
  } catch {
    return 'application/octet-stream';
  }
}
// a function, not a const: `file` runs at the top level, above this line
function linkedBoundOf(kind) {
  return kind in EXTENSION ? boundOf(kind) : 16 * 1024 * 1024;
}

// `task file <id>`: a held copy's bytes on standard output and nothing else: a regular file, of its extension's kind
// within its bound; from the set's version 11, where none of the seven holds it, a linked copy within its kind's bound.
function file(args) {
  const id = args[0] ?? '';
  if (!/^[0-9a-f]{64}$/.test(id)) die(2, `sminos: task file: '${id}' is no file's id (64 lower-case hex)`);
  for (const [kind, extension] of Object.entries(EXTENSION)) {
    const path = join(filesDir, `${id}.${extension}`);
    if (!existsSync(path) || !lstatSync(path).isFile()) continue;
    const bytes = readFileSync(path);
    if (kindOf(bytes.subarray(0, 64)) !== kind || bytes.length > boundOf(kind)) continue;
    writeAll(1, bytes); // whole before the exit: process.exit drops what a pipe has not yet taken
    process.exit(0);
  }
  const linked = join(filesDir, `${id}.linked`);
  if (ELEVEN && existsSync(linked) && lstatSync(linked).isFile()) {
    const bytes = readFileSync(linked);
    if (bytes.length <= linkedBoundOf(linkedKindOf(bytes))) {
      writeAll(1, bytes);
      process.exit(0);
    }
  }
  die(3, `sminos: task file: no file ${id} in the board's store`);
}

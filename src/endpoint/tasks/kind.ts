// The board's kind of the hosted store (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T1 to T8; M3):
// `task`, one record for each task of this machine's board that the machine sends, whose it is the machine's owners'.
// The board is read through the `TaskSource` mawsd gives (src/mawsd/task-store-seam.ts); privacy is read from the
// endpoint's own records of sessions (`rl10.members`), the one place this machine's word on it is held (T1).
//
// **Sent or private** (T4): a task is sent where the endpoint holds a record, not private, of every session it names as
// an author (`StoreTask.authors`: its askers, the session its outcomes go to now, and each `by` of a comment, an outcome,
// a reopen's undone closing, the closing and `closings`), and every `by` it prints reads; any other task is private: in no record, and, while open, counted for the
// machine's owners, its notice id keyed (T5). Nothing is said while privacy cannot be read: not linked (linked.ts), the
// owners unread or none, the board unread; the copy at the hub then stands as it was.
//
// **The stamp** (T6) is made with no spine and no command: the projection's revision, the source's own stamp (the
// store's file, the local date, the wake switch), the store's file as `statNow()` words it, the machine's owners and the
// sessions' part (each session's id, project, access, lane and whether a process holds it). While a restatement is open
// it waits for it, up to `linkWaitMs`. In the step in which it answers, it captures what it digested (the store's file,
// the sessions' part, linked's generation, the owners): **the bound**. The owners are the endpoint's guarded read
// (`{ owners, stands }`, as Fleet View's reader has it): owners read under a head, certificates or org that has moved
// since bind nothing, and a bound whose head moved holds no read, so a count is never made for owners no longer current.
//
// **A read is a projection of exactly its bound** (the M3 review's Critical 1). The engine keeps a read under the stamp
// it asked just before and later asks only that the stamp is still that one, so a read made from anything else (a
// session listed for a moment between two private ones, a board written after `sminos task list` ran) would go out under
// a stamp it does not match. So a read answers null where no stamp bound it, where the store's file before the board is
// read is not the bound's, and where, in its one synchronous step after every await, the store's file, the sessions'
// part, linked's generation or the owners are not the bound's. A null is the engine's backoff and a fresh stamp. Only
// the latest-begun `stamp()` writes the bound (one another began after answers null and binds nothing), and a read takes
// the bound at its entry, before any await. A caller that must not bind (M4's `admit`) makes its own capture and hands it
// to the same projection (`capture`, `project`).
//
// **One `sminos task list` at a time** (the M3 re-review's Critical): a link's end leaves the old pass's read running.
// The board's service hands a call that arrives while a command runs one begun after it, never the running one's
// answer, but the kind holds no source to that: a source that shared a running command's answer would hand a new read
// one that read the board before the new read's checks. A read that finds the kind's own `whole()` in flight waits for
// it to settle, looks at its bound again, and only then starts its own: no read of this kind takes the answer of
// another of its reads' commands. It cannot stop a source that caches answers or shares one with another caller.
//
// **The held read** (Important 1): each read that answered holds the ids it sent, the files those records name and what
// it was made under; dropped at a change of enrollment and at the stop. `open` is bound to it, and the door's step (M4)
// reads it.
//
// **open** (T8) copies one file the held read named through the source into a file of its own in the kind's scratch
// directory, and answers its path only where, at its start and in the step it answers, the held read names the file and
// the store's file, the sessions' part and linked's generation are what that read was made under. Each attempt has its
// own name and removes only its own copy; only the latest-begun attempt answers a path (one superseded across a
// reconnect removes its copy when it completes, and answers null); the copy answered before is removed at the next
// `open`, and the directory is swept at the first `open`, at a change of enrollment and at the stop. The Task Board's B9
// (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): a record's bytes name its task's linked
// copies after its files, and the held read keeps, for each id it admitted, which of the source's two reads gives its
// bytes, by where the id came from and never by the type an entry claims: `linked` for one a `links` record named, of a
// kind outside the seven (a linked copy of text or of another kind); `file` for every other, a `files` entry whatever its
// type and a linked picture or recording, which the file's road serves (N18). `open` chooses once, before its pages.
//
// **A press** (T7, M4) is one act on one task, its line the door's exactly. `admit` reads the press's shape, the door's
// version and nothing the press did not sign but the board: it prepares the held read where the present is not the one
// that read was made under, and decides nothing by it, so its answer is the same whether or not the board holds the task
// (the check asks `admit` before it judges the member's standing). Its `stands()` holds while the door's version last
// read and the held read's inputs (an enrollment change and the stop among them, and the head its owners were read
// under) are as it found them. **The door's
// step** decides, with no await, in the step the member was judged an owner: a held read not of the present, a head
// moved since its owners were read, or the machine turned read-only waits `board-moved` (admitted again and judged again,
// then answered by the new read); a task not among its ids, or a closed one past its lapse
// (the reader no longer lists it, and the door would still act on it), is refused `switched-off` (`no-record`), a private
// session's and one never held alike; else the line goes to the door with that same look, the lapse among it and the
// engine's judgment last (`DoorContext.holds()`, MAWS #1074: the link's `sites`, the press's age), as `hand`'s `stands`,
// asked once the command is found and before it is spawned. The lapse is not in `admit`'s `stands()`:
// it does not come back, so a step that said `moved` for it would be judged again to the same answer until the press
// expired, where the door's step ends it.
//
// **What waits** (H5's M6, MS14): on a link whose hub said it reads a status's `waits` (`hubReads`, in the stamp and the
// bound, the watch told by `hubMoved`), the status says one entry, for the machine's owners: the tasks open, blocking and
// under no deferral that stands at the read (`StoreTask.deferred`, the reader's own judgment by the machine's date, whose
// change of day moves the source's stamp), sent and private alike; `[]` where none. A board that does not read whole
// gives no read at all, so the count is whole wherever one is made.
//
// What the run comes to is T9's table (`doorAnswer`). A line that names files is `old-door`
// (`files`) until M7, and there is no `stage`, `known` or `verdict`. Nothing here logs content: the kind's name, a
// task's id, a press's key, an exit code, a count.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { Hex64, Press, PressLine, StorePrivate, StoreRecord } from 'org-protocol';
import { STORE_PRIVATE_NOTICES_MAX } from 'org-protocol';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { isAttachedKind } from '@shared/attached-files/linked';
import { privateNoticeId, readStoreTask, TASK_KIND, TASK_PROJECTION, taskRecord, taskStub, type StoreTask } from '@shared/task-store/records';
import { readPressLine } from '@shared/task-store/acts';
import { TASK_STORE_TIMING, type TaskHanded, type TaskStoreOptions, type TaskWhole } from '@shared/task-store/source';
import type { Members } from '../rl10/members';
import type { DoorAnswer, DoorContext, KindAdmit, KindRead, StoreKind } from '../store/kind';
import { waitsOf } from '../store/list';
import { TaskLink } from './linked';

export type TaskKindDeps = TaskStoreOptions & {
  records: Pick<Members, 'recordOf' | 'get' | 'sessions' | 'onSeen'>;
  /**
   * The machine's owners as the head gives them, by the endpoint's own guarded read (as Fleet View's reader is given it):
   * `stands()` is false, with no await, once the head, its certificates or the org it was read from moved. None: no head.
   */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** The machine's read-only setting, which the press check judges and a head change does not cover. */
  readOnly(): boolean;
  /** `EndpointState.subdirectory('store-task-files')`. */
  scratch(): string;
  /** T5: made at first need, kept by the endpoint's state under its enrollment; null: no state directory is open, or it could not be kept. */
  noticeKey(): Uint8Array | null;
  now(): number;
  log(line: string): void;
  /** H5 (MS1, MS14): whether the hub on the present link reads a status's `waits`, asked with no await; `hubMoved` tells of a change. */
  hubReads(): boolean;
};

/**
 * What a read, or `open`, was made under: the synchronous inputs a stamp digests, and the kind's own count of enrollment
 * changes and stops (`enrollment`), which moves in the very call that tells of one, before the link's own teardown does.
 */
type TaskUnder = { file: string | null; sessions: string; generation: number; enrollment: number };
/** Which of the source's reads gives a held id's bytes (B9, J11): an attached kind's by `file`, any other by `linked`. */
type TaskReader = 'file' | 'linked';
/**
 * The held read: the ids it sent (the door's step reads them, M4), each closed one's lapse (the envelope's, in
 * milliseconds: the reader stops listing a task thirty days after it closed, with no write of the store), the files and
 * linked copies those records name with the read that gives each one's bytes, and what it was made under.
 */
type TaskHeld = { ids: ReadonlySet<string>; lapses: ReadonlyMap<string, number>; files: ReadonlyMap<string, TaskReader>; under: TaskUnder; standing(): boolean };

export type TaskKind = StoreKind & {
  /** Listens to the endpoint's records, before sminos can connect. */
  start(): void;
  /** The org's head or its certificates moved: the machine's owners may have. */
  headMoved(): void;
  /** A hub link was welcomed or ended: whether the hub reads `waits`, which is in the stamp, may have moved. */
  hubMoved(): void;
  /** The enrollment changed: what was held of the one before is dropped. */
  enrollmentChanged(): void;
  stop(): void;
};

/**
 * What the latest stamp answer digested (the bound), the owners among it, whether the head they were read under stands,
 * and whether the hub read `waits` (H5).
 */
type Bound = TaskUnder & { owners: string; standing(): boolean; waits: boolean };

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null, private: [] }, records: [] };
/** The stamp of a kind that is off: a constant, so the engine reads once and sends the empty list that says so. */
const OFF_STAMP = `${TASK_KIND}:off`;
/** sminos's words for a session no process holds (T6); any other state reads as held. */
const UNHELD: ReadonlySet<string> = new Set(['stopped', 'gone', 'vacant', 'retired']);

/** How many presses' log lines are remembered, so a press is told of once without the set growing for ever. */
const PRESS_LOGGED_MAX = 1_000;

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const taskNumber = (id: string): number => Number(id.slice(1));
const sameUnder = (a: TaskUnder, b: TaskUnder): boolean => a.file === b.file && a.sessions === b.sessions && a.generation === b.generation && a.enrollment === b.enrollment;

/**
 * What the board's door is handed for a press's line (T7): the line as JSON, one line, its keys as they travelled (the
 * door's digest sorts them). The only maker of the door's text. `recorded`, the hub's time of the press, and `set`, the
 * door's version, are for the pressed time, which H6's tasks gate brings at M7 (T8); neither is written before it.
 */
export function doorText(line: PressLine, recorded: string, set: number): string {
  void recorded;
  void set;
  return JSON.stringify(line);
}

/** T9: what a run of the door comes to, for the line under `key`. */
function doorAnswer(ran: TaskHanded, key: string): DoorAnswer {
  if (!ran.ran) return { is: 'wait', why: ran.why === 'moved' ? 'board-moved' : 'door-unavailable' };
  if (ran.code === 2) return { is: 'refusal', refusal: 'malformed', detail: 'door-shape' }; // the door refused the call's shape: nothing applied
  if (ran.code !== 0) return { is: 'wait', why: 'door-failed' }; // 75, 1, 3, no answer in time, past its bound: the key is as it was
  const [printed] = ran.printed;
  return ran.printed.length === 1 && printed!.key === key ? { is: 'receipt', receipt: printed! } : { is: 'wait', why: 'door-unread' };
}

export function taskKind(deps: TaskKindDeps): TaskKind {
  const { source, records } = deps;
  const timing = { ...TASK_STORE_TIMING, ...deps.timing };
  const link = new TaskLink((listener) => records.onSeen(listener));
  const watches = new Set<() => void>();
  /** Each started source watch's stop: the kind's own stop, and a board switch found off, end them all. */
  const sourceWatches = new Set<() => void>();
  const logged = new Set<string>();
  let stopped = false;
  /** The board's own switch was found off: the kind is off for good, and nothing of it listens. */
  let off = false;
  let unseen: (() => void) | null = null;
  let unturned: (() => void) | null = null;
  /** The sessions' part as last seen at a telling: a telling that leaves it is no change. */
  let seenSessions: string | null = null;
  /** The board's own switch, asked once and only of a kind that is on. */
  let boardOn: Promise<boolean> | null = null;
  let bound: Bound | null = null;
  /** The `stamp()` calls begun: only the latest-begun writes `bound`. */
  let stampCalls = 0;
  /** The kind's own `whole()` in flight: no read starts another while it is. */
  let wholeInFlight: Promise<unknown> | null = null;
  let held: TaskHeld | null = null;
  /** The copy `open` answered last, removed at the next `open`. */
  let answered: string | null = null;
  /** The `open` attempts begun: only the latest-begun answers a path. */
  /** Whether the scratch directory was swept since the start or the last change of enrollment. */
  let swept = false;
  let attempts = 0;
  /** Moved by each change of enrollment and by the stop: a read, a copy or a hand-over begun before is not of the present. */
  let enrollment = 0;
  /** The door's version the latest `admit` read; null where it could not be read. An admission stands while it is its own. */
  let doorSeen: number | null = null;
  const pressLogged = new Set<string>();

  const once = (key: string, line: string) => {
    if (logged.has(key)) return;
    logged.add(key);
    deps.log(line);
  };
  const pressOnce = (key: string, line: string) => {
    if (pressLogged.has(key)) return;
    if (pressLogged.size >= PRESS_LOGGED_MAX) pressLogged.clear();
    pressLogged.add(key);
    deps.log(line);
  };
  const tell = () => {
    for (const changed of [...watches]) {
      try {
        changed();
      } catch {
        // the engine's, which only asks for a pass
      }
    }
  };
  /** Nothing of the kind listens any more: the records, the link, every source watch. */
  const detach = () => {
    unseen?.();
    unturned?.();
    unseen = unturned = null;
    link.stop();
    watches.clear();
    for (const stop of [...sourceWatches]) stop();
    sourceWatches.clear();
  };
  /** Whether this kind is on: its switch (T2), and the board's own, asked once; found off, it detaches. */
  const isOn = async (): Promise<boolean> => {
    if (!deps.on || off) return false;
    const on = await (boardOn ??= source.on().catch(() => false));
    if (!on && !off) {
      off = true;
      detach();
    }
    return on;
  };

  /** T6's sessions' part: every session the endpoint holds, with what a task's being sent or private turns on. */
  const sessionsPart = (): string => {
    const rows = records
      .sessions()
      .sort()
      .map((session) => {
        const member = records.get(session);
        const record = records.recordOf(session);
        return [session, member?.project ?? null, record?.access ?? null, record?.lane ?? null, member !== null && !UNHELD.has(member.state)];
      });
    return JSON.stringify(rows);
  };
  const underNow = (): TaskUnder => ({ file: source.statNow(), sessions: sessionsPart(), generation: link.generation, enrollment });
  /** T7's look, with no await: the kind on, linked, and the store's file and the sessions' part what `under` was made at. */
  const present = (under: TaskUnder): boolean => !stopped && !off && link.linked && sameUnder(under, underNow());
  /** Whether the held read names `sha256` and is of the present moment (linked, the store's file, the sessions). */
  const holds = (sha256: string): boolean => held !== null && held.files.has(sha256) && present(held.under);

  /** T4: sent where the endpoint holds a record, not private, of every author, each of whom reads. */
  const sends = (task: StoreTask): boolean =>
    task.authors !== null &&
    task.authors.every((session) => {
      const record = records.recordOf(session);
      return record !== null && record.access !== 'private';
    });

  const remove = (path: string) => {
    try {
      fs.rmSync(path, { force: true });
    } catch {
      // swept at the next change of enrollment or stop
    }
  };
  /** The scratch directory emptied: every copy, a daemon's before this one among them. */
  const sweep = () => {
    answered = null;
    try {
      const dir = deps.scratch();
      for (const name of fs.readdirSync(dir)) fs.rmSync(join(dir, name), { force: true, recursive: true });
      swept = true;
    } catch {
      swept = false; // tried again at the next open
    }
  };

  const told = () => {
    if (stopped || off) return;
    const now = sessionsPart();
    if (now === seenSessions) return;
    seenSessions = now;
    tell();
  };

  /** The machine's owners, sorted, and whether the head they were read under stands; owners null where they cannot be read or are none (T4). */
  const ownersNow = async (): Promise<{ owners: string[] | null; standing(): boolean }> => {
    let read: ReturnType<TaskKindDeps['machineOwners']>;
    try {
      read = deps.machineOwners();
    } catch {
      return { owners: null, standing: () => false };
    }
    const owners = await read.owners.catch(() => null);
    return { owners: owners === null || owners.length === 0 ? null : [...owners].sort(), standing: () => read.stands() };
  };

  /** What a stamp digests, captured in the step in which it is made; null where nothing can be said now. Binds nothing. */
  async function capture(): Promise<{ digest: string; bound: Bound } | null> {
    if (!(await link.settled(timing.linkWaitMs))) return null;
    const [own, read] = await Promise.all([source.stamp(), ownersNow()]);
    const { owners } = read;
    // owners read under a head that has moved since bind nothing: a projection under them could count for removed owners
    if (stopped || own === null || owners === null || !read.standing() || !link.linked) return null;
    const at: Bound = { ...underNow(), owners: owners.join(','), standing: read.standing, waits: deps.hubReads() };
    return { digest: digest([TASK_KIND, TASK_PROJECTION, own, at.file, owners, at.sessions, at.waits]), bound: at };
  }

  /** Whether nothing a read looks at has moved from `at`, with no await. */
  const stands = (at: Bound): boolean => !stopped && source.statNow() === at.file && link.linked && sameUnder(at, underNow()) && at.standing();

  /** The board, by a `whole()` this call starts once none of the kind's is in flight, while `at` still stands; null otherwise. */
  async function wholeUnder(at: Bound): Promise<TaskWhole | null | 'moved'> {
    while (wholeInFlight !== null) await wholeInFlight.catch(() => {});
    // the bound looked at again, with no await from here to the command's start
    if (!stands(at)) return 'moved';
    const asked = source.whole();
    wholeInFlight = asked;
    try {
      return await asked;
    } finally {
      if (wholeInFlight === asked) wholeInFlight = null;
    }
  }

  async function read(): Promise<KindRead | null> {
    const at = bound; // the engine's stamp before this read, taken before any await
    if (!(await isOn())) {
      held = null;
      return OFF_READ;
    }
    return at === null ? null : project(at);
  }

  /** The projection of exactly `at` (a capture), held as the held read; null where anything moved from it. */
  async function project(at: Bound): Promise<KindRead | null> {
    // the store's file before the board is read: a board written since the capture is read under no stamp of its own
    if (!stands(at)) return null;
    const whole = await wholeUnder(at);
    if (whole === 'moved') return null;
    if (whole === null) {
      once('whole', `endpoint: the store's ${TASK_KIND} kind could not read the board; nothing is sent until it reads`);
      return null;
    }
    const [read, wakes] = await Promise.all([ownersNow(), source.wakes().catch(() => false)]);
    const { owners } = read;
    // the synchronous step (T4): nothing awaits from here to the answer, which is a projection of the bound alone
    if (owners === null || owners.join(',') !== at.owners || !read.standing() || !stands(at) || deps.hubReads() !== at.waits) return null;
    const open: StoreRecord[] = [];
    const closed: Array<{ at: string; record: StoreRecord }> = [];
    const blocking: StoreTask[] = []; // private, open and blocking
    const ids = new Set<string>();
    const lapses = new Map<string, number>();
    const files = new Map<string, TaskReader>();
    let count = 0;
    let waiting = 0; // MS14: open, blocking and under no deferral that stands, sent and private alike
    for (const printed of whole.tasks) {
      const task = readStoreTask(printed, whole.set);
      if (task === null) {
        once('unread', `endpoint: a task of the board does not read as the store's ${TASK_KIND} kind reads one; nothing is sent until it does`);
        return null;
      }
      if (task.open && task.blocking && !task.deferred) waiting += 1;
      if (!sends(task)) {
        if (task.open) {
          count += 1;
          if (task.blocking) blocking.push(task);
        }
        continue;
      }
      if (task.more > 0) once(`more:${task.id}`, `endpoint: the store's ${TASK_KIND} record ${task.id} names ${task.files.length + task.more} files; ${task.files.length} are sent`);
      const record = taskRecord(printed, task, wakes, whole.set);
      ids.add(task.id);
      if (record.envelope.lapses !== null) lapses.set(task.id, Date.parse(record.envelope.lapses));
      // B9 (J11): `linked` only for an id a `links` record of some task named, of a kind outside the seven; a `files`
      // entry, whatever type it claims, is read by `file`, which refuses bytes of none of the seven
      for (const file of task.files) {
        if (task.linked.includes(file.sha256) && !isAttachedKind(file.type)) files.set(file.sha256, 'linked');
        else if (!files.has(file.sha256)) files.set(file.sha256, 'file');
      }
      if (task.closedAt === null) open.push(record);
      else closed.push({ at: task.closedAt, record });
    }
    const counted: StorePrivate[] = [];
    if (count > 0) {
      let notices: string[] = [];
      if (blocking.length > 0) {
        // withdrawal before the notice: a count with no ids is sent where the key cannot be had, and the key is asked
        // again at the next read
        const key = deps.noticeKey();
        if (key === null) once('key', `endpoint: the store's ${TASK_KIND} kind has no notice key; its private count is sent with no notice until it has one`);
        else {
          notices = blocking
            .sort((a, b) => taskNumber(b.id) - taskNumber(a.id))
            .slice(0, STORE_PRIVATE_NOTICES_MAX)
            .map((task) => privateNoticeId(key, task.id, task.opening));
        }
      }
      counted.push({ owners, count, notices });
    }
    held = { ids, lapses, files, under: { file: at.file, sessions: at.sessions, generation: at.generation, enrollment: at.enrollment }, standing: at.standing };
    closed.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const waits = at.waits ? waitsOf([{ owners, count: waiting }]) : undefined;
    return { form: 'whole', status: { on: true, set: whole.set, private: counted, ...(waits === undefined ? {} : { waits }) }, records: [...open, ...closed.map((entry) => entry.record)] };
  }

  /** Writes all of `bytes` at `offset`: a write may take fewer bytes than it was given. */
  async function writeAll(out: fs.promises.FileHandle, bytes: Uint8Array, offset: number): Promise<void> {
    for (let at = 0; at < bytes.length; ) {
      const { bytesWritten } = await out.write(bytes, at, bytes.length - at, offset + at);
      if (bytesWritten <= 0) throw new Error('the disk took no byte');
      at += bytesWritten;
    }
  }

  return {
    name: TASK_KIND,
    form: 'whole',

    start() {
      if (stopped || off || unseen !== null || !deps.on) return;
      // before the board's switch has answered: sminos's first restatement must be heard; found off, it detaches
      link.start();
      unturned = link.onTurn(() => tell());
      unseen = records.onSeen(() => told());
      seenSessions = sessionsPart();
      void isOn();
    },

    headMoved() {
      if (!stopped && !off) tell();
    },

    hubMoved() {
      if (!stopped && !off) tell();
    },

    enrollmentChanged() {
      enrollment += 1;
      held = null;
      bound = null;
      sweep();
    },

    stop() {
      stopped = true;
      enrollment += 1;
      detach();
      held = null;
      bound = null;
      sweep();
    },

    async stamp() {
      const call = ++stampCalls;
      bound = null;
      if (!(await isOn())) return OFF_STAMP;
      const made = await capture();
      // a call another began after (a pass of a link that ended) binds nothing: the slot is the latest pass's
      if (call !== stampCalls || made === null) return null;
      bound = made.bound;
      return made.digest;
    },

    watch(changed) {
      if (!deps.on || stopped || off) return () => {};
      let ended = false;
      let unwatch: (() => void) | null = null;
      watches.add(changed);
      // the store's directory is watched only once the board's own switch says the kind is on
      void isOn().then((on) => {
        if (!on || ended || stopped) return;
        const stop = source.watch(() => {
          if (!stopped) changed();
        });
        unwatch = () => {
          sourceWatches.delete(unwatch!);
          stop();
        };
        sourceWatches.add(unwatch);
      });
      return () => {
        ended = true;
        watches.delete(changed);
        unwatch?.();
      };
    },

    read,

    stub(record) {
      const body = record.body as { task?: unknown };
      const task = readStoreTask(body.task, null);
      return task === null ? { title: record.envelope.id, state: 'unknown' } : taskStub(task);
    },

    async open(sha256: Hex64) {
      if (!(await isOn()) || stopped || !holds(sha256)) return null;
      // B9 (J11): the read that gives its bytes, chosen once for every page
      const read = held!.files.get(sha256) === 'linked' ? source.linked.bind(source) : source.file.bind(source);
      if (!swept) sweep();
      if (answered !== null) {
        remove(answered);
        answered = null;
      }
      const attempt = ++attempts;
      let path: string | null = null;
      let complete = false;
      try {
        // its own name: an attempt of a link that ended may still be paging the same file
        path = join(deps.scratch(), `${sha256}.${attempt}`);
        const out = await fs.promises.open(path, 'wx', 0o600);
        try {
          let offset = 0;
          let size: number | null = null;
          while (size === null || offset < size) {
            const page = await read(sha256, offset, ATTACHED_PAGE_BYTES);
            if (!page.ok || (size !== null && page.bytes !== size)) return null;
            size = page.bytes;
            const bytes = Buffer.from(page.content, 'base64');
            if (bytes.length === 0 && offset < size) return null;
            await writeAll(out, bytes, offset);
            offset += bytes.length;
          }
        } finally {
          await out.close();
        }
        // the kind's last look (T8): the latest attempt, and the held read still names the file and is of this moment,
        // with no await from here
        complete = !stopped && attempt === attempts && holds(sha256);
        if (!complete) return null;
        answered = path;
        return path;
      } catch {
        return null;
      } finally {
        if (!complete && path !== null) remove(path);
      }
    },

    async admit(press): Promise<KindAdmit> {
      if (!(await isOn())) return { ok: false, refusal: 'switched-off' };
      const line = readPressLine(press);
      if (line === null) return { ok: false, refusal: 'malformed' };
      if (line.files.length > 0) return { ok: false, refusal: 'old-door', detail: 'files' }; // no `stage` and no `known` until M7 (T8)
      const set = await source.doorSet().catch(() => null);
      doorSeen = set; // a door read afresh, or not readable now, is not the one an earlier admission read
      // null: no sminos, or not readable now, which the service cannot tell apart; a machine with no sminos has no board
      if (set === null) return { ok: false, wait: 'door-unknown' };
      if (set < line.needs) return { ok: false, refusal: 'old-door', detail: `set-${line.needs}` };
      // prepared, not decided: the held read made again where the present is not what it was made under; whether it holds
      // the task is the door's step's, after the member's standing was judged
      const made = await capture();
      if (made === null) return { ok: false, wait: 'board-unread' };
      // a held read whose owners' head moved is made again too: the door's step would otherwise wait on it for ever
      if (held === null || !sameUnder(held.under, made.bound) || !held.standing()) {
        if ((await project(made.bound)) === null || held === null) return { ok: false, wait: 'board-unread' };
      }
      const { under, standing } = held;
      return { ok: true, target: { of: 'machine' }, stands: () => held !== null && doorSeen === set && present(under) && standing() };
    },

    async door(press: Press, ctx: DoorContext): Promise<DoorAnswer> {
      // the door's step, with no await until the line is handed over: the held read is of the present, and holds the task
      const line = readPressLine(press);
      if (line === null) return { is: 'refusal', refusal: 'malformed' }; // admitted presses only reach here
      const read = held;
      const set = doorSeen;
      // the member was judged in this step; a head, its certificates, the org or the read-only setting moved since the held
      // read's owners were read sends the press back to be judged again (each judgment is good for one step)
      const judged = (): boolean => read !== null && present(read.under) && read.standing() && !deps.readOnly();
      if (read === null || set === null || !judged()) return { is: 'wait', why: 'board-moved' };
      // a task the held read sent, and the reader still lists: a closed one past its lapse is gone from the reader with no
      // write of the store, and the door would still act on it
      const lapsed = (): boolean => (read.lapses.get(line.task) ?? Infinity) <= deps.now();
      if (!read.ids.has(line.task) || lapsed()) return { is: 'refusal', refusal: 'switched-off', detail: 'no-record' };
      // the same look, asked once the command is found and before it is spawned, the engine's judgment last (MAWS #1074)
      const ran = await source.hand(doorText(press.lines[0]!, ctx.recorded, set), () => judged() && !lapsed() && ctx.holds());
      if (ran.ran && ran.code === 3) pressOnce(`${press.key}:3`, `endpoint: the store's ${TASK_KIND} door refused to run for press ${press.key} (exit 3); it waits`);
      const answer = doorAnswer(ran, line.key);
      if (answer.is === 'wait' && answer.why === 'door-unread') pressOnce(`${press.key}:0`, `endpoint: the store's ${TASK_KIND} door printed no verdict of press ${press.key}'s line (exit 0); it waits`);
      // the copy shows the act within seconds, not at the store's next file event alone
      if (answer.is === 'receipt' && answer.receipt.verdict === 'applied') tell();
      return answer;
    },
  };
}

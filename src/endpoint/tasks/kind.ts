// The board's kind of the hosted store (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T1 to T8; M3):
// `task`, one record for each task of this machine's board that the machine sends, whose it is the machine's owners'.
// The board is read through the `TaskSource` mawsd gives (src/mawsd/task-store-seam.ts); privacy is read from the
// endpoint's own records of sessions (`rl10.members`), the one place this machine's word on it is held (T1).
//
// **Sent or private** (T4): a task is sent where the endpoint holds a record, not private, of the session that asked
// and of the session its outcomes go to now; any other task is private: in no record, and, while open, counted for the
// machine's owners, its notice id keyed (T5). Nothing is said while privacy cannot be read: not linked (linked.ts), the
// owners unread or none, the board unread; the copy at the hub then stands as it was.
//
// **The stamp** (T6) is made with no spine and no command: the projection's revision, the source's own stamp (the
// store's file, the local date, the wake switch), the store's file as `statNow()` words it, the machine's owners and the
// sessions' part (each session's id, project, access, lane and whether a process holds it). While a restatement is open
// it waits for it, up to `linkWaitMs`. In the step in which it answers, it captures what it digested (the store's file,
// the sessions' part, linked's generation, the owners): **the bound**.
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
// `open`, and the directory is swept at the first `open`, at a change of enrollment and at the stop.
//
// Presses wait for M4: `admit` refuses each `malformed` (`switched-off` while off), and there is no `stage`, `known` or
// `verdict`. Nothing here logs content: the kind's name, a task's id, a count.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { Hex64, StorePrivate, StoreRecord } from 'org-protocol';
import { STORE_PRIVATE_NOTICES_MAX } from 'org-protocol';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { privateNoticeId, readStoreTask, TASK_KIND, TASK_PROJECTION, taskRecord, taskStub, type StoreTask } from '@shared/task-store/records';
import { TASK_STORE_TIMING, type TaskStoreOptions, type TaskWhole } from '@shared/task-store/source';
import type { Members } from '../rl10/members';
import type { KindRead, StoreKind } from '../store/kind';
import { TaskLink } from './linked';

export type TaskKindDeps = TaskStoreOptions & {
  records: Pick<Members, 'recordOf' | 'get' | 'sessions' | 'onSeen'>;
  /** The machine's owners as the head gives them, by the endpoint's own read; null: no head. */
  machineOwners(): Promise<string[] | null>;
  /** `EndpointState.subdirectory('store-task-files')`. */
  scratch(): string;
  /** T5: made at first need, kept by the endpoint's state under its enrollment; null: no state directory is open, or it could not be kept. */
  noticeKey(): Uint8Array | null;
  now(): number;
  log(line: string): void;
};

/** What a read, or `open`, was made under: the synchronous inputs a stamp digests. */
type TaskUnder = { file: string | null; sessions: string; generation: number };
/** The held read: the ids it sent (the door's step reads them, M4), the files those records name, and what it was made under. */
type TaskHeld = { ids: ReadonlySet<string>; files: ReadonlySet<string>; under: TaskUnder };

export type TaskKind = StoreKind & {
  /** Listens to the endpoint's records, before sminos can connect. */
  start(): void;
  /** The org's head or its certificates moved: the machine's owners may have. */
  headMoved(): void;
  /** The enrollment changed: what was held of the one before is dropped. */
  enrollmentChanged(): void;
  stop(): void;
};

/** What the latest stamp answer digested (the bound), and the owners among it. */
type Bound = TaskUnder & { owners: string };

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null, private: [] }, records: [] };
/** The stamp of a kind that is off: a constant, so the engine reads once and sends the empty list that says so. */
const OFF_STAMP = `${TASK_KIND}:off`;
/** sminos's words for a session no process holds (T6); any other state reads as held. */
const UNHELD: ReadonlySet<string> = new Set(['stopped', 'gone', 'vacant', 'retired']);

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const taskNumber = (id: string): number => Number(id.slice(1));
const sameUnder = (a: TaskUnder, b: TaskUnder): boolean => a.file === b.file && a.sessions === b.sessions && a.generation === b.generation;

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

  const once = (key: string, line: string) => {
    if (logged.has(key)) return;
    logged.add(key);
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
  const underNow = (): TaskUnder => ({ file: source.statNow(), sessions: sessionsPart(), generation: link.generation });
  /** Whether the held read names `sha256` and is of the present moment (linked, the store's file, the sessions). */
  const holds = (sha256: string): boolean => held !== null && held.files.has(sha256) && link.linked && sameUnder(held.under, underNow());

  /** T4: sent where the endpoint holds a record, not private, of the asking session and of the outcomes' session now. */
  const sends = (task: StoreTask): boolean =>
    [task.asker, task.target].every((session) => {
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

  /** The machine's owners, sorted; null where they cannot be read or are none (T4). */
  const ownersNow = async (): Promise<string[] | null> => {
    const owners = await deps.machineOwners().catch(() => null);
    return owners === null || owners.length === 0 ? null : [...owners].sort();
  };

  /** What a stamp digests, captured in the step in which it is made; null where nothing can be said now. Binds nothing. */
  async function capture(): Promise<{ digest: string; bound: Bound } | null> {
    if (!(await link.settled(timing.linkWaitMs))) return null;
    const [own, owners] = await Promise.all([source.stamp(), ownersNow()]);
    if (stopped || own === null || owners === null || !link.linked) return null;
    const at: Bound = { ...underNow(), owners: owners.join(',') };
    return { digest: digest([TASK_KIND, TASK_PROJECTION, own, at.file, owners, at.sessions]), bound: at };
  }

  /** Whether nothing a read looks at has moved from `at`, with no await. */
  const stands = (at: Bound): boolean => !stopped && source.statNow() === at.file && link.linked && sameUnder(at, underNow());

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
    const [owners, wakes] = await Promise.all([ownersNow(), source.wakes().catch(() => false)]);
    // the synchronous step (T4): nothing awaits from here to the answer, which is a projection of the bound alone
    if (owners === null || owners.join(',') !== at.owners || !stands(at)) return null;
    const open: StoreRecord[] = [];
    const closed: Array<{ at: string; record: StoreRecord }> = [];
    const blocking: StoreTask[] = []; // private, open and blocking
    const ids = new Set<string>();
    const files = new Set<string>();
    let count = 0;
    for (const printed of whole.tasks) {
      const task = readStoreTask(printed, whole.set);
      if (task === null) {
        once('unread', `endpoint: a task of the board does not read as the store's ${TASK_KIND} kind reads one; nothing is sent until it does`);
        return null;
      }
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
      for (const file of task.files) files.add(file.sha256);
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
    held = { ids, files, under: { file: at.file, sessions: at.sessions, generation: at.generation } };
    closed.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { form: 'whole', status: { on: true, set: whole.set, private: counted }, records: [...open, ...closed.map((entry) => entry.record)] };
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

    enrollmentChanged() {
      held = null;
      bound = null;
      sweep();
    },

    stop() {
      stopped = true;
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
            const page = await source.file(sha256, offset, ATTACHED_PAGE_BYTES);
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

    async admit() {
      return (await isOn()) ? { ok: false, refusal: 'malformed' } : { ok: false, refusal: 'switched-off' };
    },

    async door() {
      return { is: 'refusal', refusal: 'malformed' };
    },
  };
}

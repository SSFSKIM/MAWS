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
// **A read** awaits everything first (the link, the board, the owners, the wake switch), then judges every task in one
// synchronous step against the records as they are in that step. (The ids it sent, held with what they were read under
// for the door's step, arrive with that step, M4: T7.)
//
// **The stamp** (T6) is made with no spine and no command: the projection's revision, the source's own stamp (the
// store's file, the local date, the wake switch), the machine's owners and the sessions' part (each session's id,
// project, access, lane and whether a process holds it). The watch is the source's, the records' tellings that move the
// sessions' part or turn linked, and a change of the head.
//
// **open** (T8) copies one file through the source into the kind's scratch directory, the copy before it removed, and
// answers its path only where nothing it looks at moved while it copied.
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
import { TASK_STORE_TIMING, type TaskStoreOptions } from '@shared/task-store/source';
import type { Members } from '../rl10/members';
import type { KindRead, StoreKind } from '../store/kind';
import { TaskLink } from './linked';

export type TaskKindDeps = TaskStoreOptions & {
  records: Pick<Members, 'recordOf' | 'get' | 'sessions' | 'onSeen'>;
  /** The machine's owners as the head gives them, by the endpoint's own read; null: no head. */
  machineOwners(): Promise<string[] | null>;
  /** `EndpointState.subdirectory('store-task-files')`. */
  scratch(): string;
  /** T5: made at first need, kept by the endpoint's state under its enrollment; null: no state directory is open. */
  noticeKey(): Uint8Array | null;
  now(): number;
  log(line: string): void;
};

export type TaskKind = StoreKind & {
  /** Listens to the endpoint's records, before sminos can connect. */
  start(): void;
  /** The org's head or its certificates moved: the machine's owners may have. */
  headMoved(): void;
  /** The enrollment changed: what was held of the one before is dropped. */
  enrollmentChanged(): void;
  stop(): void;
};

/** What `open` began under, which it looks at again with no await before it answers (T8, as the door's step does: T7). */
type Under = { file: string | null; sessions: string; generation: number };

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null, private: [] }, records: [] };
/** The stamp of a kind that is off: a constant, so the engine reads once and sends the empty list that says so. */
const OFF_STAMP = `${TASK_KIND}:off`;
/** sminos's words for a session no process holds (T6); any other state reads as held. */
const UNHELD: ReadonlySet<string> = new Set(['stopped', 'gone', 'vacant', 'retired']);

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const taskNumber = (id: string): number => Number(id.slice(1));
const sameUnder = (a: Under, b: Under): boolean => a.file === b.file && a.sessions === b.sessions && a.generation === b.generation;

export function taskKind(deps: TaskKindDeps): TaskKind {
  const { source, records } = deps;
  const timing = { ...TASK_STORE_TIMING, ...deps.timing };
  const link = new TaskLink((listener) => records.onSeen(listener));
  const watches = new Set<() => void>();
  const logged = new Set<string>();
  let stopped = false;
  let unseen: (() => void) | null = null;
  let unturned: (() => void) | null = null;
  /** The sessions' part as last seen at a telling: a telling that leaves it is no change. */
  let seenSessions: string | null = null;
  /** The board's own switch, asked once and only of a kind that is on. */
  let boardOn: Promise<boolean> | null = null;
  /** The copy `open` answered last, removed at a change of enrollment and the stop; the next `open` empties the directory. */
  let copy: string | null = null;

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
  /** Whether this kind is on: its switch (T2), and the board's own, asked once. */
  const isOn = async (): Promise<boolean> => deps.on && (await (boardOn ??= source.on().catch(() => false)));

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
  const underNow = (): Under => ({ file: source.statNow(), sessions: sessionsPart(), generation: link.generation });

  /** T4: sent where the endpoint holds a record, not private, of the asking session and of the outcomes' session now. */
  const sends = (task: StoreTask): boolean =>
    [task.asker, task.target].every((session) => {
      const record = records.recordOf(session);
      return record !== null && record.access !== 'private';
    });

  const removeCopy = () => {
    if (copy === null) return;
    try {
      fs.rmSync(copy, { force: true });
    } catch {
      // the next open empties the directory
    }
    copy = null;
  };
  /** The scratch directory emptied: the copy before, and any a daemon before this one left. */
  const sweep = (dir: string) => {
    copy = null;
    for (const name of fs.readdirSync(dir)) fs.rmSync(join(dir, name), { force: true, recursive: true });
  };

  const told = () => {
    if (stopped) return;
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

  async function read(): Promise<KindRead | null> {
    if (!(await isOn())) return OFF_READ;
    if (!(await link.settled(timing.linkWaitMs))) return null;
    const generation = link.generation;
    // nothing loads the spine where nothing could be said of it: no sminos home, or no owner to count for
    const [own, before] = await Promise.all([source.stamp(), ownersNow()]);
    if (own === null || before === null) return null;
    const whole = await source.whole();
    if (whole === null) {
      once('whole', `endpoint: the store's ${TASK_KIND} kind could not read the board; nothing is sent until it reads`);
      return null;
    }
    const [owners, wakes] = await Promise.all([ownersNow(), source.wakes().catch(() => false)]);
    // the synchronous step (T4): nothing awaits from here to the answer
    if (stopped || owners === null || !link.linked || link.generation !== generation) return null;
    const open: StoreRecord[] = [];
    const closed: Array<{ at: string; record: StoreRecord }> = [];
    const blocking: StoreTask[] = []; // private, open and blocking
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
      const record = taskRecord(printed, task, wakes);
      if (task.closedAt === null) open.push(record);
      else closed.push({ at: task.closedAt, record });
    }
    const counted: StorePrivate[] = [];
    if (count > 0) {
      let notices: string[] = [];
      if (blocking.length > 0) {
        const key = deps.noticeKey();
        if (key === null) {
          once('key', `endpoint: the store's ${TASK_KIND} kind has no notice key; nothing is sent until it has one`);
          return null;
        }
        notices = blocking
          .sort((a, b) => taskNumber(b.id) - taskNumber(a.id))
          .slice(0, STORE_PRIVATE_NOTICES_MAX)
          .map((task) => privateNoticeId(key, task.id, task.opening));
      }
      counted.push({ owners, count, notices });
    }
    closed.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { form: 'whole', status: { on: true, set: whole.set, private: counted }, records: [...open, ...closed.map((entry) => entry.record)] };
  }

  return {
    name: TASK_KIND,
    form: 'whole',

    start() {
      if (stopped || unseen !== null || !deps.on) return;
      link.start();
      unturned = link.onTurn(() => tell());
      unseen = records.onSeen(() => told());
      seenSessions = sessionsPart();
    },

    headMoved() {
      if (!stopped) tell();
    },

    enrollmentChanged() {
      removeCopy();
    },

    stop() {
      stopped = true;
      unseen?.();
      unturned?.();
      unseen = unturned = null;
      link.stop();
      watches.clear();
      removeCopy();
    },

    async stamp() {
      if (!(await isOn())) return OFF_STAMP;
      if (!link.linked) return null;
      const [own, owners] = await Promise.all([source.stamp(), ownersNow()]);
      if (stopped || own === null || owners === null || !link.linked) return null;
      return digest([TASK_KIND, TASK_PROJECTION, own, owners, sessionsPart()]);
    },

    watch(changed) {
      if (!deps.on || stopped) return () => {};
      watches.add(changed);
      const unwatch = source.watch(() => {
        if (!stopped) changed();
      });
      return () => {
        watches.delete(changed);
        unwatch();
      };
    },

    read,

    stub(record) {
      const body = record.body as { task?: unknown };
      const task = readStoreTask(body.task, null);
      return task === null ? { title: record.envelope.id, state: 'unknown' } : taskStub(task);
    },

    async open(sha256: Hex64) {
      if (!(await isOn()) || !link.linked) return null;
      const under = underNow();
      let path: string | null = null;
      let complete = false;
      try {
        const dir = deps.scratch();
        sweep(dir);
        path = join(dir, sha256);
        copy = path;
        const out = await fs.promises.open(path, 'w', 0o600);
        try {
          let offset = 0;
          let size: number | null = null;
          while (size === null || offset < size) {
            const page = await source.file(sha256, offset, ATTACHED_PAGE_BYTES);
            if (!page.ok || (size !== null && page.bytes !== size)) return null;
            size = page.bytes;
            const bytes = Buffer.from(page.content, 'base64');
            if (bytes.length === 0 && offset < size) return null;
            await out.write(bytes, 0, bytes.length, offset);
            offset += bytes.length;
          }
        } finally {
          await out.close();
        }
        // the kind's last look (T8): the same three the door's step looks at, with no await from here to the answer
        complete = !stopped && copy === path && link.linked && sameUnder(under, underNow());
        return complete ? path : null;
      } catch {
        return null;
      } finally {
        if (!complete && path !== null && copy === path) removeCopy();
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

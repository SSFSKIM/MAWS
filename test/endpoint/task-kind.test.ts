// The board's kind of the hosted store, by itself (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3 to T6
// and T8's "Up"; M3): its word for linked, its stamp and the bound a stamp sets, its read and the read it holds, and its
// `open`, over the scripted source (task-source.ts) and the endpoint's records as Fleet View's suites script them
// (fleet-support.ts), with no engine and no hub. What reaches the hub through the engine is task-sync.test.ts'. The
// notice key's file is the endpoint state's. The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-
// linked-files.md §51, J11): `open` of a linked copy reads it by the read the held read chose for it.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isStoreKey, isStoreList } from 'org-protocol';
import { SET_LINKS } from '@shared/task-board/model';
import { privateNoticeId, readStoreTask, taskNoticeId, type TaskBody } from '@shared/task-store/records';
import { EndpointState } from '../../src/endpoint/state/store';
import type { KindRead } from '../../src/endpoint/store/kind';
import { prepare } from '../../src/endpoint/store/list';
import { TaskLink } from '../../src/endpoint/tasks/linked';
import { taskKind, type TaskKindDeps } from '../../src/endpoint/tasks/kind';
import { ENROLLED, enrolledState, scratch, until } from './store-rig';
import { FakeRecords, member, OTHER, OWNER, sid } from './fleet-support';
import { FakeTaskSource, fileIdOf, gate, named, printed } from './task-source';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const KEY = new Uint8Array(32).fill(7);
const PAGE = 1024 * 1024; // ATTACHED_PAGE_BYTES

type WorldOptions = { on?: boolean; boardOff?: boolean; owners?: string[] | null; key?: Uint8Array | null; linkWaitMs?: number; waits?: boolean };
type Whole = Extract<KindRead, { form: 'whole' }>;

/** A kind over a scripted source and the endpoint's records, linked, two sessions held: sid(1) listed, sid(2) private. */
function world(options: WorldOptions = {}) {
  const source = new FakeTaskSource();
  source.boardOn = options.boardOff !== true;
  const fake = new FakeRecords();
  /** The kind's subscriptions to the records that are live. */
  const live = { seen: 0 };
  const records: TaskKindDeps['records'] = {
    sessions: () => fake.sessions(),
    get: (session) => fake.get(session),
    recordOf: (session) => fake.recordOf(session),
    onSeen: (listener) => {
      live.seen += 1;
      const off = fake.onSeen(listener);
      return () => {
        live.seen -= 1;
        off();
      };
    },
  };
  const dir = scratch(cleanups, 'maws-task-kind-');
  const lines: string[] = [];
  /** `before`: called as each lookup starts; `gate`: where set, the next lookup awaits it (and clears it). */
  /** `head`: the head the owners are read under; a read stands while it is the one it was read under. */
  const owners = { value: options.owners === undefined ? [OWNER] : options.owners, before: null as (() => void) | null, gate: null as Promise<void> | null, head: 0 };
  const key = { value: options.key === undefined ? KEY : options.key, asked: 0 };
  /** H5 (MS14): whether the hub on the present link reads `waits`; a test that moves it calls `kind.hubMoved()`. */
  const hub = { waits: options.waits ?? false };
  const deps: TaskKindDeps = {
    source,
    on: options.on ?? true,
    timing: { linkWaitMs: options.linkWaitMs ?? 50 },
    records,
    machineOwners: () => {
      owners.before?.();
      const held = owners.gate;
      owners.gate = null;
      const head = owners.head;
      const read = async () => {
        if (held !== null) await held;
        return owners.value ?? [];
      };
      return { owners: read(), stands: () => owners.head === head };
    },
    readOnly: () => false,
    scratch: () => dir,
    noticeKey: () => {
      key.asked += 1;
      return key.value;
    },
    now: () => Date.now(),
    log: (line) => void lines.push(line),
    hubReads: () => hub.waits,
  };
  const kind = taskKind(deps);
  cleanups.push(() => kind.stop());
  kind.start();
  fake.put(member(1, { state: 'idle' }));
  fake.put(member(2, { state: 'idle', access: 'private' }));
  fake.link();
  return { source, records: fake, live, kind, dir, lines, owners, key, hub };
}
type World = ReturnType<typeof world>;

/** A stamp, as the engine asks one, and the read it binds. */
const readNow = async (kind: World['kind']): Promise<KindRead | null> => {
  await kind.stamp();
  return kind.read();
};
const read = async (kind: World['kind']): Promise<Whole> => {
  const answer = await readNow(kind);
  expect(answer).not.toBeNull();
  return answer as Whole;
};
const ids = (answer: Whole) => answer.records.map((record) => record.envelope.id);
const opening = (task: Record<string, unknown>) => readStoreTask(task, 7)!.opening;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('TaskLink (T4)', () => {
  it('is linked from a restatement’s done to the link’s end or the next opening, and its generation rises at each turn', () => {
    const records = new FakeRecords();
    const link = new TaskLink((listener) => records.onSeen(listener));
    const turns: boolean[] = [];
    link.onTurn(() => turns.push(link.linked));
    link.start();
    expect(link.linked).toBe(false);
    records.tell('frame');
    records.tell('opened');
    expect(link.linked).toBe(false);
    records.tell('done');
    expect([link.linked, link.generation]).toEqual([true, 1]);
    records.tell('frame');
    records.tell('opened');
    expect([link.linked, link.generation]).toEqual([false, 2]);
    records.tell('done');
    records.tell('ended');
    expect([link.linked, link.generation]).toEqual([false, 4]);
    expect(turns).toEqual([true, false, true, false]);
    link.stop();
    records.link();
    expect(link.linked).toBe(false);
  });

  it('waits for a restatement that is open, up to its bound, and not for a link that is down', async () => {
    const records = new FakeRecords();
    const link = new TaskLink((listener) => records.onSeen(listener));
    link.start();
    const started = Date.now();
    expect(await link.settled(5_000)).toBe(false); // no link: no wait
    records.tell('opened');
    const waiting = link.settled(5_000);
    records.tell('done');
    expect(await waiting).toBe(true);
    records.tell('opened');
    expect(await link.settled(30)).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
    link.stop();
  });
});

describe('the stamp (T6)', () => {
  it('is null while not linked, while the owners cannot be read or are none, and while there is no sminos home', async () => {
    const w = world();
    expect(await w.kind.stamp()).not.toBeNull();
    w.records.tell('ended');
    expect(await w.kind.stamp()).toBeNull();
    w.records.link();
    w.owners.value = null;
    expect(await w.kind.stamp()).toBeNull();
    w.owners.value = [];
    expect(await w.kind.stamp()).toBeNull();
    w.owners.value = [OWNER];
    w.source.home = false;
    expect(await w.kind.stamp()).toBeNull();
    expect(w.source.spineCalls).toBe(0);
  });

  it('waits for a restatement that is open, up to its bound, and answers once it is done', async () => {
    const w = world({ linkWaitMs: 30 });
    w.records.tell('opened');
    expect(await w.kind.stamp()).toBeNull();
    const stamping = w.kind.stamp();
    w.records.tell('done');
    expect(await stamping).not.toBeNull();
  });

  it('moves when a session starts, stops, leaves, arrives, changes its access or project, and not between work and waiting', async () => {
    const w = world();
    const first = await w.kind.stamp();
    for (const state of ['working', 'waiting', 'idle', 'working']) {
      w.records.put(member(1, { state }));
      expect(await w.kind.stamp()).toBe(first);
    }
    const seen = new Set([first]);
    const moved = async () => {
      const now = await w.kind.stamp();
      expect(seen.has(now)).toBe(false);
      seen.add(now);
    };
    w.records.put(member(1, { state: 'stopped' }));
    await moved();
    w.records.put(member(1, { state: 'stopped', project: 'other' }));
    await moved();
    w.records.put(member(1, { state: 'stopped', project: 'other', access: 'private' }));
    await moved();
    w.records.put(member(3, { lane: 'B' }));
    await moved();
    w.records.drop(sid(3));
    expect(await w.kind.stamp()).toBe([...seen][seen.size - 2]);
    expect(w.source.spineCalls).toBe(0);
  });

  it('moves with the store’s file, the date, the wake switch and the machine’s owners', async () => {
    const w = world();
    const seen = new Set([await w.kind.stamp()]);
    const moved = async () => {
      const now = await w.kind.stamp();
      expect(seen.has(now)).toBe(false);
      seen.add(now);
    };
    w.source.replace();
    await moved();
    w.source.today = '2026-12-06';
    await moved();
    w.source.wakesOn = false;
    await moved();
    w.owners.value = [OWNER, OTHER].sort();
    await moved();
    expect(w.source.spineCalls).toBe(0);
  });

  it('is a constant for a kind that is off, which asks its source for nothing and listens to nothing', async () => {
    const w = world({ on: false });
    const off = await w.kind.stamp();
    expect(off).not.toBeNull();
    w.records.tell('ended');
    w.source.replace();
    expect(await w.kind.stamp()).toBe(off);
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null, private: [] }, records: [] });
    expect(await w.kind.admit({} as never)).toEqual({ ok: false, refusal: 'switched-off' });
    expect(await w.kind.open('a'.repeat(64) as never)).toBeNull();
    const stop = w.kind.watch(() => {});
    stop();
    expect(Object.values(w.source.calls).every((n) => n === 0)).toBe(true);
    expect([w.source.watching, w.live.seen]).toEqual([0, 0]);
  });

  it('says off, as a kind that is off, where the board’s own switch is off, and then watches nothing', async () => {
    // a kind on a board whose switch is off, started and watched as the endpoint starts and watches one
    const w = world({ boardOff: true });
    let told = 0;
    w.kind.watch(() => (told += 1));
    w.source.tasks = [printed(1, { asker: sid(1) })];
    const constant = await w.kind.stamp();
    w.source.replace();
    expect(await w.kind.stamp()).toBe(constant);
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null, private: [] }, records: [] });
    expect(await w.kind.admit({} as never)).toEqual({ ok: false, refusal: 'switched-off' });
    await settle();
    expect([w.source.watching, w.live.seen]).toEqual([0, 0]);
    w.records.put(member(1, { state: 'stopped' }));
    w.kind.headMoved();
    w.source.changed();
    expect(told).toBe(0);
    expect(w.source.spineCalls).toBe(0);
  });
});

describe('the watch (T6)', () => {
  it('is told by the store’s directory, by a session that moves the stamp, by the link’s turn and by a change of the head, and not by work and waiting', async () => {
    const w = world();
    let told = 0;
    const stop = w.kind.watch(() => (told += 1));
    await settle(); // the store's directory is watched once the board's switch has answered
    w.source.changed();
    expect(told).toBe(1);
    w.records.put(member(1, { state: 'working' }));
    w.records.put(member(1, { state: 'waiting' }));
    expect(told).toBe(1);
    w.records.put(member(1, { state: 'stopped' }));
    expect(told).toBe(2);
    w.records.tell('ended');
    expect(told).toBe(3);
    w.kind.headMoved();
    expect(told).toBe(4);
    stop();
    w.source.changed();
    w.kind.headMoved();
    expect(told).toBe(4);
    expect(w.source.watching).toBe(0);
  });
});

describe('a read (T3, T4)', () => {
  it('sends a listed session’s tasks as the reader printed them, open in the reader’s order and then closed from the newest closing back', async () => {
    const w = world();
    w.source.tasks = [
      printed(4, { asker: sid(1), state: 'done', closedAt: '2026-12-01T10:00:00.000Z' }),
      printed(2, { asker: sid(1), class: 'needed' }),
      printed(5, { asker: sid(1), state: 'declined', closedAt: '2026-12-03T10:00:00.000Z' }),
      printed(1, { asker: sid(1) }),
    ];
    w.source.wakesOn = false;
    const answer = await read(w.kind);
    expect(ids(answer)).toEqual(['t2', 't1', 't5', 't4']);
    expect(answer.status).toEqual({ on: true, set: 7, private: [] });
    const t1 = answer.records.find((record) => record.envelope.id === 't1')!;
    expect(t1.body).toEqual({ v: 1, task: w.source.tasks[3], wakesMaws: false } satisfies TaskBody);
    expect(t1.envelope).toEqual({ v: 1, kind: 'task', id: 't1', whose: { of: 'machine' }, lapses: null, bytes: [], notice: { id: taskNoticeId('t1', 1), line: 'Task number 1' } });
    expect(answer.records.find((record) => record.envelope.id === 't4')!.envelope.lapses).toBe('2026-12-31T10:00:00.000Z');
    expect('error' in prepare(w.kind, answer)).toBe(false);
  });

  it('keeps a task whose asking or outcomes’ session is private, or not held, out of every record, and counts the open ones for the machine’s owners', async () => {
    const w = world({ owners: [OTHER, OWNER].sort() });
    w.records.put(member(3, { state: 'stopped' })); // a listed successor
    w.source.tasks = [
      printed(1, { asker: sid(1) }), // sent
      printed(2, { asker: sid(2) }), // asked by a private session
      printed(3, { asker: sid(9) }), // asked by a session the endpoint holds no record of
      printed(4, { asker: sid(1), target: sid(2) }), // asked by a listed one, its outcomes going to a private one now
      printed(5, { asker: sid(2), target: sid(3), class: 'needed' }), // asked by a private one, its outcomes going to a listed successor
      printed(6, { asker: sid(2), deferred: { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3 } }), // private, deferred
      printed(7, { asker: sid(2), state: 'done' }), // private and closed: in no count
    ];
    const answer = await read(w.kind);
    expect(ids(answer)).toEqual(['t1']);
    const notices = [6, 4, 3, 2].map((n) => privateNoticeId(KEY, `t${n}`, 1));
    expect(answer.status.private).toEqual([{ owners: [OTHER, OWNER].sort(), count: 5, notices }]);
    for (const id of notices) expect(isStoreKey(id)).toBe(true);
    for (const n of [2, 3, 4, 6]) expect(notices).not.toContain(taskNoticeId(`t${n}`, 1)); // a count's ids are not its records' would-be ids
    const list = prepare(w.kind, answer);
    expect('error' in list ? null : isStoreList({ v: 1, link: 1, list: 1, ...list.body })).toBe(true);
  });

  describe('every author (T4)', () => {
    /** A comment as a reader prints one: by `by` (a session's, or "human"), with `files`. */
    const comment = (n: number, by: string | 'human', files: ReturnType<FakeTaskSource['hold']>[] = []) => ({
      n,
      seq: 10 + n,
      by: by === 'human' ? 'human' : { agent: null, alias: null, session: by },
      at: '2026-12-01T10:00:00.000Z',
      text: `comment ${n}`,
      outcome: null,
      files,
    });

    it('keeps a task a private or unrecorded session commented on, with a file, out of every record, its file unopened, and counts it', async () => {
      const w = world();
      const secret = w.source.hold(named('secret.png', 'a private session’s picture'));
      const unheld = w.source.hold(named('unheld.png', 'an unrecorded session’s picture'));
      w.source.tasks = [printed(1, { asker: sid(1), comments: [comment(1, sid(2), [secret])] }), printed(2, { asker: sid(1), comments: [comment(1, sid(9), [unheld])] }), printed(3, { asker: sid(1) })];
      const answer = await read(w.kind);
      expect(ids(answer)).toEqual(['t3']);
      expect(answer.status.private).toEqual([{ owners: [OWNER], count: 2, notices: [privateNoticeId(KEY, 't2', 1), privateNoticeId(KEY, 't1', 1)] }]);
      expect(JSON.stringify(answer)).not.toContain('comment 1');
      for (const file of [secret, unheld]) expect(await w.kind.open(file.id as never)).toBeNull();
      expect(w.source.calls.file).toBe(0);
    });

    it('takes a task from the next read when a session that commented on it turns private, the stamp moving', async () => {
      const w = world();
      w.records.put(member(3));
      w.source.tasks = [printed(1, { asker: sid(1), comments: [comment(1, sid(3))] })];
      const before = await w.kind.stamp();
      expect(ids((await w.kind.read()) as Whole)).toEqual(['t1']);
      w.records.put(member(3, { access: 'private' }));
      expect(await w.kind.stamp()).not.toBe(before);
      const after = (await w.kind.read()) as Whole;
      expect(ids(after)).toEqual([]);
      expect(after.status.private[0]!.count).toBe(1);
    });

    it('sends a task the human commented on, with a file', async () => {
      const w = world();
      const shot = w.source.hold(named('shot.png', 'the human’s picture'));
      w.source.tasks = [printed(1, { asker: sid(1), comments: [comment(1, 'human', [shot])] })];
      expect(ids(await read(w.kind))).toEqual(['t1']);
      expect(await w.kind.open(shot.id as never)).not.toBeNull();
    });

    it('withholds a version-9 task another session closed where that closer is private, and sends it where the closer is recorded and not private', async () => {
      const w = world();
      w.source.set = 9;
      w.records.put(member(3));
      const closedBy = (session: string): Record<string, unknown> => {
        const task = printed(1, { asker: sid(1), state: 'done' });
        const by = { thread: null, session, alias: null, project: null };
        return {
          ...task,
          closed: { how: 'done', seq: 20, at: '2026-12-01T10:00:00.000Z', text: 'ran the migration', by },
          closings: [],
          outcomes: [{ key: 't1.1', seq: 20, at: '2026-12-01T10:00:00.000Z', kind: 'done', text: 'ran the migration', wake: true, form: 5, revision: 1, shown: null, send: null, endedLine: null, files: [], by }],
        };
      };
      w.source.tasks = [closedBy(sid(2))];
      expect(ids(await read(w.kind))).toEqual([]);
      w.source.tasks = [closedBy(sid(3))];
      w.source.replace();
      expect(ids(await read(w.kind))).toEqual(['t1']);
    });
  });

  it('carries at most 32 keyed notices, of the highest task numbers, and counts every private open task', async () => {
    const w = world();
    w.source.tasks = Array.from({ length: 40 }, (_, i) => printed(i + 1, { asker: sid(2) }));
    const answer = await read(w.kind);
    expect(answer.status.private[0]!.count).toBe(40);
    expect(answer.status.private[0]!.notices).toEqual(Array.from({ length: 32 }, (_, i) => privateNoticeId(KEY, `t${40 - i}`, 1)));
  });

  it('asks for the notice key only where a private task is open and blocking; without one it sends the count with no ids, and asks again at the next read', async () => {
    const w = world({ key: null });
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2), class: 'needed' })];
    expect((await read(w.kind)).status.private).toEqual([{ owners: [OWNER], count: 1, notices: [] }]);
    expect(w.key.asked).toBe(0);
    w.source.tasks.push(printed(3, { asker: sid(2) }));
    const without = await read(w.kind);
    expect(ids(without)).toEqual(['t1']);
    expect(without.status.private).toEqual([{ owners: [OWNER], count: 2, notices: [] }]);
    await read(w.kind);
    expect(w.key.asked).toBe(2);
    expect(w.lines.filter((line) => line.includes('notice key'))).toHaveLength(1);
    w.key.value = KEY;
    expect((await read(w.kind)).status.private[0]!.notices).toEqual([privateNoticeId(KEY, 't3', 1)]);
    expect(w.lines.join('\n')).not.toContain('Task number');
  });

  it('gives a blocking task the same notice whether a deferral stands or ended, and a new one after its asker reopened it', async () => {
    const w = world();
    const done = { kind: 'done', seq: 2, at: '2026-12-01T10:00:00.000Z', files: [] };
    w.source.tasks = [printed(1, { asker: sid(1), deferred: { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3 } })];
    const deferred = (await read(w.kind)).records[0]!.envelope.notice;
    w.source.tasks = [printed(1, { asker: sid(1) })];
    expect((await read(w.kind)).records[0]!.envelope.notice).toEqual(deferred);
    w.source.tasks = [printed(1, { asker: sid(1), outcomes: [done] })]; // done by an agent, and reopened by its asker
    expect(opening(w.source.tasks[0]!)).toBe(2);
    expect((await read(w.kind)).records[0]!.envelope.notice!.id).not.toBe(deferred!.id);
  });

  it('answers null, having loaded no spine, where no stamp bound it or the last stamp was null', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    expect(await w.kind.read()).toBeNull(); // no stamp yet
    w.source.home = false;
    expect(await readNow(w.kind)).toBeNull();
    w.source.home = true;
    w.owners.value = [];
    expect(await readNow(w.kind)).toBeNull();
    w.owners.value = [OWNER];
    w.records.tell('ended');
    expect(await readNow(w.kind)).toBeNull();
    expect(w.source.spineCalls).toBe(0);
    w.records.link();
    expect(ids(await read(w.kind))).toEqual(['t1']);
  });

  it('answers null where the board could not be read and where a task does not read', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    w.source.failing.add('whole');
    expect(await readNow(w.kind)).toBeNull();
    w.source.failing.delete('whole');
    w.source.tasks.push({ id: 't2', title: 'no asker' });
    expect(await readNow(w.kind)).toBeNull();
    w.source.tasks.pop();
    expect(ids(await read(w.kind))).toEqual(['t1']);
  });

  it('logs once a task that names more than 64 files, and names a task’s files only from a reader of the set’s version 7 or later', async () => {
    const w = world();
    const files = Array.from({ length: 70 }, (_, i) => named(`shot-${i}.png`, `bytes of ${i}`).named);
    w.source.tasks = [printed(1, { asker: sid(1), files: files.slice(0, 20), comments: [{ seq: 2, at: '2026-12-01T10:00:00.000Z', by: { agent: null, alias: null, session: sid(1) }, text: 'more', files: files.slice(20) }] })];
    const answer = await read(w.kind);
    expect(answer.records[0]!.envelope.bytes).toHaveLength(64);
    await read(w.kind);
    expect(w.lines.filter((line) => line.includes('t1'))).toHaveLength(1);
    expect(w.lines.join('\n')).not.toContain('shot-');
    w.source.set = 6;
    expect((await read(w.kind)).records[0]!.envelope.bytes).toEqual([]);
  });
});

// The branch review's P2: the owners a projection counts for are read under the head that stands at its answer
describe('owners read under a head that moved', () => {
  it('binds no stamp whose owners were read under a head that moved while they were read', async () => {
    const w = world();
    const held = gate();
    w.owners.gate = held.promise;
    const stamping = w.kind.stamp();
    await settle();
    w.owners.head += 1;
    held.open();
    expect(await stamping).toBeNull();
    expect(await w.kind.read()).toBeNull();
  });

  it('answers null for a read whose stamp’s owners, or its own, were read under a head that moved before its projection', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    await w.kind.stamp();
    w.owners.head += 1; // the same owners, under a new head
    expect(await w.kind.read()).toBeNull();
    await w.kind.stamp();
    const held = gate();
    w.owners.before = () => {
      w.owners.before = null;
      w.owners.gate = held.promise;
    };
    const reading = w.kind.read();
    await until(() => w.owners.gate === null && w.owners.before === null, 'the read’s owners asked');
    w.owners.head += 1;
    held.open();
    expect(await reading).toBeNull();
    expect(await readNow(w.kind)).not.toBeNull(); // a fresh stamp under the new head binds again
  });
});

// The M3 review's Critical 1: a read answers a projection only of exactly what the stamp before it digested
describe('a read bound to its stamp', () => {
  it.each([
    ['a session that turns private', (w: World) => w.records.put(member(1, { state: 'idle', access: 'private' }))],
    ['a private session that turns listed', (w: World) => w.records.put(member(2, { state: 'idle' }))],
    ['a store’s file replaced', (w: World) => w.source.replace()],
    ['sminos restating its sessions', (w: World) => (w.records.tell('opened'), w.records.tell('done'))],
  ])('answers null, having loaded no spine, for %s between the stamp and the read', async (_, move) => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) })];
    await w.kind.stamp();
    move(w);
    expect(await w.kind.read()).toBeNull();
    expect(w.source.spineCalls).toBe(0);
    expect(await readNow(w.kind)).not.toBeNull(); // a fresh stamp binds the read again
  });

  it.each([
    ['a session that turns private', (w: World) => w.records.put(member(1, { state: 'idle', access: 'private' }))],
    ['a private session that turns listed', (w: World) => w.records.put(member(2, { state: 'idle' }))],
    ['a store’s file replaced', (w: World) => w.source.replace()],
    ['sminos restating its sessions', (w: World) => (w.records.tell('opened'), w.records.tell('done'))],
    ['the machine’s owners moving', (w: World) => (w.owners.value = [OWNER, OTHER].sort())],
  ])('answers null for %s while the board is read', async (_, move) => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) })];
    await w.kind.stamp();
    w.source.onWhole = () => move(w);
    expect(await w.kind.read()).toBeNull();
  });

  // The M3 re-review's Important: the slot a read is bound by is the latest-begun stamp's, taken at the read's entry
  it('lets a stamp another began after bind nothing, so a read is still bound by the latest stamp', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1), title: 'Superseded title' })];
    const lookup = gate();
    const looking = gate();
    w.owners.gate = lookup.promise;
    w.owners.before = () => looking.open();
    const superseded = w.kind.stamp(); // a pass of a link that ended, held in its owner lookup
    await looking.promise;
    w.owners.before = null;
    w.records.put(member(1, { state: 'idle', access: 'private' }));
    expect(await w.kind.stamp()).not.toBeNull(); // the new link's pass: bound with the session private
    w.records.put(member(1, { state: 'idle' })); // listed again
    lookup.open();
    expect(await superseded).toBeNull();
    expect(await w.kind.read()).toBeNull(); // the bound is the private one's, and the session moved from it
  });

  it('takes the bound at a read’s entry: a stamp begun after the read began does not take the read from it', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    await w.kind.stamp();
    const reading = w.kind.read();
    const stamping = w.kind.stamp();
    expect(ids((await reading) as Whole)).toEqual(['t1']);
    expect(await stamping).not.toBeNull();
  });

  // The M3 re-review's Critical: every answer a read takes is of a command it began after its own checks
  it('starts no `whole()` while one of its own is in flight, and takes only the answer of one it began', async () => {
    const w = world();
    w.source.shares = true; // a source weaker than the board's service: a call in flight is handed the running command's answer
    w.source.tasks = [printed(1, { asker: sid(1), title: 'Before the write' })];
    await w.kind.stamp();
    const running = gate();
    const reached = gate();
    w.source.wholeGate = running.promise;
    w.source.onWhole = () => reached.open();
    const first = w.kind.read();
    await reached.promise;
    w.source.onWhole = null;
    w.source.wholeGate = null;
    const second = w.kind.read();
    await settle();
    expect(w.source.calls.whole).toBe(1); // the second waits for the first to settle
    w.source.tasks = [printed(1, { asker: sid(1), title: 'After the write' })];
    running.open();
    expect(((await first) as Whole).records[0]!.body).toMatchObject({ task: { title: 'Before the write' } });
    expect(((await second) as Whole).records[0]!.body).toMatchObject({ task: { title: 'After the write' } });
    expect(w.source.calls.whole).toBe(2);
  });
});

describe('open (T8, up)', () => {
  it('copies a file the held read named through the source in pages into a copy of its own, and removes the copy before it at the next open', async () => {
    const w = world();
    const big = named('clip.mov', Buffer.alloc(2.5 * PAGE, 3), 'video/quicktime');
    const small = named('shot.png', 'a picture');
    w.source.hold(big);
    w.source.hold(small);
    w.source.tasks = [printed(1, { asker: sid(1), files: [big.named, small.named] })];
    await read(w.kind);
    fs.writeFileSync(join(w.dir, 'left-by-a-daemon-before'), 'stale');
    const pages: number[] = [];
    w.source.onFile = (_, offset) => pages.push(offset);
    const first = await w.kind.open(big.named.id as never);
    expect(first).not.toBeNull();
    expect(fs.readFileSync(first!).equals(big.data)).toBe(true);
    expect(pages).toEqual([0, PAGE, 2 * PAGE]);
    expect(fs.readdirSync(w.dir)).toEqual([first!.slice(w.dir.length + 1)]); // the stale copy swept at the first open
    const second = await w.kind.open(small.named.id as never);
    expect(fs.readFileSync(second!, 'utf8')).toBe('a picture');
    expect(fs.existsSync(first!)).toBe(false);
    expect(fs.readdirSync(w.dir)).toHaveLength(1);
    w.kind.enrollmentChanged();
    expect(fs.readdirSync(w.dir)).toHaveLength(0);
  });

  it('reads a linked copy of text through the source’s `linked`, chosen once for every page, and a linked picture through `file` (B9, J11)', async () => {
    const w = world();
    w.source.set = SET_LINKS;
    const text = Buffer.alloc(2.5 * PAGE, 'a');
    const textId = fileIdOf(text);
    w.source.linkedCopies.set(textId, text);
    const picture = w.source.hold(named('view.png', 'a linked picture'));
    const record = (id: string, kind: string, bytes: number, path: string) => ({ path, id, kind, bytes, at: '2026-12-01T10:00:00.000Z' });
    w.source.tasks = [{ ...printed(1, { asker: sid(1) }), links: [record(textId, 'text/plain', text.length, 'run.log'), record(picture.id, 'image/png', picture.bytes, 'shots/view.png')] }];
    await read(w.kind);
    const pages: number[] = [];
    w.source.onFile = (_, offset) => pages.push(offset);
    const copy = await w.kind.open(textId as never);
    expect(copy).not.toBeNull();
    expect(fs.readFileSync(copy!).equals(text)).toBe(true);
    expect([w.source.calls.linked, w.source.calls.file]).toEqual([3, 0]); // three pages, every one by `linked`
    expect(await w.kind.open(picture.id as never)).not.toBeNull();
    expect([w.source.calls.linked, w.source.calls.file, pages]).toEqual([3, 1, [0]]); // a linked picture goes by the file's road
  });

  it('reads a `files` entry by `file` whatever type it claims: only a `links` record selects `linked` (B9, J11)', async () => {
    const w = world();
    w.source.set = SET_LINKS;
    const text = Buffer.from('a kept log, no task links it');
    w.source.linkedCopies.set(fileIdOf(text), text); // the copy the store keeps for its day
    const forged = { id: fileIdOf(text), kind: 'text/plain', bytes: text.length, name: 'run.log' }; // a damaged `files` entry
    w.source.tasks = [{ ...printed(1, { asker: sid(1) }), files: [forged] }];
    await read(w.kind);
    expect(await w.kind.open(fileIdOf(text) as never)).toBeNull(); // `file` holds no such file
    expect([w.source.calls.linked, w.source.calls.file]).toEqual([0, 1]);
  });

  it('names no linked copy, and opens none, from a reader before the links’ version (B9, J11)', async () => {
    const w = world();
    w.source.set = SET_LINKS - 1;
    const text = Buffer.from('a log');
    w.source.linkedCopies.set(fileIdOf(text), text);
    w.source.tasks = [{ ...printed(1, { asker: sid(1) }), links: [{ path: 'run.log', id: fileIdOf(text), kind: 'text/plain', bytes: text.length, at: '2026-12-01T10:00:00.000Z' }] }];
    await read(w.kind);
    expect(await w.kind.open(fileIdOf(text) as never)).toBeNull();
    expect(w.source.calls.linked).toBe(0);
  });

  it('answers null for a file no held read names, and for one the source cannot give', async () => {
    const w = world();
    const shot = w.source.hold(named('shot.png', 'a picture'));
    const other = w.source.hold(named('other.png', 'another picture'));
    expect(await w.kind.open(shot.id as never)).toBeNull(); // no read held yet
    w.source.tasks = [printed(1, { asker: sid(1), files: [shot] }), printed(2, { asker: sid(2), files: [other] })];
    await read(w.kind);
    expect(await w.kind.open(other.id as never)).toBeNull(); // a private task's file
    w.source.failing.add('file');
    expect(await w.kind.open(shot.id as never)).toBeNull();
    w.source.failing.delete('file');
    w.source.files.delete(shot.id);
    expect(await w.kind.open(shot.id as never)).toBeNull();
    w.kind.enrollmentChanged();
    w.source.hold(named('shot.png', 'a picture'));
    expect(await w.kind.open(shot.id as never)).toBeNull(); // the held read dropped with the enrollment
    expect(w.source.calls.file).toBe(2);
  });

  // The M3 review's Critical 2: open begins only under the read that named the file, as it still is
  it.each([
    ['its session turned private', (w: World) => w.records.put(member(1, { state: 'idle', access: 'private' }))],
    ['the store’s file was replaced', (w: World) => w.source.replace()],
    ['sminos restated its sessions', (w: World) => (w.records.tell('opened'), w.records.tell('done'))],
  ])('answers null, asking the source nothing, where since the held read %s', async (_, move) => {
    const w = world();
    const shot = w.source.hold(named('shot.png', 'a picture'));
    w.source.tasks = [printed(1, { asker: sid(1), files: [shot] })];
    await read(w.kind);
    move(w);
    expect(await w.kind.open(shot.id as never)).toBeNull();
    expect(w.source.calls.file).toBe(0);
  });

  it.each([
    ['a session turns private', (w: World) => w.records.put(member(1, { state: 'idle', access: 'private' }))],
    ['the store’s file is replaced', (w: World) => w.source.replace()],
    ['sminos restates its sessions', (w: World) => (w.records.tell('opened'), w.records.tell('done'))],
  ])('answers null, and keeps no copy, where %s while it copies', async (_, move) => {
    const w = world();
    const clip = w.source.hold(named('clip.mov', Buffer.alloc(1.5 * PAGE, 5), 'video/quicktime'));
    w.source.tasks = [printed(1, { asker: sid(1), files: [clip] })];
    await read(w.kind);
    const held = gate();
    const reached = gate();
    w.source.onFile = (_id, offset) => {
      if (offset === 0) return;
      w.source.fileGate = held.promise;
      reached.open();
    };
    const copying = w.kind.open(clip.id as never);
    await reached.promise;
    move(w);
    held.open();
    expect(await copying).toBeNull();
    expect(fs.readdirSync(w.dir)).toEqual([]);
  });

  // The M3 review's Important 3: a link that ended leaves its pass paging; a new link's open of the same file is its own
  it.each([
    ['fails', true],
    ['completes', false],
  ])('keeps a later attempt’s copy of the same file when an earlier one still paging %s, and keeps none of the earlier one', async (_, fails) => {
    const w = world();
    const clip = w.source.hold(named('clip.mov', Buffer.alloc(1.5 * PAGE, 6), 'video/quicktime'));
    w.source.tasks = [printed(1, { asker: sid(1), files: [clip] })];
    await read(w.kind);
    const held = gate();
    const reached = gate();
    let armed = false;
    w.source.onFile = (_id, offset) => {
      if (offset === 0 || armed) return;
      armed = true;
      w.source.fileGate = held.promise;
      reached.open();
    };
    const earlier = w.kind.open(clip.id as never);
    await reached.promise;
    w.source.fileGate = null; // the later attempt pages through
    const later = await w.kind.open(clip.id as never);
    expect(later).not.toBeNull();
    if (fails) w.source.failing.add('file');
    held.open();
    expect(await earlier).toBeNull(); // superseded: only the latest-begun attempt answers a path
    expect(fs.readFileSync(later!).equals(w.source.files.get(clip.id)!)).toBe(true);
    expect(fs.readdirSync(w.dir)).toEqual([later!.slice(w.dir.length + 1)]);
  });
});

describe('the notice key (T5)', () => {
  it('is made at first need, kept under the enrollment it was made in, and moved aside at an unenrolment', async () => {
    const dir = join(scratch(cleanups, 'maws-task-key-'), 'endpoint');
    await enrolledState(dir, ENROLLED);
    const state = EndpointState.open(dir);
    const of = state.storeOf()!;
    const key = state.taskNoticeKey(of);
    expect(key).toHaveLength(32);
    expect(EndpointState.open(dir).taskNoticeKey(of)).toEqual(key);
    expect(fs.statSync(join(dir, 'store-task-key.json')).mode & 0o777).toBe(0o600);
    expect(() => state.taskNoticeKey({ ...of, ref: 'mref-another-0001' })).toThrow();
    const { aside } = await state.unenroll(Date.now());
    expect(fs.existsSync(join(aside, 'store-task-key.json'))).toBe(true);
    expect(fs.existsSync(join(dir, 'store-task-key.json'))).toBe(false);
  });
});

describe('H5’s M6: what waits (acceptance 14)', () => {
  const DEFERRED = { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3, text: '', outcome: 'outcome-1' };
  /** A world whose hub reads `waits`, its reader of the Task Board's SET_DEFERS, the two sessions of `world`. */
  const reading = (options: WorldOptions = {}) => {
    const w = world({ waits: true, ...options });
    w.source.set = 8;
    return w;
  };

  it('says one entry for the machine’s owners: the tasks open, blocking and under no standing deferral, sent and private alike', async () => {
    const w = reading({ owners: [OTHER, OWNER].sort() });
    w.source.tasks = [
      printed(1, { asker: sid(1) }), // sent: counted
      printed(2, { asker: sid(2) }), // private: counted
      printed(3, { asker: sid(9) }), // a session the endpoint holds no record of: private, counted
      printed(4, { asker: sid(1), class: 'needed' }), // not blocking
      printed(5, { asker: sid(1), deferred: DEFERRED }), // deferred, sent
      printed(6, { asker: sid(2), deferred: DEFERRED }), // deferred, private
      printed(7, { asker: sid(1), state: 'done' }), // closed
      printed(8, { asker: sid(2), state: 'done' }), // closed, private
    ];
    const answer = await read(w.kind);
    expect(answer.status.waits).toEqual([{ owners: [OTHER, OWNER].sort(), count: 3 }]);
    expect(answer.status.private).toEqual([expect.objectContaining({ count: 3 })]); // t2, t3 and the deferred t6: the private count still counts a deferred task
    const list = prepare(w.kind, answer);
    expect('error' in list ? null : isStoreList({ v: 1, link: 1, list: 1, ...list.body })).toBe(true);
    // nothing waiting: `[]`
    w.source.tasks = [printed(4, { asker: sid(1), class: 'needed' }), printed(5, { asker: sid(2), deferred: DEFERRED })];
    w.source.replace();
    expect((await read(w.kind)).status.waits).toEqual([]);
  });

  it('counts a task deferred to a day that has come at the read that sees it, and no more one revised from blocking', async () => {
    const w = reading();
    w.source.tasks = [printed(1, { asker: sid(1), deferred: DEFERRED })];
    const before = await w.kind.stamp();
    expect((await w.kind.read())!.status.waits).toEqual([]);
    // the day comes: the source's stamp moves with the machine's date, and the reader judges the deferral no more
    w.source.today = '2027-01-05';
    w.source.tasks = [printed(1, { asker: sid(1), deferred: null as never })];
    const after = await w.kind.stamp();
    expect(after).not.toBe(before);
    expect((await w.kind.read())!.status.waits).toEqual([{ owners: [OWNER], count: 1 }]);
    // revised from blocking
    w.source.tasks = [printed(1, { asker: sid(1), class: 'needed' })];
    w.source.replace();
    expect((await read(w.kind)).status.waits).toEqual([]);
  });

  it('takes a deferral from a reader older than SET_DEFERS for none: it judged nothing', async () => {
    const w = reading();
    w.source.set = 7;
    w.source.tasks = [printed(1, { asker: sid(1), deferred: DEFERRED })];
    expect((await read(w.kind)).status.waits).toEqual([{ owners: [OWNER], count: 1 }]);
  });

  it('says no `waits` where the kind is off, by its switch or the board’s', async () => {
    for (const w of [reading({ on: false }), reading({ boardOff: true })]) {
      w.source.tasks = [printed(1, { asker: sid(1) })];
      expect(await read(w.kind)).toEqual({ form: 'whole', status: { on: false, set: null, private: [] }, records: [] });
    }
  });

  it('on a link whose hub does not read it, says none, its list the bytes of before; the stamp differs, and a change of the hub tells the watch', async () => {
    const w = world();
    w.source.set = 8;
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) })];
    const statusText = (answer: Whole) => {
      const list = prepare(w.kind, answer);
      if ('error' in list) throw new Error(list.error);
      return JSON.stringify(list.body.status);
    };
    const without = await w.kind.stamp();
    const before = (await w.kind.read()) as Whole;
    expect(before.status).not.toHaveProperty('waits');
    const beforeText = statusText(before);
    expect(beforeText).toBe(`{"on":true,"readOnly":false,"set":8,"private":[{"owners":["${OWNER}"],"count":1,"notices":["${privateNoticeId(KEY, 't2', 1)}"]}]}`);
    let told = 0;
    const stop = w.kind.watch(() => (told += 1));
    w.hub.waits = true;
    w.kind.hubMoved();
    expect(told).toBe(1);
    // a read bound to the stamp before the hub moved answers nothing
    const stale = await w.kind.read();
    expect(stale).toBeNull();
    const withWaits = await w.kind.stamp();
    expect(withWaits).not.toBe(without);
    expect(statusText((await w.kind.read()) as Whole)).toBe(beforeText.replace(/}$/, `,"waits":[{"owners":["${OWNER}"],"count":2}]}`));
    w.hub.waits = false;
    w.kind.hubMoved();
    expect(told).toBe(2);
    expect(await w.kind.stamp()).toBe(without);
    expect(statusText((await w.kind.read()) as Whole)).toBe(beforeText);
    stop();
  });
});

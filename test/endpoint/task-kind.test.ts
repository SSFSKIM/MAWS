// The board's kind of the hosted store, by itself (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3 to T6
// and T8's "Up"; M3): its word for linked, its stamp, its read and its `open`, over the scripted source
// (task-source.ts) and the endpoint's records as Fleet View's suites script them (fleet-support.ts), with no engine and no
// hub. What reaches the hub through the engine is task-sync.test.ts'. The notice key's file is the endpoint state's.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isStoreKey, isStoreList } from 'org-protocol';
import { privateNoticeId, readStoreTask, taskNoticeId, type TaskBody } from '@shared/task-store/records';
import { EndpointState } from '../../src/endpoint/state/store';
import type { KindRead } from '../../src/endpoint/store/kind';
import { prepare } from '../../src/endpoint/store/list';
import { TaskLink } from '../../src/endpoint/tasks/linked';
import { taskKind, type TaskKindDeps } from '../../src/endpoint/tasks/kind';
import { ENROLLED, enrolledState, scratch } from './store-rig';
import { FakeRecords, member, OTHER, OWNER, sid } from './fleet-support';
import { FakeTaskSource, gate, named, printed } from './task-source';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const KEY = new Uint8Array(32).fill(7);

type WorldOptions = { on?: boolean; owners?: string[] | null; key?: Uint8Array | null; linkWaitMs?: number };

/** A kind over a scripted source and the endpoint's records, linked, two sessions held: sid(1) listed, sid(2) private. */
function world(options: WorldOptions = {}) {
  const source = new FakeTaskSource();
  const records = new FakeRecords();
  const dir = scratch(cleanups, 'maws-task-kind-');
  const lines: string[] = [];
  const owners = { value: options.owners === undefined ? [OWNER] : options.owners };
  const key = { value: options.key === undefined ? KEY : options.key, asked: 0 };
  const deps: TaskKindDeps = {
    source,
    on: options.on ?? true,
    timing: { linkWaitMs: options.linkWaitMs ?? 50 },
    records,
    machineOwners: async () => owners.value,
    scratch: () => dir,
    noticeKey: () => {
      key.asked += 1;
      return key.value;
    },
    now: () => Date.now(),
    log: (line) => void lines.push(line),
  };
  const kind = taskKind(deps);
  cleanups.push(() => kind.stop());
  kind.start();
  records.put(member(1, { state: 'idle' }));
  records.put(member(2, { state: 'idle', access: 'private' }));
  records.link();
  return { source, records, kind, dir, lines, owners, key };
}

const read = async (kind: ReturnType<typeof taskKind>): Promise<Extract<KindRead, { form: 'whole' }>> => {
  const answer = await kind.read();
  expect(answer).not.toBeNull();
  return answer as Extract<KindRead, { form: 'whole' }>;
};
const ids = (answer: Extract<KindRead, { form: 'whole' }>) => answer.records.map((record) => record.envelope.id);
const opening = (task: Record<string, unknown>) => readStoreTask(task, 7)!.opening;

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
    w.records.tell('opened');
    expect(await w.kind.stamp()).toBeNull();
    w.records.tell('done');
    w.owners.value = null;
    expect(await w.kind.stamp()).toBeNull();
    w.owners.value = [];
    expect(await w.kind.stamp()).toBeNull();
    w.owners.value = [OWNER];
    w.source.home = false;
    expect(await w.kind.stamp()).toBeNull();
    expect(w.source.spineCalls).toBe(0);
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

  it('is a constant for a kind that is off, which asks its source for nothing', async () => {
    const w = world({ on: false });
    const off = await w.kind.stamp();
    expect(off).not.toBeNull();
    w.records.tell('ended');
    w.source.replace();
    expect(await w.kind.stamp()).toBe(off);
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null, private: [] }, records: [] });
    expect(await w.kind.admit({} as never)).toEqual({ ok: false, refusal: 'switched-off' });
    expect(await w.kind.open('a'.repeat(64))).toBeNull();
    const stop = w.kind.watch(() => {});
    stop();
    expect(Object.values(w.source.calls).every((n) => n === 0)).toBe(true);
    expect(w.source.watching).toBe(0);
  });

  it('says off, as a kind that is off, where the board’s own switch is off', async () => {
    const w = world();
    w.source.boardOn = false;
    w.source.tasks = [printed(1, { asker: sid(1) })];
    const off = await w.kind.stamp();
    w.source.replace();
    expect(await w.kind.stamp()).toBe(off);
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null, private: [] }, records: [] });
    expect(await w.kind.admit({} as never)).toEqual({ ok: false, refusal: 'switched-off' });
    expect(w.source.spineCalls).toBe(0);
  });
});

describe('the watch (T6)', () => {
  it('is told by the store’s directory, by a session that moves the stamp, by the link’s turn and by a change of the head, and not by work and waiting', () => {
    const w = world();
    let told = 0;
    const stop = w.kind.watch(() => (told += 1));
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

  it('carries at most 32 keyed notices, of the highest task numbers, and counts every private open task', async () => {
    const w = world();
    w.source.tasks = Array.from({ length: 40 }, (_, i) => printed(i + 1, { asker: sid(2) }));
    const answer = await read(w.kind);
    expect(answer.status.private[0]!.count).toBe(40);
    expect(answer.status.private[0]!.notices).toEqual(Array.from({ length: 32 }, (_, i) => privateNoticeId(KEY, `t${40 - i}`, 1)));
  });

  it('asks for the notice key only where a private task is open and blocking, and sends no list where it cannot be had', async () => {
    const w = world({ key: null });
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2), class: 'needed' })];
    expect((await read(w.kind)).status.private).toEqual([{ owners: [OWNER], count: 1, notices: [] }]);
    expect(w.key.asked).toBe(0);
    w.source.tasks.push(printed(3, { asker: sid(2) }));
    expect(await w.kind.read()).toBeNull();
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

  it('answers null, having loaded no spine, while not linked once a restatement that is open has had its bound', async () => {
    const w = world({ linkWaitMs: 30 });
    w.source.tasks = [printed(1, { asker: sid(1) })];
    w.records.tell('opened');
    expect(await w.kind.read()).toBeNull();
    w.records.tell('ended');
    expect(await w.kind.read()).toBeNull();
    expect(w.source.spineCalls).toBe(0);
    w.records.tell('opened');
    const reading = w.kind.read();
    w.records.tell('done');
    expect(ids((await reading) as Extract<KindRead, { form: 'whole' }>)).toEqual(['t1']);
  });

  it('answers null, having loaded no spine, where there is no sminos home or no owner to count for', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    w.source.home = false;
    expect(await w.kind.read()).toBeNull();
    w.source.home = true;
    w.owners.value = [];
    expect(await w.kind.read()).toBeNull();
    expect(w.source.spineCalls).toBe(0);
  });

  it('answers null where the board could not be read, where a task does not read, and where the owners are none', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    w.source.failing.add('whole');
    expect(await w.kind.read()).toBeNull();
    w.source.failing.delete('whole');
    w.source.tasks.push({ id: 't2', title: 'no asker' });
    expect(await w.kind.read()).toBeNull();
    w.source.tasks.pop();
    w.owners.value = [];
    expect(await w.kind.read()).toBeNull();
    w.owners.value = [OWNER];
    expect(ids(await read(w.kind))).toEqual(['t1']);
  });

  it('judges privacy in the step after the board’s answer: a session that turns private while the board is read is in no record of that read', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) }), printed(3, { asker: sid(1), class: 'needed' })];
    w.source.onWhole = () => w.records.put(member(1, { state: 'idle', access: 'private' })); // the board's answer is taken before it
    const answer = await read(w.kind);
    expect(answer.records).toEqual([]);
    expect(answer.status.private).toEqual([{ owners: [OWNER], count: 2, notices: [privateNoticeId(KEY, 't1', 1)] }]);
  });

  it('answers null where linked turned while the board was read', async () => {
    const w = world();
    w.source.tasks = [printed(1, { asker: sid(1) })];
    w.source.onWhole = () => {
      w.records.tell('opened');
      w.records.tell('done');
    };
    expect(await w.kind.read()).toBeNull();
  });

  it('names a task’s files only from a reader of the set’s version 7 or later, and logs once a task that names more than 64', async () => {
    const w = world();
    const files = Array.from({ length: 70 }, (_, i) => named(`shot-${i}.png`, `bytes of ${i}`).named);
    w.source.tasks = [printed(1, { asker: sid(1), files: files.slice(0, 20), comments: [{ seq: 2, at: '2026-12-01T10:00:00.000Z', by: 'agent', text: 'more', files: files.slice(20) }] })];
    const answer = await read(w.kind);
    expect(answer.records[0]!.envelope.bytes).toHaveLength(64);
    await read(w.kind);
    expect(w.lines.filter((line) => line.includes('t1'))).toHaveLength(1);
    expect(w.lines.join('\n')).not.toContain('shot-');
    w.source.set = 6;
    expect((await read(w.kind)).records[0]!.envelope.bytes).toEqual([]);
  });
});

describe('open (T8, up)', () => {
  it('copies a file through the source in pages into the kind’s scratch, answers its path, and removes the copy before it at the next open', async () => {
    const w = world();
    const big = named('clip.mov', Buffer.alloc(2.5 * 1024 * 1024, 3), 'video/quicktime');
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
    expect(pages).toEqual([0, 1024 * 1024, 2 * 1024 * 1024]);
    const second = await w.kind.open(small.named.id as never);
    expect(fs.readFileSync(second!, 'utf8')).toBe('a picture');
    expect(fs.existsSync(first!)).toBe(false);
    expect(fs.readdirSync(w.dir)).toHaveLength(1);
    w.kind.enrollmentChanged();
    expect(fs.readdirSync(w.dir)).toHaveLength(0);
  });

  it('answers null for a file the source cannot give', async () => {
    const w = world();
    expect(await w.kind.open('f'.repeat(64) as never)).toBeNull();
    w.source.hold(named('shot.png', 'a picture'));
    w.source.failing.add('file');
    expect(await w.kind.open(named('shot.png', 'a picture').named.id as never)).toBeNull();
  });

  it.each([
    ['a session turns private', (w: ReturnType<typeof world>) => w.records.put(member(1, { state: 'idle', access: 'private' }))],
    ['the store’s file is replaced', (w: ReturnType<typeof world>) => w.source.replace()],
    ['sminos restates its sessions', (w: ReturnType<typeof world>) => (w.records.tell('opened'), w.records.tell('done'))],
  ])('answers null, and keeps no copy, where %s while it copies', async (_, move) => {
    const w = world();
    const clip = w.source.hold(named('clip.mov', Buffer.alloc(1.5 * 1024 * 1024, 5), 'video/quicktime'));
    w.source.tasks = [printed(1, { asker: sid(1), files: [clip] })];
    await read(w.kind);
    const held = gate();
    w.source.onFile = (_id, offset) => {
      if (offset > 0) w.source.fileGate = held.promise;
    };
    const copying = w.kind.open(clip.id as never);
    await new Promise((resolve) => setTimeout(resolve, 10));
    move(w);
    held.open();
    expect(await copying).toBeNull();
    expect(fs.readdirSync(w.dir)).toEqual([]);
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

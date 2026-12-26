// The board's kind of the hosted store, by itself (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3 to T6
// and T8's "Up"; M3): its stamp and the bound a stamp sets, its read and the read it holds, and its
// `open`, over the scripted source (task-source.ts) and the endpoint's records as Fleet View's suites script them
// (fleet-support.ts), with no engine and no hub. What reaches the hub through the engine is task-sync.test.ts'. The Task
// Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-
// linked-files.md §51, J11): `open` of a linked copy reads it by the read the held read chose for it.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isStoreList } from 'org-protocol';
import { SET_LINKS } from '@shared/task-board/model';
import { taskNoticeId, type TaskBody } from '@shared/task-store/records';
import type { KindRead } from '../../src/endpoint/store/kind';
import { prepare } from '../../src/endpoint/store/list';
import { taskKind, type TaskKindDeps } from '../../src/endpoint/tasks/kind';
import { scratch, until } from './store-rig';
import { FakeRecords, member, OTHER, OWNER, sid } from './fleet-support';
import { FakeTaskSource, fileIdOf, gate, named, printed } from './task-source';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const PAGE = 1024 * 1024; // ATTACHED_PAGE_BYTES

type WorldOptions = { on?: boolean; boardOff?: boolean; owners?: string[] | null; linkWaitMs?: number; waits?: boolean };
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
    appSessionId: (session) => fake.appSessionId(session),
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
  /** `before`: called as each lookup starts; `gate`: where set, the next lookup awaits it (and clears it). */
  /** `head`: the head the owners are read under; a read stands while it is the one it was read under. */
  const owners = { value: options.owners === undefined ? [OWNER] : options.owners, before: null as (() => void) | null, gate: null as Promise<void> | null, head: 0 };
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
    now: () => Date.now(),
    log: () => {},
    hubReads: () => hub.waits,
  };
  const kind = taskKind(deps);
  cleanups.push(() => kind.stop());
  kind.start();
  fake.put(member(1, { state: 'idle' }));
  fake.put(member(2, { state: 'idle', access: 'private' }));
  fake.link();
  return { source, records: fake, live, kind, dir, owners, hub };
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
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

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

  it('moves when a session starts, stops, leaves, arrives or changes its project, and not between work and waiting, nor when its access does', async () => {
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
    const before = await w.kind.stamp();
    w.records.put(member(1, { state: 'stopped', project: 'other', access: 'private' })); // whose a task is turns on no session
    expect(await w.kind.stamp()).toBe(before);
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
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null }, records: [] });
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
    expect(await w.kind.read()).toEqual({ form: 'whole', status: { on: false, set: null }, records: [] });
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
    expect(answer.status).toEqual({ on: true, set: 7 });
    const t1 = answer.records.find((record) => record.envelope.id === 't1')!;
    expect(t1.body).toEqual({ v: 1, task: w.source.tasks[3], wakesMaws: false } satisfies TaskBody);
    expect(t1.envelope).toEqual({ v: 1, kind: 'task', id: 't1', whose: { of: 'machine' }, lapses: null, bytes: [], notice: { id: taskNoticeId('t1', 1), line: 'Task number 1' } });
    expect(answer.records.find((record) => record.envelope.id === 't4')!.envelope.lapses).toBe('2026-12-31T10:00:00.000Z');
    expect('error' in prepare(w.kind, answer)).toBe(false);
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
    ['a session that stops', (w: World) => w.records.put(member(1, { state: 'stopped' }))],
    ['a store’s file replaced', (w: World) => w.source.replace()],
    ['sminos beginning to restate its sessions', (w: World) => w.records.tell('opened')],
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
    w.records.put(member(1, { state: 'stopped' }));
    expect(await w.kind.stamp()).not.toBeNull(); // the new link's pass: bound with the session stopped
    w.records.put(member(1, { state: 'idle' })); // started again
    lookup.open();
    expect(await superseded).toBeNull();
    expect(await w.kind.read()).toBeNull(); // the bound is the stopped one's, and the session moved from it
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

  it('answers null for a file no held read names, and for one the source cannot give', async () => {
    const w = world();
    const shot = w.source.hold(named('shot.png', 'a picture'));
    const other = w.source.hold(named('other.png', 'another picture'));
    expect(await w.kind.open(shot.id as never)).toBeNull(); // no read held yet
    w.source.tasks = [printed(1, { asker: sid(1), files: [shot] })];
    await read(w.kind);
    expect(await w.kind.open(other.id as never)).toBeNull(); // no task names it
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

  it('answers no path, and keeps no copy, where the store’s file is replaced while it copies', async () => {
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
    w.source.replace();
    held.open();
    expect(await copying).toBeNull();
    expect(fs.readdirSync(w.dir)).toHaveLength(0);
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

describe('H5’s M6: what waits (acceptance 14)', () => {
  const DEFERRED = { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3, text: '', outcome: 'outcome-1' };
  /** A world whose hub reads `waits`, its reader of the Task Board's SET_DEFERS, the two sessions of `world`. */
  const reading = (options: WorldOptions = {}) => {
    const w = world({ waits: true, ...options });
    w.source.set = 8;
    return w;
  };

  it('says one entry for the machine’s owners: the tasks open, blocking and under no standing deferral, whatever sessions they name', async () => {
    const w = reading({ owners: [OTHER, OWNER].sort() });
    w.source.tasks = [
      printed(1, { asker: sid(1) }), // counted
      printed(2, { asker: sid(2) }), // a private session's: counted
      printed(3, { asker: sid(9) }), // a session the endpoint holds no record of: counted
      printed(4, { asker: sid(1), class: 'needed' }), // not blocking
      printed(5, { asker: sid(1), deferred: DEFERRED }), // deferred
      printed(6, { asker: sid(2), deferred: DEFERRED }), // deferred, a private session's
      printed(7, { asker: sid(1), state: 'done' }), // closed
      printed(8, { asker: sid(2), state: 'done' }), // closed, a private session's
    ];
    const answer = await read(w.kind);
    expect(answer.status.waits).toEqual([{ owners: [OTHER, OWNER].sort(), count: 3 }]);
    const list = prepare(w.kind, answer);
    expect('error' in list ? null : isStoreList({ v: 1, link: 1, list: 1, ...list.body })).toBe(true);
    // nothing waiting: `[]`
    w.source.tasks = [printed(4, { asker: sid(1), class: 'needed' }), printed(5, { asker: sid(2), deferred: DEFERRED })];
    w.source.replace();
    expect((await read(w.kind)).status.waits).toEqual([]);
  });

  it('takes a deferral from a reader older than SET_DEFERS for none: it judged nothing', async () => {
    const w = reading();
    w.source.set = 7;
    w.source.tasks = [printed(1, { asker: sid(1), deferred: DEFERRED })];
    expect((await read(w.kind)).status.waits).toEqual([{ owners: [OWNER], count: 1 }]);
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
    expect(beforeText).toBe('{"on":true,"readOnly":false,"set":8,"private":[]}');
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

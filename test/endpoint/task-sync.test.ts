// The board's kind syncing (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, M3; what a double can show of
// clauses 2, 3, 8, 9 and 12, and M3's "What it proves"): the store's engine as the endpoint builds it, over a real state
// directory, given the `task` kind over the scripted source (task-source.ts) and the endpoint's records as Fleet View's
// suites script them (fleet-support.ts). "The hub holds" is read from H2's double; "the bytes uploaded" are every body
// the machine sent it, records and files, searched for literal strings. What a member is served and what is pushed are
// the real hub's, at M5.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { STORE_OWNERS_MAX } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { privateNoticeId, taskNoticeId, TASK_KIND, type TaskBody } from '@shared/task-store/records';
import { taskKind } from '../../src/endpoint/tasks/kind';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';
import { FakeRecords, member, OWNER, sid } from './fleet-support';
import { FakeTaskSource, gate, named, printed } from './task-source';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** One machine: its state enrolled, the hub's double, the stand-ins; `start` is one daemon over that state (`stop` ends it). */
async function machine() {
  const stateDir = join(scratch(cleanups as Array<() => void>), 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const records = new FakeRecords();
  const source = new FakeTaskSource();
  const lines: string[] = [];
  /** H5 (MS14): whether the hub on the present link reads `waits`; a test that moves it calls `kind.hubMoved()`. */
  const hubReads = { waits: false };
  /** The machine's owners as the head gives them. */
  const owners = { value: [OWNER] };
  /** `now`: the engine's clock and the kind's; `pollMs`: the engine's slow pass (an hour, unless a test sets it). */
  const start = (on = true, options: { now?: () => number; pollMs?: number } = {}) => {
    let d: ReturnType<typeof daemon> | null = null;
    const kind = taskKind({
      source,
      on,
      timing: { linkWaitMs: 100 },
      records,
      machineOwners: () => ({ owners: Promise.resolve(owners.value), stands: () => true }),
      readOnly: () => false,
      scratch: () => d!.state.current.subdirectory('store-task-files'),
      noticeKey: () => {
        const state = d?.state.current;
        const of = state?.storeOf() ?? null;
        return state === undefined || of === null ? null : state.taskNoticeKey(of);
      },
      now: options.now ?? Date.now,
      log: (line) => void lines.push(line),
      hubReads: () => hubReads.waits,
    });
    kind.start();
    d = daemon(stateDir, hub, [kind], { ...(options.now === undefined ? {} : { now: options.now }), ...(options.pollMs === undefined ? {} : { timing: { pollMs: options.pollMs } }) });
    const stop = async () => {
      kind.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    return { d, kind, stop };
  };
  return { stateDir, hub, records, source, lines, hubReads, owners, start };
}
type Machine = Awaited<ReturnType<typeof machine>>;

const held = (hub: StoreHub) => hub.records(TASK_KIND).map((r) => r.record);
const heldIds = (hub: StoreHub) => held(hub).map((r) => r.envelope.id);
/** Every body the machine sent: lists, records, and each file's bytes. */
const uploaded = (hub: StoreHub) => JSON.stringify(hub.seen.filter((s) => s.call === 'list' || s.call === 'records').map((s) => s.body)) + [...hub.files.values()].map((b) => b.toString('latin1')).join('');
const putsOf = (hub: StoreHub) => hub.calls('bytes-put').length;
/** The bodies of every call of `call` the machine sent, as text. */
const sentAs = (hub: StoreHub, call: 'list' | 'records') => JSON.stringify(hub.calls(call).map((s) => s.body));

/** Sessions sid(1) listed and sid(2) private, held by the endpoint (sminos restates them at each daemon's link: `link()`). */
function sessions(m: Machine) {
  m.records.put(member(1, { state: 'idle' }));
  m.records.put(member(2, { state: 'idle', access: 'private' }));
}

describe('clause 2: a blocking task reaches the hub with its files', () => {
  it('sends one record whose body is the task as printed, the bytes of each file it names, and its notice', async () => {
    const m = await machine();
    sessions(m);
    const picture = m.source.hold(named('screen.png', 'the picture of where to click'));
    const video = m.source.hold(named('where.mov', Buffer.alloc(1.5 * 1024 * 1024, 9), 'video/quicktime'));
    m.source.tasks = [printed(1, { asker: sid(1), title: 'Log in to the console', files: [picture, video] })];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.records(TASK_KIND).some((r) => r.whole), 'the task held whole');
    const [record] = held(m.hub);
    expect(record!.body).toEqual({ v: 1, task: m.source.tasks[0], wakesMaws: true } satisfies TaskBody);
    expect(record!.envelope).toMatchObject({ kind: TASK_KIND, id: 't1', whose: { of: 'machine' }, lapses: null, notice: { id: taskNoticeId('t1', 1), line: 'Log in to the console' } });
    expect(m.hub.files.get(picture.id as never)!.toString()).toBe('the picture of where to click');
    expect(m.hub.files.get(video.id as never)!.equals(m.source.files.get(video.id)!)).toBe(true);
    expect(m.hub.list(TASK_KIND)!.status).toEqual({ on: true, readOnly: false, set: 7, private: [] });
    // what was copied for the upload is gone with the next copy or the stop
    await d.idle();
  });
});

describe('clauses 3 and 9: what stands, what lapses, and what leaves', () => {
  it('says a closed task lapses thirty days after it closed and an open one does not; a task the store dropped leaves the next list', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(1), state: 'done', closedAt: '2026-12-02T08:00:00.000Z' })];
    const { d, stop } = m.start();
    m.records.link();
    d.connect();
    await until(() => heldIds(m.hub).length === 2, 'both held');
    expect(held(m.hub).find((r) => r.envelope.id === 't1')!.envelope.lapses).toBeNull();
    expect(held(m.hub).find((r) => r.envelope.id === 't2')!.envelope.lapses).toBe('2027-01-01T08:00:00.000Z');
    m.source.tasks = [m.source.tasks[0]!];
    m.source.replace();
    await until(() => heldIds(m.hub).length === 1, 'the dropped task gone');
    expect(heldIds(m.hub)).toEqual(['t1']);
    await d.idle();
    await stop();
    expect(heldIds(m.hub)).toEqual(['t1']); // the copy stands with the daemon stopped
  });
});

describe('clause 8: private, and whose', () => {
  it('sends none of a private or unheld session’s tasks, nor their files, and counts the open ones; a session turning private takes its task at the next list', async () => {
    const m = await machine();
    sessions(m);
    m.records.put(member(3, { state: 'stopped' })); // a listed successor
    const secret = m.source.hold(named('secret.png', 'a private picture'));
    m.source.tasks = [
      printed(1, { asker: sid(1), title: 'Sent title' }),
      printed(2, { asker: sid(2), title: 'Private asker title', files: [secret] }),
      printed(3, { asker: sid(9), title: 'Unheld asker title' }),
      printed(4, { asker: sid(1), target: sid(2), title: 'Private target title' }),
      printed(5, { asker: sid(2), target: sid(3), title: 'Private asker, listed successor', class: 'needed' }),
      printed(6, { asker: sid(2), title: 'Deferred private title', deferred: { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3 } }),
    ];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null && heldIds(m.hub).length === 1, 'the list');
    expect(heldIds(m.hub)).toEqual(['t1']);
    const bytes = uploaded(m.hub);
    expect(bytes).toContain('Sent title'); // the search finds what is sent
    for (const words of ['Private asker title', 'Unheld asker title', 'Private target title', 'Private asker, listed successor', 'Deferred private title', 'a private picture', 'The body of task 2']) expect(bytes).not.toContain(words);
    expect(m.hub.files.has(secret.id as never)).toBe(false);
    const key = d.state.current.taskNoticeKey(d.state.current.storeOf()!);
    expect(m.hub.list(TASK_KIND)!.status.private).toEqual([{ owners: [OWNER], count: 5, notices: [6, 4, 3, 2].map((n) => privateNoticeId(key, `t${n}`, 1)) }]);

    m.records.put(member(1, { state: 'idle', access: 'private' }));
    await until(() => heldIds(m.hub).length === 0, 'the task of the session turned private gone');
    expect(m.hub.list(TASK_KIND)!.status.private[0]!.count).toBe(6);
  });

  it('keeps a private count’s keyed ids across a restart, and never as the ids its records would carry', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(2, { asker: sid(2) })];
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null, 'the list');
    const notices = m.hub.list(TASK_KIND)!.status.private[0]!.notices;
    expect(notices).toHaveLength(1);
    expect(notices[0]).not.toBe(taskNoticeId('t2', 1));
    await first.d.idle();
    await first.stop();
    m.hub.wipe(); // the hub lost its copy: the second daemon's read is made again
    m.source.replace();
    const second = m.start();
    m.records.link();
    second.d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null, 'the list again');
    expect(m.hub.list(TASK_KIND)!.status.private[0]!.notices).toEqual(notices);
  });

  it('sends nothing of a task whose session turns private while its video is copied for the hub', async () => {
    const m = await machine();
    sessions(m);
    const video = m.source.hold(named('where.mov', Buffer.alloc(2.5 * 1024 * 1024, 4), 'video/quicktime'));
    m.source.tasks = [printed(1, { asker: sid(1), files: [video] })];
    const copying = gate();
    let held = false;
    m.source.onFile = (_id, offset) => {
      if (offset > 0 && !held) {
        held = true;
        m.source.fileGate = copying.promise;
      }
    };
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => held, 'the copy under way');
    m.records.put(member(1, { state: 'idle', access: 'private' }));
    copying.open();
    await until(() => heldIds(m.hub).length === 0 && m.hub.list(TASK_KIND)!.status.private.length === 1, 'the record gone');
    await d.idle();
    expect(putsOf(m.hub)).toBe(0);
    expect(m.hub.files.has(video.id as never)).toBe(false);
  });
});

// The M3 review's Critical 1, through the engine: what the hub is sent is a projection of the stamp it is sent under
describe('a read bound to its stamp, through the engine', () => {
  it('sends no record of a task whose session was listed for a moment across a read made under a stamp that found it private', async () => {
    const m = await machine();
    m.records.put(member(1, { state: 'idle', access: 'private' }));
    m.records.put(member(2, { state: 'idle', access: 'private' }));
    m.source.tasks = [printed(1, { asker: sid(1), title: 'Momentary title' })];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.list(TASK_KIND)?.status.private[0]?.count === 1, 'the count');
    await d.idle();
    const list = m.hub.hold('list', TASK_KIND);
    let armed = true;
    m.source.onWhole = () => {
      if (!armed) return;
      armed = false;
      m.records.put(member(1, { state: 'idle' })); // listed while sminos task list runs
    };
    m.source.replace(); // a write of the board: a stamp, private, and a read made under it
    await list.reached;
    m.records.put(member(1, { state: 'idle', access: 'private' })); // private again before anything more is sent
    list.release();
    await until(() => m.hub.list(TASK_KIND)?.status.private[0]?.count === 1 && heldIds(m.hub).length === 0, 'the count again');
    await d.idle();
    expect(sentAs(m.hub, 'records')).not.toContain('Momentary title');
    expect(heldIds(m.hub)).toEqual([]);
  });

  it('sends nothing of a board written while sminos task list ran: the next list is read from the board as written', async () => {
    const m = await machine();
    sessions(m);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null, 'the empty list');
    await d.idle();
    const running = gate();
    const reached = gate();
    m.source.wholeGate = running.promise;
    m.source.onWhole = () => reached.open();
    m.source.tasks = [printed(1, { asker: sid(1), title: 'Written over title' })];
    m.source.replace();
    await reached.promise; // the reader has read the board: t1, its outcomes going to a listed session
    m.source.tasks = [printed(1, { asker: sid(1), target: sid(2), title: 'Written over title' })]; // written: they go to a private one now
    m.source.wholeGate = null;
    m.source.onWhole = null;
    m.source.replace();
    running.open();
    await until(() => m.hub.list(TASK_KIND)?.status.private[0]?.count === 1, 'the count');
    await d.idle();
    expect(sentAs(m.hub, 'list')).not.toContain('"t1"');
    expect(sentAs(m.hub, 'records')).not.toContain('Written over title');
  });
  // The M3 re-review's Critical: a link's end leaves the old pass's `sminos task list` running. The board's service
  // hands a call that arrives meanwhile a command begun after it; this source is weaker (`shares`: it hands the running
  // command's answer), which is what the kind's own guard, one `whole()` at a time, must hold against
  it('sends nothing, on a new link, of a board answer whose command began before the board was written, from a source that shares a running command’s answer', async () => {
    const m = await machine();
    sessions(m);
    m.source.shares = true;
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null, 'the empty list');
    await d.idle();
    const running = gate();
    const reached = gate();
    m.source.wholeGate = running.promise;
    m.source.onWhole = () => reached.open();
    m.source.tasks = [printed(1, { asker: sid(1), title: 'Answer of an older command' })];
    m.source.replace();
    await reached.promise; // the old link's pass: its command has read t1, its outcomes going to a listed session
    m.source.onWhole = null;
    m.source.wholeGate = null;
    m.source.tasks = [printed(1, { asker: sid(1), target: sid(2), title: 'Answer of an older command' })]; // written: to a private one
    m.source.replace();
    const stamps = m.source.calls.stamp;
    d.drop(); // the link ends; its pass is left running
    d.connect(); // the new link's pass stamps the board as written, and reads
    await until(() => m.source.calls.stamp > stamps, 'the new link’s stamp');
    await sleep(30); // its read reaches the board, which the old command still holds
    running.open();
    const link = m.hub.link;
    await until(() => m.hub.calls('list').some((call) => (call.body as { link: number }).link === link), 'a list on the new link');
    await d.idle();
    expect(sentAs(m.hub, 'list')).not.toContain('"t1"');
    expect(sentAs(m.hub, 'records')).not.toContain('Answer of an older command');
    expect(m.hub.list(TASK_KIND)!.status.private[0]!.count).toBe(1);
  });
});

describe('clause 12: the switch', () => {
  it('sends an empty list that says off once the kind is off after a sync, and asks the source for nothing', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(1, { asker: sid(1) })];
    const on = m.start();
    m.records.link();
    on.d.connect();
    await until(() => heldIds(m.hub).length === 1, 'the task held');
    await on.d.idle();
    await on.stop();
    const calls = { ...m.source.calls };
    const off = m.start(false);
    m.records.link();
    off.d.connect();
    await until(() => m.hub.list(TASK_KIND)?.status.on === false, 'the list that says off');
    expect(heldIds(m.hub)).toEqual([]);
    expect(m.hub.list(TASK_KIND)).toMatchObject({ form: 'whole', entries: [], status: { on: false, set: null, private: [] } });
    expect(m.source.calls).toEqual(calls);
  });
});

describe('a quiet machine (T6)', () => {
  it('sends its kept list on a new link from a second engine over the same state, asking the source for nothing that loads the spine', async () => {
    const m = await machine();
    sessions(m);
    const picture = m.source.hold(named('screen.png', 'a picture'));
    m.source.tasks = [printed(1, { asker: sid(1), files: [picture] })];
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => m.hub.records(TASK_KIND).some((r) => r.whole), 'the task held whole');
    await first.d.idle();
    await first.stop();
    const spine = m.source.spineCalls;
    const lists = m.hub.calls('list').length;
    const second = m.start();
    m.records.link(); // sminos restates its sessions to the new daemon
    second.d.connect();
    await until(() => m.hub.calls('list').length > lists, 'the kept list sent');
    await second.d.idle();
    expect(m.source.spineCalls).toBe(spine);
    expect(heldIds(m.hub)).toEqual(['t1']);
  });

  it('reads nothing for an hour of sessions going between work and waiting, slow passes among it, and once for a session that stops or moves', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(1, { asker: sid(1) })];
    const clock = { now: Date.now() };
    const { d, kind } = m.start(true, { now: () => clock.now, pollMs: 25 });
    m.records.link();
    d.connect();
    await until(() => heldIds(m.hub).length === 1, 'the task held');
    await d.idle();
    const reads = m.source.calls.whole;
    const stamps = m.source.calls.stamp;
    const stamp = await kind.stamp();
    // an hour on the injected clock, a minute a step, the engine's slow pass crossing it
    for (let minute = 0; minute < 60; minute++) {
      clock.now += 60_000;
      m.records.put(member(1, { state: minute % 2 === 0 ? 'working' : 'waiting' }));
      await sleep(30);
    }
    await d.idle();
    expect(m.source.calls.stamp - stamps).toBeGreaterThan(20); // the slow passes asked the stamp
    expect(m.source.calls.whole).toBe(reads);
    expect(await kind.stamp()).toBe(stamp);
    m.records.put(member(1, { state: 'stopped' }));
    await until(() => m.source.calls.whole === reads + 1, 'one read');
    await d.idle();
    m.records.put(member(1, { state: 'stopped', project: 'elsewhere' }));
    await until(() => m.source.calls.whole === reads + 2, 'one read more');
    await d.idle();
    expect(m.source.calls.whole).toBe(reads + 2);
  });

  it('sends no list before sminos restated its sessions, and the hub’s copy stands', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(1, { asker: sid(1) })];
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => heldIds(m.hub).length === 1, 'the task held');
    await first.d.idle();
    await first.stop();
    const lists = m.hub.calls('list').length;
    m.source.replace(); // a change while the daemon was stopped
    const second = m.start(); // sminos has not restated to this daemon yet
    second.d.connect();
    await second.d.idle();
    expect(m.hub.calls('list').length).toBe(lists);
    expect(heldIds(m.hub)).toEqual(['t1']);
    expect(m.source.calls.whole).toBe(1);
  });

  it('sends no list where the board cannot be read', async () => {
    const m = await machine();
    sessions(m);
    m.source.tasks = [printed(1, { asker: sid(1) })];
    m.source.failing.add('whole');
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.source.calls.whole > 0, 'a read');
    await d.idle();
    expect(m.hub.calls('list')).toEqual([]);
    expect(m.lines.filter((line) => line.includes('could not read the board'))).toHaveLength(1);
  });

  it('keeps no copy of a file in its scratch once it is sent and the daemon stops', async () => {
    const m = await machine();
    sessions(m);
    const picture = m.source.hold(named('screen.png', 'a picture'));
    m.source.tasks = [printed(1, { asker: sid(1), files: [picture] })];
    const { d, stop } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.records(TASK_KIND).some((r) => r.whole), 'the task held whole');
    await d.idle();
    await stop();
    expect(fs.readdirSync(join(m.stateDir, 'store-task-files'))).toEqual([]);
  });
});

describe('H5’s M6: the status says what waits, through the engine', () => {
  it('sends `waits` on a link whose hub reads it, and the list of before, byte for byte, once it does not', async () => {
    const m = await machine();
    sessions(m);
    m.source.set = 8;
    m.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) }), printed(3, { asker: sid(1), deferred: { until: '2027-01-05', at: '2026-12-01T10:00:00.000Z', seq: 3, text: '', outcome: 'outcome-1' } })];
    const { d, kind } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.list(TASK_KIND) !== null, 'the list');
    await d.idle();
    /** The last list sent, whole, as its JSON, less its link and its number, which move. */
    const listText = () => {
      const { link, list, ...rest } = m.hub.calls('list').at(-1)!.body as Record<string, unknown>;
      expect([typeof link, typeof list]).toEqual(['number', 'number']);
      return JSON.stringify(rest);
    };
    const before = listText();
    expect(before).not.toContain('waits');
    m.hubReads.waits = true;
    kind.hubMoved();
    await until(() => m.hub.list(TASK_KIND)?.status.waits !== undefined, 'the list that says what waits');
    expect(m.hub.list(TASK_KIND)!.status.waits).toEqual([{ owners: [OWNER], count: 2 }]);
    m.hubReads.waits = false;
    kind.hubMoved();
    await until(() => m.hub.list(TASK_KIND)?.status.waits === undefined, 'the list of before');
    expect(listText()).toBe(before);
  });

  it('makes a valid list, its record and no `waits`, for a machine of more owners than an owner set may name', async () => {
    const m = await machine();
    sessions(m);
    const owners = Array.from({ length: STORE_OWNERS_MAX + 1 }, (_, i) => i.toString(16).padStart(32, '0'));
    m.owners.value = owners;
    m.hubReads.waits = true;
    m.source.tasks = [printed(1, { asker: sid(1) })];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => heldIds(m.hub).length === 1, 'the record held');
    expect(heldIds(m.hub)).toEqual(['t1']);
    expect(m.hub.list(TASK_KIND)!.status).toEqual({ on: true, readOnly: false, set: 7, private: [] });
  });
});

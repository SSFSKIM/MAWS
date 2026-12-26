// The board's kind syncing (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, M3; what a double can show of
// clauses 2, 3, 8 and 9, and M3's "What it proves"): the store's engine as the endpoint builds it, over a real state
// directory, given the `task` kind over the scripted source (task-source.ts) and the endpoint's records as Fleet View's
// suites script them (fleet-support.ts). "The hub holds" is read from H2's double. What a member is served and what is
// pushed are the real hub's, at M5.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { taskNoticeId, TASK_KIND, type TaskBody } from '@shared/task-store/records';
import type { TaskSource } from '@shared/task-store/source';
import { taskKind } from '../../src/endpoint/tasks/kind';
import type { SpineRoot } from '../../src/services/spine-root';
import { taskSource } from '../../src/mawsd/task-store-seam';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';
import { app, FakeRecords, member, OWNER, sid } from './fleet-support';
import { FakeTaskSource, named, printed } from './task-source';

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
  /** `pollMs`: the engine's slow pass (an hour, unless a test sets it); `source`: another than the scripted one. */
  const start = (options: { pollMs?: number; source?: TaskSource } = {}) => {
    let d: ReturnType<typeof daemon> | null = null;
    const kind = taskKind({
      source: options.source ?? source,
      on: true,
      timing: { linkWaitMs: 100 },
      records,
      machineOwners: () => ({ owners: Promise.resolve([OWNER]), stands: () => true }),
      readOnly: () => false,
      scratch: () => d!.state.current.subdirectory('store-task-files'),
      now: Date.now,
      log: () => {},
      hubReads: () => false,
    });
    kind.start();
    d = daemon(stateDir, hub, [kind], options.pollMs === undefined ? {} : { timing: { pollMs: options.pollMs } });
    const stop = async () => {
      kind.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    return { d, stop };
  };
  return { hub, records, source, start };
}
type Machine = Awaited<ReturnType<typeof machine>>;

const held = (hub: StoreHub) => hub.records(TASK_KIND).map((r) => r.record);
const heldIds = (hub: StoreHub) => held(hub).map((r) => r.envelope.id);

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

describe('clause 8: every session’s tasks, for the machine’s owners alone', () => {
  it('sends a private session’s and an unrecorded session’s tasks like any other, with their files and their notices, each the machine’s owners’; a session turning private takes nothing away', async () => {
    const m = await machine();
    sessions(m);
    const secret = m.source.hold(named('secret.png', 'a private session’s picture'));
    m.source.tasks = [
      printed(1, { asker: sid(1), title: 'Listed asker title' }),
      printed(2, { asker: sid(2), title: 'Private asker title', files: [secret] }),
      printed(3, { asker: sid(9), title: 'Unheld asker title' }),
      printed(4, { asker: sid(1), target: sid(2), title: 'Private target title' }),
    ];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.hub.records(TASK_KIND).filter((r) => r.whole).length === 4, 'the four held whole');
    expect(held(m.hub).map((r) => r.envelope.whose)).toEqual(Array.from({ length: 4 }, () => ({ of: 'machine' })));
    expect(held(m.hub).find((r) => r.envelope.id === 't2')!.envelope.notice).toEqual({ id: taskNoticeId('t2', 1), line: 'Private asker title' });
    expect(m.hub.files.get(secret.id as never)!.toString()).toBe('a private session’s picture');
    expect(m.hub.list(TASK_KIND)!.status.private).toEqual([]);
    await d.idle();
    const reads = m.source.calls.whole;
    m.records.put(member(1, { state: 'idle', access: 'private' }));
    await d.idle();
    expect(m.source.calls.whole).toBe(reads); // whose a task is turns on no session
    expect(heldIds(m.hub).sort()).toEqual(['t1', 't2', 't3', 't4']);
  });
});

// The hosted store's H8 (T1; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md; the composite's section 9): over
// mawsd's own seam and a sminos home on the disk, whose board's service prints an outcome's `delivery` from the receipt
describe('a delivery that writes nothing of the board', () => {
  it('reaches the hub from sminos’s receipt alone, by one read more, and by none before or after it', async () => {
    const m = await machine();
    sessions(m);
    const home = scratch(cleanups as Array<() => void>);
    fs.mkdirSync(join(home, 'tasks'), { recursive: true });
    fs.writeFileSync(join(home, 'tasks', 'state.json'), '{"v":1}');
    const store = () => fs.statSync(join(home, 'tasks', 'state.json'), { bigint: true });
    const before = store();
    const delivered = join(home, 'projects', 'project-one', 'delivered');
    fs.mkdirSync(delivered, { recursive: true });
    const receipt = join(delivered, `${sid(1)}.notices.json`);
    const AT = '2026-12-05T10:00:00.000Z';
    const outcome = () => ({ key: 't1.1', kind: 'comment', seq: 1, files: [], delivery: fs.existsSync(receipt) ? { state: 'delivered', at: AT, answer: 'sent' } : { state: 'owed', at: null, answer: 'queued' } });
    let reads = 0;
    const taskBoard = {
      whole: async () => {
        reads += 1;
        return { ok: true, seq: 1, set: 11, tasks: [printed(1, { asker: sid(1), outcomes: [outcome()] })] };
      },
    };
    const spine = { ensure: async () => ({ taskBoard, taskBoardHome: async () => home }) as unknown as SpineRoot };
    const source = taskSource(spine, { home: async () => home, boardOn: async () => true, wakeOn: async () => false, profile: home, today: () => '2026-12-05' });
    const states = () => held(m.hub).map((r) => ((r.body as TaskBody).task as { outcomes: Array<{ delivery: { state: string } }> }).outcomes[0]!.delivery.state);
    const { d } = m.start({ source, pollMs: 50 });
    m.records.link();
    d.connect();
    await until(() => states()[0] === 'owed', 'the first sync, the outcome owed');
    await d.idle();
    await sleep(150); // slow passes over a quiet machine
    expect(reads).toBe(1);
    // sminos delivers: its delivery record and its receipt, each replaced whole; no byte of the board moves
    fs.writeFileSync(join(delivered, `${sid(1)}.json`), '{}');
    fs.writeFileSync(join(delivered, '.tmp-1'), JSON.stringify({ v: 1, notices: { w1: { '4': { outcome: 'sent', at: AT } } } }));
    fs.renameSync(join(delivered, '.tmp-1'), receipt);
    await until(() => states()[0] === 'delivered', 'the delivery on the hub');
    await d.idle();
    await sleep(150);
    expect(reads).toBe(2);
    expect(store()).toEqual(before);
  });
});

// The hosted store's H8 (Q1): another machine's app draws a blocking task on its target's row, which for a session MAWS
// runs goes by MAWS's own id
describe('the MAWS session a task’s target runs as', () => {
  it('is in the body once the session is joined, follows the join, and is absent for a target MAWS does not run', async () => {
    const m = await machine();
    m.records.put(member(1, { state: 'idle', lane: 'B' }));
    m.records.put(member(2, { state: 'idle' }));
    m.source.tasks = [printed(1, { asker: sid(1) }), printed(2, { asker: sid(2) })];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => heldIds(m.hub).length === 2, 'both tasks');
    const targets = () => Object.fromEntries(held(m.hub).map((r) => [r.envelope.id, (r.body as TaskBody).targetAppSessionId]));
    expect(targets()).toEqual({ t1: undefined, t2: undefined });
    m.records.join(sid(1), app(1));
    await until(() => targets().t1 === app(1), 'the join');
    m.records.join(sid(1), app(2));
    await until(() => targets().t1 === app(2), 'the join moved');
    expect(targets().t2).toBeUndefined();
    await d.idle();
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
});

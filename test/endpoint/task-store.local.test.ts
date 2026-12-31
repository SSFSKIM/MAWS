// The hosted store's H3 acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md,
// M5; its Acceptance, clauses 2, 3 and 5): built `mawsd` daemons with `MAWS_STORE_TASKS=1`, enrolled and listed on desk-hub's
// Worker in Miniflare with the store on (miniflare-hub.ts), the board's stand-in as each one's sminos and sminos's side of
// RL10 restating the sessions the suite holds (task-machine.ts), and the store's scripted member in front
// (apps/desk-hub/test/support/store-member.ts), which reads through the member routes, presses as the MAWS app does, and
// holds a store subscription of its browser that reads tasks, whose pushes the hub keeps for the suite.
//
// "Stopped" is the daemon's process ended; "killed" is it ended at the stand-in's barrier, between the door's application
// and MAWS hearing of it. Each press carries a line of a pinned step, which the stand-in's door replays; what an agent or an
// asker does is the suite writing the store. Pushes are counted as deliveries to the suite's subscription, whatever they
// name; the hub gives no signal that its pushes are done, so a count is read once the machine's uploads have gone quiet and
// a beat more. The other clauses are held by the machine's side on the hub's double (task-sync.test.ts, task-presses.test.ts,
// store-link.test.ts) and by the hub's own suites (apps/desk-hub/test/store-*.test.ts); clause 4 is also
// store-app.local.test.ts's. Skipped without a build, as the endpoint's process scene is; class 1a builds first. The Task
// Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): clause 2's task also links a
// log, whose copy reaches the hub with its files, through the real seam, and comes back whole.
//
// H5's M6 (its acceptance 14): the push to the owner carries `waiting`, the open blocking tasks under no deferral that the
// `task` lists of the machines they own say; each case's machines leave the org at its end, as an admin retires a machine,
// so a later case's count is its own machines' alone. H8's T7 has a case of a deferral set before a press on another arrived.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeStoreRequest, isStorePush, keyId, storeFilePath, storeIndexPath, storeRecordsPath, type Hex64, type PressFate, type StoreIndex, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { deferLine } from '@shared/task-board/lines';
import { deferralShown } from '@shared/task-board/model';
import { TASK_KIND, taskNoticeId, type TaskBody } from '@shared/task-store/records';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { boardStep, TASK_BOARD_FIXTURES } from '../support/task-board-records';
import { MAWSD, sleep, until, writeFakeTailnet } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { PIN_ASKER, pinStore, TaskMachine, type BoardFile, type BoardStore, type BoardTask } from './task-machine';

vi.setConfig({ testTimeout: 8 * 60_000, hookTimeout: 180_000 });

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine; their browser's store subscription reads tasks. */
let owner: StoreMember;
let phone: UserAgent;
const machines: TaskMachine[] = [];
let made = 0;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-task-store-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  expect((await owner.signIn()).status).toBe(200);
  phone = await userAgent('https://push.test/owner-tasks');
  const kept = await owner.browserFetch('/api/store/push', { method: 'PUT', body: { v: 1, endpoint: phone.endpoint, keys: phone.keys, kinds: [TASK_KIND] } });
  expect(kept).toMatchObject({ status: 200, body: { v: 1 } });
});

afterEach(async () => {
  const done = machines.splice(0);
  for (const t of done) await t.machine.dispose();
  // H5's M6: retired as an admin retires a machine, so the hub asks it no more for a push's count
  const refs = new Set(done.map((t) => t.ref).filter((ref) => ref !== ''));
  const listed = org?.head.state.machines.filter((m) => refs.has(m.ref)) ?? [];
  if (listed.length === 0) return;
  const retired = await Promise.all(listed.map(async ({ ref, pub }) => ({ keyId: await keyId(pub), pub, notAfter: new Date().toISOString(), holder: { machine: ref } })));
  await org.accept((s) => {
    s.retired.push(...retired);
    s.machines = s.machines.filter((m) => !refs.has(m.ref));
  });
});

afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

// --- the scene ----------------------------------------------------------------------------------------------------

/** The owner's machine, whose sminos holds the pin's asker and whose board is `store`, started and enrolled, sminos linked. */
async function machine(base: string, store: BoardStore, prepare: (t: TaskMachine) => void = () => {}): Promise<TaskMachine> {
  const t = await TaskMachine.create(scratch, preload, hub, `${base}-${++made}`);
  machines.push(t);
  onTestFailed(() => void process.stdout.write(`--- ${t.name}'s mawsd log\n${t.machine.log()}\n--- what its stand-in heard\n${t.heard().map((call) => call.argv.join(' ')).join('\n')}\n`));
  t.machine.put({ session: PIN_ASKER, alias: 'asker', owners: ['@machine'] });
  t.write(store);
  prepare(t);
  await t.machine.start();
  await t.machine.enroll(org, [owner.id]);
  return t;
}

/** A store holding `tasks`, its other members as a step's. */
const storeOf = (tasks: BoardTask[], from: BoardStore = pinStore('done-current', 'before')): BoardStore => ({ ...from, nextId: Math.max(from.nextId, ...tasks.map((task) => Number(task.id.slice(1)) + 1)), tasks: Object.fromEntries(tasks.map((task) => [task.id, task])) });

/** A task of the pin made another: `fields` over it. */
const taskFrom = (task: BoardTask, fields: Partial<BoardTask>): BoardTask => ({ ...structuredClone(task), ...fields });

type Copy = { index: StoreIndex; entry: StoreIndexKind | undefined; tasks: Map<string, StoreRead> };

/**
 * What `member` reads of machine `t`'s tasks: the index and every task record it names, read again where a list arrived
 * between the two reads (a record the index named and the read no longer serves), a few times at most.
 */
async function copyOf(member: StoreMember, t: TaskMachine): Promise<Copy> {
  let missing: string[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const answer = await member.appFetch(storeIndexPath(t.ref));
    if (answer.status !== 200) throw new Error(`the index: ${answer.status} ${JSON.stringify(answer.body)}`);
    const index = answer.body as StoreIndex;
    const entry = index.kinds.find((k) => k.kind === TASK_KIND);
    const ids = entry?.form === 'whole' ? entry.records.map((r) => r.id) : [];
    const tasks = await readIds(member, t, ids);
    if (tasks.size === ids.length) return { index, entry, tasks };
    missing = ids.filter((id) => !tasks.has(id));
    await sleep(200);
  }
  throw new Error(`${t.name}'s index kept naming records it does not serve: ${missing.join(', ')}`);
}

async function readIds(member: StoreMember, t: TaskMachine, ids: string[]): Promise<Map<string, StoreRead>> {
  if (ids.length === 0) return new Map();
  const answer = await member.appFetch(storeRecordsPath(t.ref), { body: { v: 1, kind: TASK_KIND, ids } });
  if (answer.status !== 200) throw new Error(`the records: ${answer.status} ${JSON.stringify(answer.body)}`);
  return new Map((answer.body.records as StoreRead[]).map((r) => [r.envelope.id, r]));
}

/** What the suite reads of a task a body holds, as the reader printed it. */
type PrintedTask = { id: string; state: string; revision: number; title: string; comments: Array<Record<string, unknown>>; outcomes: Array<Record<string, unknown>>; deferred: { outcome: string } | null; reopens: Array<Record<string, unknown>>; files: BoardFile[]; closed: { at: string } | null };
const bodyOf = (read: StoreRead | undefined) => read?.body as TaskBody | undefined;
const taskOf = (copy: Copy, id: string) => bodyOf(copy.tasks.get(id))?.task as PrintedTask | undefined;
/** The owner's copy of `t` once `check` takes it. */
const copyWhen = (t: TaskMachine, check: (copy: Copy) => boolean, what: string) =>
  until(async () => ((copy) => (check(copy) ? copy : null))(await copyOf(owner, t)), what);

/** A file of a task as the app reads it: its status, its type and its bytes. */
async function fileOf(t: TaskMachine, sha256: string, record: string): Promise<{ status: number; type: string | null; bytes: Buffer }> {
  const path = storeFilePath(t.ref, sha256 as Hex64, { kind: TASK_KIND, record });
  const proof = await owner.proof({ method: 'GET', path, body: null });
  const response = await hub.fetchAs(owner.email, path, { headers: { 'X-Store-Request': encodeStoreRequest(proof) } });
  return { status: response.status, type: response.headers.get('content-type'), bytes: Buffer.from(await response.arrayBuffer()) };
}

/** Waits until `t` uploads nothing more for `quietMs`: the sync's passes have settled. */
async function settled(t: TaskMachine, quietMs = 4_000): Promise<void> {
  let count = -1;
  let since = Date.now();
  await until(() => {
    if (t.machine.proxy.bodies.length !== count) {
      count = t.machine.proxy.bodies.length;
      since = Date.now();
    }
    return Date.now() - since >= quietMs;
  }, `${t.name}'s uploads settled`);
}

// --- pushes -------------------------------------------------------------------------------------------------------

const pushed: Array<Record<string, unknown>> = [];
let decrypted = 0;

/** How many pushes were delivered to the suite's subscription, whatever they name. */
const deliveries = () => hub.pushes.filter((p) => p.endpoint === phone.endpoint).length;

/** What the owner's subscription was pushed for machine `t`, as its user agent decrypts it. */
async function pushesFor(t: TaskMachine): Promise<Array<Record<string, unknown>>> {
  while (decrypted < hub.pushes.length) {
    const push = hub.pushes[decrypted++]!;
    if (push.endpoint !== phone.endpoint) continue;
    const payload = JSON.parse(new TextDecoder().decode(await decrypt(phone, push.body))) as Record<string, unknown>;
    expect(isStorePush(payload), JSON.stringify(payload)).toBe(true);
    pushed.push(payload);
  }
  return pushed.filter((p) => p.machine === t.ref);
}

/**
 * The push of a task's notice, as the hosted site's worker reads it; `waiting` the owner's count it carries (H5's M6): the
 * open blocking tasks of the machines the owner owns, as their lists said at the push.
 */
const noticePush = (t: TaskMachine, record: string, opening: number, line: string, waiting: number) => ({
  v: 1,
  store: 'notice',
  machine: t.ref,
  name: t.name,
  kind: TASK_KIND,
  record,
  notice: taskNoticeId(record, opening),
  line,
  session: null,
  waiting,
});
/** The `task` lists machine `t` sent, in order. */
const taskLists = (t: TaskMachine) =>
  t.machine.proxy.bodies
    .filter((b) => b.path === '/machine/store/list')
    .map((b) => JSON.parse(b.body) as { kind: string; status: Record<string, unknown> })
    .filter((l) => l.kind === TASK_KIND);

/** The pushes delivered since `mark`, read once `t`'s uploads went quiet and a beat more (the hub signals no end of its pushes). */
async function deliveredSince(t: TaskMachine, mark: number): Promise<number> {
  await settled(t);
  await sleep(2_000);
  return deliveries() - mark;
}

/** Waits for `count` deliveries since `mark`, then checks no more come. */
async function delivered(t: TaskMachine, mark: number, count: number, what: string): Promise<void> {
  await until(() => deliveries() - mark >= count, what);
  expect(await deliveredSince(t, mark), what).toBe(count);
}

// --- presses ------------------------------------------------------------------------------------------------------

/** The pinned step's line under a new key, its members in the step's order. */
const pinLine = (step: string): Record<string, unknown> & { key: string } => ({ ...(JSON.parse(boardStep(step).stdin!) as Record<string, unknown>), key: crypto.randomUUID() });
/** The step's verdict, its key the line's. */
const verdictOf = (step: string, key: string) => ({ ...(JSON.parse(boardStep(step).stdout.trim()) as Record<string, unknown>), key });

/** A press of kind `task` carrying `line` for its task, by `member`'s Mac, sent as the app sends it; its key. */
async function press(member: StoreMember, t: TaskMachine, line: Record<string, unknown>): Promise<string> {
  const signed = await member.press('mac', t.ref, { kind: TASK_KIND, record: line.task as string, bound: null, bytes: [], lines: [line as never] });
  const sent = await member.send('app', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return signed.key;
}

async function fate(member: StoreMember, t: TaskMachine, key: string): Promise<PressFate> {
  const answer = await member.fate('app', t.ref, key);
  if (answer.status !== 200) throw new Error(`the fate: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body.fate as PressFate;
}

const isAnswered = (f: PressFate) => 'receipt' in f || 'refusal' in f || 'end' in f;
const answered = (member: StoreMember, t: TaskMachine, key: string) => until(async () => ((f) => (isAnswered(f) ? f : null))(await fate(member, t, key)), `press ${key} answered`);
const receipt = (f: PressFate) => ('receipt' in f ? f.receipt : f);
const handed = (line: Record<string, unknown>) => `${JSON.stringify(line)}\n`;
/** What the door was handed, each line less the time the hub recorded its press, which the machine adds (H8's T7). */
const handedOf = (t: TaskMachine): string[] =>
  t.acts().map((text) => {
    const { press, ...line } = JSON.parse(text) as { press?: { at: string }; [field: string]: unknown };
    expect(new Date(press!.at).toISOString()).toBe(press!.at);
    return handed(line);
  });

// --- the clauses --------------------------------------------------------------------------------------------------

describe.skipIf(!existsSync(MAWSD))('the hosted store’s H3 on the hub’s local runtime', () => {
  it('2 and 3: a blocking task reaches the hub with its files and one push, and is read while its Mac sleeps', async () => {
    const PIN = pinStore('comment-with-a-file', 'before'); // t1 open blocking, a picture and a video of its own
    // Nothing open: one closed task, with a comment (and its picture), an outcome and a reopen
    const closed = taskFrom(pinStore('reopen-a-done', 'after').tasks.t1!, {
      id: 't5',
      born: 5,
      title: 'Read the console’s audit log',
      state: 'done',
      closed: pinStore('done-current', 'after').tasks.t1!.closed,
      comments: pinStore('comment-with-a-file', 'after').tasks.t1!.comments,
    });
    const t = await machine('tasks-notice', storeOf([closed], PIN), (m) => m.pinFiles('comment-with-a-file', 'after'));
    const first = await copyWhen(t, (c) => c.tasks.has('t5'), 'the first sync');
    expect([...first.tasks.keys()]).toEqual(['t5']);
    await settled(t); // a kind's first sync announces nothing: the task below comes after it

    // 2: the blocking task is assigned, with its picture and its video, and a log its body links (B9), copied as the
    // board copies a linked file: text, longer than a page of the source's reads
    const log = Buffer.alloc(2.5 * 1024 * 1024, 'a log line\n');
    const linkedLog = t.linked(log, 'run.log', 'text/plain', '2026-11-27T16:00:00.000Z');
    const mark = deliveries();
    t.write(storeOf([{ ...PIN.tasks.t1!, links: [linkedLog] }, closed], PIN));
    const assigned = await copyWhen(t, (c) => c.tasks.has('t1'), 'the blocking task read');
    const read = assigned.tasks.get('t1')!;
    expect(bodyOf(read)).toEqual({ v: 1, task: t.printedTask('t1'), wakesMaws: false, takesFiles: true, takesDismiss: true }); // set 12, with a door that takes files and a dismissal
    expect(read.envelope).toMatchObject({ kind: TASK_KIND, id: 't1', whose: { of: 'machine' }, lapses: null });
    const files = PIN.tasks.t1!.files as BoardFile[];
    const bytesOf = (f: BoardFile) => readFileSync(join(TASK_BOARD_FIXTURES, 'comment-with-a-file', 'before', 'tasks', 'files', `${f.id}${f.kind === 'image/png' ? '.png' : '.mp4'}`));
    expect(files.map((f) => f.kind)).toEqual(['image/png', 'video/mp4']);
    for (const f of files) {
      const got = await fileOf(t, f.id, 't1');
      expect({ status: got.status, type: got.type }, f.name).toEqual({ status: 200, type: f.kind });
      expect(got.bytes.equals(bytesOf(f)), f.name).toBe(true);
    }
    const copy = await fileOf(t, linkedLog.id, 't1'); // through the seam's `linked`: the hub serves none of the seven as plain bytes
    expect({ status: copy.status, type: copy.type }).toEqual({ status: 200, type: 'application/octet-stream' });
    expect(copy.bytes.equals(log)).toBe(true);
    await delivered(t, mark, 1, 'the blocking task’s push');
    expect(await pushesFor(t)).toEqual([noticePush(t, 't1', 1, 'Log in to the console', 1)]);
    // H5's M6: the list says what waits on the machine's owners, and the push carries the owner's part of it
    expect(taskLists(t).at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 1 }]);

    // 3: the daemon stopped, the member reads the open task and the closed one as the reader printed them, the picture's
    // bytes, and the hub's time of the machine's last sync
    const before = await copyOf(owner, t);
    const lastCall = t.machine.proxy.bodies.at(-1)!.at;
    await t.machine.stop();
    const stopped = Date.now();
    const asleep = await copyOf(owner, t);
    for (const id of ['t1', 't5']) {
      expect(asleep.tasks.get(id)!.digest, id).toBe(before.tasks.get(id)!.digest);
      expect(bodyOf(asleep.tasks.get(id))!.task, id).toEqual(t.printedTask(id));
    }
    expect(taskOf(asleep, 't1')!.state).toBe('open');
    expect(taskOf(asleep, 't5')).toMatchObject({ state: 'done', comments: [{ text: 'the page after step 2' }] });
    const picture = await fileOf(t, files[0]!.id, 't1');
    expect({ status: picture.status, type: picture.type }).toEqual({ status: 200, type: 'image/png' });
    expect(picture.bytes.equals(bytesOf(files[0]!))).toBe(true);
    expect(asleep.index.heard).not.toBeNull();
    const heard = Date.parse(asleep.index.heard!);
    expect(heard).toBeGreaterThanOrEqual(lastCall - 1_000); // the machine's last store call before it stopped
    expect(heard).toBeLessThanOrEqual(stopped);
  });

  it('H8’s 9: a Defer pressed on a card with no deferral that arrives after another deferral was set is `stale`, and the newer one stands', async () => {
    const t = await machine('tasks-deferral', pinStore('undefer-none-shown', 'before')); // t2 open, not deferred
    const deferredIn = (copy: Copy) => taskOf(copy, 't2')?.deferred;
    const shown = await copyWhen(t, (c) => deferredIn(c) === null, 'the task read with no deferral');

    // deferred on the Mac while its daemon is stopped, the owner's Defer pressed on the copy that shows none
    await t.machine.stop();
    t.write(pinStore('defer-over-none-shown', 'before'));
    t.stage('defer-over-none-shown');
    const defer = deferLine({ key: crypto.randomUUID(), task: 't2', revision: 1, text: '', until: '2099-12-10', wake: null, deferral: deferralShown(taskOf(shown, 't2') as never) });
    expect(defer).toMatchObject({ deferral: null });
    const deferKey = await press(owner, t, defer);
    await t.machine.start();
    expect(receipt(await answered(owner, t, deferKey))).toEqual({ v: 1, key: defer.key, act: 'defer', verdict: 'stale', task: 't2', revision: 1, state: 'open' });
    expect(t.store().tasks).toEqual(pinStore('defer-over-none-shown', 'before').tasks);
    await copyWhen(t, (c) => deferredIn(c)?.outcome === 't2.1', 'the deferral set meanwhile read');
    expect(handedOf(t)).toEqual([handed(defer)]);
  });

  it('5: killed after the door applied and before the hub confirmed, the press is handed again and answered the same, applied once', async () => {
    const t = await machine('tasks-once', pinStore('done-current', 'before'));
    await copyWhen(t, (c) => taskOf(c, 't1')?.revision === 2, 'the task read');
    t.stage('done-current');
    t.stage('same-line-twice');
    t.hold();
    const done = pinLine('done-current');
    const key = await press(owner, t, done);
    expect(await t.at()).toBe(done.key);
    const firstApplied = t.storeText();
    await t.machine.kill();
    t.release(); // the door's run prints to a daemon that is gone
    expect(isAnswered(await fate(owner, t, key))).toBe(false);
    await t.machine.start();
    expect(receipt(await answered(owner, t, key))).toEqual(verdictOf('done-current', done.key));
    expect(handedOf(t)).toEqual([handed(done), handed(done)]);
    expect(t.acts()[1]).toBe(t.acts()[0]); // handed again as the same text, the time of the press in it
    expect(t.storeText()).toBe(firstApplied); // the task as the first application left it
    expect(t.store().tasks.t1).toMatchObject({ state: 'done', outcomes: [{ kind: 'done' }] });
  });
});

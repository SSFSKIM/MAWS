// The hosted store's H3 acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md,
// M5; its Acceptance, clauses 2 to 12): built `mawsd` daemons with `MAWS_STORE_TASKS=1`, enrolled and listed on desk-hub's
// Worker in Miniflare with the store on (miniflare-hub.ts), the board's stand-in as each one's sminos and sminos's side of
// RL10 restating the sessions the suite holds, with their access (task-machine.ts), and the store's scripted member in
// front (apps/desk-hub/test/support/store-member.ts), which reads through the member routes, presses as the MAWS app does,
// and holds a store subscription of its browser that reads tasks, whose pushes the hub keeps for the suite.
//
// "Stopped" is the
// daemon's process ended; "killed" is it ended at the stand-in's barrier, between the door's application and MAWS
// hearing of it; "the hub stopped" is the machine's proxy refusing every connection. Each press carries a line of a
// pinned step, which the stand-in's door replays; what an agent or an asker does is the suite writing the store, from
// a step's store where one fits. A record that must be gone is asked for by its id. Pushes are counted as
// deliveries to the suite's subscription, whatever they name; the hub gives no signal that its pushes are done, so a
// count is read once the machine's uploads have gone quiet and a beat more. Clause 15 is
// the branch's diff and the board's, the sheet's and the endpoint's own suites, not this file. Skipped without a build,
// as the endpoint's process scene is; class 1a builds first. The Task Board's B9 (M2; docs/doperpowers/plans/
// 2026-12-06-task-board-b9-linked-files.md §51, J11): clause 2's task also links a log, whose copy reaches the hub with
// its files, through the real seam, and comes back whole.
//
// H5's M6 (its acceptance 14): the hub reads a status's `waits`, so each push to the owner carries `waiting`, the open
// blocking tasks under no deferral that the `task` lists of the machines they own say; each case's machines leave the
// org at its end, as an admin retires a machine, so a later case's count is its own machines' alone. One case keeps a hub
// whose welcome lists no `store-waits`, and its push is the payload of before, byte for byte. H8's T1 has a case of a
// delivery, which changes nothing of the board, and its T7 one of a deferral set before a press on another arrived (H8's 9).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encodeStoreRequest, isStorePush, keyId, storeFilePath, storeIndexPath, storeRecordsPath, type Hex64, type PressFate, type StoreIndex, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { deferLine, undeferLine } from '@shared/task-board/lines';
import { deferralShown } from '@shared/task-board/model';
import { TASK_KIND, taskNoticeId, type TaskBody } from '@shared/task-store/records';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { RawApp } from '../support/mawsd-scene';
import { boardStep, TASK_BOARD_FIXTURES } from '../support/task-board-records';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { PIN_ASKER, pinStore, TaskMachine, type BoardFile, type BoardStore, type BoardTask } from './task-machine';

vi.setConfig({ testTimeout: 8 * 60_000, hookTimeout: 180_000 });

const DAY_MS = 86_400_000;
const FILES = resolve(__dirname, '../fixtures/task-board/files'); // real media, apart from the pin's
/** Sessions of the scene beside the pin's asker. */
const UNRECORDED = '5eed0000-0000-4000-8000-0000000000b2';
const OTHERS = '5eed0000-0000-4000-8000-0000000000b4';

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine; their browser's store subscription reads tasks. */
let owner: StoreMember;
/** A member who owns no machine. */
let other: StoreMember;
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
  other = await StoreMember.join(org, 'other@example.test');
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

const held = (session: string, alias: string, fields: Partial<HeldMember> = {}): HeldMember => ({ session, alias, owners: ['@machine'], ...fields });
const asker = () => held(PIN_ASKER, 'asker');

/** A machine whose sminos holds `members` and whose board is `store`, started and enrolled with `owners`, sminos linked. */
async function machine(base: string, owners: string[], members: HeldMember[], store: BoardStore, prepare: (t: TaskMachine) => void = () => {}): Promise<TaskMachine> {
  const t = await TaskMachine.create(scratch, preload, hub, `${base}-${++made}`);
  machines.push(t);
  onTestFailed(() => void process.stdout.write(`--- ${t.name}'s mawsd log\n${t.machine.log()}\n--- what its stand-in heard\n${t.heard().map((call) => call.argv.join(' ')).join('\n')}\n`));
  for (const m of members) t.machine.put(m);
  t.write(store);
  prepare(t);
  await t.machine.start();
  await t.machine.enroll(org, owners);
  return t;
}

/** A store holding `tasks`, its other members as a step's. */
const storeOf = (tasks: BoardTask[], from: BoardStore = pinStore('done-current', 'before')): BoardStore => ({ ...from, nextId: Math.max(from.nextId, ...tasks.map((task) => Number(task.id.slice(1)) + 1)), tasks: Object.fromEntries(tasks.map((task) => [task.id, task])) });

/** A task of the pin made another: `fields` over it. */
const taskFrom = (task: BoardTask, fields: Partial<BoardTask>): BoardTask => ({ ...structuredClone(task), ...fields });
const askedBy = (task: BoardTask, session: string): Partial<BoardTask> => ({ askers: [{ ...(task.askers as Array<Record<string, unknown>>)[0], session }] });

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

/** That `member` is served no record of `t` under any of `ids`, asked by id. */
async function unread(member: StoreMember, t: TaskMachine, ids: string[], what: string): Promise<void> {
  expect([...(await readIds(member, t, ids)).keys()], what).toEqual([]);
}

/** What the suite reads of a task a body holds, as the reader printed it. */
type PrintedTask = { id: string; state: string; revision: number; title: string; comments: Array<Record<string, unknown>>; outcomes: Array<Record<string, unknown>>; deferred: { outcome: string } | null; reopens: Array<Record<string, unknown>>; files: BoardFile[]; closed: { at: string } | null };
const bodyOf = (read: StoreRead | undefined) => read?.body as TaskBody | undefined;
const taskOf = (copy: Copy, id: string) => bodyOf(copy.tasks.get(id))?.task as PrintedTask | undefined;
/** `member`'s copy of `t` (the owner's unless said) once `check` takes it. */
const copyWhen = (t: TaskMachine, check: (copy: Copy) => boolean, what: string, options: { ms?: number; member?: StoreMember } = {}) =>
  until(async () => ((copy) => (check(copy) ? copy : null))(await copyOf(options.member ?? owner, t)), what, options.ms ?? 60_000);

/** A file of a task as the app reads it: its status, its type and its bytes. */
async function fileOf(t: TaskMachine, sha256: string, record: string, member: StoreMember = owner): Promise<{ status: number; type: string | null; bytes: Buffer }> {
  const path = storeFilePath(t.ref, sha256 as Hex64, { kind: TASK_KIND, record });
  const proof = await member.proof({ method: 'GET', path, body: null });
  const response = await hub.fetchAs(member.email, path, { headers: { 'X-Store-Request': encodeStoreRequest(proof) } });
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

/** The link the hub took `t`'s task list on last. */
const listLink = async (t: TaskMachine) => (await hub.storeView(t.ref)).lists.find((l) => l.kind === TASK_KIND)?.link ?? null;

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
 * open blocking tasks of the machines the owner owns, as their lists said at the push; null for none.
 */
const noticePush = (t: TaskMachine, record: string, opening: number, line: string, waiting: number | null) => ({
  v: 1,
  store: 'notice',
  machine: t.ref,
  name: t.name,
  kind: TASK_KIND,
  record,
  notice: taskNoticeId(record, opening),
  line,
  session: null,
  ...(waiting === null ? {} : { waiting }),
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
/** A line no step holds, for a press the door is never handed. */
const doneLine = (task: string) => ({ v: 1, key: crypto.randomUUID(), act: 'done', task, revision: 1, text: 'done', wake: null });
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
const refusal = (f: PressFate) => ('refusal' in f ? { refusal: f.refusal, ...(f.detail === undefined ? {} : { detail: f.detail }) } : f);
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
  it('2, 3 and 10: a blocking task reaches the hub with its files and one push, is read while its Mac sleeps, and only a new opening or a turn to blocking pushes again', async () => {
    const PIN = pinStore('comment-with-a-file', 'before'); // t1 open blocking, a picture and a video of its own
    // A done the owner reopened: an outcome and a reopen, the task's opening still its first (T5)
    const history = pinStore('reopen-a-done', 'after').tasks.t1!;
    const withHistory = (task: BoardTask) => taskFrom(task, { outcomes: history.outcomes, reopens: history.reopens });
    // Nothing open: one closed task, with a comment (and its picture), an outcome and a reopen
    const closed = taskFrom(history, {
      id: 't5',
      born: 5,
      title: 'Read the console’s audit log',
      state: 'done',
      closed: pinStore('done-current', 'after').tasks.t1!.closed,
      comments: pinStore('comment-with-a-file', 'after').tasks.t1!.comments,
    });
    const start = deliveries();
    const t = await machine('tasks-notice', [owner.id], [asker()], storeOf([closed], PIN), (m) => m.pinFiles('comment-with-a-file', 'after'));
    const first = await copyWhen(t, (c) => c.tasks.has('t5'), 'the first sync');
    expect([...first.tasks.keys()]).toEqual(['t5']);
    expect(await deliveredSince(t, start)).toBe(0); // a kind's first sync announces nothing, and a closed task carries no notice

    // 2: the blocking task is assigned, with its picture and its video, and a log its body links (B9), copied as the
    // board copies a linked file: text, longer than a page of the source's reads
    const log = Buffer.alloc(2.5 * 1024 * 1024, 'a log line\n');
    const linkedLog = t.linked(log, 'run.log', 'text/plain', '2026-11-27T16:00:00.000Z');
    let mark = deliveries();
    t.write(storeOf([{ ...withHistory(PIN.tasks.t1!), links: [linkedLog] }, closed], PIN));
    const assigned = await copyWhen(t, (c) => c.tasks.has('t1'), 'the blocking task read');
    const read = assigned.tasks.get('t1')!;
    expect(bodyOf(read)).toEqual({ v: 1, task: t.printedTask('t1'), wakesMaws: false }); // the task as the reader printed it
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
    const blocking = noticePush(t, 't1', 1, 'Log in to the console', 1);
    expect(await pushesFor(t)).toEqual([blocking]);
    // H5's M6: the list says what waits on the machine's owners, and the push carries the owner's part of it
    expect(taskLists(t).at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 1 }]);

    // 10: a restart of the daemon: its kept list taken by the hub on the new link, and no push
    let link = await listLink(t);
    expect(link).not.toBeNull();
    mark = deliveries();
    await t.machine.stop();
    await t.machine.start();
    await until(async () => ((now) => now !== null && now > link!)(await listLink(t)), 'the kept list taken on the new link');
    expect(await deliveredSince(t, mark)).toBe(0);
    // 10: a second sync with nothing changed: the hub away a moment, the same list taken on the link after
    link = await listLink(t);
    expect(link).not.toBeNull();
    mark = deliveries();
    t.machine.proxy.cut();
    await sleep(2_000);
    t.machine.proxy.mend();
    await until(async () => ((now) => now !== null && now > link!)(await listLink(t)), 'the same list taken on a new link', 90_000);
    expect(await deliveredSince(t, mark)).toBe(0);
    // 10: an agent's comment, with a picture
    mark = deliveries();
    const commented = withHistory(pinStore('comment-with-a-file', 'after').tasks.t1!);
    t.write(storeOf([commented, closed], PIN));
    await copyWhen(t, (c) => taskOf(c, 't1')?.comments.length === 1, 'the agent’s comment read');
    expect(await deliveredSince(t, mark)).toBe(0);

    // 3: the daemon stopped, the member reads the open task and the closed one as the reader printed them, each with its
    // comments, outcomes and reopens, the picture's bytes, and the hub's time of the machine's last sync
    const before = await copyOf(owner, t);
    const lastCall = t.machine.proxy.bodies.at(-1)!.at;
    await t.machine.stop();
    const stopped = Date.now();
    const asleep = await copyOf(owner, t);
    for (const id of ['t1', 't5']) {
      expect(asleep.tasks.get(id)!.digest, id).toBe(before.tasks.get(id)!.digest);
      expect(bodyOf(asleep.tasks.get(id))!.task, id).toEqual(t.printedTask(id));
      const task = taskOf(asleep, id)!;
      expect({ comments: task.comments.length, outcomes: task.outcomes.length, reopens: task.reopens.length }, id).toEqual({ comments: 1, outcomes: 1, reopens: 1 });
    }
    expect(taskOf(asleep, 't1')).toMatchObject({ state: 'open', comments: [{ text: 'the page after step 2' }] });
    expect(taskOf(asleep, 't5')!.state).toBe('done');
    const picture = await fileOf(t, files[0]!.id, 't1');
    expect({ status: picture.status, type: picture.type }).toEqual({ status: 200, type: 'image/png' });
    expect(picture.bytes.equals(bytesOf(files[0]!))).toBe(true);
    expect(asleep.index.heard).not.toBeNull();
    const heard = Date.parse(asleep.index.heard!);
    expect(heard).toBeGreaterThanOrEqual(lastCall - 1_000); // the machine's last store call before it stopped
    expect(heard).toBeLessThanOrEqual(stopped);
    await sleep(3_000);
    expect((await copyOf(owner, t)).index.heard).toBe(asleep.index.heard);

    // 10: its asker's revise that leaves it blocking
    await t.machine.start();
    mark = deliveries();
    t.write(storeOf([taskFrom(commented, { revision: 2, title: pinStore('revise', 'after').tasks.t1!.title }), closed], PIN));
    await copyWhen(t, (c) => taskOf(c, 't1')?.revision === 2, 'the revise read');
    expect(await deliveredSince(t, mark)).toBe(0);
    // 10: the owner's comment, pressed from the store (the door's step leaves t1 and the pin's needed t2)
    mark = deliveries();
    t.stage('comment-by-the-human');
    const comment = pinLine('comment-by-the-human');
    expect(receipt(await answered(owner, t, await press(owner, t, comment)))).toEqual(verdictOf('comment-by-the-human', comment.key));
    await copyWhen(t, (c) => taskOf(c, 't1')?.outcomes[0]?.kind === 'comment' && c.tasks.has('t2'), 'the owner’s comment read');
    expect(await deliveredSince(t, mark)).toBe(0);
    // 10: a needed task its asker revises to blocking: one push
    mark = deliveries();
    const now = t.store();
    t.write({ ...now, tasks: { ...now.tasks, t2: { ...now.tasks.t2!, class: 'blocking', revision: 2 } } });
    await delivered(t, mark, 1, 'the push of a task revised to blocking');
    // 10: a done blocking task its asker reopens: one push, for its second opening
    mark = deliveries();
    t.write(pinStore('reopen', 'before'));
    await copyWhen(t, (c) => taskOf(c, 't1')?.state === 'done', 'the task done');
    expect(await deliveredSince(t, mark)).toBe(0);
    mark = deliveries();
    t.write(pinStore('reopen', 'after'));
    await copyWhen(t, (c) => taskOf(c, 't1')?.state === 'open' && taskOf(c, 't1')?.revision === 3, 'the asker’s reopen read');
    await delivered(t, mark, 1, 'the push of the asker’s reopen');
    // H5's M6: t1 and the revised t2 waited at the second push; the reopen's store holds t1 alone blocking
    expect(await pushesFor(t)).toEqual([blocking, noticePush(t, 't2', 1, 'Rotate the signing key', 2), noticePush(t, 't1', 2, pinStore('reopen', 'after').tasks.t1!.title, 1)]);
  });

  it('4, 6, 7 and 10: a press waits while the daemon is stopped and is applied once; a late one loses cleanly; a closed task is reopened from the copy, with no push', async () => {
    const seed = pinStore('revise', 'before'); // t1 open blocking at revision 1, t2 open needed
    const start = deliveries();
    const t = await machine('tasks-press', [owner.id], [asker()], storeOf([seed.tasks.t2!], seed));
    await copyWhen(t, (c) => c.tasks.has('t2'), 'the first sync');
    expect(await deliveredSince(t, start)).toBe(0);
    // the blocking task assigned after the first sync: its opening is pushed, so the reopen below meets a pushed notice
    let mark = deliveries();
    t.write(seed);
    await copyWhen(t, (c) => taskOf(c, 't1')?.revision === 1, 'the task at revision 1');
    await delivered(t, mark, 1, 'the assigned task’s push');
    const assigned = noticePush(t, 't1', 1, 'Log in to the console', 1);
    expect(await pushesFor(t)).toEqual([assigned]);

    // 6: its asker revises it while the daemon is stopped, and the owner presses a done at the revision the copy shows
    mark = deliveries();
    await t.machine.stop();
    t.write(pinStore('done-stale', 'before')); // t1 at revision 2, as the step's door finds it
    t.stage('done-stale');
    const unpressed = t.store();
    const stale = pinLine('done-stale');
    const staleKey = await press(owner, t, stale);
    expect(await fate(owner, t, staleKey)).toEqual({ key: staleKey, state: 'waiting' });
    await t.machine.start();
    expect(receipt(await answered(owner, t, staleKey))).toEqual(verdictOf('done-stale', stale.key));
    expect(receipt(await fate(owner, t, staleKey))).toMatchObject({ verdict: 'stale', revision: 2 });
    const kept = t.store();
    expect(kept.tasks).toEqual(unpressed.tasks); // the task, its history and its files as they were
    // the one verdict a door keeps for a refusal, the pinned answer under the line's key, and what it kept before as it was
    const { [stale.key]: entry, ...earlier } = kept.applied as Record<string, { verdict: unknown }>;
    expect(earlier).toEqual(unpressed.applied);
    expect(entry?.verdict).toEqual(verdictOf('done-stale', stale.key));
    expect(handedOf(t)).toEqual([handed(stale)]);
    await copyWhen(t, (c) => taskOf(c, 't1')?.revision === 2 && taskOf(c, 't1')?.state === 'open', 'the revise read');
    expect(await deliveredSince(t, mark)).toBe(0);

    // 4: a done with a note, pressed with the daemon stopped, waits; applied once when it starts
    mark = deliveries();
    await t.machine.stop();
    t.stage('done-current');
    const acts = t.acts().length;
    const done = pinLine('done-current');
    const doneKey = await press(owner, t, done);
    await sleep(1_000);
    expect(await fate(owner, t, doneKey)).toEqual({ key: doneKey, state: 'waiting' });
    await t.machine.start();
    const applied = receipt(await answered(owner, t, doneKey));
    expect(applied).toEqual(verdictOf('done-current', done.key)); // word for word
    expect(applied).toMatchObject({ verdict: 'applied', told: 'next-start' });
    expect(handedOf(t).slice(acts)).toEqual([handed(done)]);
    const closed = await copyWhen(t, (c) => taskOf(c, 't1')?.state === 'done', 'the task closed');
    expect(taskOf(closed, 't1')!.outcomes).toMatchObject([{ kind: 'done', text: done.text, press: { at: expect.any(String) } }]);
    expect(await deliveredSince(t, mark)).toBe(0);

    // 7 and 10: the owner reopens the closed task at the revision the copy shows: applied, open at the next revision,
    // the reopen in its history, and no push (its opening is the one already pushed)
    expect(taskOf(closed, 't1')!.revision).toBe(2);
    mark = deliveries();
    t.stage('reopen-a-done');
    const reopen = pinLine('reopen-a-done');
    expect(reopen.revision).toBe(2);
    expect(receipt(await answered(owner, t, await press(owner, t, reopen)))).toEqual(verdictOf('reopen-a-done', reopen.key));
    const reopened = await copyWhen(t, (c) => taskOf(c, 't1')?.state === 'open', 'the task reopened');
    expect(taskOf(reopened, 't1')).toMatchObject({ revision: 3, reopens: [{ text: reopen.text }] });
    expect(await deliveredSince(t, mark)).toBe(0);
    expect(await pushesFor(t)).toEqual([assigned]);
  });

  it('H8’s 9: a Defer pressed on a card with no deferral and a Move to Open pressed on one, each arriving after another deferral was set, are both `stale`, and the newer one stands', async () => {
    const t = await machine('tasks-deferral', [owner.id], [asker()], pinStore('undefer-none-shown', 'before')); // t2 open, not deferred
    const deferredIn = (copy: Copy) => taskOf(copy, 't2')?.deferred;
    let shown = await copyWhen(t, (c) => deferredIn(c) === null, 'the task read with no deferral');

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
    shown = await copyWhen(t, (c) => deferredIn(c)?.outcome === 't2.1', 'the deferral set meanwhile read');

    // deferred again while it is stopped, the owner's Move to Open pressed on the copy that shows the one before
    await t.machine.stop();
    t.write(pinStore('undefer-another-deferral', 'before'));
    t.stage('undefer-another-deferral');
    const undefer = undeferLine({ key: crypto.randomUUID(), task: 't2', deferral: deferralShown(taskOf(shown, 't2') as never) });
    expect(undefer).toMatchObject({ deferral: 't2.1' });
    const undeferKey = await press(owner, t, undefer);
    await t.machine.start();
    expect(receipt(await answered(owner, t, undeferKey))).toEqual({ v: 1, key: undefer.key, act: 'undefer', verdict: 'stale', task: 't2', revision: 1, state: 'open' });
    expect(t.store().tasks).toEqual(pinStore('undefer-another-deferral', 'before').tasks);
    await copyWhen(t, (c) => deferredIn(c)?.outcome === 't2.2', 'the newer deferral read');
    expect(handedOf(t)).toEqual([handed(defer), handed(undefer)]);
  });

  it('5: killed after the door applied and before the hub confirmed, the press is handed again and answered the same, applied once', async () => {
    const t = await machine('tasks-once', [owner.id], [asker()], pinStore('done-current', 'before'));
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

  it('8: every session’s task is sent to the machine’s owner, a private session’s and one of a session sminos holds no record of included, and a member who does not own the machine is served and answered nothing of them', async () => {
    const PIN = pinStore('done-current', 'before'); // t1 open blocking, asked by the pin's asker
    const t1 = PIN.tasks.t1!;
    const start = deliveries();
    const t = await machine('tasks-every', [owner.id], [held(PIN_ASKER, 'asker', { access: 'private' }), held(OTHERS, 'theirs', { owners: [other.id] })], storeOf([t1], PIN));
    await copyWhen(t, (c) => c.tasks.has('t1'), 'the private session’s task read');
    expect(await deliveredSince(t, start)).toBe(0);
    const mark = deliveries();
    // two more: one of the private session, blocking with a picture; one of a session sminos holds no record of
    const picture = t.file(join(FILES, 'console.png'), 'lease.png');
    t.write(storeOf([t1, taskFrom(t1, { id: 't3', born: 3, title: 'Sign the lease', files: [picture] }), taskFrom(t1, { id: 't4', born: 4, class: 'needed', title: 'Renew the domain', ...askedBy(t1, UNRECORDED) })], PIN));
    const copy = await copyWhen(t, (c) => c.tasks.size === 3, 'the three read');
    expect(taskOf(copy, 't3')?.title).toBe('Sign the lease');
    expect(taskOf(copy, 't4')?.title).toBe('Renew the domain');
    const file = await until(async () => ((read) => (read.status === 200 ? read : null))(await fileOf(t, picture.id, 't3')), 'the private session’s picture read');
    expect(file.bytes.equals(readFileSync(join(FILES, 'console.png')))).toBe(true);
    await delivered(t, mark, 1, 'the private session’s blocking task’s push');
    expect(await pushesFor(t)).toEqual([noticePush(t, 't3', 1, 'Sign the lease', 2)]); // t1 and t3 wait

    // A member who owns a session here and not the machine: no entry for the kind, no record asked by its id, and no file
    const theirs = await copyOf(other, t);
    expect(theirs.entry).toBeUndefined();
    await unread(other, t, ['t1', 't3', 't4'], 'the other member');
    expect((await fileOf(t, picture.id, 't3', other)).status).toBe(404);
    // their press for a sent task and one for a task the board never held, answered alike
    const forSent = refusal(await answered(other, t, await press(other, t, doneLine('t1'))));
    const forNothing = refusal(await answered(other, t, await press(other, t, doneLine('t9'))));
    expect(forSent).toMatchObject({ refusal: 'not-theirs' });
    expect(forNothing).toEqual(forSent);
    expect(t.acts()).toEqual([]);

    // The owner's press for a task the board never held, and one for the private session's, which the door applies
    expect(refusal(await answered(owner, t, await press(owner, t, doneLine('t9'))))).toEqual({ refusal: 'switched-off', detail: 'no-record' });
    expect(t.acts()).toEqual([]);
    t.stage('done-current');
    const done = pinLine('done-current');
    expect(receipt(await answered(owner, t, await press(owner, t, done)))).toEqual(verdictOf('done-current', done.key));
    expect(handedOf(t)).toEqual([handed(done)]);
  });

  it('9: kept no longer than its Mac keeps it: a closed task lapses thirty days after it closed, a dropped one leaves at the next sync', async () => {
    const after = pinStore('done-current', 'after'); // t1 done, t2 open
    const t = await machine('tasks-lapse', [owner.id], [asker()], storeOf([]), (m) => {
      const picture = m.file(join(FILES, 'console.png'), 'console.png');
      const closedAt = Date.parse((after.tasks.t1!.closed as { at: string }).at);
      m.shift(Date.now() - 29 * DAY_MS - closedAt); // the closed task closed twenty-nine days ago
      const dropped = taskFrom(after.tasks.t2!, { id: 't3', born: 3, title: 'Dropped by its Mac' });
      m.write(storeOf([{ ...after.tasks.t1!, files: [picture] }, after.tasks.t2!, dropped], after));
    });
    const synced = await copyWhen(t, (c) => c.tasks.size === 3, 'the three read');
    const closedAt = taskOf(synced, 't1')!.closed!.at;
    expect(Date.now() - Date.parse(closedAt)).toBeGreaterThan(29 * DAY_MS - 60_000);
    expect(synced.tasks.get('t1')!.envelope.lapses).toBe(new Date(Date.parse(closedAt) + 30 * 86_400_000).toISOString());
    expect(synced.tasks.get('t2')!.envelope.lapses).toBeNull();
    const picture = taskOf(synced, 't1')!.files[0]!;
    expect((await fileOf(t, picture.id, 't1')).status).toBe(200);

    // the stand-in's store drops a task: gone at the next sync, asked by its id
    const now = t.store();
    delete now.tasks.t3;
    t.write(now);
    await copyWhen(t, (c) => !c.tasks.has('t3') && c.tasks.size === 2, 'the dropped task gone');
    await unread(owner, t, ['t3'], 'the dropped task');
    await settled(t);

    // the daemon stopped, the hub's clock two days on: past the closed task's lapse, not past thirty days of silence
    await t.machine.stop();
    await hub.storeClock(t.ref, 2 * DAY_MS);
    const lapsed = await copyOf(owner, t);
    expect(lapsed.index.silent).toBe(false);
    expect([...lapsed.tasks.keys()]).toEqual(['t2']);
    await unread(owner, t, ['t1'], 'the lapsed task');
    expect((await fileOf(t, picture.id, 't1')).status).toBe(404);
  });

  it('11: the hub is not needed: with the hub away the board is read as before, and once it returns the member reads both changes and one push', async () => {
    const start = deliveries();
    const t = await machine('tasks-away', [owner.id], [asker()], pinStore('done-current', 'before')); // t1 open blocking, t2 open needed
    await copyWhen(t, (c) => c.tasks.size === 2, 'the board read');
    expect(await deliveredSince(t, start)).toBe(0);

    t.machine.proxy.cut();
    const bodies = t.machine.proxy.bodies.length;
    // a task assigned, another closed, the store's file replaced as a door's step replaces it
    const declined = pinStore('decline', 'after'); // t2 declined
    const assigned = taskFrom(declined.tasks.t1!, { id: 't3', born: 3, title: 'Approve the release notes', revision: 1 });
    t.write(storeOf([declined.tasks.t1!, declined.tasks.t2!, assigned], declined));
    // The board's service reads it as before: a window's reads of the open and the closed tasks, through the daemon
    const token = readFileSync(join(t.machine.profile, 'mawsd', 'mawsd.token'), 'utf8').trim();
    const app = await RawApp.connect(join(t.machine.profile, 'mawsd', 'machine.sock'), token, { capabilities: [...PEER_CAPABILITIES.app] });
    try {
      expect(app.welcomed()).toBe(true);
      app.ready();
      const open = await app.request('taskBoard.board', {}, 60_000);
      expect(open.value).toEqual({ ok: true, board: t.printed('list'), files: true, defers: true, dismisses: true, links: true, namesDeferral: true });
      expect((open.value as { board: { tasks: Array<{ id: string }> } }).board.tasks.map((task) => task.id)).toEqual(['t1', 't3']);
      const closed = await app.request('taskBoard.closed', {}, 60_000);
      expect(closed.value).toEqual({ ok: true, board: t.printed('list', '--closed'), files: true, defers: true, dismisses: true, links: true, namesDeferral: true });
      expect((closed.value as { board: { tasks: Array<{ id: string; state: string }> } }).board.tasks.map((task) => [task.id, task.state])).toEqual([['t2', 'declined']]);
    } finally {
      app.destroy();
    }
    expect(t.machine.proxy.bodies.length).toBe(bodies); // nothing reached the hub

    // The hub returns: both changes read, each once, and one push for the new blocking task
    const mark = deliveries();
    t.machine.proxy.mend();
    const back = await copyWhen(t, (c) => c.tasks.has('t3') && taskOf(c, 't2')?.state === 'declined', 'both changes read', { ms: 90_000 });
    expect(back.entry?.form === 'whole' ? back.entry.records.map((r) => r.id) : []).toEqual(['t1', 't2', 't3']);
    await delivered(t, mark, 1, 'the new blocking task’s push');
    expect(await pushesFor(t)).toEqual([noticePush(t, 't3', 1, 'Approve the release notes', 2)]); // t1 and t3 wait
  });

  it('H5’s 14: on a link whose hub lists no `store-waits`, the list says no `waits` and the push is the payload of before, byte for byte', async () => {
    const seed = pinStore('revise', 'before'); // t1 open blocking, t2 open needed
    const t = await machine('tasks-before', [owner.id], [asker()], storeOf([seed.tasks.t2!], seed));
    await until(() => taskLists(t).some((l) => 'waits' in l.status), 'a list that says what waits');
    expect(taskLists(t).at(-1)!.status.waits).toEqual([]);
    /** The store subscription's pushes of `t` from the `mark`th delivery on, as the text each decrypts to. */
    const texts = async (mark: number): Promise<string[]> => {
      const out: string[] = [];
      for (const push of hub.pushes.filter((p) => p.endpoint === phone.endpoint).slice(mark)) {
        const text = new TextDecoder().decode(await decrypt(phone, push.body));
        if ((JSON.parse(text) as { machine?: string }).machine === t.ref) out.push(text);
      }
      return out;
    };
    /** A new link, its welcome as the hub's Store now makes it; settled once the kind's list on it says (or not) what waits. */
    const relink = async (waits: boolean) => {
      const link = await listLink(t);
      const sent = taskLists(t).length;
      t.machine.proxy.cut();
      await sleep(2_000);
      t.machine.proxy.mend();
      await until(async () => ((now) => now !== null && now > link! && taskLists(t).length > sent && ('waits' in taskLists(t).at(-1)!.status) === waits)(await listLink(t)), 'the kind’s list on the new link', 90_000);
      await settled(t);
    };

    // the machine's Store as one of before H5: the next welcome lists no `store-waits`, and the list goes as before
    await hub.storeLacks(t.ref, 'reads');
    await relink(false);
    expect(Object.keys(taskLists(t).at(-1)!.status)).toEqual(['on', 'readOnly', 'set', 'private']);
    let mark = deliveries();
    t.write(seed);
    await copyWhen(t, (c) => c.tasks.has('t1'), 'the blocking task read');
    await delivered(t, mark, 1, 'the blocking task’s push');
    expect(await texts(mark)).toEqual([JSON.stringify({ v: 1, machine: t.ref, name: t.name, store: 'notice', kind: TASK_KIND, record: 't1', notice: taskNoticeId('t1', 1), line: 'Log in to the console', session: null })]);

    // the control: the Store as deployed, a new link whose welcome lists it, and the next push carries the count
    await hub.storeLacks(t.ref, null);
    await relink(true);
    expect(taskLists(t).at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 1 }]);
    mark = deliveries();
    const third = taskFrom(seed.tasks.t1!, { id: 't3', born: 3, title: 'Approve the release notes', revision: 1 });
    t.write(storeOf([seed.tasks.t1!, seed.tasks.t2!, third], seed));
    await copyWhen(t, (c) => c.tasks.has('t3'), 'the second blocking task read');
    await delivered(t, mark, 1, 'the second blocking task’s push');
    expect(await texts(mark)).toEqual([JSON.stringify({ v: 1, machine: t.ref, name: t.name, store: 'notice', kind: TASK_KIND, record: 't3', notice: taskNoticeId('t3', 1), line: 'Approve the release notes', session: null, waiting: 2 })]);
  });

  // The hosted store's H8 (T1): the engine's slow pass meets it, a minute at most after the receipt
  it('H8’s T1: a delivery with no other change of its task reaches the hub, by one read of the board', async () => {
    const t = await machine('tasks-delivered', [owner.id], [asker()], pinStore('done-current', 'after'));
    const deliveryOf = (copy: Copy) => taskOf(copy, 't1')?.outcomes[0]?.delivery ?? null;
    const before = await copyWhen(t, (c) => c.tasks.has('t1'), 'the closed task read');
    expect(deliveryOf(before)).toBeNull();
    await settled(t);
    const store = t.storeText();
    const reads = t.wholeReads();
    const at = new Date().toISOString();
    t.receipt('project-one', PIN_ASKER, 't1.1', at);
    const after = await copyWhen(t, (c) => deliveryOf(c) !== null, 'the delivery read', { ms: 120_000 });
    expect(deliveryOf(after)).toEqual({ state: 'delivered', at, answer: 'sent' });
    await settled(t);
    expect(t.wholeReads()).toBe(reads + 1);
    expect(t.storeText()).toBe(store);
  });

  it('12: the switch: unset and never on, today’s hello and no store call; 0, unset after 1, and the board itself off each take the tasks away and say off', async () => {
    const t = await machine('tasks-switch', [owner.id], [asker()], pinStore('done-current', 'before'), (m) => void delete m.machine.env.MAWS_STORE_TASKS);
    const hellos = () =>
      hub.runtimeLogs
        .map((l) => JSON.parse(l.message) as Record<string, unknown>)
        .filter((note) => note.event === 'hello' && (note.machine === t.name || note.machine === t.ref))
        .map((note) => note.capabilities);
    await until(() => hellos().length > 0, 'the daemon’s hello');
    await sleep(5_000);
    expect(hellos()).toEqual([['audience', 'peers']]); // the hello of an endpoint that keeps nothing in the store
    expect(t.machine.proxy.bodies).toEqual([]);
    expect(t.wholeReads()).toBe(0);
    expect(existsSync(join(t.machine.profile, 'store-tasks-was-on'))).toBe(false);

    const restart = async (env: Record<string, string | undefined>) => {
      await t.machine.stop();
      for (const [name, value] of Object.entries(env)) {
        if (value === undefined) delete t.machine.env[name];
        else t.machine.env[name] = value;
      }
      await t.machine.start();
    };
    const on = () => copyWhen(t, (c) => c.entry?.status.on === true && c.tasks.has('t1') && c.tasks.has('t2'), 'the tasks read, the kind on');
    const off = async (what: string) => {
      const copy = await copyWhen(t, (c) => c.entry?.status.on === false, `the kind off (${what})`);
      expect(copy.entry?.form === 'whole' ? copy.entry.records : null, what).toEqual([]);
      await unread(owner, t, ['t1', 't2'], what); // each read while the kind was on
    };
    await restart({ MAWS_STORE_TASKS: '1' });
    await on();
    expect(hellos().at(-1)).toEqual(['audience', 'peers', 'store']);
    expect(existsSync(join(t.machine.profile, 'store-tasks-was-on'))).toBe(true);
    await restart({ MAWS_STORE_TASKS: '0' });
    await off('0');
    await restart({ MAWS_STORE_TASKS: '1' });
    await on();
    await restart({ MAWS_STORE_TASKS: undefined });
    await off('unset after 1');
    await restart({ MAWS_STORE_TASKS: '1' });
    await on();
    await restart({ MAWS_STORE_TASKS: '1', MAWS_TASK_BOARD: '0' });
    await off('the board off');
  });
});

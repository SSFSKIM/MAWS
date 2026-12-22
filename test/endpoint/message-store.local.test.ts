// The hosted store's H5 acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// M7; the Acceptance's "the scene": clauses 5, 6, 8's push and index, 9's last two sentences, 10, 11, 13's `words` and its
// last sentence, 15, 17's index, and 7's outcome): built `mawsd` daemons with `MAWS_MESSAGE_STORE=1`, enrolled and listed
// on desk-hub's Worker in Miniflare with the hosted store on (miniflare-hub.ts), each with the scripted sminos behind it
// (message-machine.ts, over FV2's machine: its `words act` the stand-in door, its side of RL10 the members the suite holds,
// the `host` messages it sends and the `press?` it asks), and the store's scripted member in front
// (apps/desk-hub/test/support/store-member.ts), which reads through the store's member routes and presses as the hosted
// page does. "The bytes uploaded" are every body a daemon sent under `/machine/store/`, captured at its proxy. "Off" is
// the daemon stopped; "killed" is its process ended at the door's barrier, between its keeping of a reply and its print.
// A push is read as its subscription decrypts it, by road: the store's subscription of the owner's browser, which reads
// messages, and the older road's of the owner's phone. A search for what must be absent is first shown to find it in a
// control. Skipped without a build, as the endpoint's process scene is; class 1a builds first.
//
// Every machine's sessions are in a project whose id the hub's log plane takes, which sminos opens there, so the older
// road lists them and can push (H4's "As built (M5)"). Each case's machines leave the org at its end, as an admin retires
// a machine, so the count a push carries (MS14) is the case's own machines' alone: 0 but where a case runs a counted kind
// beside the message kind (the count seen whole, the last case). What the scene cannot see stays on the rig its clause names: the
// frames on the hub's link (the proxy pipes the upgrade unread), the spine's loads, a session's record leaving
// mid-judgment, and the refusals of clause 12.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audienceDigest, canonicalize, keyId, STORE_MEMBER_PATHS, storeIndexPath, storeMarksPath, storeStreamPath, type PressFate, type StoreIndex, type StoreIndexKind, type StoreIndexStream, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { pressOfProof } from '@shared/message-store/reply';
import { MESSAGE_STORE_MARKER } from '../../src/mawsd/message-seam';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { MessageMachine, type MessageMachineOptions } from './message-machine';
import { askedAll, storedQuestion } from './question-machine';
import { PIN_ASKER, pinStore } from './task-machine';
import type { StoredState } from '../support/sheet-records';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

const KIND = 'message';
const DAY_MS = 86_400_000;
/** A project's id, which the hub's log plane takes, so the older road lists the sessions and can push for them. */
const PROJECT = '5a1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f';
/** The hub's own `PURGE_WAIT_MS` (apps/desk-hub/src/objects/store-times.ts): a purge's last pass waits this long. */
const PURGE_WAIT_MS = 20 * 60_000;

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine, with a browser signed in to the site. */
let owner: StoreMember;
/** A member who owns no machine; an owner of a session where a case says so. */
let other: StoreMember;
/** The owner's browser's store subscription (messages), and the older road's subscription of the owner's phone. */
let ownerStore: UserAgent;
let ownerPhone: UserAgent;
const machines: MessageMachine[] = [];
let made = 0;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-message-store-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.test');
  for (const member of [owner, other]) expect((await member.signIn()).status).toBe(200);
  ownerStore = await userAgent('https://push.test/message-owner-store');
  ownerPhone = await userAgent('https://push.test/message-owner-phone');
  const kept = await owner.browserFetch('/api/store/push', { method: 'PUT', body: { v: 1, endpoint: ownerStore.endpoint, keys: ownerStore.keys, kinds: [KIND] } });
  expect(kept.status).toBe(200);
  expect((await hub.fetchAs(owner.email, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ownerPhone.endpoint, keys: ownerPhone.keys } })).status).toBe(200);
});

afterEach(async () => {
  const done = machines.splice(0);
  for (const m of done) await m.fleet.dispose();
  // retired as an admin retires a machine (H4's M6), so the hub asks it no more for a push's count: the count a later
  // case reads is its own machines' alone
  const refs = new Set(done.map((m) => m.ref).filter((ref) => ref !== ''));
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

/**
 * A machine whose sminos holds `members`, started and enrolled with the owner as its owner; `seed` fills its sminos home
 * first. With `linkLater` it enrolls with the hub link refused, sminos linked, and the kind first syncs once the proxy is
 * mended.
 */
async function machine(base: string, members: HeldMember[], options: MessageMachineOptions & { linkLater?: boolean; seed?: (m: MessageMachine) => void } = {}): Promise<MessageMachine> {
  const name = `${base}-${++made}`; // a name, and a profile, of its own
  const { linkLater, seed, ...rest } = options;
  const m = await MessageMachine.create(scratch, preload, hub, name, { project: PROJECT, relay: true, ...rest });
  machines.push(m);
  onTestFailed(() => void process.stdout.write(`--- ${name}'s mawsd log\n${m.log()}\n`));
  for (const member of members) m.fleet.put(member);
  seed?.(m);
  await m.fleet.start();
  if (linkLater === true) m.proxy.refuseLink();
  await m.fleet.enroll(org, [owner.id]);
  return m;
}

/** A session id in the words set's form (a UUID), invented. */
const session = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A terminal session sminos reports, owned by the machine's owners unless `fields` say otherwise. */
const held = (id: string, fields: Partial<HeldMember> = {}): HeldMember => ({ session: id, alias: `seat-${id.slice(-4)}`, owners: ['@machine'], ...fields });
/** The writer of a session's messages on `m`. */
const writerOf = (m: MessageMachine, id: string) => `${m.name}/${id}`;

type Sent = { session: string; seq: number; text: string; from: string; at: string; src: string };
let srcs = 0;
/** sminos sends a `host` message of `session` at `seq`, by its alias unless `from` says otherwise, written `ago` ms ago. */
function send(m: MessageMachine, sessionId: string, seq: number, text: string, from = m.fleet.members.get(sessionId)!.alias, ago = 1_000): Sent {
  const sent = { session: sessionId, seq, text, from, at: new Date(Date.now() - ago).toISOString(), src: `toolu_01Message${String(++srcs).padStart(4, '0')}` };
  m.fleet.host(sessionId, seq, { text, from, ts: sent.at, src: sent.src });
  return sent;
}

type Copy = { index: StoreIndex; kind: StoreIndexKind | undefined; streams: Map<string, { stream: StoreIndexStream; records: StoreRead[] }> };

/**
 * What `member` reads of machine `m` through the store's member routes: the index, and each `message` stream it names
 * with every record of it; null where a list arrived between the reads (a stream read that no longer serves what the
 * index named), which the caller's bounded poll reads again.
 */
async function readCopy(member: StoreMember, m: MessageMachine): Promise<Copy | null> {
  const answer = await member.appFetch(storeIndexPath(m.ref));
  if (answer.status !== 200) throw new Error(`the index: ${answer.status} ${JSON.stringify(answer.body)}`);
  const index = answer.body as StoreIndex;
  const kind = index.kinds.find((k) => k.kind === KIND);
  const streams = new Map<string, { stream: StoreIndexStream; records: StoreRead[] }>();
  for (const stream of kind?.form === 'streams' ? kind.streams : []) {
    const read = await member.appFetch(storeStreamPath(m.ref, { kind: KIND, project: stream.project, writer: stream.writer, after: 0 }));
    if (read.status !== 200) return null;
    const records = (read.body as { records: StoreRead[] }).records;
    if (records.length !== stream.count) return null;
    streams.set(stream.writer, { stream, records });
  }
  return { index, kind, streams };
}

/** The copy once `check` takes it. */
const copyWhen = (m: MessageMachine, check: (c: Copy) => boolean, what: string, member = owner) =>
  until(async () => ((c) => (c !== null && check(c) ? c : null))(await readCopy(member, m)), what);
const copyOf = (m: MessageMachine, member = owner) => copyWhen(m, () => true, 'a consistent copy', member);
/** The records of `session`'s own stream on `m`. */
const recordsOf = (c: Copy, m: MessageMachine, id: string) => c.streams.get(writerOf(m, id))?.records ?? [];
const seqsOf = (c: Copy, m: MessageMachine, id: string) => recordsOf(c, m, id).map((r) => r.envelope.stream?.seq);
/** Everything a member read of the copy, as text: what a search for a literal string reads. */
const readOf = (c: Copy) => JSON.stringify({ index: c.index, streams: [...c.streams.values()] });

/** Waits until nothing more is uploaded for `quietMs`: the sync's passes have settled. */
async function settled(m: MessageMachine, quietMs = 3_000): Promise<void> {
  let count = -1;
  let since = Date.now();
  await until(() => {
    if (m.proxy.bodies.length !== count) {
      count = m.proxy.bodies.length;
      since = Date.now();
    }
    return Date.now() - since >= quietMs;
  }, `${m.name}'s uploads settled`);
}

type Pushed = { to: 'store' | 'phone'; payload: Record<string, unknown> };
/** The pushes the hub sent of machine `m` from the `from`th on, by road, as each subscription decrypts them. */
async function pushesOf(m: MessageMachine, from: number): Promise<Pushed[]> {
  const out: Pushed[] = [];
  for (const push of hub.pushes.slice(from)) {
    const ua = push.endpoint === ownerStore.endpoint ? ownerStore : push.endpoint === ownerPhone.endpoint ? ownerPhone : null;
    if (ua === null) continue;
    const payload = JSON.parse(new TextDecoder().decode(await decrypt(ua, push.body))) as Record<string, unknown>;
    if (payload.machine === m.ref) out.push({ to: ua === ownerStore ? 'store' : 'phone', payload });
  }
  return out;
}
/** Every push delivered to each of the owner's subscriptions from the `from`th on, counted before any is read. */
const deliveries = (from: number) => ({ store: hub.pushes.slice(from).filter((p) => p.endpoint === ownerStore.endpoint).length, phone: hub.pushes.slice(from).filter((p) => p.endpoint === ownerPhone.endpoint).length });
/** The pushes from `from` on, once the uploads settled and a beat more passed for a push still on its way. */
async function settledPushes(m: MessageMachine, from: number): Promise<Pushed[]> {
  await settled(m);
  await sleep(1_500);
  return pushesOf(m, from);
}
/**
 * The store's push for a bold-italic message: its record, the session, the alias that sent it, its sentence, and the
 * owner's count (MS14): 0 where none of the case's machines counts anything, since each case's machines alone are in
 * the org.
 */
const notice = (m: MessageMachine, sent: Sent, line: string, waiting = 0): Pushed => ({
  to: 'store',
  payload: { v: 1, store: 'notice', machine: m.ref, name: m.name, kind: KIND, record: `${PROJECT}/${writerOf(m, sent.session)}/${sent.seq}`, notice: 'bold-italic', line, session: sent.session, alias: sent.from, waiting },
});
/** The lists of `kind` machine `m` sent, in order, as uploaded. */
const listsOf = (m: MessageMachine, kind: string) =>
  m.proxy.bodies
    .filter((b) => b.path === '/machine/store/list')
    .map((b) => JSON.parse(b.body) as { kind: string; status: { waits?: Array<{ owners: string[]; count: number }> } & Record<string, unknown> })
    .filter((l) => l.kind === kind);
/** A sheet record with nothing in it: no question, no outcome, nothing closed. */
const calm = (state: StoredState): StoredState => ({ ...state, questions: [], closed: {}, pending: [], nextId: 1 });
const wrote = (m: MessageMachine, id: string): Pushed => ({ to: 'phone', payload: { project: PROJECT, machine: m.ref, session: id, kind: 'wrote' } });

/** The hub lists `sessionId` of machine `m` (the older road names its owners from it). */
const listed = (m: MessageMachine, sessionId: string) =>
  until(async () => ((await (await hub.fetchAs(owner.email, '/api/listings')).json()) as { listings: Array<{ body: { session: string } }> }).listings.some((l) => l.body.session === sessionId), `${sessionId} listed at the hub`);

/** The hub link down: the daemon's log says it ended after it last said it connected. */
const linkDown = (m: MessageMachine) => until(() => m.log().lastIndexOf('endpoint: the hub connection') > m.log().lastIndexOf('endpoint: connected to the hub'), 'the hub link down');
const connections = (m: MessageMachine) => m.log().split('\n').filter((line) => line.includes('endpoint: connected to the hub')).length;
const lists = (m: MessageMachine) => m.proxy.bodies.filter((b) => b.path === '/machine/store/list').length;
/** A reconnect: the proxy cut and mended, and a list sent on the new link. */
async function reconnect(m: MessageMachine): Promise<void> {
  const before = { links: connections(m), lists: lists(m) };
  m.proxy.cut();
  await linkDown(m);
  m.proxy.mend();
  await until(() => connections(m) > before.links && lists(m) > before.lists, 'the link back, and a list on it');
}

// --- presses ------------------------------------------------------------------------------------------------------

type Reply = { key: string; line: { v: 1; key: string; act: 'reply'; session: string; text: string }; signed: Record<string, unknown> };
/** A reply to `sessionId` on `m`, written under `record`, signed by `member`'s browser and sent as the hosted page sends it. */
async function reply(member: StoreMember, m: MessageMachine, sessionId: string, text: string, record: string | null = null): Promise<Reply> {
  const line = { v: 1 as const, key: crypto.randomUUID(), act: 'reply' as const, session: sessionId, text };
  const signed = await member.press('browser', m.ref, { kind: KIND, record, bound: null, bytes: [], lines: [line] as never });
  const sent = await member.send('browser', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return { key: signed.key, line, signed: signed as unknown as Record<string, unknown> };
}

async function view(member: StoreMember, m: MessageMachine, key: string): Promise<{ fate: PressFate; recorded: string }> {
  const answered = await member.fate('browser', m.ref, key);
  if (answered.status !== 200) throw new Error(`the fate: ${answered.status} ${JSON.stringify(answered.body)}`);
  return answered.body as { fate: PressFate; recorded: string };
}
const fate = async (member: StoreMember, m: MessageMachine, key: string) => (await view(member, m, key)).fate;
const isAnswered = (f: PressFate) => 'receipt' in f || 'refusal' in f || 'end' in f;
/** A press's answer; a press that waited is tried again from the road's backoff (15 s, then 30 s), so the bound is wide. */
const answered = (member: StoreMember, m: MessageMachine, key: string) => until(async () => ((f) => (isAnswered(f) ? f : null))(await fate(member, m, key)), `press ${key} answered`, 120_000);
const receipt = (f: PressFate) => ('receipt' in f ? f.receipt : f);
/** An ask's id in the words set's form: 24 hexadecimal digits. */
const askId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 24);

// --- the clauses --------------------------------------------------------------------------------------------------

describe.skipIf(!existsSync(MAWSD))('the hosted store’s H5 on the hub’s local runtime', () => {
  it('5, 6, 7’s outcome and 10: two sessions’ messages reach the hub; one push for an ask and none for a report; the read mark by stream', async () => {
    const T = session(0x501); // a terminal session
    const B = session(0x502); // a session MAWS runs (lane B)
    const start = hub.pushes.length;
    // enrolled with the hub link refused, so the kind's first list is sent once a message is already journaled
    const m = await machine('message-scene', [held(T), held(B, { lane: 'B' })], { linkLater: true });
    const early = send(m, T, 1, 'Before the first sync. ***Is the branch ready?***');
    await until(() => m.journal().some((line) => line.seq === 1 && line.writer === writerOf(m, T)), 'the message journaled before the first sync');
    expect(m.proxy.bodies).toEqual([]);
    m.proxy.mend();
    // 6: a message already journaled when the kind first synced carries its notice and raises no push
    const first = await copyWhen(m, (c) => recordsOf(c, m, T).length === 1, 'the kind’s first list');
    expect(recordsOf(first, m, T)[0]!.envelope.notice).toEqual({ id: 'bold-italic', line: 'Is the branch ready?', alias: early.from });
    await Promise.all([listed(m, T), settled(m)]);
    // the older road's frame for it, held while the link was down, goes at the welcome before the kind's list is
    // answered, so it carries no cause (Limits: a message announced by the older road at a reconnect)
    expect(await settledPushes(m, start)).toEqual([wrote(m, T)]);
    expect(deliveries(start)).toEqual({ store: 0, phone: 1 });

    // 5: a terminal session's message and a lane B session's each reach the hub as one record
    let from = hub.pushes.length;
    const report = send(m, T, 2, 'Tests pass on the branch.');
    const laneB = send(m, B, 1, 'The build is green on the runner.');
    const copy = await copyWhen(m, (c) => recordsOf(c, m, T).length === 2 && recordsOf(c, m, B).length === 1, 'both sessions’ messages on the copy');
    for (const [sent, record] of [
      [report, recordsOf(copy, m, T)[1]!],
      [laneB, recordsOf(copy, m, B)[0]!],
    ] as const) {
      const writer = writerOf(m, sent.session);
      expect(record.envelope).toEqual({
        v: 1,
        kind: KIND,
        id: `${PROJECT}/${writer}/${sent.seq}`,
        stream: { project: PROJECT, writer, seq: sent.seq },
        whose: { of: 'session', session: sent.session, project: PROJECT, owners: [owner.id] },
        lapses: new Date(Date.parse(sent.at) + 30 * DAY_MS).toISOString(),
        bytes: [],
      });
      expect(record.body).toEqual({ v: 1, project: PROJECT, session: sent.session, from: sent.from, text: sent.text, at: sent.at, src: sent.src });
      expect(copy.streams.get(writer)!.stream).toMatchObject({ project: PROJECT, writer, session: sent.session });
    }
    // 6 and 7's outcome: a report raises no push by either road, though the owner is subscribed on both
    expect(await settledPushes(m, from)).toEqual([]);
    expect(deliveries(from)).toEqual({ store: 0, phone: 0 });

    // 6: one push for an ask, naming the alias the thread wrote under (the event's `from`, not the listing's) and quoting
    // the whole sentence that holds the bold italics; none for a "⚠ Critical" report
    from = hub.pushes.length;
    // its event two days old, as the late ask's below: what keeps a notice is a fresh journaling, not the event's time
    const ask = send(m, T, 3, 'Tests pass. Can I ***push to main*** before the freeze? The diff is small.', 'billing-thread', 2 * DAY_MS);
    expect(ask.from).not.toBe(m.fleet.members.get(T)!.alias);
    send(m, T, 4, '⚠ Critical: the deploy to the runner failed twice.');
    await copyWhen(m, (c) => recordsOf(c, m, T).length === 4, 'the ask and the report on the copy');
    const pushed = await settledPushes(m, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 0 });
    expect(pushed).toEqual([notice(m, ask, 'Can I push to main before the freeze?')]);

    // none again: the same message sent again by sminos, a reconnect (a list sent again), and a daemon started again
    from = hub.pushes.length;
    m.fleet.host(T, 3, { text: ask.text, from: ask.from, ts: ask.at, src: ask.src });
    await sleep(1_000);
    await reconnect(m);
    const restart = { links: connections(m), lists: lists(m) };
    await m.fleet.stop();
    await m.fleet.start(); // sminos links again and sends its messages again, as after any reconnect
    await until(() => connections(m) > restart.links && lists(m) > restart.lists, 'the daemon started again, and a list on its link');
    const again = await copyWhen(m, (c) => recordsOf(c, m, T).length === 4 && recordsOf(c, m, B).length === 1, 'the copy as it was');
    expect(seqsOf(again, m, T)).toEqual([1, 2, 3, 4]);
    expect(await settledPushes(m, from)).toEqual([]);
    expect(deliveries(from)).toEqual({ store: 0, phone: 0 });

    // 6: a message first sent more than a day after it was journaled raises none. With the hub away an ask is journaled
    // with its notice; with the daemon stopped it is made to have been journaled a day and an hour ago, before its first
    // upload. (The fresh ask above is the control.)
    from = hub.pushes.length;
    m.proxy.cut();
    await linkDown(m);
    const late = send(m, T, 5, 'Overnight the canary failed. Should I ***roll the release back*** before anyone wakes?', 'billing-thread', 2 * DAY_MS);
    await until(() => m.journal().find((line) => line.seq === 5 && line.writer === writerOf(m, T)), 'the late ask journaled');
    expect(m.journal().find((line) => line.seq === 5 && line.writer === writerOf(m, T))!.notice).toEqual({ line: 'Should I roll the release back before anyone wakes?', alias: late.from });
    await m.fleet.stop();
    m.journaledAt(writerOf(m, T), 5, new Date(Date.now() - DAY_MS - 3_600_000).toISOString());
    m.proxy.mend();
    await m.fleet.start();
    const aged = await copyWhen(m, (c) => recordsOf(c, m, T).length === 5, 'the late ask on the copy');
    expect(recordsOf(aged, m, T)[4]!.body).toMatchObject({ text: late.text, from: late.from });
    expect(recordsOf(aged, m, T)[4]!.envelope.notice).toBeUndefined();
    await settledPushes(m, from);
    expect(deliveries(from).store).toBe(0);

    // 10: the read mark by stream. The browser's session writes one for T's stream; the app's way reads it in the index,
    // and B's is as it was
    const markOf = (c: Copy, id: string) => c.streams.get(writerOf(m, id))!.stream.mark;
    expect(markOf(again, T)).toBeNull();
    expect(markOf(again, B)).toBeNull();
    const byBrowser = await owner.browserFetch(storeMarksPath(m.ref), { method: 'PUT', body: { v: 1, kind: KIND, project: PROJECT, writer: writerOf(m, T), seq: 3 } });
    expect(byBrowser.status).toBe(200);
    const read = (await owner.appFetch(storeIndexPath(m.ref))).body as StoreIndex;
    const streamsRead = (index: StoreIndex) => new Map(((index.kinds.find((k) => k.kind === KIND) as Extract<StoreIndexKind, { form: 'streams' }>).streams ?? []).map((s) => [s.writer, s.mark]));
    expect(streamsRead(read).get(writerOf(m, T))).toBe(3);
    expect(streamsRead(read).get(writerOf(m, B))).toBeNull();
    // the app's way writes one for B's stream; the browser's session reads it, and T's is as it was
    const byApp = await owner.appFetch(storeMarksPath(m.ref), { method: 'PUT', body: { v: 1, kind: KIND, project: PROJECT, writer: writerOf(m, B), seq: 1 } });
    expect(byApp.status).toBe(200);
    const browserRead = await owner.browserFetch(storeIndexPath(m.ref));
    expect(browserRead.status).toBe(200);
    expect(streamsRead(browserRead.body as StoreIndex).get(writerOf(m, B))).toBe(1);
    expect(streamsRead(browserRead.body as StoreIndex).get(writerOf(m, T))).toBe(3);
  });

  it('8: nothing of a private session leaves, and a session that turns private and back takes its stream with it', async () => {
    const P = session(0x801); // private from the start
    const Z = session(0x802); // public, then private, then public
    const m = await machine('message-private', [held(P, { access: 'private', alias: 'seat-private' }), held(Z)]);
    // the kind syncs first, so the older road's frame for Z's report carries its cause
    await copyWhen(m, (c) => c.kind !== undefined, 'the kind’s first list');
    await listed(m, Z);
    const start = hub.pushes.length;
    const shown = send(m, Z, 1, 'A report from a public session.');
    const secret = send(m, P, 1, 'Merged locally. ***Shall I force the release through tonight?***');
    // the kind's status counts it for the session's owners; the stream is not named
    const counting = await copyWhen(m, (c) => recordsOf(c, m, Z).length === 1 && c.kind?.private === 1, 'the private count');
    expect(counting.streams.has(writerOf(m, P))).toBe(false);
    const status = (JSON.parse(m.proxy.bodies.filter((b) => b.path === '/machine/store/list').at(-1)!.body) as { status: { private: unknown } }).status;
    expect(status.private).toEqual([{ owners: [owner.id], count: 1, notices: [] }]);
    // no push
    expect(await settledPushes(m, start)).toEqual([]);
    expect(deliveries(start)).toEqual({ store: 0, phone: 0 });
    // the bytes uploaded hold neither its text, its alias, its session nor its writer
    const literals = [secret.text, 'Shall I force the release through tonight?', secret.from, P, writerOf(m, P)];
    const before = m.proxy.uploaded();
    for (const text of literals) expect(before, text).not.toContain(text);
    expect(before).toContain(shown.text); // a public session's text is in what the search reads

    // the control, which is also the session made public again: its message returns, every literal is found in what was
    // uploaded since, and the message journaled while it was private carries no notice and raises no push
    const mark = m.proxy.bodies.length;
    let from = hub.pushes.length;
    m.fleet.put(held(P, { alias: 'seat-private' }));
    const opened = await copyWhen(m, (c) => recordsOf(c, m, P).length === 1 && c.kind?.private === 0, 'the session public, its message on the copy');
    const controlled = m.proxy.uploaded(mark);
    for (const text of literals) expect(controlled, text).toContain(text);
    expect(recordsOf(opened, m, P)[0]!.envelope.notice).toBeUndefined();
    expect(recordsOf(opened, m, P)[0]!.body).toMatchObject({ text: secret.text, from: secret.from });
    expect(await settledPushes(m, from)).toEqual([]);

    // a session that turns private after its messages were sent: at the next sync the index names its stream no more
    from = hub.pushes.length;
    m.fleet.put(held(Z, { access: 'private' }));
    const closed = await copyWhen(m, (c) => !c.streams.has(writerOf(m, Z)) && c.kind?.private === 1, 'the stream gone from the index');
    expect([...closed.streams.keys()]).toEqual([writerOf(m, P)]);
    // made public again, its messages return
    m.fleet.put(held(Z));
    const back = await copyWhen(m, (c) => recordsOf(c, m, Z).length === 1 && c.kind?.private === 0, 'the stream back');
    expect(recordsOf(back, m, Z)[0]!.body).toMatchObject({ text: shown.text });
    expect(await settledPushes(m, from)).toEqual([]);
  });

  it('9: the hub’s copy removed comes back whole and pushes nothing; the switch unset after it was on withdraws the copy and empties the journal', async () => {
    const T = session(0x901);
    const m = await machine('message-kept', [held(T)]);
    await Promise.all([listed(m, T), copyWhen(m, (c) => c.kind !== undefined && c.streams.size === 0, 'the kind’s empty first list')]);
    const start = hub.pushes.length;
    const asked = send(m, T, 1, 'The migration ran. ***Should I drop the old table?***');
    const told = send(m, T, 2, 'The old table is still there.');
    const synced = await copyWhen(m, (c) => recordsOf(c, m, T).length === 2, 'both messages on the copy');
    expect((await settledPushes(m, start)).filter((p) => p.to === 'store')).toEqual([notice(m, asked, 'Should I drop the old table?')]);

    // the hub's copy removed: the machine away meanwhile, the Store's storage cleared as a purge clears it
    const from = hub.pushes.length;
    m.proxy.cut();
    await linkDown(m);
    await hub.storePurge(m.ref);
    await hub.storeClock(m.ref, PURGE_WAIT_MS);
    expect(await hub.storeAlarm(m.ref)).toMatchObject({ rows: 0, purging: null });
    m.proxy.mend();
    // the next sync brings every sent stream back, as it was, and pushes nothing
    const back = await copyWhen(m, (c) => recordsOf(c, m, T).length === 2, 'the copy back');
    expect(recordsOf(back, m, T).map((r) => r.digest)).toEqual(recordsOf(synced, m, T).map((r) => r.digest));
    expect(recordsOf(back, m, T).map((r) => r.body)).toEqual([asked, told].map((s) => ({ v: 1, project: PROJECT, session: T, from: s.from, text: s.text, at: s.at, src: s.src })));
    expect(await settledPushes(m, from)).toEqual([]);
    expect(deliveries(from)).toEqual({ store: 0, phone: 0 });

    // the daemon started again with the switch unset, its profile holding the mark that it was once `1`
    expect(m.journal().filter((line) => line.writer === writerOf(m, T))).toHaveLength(2);
    expect(existsSync(join(m.fleet.profile, MESSAGE_STORE_MARKER))).toBe(true);
    await m.fleet.stop();
    delete m.fleet.env.MAWS_MESSAGE_STORE;
    await m.fleet.start();
    const off = await copyWhen(m, (c) => c.kind?.status.on === false, 'the kind off');
    expect(off.kind).toMatchObject({ form: 'streams', streams: [] });
    expect(m.journal()).toEqual([]);

    // 7's control: with the kind off the older road pushes the owner's phone for a report, which it does not while the
    // kind syncs (the first case)
    const control = hub.pushes.length;
    send(m, T, 3, 'Another report, with the kind off.');
    await until(async () => (await pushesOf(m, control)).length > 0, 'the older road’s push');
    expect(await settledPushes(m, control)).toEqual([wrote(m, T)]);
    expect(m.journal()).toEqual([]);
  });

  it('11, 13 and 17’s index: a reply waits while the Mac is off, is applied once, and its words are kept for its replier; held words are judged again and nothing of the ask is shown', async () => {
    const T = session(0x1101);
    // the daemon runs with a session's variable, as one started from a session's shell would: the door must not get it
    const m = await machine('message-reply', [held(T, { owners: [owner.id, other.id] })], { env: { CLAUDE_CODE_SESSION_ID: 'shell-session-1' } });
    send(m, T, 1, 'Ready to push when you are.');
    const record = `${PROJECT}/${writerOf(m, T)}/1`;
    const awake = await copyWhen(m, (c) => recordsOf(c, m, T).length === 1, 'the message on the copy');
    await copyWhen(m, (c) => recordsOf(c, m, T).length === 1, 'the message on the copy, for the other owner', other);
    expect(m.fleet.welcome?.capabilities).toContain('press'); // 13: the kind is on
    await settled(m);

    // the Purpose's walk: with the daemon stopped the member still reads the same records
    await m.fleet.stop();
    const asleep = await copyOf(m);
    expect(recordsOf(asleep, m, T)).toEqual(recordsOf(awake, m, T));
    expect([...asleep.streams.keys()]).toEqual([...awake.streams.keys()]);

    // 11: with the daemon stopped the member presses a reply, one that holds bold italics, and reads it waiting
    const first = await reply(owner, m, T, 'Yes, ***push it*** once the tests pass.', record);
    await sleep(500);
    const { fate: waiting, recorded } = await view(owner, m, first.key);
    expect(waiting).toEqual({ key: first.key, state: 'waiting' });
    const from = hub.pushes.length;
    await m.fleet.start();
    const done = await answered(owner, m, first.key);
    // the door once, with no session variable, one line on its standard input: the signed line, its `v` written 1, and
    // `press`, whose `at` is the time the hub recorded the press and whose proof decodes to the press the member signed
    expect(m.runs()).toHaveLength(1);
    const run = m.runs()[0]!;
    expect(run).toMatchObject({ args: ['words', 'act'], parent: null });
    expect(run.stdin.endsWith('\n')).toBe(true);
    expect(run.stdin.trimEnd().split('\n')).toHaveLength(1);
    const handed = JSON.parse(run.stdin) as Record<string, unknown> & { press: { at: string; proof: string } };
    expect(run.stdin.startsWith('{"v":1,')).toBe(true);
    expect({ ...handed, press: { at: handed.press.at } }).toEqual({ ...first.line, press: { at: recorded } });
    expect(Object.keys(handed.press).sort()).toEqual(['at', 'proof']);
    expect(pressOfProof(handed.press.proof)).toEqual(first.signed);
    expect(canonicalize(pressOfProof(handed.press.proof))).toBe(canonicalize(first.signed));
    // the member reads the door's verdict as the receipt, word for word
    const kept = m.kept()[first.line.key]!;
    expect(kept.verdict).toMatchObject({ v: 1, key: first.line.key, act: 'reply', verdict: 'applied', delivery: 'running' });
    expect(receipt(done)).toEqual(kept.verdict);

    // 17's index: the member who pressed reads the reply in a stream of its own, its replier its one owner, with no
    // notice; the session's other owner reads no such stream and no reply's text; no push was sent for it
    const replier = `${writerOf(m, T)}~${audienceDigest([owner.id])}`;
    const replies = await copyWhen(m, (c) => (c.streams.get(replier)?.records.length ?? 0) === 1, 'the reply’s stream');
    const kept1 = replies.streams.get(replier)!.records[0]!;
    expect(kept1.envelope).toEqual({
      v: 1,
      kind: KIND,
      id: `${PROJECT}/${replier}/${kept1.envelope.stream!.seq}`,
      stream: { project: PROJECT, writer: replier, seq: Date.parse(recorded) },
      whose: { of: 'session', session: T, project: PROJECT, owners: [owner.id] },
      lapses: new Date(Date.parse(recorded) + 30 * DAY_MS).toISOString(),
      bytes: [],
    });
    expect(kept1.body).toEqual({ v: 1, project: PROJECT, session: T, reply: { key: first.key, at: recorded, text: first.line.text } });
    const others = await copyOf(m, other);
    expect([...others.streams.keys()]).toEqual([writerOf(m, T)]);
    expect(readOf(others)).not.toContain(first.line.text);
    expect(readOf(replies)).toContain(first.line.text); // the control: the same search finds it in the replier's
    // the owner's own words never push, though they hold bold italics: no delivery to any subscription, whatever it names
    await settled(m);
    await sleep(1_500);
    expect(deliveries(from)).toEqual({ store: 0, phone: 0 });

    // 13's `words` and its last sentence, around one ask: the settled press's fate is read, sminos asks `press?` for the
    // same reply and reads `words`, the fate is read again and is the same, and no call on the answers route went between
    const before = await view(owner, m, first.key);
    const uploads = m.proxy.bodies.length;
    const id = askId();
    const answer = await m.fleet.ask({ t: 'press?', id, project: PROJECT, session: T, reply: { key: first.line.key, text: first.line.text, at: handed.press.at, proof: handed.press.proof } });
    expect(answer).toEqual({ t: 'press', id, verdict: 'words' });
    expect(await view(owner, m, first.key)).toEqual(before);
    expect(m.proxy.bodies.slice(uploads).filter((b) => b.path.startsWith('/machine/store/answers'))).toEqual([]);
    // the control: the answers route is where the receipt went, which the same filter finds
    expect(m.proxy.bodies.slice(0, uploads).filter((b) => b.path.startsWith('/machine/store/answers') && b.body.includes(first.key)).length).toBeGreaterThan(0);

    // 11: the same where the door answers `waking`, and `held` with `hold` `lane`
    for (const verdict of [{ delivery: 'waking' }, { delivery: 'held', hold: 'lane' }]) {
      m.door({ wordsVerdict: verdict });
      const r = await reply(owner, m, T, `A reply the door answers ${verdict.delivery}.`);
      const f = await answered(owner, m, r.key);
      expect(m.kept()[r.line.key]!.verdict).toMatchObject({ verdict: 'applied', ...verdict });
      expect(receipt(f)).toEqual(m.kept()[r.line.key]!.verdict);
    }
    m.door({});

    // 11: killed after the door kept the reply and before it printed: handed again, the door's kept verdict is the answer
    m.hold();
    const killed = await reply(owner, m, T, 'A reply whose verdict the daemon never read.');
    await until(() => m.kept()[killed.line.key] !== undefined, 'the reply kept by the door');
    const snapshot = structuredClone(m.kept()[killed.line.key]!); // what the door kept at the barrier
    expect(snapshot.verdict).toMatchObject({ verdict: 'applied', delivery: 'running' });
    await m.fleet.kill();
    m.die();
    await until(() => m.dead, 'the door’s run ended with nothing printed');
    m.release();
    // a fresh application would now answer `waking`: a receipt that reads `running` is the kept verdict and no other
    m.door({ wordsVerdict: { delivery: 'waking' } });
    expect(isAnswered(await fate(owner, m, killed.key))).toBe(false);
    await m.fleet.start();
    const after = await answered(owner, m, killed.key);
    expect(receipt(after)).toEqual(snapshot.verdict);
    expect(m.kept()[killed.line.key]).toEqual(snapshot);
    m.door({});
    expect(m.runs().filter((r) => r.stdin.includes(killed.line.key))).toHaveLength(2);
    expect(Object.keys(m.kept())).toHaveLength(4); // one reply kept a key
    // 17: each applied reply journaled once, whatever its delivery; the kept verdict handed again added none
    const all = await copyWhen(m, (c) => (c.streams.get(replier)?.records.length ?? 0) === 4, 'four replies kept');
    expect(new Set(all.streams.get(replier)!.records.map((r) => (r.body.reply as { key: string }).key)).size).toBe(4);
  });

  it('15: the hub is not needed; the copy catches up and an ask written meanwhile is pushed once by the store', async () => {
    const T = session(0x1501);
    const m = await machine('message-outage', [held(T)]);
    await listed(m, T);
    send(m, T, 1, 'Starting the long run now.');
    await copyWhen(m, (c) => recordsOf(c, m, T).length === 1, 'the first message on the copy');
    await settled(m);
    await until(() => m.hostsMark(PROJECT, writerOf(m, T)) === 1, 'the older road told the first message');

    // the proxy refuses every connection: a message is journaled, and the older road's `wrote` waits
    const from = hub.pushes.length;
    const before = { links: connections(m), lists: lists(m) };
    m.proxy.cut();
    await linkDown(m);
    const uploads = m.proxy.bodies.length;
    const meanwhile = send(m, T, 2, 'The run stopped at step four. ***Should I resume it from the checkpoint?***');
    await until(() => m.journal().some((line) => line.seq === 2 && line.writer === writerOf(m, T)), 'the message journaled meanwhile');
    await sleep(2_000);
    expect(m.hostsMark(PROJECT, writerOf(m, T))).toBe(1);
    expect(m.proxy.bodies.length).toBe(uploads);
    expect(hub.pushes.length).toBe(from);

    // the proxy answers again: the copy catches up, the store pushes the ask once, and the older road's frame, held
    // since, goes at the welcome before the new link's list is answered (Limits: an owner on both pages hears it twice)
    m.proxy.mend();
    await until(() => connections(m) > before.links && lists(m) > before.lists, 'the link back, and a list on it');
    const caught = await copyWhen(m, (c) => recordsOf(c, m, T).length === 2, 'the copy caught up');
    expect(recordsOf(caught, m, T)[1]!.envelope.notice).toEqual({ id: 'bold-italic', line: 'Should I resume it from the checkpoint?', alias: meanwhile.from });
    await until(() => m.hostsMark(PROJECT, writerOf(m, T)) === 2, 'the older road’s frame sent');
    const pushed = await settledPushes(m, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 1 });
    expect(pushed.filter((p) => p.to === 'store')).toEqual([notice(m, meanwhile, 'Should I resume it from the checkpoint?')]);
    expect(pushed.filter((p) => p.to === 'phone')).toEqual([wrote(m, T)]);
  });

  it('the count seen whole: with the task and question kinds also on, a bold-italic message’s push carries the `waiting` their lists say', async () => {
    const T = session(0x1601); // writes the message
    const S = session(0x1602); // keeps a sheet with two questions waiting
    // the board: the pin's t1 open and blocking under no deferral, asked by the pin's asker; its t2 open and needed
    const board = pinStore('revise', 'before');
    expect(Object.values(board.tasks).map((t) => [t.id, t.state, t.class])).toEqual([
      ['t1', 'open', 'blocking'],
      ['t2', 'open', 'needed'],
    ]);
    // MS14's counted kinds, both on at this machine, and what they say waits on the owner: one task and two questions
    const counting = ['task', 'question'];
    const TALLY = 3;
    const m = await machine('message-count', [held(T), held(S), held(PIN_ASKER)], {
      board: true,
      env: { MAWS_QUESTION_STORE: '1' },
      seed: (mm) => {
        mm.writeBoard(board);
        mm.seed('answer-applied', S, (state) => askedAll(storedQuestion(1, 'First', 'The first?'), storedQuestion(2, 'Second', 'The second?'))(calm(state)));
      },
    });
    // what each counted kind's latest list says waits on the owner, once every one of them has said it
    const said = () => {
      const latest = counting.map((kind) => listsOf(m, kind).at(-1)?.status.waits);
      if (latest.some((waits) => waits === undefined)) return null;
      return latest.flatMap((waits) => waits!).reduce((sum, w) => sum + (w.owners.includes(owner.id) ? w.count : 0), 0);
    };
    await until(() => said() === TALLY, () => `the counted kinds' lists: ${JSON.stringify(counting.map((kind) => listsOf(m, kind).at(-1)?.status))}`);
    expect(listsOf(m, 'task').at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 1 }]);
    expect(listsOf(m, 'question').at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 2 }]);
    await copyWhen(m, (c) => c.kind !== undefined, 'the message kind’s first list');
    await settled(m);
    // the member's own read of the count says the same number
    const read = await owner.browserFetch(STORE_MEMBER_PATHS.waiting);
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ v: 1, waiting: TALLY });

    const from = hub.pushes.length;
    const ask = send(m, T, 1, 'Both sheets are drafted. Should I ***send them to review*** now?');
    await copyWhen(m, (c) => recordsOf(c, m, T).length === 1, 'the ask on the copy');
    const pushed = await settledPushes(m, from);
    expect(deliveries(from).store).toBe(1);
    expect(pushed.filter((p) => p.to === 'store')).toEqual([notice(m, ask, 'Should I send them to review now?', TALLY)]);
  });
});

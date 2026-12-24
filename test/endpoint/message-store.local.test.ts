// The hosted store's H5 acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// M7): the two scenes a person walks whole, a thread's messages and the one push for its ask (clauses 5, 6 and 7's
// outcome), and a reply pressed while the Mac is off (11, 13's `words`, 17's index). Built `mawsd` daemons with
// `MAWS_MESSAGE_STORE=1`, enrolled and listed on desk-hub's Worker in Miniflare with the hosted store on
// (miniflare-hub.ts), each with the scripted sminos behind it (message-machine.ts, over FV2's machine: its `words act`
// the stand-in door, its side of RL10 the members the suite holds, the `host` messages it sends and the `press?` it
// asks), and the store's scripted member in front (apps/desk-hub/test/support/store-member.ts), which reads through the
// store's member routes and presses as the hosted page does. "The bytes uploaded" are every body a daemon sent under
// `/machine/store/`, captured at its proxy. "Off" is the daemon stopped. A push is read as its subscription decrypts it,
// by road: the store's subscription of the owner's browser, which reads messages, and the older road's of the owner's
// phone. A search for what must be absent is first shown to find it in a control. Skipped without a build, as the
// endpoint's process scene is; class 1a builds first.
//
// Every machine's sessions are in a project whose id the hub's log plane takes, which sminos opens there, so the older
// road lists them and can push (H4's "As built (M5)"). The other clauses are proved against the hub's double
// (message-sync, message-press, rl10/press and store-sync.test.ts) and on the hub's side (apps/desk-hub/test/store-*).
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audienceDigest, canonicalize, storeIndexPath, storeStreamPath, type PressFate, type StoreIndex, type StoreIndexKind, type StoreIndexStream, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { pressOfProof } from '@shared/message-store/reply';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { MessageMachine, type MessageMachineOptions } from './message-machine';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

const KIND = 'message';
const DAY_MS = 86_400_000;
/** A project's id, which the hub's log plane takes, so the older road lists the sessions and can push for them. */
const PROJECT = '5a1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f';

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
  for (const m of machines.splice(0)) await m.fleet.dispose();
});

afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

// --- the scene ----------------------------------------------------------------------------------------------------

/** A machine whose sminos holds `members`, started and enrolled with the owner as its owner. */
async function machine(base: string, members: HeldMember[], options: MessageMachineOptions = {}): Promise<MessageMachine> {
  const name = `${base}-${++made}`; // a name, and a profile, of its own
  const m = await MessageMachine.create(scratch, preload, hub, name, { project: PROJECT, relay: true, ...options });
  machines.push(m);
  onTestFailed(() => void process.stdout.write(`--- ${name}'s mawsd log\n${m.log()}\n`));
  for (const member of members) m.fleet.put(member);
  await m.fleet.start();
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
/** The store's push for a bold-italic message: its record, the session, the alias that sent it, its sentence, and a count of 0 (no counted kind is on). */
const notice = (m: MessageMachine, sent: Sent, line: string): Pushed => ({
  to: 'store',
  payload: { v: 1, store: 'notice', machine: m.ref, name: m.name, kind: KIND, record: `${PROJECT}/${writerOf(m, sent.session)}/${sent.seq}`, notice: 'bold-italic', line, session: sent.session, alias: sent.from, waiting: 0 },
});

/** The hub lists `sessionId` of machine `m` (the older road names its owners from it). */
const listed = (m: MessageMachine, sessionId: string) =>
  until(async () => ((await (await hub.fetchAs(owner.email, '/api/listings')).json()) as { listings: Array<{ body: { session: string } }> }).listings.some((l) => l.body.session === sessionId), `${sessionId} listed at the hub`);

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
  it('5, 6 and 7’s outcome: two sessions’ messages reach the hub; one push for an ask and none for a report', async () => {
    const T = session(0x501); // a terminal session
    const B = session(0x502); // a session MAWS runs (lane B)
    const m = await machine('message-scene', [held(T), held(B, { lane: 'B' })]);
    await Promise.all([listed(m, T), copyWhen(m, (c) => c.kind !== undefined, 'the kind’s first list')]);
    await settled(m);

    // 5: a terminal session's message and a lane B session's each reach the hub as one record
    let from = hub.pushes.length;
    const report = send(m, T, 1, 'Tests pass on the branch.');
    const laneB = send(m, B, 1, 'The build is green on the runner.');
    const copy = await copyWhen(m, (c) => recordsOf(c, m, T).length === 1 && recordsOf(c, m, B).length === 1, 'both sessions’ messages on the copy');
    for (const [sent, record] of [
      [report, recordsOf(copy, m, T)[0]!],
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
    // its event two days old: what keeps a notice is a fresh journaling, not the event's time
    const ask = send(m, T, 2, 'Tests pass. Can I ***push to main*** before the freeze? The diff is small.', 'billing-thread', 2 * DAY_MS);
    expect(ask.from).not.toBe(m.fleet.members.get(T)!.alias);
    send(m, T, 3, '⚠ Critical: the deploy to the runner failed twice.');
    await copyWhen(m, (c) => recordsOf(c, m, T).length === 3, 'the ask and the report on the copy');
    const pushed = await settledPushes(m, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 0 });
    expect(pushed).toEqual([notice(m, ask, 'Can I push to main before the freeze?')]);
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
  });
});

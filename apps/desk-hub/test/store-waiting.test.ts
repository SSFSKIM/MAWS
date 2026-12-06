// What waits, and whose thread a notice is from (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M1;
// acceptance 1 and 2): the hub takes a status that says `waits` and a notice with an `alias`, sums a member's count
// across the machines the store served into every push it sends them, answers a member's read of their own count by
// the same computation, and lists `store-waits` in a welcome only where the Worker that routed the upgrade and the
// machine's `Store` both read the new members. Pushes are read as the user agent decrypts them.
import { isStorePush, isStoreWaiting, keyId, RL1_CAPABILITIES, STORE_MEMBER_PATHS, type StoreStatus } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startLocalHub, type LocalHub } from './support/local';
import { revokedDevice } from './support/org';
import { decrypt, userAgent, type UserAgent } from './support/push';
import { TestOrg } from './support/rl1';
import { ON, StoreMachine, streamRecord, wholeRecord } from './support/store-machine';
import { SITE, StoreMember } from './support/store-member';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let hub: LocalHub;
let org: TestOrg;
let alice: StoreMember;
let bob: StoreMember;
const machines: StoreMachine[] = [];
let named = 0;
const agents = new Map<string, UserAgent>();
const subscribed = new Map<string, UserAgent>();

async function machine(owners: string[]): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `waits-${++named}`, { owners });
  machines.push(m);
  await m.ready();
  return m;
}

/** The member's one store subscription, reading every kind. */
async function subscribe(member: StoreMember): Promise<void> {
  const ua = await userAgent(`https://push.test/${member.id}`);
  agents.set(ua.endpoint, ua);
  subscribed.set(member.id, ua);
  const kept = await member.browserFetch('/api/store/push', { method: 'PUT', body: { v: 1, endpoint: ua.endpoint, keys: ua.keys, kinds: ['task', 'question', 'message'] } });
  expect(kept).toMatchObject({ status: 200, body: { v: 1 } });
}

type Pushed = { to: string; payload: Record<string, unknown> };
/** The pushes `act` raises, by member: waited for until `count` came, then a beat more for any beyond them. Each is
 * held to Z4's guard, which the hosted site's worker reads it by. */
async function pushesOf(act: () => Promise<unknown>, count: number): Promise<Record<string, Record<string, unknown>[]>> {
  const from = hub.pushes.length;
  await act();
  const deadline = Date.now() + 5000;
  while (hub.pushes.length < from + count && Date.now() < deadline) await sleep(10);
  await sleep(count === 0 ? 800 : 300);
  const pushed: Pushed[] = await Promise.all(
    hub.pushes.slice(from).map(async (p) => ({ to: p.endpoint, payload: JSON.parse(new TextDecoder().decode(await decrypt(agents.get(p.endpoint)!, p.body))) as Record<string, unknown> })),
  );
  const by: Record<string, Record<string, unknown>[]> = {};
  for (const p of pushed) {
    expect(isStorePush(p.payload), JSON.stringify(p.payload)).toBe(true);
    const member = [...subscribed].find(([, ua]) => ua.endpoint === p.to)![0];
    (by[member] ??= []).push(p.payload);
  }
  return by;
}

/** What `member` reads of their own count, by the way in given. */
async function waitingOf(member: StoreMember, way: 'browser' | 'app' = 'browser'): Promise<number | null> {
  const read = await member.fetch(way, STORE_MEMBER_PATHS.waiting);
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  expect(isStoreWaiting(read.body)).toBe(true);
  return (read.body as { waiting: number | null }).waiting;
}

const status = (waits?: Array<{ owners: string[]; count: number }>): StoreStatus => ({ ...ON, ...(waits === undefined ? {} : { waits: waits.map((w) => ({ ...w, owners: [...w.owners].sort() })) }) });
const session = (id: string, owners: string[]) => ({ of: 'session' as const, session: id, project: 'p', owners: [...owners].sort() });
let seq = 0;
/** A message with a bold-italic notice from `alias`, the next of the stream of the session `owners` own: a stream is one
 * session's, so each owner set writes its own. */
function message(owners: string[], alias?: string) {
  const sorted = [...owners].sort();
  const writer = `w-${sorted.map((o) => o.slice(0, 6)).join('-')}`;
  return streamRecord('message', 'p', writer, ++seq, { text: `***ask ${seq}?***` }, { whose: session(`s-${writer}`, sorted), notice: { id: 'bold-italic', line: `ask ${seq}?`, ...(alias === undefined ? {} : { alias }) } });
}
/** Every message a machine holds, of every stream: each list names them all. */
const held = new Map<string, ReturnType<typeof message>[]>();
async function say(m: StoreMachine, owners: string[], alias?: string): Promise<ReturnType<typeof message>> {
  const record = message(owners, alias);
  held.set(m.ref, [...(held.get(m.ref) ?? []), record]);
  await m.sync('message', held.get(m.ref)!, new Map(), { form: 'streams' });
  return record;
}

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE] } });
  org = await TestOrg.root(hub);
  alice = await StoreMember.join(org, 'alice@example.com');
  bob = await StoreMember.join(org, 'bob@example.com');
  for (const member of [alice, bob]) {
    await member.signIn();
    await subscribe(member);
  }
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

describe('the welcome', () => {
  it('lists store-waits beside store where the routing Worker and the machine’s Store both read the new members (acceptance 1)', async () => {
    const m = await machine([org.admin]);
    expect(m.welcome.capabilities).toEqual(expect.arrayContaining([RL1_CAPABILITIES.store, RL1_CAPABILITIES.storeWaits]));
    // A Store of before H5 lacks `reads`: no store-waits, the store still said.
    await hub.storeLacks(m.ref, 'reads');
    try {
      await m.reconnect();
      expect(m.welcome.capabilities).toContain(RL1_CAPABILITIES.store);
      expect(m.welcome.capabilities).not.toContain(RL1_CAPABILITIES.storeWaits);
    } finally {
      await hub.storeLacks(m.ref, null);
    }
    await m.reconnect();
    expect(m.welcome.capabilities).toContain(RL1_CAPABILITIES.storeWaits);
  });

  it('does not list it for an upgrade a Worker of before forwarded, whatever a header claims and the Store answers', async () => {
    const m = await machine([org.admin]);
    await hub.relayWorkerBefore(m.ref, true);
    try {
      await m.reconnect();
      expect(m.welcome.capabilities).toContain(RL1_CAPABILITIES.store);
      expect(m.welcome.capabilities).not.toContain(RL1_CAPABILITIES.storeWaits);
    } finally {
      await hub.relayWorkerBefore(m.ref, false);
    }
  });
});

describe('what a machine says', () => {
  it('is taken with waits and an alias, and a list that is off and says what waits is refused as one that names something', async () => {
    const m = await machine([org.admin]);
    expect((await m.sendList(m.list('task', [], { status: status([{ owners: [org.admin], count: 2 }]) }))).status).toBe(200);
    expect((await m.sendList(m.list('task', [], { status: { ...ON, on: false, waits: [] } }))).body).toMatchObject({ error: 'bad-shape' });
    expect((await m.sendList(m.list('task', [], { status: { ...ON, waits: [{ owners: [org.admin], count: 0 }] } }))).body).toMatchObject({ error: 'bad-shape' });
    await m.sync('message', [message([org.admin], 'release-train')], new Map(), { form: 'streams' });
    expect((await hub.storeView(m.ref)).records).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'message', state: 'shown' })]));
  });
});

describe('the count', () => {
  // Machine A is alice's alone; machine B is the admin's, with a session alice and bob both own.
  let a: StoreMachine;
  let b: StoreMachine;
  const bothOwn = () => [alice.id, bob.id];

  beforeAll(async () => {
    a = await machine([alice.id]);
    b = await machine([org.admin]);
    await a.sync('task', [], new Map(), { status: status([{ owners: [alice.id], count: 2 }]) });
    await b.sync('question', [], new Map(), { status: status([{ owners: [alice.id], count: 3 }, { owners: [bob.id], count: 4 }]) });
    // The message kind's first sync, which announces nothing.
    held.set(b.ref, [message(bothOwn())]);
    await b.sync('message', held.get(b.ref)!, new Map(), { form: 'streams' });
  });

  it('rides each member’s own push, summed across their machines, with the notice’s alias (acceptance 2)', async () => {
    const said = await pushesOf(() => say(b, bothOwn(), 'release-train'), 2);
    const push = { v: 1, store: 'notice', machine: b.ref, name: b.rl1.name, kind: 'message', notice: 'bold-italic', alias: 'release-train' };
    expect(said[alice.id]).toEqual([expect.objectContaining({ ...push, waiting: 5 })]);
    expect(said[bob.id]).toEqual([expect.objectContaining({ ...push, waiting: 4 })]);
    expect(await waitingOf(alice)).toBe(5);
    expect(await waitingOf(alice, 'app')).toBe(5);
    expect(await waitingOf(bob)).toBe(4);
  });

  it('counts a task tally whole for an owner of its machine and not at all for another, whatever owners it names', async () => {
    await a.sync('task', [], new Map(), { status: status([{ owners: [bob.id], count: 7 }]) });
    try {
      const said = await pushesOf(() => say(b, bothOwn()), 2);
      expect(said[alice.id]).toEqual([expect.objectContaining({ waiting: 10 })]);
      expect(said[bob.id]).toEqual([expect.objectContaining({ waiting: 4 })]);
      expect('alias' in said[alice.id][0]).toBe(false);
    } finally {
      await a.sync('task', [], new Map(), { status: status([{ owners: [alice.id], count: 2 }]) });
    }
  });

  it('is unknown where a list that counts for the member says no waits, and left out of the push, never sent low', async () => {
    await b.sync('question', [], new Map(), { status: status() });
    let said = await pushesOf(() => say(b, bothOwn()), 2);
    expect('waiting' in said[alice.id][0]).toBe(false);
    expect('waiting' in said[bob.id][0]).toBe(false);
    expect(await waitingOf(alice)).toBeNull();
    await b.sync('question', [], new Map(), { status: status([{ owners: [alice.id], count: 3 }, { owners: [bob.id], count: 4 }]) });
    // A's task list says none: alice's count cannot be told; bob owns no part of A, so his stands.
    await a.sync('task', [], new Map(), { status: status() });
    try {
      said = await pushesOf(() => say(b, bothOwn()), 2);
      expect('waiting' in said[alice.id][0]).toBe(false);
      expect(said[bob.id]).toEqual([expect.objectContaining({ waiting: 4 })]);
      expect(await waitingOf(alice, 'app')).toBeNull();
      expect(await waitingOf(bob, 'app')).toBe(4);
    } finally {
      await a.sync('task', [], new Map(), { status: status([{ owners: [alice.id], count: 2 }]) });
    }
  });

  it('is unknown where a machine’s Store fails or lacks the call, and the push still goes', async () => {
    for (const fail of [() => hub.storeFault(a.ref, 'waiting'), () => hub.storeLacks(a.ref, 'waiting')]) {
      await fail();
      try {
        const said = await pushesOf(() => say(b, bothOwn()), 2);
        expect('waiting' in said[alice.id][0]).toBe(false);
        expect('waiting' in said[bob.id][0]).toBe(false);
      } finally {
        await hub.storeLacks(a.ref, null);
      }
    }
    expect(await waitingOf(alice)).toBe(5);
  });

  it('is zero where nothing waits, and a private count’s push carries the member’s', async () => {
    const dave = await StoreMember.join(org, 'dave@example.com');
    await dave.signIn();
    await subscribe(dave);
    const c = await machine([org.admin]);
    held.set(c.ref, [message([org.admin])]);
    await c.sync('message', held.get(c.ref)!, new Map(), { form: 'streams' });
    await c.sync('question', [], new Map(), { status: status([]) });
    // Dave owns no machine and no tally names him.
    const zero = await pushesOf(() => say(c, [dave.id], 'quiet-thread'), 1);
    expect(zero[dave.id]).toEqual([expect.objectContaining({ machine: c.ref, alias: 'quiet-thread', waiting: 0 })]);
    expect(await waitingOf(dave)).toBe(0);
    // Bob's question on C, of a private session: his private count's push carries his count, now 4 + 1.
    const privately = { ...status([{ owners: [bob.id], count: 1 }]), private: [{ owners: [bob.id], count: 1, notices: ['private-q-0001'] }] };
    const said = await pushesOf(() => c.sendList(c.list('question', [], { status: privately })), 1);
    expect(said[bob.id]).toEqual([{ v: 1, store: 'private', machine: c.ref, name: c.rl1.name, kind: 'question', count: 1, waiting: 5 }]);
    expect(Object.keys(said)).toEqual([bob.id]);
    // A message to alice alone on C, where nothing of C waits on her: her count is A's and B's.
    const alone = await pushesOf(() => say(c, [alice.id]), 1);
    expect(alone[alice.id]).toEqual([expect.objectContaining({ machine: c.ref, waiting: 5 })]);
  });

  it('skips a machine that left the org, unasked, and is still known', async () => {
    const d = await machine([alice.id]);
    await d.sync('task', [], new Map(), { status: status([{ owners: [alice.id], count: 9 }]) });
    expect(await waitingOf(alice)).toBe(14);
    // Were D asked, its Store's failure would make the count unknown.
    await hub.storeLacks(d.ref, 'waiting');
    // An admin's removal: out of the state, its key retired.
    const pub = d.rl1.machine.key.pub;
    const kid = await keyId(pub);
    await org.accept((s) => {
      s.machines = s.machines.filter((x) => x.ref !== d.ref);
      s.retired.push({ keyId: kid, pub, notAfter: new Date().toISOString(), holder: { machine: d.ref } });
    });
    const said = await pushesOf(() => say(b, bothOwn()), 2);
    expect(said[alice.id]).toEqual([expect.objectContaining({ waiting: 5 })]);
    expect(await waitingOf(alice)).toBe(5);
  });

  it('is sent to no member a new state drops between the plan and the delivery', async () => {
    const carol = await StoreMember.join(org, 'carol@example.com');
    await carol.signIn();
    await subscribe(carol);
    const owners = [alice.id, bob.id, carol.id];
    await hub.storePushHold();
    const said = await pushesOf(async () => {
      await say(b, owners);
      await hub.storePushHeld();
      const revoked = [...(await revokedDevice(carol.id, carol.mac.device)), ...(await revokedDevice(carol.id, carol.browser.device))];
      await org.accept((s) => {
        s.members = s.members.filter((m) => m.id !== carol.id);
        s.revoked.push(...revoked);
      });
      await hub.storePushRelease();
    }, 2);
    expect(Object.keys(said).sort()).toEqual([alice.id, bob.id].sort());
    expect(said[alice.id]).toEqual([expect.objectContaining({ waiting: 5 })]);
  });
});

describe('a member’s read of their count', () => {
  it('is refused with neither way in, and from another site', async () => {
    expect(await alice.browserFetch(STORE_MEMBER_PATHS.waiting, { cookie: null })).toMatchObject({ status: 401, body: { error: 'no-session' } });
    expect(await alice.browserFetch(STORE_MEMBER_PATHS.waiting, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
    expect(await alice.appFetch(STORE_MEMBER_PATHS.waiting, { proof: { member: bob.id } })).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });

  it('answers the caller’s alone', async () => {
    // Bob proves a request under his own device and Access identity: what he reads is his count (B's 4 and C's 1), never alice's.
    expect(await bob.appFetch(STORE_MEMBER_PATHS.waiting)).toMatchObject({ status: 200, body: { v: 1, waiting: 5 } });
    expect(await bob.browserFetch(STORE_MEMBER_PATHS.waiting, { as: alice.email })).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });
});

describe('a notice’s alias', () => {
  it('is not pushed for a task, and is handed on for whatever kind carries one', async () => {
    const m = await machine([alice.id]);
    await m.sync('task', [], new Map(), { status: status([]) });
    const said = await pushesOf(() => m.sync('task', [wholeRecord('task', 't-1', { title: 't' }, { notice: { id: 'notice-t-0001', line: 'Review it', alias: 'board' } })], new Map(), { status: status([{ owners: [alice.id], count: 1 }]) }), 1);
    expect(said[alice.id]).toEqual([expect.objectContaining({ kind: 'task', alias: 'board', waiting: 6 })]);
  });
});

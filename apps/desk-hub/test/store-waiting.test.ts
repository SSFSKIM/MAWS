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

let joined = 0;
/** `n` new members of the org, each signed in with a store subscription reading every kind. */
async function members(n: number): Promise<StoreMember[]> {
  const made: StoreMember[] = [];
  for (let i = 0; i < n; i++) {
    const member = await StoreMember.join(org, `member-${++joined}@example.com`);
    await member.signIn();
    await subscribe(member);
    made.push(member);
  }
  return made;
}

/** Takes a member out of the org state, their devices revoked, as an admin's removal does. */
async function drop(member: StoreMember): Promise<void> {
  const revoked = [...(await revokedDevice(member.id, member.mac.device)), ...(await revokedDevice(member.id, member.browser.device))];
  await org.accept((s) => {
    s.members = s.members.filter((m) => m.id !== member.id);
    s.revoked.push(...revoked);
  });
}

/** Takes a machine out of the org state, its key retired, as an admin's removal does. */
async function remove(m: StoreMachine): Promise<void> {
  const pub = m.rl1.machine.key.pub;
  const kid = await keyId(pub);
  await org.accept((s) => {
    s.machines = s.machines.filter((x) => x.ref !== m.ref);
    s.retired.push({ keyId: kid, pub, notAfter: new Date().toISOString(), holder: { machine: m.ref } });
  });
}

/** The message kind's first sync on `m`, which announces nothing: an admin's message. */
async function firstSync(m: StoreMachine): Promise<void> {
  held.set(m.ref, [message([org.admin])]);
  await m.sync('message', held.get(m.ref)!, new Map(), { form: 'streams' });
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

// Every count sums every machine the store served, so each case brings its own members, whom no other case's tallies
// name, and its own machines; a case that leaves a list that makes every count unknown (a question list that says no
// `waits`) or a Store that fails puts it right before it ends.
describe('the count', () => {
  it('rides each member’s own push, summed across their machines, with the notice’s alias (acceptance 2)', async () => {
    const [alice, bob] = await members(2);
    const a = await machine([alice.id]);
    const b = await machine([org.admin]);
    await a.sync('task', [], new Map(), { status: status([{ owners: [alice.id], count: 2 }]) });
    await b.sync('question', [], new Map(), { status: status([{ owners: [alice.id], count: 3 }, { owners: [bob.id], count: 4 }]) });
    await firstSync(b);
    const said = await pushesOf(() => say(b, [alice.id, bob.id], 'release-train'), 2);
    const push = { v: 1, store: 'notice', machine: b.ref, name: b.rl1.name, kind: 'message', notice: 'bold-italic', alias: 'release-train' };
    expect(said[alice.id]).toEqual([expect.objectContaining({ ...push, waiting: 5 })]);
    expect(said[bob.id]).toEqual([expect.objectContaining({ ...push, waiting: 4 })]);
    expect(await waitingOf(alice)).toBe(5);
    expect(await waitingOf(alice, 'app')).toBe(5);
    expect(await waitingOf(bob)).toBe(4);
  });

  it('counts a task tally whole for an owner of its machine and not at all for another, whatever owners it names', async () => {
    const [carol, dan] = await members(2);
    const t = await machine([carol.id]);
    const q = await machine([org.admin]);
    await t.sync('task', [], new Map(), { status: status([{ owners: [dan.id], count: 7 }]) });
    await q.sync('question', [], new Map(), { status: status([{ owners: [carol.id], count: 1 }, { owners: [dan.id], count: 2 }]) });
    await firstSync(q);
    const said = await pushesOf(() => say(q, [carol.id, dan.id]), 2);
    expect(said[carol.id]).toEqual([expect.objectContaining({ waiting: 8 })]);
    expect(said[dan.id]).toEqual([expect.objectContaining({ waiting: 2 })]);
    expect('alias' in said[carol.id][0]).toBe(false);
  });

  it('is unknown where a list that counts for the member says no waits, and left out of the push, never sent low', async () => {
    const [erin, finn] = await members(2);
    const t = await machine([erin.id]);
    const q = await machine([org.admin]);
    await t.sync('task', [], new Map(), { status: status([{ owners: [erin.id], count: 3 }]) });
    await firstSync(q);
    const counted = status([{ owners: [erin.id], count: 1 }, { owners: [finn.id], count: 6 }]);
    try {
      await q.sync('question', [], new Map(), { status: status() });
      let said = await pushesOf(() => say(q, [erin.id, finn.id]), 2);
      expect('waiting' in said[erin.id][0]).toBe(false);
      expect('waiting' in said[finn.id][0]).toBe(false);
      expect(await waitingOf(erin)).toBeNull();
      await q.sync('question', [], new Map(), { status: counted });
      // T's task list says none: erin's count cannot be told; finn owns no part of T, so his stands.
      await t.sync('task', [], new Map(), { status: status() });
      said = await pushesOf(() => say(q, [erin.id, finn.id]), 2);
      expect('waiting' in said[erin.id][0]).toBe(false);
      expect(said[finn.id]).toEqual([expect.objectContaining({ waiting: 6 })]);
      expect(await waitingOf(erin, 'app')).toBeNull();
      expect(await waitingOf(finn, 'app')).toBe(6);
    } finally {
      await q.sync('question', [], new Map(), { status: counted });
    }
  });

  it('is unknown where a machine’s Store fails or lacks the call, and the push still goes', async () => {
    const [gail, hugo] = await members(2);
    const t = await machine([gail.id]);
    const q = await machine([org.admin]);
    await t.sync('task', [], new Map(), { status: status([{ owners: [gail.id], count: 9 }]) });
    await q.sync('question', [], new Map(), { status: status([{ owners: [hugo.id], count: 2 }]) });
    await firstSync(q);
    for (const fail of [() => hub.storeFault(t.ref, 'waiting'), () => hub.storeLacks(t.ref, 'waiting')]) {
      await fail();
      try {
        const said = await pushesOf(() => say(q, [gail.id, hugo.id]), 2);
        expect('waiting' in said[gail.id][0]).toBe(false);
        expect('waiting' in said[hugo.id][0]).toBe(false);
      } finally {
        await hub.storeLacks(t.ref, null);
      }
    }
    expect(await waitingOf(gail)).toBe(9);
    expect(await waitingOf(hugo)).toBe(2);
  });

  it('is zero where nothing waits, and a question’s push carries the member’s across machines', async () => {
    const [ivy, jack] = await members(2);
    const c = await machine([org.admin]);
    const q = await machine([org.admin]);
    await q.sync('question', [], new Map(), { status: status([{ owners: [jack.id], count: 3 }]) });
    await firstSync(c);
    await c.sync('question', [], new Map(), { status: status([]) });
    // Ivy owns no machine and no tally names her.
    const zero = await pushesOf(() => say(c, [ivy.id], 'quiet-thread'), 1);
    expect(zero[ivy.id]).toEqual([expect.objectContaining({ machine: c.ref, alias: 'quiet-thread', waiting: 0 })]);
    expect(await waitingOf(ivy)).toBe(0);
    // Jack's question on C: its push carries his count, Q's 3 and C's 1.
    const asked = wholeRecord('question', 'sheet-jack', { n: 1 }, { whose: { of: 'session', session: 's-jack', project: null, owners: [jack.id] }, notice: { id: 'q1', line: 'Which way?' } });
    const said = await pushesOf(() => c.sync('question', [asked], new Map(), { status: status([{ owners: [jack.id], count: 1 }]) }), 1);
    expect(said[jack.id]).toEqual([{ v: 1, store: 'notice', machine: c.ref, name: c.rl1.name, kind: 'question', record: 'sheet-jack', notice: 'q1', line: 'Which way?', session: 's-jack', waiting: 4 }]);
    expect(Object.keys(said)).toEqual([jack.id]);
  });

  it('skips a machine that left the org, unasked, and is still known', async () => {
    const [kim] = await members(1);
    const t = await machine([kim.id]);
    const d = await machine([kim.id]);
    await t.sync('task', [], new Map(), { status: status([{ owners: [kim.id], count: 4 }]) });
    await d.sync('task', [], new Map(), { status: status([{ owners: [kim.id], count: 9 }]) });
    await firstSync(t);
    expect(await waitingOf(kim)).toBe(13);
    // Were D asked, its Store's refusal would make the count unknown.
    await hub.storeLacks(d.ref, 'waiting');
    await remove(d);
    const said = await pushesOf(() => say(t, [kim.id]), 1);
    expect(said[kim.id]).toEqual([expect.objectContaining({ waiting: 4 })]);
    expect(await waitingOf(kim)).toBe(4);
  });

  it('is sent to no member a new state drops between the plan and the delivery', async () => {
    const [lena, mo, nell] = await members(3);
    const q = await machine([org.admin]);
    await q.sync('question', [], new Map(), { status: status([{ owners: [lena.id], count: 2 }, { owners: [mo.id], count: 5 }]) });
    await firstSync(q);
    await hub.storePushHold();
    const said = await pushesOf(async () => {
      await say(q, [lena.id, mo.id, nell.id]);
      await hub.storePushHeld();
      await drop(nell);
      await hub.storePushRelease();
    }, 2);
    expect(Object.keys(said).sort()).toEqual([lena.id, mo.id].sort());
    expect(said[lena.id]).toEqual([expect.objectContaining({ waiting: 2 })]);
    expect(said[mo.id]).toEqual([expect.objectContaining({ waiting: 5 })]);
  });

  it('is unknown where the sum is past a safe integer, within one machine and across two (the read and the push alike)', async () => {
    const [olga, pete] = await members(2);
    const MAX = Number.MAX_SAFE_INTEGER;
    // Within one copy: two owner sets that name olga.
    const q = await machine([org.admin]);
    await q.sync('question', [], new Map(), { status: status([{ owners: [olga.id], count: MAX }, { owners: [olga.id, pete.id], count: 1 }]) });
    await firstSync(q);
    let said = await pushesOf(() => say(q, [olga.id, pete.id]), 2);
    expect('waiting' in said[olga.id][0]).toBe(false);
    expect(said[pete.id]).toEqual([expect.objectContaining({ waiting: 1 })]);
    expect(await waitingOf(olga)).toBeNull();
    // Across two: each of pete's machines a safe tally, their sum not.
    for (const count of [MAX, 2]) {
      const t = await machine([pete.id]);
      await t.sync('task', [], new Map(), { status: status([{ owners: [pete.id], count }]) });
    }
    said = await pushesOf(() => say(q, [olga.id, pete.id]), 2);
    expect('waiting' in said[pete.id][0]).toBe(false);
    expect(await waitingOf(pete, 'app')).toBeNull();
  });
});

describe('a member’s read of their count', () => {
  it('is refused with neither way in, and from another site', async () => {
    const [quinn, rae] = await members(2);
    expect(await quinn.browserFetch(STORE_MEMBER_PATHS.waiting, { cookie: null })).toMatchObject({ status: 401, body: { error: 'no-session' } });
    expect(await quinn.browserFetch(STORE_MEMBER_PATHS.waiting, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
    expect(await quinn.appFetch(STORE_MEMBER_PATHS.waiting, { proof: { member: rae.id } })).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });

  it('answers the caller’s alone', async () => {
    const [sam, tess] = await members(2);
    const q = await machine([org.admin]);
    await q.sync('question', [], new Map(), { status: status([{ owners: [sam.id], count: 3 }, { owners: [tess.id], count: 7 }]) });
    expect(await sam.appFetch(STORE_MEMBER_PATHS.waiting)).toMatchObject({ status: 200, body: { v: 1, waiting: 3 } });
    expect(await tess.browserFetch(STORE_MEMBER_PATHS.waiting)).toMatchObject({ status: 200, body: { v: 1, waiting: 7 } });
    // Sam's session under tess's Access identity is no way in for either.
    expect(await sam.browserFetch(STORE_MEMBER_PATHS.waiting, { as: tess.email })).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });

  it('is judged again where the machine’s ownership moves while the machines are asked, and never counts a tally it no longer owns', async () => {
    const [uma] = await members(1);
    const t = await machine([uma.id]);
    const q = await machine([org.admin]);
    await t.sync('task', [], new Map(), { status: status([{ owners: [uma.id], count: 4 }]) });
    await q.sync('question', [], new Map(), { status: status([{ owners: [uma.id], count: 2 }]) });
    expect(await waitingOf(uma)).toBe(6);
    await hub.storeHold(t.ref, 'waiting');
    const read = waitingOf(uma);
    await hub.storeHeld(t.ref, 'waiting');
    await org.accept((s) => {
      s.machines.find((x) => x.ref === t.ref)!.owners = [org.admin];
    });
    await hub.storeRelease(t.ref, 'waiting');
    expect(await read).toBe(2);
  });

  it('is refused where the caller’s device is removed, or their session ends, while the machines are asked', async () => {
    for (const end of ['revoked', 'signed-out'] as const) {
      const [vic] = await members(1);
      const t = await machine([vic.id]);
      await t.sync('task', [], new Map(), { status: status([{ owners: [vic.id], count: 5 }]) });
      await hub.storeHold(t.ref, 'waiting');
      const read = vic.browserFetch(STORE_MEMBER_PATHS.waiting);
      await hub.storeHeld(t.ref, 'waiting');
      if (end === 'revoked') {
        const revoked = await revokedDevice(vic.id, vic.browser.device);
        await org.accept((s) => {
          const listed = s.members.find((m) => m.id === vic.id)!;
          listed.devices = listed.devices.filter((d) => d.id !== vic.browser.device.id);
          s.revoked.push(...revoked);
        });
      } else {
        expect(await vic.browserFetch(STORE_MEMBER_PATHS.session, { method: 'DELETE' })).toMatchObject({ status: 200 });
      }
      await hub.storeRelease(t.ref, 'waiting');
      expect(await read, end).toMatchObject({ status: 401, body: { error: 'no-session' } });
    }
  });
});

describe('a notice’s alias', () => {
  it('is handed on for whatever kind carries one, a task’s among them', async () => {
    const [wes] = await members(1);
    const m = await machine([wes.id]);
    await m.sync('task', [], new Map(), { status: status([]) });
    const said = await pushesOf(() => m.sync('task', [wholeRecord('task', 't-1', { title: 't' }, { notice: { id: 'notice-t-0001', line: 'Review it', alias: 'board' } })], new Map(), { status: status([{ owners: [wes.id], count: 1 }]) }), 1);
    expect(said[wes.id]).toEqual([expect.objectContaining({ kind: 'task', alias: 'board', waiting: 1 })]);
  });
});

describe('the welcome, where the Store’s probe fails', () => {
  it('lists no store-waits and still connects, the store still said, whether the Store throws or lacks the call', async () => {
    const m = await machine([org.admin]);
    for (const fail of [() => hub.storeFault(m.ref, 'reads'), () => hub.storeLacks(m.ref, 'reads')]) {
      await fail();
      try {
        await m.reconnect();
        expect(m.welcome.capabilities).toContain(RL1_CAPABILITIES.store);
        expect(m.welcome.capabilities).not.toContain(RL1_CAPABILITIES.storeWaits);
        expect((await m.sendList(m.list('task', []))).status).toBe(200);
      } finally {
        await hub.storeLacks(m.ref, null);
      }
    }
    await m.reconnect();
    expect(m.welcome.capabilities).toContain(RL1_CAPABILITIES.storeWaits);
  });
});

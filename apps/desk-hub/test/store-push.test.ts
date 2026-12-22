// One notification (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M4; acceptance 6 and 7, and the
// notification's part of 8): a record that arrives whole with a notice the hub has not seen is pushed once to the store
// subscriptions of the members who may read it, nothing a first sync brings up is announced, a notice is never pushed
// twice (a resend, a new link, a restart, an eviction, a call that failed), and the older road is quiet exactly where
// the store speaks. Pushes are read as the user agent decrypts them.
import { generateSigningKey, isStorePush } from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listing } from '../fake-machine/org';
import { SILENCE_MS } from '../src/objects/store-times';
import { ORG, startLocalHub, type LocalHub } from './support/local';
import { endorsed, revokedDevice } from './support/org';
import { decrypt, userAgent, type UserAgent } from './support/push';
import { TestOrg } from './support/rl1';
import { ON, sha, StoreMachine, streamRecord, wholeRecord } from './support/store-machine';
import { SITE, StoreMember } from './support/store-member';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const PROJECT = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
let other: StoreMember;
const machines: StoreMachine[] = [];
let named = 0;
/** Each user agent by its endpoint, to read what it is pushed. */
const agents = new Map<string, UserAgent>();
/** The owner's store subscriptions (one reading tasks alone, one every kind) and older one; the other's likewise. */
let ownerTasks: UserAgent;
let ownerAll: UserAgent;
let ownerPhone: UserAgent;
let otherStore: UserAgent;
let otherPhone: UserAgent;

async function machine(options: { owners?: string[]; ready?: boolean } = {}): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `push-${++named}`, { owners: options.owners });
  machines.push(m);
  if (options.ready !== false) await m.ready();
  return m;
}

async function agent(name: string): Promise<UserAgent> {
  const ua = await userAgent(`https://push.test/${name}`);
  agents.set(ua.endpoint, ua);
  return ua;
}

/** A store subscription of the member's browser session reading `kinds`. */
async function storeSubscribe(member: StoreMember, ua: UserAgent, kinds: string[]): Promise<void> {
  const kept = await member.browserFetch('/api/store/push', { method: 'PUT', body: { v: 1, endpoint: ua.endpoint, keys: ua.keys, kinds } });
  expect(kept, ua.endpoint).toMatchObject({ status: 200, body: { v: 1 } });
}

/** A subscription by the older route, with Access alone, as the old phone page makes one. */
async function olderSubscribe(member: StoreMember, ua: UserAgent): Promise<void> {
  expect((await hub.fetchAs(member.email, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ua.endpoint, keys: ua.keys } })).status).toBe(200);
}

type Pushed = { to: string; payload: Record<string, unknown> };
/** The pushes `act` raises, by endpoint: waited for until `count` came (none: a beat in which none comes), then a beat
 * more for any beyond them. A store's push is held to Z4's guard, which the hosted site's worker reads it by. */
async function pushesOf(act: () => Promise<unknown>, count: number): Promise<Pushed[]> {
  const from = hub.pushes.length;
  await act();
  const deadline = Date.now() + 5000;
  while (hub.pushes.length < from + count && Date.now() < deadline) await sleep(10);
  await sleep(count === 0 ? 800 : 300);
  const pushed = await Promise.all(
    hub.pushes.slice(from).map(async (p) => ({ to: p.endpoint, payload: JSON.parse(new TextDecoder().decode(await decrypt(agents.get(p.endpoint)!, p.body))) as Record<string, unknown> })),
  );
  for (const p of pushed) if ('store' in p.payload) expect(isStorePush(p.payload), JSON.stringify(p.payload)).toBe(true);
  return pushed.sort((a, b) => (a.to < b.to ? -1 : 1));
}

const task = (id: string, notice?: string, body: Record<string, unknown> = { title: id }, more = {}) =>
  wholeRecord('task', id, body, { ...(notice ? { notice: { id: notice, line: `${id} line` } } : {}), ...more });
const sessionOf = (session: string, owners: string[]) => ({ of: 'session' as const, session, project: null, owners: [...owners].sort() });
/** A notice's push to `ua`, as the hosted site's worker reads it. */
const noticeTo = (ua: UserAgent, m: StoreMachine, kind: string, record: string, notice: string, session: string | null = null): Pushed => ({
  to: ua.endpoint,
  payload: { v: 1, store: 'notice', machine: m.ref, name: m.rl1.name, kind, record, notice, line: `${record} line`, session },
});
const byEndpoint = (pushed: Pushed[]) => [...pushed].sort((a, b) => (a.to < b.to ? -1 : 1));

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE] } });
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.com');
  for (const member of [owner, other]) await member.signIn();
  [ownerTasks, ownerAll, ownerPhone, otherStore, otherPhone] = await Promise.all(['owner-tasks', 'owner-all', 'owner-phone', 'other-store', 'other-phone'].map(agent));
  await storeSubscribe(owner, ownerTasks, ['task']);
  await storeSubscribe(owner, ownerAll, ['task', 'question', 'message']);
  await storeSubscribe(other, otherStore, ['task', 'question']);
  await olderSubscribe(owner, ownerPhone);
  await olderSubscribe(other, otherPhone);
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

describe('a store subscription', () => {
  it('is registered by a browser’s session alone, bound to its device, and dropped by its member', async () => {
    const ua = await agent('registered');
    const call = { v: 1, endpoint: ua.endpoint, keys: ua.keys, kinds: ['task'] };
    expect(await owner.appFetch('/api/store/push', { method: 'PUT', body: call })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'browser-only' } });
    expect(await owner.browserFetch('/api/store/push', { method: 'PUT', body: call, cookie: null })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'missing' } });
    for (const bad of [{ ...call, kinds: [] }, { ...call, device: owner.mac.device.id }, { ...call, endpoint: 'http://push.test/plain' }, 'not json']) {
      expect(await owner.browserFetch('/api/store/push', { method: 'PUT', body: bad }), JSON.stringify(bad)).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
    }
    expect(await owner.browserFetch('/api/store/push', { method: 'PUT', body: call })).toMatchObject({ status: 200, body: { v: 1 } });
    const listed = (await (await hub.fetchAs(owner.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string; device?: string }> };
    expect(listed.subscriptions.find((s) => s.endpoint === ua.endpoint)).toMatchObject({ device: owner.browser.device.id });
    // Another member's drop names an endpoint that is none of theirs: nothing goes.
    expect(await other.browserFetch('/api/store/push', { method: 'DELETE', body: { v: 1, endpoint: ua.endpoint } })).toMatchObject({ status: 200, body: { v: 1 } });
    const m = await machine();
    await m.sync('task', []);
    expect((await pushesOf(() => m.sync('task', [task('t-reg', 'notice-reg-1')]), 3)).map((p) => p.to)).toEqual([ownerAll, ownerTasks, ua].map((u) => u.endpoint).sort());
    expect(await owner.browserFetch('/api/store/push', { method: 'DELETE', body: { v: 1, endpoint: ua.endpoint } })).toMatchObject({ status: 200, body: { v: 1 } });
    expect((await pushesOf(() => m.sync('task', [task('t-reg', 'notice-reg-1'), task('t-reg2', 'notice-reg-2')]), 2)).map((p) => p.to)).toEqual([ownerAll, ownerTasks].map((u) => u.endpoint).sort());
  });
});

describe('a notice', () => {
  it('is announced by no record of a first sync, the one that completes it included, and then once to each of the owner’s subscriptions that reads its kind', async () => {
    const m = await machine();
    const file = Uint8Array.from({ length: 2000 }, (_, i) => i % 251);
    const a = task('a', 'notice-a-0001', { title: 'a' }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }] });
    const b = task('b', 'notice-b-0001');
    const first = await pushesOf(async () => {
      const list = m.list('task', [a, b]);
      await m.sendList(list);
      await m.sendRecords(list, [a, b]);
      expect((await hub.storeView(m.ref)).baselines).toEqual([]);
      // The file completes the first sync: its record is the backlog's.
      expect((await m.put(file)).status).toBe(200);
    }, 0);
    expect(first).toEqual([]);
    expect(await hub.storeView(m.ref)).toMatchObject({ baselines: ['task'], notices: [{ kind: 'task', notice: 'notice-a-0001', record: 'a' }, { kind: 'task', notice: 'notice-b-0001', record: 'b' }] });
    // The other owns no part of the machine: none of their subscriptions hears of it, though one reads tasks.
    const pushed = await pushesOf(() => m.sync('task', [a, b, task('c', 'notice-c-0001')], new Map([[sha(file), file]])), 2);
    expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'c', 'notice-c-0001'), noticeTo(ownerTasks, m, 'task', 'c', 'notice-c-0001')]));
    // A notice whose record waits for its file: nothing while it arrives, one push to each subscription once it is whole.
    const later = Uint8Array.from({ length: 1500 }, (_, i) => (i * 7) % 251);
    const d = task('d', 'notice-d-0002', { title: 'd' }, { bytes: [{ sha256: sha(later), size: later.length, type: 'image/png' }] });
    expect(await pushesOf(() => m.sync('task', [a, b, task('c', 'notice-c-0001'), d]), 0)).toEqual([]);
    expect((await hub.storeView(m.ref)).records.find((r) => r.id === 'd')).toMatchObject({ state: 'arriving' });
    expect(await pushesOf(() => m.put(later), 2)).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'd', 'notice-d-0002'), noticeTo(ownerTasks, m, 'task', 'd', 'notice-d-0002')]));
  });

  it('is not pushed again for the same list, records and notice: on the same link, a new link, after a restart, and with the Store evicted', async () => {
    const m = await machine();
    await m.sync('task', []);
    const records = [task('d', 'notice-d-0001'), task('e')];
    expect(await pushesOf(() => m.sync('task', records), 2)).toHaveLength(2);
    const again = async () => {
      const { list } = await m.sync('task', records);
      expect((await m.sendList(list)).status).toBe(200);
      expect((await m.sendRecords(list, records)).status).toBe(200);
    };
    const pushed = await pushesOf(async () => {
      await again();
      await m.reconnect();
      await again();
      await hub.restart();
      await m.rl1.connect();
      await m.ready();
      await again();
      await hub.evict('Store', `${ORG}:store:${m.ref}`);
      await again();
      // The one new notice, sent last, is the only push of all of it.
      await m.sync('task', [...records, task('f', 'notice-f-0001')]);
    }, 2);
    expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'f', 'notice-f-0001'), noticeTo(ownerTasks, m, 'task', 'f', 'notice-f-0001')]));
  });

  it('is pushed again for a record replaced under a new id and not under the same one, and once more for a record that left and returned', async () => {
    const m = await machine();
    await m.sync('task', []);
    expect(await pushesOf(() => m.sync('task', [task('g', 'notice-g-0001')]), 2)).toHaveLength(2);
    expect(await pushesOf(() => m.sync('task', [task('g', 'notice-g-0001', { title: 'g, revised' })]), 0)).toEqual([]);
    expect(await pushesOf(() => m.sync('task', [task('g', 'notice-g-0002', { title: 'g, reopened' })]), 2)).toEqual(
      byEndpoint([noticeTo(ownerAll, m, 'task', 'g', 'notice-g-0002'), noticeTo(ownerTasks, m, 'task', 'g', 'notice-g-0002')]),
    );
    await m.sync('task', []);
    expect((await hub.storeView(m.ref)).notices).toEqual([]);
    expect(await pushesOf(() => m.sync('task', [task('g', 'notice-g-0002', { title: 'g, reopened' })]), 2)).toHaveLength(2);
  });

  it('of a session’s question goes to the members its envelope names, to their subscriptions that read questions, with the session', async () => {
    const m = await machine();
    await m.sync('question', []);
    const question = wholeRecord('question', 'q-1', { header: 'q' }, { whose: sessionOf('sess-q', [owner.id, other.id]), notice: { id: 'notice-q-0001', line: 'q-1 line' } });
    const pushed = await pushesOf(() => m.sync('question', [question]), 2);
    // `ownerTasks` reads tasks alone.
    expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'question', 'q-1', 'notice-q-0001', 'sess-q'), noticeTo(otherStore, m, 'question', 'q-1', 'notice-q-0001', 'sess-q')]));
  });

  it('of a sheet is its question’s own id, known by the record it came on: each sheet’s `q1` is pushed once, a resend is not, a newer question is (H4, M1)', async () => {
    const m = await machine();
    await m.sync('question', []);
    // A sheet's record is its storage session; the session its envelope names is the keeper's.
    const sheet = (storage: string, notice: string, body: Record<string, unknown> = { asked: notice }) =>
      wholeRecord('question', storage, body, { whose: sessionOf(`${storage}-keeper`, [owner.id]), notice: { id: notice, line: `${storage} line` } });
    const toOwner = (storage: string, notice: string) => [noticeTo(ownerAll, m, 'question', storage, notice, `${storage}-keeper`)];
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-a', 'q1')]), 1)).toEqual(toOwner('sheet-a', 'q1'));
    // Another sheet's first question has the same id: news on its own record.
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-a', 'q1'), sheet('sheet-b', 'q1')]), 1)).toEqual(toOwner('sheet-b', 'q1'));
    // The question rewritten, or the sheet sent again under another digest with the same id: nothing.
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-a', 'q1', { asked: 'q1', revision: 2 }), sheet('sheet-b', 'q1')]), 0)).toEqual([]);
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-a', 'q2'), sheet('sheet-b', 'q1')]), 1)).toEqual(toOwner('sheet-a', 'q2'));
    expect((await hub.storeView(m.ref)).notices.filter((n) => n.kind === 'question')).toEqual([
      { kind: 'question', notice: 'q1', record: 'sheet-a' },
      { kind: 'question', notice: 'q1', record: 'sheet-b' },
      { kind: 'question', notice: 'q2', record: 'sheet-a' },
    ]);
    // A sheet that leaves takes its ids with it, and returning under the same question id is pushed once more.
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-b', 'q1')]), 0)).toEqual([]);
    expect((await hub.storeView(m.ref)).notices.filter((n) => n.kind === 'question')).toEqual([{ kind: 'question', notice: 'q1', record: 'sheet-b' }]);
    expect(await pushesOf(() => m.sync('question', [sheet('sheet-a', 'q2'), sheet('sheet-b', 'q1')]), 1)).toEqual(toOwner('sheet-a', 'q2'));
  });

  it('of a private count keeps its ids under no record: two sheets’ ids are pushed once and held as before (H4, M1)', async () => {
    const m = await machine();
    await m.sync('question', []);
    const [a, b] = ['0f'.repeat(16), '1e'.repeat(16)];
    const status = (notices: string[]) => ({ ...ON, private: [{ owners: [owner.id], count: notices.length, notices }] });
    const head = { v: 1, store: 'private', machine: m.ref, name: m.rl1.name, kind: 'question' };
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: status([a, b]) })), 1)).toEqual([{ to: ownerAll.endpoint, payload: { ...head, count: 2 } }]);
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: status([a, b]) })), 0)).toEqual([]);
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: status([b]) })), 0)).toEqual([]);
    expect((await hub.storeView(m.ref)).notices).toEqual([{ kind: 'question', notice: b, record: null }]);
  });

  it('of a private count pushes each member its owner set names their count, and nothing of a record; a task’s only to an owner of the machine', async () => {
    const m = await machine();
    const status = (...private_: Array<{ owners: string[]; count: number; notices: string[] }>) => ({ ...ON, private: private_.map((p) => ({ ...p, owners: [...p.owners].sort() })) });
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: status({ owners: [owner.id], count: 1, notices: ['private-q-0001'] }) })), 0)).toEqual([]);
    const counted = status({ owners: [owner.id], count: 2, notices: ['private-q-0001', 'private-q-0002'] }, { owners: [owner.id, other.id], count: 1, notices: ['private-q-0003'] });
    const head = { v: 1, store: 'private', machine: m.ref, name: m.rl1.name, kind: 'question' };
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: counted })), 2)).toEqual(
      byEndpoint([
        { to: ownerAll.endpoint, payload: { ...head, count: 3 } },
        { to: otherStore.endpoint, payload: { ...head, count: 1 } },
      ]),
    );
    expect(await pushesOf(() => m.sendList(m.list('question', [], { status: counted })), 0)).toEqual([]);
    await m.sync('task', []);
    const tasks = status({ owners: [other.id], count: 1, notices: ['private-t-0001'] }, { owners: [owner.id], count: 2, notices: ['private-t-0002'] });
    const taskHead = { v: 1, store: 'private', machine: m.ref, name: m.rl1.name, kind: 'task', count: 2 };
    expect(await pushesOf(() => m.sendList(m.list('task', [], { status: tasks })), 2)).toEqual(
      byEndpoint([
        { to: ownerAll.endpoint, payload: taskHead },
        { to: ownerTasks.endpoint, payload: taskHead },
      ]),
    );
  });

  it('of a stream dropped and rebuilt by a sparse list is announced for none of the records it held', async () => {
    const m = await machine();
    const message = (seq: number) => streamRecord('message', 'p', 'w', seq, { text: `m${seq}` }, { whose: sessionOf('sess-m', [owner.id]), notice: { id: `notice-m-000${seq}`, line: `p/w/${seq} line` } });
    expect(await pushesOf(() => m.sync('message', [message(1), message(2), message(3)], new Map(), { form: 'streams' }), 0)).toEqual([]);
    // As many numbers held as the list counts, and another digest: the hub drops the stream's copy and wants it all.
    const pushed = await pushesOf(async () => {
      const { want } = await m.sync('message', [message(1), message(3), message(4)], new Map(), { form: 'streams' });
      expect(want).toEqual([{ project: 'p', writer: 'w', after: null, held: 0 }]);
    }, 1);
    expect(pushed).toEqual([noticeTo(ownerAll, m, 'message', 'p/w/4', 'notice-m-0004', 'sess-m')]);
    expect((await hub.storeView(m.ref)).notices.map((n) => n.notice)).toEqual(['notice-m-0001', 'notice-m-0003', 'notice-m-0004']);
  });

  it('taken before the baseline is backlog however it was taken: one that arrived already lapsed is not pushed when shown later', async () => {
    const m = await machine();
    const lapsed = task('o', 'notice-o-0001', { title: 'o' }, { lapses: new Date((await hub.storeView(m.ref)).now - 60_000).toISOString() });
    expect(await pushesOf(() => m.sync('task', [lapsed]), 0)).toEqual([]);
    expect(await hub.storeView(m.ref)).toMatchObject({ baselines: ['task'], records: [{ id: 'o', state: 'erased' }] });
    // The record comes back under the same notice, now whole and shown: still the backlog's. Another one is news.
    expect(await pushesOf(() => m.sync('task', [task('o', 'notice-o-0001', { title: 'o, again' }), task('p', 'notice-p-0001')]), 2)).toEqual(
      byEndpoint([noticeTo(ownerAll, m, 'task', 'p', 'notice-p-0001'), noticeTo(ownerTasks, m, 'task', 'p', 'notice-p-0001')]),
    );
  });

  it('made ready while a new state drops an owner is not sent to that owner', async () => {
    const m = await machine({ owners: [org.admin, other.id] });
    await m.sync('task', []);
    await hub.storePushHold();
    const pushed = await pushesOf(async () => {
      await m.sync('task', [task('q', 'notice-q-0002')]);
      await hub.storePushHeld();
      // The other's device stays listed; only their ownership goes.
      await org.accept((s) => {
        s.machines.find((x) => x.ref === m.ref)!.owners = [org.admin];
      });
      await hub.storePushRelease();
    }, 2);
    expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'q', 'notice-q-0002'), noticeTo(ownerTasks, m, 'task', 'q', 'notice-q-0002')]));
  });

  it('made ready for a subscription that another member registers again meanwhile is not sent to it', async () => {
    const m = await machine();
    const moving = await agent('moving');
    await storeSubscribe(owner, moving, ['task']);
    await m.sync('task', []);
    await hub.storePushHold();
    try {
      const pushed = await pushesOf(async () => {
        await m.sync('task', [task('r', 'notice-r-0001')]);
        await hub.storePushHeld();
        // The same endpoint, now the other's: the head and the certificates stay where they were.
        await storeSubscribe(other, moving, ['task']);
        await hub.storePushRelease();
      }, 2);
      expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'r', 'notice-r-0001'), noticeTo(ownerTasks, m, 'task', 'r', 'notice-r-0001')]));
    } finally {
      expect(await other.browserFetch('/api/store/push', { method: 'DELETE', body: { v: 1, endpoint: moving.endpoint } })).toMatchObject({ status: 200, body: { v: 1 } });
    }
  });

  it('is pushed by no one, then or later, when the Registry fails the one call that would send it', async () => {
    const m = await machine();
    await m.sync('task', []);
    const failed = () => hub.runtimeLogs.some((l) => /"event":"changed-failed","notices":1,/.test(l.message));
    expect(failed()).toBe(false);
    // Every push from before the failed call on: none for its notice then, none later, and the next notice's alone.
    const pushed = await pushesOf(async () => {
      await hub.registryLacks('storeChanged');
      try {
        await m.sync('task', [task('h', 'notice-h-0001')]);
        const deadline = Date.now() + 5000;
        while (!failed() && Date.now() < deadline) await sleep(10);
        expect(failed()).toBe(true);
      } finally {
        await hub.registryLacks(null);
      }
      await m.sync('task', [task('h', 'notice-h-0001')]);
      await m.sync('task', [task('h', 'notice-h-0001'), task('i', 'notice-i-0001')]);
    }, 2);
    expect(pushed).toEqual(byEndpoint([noticeTo(ownerAll, m, 'task', 'i', 'notice-i-0001'), noticeTo(ownerTasks, m, 'task', 'i', 'notice-i-0001')]));
  });
});

describe('a machine thirty days silent', () => {
  it('is asked for its lists at its next store-ready, and announces nothing of what returns: a record pushed before, and one new', async () => {
    const m = await machine();
    await m.sync('task', []);
    const seen = task('s', 'notice-s-0001');
    expect(await pushesOf(() => m.sync('task', [seen]), 2)).toHaveLength(2);
    await hub.storeClock(m.ref, SILENCE_MS + 3_600_000);
    expect(await m.ready()).toMatchObject({ lists: true });
    expect(await pushesOf(() => m.sync('task', [seen, task('t', 'notice-t-0001')]), 0)).toEqual([]);
    // That first sync whole, the kind has its baseline again, and the next notice is news.
    expect(await pushesOf(() => m.sync('task', [seen, task('t', 'notice-t-0001'), task('u', 'notice-u-0001')]), 2)).toEqual(
      byEndpoint([noticeTo(ownerAll, m, 'task', 'u', 'notice-u-0001'), noticeTo(ownerTasks, m, 'task', 'u', 'notice-u-0001')]),
    );
  });
});

describe('one road', () => {
  const SESSION = '1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b';
  const notify = (m: StoreMachine, cause?: string, session = SESSION) =>
    m.rl1.send([{ t: 'notify', session, project: PROJECT, kind: 'waiting', pending: 1, ...(cause ? { cause } : {}) } as never]);
  const older = (ua: UserAgent, m: StoreMachine, session = SESSION): Pushed => ({ to: ua.endpoint, payload: { project: PROJECT, machine: m.ref, session, kind: 'waiting' } });
  const listed = async (m: StoreMachine, session: string, owners: string[]) =>
    m.rl1.endpoint.listing(await listing(m.rl1.machine, session, 1, { owners: [...owners].sort(), project: PROJECT, lane: 'B', state: 'waiting', title: 't' }));

  it('leaves a question or a message from a connection that said store-ready unsent to an owner the store notifies of it, and sends any other notify as before, to no store subscription', async () => {
    // Three owners of one session, on one ready connection: the owner's store subscriptions read questions and messages,
    // the other's questions alone, and the third has none, only an older one.
    const third = await StoreMember.join(org, 'third@example.com');
    const thirdPhone = await agent('third-phone');
    await olderSubscribe(third, thirdPhone);
    const m = await machine();
    await listed(m, SESSION, [owner.id, other.id, third.id]);
    expect(await pushesOf(async () => notify(m, 'question'), 1), 'question').toEqual([older(thirdPhone, m)]);
    expect(await pushesOf(async () => notify(m, 'message'), 2), 'message').toEqual(byEndpoint([older(otherPhone, m), older(thirdPhone, m)]));
    for (const cause of [undefined, 'request']) {
      expect(await pushesOf(async () => notify(m, cause), 3), String(cause)).toEqual(byEndpoint([older(ownerPhone, m), older(otherPhone, m), older(thirdPhone, m)]));
    }
    // A connection that never said store-ready: its machine syncs nothing to the store, and the older road is the one.
    const unready = await machine({ ready: false });
    const LATE = '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
    await listed(unready, LATE, [owner.id]);
    expect(await pushesOf(async () => notify(unready, 'question', LATE), 1)).toEqual([older(ownerPhone, unready, LATE)]);
  });

  it('takes a store subscription’s endpoint for the older road’s once the older route keeps it: it reads no store notice', async () => {
    const m = await machine();
    await m.sync('task', []);
    const moved = await agent('moved');
    await storeSubscribe(owner, moved, ['task']);
    await olderSubscribe(owner, moved);
    expect((await pushesOf(() => m.sync('task', [task('j', 'notice-j-0001')]), 2)).map((p) => p.to)).toEqual([ownerAll, ownerTasks].map((u) => u.endpoint).sort());
    await listed(m, SESSION, [owner.id]);
    expect(await pushesOf(async () => notify(m, 'request'), 2)).toEqual(byEndpoint([older(moved, m), older(ownerPhone, m)]));
  });
});

describe('the switch', () => {
  it('turned off, leaves no owner quiet on the older road though the frame says its connection was store-ready', async () => {
    const m = await machine({ ready: false });
    const SESSION = '3b4c5d6e-7f8a-4b9c-8d0e-1f2a3b4c5d6e';
    expect((await hub.registryRpc<{ ok: boolean }>('storeListing', await listing(m.rl1.machine, SESSION, 1, { owners: [owner.id], project: PROJECT, lane: 'B', state: 'waiting', title: 't' }))).ok).toBe(true);
    const notice = { project: PROJECT, session: SESSION, kind: 'waiting', cause: 'question', storeReady: true };
    expect(await pushesOf(() => hub.registryRpc('notify', m.ref, notice), 0)).toEqual([]);
    await hub.restart({ store: null });
    try {
      // The owner's older subscriptions (an earlier test gave them another), each the older payload; no store one.
      const pushed = await pushesOf(() => hub.registryRpc('notify', m.ref, notice), 1);
      expect(pushed.map((p) => p.to)).toContain(ownerPhone.endpoint);
      expect(pushed.map((p) => p.to)).not.toContain(ownerAll.endpoint);
      for (const p of pushed) expect(p.payload).toEqual({ project: PROJECT, machine: m.ref, session: SESSION, kind: 'waiting' });
    } finally {
      await hub.restart({ store: { sites: [SITE] } });
    }
  });
});

describe('a device', () => {
  it('a new state drops is sent nothing', async () => {
    const m = await machine({ owners: [org.admin, other.id] });
    await m.sync('task', []);
    expect((await pushesOf(() => m.sync('task', [task('k', 'notice-k-0001')]), 3)).map((p) => p.to)).toEqual([ownerAll, ownerTasks, otherStore].map((u) => u.endpoint).sort());
    const revoked = await revokedDevice(org.admin, owner.browser.device);
    await org.accept((s) => {
      const admin = s.members.find((member) => member.id === org.admin)!;
      admin.devices = admin.devices.filter((d) => d.id !== owner.browser.device.id);
      s.revoked.push(...revoked);
    });
    expect(await pushesOf(() => m.sync('task', [task('k', 'notice-k-0001'), task('l', 'notice-l-0001')]), 1)).toEqual([noticeTo(otherStore, m, 'task', 'l', 'notice-l-0001')]);
  });
});

describe('a passkey', () => {
  it('replaced on its device stops the store subscription a session made under it registered, which a sign-out keeps', async () => {
    const member = await StoreMember.join(org, 'rekeyed@example.com');
    await member.signIn();
    const ua = await agent('rekeyed-store');
    await storeSubscribe(member, ua, ['task']);
    expect(await member.browserFetch('/api/store/session', { method: 'DELETE' })).toMatchObject({ status: 200, body: { v: 1 } });
    const m = await machine({ owners: [org.admin, member.id] });
    await m.sync('task', []);
    expect((await pushesOf(() => m.sync('task', [task('r', 'notice-r-0001')]), 1)).map((p) => p.to)).toContain(ua.endpoint);
    // The device keeps its id and its channel keys; only its passkey is another.
    const passkey = new SoftwareAuthenticator(await generateSigningKey(), Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), SITE, 'none');
    const device = await endorsed(ORG, member.id, { ...member.browser, device: { ...member.browser.device, passkey: passkey.passkey } }, member.mac);
    await org.accept((s) => {
      const devices = s.members.find((x) => x.id === member.id)!.devices;
      devices.splice(devices.findIndex((d) => d.id === device.device.id), 1, device.device);
    });
    expect((await pushesOf(() => m.sync('task', [task('r', 'notice-r-0001'), task('s', 'notice-s-0001')]), 0)).map((p) => p.to)).not.toContain(ua.endpoint);
    const listed = (await (await hub.fetchAs(member.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string }> };
    expect(listed.subscriptions.map((x) => x.endpoint)).not.toContain(ua.endpoint);
  });
});

// Last in the file: it starts the hub again, which drops every connection.
describe('a site taken away', () => {
  it('sends a store subscription made there nothing, and leaves its member’s older notice unquieted, the subscription kept', async () => {
    const member = await StoreMember.join(org, 'sited@example.com');
    await member.signIn();
    const ua = await agent('sited-store');
    const phone = await agent('sited-phone');
    await storeSubscribe(member, ua, ['task', 'question']);
    await olderSubscribe(member, phone);
    await hub.restart({ store: { sites: ['elsewhere.test'] } });
    try {
      const m = await machine({ owners: [org.admin, member.id] });
      await m.sync('task', []);
      expect((await pushesOf(() => m.sync('task', [task('u', 'notice-u-0001')]), 0)).map((p) => p.to)).not.toContain(ua.endpoint);
      const SESSION = '4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f';
      expect((await hub.registryRpc<{ ok: boolean }>('storeListing', await listing(m.rl1.machine, SESSION, 1, { owners: [member.id], project: PROJECT, lane: 'B', state: 'waiting', title: 't' }))).ok).toBe(true);
      const notice = { project: PROJECT, session: SESSION, kind: 'waiting', cause: 'question', storeReady: true };
      expect((await pushesOf(() => hub.registryRpc('notify', m.ref, notice), 1)).map((p) => p.to)).toEqual([phone.endpoint]);
      const listed = (await (await hub.fetchAs(member.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string }> };
      expect(listed.subscriptions.map((x) => x.endpoint)).toContain(ua.endpoint);
    } finally {
      await hub.restart({ store: { sites: [SITE] } });
    }
  });
});

// Fleet View FV2's acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M4; its Acceptance, clause by clause): built `mawsd` daemons with `MAWS_FLEET_STORE=1`, enrolled and listed on desk-hub's
// Worker in Miniflare with the hosted store on (miniflare-hub.ts), sminos scripted behind each (fleet-machine.ts: its
// commands and its side of RL10), and the store's scripted member in front (apps/desk-hub/test/support/store-member.ts),
// which reads through the store's member routes and presses as the MAWS app does. "The bytes uploaded" are every body a
// daemon sent under `/machine/store/`, captured at its proxy. "Off" is the daemon stopped; "killed" is its process ended
// at the scripted door's barrier between applying a line and printing the verdict. A search for what must be absent is
// first shown to find it in a control. Skipped without a build, as the endpoint's process scene is; class 1a builds first.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeIndexPath, storeRecordsPath, type PressFate, type StoreIndex, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { CHANNEL_KIND, SESSION_KIND, type ChannelBody, type SessionBody } from '@shared/fleet/records';
import { mergeFleet, type FleetCopy } from '@shared/fleet/merge';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { cid, HERE, row, shown, sid, tid } from './fleet-support';
import { FleetMachine, MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine. */
let owner: StoreMember;
/** A member who owns no machine but where a case makes them an owner. */
let other: StoreMember;
const machines: FleetMachine[] = [];
let made = 0;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-fleet-store-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.test');
});

afterEach(async () => {
  for (const m of machines.splice(0)) await m.dispose();
});

afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

// --- the scene ----------------------------------------------------------------------------------------------------

/** A machine whose sminos holds `members` and prints `rows`, started and enrolled with `owners`, sminos linked. */
async function machine(base: string, owners: string[], members: HeldMember[], rows: unknown[], shows: Record<string, unknown> = {}): Promise<FleetMachine> {
  const name = `${base}-${++made}`; // a name, and a profile, of its own
  const m = await FleetMachine.create(scratch, preload, hub, name);
  machines.push(m);
  onTestFailed(() => void process.stdout.write(`--- ${name}'s mawsd log\n${m.log()}\n`));
  for (const held of members) m.put(held);
  m.listing(rows);
  for (const [id, object] of Object.entries(shows)) m.show(id, object);
  await m.start();
  await m.enroll(org, owners);
  return m;
}

const held = (n: number, fields: Partial<HeldMember> = {}): HeldMember => ({ session: sid(n), alias: `seat-${n}`, owners: ['@machine'], ...fields });

type Copy = { index: StoreIndex; sessions: Map<string, StoreRead>; channels: Map<string, StoreRead> };

/**
 * What `member` reads of machine `m` through the store's member routes: the index, and every record it names, read
 * again where a list arrived between the two reads (a record the index named and the read no longer serves).
 */
async function copyOf(member: StoreMember, m: FleetMachine): Promise<Copy> {
  for (;;) {
    const answer = await member.appFetch(storeIndexPath(m.ref));
    if (answer.status !== 200) throw new Error(`the index: ${answer.status} ${JSON.stringify(answer.body)}`);
    const index = answer.body as StoreIndex;
    const named = (kind: string) => ((entry) => (entry !== undefined && entry.form === 'whole' ? entry.records.map((r) => r.id) : []))(index.kinds.find((k) => k.kind === kind));
    const sessions = await readIds(member, m, SESSION_KIND, named(SESSION_KIND));
    const channels = await readIds(member, m, CHANNEL_KIND, named(CHANNEL_KIND));
    if (sessions.size === named(SESSION_KIND).length && channels.size === named(CHANNEL_KIND).length) return { index, sessions, channels };
  }
}

/** The records of `kind` by their exact ids, as `member` may read them. */
async function readIds(member: StoreMember, m: FleetMachine, kind: string, ids: string[]): Promise<Map<string, StoreRead>> {
  if (ids.length === 0) return new Map();
  const answer = await member.appFetch(storeRecordsPath(m.ref), { body: { v: 1, kind, ids } });
  if (answer.status !== 200) throw new Error(`the records: ${answer.status} ${JSON.stringify(answer.body)}`);
  return new Map((answer.body.records as StoreRead[]).map((r) => [r.envelope.id, r]));
}

const kindOf = (copy: Copy, kind: string) => copy.index.kinds.find((k) => k.kind === kind);
const sessionBody = (r: StoreRead | undefined) => r?.body as SessionBody | undefined;
const channelBody = (r: StoreRead | undefined) => r?.body as ChannelBody | undefined;
const fleetCopy = (m: FleetMachine, copy: Copy): FleetCopy => ({ machine: m.ref as never, sessions: [...copy.sessions.values()].map((r) => r.body as SessionBody), channels: [...copy.channels.values()].map((r) => r.body as ChannelBody) });

/** The `channel` records a daemon uploaded (each records call's), as text: what a search of channel bodies alone reads. */
function channelsUploaded(m: FleetMachine): string {
  const records = m.proxy.bodies
    .filter((b) => b.path === '/machine/store/records')
    .flatMap((b) => (JSON.parse(b.body) as { kind: string; records: unknown[] }).kind === CHANNEL_KIND ? (JSON.parse(b.body) as { records: unknown[] }).records : []);
  return JSON.stringify(records);
}

/** The door started no act on `m`, proved on its start log (which must hold the listing's read, a known command). */
const noActStarted = (m: FleetMachine) => expect(m.actsStarted()).toBe(0);

/** Waits until nothing more is uploaded for `quietMs`: the sync's passes have settled. */
async function settled(m: FleetMachine, quietMs = 4_000): Promise<void> {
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

// --- presses ------------------------------------------------------------------------------------------------------

/** A line of `act` on thread `n`, shown session `n`, under a new key (`fields` laid over it). */
function line(act: string, n: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  const base = { v: 1, key: crypto.randomUUID(), act };
  if (act === 'pin' || act === 'unpin') return { ...base, channel: cid(1), machine: 'mac-b.test', ...fields };
  if (act === 'retire') return { ...base, thread: tid(n), session: sid(n), ...fields };
  if (act === 'create') return { ...base, name: 'launch', thread: tid(n), session: sid(n), ...fields };
  return { ...base, channel: cid(1), thread: tid(n), session: sid(n), ...fields };
}

/** A press of kind `channel` carrying `l`, by `member`'s Mac, sent as the app sends it; its key. */
async function press(member: StoreMember, m: FleetMachine, l: Record<string, unknown>, key?: string): Promise<string> {
  const signed = await member.press('mac', m.ref, { kind: 'channel', record: null, bound: null, bytes: [], lines: [l as never], ...(key === undefined ? {} : { key }) });
  const sent = await member.send('app', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return signed.key;
}

async function fate(member: StoreMember, m: FleetMachine, key: string): Promise<PressFate> {
  const answer = await member.fate('app', m.ref, key);
  if (answer.status !== 200) throw new Error(`the fate: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body.fate as PressFate;
}

const isAnswered = (f: PressFate) => 'receipt' in f || 'refusal' in f || 'end' in f;
const answered = (member: StoreMember, m: FleetMachine, key: string) => until(async () => ((f) => (isAnswered(f) ? f : null))(await fate(member, m, key)), `press ${key} answered`);
const receipt = (f: PressFate) => ('receipt' in f ? f.receipt : f);
const refusal = (f: PressFate) => ('refusal' in f ? { refusal: f.refusal, ...(f.detail === undefined ? {} : { detail: f.detail }) } : f);

// --- the clauses --------------------------------------------------------------------------------------------------

describe.skipIf(!existsSync(MAWSD))('Fleet View FV2 on the hub’s local runtime', () => {
  it('1: sessions and channels reach the hub, and stay after the daemon stops', async () => {
    const m = await machine(
      'fleet-one',
      [owner.id],
      [held(1, { state: 'working', channels: [cid(1)] }), held(2, { state: 'stopped', channels: [cid(1), cid(2)] }), held(3, { lane: 'B' })],
      [row(1, { state: 'working', channels: [cid(1)], owners: [owner.id] }), row(2, { state: 'stopped', channels: [cid(1), cid(2)], owners: [owner.id] }), row(3, { released: true, thread: null, kind: 'released', owners: [owner.id] })],
      { [cid(1)]: shown(cid(1), 'parser', [tid(1), tid(2)]), [cid(2)]: shown(cid(2), 'docs', [tid(2)]) },
    );
    const synced = await until(async () => ((c) => (c.sessions.size === 3 && c.channels.size === 2 ? c : null))(await copyOf(owner, m)), 'both kinds read');
    expect([...synced.sessions.keys()].sort()).toEqual([sid(1), sid(2), sid(3)].sort());
    expect([...synced.channels.keys()].sort()).toEqual([cid(1), cid(2)].sort());
    expect(sessionBody(synced.sessions.get(sid(2)))!.row).toMatchObject({ state: 'stopped', channels: [cid(1), cid(2)] });
    const released = synced.sessions.get(sid(3))!;
    expect(sessionBody(released)).toMatchObject({ lane: 'B' });
    expect(released.envelope.whose).toEqual({ of: 'session', session: sid(3), project: 'work', owners: [owner.id] });
    for (const r of synced.channels.values()) expect(r.envelope.whose).toEqual({ of: 'machine' });
    await settled(m);
    const before = await copyOf(owner, m);

    await m.stop();
    const stopped = Date.now();
    const after = await copyOf(owner, m);
    const digests = (c: Copy) => [...c.sessions.values(), ...c.channels.values()].map((r) => `${r.envelope.id} ${r.digest}`).sort();
    expect(digests(after)).toEqual(digests(before));
    expect(after.index.heard).not.toBeNull();
    expect(Date.parse(after.index.heard!)).toBeLessThanOrEqual(stopped);
    await sleep(3_000);
    expect((await copyOf(owner, m)).index.heard).toBe(after.index.heard);
  });

  it('2: a session that ends or turns private leaves at the next sync, counted private for its owner', async () => {
    const m = await machine(
      'fleet-two',
      [owner.id],
      [held(1, { channels: [cid(1)] }), held(2, { channels: [cid(1)] }), held(3)],
      [row(1, { channels: [cid(1)], owners: [owner.id] }), row(2, { channels: [cid(1)], owners: [owner.id] }), row(3, { owners: [owner.id] })],
      { [cid(1)]: shown(cid(1), 'parser', [tid(1), tid(2)]) },
    );
    await until(async () => (await copyOf(owner, m)).sessions.size === 3, 'the sessions read');
    m.listing(m.rows().filter((r) => r.session !== sid(1)));
    m.gone(sid(1));
    m.put(held(2, { access: 'private', channels: [cid(1)] }));
    const after = await until(async () => ((c) => (c.sessions.size === 1 ? c : null))(await copyOf(owner, m)), 'the two gone from the index', 30_000);
    expect([...after.sessions.keys()]).toEqual([sid(3)]);
    expect(kindOf(after, SESSION_KIND)!.private).toBe(1);
  });

  it('3 and 5: one channel on two machines is two records, one channel merged; a stale copy brings no one back', async () => {
    // each copy of the channel names its members by ids and aliases of their own, which no session body carries
    const MEMBERS = [
      { alias: 'x-member-alias', session: 'a1a1a1a1-0000-4000-8000-00000000a1a1', thread: tid(1), machine: 'mac-x.test' },
      { alias: 'y-member-alias', session: 'b2b2b2b2-0000-4000-8000-00000000b2b2', thread: tid(2), machine: 'mac-y.test' },
    ];
    const x = await machine('fleet-x', [owner.id], [held(1, { channels: [cid(1)] })], [row(1, { machine: 'mac-x.test', channels: [cid(1)], owners: [owner.id] })], { [cid(1)]: shown(cid(1), 'shared', [tid(1)], { members: [MEMBERS[0]] }) });
    const y = await machine('fleet-y', [owner.id], [held(2, { channels: [cid(1)] })], [row(2, { machine: 'mac-y.test', channels: [cid(1)], owners: [owner.id] })], { [cid(1)]: shown(cid(1), 'shared', [tid(2), tid(1)], { members: MEMBERS }) });
    const read = async (m: FleetMachine) => until(async () => ((c) => (c.channels.has(cid(1)) && c.sessions.size === 1 ? c : null))(await copyOf(owner, m)), `${m.name} read`);
    const merged = mergeFleet([fleetCopy(x, await read(x)), fleetCopy(y, await read(y))]);
    expect(merged.channels).toHaveLength(1);
    expect(merged.channels[0]!.members.map((member) => `${member.machine} ${member.session}`).sort()).toEqual([`${x.ref} ${sid(1)}`, `${y.ref} ${sid(2)}`].sort());

    // X drops its thread from the channel
    x.listing([row(1, { machine: 'mac-x.test', channels: [], owners: [owner.id] })]);
    x.put(held(1, { channels: [] }));
    const dropped = await until(async () => ((c) => (!c.channels.has(cid(1)) && sessionBody(c.sessions.get(sid(1)))?.row.channels?.length === 0 ? c : null))(await copyOf(owner, x)), 'X synced the drop', 30_000);
    // Y's copy still lists X's thread among the members and holds a pending request to add it; Y syncs last (the owner
    // pinned there, so its door's act shows the channel again)
    const pending = { id: `01${'e'.repeat(30)}`, op: 'add', thread: tid(1), session: sid(1), target: 'seat-1', by: 'x', ts: '2026-12-04T11:00:00Z', state: 'pending', reason: null, machine: HERE, mine: true };
    y.show(cid(1), shown(cid(1), 'shared', [tid(2), tid(1)], { members: MEMBERS, requests: [pending] }));
    await answered(owner, y, await press(owner, y, line('pin', 0)));
    const last = await until(async () => ((c) => (channelBody(c.channels.get(cid(1)))?.requests.some((r) => r.state === 'pending') ? c : null))(await copyOf(owner, y)), 'Y synced last', 30_000);
    const after = mergeFleet([fleetCopy(x, dropped), fleetCopy(y, last)]);
    expect(after.channels.flatMap((c) => c.members.map((member) => member.session))).toEqual([sid(2)]);
    // The control: what Y's sminos printed names X's thread, and names members
    const printed = readFileSync(join(y.files, 'channels', `${cid(1)}.json`), 'utf8');
    expect(printed).toContain(tid(1));
    expect(printed).toContain('"members"');
    const xPrinted = readFileSync(join(x.files, 'channels', `${cid(1)}.json`), 'utf8');
    for (const member of MEMBERS) for (const word of [member.alias, member.session]) expect(printed).toContain(word);
    for (const word of [MEMBERS[0]!.alias, MEMBERS[0]!.session]) expect(xPrinted).toContain(word);
    expect(y.proxy.uploaded()).not.toContain(tid(1));
    // the channel records each machine uploaded, under every copy it sent: no member list, and no member by id or alias
    const channelBodies = channelsUploaded(x) + channelsUploaded(y);
    expect(channelsUploaded(x)).toContain(cid(1)); // the search reads channel records that were sent
    expect(channelsUploaded(y)).toContain(cid(1));
    expect(channelBodies).not.toContain('"members"');
    for (const member of MEMBERS) for (const word of [member.alias, member.session]) expect(channelBodies).not.toContain(word);
  });

  describe('4: nothing of a private session leaves, nothing of a session with other owners reaches the machine’s readers', () => {
    const SUMMARY = 'secret summary';
    const SECRETS = [sid(1), tid(1), 'secret-alias', 'secret works-on', SUMMARY];
    /** What session 2's row shows that session 1 wrote (sminos names session 1 as each one's writer). */
    const DRAWN = ['drawn summary by one', 'drawn works-on by one', 'drawn status by one'];
    const REQUEST = `01${'e'.repeat(30)}`;
    /**
     * Session 1 is lead of channel 1, wrote a pin there, is the target of a request this machine wrote (by its id and
     * alias), owns a devcloud host of the pool, spawned session 2, and wrote session 2's summary, works-on line and status.
     */
    const fiveRoles = (name: string, machineOwners: string[], owners: string[]) =>
      machine(
        name,
        machineOwners,
        [held(1, { owners, channels: [cid(1)] }), held(2, { channels: [cid(1)] })],
        [
          // the works-on line and the summary its own session's (sminos 1.89.0 names their writer), so sent while public (F3)
          row(1, { alias: 'secret-alias', charge: 'secret works-on', charge_age: null, summary: { doing: SUMMARY }, channels: [cid(1)], owners }),
          row(2, {
            channels: [cid(1)],
            origin: { kind: 'sminos-spawn', spawnerSession: sid(1) },
            owners: machineOwners,
            summary: { doing: DRAWN[0] },
            summary_session: sid(1),
            charge: DRAWN[1],
            charge_age: 5,
            charge_session: sid(1),
            status: DRAWN[2],
            status_session: sid(1),
          }),
        ],
        {
          [cid(1)]: shown(cid(1), 'work', [tid(1), tid(2)], {
            pins: [{ machine: HERE, op: 'add', writer: `${HERE}/${sid(1)}`, seq: 2, ts: '2026-12-04T10:00:01Z' }],
            requests: [{ id: REQUEST, op: 'add', thread: tid(1), session: sid(1), target: 'secret-alias', by: 'x', ts: '2026-12-04T10:00:00Z', state: 'applied', reason: null, machine: HERE, mine: true }],
            pool: [{ machine: 'vm-b.test', live: 1, stopped: 0, by_hand: true, vm: { adopted: true, account: 'acct@example.test', provider: 'gcp', owner: { creator: '@x', thread: tid(1), session: sid(1), alias: 'secret-alias' }, created: 1, spent: 1, currency: 'USD' } }],
          }),
        },
      );
    const bothRead = (member: StoreMember, m: FleetMachine, sessions: number) => until(async () => ((c) => (c.sessions.size === sessions && c.channels.size === 1 ? c : null))(await copyOf(member, m)), `${m.name} read`);

    it('from the sync after it turns private, the bytes uploaded hold none of its ids, alias, works-on line or summary', async () => {
      const m = await fiveRoles('fleet-private', [owner.id], ['@machine']);
      await bothRead(owner, m, 2);
      await settled(m);
      // The control: before the turn the search finds each, the summary among them while the session is public, and
      // session 2's record carries what session 1 wrote, since session 1 is sent with owners covering it
      for (const word of [...SECRETS, ...DRAWN]) expect(m.proxy.uploaded()).toContain(word);
      const before = await copyOf(owner, m);
      for (const word of DRAWN) expect(JSON.stringify(before.sessions.get(sid(2)))).toContain(word);
      expect(channelBody(before.channels.get(cid(1)))!.requests.find((r) => r.id === REQUEST)).toMatchObject({ thread: tid(1) });
      const from = m.proxy.bodies.length;
      m.put(held(1, { access: 'private', channels: [cid(1)] })); // with the listing service's kept listing still warm
      // the turn is whole once session 1 has left, session 2's replacement body (its drawn fields cut) has arrived and the
      // channel's cut copy is held: the hub keeps session 2's old body until its upload lands, which a channel pass can precede
      const cut = (c: Copy) => {
        const spawned = sessionBody(c.sessions.get(sid(2)))?.row;
        const request = channelBody(c.channels.get(cid(1)))?.requests.find((r) => r.id === REQUEST);
        return c.sessions.size === 1 && spawned?.summary === null && spawned.charge === null && spawned.status === null && request?.thread === null && !JSON.stringify([...c.channels.values()]).includes(tid(1));
      };
      await until(async () => cut(await copyOf(owner, m)), 'the private session cut', 30_000);
      await settled(m);
      const after = await copyOf(owner, m); // read again once nothing more is uploaded
      expect(m.proxy.bodies.length).toBeGreaterThan(from);
      for (const word of [...SECRETS, ...DRAWN]) expect(m.proxy.uploaded(from)).not.toContain(word);
      // session 2's record and the channel's survive the turn, cut: the fields went, not the records
      const spawned = after.sessions.get(sid(2));
      expect(sessionBody(spawned)!.row).toMatchObject({ origin: { kind: 'sminos-spawn', spawnerSession: null }, summary: null, charge: null, status: null });
      for (const word of DRAWN) expect(JSON.stringify(spawned)).not.toContain(word);
      expect(channelBody(after.channels.get(cid(1)))!.requests.find((r) => r.id === REQUEST)).toMatchObject({ thread: null, state: 'applied' });
    });

    it('a session one member owns, on a machine two own: its record is its owner’s, and neither the channels nor its spawned session name it', async () => {
      const m = await fiveRoles('fleet-two-owners', [owner.id, other.id], [owner.id]);
      const mine = await bothRead(owner, m, 2);
      const theirs = await bothRead(other, m, 1);
      // The control: its own record, which its owner reads, holds each
      const own = JSON.stringify(mine.sessions.get(sid(1)));
      for (const word of SECRETS) expect(own).toContain(word);
      // the machine's other owner: not in its index, and not served by its exact id
      expect([...theirs.sessions.keys()]).toEqual([sid(2)]);
      expect((await readIds(other, m, SESSION_KIND, [sid(1)])).size).toBe(0);
      for (const copy of [mine, theirs]) {
        const channels = JSON.stringify([...copy.channels.values()]);
        for (const word of SECRETS) expect(channels).not.toContain(word);
      }
      // session 2's record, which the other owner reads, names nothing of session 1, nor carries what it wrote: session
      // 1's owners do not cover session 2's
      const spawned = JSON.stringify(theirs.sessions.get(sid(2)));
      expect(spawned).not.toContain(sid(1));
      for (const word of DRAWN) expect(spawned).not.toContain(word);
    });

    it('a session owned by name by exactly the machine’s present owners, not through @machine, is cut from the channels the same way', async () => {
      const m = await fiveRoles('fleet-by-name', [owner.id, other.id], [owner.id, other.id]);
      const copy = await bothRead(owner, m, 2);
      const own = JSON.stringify(copy.sessions.get(sid(1)));
      for (const word of SECRETS) expect(own).toContain(word);
      const channels = JSON.stringify([...copy.channels.values()]);
      for (const word of SECRETS) expect(channels).not.toContain(word);
      expect(channelBody(copy.channels.get(cid(1)))!.lead).toMatchObject({ thread: null, cut: true });
    });
  });

  describe('6: each act, pressed while the machine is off, is applied once when it returns', () => {
    const ACTS = ['add', 'remove', 'pin', 'unpin', 'retire', 'create'];
    /** Sessions 1 to 4, the machine's, in channel 1. */
    const four = () =>
      machine(
        'fleet-acts',
        [owner.id],
        [1, 2, 3, 4].map((n) => held(n, { channels: [cid(1)] })),
        [1, 2, 3, 4].map((n) => row(n, { channels: [cid(1)], owners: [owner.id] })),
        { [cid(1)]: shown(cid(1), 'work', [tid(1), tid(2), tid(3), tid(4)]) },
      );

    it('add, remove, pin, unpin, retire and create: each waits, and is answered with the door’s verdict word for word, applied once', async () => {
      const m = await four();
      await until(async () => (await copyOf(owner, m)).sessions.size === 4, 'the sessions read');
      await m.stop();
      // each act on a thread of its own, the retire last
      const lines: Record<string, Record<string, unknown>> = { add: line('add', 1), remove: line('remove', 2), pin: line('pin', 0), unpin: line('unpin', 0), create: line('create', 4), retire: line('retire', 3) };
      const keys: Record<string, string> = {};
      for (const act of ['add', 'remove', 'pin', 'unpin', 'create', 'retire']) keys[act] = await press(owner, m, lines[act]!);
      await sleep(1_000);
      for (const act of ACTS) expect(await fate(owner, m, keys[act]!)).toEqual({ key: keys[act], state: 'waiting' });
      await m.start();
      for (const act of ACTS) {
        const answer = await answered(owner, m, keys[act]!);
        const l = lines[act]!;
        expect(receipt(answer)).toEqual(m.ledger()[l.key as string]!.verdict);
        expect(receipt(answer)).toMatchObject({ key: l.key, act, verdict: 'applied' });
      }
      expect(m.applied().sort()).toEqual(ACTS.map((act) => lines[act]!.key as string).sort());
      expect(m.acts().sort()).toEqual(ACTS.map((act) => `${JSON.stringify(lines[act])}\n`).sort());
    });

    it('killed after the door applied: an add handed again is answered the same, a retire is answered not-theirs, each applied once', async () => {
      const m = await four();
      await until(async () => (await copyOf(owner, m)).sessions.size === 4, 'the sessions read');
      for (const act of ['add', 'retire'] as const) {
        const l = line(act, act === 'add' ? 1 : 3);
        m.hold('after');
        const key = await press(owner, m, l);
        expect(await m.at('after')).toBe(l.key);
        await m.kill();
        m.release('after'); // the door's run prints to a daemon that is gone
        expect(isAnswered(await fate(owner, m, key))).toBe(false);
        // sminos, as the real one, no longer lists the thread a retire ended: its listing (the door took the row out) and its RL10
        if (act === 'retire') m.members.delete(sid(3));
        await m.start();
        const answer = await answered(owner, m, key);
        if (act === 'add') {
          expect(receipt(answer)).toEqual(m.ledger()[l.key as string]!.verdict);
          expect(m.acts().filter((input) => input === `${JSON.stringify(l)}\n`)).toHaveLength(2);
        } else {
          expect(refusal(answer)).toEqual({ refusal: 'not-theirs', detail: 'channel' }); // Limits: an applied retire whose answer was lost
          expect(m.acts().filter((input) => input === `${JSON.stringify(l)}\n`)).toHaveLength(1); // judged before the door: not asked again
        }
        expect(m.applied().filter((k) => k === l.key)).toHaveLength(1);
      }
    });

    it('a retire the door refuses is answered refused with its words unchanged; an add whose seat is refilled under another owner is refused, naming nothing of the new occupant', async () => {
      const m = await four();
      await until(async () => (await copyOf(owner, m)).sessions.size === 4, 'the sessions read');
      const words = 'refused: w#5e550000 runs a process: stop it first';
      m.door({ refuseRetire: words });
      const retire = line('retire', 2);
      expect(receipt(await answered(owner, m, await press(owner, m, retire)))).toEqual({ v: 1, key: retire.key, act: 'retire', verdict: 'refused', words });
      expect(m.applied()).toEqual([]);

      // keys fixed, so that no part of the occupant's id can be met in them by chance
      const OCCUPANT = { session: '9a9a9a9a-1111-4222-8333-444455556666', alias: 'new-occupant' };
      const add = line('add', 1, { key: 'c4a70000-0000-4000-8000-0000000000a1' });
      m.hold('before');
      const key = await press(owner, m, add, 'c4a70000-0000-4000-8000-0000000000b1');
      expect(await m.at('before')).toBe(add.key);
      // between the daemon's last check and the door's own, the seat is refilled under another owner
      m.listing(m.rows().map((r) => (r.thread === tid(1) ? { ...r, session: OCCUPANT.session, alias: OCCUPANT.alias, owners: [other.id] } : r)));
      m.release('before');
      const answer = await answered(owner, m, key);
      expect(receipt(answer)).toMatchObject({ key: add.key, act: 'add', verdict: 'refused' });
      const seen = JSON.stringify(answer);
      for (const part of [OCCUPANT.alias, ...OCCUPANT.session.split('-')]) expect(seen).not.toContain(part);
      expect(m.applied()).toEqual([]);
    });
  });

  it('7: no standing, nothing written', async () => {
    // sessions 1 and 3 the machine's, 2 the other member's, 5 a session MAWS runs (lane B) with a thread
    const m = await machine(
      'fleet-standing',
      [owner.id],
      [held(1), held(2, { owners: [other.id] }), held(3), held(5, { lane: 'B' })],
      [row(1, { owners: [owner.id] }), row(2, { owners: [other.id] }), row(3, { owners: [owner.id] }), row(5, { released: true, owners: [owner.id] })],
    );
    await until(async () => (await copyOf(owner, m)).sessions.size === 3, 'the sessions read');
    const notTheirs = { refusal: 'not-theirs', detail: 'channel' };

    // a member who owns neither the session nor the machine presses an add
    expect(refusal(await answered(other, m, await press(other, m, line('add', 1))))).toEqual(notTheirs);
    // a session's owner who does not own the machine presses a create
    expect(refusal(await answered(other, m, await press(other, m, line('create', 2))))).toEqual(notTheirs);
    // an owner presses a retire naming a session MAWS runs
    expect(refusal(await answered(owner, m, await press(owner, m, line('retire', 5))))).toEqual(notTheirs);
    noActStarted(m);

    // an owner's add judged while sminos's link is down, after sminos changed the session's owner and before it restated
    m.unlink();
    m.listing(m.rows().map((r) => (r.session === sid(1) ? { ...r, owners: [other.id] } : r)));
    m.members.set(sid(1), held(1, { owners: [other.id] }));
    const waiting = await press(owner, m, line('add', 1));
    await until(() => m.log().includes(`the store's press ${waiting} waits (channel-unavailable)`), () => `the press judged while the link is down:\n${m.log()}`);
    expect((await fate(owner, m, waiting)).state).toBe('handed');
    noActStarted(m);
    await m.link(); // the restatement: the new owner
    expect(refusal(await answered(owner, m, waiting))).toEqual(notTheirs);

    // the session's owner presses a retire while the daemon is down; sminos restates the session under another owner
    await m.stop();
    const retire = await press(owner, m, line('retire', 3));
    m.listing(m.rows().map((r) => (r.session === sid(3) ? { ...r, owners: [other.id] } : r)));
    m.members.set(sid(3), held(3, { owners: [other.id] }));
    await m.start();
    expect(refusal(await answered(owner, m, retire))).toEqual(notTheirs);
    noActStarted(m);
  });

  it('8: the sync’s cost, from the scripted sminos’s own record of its runs: nothing while nothing moves, no listing for a change of state alone', async () => {
    const m = await machine(
      'fleet-cost',
      [owner.id],
      [held(1, { channels: [cid(1)] }), held(2, { channels: [cid(1), cid(2)] })],
      [row(1, { channels: [cid(1)], owners: [owner.id] }), row(2, { channels: [cid(1), cid(2)], owners: [owner.id] })],
      { [cid(1)]: shown(cid(1), 'parser', [tid(1), tid(2)]), [cid(2)]: shown(cid(2), 'docs', [tid(2)]) },
    );
    await until(async () => ((c) => c.sessions.size === 2 && c.channels.size === 2)(await copyOf(owner, m)), 'both kinds read');
    await settled(m);
    const first = m.reads();
    // each channel shown once in all of it
    expect([...first.shows].sort()).toEqual([cid(1), cid(2)].sort());
    // nothing moves: no command of any verb
    const started = m.starts().length;
    await sleep(15_000);
    expect(m.starts().slice(started)).toEqual([]);
    // a session's state alone moves, every second: no listing inside `churnMs`, no channel shown
    for (let i = 0; i < 12; i++) {
      m.put(held(1, { state: i % 2 === 0 ? 'working' : 'idle', channels: [cid(1)] }));
      await sleep(1_000);
    }
    await sleep(4_000);
    expect(m.reads()).toEqual(first);
    // a change that must sync at once (a channel left) reads once more, and shows no channel it holds a fresh copy of
    m.listing(m.rows().map((r) => (r.session === sid(2) ? { ...r, channels: [cid(1)] } : r)));
    m.put(held(2, { channels: [cid(1)] }));
    await until(async () => (await copyOf(owner, m)).channels.size === 1, 'the channel left', 30_000);
    await settled(m);
    expect(m.reads()).toEqual({ lists: first.lists + 1, shows: first.shows });
  });

  it('9: only this machine’s rows leave it', async () => {
    const far = { alias: 'far-alias', charge: 'far works-on', summary: { doing: 'far summary' } };
    const another = { alias: 'other-alias', charge: 'other works-on', summary: { doing: 'other summary' } };
    // a twin pair: two rows alike but for their session and text, both sessions held by the endpoint, one row local and
    // one not, so that only the `local` mark can keep the second from leaving
    const twin = (n: number, local: boolean) => row(n, { local, owners: [owner.id], alias: `twin-alias-${n}`, charge: `twin works-on ${n}`, charge_age: null, summary: { doing: `twin summary ${n}` } });
    const m = await machine(
      'fleet-rows',
      [owner.id],
      [held(1), held(5), held(6)],
      [row(1, { owners: [owner.id] }), twin(5, true), twin(6, false), row(7, { local: false, machine: 'mac-b.test', owners: [owner.id], ...far }), row(8, { local: false, machine: 'vm-c.test', owners: [other.id], ...another })],
    );
    await until(async () => (await copyOf(owner, m)).sessions.has(sid(5)), 'the local twin read');
    await settled(m);
    // The control: the search finds the local twin's text in what was uploaded, and every other's in what sminos printed
    for (const word of [sid(5), 'twin-alias-5', 'twin works-on 5', 'twin summary 5']) expect(m.proxy.uploaded()).toContain(word);
    const printed = JSON.stringify(m.rows());
    const absent = [sid(6), 'twin-alias-6', 'twin works-on 6', 'twin summary 6', sid(7), sid(8), far.alias, far.charge, far.summary.doing, another.alias, another.charge, another.summary.doing];
    for (const word of absent) expect(printed).toContain(word);
    for (const word of absent) expect(m.proxy.uploaded()).not.toContain(word);
    expect([...(await copyOf(owner, m)).sessions.keys()].sort()).toEqual([sid(1), sid(5)].sort());
  });
});

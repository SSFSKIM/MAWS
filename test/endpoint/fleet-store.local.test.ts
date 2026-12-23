// Fleet View FV2's acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M4): the two scenes a person walks whole, a sync that outlives the machine and the acts pressed while it is off. Built
// `mawsd` daemons with `MAWS_FLEET_STORE=1`, enrolled and listed on desk-hub's Worker in Miniflare with the hosted store
// on (miniflare-hub.ts), sminos scripted behind each (fleet-machine.ts: its commands and its side of RL10), and the
// store's scripted member in front (apps/desk-hub/test/support/store-member.ts), which reads through the store's member
// routes and presses as the MAWS app does. "Off" is the daemon stopped. The other clauses are proved without a daemon: 2, 4,
// 8 and a daemon killed at the door against the hub's double (fleet-sync, fleet-count, fleet-presses.test.ts), 3, 5 and 9
// on the pure functions (src/shared/fleet/merge and records.test.ts, fleet-select.test.ts), 7 in press-check.test.ts.
// Skipped without a build, as the endpoint's process scene is; class 1a builds first.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeIndexPath, storeRecordsPath, type PressFate, type StoreIndex, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { CHANNEL_KIND, SESSION_KIND, type SessionBody } from '@shared/fleet/records';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { cid, row, shown, sid, tid } from './fleet-support';
import { FleetMachine, MAWSD, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine. */
let owner: StoreMember;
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

const sessionBody = (r: StoreRead | undefined) => r?.body as SessionBody | undefined;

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

/** A line of `act` on thread `n`, shown session `n`, under a new key. */
function line(act: string, n: number): Record<string, unknown> {
  const base = { v: 1, key: crypto.randomUUID(), act };
  if (act === 'pin' || act === 'unpin') return { ...base, channel: cid(1), machine: 'mac-b.test' };
  if (act === 'retire') return { ...base, thread: tid(n), session: sid(n) };
  if (act === 'create') return { ...base, name: 'launch', thread: tid(n), session: sid(n) };
  return { ...base, channel: cid(1), thread: tid(n), session: sid(n) };
}

/** A press of kind `channel` carrying `l`, by `member`'s Mac, sent as the app sends it; its key. */
async function press(member: StoreMember, m: FleetMachine, l: Record<string, unknown>): Promise<string> {
  const signed = await member.press('mac', m.ref, { kind: 'channel', record: null, bound: null, bytes: [], lines: [l as never] });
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
  });

  it('6: add, remove, pin, unpin, retire and create, pressed while the machine is off: each waits, and is answered with the door’s verdict word for word, applied once when it returns', async () => {
    const ACTS = ['add', 'remove', 'pin', 'unpin', 'retire', 'create'];
    // sessions 1 to 4, the machine's, in channel 1
    const m = await machine(
      'fleet-acts',
      [owner.id],
      [1, 2, 3, 4].map((n) => held(n, { channels: [cid(1)] })),
      [1, 2, 3, 4].map((n) => row(n, { channels: [cid(1)], owners: [owner.id] })),
      { [cid(1)]: shown(cid(1), 'work', [tid(1), tid(2), tid(3), tid(4)]) },
    );
    await until(async () => (await copyOf(owner, m)).sessions.size === 4, 'the sessions read');
    await m.stop();
    // each act on a thread of its own, the retire last
    const lines: Record<string, Record<string, unknown>> = { add: line('add', 1), remove: line('remove', 2), pin: line('pin', 0), unpin: line('unpin', 0), create: line('create', 4), retire: line('retire', 3) };
    const keys: Record<string, string> = {};
    for (const act of ['add', 'remove', 'pin', 'unpin', 'create', 'retire']) keys[act] = await press(owner, m, lines[act]!);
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
});

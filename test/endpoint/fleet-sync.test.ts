// Fleet View's two kinds syncing (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M2; acceptance 1,
// 2 and 4 on H2's double of the hub, and M2's "What it proves"): the store's engine as the endpoint builds it, over a real
// state directory, given the `session` and `channel` kinds over one reader, whose inputs are the stand-ins of
// fleet-support.ts (the endpoint's records and mawsd's source). "The hub holds" is read from the double.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CHANNEL_KIND, SESSION_KIND, type ChannelBody, type SessionBody } from '@shared/fleet/records';
import { keptIn } from '../../src/endpoint/fleet/kept';
import { FLEET_PROJECTION } from '../../src/endpoint/fleet/select';
import { fleetKinds } from '../../src/endpoint/fleet/kinds';
import { FleetReader } from '../../src/endpoint/fleet/reader';
import { Members } from '../../src/endpoint/rl10/members';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';
import { app, cid, FakeRecords, FakeSource, gate, HERE, member, OTHER, OWNER, row, shown, sid, tid } from './fleet-support';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Owners that resolve to no member: a session under them is not sent, and its thread is cut from the channels. */
const NOBODY = ['nobody'];

/** Fast clocks: a burst settles in 20 ms, a state-only change waits far longer than a test. */
const TIMING = { settleMs: 20, churnMs: 60_000, channelMs: 3_600_000, arrivalMs: 80, linkWaitMs: 150, rowsMs: 60_000, steadyMs: 90_000 };

type MachineOptions = { records?: FakeRecords; source?: FakeSource; owners?: string[]; hub?: StoreHub; stateDir?: string; on?: boolean };

/** One machine: its state enrolled, the hub's double, the stand-ins; `start` is one daemon over that state (`stop` ends it). */
async function machine(options: MachineOptions = {}) {
  const stateDir = options.stateDir ?? join(scratch(cleanups as Array<() => void>), 'endpoint');
  if (options.stateDir === undefined) await enrolledState(stateDir, ENROLLED);
  const hub = options.hub ?? new StoreHub();
  const records = options.records ?? new FakeRecords();
  const source = options.source ?? new FakeSource();
  /** `gate`: where set, the owner lookup awaits it (a head read still pending); `head`: moved, a lookup begun before stands no more. */
  const owners: { value: string[]; gate: Promise<void> | null; head: number } = { value: options.owners ?? [OWNER], gate: null, head: 0 };
  const lines: string[] = [];
  const start = (on = options.on ?? true, projection?: number) => {
    let d: ReturnType<typeof daemon> | null = null;
    const reader = on
      ? new FleetReader({
          source,
          records,
          machineOwners: () => {
            const { head, value } = owners; // the head it began under, and that head's owners
            return { owners: (owners.gate ?? Promise.resolve()).then(() => (owners.head === head ? owners.value : value)), stands: () => owners.head === head };
          },
          kept: keptIn(() => d?.state.current ?? null),
          now: Date.now,
          log: (line) => void lines.push(line),
          timing: TIMING,
          ...(projection === undefined ? {} : { projection }),
        })
      : null;
    reader?.start();
    d = daemon(stateDir, hub, fleetKinds(reader));
    const stop = async () => {
      reader?.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    return { d, reader, stop };
  };
  return { stateDir, hub, records, source, owners, lines, start };
}

const sessionsHeld = (hub: StoreHub) => hub.records(SESSION_KIND).map((r) => r.record);
const channelsHeld = (hub: StoreHub) => hub.records(CHANNEL_KIND).map((r) => r.record);
const bodyOf = <T>(record: { body: unknown }) => record.body as T;

/** A machine with a working session, a stopped thread, a released session MAWS runs, and two channels. */
function standard(m: Awaited<ReturnType<typeof machine>>) {
  m.records.put(member(1, { state: 'working', channels: [cid(1)] }));
  m.records.put(member(2, { state: 'stopped', channels: [cid(1), cid(2)] }));
  m.records.put(member(3, { lane: 'B', state: 'idle' }));
  m.records.join(sid(3), app(3));
  m.source.rows = [
    row(1, { state: 'working', channels: [cid(1)] }),
    row(2, { state: 'stopped', channels: [cid(1), cid(2)] }),
    row(3, { released: true, thread: null, kind: 'released' }),
  ];
  m.source.shows.set(cid(1), shown(cid(1), 'parser', [tid(1), tid(2)]));
  m.source.shows.set(cid(2), shown(cid(2), 'docs', [tid(2)]));
}

describe('acceptance 1: sessions and channels reach the hub, and stay', () => {
  it('sends one session record for each session and one channel record for each channel, which stay after the daemon stops', async () => {
    const m = await machine();
    standard(m);
    const { d, stop } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
    const released = sessionsHeld(m.hub).find((r) => r.envelope.id === sid(3))!;
    expect(bodyOf<SessionBody>(released)).toMatchObject({ lane: 'B', appSessionId: app(3) });
    expect(released.envelope.whose).toEqual({ of: 'session', session: sid(3), project: 'work', owners: [OWNER] });
    expect(channelsHeld(m.hub).map((r) => r.envelope.whose)).toEqual([{ of: 'machine' }, { of: 'machine' }]);
    expect(bodyOf<SessionBody>(sessionsHeld(m.hub).find((r) => r.envelope.id === sid(2))!).row).toMatchObject({ state: 'stopped', channels: [cid(1), cid(2)] });
    await d.idle();
    await stop();
    expect(sessionsHeld(m.hub)).toHaveLength(3);
    expect(channelsHeld(m.hub)).toHaveLength(2);
  });
});

describe('acceptance 2: a session that ends, or whose owners resolve to no one, leaves at the next sync', () => {
  it('drops both from the copy', async () => {
    const m = await machine();
    standard(m);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3, 'the sessions held');
    m.source.rows = m.source.rows.filter((r) => (r as { session: string }).session !== sid(1));
    m.records.drop(sid(1));
    m.records.put(member(2, { state: 'stopped', owners: NOBODY, channels: [cid(1), cid(2)] }));
    await until(() => sessionsHeld(m.hub).length === 1, 'the two gone from the copy');
    expect(sessionsHeld(m.hub).map((r) => r.envelope.id)).toEqual([sid(3)]);
    // the channel records follow: the thread not sent named in none
    await until(() => !JSON.stringify(channelsHeld(m.hub)).includes(tid(2)), 'the channels cut');
  });
});

describe('acceptance 4: a private session is its owner’s like any other, and nothing of a session with other owners reaches the machine’s readers', () => {
  /** Session 1 is lead of channel 1, wrote a pin there, is the target of a request this machine wrote, owns a devcloud host of the pool, and spawned session 2. */
  function fiveRoles(m: Awaited<ReturnType<typeof machine>>, owners: string[] = ['@machine']) {
    m.records.put(member(1, { owners, channels: [cid(1)] }));
    m.records.put(member(2, { owners: ['@machine'], channels: [cid(1)] }));
    m.source.rows = [
      // the works-on line and the summary its own session's (sminos 1.89.0 names their writer), so sent (F3)
      row(1, { alias: 'secret-alias', charge: 'secret works-on', charge_age: null, summary: { doing: 'secret summary' }, channels: [cid(1)], owners }),
      row(2, { channels: [cid(1)], origin: { kind: 'sminos-spawn', spawnerSession: sid(1) } }),
    ];
    m.source.shows.set(
      cid(1),
      shown(cid(1), 'work', [tid(1), tid(2)], {
        pins: [{ machine: HERE, op: 'add', writer: `${HERE}/${sid(1)}`, seq: 2, ts: '2026-12-04T10:00:01Z' }],
        pool: [{ machine: 'vm-b.test', live: 1, stopped: 0, by_hand: true, vm: { adopted: true, account: 'acct@example.test', provider: 'gcp', owner: { creator: '@x', thread: tid(1), session: sid(1), alias: 'secret-alias' }, created: 1, spent: 1, currency: 'USD' } }],
      }),
    );
  }
  const SECRETS = [sid(1), tid(1), 'secret-alias', 'secret works-on', 'secret summary'];

  it('turned private, it is still its owner’s: its record, the channel that names it and the session it spawned are as they were', async () => {
    const m = await machine();
    fiveRoles(m);
    m.records.put(member(1, { access: 'private', channels: [cid(1)] }));
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 2 && channelsHeld(m.hub).length === 1, 'both held');
    await d.idle();
    const sent = sessionsHeld(m.hub).find((r) => r.envelope.id === sid(1))!;
    expect(sent.envelope.whose).toEqual({ of: 'session', session: sid(1), project: 'work', owners: [OWNER] });
    for (const word of SECRETS) expect(JSON.stringify(sent), word).toContain(word);
    expect(JSON.stringify(channelsHeld(m.hub))).toContain(tid(1));
    expect(bodyOf<SessionBody>(sessionsHeld(m.hub).find((r) => r.envelope.id === sid(2))!).row.origin).toEqual({ kind: 'sminos-spawn', spawnerSession: sid(1) });
    expect(m.hub.list(SESSION_KIND)!.status.private).toEqual([]);
    // its access moves no stamp: a session's record holds nothing of it
    const lists = m.hub.calls('list').length;
    m.records.put(member(1, { channels: [cid(1)] }));
    await sleep(100);
    await d.idle();
    expect(m.hub.calls('list')).toHaveLength(lists);
  });

  it('a session one member owns, on a machine two own: its record is its owner’s, and neither the channels nor its spawned session name it', async () => {
    const m = await machine({ owners: [OWNER, OTHER] });
    fiveRoles(m, [OWNER]);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 2 && channelsHeld(m.hub).length === 1, 'both held');
    const own = sessionsHeld(m.hub).find((r) => r.envelope.id === sid(1))!;
    expect(own.envelope.whose).toMatchObject({ owners: [OWNER] }); // not served to OTHER
    const channels = JSON.stringify(channelsHeld(m.hub));
    for (const word of SECRETS) expect(channels).not.toContain(word);
    const spawned = sessionsHeld(m.hub).find((r) => r.envelope.id === sid(2))!;
    expect(spawned.envelope.whose).toMatchObject({ owners: [OWNER, OTHER].sort() });
    expect(JSON.stringify(spawned)).not.toContain(sid(1));
  });
});

describe('what M2 proves beyond the acceptance', () => {
  it('the first engine after a change of what a record holds (the projection’s revision) reads both kinds again and shows every channel again, with records and members unchanged', async () => {
    const m = await machine();
    standard(m);
    const first = m.start(true, FLEET_PROJECTION - 1); // synced under the revision before
    m.records.link();
    first.d.connect();
    await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
    await first.d.idle();
    await first.stop();
    const fresh = m.source.freshCalls;
    const shows = m.source.channelCalls.length;
    const lists = m.hub.calls('list').length;
    const second = m.start(); // this revision
    m.records.link();
    second.d.connect();
    // read again from a listing, and each kept channel copy, kept under the revision before, shown again
    await until(() => m.source.freshCalls > fresh, 'the kinds read again');
    await until(() => [cid(1), cid(2)].every((id) => m.source.channelCalls.slice(shows).includes(id)), 'every channel shown again');
    await until(() => m.hub.calls('list').length >= lists + 2, 'both lists sent again');
    await second.d.idle();
    expect(sessionsHeld(m.hub)).toHaveLength(3);
    expect(channelsHeld(m.hub)).toHaveLength(2);
  });

  it('a second engine over the same state directory and unchanged records sends both lists on the new link and asks the source for nothing', async () => {
    const m = await machine();
    standard(m);
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
    await first.d.idle();
    await first.stop();
    const asked = { fresh: m.source.freshCalls, shows: m.source.channelCalls.length, door: m.source.doorCalls };
    const lists = m.hub.calls('list').length;
    const second = m.start();
    m.records.link();
    second.d.connect();
    await until(() => m.hub.calls('list').length >= lists + 2, 'both lists sent again');
    await second.d.idle();
    expect({ fresh: m.source.freshCalls, shows: m.source.channelCalls.length, door: m.source.doorCalls }).toEqual(asked);
  });

  it('a stamp whose owner lookup was overtaken by a head that dropped an owner answers null, and the next one is another', async () => {
    const m = await machine({ owners: [OWNER, OTHER].sort() });
    standard(m);
    const { reader } = m.start();
    m.records.link();
    const before = await reader!.sessionStamp();
    expect(before).not.toBeNull();
    let release!: () => void;
    m.owners.gate = new Promise((resolve) => (release = resolve));
    const pending = reader!.sessionStamp();
    // the head moves while the lookup waits: OTHER owns the machine no more
    m.owners.head += 1;
    m.owners.value = [OWNER];
    m.owners.gate = null;
    release();
    expect(await pending).toBeNull(); // not `before`, under which a batch naming OTHER would go on
    const after = await reader!.sessionStamp();
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
  });

  it('a read while sminos restates answers null, and the hub’s copy stands', async () => {
    const m = await machine();
    standard(m);
    const { d, reader } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3, 'the sessions held');
    await d.idle();
    m.records.tell('opened');
    const fresh = m.source.freshCalls;
    expect(await reader!.sessionStamp()).toBeNull();
    expect(await reader!.readSessions()).toBeNull();
    expect(m.source.freshCalls).toBe(fresh);
    expect(sessionsHeld(m.hub)).toHaveLength(3);
  });

  it('a listing that fails sends no list, once a cause logged', async () => {
    const m = await machine();
    standard(m);
    m.source.failing = 'too-old';
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.source.freshCalls >= 2, 'the read tried again');
    expect(m.hub.calls('list')).toHaveLength(0);
    expect(m.lines.filter((line) => line.includes('too-old'))).toHaveLength(1);
  });

  it('a channel that cannot be shown keeps its kept copy, and the sessions still sync', async () => {
    const m = await machine();
    standard(m);
    const { d, reader } = m.start();
    m.records.link();
    d.connect();
    await until(() => channelsHeld(m.hub).length === 2, 'the channels held');
    await d.idle();
    m.source.unshowable.add(cid(1));
    m.source.shows.set(cid(1), shown(cid(1), 'renamed', [tid(1)]));
    m.source.rows = m.source.rows.map((r) => ((r as { session: string }).session === sid(1) ? { ...(r as object), alias: 'renamed-seat' } : r));
    reader!.acted(cid(1));
    await until(() => sessionsHeld(m.hub).some((r) => bodyOf<SessionBody>(r).row.alias === 'renamed-seat'), 'the sessions synced');
    await d.idle();
    expect(m.source.channelCalls.filter((id) => id === cid(1)).length).toBeGreaterThanOrEqual(2);
    expect(channelsHeld(m.hub).map((r) => bodyOf<ChannelBody>(r).name).sort()).toEqual(['docs', 'parser']);
    expect(m.lines.filter((line) => line.includes(`channel ${cid(1)} could not be shown; its kept copy stands`))).toHaveLength(1);
  });

  it('a session whose owners resolve to no one between the listing’s read and the step is in no record of that read', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.records.put(member(2));
    m.source.rows = [row(1), row(2)];
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    const held = gate();
    m.source.gate = held.promise;
    const read = reader!.readSessions();
    await until(() => m.source.freshCalls === 1, 'the listing begun');
    m.records.members.set(sid(2), member(2, { owners: NOBODY })); // no telling: the step reads the records as they are
    held.open();
    const answer = await read;
    expect(answer?.form === 'whole' && answer.records.map((r) => r.envelope.id)).toEqual([sid(1)]);
  });

  it('a lane B member unjoined after a restart keeps its appSessionId, and its stamp is the one it had', async () => {
    const m = await machine();
    m.records.put(member(3, { lane: 'B' }));
    m.records.join(sid(3), app(3));
    m.source.rows = [row(3, { released: true })];
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => sessionsHeld(m.hub).length === 1, 'the session held');
    await first.d.idle();
    const stamp = await first.reader!.sessionStamp();
    await first.stop();
    m.records.apps.clear(); // the spine cold: not joined again
    const second = m.start();
    m.records.link();
    expect(await second.reader!.sessionStamp()).toBe(stamp);
    const read = await second.reader!.readSessions();
    expect(read?.form === 'whole' && bodyOf<SessionBody>(read.records[0]!).appSessionId).toBe(app(3));
  });

  it('with the kinds off after a sync, the hub holds no record of either kind and each list says off', async () => {
    const m = await machine();
    standard(m);
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
    await first.d.idle();
    await first.stop();
    const fresh = m.source.freshCalls;
    const off = m.start(false);
    off.d.connect();
    await until(() => m.hub.list(SESSION_KIND)?.status.on === false && m.hub.list(CHANNEL_KIND)?.status.on === false, 'both lists off');
    expect(sessionsHeld(m.hub)).toHaveLength(0);
    expect(channelsHeld(m.hub)).toHaveLength(0);
    expect(m.source.freshCalls).toBe(fresh);
  });

  it('a thread dropped from a channel, with the rows warm and nothing moving after, is out of it: the read is made from a listing begun after the drop', async () => {
    const m = await machine();
    standard(m);
    const { d, reader } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
    await d.idle();
    // a listing begun before the drop (it lists the thread in both channels) and answered after it
    const held = gate();
    m.source.gate = held.promise;
    const asked = m.source.freshCalls;
    reader!.acted();
    await until(() => m.source.freshCalls === asked + 1, 'a listing begun');
    m.source.gate = null;
    m.source.rows = [row(1, { state: 'working', channels: [cid(1)] }), row(2, { state: 'stopped', channels: [cid(1)] }), row(3, { released: true, thread: null, kind: 'released' })];
    m.records.put(member(2, { state: 'stopped', channels: [cid(1)] }));
    held.open();
    const dropped = () => {
      const session = bodyOf<SessionBody>(sessionsHeld(m.hub).find((r) => r.envelope.id === sid(2))!);
      return session.row.channels?.join() === cid(1) && channelsHeld(m.hub).map((r) => r.envelope.id).join() === cid(1);
    };
    await until(dropped, 'the drop synced');
    await d.idle();
    await sleep(100);
    expect(dropped()).toBe(true);
  });

  it('an enrollment replaced while a channel show is awaited sends nothing of that read', async () => {
    const m = await machine();
    m.records.put(member(1, { channels: [cid(1)] }));
    m.source.rows = [row(1, { channels: [cid(1)] })];
    m.source.shows.set(cid(1), shown(cid(1), 'parser', [tid(1)]));
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    const held = gate();
    m.source.showGate = held.promise;
    const read = reader!.readChannels();
    await until(() => m.source.channelCalls.length === 1, 'the show begun');
    reader!.enrollmentChanged();
    held.open();
    expect(await read).toBeNull();
  });

  it('with a restatement that left two members out and the first one’s withdrawal held, no read is made and no stamp answered until the second is withdrawn', async () => {
    const withdrawing = gate();
    const listed = new Set<string>();
    const members = new Members({
      dispatch: async () => ({ t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: 'none' } }),
      listings: { report: async (report) => void listed.add(report.session), gone: async () => withdrawing.promise },
      listed: () => [...listed],
      forget: () => {},
      log: () => {},
      now: Date.now,
    });
    const frame = (n: number) => ({ t: 'member', session: sid(n), alias: `seat-${n}`, project: 'work', lane: 'A', state: 'idle', cwd: '/scratch', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
    const source = new FakeSource();
    source.rows = [row(1), row(2)];
    let kept: unknown = null;
    const reader = new FleetReader({
      source,
      records: members,
      machineOwners: () => ({ owners: Promise.resolve([OWNER]), stands: () => true }),
      kept: { read: () => ({ of: { ...ENROLLED, recoveryPub: 'r' } as never, pace: null }), write: (_of, pace) => void (kept = pace) },
      now: Date.now,
      log: () => {},
      timing: TIMING,
    });
    reader.start();
    cleanups.push(() => reader.stop());
    members.welcome();
    await members.member(frame(1));
    await members.member(frame(2));
    await members.restated();
    expect(await reader.sessionStamp()).not.toBeNull();
    members.welcome(); // a new link's restatement leaves both out
    const restated = members.restated();
    await sleep(10);
    expect(members.restating).toBe(false);
    expect(await reader.sessionStamp()).toBeNull();
    expect(await reader.readSessions()).toBeNull(); // waits linkWaitMs, then null
    expect(source.freshCalls).toBe(0);
    withdrawing.open();
    await restated;
    expect(await reader.sessionStamp()).not.toBeNull();
    expect(kept).not.toBeNull();
  });
});

describe('fleet-kept.json, kept as store-synced.json is', () => {
  it('names the enrollment it was made under; one out of shape or of another enrollment is nothing held and costs one full read', async () => {
    for (const spoil of ['out of shape', 'another enrollment'] as const) {
      const m = await machine();
      standard(m);
      const first = m.start();
      m.records.link();
      first.d.connect();
      await until(() => sessionsHeld(m.hub).length === 3 && channelsHeld(m.hub).length === 2, 'both kinds held');
      await first.d.idle();
      await first.stop();
      const path = join(m.stateDir, 'fleet-kept.json');
      const kept = JSON.parse(fs.readFileSync(path, 'utf8')) as { of: { ref: string } };
      expect(kept.of.ref).toBe(ENROLLED.ref);
      fs.writeFileSync(path, spoil === 'out of shape' ? '{"v":1}' : JSON.stringify({ ...kept, of: { ...kept.of, ref: 'mref-store-other01' } }), { mode: 0o600 });
      const fresh = m.source.freshCalls;
      const second = m.start();
      m.records.link();
      second.d.connect();
      await until(() => m.source.freshCalls > fresh, `a full read (${spoil})`);
      await second.d.idle();
      await second.stop();
    }
  });
});

// M2's review (fix round 1): a read bound to the generation its stamp was taken under; N following the records before
// any owner lookup; the threads' source never approving rows older than N; follow-ups that outlive a restart.
describe('M2’s review', () => {
  it('the threads’ source answers only from rows begun after the last change, and names no session for a thread two rows hold', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.source.rows = [row(1)];
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    const hold = gate();
    m.source.gate = hold.promise;
    const asked = reader!.ask();
    await until(() => m.source.freshCalls === 1, 'the ask begun');
    // the thread's seat refilled: its frame first, the listing in flight from before
    m.records.put(member(5));
    m.source.rows = [row(5, { thread: tid(1) })];
    m.source.gate = null;
    hold.open();
    await asked;
    expect(m.source.freshCalls).toBe(2);
    expect(reader!.of(tid(1))).toEqual({ session: sid(5) });
    expect(reader!.mark()).toMatch(/:2$/);
    m.source.rows = [row(5, { thread: tid(1) }), row(5, { thread: tid(1), alias: 'again' })];
    reader!.acted();
    await reader!.ask();
    expect(reader!.of(tid(1))).toBeNull();
  });

  it('a follow-up owed when the daemon stopped is read for after a restart, with no frame moving', async () => {
    const m = await machine();
    standard(m);
    m.source.unshowable.add(cid(2)); // no copy: read for again later
    m.records.put(member(4)); // held, with no row yet: read for again later
    const first = m.start();
    m.records.link();
    first.d.connect();
    await until(() => channelsHeld(m.hub).length === 1 && sessionsHeld(m.hub).length === 3, 'the first read');
    await first.stop(); // before either follow-up is due
    m.source.unshowable.delete(cid(2));
    m.source.rows = [...m.source.rows, row(4)];
    const second = m.start();
    m.records.link();
    second.d.connect();
    await until(() => channelsHeld(m.hub).length === 2 && sessionsHeld(m.hub).length === 4, 'both follow-ups read after the restart');
  });

  it('a replacement link’s pass is not given the generation of the old link’s stamp, finished while the session was sendable', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.records.put(member(2, { owners: NOBODY }));
    m.source.rows = [row(1), row(2)];
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    // the old link's stamp waits on an owner lookup held from here
    const held = gate();
    m.owners.gate = held.promise;
    const old = reader!.sessionStamp();
    m.owners.gate = null;
    // the replacement link's stamp, taken while the session is withheld
    expect(await reader!.sessionStamp()).not.toBeNull();
    // sendable as the old call finishes: the read stays bound to the replacement's stamp
    m.records.put(member(2));
    held.open();
    expect(await old).toBeNull();
    expect(await reader!.readSessions()).toBeNull();
  });

  it('a change after ask() settles and before the mark is taken leaves no mark and no lookup until the next ask', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.source.rows = [row(1)];
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    await reader!.ask();
    expect(reader!.mark()).not.toBeNull();
    expect(reader!.of(tid(1))).toEqual({ session: sid(1) });
    // the thread's seat refilled after the ask settled: the rows in hand are the old seat's
    m.records.put(member(5));
    m.source.rows = [row(5, { thread: tid(1) })];
    expect(reader!.mark()).toBeNull();
    expect(reader!.of(tid(1))).toBeNull();
    await reader!.ask();
    expect(reader!.mark()).not.toBeNull();
    expect(reader!.of(tid(1))).toEqual({ session: sid(5) });
  });
});

describe('MAWS #1070: a read is bound to its stamp (kind.ts, on `read`), across an enrollment change too', () => {
  // A read answers from the moment its stamp marked, or null: the engine checks only that the stamp is the same again
  // before it sends, so a session withheld at the stamp, sendable at the read and withheld again by that check would pass.
  // An enrollment change drops what the reader holds; the first frame told after it must still move the read's N.
  it('session: a session that comes to be sendable between the stamp and the read, the first telling since the change, makes the read null', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.records.put(member(2, { owners: NOBODY }));
    m.source.rows = [row(1), row(2)];
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    reader!.enrollmentChanged();
    expect(await reader!.sessionStamp()).not.toBeNull();
    m.records.put(member(2));
    expect(await reader!.readSessions()).toBeNull();
  });
});

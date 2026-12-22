// Fleet View's two kinds syncing (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M2; acceptance 1 to
// 5 and 9 on H2's double of the hub, and M2's "What it proves"): the store's engine as the endpoint builds it, over a real
// state directory, given the `session` and `channel` kinds over one reader, whose inputs are the stand-ins of
// fleet-support.ts (the endpoint's records and mawsd's source). "The hub holds" is read from the double; "the bytes
// uploaded" are every body the machine sent it, searched for literal strings.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CHANNEL_KIND, SESSION_KIND, type ChannelBody, type SessionBody } from '@shared/fleet/records';
import { mergeFleet } from '@shared/fleet/merge';
import { keptIn } from '../../src/endpoint/fleet/kept';
import { FLEET_PROJECTION } from '../../src/endpoint/fleet/select';
import { fleetKinds } from '../../src/endpoint/fleet/kinds';
import { FleetReader } from '../../src/endpoint/fleet/reader';
import { Members } from '../../src/endpoint/rl10/members';
import { EndpointState } from '../../src/endpoint/state/store';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';
import { app, cid, FakeRecords, FakeSource, gate, HERE, member, OTHER, OWNER, row, shown, sid, THIRD, tid } from './fleet-support';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Owners that resolve to no member: a session under them is not sent, and its thread is cut from the channels. */
const NOBODY = ['nobody'];

/** Fast clocks: a burst settles in 20 ms, a state-only change waits far longer than a test. */
const TIMING = { settleMs: 20, churnMs: 60_000, channelMs: 3_600_000, arrivalMs: 80, linkWaitMs: 150, rowsMs: 60_000, steadyMs: 90_000 };

type MachineOptions = { records?: FakeRecords; source?: FakeSource; owners?: string[]; hub?: StoreHub; stateDir?: string; ref?: string; on?: boolean; now?: () => number; timing?: Partial<typeof TIMING> };

/** One machine: its state enrolled, the hub's double, the stand-ins; `start` is one daemon over that state (`stop` ends it). */
async function machine(options: MachineOptions = {}) {
  const stateDir = options.stateDir ?? join(scratch(cleanups as Array<() => void>), 'endpoint');
  if (options.stateDir === undefined) await enrolledState(stateDir, { ...ENROLLED, ...(options.ref === undefined ? {} : { ref: options.ref }) });
  const hub = options.hub ?? new StoreHub();
  const records = options.records ?? new FakeRecords();
  const source = options.source ?? new FakeSource();
  /** `gate`: where set, the owner lookup awaits it (a head read still pending); `calls`: the lookups begun; `head`: moved, a lookup begun before stands no more. */
  const owners: { value: string[]; gate: Promise<void> | null; calls: number; head: number } = { value: options.owners ?? [OWNER], gate: null, calls: 0, head: 0 };
  const lines: string[] = [];
  const start = (on = options.on ?? true, projection?: number) => {
    let d: ReturnType<typeof daemon> | null = null;
    const reader = on
      ? new FleetReader({
          source,
          records,
          machineOwners: () => {
            owners.calls += 1;
            const { head, value } = owners; // the head it began under, and that head's owners
            return { owners: (owners.gate ?? Promise.resolve()).then(() => (owners.head === head ? owners.value : value)), stands: () => owners.head === head };
          },
          kept: keptIn(() => d?.state.current ?? null),
          now: options.now ?? Date.now,
          log: (line) => void lines.push(line),
          timing: { ...TIMING, ...options.timing },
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
const uploaded = (hub: StoreHub) => JSON.stringify(hub.seen.filter((s) => s.call === 'list' || s.call === 'records').map((s) => s.body));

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

describe('acceptance 3 and 5: one channel, two machines; a stale copy brings no one back', () => {
  it('sends one record under the channel’s id from each machine, which mergeFleet makes one channel of', async () => {
    const x = await machine({ ref: 'mref-store-x000001' });
    const y = await machine({ ref: 'mref-store-y000001' });
    x.records.put(member(1, { channels: [cid(1)] }));
    x.source.rows = [row(1, { channels: [cid(1)] })];
    x.source.shows.set(cid(1), shown(cid(1), 'shared', [tid(1)]));
    y.records.put(member(2, { channels: [cid(1)] }));
    y.source.rows = [row(2, { machine: 'mac-b.test', channels: [cid(1)] })];
    y.source.shows.set(cid(1), shown(cid(1), 'shared', [tid(2), tid(1)]));
    const started = [];
    for (const m of [x, y]) {
      const one = m.start();
      started.push(one);
      m.records.link();
      one.d.connect();
      await until(() => channelsHeld(m.hub).length === 1 && sessionsHeld(m.hub).length === 1, 'a machine synced');
    }
    const copy = (m: typeof x, ref: string) => ({ machine: ref as never, sessions: sessionsHeld(m.hub).map((r) => bodyOf<SessionBody>(r)), channels: channelsHeld(m.hub).map((r) => bodyOf<ChannelBody>(r)) });
    const merged = mergeFleet([copy(x, 'mref-store-x000001'), copy(y, 'mref-store-y000001')]);
    expect(merged.channels).toHaveLength(1);
    expect(merged.channels[0]!.members.map((m) => m.session).sort()).toEqual([sid(1), sid(2)].sort());

    // X drops its thread from the channel; Y's copy still lists it as a member and holds a pending request to add it
    x.source.rows = [row(1, { channels: [] })];
    x.records.put(member(1, { channels: [] }));
    await until(() => channelsHeld(x.hub).length === 0 && bodyOf<SessionBody>(sessionsHeld(x.hub)[0]!).row.channels?.length === 0, 'X synced the drop');
    y.source.shows.set(cid(1), shown(cid(1), 'shared', [tid(2), tid(1)], { requests: [{ id: `01${'e'.repeat(30)}`, op: 'add', thread: tid(1), session: sid(1), target: 'seat-1', by: 'x', ts: '2026-12-04T11:00:00Z', state: 'pending', reason: null, machine: HERE, mine: true }] }));
    started[1]!.reader!.acted(cid(1)); // Y syncs last, its channel shown again
    await until(() => bodyOf<ChannelBody>(channelsHeld(y.hub)[0]!).requests.some((r) => r.state === 'pending'), 'Y synced last');
    const after = mergeFleet([copy(x, 'mref-store-x000001'), copy(y, 'mref-store-y000001')]);
    expect(after.channels.flatMap((c) => c.members.map((m) => m.session))).toEqual([sid(2)]);
    expect(uploaded(y.hub)).not.toContain(tid(1));
    for (const record of [...channelsHeld(x.hub), ...channelsHeld(y.hub)]) expect(record.body).not.toHaveProperty('members');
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

  it('a session owned by name by exactly the machine’s present owners, not through @machine, is cut from the channels the same way', async () => {
    const m = await machine({ owners: [OWNER, OTHER] });
    fiveRoles(m, [OWNER, OTHER]);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 2 && channelsHeld(m.hub).length === 1, 'both held');
    const channels = JSON.stringify(channelsHeld(m.hub));
    for (const word of SECRETS) expect(channels).not.toContain(word);
    expect(bodyOf<ChannelBody>(channelsHeld(m.hub)[0]!).lead).toMatchObject({ thread: null, cut: true });
  });
});

describe('acceptance 9: only this machine’s rows leave it', () => {
  it('uploads nothing of another machine’s rows, another member’s among them', async () => {
    const m = await machine();
    m.records.put(member(1));
    m.source.rows = [
      row(1),
      row(7, { local: false, machine: 'mac-b.test', alias: 'far-alias', charge: 'far works-on', owners: [OWNER] }),
      row(8, { local: false, machine: 'vm-c.test', alias: 'other-alias', charge: 'other works-on', owners: [THIRD] }),
    ];
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 1, 'the session held');
    await d.idle();
    for (const word of [sid(7), sid(8), 'far-alias', 'other-alias', 'far works-on', 'other works-on']) expect(uploaded(m.hub)).not.toContain(word);
  });
});

describe('what M2 proves beyond the acceptance', () => {
  it('each kind’s stamp is the same before, between and after two whole reads with nothing changed (MAWS #1041 asks it again before each upload)', async () => {
    const at = Date.parse('2026-12-04T12:00:00.000Z');
    const m = await machine({ now: () => at }); // one moment: no churn trail falls due, no kept copy ages
    standard(m);
    m.source.readAt = () => new Date(at).toISOString();
    const { reader } = m.start();
    m.records.link();
    // the first reads take what the pace's table owes at a start (the channels' basis), then nothing moves
    await reader!.sessionStamp();
    expect(await reader!.readSessions()).not.toBeNull();
    await reader!.channelStamp();
    expect(await reader!.readChannels()).not.toBeNull();
    const stamps = async () => [await reader!.sessionStamp(), await reader!.channelStamp()];
    const first = await stamps();
    expect(first.every((stamp) => typeof stamp === 'string')).toBe(true);
    const seen = [first];
    for (let i = 0; i < 2; i++) {
      await reader!.sessionStamp();
      expect(await reader!.readSessions()).not.toBeNull();
      seen.push(await stamps());
      await reader!.channelStamp();
      expect(await reader!.readChannels()).not.toBeNull();
      seen.push(await stamps());
    }
    expect(seen).toEqual(seen.map(() => first));
  });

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

  it('a channel that cannot be shown and has no kept copy is left out, read for again, and holds back no other record', async () => {
    const m = await machine();
    standard(m);
    m.source.unshowable.add(cid(2));
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => channelsHeld(m.hub).length === 1, 'the other channel held');
    expect(channelsHeld(m.hub)[0]!.envelope.id).toBe(cid(1));
    const tried = m.source.channelCalls.filter((id) => id === cid(2)).length;
    await until(() => m.source.channelCalls.filter((id) => id === cid(2)).length > tried, 'it read for again');
    m.source.unshowable.delete(cid(2));
    await until(() => channelsHeld(m.hub).length === 2, 'it held once shown');
  });

  it('a channel that lost an open thread is cut in the same list in which a new channel could not be shown', async () => {
    const m = await machine();
    standard(m);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => channelsHeld(m.hub).length === 2, 'the channels held');
    await d.idle();
    m.source.rows = [row(1, { state: 'working', channels: [cid(1), cid(3)] }), row(2, { state: 'stopped', channels: [cid(1), cid(2)] }), row(3, { released: true, thread: null })];
    m.source.unshowable.add(cid(3));
    m.records.put(member(1, { state: 'working', channels: [cid(1), cid(3)] }));
    m.records.put(member(2, { state: 'stopped', owners: NOBODY, channels: [cid(1), cid(2)] }));
    await until(() => !JSON.stringify(channelsHeld(m.hub)).includes(tid(2)), 'the lost thread cut');
    expect(channelsHeld(m.hub).map((r) => r.envelope.id)).toEqual([cid(1)]);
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

  it('a state change inside churnMs moves no stamp, and the one after it does', async () => {
    let now = Date.parse('2026-12-04T10:00:00Z');
    const m = await machine({ now: () => now });
    m.records.put(member(1));
    m.source.rows = [row(1)];
    const { reader } = m.start();
    m.records.link();
    const first = await reader!.sessionStamp();
    m.records.put(member(1, { state: 'working' }));
    now += 10_000;
    expect(await reader!.sessionStamp()).toBe(first);
    now += TIMING.churnMs;
    const after = await reader!.sessionStamp();
    expect(after).not.toBe(first);
    expect(await reader!.sessionStamp()).toBe(after);
    now += TIMING.churnMs; // the trailing read
    expect(await reader!.sessionStamp()).not.toBe(after);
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

  it('a frame that moves only a session’s channels wakes a pass within settleMs', async () => {
    const m = await machine();
    standard(m);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3, 'the sessions held');
    await d.idle();
    const lists = m.hub.calls('list').length;
    m.source.rows = [row(1, { state: 'working', channels: [cid(1), cid(2)] }), row(2, { state: 'stopped', channels: [cid(1), cid(2)] }), row(3, { released: true, thread: null })];
    const at = Date.now();
    m.records.put(member(1, { state: 'working', channels: [cid(2)] }));
    await until(() => m.hub.calls('list').length > lists, 'a pass');
    expect(Date.now() - at).toBeLessThan(1_000);
  });

  it('with the rows warm and one kind’s ask held, the other kind’s read joins it, and neither sends a row read before the change', async () => {
    const m = await machine();
    m.records.put(member(1, { channels: [cid(1)] }));
    m.source.rows = [row(1, { channels: [cid(1)] })];
    m.source.shows.set(cid(1), shown(cid(1), 'parser', [tid(1)]));
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    expect(await reader!.readSessions()).not.toBeNull(); // the rows in hand
    const held = gate();
    m.source.gate = held.promise;
    m.records.put(member(1, { channels: [] })); // N rises: the rows in hand are not this N's
    m.source.rows = [row(1, { channels: [] })];
    const fresh = m.source.freshCalls;
    const sessions = reader!.readSessions();
    const channels = reader!.readChannels();
    await sleep(20);
    expect(m.source.freshCalls).toBe(fresh + 1);
    held.open();
    m.source.gate = null;
    const [s, c] = await Promise.all([sessions, channels]);
    expect(m.source.freshCalls).toBe(fresh + 1);
    expect(s?.form === 'whole' && bodyOf<SessionBody>(s.records[0]!).row.channels).toEqual([]);
    expect(c?.form === 'whole' && c.records).toEqual([]);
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

  it('is written only under the enrollment held, and moved aside at an unenrolment', async () => {
    const m = await machine();
    standard(m);
    const { d, stop } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 3, 'the sessions held');
    await d.idle();
    await stop();
    const state = EndpointState.open(m.stateDir);
    const of = state.storeOf()!;
    const held = state.fleetKept(of)!;
    expect(held.sessions[sid(1)]).toBeDefined();
    expect(() => state.setFleetKept({ ...held, of: { ...of, ref: 'mref-store-other01' } })).toThrow(/another enrollment/);
    const { aside } = await state.unenroll(Date.now());
    expect(fs.existsSync(join(m.stateDir, 'fleet-kept.json'))).toBe(false);
    expect(fs.existsSync(join(aside, 'fleet-kept.json'))).toBe(true);
  });
});

// M2's review (fix round 1): a read bound to the generation its stamp was taken under; N following the records before
// any owner lookup; the threads' source never approving rows older than N; follow-ups that outlive a restart.
describe('M2’s review', () => {
  const holdsThread = (hub: StoreHub, thread: string) => JSON.stringify(channelsHeld(hub)).includes(thread);

  it('a pass stamped while a session was withheld, held behind an older ask across two turns, sends nothing of the moment it was sendable under that stamp', async () => {
    const m = await machine({ timing: { rowsMs: 1 } }); // no rows in hand serve a later ask
    standard(m);
    const { d, reader } = m.start();
    m.records.link();
    d.connect();
    await until(() => holdsThread(m.hub, tid(2)), 'the thread open in the copy');
    await d.idle();
    // an older ask, held: the threads' source asks for rows at this N
    const first = gate();
    m.source.gate = first.promise;
    const synced = m.source.freshCalls;
    const asking = reader!.ask().catch(() => {});
    await until(() => m.source.freshCalls === synced + 1, 'the older ask begun');
    const before = m.source.freshCalls;
    // withheld: the channel pass is stamped now and waits behind the older ask
    m.records.put(member(2, { state: 'stopped', owners: NOBODY, channels: [cid(1), cid(2)] }));
    await sleep(60);
    // sendable again; the older ask answers, and the next ask (at that moment) is held in its turn
    m.records.put(member(2, { state: 'stopped', channels: [cid(1), cid(2)] }));
    m.source.rows = m.source.rows.map((r) => ((r as { session: string }).session === sid(2) ? { ...(r as object), alias: 'back-again' } : r)); // a list unlike the last sent
    const second = gate();
    m.source.gate = second.promise;
    const opened = m.hub.seen.length;
    first.open();
    await until(() => m.source.freshCalls > before, 'the next ask begun');
    m.source.gate = null;
    // a session list made from that moment would be held at the hub while the session is withheld again, so the pass the
    // turn asks for comes only after it: that moment equals what is held, so only a read moved on to it from a stamp
    // taken while withheld would make one
    const list = m.hub.hold('list');
    second.open();
    await asking;
    const reached = await Promise.race([list.reached.then(() => true), sleep(300).then(() => false)]);
    const from = m.hub.seen.length;
    m.records.put(member(2, { state: 'stopped', owners: NOBODY, channels: [cid(1), cid(2)] }));
    await sleep(60);
    list.release();
    await sleep(100);
    await d.idle();
    expect(sessionsHeld(m.hub).map((r) => r.envelope.id)).not.toContain(sid(2));
    expect(holdsThread(m.hub, tid(2))).toBe(false);
    expect(reached).toBe(false);
    expect(JSON.stringify(m.hub.seen.slice(opened).map((s) => s.body))).not.toContain('back-again');
    expect(JSON.stringify(m.hub.seen.slice(from).map((s) => s.body))).not.toContain(sid(2));
  });

  for (const held of ['listing', 'owner lookup'] as const) {
    it(`a first read sees a change of the records made while its ${held} is held, before any owner was read`, async () => {
      const m = await machine();
      m.records.put(member(1, { channels: [cid(1)] }));
      m.source.rows = [row(1, { channels: [cid(1)] })];
      m.source.shows.set(cid(1), shown(cid(1), 'parser', [tid(1)]));
      const { reader } = m.start();
      m.records.link();
      await sleep(40);
      const hold = gate();
      if (held === 'listing') m.source.gate = hold.promise;
      else m.owners.gate = hold.promise;
      const read = reader!.readChannels();
      await until(() => m.source.freshCalls === 1, 'the listing begun');
      await sleep(10);
      // the thread leaves the channel: its frame first, the listing in hand from before
      m.records.put(member(1, { channels: [] }));
      m.source.rows = [row(1, { channels: [] })];
      m.source.gate = null;
      m.owners.gate = null;
      hold.open();
      const answer = await read;
      expect(answer === null || (answer.form === 'whole' && answer.records.length === 0)).toBe(true);
    });
  }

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
    const m = await machine({ timing: { rowsMs: 1 } });
    standard(m);
    const turn = (withheld: boolean) => m.records.put(member(2, { state: 'stopped', channels: [cid(1), cid(2)], ...(withheld ? { owners: NOBODY } : {}) }));
    turn(true);
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => sessionsHeld(m.hub).length === 2, 'the state with it withheld synced');
    await d.idle();
    // the old link's session pass: its stamp waits on an owner lookup held from here
    const old = gate();
    m.owners.gate = old.promise;
    const begun = m.owners.calls;
    turn(false);
    await until(() => m.owners.calls > begun, 'the old pass’s owner lookup');
    turn(true);
    m.owners.gate = null;
    // a replacement link, on a hub holding nothing: the held list without it is sent, and its answer asks for records
    const list = m.hub.hold('list', SESSION_KIND);
    m.hub.wipe();
    d.drop();
    d.connect();
    await list.reached;
    // sendable while the old stamp call finishes; the delayed read for the stamp taken while withheld comes after it
    turn(false);
    old.open();
    await sleep(30);
    const records = m.hub.hold('records', SESSION_KIND);
    list.release();
    await Promise.race([records.reached, sleep(300)]); // a read moved on to the sendable moment uploads its records
    turn(true);
    await sleep(60);
    records.release();
    await sleep(100);
    await d.idle();
    expect(sessionsHeld(m.hub).map((r) => r.envelope.id)).not.toContain(sid(2));
    const lists = m.hub.calls('list').filter((c) => JSON.stringify(c.body).includes(SESSION_KIND));
    expect(JSON.stringify(lists.at(-1)!.body)).not.toContain(sid(2));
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

  it('channel: a channel only a withheld session lists, the session coming to be sendable between the stamp and the read, makes the read null', async () => {
    const m = await machine();
    m.records.put(member(1, { owners: NOBODY, channels: [cid(1)] }));
    m.source.rows = [row(1, { channels: [cid(1)] })];
    m.source.shows.set(cid(1), shown(cid(1), 'parser', [tid(1)]));
    const { reader } = m.start();
    m.records.link();
    await sleep(40);
    reader!.enrollmentChanged();
    expect(await reader!.channelStamp()).not.toBeNull();
    m.records.put(member(1, { channels: [cid(1)] }));
    expect(await reader!.readChannels()).toBeNull();
  });
});

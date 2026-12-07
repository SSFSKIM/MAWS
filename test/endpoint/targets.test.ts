// Lane B placement and the asker's ref (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Lane B
// placement goes through the spine's record" and "A `ClientRef` per channel"). A request naming an `appSessionId` is
// placed by the spine's record first (`session.get`, whose `engineSessionId` keys the session's member record), so a
// session the engine host holds no row for (released as idle, or the host parked) is still placed; the engine host's
// `session.status` answers only when the spine gives no record with an engine session, and a spine that fails is
// `unavailable`. Where the engine host holds a live row, the engine session placement authorized against must be the one
// the request runs on (a read, a subscription's opening, an act), else `unavailable`. And each channel is one asker on
// the machine: a `ClientRef` minted at its admission, carried by every `dispatch` its requests make, ended at its close.
//
// P5 O12 M11 (docs/doperpowers/plans/2026-10-27-p5-o12-sminos-owners.md, M11's Decisions and Acceptance 10): a lane B
// session a member spawned (the spine record's `launchedBy`) is that member's until sminos's record of it reaches the
// endpoint, for every reader (a call, an act, a subscription, a query) and nobody else's; then the record decides, a
// record arriving mid-decision taking the decision again; and once a record was seen for the app session (the handed-off
// mark on disk), a missing one is `grade` for everyone, across an endpoint restart, a `/clear` and a `gone`.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import type { SessionReport } from '../../src/endpoint/listings';
import { Members, type Marks } from '../../src/endpoint/rl10/members';
import type { RecordSource, SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import { fakeServices } from './fake-services';
import { act, CHECKOUT, done, evs, FakeEngineHost, laneAMember, makeOrg, of, openRemote, PROJECT, Records, sminos, startEndpoint, stopAll, subscribe, until, waitFor, type Fixture, type HostSession, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}

/** A lane B session the machine's owners own, its member record under `engine`. */
function owned(f: Fixture, appSessionId: string, engine: string): void {
  f.records.set({ lane: 'B', session: engine, owners: ['@machine'] }, appSessionId);
}

const statusReads = (f: Fixture, appSessionId: string) => f.host.calls.filter((c) => c.name === 'session.status' && (c.input as { appSessionId?: string }).appSessionId === appSessionId);

describe('lane B placement', () => {
  it('places a session by the spine’s record when the engine host holds no row for it (released, or the host parked)', async () => {
    const f = await startEndpoint(org, started);
    const record = f.spine.set('app-r', 'eng-r', { title: 'released' });
    owned(f, 'app-r', 'eng-r');
    const a = await openRemote(f, org.a1, org.A);
    expect(await call(a, 'session.get', { appSessionId: 'app-r' })).toMatchObject({ ok: true, output: record });
    // One status read, the live check's, which finds no row: the record places it.
    expect(statusReads(f, 'app-r')).toHaveLength(1);
    // A member with no rank on it is refused as for any session, saying nothing of whether it exists.
    const b = await openRemote(f, org.b1, org.B);
    expect(await call(b, 'session.get', { appSessionId: 'app-r' })).toMatchObject({ ok: false, error: { code: 'grade' } });
  });

  it('answers a session neither the spine nor the engine host knows as unknown (`grade`)', async () => {
    const f = await startEndpoint(org, started);
    const a = await openRemote(f, org.a1, org.A);
    expect(await call(a, 'session.get', { appSessionId: 'app-nowhere' })).toMatchObject({ ok: false, error: { code: 'grade' } });
  });

  it('falls back to the engine host for a session the spine has no record of, or one whose record has no engine session yet', async () => {
    const f = await startEndpoint(org, started);
    f.host.add('app-1');
    owned(f, 'app-1', 'eng-app-1');
    f.host.add('app-fresh', 'eng-fresh');
    f.spine.set('app-fresh', null); // launched; the index hasn't heard its engine's id yet
    owned(f, 'app-fresh', 'eng-fresh');
    f.spine.set('app-never', null); // never launched
    const a = await openRemote(f, org.a1, org.A);
    expect(await call(a, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: true, output: { engineSessionId: 'eng-app-1' } });
    expect(await call(a, 'session.status', { appSessionId: 'app-fresh' })).toMatchObject({ ok: true, output: { engineSessionId: 'eng-fresh' } });
    expect(await call(a, 'session.get', { appSessionId: 'app-never' })).toMatchObject({ ok: false, error: { code: 'grade' } });
  });

  it('is `unavailable`, logged, while the spine fails (an error, or a dispatch that throws), never falling back to the engine host', async () => {
    const f = await startEndpoint(org, started);
    f.host.add('app-1');
    owned(f, 'app-1', 'eng-app-1');
    const a = await openRemote(f, org.a1, org.A);
    f.host.fail('session.get');
    expect(await call(a, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(f.services.lines.filter((line) => line.includes('app-1') && line.includes('host_unavailable'))).toHaveLength(1);
    f.host.heal('session.get');
    const spine = f.spine.dispatch.bind(f.spine);
    f.spine.dispatch = (name, input, client) => (name === 'session.get' ? Promise.reject(new Error('the index is broken')) : spine(name, input, client));
    expect(await call(a, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(f.services.lines.filter((line) => line.includes('app-1') && line.includes('the index is broken'))).toHaveLength(1);
    expect(statusReads(f, 'app-1')).toEqual([]);
  });

  it('is `unavailable` while the engine host can’t answer, whether it places the session or checks its live row', async () => {
    const f = await startEndpoint(org, started);
    f.host.add('app-1');
    owned(f, 'app-1', 'eng-app-1');
    f.host.add('app-2', 'eng-2');
    f.spine.set('app-2', 'eng-2');
    owned(f, 'app-2', 'eng-2');
    const a = await openRemote(f, org.a1, org.A);
    f.host.fail('session.status');
    expect(await call(a, 'session.queue.list', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await call(a, 'session.queue.list', { appSessionId: 'app-2' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });

  // P5 O7 M4 fix wave 2: the host's absence is the machine's condition, said alike for every id before anyone's rank, so a
  // caller who holds nothing tells an indexed session from an absent id by no answer: not a call's, a subscription's or an
  // engine host act's (whose placement reads the live row too).
  it('answers a caller below view alike for an indexed session and an absent id while the engine host can’t answer', async () => {
    const f = await startEndpoint(org, started);
    const s = f.host.add('app-1');
    f.spine.set('app-1', s.engineSessionId);
    owned(f, 'app-1', s.engineSessionId!);
    const b = await openRemote(f, org.b1, org.B);
    f.host.fail('session.status');
    const answers = async (app: string) => {
      const read = await call(b, 'session.queue.list', { appSessionId: app });
      const sub = await subscribe(b, `s-${app}`, { lane: 'B', id: app });
      const send = await act(b, b.device.action({ machine: f.ref, action: 'session.send', session: app, context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: app, content: 'hi' } }));
      return [(read.error as { code: string }).code, sub.t, sub.reason, send];
    };
    const indexed = await answers('app-1');
    expect(indexed).toEqual(['unavailable', 'ended', 'unavailable', 'unavailable']);
    expect(await answers('app-absent')).toEqual(indexed);
    expect(f.host.runs).toEqual([]);
  });

  it('places a `machine` act on a released session, and the query of it, by the record', async () => {
    const f = await startEndpoint(org, started);
    f.spine.set('app-r', 'eng-r');
    owned(f, 'app-r', 'eng-r');
    const a = await openRemote(f, org.a1, org.A);
    const acquire = a.device.action({ machine: f.ref, action: 'session.acquire', args: { appSessionId: 'app-r', reason: 'send' } });
    const from = a.inbox.length;
    expect(await act(a, acquire)).toBe('ok');
    expect(await done(a, acquire, from)).toEqual({ state: 'done', result: { status: 'ready', appSessionId: 'app-r', launched: true, joined: false } });
    expect(f.spine.acquired).toEqual(['app-r']);
    await a.channel.send({ t: 'query', opId: acquire.opId, opCreated: acquire.opCreated, executor: 'machine' });
    expect(await waitFor(a, (m) => m.t === 'queried' && m.opId === acquire.opId, 'the query’s answer')).toMatchObject({ state: 'done', outcome: { state: 'done' } });
  });
});

describe('the engine session authorized is the one the request runs on', () => {
  /** app-1 runs eng-new on the engine host while the index still names eng-old; each engine session is another member's. */
  async function lagging() {
    const f = await startEndpoint(org, started);
    const s = f.host.add('app-1', 'eng-new');
    f.spine.set('app-1', 'eng-old');
    f.records.set({ lane: 'B', session: 'eng-old', owners: [org.B], access: 'private' }, 'app-1');
    f.records.set({ lane: 'B', session: 'eng-new', owners: [org.A], access: 'private' }, 'app-1');
    return { f, s, a: await openRemote(f, org.a1, org.A), b: await openRemote(f, org.b1, org.B) };
  }

  it('a read (engine host’s or the spine’s), a subscription’s opening and an act on a session whose live engine session the index hasn’t caught up with are `unavailable`', async () => {
    const { f, s, b } = await lagging();
    expect(await call(b, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await call(b, 'session.events', { appSessionId: 'app-1', afterSeq: null, limit: 10 })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await call(b, 'session.get', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await subscribe(b, 's1', { lane: 'B', id: 'app-1' })).toMatchObject({ t: 'ended', reason: 'unavailable' });
    const send = b.device.action({ machine: f.ref, action: 'session.send', session: 'app-1', context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: 'app-1', content: 'not yours' } });
    expect(await act(b, send)).toBe('unavailable');
    const acquire = b.device.action({ machine: f.ref, action: 'session.acquire', args: { appSessionId: 'app-1', reason: 'send' } });
    expect(await act(b, acquire)).toBe('unavailable');
    // Nothing reached an executor: no read past placement, no stream, no op.
    expect(f.host.calls.filter((c) => ['session.events', 'host.op', 'machine.op'].includes(c.name))).toEqual([]);
    expect(f.host.runs).toEqual([]);
    expect(f.spine.acquired).toEqual([]);
  });

  // P5 O7 M4 fix wave 1: the lag is said only to a caller who stands on the recorded engine session. One who owns only the
  // live engine session is placed on the recorded one like anyone, and holds nothing there: `grade`, as for a session
  // they can't see, and nothing past placement is read for them.
  it('answers `grade`, not `unavailable`, to a caller who owns only the live engine session during the lag', async () => {
    const { f, s, a } = await lagging();
    const from = f.host.calls.length;
    expect(await call(a, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'grade' } });
    expect(await call(a, 'session.get', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'grade' } });
    expect(await subscribe(a, 's1', { lane: 'B', id: 'app-1' })).toMatchObject({ t: 'ended', reason: 'grade' });
    const send = a.device.action({ machine: f.ref, action: 'session.send', session: 'app-1', context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: 'app-1', content: 'not yet' } });
    expect(await act(a, send)).toBe('grade');
    const acquire = a.device.action({ machine: f.ref, action: 'session.acquire', args: { appSessionId: 'app-1', reason: 'send' } });
    expect(await act(a, acquire)).toBe('grade');
    // Placement's reads only: the record and the live row.
    expect(f.host.calls.slice(from).map((c) => c.name).filter((name) => name !== 'session.get' && name !== 'session.status')).toEqual([]);
    expect(f.host.runs).toEqual([]);
    expect(f.spine.acquired).toEqual([]);
  });

  it('once the index names the live engine session, its own record decides: its owner reads and drives it, the stale record’s owner is refused', async () => {
    const { f, s, a, b } = await lagging();
    f.spine.set('app-1', 'eng-new');
    expect(await call(b, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: false, error: { code: 'grade' } });
    expect(await subscribe(b, 's1', { lane: 'B', id: 'app-1' })).toMatchObject({ t: 'ended', reason: 'grade' });
    expect(await call(a, 'session.status', { appSessionId: 'app-1' })).toMatchObject({ ok: true, output: { engineSessionId: 'eng-new' } });
    expect(await subscribe(a, 's1', { lane: 'B', id: 'app-1' })).toMatchObject({ t: 'subbed' });
    const send = a.device.action({ machine: f.ref, action: 'session.send', session: 'app-1', context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: 'app-1', content: 'mine' } });
    const from = a.inbox.length;
    expect(await act(a, send)).toBe('ok');
    expect(await done(a, send, from)).toMatchObject({ state: 'done' });
  });
});

describe('a ClientRef per channel', () => {
  const clientsOf = (f: Fixture, name: string) => f.host.calls.filter((c) => c.name === name).map((c) => c.client);
  const gone = (client: ClientRef | undefined) => {
    let ended = false;
    client?.onGone(() => (ended = true))();
    return ended;
  };

  it('reaches every dispatch a channel’s requests make, one ref per channel, ended at its close', async () => {
    const f = await startEndpoint(org, started);
    const s = f.host.add('app-1');
    owned(f, 'app-1', s.engineSessionId!);
    f.spine.set('app-1', s.engineSessionId);
    const a = await openRemote(f, org.a1, org.A);
    const again = await openRemote(f, org.a1, org.A);
    // Its placement's read and its executor's both carry the channel's ref.
    await call(a, 'session.get', { appSessionId: 'app-1' });
    const first = clientsOf(f, 'session.get').at(-1);
    expect(first?.id).toMatch(/^a1\//);
    expect(clientsOf(f, 'session.get').slice(-2)).toEqual([first, first]);
    await call(again, 'session.get', { appSessionId: 'app-1' });
    const second = clientsOf(f, 'session.get').at(-1);
    expect(second?.id).toMatch(/^a1\//);
    expect(second!.id).not.toBe(first!.id);
    await call(a, 'session.status', { appSessionId: 'app-1' });
    expect(clientsOf(f, 'session.status').at(-1)).toBe(first);
    // An act's executor hears the same asker: the engine host's ledger and the services'.
    const send = a.device.action({ machine: f.ref, action: 'session.send', session: 'app-1', context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: 'app-1', content: 'hi' } });
    expect(await act(a, send)).toBe('ok');
    await until(() => clientsOf(f, 'host.op').length > 0, 'the act handed on');
    expect(clientsOf(f, 'host.op').at(-1)).toBe(first);
    const acquire = a.device.action({ machine: f.ref, action: 'session.acquire', args: { appSessionId: 'app-1', reason: 'send' } });
    expect(await act(a, acquire)).toBe('ok');
    await until(() => clientsOf(f, 'machine.op').length > 0, 'the machine act handed on');
    expect(clientsOf(f, 'machine.op').at(-1)).toBe(first);

    expect(gone(first)).toBe(false);
    a.channel.close('closed');
    await until(() => gone(first), 'the closed channel’s ref ended');
    expect(gone(second)).toBe(false);
  });
});

// ---- P5 O12 M11: the spawner as owner ---------------------------------------------------------------------------------

/** Lane B's records as sminos reports them on RL10: the endpoint's own members and their handed-off mark, not the suite's map. */
class SminosRecords extends Records {
  #members: RecordSource | null = null;
  override bindLaneA(source: RecordSource): void {
    super.bindLaneA(source);
    this.#members = source;
  }
  override record(target: SessionTarget): SessionRecord | null {
    return this.#members?.record(target) ?? null;
  }
  handedOff(target: SessionTarget): boolean {
    return this.#members?.handedOff?.(target) ?? true;
  }
  // C6.3 (the branch review): a decision's reads, forwarded to the real `Members` as production makes them
  peek(target: SessionTarget): SessionRecord | null {
    return this.#members?.peek?.(target) ?? null;
  }
  peekHandedOff(target: SessionTarget): boolean {
    return this.#members?.peekHandedOff?.(target) ?? true;
  }
}

const launchedBy = (member: string, opId = 'op-spawn-000000000001') => ({ member, device: 'b1', opId, action: null });
/** The sealed spawn act sminos's record keeps in its `ownersProof` (the proof file's action: its device and opId). */
const spawnProof = (opId: string) => ({ device: 'b1', opId, action: 'session.spawn' });
/** A lane B session `member` spawned: the spine's record (its `launchedBy`; its engine session, or none yet) and the engine host's live row. */
function spawned(f: Fixture, app: string, member: string, engine: { recorded: string | null; live: string }, opId?: string): HostSession {
  const s = f.host.add(app, engine.live);
  f.spine.set(app, engine.recorded, { launchedBy: launchedBy(member, opId) });
  return s;
}
/** sminos's member frame of a lane B session. */
const laneBMember = (session: string, owners: string[], fields: Record<string, unknown> = {}) => ({
  session, alias: 'spawned', project: PROJECT, lane: 'B', state: 'idle', title: 'spawned', cwd: CHECKOUT, owners, ownersProof: [], origin: { kind: 'maws', requester: owners[0] }, ...fields,
});
const sendOf = (f: Fixture, r: Remote, s: HostSession, content: string) =>
  r.device.action({ machine: f.ref, action: 'session.send', session: s.appSessionId, context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: s.appSessionId, content } });
const codeOf = (m: Msg) => (m.ok === true ? 'ok' : (m.error as { code: string }).code);
const statusOf = async (r: Remote, app: string) => codeOf(await call(r, 'session.status', { appSessionId: app }));
const markPath = (f: Fixture) => join(f.services.machine.stateDir, 'handed-off.json');
const marksOf = (f: Fixture): { appSessionIds: string[]; engineSessionIds: string[] } => (fs.existsSync(markPath(f)) ? JSON.parse(fs.readFileSync(markPath(f), 'utf8')) : { appSessionIds: [], engineSessionIds: [] });
const handedOff = (f: Fixture): string[] => marksOf(f).appSessionIds;
/**
 * C6.3 (the branch review, round 3): the index's bindings as the endpoint reads them synchronously (`sheetSeam`'s shape),
 * over the fake spine's records: an engine session's app session now; `ready` the suite's.
 */
function spineBindings(host: FakeEngineHost, ready: () => boolean = () => true) {
  return {
    ready,
    of: (engine: string) => {
      for (const record of host.spine!.records.values()) if (record.engineSessionId === engine) return { appSessionId: record.appSessionId as string };
      return null;
    },
  };
}
const withSminosRecords = (f?: Fixture) => ({ records: new SminosRecords(), ...(f && { services: f.services, host: f.host, chain: f.chain, key: f.key }) });

describe('the spawner as owner (P5 O12 M11)', () => {
  it('serves its spawner’s call, read, full subscription, act and query while sminos holds no record, and nobody else, the machine’s owner included', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    const b = await openRemote(f, org.b1, org.B);
    expect(await statusOf(b, 'app-s')).toBe('ok');
    expect(codeOf(await call(b, 'session.events', { appSessionId: 'app-s', afterSeq: null, limit: 10 }))).toBe('ok');
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'subbed' });
    const send = sendOf(f, b, s, 'from the spawner');
    const from = b.inbox.length;
    expect(await act(b, send)).toBe('ok');
    expect(await done(b, send, from)).toMatchObject({ state: 'done' });
    await b.channel.send({ t: 'query', opId: send.opId, opCreated: send.opCreated, executor: 'engine-host' });
    expect(await waitFor(b, (m) => m.t === 'queried' && m.opId === send.opId, 'the query’s answer')).toMatchObject({ state: 'done' });

    const a = await openRemote(f, org.a1, org.A);
    expect(await statusOf(a, 'app-s')).toBe('grade');
    expect(await subscribe(a, 'sa', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'ended', reason: 'grade' });
    expect(await act(a, sendOf(f, a, s, 'not the spawner'))).toBe('grade');
    expect(f.host.runs.map((run) => run.content)).toEqual(['from the spawner']);
    expect(handedOff(f)).toEqual([]);
  });

  it('lets sminos’s record decide once it arrives: as its owner the spawner keeps everything; under other owners, only what the record grants', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    const b = await openRemote(f, org.b1, org.B);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'subbed' });
    const sm = await sminos(f, [laneAMember(), laneBMember('eng-s', [org.B])]);
    await until(() => handedOff(f).includes('app-s'), 'the hand-off on disk');
    expect(fs.statSync(markPath(f)).mode & 0o777).toBe(0o600);
    expect(await statusOf(b, 'app-s')).toBe('ok');
    expect(of(b, 'sb').some((m) => m.t === 'ended')).toBe(false);
    const a = await openRemote(f, org.a1, org.A);
    expect(await statusOf(a, 'app-s')).toBe('grade');

    // O8's record actions moved the owners: the spawner keeps the share the record gives, no more
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.C], { shares: [{ member: org.B, grade: 'view' }] }) });
    await until(() => f.endpoint.rl10.members.get('eng-s')?.owners[0] === org.C, 'the moved record');
    expect(await statusOf(b, 'app-s')).toBe('ok');
    expect(await act(b, sendOf(f, b, s, 'no longer mine'))).toBe('grade');
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.C], { access: 'private' }) });
    await until(() => f.endpoint.rl10.members.get('eng-s')?.access === 'private', 'the record without the share');
    expect(await statusOf(b, 'app-s')).toBe('grade');
    expect(await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ended', 'the held subscription’s end')).toMatchObject({ reason: 'removed' });
    expect(f.host.runs).toEqual([]);
  });

  it('takes a decision again when a record arrives during it', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    f.host.request('app-s', 'question', 'rq-1');
    f.host.request('app-s', 'question', 'rq-2');
    const sm = await sminos(f);
    const b = await openRemote(f, org.b1, org.B);
    const answer = (requestId: string) =>
      b.device.action({ machine: f.ref, action: 'session.answer', session: 'app-s', context: { lane: 'B', launchId: s.launchId, engineSessionId: 'eng-s' }, args: { appSessionId: 'app-s', requestId, answer: { kind: 'question', answers: { 'Which way?': 'left' } } } });
    expect(await act(b, answer('rq-1'))).toBe('ok'); // the bridge's decision, nothing arriving

    // the decision reads the pending request (the answer's grade) after the record: a record taking the session from
    // its spawner arrives meanwhile, and the decision taken again stands on it
    const pendingReads = () => f.host.calls.filter((c) => c.name === 'session.pendingRequest').length;
    const before = pendingReads();
    f.host.hold('session.pendingRequest');
    const acked = act(b, answer('rq-2'));
    await until(() => pendingReads() > before, 'the decision reading the pending request');
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.C], { access: 'private' }) });
    await until(() => f.endpoint.rl10.members.get('eng-s') !== null, 'the record');
    f.host.release('session.pendingRequest');
    expect(await acked).toBe('grade');
    expect(pendingReads()).toBe(before + 1); // the second decision stopped at the record, before the pending request

    // a record that came and went during the decision leaves no record, but the hand-off: the bridge's own standing
    // moved, so the decision is taken again, and with nothing to bridge it is `grade`
    const t = spawned(f, 'app-t', org.B, { recorded: 'eng-t', live: 'eng-t' });
    f.host.request('app-t', 'question', 'rq-3');
    const again = pendingReads();
    f.host.hold('session.pendingRequest');
    const gone = act(b, b.device.action({ machine: f.ref, action: 'session.answer', session: 'app-t', context: { lane: 'B', launchId: t.launchId, engineSessionId: 'eng-t' }, args: { appSessionId: 'app-t', requestId: 'rq-3', answer: { kind: 'question', answers: { 'Which way?': 'left' } } } }));
    await until(() => pendingReads() > again, 'the decision reading the pending request');
    sm.send({ t: 'member', ...laneBMember('eng-t', [org.B]) });
    sm.send({ t: 'member', session: 'eng-t', gone: true });
    await until(() => handedOff(f).includes('app-t') && f.endpoint.rl10.members.get('eng-t') === null, 'the record come and gone');
    f.host.release('session.pendingRequest');
    expect(await gone).toBe('grade');
  });

  // Ticket 851's panel (docs/doperpowers/plans/2026-11-24-prestart-engine.md, Decision Log 21): a first record held early
  // while the engine host is asked whether it is a hidden prestart's is withheld from being told, not from being read
  // through: the spawner's bridge stands through the hold, for the spawner alone, and the record decides once it settles
  it('keeps the spawner’s bridge, and nobody else’s, while its first record is held early, and lets that record decide once the hold settles', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    f.host.attach(true);
    const b = await openRemote(f, org.b1, org.B);
    const a = await openRemote(f, org.a1, org.A);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'subbed' });
    const sm = await sminos(f);
    f.host.hold('engine.sessions');
    const from = b.inbox.length;
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.B]) });
    await until(() => marksOf(f).engineSessionIds.includes('eng-s'), 'the sight on disk');
    const held = async (step: string) => {
      expect(codeOf(await call(b, 'session.events', { appSessionId: 'app-s', afterSeq: null, limit: 10 })), step).toBe('ok');
      expect(await subscribe(b, `sb-${step}`, { lane: 'B', id: 'app-s' }), step).toMatchObject({ t: 'subbed' });
      expect(await statusOf(a, 'app-s'), step).toBe('grade');
      expect(await subscribe(a, `sa-${step}`, { lane: 'B', id: 'app-s' }), step).toMatchObject({ t: 'ended', reason: 'grade' });
    };
    await held('at its sight');
    f.host.row('app-s', 1);
    await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ev', 'the event in the hold, by the bridge', from);
    // the spine's word of the session (its first turn moving its record) passes the sight's mark to its app session on
    // disk: still the sight's, and still no record of it decides
    f.host.emitMachine('session.changed', { record: { appId: 'app-s', engineSessionId: 'eng-s', archived: false, title: { text: 'spawned', source: 'none' } } });
    await until(() => handedOff(f).includes('app-s'), 'the mark passed by the index');
    await held('after the index’s word');
    expect(f.endpoint.rl10.members.get('eng-s')).toBeNull();
    f.host.release('engine.sessions');
    await until(() => f.endpoint.rl10.members.appSessionId('eng-s') === 'app-s', 'the record out of its hold, joined');
    expect(await statusOf(b, 'app-s')).toBe('ok');
    expect(await statusOf(a, 'app-s')).toBe('grade');
    for (const sub of ['sb', 'sb-at its sight', 'sb-after the index’s word']) expect(of(b, sub).some((m) => m.t === 'ended'), sub).toBe(false);
  });

  // Decision Log 21: a decision taken by the bridge while the record is held early, which the hold's settling moves, is
  // taken again on the record, never answered on the two readings mixed
  it('takes a decision again when its first record’s early hold settles during it', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    f.host.request('app-s', 'question', 'rq-1');
    const sm = await sminos(f);
    const b = await openRemote(f, org.b1, org.B);
    f.host.hold('engine.sessions');
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.C], { access: 'private' }) });
    await until(() => marksOf(f).engineSessionIds.includes('eng-s'), 'the sight on disk');
    const pendingReads = () => f.host.calls.filter((c) => c.name === 'session.pendingRequest').length;
    const before = pendingReads();
    f.host.hold('session.pendingRequest');
    const acked = act(
      b,
      b.device.action({ machine: f.ref, action: 'session.answer', session: 'app-s', context: { lane: 'B', launchId: s.launchId, engineSessionId: 'eng-s' }, args: { appSessionId: 'app-s', requestId: 'rq-1', answer: { kind: 'question', answers: { 'Which way?': 'left' } } } }),
    );
    await until(() => pendingReads() > before, 'the decision, by the bridge, reading the pending request');
    f.host.release('engine.sessions');
    await until(() => f.endpoint.rl10.members.get('eng-s') !== null, 'the record out of its hold');
    f.host.release('session.pendingRequest');
    expect(await acked).toBe('grade');
    expect(pendingReads()).toBe(before + 1); // the second decision stopped at the record
    expect(f.host.answered).toEqual([]);
  });

  // docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md, Interfaces §D, and M2's review: a first lane B record whose
  // project is a sminos declared channel's id is refused, never held, and is still a record seen: the bridge ends there
  it('ends the bridge at a first record whose project is a declared channel’s id, though the record is refused and never held', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    const b = await openRemote(f, org.b1, org.B);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'subbed' });
    expect(await statusOf(b, 'app-s')).toBe('ok');
    const sm = await sminos(f);
    const from = b.inbox.length;
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.B], { project: '5c2a9e10-7b3d-8f41-9a6c-2d4e6f8a0b1c' }) });
    expect(await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ended', 'the held subscription’s end', from)).toMatchObject({ t: 'ended' });
    expect(f.endpoint.rl10.members.get('eng-s')).toBeNull();
    expect(await statusOf(b, 'app-s')).toBe('grade');
    expect(await act(b, sendOf(f, b, s, 'after the refused record'))).toBe('grade');
    expect(f.host.runs).toEqual([]);
    await until(() => handedOff(f).includes('app-s'), 'the hand-off on disk');
  });

  // M2's review round 3: the refused record of a held, unjoined member whose engine session a `/clear` replaced, while
  // its spawner holds a subscription on the replacement by the bridge: the member leaves first, and the lookup that
  // follows hands the app session off and tells it, joining nothing
  it('ends the bridge on the replacement engine session when a held, unjoined member’s next record is refused after a `/clear`', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-r', org.B, { recorded: 'eng-1', live: 'eng-1' }, 'op-r');
    s.engineSessionId = 'eng-2'; // the `/clear`, before sminos's first record of eng-1
    f.spine.set('app-r', 'eng-2', { launchedBy: launchedBy(org.B, 'op-r') });
    const sm = await sminos(f, [laneAMember(), laneBMember('eng-1', [org.B])]); // no spawn act: neither the live rows nor a spawn joins it
    await until(() => f.endpoint.rl10.members.get('eng-1') !== null, 'eng-1 held');
    expect(f.endpoint.rl10.members.appSessionId('eng-1')).toBeNull();
    const b = await openRemote(f, org.b1, org.B);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-r' })).toMatchObject({ t: 'subbed' }); // on eng-2, by the bridge
    const from = b.inbox.length;
    sm.send({ t: 'member', ...laneBMember('eng-1', [org.B], { project: '5c2a9e10-7b3d-8f41-9a6c-2d4e6f8a0b1c', ownersProof: [spawnProof('op-r')] }) });
    expect(await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ended', 'the held subscription’s end', from)).toMatchObject({ t: 'ended' });
    await until(() => handedOff(f).includes('app-r'), 'the hand-off on disk');
    expect(f.endpoint.rl10.members.get('eng-1')).toBeNull();
    expect(f.endpoint.rl10.members.appSessionId('eng-1')).toBeNull();
    expect(await statusOf(b, 'app-r')).toBe('grade');
  });

  // the review's finding: before M11 a first record could only grant; under the bridge it can take, and its join awaits
  // the engine host, so the held subscription is held at the record, by its engine session, not after the join. Ticket
  // 851's panel (docs/doperpowers/plans/2026-11-24-prestart-engine.md, Decision Log 21): the record takes once its early
  // hold settles, here as an ordinary member's (the host's first rows name no engine session for it), the bridge standing
  // until then
  it('ends a subscription the bridge granted once a first record granting its spawner nothing settles out of its early hold, before its join answers', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-s', org.B, { recorded: 'eng-s', live: 'eng-s' });
    f.host.attach(true);
    const b = await openRemote(f, org.b1, org.B);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-s' })).toMatchObject({ t: 'subbed' });
    const sm = await sminos(f);
    const rowReads = () => f.host.calls.filter((c) => c.name === 'engine.sessions').length;
    const before = rowReads();
    f.host.hold('engine.sessions');
    s.engineSessionId = null; // the rows the first sight reads name no engine session for it
    sm.send({ t: 'member', ...laneBMember('eng-s', [org.C], { access: 'private' }) });
    await until(() => rowReads() > before, 'the first sight reading the rows');
    s.engineSessionId = 'eng-s';
    const from = b.inbox.length;
    f.host.row('app-s', 1);
    await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ev', 'the event in the hold, by the bridge', from);
    // the hold settles (no live row, not hidden), and its join reads the rows again, held
    f.host.release('engine.sessions');
    f.host.hold('engine.sessions');
    const settled = b.inbox.length;
    expect(await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ended', 'the held subscription’s end', settled)).toMatchObject({ reason: 'removed' });
    await until(() => rowReads() === before + 2, 'the join reading the rows');
    expect(f.endpoint.rl10.members.appSessionId('eng-s')).toBeNull();
    expect(evs(b, 'sb', settled)).toEqual([]);
    expect(await statusOf(b, 'app-s')).toBe('grade');
    f.host.release('engine.sessions');
  });

  // the review's finding: a mark that can't be written yet withholds the record, so nothing is decided on a sight a restart
  // would forget; the session stays closed to everyone (no bridge) until a write holds
  it('withholds a record whose hand-off can’t be written yet, the session closed to everyone, until a write holds', async () => {
    let failing = true;
    const written: Marks[] = [];
    const members = new Members({
      dispatch: async (_owner, name) =>
        name === 'engine.sessions' ? { t: 'res', id: '0', ok: true, value: [{ appSessionId: 'app-w', engineSessionId: 'eng-w' }] } : { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } },
      listings: { report: async () => {}, gone: async () => {} },
      listed: () => [],
      forget: () => {},
      log: () => {},
      now: Date.now,
      marks: {
        read: () => ({ appSessionIds: [], engineSessionIds: [] }),
        write: (marks) => {
          if (failing) throw new Error('ENOSPC');
          written.push(marks);
        },
      },
    });
    await members.member(laneBMember('eng-w', [org.C], { access: 'private' }));
    const target: SessionTarget = { lane: 'B', session: 'eng-w', appSessionId: 'app-w' };
    expect(members.record(target)).toBeNull();
    expect(members.handedOff(target)).toBe(true);
    expect(written).toEqual([]);
    failing = false;
    expect(members.record(target)).toMatchObject({ session: 'eng-w', owners: [org.C], access: 'private' });
    expect(written).toEqual([{ appSessionIds: ['app-w'], engineSessionIds: [] }]);
  });

  it('holds while the spine’s record has no engine session yet, placed on the engine host’s live one', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    spawned(f, 'app-n', org.B, { recorded: null, live: 'eng-live' });
    const b = await openRemote(f, org.b1, org.B);
    expect(await call(b, 'session.status', { appSessionId: 'app-n' })).toMatchObject({ ok: true, output: { engineSessionId: 'eng-live' } });
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-n' })).toMatchObject({ t: 'subbed' });
    const a = await openRemote(f, org.a1, org.A);
    expect(await statusOf(a, 'app-n')).toBe('grade');
  });

  it('is still `unavailable` to its spawner while the index lags the live engine session, and `grade` to everyone else', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    spawned(f, 'app-l', org.B, { recorded: 'eng-old', live: 'eng-new' });
    const b = await openRemote(f, org.b1, org.B);
    expect(await statusOf(b, 'app-l')).toBe('unavailable');
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-l' })).toMatchObject({ t: 'ended', reason: 'unavailable' });
    const a = await openRemote(f, org.a1, org.A);
    expect(await statusOf(a, 'app-l')).toBe('grade');
  });

  it('bridges nothing for a session whose spine record names no spawner', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    f.host.add('app-x', 'eng-x');
    f.spine.set('app-x', 'eng-x');
    const b = await openRemote(f, org.b1, org.B);
    expect(await statusOf(b, 'app-x')).toBe('grade');
    const a = await openRemote(f, org.a1, org.A);
    expect(await statusOf(a, 'app-x')).toBe('grade');
  });

  describe('never again once a record was seen, the next member frame withheld', () => {
    it('after sminos withdraws the record (`gone`)', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-g', org.B, { recorded: 'eng-g', live: 'eng-g' });
      const sm = await sminos(f, [laneAMember(), laneBMember('eng-g', [org.B])]);
      const b = await openRemote(f, org.b1, org.B);
      expect(await statusOf(b, 'app-g')).toBe('ok');
      sm.send({ t: 'member', session: 'eng-g', gone: true });
      await until(() => f.endpoint.rl10.members.get('eng-g') === null, 'the record withdrawn');
      expect(await statusOf(b, 'app-g')).toBe('grade');
      expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-g' })).toMatchObject({ t: 'ended', reason: 'grade' });
    });

    it('after a `/clear`, until the new engine session’s record arrives', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      const s = spawned(f, 'app-c', org.B, { recorded: 'eng-1', live: 'eng-1' });
      const sm = await sminos(f, [laneAMember(), laneBMember('eng-1', [org.B])]);
      const b = await openRemote(f, org.b1, org.B);
      expect(await statusOf(b, 'app-c')).toBe('ok');
      // the conversation goes on as eng-2, the engine host and the index both saying so; sminos's record of it lags
      s.engineSessionId = 'eng-2';
      f.spine.set('app-c', 'eng-2', { launchedBy: launchedBy(org.B) });
      expect(await statusOf(b, 'app-c')).toBe('grade');
      const a = await openRemote(f, org.a1, org.A);
      expect(await statusOf(a, 'app-c')).toBe('grade');
      // its record arrives, its predecessor's owners carried by sminos: it decides
      sm.send({ t: 'member', ...laneBMember('eng-2', [org.B]) });
      await until(() => f.endpoint.rl10.members.get('eng-2') !== null, 'the new engine session’s record');
      expect(await statusOf(b, 'app-c')).toBe('ok');
    });

    it('after an endpoint restart, before sminos restates', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-r', org.B, { recorded: 'eng-r', live: 'eng-r' });
      await sminos(f, [laneAMember(), laneBMember('eng-r', [org.B])]);
      await until(() => handedOff(f).includes('app-r'), 'the hand-off on disk');
      f.sminos?.close();
      await f.endpoint.stop();
      started.splice(started.indexOf(f), 1);
      const g = await startEndpoint(org, started, withSminosRecords(f));
      expect(g.endpoint.rl10.members.get('eng-r')).toBeNull();
      const b = await openRemote(g, org.b1, org.B);
      expect(await statusOf(b, 'app-r')).toBe('grade');
      // a session spawned since, never handed off, is bridged as before
      spawned(g, 'app-new', org.B, { recorded: 'eng-new', live: 'eng-new' });
      expect(await statusOf(b, 'app-new')).toBe('ok');
    });

    // the review's finding: a record the join could not place under its app session (the engine host away) is marked by
    // its engine session, which the placement after the restart lands on
    it('after an endpoint restart, for a record the engine host could not place under its app session', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-u', org.B, { recorded: 'eng-u', live: 'eng-u' });
      f.host.fail('engine.sessions');
      await sminos(f, [laneAMember(), laneBMember('eng-u', [org.C], { access: 'private' })]);
      await until(() => marksOf(f).engineSessionIds.includes('eng-u'), 'the engine session marked');
      expect(handedOff(f)).not.toContain('app-u');
      f.sminos?.close();
      await f.endpoint.stop();
      started.splice(started.indexOf(f), 1);
      f.host.heal('engine.sessions');
      const g = await startEndpoint(org, started, withSminosRecords(f));
      // C6.3 (the branch review): the mark passes to its app session at the start, by the index's records, before any
      // read and before sminos restates (a decision's read writes nothing), so a `/clear` after it is covered too
      await until(() => handedOff(g).includes('app-u'), 'the mark passed to its app session at the start');
      expect(marksOf(g)).toEqual({ version: 1, appSessionIds: ['app-u'], engineSessionIds: [] });
      const b = await openRemote(g, org.b1, org.B);
      expect(await statusOf(b, 'app-u')).toBe('grade');
      const s = g.host.session('app-u');
      s.engineSessionId = 'eng-u2';
      g.spine.set('app-u', 'eng-u2', { launchedBy: launchedBy(org.B) });
      expect(await statusOf(b, 'app-u')).toBe('grade');
    });

    // C6.3 (the branch review): with the endpoint up, the index's word that the engine session runs under its app
    // session (`session.changed`) passes the mark, where a decision's read no longer writes it
    it('for a record the engine host could not place, once the index names its app session, a `/clear` after it included', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-i', org.B, { recorded: 'eng-i', live: 'eng-i' });
      f.host.fail('engine.sessions');
      await sminos(f, [laneAMember(), laneBMember('eng-i', [org.C], { access: 'private' })]);
      await until(() => marksOf(f).engineSessionIds.includes('eng-i'), 'the engine session marked');
      const b = await openRemote(f, org.b1, org.B);
      expect(await statusOf(b, 'app-i')).toBe('grade');
      expect(handedOff(f)).not.toContain('app-i'); // the read wrote nothing
      f.host.emitMachine('session.changed', { record: { appId: 'app-i', engineSessionId: 'eng-i', archived: false, title: { text: 'spawned', source: 'none' } } });
      await until(() => handedOff(f).includes('app-i'), 'the mark passed by the index');
      const s = f.host.session('app-i');
      s.engineSessionId = 'eng-i2';
      f.spine.set('app-i', 'eng-i2', { launchedBy: launchedBy(org.B) });
      expect(await statusOf(b, 'app-i')).toBe('grade');
    });

    // C6.3 (the branch review, round 3): the index already names the engine session when sminos's member arrives, and
    // announces nothing more of it: the member's arrival reads the binding and places the mark, so the `/clear` after it,
    // which writes the new engine session before any word of the app session, is covered
    it('for a record the engine host could not place, by the index’s binding read at the member’s arrival, with no word of the index after it', async () => {
      const host = new FakeEngineHost();
      const f = await startEndpoint(org, started, { ...withSminosRecords(), host, sheetBindings: spineBindings(host) });
      spawned(f, 'app-j', org.B, { recorded: 'eng-j', live: 'eng-j' });
      f.host.fail('engine.sessions');
      await sminos(f, [laneAMember(), laneBMember('eng-j', [org.C], { access: 'private' })]);
      await until(() => handedOff(f).includes('app-j'), 'the app session marked by the index’s binding');
      const b = await openRemote(f, org.b1, org.B);
      const s = f.host.session('app-j');
      s.engineSessionId = 'eng-j2';
      f.spine.set('app-j', 'eng-j2', { launchedBy: launchedBy(org.B) });
      expect(await statusOf(b, 'app-j')).toBe('grade');
    });

    // The reverse: the member arrives while the index's bindings cannot be read. Every spawner's bridge waits (a session
    // spawned since included) until they can; then the binding places the mark, with no word of the index
    it('for a record the engine host could not place, arriving before the index’s bindings can be read: every bridge waits, then the binding places it', async () => {
      const host = new FakeEngineHost();
      let ready = false;
      const f = await startEndpoint(org, started, { ...withSminosRecords(), host, sheetBindings: spineBindings(host, () => ready) });
      spawned(f, 'app-k', org.B, { recorded: 'eng-k', live: 'eng-k' });
      spawned(f, 'app-new', org.B, { recorded: 'eng-new', live: 'eng-new' }); // never handed off: its spawner's bridge
      f.host.fail('engine.sessions');
      await sminos(f, [laneAMember(), laneBMember('eng-k', [org.C], { access: 'private' })]);
      await until(() => marksOf(f).engineSessionIds.includes('eng-k'), 'the engine session marked');
      const b = await openRemote(f, org.b1, org.B);
      expect(await statusOf(b, 'app-new')).toBe('grade'); // the bridge waits on the binding's read
      ready = true;
      await until(() => handedOff(f).includes('app-k'), 'the app session marked once the bindings read', 5000);
      expect(await statusOf(b, 'app-new')).toBe('ok');
      const s = f.host.session('app-k');
      s.engineSessionId = 'eng-k2';
      f.spine.set('app-k', 'eng-k2', { launchedBy: launchedBy(org.B) });
      expect(await statusOf(b, 'app-k')).toBe('grade');
    }, 15_000); // a backoff's real wait

    // the review's round 2: the sight is on disk before the join awaits the engine host, so a restart while the join is
    // outstanding loses nothing
    it('after an endpoint restart while the first record’s join is still outstanding', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-h', org.B, { recorded: 'eng-h', live: 'eng-h' });
      f.host.hold('engine.sessions');
      // ticket 851 (the prestart panel, scalpel-4#6): its first frame is held early on the held read, its sight on disk
      const sm = await sminos(f, [laneAMember()]);
      sm.send({ t: 'member', ...laneBMember('eng-h', [org.C], { access: 'private' }) });
      await until(() => marksOf(f).engineSessionIds.includes('eng-h'), 'the engine session marked before its join');
      f.sminos?.close();
      await f.endpoint.stop();
      started.splice(started.indexOf(f), 1);
      const g = await startEndpoint(org, started, withSminosRecords(f));
      const b = await openRemote(g, org.b1, org.B);
      expect(await statusOf(b, 'app-h')).toBe('grade');
      f.host.release('engine.sessions');
    });

    // Decision Log 21 (ticket 851's panel): the bridge through an early hold is the holding process's alone. A restart in
    // the hold finds the sight's mark on disk and no hold, and the record sminos states again is held early again with
    // that mark older than its sight: closed to the spawner until the record decides
    it('after an endpoint restart while its first record was held early, until that record decides', async () => {
      const f = await startEndpoint(org, started, withSminosRecords());
      spawned(f, 'app-h', org.B, { recorded: 'eng-h', live: 'eng-h' });
      f.host.hold('engine.sessions');
      const sm = await sminos(f, [laneAMember()]);
      sm.send({ t: 'member', ...laneBMember('eng-h', [org.B]) });
      await until(() => marksOf(f).engineSessionIds.includes('eng-h'), 'the sight on disk');
      expect(await statusOf(await openRemote(f, org.b1, org.B), 'app-h')).toBe('ok'); // held early here: the bridge stands
      f.sminos?.close();
      await f.endpoint.stop();
      started.splice(started.indexOf(f), 1);
      const g = await startEndpoint(org, started, withSminosRecords(f));
      const b = await openRemote(g, org.b1, org.B);
      expect(await statusOf(b, 'app-h')).toBe('grade');
      const rowReads = () => g.host.calls.filter((c) => c.name === 'engine.sessions').length;
      const before = rowReads();
      const again = await sminos(g, [laneAMember()]);
      again.send({ t: 'member', ...laneBMember('eng-h', [org.B]) });
      await until(() => rowReads() > before, 'held early again, on the rows still held');
      expect(await statusOf(b, 'app-h')).toBe('grade');
      g.host.release('engine.sessions');
      await until(() => g.endpoint.rl10.members.get('eng-h') !== null, 'the record decided');
      expect(await statusOf(b, 'app-h')).toBe('ok');
    });
  });

  // C6.3 (the branch review, round 3): an error from the spine's list (an unavailable index answers `internal`) is no
  // placing: every spawner's bridge waits, and the list is asked again until it answers one
  it('keeps every bridge closed while the start’s list of the spine fails, and places the mark from the first list it answers', async () => {
    const services = fakeServices();
    EndpointState.open(services.machine.stateDir).setHandedOff({ appSessionIds: [], engineSessionIds: ['eng-u'] });
    const host = new FakeEngineHost();
    host.add('app-u', 'eng-u');
    host.spine!.set('app-u', 'eng-u', { launchedBy: launchedBy(org.B) });
    host.add('app-new', 'eng-new');
    host.spine!.set('app-new', 'eng-new', { launchedBy: launchedBy(org.B) }); // never handed off: its spawner's bridge
    let indexUp = false;
    host.spine!.handlers.set('session.list', () => {
      if (!indexUp) throw new Error('the index is unavailable');
      return { sessions: [...host.spine!.records.values()].map((record) => ({ appId: record.appSessionId, ...record })), revision: 1 };
    });
    const f = await startEndpoint(org, started, { ...withSminosRecords(), services, host });
    const b = await openRemote(f, org.b1, org.B);
    expect(await statusOf(b, 'app-new')).toBe('grade');
    expect(await statusOf(b, 'app-u')).toBe('grade');
    expect(handedOff(f)).toEqual([]);
    indexUp = true;
    await until(() => handedOff(f).includes('app-u'), 'the mark placed from the list once it answers', 5000);
    expect(await statusOf(b, 'app-new')).toBe('ok');
    const s = f.host.session('app-u');
    s.engineSessionId = 'eng-u2';
    f.spine.set('app-u', 'eng-u2', { launchedBy: launchedBy(org.B) });
    expect(await statusOf(b, 'app-u')).toBe('grade');
  }, 15_000); // a backoff's real wait

  // C6.3 (the branch review): read and pruned at the endpoint's start, a trusted transition, against the spine's records
  // as they stand then (a decision's read starts nothing)
  it('prunes the mark of the app sessions the spine no longer holds, at the start', async () => {
    const services = fakeServices();
    EndpointState.open(services.machine.stateDir).setHandedOff({ appSessionIds: ['app-deleted', 'app-kept'], engineSessionIds: [] });
    const host = new FakeEngineHost();
    host.add('app-kept', 'eng-k');
    host.spine!.set('app-kept', 'eng-k', { launchedBy: launchedBy(org.B) });
    const f = await startEndpoint(org, started, { ...withSminosRecords(), services, host });
    const b = await openRemote(f, org.b1, org.B);
    expect(await statusOf(b, 'app-kept')).toBe('grade'); // handed off before this start: no bridge
    await until(() => !handedOff(f).includes('app-deleted'), 'the deleted app session pruned');
    expect(handedOff(f)).toEqual(['app-kept']);
  });
});

// ---- P5 Decision Log 190, residue (b): a record the join can't place, placed by its spawn's opId -----------------------

/**
 * A `Members` on a machine the test states, its mark in memory: `engine.sessions` answers the engine host's live rows when
 * `gate` opens (at once without one), so a `/clear` can land while it is in flight; `session.list` the spine's records.
 */
function membersOf(machine: { live(): Array<{ appSessionId: string; engineSessionId: string }>; records(): Array<Record<string, unknown>>; gate?: Promise<void>; listGate?: Promise<void> }): { members: Members; reads: string[]; reports: SessionReport[]; changes: SessionTarget[] } {
  const reads: string[] = [];
  const reports: SessionReport[] = [];
  const changes: SessionTarget[] = [];
  const members = new Members({
    dispatch: async (_owner, name) => {
      reads.push(name);
      if (name === 'engine.sessions') {
        await machine.gate;
        return { t: 'res', id: '0', ok: true, value: machine.live() };
      }
      if (name === 'session.list') {
        await machine.listGate;
        return { t: 'res', id: '0', ok: true, value: { sessions: machine.records(), revision: 1 } };
      }
      return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    },
    listings: { report: async (report) => void reports.push(report), gone: async () => {} },
    listed: () => [],
    forget: () => {},
    log: () => {},
    now: Date.now,
  });
  members.onChange((target) => changes.push(target));
  return { members, reads, reports, changes };
}
const laneB = (session: string, appSessionId: string): SessionTarget => ({ lane: 'B', session, appSessionId });
// Ticket 851 (the prestart panel, scalpel-4#6): a first lane B member no live row names is held while the engine host is
// asked whether it holds it hidden (an older host's refusal holds none); the join then reads the live rows again
const FIRST_SIGHT = ['engine.sessions', 'engine.prestarts'];

describe('a record the join can’t place under its app session, placed by its spawn’s opId (P5 Decision Log 190, residue (b))', () => {
  it('after a `/clear` before the first record arrived: placed, the mark passed, the bridge closed on the new engine session', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    const s = spawned(f, 'app-c', org.B, { recorded: 'eng-1', live: 'eng-1' }, 'op-c');
    const sm = await sminos(f);
    const b = await openRemote(f, org.b1, org.B);
    // the conversation goes on as eng-2 before sminos's first record, of eng-1, reaches the endpoint
    s.engineSessionId = 'eng-2';
    f.spine.set('app-c', 'eng-2', { launchedBy: launchedBy(org.B, 'op-c') });
    expect(await statusOf(b, 'app-c')).toBe('ok'); // the bridge: no record seen yet
    // the first record names other owners (O8 moving them in the session's first seconds)
    sm.send({ t: 'member', ...laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [spawnProof('op-c')] }) });
    await until(() => handedOff(f).includes('app-c'), 'the hand-off on disk');
    expect(f.endpoint.rl10.members.appSessionId('eng-1')).toBe('app-c');
    expect(marksOf(f).engineSessionIds).toEqual([]);
    expect(await statusOf(b, 'app-c')).toBe('grade');
  });

  it('after a `/clear` while the join’s `engine.sessions` was in flight', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let live = 'eng-1';
    const { members } = membersOf({
      live: () => [{ appSessionId: 'app-f', engineSessionId: live }],
      records: () => [{ appId: 'app-f', engineSessionId: live, launchedBy: launchedBy(org.B, 'op-f') }],
      gate,
    });
    const joined = members.member(laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [spawnProof('op-f')] }));
    live = 'eng-2'; // the `/clear`, which the engine host's answer follows
    open();
    await joined;
    expect(members.appSessionId('eng-1')).toBe('app-f');
    expect(members.handedOff(laneB('eng-2', 'app-f'))).toBe(true);
  });

  it('fails closed on an opId two app sessions share (reused after KEPT_S): placed under neither, both handed off', async () => {
    const { members } = membersOf({
      live: () => [{ appSessionId: 'app-new', engineSessionId: 'eng-n2' }],
      records: () => [
        { appId: 'app-old', engineSessionId: 'eng-old', launchedBy: launchedBy(org.A, 'op-reused') },
        { appId: 'app-new', engineSessionId: 'eng-n2', launchedBy: launchedBy(org.B, 'op-reused') },
      ],
    });
    await members.member(laneBMember('eng-n1', [org.C], { access: 'private', ownersProof: [spawnProof('op-reused')] }));
    expect(members.appSessionId('eng-n1')).toBeNull();
    expect(members.handedOff(laneB('eng-n2', 'app-new'))).toBe(true);
    expect(members.handedOff(laneB('eng-old', 'app-old'))).toBe(true);
  });

  // the review's finding: the ambiguous hand-off places nothing, so it must tell each candidate's held subscriptions itself
  it('ends a subscription its spawner holds by the bridge on a candidate of a shared opId', async () => {
    const f = await startEndpoint(org, started, withSminosRecords());
    spawned(f, 'app-old', org.A, { recorded: 'eng-old', live: 'eng-old' }, 'op-reused');
    const s = spawned(f, 'app-new', org.B, { recorded: 'eng-n1', live: 'eng-n1' }, 'op-reused');
    const sm = await sminos(f);
    s.engineSessionId = 'eng-n2';
    f.spine.set('app-new', 'eng-n2', { launchedBy: launchedBy(org.B, 'op-reused') });
    const b = await openRemote(f, org.b1, org.B);
    expect(await subscribe(b, 'sb', { lane: 'B', id: 'app-new' })).toMatchObject({ t: 'subbed' });
    const from = b.inbox.length;
    sm.send({ t: 'member', ...laneBMember('eng-n1', [org.C], { access: 'private', ownersProof: [spawnProof('op-reused')] }) });
    expect(await waitFor(b, (m) => m.sub === 'sb' && m.t === 'ended', 'the held subscription’s end', from)).toMatchObject({ reason: 'removed' });
    expect(handedOff(f).sort()).toEqual(['app-new', 'app-old']);
  });

  it('tells the app session’s listeners of a hand-off it passed for a member gone during the lookup', async () => {
    let open!: () => void;
    const listGate = new Promise<void>((resolve) => (open = resolve));
    const { members, reads, changes } = membersOf({ live: () => [], records: () => [{ appId: 'app-g', engineSessionId: 'eng-2', launchedBy: launchedBy(org.B, 'op-g') }], listGate });
    const joined = members.member(laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [spawnProof('op-g')] }));
    await until(() => reads.includes('session.list'), 'the lookup');
    await members.gone('eng-1');
    open();
    await joined;
    expect(members.appSessionId('eng-1')).toBeNull();
    expect(members.handedOff(laneB('eng-2', 'app-g'))).toBe(true);
    expect(changes).toContainEqual(laneB('eng-1', 'app-g'));
  });

  // docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md, M2's review round 2: a first record refused because its
  // project is a sminos declared channel's id is placed as the join places one, never held, with no decision between
  // it and a `/clear` to pass the engine session's mark on
  const CHANNEL = '5c2a9e10-7b3d-8f41-9a6c-2d4e6f8a0b1c';
  it('hands off the app session of a refused channel record, so the engine session after a later `/clear` is no bridge', async () => {
    const { members, reports } = membersOf({ live: () => [{ appSessionId: 'app-a', engineSessionId: 'eng-1' }], records: () => [] });
    await members.member(laneBMember('eng-1', [org.B], { project: CHANNEL }));
    expect(members.get('eng-1')).toBeNull();
    expect(members.appSessionId('eng-1')).toBeNull();
    expect(reports).toEqual([]);
    expect(members.handedOff(laneB('eng-2', 'app-a'))).toBe(true); // the `/clear`'s engine session, never decided on
  });

  it('hands off, by its spawn, the app session of a refused channel record that arrives after a `/clear`', async () => {
    const { members, reports } = membersOf({
      live: () => [{ appSessionId: 'app-b', engineSessionId: 'eng-2' }],
      records: () => [{ appId: 'app-b', engineSessionId: 'eng-2', launchedBy: launchedBy(org.B, 'op-b') }],
    });
    await members.member(laneBMember('eng-1', [org.B], { project: CHANNEL, ownersProof: [spawnProof('op-b')] }));
    expect(members.get('eng-1')).toBeNull();
    expect(members.appSessionId('eng-1')).toBeNull();
    expect(reports).toEqual([]);
    expect(members.handedOff(laneB('eng-2', 'app-b'))).toBe(true);
  });

  // the review's finding: a predecessor's record placed by its spawn after its successor's never replaces the listing
  it('never lets a superseded record placed by its spawn replace the listing its successor reported', async () => {
    let live = 'eng-2';
    const { members, reports } = membersOf({ live: () => [{ appSessionId: 'app-s', engineSessionId: live }], records: () => [{ appId: 'app-s', engineSessionId: live, launchedBy: launchedBy(org.B, 'op-s') }] });
    await members.member(laneBMember('eng-2', [org.C], { access: 'private', ownersProof: [spawnProof('op-s')] }));
    expect(members.appSessionId('eng-2')).toBe('app-s');
    await members.member(laneBMember('eng-1', [org.B], { access: 'org-view', ownersProof: [spawnProof('op-s')] }));
    expect(members.appSessionId('eng-1')).toBe('app-s');
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.C], access: 'private' });
    // and once the successor is gone, the predecessor is what the app session has
    live = 'eng-1';
    await members.gone('eng-2');
    await members.member(laneBMember('eng-1', [org.B], { access: 'listed', ownersProof: [spawnProof('op-s')] }));
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.B], access: 'listed' });
  });

  // the review's round 2: the record joined by its spawn may be the successor (the host away at the `/clear`, the index
  // lagging it), so the listing a departing predecessor leaves is reported again from the record that stays
  it('reports the listing from the record that stays once the predecessor it deferred to leaves', async () => {
    let live: Array<{ appSessionId: string; engineSessionId: string }> = [{ appSessionId: 'app-s', engineSessionId: 'eng-old' }];
    const { members, reports } = membersOf({ live: () => live, records: () => [{ appId: 'app-s', engineSessionId: 'eng-old', launchedBy: launchedBy(org.B, 'op-s') }] });
    await members.member(laneBMember('eng-old', [org.B], { access: 'listed', ownersProof: [spawnProof('op-s')] }));
    live = []; // the engine host away at the `/clear`
    await members.member(laneBMember('eng-new', [org.C], { access: 'private', ownersProof: [spawnProof('op-s')] }));
    expect(members.appSessionId('eng-new')).toBe('app-s');
    expect(reports.at(-1)).toMatchObject({ owners: [org.B], access: 'listed' });
    await members.gone('eng-old');
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.C], access: 'private' });
  });

  // the review's round 3: a record joined by its spawn that the live rows name later is theirs from then on
  it('lets no delayed predecessor replace the listing of a spawn-joined record the recovered host has since named', async () => {
    let live: Array<{ appSessionId: string; engineSessionId: string }> = [];
    const { members, reports } = membersOf({ live: () => live, records: () => [{ appId: 'app-s', engineSessionId: 'eng-new', launchedBy: launchedBy(org.B, 'op-s') }] });
    await members.member(laneBMember('eng-new', [org.C], { access: 'private', ownersProof: [spawnProof('op-s')] })); // the host away
    live = [{ appSessionId: 'app-s', engineSessionId: 'eng-new' }]; // and back
    await members.member(laneBMember('eng-old', [org.B], { access: 'listed', ownersProof: [spawnProof('op-s')] }));
    expect(members.appSessionId('eng-old')).toBe('app-s');
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.C], access: 'private' });
  });

  // the review's round 4: with both records joined by their spawn (the host away), the spine names the current one, so
  // whichever lookup finishes last, the predecessor never replaces its successor's listing
  it('lists the record the spine names current when both were joined by their spawn, whichever lookup ends last', async () => {
    const { members, reports } = membersOf({ live: () => [], records: () => [{ appId: 'app-s', engineSessionId: 'eng-new', launchedBy: launchedBy(org.B, 'op-s') }] });
    await members.member(laneBMember('eng-new', [org.C], { access: 'private', ownersProof: [spawnProof('op-s')] }));
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.C], access: 'private' });
    await members.member(laneBMember('eng-old', [org.B], { access: 'listed', ownersProof: [spawnProof('op-s')] }));
    expect(members.appSessionId('eng-old')).toBe('app-s');
    expect(reports.at(-1)).toMatchObject({ session: 'app-s', owners: [org.C], access: 'private' });
  });

  // the record executors' refinement: sminos appends a `record.owners` act to `ownersProof`, so the spawn's act is found
  // by its action, never taken from index 0
  it('places by the proof that is the spawn’s act, never by another act whose opId a `launchedBy` happens to name', async () => {
    const machine = { live: () => [], records: () => [{ appId: 'app-o', engineSessionId: 'eng-2', launchedBy: launchedBy(org.B, 'op-o') }] };
    const ownersAct = { device: 'b1', opId: 'op-o', action: 'record.owners' };
    const alone = membersOf(machine);
    await alone.members.member(laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [ownersAct] }));
    expect(alone.members.appSessionId('eng-1')).toBeNull();
    expect(alone.members.handedOff(laneB('eng-2', 'app-o'))).toBe(false);
    expect(alone.reads).toEqual([...FIRST_SIGHT, 'engine.sessions']);
    const behind = membersOf(machine);
    await behind.members.member(laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [{ ...ownersAct, opId: 'op-other' }, spawnProof('op-o')] }));
    expect(behind.members.appSessionId('eng-1')).toBe('app-o');
  });

  it('leaves a record unplaced, as before, without a proof or without a spine record whose `launchedBy` it names', async () => {
    const machine = {
      live: () => [{ appSessionId: 'app-u', engineSessionId: 'eng-2' }],
      records: () => [
        { appId: 'app-u', engineSessionId: 'eng-2', launchedBy: launchedBy(org.B, 'op-u') },
        { appId: 'app-plain', engineSessionId: 'eng-p' },
      ],
    };
    // no proof: the spine is not read
    const bare = membersOf(machine);
    await bare.members.member(laneBMember('eng-1', [org.C], { access: 'private' }));
    expect(bare.members.appSessionId('eng-1')).toBeNull();
    expect(bare.members.handedOff(laneB('eng-2', 'app-u'))).toBe(false);
    expect(bare.reads).toEqual([...FIRST_SIGHT, 'engine.sessions']);
    // a proof whose opId no spine record's `launchedBy` names (and a proof that names none)
    for (const proof of [spawnProof('op-elsewhere'), { device: 'b1' }]) {
      const { members, reads } = membersOf(machine);
      await members.member(laneBMember('eng-1', [org.C], { access: 'private', ownersProof: [proof] }));
      expect(members.appSessionId('eng-1')).toBeNull();
      expect(members.handedOff(laneB('eng-2', 'app-u'))).toBe(false);
      expect(members.handedOff(laneB('eng-1', ''))).toBe(true); // its own engine session's mark, as before
      expect(reads).toEqual('opId' in proof ? [...FIRST_SIGHT, 'engine.sessions', 'session.list'] : [...FIRST_SIGHT, 'engine.sessions']);
    }
  });
});

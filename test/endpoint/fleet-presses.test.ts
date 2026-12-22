// The owner's channel acts, pressed while the machine is off (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M3; acceptance 6 and 7 on H2's double of the hub): the store's engine as the endpoint builds it, given the `session` and
// `channel` kinds over one reader, its press check over StoreSigner's org with the real authorizer's ranks and the
// channel's own standing, the endpoint's records and mawsd's source stood in by fleet-support.ts, whose door is the
// scripted door of set 3. "Off" is no daemon; "killed" is a daemon stopped while the door's run is between applying a
// line and printing its verdict, the run's output lost with it. What became of a press is read from the double.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { NO_CERTIFICATES, type PressFate, type Right } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { SIGNER_NOW } from '../../apps/org-protocol/test-support/store-signer.ts';
import { Authorizer, type AuthorizeContext } from '../../src/endpoint/authorize';
import { keptIn } from '../../src/endpoint/fleet/kept';
import { fleetKinds } from '../../src/endpoint/fleet/kinds';
import { FleetReader } from '../../src/endpoint/fleet/reader';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import type { SessionTarget } from '../../src/endpoint/sources';
import { cid, FakeRecords, FakeSource, gate, member, row, sid, tid } from './fleet-support';
import { answered, nextKey, SIGNER_OTHER, SIGNER_OWNER, storeSigner } from './store-press-rig';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const ACTS = ['add', 'remove', 'pin', 'unpin', 'retire', 'create'];
const TIMING = { settleMs: 20, churnMs: 60_000, arrivalMs: 80, linkWaitMs: 150 };
/** A session that came into a refilled seat, under another owner: nothing of it may reach the member who pressed. */
const OCCUPANT = { session: '9a9a9a9a-1111-4222-8333-444455556666', alias: 'new-occupant' };

/** A machine with session 1 (thread 1) its owner's, by `@machine`; the hub's double; no daemon until `start`. */
async function world() {
  const s = await storeSigner();
  const root = scratch(cleanups as Array<() => void>, 'maws-fleet-press-');
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const hub = new StoreHub();
  const records = new FakeRecords();
  const source = new FakeSource();
  source.door = { is: 'set', set: 3, acts: ACTS, token: 'sminos-set-3' };
  records.members.set(sid(1), member(1));
  source.rows = [row(1)];
  const began = Date.now();
  const now = () => Date.parse(SIGNER_NOW) + 1_000 + (Date.now() - began);
  const rights: Record<string, Right[]> = { [SIGNER_OWNER]: ['spawn', 'shell', 'machine-admin'] };
  // the authorizer reads the endpoint's records as `rl10.members` gives them, by lane
  const held = { record: (target: SessionTarget) => (records.recordOf(target.session)?.lane === target.lane ? records.recordOf(target.session) : null), onChange: () => () => {} };
  const dispatch: AuthorizeContext['dispatch'] = async (): Promise<HostResponse> => ({ t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'no index' } });
  const authorizer = new Authorizer({
    ref: () => s.machine,
    org: () => ({ head: s.state, certificates: NO_CERTIFICATES, tooOld: false }),
    rights: async (m) => rights[m] ?? [],
    policy: () => ({ read_only: false, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records: held,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
  });
  const ranks = (m: string) => authorizer.ranks(m, now());
  const head = { state: s.state, sigs: [] }; // one object: a head adopted anew is a moved judgment
  const logs: string[] = [];

  /** One daemon: a reader over the records and the source, the two kinds over it, the engine and its press check. */
  const start = () => {
    let d: ReturnType<typeof daemon> | null = null;
    const reader = new FleetReader({ source, records, machineOwners: () => ({ owners: Promise.resolve([SIGNER_OWNER]), stands: () => true }), kept: keptIn(() => d?.state.current ?? null), now, log: (line) => void logs.push(line), timing: TIMING });
    reader.start();
    const kinds = fleetKinds(reader);
    const check = (link: PressCheckContext['link']): PressCheckContext => ({
      ref: () => s.machine,
      org: () => ({ head, certificates: NO_CERTIFICATES, tooOld: false }),
      link,
      readOnly: () => false,
      ranks,
      sheet: { ranks, dispatch, bindings: { ready: () => false, of: () => null, record: () => null }, records: held },
      channel: { ranks, threads: reader, lane: (session) => records.recordOf(session)?.lane ?? null },
      kind: (name) => kinds.find((k) => k.name === name) ?? null,
      now,
      log: (line) => void logs.push(line),
    });
    d = daemon(stateDir, hub, kinds, { check, now });
    const stop = async () => {
      reader.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    // sminos linked (its restatement done), and the hub's link welcomed
    records.link();
    d.connect();
    return { d, reader, stop };
  };

  /** A line of `act` on thread 1, shown session 1 (`fields` laid over it), under a new key. */
  const line = (act: string, fields: Record<string, unknown> = {}): Record<string, unknown> => {
    const base = { v: 1, key: randomUUID(), act };
    if (act === 'pin' || act === 'unpin') return { ...base, channel: cid(1), machine: 'mac-b', ...fields };
    if (act === 'retire') return { ...base, thread: tid(1), session: sid(1), ...fields };
    if (act === 'create') return { ...base, name: 'launch', thread: tid(1), session: sid(1), ...fields };
    return { ...base, channel: cid(1), thread: tid(1), session: sid(1), ...fields };
  };
  let recorded = Date.parse(SIGNER_NOW);
  /** A press of kind `channel` carrying `l`, by the owner's Mac (or the other member's), recorded at the hub. */
  const press = async (l: Record<string, unknown>, by: 'owner' | 'other' = 'owner') => {
    const fields = { key: nextKey('press-key'), kind: 'channel', record: null, bound: null, bytes: [], lines: [l as { key: string }] };
    const signed = by === 'owner' ? await s.native(fields) : await s.native({ ...fields, member: SIGNER_OTHER, device: 'dev-other-mac' }, s.keys.otherChannel);
    hub.record({ press: signed, recorded: new Date((recorded += 1)).toISOString() });
    return signed.key;
  };
  const fate = (key: string): PressFate | undefined => hub.fates().find((f) => f.key === key);
  return { hub, records, source, logs, start, line, press, fate };
}

const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);
const refusal = (fate: PressFate | undefined) => (fate !== undefined && 'refusal' in fate ? { refusal: fate.refusal, ...(fate.detail === undefined ? {} : { detail: fate.detail }) } : fate);

describe('acceptance 6: each act, pressed while the machine is off, is applied once when it returns', () => {
  it.each(ACTS)('%s: the press waits, and is answered with the door’s verdict word for word, applied once', async (act) => {
    const w = await world();
    const l = w.line(act);
    const key = await w.press(l);
    await sleep(50);
    expect(w.fate(key)).toEqual({ key, state: 'waiting' });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.source.ledger.get(l.key as string)!.verdict);
    expect(receipt(w.fate(key))).toMatchObject({ key: l.key, act, verdict: 'applied' });
    expect(w.source.applied).toEqual([l.key]);
    expect(w.source.written).toEqual([JSON.stringify(l)]);
  });

  it('an add whose daemon was killed after the door applied it is answered the same when handed again, applied once', async () => {
    const w = await world();
    const l = w.line('add');
    const key = await w.press(l);
    const applied = gate();
    const killed = gate();
    w.source.afterApply = async () => {
      applied.open();
      await killed.promise;
      return true; // the run dies with the daemon: its verdict never reaches it
    };
    const first = w.start();
    await applied.promise;
    await first.stop();
    killed.open();
    await sleep(50);
    expect(answered(w.fate(key))).toBe(false);
    w.source.afterApply = null;
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual(w.source.ledger.get(l.key as string)!.verdict);
    expect(w.source.applied).toEqual([l.key]);
    expect(w.source.written).toEqual([JSON.stringify(l), JSON.stringify(l)]);
  });

  it('a retire killed the same way, its thread no longer listed: applied once, and answered not-theirs (a Limit)', async () => {
    const w = await world();
    const l = w.line('retire');
    const key = await w.press(l);
    const applied = gate();
    const killed = gate();
    w.source.afterApply = async () => {
      applied.open();
      await killed.promise;
      return true;
    };
    const first = w.start();
    await applied.promise;
    await first.stop();
    killed.open();
    w.source.afterApply = null;
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect(w.source.applied).toEqual([l.key]);
    expect(w.source.written).toHaveLength(1); // judged before the door: it was not asked again
  });

  it('a retire the door refuses is answered refused, with the door’s words unchanged', async () => {
    const w = await world();
    w.source.refuseRetire = 'refused: w#5e550000 runs a process: stop it first';
    const l = w.line('retire');
    const key = await w.press(l);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ v: 1, key: l.key, act: 'retire', verdict: 'refused', words: 'refused: w#5e550000 runs a process: stop it first' });
    expect(w.source.applied).toEqual([]);
  });

  it('an add whose seat is refilled under another owner between the daemon’s check and the door’s is refused by the door, naming nothing of the new occupant', async () => {
    const w = await world();
    const l = w.line('add', { key: 'c4a70000-0000-4000-8000-0000000000a1' }); // fixed: a random key can hold a part of the occupant's id by chance
    const key = await w.press(l);
    w.source.beforeResolve = async () => {
      w.source.rows = [row(1, { session: OCCUPANT.session, alias: OCCUPANT.alias, owners: [SIGNER_OTHER] })];
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ key: l.key, act: 'add', verdict: 'refused' });
    const seen = JSON.stringify(w.fate(key));
    for (const part of [OCCUPANT.alias, ...OCCUPANT.session.split('-')]) expect(seen).not.toContain(part);
    expect(w.source.applied).toEqual([]);
  });
});

describe('acceptance 7: no standing, nothing written', () => {
  it('a member who owns neither the session nor the machine presses an add: not-theirs, the door never run', async () => {
    const w = await world();
    const key = await w.press(w.line('add'), 'other');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect(w.source.written).toEqual([]);
  });

  it('a retire pressed while the daemon is down, its session restated under another owner before it starts: not-theirs, the door never run', async () => {
    const w = await world();
    const key = await w.press(w.line('retire'));
    w.records.members.set(sid(1), member(1, { owners: [SIGNER_OTHER] }));
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect(w.source.written).toEqual([]);
  });

  it('a session’s owner who does not own the machine presses a create: not-theirs, the door never run', async () => {
    const w = await world();
    w.records.members.set(sid(1), member(1, { owners: [SIGNER_OTHER] }));
    const key = await w.press(w.line('create'), 'other');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect(w.source.written).toEqual([]);
  });

  it('an add judged while sminos’s link is down, its owner changed and not yet restated: the press waits, and is not-theirs after the restatement', async () => {
    const w = await world();
    const { d } = w.start();
    await d.idle();
    // sminos's link ends; sminos has moved the session to another owner, but the endpoint still holds the owner the link
    // left behind, under whom a judgment from these records would hold
    w.records.tell('ended');
    expect(w.records.recordOf(sid(1))?.owners).toEqual(['@machine']);
    const key = await w.press(w.line('add'));
    d.drop(); // the hub's link made again, whose sweep hands the press
    d.connect();
    await until(() => d.lines.includes(`endpoint: the store's press ${key} waits (channel-unavailable)`), 'the press judged while the link is down');
    expect(w.fate(key)?.state).toBe('handed');
    expect([w.source.written, w.source.refusedRuns]).toEqual([[], 0]);
    // the restatement: the new owner delivered, then done
    w.records.tell('opened');
    w.records.put(member(1, { owners: [SIGNER_OTHER] }));
    w.records.tell('done');
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect([w.source.written, w.source.refusedRuns]).toEqual([[], 0]);
  });

  it('a retire naming a session MAWS runs: not-theirs, the door never run', async () => {
    const w = await world();
    w.records.members.set(sid(3), member(3, { lane: 'B' }));
    w.records.apps.set(sid(3), 'a99a0000-0000-4000-8000-000000000003');
    w.source.rows = [row(1), row(3, { released: true })];
    const key = await w.press(w.line('retire', { thread: tid(3), session: sid(3) }));
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'channel' });
    expect(w.source.written).toEqual([]);
  });
});

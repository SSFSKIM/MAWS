// The `channel` kind's presses (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, F9, F10 and M3): its
// `admit` (the switch, the press's shape by the pinned set's guards, the door's set, the target) and its door (one line
// written as the press carries it, and each exit of the run made what Interfaces says), over the reader and the
// stand-ins of fleet-support.ts. Who may press is press-check.test.ts' and fleet-presses.test.ts'; nothing here judges.
import type { Press } from 'org-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FleetActRun } from '@shared/fleet/source';
import { fleetKinds } from '../../src/endpoint/fleet/kinds';
import { FleetReader } from '../../src/endpoint/fleet/reader';
import type { KindAdmit, StoreKind } from '../../src/endpoint/store/kind';
import { cid, FakeRecords, FakeSource, row, sid, tid } from './fleet-support';

const ACTS = ['add', 'remove', 'pin', 'unpin', 'retire', 'create'];
const KEY = 'c4a70000-0000-4000-8000-000000000001';
const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function world(set: number | 'none' | 'unknown' = 3) {
  const records = new FakeRecords();
  const source = new FakeSource();
  source.door = set === 'none' ? { is: 'none', token: 'no-door' } : set === 'unknown' ? { is: 'unknown' } : { is: 'set', set, acts: ACTS, token: `sminos-${set}` };
  source.rows = [row(1)];
  const logs: string[] = [];
  const reader = new FleetReader({ source, records, machineOwners: () => ({ owners: Promise.resolve([]), stands: () => true }), kept: { read: () => null, write: () => {} }, now: Date.now, log: (line) => void logs.push(line) });
  stops.push(() => reader.stop());
  const [session, channel] = fleetKinds(reader) as [StoreKind, StoreKind];
  return { source, reader, logs, session, channel };
}

/** A line of each act, on session 1's thread, shown session 1. */
const line = (act: string, fields: Record<string, unknown> = {}): Record<string, unknown> => {
  const base = { v: 1, key: KEY, act };
  if (act === 'pin' || act === 'unpin') return { ...base, channel: cid(1), machine: 'mac-b', ...fields };
  if (act === 'retire') return { ...base, thread: tid(1), session: sid(1), ...fields };
  if (act === 'create') return { ...base, name: 'launch', thread: tid(1), session: sid(1), ...fields };
  return { ...base, channel: cid(1), thread: tid(1), session: sid(1), ...fields };
};
/** A press of kind `channel` carrying `lines` (one line unless given), with `fields` laid over it; the check's fields are not read here. */
const press = (lines: Array<Record<string, unknown>>, fields: Partial<Press> = {}): Press => ({ key: 'press-0001', kind: 'channel', record: null, bound: null, lines, bytes: [], ...fields }) as unknown as Press;
const admitted = (answer: KindAdmit) => (answer.ok ? { ok: true, target: answer.target } : answer);

describe('admit', () => {
  it('refuses a press out of its shape: two lines, a file, a record, a bound, a line the set does not take', async () => {
    const { channel } = world();
    const cases: Array<[string, Press]> = [
      ['two lines', press([line('add'), line('remove', { key: 'c4a70000-0000-4000-8000-000000000002' })])],
      ['a file', press([line('add')], { bytes: ['0'.repeat(64)] })],
      ['a record', press([line('add')], { record: cid(1) })],
      ['a bound', press([line('add')], { bound: { session: sid(1) } })],
      ['an add with no session (set 1’s line)', press([line('add', { session: undefined })])],
      ['a retire with no session', press([line('retire', { session: undefined })])],
      ['an act the door has not', press([line('lead')])],
      ['a field its act does not list', press([line('pin', { thread: tid(1) })])],
    ];
    for (const [name, p] of cases) expect(await channel.admit(JSON.parse(JSON.stringify(p)) as Press), name).toEqual({ ok: false, refusal: 'malformed' });
  });

  it('aims an act on a thread at the thread and the session its line names, a create at the machine too, a pin at the machine', async () => {
    const { channel } = world();
    for (const act of ['add', 'remove', 'retire']) expect(admitted(await channel.admit(press([line(act)]))), act).toEqual({ ok: true, target: { of: 'channel', thread: tid(1), session: sid(1) } });
    expect(admitted(await channel.admit(press([line('create')])))).toEqual({ ok: true, target: { of: 'channel', thread: tid(1), session: sid(1), machine: true } });
    for (const act of ['pin', 'unpin']) expect(admitted(await channel.admit(press([line(act)]))), act).toEqual({ ok: true, target: { of: 'machine' } });
  });

  it('takes an act on a thread only from a door of set 3 or above, and a pin from any door that lists it', async () => {
    for (const set of [1, 2] as const) {
      const { channel } = world(set);
      for (const act of ['add', 'remove', 'retire', 'create']) expect(await channel.admit(press([line(act)])), `${act} at set ${set}`).toEqual({ ok: false, refusal: 'old-door', detail: 'set-3' });
      expect(admitted(await channel.admit(press([line('pin')]))), `pin at set ${set}`).toEqual({ ok: true, target: { of: 'machine' } });
    }
    const { channel, source } = world(4);
    expect(admitted(await channel.admit(press([line('add')])))).toMatchObject({ ok: true });
    source.door = { is: 'set', set: 4, acts: ['add', 'remove', 'pin', 'retire'], token: 'sminos-4' };
    expect(await channel.admit(press([line('create')]))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-3' });
    expect(await channel.admit(press([line('unpin')]))).toEqual({ ok: false, refusal: 'old-door', detail: 'set-3' });
  });

  it('is old-door with no door, and waits on a door it cannot read', async () => {
    expect(await world('none').channel.admit(press([line('pin')]))).toEqual({ ok: false, refusal: 'old-door', detail: 'no-door' });
    const unknown = await world('unknown').channel.admit(press([line('add')]));
    expect(unknown.ok === false && 'wait' in unknown).toBe(true);
  });

  it('stands while the door it read is the one it last saw', async () => {
    const { channel, source } = world();
    const first = await channel.admit(press([line('add')]));
    if (!first.ok) throw new Error('not admitted');
    expect(first.stands()).toBe(true);
    await channel.admit(press([line('pin')])); // the same door, read again
    expect(first.stands()).toBe(true);
    source.door = { is: 'set', set: 3, acts: ACTS, token: 'sminos-upgraded' };
    const second = await channel.admit(press([line('pin')]));
    expect(first.stands()).toBe(false);
    if (!second.ok) throw new Error('not admitted');
    source.door = { is: 'unknown' };
    await channel.admit(press([line('pin')]));
    expect(second.stands()).toBe(false);
  });

  it('is switched off where the kinds are off, and a press of kind `session` is malformed', async () => {
    const [offSession, offChannel] = fleetKinds(null) as [StoreKind, StoreKind];
    expect(await offChannel.admit(press([line('add')]))).toEqual({ ok: false, refusal: 'switched-off' });
    expect(await offSession.admit(press([line('add')], { kind: 'session' }))).toEqual({ ok: false, refusal: 'switched-off' });
    expect(await world().session.admit(press([line('add')], { kind: 'session' }))).toEqual({ ok: false, refusal: 'malformed' });
  });
});

describe('the door', () => {
  const ctx = { recorded: new Date().toISOString(), files: new Map(), holds: () => true };
  /** The press admitted, as the road admits it first, then handed to the door. */
  const run = async (w: ReturnType<typeof world>, p: Press, answer?: FleetActRun) => {
    if (answer !== undefined) w.source.run = answer;
    expect((await w.channel.admit(p)).ok).toBe(true);
    return w.channel.door(p, ctx);
  };
  const printed = (stdout: string): FleetActRun => ({ started: true, timedOut: false, code: 0, stdout });

  it('writes the press’s one line as it is serialised, `v` reading 1, and answers the verdict printed as the receipt', async () => {
    const w = world();
    // `v` written 1.0 cannot be told from 1 in a press, which arrives parsed: what is written reads 1
    const parsed = JSON.parse(JSON.stringify(line('add')).replace('"v":1', '"v":1.0')) as Record<string, unknown>;
    const p = press([parsed]);
    const answer = await run(w, p);
    expect(w.source.written).toEqual([JSON.stringify(p.lines[0])]);
    expect(w.source.written[0]).toMatch(/^\{"v":1,/);
    expect(answer).toEqual({ is: 'receipt', receipt: w.source.ledger.get(KEY)!.verdict });
    expect(w.source.applied).toEqual([KEY]);
  });

  it('runs nothing where the engine’s judgment of the press no longer holds at the launch (MAWS #1074)', async () => {
    const w = world();
    const p = press([line('add')]);
    expect((await w.channel.admit(p)).ok).toBe(true);
    expect(await w.channel.door(p, { ...ctx, holds: () => false })).toEqual({ is: 'wait', why: 'not-started' });
    expect([w.source.written, w.source.applied]).toEqual([[], []]);
  });

  it('runs nothing at a door other than the one its admission proved: sminos rolled back to set 2 between the two', async () => {
    const w = world();
    const p = press([line('add')]);
    const admission = await w.channel.admit(p);
    expect(admission.ok).toBe(true);
    // the installation changes after the judgment: the door there now would take the line unbound
    w.source.door = { is: 'set', set: 2, acts: ACTS, token: 'sminos-rolled-back' };
    expect(await w.channel.door(p, ctx)).toEqual({ is: 'wait', why: 'not-started' });
    expect(w.source.refusedRuns).toBe(1);
    expect([w.source.written, w.source.applied]).toEqual([[], []]);
    // judged again, it is admitted against the door there now, which is too old for it
    expect(await w.channel.admit(p)).toEqual({ ok: false, refusal: 'old-door', detail: 'set-3' });
    if (admission.ok) expect(admission.stands()).toBe(false);
  });

  it('makes each exit of the run what Interfaces says, never a receipt the door did not print', async () => {
    const w = world();
    const p = press([line('add')]);
    const verdict = { v: 1, key: KEY, act: 'add', verdict: 'applied', channel: cid(1), request: 'e'.repeat(32), words: 'in the channel' };
    const cases: Array<[string, FleetActRun, unknown]> = [
      ['exit 0, one verdict under the line’s key', printed(`${JSON.stringify(verdict)}\n`), { is: 'receipt', receipt: verdict }],
      ['exit 0, under another key', printed(`${JSON.stringify({ ...verdict, key: 'c4a70000-0000-4000-8000-000000000009' })}\n`), { is: 'wait', why: 'no-verdict' }],
      ['exit 0, out of the set’s shape', printed(`${JSON.stringify({ ...verdict, request: undefined })}\n`), { is: 'wait', why: 'no-verdict' }],
      ['exit 0, two lines', printed(`${JSON.stringify(verdict)}\n${JSON.stringify(verdict)}\n`), { is: 'wait', why: 'no-verdict' }],
      ['exit 0, nothing', printed(''), { is: 'wait', why: 'no-verdict' }],
      ['exit 0, not JSON', printed('applied\n'), { is: 'wait', why: 'no-verdict' }],
      ['exit 2', { started: true, timedOut: false, code: 2, stdout: '' }, { is: 'refusal', refusal: 'malformed' }],
      ['exit 75', { started: true, timedOut: false, code: 75, stdout: '' }, { is: 'wait', why: 'exit-75' }],
      ['exit 1', { started: true, timedOut: false, code: 1, stdout: '' }, { is: 'wait', why: 'exit-1' }],
      ['exit 3', { started: true, timedOut: false, code: 3, stdout: '' }, { is: 'wait', why: 'exit-3' }],
      ['a run killed', { started: true, timedOut: false, code: null, stdout: '' }, { is: 'wait', why: 'exit-none' }],
      ['a timeout', { started: true, timedOut: true, code: null, stdout: '' }, { is: 'wait', why: 'timed-out' }],
      ['a run that did not start', { started: false }, { is: 'wait', why: 'not-started' }],
    ];
    for (const [name, answer, expected] of cases) expect(await run(w, p, answer), name).toEqual(expected);
  });

  it('logs a run that kept a session’s variable and output it cannot read, once a press, with nothing of a line or a word', async () => {
    const w = world();
    const p = press([line('add')]);
    for (let i = 0; i < 2; i++) await run(w, p, { started: true, timedOut: false, code: 3, stdout: '' });
    await run(w, p, printed('{"words":"a secret word"}\n'));
    await run(w, p, printed('{"words":"a secret word"}\n'));
    expect(w.logs).toEqual([`endpoint: the store's channel door refused to run for press press-0001 (exit 3: the run kept a session's variable); it waits`, `endpoint: the store's channel door printed no verdict of press press-0001's line (exit 0); it waits`]);
    expect(w.logs.join('\n')).not.toMatch(/secret|7d000000|5e550000/);
  });

  it('tells the reader of an act applied or a request written, and of nothing refused', async () => {
    const w = world();
    const acted = vi.spyOn(w.reader, 'acted');
    const base = { v: 1, key: KEY, words: 'w' };
    await run(w, press([line('add')]), printed(`${JSON.stringify({ ...base, act: 'add', verdict: 'pending', channel: cid(2), request: 'e'.repeat(32) })}\n`));
    await run(w, press([line('pin')]), printed(`${JSON.stringify({ ...base, act: 'pin', verdict: 'applied', channel: cid(3) })}\n`));
    await run(w, press([line('retire')]), printed(`${JSON.stringify({ ...base, act: 'retire', verdict: 'applied' })}\n`));
    await run(w, press([line('remove')]), printed(`${JSON.stringify({ ...base, act: 'remove', verdict: 'refused' })}\n`));
    await run(w, press([line('add')]), printed(`${JSON.stringify({ ...base, act: 'add', verdict: 'refused', reason: 'key-reused' })}\n`));
    expect(acted.mock.calls).toEqual([[cid(2)], [cid(3)], [undefined]]);
  });
});

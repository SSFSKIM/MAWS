// The merge of several machines' copies into one fleet (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F6; Interfaces, "The merge"): each rule with a pair of records that differ in it, and acceptance 3's and 5's shapes.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { mergeFleet, type FleetCopy } from './merge';
import type { ChannelBody, SessionBody } from './records';

const X = 'machine-xxxxxxxxxxxx' as MachineRef;
const Y = 'machine-yyyyyyyyyyyy' as MachineRef;
const Z = 'machine-zzzzzzzzzzzz' as MachineRef;
const C = 'c0ffee00-0000-4000-8000-000000000001';
const D = 'c0ffee00-0000-4000-8000-000000000002';

function session(id: string, channels?: string[], thread: string | null = `t-${id}`): SessionBody {
  return { v: 1, read_at: '2026-12-04T10:00:00.000Z', lane: 'A', appSessionId: null, row: { session: id, machine: 'host.test', state: 'idle', thread, ...(channels === undefined ? {} : { channels }) } };
}
function channel(id: string, fields: Partial<ChannelBody> = {}): ChannelBody {
  return { v: 1, id, name: 'work', lead: null, pins: [], requests: [], hosts: [], ...fields };
}
const copy = (machine: MachineRef, sessions: SessionBody[], channels: ChannelBody[] = []): FleetCopy => ({ machine, sessions, channels });
const one = (copies: FleetCopy[], id = C) => mergeFleet(copies).channels.find((c) => c.id === id)!;

describe('mergeFleet (F6)', () => {
  it('makes one channel of two machines’ records under one id, holding both machines’ members (acceptance 3)', () => {
    const merged = mergeFleet([copy(X, [session('sx', [C])], [channel(C)]), copy(Y, [session('sy', [C])], [channel(C)])]);
    expect(merged.channels).toHaveLength(1);
    expect(merged.channels[0]!.members).toEqual([{ machine: X, session: 'sx' }, { machine: Y, session: 'sy' }]);
  });

  it('takes members from sessions’ rows alone: a stale copy brings no one back (acceptance 5)', () => {
    // X dropped its thread T from C; Y's copy still has C, with a pending request to add T and T among its members.
    const stale = channel(C, { requests: [{ id: 'r1', op: 'add', thread: 't-T', ts: '2026-12-04T09:00:00Z', state: 'pending', reason: null }] });
    const merged = mergeFleet([copy(X, [session('T', [])], [channel(C)]), copy(Y, [session('sy', [D])], [stale])]);
    expect(merged.channels.find((c) => c.id === C)!.members).toEqual([]);
    expect(merged.channels.flatMap((c) => c.members).some((m) => m.session === 'T')).toBe(false);
    expect(Object.keys(stale)).not.toContain('members'); // no channel record holds a member to add
  });

  it('has a channel where a row lists it or a record names it; its name is the lowest machine’s record’s, else null', () => {
    expect(one([copy(X, [session('sx', [C])])])).toMatchObject({ id: C, name: null, members: [{ machine: X, session: 'sx' }] });
    expect(one([copy(Y, [], [channel(C, { name: 'later' })]), copy(X, [], [channel(C, { name: 'first' })])])).toMatchObject({ name: 'first', members: [] });
  });

  it('takes the newest lead by ts, then seq; of two equal, the one not cut; a newest cleared lead is no lead', () => {
    const lead = (thread: string | null, cut: boolean, ts: string, seq: number) => ({ thread, cut, ts, seq });
    const at = (a: ChannelBody['lead'], b: ChannelBody['lead']) => one([copy(X, [], [channel(C, { lead: a })]), copy(Y, [], [channel(C, { lead: b })])]).lead;
    expect(at(lead('t1', false, '2026-12-04T10:00:00Z', 1), lead('t2', false, '2026-12-04T11:00:00Z', 0))).toEqual({ thread: 't2', cut: false });
    expect(at(lead('t1', false, '2026-12-04T10:00:00Z', 2), lead('t2', false, '2026-12-04T10:00:00Z', 1))).toEqual({ thread: 't1', cut: false });
    expect(at(lead('t1', false, '2026-12-04T10:00:00.000Z', 1), lead(null, true, '2026-12-04T10:00:00Z', 1))).toEqual({ thread: 't1', cut: false });
    expect(at(lead(null, true, '2026-12-04T10:00:00Z', 1), lead('t1', false, '2026-12-04T10:00:00Z', 1))).toEqual({ thread: 't1', cut: false });
    expect(at(lead(null, true, '2026-12-04T12:00:00Z', 1), lead('t1', false, '2026-12-04T10:00:00Z', 1))).toEqual({ thread: null, cut: true });
    expect(at(lead('t1', false, '2026-12-04T10:00:00Z', 1), lead(null, false, '2026-12-04T12:00:00Z', 1))).toBeNull();
    expect(at(null, null)).toBeNull();
  });

  it('pins a machine whose newest event, by its name without regard to case, is an add', () => {
    const pin = (machine: string, op: 'add' | 'remove', ts: string, seq = 1) => ({ machine, op, id: null, person: 'host.test', ts, seq });
    const pinned = one([
      copy(X, [], [channel(C, { pins: [pin('vm-a.test', 'add', '2026-12-04T10:00:00Z'), pin('vm-b.test', 'add', '2026-12-04T10:00:00Z', 2)] })]),
      copy(Y, [], [channel(C, { pins: [pin('VM-A.test', 'remove', '2026-12-04T11:00:00Z'), pin('vm-b.test', 'remove', '2026-12-04T10:00:00Z', 1), pin('vm-c.test', 'add', '2026-12-04T09:00:00Z')] })]),
    ]).pinned;
    expect(pinned).toEqual(['vm-b.test', 'vm-c.test']);
  });

  it('joins requests by id, a settled state over a pending one, a thread from whichever copy has one', () => {
    const request = (state: ChannelBody['requests'][number]['state'], thread: string | null, reason: string | null = null) => ({ id: 'r1', op: 'add' as const, thread, ts: '2026-12-04T09:00:00Z', state, reason });
    const joined = (a: ChannelBody['requests'][number], b: ChannelBody['requests'][number]) => one([copy(X, [], [channel(C, { requests: [a] })]), copy(Y, [], [channel(C, { requests: [b] })])]).requests;
    expect(joined(request('pending', 't1'), request('applied', null))).toEqual([request('applied', 't1')]);
    expect(joined(request('refused', null, 'not-owner'), request('pending', 't1'))).toEqual([request('refused', 't1', 'not-owner')]);
    expect(joined(request('pending', null), { ...request('pending', null), id: 'r2' })).toHaveLength(2);
  });

  it('infers nothing from a request’s absence: one copy that no longer lists it (expired, set 3’s lifetime) leaves the other’s as it is', () => {
    const pending = { id: `01${'a'.repeat(30)}`, op: 'add' as const, thread: 't-1', ts: '2026-12-04T10:00:00Z', state: 'pending' as const, reason: null };
    expect(one([copy(X, [], [channel(C, { requests: [pending] })]), copy(Y, [], [channel(C)])]).requests).toEqual([pending]);
    expect(one([copy(X, [], [channel(C)])]).requests).toEqual([]); // listed by no copy: no request, and no outcome
  });

  it('takes a host’s details from the lowest machine that has them, one a machine’s name', () => {
    const host = (machine: string, provider: string) => ({ machine, adopted: false, provider, created: null, spent: 1, currency: 'USD', owner: null });
    const hosts = one([copy(Y, [], [channel(C, { hosts: [host('vm-a.test', 'from-y'), host('vm-b.test', 'from-y')] })]), copy(X, [], [channel(C, { hosts: [host('VM-A.test', 'from-x')] })])]).hosts;
    expect(hosts).toEqual([host('VM-A.test', 'from-x'), host('vm-b.test', 'from-y')]);
  });

  it('lists each session once, in both its channels, and one id on two machines as two sessions', () => {
    const merged = mergeFleet([copy(X, [session('s1', [C, D])]), copy(Z, [session('s1', [C])])]);
    expect(merged.sessions.map((s) => [s.machine, s.body.row.session])).toEqual([[X, 's1'], [Z, 's1']]);
    expect(one([copy(X, [session('s1', [C, D])]), copy(Z, [session('s1', [C])])]).members).toEqual([{ machine: X, session: 's1' }, { machine: Z, session: 's1' }]);
    expect(one([copy(X, [session('s1', [C, D])])], D).members).toEqual([{ machine: X, session: 's1' }]);
  });
});

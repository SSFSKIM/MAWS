// @vitest-environment node
// RW11 H3: what each store is told of the machines the org removed or enrolled again, over chains of plain states: the
// walk reads what the held view verified, so nothing here is signed.
import { describe, expect, it } from 'vitest';
import { memoryOrgView, stateHash, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import type { MachineRef } from '@shared/machine/ref';
import { heldOrgSession, type SignedIn } from '../org/session';
import { createDepartures, readMark, walk, type DepartureStore, type Line, type Mark } from './departures';

const ME = 'mref-me';
type Listed = Record<string, string>; // ref → key

const state = (machines: Listed, more: Partial<OrgState> = {}): OrgState => ({
  org: 'org-d', version: 1, prev: null, issued: '2026-12-01T00:00:00.000Z', root: { keys: [], recoveryPub: '' }, members: [], machineNames: [], retired: [], revoked: [], delegations: [], projects: [],
  ...more,
  machines: Object.entries({ [ME]: 'mine', ...machines }).map(([ref, pub]) => ({ ref, pub, name: `the ${ref}`, owners: [] })),
});
/** Each state after the one before it, from `on` (its last the base). */
async function chained(states: OrgState[], on: OrgState[] = []): Promise<OrgState[]> {
  const chain = [...on];
  for (const next of states) {
    const before = chain.at(-1);
    chain.push({ ...next, version: chain.length + 1, prev: before === undefined ? null : await stateHash(before) });
  }
  return chain;
}
const line = (chain: OrgState[], more: Partial<Line> = {}): Line => ({ chain, superseded: [], standing: {}, ...more });
const markAt = async (s: OrgState, certified: Mark['certified'] = {}): Promise<Mark> => ({ version: s.version, hash: await stateHash(s), certified });
const told = async (mark: Mark | null, at: Line) => Object.fromEntries([...(await walk(mark, at, ME)).told].map(([ref, { is }]) => [ref, is]));
const delegation = (id: string) => ({ id, pub: 'p', prefix: `${id}-`, expires: '2027-01-01T00:00:00.000Z', maxUses: 1, offlineRevokeS: 0, owners: [] });

describe('the walk', () => {
  it('a machine listed no more was removed, one with another key was enrolled again, and nothing is said of the others', async () => {
    const chain = await chained([state({ a: '1', b: '1', c: '1' }), state({ b: '2', c: '1', d: '1' })]);
    expect(await walk(await markAt(chain[0]), line(chain), ME)).toEqual({
      told: new Map([['a', { is: 'removed', name: 'the a' }], ['b', { is: 'enrolled', name: 'the b' }]]),
      mark: await markAt(chain[1]),
    });
  });

  it('a removal this Mac was away for is one though the machine is listed again, with whatever key', async () => {
    const chain = await chained([state({ a: '1', b: '1' }), state({}), state({ a: '2', b: '1' }), state({ a: '3', b: '1' })]);
    expect(await told(await markAt(chain[0]), line(chain))).toEqual({ a: 'removed', b: 'removed' });
    // told up to the removal: what is made since is the new enrollment's
    expect(await told(await markAt(chain[2]), line(chain))).toEqual({ a: 'enrolled' });
    expect(await told(await markAt(chain[3]), line(chain))).toEqual({});
  });

  it('this Mac’s own machine is never told of', async () => {
    const chain = await chained([state({}), { ...state({}), machines: [] }, state({ [ME]: 'other' })]);
    expect(await told(await markAt(chain[0]), line(chain))).toEqual({});
    expect(await told(await markAt(chain[0], { [ME]: { delegation: 'gone', name: 'me' } }), line(chain))).toEqual({});
  });

  it('no mark, or one of a chain that isn’t here, begins at the head and tells nothing', async () => {
    const chain = await chained([state({ a: '1' }), state({})]);
    const others = await chained([state({ x: '1' })]);
    for (const mark of [null, await markAt(others[0]), { version: 9, hash: 'none', certified: {} }]) expect(await walk(mark, line(chain), ME)).toEqual({ told: new Map(), mark: await markAt(chain[1]) });
  });

  it('after a recovery it begins at the last state both lines share', async () => {
    const shared = await chained([state({ a: '1', b: '1' }), state({ a: '1', b: '1', c: '1' })]);
    const lost = await chained([state({ a: '1', c: '1' }), state({ c: '9' })], shared); // b, then a removed, c with another key
    const chain = await chained([state({ a: '1', b: '1', c: '1' }), state({ b: '1', c: '1' })], shared);
    const superseded = lost.slice(2);
    // told of a and b by the line that is no more; the new line removed a (again), and never b
    expect(await told(await markAt(lost[3]), line(chain, { superseded }))).toEqual({ a: 'removed' });
    expect(await told(await markAt(lost[2]), line(chain, { superseded }))).toEqual({ a: 'removed' });
    expect(await told(await markAt(lost[3]), line(chain))).toEqual({}); // the states are gone: at the head, untold
  });

  it('a certified machine is removed with its delegation, and stays while a certificate only lapsed', async () => {
    const was = { 'd1_m': { delegation: 'd1', name: 'job-1' } };
    const chain = await chained([state({}, { delegations: [delegation('d1')] }), state({}, { delegations: [delegation('d1')] }), state({})]);
    // seen now: carried from here on
    expect((await walk(await markAt(chain[0]), line(chain.slice(0, 1), { standing: was }), ME)).mark.certified).toEqual(was);
    // no certificate stands, and the delegation does: not a removal, and remembered
    expect(await walk(await markAt(chain[0], was), line(chain.slice(0, 2)), ME)).toEqual({ told: new Map(), mark: await markAt(chain[1], was) });
    expect(await walk(await markAt(chain[1], was), line(chain), ME)).toEqual({ told: new Map([['d1_m', { is: 'removed', name: 'job-1' }]]), mark: await markAt(chain[2]) });
    // the head lists it by now
    const listed = await chained([state({ 'd1_m': '1' })], chain);
    expect(await told(await markAt(chain[1], was), line(listed))).toEqual({});
  });
});

it('a mark is read from a file’s value or its text, and nothing else is one', async () => {
  const mark = { version: 3, hash: 'h', certified: { r: { delegation: 'd', name: 'n' } } };
  expect([readMark(mark), readMark(JSON.stringify(mark)), readMark({ ...mark, more: 1 })]).toEqual([mark, mark, mark]);
  expect([null, undefined, '', '{', {}, [], { version: 0, hash: 'h', certified: {} }, { version: 1, hash: 'h' }].map(readMark)).toEqual([null, null, null, null, null, null, null, null]);
});

describe('the stores', () => {
  /** A store as they all are: what it holds and its mark in one value, written whole or not at all. */
  function store(name: string, disk: { holds: string[]; mark: unknown }) {
    const says: Record<string, string>[] = [];
    let broken = false;
    const it: DepartureStore & { says: typeof says; breaks(is: boolean): void } = {
      name, says,
      breaks: (is) => void (broken = is),
      mark: () => readMark(disk.mark),
      async tell(heard, mark) {
        if (broken) throw new Error('disk fault');
        says.push(Object.fromEntries([...heard].map(([ref, { is }]) => [ref, is])));
        Object.assign(disk, { holds: disk.holds.filter((ref) => !heard.has(ref)), mark });
      },
    };
    return it;
  }
  const signedIn = (chain: OrgState[]): SignedIn => ({ view: memoryOrgView({ chain: chain.map((s): SignedOrgState => ({ state: s, sigs: [] })), transitions: [], certificates: { certs: [], retirements: [] } }) }) as unknown as SignedIn;
  const over = (chain: OrgState[] | null) => {
    const session = heldOrgSession(chain === null ? null : signedIn(chain));
    const lines: string[] = [];
    const departures = createDepartures({ session, local: ME as MachineRef, log: (l) => lines.push(l) });
    return { session, lines, departures, moves: (next: OrgState[] | null) => (session.set(next === null ? null : signedIn(next)), departures.settled()) };
  };

  it('each is told once, one that couldn’t write is told again, and the others are not', async () => {
    const chain = await chained([state({ a: '1', b: '1' }), state({ b: '1' }), state({ a: '2', b: '2' })]);
    const { departures, moves } = over(chain.slice(0, 1));
    const [one, two] = [{ holds: ['a', 'b'], mark: null }, { holds: ['a', 'b'], mark: null }];
    const [first, second] = [store('one', one), store('two', two)];
    departures.add(first);
    departures.add(second);
    await departures.settled();
    expect([first.says, second.says]).toEqual([[{}], [{}]]); // the first run of this build
    second.breaks(true);
    await moves(chain.slice(0, 2));
    expect([one.holds, two.holds]).toEqual([['b'], ['a', 'b']]);
    one.holds.push('a'); // made since
    second.breaks(false);
    await moves(chain.slice(0, 2));
    expect([one.holds, two.holds]).toEqual([['b', 'a'], ['b']]);
    await moves(chain);
    expect([first.says.slice(1), second.says.slice(1)]).toEqual([[{ a: 'removed' }, { b: 'enrolled' }], [{ a: 'removed' }, { b: 'enrolled' }]]);
  });

  it('a Mac started long after learns the same, and quiet states cost no write', async () => {
    const chain = await chained([state({ a: '1' }), state({ a: '1' }), state({}), state({ a: '2' })]);
    const disk = { holds: ['a'], mark: await markAt(chain[0]) as unknown };
    const { departures, moves } = over(chain.slice(0, 2));
    const it1 = store('one', disk);
    departures.add(it1);
    await departures.settled();
    expect(it1.says).toEqual([]);
    await moves(chain);
    expect([it1.says, disk.holds]).toEqual([[{ a: 'removed' }], []]);
  });

  it('nothing is told while nobody is signed in', async () => {
    const chain = await chained([state({ a: '1' }), state({})]);
    const disk = { holds: ['a'], mark: await markAt(chain[0]) as unknown };
    const { departures, moves } = over(null);
    const one = store('one', disk);
    departures.add(one);
    await departures.settled();
    expect(one.says).toEqual([]);
    expect(await departures.since(disk.mark)).toBeNull();
    await moves(chain);
    expect(disk.holds).toEqual([]);
    expect(await departures.since(await markAt(chain[0]))).toEqual({ told: { a: { is: 'removed', name: 'the a' } }, mark: await markAt(chain[1]) });
    expect(await departures.since('nonsense')).toEqual({ told: {}, mark: await markAt(chain[1]) });
  });
});

import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { OwnershipReads } from '../../../src/endpoint/rl10/ownership';
import { makeOrg, sminos, startEndpoint, stopAll, until, type Fixture, type Org } from '../sub-harness';
import type { Frame } from './fake-sminos';

const x = '11111111-1111-4111-8111-111111111111';
const y = '22222222-2222-4222-8222-222222222222';
let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(() => stopAll(started));

async function setup(capabilities = ['ownership']) {
  const f = await startEndpoint(org, started);
  const link = f.endpoint.rl10;
  const s = await sminos(f, [], capabilities);
  await until(() => link.members.linked(), 'restated');
  const next = () => s.next(m => m.t === 'ownership?', 'ownership?');
  const group = () => s.next(m => m.t === 'ownerships?', 'ownerships?');
  const reply = (ask: Frame, other = {}) => s.send({ ...ask, t: 'ownership', standing: 'never', record: 'none', named: [], machines: [], ...other });
  return { link, s, next, group, reply };
}

it('one disk read at a time; only simultaneous asks for one session share it', async () => {
  const { link, s, next, reply } = await setup();
  const a = link.ownership(x);
  const b = link.ownership(x);
  const c = link.ownership(y);
  const ask = await next();
  expect(ask.session).toBe(x);
  expect(s.received.filter(m => m.t === 'ownership?')).toHaveLength(1);
  reply(ask);
  expect((await a)?.statement).toMatchObject({ standing: 'never', record: 'none' });
  expect(await b).toEqual(await a);
  const other = await next();
  expect(other.session).toBe(y);
  reply(other, { session: x });
  expect(await c).toBeNull();
  const fresh = link.ownership(x);
  const again = await next();
  expect(again.id).not.toBe(ask.id);
  reply(again, { standing: 'running' });
  expect((await fresh)?.statement.standing).toBe('running');
});

it('a check after packing cannot share a disk read begun before the pack', async () => {
  const { link, next, reply } = await setup();
  const one = link.ownership(x);
  const before = await next();
  const after = link.ownership(x, true);
  reply(before);
  expect((await one)?.statement.standing).toBe('never');
  const newer = await next();
  reply(newer, { standing: 'member' });
  expect((await after)?.statement.standing).toBe('member');
});

it('times out, refuses a late or incomplete record, and loses all statements on disconnect', async () => {
  const { link, s, next, reply } = await setup();
  const a = link.ownership(x);
  const first = await next();
  expect(await a).toBeNull();
  const b = link.ownership(x);
  const second = await next();
  reply(first);
  reply(second, { record: 'final' });
  expect(await b).toBeNull();
  const empty = link.ownership(x);
  reply(await next(), { record: 'final', lane: 'A', owners: [] });
  expect(await empty).toBeNull();
  const c = link.ownership(x);
  reply(await next());
  const held = await c;
  expect(held?.current()).toBe(true);
  const d = link.ownership(y);
  await next();
  s.close();
  expect(await d).toBeNull();
  expect(held?.current()).toBe(false);
});

it('does not ask an older sminos', async () => {
  const { link, s } = await setup([]);
  expect(await link.ownership(x)).toBeNull();
  expect(s.received.some(m => m.t === 'ownership?')).toBe(false);
});

const both = ['ownership', 'ownerships'];
const never = { standing: 'never', record: 'none', named: [], machines: [] };
const ended = { ...never, standing: 'ended', record: 'final', lane: 'A', owners: ['@machine'] };

it('a search cannot block or answer a final check, or queue a second group', async () => {
  const { link, s, next, group, reply } = await setup(both);
  const search = link.ownerships([x, y]);
  const ask = await group();
  expect(ask.sessions).toEqual([x, y]);
  expect(await link.ownerships([y])).toBeNull();
  const final = link.ownership(x, true);
  reply(await next(), { standing: 'running' });
  expect((await final)?.statement.standing).toBe('running');
  s.send({ t: 'ownerships', id: ask.id, held: { [y]: never, [x]: ended }, otherStores: true });
  const result = await search;
  expect(result?.otherStores).toBe(true);
  expect(result?.held.get(x)?.statement).toEqual(ended);
  expect(result?.held.get(y)?.statement).toEqual(never);
  expect(result?.held.get(x)?.current()).toBe(true);
  const pending = link.ownerships([x]);
  expect((await group()).sessions).toEqual([x]);
  s.close();
  expect(await pending).toBeNull();
  expect(result?.held.get(x)?.current()).toBe(false);
});

it('requires both capabilities, including the separate check after packing', async () => {
  for (const capability of both) {
    const { link, s } = await setup([capability]);
    expect(await link.ownerships([x])).toBeNull();
    expect(s.received.some(m => m.t === 'ownerships?')).toBe(false);
  }
});

it('asks for 1 to 1000 distinct session ids only', async () => {
  const { link, s, group } = await setup(both);
  const ids = Array.from({ length: 1000 }, (_, i) => x.slice(0, -4) + String(i).padStart(4, '0'));
  for (const invalid of [[], [x, x], [x, 'invalid'], [...ids, y]]) {
    expect(await link.ownerships(invalid)).toBeNull();
  }
  const search = link.ownerships(ids);
  const ask = await group();
  expect(ask.sessions).toEqual(ids);
  s.send({ t: 'ownerships', id: ask.id, held: Object.fromEntries(ids.map(id => [id, never])), otherStores: false });
  expect((await search)?.held.size).toBe(1000);
});

it('rejects the whole group on a missing, extra, substituted or malformed entry or a missing store flag', async () => {
  const { link, s, group } = await setup(both);
  const another = '33333333-3333-4333-8333-333333333333';
  const held = { [x]: ended, [y]: never };
  for (const bad of [
    { held: { [x]: ended } },
    { held: { ...held, [another]: never } },
    { held: { [x]: ended, [another]: never } },
    { held: { ...held, [y]: { ...ended, owners: [] } } },
    { held, otherStores: undefined },
    { held, otherStores: 1 },
  ]) {
    const search = link.ownerships([x, y]);
    s.send({ t: 'ownerships', id: (await group()).id, otherStores: false, ...bad });
    expect(await search).toBeNull();
  }
});

it('expires a slow group independently, ignores its late reply and tracks each session separately', async () => {
  vi.useFakeTimers();
  try {
    const known = new Set([x, y]);
    const sent: Frame[] = [];
    const reads = new OwnershipReads(id => known.has(id), frame => sent.push(frame as Frame));
    const first = reads.askMany([x, y]);
    const single = reads.ask(x);
    vi.advanceTimersByTime(240);
    expect(await single).toBeNull();
    expect(await reads.askMany([x])).toBeNull(); // the first still occupies the lane
    vi.advanceTimersByTime(5000);
    expect(await first).toBeNull();
    const next = reads.askMany([x, y]);
    const held = { [x]: ended, [y]: never };
    reads.answer({ t: 'ownerships', id: sent[0].id, held, otherStores: true });
    reads.answer({ t: 'ownerships', id: sent[2].id, held, otherStores: false });
    const result = await next;
    expect(result?.otherStores).toBe(false);
    known.delete(y);
    expect(result?.held.get(x)?.current()).toBe(true);
    expect(result?.held.get(y)?.current()).toBe(false);
    expect(await reads.askMany([x, y])).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

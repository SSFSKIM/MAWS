import { afterEach, beforeAll, expect, it } from 'vitest';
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
  const reply = (ask: Frame, other = {}) => s.send({ ...ask, t: 'ownership', standing: 'never', record: 'none', named: [], machines: [], ...other });
  return { link, s, next, reply };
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

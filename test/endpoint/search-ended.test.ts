import { afterEach, beforeAll, expect, it } from 'vitest';
import { makeOrg, openRemote, sminos, startEndpoint, stopAll, until, waitFor, type Fixture, type Org } from './sub-harness';
import type { Ownership } from '../../src/endpoint/rl10/ownership';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(() => stopAll(started));
const one = '6c000001-0000-4000-8000-0000000000c1';
const two = '6c000002-0000-4000-8000-0000000000c2';
const nobody = { standing: 'never', record: 'none', named: [], machines: [] } satisfies Ownership;
const mine = (member: string) => ({ ...nobody, standing: 'ended', reason: 'ended', record: 'final', owners: [member], lane: 'A' });
let serial = 0;
async function setup(capabilities = ['ownership', 'ownerships'], shared = false) {
  const f = await startEndpoint(org, started, { owners: shared ? [org.A, org.B] : [org.A] });
  const subscribe = f.services.onUpstream;
  f.services.onUpstream = listener => {
    listener({ connected: true, generation: 1 });
    return subscribe(listener);
  };
  f.spine.set('a', one, { appId: 'a' });
  f.spine.set('b', two, { appId: 'b' });
  const s = await sminos(f, [], capabilities);
  await until(() => f.endpoint.rl10.members.linked(), 'restated');
  const remote = await openRemote(f, org.a1, org.A);
  const scopes: string[][] = [];
  f.spine.handle('session.search', input => {
    const scope = (input as { within: { session: string }[] }).within.map(x => x.session);
    scopes.push(scope);
    const hits = scope.includes(one) ? [{ appSessionId: 'a', sessionId: one, title: 'Coast', snippet: 'a dune', place: { conversation: one, message: 'm', words: 'dune' } }] : [];
    return { hits, indexing: false, incomplete: false };
  });
  const ask = async (query = 'dune') => {
    const id = 'search' + ++serial;
    await remote.channel.send({ t: 'call', id, name: 'session.search', input: { query, terminal: true, places: true, ended: true } });
    const result = await waitFor(remote, m => m.t === 'result' && m.id === id, 'search');
    expect(result.ok, JSON.stringify(result)).toBe(true);
    return result.output;
  };
  const fill = async (a: object, b: object, otherStores = false) => {
    const q = await s.next(m => m.t === 'ownerships?', 'group', 1000);
    expect((q.sessions as string[]).sort()).toEqual([one, two]);
    s.send({ t: 'ownerships', id: q.id, held: { [one]: a, [two]: b }, otherStores });
  };
  const check = async (session: string, fact: object) => {
    const q = await s.next(m => m.t === 'ownership?', 'fresh statement', 1000);
    expect(q.session).toBe(session);
    s.send({ ...q, t: 'ownership', ...fact });
  };
  return { f, s, scopes, ask, fill, check };
}

it('admits before asking the index; the shared fill is not permission to send', async () => {
  const { ask, fill, check, scopes, s } = await setup();
  expect(await ask()).toMatchObject({ hits: [], ended: 'filling' });
  expect(scopes).toEqual([[]]);
  await fill(nobody, mine(org.B));
  const found = ask();
  await check(one, nobody);
  expect(await found).toMatchObject({ hits: [{ appSessionId: one, ended: true, title: 'Coast', place: { conversation: one } }], ended: 'complete' });
  expect(scopes[1]).toEqual([one]);
  const again = ask('dunes');
  await check(one, mine(org.B));
  expect(await again).toMatchObject({ hits: [] });
  expect(s.received.filter(m => m.t === 'ownerships?')).toHaveLength(1);
});

it('never admits unnamed on a shared machine; a personal record still admits', async () => {
  const { ask, fill, check, scopes } = await setup(undefined, true);
  await ask();
  await fill(mine(org.A), nobody, true);
  const result = ask();
  await check(one, mine(org.A));
  expect(await result).toMatchObject({ ended: 'partial', hits: [{ ended: true }] });
  expect(scopes.at(-1)).toEqual([one]);
});

it('an old link gives no ended results', async () => {
  const { ask, scopes, s } = await setup([]);
  expect(await ask()).toMatchObject({ ended: 'partial', hits: [] });
  expect(scopes).toEqual([[]]);
  expect(s.received.filter(m => String(m.t).startsWith('ownership'))).toHaveLength(0);
});

it('reads serially with only single statements and excludes pending engine seats', async () => {
  const { ask, f, check, scopes, s } = await setup(['ownership']);
  await ask('');
  expect(s.received.filter(m => m.t === 'ownership?')).toHaveLength(0);
  expect(await ask()).toMatchObject({ ended: 'filling' });
  await check(one, nobody);
  await check(two, mine(org.B));
  f.host.reads.set('engine.sessions', () => [{ process: 'starting', engineSessionId: null }]);
  expect(await ask()).toMatchObject({ hits: [], ended: 'partial' });
  expect(scopes.at(-1)).toEqual([]);
});

it('a second query during the grouped send check cannot erase a different query’s fresh answers', async () => {
  const { f, ask, fill } = await setup();
  f.spine.handle('session.search', input => {
    const rows = (input as { within: { app: string; session: string }[] }).within;
    return { hits: rows.map(({ app, session }) => ({ appSessionId: app, sessionId: session, snippet: 'dune', place: { conversation: session, message: 'm', words: 'dune' } })), indexing: false, incomplete: false };
  });
  await ask();
  await fill(nobody, nobody);
  const both = [ask(), ask('dunes')];
  await fill(nobody, nobody);
  await fill(nobody, nobody);
  for (const answer of await Promise.all(both)) expect(answer).toMatchObject({ hits: [{ ended: true }, { ended: true }] });
});

it('a parked host stays parked, and a new record while checking invalidates the verdict', async () => {
  const { f, ask, fill, s } = await setup();
  f.services.engineParked = () => true;
  await ask();
  await fill(nobody, mine(org.B));
  const answer = ask();
  const q = await s.next(m => m.t === 'ownership?', 'fresh statement', 1000);
  f.records.set({ lane: 'B', session: one, owners: [org.B], access: 'private' }, 'a');
  s.send({ ...q, t: 'ownership', ...nobody });
  expect(await answer).toMatchObject({ hits: [] });
  expect(f.host.calls.some(c => c.name === 'engine.sessions')).toBe(false);
});

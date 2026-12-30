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
  const request = async (query = 'dune') => {
    const id = 'search' + ++serial;
    await remote.channel.send({ t: 'call', id, name: 'session.search', input: { query, terminal: true, places: true, ended: true } });
    return waitFor(remote, m => m.t === 'result' && m.id === id, 'search');
  };
  const ask = async (query?: string) => {
    const result = await request(query);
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
  return { f, s, scopes, ask, request, fill, check };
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
  expect(await again).toEqual({ hits: [], ended: 'complete', indexing: false, incomplete: false });
  expect(scopes.slice(2)).toEqual([[one], []]);
  expect(s.received.filter(m => m.t === 'ownerships?')).toHaveLength(1);
});

it.each([
  { shared: true, unnamed: true, otherStores: false },
  { shared: true, unnamed: false, otherStores: false },
  { shared: false, unnamed: false, otherStores: true },
])('reports partial without hiding personal records: %o', async ({ shared, unnamed, otherStores }) => {
  const { ask, fill, check, scopes } = await setup(undefined, shared);
  await ask();
  await fill(mine(org.A), unnamed ? nobody : mine(org.B), otherStores);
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

it('gives each winner a full check on a link that can answer only one at a time', async () => {
  const { f, ask, check, s } = await setup(['ownership']);
  f.spine.handle('session.search', input => {
    const rows = (input as { within: { app: string; session: string }[] }).within;
    return { hits: rows.map(({ app, session }) => ({ appSessionId: app, sessionId: session, snippet: 'dune' })), indexing: false, incomplete: false };
  });
  await ask();
  await check(one, nobody);
  await check(two, nobody);
  const read = f.endpoint.rl10.ownership.bind(f.endpoint.rl10);
  const outstanding = new Set<string>();
  let peak = 0;
  f.endpoint.rl10.ownership = async (id, fresh) => {
    outstanding.add(id);
    peak = Math.max(peak, outstanding.size);
    try { return await read(id, fresh); }
    finally { outstanding.delete(id); }
  };
  const answer = ask();
  await check(one, nobody);
  await check(two, nobody);
  expect(await answer).toMatchObject({ hits: [{ ended: true }, { ended: true }] });
  expect(s.received.filter(m => m.t === 'ownership?')).toHaveLength(4);
  expect(peak).toBe(1); // the 240 ms clock runs from the ask, including time in its queue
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
  const { f, ask, fill, s, scopes } = await setup();
  f.services.engineParked = () => true;
  expect(await ask()).toMatchObject({ hits: [], ended: 'filling' });
  await fill(nobody, mine(org.B));
  const answer = ask();
  const q = await s.next(m => m.t === 'ownership?', 'fresh statement', 1000);
  f.records.set({ lane: 'B', session: one, owners: [org.B], access: 'private' }, 'a');
  s.send({ ...q, t: 'ownership', ...nobody });
  expect(await answer).toMatchObject({ hits: [] });
  expect(scopes).toEqual([[], [one], []]);
  expect(f.host.calls.some(c => c.name === 'engine.sessions')).toBe(false);
});

it('reclaims a ready page’s slot when the first hit changes binding during confirmation', async () => {
  const { f, ask, fill, s, check } = await setup();
  await ask();
  await fill(nobody, nobody);
  f.spine.handle('session.search', input => {
    const [first] = (input as { within: { app: string; session: string }[] }).within;
    const hits = first ? [{ appSessionId: first.app, sessionId: first.session, snippet: 'dune' }] : [];
    return { hits, indexing: false, incomplete: false };
  });
  const answer = ask();
  const q = await s.next(m => m.t === 'ownership?', 'first winner');
  expect(q.session).toBe(one);
  f.spine.records.delete('a');
  f.host.emitMachine('session.removed', { appSessionId: 'a' });
  s.send({ ...q, t: 'ownership', ...nobody });
  await check(two, nobody);
  expect(await answer).toEqual({ hits: [{ appSessionId: two, ended: true, snippet: 'dune' }], ended: 'complete', indexing: false, incomplete: false });
});

it('refuses a page whose binding moved between listing and placement on both attempts', async () => {
  const { f, request, ask, fill, check, scopes } = await setup();
  await ask();
  await fill(nobody, mine(org.B));
  f.spine.handle('session.get', () => f.spine.records.get('b'));
  const answer = request();
  await check(one, nobody);
  await check(one, nobody);
  expect(await answer).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  expect(scopes).toEqual([[], [one], [one]]);
});

it('never treats an unanswered send check as a complete empty page', async () => {
  const { request, ask, fill, scopes } = await setup();
  await ask();
  await fill(nobody, mine(org.B));
  expect(await request()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  expect(scopes).toEqual([[], [one], [one]]);
});

it('checks the whole ended scope even on a ready page without hits', async () => {
  const { f, ask, fill } = await setup();
  await ask();
  await fill(nobody, mine(org.B));
  f.spine.handle('session.search', () => {
    const status = { process: 'running', engineSessionId: one };
    f.host.reads.set('engine.sessions', () => [status]);
    f.host.emitHost('session.status', { status });
    return { hits: [], indexing: false, incomplete: false };
  });
  expect(await ask()).toEqual({ hits: [], ended: 'partial', indexing: false, incomplete: false });
});

it('expires the narrowing evidence even while the fresh answer is in flight', async () => {
  // The endpoint captures Date.now on construction. Advance only its clock, not socket deadlines.
  const now = Date.now;
  let elapsed = 0;
  const start = async () => {
    Date.now = () => now() + elapsed;
    try { return await setup(); } finally { Date.now = now; }
  };
  const { ask, fill, s, scopes } = await start();
  await ask();
  await fill(nobody, mine(org.B));
  const answer = ask();
  const q = await s.next(m => m.t === 'ownership?', 'fresh statement');
  elapsed = 60_001;
  s.send({ ...q, t: 'ownership', ...nobody });
  expect(await answer).toMatchObject({ hits: [], ended: 'filling' });
  expect(scopes).toEqual([[], [one], []]);
});

it('does not promise single-store coverage without a store statement', async () => {
  const { f, ask } = await setup();
  f.spine.records.clear();
  expect(await ask()).toMatchObject({ hits: [], ended: 'partial' });
});

it('uses the first message for an ended title, never for a listed title on the same page', async () => {
  const { f, ask, fill, check } = await setup();
  f.spine.set('live', 'live-id', { appId: 'live' });
  f.records.set({ lane: 'B', session: 'live-id', owners: [org.A], access: 'private' }, 'live');
  await ask();
  await fill(nobody, mine(org.B));
  f.spine.handle('session.search', () => ({
    hits: [
      { appSessionId: 'a', sessionId: one, title: 'Earlier title', snippet: null, place: { conversation: one, message: 'old' } },
      { appSessionId: 'live', sessionId: 'live-id', title: 'Current title', snippet: null, place: { conversation: 'live-id', message: 'first' }, locate: 'old' },
    ],
    indexing: false, incomplete: false,
  }));
  const answer = ask('title');
  await check(one, nobody);
  expect(await answer).toEqual({
    hits: [
      { appSessionId: one, ended: true, title: 'Earlier title', snippet: null, place: { conversation: one, message: 'old' } },
      { appSessionId: 'live', snippet: null },
    ],
    indexing: false, incomplete: false, ended: 'complete',
  });
});

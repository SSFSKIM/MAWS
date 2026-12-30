// RL2 and RL10 on real links, synthetic records only. No session is launched.
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { laneAMember, makeOrg, openRemote, sminos, startEndpoint, stopAll, until, waitFor, type Fixture, type Org } from './sub-harness';
import { successor } from './org-fixtures';
import { mayReadEnded } from '../../src/endpoint/whose-session';
import type { Ownership } from '../../src/endpoint/rl10/ownership';

const packing = vi.hoisted(() => ({ run: undefined as undefined | (() => void | Promise<void>) }));
vi.mock('org-protocol', async original => {
  const lib = await original<typeof import('org-protocol')>();
  return { ...lib, packMessage: async (...args: Parameters<typeof lib.packMessage>) => {
    const packed = await lib.packMessage(...args);
    await packing.run?.();
    return packed;
  } };
});
let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(async () => { packing.run = undefined; await stopAll(started); });
const session = '6c000001-0000-4000-8000-0000000000c1';
const earlier = '6c000001-0000-4000-8000-0000000000c2';
const denied = { is: 'unavailable' };
const missing = { standing: 'never', record: 'none', named: [], machines: [] } satisfies Ownership;
const final = { ...missing, standing: 'ended', reason: 'ended', record: 'final', lane: 'A', owners: ['@machine'] } satisfies Ownership;

let serial = 0;
async function setup(options: { older?: boolean; shared?: boolean; detached?: boolean; continued?: boolean; ready?: () => boolean } = {}) {
  const binding = { engineSessionId: session, appSessionId: 'old', continuedFrom: options.continued ? [earlier] : [] };
  const f = await startEndpoint(org, started, {
    owners: options.shared ? [org.A, org.B] : [org.A],
    sheetBindings: { ready: options.ready ?? (() => true), of: id => !options.detached && (id === session || binding.continuedFrom.includes(id)) ? binding : null },
  });
  // mawsd immediately tells a listener the current engine generation.
  const subscribe = f.services.onUpstream;
  f.services.onUpstream = listener => {
    listener({ connected: true, generation: 1 });
    return subscribe(listener);
  };
  const s = await sminos(f, [], options.older ? [] : ['ownership']);
  await until(() => f.endpoint.rl10.members.linked(), 'restated');
  const remote = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.light-opening'] });
  const events = [{ kind: 'user.message', id: 'i', at: '2026-12-01T00:00:00Z', seq: null, sessionId: session, agentId: null, parentToolUseId: null,
    messageUuid: 'm', content: 'private'.repeat(10000), origin: null, isReplay: false, isSynthetic: false, bash: null }];
  f.host.reads.set('history.window', input => ({
    is: 'window', conversation: session, branch: 'b', before: null, after: 'edge', end: true,
    session: (input as { ended?: boolean }).ended ? { is: 'ended', at: '2026-12-01T00:00:00Z', title: 'First' } : { is: 'there', appSessionId: 'old' }, events,
  }));
  f.host.reads.set('history.find', () => ({ is: 'searched', conversation: session, branch: 'b', share: 1, next: 'n', done: true, match: null }));
  const ask = async (find = false, agent?: string, claimEnded?: true, conversation = session) => {
    const id = 'read' + ++serial;
    const input = { of: { conversation }, from: { end: true }, agent, ...(find ? { words: 'private', direction: 'earlier' } : { maxBytes: 131072, ended: claimEnded }) };
    await remote.channel.send({ t: 'call', id, name: find ? 'history.find' : 'history.window', input });
    const result = await waitFor(remote, m => m.t === 'result' && m.id === id, 'ended');
    expect(result.ok).toBe(true);
    return result.output;
  };
  const answer = async (value: object, expected = session) => {
    const q = await s.next(m => m.t === 'ownership?', 'fresh statement', 800);
    expect(q.session).toBe(expected);
    s.send({ ...q, t: 'ownership', ...value });
    return q.id;
  };
  const reads = () => f.host.calls.filter(c => c.name.startsWith('history.'));
  return { f, s, ask, answer, reads, binding, remote };
}

it('pages a child result of an ended session only while the same ownership holds, including after packing', async () => {
  const { f, remote, answer, reads } = await setup({ detached: true });
  const page = async (version?: string) => {
    const id = 'result' + ++serial;
    const input = { of: { conversation: session }, agent: 'child', item: { is: 'spill', toolUseId: 't' }, offset: version ? 70000 : 0, length: 70000, ...(version && { version }) };
    await remote.channel.send({ t: 'call', id, name: 'history.result', input });
    return (await waitFor(remote, m => m.t === 'result' && m.id === id, 'ended result')).output;
  };
  f.host.reads.set('history.result', input => ({
    is: 'part', content: 'x'.repeat(70000), length: 70000, bytes: 140000,
    offset: (input as { offset: number }).offset, truncated: !(input as { offset: number }).offset, version: 'file1',
  }));
  const notMine = { ...final, owners: [org.B] };
  const refused = page();
  await answer(notMine);
  expect(await refused).toEqual(denied);
  expect(reads()).toHaveLength(0);
  const first = page();
  await answer(final);
  await answer(final);
  const result = await first as { is: string; version: string };
  expect(result.is).toBe('part');
  expect(result.version).not.toBe('file1');
  let packed = false;
  packing.run = () => { packed = true; };
  const last = page(result.version);
  await answer(final);
  await answer(notMine);
  expect(await last).toEqual(denied);
  expect(packed).toBe(true);
  expect(reads().at(-1)?.input).toMatchObject({ of: { conversation: session }, agent: 'child', version: 'file1' });
});

it('reaches the beginning under a final owner or an unnamed record on their own machine, including a removed row', async () => {
  const { ask, answer, reads, f } = await setup({ detached: true });
  for (const fact of [missing, final, { ...final, lane: 'B', reason: 'retire', owners: [org.A] }]) {
    const page = ask();
    const id = await answer(fact);
    expect(await answer(fact)).not.toBe(id);
    expect(await page).toMatchObject({ is: 'window', before: null, session: { is: 'ended', at: '2026-12-01T00:00:00Z', title: 'First' }, events: [{ messageUuid: 'm' }] });
  }
  expect(reads()).toHaveLength(3);
  expect(f.host.sessions.size).toBe(0);
  expect(f.records.map.size).toBe(0);
  expect(f.endpoint.rl10.members.sessions()).toEqual([]);
});

it('judges an ended successor under its own id and rechecks both histories and the continuation at send', async () => {
  const { ask, answer, reads, binding, f } = await setup({ continued: true });
  const before = () => ask(false, undefined, undefined, earlier);
  const mine = { ...final, owners: [org.A] };
  const pair = async (old: object = missing, now: object = mine) => {
    await answer(now);
    await answer(old, earlier);
  };
  const page = before();
  await pair();
  await pair();
  expect(await page).toMatchObject({ is: 'window', conversation: session, session: { is: 'ended' } });
  expect(reads()[0]!.input).toMatchObject({ of: { conversation: session, exact: true }, ended: true });

  for (const [old, now] of [[missing, { ...mine, owners: [org.B] }], [{ ...mine, named: [org.B] }, mine], [{ ...mine, owners: [org.B] }, mine]]) {
    const refused = before();
    await pair(old, now);
    expect(await refused).toEqual(denied);
  }
  expect(reads()).toHaveLength(1);
  const changed = before();
  await pair();
  await pair({ ...missing, named: [org.B] });
  expect(await changed).toEqual(denied);
  const running = before();
  f.host.add('resuming', session);
  await pair();
  expect(await running).toEqual(denied);
  f.host.sessions.delete('resuming');
  const moved = before();
  await pair();
  await answer(mine);
  binding.continuedFrom = [];
  await answer(missing, earlier);
  expect(await moved).toEqual(denied);
});

it('times private live, another owner’s ended and unknown refusals alike after common preparation, without waking a slow host', async () => {
  let ready = true;
  const { f, ask, answer } = await setup({ shared: true, ready: () => ready });
  const live = '6c000001-0000-4000-8000-0000000000c3';
  f.records.set({ session: live, lane: 'B', owners: [org.B], access: 'private' });
  const { dispatch } = f.services;
  let prepared = 0;
  f.services.dispatch = async (owner, name, ...args) => {
    if (name === 'sheet.session') {
      await new Promise(resolve => setTimeout(resolve, 300));
      ready = true;
      prepared = performance.now();
    }
    if (name === 'engine.sessions') await new Promise(resolve => setTimeout(resolve, 850));
    return dispatch(owner, name, ...args);
  };
  const times = [];
  const calls = f.host.calls.length;
  for (const id of [live, session, earlier]) {
    ready = false;
    const result = ask(false, undefined, undefined, id);
    if (id !== live) await answer(id === session ? { ...final, owners: [org.B] } : missing, id);
    expect(await result).toEqual(denied);
    times.push(performance.now() - prepared);
  }
  expect(times.every(ms => ms >= 235), times.join(', ')).toBe(true);
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(500);
  expect(f.host.calls.slice(calls).map(call => call.name)).not.toContain('engine.sessions');
});

it('checks Find, an agent and reading again at the send, without substituting a new claim', async () => {
  const { ask, answer, reads, f } = await setup({ shared: true });
  const mine = { ...final, lane: 'B', owners: [org.A] };
  const hit = ask(true, 'child');
  await answer(mine);
  await answer(mine);
  expect(await hit).toMatchObject({ is: 'searched' });
  expect(reads()[0]?.input).toMatchObject({ agent: 'child' });
  f.host.reads.set('history.window', () => ({ is: 'reading', share: 0.25 }));
  const progress = ask(false, 'child');
  await answer(mine);
  await answer({ ...mine, owners: [org.B] });
  expect(await progress).toEqual(denied);
  const pending = ask();
  await answer(mine);
  await answer({ ...mine, standing: 'member' });
  expect(await pending).toEqual(denied);
});

it('refuses a member, a provisional, another member, and a live engine under the same floor before reading history', async () => {
  const { f, ask, answer, reads } = await setup();
  for (const bad of [{ ...missing, standing: 'member' }, { ...final, record: 'provisional' }, { ...final, owners: ['@machine', org.B] }, { ...missing, named: [org.B] }, { ...missing, record: 'unread' }]) {
    const start = performance.now();
    const result = ask();
    await answer(bad);
    expect(await result).toEqual(denied);
    expect(performance.now() - start).toBeGreaterThanOrEqual(235);
  }
  f.host.add('resuming', session);
  const held = ask();
  await answer(final);
  expect(await held).toEqual(denied);
  expect(reads()).toEqual([]);
});

it('an older sminos does not make a dropped record unowned', async () => {
  const { ask, reads, s } = await setup({ older: true });
  const start = performance.now();
  expect(await ask()).toEqual(denied);
  expect(performance.now() - start).toBeGreaterThanOrEqual(235);
  expect(reads()).toEqual([]);
  expect(s.received.some(m => m.t === 'ownership?')).toBe(false);
});

it.each(['rejoin', 'owner', 'engine'])('a %s change during packing withholds the read', async change => {
  const { f, s, ask, answer } = await setup();
  let changed = false;
  packing.run = async () => {
    if (changed) return;
    changed = true;
    if (change === 'rejoin') {
      s.send({ t: 'member', ...laneAMember({ session, owners: [org.A] }) });
      await until(() => !!f.endpoint.rl10.members.get(session), 'joined');
    } else if (change === 'owner') {
      const next = await successor(f.chain.at(-1)!, [org.a1], state => { state.machines[0]!.owners = [org.A,org.B]; });
      expect((await f.endpoint.parts!.org.adopt([next], [])).adopted).toBe(1);
    } else {
      f.host.add('again', session);
      f.host.relaunch('again');
      f.host.sessions.delete('again');
    }
  };
  const page = ask();
  await answer(final);
  expect(await page).toEqual(denied);
  expect(changed).toBe(true);
  if (change === 'rejoin') {
    expect(await ask(false, undefined, true)).toMatchObject({ is: 'window', session: { is: 'there', appSessionId: null } });
    expect(f.host.calls.filter(c => c.name === 'history.window').at(-1)?.input).not.toHaveProperty('ended');
  }
});

it('only authoritative endings; a launch, machine or earlier membership can rule out an unnamed record', () => {
  const can = (value: Ownership, alone = true) => mayReadEnded(value, org.A, name => alone && (name === undefined || name === 'my-other'));
  for (const reason of ['ended','continued','retire','replaced']) expect(can({ ...final, reason })).toBe(true);
  for (const reason of ['moved','unknown','']) expect(can({ ...final, reason })).toBe(false);
  for (const standing of ['unknown','running','member','elsewhere'] as const) expect(can({ ...missing, standing })).toBe(false);
  expect(can({ ...missing, named: [org.A], machines: ['my-other'] })).toBe(true);
  expect(can({ ...missing, machines: ['unknown'] })).toBe(false);
  expect(can({ ...missing, bound: true })).toBe(false);
  expect(can({ ...final, owners: [org.A, org.B] }, false)).toBe(true);
  expect(can({ ...final, owners: [org.A], record: 'provisional' })).toBe(false);
  expect(can({ ...final, named: [org.B] })).toBe(false);
  expect(can(final, false)).toBe(false);
});

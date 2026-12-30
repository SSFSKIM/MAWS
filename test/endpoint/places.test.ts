// RW10 X9: use the gate, real session ranks, direct RL2 handshake and, for terminal records, RL10.
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { laneAMember, makeOrg, openRemote, sminos, startEndpoint, stopAll, until, waitFor, type Fixture, type Remote, type Org } from './sub-harness';
import { ENGINE_PLACES_CAPABILITY } from '@shared/host/socket-protocol';
import { PLACES_CAPABILITY } from '@shared/graph/history-place';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(() => { packing.run = undefined; return stopAll(started); });

const packing = vi.hoisted(() => ({ run: undefined as undefined | (() => void) }));
vi.mock('org-protocol', async importOriginal => {
  const lib = await importOriginal<typeof import('org-protocol')>();
  return { ...lib, packMessage: async (...args: Parameters<typeof lib.packMessage>) => {
    const packed = await lib.packMessage(...args);
    packing.run?.();
    return packed;
  } };
});

const name = 'history.window';
const unavailable = { is: 'unavailable' };
const progress = { is: 'reading', share: 0.42 };
const windowOf = (conversation: string) => ({
  is: 'window', conversation, branch: 'b', before: null, after: 'edge', end: true, session: { is: 'there', appSessionId: 'app' },
  events: [{ kind: 'user.message', id: 'm', at: '2026-01-01T00:00:00Z', seq: null, sessionId: conversation, agentId: null, parentToolUseId: null,
    messageUuid: 'm', content: 'private'.repeat(10000), origin: null, isReplay: false, isSynthetic: false, bash: null }],
});
let n = 0;
async function ask(remote: Remote, of: object, agent?: string) {
  const id = 'window' + ++n;
  await remote.channel.send({ t: 'call', id, name, input: { of, from: { end: true }, maxBytes: 131072, ...(agent && { agent }) } });
  const reply = await waitFor(remote, m => m.t === 'result' && m.id === id, name);
  expect(reply.ok).toBe(true);
  return reply.output;
}

async function start() {
  const index = new Map<string, { engineSessionId: string; appSessionId: string; continuedFrom?: string[] }>([['e', { appSessionId: 'app', engineSessionId: 'e' }]]);
  const f = await startEndpoint(org, started, { sheetBindings: {
    ready: () => true,
    of: session => index.get(session) ?? null,
    conversationOf: (app: string) => [...index.values()].find(x => x.appSessionId === app)?.engineSessionId ?? null,
  } });
  const remote = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.light-opening'] });
  const calls = () => f.host.calls.filter(call => call.name === name);
  f.host.reads.set(name, () => progress);
  const grant = () => f.records.set({ session: 'e', lane: 'B', owners: [org.A], shares: [{ member: org.B, grade: 'view' }] }, 'app');
  return { f, index, remote, calls, grant };
}

it('renews an expired window at the same occurrence and never joins bytes from its replacement', async () => {
  const { f, remote, grant } = await start();
  grant();
  const command = 'history.result';
  const read = async (version?: string) => {
    const id = 'part' + ++n;
    await remote.channel.send({ t: 'call', name: command, id, input: { of: { conversation: 'e' }, branch: 'expired', item: { is: 'event', event: 'original', digest: 'a'.repeat(64) }, length: 4, offset: version ? 4 : 0, ...(version && { version }) } });
    return (await waitFor(remote, m => m.t === 'result' && m.id === id, command)).output;
  };
  let body = 'original';
  f.host.reads.set(command, (input) => {
    const { branch, item, version } = input as { branch?: string; item: { event: string }; version?: string };
    if (branch) return { is: 'stale' };
    if (item.event !== 'original' || (item as { digest?: string }).digest !== 'a'.repeat(64)) return { is: 'gone', why: 'absent' };
    return { is: 'part', bytes: 8, offset: version ? 4 : 0, length: 4, content: version ? 'tail' : 'head', truncated: !version, version: body };
  });
  const first = await read() as { version: string };
  expect(first).toMatchObject({ is: 'part', content: 'head' });
  expect(await read(first.version)).toMatchObject({ is: 'part', content: 'tail', version: first.version });
  body = 'different';
  expect(await read(first.version)).toEqual({ is: 'changed' });
});

it('authorizes every result part on its exact conversation, through publication, without following a handoff', async () => {
  const { f, remote, index, grant } = await start();
  const command = 'history.result';
  const read = async (conversation: string, version?: string) => {
    const id = 'part' + ++n;
    await remote.channel.send({ t: 'call', name: command, id, input: { of: { conversation }, item: { is: 'spill', toolUseId: 't' }, length: 4, offset: version ? 4 : 0, ...(version && { version }) } });
    return (await waitFor(remote, m => m.t === 'result' && m.id === id, command)).output;
  };
  const calls = () => f.host.calls.filter(c => c.name === command);
  f.host.reads.set(command, () => ({ is: 'part', bytes: 8, offset: 0, length: 4, content: 'head', truncated: true, version: 'file1' }));
  expect(await read('e')).toEqual(unavailable);
  grant();
  index.set('old', { appSessionId: 'app', engineSessionId: 'e', continuedFrom: ['old'] });
  expect(await read('old')).toEqual(unavailable);
  expect(calls()).toHaveLength(0);
  const first = await read('e') as { version: string };
  expect(first).toMatchObject({ is: 'part', content: 'head' });
  expect(first.version).not.toBe('file1');
  f.host.hold(command);
  const part = read('e', first.version);
  await until(() => calls().length === 2, 'a continuation reached the host');
  f.records.set({ session: 'e', lane: 'B', owners: [org.A], access: 'private' }, 'app');
  f.host.release(command);
  expect(await part).toEqual(unavailable);
  expect(await read('e', first.version)).toEqual(unavailable);
  expect(calls()).toHaveLength(2);
});

it('admits only one Find per device and conversation; rechecks view and the engine at the send', async () => {
  const { f, remote, grant } = await start();
  const search = 'history.find';
  const find = async (of = { conversation: 'e' } as object) => {
    const id = 'find' + ++n;
    await remote.channel.send({ t: 'call', id, name: search, input: { of, from: { end: true }, direction: 'earlier', words: 'key' } });
    return (await waitFor(remote, m => m.t === 'result' && m.id === id, search)).output;
  };
  const calls = () => f.host.calls.filter(call => call.name === search);
  const answer = { is: 'searched', conversation: 'e', match: null, branch: 'b', next: 'edge', share: 1, done: true };
  f.host.reads.set(search, () => answer);
  expect(remote.channel.peer.capabilities).toContain('rl2.places.find');
  expect(await find()).toEqual(unavailable);
  expect(calls()).toHaveLength(0);
  grant();
  f.host.hold(search);
  const pending = find();
  await until(() => calls().length > 0, 'first Find entered');
  expect(await find({ appSessionId: 'app' })).toEqual(unavailable);
  expect(calls()).toHaveLength(1);
  f.records.set({ session: 'e', lane: 'B', owners: [org.A], access: 'private' });
  f.host.release(search);
  expect(await pending).toEqual(unavailable);
  grant();
  expect(await find()).toEqual(answer);
  f.host.reads.set(search, () => ({ ...answer, conversation: 'other' }));
  expect(await find()).toEqual(unavailable);
  const lists = f.services.engineHostLists;
  f.services.engineHostLists = cap => cap !== 'engine.places.find' && lists(cap);
  const older = await openRemote(f, org.c1, org.C);
  expect(older.channel.peer.capabilities).not.toContain('rl2.places.find');
  expect(older.channel.peer.capabilities).toContain(PLACES_CAPABILITY);
  expect(await find()).toEqual(unavailable);
  expect(calls()).toHaveLength(3);
});

it('offers ended history separately from the earlier reader of live conversations', async () => {
  const { remote, f } = await start();
  expect(remote.channel.peer.capabilities).toContain('rl2.places.ended');
  const lists = f.services.engineHostLists;
  f.services.engineHostLists = cap => cap !== 'engine.places.ended' && lists(cap);
  const older = await openRemote(f, org.c1, org.C);
  expect(older.channel.peer.capabilities).toContain(PLACES_CAPABILITY);
  expect(older.channel.peer.capabilities).not.toContain('rl2.places.ended');
});

it('offers places only with this reader, and treats an engine downgrade on the same link as unavailable', async () => {
  const { f, remote, calls, grant } = await start();
  expect(remote.channel.peer.capabilities).toContain(PLACES_CAPABILITY);
  grant();
  const lists = f.services.engineHostLists;
  f.services.engineHostLists = cap => cap !== ENGINE_PLACES_CAPABILITY && lists(cap);
  expect(await ask(remote, { conversation: 'e' })).toEqual(unavailable);
  expect(calls()).toEqual([]);
  const older = await openRemote(f, org.c1, org.C);
  expect(older.channel.peer.capabilities).not.toContain(PLACES_CAPABILITY);
});

it('is offered by a machine at rest, whose index and host an ask takes up, and answers nothing of a host that turns out older', async () => {
  let loaded = false;
  const f = await startEndpoint(org, started, { sheetBindings: { ready: () => loaded, of: () => ({ appSessionId: 'app', engineSessionId: 'e' }) } });
  let running: 'none' | 'this build' | 'older' = 'none';
  f.services.engineHostLists = () => running === 'this build';
  f.services.engineHostOffers = () => running !== 'older';
  const { dispatch } = f.services;
  f.services.dispatch = (owner, command, ...rest) => {
    if (command === 'sheet.session') loaded = true;
    if (command === name && running === 'none') running = 'this build';
    return dispatch(owner, command, ...rest);
  };
  const remote = await openRemote(f, org.b1, org.B);
  expect(remote.channel.peer.capabilities).toContain(PLACES_CAPABILITY);
  expect(remote.channel.peer.capabilities).toContain('rl2.places.ended');
  f.records.set({ session: 'e', lane: 'B', owners: [org.A], shares: [{ member: org.B, grade: 'view' }] }, 'app');
  f.host.reads.set(name, () => progress);
  expect(await ask(remote, { conversation: 'e' })).toEqual(progress);
  expect(running).toBe('this build');
  f.host.reads.set(name, () => ((running = 'older'), progress));
  expect(await ask(remote, { conversation: 'e' })).toEqual(unavailable);
});

it('asks the host for the conversation it authorized and no other, whatever the peer sends', async () => {
  const { remote, index, calls, grant } = await start();
  grant();
  index.set('old', { appSessionId: 'app', engineSessionId: 'e', continuedFrom: ['old'] });
  for (const of of [{ conversation: 'e' }, { conversation: 'e', exact: true }, { conversation: 'old' }, { appSessionId: 'app' }]) expect(await ask(remote, of)).toEqual(progress);
  expect(calls().map((call) => (call.input as { of: unknown }).of)).toEqual(Array(4).fill({ conversation: 'e', exact: true }));
});

it('judges an app session on its engine id before even progress; no record or only list gives nothing', async () => {
  const { f, remote, index, calls, grant } = await start();
  const of = { conversation: 'e' };
  expect(await ask(remote, of)).toEqual(unavailable);
  expect(await ask(remote, { conversation: 'unknown' })).toEqual(unavailable);
  f.records.set({ session: 'e', lane: 'B', owners: [org.A], shares: [{ member: org.B, grade: 'list' }] });
  expect(await ask(remote, of)).toEqual(unavailable);
  expect(await ask(remote, { appSessionId: 'app' }, 'worker')).toEqual(unavailable);
  expect(calls()).toEqual([]);
  grant();
  expect(await ask(remote, { appSessionId: 'app' }, 'worker')).toEqual(progress);
  expect(calls()[0]).toMatchObject({ owner: 'engine-host', input: { of, agent: 'worker' } });
  index.set('old', { appSessionId: 'app', engineSessionId: 'e' });
  expect(await ask(remote, { conversation: 'old' })).toEqual(unavailable);
  index.set('old', { appSessionId: 'app', engineSessionId: 'e', continuedFrom: ['old'] });
  expect(await ask(remote, { conversation: 'old' })).toEqual(progress);
  expect(calls().at(-1)?.input).toMatchObject({ of });
  f.host.reads.set(name, () => ({ is: 'gone', why: 'rewound' }));
  expect(await ask(remote, { appSessionId: 'app' })).toEqual({ is: 'gone', why: 'not-here' });
});

it('withholds a prepared page, progress, and an answer on a different conversation even if view holds again', async () => {
  const { f, remote, calls, grant, index } = await start();
  grant();
  f.host.hold(name);
  const answer = ask(remote, { conversation: 'e' });
  await until(() => calls().length === 1, 'read admitted');
  f.records.set({ session: 'e', lane: 'B', owners: [org.A], access: 'private' });
  grant();
  f.host.release(name);
  expect(await answer).toEqual(unavailable);
  f.host.reads.set(name, () => windowOf('other'));
  expect(await ask(remote, { conversation: 'e' })).toEqual(unavailable);
  f.host.reads.set(name, () => windowOf('e'));
  expect(await ask(remote, { conversation: 'e' })).toMatchObject({ is: 'window', conversation: 'e' });
  let packed = false;
  packing.run = () => {
    packed = true;
    index.set('e', { appSessionId: 'another', engineSessionId: 'e' });
  };
  expect(await ask(remote, { conversation: 'e' })).toEqual(unavailable);
  expect(packed).toBe(true);
});

it('ranks a terminal on its own record, not the app record; a new launch invalidates progress', async () => {
  const { f, remote, grant, calls } = await start();
  grant();
  const terminal = (launch: string, access: string) => laneAMember({ session: 'e', launch, access, owners: [org.A] });
  const s = await sminos(f, [terminal('one', 'private')]);
  expect(await ask(remote, { conversation: 'e' })).toEqual(unavailable);
  expect(calls()).toEqual([]);
  const change = async (launch: string) => {
    s.send({ t: 'member', ...terminal(launch, 'org-view') });
    await until(() => f.endpoint.rl10.members.get('e')?.launch === launch, 'new launch recorded');
  };
  await change('two');
  expect(await ask(remote, { conversation: 'e' })).toEqual(progress);
  f.host.hold(name);
  const result = ask(remote, { conversation: 'e' }, 'worker');
  await until(() => calls().length === 2, 'read admitted');
  await change('three');
  f.host.release(name);
  expect(await result).toEqual(unavailable);
});

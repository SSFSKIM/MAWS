// RW10 G2 (src/shared/sessions/waking.ts): a person's Send that starts a session on this machine, as one operation: what a
// second copy, a question in between, a lost right and a session that is another by now make of it.
import { afterEach, beforeAll, expect, it } from 'vitest';
import type { Action } from 'org-protocol';
import type { WakePressed } from '@shared/host/op-waited';
import { act, done, makeOrg, openRemote, startEndpoint, stopAll, until, waitFor, type Fixture, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(() => stopAll(started));

const id = 'rest';
const session = 'eng-rest';
const own = { lane: 'B' as const, session, owners: ['@machine'], access: 'listed' as const, shares: [], policyRev: 1 };

async function fixture(wakePressed: WakePressed) {
  const f = await startEndpoint(org, started);
  const r = await openRemote(f, org.a1, org.A);
  f.spine.set(id, session, { appId: id, archived: false });
  f.records.set(own, id);
  let woken = 0;
  f.services.wakePressed = async (...args) => {
    const why = await wakePressed(...args);
    if (why === null) f.host.add(id, session);
    woken += 1;
    return why;
  };
  const sent = () => f.host.calls.filter((c) => c.name === 'host.op').map((c) => (c.input as { name: string; input: unknown }).name);
  const action = (args: Record<string, unknown> = {}) => r.device.action({ machine: f.ref, action: 'session.send.waking', args: { appSessionId: id, conversation: session, content: 'wake up', ...args } });
  return { f, r, action, sent, woken: () => woken };
}
async function send(r: Remote, a: Action) {
  const from = r.inbox.length;
  const ack = await act(r, a);
  return ack === 'ok' ? done(r, a, from) : ack;
}
const query = async (r: Remote, a: Action) => {
  const from = r.inbox.length;
  await r.channel.send({ t: 'query', opId: a.opId, opCreated: a.opCreated, executor: 'engine-host' });
  return waitFor(r, (m) => m.t === 'queried' && m.opId === a.opId, 'the answer to the question', from);
};
const SENT = { state: 'done', result: { messageUuid: null, disposition: 'queued', queueId: expect.any(String) } };

it('wakes and sends under one id: a question meanwhile is in progress, a second copy wakes nothing and sends nothing', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { r, action, sent, woken } = await fixture(async () => (await gate, null));
  const a = action();
  const first = send(r, a);
  await until(async () => ((await query(r, a)).state === 'in-progress' ? true : null), 'the send in progress');
  release();
  expect(await first).toEqual(SENT);
  expect(await send(r, r.device.reseal(a))).toEqual(SENT);
  expect(woken()).toBe(1);
  expect(sent()).toEqual(['session.send']);
  expect(await query(r, a)).toMatchObject({ state: 'done', outcome: SENT });
});

it('what kept it from starting is the answer, and the id never came', async () => {
  const { f, r, action, sent } = await fixture(async (_id, _conversation, resume) => (resume ? null : { step: 'undelivered', why: 'stopped' }));
  const a = action();
  expect(await send(r, a)).toEqual({ state: 'done', result: { step: 'undelivered', why: 'stopped' } });
  expect(f.host.calls.some((c) => c.name === 'host.op')).toBe(false);
  expect(await query(r, a)).toMatchObject({ state: 'not-received' });
  expect(await send(r, action({ resume: true }))).toEqual(SENT);
  expect(sent()).toHaveLength(1);
});

it('once it was said that it never came, a copy still on its way starts nothing', async () => {
  const { r, action, woken } = await fixture(async () => null);
  const a = action();
  expect(await query(r, a)).toMatchObject({ state: 'not-received' });
  expect(await send(r, a)).toBe('tombstoned');
  expect(woken()).toBe(0);
});

it('another conversation starts nothing; a right taken away while it starts keeps the words back', async () => {
  const { f, r, action, sent, woken } = await fixture(async () => {
    f2.records.set({ ...own, owners: [org.B], access: 'private', policyRev: 2 }, id);
    return null;
  });
  const f2 = f;
  expect(await send(r, action({ conversation: 'eng-before' }))).toEqual({ state: 'done', result: { step: 'undelivered', why: 'moved' } });
  expect(woken()).toBe(0);
  expect(await send(r, action())).toEqual({ state: 'done', result: { step: 'undelivered', why: 'busy' } });
  expect(sent()).toEqual([]);
});

it('a slash command takes the grade it takes as a Send', async () => {
  const { f, r, action, woken } = await fixture(async () => null);
  f.records.set({ ...own, owners: [org.B], shares: [{ to: org.A, grade: 'converse' }] } as never, id);
  expect(await send(r, action({ content: '/compact' }))).toBe('grade');
  expect(woken()).toBe(0);
});

it('a copy starts nothing after its machine’s ledger said, before a restart, that it never came', async () => {
  const { f, r, action, woken } = await fixture(async () => null);
  const a = action();
  await f.host.dispatch('engine-host', 'host.opQuery', { opId: a.opId, opCreated: a.opCreated, tombstoneIfAbsent: true });
  expect(await send(r, a)).toEqual({ state: 'refused', reason: 'tombstoned' });
  expect(woken()).toBe(0);
});

it('a steer keeps when it was to be read', async () => {
  const { f, r, action } = await fixture(async () => null);
  f.host.handlers.set('session.steer', () => ({ messageUuid: null }));
  for (const steer of ['now', 'next']) await send(r, action({ steer }));
  expect(f.host.calls.filter((c) => c.name === 'host.op').map((c) => (c.input as { name: string; input: unknown })).map(({ name, input }) => [name, (input as { priority?: unknown }).priority])).toEqual([['session.steer', 'now'], ['session.steer', 'next']]);
});

it('an act sealed for a launch whose process has ended is refused, its row still there', async () => {
  const { f, r } = await fixture(async () => null);
  const row = f.host.add(id, session);
  const status = f.host.status.bind(f.host);
  f.host.status = (s) => ({ ...status(s), process: 'exited' });
  const a = r.device.action({ machine: f.ref, action: 'session.setModel', session: id, context: { lane: 'B', launchId: row.launchId, engineSessionId: session }, args: { appSessionId: id, model: 'opus' } } as never);
  expect(await send(r, a)).toBe('context');
  expect(f.host.calls.some((c) => c.name === 'host.op')).toBe(false);
});

it('an older app restores no files: it can’t say where the conversation stood', async () => {
  const { f, r } = await fixture(async () => null);
  const row = f.host.add(id, session);
  const uuid = '11111111-1111-4111-8111-111111111111';
  f.host.handlers.set('session.rewindFiles', () => ({ ok: true, enabled: true, message: null, dryRun: true, changedFiles: [], insertions: 0, deletions: 0, skippedLinks: null }));
  const restore = (args: Record<string, unknown>) => send(r, r.device.action({ machine: f.ref, action: 'session.rewindFiles', session: id, context: { lane: 'B', launchId: row.launchId, engineSessionId: session }, args: { appSessionId: id, userMessageUuid: uuid, ...args } } as never));
  expect(await restore({ dryRun: false })).toMatchObject({ state: 'done', result: { ok: false, message: expect.stringMatching(/^Update MAWS on this Mac/) } });
  expect(f.host.calls.some((c) => c.name === 'host.op')).toBe(false);
  for (const args of [{ dryRun: true }, { dryRun: false, point: { name: 'last', mark: 'm' } }]) expect(await restore(args)).toMatchObject({ state: 'done', result: { ok: true } });
});

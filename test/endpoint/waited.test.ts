import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it } from 'vitest';
import type { Action } from 'org-protocol';
import { act, done, makeOrg, openRemote, startEndpoint, stopAll, until, waitFor, type Fixture, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => { org = await makeOrg(); });
afterEach(() => stopAll(started));

const id = 'wait';
const session = 'eng-wait';
const own = { lane: 'B' as const, session, owners: ['@machine'], access: 'listed' as const, shares: [], policyRev: 1 };
const point = { name: 'branch', mark: 'last-row' };

async function fixture() {
  const f = await startEndpoint(org, started);
  const r = await openRemote(f, org.a1, org.A);
  f.spine.handle('session.point', () => point);
  function record() {
    f.spine.set(id, session, { appId: id, archived: false });
    f.records.set(own, id);
  }
  async function stated() {
    const key = 'state-' + r.inbox.length;
    await r.channel.send({ t: 'call', id: key, name: 'endpoint.stated', input: { sessions: [{ lane: 'B', id }] } });
    const response = await waitFor(r, (m) => m.t === 'result' && m.id === key, 'what the machine states');
    expect(response.ok).toBe(true);
    return (response.output as { stated: { standing: { yours: boolean; mark: string } }[] }).stated[0];
  }
  const action = (standing: string, text = 'my delayed message') => r.device.action({ machine: f.ref, action: 'session.send.waited',
    args: { appSessionId: id, text, point, standing, until: Date.now() + 900000, by: 47 } });
  return { f, r, record, stated, action };
}

async function send(r: Remote, a: Action) {
  const from = r.inbox.length;
  const ack = await act(r, a);
  return ack === 'ok' ? done(r, a, from) : ack;
}

it('a cold machine with no records cannot say not yours or revoke the words; a known session without view can', async () => {
  const { f, r, record, stated, action } = await fixture();
  expect(await stated()).toBeNull();
  expect(await send(r, action('mark'))).toBe('unavailable');
  f.spine.set(id, session, { appId: id, archived: false });
  expect(await stated()).toBeNull();
  expect(await send(r, action('mark'))).toBe('unavailable');
  record();
  f.records.set({ ...own, owners: [org.B], access: 'private' }, id);
  expect(await stated()).toMatchObject({ standing: { yours: false } });
});

it('a share there and back or text that names a command starts no process', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  const before = await stated();
  expect(before).toMatchObject({ waits: true, conversation: point, standing: { yours: true } });
  const mark = before!.standing.mark;
  f.records.set({ ...own, policyRev: 3 }, id);
  expect(await send(r, action(mark))).toEqual({ state: 'done', result: { outcome: 'not-sent', why: 'standing' } });
  expect(await send(r, action(mark, ' /clear'))).toMatchObject({ state: 'failed', error: { code: 'invalid_input' } });
  expect(f.host.calls.filter((c) => c.name === 'host.op')).toHaveLength(0);
});

it('a query through a slow wake writes no tombstone; the host gets one claim under a fresh look, no words in the ledger', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  let wake = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  f.services.wakeWaited = async (app, engine, wait, look) => {
    wake++;
    await gate;
    if (wait === 'ready' || wait.point.name !== point.name) return 'moved';
    const why = (await look())();
    if (why) return why;
    f.host.add(app, engine);
    return null;
  };
  const sent: unknown[] = [];
  f.host.handlers.set('session.send.waited', (input) => {
    sent.push(input);
    return { outcome: 'sent', messageUuid: 'reply' };
  });
  const a = action((await stated())!.standing.mark);
  const result = send(r, a);
  await until(() => wake > 0 ? true : null, 'wake');
  await r.channel.send({ t: 'query', opId: a.opId, opCreated: a.opCreated, executor: 'engine-host' });
  const status = await waitFor(r, (m) => m.t === 'queried' && m.opId === a.opId, 'the answer during the wake');
  expect(status.state).toBe('in-progress');
  const second = await openRemote(f, org.a1, org.A);
  expect(await send(second, r.device.reseal(a))).toEqual({ state: 'in-progress' });
  release();
  expect(await result).toEqual({ state: 'done', result: { outcome: 'sent', messageUuid: 'reply' } });
  f.host.sessions.clear();
  expect(await send(second, r.device.reseal(a))).toEqual({ state: 'done', result: { outcome: 'sent', messageUuid: 'reply' } });
  expect(wake).toBe(1);
  expect(sent).toHaveLength(1);
  expect((sent[0] as { by: number }).by).toBeGreaterThan(47);
  expect(readFileSync(join(f.services.machine.stateDir, 'host-ops.jsonl'), 'utf8')).not.toContain('my delayed message');
});

it('a share made and taken back during preparation spoils the synchronous launch decision', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  const mark = (await stated())!.standing.mark;
  let checked = false;
  f.services.wakeWaited = async (_app, _engine, _wait, look) => {
    const step = await look();
    f.records.set({ ...own, policyRev: 3 }, id);
    checked = true;
    return step();
  };
  expect(await send(r, action(mark))).toEqual({ state: 'done', result: { outcome: 'not-sent', why: 'again' } });
  expect(checked).toBe(true);
  expect(f.host.calls.some((c) => c.name === 'host.op')).toBe(false);
});

it('a ready engine still finishing its service start receives no claim', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  f.host.add(id, session);
  f.services.wakeWaited = async (_app, _engine, wait) => wait === 'ready' ? 'again' : 'moved';
  expect(await send(r, action((await stated())!.standing.mark))).toEqual({ state: 'done', result: { outcome: 'not-sent', why: 'again' } });
  expect(f.host.calls.some((c) => c.name === 'host.op')).toBe(false);
});

it('a waited query retries missing placement or ownership but accepts a real loss of view', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  f.host.add(id, session);
  f.services.wakeWaited = async () => null;
  f.host.handlers.set('session.send.waited', () => ({ outcome: 'sent', messageUuid: 'reply' }));
  const a = action((await stated())!.standing.mark);
  expect(await send(r, a)).toMatchObject({ state: 'done', result: { outcome: 'sent' } });
  async function query() {
    const from = r.inbox.length;
    await r.channel.send({ t: 'query', opId: a.opId, opCreated: a.opCreated, executor: 'engine-host' });
    return waitFor(r, (m) => m.t === 'queried' && m.opId === a.opId, 'the result of the waited send', from);
  }
  f.records.map.delete(session);
  expect(await query()).toMatchObject({ state: 'unavailable' });
  f.spine.records.delete(id);
  f.host.sessions.clear();
  expect(await query()).toMatchObject({ state: 'unavailable' });
  record();
  expect(await query()).toMatchObject({ state: 'done', outcome: { result: { outcome: 'sent' } } });
  f.records.set({ ...own, owners: [org.B], access: 'private' }, id);
  let linked = false;
  Object.assign(f.records, { linked: () => linked });
  expect(await query()).toMatchObject({ state: 'unavailable' });
  linked = true;
  expect(await query()).toMatchObject({ state: 'refused', reason: 'grade' });
});

it('a running session needs no launch and a host that cannot check a waited send gets nothing', async () => {
  const { f, r, record, stated, action } = await fixture();
  record();
  f.host.add(id, session);
  f.services.wakeWaited = async () => null;
  const mark = (await stated())!.standing.mark;
  f.host.handlers.set('session.send.waited', () => ({ outcome: 'not-sent', why: 'moved' }));
  expect(await send(r, action(mark))).toEqual({ state: 'done', result: { outcome: 'not-sent', why: 'moved' } });
  f.services.engineHostLists = () => false;
  f.host.upstream(true);
  expect(await stated()).not.toHaveProperty('waits');
  expect(await send(r, action(mark))).toEqual({ state: 'refused', reason: 'unavailable' });
  expect(f.host.calls.filter((c) => c.name === 'host.op')).toHaveLength(1);
});

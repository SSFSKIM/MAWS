// A newer device against an endpoint without the sheet (the question sheet's C6.1,
// docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P8's third peer, N20, A16): this build with
// `rl2.sheet` withheld (the older-endpoint switch, MAWS_E2E_ENDPOINT_WITHOUT) behaves, to a device, as a build that has
// none of it, but for the feed's name, which it refuses where an older build would close the channel. A device that
// lists the name and asks through `sheetOffered` sends nothing of the sheet there; its attention feed comes in today's
// shapes; today's question and permission paths answer as before. Told to send regardless, each of the sheet's names
// and the `sheet` feed are `not-offered`. Over a real sealed channel.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { validateEventPayload } from '@shared/ipc/validate';
import { SheetDevice } from '../support/sheet-device';
import { act, done, laneAMember, makeOrg, openRemote, PROJECT, sminos, snapshot, startEndpoint, stopAll, waitFor, type Fixture, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const RUN = '5eed0000-0000-4000-8000-0000000000c1';
const TERMINAL = '5eed0000-0000-4000-8000-0000000000c2';
const AT = '2026-11-28T10:00:00.000Z';
const sheetAtt = (appSessionId: string, session: string, q = 'q1') => ({ id: `sheet:${session}:${q}`, appSessionId, sessionId: session, kind: 'async_input', request: { requestId: q, toolUseId: `call-${q}`, taskId: null, agentId: null }, summary: 'Which one?', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null });

/** This build with `rl2.sheet` withheld; a MAWS-run session the machine's owners own with B converse, its binding in the index. */
async function olderEndpoint(): Promise<Fixture> {
  const index = new Map<string, { appSessionId: string }>();
  const f = await startEndpoint(org, started, {
    env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.sheet' },
    sheetBindings: { ready: () => true, of: (session) => index.get(session) ?? null },
  });
  const s = f.host.add('app-r', RUN);
  f.spine.set('app-r', s.engineSessionId, { appId: 'app-r' });
  f.records.set({ lane: 'B', session: RUN, owners: ['@machine'], shares: [{ member: org.B, grade: 'converse' }] }, 'app-r');
  index.set(RUN, { appSessionId: 'app-r' });
  f.spine.handle('sheet.session', (input) => ({ placement: index.get((input as { session?: string }).session ?? '') ?? null }));
  return f;
}

const SHEET_CALLS: Array<[string, unknown]> = [
  ['sheet.view', { session: RUN }],
  ['sheet.lookup', { session: RUN, keys: [], ids: [] }],
  ['sheet.body', { session: RUN, of: { ref: 'r1' } }],
  ['sheet.list', {}],
];

describe('a device that lists `rl2.sheet` against an endpoint that does not (the question sheet’s C6.1)', () => {
  it('reads no `rl2.sheet` in the endpoint’s `h2`, and through `sheetOffered` sends nothing of the sheet', async () => {
    const f = await olderEndpoint();
    const b = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.sheet'] });
    expect(b.channel.peer.capabilities).not.toContain('rl2.sheet');
    expect(b.channel.peer.capabilities).toContain('rl2.feeds');
    const device = new SheetDevice(b.device, b.channel, f.ref);
    expect(device.offered).toBe(false);
    for (const [name, input] of SHEET_CALLS) expect(await device.call(name, input), name).toEqual({ ok: false, code: 'not-offered' });
    expect((await device.put(RUN, [])).ack).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(await device.subscribe()).toEqual({ t: 'ended', reason: 'not-offered' });
    expect(device.sent).toEqual({ calls: 0, acts: 0, queries: 0, subs: 0 });
    expect(f.host.calls.filter((c) => c.name.startsWith('sheet.'))).toEqual([]);
  });

  it('sends its attention feed in today’s shapes, a sheet item among them, read through `attention.changed`’s schema', async () => {
    const f = await olderEndpoint();
    const items = new Map<string, unknown[]>([['app-r', [sheetAtt('app-r', RUN)]]]);
    f.spine.handle('attention.list', () => [...items.values()].flat());
    const b = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.sheet'] });
    const from = b.inbox.length;
    await b.channel.send({ t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit: 4 * 1024 * 1024 });
    expect((await snapshot(b, 'att', from)).body).toEqual([sheetAtt('app-r', RUN)]);
    const next = [sheetAtt('app-r', RUN), sheetAtt('app-r', RUN, 'q2')];
    items.set('app-r', next);
    f.host.emitMachine('attention.changed', { appSessionId: 'app-r', items: next, silent: [`sheet:${RUN}:q2`] });
    const change = await waitFor(b, (m) => m.sub === 'att' && m.t === 'ev', 'the change', from);
    expect(change.body).toEqual({ appSessionId: 'app-r', items: next });
    expect(validateEventPayload('attention.changed', change.body).ok).toBe(true);
    expect(f.host.calls.filter((c) => c.name === 'attention.snapshot')).toEqual([]);
  });

  it('answers a question and a permission pending on a MAWS-run session, and a terminal session’s question, as before', async () => {
    const f = await olderEndpoint();
    f.host.request('app-r', 'question', 'rq-q');
    f.host.request('app-r', 'permission', 'rq-p');
    const s = await sminos(f, [laneAMember({ session: TERMINAL, shares: [{ member: org.B, grade: 'converse' }] })]);
    const [a, b] = [await openRemote(f, org.a1, org.A, { capabilities: ['rl2.sheet'] }), await openRemote(f, org.b1, org.B, { capabilities: ['rl2.sheet'] })];
    const context = { lane: 'B' as const, launchId: f.host.sessions.get('app-r')!.launchId, engineSessionId: RUN };
    const answer = (r: Remote, requestId: string, given: Record<string, unknown>) => r.device.action({ machine: f.ref, action: 'session.answer', session: 'app-r', context, args: { appSessionId: 'app-r', requestId, answer: given } });
    const question = answer(b, 'rq-q', { kind: 'question', answers: { 'Which way?': 'left' } });
    expect(await act(b, question)).toBe('ok');
    await done(b, question);
    const permission = answer(a, 'rq-p', { kind: 'permission', decision: 'allow', scope: 'once' });
    expect(await act(a, permission)).toBe('ok');
    await done(a, permission);
    expect(f.host.calls.filter((c) => c.name === 'host.op').map((c) => (c.input as { name: string }).name)).toEqual(['session.answer', 'session.answer']);
    // the terminal session's question, through sminos's ledger
    const terminal = b.device.action({ machine: f.ref, action: 'sminos.answer', session: TERMINAL, context: { lane: 'A', session: TERMINAL, launch: 'L1' }, args: { session: TERMINAL, digest: { session: TERMINAL, request: 'rq-t' }, answers: { 'Which?': 'A' } } });
    const acked = act(b, terminal);
    await s.next((x) => x.t === 'query' && x.opId === terminal.opId, 'the admission query');
    s.send({ t: 'queried', opId: terminal.opId, state: 'not-received' });
    expect(await acked).toBe('ok');
    const rpc = (await s.next((x) => x.t === 'rpc' && (x.rpc as { opId?: string }).opId === terminal.opId, 'the rpc')).rpc as Record<string, unknown>;
    expect(rpc).toMatchObject({ rpc: 'answer', member: org.B });
    s.send({ t: 'rpc-result', project: PROJECT, opId: terminal.opId, nonce: terminal.nonce, outcome: { state: 'done', result: {} } });
    expect(await done(b, terminal)).toEqual({ state: 'done', result: {} });
  });

  it('told to send regardless, is answered `not-offered` for each of the five names and the `sheet` feed', async () => {
    const f = await olderEndpoint();
    const b = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.sheet'] });
    const device = new SheetDevice(b.device, b.channel, f.ref);
    device.regardless = true;
    for (const [name, input] of SHEET_CALLS) expect(await device.call(name, input), name).toEqual({ ok: false, code: 'not-offered' });
    expect((await device.put(RUN, [])).ack).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(await device.subscribe()).toEqual({ t: 'ended', reason: 'not-offered' });
    expect(device.sent).toEqual({ calls: 4, acts: 1, queries: 0, subs: 1 });
    // the channel stays open: a build older than the name would have closed it on the `sub`
    expect(await device.call('sheet.view', { session: RUN })).toEqual({ ok: false, code: 'not-offered' });
    expect(f.host.calls.filter((c) => c.name.startsWith('sheet.'))).toEqual([]);
  });
});

// RW10 G10: a side thread asked for from another machine, by the right a fork takes (fork-row.test.ts has that one's rules):
// the machine's owners, who view the chat, signed, held to the machine's ceiling where it is allocated, and once however
// often it is asked for. Through the real gate, the services' own handlers over a real index and session service. A
// comment's picture comes as itself; a path is never taken.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { keyId, signRecord, SIGNING_DOMAINS, type Action, type Grant } from 'org-protocol';
import { anchoredMessage } from '@shared/anchor/message';
import type { AppSessionId } from '@shared/graph/ids';
import { registerIndexHandlers } from '../../src/services/index/register';
import { registerSessionServiceHandlers } from '../../src/services/sessions/service-register';
import { sessionIdFor, summary } from '../support/index-fixture';
import { SessionHarness } from '../support/session-harness';
import { iso } from './org-fixtures';
import { act, done, makeOrg, openRemote, ORG, startEndpoint, stopAll, waitFor, type Fixture, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const harnesses: SessionHarness[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const h of harnesses.splice(0)) h.dispose();
});

const mode = (requested: string) => ({ requested, effective: requested, refusal: null }) as never;
const ANCHOR = { kind: 'artifact-element' as const, locator: '#title', label: 'Title' };
const COMMENT = { kind: 'comment', anchor: ANCHOR, text: 'Shorter', screenshot: null };
const PICTURE = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };

let sid = 0xa400;
async function machine(owners: string[] = ['@machine']): Promise<{ f: Fixture; h: SessionHarness; app: AppSessionId; engine: string }> {
  const f = await startEndpoint(org, started, { limits: { perSource: { burst: 100, perMinute: 6_000 }, overall: { burst: 100, perMinute: 6_000 } } });
  const h = await new SessionHarness({ aboveCeiling: (asked) => f.endpoint.aboveCeiling(asked) }).start();
  harnesses.push(h);
  registerIndexHandlers(h.index, f.spine.bus as never);
  registerSessionServiceHandlers(h.service, { register: f.spine.bus.register, intercept: () => () => {} } as never, 'index');
  const engine = sessionIdFor(sid++);
  h.trustDirectory(h.work);
  const { record } = h.index.sessions.upsertFromSummary(summary({ sessionId: engine, directory: h.work, customTitle: 'Studio plan' }));
  h.index.sessions.applyEngineStatus(record.appId, { permissionMode: mode('default') });
  h.writeTranscript(h.work, engine);
  f.records.set({ lane: 'B', session: engine, owners, shares: [] }, record.appId);
  return { f, h, app: record.appId, engine };
}

const open = (f: Fixture, r: Remote, app: AppSessionId, from: Record<string, unknown> = COMMENT): Promise<Action> => r.device.stepUp(r.device.action({ machine: f.ref, action: 'side.thread.open', args: { appSessionId: app, from } }));
async function run(r: Remote, action: Action): Promise<{ ack: string; outcome?: unknown }> {
  const from = r.inbox.length;
  const ack = await act(r, action);
  return ack === 'ok' ? { ack, outcome: await done(r, action, from) } : { ack };
}
const nothing = async ({ f, h }: { f: Fixture; h: SessionHarness }) => {
  expect(h.host.launches).toEqual([]);
  expect(await h.service.listIntents()).toEqual([]);
  expect(f.spine.claimed.filter((c) => c.name === 'side.thread.open')).toHaveLength(0);
};

describe('a side thread from another machine', () => {
  it('opens for an owner who views the chat, its picture as sent, with the chat’s lineage and no starter; asked for again it is that one', async () => {
    const { f, h, app, engine } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const action = await open(f, a, app, { ...COMMENT, picture: PICTURE, more: [{ anchor: ANCHOR, text: 'And bolder', screenshot: null }] });
    const ran = await run(a, action);
    expect(ran).toMatchObject({ ack: 'ok', outcome: { state: 'done', result: { status: 'starting' } } });
    const thread = (ran.outcome as { result: { appSessionId: AppSessionId } }).result.appSessionId;
    const record = h.index.sessions.get(thread)!; // there as it is answered: the asking window opens it
    expect(record).toMatchObject({ directory: h.work, lineage: { kind: 'side-thread', parentAppSessionId: app, openedBy: 'comment', anchor: ANCHOR } });
    expect(record.launchedBy).toBeUndefined();
    await h.settled(thread);
    expect(h.host.launches).toEqual([expect.objectContaining({ appSessionId: thread, permissionMode: 'default', resume: { sessionId: engine, fork: true } })]);
    const [{ content }] = h.host.calledWith('session.send') as unknown as { content: { type: string }[] }[];
    expect(content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PICTURE.data } }, { type: 'text', text: expect.stringContaining('And bolder') }]);
    // its answer was lost: the Mac asks about that one operation, and the act sent once more under it opens nothing
    const from = a.inbox.length;
    await a.channel.send({ t: 'query', opId: action.opId, opCreated: action.opCreated, executor: 'machine' });
    expect(await waitFor(a, (m) => m.t === 'queried' && m.opId === action.opId, 'the answer of the operation', from)).toMatchObject({ state: 'done', outcome: { state: 'done', result: { appSessionId: thread } } });
    expect(await act(a, action)).not.toBe('ok');
    expect(h.host.launches).toHaveLength(1);
    expect(h.host.calledWith('session.send').filter((c) => (c as { appSessionId: string }).appSessionId === app), 'the chat itself is left alone').toEqual([]);
  });

  it('continues a side question', async () => {
    const { f, h, app } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    const ran = await run(a, await open(f, a, app, { kind: 'btw', exchanges: [{ question: 'Which word?', response: 'ZEBRA' }], text: null }));
    const thread = (ran.outcome as { result: { appSessionId: AppSessionId } }).result.appSessionId;
    expect(h.index.sessions.get(thread)!.lineage).toMatchObject({ kind: 'side-thread', openedBy: 'btw' });
  });

  it('is refused unrun to who doesn’t own the machine, with a right to start sessions too, and to an owner who doesn’t view the chat', async () => {
    const theirs = await machine([org.B]);
    const a = await openRemote(theirs.f, org.a1, org.A);
    expect(await act(a, await open(theirs.f, a, theirs.app))).toBe('grade');
    await nothing(theirs);
    const ours = await machine();
    const b = await openRemote(ours.f, org.b1, org.B);
    expect(await act(b, await open(ours.f, b, ours.app))).toBe('owners-only');
    const body: Grant = { org: ORG, machine: ours.f.ref, machineKey: await keyId(ours.f.key.pub), member: org.B, rights: ['spawn'], version: 1, issued: iso(Date.now()) };
    await ours.f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
    expect(await act(b, await open(ours.f, b, ours.app))).toBe('owners-only');
    await nothing(ours);
  });

  it('is refused unsigned, in read-only mode, and where a comment names a file by its path', async () => {
    const m = await machine();
    const { f, app } = m;
    const a = await openRemote(f, org.a1, org.A);
    expect(await act(a, a.device.action({ machine: f.ref, action: 'side.thread.open', args: { appSessionId: app, from: COMMENT } }))).toBe('step-up');
    const screenshot = { path: '/Users/ada/Library/Application Support/MAWS/browser/crops/a.png', width: 2, height: 2 };
    for (const from of [{ ...COMMENT, screenshot }, { ...COMMENT, anchor: { ...ANCHOR, screenshot } }, { ...COMMENT, more: [{ anchor: ANCHOR, text: 'x', screenshot }] }]) {
      expect(await act(a, await open(f, a, app, from))).toBe('malformed');
    }
    f.endpoint.policy.set({ read_only: true });
    expect(await act(a, await open(f, a, app))).toBe('read-only');
    await nothing(m);
  });

  it('is held to the machine’s ceiling on the very record it copies the mode from', async () => {
    const { f, h, app } = await machine();
    f.endpoint.policy.set({ ceiling: 'acceptEdits' });
    h.index.sessions.applyEngineStatus(app, { permissionMode: mode('bypassPermissions') });
    const a = await openRemote(f, org.a1, org.A);
    expect(await run(a, await open(f, a, app))).toEqual({ ack: 'ok', outcome: { state: 'failed', error: { code: 'internal', message: expect.any(String), issues: { refusal: 'ceiling', mode: 'bypassPermissions' } } } });
    expect(h.host.launches).toEqual([]);
    expect(await h.service.listIntents()).toEqual([]);
    // a window of the machine itself has no ceiling
    expect(await h.service.openSideThread(app, COMMENT as never)).toMatchObject({ status: 'starting' });
  });
});

it('a picture reads in the message as this Mac’s own screenshot does', async () => {
  const { h, app } = await machine();
  const { appSessionId } = await h.service.openSideThread(app, { ...COMMENT, picture: PICTURE } as never);
  await h.settled(appSessionId);
  const [{ content }] = h.host.calledWith('session.send') as unknown as { content: unknown[] }[];
  expect(content.at(-1)).toEqual({ type: 'text', text: anchoredMessage({ anchor: ANCHOR, text: 'Shorter', destination: 'thread', screenshot: true }) });
});

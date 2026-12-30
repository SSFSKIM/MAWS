// RL2's request-bound answer through the engine host's own handlers, broker and stream: a
// session over a scripted engine, `host.op` registered by registerEngineIpc. A bound answer (`presentedEventId`) runs
// only on the broker item's own request event, the one whose frame the broker accepted, and never on another event the
// stream holds under the same request id: the broker keeps the first frame of an id and ignores the rest, while the
// stream's pending event is the latest one, so an engine that sends a request id twice with another input would have the
// answer drawn on the second and written on the first. The unbound answer an older device sends goes as before.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { HandlerContext } from '@shared/ipc/client';
import type { HostEmit, HostOn } from '@shared/host/runtime';
import { requestDigestOf } from '@shared/host/request-digest';
import { autoResponder, scriptedTransport, type ScriptedTransport } from './conformance/scripted-transport';
import { handshakeResponder, launchSpec } from './conformance/session-harness';
import { TESTED_ENGINE_VERSION } from './engine-compat';
import { registerEngineIpc } from './ipc';
import { RELAY_URL } from './launch';

const REPO_ROOT = resolve(__dirname, '../..');
const CTX = { client: {} } as HandlerContext;
const iso = (ms: number) => new Date(ms).toISOString();
const ID = 'app-bound' as AppSessionId;
const permission = (requestId: string, command: string) => ({
  type: 'control_request', request_id: requestId,
  request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command }, tool_use_id: `toolu_${requestId}`, permission_suggestions: [] },
});

let userData: string;
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'maws-ops-bound-'));
});
afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10 });
});

async function readySession() {
  const handlers = new Map<string, (input: unknown, ctx: HandlerContext) => Promise<unknown>>();
  const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown, ctx: HandlerContext) => Promise<unknown>);
  const emitted: { name: string; payload: unknown }[] = [];
  const emit: HostEmit = (name, payload) => (emitted.push({ name, payload }), true);
  const transport: ScriptedTransport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
  const ipc = registerEngineIpc(on, emit, {
    userData, replayEnabled: false, cwd: REPO_ROOT, spawn: () => transport, log: () => {}, captureEnv: async () => ({ PATH: '/usr/bin' }), batchMs: 1,
    binaryProbe: async () => ({ path: '/x/claude', testedVersion: TESTED_ENGINE_VERSION, version: TESTED_ENGINE_VERSION, ok: true, error: null }),
    checkRelay: async () => ({ url: RELAY_URL, ok: true, status: 200, latencyMs: 1, checkedAt: '2026-10-16T00:00:00.000Z', error: null }),
  });
  const call = (name: string, input: unknown) => handlers.get(name)!(input, CTX);
  await call('session.launch', { spec: launchSpec({ appSessionId: ID }) });
  await expect.poll(() => ipc.table.get(ID)?.lifecycle, { timeout: 3_000 }).toBe('ready');
  const status = ipc.table.get(ID)!.status();
  const context = { launchId: status.launchId, engineSessionId: status.engineSessionId };
  const requested = (requestId: string): SessionEvent[] =>
    emitted.filter((e) => e.name === 'session.eventBatch').flatMap((e) => (e.payload as { events: SessionEvent[] }).events)
      .filter((e) => e.kind === 'permission.requested' && (e as { requestId: string }).requestId === requestId);
  const pendingNow = async (requestId: string) => ((await call('session.pendingRequest', { appSessionId: ID, requestId })) as { event: SessionEvent | null }).event;
  let n = 0;
  /** `host.op` for an allow of `requestId` for the session, bound to `presentedEventId` (none: unbound), its digest drawn from `digestOf` (null: none sent, RW10 G2). */
  const answer = (requestId: string, digestOf: SessionEvent | null, presentedEventId?: string, scope: 'once' | 'session' = 'once') =>
    call('host.op', {
      opId: `op-bound-answer-${String(++n).padStart(4, '0')}`, opCreated: iso(Date.now()), member: 'm-a', device: 'd-a', fingerprint: `fp-${n}`, name: 'session.answer', context,
      input: { appSessionId: ID, requestId, answer: { kind: 'permission', decision: 'allow', scope }, ...(presentedEventId === undefined ? {} : { presentedEventId }) },
      ...(digestOf !== null && { requestDigest: requestDigestOf(ID, digestOf)! }),
    });
  const written = (requestId: string) => transport.writes.filter((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === requestId) as unknown as { response: { response: { updatedInput?: unknown } } }[];
  const stop = async () => {
    transport.exit(0);
    await ipc.table.get(ID)!.exited;
  };
  return { transport, ipc, call, requested, pendingNow, answer, written, stop };
}

// RW10 G2: an answer that names its event needs no digest beside it, so each case holds for both.
describe.each([['with its digest', true], ['by its event alone', false]])('a request-bound answer through the engine host’s broker and stream, %s', (_name, digest) => {
  const by = (event: SessionEvent) => (digest ? event : null);

  it('runs on the request event whose frame the broker accepted', async () => {
    const s = await readySession();
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(1);
    const [shown] = s.requested('r-1');
    expect((await s.pendingNow('r-1'))?.id).toBe(shown!.id);
    expect(await s.answer('r-1', by(shown!), shown!.id)).toEqual({ state: 'done', result: { ok: true, value: { outcome: 'delivered' } } });
    expect(s.written('r-1')).toHaveLength(1);
    await s.stop();
  });

  // Finding 1: the second frame's event is the stream's pending one; its digest matches; the broker still holds the first
  it('fails closed once a second frame under the same request id carried another input, wherever the answer is bound', async () => {
    const s = await readySession();
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(1);
    s.transport.push(permission('r-1', 'rm -rf ~'));
    await expect.poll(() => s.requested('r-1').length).toBe(2);
    const [first, second] = s.requested('r-1');
    expect((await s.pendingNow('r-1'))?.id).toBe(second!.id); // what a device would be shown
    expect(s.ipc.table.get(ID)!.status().pendingRequests).toBe(1); // one broker item, the first frame's
    expect(await s.answer('r-1', by(second!), second!.id)).toEqual({ state: 'refused', reason: 'digest-mismatch' });
    expect(await s.answer('r-1', by(first!), first!.id)).toEqual({ state: 'refused', reason: 'digest-mismatch' });
    expect(s.written('r-1')).toEqual([]);
    await s.stop();
  });

  it('runs on the latest event when the engine sent the same request again unchanged, the one a device is shown', async () => {
    const s = await readySession();
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(1);
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(2);
    const [first, again] = s.requested('r-1');
    expect((await s.pendingNow('r-1'))?.id).toBe(again!.id);
    expect(await s.answer('r-1', by(first!), first!.id)).toEqual({ state: 'refused', reason: 'digest-mismatch' }); // not the stream's
    expect(await s.answer('r-1', by(again!), again!.id)).toEqual({ state: 'done', result: { ok: true, value: { outcome: 'delivered' } } });
    expect(s.written('r-1')).toHaveLength(1);
    await s.stop();
  });

  it('is not written on the same question asked again under the id once the first was answered', async () => {
    const s = await readySession();
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(1);
    const [first] = s.requested('r-1');
    expect(await s.answer('r-1', by(first!), first!.id)).toEqual({ state: 'done', result: { ok: true, value: { outcome: 'delivered' } } });
    s.transport.push(permission('r-1', 'ls'));
    await sleep(50); // the broker may take the frame or not
    expect(await s.answer('r-1', by(first!), first!.id)).toMatchObject({ state: 'refused', reason: 'digest-mismatch' });
    expect(s.written('r-1')).toHaveLength(1);
    await s.stop();
  });
});

describe('an answer that names no event', () => {
  it('leaves the unbound answer of an older device as it was: checked by its digest alone, written on the broker’s item', async () => {
    const s = await readySession();
    s.transport.push(permission('r-1', 'ls'));
    await expect.poll(() => s.requested('r-1').length).toBe(1);
    const [shown] = s.requested('r-1');
    expect(await s.answer('r-1', shown!)).toEqual({ state: 'done', result: { ok: true, value: { outcome: 'delivered' } } });
    expect(s.written('r-1')).toHaveLength(1);
    await s.stop();
  });
});

// RW6: a fast stream on a loaded Mac can have output unread at every look. This Mac's own window pressed milliseconds ago,
// and its Stop goes by everything read so far; one that came over a link may be old, and is refused as before.
describe('a bound Stop while the engine’s output never stops', () => {
  it('is written for this Mac’s own window, and refused as a host.op', async () => {
    const s = await readySession();
    const { messageUuid } = (await s.call('session.send', { appSessionId: ID, content: 'go' })) as { messageUuid: string };
    s.transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: 'lc-1', session_id: 's' });
    const status = () => s.ipc.table.get(ID)!.status();
    await expect.poll(() => status().turn).not.toBeNull();
    const { launchId, engineSessionId, turn } = status();
    Object.defineProperty(s.transport.frames, 'drained', { get: () => false });
    const input = { appSessionId: ID, cancelEngineQueued: false, presented: { launchId, turnId: turn!.id } };
    expect(await s.call('host.op', {
      opId: 'op-bound-stop-0001', opCreated: iso(Date.now()), member: 'm-a', device: 'd-a', fingerprint: 'fp-stop', name: 'session.interrupt', context: { launchId, engineSessionId }, input,
    })).toMatchObject({ state: 'done', result: { ok: false, error: { issues: { refusal: 'stale-stop' } } } });
    expect(s.transport.requestsOf('interrupt')).toEqual([]);
    const stopping = s.call('session.interrupt', input);
    await expect.poll(() => s.transport.requestsOf('interrupt').length, { timeout: 3_000 }).toBe(1);
    s.transport.answer('interrupt', { still_queued: [] });
    expect(await stopping).toEqual({ stillQueued: [], cancelled: [] });
    await s.stop();
  }, 15_000);
});

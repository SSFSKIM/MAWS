import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, SessionId } from '@shared/graph/ids';
import { LaunchSpecSchema, type LaunchSpec } from '@shared/engine/launch-spec';
import { OPERATION_COMMANDS } from '@shared/engine/operations';
import type { EngineSessionStatus } from '@shared/engine/status';
import { createHostRuntime, HostCommandError, type HostEmit, type HostOn, type HostPort } from '@shared/host/runtime';
import { commands, type CommandInput, type CommandName, type CommandOutput, type EventName } from '@shared/ipc/schema';
import { C3_ENGINE_COMMANDS } from '@shared/ipc/schema/engine';
import { C3_SESSION_COMMANDS } from '@shared/ipc/schema/session';
import { validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import type { BinaryCheck } from './binary-info';
import { autoResponder, scriptedTransport, type ScriptedTransport } from './conformance/scripted-transport';
import { handshakeResponder, INIT_RESPONSE, scriptedSession } from './conformance/session-harness';
import { REQUEST_TIMEOUT_MS } from './controls';
import { ADOPTION_READ_WAIT_MS, bounded, DEADLINE_SHAPES, E8_DEADLINE_SHAPES, PRE_SPAWN_BOUND_MS, registerEngineIpc, type EngineIpcDeps } from './ipc';
import { REQUEST_TIMEOUT_MS as FORWARD_TIMEOUT_MS } from '@shared/host/host-supervisor'; // P5 O16 M4: a forwarded request's deadline
import { SHELL_CAPTURE_GRACE_MS, SHELL_CAPTURE_TIMEOUT_MS } from '@shared/host/shell-env'; // P5 O16 M4
import { MemoryAppendBudgetSpent } from './memory-append';
import { RELAY_URL } from './launch';
import { ENGINE_BIN, ENGINE_VERSION } from '../../test/support/engine-pin'; // W13
import { TESTED_ENGINE_VERSION } from './engine-compat';
// C11 start
import { createBinaryProbe } from './binary-info';
import { getBinaryConfig, launchSminosHome, setBinaryConfig, type LaunchPlan } from './launch';
// C11 end
import { LADDER_MS } from './session';
// C12 start
import { readFileSync } from 'node:fs';
import { ProcessTable } from './process-table';
// C12 end
import { FileSessionStateStore } from './store/file-session-state-store';
import { FsService, type InterestSource } from './fs/service'; // UX wave, ticket 777; perf-under-load M12: InterestSource
import { FsFileReader } from './fs/follow'; // perf-under-load M12's review: a slow read
import { SessionStream } from './session-stream'; // UX wave, ticket 777
import { DEBOUNCE_MS, SETTLE_MS } from './fs/watcher'; // UX wave, ticket 777
import { longTranscript, turnLines, LONG_DIR, LONG_SESSION } from '../../test/support/long-transcript'; // UX wave, ticket 777
import { oracleFollow } from '../../test/support/oracle-follow'; // the transcript index's oracle (B-14)
import { relayedRow } from '../../test/support/relayed-rows';
import { StoreFixture } from '../../test/support/store-fixture'; // UX wave, ticket 777
import { MemorySessionStateStore } from './store/memory-session-state-store';
// E1 start
import * as mawsSchema from '@shared/ipc/schema/maws';
import { MAWS_TOOL_NAMES, TOOL_ERRORS } from '@shared/maws/tools'; // E10; board ticket 421: MAWS_TOOL_NAMES
import { MAWS_DEADLINE_SHAPES } from './ipc';
// E1 end
// E3 start
import * as sideSchema from '@shared/ipc/schema/side';
import { SIDE_DEADLINE_SHAPES } from './ipc';
// E3 end
// E11 start
import * as hostSchema from '@shared/ipc/schema/host';
import { HOST_DEADLINE_SHAPES } from './ipc';
import { Supervision } from './supervision';
import { openDocuments, type Documents } from './documents'; // P3-A (M6)
// E11 end

const REPO_ROOT = resolve(__dirname, '../..');
const ROUTER_TIMEOUT_MS = 10_000; // C1's supervisor (src/main/hosts/supervisor.ts REQUEST_TIMEOUT_MS), which imports electron
const OK_BINARY: BinaryCheck = { path: ENGINE_BIN, testedVersion: TESTED_ENGINE_VERSION, version: ENGINE_VERSION, ok: true, error: null };
const OK_RELAY = { url: RELAY_URL, ok: true, status: 200, latencyMs: 2, checkedAt: '2026-09-28T10:00:00.000Z', error: null };

let userData: string;
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'maws-ipc-'));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(userData, { recursive: true, force: true, maxRetries: 10 }); // a queue save settling after the exit may still be renaming
});

function spec(overrides: Partial<LaunchSpec> = {}): LaunchSpec {
  return LaunchSpecSchema.parse({
    appSessionId: 'app-ipc', cwd: '/tmp/maws-ipc', additionalDirectories: [], model: null, effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
    resume: null, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null /* C10 */, replay: null, ...overrides,
  });
}

// The engine host's handlers, called directly (the runtime's input validation is C1's and tested there); every emitted
// event is validated against X2 as the runtime would.
function engineHost(deps: Partial<EngineIpcDeps> = {}) {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const emitted: { name: EventName; payload: unknown }[] = [];
  const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>);
  const emit: HostEmit = (name, payload) => {
    const checked = validateEventPayload(name, payload);
    if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues).slice(0, 400)}`);
    emitted.push({ name, payload });
    return true;
  };
  const ipc = registerEngineIpc(on, emit, { userData, replayEnabled: true, cwd: REPO_ROOT, binaryProbe: async () => OK_BINARY /* W13: never the machine's install */, ...deps });
  const call = async <N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandOutput<N>> => {
    const value = await handlers.get(name)!(input);
    const checked = validateCommandOutput(name, value);
    if (!checked.ok) throw new Error(`invalid output of ${name}: ${checked.error.message}`);
    return checked.value;
  };
  const events = (appSessionId: string): SessionEvent[] =>
    emitted.filter((e) => e.name === 'session.eventBatch' && (e.payload as { appSessionId: string }).appSessionId === appSessionId).flatMap((e) => (e.payload as { events: SessionEvent[] }).events);
  const statuses = (appSessionId: string): EngineSessionStatus[] =>
    emitted.filter((e) => e.name === 'session.status' && (e.payload as { appSessionId: string }).appSessionId === appSessionId).map((e) => (e.payload as { status: EngineSessionStatus }).status);
  return { handlers, emitted, ipc, call, events, statuses };
}

async function until(check: () => boolean, what: string, ms = 3_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const replaySpec = (appSessionId: string, replay: string) => spec({ appSessionId: appSessionId as AppSessionId, replay });

describe('x2 deadlines fit the bridge', () => {
  it('every C3 engine-host command has a handler and exactly one deadline shape; operations are the long ones (C3’s five, E8’s reloadSkills)', () => {
    const { handlers } = engineHost();
    const c3 = [...C3_SESSION_COMMANDS, ...C3_ENGINE_COMMANDS];
    expect(Object.keys(DEADLINE_SHAPES).sort()).toEqual([...c3].sort());
    for (const name of c3) expect(handlers.has(name), name).toBe(true);
    for (const name of handlers.keys()) expect(commands[name as CommandName].owner, name).toBe('engine-host');
    const operationShaped = Object.entries({ ...DEADLINE_SHAPES, ...E8_DEADLINE_SHAPES /* E8: session.reloadSkills */ }).filter(([, shape]) => shape === 'operation').map(([name]) => name);
    expect(operationShaped.sort()).toEqual([...OPERATION_COMMANDS].sort());
    for (const name of Object.keys(E8_DEADLINE_SHAPES)) expect(handlers.has(name), name).toBe(true);
    expect(DEADLINE_SHAPES).toMatchObject({ 'session.launch': 'immediate', 'session.send': 'immediate', 'session.answer': 'immediate', 'session.bash': 'immediate', 'session.getUsage': 'bounded', 'session.stop': 'bounded', 'engine.shutdown': 'bounded', 'session.interrupt': 'bounded' });
  });

  // E11 (tracker row E10 "host.* commands lack deadline shapes"): the supervisor's four, registered by Supervision
  it('every host.* command the engine host owns has one deadline shape and a Supervision handler; stopAll, the ledger’s op and the handover are bounded', () => {
    const hostOwned = Object.entries(hostSchema.commands).filter(([, spec]) => spec.owner === 'engine-host').map(([name]) => name);
    expect(Object.keys(HOST_DEADLINE_SHAPES).sort()).toEqual(hostOwned.sort());
    expect(HOST_DEADLINE_SHAPES).toEqual({ 'host.supervisorStatus': 'immediate', 'host.configure': 'immediate', 'host.stopAll': 'bounded', 'host.exitWhenIdle': 'immediate', 'host.interest': 'immediate' /* P5 O2 M2 */, 'host.op': 'bounded', 'host.artifactOp': 'bounded' /* P5 O7 M5a */, 'host.opQuery': 'immediate', 'host.attachment': 'immediate' /* P5 O3-D */, 'host.handover': 'bounded' /* P5 O16 M3b */, 'host.browserWork': 'immediate' /* P5 O17 */ });
    // P5 O3-D M3: `host.attachment` sets the runtime's presence, registered beside it (attachment.ts); P5 O17:
    // `host.browserWork` is browser-work.ts's, registered beside it (M7)
    const attachmentCommands = ['host.attachment', 'host.browserWork'];
    // P5 O10 M7: lane B's operation ledger is the engine ipc's (ops.ts), not the supervisor's
    const ledgerCommands = ['host.artifactOp', 'host.op', 'host.opQuery']; // P5 O7 M5a: host.artifactOp
    expect([...engineHost().handlers.keys()].filter((name) => name.startsWith('host.')).sort()).toEqual(ledgerCommands);
    const registered: string[] = [];
    new Supervision({
      mode: 'utility', identity: { pid: 1, startedAt: 't', buildId: 'b', protocol: 1, wire: 'w', socketPath: null, logPath: null } as never, role: 'laptop',
      table: { onChange: () => () => {}, onRowsChanged: () => () => {}, setIdleRelease: () => {}, setInterest: () => {}, list: () => [] } as never,
      plugins: { busy: () => false, onIdle: () => () => {}, onBusy: () => () => {} }, shutdown: async () => ({ stopped: 0, forced: 0 }), emit: () => true, log: () => {},
    }).register((name) => void registered.push(name), { onConnect: () => {} });
    expect(registered.sort()).toEqual(hostOwned.filter((name) => !ledgerCommands.includes(name) && !attachmentCommands.includes(name)).sort());
  });

  it('every bounded wait fits under the router\'s 10 s with the two IPC hops to spare', () => {
    for (const klass of ['read', 'mutate', 'interrupt'] as const) expect(REQUEST_TIMEOUT_MS[klass]).toBeLessThanOrEqual(8_000);
    expect(LADDER_MS.endSession + LADDER_MS.term + LADDER_MS.kill).toBeLessThanOrEqual(8_000);
    expect(PRE_SPAWN_BOUND_MS).toBeLessThanOrEqual(8_000); // session.launch's checks run in parallel before the spawn
    expect(REQUEST_TIMEOUT_MS.long).toBeGreaterThan(ROUTER_TIMEOUT_MS); // which is why the long subtypes are operations
  });

  it('an unanswered read answers the host\'s typed timeout at 8 s through the host runtime, not the router\'s', async () => {
    const posted: unknown[] = [];
    let deliver!: (data: unknown) => void;
    const port: HostPort = { postMessage: (m) => void posted.push(m), start: () => {}, on: (_e, l) => void (deliver = (data) => l({ data })) };
    let ipc!: ReturnType<typeof registerEngineIpc>;
    createHostRuntime((on, emit) => { ipc = registerEngineIpc(on, emit, { userData, replayEnabled: true, cwd: REPO_ROOT }); }).serve(port);
    deliver({ t: 'req', id: '1', name: 'session.launch', input: { spec: replaySpec('app-unanswered', 'test/fixtures/engine/unanswered-read.jsonl') } });
    await until(() => ipc.table.get('app-unanswered' as AppSessionId)?.lifecycle === 'ready', 'ready');
    expect(posted[0]).toMatchObject({ t: 'res', id: '1', ok: true, value: { status: 'launching' } });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    deliver({ t: 'req', id: '2', name: 'session.getUsage', input: { appSessionId: 'app-unanswered' } });
    await vi.advanceTimersByTimeAsync(7_999);
    expect(posted.filter((m) => (m as { id?: string }).id === '2')).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(posted.filter((m) => (m as { id?: string }).id === '2')).toEqual([{ t: 'res', id: '2', ok: false, error: { code: 'timeout', message: 'get_usage unanswered after 8 s' } }]);
    vi.useRealTimers();
    await ipc.table.shutdown({ graceMs: 0 });
  });

  it('a # append refused for its spent budget answers the typed timeout, like a control deadline', async () => {
    await expect(bounded(async () => Promise.reject(new MemoryAppendBudgetSpent(8_000)))).rejects.toEqual(new HostCommandError({ code: 'timeout', message: '# ran past its 8 s budget; nothing was written' }));
  });

  it('a command for an unknown session throws the typed internal error naming it', async () => {
    const { handlers } = engineHost();
    await expect(handlers.get('session.status')!({ appSessionId: 'nobody' })).rejects.toEqual(new HostCommandError({ code: 'internal', message: 'unknown session nobody' }));
    await expect(handlers.get('session.getUsage')!({ appSessionId: 'nobody' })).rejects.toBeInstanceOf(HostCommandError);
  });

  // P5 O7 M8 ("The attachment"): the machine's endpoint reads a send's uploads into its content before the send gets here
  it('refuses a send that still names uploads, which only the machine’s endpoint reads, before any session is asked', async () => {
    const { handlers } = engineHost();
    const uploads = [{ uploadId: 'AAAAAAAAAAAAAAAAAAAAAA.0.pdf', as: 'document' }];
    await expect(handlers.get('session.send')!({ appSessionId: 'nobody', content: 'hi', uploads })).rejects.toEqual(
      new HostCommandError({ code: 'invalid_input', message: 'a send’s uploads are read by the machine’s endpoint; this one reached the engine host unread' }),
    );
  });
});

describe('engine host X2 surface', () => {
  // M5 review (Critical): appSessionId becomes a path component and archive deletes recursively, so a traversal-shaped id
  // is refused before any filesystem access.
  it('refuses a traversal-shaped appSessionId on launch, archive and queue.list with invalid_input, touching nothing on disk', async () => {
    const { mkdirSync, readdirSync, writeFileSync, existsSync } = await import('node:fs');
    const inside = join(userData, 'profile');
    mkdirSync(inside);
    writeFileSync(join(userData, 'victim.txt'), 'keep');
    const spawn = vi.fn();
    const host = engineHost({ userData: inside, spawn, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const invalid = new HostCommandError({ code: 'invalid_input', message: 'invalid appSessionId' });
    // (an empty id never gets here: X1's schema refuses it at the router)
    for (const bad of ['../..', '..', '.', '../victim', 'a/b', '.hidden', 'x'.repeat(129)]) {
      await expect(host.handlers.get('session.launch')!({ spec: spec({ appSessionId: bad as AppSessionId }) }), bad).rejects.toEqual(invalid);
      await expect(host.handlers.get('session.launch')!({ spec: replaySpec(bad, 'spikes/protocol-probe/fixtures/reads.jsonl') }), bad).rejects.toEqual(invalid);
      await expect(host.handlers.get('session.stop')!({ appSessionId: bad, reason: 'archive' }), bad).rejects.toEqual(invalid);
      await expect(host.handlers.get('session.queue.list')!({ appSessionId: bad }), bad).rejects.toEqual(invalid);
    }
    expect(spawn).not.toHaveBeenCalled();
    expect(readdirSync(inside)).toEqual([]); // no journal, no state directory was created
    expect(existsSync(join(userData, 'victim.txt'))).toBe(true);
    // the store refuses on its own too (defence in depth)
    const store = new FileSessionStateStore(inside);
    await expect(store.forget('../..' as AppSessionId)).rejects.toEqual(invalid);
    await expect(store.forgetJournal('../..' as AppSessionId)).rejects.toEqual(invalid);
    await expect(store.saveQueue('../x' as AppSessionId, { entries: [], paused: false })).rejects.toEqual(invalid);
    expect(readdirSync(userData).sort()).toEqual(['profile', 'victim.txt']);
    // an ordinary id with dots, dashes and underscores is fine
    expect(await host.call('session.launch', { spec: replaySpec('app.v2_x-1', 'spikes/protocol-probe/fixtures/reads.jsonl') })).toMatchObject({ status: 'launching' });
    await until(() => host.statuses('app.v2_x-1').some((st) => st.process === 'ready'), 'ready');
    await host.ipc.table.shutdown({ graceMs: 0 });
  });

  it('session.launch refuses a replay without MAWS_ENGINE_REPLAY, a protected settings key and a pinned id on a plain resume, without spawning', async () => {
    const spawn = vi.fn();
    const off = engineHost({ replayEnabled: false, spawn });
    expect(await off.call('session.launch', { spec: replaySpec('app-r', 'spikes/protocol-probe/fixtures/init.jsonl') })).toEqual({ status: 'refused', reason: 'replay_disabled', message: expect.stringContaining('MAWS_ENGINE_REPLAY') });
    const on = engineHost({ spawn, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    expect(await on.call('session.launch', { spec: spec({ extraSettings: { dialogExpiry: '5m' } }) })).toEqual({ status: 'refused', reason: 'settings_conflict', message: expect.stringContaining('dialogExpiry') });
    const resume = spec({ resume: { sessionId: '44444444-4444-4444-8444-444444444444' as never, fork: false }, sessionId: '33333333-3333-4333-8333-333333333333' as never });
    expect(await on.call('session.launch', { spec: resume })).toEqual({ status: 'refused', reason: 'settings_conflict', message: expect.stringContaining('sessionId') });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('session.launch refuses a missing binary and one with no version, and answers relay_unreachable for a gateway launch, without spawning', async () => {
    const spawn = vi.fn();
    const base = { spawn, captureEnv: async () => ({ PATH: '/usr/bin' }), checkRelay: async () => OK_RELAY };
    const missing = engineHost({ ...base, binaryProbe: async () => ({ ...OK_BINARY, ok: false, version: null, error: `no executable engine binary at ${ENGINE_BIN}` }) });
    expect(await missing.call('session.launch', { spec: spec() })).toEqual({ status: 'refused', reason: 'binary_missing', message: `no executable engine binary at ${ENGINE_BIN}` });
    // W13: a binary that printed no version is refused the same way (no version refusal of its own any more)
    const silent = engineHost({ ...base, binaryProbe: async () => ({ ...OK_BINARY, ok: false, version: null, error: `${ENGINE_BIN} --version failed: --version printed no version` }) });
    expect(await silent.call('session.launch', { spec: spec() })).toMatchObject({ status: 'refused', reason: 'binary_missing', message: expect.stringContaining('printed no version') });
    const down = { ...OK_RELAY, ok: false, status: null, latencyMs: null, error: 'connect ECONNREFUSED 127.0.0.1:8641' };
    const relay = engineHost({ ...base, binaryProbe: async () => OK_BINARY, checkRelay: async () => down });
    expect(await relay.call('session.launch', { spec: spec() })).toEqual({ status: 'relay_unreachable', health: down });
    expect(spawn).not.toHaveBeenCalled();
    // a direct launch never asks the relay
    const checkRelay = vi.fn(async () => down);
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const direct = engineHost({ ...base, binaryProbe: async () => OK_BINARY, checkRelay, spawn: () => transport });
    expect(await direct.call('session.launch', { spec: spec({ gateway: 'direct' }) })).toMatchObject({ status: 'launching', session: { appSessionId: 'app-ipc', process: 'starting', cwd: '/tmp/maws-ipc' } });
    expect(checkRelay).not.toHaveBeenCalled();
    transport.exit(0);
    await direct.ipc.table.get('app-ipc' as AppSessionId)!.exited;
  });

  // MAWS #974: the engine's sminos registers where MAWS's `release` and held listing look: the home MAWS uses, named on
  // every launch whatever its set (the allowlist drops the capture's own value)
  it('a live launch names the sminos home MAWS uses', async () => {
    const home = join(userData, 'sminos-home');
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const plans: LaunchPlan[] = [];
    const spawn = (plan: LaunchPlan) => (plans.push(plan), transport);
    const host = engineHost({ spawn, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin', SMINOS_HOME: home }) });
    expect(await host.call('session.launch', { spec: spec({ gateway: 'direct' }) })).toMatchObject({ status: 'launching' });
    await until(() => plans.length > 0, 'the spawn');
    expect(launchSminosHome(plans[0]!.args)).toBe(process.env.SMINOS_HOME || home);
    transport.exit(0);
    await host.ipc.table.get('app-ipc' as AppSessionId)!.exited;
  });

  // P5 O7 M9 (M9 "The relay check and the features"): the machine route's check is advisory and the services' (the start
  // guards, on the resolved base URL); the engine host never refuses it, whatever its legacy field says, and reads
  // `route` before that field
  it('session.launch on the machine route never asks the relay, a legacy gateway field included; a gateway route over a direct field does', async () => {
    const down = { ...OK_RELAY, ok: false, status: null, latencyMs: null, error: 'connect ECONNREFUSED 127.0.0.1:8641' };
    const checkRelay = vi.fn(async () => down);
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const machine = engineHost({ spawn: () => transport, captureEnv: async () => ({ PATH: '/usr/bin' }), binaryProbe: async () => OK_BINARY, checkRelay });
    expect(await machine.call('session.launch', { spec: spec({ gateway: 'gateway', route: 'machine' }) })).toMatchObject({ status: 'launching', session: { gateway: { mode: 'gateway', route: 'machine' } } });
    expect(checkRelay).not.toHaveBeenCalled();
    transport.exit(0);
    await machine.ipc.table.get('app-ipc' as AppSessionId)!.exited;
    const spawn = vi.fn();
    const gateway = engineHost({ spawn, captureEnv: async () => ({ PATH: '/usr/bin' }), binaryProbe: async () => OK_BINARY, checkRelay: async () => down });
    expect(await gateway.call('session.launch', { spec: spec({ gateway: 'direct', route: 'gateway' }) })).toEqual({ status: 'relay_unreachable', health: down });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('a replayed permission round trip through the handlers: ready and routed, the request, the answer, the turn, the snapshot, stop', async () => {
    const host = engineHost();
    const id = 'app-perm';
    const launched = await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl') });
    expect(launched).toMatchObject({ status: 'launching' });
    expect(await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl') })).toEqual({ status: 'refused', reason: 'already_live', message: expect.stringMatching(/^process is /) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect((await host.call('engine.sessions', undefined)).find((s) => s.appSessionId === id)).toMatchObject({ process: 'ready', gateway: { verified: 'routed', baseUrl: RELAY_URL } });

    expect(await host.call('session.send', { appSessionId: id as AppSessionId, content: 'Use Bash to run exactly git log --oneline. Then say DONE.' })).toMatchObject({ disposition: 'sent', messageUuid: expect.any(String), queueId: expect.any(String) });
    await until(() => host.events(id).some((e) => e.kind === 'permission.requested'), 'permission.requested');
    const requested = host.events(id).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    expect(requested).toMatchObject({ decisionReasonType: 'rule', toolUseId: 'toolu_01RWDevVWYVi2Tn3y58pxRS3' });
    const items = host.emitted.filter((e) => e.name === 'session.brokerItems').at(-1)!.payload as { items: { kind: string; state: string }[] };
    expect(items.items).toMatchObject([{ kind: 'permission', state: 'pending' }]);
    expect(await host.call('session.pendingRequest', { appSessionId: id as AppSessionId, requestId: requested.requestId })).toEqual({ event: requested });
    expect(await host.call('session.answer', { appSessionId: id as AppSessionId, requestId: 'no-such-request' as never, answer: { kind: 'permission', decision: 'deny' } })).toEqual({ outcome: 'not_pending' });
    expect(await host.call('session.answer', { appSessionId: id as AppSessionId, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } })).toEqual({ outcome: 'delivered' });
    await until(() => host.events(id).some((e) => e.kind === 'turn.ended'), 'turn.ended');
    const ended = host.events(id).find((e) => e.kind === 'turn.ended') as Extract<SessionEvent, { kind: 'turn.ended' }>;
    expect(ended).toMatchObject({ terminalReason: 'completed', origin: 'human' });
    await until(() => host.ipc.table.get(id as AppSessionId)!.status().turn === null && host.statuses(id).at(-1)?.gateway.verified === 'routed', 'the post-turn re-read');

    // a status never runs ahead of the events that caused it
    let seen = 0;
    for (const { name, payload } of host.emitted) {
      if (name === 'session.eventBatch' && (payload as { appSessionId: string }).appSessionId === id) seen = Math.max(seen, ...(payload as { events: SessionEvent[] }).events.map((e) => e.seq ?? 0));
      if (name === 'session.status' && (payload as { appSessionId: string }).appSessionId === id) expect((payload as { status: EngineSessionStatus }).status.lastEventSeq).toBeLessThanOrEqual(seen);
    }

    const live = host.events(id);
    expect(await host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null })).toEqual({ events: live, lastSeq: live.at(-1)!.seq, complete: true });
    const mid = requested.seq!;
    expect((await host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: mid, limit: null })).events).toEqual(live.filter((e) => e.seq! > mid));

    expect(await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' })).toEqual({ exited: true, code: 0, signal: null });
    expect((await host.call('engine.sessions', undefined)).find((s) => s.appSessionId === id)).toMatchObject({ process: 'exited', exit: { reason: 'stop' } });
    await until(() => host.events(id).some((e) => e.kind === 'process.exited'), 'process.exited batch');
  });

  it('a replay of pass1/init that writes a user frame the fixture did not record ends as a mismatch and a crash, never a silently advanced graph', async () => {
    const host = engineHost();
    const id = 'app-mismatch';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.send', { appSessionId: id as AppSessionId, content: 'Reply with exactly OK' });
    await until(() => host.events(id).some((e) => e.kind === 'turn.ended') && host.statuses(id).at(-1)?.turn === null, 'turn.ended');
    await host.call('session.send', { appSessionId: id as AppSessionId, content: 'A prompt the probe never sent' }).catch(() => undefined);
    await until(() => host.events(id).some((e) => e.kind === 'process.exited'), 'process.exited');
    expect(host.events(id).find((e) => e.kind === 'process.exited')).toMatchObject({ reason: 'crash', code: null, signal: null });
    const journal = host.ipc.table.get(id as AppSessionId)!.status().journalPath;
    const { readFileSync } = await import('node:fs');
    const rows = readFileSync(journal, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { direction: string; frame: { event?: string } });
    expect(rows.filter((r) => r.direction === 'meta' && r.frame.event === 'replay_mismatch')).toHaveLength(1);
  });

  it('session.queue.list: the live queue, the stored queue verbatim for an unreserved id with a state file, unknown otherwise', async () => {
    const store = new FileSessionStateStore(userData);
    const stored = { entries: [{ queueId: 'q1', appSessionId: 'app-stored' as AppSessionId, content: 'first', createdAt: '2026-09-28T10:00:00.000Z', state: 'submitting' as const, messageUuid: '55555555-5555-4555-8555-555555555555' as never, submittedAt: '2026-09-28T10:00:01.000Z', uncertain: false, steer: false }], paused: false };
    await store.saveQueue('app-stored' as AppSessionId, stored);
    const host = engineHost({ store });
    expect(await host.call('session.queue.list', { appSessionId: 'app-stored' as AppSessionId })).toEqual(stored); // no recovery transition: still submitting, not paused
    await expect(host.call('session.queue.list', { appSessionId: 'app-none' as AppSessionId })).rejects.toThrow('unknown session app-none');
  });

  it('archive stops the process and forgets the session\'s journal, keeping its state', async () => {
    const store = new MemorySessionStateStore();
    const forget = vi.spyOn(store, 'forget');
    const forgetJournal = vi.spyOn(store, 'forgetJournal');
    const host = engineHost({ store });
    const id = 'app-archive';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/reads.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(await host.call('session.catalog', { appSessionId: id as AppSessionId })).toMatchObject({ commands: expect.any(Array), revision: expect.any(Number) });
    expect(await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'archive' })).toMatchObject({ exited: true });
    expect(forgetJournal).toHaveBeenCalledExactlyOnceWith(id);
    expect(forget).not.toHaveBeenCalled(); // archive keeps the store file, delete forgets it (charter §12 C10)
    expect(store.specs.has(id as AppSessionId)).toBe(true);
    expect(host.statuses(id).at(-1)!.exit).toMatchObject({ reason: 'archive' });
    // released (whole-branch review): no table row, no stream, so the host keeps nothing of an archived session
    expect((await host.call('engine.sessions', undefined)).some((s) => s.appSessionId === id)).toBe(false);
    expect(host.ipc.table.get(id as AppSessionId)).toBeUndefined();
    await expect(host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null })).rejects.toThrow(`unknown session ${id}`);
    await expect(host.call('session.status', { appSessionId: id as AppSessionId })).rejects.toThrow(`unknown session ${id}`);
    // the internal event main's attention service retires the session on (M5 review), after the session's last batch
    const names = host.emitted.filter((e) => (e.payload as { appSessionId?: string }).appSessionId === id).map((e) => e.name);
    expect(names.at(-1)).toBe('session.forgotten');
    expect(host.emitted.at(-1)).toEqual({ name: 'session.forgotten', payload: { appSessionId: id } });

    // an already-exited session: archive still forgets it and says so
    const ended = 'app-archive-exited';
    await host.call('session.launch', { spec: replaySpec(ended, 'spikes/protocol-probe/fixtures/init.jsonl') });
    await until(() => host.statuses(ended).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.stop', { appSessionId: ended as AppSessionId, reason: 'stop' });
    expect(host.emitted.some((e) => e.name === 'session.forgotten' && (e.payload as { appSessionId: string }).appSessionId === ended)).toBe(false);
    expect(await host.call('session.stop', { appSessionId: ended as AppSessionId, reason: 'archive' })).toMatchObject({ exited: true });
    expect(forgetJournal).toHaveBeenLastCalledWith(ended);
    expect(forget).not.toHaveBeenCalled();
    expect(host.emitted.at(-1)).toEqual({ name: 'session.forgotten', payload: { appSessionId: ended } });
    expect((await host.call('engine.sessions', undefined)).map((s) => s.appSessionId)).toEqual([]);
    await expect(host.call('session.events', { appSessionId: ended as AppSessionId, afterSeq: null, limit: null })).rejects.toThrow(`unknown session ${ended}`);
  });

  it('archive with a released entry outstanding: once session.stop resolves, the journal directory is gone and nothing written at the exit brings it back, while the state file is kept (charter §12 C10)', async () => {
    const store = new FileSessionStateStore(userData);
    const host = engineHost({ store });
    const id = 'app-archive-released';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.send', { appSessionId: id as AppSessionId, content: 'Use Bash to run exactly git log --oneline. Then say DONE.' });
    await until(() => host.events(id).some((e) => e.kind === 'permission.requested'), 'permission.requested');
    await until(() => host.emitted.some((e) => e.name === 'session.queue' && (e.payload as { entries: { state: string }[] }).entries.some((q) => q.state === 'released')), 'the entry released');
    const stateFile = join(userData, 'engine-host', 'state', `${id}.json`);
    const journalDir = join(userData, 'engine-host', 'journal', id);
    expect(existsSync(stateFile)).toBe(true);
    expect(existsSync(journalDir)).toBe(true);
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'archive' });
    expect(existsSync(stateFile)).toBe(true);
    expect(existsSync(journalDir)).toBe(false);
    for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 10)); // every write the exit started has had its turn
    expect(existsSync(stateFile)).toBe(true);
    expect(existsSync(journalDir)).toBe(false);
    expect((await store.loadLaunchSpec(id as AppSessionId))?.appSessionId).toBe(id);
  });

  // P5 O10 M8: the broker's items as a read, the same list `session.brokerItems` last published
  it('session.pendingItems answers the session’s pending items, and engine.pendingItems every session’s count waiting on an answer: the permission while it waits, none once it is answered', async () => {
    const { O10_DEADLINE_SHAPES } = await import('./ipc');
    expect(O10_DEADLINE_SHAPES).toEqual({ 'session.pendingItems': 'immediate', 'engine.pendingItems': 'immediate' });
    const host = engineHost();
    expect(host.handlers.has('session.pendingItems')).toBe(true);
    const id = 'app-items';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(await host.call('session.pendingItems', { appSessionId: id as AppSessionId })).toEqual({ items: [] });
    await host.call('session.send', { appSessionId: id as AppSessionId, content: 'Use Bash to run exactly git log --oneline. Then say DONE.' });
    await until(() => host.events(id).some((e) => e.kind === 'permission.requested'), 'permission.requested');
    const published = host.emitted.filter((e) => e.name === 'session.brokerItems').at(-1)!.payload as { items: unknown[] };
    const read = await host.call('session.pendingItems', { appSessionId: id as AppSessionId });
    expect(read.items).toMatchObject([{ kind: 'permission', state: 'pending' }]);
    expect(read).toEqual({ items: published.items });
    // P5 O10: every row's count at once, the endpoint's restatement of lane B's counts
    expect(await host.call('engine.pendingItems', undefined)).toEqual({ sessions: [{ appSessionId: id, waiting: 1 }] });
    const requested = host.events(id).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    await host.call('session.answer', { appSessionId: id as AppSessionId, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } });
    await until(() => host.events(id).some((e) => e.kind === 'turn.ended'), 'turn.ended');
    expect((await host.call('session.pendingItems', { appSessionId: id as AppSessionId })).items.filter((i) => i.state === 'pending')).toEqual([]);
    await expect(host.call('session.pendingItems', { appSessionId: 'app-none' as AppSessionId })).rejects.toThrow(/unknown session/);
    expect(await host.call('engine.pendingItems', undefined)).toEqual({ sessions: [] });
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
  });

  // P2-A M1 (X4 across an acquisition): an acquisition launches the record's resume through the same `session.launch`;
  // a permission pending when the session exited stays retired in the new launch, and nothing re-asks it
  it('a permission pending at exit stays retired after the session is acquired again (X4): its id answers not_pending', async () => {
    const host = engineHost();
    const id = 'app-x4';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.send', { appSessionId: id as AppSessionId, content: 'Use Bash to run exactly git log --oneline. Then say DONE.' });
    await until(() => host.events(id).some((e) => e.kind === 'permission.requested'), 'permission.requested');
    const requested = host.events(id).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
    const resumed = spec({ appSessionId: id as AppSessionId, replay: 'spikes/protocol-probe/fixtures/init.jsonl', resume: { sessionId: '44444444-4444-4444-8444-444444444444' as never, fork: false } });
    const second = await host.call('session.launch', { spec: resumed });
    const secondLaunch = (second as { session: EngineSessionStatus }).session.launchId;
    await until(() => host.statuses(id).some((s) => s.launchId === secondLaunch && s.process === 'ready'), 'the acquired launch ready');
    expect(await host.call('session.pendingRequest', { appSessionId: id as AppSessionId, requestId: requested.requestId })).toEqual({ event: null });
    expect(await host.call('session.answer', { appSessionId: id as AppSessionId, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } })).toEqual({ outcome: 'not_pending' });
    expect(host.events(id).filter((e) => e.kind === 'permission.requested' && e.id.includes(`:${secondLaunch}:`)), 'the new launch asks nothing again').toEqual([]);
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
  });

  it('a relaunch replaces the exited launch\'s row and stream: engine.sessions lists the id once, session.events answers the new launch only', async () => {
    const host = engineHost();
    const id = 'app-relaunch';
    const first = await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
    const firstLaunch = (first as { session: EngineSessionStatus }).session.launchId;
    const ofLaunch = async (launchId: string) => (await host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null })).events.filter((e) => e.id.includes(`:${launchId}:`));
    expect(await ofLaunch(firstLaunch)).toMatchObject([{ kind: 'process.exited', reason: 'stop' }]); // an exited session keeps its row and stream
    const second = await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') });
    const secondLaunch = (second as { session: EngineSessionStatus }).session.launchId;
    expect(secondLaunch).not.toBe(firstLaunch);
    await until(() => host.statuses(id).some((s) => s.launchId === secondLaunch && s.process === 'ready'), 'the second launch ready');
    expect((await host.call('engine.sessions', undefined)).filter((s) => s.appSessionId === id).map((s) => s.launchId)).toEqual([secondLaunch]);
    expect(await ofLaunch(firstLaunch)).toEqual([]);
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
    expect((await ofLaunch(secondLaunch)).map((e) => e.kind)).toEqual(['process.exited']);
  });

  it('mutations report what the engine said: a refused mode with its code and the status requested/refusal, a model error, void setters', async () => {
    const transport: ScriptedTransport = scriptedTransport({
      onWrite: (frame, t) => {
        if (frame.type !== 'control_request') return;
        const reply = (response: object) => queueMicrotask(() => t.push({ type: 'control_response', response: { request_id: frame.request_id, ...response } }));
        const r = frame.request as { subtype: string; mode?: string };
        if (r.subtype === 'set_permission_mode' && r.mode === 'auto') reply({ subtype: 'error', error: 'auto mode is unavailable for this model', error_code: 'auto_mode_model' });
        else if (r.subtype === 'set_permission_mode') reply({ subtype: 'success', response: { mode: r.mode } });
        else if (r.subtype === 'set_model') reply({ subtype: 'error', error: 'unknown model', error_code: 'bad_model' });
        else if (r.subtype === 'apply_flag_settings' || r.subtype === 'set_max_thinking_tokens' || r.subtype === 'rename_session' || r.subtype === 'stop_task') reply({ subtype: 'success' });
        else autoResponder(handshakeResponder({ initialize: () => ({ response: { ...INIT_RESPONSE, current_permission_mode: 'default' } }) }))(frame, t);
      },
    });
    const host = engineHost({ spawn: () => transport, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec({ permissionMode: 'default', effort: 'high' }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const { readFileSync } = await import('node:fs');
    const journalRows = readFileSync(host.ipc.table.get(id)!.status().journalPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: Record<string, unknown> });
    expect(journalRows.slice(0, 2).map((r) => r.frame.event)).toEqual(['spawn', 'relay_health']); // the check that let a gateway launch spawn
    expect(journalRows[1]!.frame).toEqual({ event: 'relay_health', ...OK_RELAY });

    expect(await host.call('session.setPermissionMode', { appSessionId: id, mode: 'auto' })).toEqual({ effective: 'default', refusal: 'auto_mode_model', error: 'auto mode is unavailable for this model' });
    expect(host.ipc.table.get(id)!.status().permissionMode).toEqual({ requested: 'auto', effective: 'default', refusal: 'auto_mode_model' });
    expect(await host.call('session.setPermissionMode', { appSessionId: id, mode: 'acceptEdits' })).toEqual({ effective: 'acceptEdits', refusal: null, error: null });
    expect(host.ipc.table.get(id)!.status().permissionMode).toEqual({ requested: 'acceptEdits', effective: 'acceptEdits', refusal: null });
    expect(await host.call('session.setModel', { appSessionId: id, model: 'nonesuch' })).toEqual({ ok: false, error: 'unknown model', code: 'bad_model' });
    await host.call('session.setEffort', { appSessionId: id, effort: 'low' });
    expect(transport.requestsOf('apply_flag_settings').at(-1)!.request).toEqual({ subtype: 'apply_flag_settings', settings: { effortLevel: 'low' } });
    expect(host.ipc.table.get(id)!.status().effort).toBe('low');
    await host.call('session.setThinking', { appSessionId: id, maxThinkingTokens: 4096, display: 'summarized' });
    expect(transport.requestsOf('set_max_thinking_tokens').at(-1)!.request).toEqual({ subtype: 'set_max_thinking_tokens', max_thinking_tokens: 4096, thinking_display: 'summarized' });
    await host.call('session.renameSession', { appSessionId: id, title: 'Named' });
    expect(transport.requestsOf('rename_session').at(-1)!.request).toEqual({ subtype: 'rename_session', title: 'Named', source: 'host' });
    await expect(host.call('session.applyFlagSettings', { appSessionId: id, settings: { dialogExpiry: '5m' } })).rejects.toThrow(/dialogExpiry/);
    await host.call('session.applyFlagSettings', { appSessionId: id, settings: { fastMode: true } });
    expect(transport.requestsOf('apply_flag_settings').at(-1)!.request).toEqual({ subtype: 'apply_flag_settings', settings: { fastMode: true } });

    const { opId } = await host.call('session.generateTitle', { appSessionId: id, description: 'd', persist: false });
    transport.answer('generate_session_title', { title: 'Generated' });
    await until(() => host.emitted.some((e) => e.name === 'session.operation'), 'session.operation');
    expect(host.emitted.find((e) => e.name === 'session.operation')!.payload).toEqual({ appSessionId: id, opId, command: 'session.generateTitle', late: false, outcome: { ok: true, value: { title: 'Generated' } } });
    // P5 O7 M8: the completion kept by its opId, another op in flight `pending`, and one never minted `unknown`
    const running = await host.call('session.reloadPlugins', { appSessionId: id });
    expect(await host.call('session.operations', { appSessionId: id, opIds: [opId, running.opId, 'never'] })).toEqual({
      outcomes: [{ opId, event: host.emitted.find((e) => e.name === 'session.operation')!.payload }, { opId: running.opId, pending: true }, { opId: 'never', unknown: true }],
    });
    const { O7M8_DEADLINE_SHAPES } = await import('./ipc');
    expect(O7M8_DEADLINE_SHAPES).toEqual({ 'session.operations': 'immediate' });

    const stopping = host.call('engine.shutdown', { graceMs: 5_000 });
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    expect(await stopping).toEqual({ stopped: 1, forced: 0 });
  });

  // C12 start
  it('a mode, model, effort or thinking change marks the session used, whatever the engine answers (the budget\'s least-recently-used order, C12)', async () => {
    const transport: ScriptedTransport = scriptedTransport({
      onWrite: (frame, t) => {
        if (frame.type !== 'control_request') return;
        const reply = (response: object) => queueMicrotask(() => t.push({ type: 'control_response', response: { request_id: frame.request_id, ...response } }));
        const r = frame.request as { subtype: string; mode?: string };
        if (r.subtype === 'set_permission_mode') reply({ subtype: 'success', response: { mode: r.mode } });
        else if (r.subtype === 'set_model') reply({ subtype: 'error', error: 'unknown model', error_code: 'bad_model' });
        else if (r.subtype === 'apply_flag_settings' || r.subtype === 'set_max_thinking_tokens') reply({ subtype: 'success' });
        else autoResponder(handshakeResponder())(frame, t);
      },
    });
    const host = engineHost({ spawn: () => transport, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const used = vi.spyOn(host.ipc.table.get(id)!, 'markUsed');
    await host.call('session.setPermissionMode', { appSessionId: id, mode: 'acceptEdits' });
    await host.call('session.setModel', { appSessionId: id, model: 'nonesuch' });
    await host.call('session.setEffort', { appSessionId: id, effort: 'low' });
    await host.call('session.setThinking', { appSessionId: id, maxThinkingTokens: 4096, display: 'summarized' });
    expect(used).toHaveBeenCalledTimes(4);
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    await stopping;
  });
  // C12 end
});

// C4 start: the one seam into C4's filesystem state service (C4 execution document, Architecture and Cross-child
// reconciliation): `session.events` for an app session with no stream in this host (never launched in this run, or
// archived and released) answers from disk through FsService.eventsSnapshot, `lastSeq: 0` (disk events carry no seq).
describe('session.events for an app session with no process here answers from disk (C4)', () => {
  const diskEvent = (text: string): SessionEvent => ({
    id: `disk:${text}` as never, sessionId: 'S' as never, at: '2026-09-28T10:00:00.000Z', seq: null, agentId: null, parentToolUseId: null,
    kind: 'notice.posted', level: 'info', text, key: null,
  });

  it('delegates with lastSeq 0 and the snapshot\'s completeness, passes a refusal through, and leaves a live stream to C3', async () => {
    const diskEvents = vi.fn(async (appSessionId: AppSessionId) => {
      if (appSessionId === 'app-unbound') throw new Error(`unknown app session: ${appSessionId}`);
      return { events: [diskEvent(appSessionId)], complete: appSessionId !== 'app-backfilling' };
    });
    const host = engineHost({ diskEvents });
    expect(await host.call('session.events', { appSessionId: 'app-disk' as AppSessionId, afterSeq: 3, limit: 10 })).toEqual({ events: [diskEvent('app-disk')], lastSeq: 0, complete: true });
    expect(await host.call('session.events', { appSessionId: 'app-backfilling' as AppSessionId, afterSeq: null, limit: null })).toMatchObject({ lastSeq: 0, complete: false });
    await expect(host.call('session.events', { appSessionId: 'app-unbound' as AppSessionId, afterSeq: null, limit: null })).rejects.toThrow('unknown app session: app-unbound');

    const id = 'app-live-c4';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    diskEvents.mockClear();
    const live = await host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null });
    expect(live.events).toEqual(host.events(id));
    expect(diskEvents).not.toHaveBeenCalled();
    // Archived and released, the session has no stream here any more: its history is the transcript's.
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'archive' });
    expect(await host.call('session.events', { appSessionId: id as AppSessionId, afterSeq: null, limit: null })).toEqual({ events: [diskEvent(id)], lastSeq: 0, complete: true });
  });
});
// C4 end

// UX wave, ticket 777: a live launch's stream is that launch's alone. A session whose history is only in its transcript
// (first run elsewhere), resumed here, answers its live snapshot with a cursor into the transcript's rows before the
// launch, so a window pages up into them; the launch's own messages, which the transcript also comes to hold, stay the
// stream's and are on no page.
describe('session.events of a live launch reaches the transcript before it (ticket 777)', () => {
  let fixture: StoreFixture;
  let fs: FsService | null = null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
  });
  afterEach(async () => {
    fs?.stop();
    fs = null;
    await fixture.dispose();
  });

  it('a transcript-only history, resumed: the live answer carries a cursor, and the pages before it are the rows before the launch, none twice', async () => {
    const path = await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(6));
    fs = new FsService({ paths: fixture.paths, emit: () => true });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const id = 'app-resumed' as AppSessionId;
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id }]);
    const service = fs;
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const prompts = (events: readonly SessionEvent[]) => events.flatMap((e) => (e.kind === 'user.message' && typeof e.content === 'string' ? [e.content.split(' ').slice(0, 2).join(' ')] : []));
    const pagesBefore = async (cursor: EventId): Promise<SessionEvent[]> => {
      const pages: SessionEvent[][] = [];
      for (let earlier: EventId | undefined = cursor; earlier !== undefined; ) {
        const page: CommandOutput<'session.events'> = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: earlier });
        pages.unshift(page.events);
        earlier = page.earlier;
      }
      return pages.flat();
    };
    const before = Array.from({ length: 6 }, (_, i) => `prompt ${i + 1}`);

    // the handshake only: none of the launch's messages is in the transcript, which is all from before it
    const first = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(first.earlier).toBeDefined();
    expect(prompts(await pagesBefore(first.earlier!))).toEqual(before);

    // the launch's first turn: in the stream, and appended to the transcript as the engine writes it
    const turn = turnLines(7, 'd6', 7);
    transport!.push({ type: 'user', message: { role: 'user', content: JSON.parse(turn.lines[0]!).message.content }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'u7', isReplay: true });
    transport!.push({ type: 'assistant', message: { id: 'msg_7', model: 'm', role: 'assistant', content: [{ type: 'text', text: 'reply 7' }] }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'a7' });
    await fixture.appendLines(path, turn.lines);
    await until(() => host.events(id).some((e) => e.kind === 'user.message' && e.messageUuid === 'u7'), 'the launch\'s prompt');
    const followed = async () => (await service.eventsSnapshot(id, null, {}, true)).events.some((e) => e.kind === 'user.message' && e.messageUuid === 'u7');
    const deadline = Date.now() + 5_000;
    while (!(await followed()) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50)); // the transcript's follow reads the appended turn
    expect(await followed()).toBe(true);
    const second = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(second.earlier, 'the seam is where it was: just before the launch').toBe(first.earlier);
    const older = await pagesBefore(second.earlier!);
    expect(prompts(older)).toEqual(before);
    expect(prompts(second.events)).toEqual(['prompt 7']);
    const launched = new Set(second.events.flatMap((e) => ('messageUuid' in e && e.messageUuid ? [e.messageUuid] : [])));
    expect(launched.has('u7' as never) && launched.has('a7' as never)).toBe(true);
    expect(older.filter((e) => ('messageUuid' in e && e.messageUuid !== null && launched.has(e.messageUuid)) || (e.kind === 'turn.started' && e.userMessageUuid !== null && launched.has(e.userMessageUuid)))).toEqual([]);
    // a page after a seq goes on in the stream, with no cursor into the transcript
    expect((await host.call('session.events', { appSessionId: id, afterSeq: second.lastSeq, limit: null })).earlier).toBeUndefined();
    transport!.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // A long session's newest window can lie whole after its last message to the person, so the answer says whether the
  // history before it holds one: read from the transcript, and before a launch.
  const ownMessage = (text: string) => {
    const row = JSON.parse(text) as { message: { content: unknown } };
    row.message.content = [{ type: 'tool_use', id: 'toolu_said', name: 'mcp__to-human__message', input: { text: 'Halfway there.' } }];
    return [JSON.stringify(row)];
  };
  const subagentMessage = (text: string) => [text, JSON.stringify(relayedRow({ from: 'Count the gauges', agentId: 'a1', text: 'Halfway there.', uuid: 'relayed-1' }))];
  it.each([['its own', ownMessage], ['a subagent’s', subagentMessage]])('an answer says whether the history before it holds a message to the person, %s: a disk window, its older pages and a live launch', async (_, sent) => {
    const messaged = longTranscript(30).flatMap((text) => ((JSON.parse(text) as { uuid?: string }).uuid === 'a12' ? sent(text) : [text]));
    const plain = '33333333-3333-4333-8333-333333333333' as SessionId;
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, messaged);
    await fixture.addTranscript(LONG_DIR, plain, longTranscript(30).map((text) => text.replaceAll(LONG_SESSION, plain)));
    fs = new FsService({ paths: fixture.paths, emit: () => true, window: { soft: 6 * 1024, hard: 64 * 1024 } });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const [id, other] = ['app-messaged', 'app-plain'] as AppSessionId[];
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id! }, { sessionId: plain, appSessionId: other! }]);
    const service = fs;
    const host = engineHost({
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
      diskMessageBefore: (appSessionId, cursor) => service.messageBefore(appSessionId, cursor),
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => scriptedTransport({ onWrite: autoResponder(handshakeResponder()) }),
    });
    const newest = (appSessionId: AppSessionId, before?: EventId): Promise<CommandOutput<'session.events'>> => host.call('session.events', { appSessionId, afterSeq: null, limit: null, ...(before !== undefined && { before }) });
    const says = (events: readonly SessionEvent[]) => events.some((event) => (event.kind === 'tool.use' || event.kind === 'subagent.message') && event.toolName === 'mcp__to-human__message');

    let page = await newest(id!);
    expect(says(page.events)).toBe(false);
    let pages = 0;
    for (; !says(page.events); pages++) {
      expect(page.olderMessage).toBe(true);
      page = await newest(id!, page.earlier!);
    }
    expect(pages).toBeGreaterThan(1);
    expect(page.earlier).toBeDefined();
    expect(page.olderMessage).toBeUndefined(); // the page holds the only one: none is older

    const without = await newest(other!);
    expect(without.earlier).toBeDefined();
    expect(without.olderMessage).toBeUndefined();

    await host.call('session.launch', { spec: spec({ appSessionId: id! }) });
    await until(() => host.statuses(id!).some((s) => s.process === 'ready'), 'ready');
    const live = await newest(id!);
    expect(live.earlier).toBeDefined();
    expect(live.olderMessage).toBe(true);
  });

  // the review's race: the snapshot holds only the handshake, and the launch's first turn reaches the transcript and the
  // stream before the transcript is read through; the seam is still where the launch's messages begin
  // the review's second round: a scheduled turn names its prompt in its started command before the prompt streams
  it.each([
    ['its prompt', (content: string) => ({ type: 'user', message: { role: 'user', content }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'u7', isReplay: true }), (e: SessionEvent) => e.kind === 'user.message' && e.messageUuid === 'u7'],
    ['a scheduled turn’s started command', () => ({ type: 'command_lifecycle', command_uuid: 'u7', state: 'started', uuid: 'lifecycle-u7', session_id: LONG_SESSION }), (e: SessionEvent) => e.kind === 'command.lifecycle' && e.commandUuid === 'u7'],
  ] as const)('places the seam by what the stream holds once the transcript is read, not when the snapshot was taken (%s)', async (_what, frame, streamed) => {
    const turn = turnLines(7, 'd6', 7);
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, [...longTranscript(6), ...turn.lines]); // the engine wrote it first
    fs = new FsService({ paths: fixture.paths, emit: () => true });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const id = 'app-raced' as AppSessionId;
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id }]);
    const service = fs;
    let transport: ScriptedTransport | null = null;
    let host: ReturnType<typeof engineHost> | null = null;
    host = engineHost({
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: async (appSessionId, journal) => {
        // between the snapshot and the transcript's read: the turn streams
        transport!.push(frame(JSON.parse(turn.lines[0]!).message.content));
        await until(() => host!.events(appSessionId).some(streamed), 'the streamed turn');
        return service.historySeam(appSessionId, journal);
      },
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host!.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const answer = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(answer.events.some(streamed)).toBe(false); // taken before it streamed
    const pages: SessionEvent[][] = [];
    for (let earlier: EventId | undefined = answer.earlier; earlier !== undefined; ) {
      const page: CommandOutput<'session.events'> = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: earlier });
      pages.unshift(page.events);
      earlier = page.earlier;
    }
    const older = pages.flat();
    expect(older.length).toBeGreaterThan(0);
    expect(older.some((e) => ('messageUuid' in e && (e.messageUuid === 'u7' || e.messageUuid === 'a7')) || (e.kind === 'turn.started' && e.userMessageUuid === 'u7'))).toBe(false);
    transport!.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // The Mac run's cross-build scene (to-human, from the peer): a launch another host started and this one adopted
  // answers from its journal, the ring not holding it whole (an adopted stream's history is the journal's, as an
  // evicted one's is). Its turn, which the engine also wrote to the transcript, is the seam: the pages are the turns
  // before it, and the turn is drawn once, from the stream.
  it('places the seam for a launch whose answer is rebuilt from its journal, as an adopted one\'s is, drawing its turn once', async () => {
    const turn = turnLines(7, 'd6', 7);
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, [...longTranscript(6), ...turn.lines]); // the engine wrote the launch's turn
    fs = new FsService({ paths: fixture.paths, emit: () => true });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const id = 'app-adopted' as AppSessionId;
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id }]);
    const service = fs;
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      ringSize: 2, // the ring holds the launch's newest events only: its answer is the journal's
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport!.push({ type: 'user', message: { role: 'user', content: JSON.parse(turn.lines[0]!).message.content }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'u7', isReplay: true });
    transport!.push({ type: 'assistant', message: { id: 'msg_7', model: 'm', role: 'assistant', content: [{ type: 'text', text: 'reply 7' }] }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'a7' });
    await until(() => host.events(id).some((e) => 'messageUuid' in e && e.messageUuid === 'a7'), 'the launch\'s reply');
    expect(host.ipc.table.get(id)).toBeDefined();
    const answer = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(answer.historyUnavailable).toBeUndefined(); // the journal gave the launch back whole
    expect(answer.events.filter((e) => e.kind === 'user.message' && e.messageUuid === 'u7')).toHaveLength(1);
    expect(answer.earlier).toBeDefined();
    const older: SessionEvent[] = [];
    for (let earlier: EventId | undefined = answer.earlier; earlier !== undefined; ) {
      const page: CommandOutput<'session.events'> = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: earlier });
      older.unshift(...page.events);
      earlier = page.earlier;
    }
    expect(older.flatMap((e) => (e.kind === 'user.message' && typeof e.content === 'string' ? [e.content.split(' ').slice(0, 2).join(' ')] : []))).toEqual(Array.from({ length: 6 }, (_, i) => `prompt ${i + 1}`));
    expect(older.some((e) => ('messageUuid' in e && (e.messageUuid === 'u7' || e.messageUuid === 'a7')) || (e.kind === 'turn.started' && e.userMessageUuid === 'u7'))).toBe(false);
    transport!.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // the review's second round: a bounded first page cut short before the launch's first message (a prompt too large to
  // cross beside the handshake) still answers the cursor, placed by the ring, which holds the launch whole; and the seam
  // reads no more of the stream than the page did (the journal past the ring is never replayed for it)
  it('answers a bounded first page cut short before the launch’s first message with the cursor, reading the stream once', async () => {
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(6));
    fs = new FsService({ paths: fixture.paths, emit: () => true });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const id = 'app-bounded' as AppSessionId;
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id }]);
    const service = fs;
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport!.push({ type: 'user', message: { role: 'user', content: `prompt 7 ${'y'.repeat(12_000)}` }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: 'u7', isReplay: true });
    await until(() => host.events(id).some((e) => e.kind === 'user.message' && e.messageUuid === 'u7'), 'the launch’s prompt');
    const reads = vi.spyOn(SessionStream.prototype, 'snapshot');
    const page = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, maxBytes: 4096 });
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
    expect(page.complete).toBe(false);
    expect(page.events.some((e) => e.kind === 'user.message' && e.messageUuid === 'u7')).toBe(false);
    expect(page.earlier).toBeDefined();
    const older: SessionEvent[] = [];
    for (let earlier: EventId | undefined = page.earlier; earlier !== undefined; ) {
      const before: CommandOutput<'session.events'> = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: earlier });
      older.unshift(...before.events);
      earlier = before.earlier;
    }
    expect(older.flatMap((e) => (e.kind === 'user.message' && typeof e.content === 'string' ? [e.content.split(' ').slice(0, 2).join(' ')] : []))).toEqual(Array.from({ length: 6 }, (_, i) => `prompt ${i + 1}`));
    transport!.exit(0);
    await host.ipc.table.get(id)!.exited;
  });
});

// perf-under-load M12's review (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a tab left unshown
// past the grace lets its quiet follow go, so switching back reads the transcript again. When that read outlasts the
// live first page's wait, the page still carries a cursor, and the pages before it come once the read is through.
describe('the live first page while the transcript is read again (perf-under-load M12)', () => {
  let fixture: StoreFixture;
  let fs: FsService | null = null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
  });
  afterEach(async () => {
    fs?.stop();
    fs = null;
    await fixture.dispose();
  });

  it('answers a cursor while the read outlasts its wait, and the pages before it once the read is through', { timeout: 30_000 }, async () => {
    await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(6));
    let slowMs = 0; // each read of the transcript waits this long: a long transcript read again
    fs = new FsService({
      paths: fixture.paths,
      emit: () => true,
      reconcileMs: 20,
      releaseMs: 100,
      // no index, so the release stops the follow and the switch back reads the whole transcript again, the case this
      // test is about (with the transcript index a follow in interest sleeps instead, and its wake reads only what was
      // appended: src/engine-host/fs/index-dormancy.test.ts)
      oracle: oracleFollow,
      openReader: (locate) => {
        const reader = new FsFileReader(locate);
        return { stat: () => reader.stat(), read: async (offset, length) => (slowMs > 0 && (await new Promise((resolve) => setTimeout(resolve, slowMs))), reader.read(offset, length)) };
      },
    });
    await fs.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    const id = 'app-switched' as AppSessionId;
    fs.bind([{ sessionId: LONG_SESSION, appSessionId: id }]);
    let shown = new Set<AppSessionId>([id]);
    const listeners = new Set<() => void>();
    fs.watchInterest({ set: () => new Set([id]), shown: () => shown, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) } satisfies InterestSource);
    const service = fs;
    const host = engineHost({
      diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
      diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
      checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => scriptedTransport({ onWrite: autoResponder(handshakeResponder()) }),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const prompts = (events: readonly SessionEvent[]) => events.flatMap((e) => (e.kind === 'user.message' && typeof e.content === 'string' ? [e.content.split(' ').slice(0, 2).join(' ')] : []));
    const first = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null }); // the tab's first page: its follow warm
    expect(first.earlier).toBeDefined();

    // another tab in front past the grace: the quiet follow goes; then a long read on the switch back
    shown = new Set();
    for (const listener of listeners) listener();
    await until(() => service.state().followed.length === 0, 'the quiet follow let go');
    slowMs = 5_000; // longer than the live page's 2 s wait (SNAPSHOT_WAIT_MS) and the page before it's
    shown = new Set([id]); // switched back: told, as main's report tells it
    for (const listener of listeners) listener();
    const started = Date.now();
    const back = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(Date.now() - started).toBeLessThan(2_900); // it waited its while, not for the whole read
    expect(back.earlier, 'a cursor though the transcript is still being read').toBeDefined();

    // the window's pager asks the page before it again while the host says it is still reading (older.ts `read`)
    const pages: SessionEvent[][] = [];
    let asks = 0;
    for (let earlier: EventId | undefined = back.earlier; earlier !== undefined; ) {
      const page: CommandOutput<'session.events'> = await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: earlier });
      asks += 1;
      if (page.events.length === 0 && !page.complete) {
        expect(page.earlier, 'still reading: the same cursor, asked again').toBe(earlier);
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      pages.unshift(page.events);
      earlier = page.earlier;
    }
    expect(asks).toBeGreaterThan(pages.length); // at least one answer said it was still reading
    expect(prompts(pages.flat())).toEqual(Array.from({ length: 6 }, (_, i) => `prompt ${i + 1}`));
  });

  // M12's confirming review: the "still reading" cursor names what issued it. A relaunch, a transcript rebind or an
  // engine stop between its issue and its use loses it ("unknown history cursor"), so the window starts over from its
  // newest page rather than prepend another launch's or transcript's history. Its page is worked out from what the first
  // page held and the ring, never by replaying the launch.
  describe('the still-reading cursor is tied to what issued it', () => {
    const OTHER_SESSION = '33333333-3333-4333-8333-333333333333';
    // the transcripts written and a follow that reads each slowly; `id` bound to the long one
    const slowService = async (id: AppSessionId) => {
      await fixture.addTranscript(LONG_DIR, LONG_SESSION, longTranscript(6));
      await fixture.addTranscript(LONG_DIR, OTHER_SESSION, longTranscript(2));
      fs = new FsService({
        paths: fixture.paths,
        emit: () => true,
        openReader: (locate) => {
          const reader = new FsFileReader(locate);
          return { stat: () => reader.stat(), read: async (offset, length) => (await new Promise((resolve) => setTimeout(resolve, 5_000)), reader.read(offset, length)) };
        },
      });
      await fs.start();
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
      await fs.bind([{ sessionId: LONG_SESSION as never, appSessionId: id }]);
      return fs;
    };
    // an engine host over `service` (a run of it: each is a host process of its own), `id` launched in it
    const launched = async (service: FsService, id: AppSessionId, deps: Partial<EngineIpcDeps> = {}) => {
      let transport: ScriptedTransport | null = null;
      const host = engineHost({
        diskEvents: (appSessionId, request, quiet) => service.eventsSnapshot(appSessionId, null, request, quiet),
        diskSeam: (appSessionId, journal) => service.historySeam(appSessionId, journal),
        diskTranscript: (appSessionId) => service.transcriptOf(appSessionId),
        checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
        spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })),
        ...deps,
      });
      // the engine's stop, as a real one ends: the process exits
      const stop = async () => {
        const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
        transport!.exit(0);
        await stopping;
      };
      await host.call('session.launch', { spec: spec({ appSessionId: id }) });
      await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
      const first = () => host.call('session.events', { appSessionId: id, afterSeq: null, limit: null }); // its transcript still being read
      const before = (cursor: EventId) => host.call('session.events', { appSessionId: id, afterSeq: null, limit: null, before: cursor });
      // the page before `cursor`, asked again while the host says it is still reading, as the window's pager does
      const read = async (cursor: EventId) => {
        let page = await before(cursor);
        for (let tries = 0; page.events.length === 0 && !page.complete && tries < 40; tries++) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          page = await before(cursor);
        }
        return page;
      };
      return { host, stop, first, before, read, transport: () => transport! };
    };
    const setUp = async (id: AppSessionId, deps: Partial<EngineIpcDeps> = {}) => {
      const service = await slowService(id);
      const run = await launched(service, id, deps);
      const page = await run.first();
      expect(page.earlier, 'a still-reading cursor').toBeDefined();
      return { ...run, service, cursor: page.earlier! };
    };
    const lost = (cursor: EventId) => new RegExp(`unknown history cursor: ${cursor}`);

    it('places the seam from what its first page held and the ring, never replaying the launch', { timeout: 60_000 }, async () => {
      const { cursor, read } = await setUp('app-ring' as AppSessionId);
      const reads = vi.spyOn(SessionStream.prototype, 'snapshot');
      const page = await read(cursor);
      expect(page.events.length, 'the pages before the seam, once read').toBeGreaterThan(0);
      expect(reads).not.toHaveBeenCalled(); // the launch's stream was not read again to place it
      reads.mockRestore();
    });

    it('is lost at a relaunch', { timeout: 30_000 }, async () => {
      const id = 'app-relaunched' as AppSessionId;
      const { host, stop, cursor, before } = await setUp(id);
      const firstLaunch = host.statuses(id).at(-1)!.launchId;
      await stop();
      await host.call('session.launch', { spec: spec({ appSessionId: id }) });
      await until(() => host.statuses(id).some((s) => s.launchId !== firstLaunch && s.process === 'ready'), 'the relaunch ready');
      await expect(before(cursor)).rejects.toThrow(lost(cursor));
    });

    it('is lost at a transcript rebind', { timeout: 30_000 }, async () => {
      const id = 'app-rebound' as AppSessionId;
      const { service, cursor, before } = await setUp(id);
      await service.bind([{ sessionId: OTHER_SESSION as never, appSessionId: id }]); // a /clear's new transcript
      await expect(before(cursor)).rejects.toThrow(lost(cursor));
    });

    // board 951, Landing 3's xhigh review (scalpel-2#1): the transcript is the one the first page was read against
    it('is never issued for a first page whose transcript was rebound while its seam was read', { timeout: 30_000 }, async () => {
      const id = 'app-rebound-first' as AppSessionId;
      const service = await slowService(id);
      const { first } = await launched(service, id);
      const asked = first(); // waits on the transcript's read
      await new Promise((resolve) => setTimeout(resolve, 200));
      await service.bind([{ sessionId: OTHER_SESSION as never, appSessionId: id }]); // a /clear's new transcript meanwhile
      const page = await asked;
      expect(page.earlier, 'no cursor into the transcript bound after the page was read').toBeUndefined();
    });

    // the confirming review's finding 1: nor rebound while the newest page itself was read (a ring that let go of the
    // launch's start reads it from the journal, asynchronously)
    it('is never issued for a first page whose transcript was rebound while that page was read', { timeout: 30_000 }, async () => {
      const id = 'app-rebound-snapshot' as AppSessionId;
      const service = await slowService(id);
      const { first } = await launched(service, id);
      const snapshot = SessionStream.prototype.snapshot;
      const slowed = vi.spyOn(SessionStream.prototype, 'snapshot').mockImplementation(async function (this: SessionStream, ...args) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return snapshot.apply(this, args);
      });
      const asked = first();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await service.bind([{ sessionId: OTHER_SESSION as never, appSessionId: id }]); // a /clear's new transcript meanwhile
      const page = await asked;
      slowed.mockRestore();
      expect(page.earlier, 'no cursor into the transcript bound while the page was read').toBeUndefined();
    });

    // the confirming review's finding 2: a placed cursor keeps naming its page, so a jump that took none of it (a message
    // in none of the history, a cancelled walk) leaves the window paging from the same cursor
    it('names the same page when asked again once placed', { timeout: 60_000 }, async () => {
      const { cursor, read, before } = await setUp('app-again' as AppSessionId);
      const page = await read(cursor);
      expect(page.events.length, 'the pages before the seam, once read').toBeGreaterThan(0);
      const again = await before(cursor);
      expect(again.events.map((event) => event.id)).toEqual(page.events.map((event) => event.id));
      expect(again.earlier).toBe(page.earlier);
    });

    it('is lost at an engine stop, also one that lands while its page is being read', { timeout: 30_000 }, async () => {
      const id = 'app-stopped' as AppSessionId;
      const { stop, cursor, before } = await setUp(id);
      const asked = before(cursor); // waits on the transcript's read
      await new Promise((resolve) => setTimeout(resolve, 200));
      await stop();
      await expect(asked).rejects.toThrow(lost(cursor));
      await expect(before(cursor)).rejects.toThrow(lost(cursor));
    });

    // scalpel-2#2: a stream kept after its process exited, which no other process holds, is still the session's newest
    // page, and the cursor its first page carries reads the pages before it
    it('issued after a normal exit, reads the pages before the seam', { timeout: 60_000 }, async () => {
      const id = 'app-exited' as AppSessionId;
      const service = await slowService(id);
      const { stop, first, read } = await launched(service, id);
      await stop();
      const page = await first();
      expect(page.earlier, 'a still-reading cursor').toBeDefined();
      expect((await read(page.earlier!)).events.length, 'the pages before the seam, once read').toBeGreaterThan(0);
    });

    // scalpel-2#3: a first page that named no message leaves the launch's first message to the ring; once the ring has
    // let go of the launch's start, that message may be gone, so the cursor is lost and the window starts over
    it('is lost when its first page named no message and the ring no longer holds the launch whole', { timeout: 60_000 }, async () => {
      const id = 'app-rolled' as AppSessionId;
      const { cursor, before, transport, host } = await setUp(id, { ringSize: 40 });
      const held = host.events(id).length;
      expect(held, 'the ring held the launch whole at its first page').toBeLessThan(40);
      for (let i = 0; i < 60; i++) {
        transport().push({ type: 'assistant', message: { id: `msg_r${i}`, model: 'm', role: 'assistant', content: [{ type: 'text', text: `reply ${i}` }] }, session_id: LONG_SESSION, parent_tool_use_id: null, uuid: `r${i}` });
      }
      await until(() => host.events(id).length >= held + 60, 'the replies streamed');
      let refusal: unknown = null;
      for (let tries = 0; tries < 40 && refusal === null; tries++) {
        const page = await before(cursor).catch((error: unknown) => ((refusal = error), null));
        if (page !== null && (page.events.length > 0 || page.complete)) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      expect(String(refusal), 'lost rather than a seam placed at a message the ring still holds').toMatch(lost(cursor));
    });

    // scalpel-2#5: a cursor names the host run that issued it, so a host started again never reads another's
    it('is lost in another run of the engine host, which issues its own', { timeout: 60_000 }, async () => {
      const id = 'app-restarted' as AppSessionId;
      const { service, cursor, stop } = await setUp(id);
      await stop();
      const again = await launched(service, id); // the replacement host, the same session launched in it
      const page = await again.first();
      expect(page.earlier, 'its own still-reading cursor').toBeDefined();
      expect(page.earlier).not.toBe(cursor);
      await expect(again.before(cursor)).rejects.toThrow(lost(cursor));
    });
  });
});

// C7 start: the catalogue's publication and the queue's pause reason through the host's handlers (C7 M1)
describe('catalog answers and publishes from handshake state through the host (C7)', () => {
  type Changed = { appSessionId: string; launchId: string; catalog: { revision: number; commands: unknown[] } };
  const changes = (host: ReturnType<typeof engineHost>, id: string) =>
    host.emitted.filter((e) => e.name === 'session.catalogChanged' && (e.payload as Changed).appSessionId === id).map((e) => e.payload as Changed);

  it('session.catalog is refused internal before any process, and published whole per launch, restarting at revision 1 with the new launchId', async () => {
    const host = engineHost();
    const id = 'app-catalog';
    await expect(host.handlers.get('session.catalog')!({ appSessionId: id })).rejects.toEqual(new HostCommandError({ code: 'internal', message: `unknown session ${id}` }));
    const first = (await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') })) as { session: EngineSessionStatus };
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(changes(host, id).map((c) => [c.launchId, c.catalog.revision])).toEqual([[first.session.launchId, 1]]);
    expect(changes(host, id)[0]!.catalog).toEqual(await host.call('session.catalog', { appSessionId: id as AppSessionId }));
    expect(changes(host, id)[0]!.catalog.commands).toHaveLength((INIT_RESPONSE.commands as unknown[]).length);
    // the publication follows the events that caused it, like every per-session event
    const names = host.emitted.filter((e) => (e.payload as { appSessionId?: string }).appSessionId === id).map((e) => e.name);
    expect(names.indexOf('session.catalogChanged')).toBeGreaterThan(names.indexOf('session.eventBatch'));
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });

    const second = (await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') })) as { session: EngineSessionStatus };
    await until(() => changes(host, id).length === 2, 'the second launch\'s catalogue');
    expect(changes(host, id).map((c) => [c.launchId, c.catalog.revision])).toEqual([[first.session.launchId, 1], [second.session.launchId, 1]]);
    expect(second.session.launchId).not.toBe(first.session.launchId);
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
  });

  it("session.queue and session.queue.list carry the pause reason; a state file older than the field lists none", async () => {
    const store = new FileSessionStateStore(userData);
    await store.saveQueue('app-legacy' as AppSessionId, { entries: [], paused: true });
    const host = engineHost({ store });
    expect(await host.call('session.queue.list', { appSessionId: 'app-legacy' as AppSessionId })).toEqual({ entries: [], paused: true });
    const id = 'app-pause';
    await host.call('session.launch', { spec: replaySpec(id, 'spikes/protocol-probe/fixtures/init.jsonl') });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.queue.setPaused', { appSessionId: id as AppSessionId, paused: true });
    expect(await host.call('session.queue.list', { appSessionId: id as AppSessionId })).toEqual({ entries: [], paused: true, pauseReason: 'user' });
    const last = host.emitted.filter((e) => e.name === 'session.queue' && (e.payload as { appSessionId: string }).appSessionId === id).at(-1)!.payload;
    expect(last).toEqual({ appSessionId: id, entries: [], paused: true, pauseReason: 'user' });
    await host.call('session.queue.setPaused', { appSessionId: id as AppSessionId, paused: false });
    expect(await host.call('session.queue.list', { appSessionId: id as AppSessionId })).toEqual({ entries: [], paused: false, pauseReason: null });
    await host.call('session.stop', { appSessionId: id as AppSessionId, reason: 'stop' });
  });
});
// C7 end

// C11 start: the host's binary configuration through `engine.configure` (C11 execution document, M1; C3's BinaryConfig).
// W13: the real probe over a scratch home whose ~/.local/bin/claude links to an installed version, and a chosen binary
// elsewhere; each prints its own version, and the plan carries the real path and the version the probe answered.
// Real stand-in binaries answer --version, so the cases get the timing projects' 30 s under a loaded machine.
describe('engine.configure answers binaryInfo and buildLaunch uses the resolved binary', { timeout: 30_000 }, () => {
  let root: string;
  let INSTALLED: string;
  let CONFIGURED: string;
  const script = (path: string, version: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `#!/bin/sh\necho "${version} (Claude Code)"\n`);
    chmodSync(path, 0o755);
    return path;
  };
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ipc-binary-')));
    INSTALLED = script(join(root, 'home/.local/share/claude/versions/2.1.287'), '2.1.287');
    mkdirSync(join(root, 'home/.local/bin'), { recursive: true });
    symlinkSync(INSTALLED, join(root, 'home/.local/bin/claude'));
    CONFIGURED = script(join(root, 'opt/claude-2.1.290'), '2.1.290');
  });
  const probe = () => createBinaryProbe({ home: join(root, 'home'), env: {}, captureEnv: async () => ({ PATH: '/usr/bin' }) });
  afterEach(() => {
    setBinaryConfig({ binaryPath: null }); // the host's configuration is module state
    rmSync(root, { recursive: true, force: true });
  });

  it('a missing path answers ok: false with the missing-binary error, and the next launch is refused binary_missing', async () => {
    const spawn = vi.fn();
    const host = engineHost({ spawn, binaryProbe: probe(), checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const info = await host.call('engine.configure', { binaryPath: '/nonexistent' });
    expect(info).toEqual({ path: '/nonexistent', testedVersion: TESTED_ENGINE_VERSION, version: null, ok: false, error: expect.stringContaining('no executable engine binary at /nonexistent'), declaresSystemPromptSnapshot: false /* P2-C */ });
    expect(await host.call('engine.binaryInfo', undefined)).toEqual(info);
    expect(await host.call('session.launch', { spec: spec() })).toEqual({ status: 'refused', reason: 'binary_missing', message: expect.stringContaining('/nonexistent') });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('null restores the installed binary and answers its real path and version, whatever the tested version', async () => {
    const host = engineHost({ binaryProbe: probe() });
    await host.call('engine.configure', { binaryPath: '/nonexistent' });
    expect(await host.call('engine.configure', { binaryPath: null })).toEqual({ path: INSTALLED, testedVersion: TESTED_ENGINE_VERSION, version: '2.1.287', ok: true, error: null, declaresSystemPromptSnapshot: false /* P2-C */ });
    expect(getBinaryConfig()).toEqual({ binaryPath: null });
  });

  it('a configured path is the bin of the next launch plan; an unconfigured host launches the installed binary by its real path', async () => {
    const plans: LaunchPlan[] = [];
    let transport: ScriptedTransport;
    const spawn = (plan: LaunchPlan) => {
      plans.push(plan);
      return transport;
    };
    const host = engineHost({ spawn, binaryProbe: probe(), checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const run = async (appSessionId: string) => {
      transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
      expect(await host.call('session.launch', { spec: spec({ appSessionId: appSessionId as AppSessionId, gateway: 'direct' }) })).toMatchObject({ status: 'launching' });
      transport.exit(0);
      await host.ipc.table.get(appSessionId as AppSessionId)!.exited;
    };
    await run('app-default');
    expect(await host.call('engine.configure', { binaryPath: CONFIGURED })).toMatchObject({ path: CONFIGURED, ok: true });
    await run('app-configured');
    expect(plans.map((p) => [p.bin, p.engineVersion])).toEqual([[INSTALLED, '2.1.287'], [CONFIGURED, '2.1.290']]);
  });

  it('refuses a relative path as invalid_input (the validator refuses it first) before touching the configuration', async () => {
    const host = engineHost({ binaryProbe: probe() });
    await expect(host.handlers.get('engine.configure')!({ binaryPath: 'claude' })).rejects.toMatchObject({ ipcError: { code: 'invalid_input' } });
    expect(getBinaryConfig()).toEqual({ binaryPath: null });
  });
});
// C11 end

// C12 start: the memory budget's host commands (C12 execution document, Interfaces "X2 additions"; M1 task 4)
describe('engine.policy.set and engine.budget (C12)', () => {
  const idle = { type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'idle-1', session_id: 's' };
  const reconnectTriggers = (journalPath: string) =>
    readFileSync(journalPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { frame: { event?: string; trigger?: string } }).filter((r) => r.frame.event === 'reconnect').map((r) => r.frame.trigger);

  it('engine.policy.set evaluates at once and answers the budget state; engine.budget answers it; the event carries each change and each release; the next launch after a release reconnects with process_exit', async () => {
    const transports: ScriptedTransport[] = [];
    const nextTransport = () => {
      const t = scriptedTransport({ pid: 4242, onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
      transports.push(t);
      return t;
    };
    const table = new ProcessTable({ ps: async () => '  4242     1   400\n' });
    const host = engineHost({ table, spawn: () => nextTransport(), binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    const budgetEvents = () => host.emitted.filter((e) => e.name === 'engine.budget').map((e) => e.payload as { releasing: string | null; limitKiB: number });

    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transports[0]!.push(idle);
    await until(() => table.get(id)!.status().engineState === 'idle', 'idle');
    await table.sampleMemory(); // records the row's lastEventSeq
    await table.sampleMemory(); // finds it unmoved: quiet from here
    expect(await host.call('engine.budget', undefined)).toMatchObject({ totalKiB: 400, over: false, releasing: null });

    const state = await host.call('engine.policy.set', { enabled: true, limitKiB: 100, statefulMcpServers: ['c12-kernel'] });
    expect(state).toMatchObject({ limitKiB: 100, totalKiB: 400, over: true, candidates: 1, releasing: id, lastRelease: { appSessionId: id, totalKiB: 400 } });
    expect(budgetEvents().at(-1)).toMatchObject({ limitKiB: 100, releasing: id });
    expect(transports[0]!.requestsOf('end_session').map((r) => r.request.reason)).toEqual(['stop']);
    transports[0]!.exit(0);
    await until(() => host.statuses(id).some((s) => s.process === 'exited'), 'exited');
    expect(host.statuses(id).at(-1)!.exit).toMatchObject({ reason: 'budget', release: { limitKiB: 100, totalKiB: 400 } });
    expect(await host.call('engine.budget', undefined)).toMatchObject({ releasing: null });
    expect(budgetEvents().at(-1)).toMatchObject({ releasing: null });

    // the resume after the release: its reconnect rows name process_exit; the launch after that one is the owner's again
    const resume = spec({ resume: { sessionId: '33333333-3333-4333-8333-333333333333' as never, fork: false } });
    await host.call('engine.policy.set', { enabled: true, limitKiB: 1_000_000, statefulMcpServers: [] }); // no further release
    await host.call('session.launch', { spec: resume });
    await until(() => host.statuses(id).at(-1)?.process === 'ready', 'resumed');
    expect(reconnectTriggers(table.get(id)!.status().journalPath)).toEqual(['process_exit', 'process_exit']);
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transports[1]!.requestsOf('end_session').length === 1, 'end_session');
    transports[1]!.exit(0);
    await stopping;
    await host.call('session.launch', { spec: resume });
    await until(() => host.statuses(id).at(-1)?.process === 'ready', 'resumed again');
    expect(reconnectTriggers(table.get(id)!.status().journalPath)).toEqual(['user', 'user']);
    const last = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transports[2]!.requestsOf('end_session').length === 1, 'end_session');
    transports[2]!.exit(0);
    await last;
  });

  // M2: an archive of a released session drops its released id with the row, so the unarchived session's next launch
  // is a fresh one (trigger user), not a resume after a release
  it('an archive of a released session drops the released id: the next launch reconnects as the owner’s', async () => {
    const transports: ScriptedTransport[] = [];
    const nextTransport = () => {
      const t = scriptedTransport({ pid: 4242, onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
      transports.push(t);
      return t;
    };
    const table = new ProcessTable({ ps: async () => '  4242     1   400\n' });
    const host = engineHost({ table, spawn: () => nextTransport(), binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transports[0]!.push(idle);
    await until(() => table.get(id)!.status().engineState === 'idle', 'idle');
    await table.sampleMemory();
    await host.call('engine.policy.set', { enabled: true, limitKiB: 100, statefulMcpServers: [] });
    transports[0]!.exit(0);
    await until(() => host.statuses(id).some((s) => s.process === 'exited'), 'released');
    expect(await host.call('session.stop', { appSessionId: id, reason: 'archive' })).toMatchObject({ exited: true });
    expect(table.get(id)).toBeUndefined(); // the archive released the row
    expect(table.takeReleased(id)).toBe(false);
    await host.call('engine.policy.set', { enabled: true, limitKiB: 1_000_000, statefulMcpServers: [] });
    await host.call('session.launch', { spec: spec({ resume: { sessionId: '33333333-3333-4333-8333-333333333333' as never, fork: false } }) });
    await until(() => host.statuses(id).at(-1)?.process === 'ready', 'resumed');
    expect(reconnectTriggers(table.get(id)!.status().journalPath)).toEqual(['user', 'user']);
    const last = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transports[1]!.requestsOf('end_session').length === 1, 'end_session');
    transports[1]!.exit(0);
    await last;
  });

  it('the launched session reads the stateful servers of the policy in force', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
    const host = engineHost({ table, spawn: () => transport, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [{ name: 'c12-kernel', status: 'connected', source: 'project' }], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-1' });
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' });
    await until(() => table.get(id)!.status().mcpServers.length === 1 && table.get(id)!.status().turn === null, 'init');
    expect(table.get(id)!.status().keepAlive).toEqual([]);
    await host.call('engine.policy.set', { enabled: true, limitKiB: 1_000_000, statefulMcpServers: ['c12-kernel'] });
    expect(host.statuses(id).at(-1)!.keepAlive).toEqual(['stateful_mcp']);
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    await stopping;
  });
});
// C12 end

// C12 start: a dropped exited row (C12 execution document, M1 task 5)
describe('exited rows beyond the cap leave the host (C12)', () => {
  it('drops the oldest exited row, its stream and its spec without session.forgotten, keeps its state file, and session.events answers it from disk', async () => {
    const transports: ScriptedTransport[] = [];
    const table = new ProcessTable({ ps: async () => '', exitedRowsMax: 1 });
    const disk = vi.fn(async () => ({ events: [] as SessionEvent[], complete: true }));
    const host = engineHost({
      table, diskEvents: disk, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => {
        const t = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
        transports.push(t);
        return t;
      },
    });
    for (const [i, id] of (['app-one', 'app-two'] as AppSessionId[]).entries()) {
      await host.call('session.launch', { spec: spec({ appSessionId: id }) });
      await until(() => host.statuses(id).some((s) => s.process === 'ready'), `${id} ready`);
      const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
      await until(() => transports[i]!.requestsOf('end_session').length === 1, 'end_session');
      transports[i]!.exit(0);
      await stopping;
    }
    expect(table.get('app-one' as AppSessionId)).toBeUndefined();
    expect(host.emitted.some((e) => e.name === 'session.forgotten')).toBe(false);
    expect(existsSync(join(userData, 'engine-host', 'state', 'app-one.json'))).toBe(true);
    expect(await host.call('session.events', { appSessionId: 'app-one', afterSeq: null, limit: null })).toEqual({ events: [], complete: true, lastSeq: 0 });
    expect(disk).toHaveBeenCalledWith('app-one', { before: null, limit: null, agentId: null }, false);
    const two = await host.call('session.events', { appSessionId: 'app-two', afterSeq: null, limit: null });
    expect(two.events.length).toBeGreaterThan(0); // still this host's stream
    expect(disk).toHaveBeenCalledTimes(1);
  });
});
// C12 end

// W7 (charter §4.3 as amended 2026-10-01): a process that exited while a foreign one holds the session (it yielded,
// or it stopped beside a terminal that resumed the id) is not the session's history: `session.events` reads disk then.
describe('session.events after an exit reads disk while a foreign process holds the session (W7)', () => {
  it('answers the stream while live and after an exit no foreign process took, the transcript after an exit one did, also once it left', async () => {
    const disk = vi.fn(async () => ({ events: [] as SessionEvent[], complete: true }));
    // the fs service's answer: a foreign holder from `from` (ms) on, and gone at `until` (ms), if it went
    const held = { from: null as number | null, until: null as number | null };
    const heldElsewhere = (_id: AppSessionId, since: string | null) => held.from !== null && (held.until === null || (since !== null && held.until >= Date.parse(since)));
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      diskEvents: disk, heldElsewhere, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) })),
    });
    const id = 'app-yielded' as AppSessionId;
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    held.from = Date.now(); // a terminal joins: the live process is still the session's source
    await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(disk).not.toHaveBeenCalled();
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transport!.requestsOf('end_session').length === 1, 'end_session');
    transport!.exit(0);
    await stopping;
    expect(await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null })).toEqual({ events: [], complete: true, lastSeq: 0 });
    expect(disk).toHaveBeenCalledWith(id, { before: null, limit: null, agentId: null }, false);
    held.until = Date.now() + 1; // the terminal exits after MAWS's process did: the transcript stays the history
    await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(disk).toHaveBeenCalledTimes(2);
    held.until = Date.parse(host.statuses(id).at(-1)!.exit!.at) - 1_000; // a foreign holder that left before the exit
    await host.call('session.events', { appSessionId: id, afterSeq: null, limit: null });
    expect(disk).toHaveBeenCalledTimes(2); // the exited stream is the history
  });
});

// W7 review finding: the yield's stop is decided in the host, against the process as it is when the stop arrives.
describe('session.stop { ifIdle } stops only a process that could end without losing work (W7)', () => {
  it('answers skipped and sends nothing while a message is in flight, and stops an idle process', async () => {
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) })),
    });
    const id = 'app-if-idle' as AppSessionId;
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    await host.call('session.send', { appSessionId: id, content: 'begun after the status the yield read' });
    expect(await host.call('session.stop', { appSessionId: id, reason: 'stop', ifIdle: true })).toEqual({ exited: false, code: null, signal: null, skipped: true });
    expect(transport!.requestsOf('end_session')).toHaveLength(0);
    expect(host.statuses(id).at(-1)?.process).toBe('ready');
  });

  it('stops at once when nothing holds the process', async () => {
    let transport: ScriptedTransport | null = null;
    const host = engineHost({
      binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) })),
    });
    const id = 'app-if-idle-2' as AppSessionId;
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop', ifIdle: true });
    await until(() => transport!.requestsOf('end_session').length === 1, 'end_session');
    transport!.exit(0);
    expect((await stopping).skipped).toBeUndefined();
  });
});

// The attention sidebar: a person's archive ends a process that only waits, and no work.
describe('session.stop { unlessWorking } ends only a process that waits for the next prompt', () => {
  const CRON = { id: 'c1', schedule: '0 9 * * *', recurring: true, prompt: 'Report' };
  const live = async (id: AppSessionId) => {
    let transport!: ScriptedTransport;
    const host = engineHost({
      binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }),
      spawn: () => (transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) })),
    });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    return { host, transport, archive: () => host.call('session.stop', { appSessionId: id, reason: 'archive', unlessWorking: true }), now: () => host.statuses(id).at(-1)! };
  };
  const tasks = (list: { task_id: string; task_type: string; description: string; ambient?: boolean }[], uuid: string) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: list, uuid, session_id: 's' });
  const SKIPPED = { exited: false, code: null, signal: null, skipped: true };

  it('ends an idle live process at once', async () => {
    const { transport, archive } = await live('app-waits' as AppSessionId);
    const archiving = archive();
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    expect((await archiving).skipped).toBeUndefined();
  });

  it('leaves one with a background command, until the command ends; the engine’s own housekeeping holds nothing', async () => {
    const { transport, archive, now } = await live('app-command' as AppSessionId);
    transport.push(tasks([{ task_id: 't1', task_type: 'local_bash', description: 'sleep 900' }], 'bg-1'));
    await until(() => now().backgroundTasks.length === 1, 'the command');
    expect(await archive()).toEqual(SKIPPED);
    expect(transport.requestsOf('end_session')).toHaveLength(0);
    transport.push(tasks([{ task_id: 't2', task_type: 'local_agent', description: 'memory', ambient: true }], 'bg-2'));
    await until(() => now().backgroundTasks[0]?.ambient === true, 'housekeeping alone');
    const archiving = archive();
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    await archiving;
  });

  it('leaves one whose turn began after the person looked', async () => {
    const { host, transport, archive, now } = await live('app-between' as AppSessionId);
    expect(now().turn).toBeNull(); // what the window saw
    await host.call('session.send', { appSessionId: 'app-between' as AppSessionId, content: 'one more thing' });
    expect(await archive()).toEqual(SKIPPED);
    expect(transport.requestsOf('end_session')).toHaveLength(0);
    expect(now().process).toBe('ready');
  });

  it('leaves one a person’s message is on its way to, though no turn is open yet', async () => {
    const { host, transport, archive } = await live('app-steer' as AppSessionId);
    const steering = host.call('session.steer', { appSessionId: 'app-steer' as AppSessionId, content: 'and the tests', priority: 'next' });
    expect(await archive()).toEqual(SKIPPED);
    await steering;
    expect(transport.requestsOf('end_session')).toHaveLength(0);
  });

  it('leaves one with a schedule', async () => {
    const { transport, archive, now } = await live('app-cron' as AppSessionId);
    transport.push({ type: 'control_request', request_id: 'stop-1', request: { subtype: 'hook_callback', callback_id: 'maws_Stop_1', input: { hook_event_name: 'Stop', session_id: 's', stop_hook_active: false, last_assistant_message: 'Done.', background_tasks: [], session_crons: [CRON] } } });
    await until(() => (now().work?.crons.length ?? 0) === 1, 'the schedule');
    expect(await archive()).toEqual(SKIPPED);
  });
});

describe('F2 persisted queue and cwd regressions', () => {
  it('edits and removes retained prompts without launching a session, preserving the pause', async () => {
    const store = new FileSessionStateStore(userData);
    const id = 'app-retained' as AppSessionId;
    await store.saveQueue(id, { entries: [{ queueId: 'q1', appSessionId: id, content: 'old', createdAt: '2026-10-02T00:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: true, steer: false }], paused: true, pauseReason: 'interrupt' });
    const host = engineHost({ store });
    expect(host.ipc.table.get(id)).toBeUndefined();
    expect(await host.call('session.queue.edit', { appSessionId: id, queueId: 'q1', content: 'revised' })).toMatchObject({ content: 'revised', uncertain: false });
    expect(await host.call('session.queue.list', { appSessionId: id })).toMatchObject({ paused: true, pauseReason: 'interrupt', entries: [{ content: 'revised' }] });
    await host.call('session.queue.remove', { appSessionId: id, queueId: 'q1' });
    expect(await store.loadQueue(id)).toMatchObject({ entries: [], paused: true, pauseReason: 'interrupt' });
    expect(host.ipc.table.get(id)).toBeUndefined();
    for (const name of ['session.queue.edit', 'session.queue.remove'] as const) {
      await expect(host.handlers.get(name)!({ appSessionId: '../escape', queueId: 'q1', content: 'bad' })).rejects.toThrow();
    }
  });

  it.each(['edit', 'remove'] as const)('an acknowledged saved queue %s survives overlapping launch recovery', async (mutation) => {
    const store = new FileSessionStateStore(userData);
    const id = 'app-recover-edit' as AppSessionId;
    await store.saveQueue(id, { entries: [{ queueId: 'q1', appSessionId: id, content: 'old', createdAt: '2026-10-02T00:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: true, steer: false }], paused: true, pauseReason: 'interrupt' });
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ initialize: () => null })) });
    const host = engineHost({ store, spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    await host.call('session.launch', { spec: spec({ appSessionId: id }) });
    await until(() => transport.requestsOf('initialize').length === 1, 'initialize');
    const session = host.ipc.table.get(id)!;
    let finishSave!: () => void;
    const held = new Promise<void>((resolve) => { finishSave = resolve; });
    let saveStarted!: () => void;
    const saving = new Promise<void>((resolve) => { saveStarted = resolve; });
    const save = store.saveQueue.bind(store);
    vi.spyOn(store, 'saveQueue').mockImplementationOnce(async (sessionId, queue) => {
      saveStarted();
      await held; // the mutation has read the old queue, but has not yet committed it
      await save(sessionId, queue);
    });
    const changing = mutation === 'edit'
      ? host.call('session.queue.edit', { appSessionId: id, queueId: 'q1', content: 'revised' })
      : host.call('session.queue.remove', { appSessionId: id, queueId: 'q1' });
    await saving;
    let recoveryStarted!: () => void;
    const recovering = new Promise<void>((resolve) => { recoveryStarted = resolve; });
    const recover = session.queue.recover.bind(session.queue);
    vi.spyOn(session.queue, 'recover').mockImplementation(() => {
      recoveryStarted();
      return recover();
    });
    transport.answer('initialize', INIT_RESPONSE);
    await recovering; // without transaction coordination this queues a stale file load before the edit's save
    finishSave();
    await changing;
    await until(() => session.lifecycle === 'ready', 'recovered launch');
    // ticket 790: removing the last held row ends the interrupt pause that held it
    const expected = mutation === 'edit' ? { entries: [expect.objectContaining({ content: 'revised', uncertain: false })], paused: true, pauseReason: 'interrupt' } : { entries: [], paused: false, pauseReason: null };
    expect(session.queue.state).toMatchObject(expected);
    expect(await store.loadQueue(id)).toMatchObject(expected);
    transport.exit(0);
    await session.exited;
  });

  it('set_cwd success without replacement init changes status and the subsequent bash cwd; needs_trust does not', async () => {
    // pass2/trust-no-attestation seq 11 and 18: no replacement system/init follows success.
    const fixture = readFileSync(join(REPO_ROOT, 'spikes/protocol-probe/fixtures/pass2/trust-no-attestation.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number; frame: { response: { response: Record<string, unknown> } } });
    const denied = fixture.find((r) => r.seq === 11)!.frame.response.response;
    const accepted = fixture.find((r) => r.seq === 18)!.frame.response.response;
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ set_cwd: (r) => ({ response: r.trust_accepted ? accepted : denied }) })) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(await host.call('session.setCwd', { appSessionId: id, path: accepted.cwd as string, trust: null })).toMatchObject({ status: 'needs_trust' });
    expect(host.ipc.table.get(id)!.status().cwd).toBe('/tmp/maws-ipc');
    await host.call('session.setCwd', { appSessionId: id, path: accepted.cwd as string, trust: { accepted: true, directory: accepted.cwd as string } });
    await host.call('session.bash', { appSessionId: id, command: 'pwd' });
    expect(transport.writes.find((w) => w.type === 'bash_command')).toMatchObject({ command: 'pwd', cwd: accepted.cwd });
    expect(host.ipc.table.get(id)!.status().cwd).toBe(accepted.cwd);
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });
});

// E1 start: the maws tool server's commands and its pane request (E1 execution document, Interfaces "IPC")
describe('maws.* commands (E1 M1)', () => {
  it('registers each maws command, immediate; a session this host does not hold has no ask and nothing pending', async () => {
    const host = engineHost();
    expect(Object.keys(MAWS_DEADLINE_SHAPES).sort()).toEqual(Object.keys(mawsSchema.commands).sort());
    for (const name of Object.keys(mawsSchema.commands)) expect(host.handlers.has(name), name).toBe(true);
    expect(await host.call('maws.asks.list', { appSessionId: 'app-none' })).toEqual({ asks: [] });
    expect(await host.call('maws.ask.answer', { appSessionId: 'app-none', askId: 'toolu_1', answers: [] })).toEqual({ outcome: 'not_pending' });
    expect(await host.call('maws.pane.answer', { appSessionId: 'app-none', requestId: 'r1', result: { ok: false, error: 'x' } })).toEqual({ outcome: 'not_pending' });
  });

  it("relays a show_pane's request to the windows as maws.pane.show and takes their answer", async () => {
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport.push({ type: 'control_request', request_id: 'mcp-1', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'terminal' } } } } });
    await until(() => host.emitted.some((e) => e.name === 'maws.pane.show'), 'the pane request');
    expect(host.emitted.find((e) => e.name === 'maws.pane.show')!.payload).toEqual({ appSessionId: id, requestId: 'mcp-1', pane: 'terminal', target: null, line: null });
    const opened = { kind: 'panel-tool', toolId: 'terminal', tabId: 'terminal:1', title: 'Terminal' } as const;
    expect(await host.call('maws.pane.answer', { appSessionId: id, requestId: 'mcp-1', result: { ok: true, opened } })).toEqual({ outcome: 'delivered' });
    expect(await host.call('maws.pane.answer', { appSessionId: id, requestId: 'mcp-1', result: { ok: true, opened } })).toEqual({ outcome: 'not_pending' });
    await until(() => transport.writes.some((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === 'mcp-1'), 'the answer');
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // E10 (X13, §Design 4): the app's presence reaches each session's bridges through the launcher, so with no app
  // attached a show_pane fails at once with appNotOpen and no maws.pane.show is emitted; P5 O3-D M3: the presence, not the
  // connection, which stays (`mawsd`'s permanent link with no app attached)
  it('answers show_pane with appNotOpen at once and emits nothing when no app is attached, its client connected', async () => {
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }), hasClient: () => true, appAttached: () => false });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport.push({ type: 'control_request', request_id: 'mcp-1', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'terminal' } } } } });
    const answered = () => transport.writes.find((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === 'mcp-1') as { response: { response: { mcp_response: { result: unknown } } } } | undefined;
    await until(() => answered() !== undefined, 'the answer');
    expect(answered()!.response.response.mcp_response.result).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.appNotOpen('show_pane') }], isError: true });
    expect(host.emitted.some((e) => e.name === 'maws.pane.show')).toBe(false);
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // G6: the pending ask is host memory, so a window that reloads (and so lost everything it held) lists it again and
  // answers it; answers that do not fit are invalid input and change nothing
  it('lists a pending ask to any caller and answers it by command; a mismatched answer is invalid_input', async () => {
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const question = { id: 'q1', question: 'Proceed?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] };
    transport.push({ type: 'control_request', request_id: 'mcp-ask', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ask', arguments: { blocking: true, questions: [question] }, _meta: { 'claudecode/toolUseId': 'toolu_ask' } } } } });
    const listed = { askId: 'toolu_ask', toolUseId: 'toolu_ask', requestId: 'mcp-ask', blocking: true, title: null, context: null, questions: [question], openedAt: expect.any(String) };
    await until(() => host.ipc.table.get(id)!.asks().length === 1, 'the pending ask');
    expect(await host.call('maws.asks.list', { appSessionId: id })).toEqual({ asks: [listed] });
    expect(await host.call('maws.asks.list', { appSessionId: id })).toEqual({ asks: [listed] }); // after a reload: the same ask
    await expect(host.call('maws.ask.answer', { appSessionId: id, askId: 'toolu_ask', answers: [] })).rejects.toMatchObject({ ipcError: { code: 'invalid_input', message: 'ask toolu_ask: no answer for question q1' } });
    const answers = [{ id: 'q1', question: 'Proceed?', status: 'answered' as const, value: ['Yes'] }];
    expect(await host.call('maws.ask.answer', { appSessionId: id, askId: 'toolu_ask', answers })).toEqual({ outcome: 'delivered' });
    expect(await host.call('maws.ask.answer', { appSessionId: id, askId: 'toolu_ask', answers })).toEqual({ outcome: 'not_pending' });
    expect(await host.call('maws.asks.list', { appSessionId: id })).toEqual({ asks: [] });
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });
});
// E1 end

// E3 start: the side-question log through its commands (E3 execution document, Design §7; M1)
describe('side questions (E3 M1)', () => {
  it('registers the host’s two side commands, immediate; a session this host does not hold has no side question', async () => {
    const host = engineHost();
    const hostOwned = Object.entries(sideSchema.commands).filter(([, spec]) => spec.owner === 'engine-host').map(([name]) => name);
    expect(Object.keys(SIDE_DEADLINE_SHAPES).sort()).toEqual(hostOwned.sort());
    expect(Object.values(SIDE_DEADLINE_SHAPES)).toEqual(['immediate', 'immediate']);
    for (const name of hostOwned) expect(host.handlers.has(name), name).toBe(true);
    expect(await host.call('side.question.list', { appSessionId: 'app-none' })).toEqual({ exchanges: [] });
    expect(await host.call('side.question.clear', { appSessionId: 'app-none' })).toEqual({});
  });

  it('logs each side question, sends the answered exchanges as history, settles on the completion, and fails the pending one at exit', async () => {
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const completions = () => host.emitted.filter((e) => e.name === 'session.operation').map((e) => e.payload as { opId: string; command: string });

    const first = await host.call('session.sideQuestion', { appSessionId: id, question: 'What word?' });
    expect(transport.requestsOf('side_question').at(-1)!.request).toEqual({ subtype: 'side_question', question: 'What word?' });
    expect(await host.call('side.question.list', { appSessionId: id })).toEqual({ exchanges: [expect.objectContaining({ id: first.opId, question: 'What word?', state: 'pending' })] });
    transport.answer('side_question', { response: 'ZEBRA', synthetic: false });
    await until(() => completions().some((c) => c.opId === first.opId), 'the first completion');
    expect((await host.call('side.question.list', { appSessionId: id })).exchanges[0]).toMatchObject({ id: first.opId, state: 'answered', response: 'ZEBRA', synthetic: false, answeredAt: expect.any(String) });

    const second = await host.call('session.sideQuestion', { appSessionId: id, question: 'Lowercase?' });
    expect(transport.requestsOf('side_question').at(-1)!.request).toEqual({ subtype: 'side_question', question: 'Lowercase?', history: [{ question: 'What word?', response: 'ZEBRA' }] });
    transport.answer('side_question', { response: 'tools?', synthetic: true });
    await until(() => completions().some((c) => c.opId === second.opId), 'the second completion');

    // E11: a retry names the failed entry it asks again; the log drops that entry once the retry is entered
    const failing = await host.call('session.sideQuestion', { appSessionId: id, question: 'Fail?' });
    transport.answer('side_question', undefined, 'Side question cancelled');
    await until(() => completions().some((c) => c.opId === failing.opId), 'the failing completion');
    const retried = await host.call('session.sideQuestion', { appSessionId: id, question: 'Fail?', retryOf: failing.opId });
    expect(transport.requestsOf('side_question').at(-1)!.request).toEqual({ subtype: 'side_question', question: 'Fail?', history: [{ question: 'What word?', response: 'ZEBRA' }] });
    expect((await host.call('side.question.list', { appSessionId: id })).exchanges.map((e) => [e.id, e.state])).toEqual([[first.opId, 'answered'], [second.opId, 'answered'], [retried.opId, 'pending']]);
    transport.answer('side_question', { response: 'no', synthetic: false });
    await until(() => completions().some((c) => c.opId === retried.opId), 'the retry’s completion');

    await host.call('side.question.clear', { appSessionId: id });
    const third = await host.call('session.sideQuestion', { appSessionId: id, question: 'Still there?' });
    expect(transport.requestsOf('side_question').at(-1)!.request).toEqual({ subtype: 'side_question', question: 'Still there?' }); // cleared: no history
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
    expect(await host.call('side.question.list', { appSessionId: id })).toEqual({ exchanges: [expect.objectContaining({ id: third.opId, state: 'failed', error: 'The session ended' })] });
  });
});
// E3 end
// E2 start: the capture bridge through the launcher's sessions and the host's artifact store (E2 Design §7; P3-L M6b: the
// store's own change feed replaced `deliverables.changed`, and a download is a File artifact)
describe('the capture bridge and an agent’s downloads (E2 M1, E13)', () => {
  // P3-A (M6): the artifact tools write through the host's artifact store, handed to every launch
  let documents: Documents;
  beforeEach(() => {
    documents = openDocuments(userData, () => {})!;
  });
  afterEach(() => documents.close());

  it('records a finished download as a File artifact of the session that holds it, once per path; not_held elsewhere', async () => {
    const file = join(userData, 'cua-report.pdf');
    writeFileSync(file, '%PDF-1.4');
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }), artifacts: () => documents.store });
    const id = 'app-ipc' as AppSessionId;
    const download = { appSessionId: id, tabId: 'b_0123456789ab', path: file, filename: 'cua-report.pdf', url: 'http://127.0.0.1:5000/report.pdf', bytes: 8 };
    expect(MAWS_DEADLINE_SHAPES['maws.download.recorded']).toBe('bounded');
    expect(await host.call('maws.download.recorded', { ...download, appSessionId: 'app-none' })).toEqual({ outcome: 'not_held' });
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(await host.call('maws.download.recorded', download)).toEqual({ outcome: 'recorded' });
    expect(await host.call('maws.download.recorded', download)).toEqual({ outcome: 'duplicate' });
    const [artifact, ...more] = documents.store.list({ kind: 'file' });
    expect(more).toEqual([]);
    expect(artifact).toMatchObject({ title: 'cua-report.pdf', linkedPath: file, createdBy: { kind: 'session', appSessionId: id } });
    expect(documents.store.links(artifact!.id).map((link) => [link.appSessionId, link.role])).toEqual([[id, 'created']]);
    expect(host.emitted.some((e) => (e.name as string) === 'deliverables.changed')).toBe(false);
    expect(existsSync(join(userData, 'deliverables'))).toBe(false);
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  it("relays a screenshot's request as maws.artifact.capture, answered by maws.artifact.captured", async () => {
    const page = join(userData, 'dashboard.html');
    writeFileSync(page, '<h1>HELLO_E2</h1>');
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }), artifacts: () => documents.store });
    const id = 'app-ipc' as AppSessionId;
    expect(await host.call('maws.artifact.captured', { appSessionId: 'app-none', requestId: 'r1', result: { ok: false, error: 'x' } })).toEqual({ outcome: 'not_pending' });
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    const call = (requestId: string, name: string, args: unknown) =>
      transport.push({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } } } });
    call('mcp-create', 'artifact_create', { id: 'dash', html_path: page, title: 'Dashboard' });
    await until(() => documents.store.resolve('dash', [id]) !== null, 'the page');
    const changed = { id: documents.store.resolve('dash', [id])! };
    call('mcp-shot', 'artifact_screenshot', { id: 'dash', width: 640, height: 480 });
    await until(() => host.emitted.some((e) => e.name === 'maws.artifact.capture'), 'the capture request');
    expect(host.emitted.find((e) => e.name === 'maws.artifact.capture')!.payload).toEqual({ appSessionId: id, requestId: 'mcp-shot', artifactId: changed.id, revision: documents.store.revision(changed.id), width: 640, height: 480 });
    const result = { ok: true as const, png: 'iVBORw0KGgo=', width: 640, height: 480, consoleErrors: [] };
    expect(await host.call('maws.artifact.captured', { appSessionId: id, requestId: 'mcp-shot', result })).toEqual({ outcome: 'delivered' });
    expect(await host.call('maws.artifact.captured', { appSessionId: id, requestId: 'mcp-shot', result })).toEqual({ outcome: 'not_pending' });
    await until(() => transport.writes.some((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === 'mcp-shot'), 'the answer');
    // P3-A M7: `artifact_export` asks main over maws.artifact.export, answered by maws.artifact.exported
    expect(await host.call('maws.artifact.exported', { appSessionId: 'app-none', requestId: 'r1', answer: { ok: false, error: 'x' } })).toEqual({ outcome: 'not_pending' });
    call('mcp-export', 'artifact_export', { artifact: 'dash', format: 'pdf' });
    await until(() => host.emitted.some((e) => e.name === 'maws.artifact.export'), 'the export request');
    const asked = host.emitted.find((e) => e.name === 'maws.artifact.export')!.payload as { path: string; revision: number };
    expect(asked).toEqual({ appSessionId: id, requestId: 'mcp-export', artifactId: changed.id, kind: 'html', format: 'pdf', revision: documents.store.revision(changed.id), path: join(userData, 'artifacts', changed.id, 'exports', `${asked.revision}-pdf.pdf`) });
    writeFileSync(asked.path, '%PDF-1.7'); // main writes it where the host named
    const exported = { ok: true as const, revision: asked.revision, path: asked.path };
    expect(await host.call('maws.artifact.exported', { appSessionId: id, requestId: 'mcp-export', answer: exported })).toEqual({ outcome: 'delivered' });
    expect(await host.call('maws.artifact.exported', { appSessionId: id, requestId: 'mcp-export', answer: exported })).toEqual({ outcome: 'not_pending' });
    await until(() => transport.writes.some((w) => w.type === 'control_response' && JSON.stringify(w).includes('mcp-export') && JSON.stringify(w).includes('exported')), 'the export’s answer');
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });

  // P2-E1 start (2026-10-09): the artifact scope beside the spec, and one write chain for every session of the host (D10)
  it("session.launch's artifactScope reaches the thread's tools, and the parent's and the thread's writes take distinct versions of one page", async () => {
    const page = join(userData, 'dashboard.html');
    writeFileSync(page, '<h1>HELLO_E1</h1>');
    const transports = [scriptedTransport({ onWrite: autoResponder(handshakeResponder()) }), scriptedTransport({ onWrite: autoResponder(handshakeResponder()) })];
    const [parentT, threadT] = transports as [ScriptedTransport, ScriptedTransport];
    const queue = [...transports];
    const host = engineHost({ spawn: () => queue.shift()!, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }), artifacts: () => documents.store });
    const parent = 'app-parent' as AppSessionId;
    const thread = 'app-thread' as AppSessionId;
    const launch = commands['session.launch'].input;
    expect(launch.safeParse({ spec: spec(), artifactScope: [parent] }).success).toBe(true);
    expect(launch.safeParse({ spec: spec(), artifactScope: Array.from({ length: 17 }, (_, k) => `app-${k}`) }).success).toBe(false);
    // A launch answers before its process spawns (the session loads its state first), so two launches in flight spawn in
    // either order; the queue hands transports out in spawn order, so the thread launches once the parent's process is up.
    await host.call('session.launch', { spec: spec({ appSessionId: parent }) });
    await until(() => host.statuses(parent).some((s) => s.process === 'ready'), 'the parent ready');
    await host.call('session.launch', { spec: spec({ appSessionId: thread }), artifactScope: [parent] });
    await until(() => host.statuses(thread).some((s) => s.process === 'ready'), 'the thread ready');
    const call = (transport: ScriptedTransport, requestId: string, name: string, args: unknown) =>
      transport.push({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } } } });
    const answerOf = (transport: ScriptedTransport, requestId: string) =>
      (transport.writes.find((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === requestId) as { response: { response: { mcp_response: { result: { content: { text: string }[] } } } } } | undefined)
        ?.response.response.mcp_response.result.content[0]!.text;
    const answered = async (transport: ScriptedTransport, requestId: string) => {
      await until(() => answerOf(transport, requestId) !== undefined, `the answer to ${requestId}`);
      return JSON.parse(answerOf(transport, requestId)!) as Record<string, unknown>;
    };
    call(parentT, 'mcp-create', 'artifact_create', { id: 'dash', html_path: page, title: 'Dashboard' });
    const { deliverableId, revision } = await answered(parentT, 'mcp-create');
    // P3-A (M6): the thread reads the parent's page, then publishes over it (the retired update's call)
    call(threadT, 'mcp-thread-read', 'artifact_read', { artifact: 'dash' });
    const read = await answered(threadT, 'mcp-thread-read');
    call(threadT, 'mcp-thread-1', 'artifact_publish', { artifact: 'dash', baseRevision: read.revision, files: { 'index.html': '<h1>thread 1</h1>' } });
    const first = await answered(threadT, 'mcp-thread-1');
    expect(first).toMatchObject({ deliverableId, version: 2, ownerAppSessionId: parent });
    // racing writes from both sessions take distinct versions, in the order they entered the owner's chain (each forced:
    // the other's write is a change since its read)
    call(parentT, 'mcp-parent-2', 'artifact_publish', { artifact: 'dash', baseRevision: revision, files: { 'index.html': '<h1>parent 2</h1>' }, force: true });
    call(threadT, 'mcp-thread-2', 'artifact_publish', { artifact: 'dash', baseRevision: first.revision, files: { 'index.html': '<h1>thread 2</h1>' }, force: true });
    const raced = [await answered(parentT, 'mcp-parent-2'), await answered(threadT, 'mcp-thread-2')].map((answer) => answer.version);
    expect(raced.sort()).toEqual([3, 4]);
    expect(documents.store.listVersions(String(deliverableId))).toHaveLength(4);
    expect(existsSync(join(userData, 'deliverables'))).toBe(false);
    parentT.exit(0);
    threadT.exit(0);
    await Promise.all([host.ipc.table.get(parent)!.exited, host.ipc.table.get(thread)!.exited]);
  });
  // P2-E1 end
});
// E2 end

// P2-F wave S (S-budget; the owner's D7, Q12): a side thread (a launch whose artifact scope names its parent) takes its
// parent's `--max-budget-usd` when the parent's last launch carried one; the number is the parent's own, not a share
// of an aggregate, and nothing is added where the parent had none
describe("a side thread and its parent's --max-budget-usd", () => {
  const budgetOf = (plan: LaunchPlan) => {
    const at = plan.args.indexOf('--max-budget-usd');
    return at === -1 ? null : plan.args[at + 1];
  };
  async function launchFamily(launches: { id: string; spec?: Partial<LaunchSpec>; artifactScope?: string[] }[]): Promise<Map<string, string | null>> {
    let transport: ScriptedTransport;
    const plans: LaunchPlan[] = [];
    const host = engineHost({ spawn: (plan) => (plans.push(plan), transport), checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const budgets = new Map<string, string | null>();
    for (const { id, spec: overrides = {}, artifactScope } of launches) {
      transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
      const answer = await host.call('session.launch', { spec: spec({ appSessionId: id as AppSessionId, ...overrides }), ...(artifactScope ? { artifactScope: artifactScope as AppSessionId[] } : {}) });
      expect(answer, id).toMatchObject({ status: 'launching' });
      await until(() => host.statuses(id).some((s) => s.process === 'ready'), `${id} ready`);
      expect(plans, id).toHaveLength(budgets.size + 1);
      budgets.set(id, budgetOf(plans.at(-1)!));
      transport.exit(0);
      await host.ipc.table.get(id as AppSessionId)!.exited;
    }
    return budgets;
  }

  it('a thread of a budgeted parent launches with the same number, and its own thread with it too', async () => {
    const budgets = await launchFamily([
      { id: 'app-parent', spec: { maxBudgetUsd: 0.25 } },
      { id: 'app-thread', spec: { inheritGrantsFrom: 'app-parent' as AppSessionId }, artifactScope: ['app-parent'] },
      { id: 'app-thread-2', artifactScope: ['app-thread', 'app-parent'] }, // a thread of the thread, resumed or new
    ]);
    expect(Object.fromEntries(budgets)).toEqual({ 'app-parent': '0.25', 'app-thread': '0.25', 'app-thread-2': '0.25' });
  });

  it('a thread of a parent with none launches with none; a thread that names its own keeps it; a plain fork takes none', async () => {
    const budgets = await launchFamily([
      { id: 'app-parent', spec: { maxBudgetUsd: 0.25 } },
      { id: 'app-plain', spec: { maxBudgetUsd: null } },
      { id: 'app-thread', artifactScope: ['app-plain'] },
      { id: 'app-own', spec: { maxBudgetUsd: 0.1 }, artifactScope: ['app-parent'] },
      { id: 'app-fork', spec: { inheritGrantsFrom: 'app-parent' as AppSessionId } }, // a fork the human made: no artifact scope
    ]);
    expect(Object.fromEntries(budgets)).toEqual({ 'app-parent': '0.25', 'app-plain': null, 'app-thread': null, 'app-own': '0.1', 'app-fork': null });
  });
});

// E4c start: the browser tools left the `maws` server on 2026-10-08 (P1 A-54): their bridge through the host's IPC went
// with them, and a call naming one is answered by the server itself, nothing relayed for main
describe('the removed browser bridge over IPC (E4c)', () => {
  it('has no maws.browser.* command, and relays nothing for a call naming a removed browser tool', async () => {
    const transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder()) });
    const host = engineHost({ spawn: () => transport, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    expect(Object.keys(MAWS_DEADLINE_SHAPES).filter((name) => name.startsWith('maws.browser.'))).toEqual([]);
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    transport.push({ type: 'control_request', request_id: 'mcp-act', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'browser_act', arguments: { tabId: 'b_0123456789ab', action: 'click', target: 'e5' }, _meta: { 'claudecode/toolUseId': 'toolu_mcp-act' } } } } });
    const answered = () =>
      (transport.writes.find((w) => w.type === 'control_response' && (w as { response: { request_id: string } }).response.request_id === 'mcp-act') as { response: { response: { mcp_response: { result: unknown } } } } | undefined)?.response.response.mcp_response.result;
    await until(() => answered() !== undefined, 'the answer');
    expect(answered()).toEqual({ content: [{ type: 'text', text: TOOL_ERRORS.unknownTool('browser_act', MAWS_TOOL_NAMES) }], isError: true });
    expect(host.emitted.filter((e) => (e.name as string).startsWith('maws.browser.'))).toEqual([]);
    transport.exit(0);
    await host.ipc.table.get(id)!.exited;
  });
});
// E4c end
// P2-C start (2026-10-09; the P2-C document, Interfaces X2): the steer cancel and the prompt record's read
describe('session.steer.cancel and session.promptHistory (P2-C M3)', () => {
  it('promptHistory reads the session’s journal directory under userData; a steer cancel for a session the host does not hold fails internal', async () => {
    const host = engineHost();
    const dir = join(userData, 'engine-host', 'journal', 'app-ph');
    mkdirSync(dir, { recursive: true });
    const rows = [
      { seq: 1, direction: 'meta', at: '2026-01-09T10:00:00.000Z', frame: { event: 'spawn', args: [] } },
      { seq: 2, direction: 'meta', at: '2026-01-09T10:00:01.000Z', frame: { event: 'queue', action: 'withdraw', messageUuid: 'u-1' } },
      { seq: 3, direction: 'meta', at: '2026-01-09T10:00:02.000Z', frame: { event: 'queue', action: 'cancel', messageUuid: 'u-1' } },
      { seq: 4, direction: 'meta', at: '2026-01-09T10:00:03.000Z', frame: { event: 'exit', code: 0, signal: null, reason: 'quit' } }, // fix wave 1: an ended launch, complete
    ];
    writeFileSync(join(dir, 'L1.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const answer = await host.call('session.promptHistory', { appSessionId: 'app-ph' as AppSessionId, since: '2026-01-09T10:00:00.500Z' });
    expect(answer.complete).toBe(true);
    expect(answer.events.map((e) => (e.kind === 'queue.transition' ? `${e.action} ${e.messageUuid}` : e.kind))).toEqual(['withdraw u-1', 'cancel u-1']);
    await expect(host.call('session.promptHistory', { appSessionId: 'app-none' as AppSessionId, since: '2026-01-09T10:00:00.500Z' })).resolves.toEqual({ events: [], complete: false });
    await expect(host.call('session.steer.cancel', { appSessionId: 'app-none' as AppSessionId, messageUuid: 'u-1' as never })).rejects.toThrow('unknown session app-none');
  });
});
// P2-C end

// UX wave U4a (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, M1; Interfaces A): Send now, one round trip
// bounded as `session.steer.cancel` is, owned by the engine host
describe('session.steer.sendNow (UX wave U4a)', () => {
  it('has a handler and one bounded deadline shape, owned by the engine host; for a session the host does not hold it fails', async () => {
    const { U4A_SESSION_COMMANDS } = await import('@shared/ipc/schema/session');
    const { U4A_DEADLINE_SHAPES } = await import('./ipc');
    const host = engineHost();
    expect(U4A_DEADLINE_SHAPES).toEqual({ 'session.steer.sendNow': 'bounded' });
    expect(Object.keys(U4A_DEADLINE_SHAPES).sort()).toEqual([...U4A_SESSION_COMMANDS].sort());
    for (const name of U4A_SESSION_COMMANDS) {
      expect(host.handlers.has(name), name).toBe(true);
      expect(commands[name].owner).toBe('engine-host');
    }
    await expect(host.call('session.steer.sendNow', { appSessionId: 'app-none' as AppSessionId, messageUuid: 'u-1' as never })).rejects.toThrow('unknown session app-none');
  });
});

// The direct tell (the charter's Decision Log, 2026-11-24): one checked mcp_call of the built-in mod's tool, bounded,
// owned by the engine host (what the engine answers is src/engine-host/tell.test.ts's)
describe('session.tellAgent (the direct tell)', () => {
  it('has a handler and one bounded deadline shape, owned by the engine host; for a session the host does not hold it fails', async () => {
    const { TELL_SESSION_COMMANDS } = await import('@shared/ipc/schema/session');
    const { TELL_DEADLINE_SHAPES } = await import('./ipc');
    const host = engineHost();
    expect(TELL_DEADLINE_SHAPES).toEqual({ 'session.tellAgent': 'bounded' });
    expect(Object.keys(TELL_DEADLINE_SHAPES).sort()).toEqual([...TELL_SESSION_COMMANDS].sort());
    for (const name of TELL_SESSION_COMMANDS) {
      expect(host.handlers.has(name), name).toBe(true);
      expect(commands[name].owner).toBe('engine-host');
    }
    await expect(host.call('session.tellAgent', { appSessionId: 'app-none' as AppSessionId, agentId: 'a1' as never, text: 'hello' })).rejects.toThrow('unknown session app-none');
  });
});

// P5 O2 M2: the owner's Keep running mark (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "Keep")
describe('session.setKeep (P5 O2 M2)', () => {
  it('persists the mark in the state file, sets it on the live row, and the status reports it; the next launch reads it', async () => {
    const store = new FileSessionStateStore(userData);
    const table = new ProcessTable({ ps: async () => '' });
    let transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
    const host = engineHost({ table, store, spawn: () => transport, binaryProbe: async () => OK_BINARY, checkRelay: async () => OK_RELAY, captureEnv: async () => ({ PATH: '/usr/bin' }) });
    const id = 'app-ipc' as AppSessionId;
    await host.call('session.launch', { spec: spec() });
    await until(() => host.statuses(id).some((s) => s.process === 'ready'), 'ready');
    expect(table.get(id)!.status().kept).toBe(false);
    expect(await host.call('session.setKeep', { appSessionId: id, keep: true })).toEqual({ kept: true });
    expect(host.statuses(id).at(-1)!.kept).toBe(true);
    expect(await store.loadKeep(id)).toBe(true);
    const stopping = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    await stopping;
    expect(await host.call('session.setKeep', { appSessionId: id, keep: true })).toEqual({ kept: true }); // an exited row takes it too
    transport = scriptedTransport({ onWrite: autoResponder(handshakeResponder({ end_session: () => null })) });
    const before = host.statuses(id).length;
    await host.call('session.launch', { spec: spec({ resume: { sessionId: '44444444-4444-4444-8444-444444444444' as never, fork: false } }) });
    await until(() => host.statuses(id).slice(before).some((s) => s.process === 'ready'), 'the relaunch ready');
    expect(host.statuses(id).slice(before).every((s) => s.kept === true)).toBe(true); // read from the state file before its first status
    const stopAgain = host.call('session.stop', { appSessionId: id, reason: 'stop' });
    await until(() => transport.requestsOf('end_session').length === 1, 'end_session');
    transport.exit(0);
    await stopAgain;
  });

  it('a session with a state file and no row takes the mark; one the host never saw is unknown', async () => {
    const store = new MemorySessionStateStore();
    await store.saveQueue('app-off' as AppSessionId, { entries: [], paused: false });
    const host = engineHost({ store });
    expect(await host.call('session.setKeep', { appSessionId: 'app-off' as AppSessionId, keep: true })).toEqual({ kept: true });
    expect(store.keeps.get('app-off' as AppSessionId)).toBe(true);
    await expect(host.call('session.setKeep', { appSessionId: 'app-never' as AppSessionId, keep: true })).rejects.toThrow('unknown session app-never');
    expect(store.keeps.has('app-never' as AppSessionId)).toBe(false);
  });
});

// P5 O16 M4 ("Stream redelivery"): a successor engine host serves before its adoptions reserve their rows; a stream's
// reads of a session it holds for adoption wait for the row rather than answer `unknown session` for a live launch
describe('a stream’s reads of a session held for adoption (P5 O16 M4)', () => {
  const READS = ['session.status', 'session.events', 'session.queue.list', 'session.pendingItems', 'session.catalog', 'session.pendingRequest'] as const;
  const inputOf = (name: (typeof READS)[number], appSessionId: AppSessionId) =>
    (name === 'session.events' ? { appSessionId, afterSeq: null, limit: 10 } : name === 'session.pendingRequest' ? { appSessionId, requestId: 'req-1' } : { appSessionId }) as never;
  const settles = (promise: Promise<unknown>) => {
    const state = { settled: false };
    promise.then(() => void (state.settled = true), () => void (state.settled = true));
    return state;
  };

  it('answers the status of the row the adoption reserved, after waiting for it', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const host = engineHost({ table });
    const id = 'app-adopting' as AppSessionId;
    table.holdForAdoption([id]);
    const status = host.call('session.status', { appSessionId: id });
    const state = settles(status);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.settled).toBe(false);
    const s = scriptedSession({ spec: { appSessionId: id } });
    table.reserve(id, () => s.session, { adoption: true });
    expect(await status).toMatchObject({ appSessionId: id, launchId: s.session.status().launchId });
    s.transport.exit(0);
    await s.session.exited;
  });

  it('answers each read of an adoption that gave up `unknown session` as soon as it gives up, not at the wait’s bound', async () => {
    const table = new ProcessTable({ ps: async () => '' });
    const host = engineHost({ table });
    const id = 'app-failing' as AppSessionId;
    table.holdForAdoption([id]);
    const reads = READS.map((name) => host.call(name, inputOf(name, id)));
    const states = reads.map(settles);
    await new Promise((r) => setTimeout(r, 20));
    expect(states.map((s) => s.settled)).toEqual(READS.map(() => false)); // every stream read waits
    const gaveUp = Date.now();
    table.adoptionFailed(id);
    for (const read of reads) await expect(read).rejects.toThrow(`unknown session ${id}`);
    expect(Date.now() - gaveUp).toBeLessThan(ADOPTION_READ_WAIT_MS / 5);
    await expect(host.call('session.status', { appSessionId: id })).rejects.toThrow(`unknown session ${id}`); // and at once after
  });

  it('answers a session not held for adoption as before, with no wait', async () => {
    const host = engineHost();
    await expect(host.call('session.status', { appSessionId: 'app-none' as AppSessionId })).rejects.toThrow('unknown session app-none');
  });

  it('bounds the wait to cover the host’s environment capture and stay 2 s under the forwarded request’s deadline', () => {
    expect(ADOPTION_READ_WAIT_MS).toBeGreaterThan(SHELL_CAPTURE_TIMEOUT_MS + SHELL_CAPTURE_GRACE_MS);
    expect(ADOPTION_READ_WAIT_MS).toBeLessThanOrEqual(FORWARD_TIMEOUT_MS - 2_000);
  });
});

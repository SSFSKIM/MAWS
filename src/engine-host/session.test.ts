import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import { LaunchSpecSchema, type LaunchSpec } from '@shared/engine/launch-spec';
import { EngineSessionStatusSchema, type EngineSessionStatus } from '@shared/engine/status';
import type { StdinFrame } from '@shared/wire/frames';
import { ReloadPluginsResponseSchema } from '@shared/wire/control';
import { loadEngineJournal } from '../../test/support/fixtures';
import { buildLaunch, RELAY_URL } from './launch';
import { ENGINE_BIN, ENGINE_VERSION } from '../../test/support/engine-pin'; // W13
import { Normalizer } from './normalizer';
import { evaluate } from './budget';
import { getUsage, reloadPlugins, REQUEST_TIMEOUT_MS, rewindConversation } from './controls';
import { ProcessTable } from './process-table';
import { EngineSession, FIRST_OUTPUT_MS, HostHookRegistry, SESSION_START_HOOK_MS, type EngineSessionOptions } from './session';
import { MemoryJournal, scriptedTransport, type ScriptedTransport } from './conformance/scripted-transport';
import { replayedSession } from './conformance/session-harness';
import { MemorySessionStateStore } from './store/memory-session-state-store';
import { mkdtempSync, rmSync } from 'node:fs'; // P5 O16 M2
import { tmpdir } from 'node:os'; // P5 O16 M2
import { JOURNAL_MAX_BYTES, JournalWriter } from './journal'; // P5 O16 M2
import { mapFileOf } from './holder/checkpoint'; // P5 O16 M2
import { LATE_TABLE_MS } from './rpc'; // P5 O16 M2 fix wave 2
import type { SessionJournal } from './session'; // P5 O16 M2
import { planPrompt } from '@shared/engine/host-prompts'; // ticket 733a
// C7 start
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadJournal, TEST_FIXTURE_DIR } from '../../test/support/fixtures';
import type { Catalog } from './session';
// C7 end
import { JOIN_ONE, JOIN_TWO_WITH_UPDATE, type JoinFrame } from '../../test/support/plugin-join-frames'; // board ticket 1120
import { JOIN_GRACE_MS } from './plugin-join'; // board ticket 1120

// Ticket 733a: the plan after a clear goes as its writer writes it, in one segment under a random id (the clear's
// sequence holds no session id); these cases read every segment's id as one fixed id
const oneId = (content: unknown) => (typeof content === 'string' ? content.replace(/(<\/?pasted_content id=")[0-9a-f]{4}"/g, '$1a1b2"') : content);
const implementing = (plan: string) => planPrompt(plan, 'a1b2');

const prelude = loadEngineJournal('replay-handshake');
const responseOf = (seq: number) => (prelude.find((r) => r.seq === seq)!.frame as { response: { response: Record<string, unknown> } }).response.response;
const INIT_RESPONSE = responseOf(3); // pass2/auto-routed seq 4: current_permission_mode auto
const ROUTED_STATUS = responseOf(5); // pass2/auto-routed seq 145: Anthropic base URL = the relay, Auto mode server Enabled
// the relay's base URL row with the server lane off: what a routed session in `default` mode reads (live 3.9)
const DIRECT_STATUS_ROUTED = { sections: [{ title: 'Session', rows: [{ label: 'Anthropic base URL', value: RELAY_URL }] }, { title: 'Environment', rows: [{ label: 'Auto mode server', value: 'Disabled' }] }] };
const DIRECT_STATUS = { sections: [{ title: 'Session', rows: [{ label: 'Login', value: 'Expired — log in again' }] }, { title: 'Environment', rows: [{ label: 'Auto mode server', value: 'Disabled' }] }] };

function spec(overrides: Partial<LaunchSpec> = {}): LaunchSpec {
  return LaunchSpecSchema.parse({
    appSessionId: 'app-s', cwd: '/tmp/maws-session', additionalDirectories: [], model: 'sonnet', effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
    resume: null, sessionId: '33333333-3333-4333-8333-333333333333', trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null /* C10 */, replay: null, ...overrides,
  });
}

type Responder = Record<string, (request: Record<string, unknown>) => { response?: unknown; error?: string } | null>;
const defaultResponder = (overrides: Responder = {}): Responder => ({
  initialize: () => ({ response: INIT_RESPONSE }),
  get_status: () => ({ response: ROUTED_STATUS }),
  get_context_usage: () => ({ error: 'Context sampling is not available in this scripted scenario' }),
  mcp_status: () => ({ response: { mcpServers: [] } }), // ticket 619: asked once the session is ready
  apply_flag_settings: () => ({}),
  set_max_thinking_tokens: () => ({}),
  set_permission_mode: (r) => ({ response: { mode: r.mode } }),
  ...overrides,
});

function autoResponder(responder: Responder) {
  return (frame: StdinFrame, t: ScriptedTransport) => {
    if (frame.type !== 'control_request') return;
    const answer = responder[frame.request.subtype]?.(frame.request);
    if (!answer) return;
    queueMicrotask(() => t.push({ type: 'control_response', response: answer.error === undefined ? { subtype: 'success', request_id: frame.request_id, ...(answer.response === undefined ? {} : { response: answer.response }) } : { subtype: 'error', request_id: frame.request_id, error: answer.error } }));
  };
}

type TransportOpts = Omit<Parameters<typeof scriptedTransport>[0] & object, 'onWrite'>;

// A SessionStart hook's frame as 2.1.283 streams it before it reads initialize (pass3/steer-now.jsonl seqs 4 to 8)
const hookFrame = (subtype: 'hook_started' | 'hook_progress' | 'hook_response', hookId: string) => ({
  type: 'system', subtype, hook_id: hookId, hook_name: 'SessionStart:resume', hook_event: 'SessionStart', uuid: `u-${subtype}-${hookId}`, session_id: '44444444-4444-4444-8444-444444444444',
  ...(subtype === 'hook_response' ? { output: '', stdout: '', stderr: '', exit_code: 0, outcome: 'success' } : subtype === 'hook_progress' ? { stdout: '', stderr: '', output: '' } : {}),
});
function setup(opts: { spec?: Partial<LaunchSpec>; responder?: Responder; session?: Partial<EngineSessionOptions>; transport?: TransportOpts } = {}) {
  const launchSpec = spec(opts.spec);
  const plan = buildLaunch(launchSpec, { PATH: '/usr/bin', HOME: '/Users/x', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5' }, { relayUrl: RELAY_URL, bin: ENGINE_BIN, engineVersion: ENGINE_VERSION, spawnerPid: 4242 });
  const transport = scriptedTransport({ ...opts.transport, onWrite: autoResponder(opts.responder ?? defaultResponder()) });
  const journal = new MemoryJournal();
  const logs: string[] = [];
  // The SessionStart hooks' bound comes from the launch's settings files by default; here it is read at once, so a fake
  // clock never runs ahead of a real file read (a late read re-arms a running hook's deadline). Its own suite reads files.
  const sessionStartHookMs = () => Promise.resolve(SESSION_START_HOOK_MS);
  const session = new EngineSession({ spec: launchSpec, plan, spawn: () => transport, journal, log: (m) => logs.push(m), sessionStartHookMs, ...opts.session });
  const events: SessionEvent[] = [];
  const lists: AttentionItem[][] = [];
  session.on('events', (batch) => {
    for (const e of batch) SessionEventSchema.parse(e);
    events.push(...batch);
  });
  session.on('brokerItems', (items) => lists.push(items));
  return { session, transport, journal, events, lists, logs, plan };
}

const flush = () => new Promise((r) => setImmediate(r));
const metaEvents = (journal: MemoryJournal) => journal.rows.filter((r) => r.direction === 'meta').map((r) => (r.frame as { event: string }).event);
const shape = (journal: MemoryJournal) =>
  journal.rows.map((r) => {
    const f = r.frame as { type?: string; event?: string; request?: { subtype: string }; response?: { request_id: string } };
    return `${r.direction}:${r.direction === 'meta' ? f.event : f.type === 'control_request' ? `control_request/${f.request!.subtype}` : f.type}`;
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('EngineSession: the handshake, journal-before-normalise and the gateway read', () => {
  it('spawn → initialize → get_status → ready, journaling every row before it is normalised', async () => {
    const { session, transport, journal, events } = setup({ spec: { trust: { accepted: true, directory: '/tmp/maws-session' } } });
    expect(session.status()).toMatchObject({ process: 'starting', cwd: '/tmp/maws-session', pendingPlan: null }); // from the reservation onward
    await session.start();
    expect(shape(journal)).toEqual(['meta:spawn', 'out:control_request/initialize', 'in:control_response', 'meta:initialize', 'out:control_request/set_max_thinking_tokens', 'out:control_request/get_status', 'in:control_response', 'in:control_response', 'meta:status_check', 'meta:queue' /* P2-C: the queue's recovered row */, 'out:control_request/get_context_usage', 'out:control_request/mcp_status', 'in:control_response', 'in:control_response']); // the ready read for `ctx` (debt wave 3), and for the servers (ticket 619)
    const thinking = loadJournal('pass1', 'p4/p4-tool-summaries-thinking-edits').find((row) => row.direction === 'out' && (row.frame as { request?: { subtype?: string } }).request?.subtype === 'set_max_thinking_tokens')!;
    expect(transport.requestsOf('set_max_thinking_tokens')[0]!.request).toEqual((thinking.frame as { request: unknown }).request);
    expect(transport.requestsOf('initialize')[0]!.request).toEqual({
      subtype: 'initialize', supportedDialogKinds: ['auto_mode_server_fallback', 'refusal_fallback_prompt'], perTaskStopAffordance: true, workspaceTrust: { accepted: true, directory: '/tmp/maws-session' },
      sdkMcpServers: ['maws'], // E1
      hooks: { Stop: [{ hookCallbackIds: ['maws_Stop_1'], timeout: 10 }] }, // P5 O2 M2: the host's Stop callback, every launch's
    });
    expect(journal.rows[3]!.frame).toEqual({ event: 'initialize', current_permission_mode: 'auto', session_state: 'idle', hooks_applied: null, workspace_trust_recorded: null });
    expect(journal.rows[8]!.frame).toEqual({ event: 'status_check', baseUrl: RELAY_URL, autoModeServer: 'enabled', verified: 'routed' });
    const status = EngineSessionStatusSchema.parse(session.status());
    expect(status).toMatchObject({
      process: 'ready', engineSessionId: '33333333-3333-4333-8333-333333333333', pid: 4242, permissionMode: { requested: 'auto', effective: 'auto', refusal: null },
      gateway: { mode: 'gateway', baseUrl: RELAY_URL, verified: 'routed', autoModeServer: 'enabled', localLane: null }, modelOverrides: { ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5' },
      fileCheckpointing: true, journalPath: '/memory/journal.jsonl', model: { requested: 'sonnet', resolved: null }, pendingRequests: 0, grants: [],
    });
    expect(events).toEqual([]); // the handshake yields no events

    // a send is journaled then normalised: the bubble derives from the out row; the turn opens at the engine's started
    const { messageUuid } = await session.send('hi');
    const row = journal.rows.at(-1)!;
    expect(row).toMatchObject({ direction: 'out', frame: { type: 'user', uuid: messageUuid, origin: { kind: 'human' }, parent_tool_use_id: null, message: { role: 'user', content: 'hi' } } });
    expect(events.map((e) => [e.kind, e.seq])).toEqual([['queue.transition', row.seq - 1] /* P2-C: the queue's release row, before the write */, ['user.message', row.seq]]);
    expect(session.status().turn).toBeNull();
    transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: 'lc-1', session_id: 's', timestamp: '2026-09-28T10:00:01.000Z' });
    await flush();
    const started = events.find((e) => e.kind === 'turn.started')!;
    expect(started).toMatchObject({ seq: journal.rows.at(-1)!.seq, userMessageUuid: messageUuid, origin: 'human' });
    expect(session.status().turn).toEqual({ id: started.id, origin: 'human', startedAt: '2026-09-28T10:00:01.000Z', acceptedAt: '2026-09-28T10:00:01.000Z', userMessageUuids: [messageUuid] }); // id: the turn.started event's
  });

  it.each(['timeout', 'refusal'] as const)('a display preference %s never blocks readiness or a prompt and stays out of the transcript', async (outcome) => {
    vi.useFakeTimers();
    const { session, transport, events, logs } = setup({ responder: defaultResponder({
      set_max_thinking_tokens: () => outcome === 'timeout' ? null : { error: 'thinking_display is not supported' },
    }) });
    try {
      let ready = false;
      const starting = session.start().then(() => { ready = true; });
      await vi.advanceTimersByTimeAsync(0); // flush the handshake without advancing the preference's deadline
      expect(ready).toBe(true);
      await starting;
      expect(session.status().process).toBe('ready');
      expect(transport.writes.filter((frame) => frame.type === 'control_request').slice(0, 3).map((frame) => frame.request.subtype)).toEqual(['initialize', 'set_max_thinking_tokens', 'get_status']);
      expect(transport.requestsOf('set_max_thinking_tokens')[0]!.request).toEqual({ subtype: 'set_max_thinking_tokens', max_thinking_tokens: null, thinking_display: 'summarized' });
      expect(events).toEqual([]);
      const sent = await session.send('Start before the display preference answers');
      expect(transport.writes).toContainEqual(expect.objectContaining({ type: 'user', uuid: sent.messageUuid }));
      transport.push({ type: 'command_lifecycle', command_uuid: sent.messageUuid, state: 'queued', uuid: 'display-prompt-queued', session_id: 's' });
      await vi.advanceTimersByTimeAsync(0);
      const beforeFailure = [...events];
      if (outcome === 'timeout') {
        expect(logs.filter((line) => line.startsWith('Reasoning summaries could not be enabled:'))).toEqual([]);
        await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.mutate);
      }
      expect(logs.filter((line) => line.startsWith('Reasoning summaries could not be enabled:'))).toEqual([
        expect.stringContaining(outcome === 'timeout' ? 'set_max_thinking_tokens unanswered after 8 s' : 'thinking_display is not supported'),
      ]);
      expect(session.status().process).toBe('ready');
      expect(events).toEqual(beforeFailure);
      if (outcome === 'timeout') {
        transport.answer('set_max_thinking_tokens'); // a late preference acknowledgement must be quiet too
        await vi.advanceTimersByTimeAsync(0);
        expect(events).toEqual(beforeFailure);
        expect(session.status().process).toBe('ready');
      }
    } finally {
      transport.exit(0);
      await vi.advanceTimersByTimeAsync(0);
      await session.exited;
    }
  });

  it('every event carries the seq of a journal row it derives from, and normaliser warnings become meta rows', async () => {
    const { session, transport, journal, events } = setup();
    await session.start();
    transport.push({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1' } }, session_id: 's', parent_tool_use_id: null, uuid: 'se-1' });
    transport.push({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }, session_id: 's', parent_tool_use_id: null, uuid: 'se-2' });
    transport.push({ type: 'assistant', message: { id: 'msg_1', model: 'm', role: 'assistant', content: [{ type: 'text', text: 'x' }] }, parent_tool_use_id: null, session_id: 's', uuid: 'a-1' });
    await flush();
    const complete = events.find((e) => e.kind === 'assistant.block.complete')!;
    expect(journal.rows.find((r) => r.seq === complete.seq)).toMatchObject({ direction: 'in', frame: { type: 'assistant' } });
    expect(journal.rows.at(-1)!.frame).toEqual({ event: 'block_pairing', rowSeq: complete.seq, detail: { apiMessageId: 'msg_1', blockIndex: 0, started: 'thinking', completed: 'text' } });
    for (const e of events) expect(journal.rows.some((r) => r.seq === e.seq)).toBe(true);
  });

  it("reads the Auto mode server row as the lane only while the effective mode is auto (the row follows the mode: live 3.9 reads Disabled in default)", async () => {
    const defaultMode = setup({ spec: { permissionMode: 'default' }, responder: defaultResponder({ initialize: () => ({ response: { ...INIT_RESPONSE, current_permission_mode: 'default' } }), get_status: () => ({ response: DIRECT_STATUS_ROUTED }) }) });
    await defaultMode.session.start();
    expect(defaultMode.session.status().permissionMode.effective).toBe('default');
    expect(defaultMode.session.status().gateway).toMatchObject({ verified: 'routed', autoModeServer: 'unknown' });
    const auto = setup({ responder: defaultResponder({ get_status: () => ({ response: DIRECT_STATUS_ROUTED }) }) });
    await auto.session.start();
    expect(auto.session.status().gateway.autoModeServer).toBe('disabled');
  });

  it('verifies direct as direct and flags a mismatch with a warning notice', async () => {
    const direct = setup({ spec: { gateway: 'direct' }, responder: defaultResponder({ get_status: () => ({ response: DIRECT_STATUS }) }) });
    await direct.session.start();
    expect(direct.session.status().gateway).toEqual({ mode: 'direct', baseUrl: null, verified: 'direct', autoModeServer: 'disabled', localLane: null });
    const mismatch = setup({ responder: defaultResponder({ get_status: () => ({ response: DIRECT_STATUS }) }) });
    await mismatch.session.start();
    expect(mismatch.session.status().gateway.verified).toBe('mismatch');
    expect(mismatch.events).toMatchObject([{ kind: 'notice.posted', level: 'warning', key: 'gateway:mismatch' }]);
  });

  // P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "What the machine reports"): a machine-route
  // launch names what get_status reports and never calls it a mismatch; `mode` and `verified` carry the legacy route
  describe('on the machine route', () => {
    const statusOf = (pass: 'pass1' | 'pass2', name: string, seq: number) => (loadJournal(pass, name).find((r) => r.seq === seq)!.frame as { response: { response: Record<string, unknown> } }).response.response;
    const READS = statusOf('pass1', 'reads', 78); // the relay's base URL, set in the launch's environment
    const USER_SETTINGS = statusOf('pass2', 'routing-user-settings', 12); // the relay's base URL, set by the user settings
    const UNROUTED = statusOf('pass2', 'auto-unrouted', 35); // no base URL: the Login and Organization rows
    const OTHER = 'https://inference.example.invalid';
    const HOST = { sections: (READS.sections as { title: string; rows: { label: string; value: string }[] }[]).map((section) => ({ ...section, rows: section.rows.map((row) => (row.label === 'Anthropic base URL' ? { ...row, value: OTHER } : row)) })) };
    const machine = async (status: Record<string, unknown>, gateway: 'gateway' | 'direct') => {
      const run = setup({ spec: { gateway, route: 'machine' }, responder: defaultResponder({ get_status: () => ({ response: status }) }) });
      expect(run.session.status().gateway).toMatchObject({ mode: gateway, verified: 'pending', route: 'machine' }); // before the read: the spec's legacy route
      await run.session.start();
      expect(run.events.filter((e) => e.kind === 'notice.posted')).toEqual([]);
      return EngineSessionStatusSchema.parse(run.session.status()).gateway;
    };

    it.each([
      ['reads.jsonl', READS, 'direct'],
      ['pass2/routing-user-settings.jsonl', USER_SETTINGS, 'gateway'],
    ] as const)('names the relay ClaudeUsage, routed, over %s', async (_fixture, status, legacy) => {
      expect(await machine(status, legacy)).toEqual({ mode: 'gateway', baseUrl: RELAY_URL, verified: 'routed', autoModeServer: expect.any(String), localLane: null, route: 'machine', observed: { kind: 'claudeusage', baseUrl: RELAY_URL } });
    });

    it('names the Anthropic login when there is no base URL (pass2/auto-unrouted.jsonl), direct', async () => {
      expect(await machine(UNROUTED, 'gateway')).toEqual({
        mode: 'direct', baseUrl: null, verified: 'direct', autoModeServer: 'enabled', localLane: null, route: 'machine',
        observed: { kind: 'login', baseUrl: null, login: 'Expired — log in again', organization: "owner@redacted.invalid's Organization" },
      });
    });

    it('names another host by its base URL, direct, never a mismatch', async () => {
      expect(await machine(HOST, 'gateway')).toMatchObject({ mode: 'direct', baseUrl: OTHER, verified: 'direct', route: 'machine', observed: { kind: 'host', baseUrl: OTHER } });
    });
  });

  it('re-reads get_status after each human turn\'s result', async () => {
    const { session, transport } = setup();
    await session.start();
    await session.send('hi');
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await flush();
    expect(transport.requestsOf('get_status')).toHaveLength(2);
  });

  it('a resume journals reconnect rows, re-applies the grant snapshot before ready, and reports the grants', async () => {
    const { session, journal, transport, events } = setup({ spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null }, session: { grants: { allow: ['Bash(touch granted.txt)'] } } });
    await session.start();
    expect(shape(journal)).toEqual(['meta:reconnect', 'meta:spawn', 'out:control_request/initialize', 'in:control_response', 'meta:initialize', 'meta:reconnect', 'out:control_request/set_max_thinking_tokens', 'out:control_request/get_status', 'in:control_response', 'in:control_response', 'meta:status_check', 'out:control_request/apply_flag_settings', 'in:control_response', 'meta:queue' /* P2-C: the queue's recovered row */, 'out:control_request/get_context_usage', 'out:control_request/mcp_status', 'in:control_response', 'in:control_response']); // then the ready reads (ticket 619: the servers)
    expect(transport.requestsOf('apply_flag_settings')[0]!.request).toEqual({ subtype: 'apply_flag_settings', settings: { permissions: { allow: ['Bash(touch granted.txt)'] } } });
    expect(events.map((e) => e.kind === 'session.reconnect' && e.phase)).toEqual(['attempting', 'reconnected']);
    // P5 O2 M2: a resume's crons are unknown until its first Stop (--resume resurrects a session-only cron), which is
    // background work
    expect(session.status()).toMatchObject({ process: 'ready', grants: ['Bash(touch granted.txt)'], keepAlive: ['background_tasks'], work: { crons: [], unknown: 'resumed' } });
  });

  it('retains the command catalogue: initialize commands and agents, system/init skills and terminal commands, commands_changed', async () => {
    const { session, transport } = setup();
    expect(session.catalog()).toEqual({ commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 0 });
    await session.start();
    const afterInit = session.catalog();
    expect(afterInit.commands).toEqual(INIT_RESPONSE.commands);
    expect(afterInit.agents).toEqual(INIT_RESPONSE.agents);
    expect(afterInit.revision).toBe(1);
    transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', model: 'claude-sonnet-5', permissionMode: 'auto', tools: [], slash_commands: [], mcp_servers: [{ name: 'gh', status: 'connected' }], claude_code_version: '2.1.283', skills: ['dataviz'], terminal_slash_commands: ['doctor'] });
    transport.push({ type: 'system', subtype: 'commands_changed', session_id: 's', commands: [{ name: 'x', description: 'X' }] });
    await flush();
    expect(session.catalog()).toEqual({ commands: [{ name: 'x', description: 'X' }], agents: INIT_RESPONSE.agents, skills: ['dataviz'], terminalSlashCommands: ['doctor'], revision: 3 });
    // a system/init with no turn open is an engine-initiated turn: the turn keeps the process alive too
    expect(session.status()).toMatchObject({ model: { resolved: 'claude-sonnet-5' }, mcpServers: [{ name: 'gh', status: 'connected', source: null }], keepAlive: ['turn'] });
  });
});

describe('EngineSession: inbound requests, host hooks and exit', () => {
  it('routes permission requests to the broker and answers through it; the attention list follows', async () => {
    const { session, transport, lists, events } = setup();
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    expect(lists.at(-1)).toMatchObject([{ kind: 'permission', state: 'pending' }]);
    expect(session.status().pendingRequests).toBe(1);
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'session' })).toBe('delivered');
    expect(transport.writes.at(-1)).toMatchObject({ type: 'control_response', response: { request_id: 'r1', response: { behavior: 'allow' } } });
    expect(session.status().grants).toEqual(['Bash(ls)']);
    expect(events.map((e) => e.kind)).toEqual(['permission.requested', 'permission.resolved']);
  });

  it('an answer whose write rejects leaves no resolution in the graph: write_failed, item pending, error.raised; the retry resolves exactly once', async () => {
    let failures = 1;
    const { session, transport, journal, events, lists, plan } = setup({ transport: { failWrite: (f) => f.type === 'control_response' && failures-- > 0 } });
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('write_failed');
    expect(events.map((e) => e.kind)).toEqual(['permission.requested', 'error.raised']);
    expect(events[1]).toMatchObject({ scope: 'transport', code: 'write_failed', requestId: 'r1' });
    expect(journal.rows.filter((r) => r.direction === 'out' && (r.frame as { type: string }).type === 'control_response')).toEqual([]);
    expect(lists.at(-1)).toMatchObject([{ state: 'pending' }]);
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');
    expect(events.filter((e) => e.kind === 'permission.resolved')).toHaveLength(1);
    expect(lists.at(-1)).toMatchObject([{ state: 'delivered' }]);
    const rebuilt = new Normalizer({ appSessionId: spec().appSessionId, launchId: plan.launchId, sessionId: plan.sessionId });
    expect(journal.rows.flatMap((row) => rebuilt.push(row))).toEqual(events);
  });

  it('inbound frames read while an answer\'s write is in flight wait for it: pending until the flush, then delivered, then confirmed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { session, transport, journal, lists, plan, events } = setup({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    const answering = session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' });
    await flush();
    transport.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, parent_tool_use_id: null, session_id: 's' });
    await flush();
    expect(lists.at(-1)).toMatchObject([{ state: 'pending' }]);
    expect(journal.rows.some((r) => r.direction === 'in' && (r.frame as { type: string }).type === 'user')).toBe(false); // held
    release();
    expect(await answering).toBe('delivered');
    await flush();
    expect(lists.slice(-2).map((l) => l[0]!.state)).toEqual(['delivered', 'confirmed']);
    const order = journal.rows.filter((r) => r.direction !== 'meta').slice(-2).map((r) => `${r.direction}:${(r.frame as { type: string }).type}`);
    expect(order).toEqual(['out:control_response', 'in:user']);
    const rebuilt = new Normalizer({ appSessionId: spec().appSessionId, launchId: plan.launchId, sessionId: plan.sessionId });
    expect(journal.rows.flatMap((row) => rebuilt.push(row))).toEqual(events);
  });

  it('when that held write rejects: the item stays pending, write_failed is journaled before the held frame, and the exit counts it lost', async () => {
    let fail!: (e: Error) => void;
    const gate = new Promise<void>((_, reject) => (fail = reject));
    gate.catch(() => {});
    const { session, transport, journal, lists } = setup({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    const answering = session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' });
    await flush();
    transport.push({ type: 'system', subtype: 'status', status: 'requesting', session_id: 's' });
    await flush();
    fail(new Error('EPIPE'));
    expect(await answering).toBe('write_failed');
    await flush();
    const order = journal.rows.slice(-2).map((r) => (r.direction === 'meta' ? `meta:${(r.frame as { event: string }).event}` : `${r.direction}:${(r.frame as { type: string }).type}`));
    expect(order).toEqual(['meta:write_failed', 'in:system']);
    expect(lists.at(-1)).toMatchObject([{ state: 'pending' }]);
    transport.exit(1);
    expect((await session.exited).lostAttentionCount).toBe(1);
  });

  it('a request whose success response arrives while its write is held is journaled first, so boundary.rewind derives (pass2/rewind seq 41-42 correlation)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let requestId = '';
    const { session, transport, journal, events, plan } = setup({
      transport: {
        holdWrite: (f) => {
          if (f.type !== 'control_request' || f.request.subtype !== 'rewind_conversation') return null;
          requestId = f.request_id;
          return gate;
        },
      },
    });
    await session.start();
    const rewinding = rewindConversation(session.control!, { target_message_uuid: 'u-2', last_seen_user_message_uuid: 'u-2', interrupt_if_running: false });
    await flush();
    transport.push({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { rewound: true, targetMessageUuid: 'u-2', prefillText: 'Also BANANA', precedingAssistantUuid: 'a-1' } } });
    await flush();
    release();
    expect(await rewinding).toMatchObject({ rewound: true });
    const rows = journal.rows.filter((r) => r.direction !== 'meta').slice(-2);
    expect(rows.map((r) => r.direction)).toEqual(['out', 'in']);
    expect(events.filter((e) => e.kind === 'boundary.rewind')).toMatchObject([{ targetMessageUuid: 'u-2', prefillText: 'Also BANANA', precedingAssistantUuid: 'a-1', seq: rows[1]!.seq }]);
    const rebuilt = new Normalizer({ appSessionId: spec().appSessionId, launchId: plan.launchId, sessionId: plan.sessionId });
    expect(journal.rows.flatMap((row) => rebuilt.push(row))).toEqual(events);
  });

  it('at stdout EOF a held request write settles before the response that arrived during it is journaled; the exit row comes last', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let requestId = '';
    const hold = (f: StdinFrame) => (f.type === 'control_request' && f.request.subtype === 'get_usage' ? ((requestId = f.request_id), gate) : null);
    const { session, transport, journal } = setup({ transport: { holdWrite: hold } });
    await session.start();
    const usage = getUsage(session.control!, {}).catch((e: unknown) => e);
    await flush();
    transport.push({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'no usage here' } });
    transport.endStdout();
    await flush();
    expect(journal.rows.some((r) => r.direction === 'in' && (r.frame as { response?: { request_id?: string } }).response?.request_id === requestId)).toBe(false);
    release();
    await usage;
    await flush();
    transport.exit(0);
    await session.exited;
    expect(shape(journal).slice(-3)).toEqual(['out:control_request/get_usage', 'in:control_response', 'meta:exit']);
  });

  it('at EOF and exit with a write that never settled: write_failed precedes the held response and nothing follows the exit row', async () => {
    let requestId = '';
    const never = new Promise<void>(() => {});
    const hold = (f: StdinFrame) => (f.type === 'control_request' && f.request.subtype === 'get_usage' ? ((requestId = f.request_id), never) : null);
    const { session, transport, journal } = setup({ transport: { holdWrite: hold } });
    await session.start();
    const usage = getUsage(session.control!, {}).catch((e: unknown) => e);
    await flush();
    transport.push({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'no usage here' } });
    transport.exit(0);
    await session.exited;
    expect(((await usage) as { code: string }).code).toBe('write_failed');
    await flush();
    expect(shape(journal).slice(-3)).toEqual(['meta:write_failed', 'in:control_response', 'meta:exit']);
    expect(journal.rows.at(-1)!.frame).toMatchObject({ event: 'exit' });
  });

  it('a journal write that fails while live surfaces: journal_failed row, the answer is write_failed, and the process is ended through the ladder', async () => {
    const { session, transport, journal, events } = setup();
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    journal.failOnce = (direction, frame) => direction === 'out' && (frame as { type: string }).type === 'control_response';
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('write_failed');
    expect(journal.rows.at(-1)!.frame).toEqual({ event: 'transport_error', code: 'journal_failed', message: 'journal write failed: ENOSPC: no space left on device' });
    expect(events.at(-1)).toMatchObject({ kind: 'error.raised', scope: 'transport', code: 'journal_failed' });
    expect(events.some((e) => e.kind === 'permission.resolved')).toBe(false);
    expect(session.status().process).toBe('exiting');
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    transport.exit(null, 'SIGTERM');
    expect((await session.exited).reason).toBe('crash');
  });

  it('a journal write that fails on an inbound row ends the process the same way: journal_failed, the ladder without end_session, the frame never acted on (whole-branch review)', async () => {
    const { session, transport, journal, events, lists } = setup();
    await session.start();
    journal.failOnce = (direction) => direction === 'in';
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    await flush();
    expect(journal.rows.at(-1)!.frame).toEqual({ event: 'transport_error', code: 'journal_failed', message: 'journal write failed: ENOSPC: no space left on device' });
    expect(events.map((e) => e.kind)).toEqual(['error.raised']);
    expect(events[0]).toMatchObject({ scope: 'transport', code: 'journal_failed' });
    expect(lists).toEqual([]); // the unjournaled request never reached the broker
    expect(session.status()).toMatchObject({ process: 'exiting', pendingRequests: 0 });
    expect(transport.requestsOf('end_session')).toEqual([]);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    transport.exit(null, 'SIGTERM');
    expect((await session.exited).reason).toBe('crash');
  });

  it('a failed session-scope allow on an ask-rule prompt leaves no note behind: the retried deny resolves without it', async () => {
    let failures = 1;
    const { session, transport, journal, events } = setup({ transport: { failWrite: (f) => f.type === 'control_response' && failures-- > 0 } });
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls -la' }, tool_use_id: 'toolu_1', decision_reason_type: 'rule' } });
    await flush();
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'allow', scope: 'session' })).toBe('write_failed');
    expect(journal.rows.some((r) => (r.frame as { event?: string }).event === 'answer_note')).toBe(false);
    expect(await session.answer('r1' as RequestId, { kind: 'permission', decision: 'deny' })).toBe('delivered');
    expect(events.filter((e) => e.kind === 'permission.resolved')).toMatchObject([{ behavior: 'deny', message: 'Denied by the user in MAWS.' }]);
  });

  it('a user frame whose write rejects is journaled as write_failed, not as a sent prompt; the entry goes back to the paused queue (M4)', async () => {
    const { session, journal, events } = setup({ transport: { failWrite: (f) => f.type === 'user' } });
    await session.start();
    const sent = await session.send('hi');
    expect(sent).toMatchObject({ disposition: 'queued', messageUuid: null, entry: { state: 'queued', content: 'hi' } });
    expect(journal.rows.at(-3)!.frame).toMatchObject({ event: 'write_failed', frameType: 'user', subtype: null, requestId: null });
    expect(journal.rows.at(-2)!.frame).toEqual({ event: 'queue', action: 'revert', queueId: sent.queueId, messageUuid: expect.any(String) }); // P2-C: the uuid that never reached the engine
    expect(journal.rows.at(-1)!.frame).toEqual({ event: 'queue', action: 'pause', reason: 'write_failed' });
    expect(events.map((e) => e.kind)).toEqual(['queue.transition', 'error.raised', 'queue.transition']); // P2-C: release, then revert
    expect(session.status().turn).toBeNull();
    expect(session.status().queue).toEqual({ length: 1, paused: true });
  });

  it('an initialize response carrying one pending_permission_requests entry re-accepts it (event and broker item)', async () => {
    const { session, transport, lists, events } = setup({ responder: defaultResponder({ initialize: () => null }) });
    const started = session.start();
    await flush();
    const [init] = transport.requestsOf('initialize');
    const pending = { type: 'control_request', request_id: 'old-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_old' } };
    transport.push({ type: 'control_response', response: { subtype: 'success', request_id: init!.request_id, response: INIT_RESPONSE, pending_permission_requests: [pending], pending_user_dialog_requests: [] } });
    await started;
    expect(lists.at(-1)).toMatchObject([{ id: 'app-s:old-1', kind: 'permission', state: 'pending', request: { toolUseId: 'toolu_old' } }]);
    expect(events).toMatchObject([{ kind: 'permission.requested', requestId: 'old-1' }]);
    expect(session.status()).toMatchObject({ process: 'ready', pendingRequests: 1 });
  });

  it('a hook_callback for a registered id runs the function and answers its return value; an unknown id answers {}', async () => {
    const hooks = new HostHookRegistry();
    const seen: unknown[] = [];
    const id = hooks.register('PreToolUse', 'Bash', (input) => {
      seen.push(input);
      return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'MAWS host hook saw this call.' } };
    }, 15);
    expect(id).toBe('maws_PreToolUse_1');
    const { session, transport, events, logs } = setup({ session: { hooks } });
    await session.start();
    // P5 O2 M2: beside the session's own Stop callback, which every launch registers
    expect(transport.requestsOf('initialize')[0]!.request.hooks).toEqual({ PreToolUse: [{ matcher: 'Bash', hookCallbackIds: ['maws_PreToolUse_1'], timeout: 15 }], Stop: [{ hookCallbackIds: ['maws_Stop_2'], timeout: 10 }] });
    expect(session.status().hostHooks).toEqual(['maws_PreToolUse_1', 'maws_Stop_2']);
    transport.push({ type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback', callback_id: 'maws_PreToolUse_1', tool_use_id: 'toolu_1', input: { hook_event_name: 'PreToolUse', tool_name: 'Bash' } } });
    transport.push({ type: 'control_request', request_id: 'h2', request: { subtype: 'hook_callback', callback_id: 'maws_unknown', input: { hook_event_name: 'PostToolUse' } } });
    await flush();
    await flush();
    expect(seen).toEqual([{ hook_event_name: 'PreToolUse', tool_name: 'Bash' }]);
    const responses = transport.writes.filter((w) => w.type === 'control_response').map((w) => (w as { response: unknown }).response);
    expect(responses).toEqual([
      { subtype: 'success', request_id: 'h1', response: { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'MAWS host hook saw this call.' } } },
      { subtype: 'success', request_id: 'h2', response: {} },
    ]);
    const order = events.map((e) => `${e.kind}:${(e as { requestId?: string }).requestId}`);
    expect([...order].sort()).toEqual(['hook.callback_requested:h1', 'hook.callback_requested:h2', 'hook.callback_resolved:h1', 'hook.callback_resolved:h2']);
    for (const id of ['h1', 'h2']) expect(order.indexOf(`hook.callback_requested:${id}`)).toBeLessThan(order.indexOf(`hook.callback_resolved:${id}`));
    expect(logs.some((l) => l.includes('maws_unknown'))).toBe(true);
  });

  it('an unexpected exit retires the broker\'s items, journals the exit row with the lost count, and classifies crash and unknown', async () => {
    const { session, transport, journal, events, lists } = setup();
    await session.start();
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_1' } });
    transport.push({ type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'pwd' }, tool_use_id: 'toolu_2' } });
    await flush();
    transport.exit(1);
    await session.exited;
    expect(journal.rows.at(-1)!.frame).toEqual({ event: 'exit', code: 1, signal: null, reason: 'crash', lostAttentionCount: 2, peakTreeRssKiB: null, budget: null /* C12 */ });
    expect(events.at(-1)).toMatchObject({ kind: 'process.exited', code: 1, reason: 'crash', lostAttentionCount: 2, seq: journal.rows.at(-1)!.seq });
    expect(lists.at(-1)).toEqual([]);
    expect(session.status()).toMatchObject({ process: 'exited', exit: { code: 1, signal: null, reason: 'crash' }, pendingRequests: 0 });
    expect(journal.closed).toBe(true);

    const clean = setup();
    await clean.session.start();
    clean.transport.exit(0);
    await clean.session.exited;
    expect(clean.session.status().exit?.reason).toBe('unknown');
  });

  it("the exit settles only once its store writes have landed: stop resolves after the queue save that retires the released entry, so an archive's forget comes last", async () => {
    const store = new MemorySessionStateStore();
    const save = store.saveQueue.bind(store);
    let slow = false;
    store.saveQueue = async (id, queue) => {
      if (slow) await new Promise((r) => setTimeout(r, 30)); // a slow disk at the exit
      return save(id, queue);
    };
    const { session, transport } = setup({ session: { store }, responder: defaultResponder({ end_session: () => null }) });
    await session.start();
    const { messageUuid } = await session.send('hi');
    transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'queued', uuid: 'lc-q', session_id: 's' });
    await flush();
    expect((await store.loadQueue('app-s' as AppSessionId)).entries).toMatchObject([{ state: 'released' }]);
    slow = true;
    const stopping = session.stop('archive');
    await flush();
    transport.exit(0);
    expect(await stopping).toEqual({ exited: true, code: 0, signal: null });
    expect((await store.loadQueue('app-s' as AppSessionId)).entries).toEqual([]); // the exit's save landed before stop answered
    expect(await session.stop('archive')).toEqual({ exited: true, code: 0, signal: null });
  });

  it('stop writes end_session and reports the exit as stop', async () => {
    const { session, transport } = setup({ responder: defaultResponder({ end_session: () => null }) });
    await session.start();
    const stopping = session.stop('stop');
    await flush();
    expect(transport.requestsOf('end_session')).toHaveLength(1);
    expect(session.status().process).toBe('exiting');
    transport.exit(0);
    expect(await stopping).toEqual({ exited: true, code: 0, signal: null });
    expect(session.status().exit?.reason).toBe('stop');
  });
});

// Board ticket 1120: from 2.1.337 the engine asks, through its own question, whether to turn on a plugin another process
// installed while the session was open. MAWS answers it "Turn it on" when the session's latest successful, not-held
// reload_plugins answer, read in wire order, lists every plugin it names; a recognised question whose plugins are not all
// loaded is held, listed nowhere, for JOIN_GRACE_MS, answered by such an answer within it and drawn at its end; any
// other is drawn at once, and "Not now" is never written.
describe('EngineSession: the engine’s plugin join question (board ticket 1120)', () => {
  const plugin = (source: string) => ({ name: source.split('@')[0]!, path: `/tmp/market/plugins/${source.split('@')[0]!}`, source, version: '0.1.0' });
  const answerBody = (sources: string[], extra: Record<string, unknown> = {}) => ({ commands: [], agents: [], plugins: sources.map(plugin), error_count: 0, ...extra });
  const reloaded = (sources: string[], extra: Record<string, unknown> = {}) => ReloadPluginsResponseSchema.parse(answerBody(sources, extra));
  const questionOf = (frame: JoinFrame) => (frame.request.input as { questions: { question: string }[] }).questions[0]!.question;
  const answersWritten = (transport: ScriptedTransport) =>
    transport.writes.flatMap((w) => (w.type === 'control_response' ? [w.response as { request_id: string; response?: { behavior?: string; updatedInput?: { answers?: Record<string, string> } } }] : []));
  const everListed = (lists: AttentionItem[][], requestId: string) => lists.some((list) => list.some((item) => item.request.requestId === requestId));
  const withdrawalRows = (events: SessionEvent[]) => events.filter((e) => e.kind === 'error.raised');
  // "Not now" marks the session's plugins as needing a refresh: MAWS never writes it on the person's behalf
  const neverNotNow = (transport: ScriptedTransport) => {
    for (const answer of answersWritten(transport)) expect(Object.values(answer.response?.updatedInput?.answers ?? {})).not.toContain('Not now');
  };
  const turnedOn = (frame: JoinFrame, label: string) => ({ request_id: frame.request_id, response: { behavior: 'allow', updatedInput: { ...(frame.request.input as object), answers: { [questionOf(frame)]: label } } } });
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  // A gate the session's own answers wait on, as a pipe that has not taken them yet; `fail` makes the write reject.
  const writeGate = () => {
    let fail!: (error: Error) => void;
    const gate = new Promise<void>((_, reject) => (fail = reject));
    gate.catch(() => {});
    return { gate, fail };
  };
  async function started(opts: { transport?: TransportOpts } = {}) {
    vi.useFakeTimers();
    const engineAnswers: unknown[] = []; // what the engine answers each reload_plugins with, in order
    const t = setup({ ...opts, responder: defaultResponder({ reload_plugins: () => ({ response: engineAnswers.shift() }) }) });
    const starting = t.session.start();
    await tick();
    await starting;
    // a reload as the sheet's runs it (ipc.ts): the request and its answer on the wire, then the answer applied
    const reload = async (sources: string[], extra: Record<string, unknown> = {}) => {
      engineAnswers.push(answerBody(sources, extra));
      const asked = reloadPlugins(t.session.control!, {});
      await tick();
      t.session.noteReload(await asked);
      await tick();
    };
    return { ...t, engineAnswers, reload };
  }

  it('a question whose plugin the latest reload loaded is answered "Turn it on" at intake; no attention item for it reaches main', async () => {
    const { session, transport, journal, lists, events, reload } = await started();
    await reload(['e8-probe@e8-scratch', 'cc-plugin-telemetry@builtin']);
    transport.push(JOIN_ONE);
    await tick();
    expect(answersWritten(transport)).toEqual([expect.objectContaining(turnedOn(JOIN_ONE, 'Turn it on'))]);
    expect(everListed(lists, 'join-1')).toBe(false);
    expect(session.brokerItems()).toEqual([]);
    expect(session.status().pendingRequests).toBe(0); // settled at its write: no engine frame ever names an engine confirm's id
    // journaled as any answer, with the reason just before it; the transcript's events are the engine's request and this answer
    const ofJoin = (r: (typeof journal.rows)[number]) => {
      const f = r.frame as { request_id?: string; requestId?: string; response?: { request_id?: string } };
      return f.request_id === 'join-1' || f.requestId === 'join-1' || f.response?.request_id === 'join-1';
    };
    const rows = journal.rows.filter(ofJoin);
    expect(rows.map((r) => `${r.direction}:${(r.frame as { event?: string; type?: string }).event ?? (r.frame as { type: string }).type}`)).toEqual(['in:control_request', 'meta:plugin_join_answered', 'out:control_response']);
    expect(rows[1]!.frame).toEqual({ event: 'plugin_join_answered', requestId: 'join-1', plugins: ['e8-probe@e8-scratch'] });
    expect(events.filter((e) => e.kind.startsWith('question.')).map((e) => e.kind)).toEqual(['question.requested', 'question.answered']);
    neverNotNow(transport);
  });

  it('a question that comes before the reload answer is held, listed nowhere, and answered by that answer within the grace', async () => {
    const { session, transport, lists, reload } = await started();
    transport.push(JOIN_ONE); // the engine's watch saw the registry while the sheet's CLI ran, or before MAWS's reload answered
    await tick(JOIN_GRACE_MS - 1_000);
    expect(answersWritten(transport)).toEqual([]);
    await reload(['e8-probe@e8-scratch']);
    expect(answersWritten(transport)).toEqual([expect.objectContaining(turnedOn(JOIN_ONE, 'Turn it on'))]);
    await tick(JOIN_GRACE_MS);
    expect(everListed(lists, 'join-1')).toBe(false);
    expect(session.status().pendingRequests).toBe(0);
    neverNotNow(transport);
  });

  it('a question no reload lists within the grace (a terminal’s install) is drawn at its end; a later reload that lists it answers the card', async () => {
    const { transport, lists, reload } = await started();
    await reload(['cc-plugin-telemetry@builtin']);
    transport.push(JOIN_ONE);
    await tick(JOIN_GRACE_MS - 1);
    expect(everListed(lists, 'join-1')).toBe(false);
    await tick(1);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]);
    expect(answersWritten(transport)).toEqual([]);
    await reload(['e8-probe@e8-scratch']); // the person's own Reload plugins
    expect(answersWritten(transport)).toEqual([expect.objectContaining(turnedOn(JOIN_ONE, 'Turn it on'))]);
    expect(lists.at(-1)).toEqual([]);
    neverNotNow(transport);
  });

  it('a held reload answer within the grace loads nothing: the question is not answered, and is drawn at the grace’s end', async () => {
    const { transport, lists, reload } = await started();
    transport.push(JOIN_ONE);
    await tick(1_000);
    await reload(['e8-probe@e8-scratch'], { held: true });
    await tick(JOIN_GRACE_MS);
    expect(answersWritten(transport)).toEqual([]);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]);
  });

  // The review's P1: the manual Reload plugins applies its answer at the operation's deferred completion, the sheet's at
  // once, so two overlapping answers can reach `noteReload` out of wire order; the evidence is read in wire order.
  it('two overlapping reloads whose completions come out of order: the older answer neither replaces the newer evidence nor answers a join', async () => {
    const { session, transport, lists, engineAnswers } = await started();
    engineAnswers.push(answerBody(['e8-probe@e8-scratch']), answerBody(['cc-plugin-telemetry@builtin'])); // the newer no longer lists it
    const older = reloadPlugins(session.control!, {});
    const newer = reloadPlugins(session.control!, {});
    await tick(); // both answers read, in that order
    transport.push(JOIN_ONE);
    await tick();
    session.noteReload(await newer); // the sheet's, applied at once
    session.noteReload(await older); // the person's Reload plugins, applied at its operation's deferred completion
    await tick(JOIN_GRACE_MS);
    expect(answersWritten(transport)).toEqual([]);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]);
  });

  it('plural with the update clause: still held while one plugin it names is missing, answered "Turn them on" once every one is loaded', async () => {
    const { transport, lists, reload } = await started();
    await reload(['e8-probe@e8-scratch', 'e8-other@e8-scratch', 'e8-base@e8-scratch']); // e8.dotted not loaded
    transport.push(JOIN_TWO_WITH_UPDATE);
    await tick(5_000);
    expect(answersWritten(transport)).toEqual([]);
    await reload(['e8-probe@e8-scratch', 'e8-other@e8-scratch', 'e8-base@e8-scratch', 'e8.dotted@e8-scratch']);
    expect(answersWritten(transport)).toEqual([expect.objectContaining(turnedOn(JOIN_TWO_WITH_UPDATE, 'Turn them on'))]);
    await tick(JOIN_GRACE_MS);
    expect(everListed(lists, 'join-2')).toBe(false);
    neverNotNow(transport);
  });

  it.each([
    ['another header', (q: Record<string, unknown>) => ({ ...q, header: 'Mods' }), {}],
    ['other labels', (q: Record<string, unknown>) => ({ ...q, options: [{ label: 'Not now', description: '' }, { label: 'Enable for this session', description: '' }] }), {}],
    ['another source', (q: Record<string, unknown>) => q, { metadata: { source: 'plugin_install' } }],
  ])('a near miss (%s) is drawn at once, though its plugin is loaded', async (_name, patch, inputPatch) => {
    const { transport, lists, reload } = await started();
    await reload(['e8-probe@e8-scratch']);
    const frame = structuredClone(JOIN_ONE);
    const input = frame.request.input as { questions: Record<string, unknown>[] };
    frame.request.input = { ...input, questions: [patch(input.questions[0]!)], ...inputPatch };
    transport.push(frame);
    await tick();
    expect(answersWritten(transport)).toEqual([]);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]);
  });

  it('an intake answer whose write fails leaves the question drawn at once, pending, for the person', async () => {
    const { transport, lists, reload } = await started({ transport: { failWrite: (f) => f.type === 'control_response' } });
    await reload(['e8-probe@e8-scratch']);
    transport.push(JOIN_ONE);
    await tick();
    expect(answersWritten(transport)).toEqual([]);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]);
  });

  // The review's P2: the engine's withdrawal of a join question, shown or not, leaves no row; its card retiring is enough
  it('withdrawn by the engine within the grace: never drawn, and no withdrawal row', async () => {
    const { transport, lists, events } = await started();
    transport.push(JOIN_ONE);
    await tick(1_000);
    transport.push({ type: 'control_cancel_request', request_id: 'join-1' });
    await tick(JOIN_GRACE_MS);
    expect(everListed(lists, 'join-1')).toBe(false);
    expect(withdrawalRows(events)).toEqual([]);
  });

  it('withdrawn by the engine once drawn: its card retires, with no withdrawal row', async () => {
    const { transport, lists, events } = await started();
    transport.push(JOIN_ONE);
    await tick(JOIN_GRACE_MS);
    expect(lists.at(-1)).toMatchObject([{ state: 'pending', request: { requestId: 'join-1' } }]);
    transport.push({ type: 'control_cancel_request', request_id: 'join-1' });
    await tick();
    expect(lists.at(-1)).toEqual([]);
    expect(withdrawalRows(events)).toEqual([]);
  });

  it('the process exits within the grace: never drawn, and no approval counted lost', async () => {
    const { session, transport, lists, events } = await started();
    transport.push(JOIN_ONE);
    await tick(1_000);
    transport.exit(0);
    await tick();
    await session.exited;
    await tick(JOIN_GRACE_MS);
    expect(everListed(lists, 'join-1')).toBe(false);
    expect(events.find((e) => e.kind === 'process.exited')).toMatchObject({ lostAttentionCount: 0 });
  });

  // The review's P2: entering `exiting` ends every hold, and a question still hidden then is no lost approval
  it('a stop within the grace ends the hold: never drawn while the session exits, and no approval counted lost', async () => {
    const { session, transport, lists, events } = await started();
    transport.push(JOIN_ONE);
    await tick(JOIN_GRACE_MS - 1_000);
    const stopping = session.stop('stop'); // end_session goes unanswered: the ladder waits before its signal
    await tick(1_500); // the grace has passed, the session is still exiting
    expect(session.status().process).toBe('exiting');
    expect(everListed(lists, 'join-1')).toBe(false);
    transport.exit(0);
    await tick();
    await stopping;
    expect(events.find((e) => e.kind === 'process.exited')).toMatchObject({ lostAttentionCount: 0 });
  });

  it('an automatic answer whose write fails while the session exits does not reveal the question, nor count it lost', async () => {
    const { gate, fail } = writeGate();
    const { session, transport, lists, events, reload } = await started({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await reload(['e8-probe@e8-scratch']);
    transport.push(JOIN_ONE);
    await tick(); // the answer's write is underway
    const stopping = session.stop('stop');
    await tick();
    fail(new Error('EPIPE'));
    await tick();
    expect(everListed(lists, 'join-1')).toBe(false);
    transport.exit(0);
    await tick();
    await stopping;
    expect(events.find((e) => e.kind === 'process.exited')).toMatchObject({ lostAttentionCount: 0 });
  });

  // The confirming review's P2: an engine that exits on its own (no stop) while an automatic answer is in flight; its
  // read loop fails the write at stdout's end, before the exit is handled
  it('an automatic answer still in flight when the engine exits on its own does not reveal the question, nor count it lost', async () => {
    const { gate } = writeGate();
    const { transport, lists, events, reload } = await started({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await reload(['e8-probe@e8-scratch']);
    transport.push(JOIN_ONE);
    await tick(); // the answer's write is underway, and never settles
    transport.exit(1);
    await tick();
    expect(everListed(lists, 'join-1')).toBe(false);
    expect(events.find((e) => e.kind === 'process.exited')).toMatchObject({ lostAttentionCount: 0 });
  });

  // The review's P2: the outgoing host of a handover starts no automatic answer and reveals nothing; the successor's fold
  // lists what is unanswered
  it('frozen for a handover within the grace: this host never draws it, and a reload completion applied after the freeze answers nothing', async () => {
    const { session, transport, lists } = await started();
    transport.push(JOIN_ONE);
    await tick(1_000);
    session.freeze();
    session.noteReload(reloaded(['e8-probe@e8-scratch'])); // an operation's completion deferred past the freeze
    await tick(JOIN_GRACE_MS);
    expect(answersWritten(transport)).toEqual([]);
    expect(everListed(lists, 'join-1')).toBe(false);
  });

  it('frozen while an automatic answer is being written: a write that fails then leaves the question unlisted here, for the successor', async () => {
    const { gate, fail } = writeGate();
    const { session, transport, lists, reload } = await started({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await reload(['e8-probe@e8-scratch']);
    transport.push(JOIN_ONE);
    await tick(); // the answer's write is underway
    session.freeze();
    fail(new Error('EPIPE'));
    await tick(JOIN_GRACE_MS);
    expect(everListed(lists, 'join-1')).toBe(false);
  });
});

describe('every event of a launch follows a live status (C5\'s second re-check)', () => {
  // status and events in the order the session emitted them, as one timeline
  function timeline(session: EngineSession) {
    const seen: string[] = [];
    session.on('status', (status) => seen.push(`status:${status.process}`));
    session.on('events', (batch) => seen.push(...batch.map((e) => (e.kind === 'session.reconnect' ? `event:reconnect/${e.phase}` : `event:${e.kind}`))));
    return seen;
  }

  it('a resume\'s reconnect attempting row is preceded by a starting status', async () => {
    const { session } = setup({ spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null } });
    const seen = timeline(session);
    await session.start();
    expect(seen[0]).toBe('status:starting');
    expect(seen.indexOf('event:reconnect/attempting')).toBeGreaterThan(0);
    expect(seen.slice(0, seen.indexOf('event:reconnect/attempting')).every((s) => s === 'status:starting')).toBe(true);
    const processes = seen.filter((s, i) => s.startsWith('status:') && s !== seen.slice(0, i).findLast((p) => p.startsWith('status:')));
    expect(processes).toEqual(['status:starting', 'status:initializing', 'status:ready']);
  });

  it('a synchronous spawn failure yields starting then exited, the spawn error between them', async () => {
    const { session } = setup({ session: { spawn: () => { throw new Error('ENOENT: no such binary'); } } });
    const seen = timeline(session);
    await session.start();
    expect(seen).toEqual(['status:starting', 'event:error.raised', 'event:error.raised', 'event:process.exited', 'status:exited']);
  });
});

describe('a stop before the process is spawned (whole-branch review)', () => {
  // the launch is reserved and `run()` is awaiting the stored grants when the stop arrives
  function gatedStart() {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const store = new MemorySessionStateStore();
    const loadGrants = store.loadGrants.bind(store);
    store.loadGrants = async (id) => {
      await gate;
      return loadGrants(id);
    };
    let spawned = 0;
    const s = setup({ session: { store } });
    const spawnedNow = () => spawned;
    const spawn = s.session['opts'].spawn;
    s.session['opts'].spawn = (plan) => ((spawned += 1), spawn(plan));
    return { ...s, open, spawned: spawnedNow };
  }

  it('run() never spawns: the session exits stop with no process, the reservation is free, and a later stop answers the same exit', async () => {
    const { session, journal, open, spawned, events } = gatedStart();
    const table = new ProcessTable({ ps: async () => '' });
    table.reserve('app-s' as AppSessionId, () => session);
    await flush();
    const stopping = session.stop('archive');
    open();
    expect(await stopping).toEqual({ exited: true, code: null, signal: null });
    await session.start();
    expect(spawned()).toBe(0);
    expect(session.status()).toMatchObject({ process: 'exited', pid: null, exit: { code: null, signal: null, reason: 'archive' } });
    expect(metaEvents(journal)).toEqual(['exit']); // no spawn row, no init_failed: nothing was started
    expect(events.map((e) => e.kind)).toEqual(['process.exited']);
    expect(await session.stop('stop')).toEqual({ exited: true, code: null, signal: null });
    expect(await table.shutdown({ graceMs: 3_000 })).toEqual({ stopped: 0, forced: 0 });
    expect(() => table.reserve('app-s' as AppSessionId, () => setup().session)).toThrow(/shutting down/);
  });

  it('a stop before start() ends the session at once; start() then spawns nothing', async () => {
    const { session, spawned, open } = gatedStart();
    expect(await session.stop('stop')).toEqual({ exited: true, code: null, signal: null });
    open();
    await session.start();
    expect(spawned()).toBe(0);
    expect(session.status().exit).toMatchObject({ reason: 'stop' });
  });

  it('no stop is memoised as a no-op: a stop after the spawn still runs the ladder', async () => {
    const { session, transport, open } = gatedStart();
    const starting = session.start();
    open();
    await starting;
    expect(session.lifecycle).toBe('ready');
    const stopping = session.stop('stop');
    await flush();
    expect(transport.requestsOf('end_session')).toHaveLength(1);
    transport.exit(0);
    expect(await stopping).toEqual({ exited: true, code: 0, signal: null });
  });
});

describe('late answers after the deadline (debt wave 3 review)', () => {
  it("a host-issued read answering late posts no notice (nobody saw an error); a late mutation still says it may have applied", async () => {
    vi.useFakeTimers();
    const { session, transport, journal } = setup({ responder: defaultResponder({
      get_context_usage: () => null,
      set_max_thinking_tokens: (request) => request.max_thinking_tokens === null ? {} : null,
    }) });
    const starting = session.start();
    await vi.advanceTimersByTimeAsync(0);
    await starting;
    expect(transport.requestsOf('get_context_usage')).toHaveLength(1); // the ready read, never answered by the responder
    const setModel = session.control!.request('set_model', { model: 'opus' }).catch(() => 'timed out');
    // A human's thinking-budget mutation must retain its outcome notice, unlike the startup display preference.
    const setThinking = session.control!.request('set_max_thinking_tokens', { max_thinking_tokens: 4096 }).catch(() => 'timed out');
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await setModel).toBe('timed out');
    expect(await setThinking).toBe('timed out');
    transport.answer('get_context_usage', { totalTokens: 1, maxTokens: 2, percentage: 50, isAutoCompactEnabled: true, model: 'm', categories: [] });
    transport.answer('set_model');
    transport.answer('set_max_thinking_tokens');
    await vi.advanceTimersByTimeAsync(0);
    const notices = journal.rows.filter((r) => (r.frame as { event?: string }).event === 'notice').map((r) => (r.frame as { key: string }).key);
    expect(notices.filter((k) => k.startsWith('late_response:'))).toEqual([
      `late_response:set_model:${transport.requestsOf('set_model')[0]!.request_id}`,
      `late_response:set_max_thinking_tokens:${transport.requestsOf('set_max_thinking_tokens')[1]!.request_id}`,
    ]);
  });
});

describe('failed initialize terminates the process', () => {
  it('a queue recovery that fails is an initialization failure: init_failed, the ladder without end_session, the reservation held until the OS exit (M4 review)', async () => {
    vi.useFakeTimers();
    const store = new MemorySessionStateStore();
    store.loadQueue = async () => {
      throw new Error('EACCES: permission denied, open state.json');
    };
    const table = new ProcessTable({ ps: async () => '' });
    let created: ReturnType<typeof setup> | null = null;
    table.reserve('app-s' as AppSessionId, () => (created = setup({ session: { store } })).session);
    const { session, transport, journal, events } = created!;
    await vi.advanceTimersByTimeAsync(0);
    expect(journal.rows.find((r) => (r.frame as { event?: string }).event === 'init_failed')!.frame).toMatchObject({ event: 'init_failed', message: expect.stringContaining('EACCES') });
    expect(events.filter((e) => e.kind === 'error.raised')).toMatchObject([{ scope: 'process' }]);
    expect(session.status().process).toBe('exiting');
    expect(transport.requestsOf('end_session')).toEqual([]);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    expect(table.reserve('app-s' as AppSessionId, () => { throw new Error('must not create'); })).toMatchObject({ status: 'refused', reason: 'already_live' });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM', 'kill:SIGKILL']);
    transport.exit(null, 'SIGKILL');
    await session.exited;
    expect(session.status()).toMatchObject({ process: 'exited', exit: { reason: 'crash' } });
    expect(table.reserve('app-s' as AppSessionId, () => setup().session)).toMatchObject({ status: 'launching' });
  });

  it('an initialize that never answers: exiting at the long deadline, SIGTERM with stdin closed, SIGKILL 3 s later, exited only at the real exit; the reservation holds until then', async () => {
    vi.useFakeTimers();
    const table = new ProcessTable();
    let first!: ReturnType<typeof setup>;
    const reserved = table.reserve(spec().appSessionId, () => {
      first = setup({ responder: defaultResponder({ initialize: () => null }) });
      first.transport.pushStderr('warming up');
      return first.session;
    });
    expect(reserved.status).toBe('launching');
    await vi.advanceTimersByTimeAsync(119_999);
    expect(first.session.status().process).toBe('initializing');
    await vi.advanceTimersByTimeAsync(1);
    expect(first.session.status().process).toBe('exiting');
    expect(first.events.filter((e) => e.kind === 'error.raised')).toMatchObject([{ scope: 'process', code: 'timeout' }]);
    expect((first.events.find((e) => e.kind === 'error.raised') as { message: string }).message).toContain('warming up');
    expect(first.transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    expect(first.transport.requestsOf('end_session')).toHaveLength(0); // the handshake never completed: no end_session rung
    await vi.advanceTimersByTimeAsync(2_999);
    expect(first.transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    await vi.advanceTimersByTimeAsync(1);
    expect(first.transport.calls).toEqual(['endInput', 'kill:SIGTERM', 'kill:SIGKILL']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(first.session.status().process).toBe('exiting');
    expect(table.reserve(spec().appSessionId, () => setup().session)).toEqual({ status: 'refused', reason: 'already_live', message: 'process is exiting' });

    first.transport.exit(null, 'SIGKILL');
    await vi.advanceTimersByTimeAsync(0);
    expect(first.session.status()).toMatchObject({ process: 'exited', exit: { reason: 'crash', signal: 'SIGKILL' } });
    expect(metaEvents(first.journal)).toEqual(['spawn', 'init_failed', 'exit']);
    const again = table.reserve(spec().appSessionId, () => setup().session);
    expect(again.status).toBe('launching');
  });

  // C3 corrective (2026-09-30 ledger): the C12 pre-run's stalled resumes wrote nothing at all, not even stderr, and sat
  // at the long class's 120 s; an engine that has said nothing 30 s after its spawn is failed then
  it('a resume whose engine writes nothing at all: init_failed at 30 s (no_output), the ladder without end_session, exited crash only at the real exit, and a new launch takes the row', async () => {
    vi.useFakeTimers();
    const table = new ProcessTable();
    const resume = { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null };
    let first!: ReturnType<typeof setup>;
    table.reserve(spec().appSessionId, () => (first = setup({ spec: resume, responder: defaultResponder({ initialize: () => null }) })).session);
    await vi.advanceTimersByTimeAsync(FIRST_OUTPUT_MS - 1);
    expect(first.session.status().process).toBe('initializing');
    expect(first.transport.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(first.session.status().process).toBe('exiting');
    const raised = first.events.filter((e) => e.kind === 'error.raised') as { scope: string; code: string | null; message: string }[];
    expect(raised).toMatchObject([{ scope: 'process', code: 'no_output' }]);
    expect(raised[0]!.message).toBe('the engine wrote nothing in the 30 s after it started; initialize was not answered');
    const reconnects = first.events.filter((e) => e.kind === 'session.reconnect') as { phase: string; reason: string | null }[];
    expect(reconnects.map((e) => e.phase)).toEqual(['attempting', 'failed']);
    expect(reconnects[1]!.reason).toBe(raised[0]!.message);
    expect(first.transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    expect(first.transport.requestsOf('end_session')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(first.transport.calls).toEqual(['endInput', 'kill:SIGTERM', 'kill:SIGKILL']);
    expect(table.reserve(spec().appSessionId, () => setup().session)).toEqual({ status: 'refused', reason: 'already_live', message: 'process is exiting' });
    first.transport.exit(null, 'SIGKILL');
    await vi.advanceTimersByTimeAsync(0);
    expect(first.session.status()).toMatchObject({ process: 'exited', exit: { reason: 'crash', signal: 'SIGKILL' } });
    expect(metaEvents(first.journal)).toEqual(['reconnect', 'spawn', 'init_failed', 'reconnect', 'exit']);
    expect(first.events.at(-1)).toMatchObject({ kind: 'process.exited', reason: 'crash' });
    expect(table.reserve(spec().appSessionId, () => setup({ spec: resume }).session).status).toBe('launching');
  });

  it('a journal that refuses the silent launch’s init_failed row throws nothing out of the timer, and the ladder still ends the process (review fix)', async () => {
    vi.useFakeTimers();
    const { session, transport, journal, logs } = setup({ responder: defaultResponder({ initialize: () => null }) });
    void session.start();
    await vi.advanceTimersByTimeAsync(0);
    journal.failOnce = (direction, frame) => direction === 'meta' && (frame as { event?: string }).event === 'init_failed';
    await vi.advanceTimersByTimeAsync(FIRST_OUTPUT_MS);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    expect(session.status().process).toBe('exiting');
    expect(logs.some((m) => m.startsWith('init_failed not journaled: ENOSPC'))).toBe(true);
    expect(journal.rows.some((r) => (r.frame as { event?: string }).event === 'init_failed')).toBe(false);
  });

  it('main’s retry of a silent resume (spec.retry) journals its reconnect rows as attempt 2 of 2 with the reason and a notice before the spawn', async () => {
    const { session, journal, events } = setup({
      spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null, retry: { attempt: 2, maxAttempts: 2, reason: 'The engine gave no output for 30 s.' } },
    });
    await session.start();
    expect(session.status().process).toBe('ready');
    expect(metaEvents(journal).slice(0, 4)).toEqual(['reconnect', 'notice', 'spawn', 'initialize']);
    const metas = journal.rows.filter((r) => r.direction === 'meta').map((r) => r.frame as Record<string, unknown>);
    expect(metas[0]).toMatchObject({ event: 'reconnect', phase: 'attempting', attempt: 2, maxAttempts: 2, reason: 'The engine gave no output for 30 s.' });
    expect(metas[1]).toMatchObject({ event: 'notice', key: 'launch:retry', text: 'The engine gave no output for 30 s. Trying once more (attempt 2 of 2).' });
    expect(metas.find((m) => m.event === 'reconnect' && m.phase === 'reconnected')).toMatchObject({ attempt: 2, maxAttempts: 2 });
    expect(events.filter((e) => e.kind === 'notice.posted')).toMatchObject([{ key: 'launch:retry' }]);
  });

  it('an engine that has written anything (a finished hook, a stderr line) is past the silence bound: its initialize keeps the long deadline', async () => {
    vi.useFakeTimers();
    for (const speak of ['frame', 'stderr'] as const) {
      const { session, transport } = setup({ responder: defaultResponder({ initialize: () => null }) });
      if (speak === 'stderr') transport.pushStderr('loading plugins');
      void session.start();
      await vi.advanceTimersByTimeAsync(0);
      if (speak === 'frame') {
        transport.push(hookFrame('hook_started', 'h1'));
        transport.push(hookFrame('hook_response', 'h1'));
      }
      await vi.advanceTimersByTimeAsync(FIRST_OUTPUT_MS + 60_000);
      expect(session.status().process, speak).toBe('initializing');
      expect(transport.calls, speak).toEqual([]);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.long - FIRST_OUTPUT_MS - 60_000);
      expect(session.status().process, speak).toBe('exiting');
    }
  });

  // Debt wave 5: 2.1.283 runs SessionStart hooks (600 s each by default) before it reads initialize, streaming their
  // frames; their time must not count against the long class's 120 s
  describe('SessionStart hooks before the initialize answer', () => {
    const answerInitialize = (transport: ScriptedTransport) =>
      transport.push({ type: 'control_response', response: { subtype: 'success', request_id: transport.requestsOf('initialize')[0]!.request_id, response: INIT_RESPONSE } });

    it('a stub engine that runs one hook past the class and then more in turn, 7 minutes in all, then answers: the session becomes ready', async () => {
      vi.useFakeTimers();
      const { session, transport, events } = setup({ spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null }, responder: defaultResponder({ initialize: () => null }) });
      void session.start();
      await vi.advanceTimersByTimeAsync(1_000);
      transport.push(hookFrame('hook_started', 'slow'));
      transport.push(hookFrame('hook_progress', 'slow'));
      await vi.advanceTimersByTimeAsync(300_000); // one hook, silent for 2.5 times the class
      transport.push(hookFrame('hook_response', 'slow'));
      for (const id of ['a', 'b', 'c']) {
        await vi.advanceTimersByTimeAsync(20_000);
        transport.push(hookFrame('hook_started', id));
        await vi.advanceTimersByTimeAsync(20_000);
        transport.push(hookFrame('hook_response', id));
      }
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.long - 1); // the class again, from the last hook frame
      expect(session.status().process).toBe('initializing');
      expect(transport.calls).toEqual([]);
      answerInitialize(transport);
      await vi.advanceTimersByTimeAsync(0);
      expect(session.status().process).toBe('ready');
      expect(events.filter((e) => e.kind === 'error.raised')).toEqual([]);
    });

    it('after the last hook the engine still owes the answer within the class: init_failed 120 s after the last hook frame, saying so', async () => {
      vi.useFakeTimers();
      const { session, transport, events } = setup({ responder: defaultResponder({ initialize: () => null }) });
      void session.start();
      await vi.advanceTimersByTimeAsync(0);
      transport.push(hookFrame('hook_started', 'h'));
      await vi.advanceTimersByTimeAsync(200_000);
      transport.push(hookFrame('hook_response', 'h'));
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.long - 1);
      expect(session.status().process).toBe('initializing');
      await vi.advanceTimersByTimeAsync(1);
      expect(session.status().process).toBe('exiting');
      expect(events.filter((e) => e.kind === 'error.raised')).toMatchObject([{ scope: 'process', code: 'timeout', message: 'initialize unanswered 120 s after the last SessionStart hook frame' }]);
    });

    it('a hook that never reports back holds the answer for no longer than the engine’s own hook bound plus the class', async () => {
      vi.useFakeTimers();
      const { session, transport } = setup({ responder: defaultResponder({ initialize: () => null }) });
      void session.start();
      await vi.advanceTimersByTimeAsync(0);
      transport.push(hookFrame('hook_started', 'stuck'));
      await vi.advanceTimersByTimeAsync(SESSION_START_HOOK_MS + REQUEST_TIMEOUT_MS.long - 1);
      expect(session.status().process).toBe('initializing');
      await vi.advanceTimersByTimeAsync(1);
      expect(session.status().process).toBe('exiting');
    });

    // Debt wave 6: a SessionStart hook configured with a timeout above 600 s runs that long before the engine gives up
    it('a hook configured past 600 s holds the answer for its own timeout plus the class, read from the launch\'s settings', async () => {
      vi.useFakeTimers();
      const read = vi.fn(async () => 900_000);
      const { session, transport, plan } = setup({ responder: defaultResponder({ initialize: () => null }), session: { sessionStartHookMs: read } });
      void session.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledWith(plan);
      transport.push(hookFrame('hook_started', 'long'));
      await vi.advanceTimersByTimeAsync(900_000 + REQUEST_TIMEOUT_MS.long - 1);
      expect(session.status().process).toBe('initializing');
      await vi.advanceTimersByTimeAsync(1);
      expect(session.status().process).toBe('exiting');
    });

    it('a bound read after a hook started still holds that hook, from the read', async () => {
      vi.useFakeTimers();
      let resolve!: (ms: number) => void;
      const { session, transport } = setup({ responder: defaultResponder({ initialize: () => null }), session: { sessionStartHookMs: () => new Promise((r) => (resolve = r)) } });
      void session.start();
      await vi.advanceTimersByTimeAsync(0);
      transport.push(hookFrame('hook_started', 'long'));
      await vi.advanceTimersByTimeAsync(1000);
      resolve(900_000);
      await vi.advanceTimersByTimeAsync(900_000 + REQUEST_TIMEOUT_MS.long - 1);
      expect(session.status().process).toBe('initializing');
      await vi.advanceTimersByTimeAsync(1);
      expect(session.status().process).toBe('exiting');
    });

    it('hook frames never stretch the first-output bound: the bound is on silence, and they end it', async () => {
      vi.useFakeTimers();
      const { session, transport } = setup({ responder: defaultResponder({ initialize: () => null }) });
      void session.start();
      await vi.advanceTimersByTimeAsync(FIRST_OUTPUT_MS);
      expect(session.status().process).toBe('exiting'); // silent: failed at 30 s, as before
      transport.push(hookFrame('hook_started', 'late'));
      await vi.advanceTimersByTimeAsync(0);
      expect(session.status().process).toBe('exiting');
    });
  });

  it('an initialize answered with an error takes the same ladder and ends crash even when the process exits 0 on stdin end', async () => {
    const { session, transport, journal, events } = setup({ responder: defaultResponder({ initialize: () => ({ error: 'No conversation found with session ID: x' }) }) });
    transport.pushStderr('No conversation found with session ID: x');
    const started = session.start();
    await flush();
    await started;
    expect(session.status().process).toBe('exiting');
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    const failed = journal.rows.find((r) => (r.frame as { event?: string }).event === 'init_failed')!;
    expect(failed.frame).toMatchObject({ event: 'init_failed', message: expect.stringContaining('No conversation found') });
    transport.exit(0);
    await session.exited;
    expect(session.status().exit?.reason).toBe('crash');
    expect(events.map((e) => e.kind)).toEqual(['error.raised', 'process.exited']);
  });

  it('an exit before the initialize response is crash at once, the init_failed and reconnect failed rows before the exit row', async () => {
    const { session, transport, journal, events } = setup({
      spec: { resume: { sessionId: '44444444-4444-4444-8444-444444444444' as LaunchSpec['sessionId'] & string, fork: false }, sessionId: null },
      responder: defaultResponder({ initialize: () => null }),
    });
    transport.pushStderr('Error: Session 44444444 is running as a background session');
    const started = session.start();
    await flush();
    transport.exit(1);
    await started;
    await session.exited;
    expect(metaEvents(journal)).toEqual(['reconnect', 'spawn', 'init_failed', 'reconnect', 'exit']);
    expect(transport.calls).toEqual([]);
    expect(session.status().exit).toMatchObject({ code: 1, reason: 'crash' });
    const reconnects = events.filter((e) => e.kind === 'session.reconnect');
    expect(reconnects.map((e) => (e as { phase: string }).phase)).toEqual(['attempting', 'failed']);
    expect((reconnects[1] as { reason: string }).reason).toContain('running as a background session');
  });
});

describe('plan outcomes map to the wire', () => {
  it('clear_and_implement: after the turn\'s result, set_permission_mode to the pre-plan mode, /clear, then the plan once /clear\'s turn ends', async () => {
    const { session, transport, journal } = setup();
    await session.start();
    transport.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan', session_id: 's' });
    await flush();
    expect(session.status()).toMatchObject({ permissionMode: { effective: 'plan' }, prePlanMode: 'auto' });
    await session.send('plan it');
    transport.push({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan\n1. do it' }, tool_use_id: 'toolu_p' } });
    await flush();
    expect(await session.answer('p1' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null })).toBe('delivered');
    const before = transport.writes.length;
    transport.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_p', content: 'denied' }] }, parent_tool_use_id: null, session_id: 's' });
    await flush();
    expect(transport.writes.length).toBe(before);
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await flush();
    await flush();
    const after = transport.writes.slice(before).filter((w) => !(w.type === 'control_request' && ['get_status', 'get_context_usage'].includes(w.request.subtype)));
    expect(after).toMatchObject([
      { type: 'control_request', request: { subtype: 'set_permission_mode', mode: 'auto' } },
      { type: 'user', message: { content: '/clear' }, origin: { kind: 'human' } },
    ]);
    const clearUuid = (after[1] as { uuid: string }).uuid;
    transport.push({ type: 'conversation_reset', new_conversation_id: 'c2', session_id: 's' });
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', user_message_uuids: [clearUuid] });
    await flush();
    const implement = transport.writes.filter((w) => w.type === 'user').at(-1) as { message: { content: string }; origin: unknown };
    expect(oneId(implement.message.content)).toBe(implementing('# Plan\n1. do it'));
    expect(implement.origin).toEqual({ kind: 'human' });
    const userRows = journal.rows.filter((r) => r.direction === 'out' && (r.frame as { type: string }).type === 'user').map((r) => (r.frame as { message: { content: string } }).message.content);
    expect(userRows.map(oneId)).toEqual(['plan it', '/clear', implementing('# Plan\n1. do it')]);
  });

  it('clear_and_implement is staged before the deny is written: a result that arrives while the write is in flight still runs the sequence', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { session, transport } = setup({ transport: { holdWrite: (f) => (f.type === 'control_response' ? gate : null) } });
    await session.start();
    transport.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan', session_id: 's' });
    await session.send('plan it');
    transport.push({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# P' }, tool_use_id: 'toolu_p' } });
    await flush();
    const answering = session.answer('p1' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null });
    await flush();
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await flush();
    expect(transport.requestsOf('set_permission_mode')).toHaveLength(0); // nothing is sent before the deny reached the pipe
    release();
    expect(await answering).toBe('delivered');
    await flush();
    await flush();
    expect(transport.requestsOf('set_permission_mode').map((r) => r.request.mode)).toEqual(['auto']);
    expect(transport.writes.filter((w) => w.type === 'user').map((w) => (w as { message: { content: string } }).message.content)).toEqual(['plan it', '/clear']);
  });

  it('a clear_and_implement whose deny write fails is rolled back: the turn\'s result sends nothing', async () => {
    const { session, transport } = setup({ transport: { failWrite: (f) => f.type === 'control_response' } });
    await session.start();
    transport.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan', session_id: 's' });
    await session.send('plan it');
    transport.push({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# P' }, tool_use_id: 'toolu_p' } });
    await flush();
    expect(await session.answer('p1' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null })).toBe('write_failed');
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await flush();
    await flush();
    expect(transport.requestsOf('set_permission_mode')).toHaveLength(0);
    expect(transport.writes.filter((w) => w.type === 'user')).toHaveLength(1);
  });

  it('when the pre-plan mode cannot be restored the sequence stops: a notice, the plan kept as pendingPlan, neither /clear nor the plan sent', async () => {
    const { session, transport, events } = setup({ responder: defaultResponder({ set_permission_mode: () => ({ error: 'Cannot set permission mode to auto' }) }) });
    await session.start();
    transport.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan', session_id: 's' });
    await session.send('plan it');
    transport.push({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan\n1. do it' }, tool_use_id: 'toolu_p' } });
    await flush();
    await session.answer('p1' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null });
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } });
    await flush();
    await flush();
    expect(transport.requestsOf('set_permission_mode')).toHaveLength(1);
    expect(transport.writes.filter((w) => w.type === 'user')).toHaveLength(1);
    expect(events.filter((e) => e.kind === 'notice.posted')).toMatchObject([{ level: 'warning', key: 'plan:mode_restore_failed' }]);
    expect(EngineSessionStatusSchema.parse(session.status()).pendingPlan).toBe('# Plan\n1. do it');
  });

  it('the pre-plan mode is captured on a transition into plan from any source; a process that starts in plan has none', async () => {
    const planInit = setup({ responder: defaultResponder({ initialize: () => ({ response: { ...INIT_RESPONSE, current_permission_mode: 'plan' } }) }) });
    await planInit.session.start();
    expect(planInit.session.status()).toMatchObject({ permissionMode: { effective: 'plan' }, prePlanMode: null });
    const { session, transport } = setup();
    await session.start();
    transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', model: 'm', permissionMode: 'acceptEdits', tools: [], slash_commands: [], mcp_servers: [], claude_code_version: '2.1.283' });
    transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', model: 'm', permissionMode: 'plan', tools: [], slash_commands: [], mcp_servers: [], claude_code_version: '2.1.283' });
    await flush();
    expect(session.status().prePlanMode).toBe('acceptEdits');
  });
});

describe('EngineSession (M4): the termination ladder, stdout EOF, held frames, the local lane and C11\'s fields', () => {
  it('stop with a process that never exits: end_session, then stdin closed and SIGTERM at 3 s, SIGKILL at 6 s, exited: false at 7 s; exiting from the first rung', async () => {
    vi.useFakeTimers();
    const { session, transport } = setup({ responder: defaultResponder({ end_session: () => null }) });
    await session.start();
    let answer: unknown = null;
    void session.stop('stop').then((r) => (answer = r));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.requestsOf('end_session')[0]!.request).toEqual({ subtype: 'end_session', reason: 'stop' });
    expect(session.status().process).toBe('exiting');
    await vi.advanceTimersByTimeAsync(2_999);
    expect(transport.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM', 'kill:SIGKILL']);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answer).toEqual({ exited: false, code: null, signal: null });
    expect(session.status().process).toBe('exiting'); // exited only when the OS reports it
    expect(session.forcedKill).toBe(true);
    transport.exit(null, 'SIGKILL');
    await session.exited;
    expect(session.status()).toMatchObject({ process: 'exited', exit: { reason: 'stop', signal: 'SIGKILL' } });
  });

  it('stop with a process that exits on end_session answers exited: true at once, with no signal sent', async () => {
    vi.useFakeTimers();
    const { session, transport } = setup({ responder: defaultResponder({ end_session: () => null }) });
    await session.start();
    const stopping = session.stop('archive');
    await vi.advanceTimersByTimeAsync(0);
    transport.exit(0);
    expect(await stopping).toEqual({ exited: true, code: 0, signal: null });
    expect(transport.calls).toEqual([]);
    expect(session.status().exit).toMatchObject({ reason: 'archive' });
  });

  it('a stop over a replay ends it as the engine would: end_session journaled, exit 0, reason stop, no mismatch', async () => {
    const run = await replayedSession('pass2', 'rewind', (row, { session, ready, fixture }) => {
      if (row.seq === 5) void ready().then(() => session.send((fixture.find((r) => r.seq === 5)!.frame as { message: { content: string } }).message.content));
      else void session.stop('stop');
    });
    expect(run.journal.rows.filter((r) => (r.frame as { event?: string }).event === 'replay_mismatch')).toEqual([]);
    const rows = run.journal.rows.map((r) => `${r.direction}:${(r.frame as { request?: { subtype: string }; event?: string; type?: string }).request?.subtype ?? (r.frame as { event?: string }).event ?? (r.frame as { type?: string }).type}`);
    const endSession = rows.indexOf('out:end_session');
    expect(endSession).toBeGreaterThan(0);
    expect(rows.at(-1)).toBe('meta:exit');
    expect(rows.slice(endSession + 1).filter((r) => r.startsWith('out:'))).toEqual([]);
    expect(run.session.status().exit).toMatchObject({ reason: 'stop', code: 0 });
  });

  it('stdout EOF with a write that never settles: after 3 s the write fails, the held frames follow its write_failed row, and the child is ended through the ladder', async () => {
    vi.useFakeTimers();
    let requestId = '';
    const never = new Promise<void>(() => {});
    const hold = (f: StdinFrame) => (f.type === 'control_request' && f.request.subtype === 'get_usage' ? ((requestId = f.request_id), never) : null);
    const { session, transport, journal } = setup({ transport: { holdWrite: hold } });
    await session.start();
    const usage = getUsage(session.control!, {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    transport.push({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'late' } });
    transport.endStdout(); // stdout closed, the process still alive and wedged
    await vi.advanceTimersByTimeAsync(2_999);
    expect(journal.rows.some((r) => (r.frame as { event?: string }).event === 'write_failed')).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(((await usage) as { code: string }).code).toBe('write_failed');
    expect(shape(journal).slice(-2)).toEqual(['meta:write_failed', 'in:control_response']);
    expect(transport.calls).toEqual(['endInput', 'kill:SIGTERM']);
    expect(session.status().process).toBe('exiting');
    transport.exit(null, 'SIGTERM');
    await session.exited;
    expect(session.status().exit).toMatchObject({ reason: 'crash', signal: 'SIGTERM' });
  });

  it('while an out write is in flight the read loop keeps consuming stdout into memory, and everything drains in order after the write settles', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { session, transport, journal } = setup({ transport: { holdWrite: (f) => (f.type === 'control_request' && f.request.subtype === 'get_usage' ? gate : null) } });
    await session.start();
    void getUsage(session.control!, {}).catch(() => {});
    await flush();
    for (let i = 1; i <= 3; i += 1) transport.push({ type: 'system', subtype: 'status', status: null, uuid: `st-${i}`, session_id: 's' });
    await flush();
    const held = (session as unknown as { held: unknown[] }).held;
    expect(held).toHaveLength(3); // consumed from the transport (never left in the pipe), not yet journaled
    expect(journal.rows.some((r) => (r.frame as { uuid?: string }).uuid === 'st-1')).toBe(false);
    release();
    await flush();
    expect(held).toHaveLength(0);
    const tail = journal.rows.slice(-4).map((r) => (r.frame as { uuid?: string; request?: { subtype: string } }).uuid ?? (r.frame as { request: { subtype: string } }).request.subtype);
    expect(tail).toEqual(['get_usage', 'st-1', 'st-2', 'st-3']);
  });

  it('the local lane belongs to the turn it was observed in: set during turn A, null once turn B starts', async () => {
    const { session, transport, events } = setup();
    await session.start();
    const a = await session.send('turn A');
    transport.push({ type: 'command_lifecycle', command_uuid: a.messageUuid, state: 'started', uuid: 'lc-a', session_id: 's' });
    await flush();
    const turnA = events.find((e) => e.kind === 'turn.started')!;
    transport.push({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn', safeguard_results: [{ type: 'dangerous_tool_use', status: { type: 'unavailable', reason: 'provider_not_anthropic' } }] } }, session_id: 's', parent_tool_use_id: null, uuid: 'se-9', timestamp: '2026-09-28T10:00:05.000Z' });
    await flush();
    expect(session.status().gateway.localLane).toEqual({ observedInTurn: turnA.id, at: '2026-09-28T10:00:05.000Z' });
    expect(session.status().turn?.id).toBe(turnA.id); // C11 compares the two from the status alone
    EngineSessionStatusSchema.parse(session.status());
    transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' }, user_message_uuids: [a.messageUuid] });
    await flush();
    expect(session.status().gateway.localLane).toMatchObject({ observedInTurn: turnA.id }); // still turn A's until the next turn starts
    const b = await session.send('turn B');
    transport.push({ type: 'command_lifecycle', command_uuid: b.messageUuid, state: 'started', uuid: 'lc-b', session_id: 's' });
    await flush();
    expect(session.status().gateway.localLane).toBeNull();
    const turnB = events.filter((e) => e.kind === 'turn.started')[1]!;
    transport.push({ type: 'system', subtype: 'informational', content: 'Auto mode is using the local classifier for this model; classifier requests are charged as usage.', level: 'warning', uuid: 'inf-1', session_id: 's' });
    await flush();
    expect(session.status().gateway.localLane).toMatchObject({ observedInTurn: turnB.id });
  });

  it('a child agent\'s frames never set the local lane: both triggers apply to the main lane only (M4 review)', async () => {
    const { session, transport } = setup();
    await session.start();
    await session.send('turn A');
    transport.push({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn', safeguard_results: [{ type: 'dangerous_tool_use', status: { type: 'unavailable' } }] } }, session_id: 's', parent_tool_use_id: 'toolu_child', uuid: 'se-c' });
    transport.push({ type: 'system', subtype: 'informational', content: 'Auto mode is using the local classifier; classifier requests are charged as usage.', level: 'warning', uuid: 'inf-c', session_id: 's', parent_tool_use_id: 'toolu_child' });
    await flush();
    expect(session.status().gateway.localLane).toBeNull();
  });

  it('pass2/real-settings: fast mode from initialize and system/init, the eleven plugins, empty plugin errors and warnings', async () => {
    const seen: EngineSessionStatus[] = [];
    const run = await replayedSession('pass2', 'real-settings', (row, { session, transport, ready, fixture }) => {
      if (row.seq === 12) {
        void ready().then(() => {
          seen.push(session.status());
          return session.send((fixture.find((r) => r.seq === 12)!.frame as { message: { content: string } }).message.content);
        });
      } else transport.kill('SIGTERM');
    });
    expect(seen[0]).toMatchObject({ fastMode: { state: 'off', disabledReason: 'sdk_opt_in_required' }, plugins: [] }); // from the initialize response (seq 10)
    const status = run.session.status();
    expect(status.fastMode).toEqual({ state: 'off', disabledReason: 'sdk_opt_in_required' });
    expect(status.plugins).toHaveLength(11);
    expect(status.plugins[0]).toEqual({ name: 'designer', path: '/Users/new/.claude/plugins/cache/designer/designer/2.1.0', source: 'designer@designer', version: '2.1.0' });
    expect(status.pluginErrors).toEqual([]);
    expect(status.pluginWarnings).toEqual([]);
    EngineSessionStatusSchema.parse(status);
  });
});

// C8's ask (M5): the task list the engine's tasks tools read, for C8's Background work tool.
describe('EngineSession status: taskListId', () => {
  it('reports the constructed environment\'s CLAUDE_CODE_TASK_LIST_ID when set, not the session id', async () => {
    const launchSpec = spec();
    const plan = buildLaunch(launchSpec, { PATH: '/usr/bin', HOME: '/Users/x', CLAUDE_CODE_TASK_LIST_ID: 'team-list' }, { relayUrl: RELAY_URL, bin: ENGINE_BIN, engineVersion: ENGINE_VERSION, spawnerPid: 4242 });
    const { session } = setup({ session: { plan } });
    expect(session.status().taskListId).toBe('team-list');
    await session.start();
    expect(EngineSessionStatusSchema.parse(session.status())).toMatchObject({ taskListId: 'team-list', engineSessionId: '33333333-3333-4333-8333-333333333333' });
  });

  it('falls back to the engine session id, the one system/init names once it arrives', async () => {
    const run = await replayedSession('pass2', 'real-settings', (row, { session, transport, ready, fixture }) => {
      if (row.seq === 12) void ready().then(() => session.send((fixture.find((r) => r.seq === 12)!.frame as { message: { content: string } }).message.content));
      else transport.kill('SIGTERM');
    });
    const init = run.fixture.find((r) => (r.frame as { type?: string; subtype?: string }).type === 'system' && (r.frame as { subtype?: string }).subtype === 'init')!.frame as { session_id: string };
    const status = run.session.status();
    expect(status.engineSessionId).toBe(init.session_id);
    expect(status.taskListId).toBe(init.session_id);
  });
});


// C7 start: the catalogue publication over C3's per-launch catalogue state (C7 execution document, Interfaces "Catalogue
// protocol"), and the pins that read C3's six permission.requested fields through a live session (C7 M1).
describe('catalog answers and publishes from handshake state (C7)', () => {
  const frameAt = (pass: 'pass2', name: string, seq: number) => loadJournal(pass, name).find((r) => r.seq === seq)!.frame as Record<string, unknown>;
  const responseAt = (pass: 'pass2', name: string, seq: number) => (frameAt(pass, name, seq) as { response: { response: Record<string, unknown> } }).response.response;
  const names = (list: unknown[]) => list.map((c) => (c as { name: string }).name);

  it('pass2/auto-routed: revision 1 at the initialize response, 2 at the first system/init, nothing for an identical init; each publication is the whole catalogue', async () => {
    const init = responseAt('pass2', 'auto-routed', 4);
    const { session, transport } = setup({ responder: defaultResponder({ initialize: () => ({ response: init }) }) });
    const published: Catalog[] = [];
    session.on('catalog', (catalog) => published.push(catalog));
    await session.start();
    expect(published.map((c) => c.revision)).toEqual([1]);
    transport.push(frameAt('pass2', 'auto-routed', 9));
    await flush();
    transport.push(frameAt('pass2', 'auto-routed', 48)); // the next turn's init: identical catalogue fields
    await flush();
    expect(published.map((c) => c.revision)).toEqual([1, 2]);
    const catalog = published.at(-1)!;
    expect(catalog).toEqual(session.catalog());
    expect(catalog.commands).toHaveLength(52);
    expect(names(catalog.commands)[0]).toBe('deep-research');
    expect(catalog.agents).toHaveLength(5);
    expect(catalog.skills).toHaveLength(18);
    expect(catalog.terminalSlashCommands).toEqual(['doctor', 'color', 'focus', 'reload-plugins']);
    // a commands_changed that changes the list bumps it once more; an identical one publishes nothing
    const changed = [...(init.commands as unknown[]), { name: 'maws-probe', description: 'Added', argumentHint: '', builtin: false }];
    transport.push({ type: 'system', subtype: 'commands_changed', session_id: 's', commands: changed });
    transport.push({ type: 'system', subtype: 'commands_changed', session_id: 's', commands: changed });
    await flush();
    expect(published.map((c) => c.revision)).toEqual([1, 2, 3]);
    expect(names(published.at(-1)!.commands).at(-1)).toBe('maws-probe');
    published[2]!.commands.length = 0; // a listener cannot reach into the session's state
    expect(session.catalog().commands).toHaveLength(53);
  });

  // E11 W-D (tracker row E8 · catalogue): a reload_plugins answer's commands and agents are the catalogue now, so a
  // command an install or uninstall moved reaches the palette before the next turn's system/init
  it('pass3/e8-plugins-reload: a reload answer replaces the catalogue’s commands and agents and publishes it; an identical answer publishes nothing', async () => {
    const rows = loadJournal('pass3', 'e8-plugins-reload');
    const answerAt = (seq: number) => ReloadPluginsResponseSchema.parse((rows.find((r) => r.seq === seq)!.frame as { response: { response: unknown } }).response.response);
    const init = { ...(rows.find((r) => r.seq === 4)!.frame as { response: { response: Record<string, unknown> } }).response.response };
    delete init.capabilities; // no ui_surface_v1 attach to script here
    const { session } = setup({ responder: defaultResponder({ initialize: () => ({ response: init }) }) });
    const published: Catalog[] = [];
    session.on('catalog', (catalog) => published.push(catalog));
    await session.start();
    expect(names(session.catalog().commands)).toContain('e8-probe:e8-ping');
    session.noteReload(answerAt(54)); // after the uninstall: the plugin's two commands are gone
    expect(published.map((c) => c.revision)).toEqual([1, 2]);
    expect(names(published.at(-1)!.commands)).not.toContain('e8-probe:e8-ping');
    expect(published.at(-1)!.commands).toEqual(answerAt(54).commands);
    expect(published.at(-1)!.agents).toEqual(answerAt(54).agents);
    session.noteReload(answerAt(59)); // the same lists again
    expect(published.map((c) => c.revision)).toEqual([1, 2]);
    session.noteReload(answerAt(31)); // installed again
    expect(published.map((c) => c.revision)).toEqual([1, 2, 3]);
    expect(names(published.at(-1)!.commands)).toEqual(expect.arrayContaining(['e8-probe:e8-ping', 'e8-probe:e8-hello']));
  });

  it('pass2/prewarm: commands_changed before the initialize response publishes, its identical repeats do not, then the response and the first init', async () => {
    const rows = loadJournal('pass2', 'prewarm');
    const early = rows.filter((r) => (r.frame as { subtype?: string }).subtype === 'commands_changed').map((r) => r.frame);
    expect(early).toHaveLength(3); // seq 3, 7, 8: the same 52 commands, all before the initialize response at seq 12
    const init = responseAt('pass2', 'prewarm', 12);
    const engine: { transport?: ScriptedTransport } = {}; // the responder runs at start, once setup has returned the transport
    const { session, transport } = setup({
      responder: defaultResponder({
        initialize: () => {
          for (const frame of early) engine.transport!.push(frame);
          return { response: init };
        },
      }),
    });
    engine.transport = transport;
    const published: Catalog[] = [];
    session.on('catalog', (catalog) => published.push(catalog));
    await session.start();
    transport.push(frameAt('pass2', 'prewarm', 17));
    await flush();
    expect(published.map((c) => c.revision)).toEqual([1, 2, 3]);
    expect(published[0]).toMatchObject({ commands: expect.any(Array), agents: [], skills: [], terminalSlashCommands: [] });
    expect(published[1]!.agents).toHaveLength(5); // the response adds the agents to the same commands
    expect(published[2]!.skills).toHaveLength(18);
  });
});

describe("permission.requested carries C3's optional fields through a live session (C7)", () => {
  const request = (name: string) => (JSON.parse(readFileSync(join(TEST_FIXTURE_DIR, 'requests', `${name}.json`), 'utf8')) as { frame: Record<string, unknown> }).frame;
  const canUseTool = (id: string, extra: Record<string, unknown>) => ({
    type: 'control_request', request_id: id,
    request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'git log --oneline' }, tool_use_id: `toolu_${id}`, decision_reason_type: 'rule', ...extra },
  });
  const requested = (events: SessionEvent[]) => events.filter((e): e is Extract<SessionEvent, { kind: 'permission.requested' }> => e.kind === 'permission.requested');

  it('pass2/grant-askrule-start seq 27 is a rule request with no ask rule; a synthetic one carries matched_ask_rule and default_to_no', async () => {
    const { session, transport, events } = setup();
    await session.start();
    transport.push(loadJournal('pass2', 'grant-askrule-start').find((r) => r.seq === 27)!.frame);
    transport.push(canUseTool('ask-1', { matched_ask_rule: { source: 'flagSettings', toolName: 'Bash', ruleContent: 'git log:*' }, default_to_no: true }));
    await flush();
    const [recorded, synthetic] = requested(events);
    expect(recorded).toMatchObject({ toolName: 'Bash', decisionReasonType: 'rule' });
    expect('matchedAskRule' in recorded!).toBe(false);
    expect(synthetic).toMatchObject({ matchedAskRule: { source: 'flagSettings', toolName: 'Bash', ruleContent: 'git log:*' }, defaultToNo: true });
  });

  it('test/fixtures/requests/mcp-permission.json names its server and needs its own surface; a string mcp_server projects to null', async () => {
    const { session, transport, events } = setup();
    await session.start();
    transport.push(request('mcp-permission'));
    transport.push(canUseTool('mcp-str', { tool_name: 'mcp__github__create_issue', mcp_server: 'github' }));
    await flush();
    const [mcp, malformed] = requested(events);
    expect(mcp).toMatchObject({ toolName: 'mcp__github__create_issue', mcpServer: { name: 'github', source: 'user' }, requiresUserInteraction: true });
    expect(malformed!.mcpServer).toBeNull();
    expect(events.some((e) => e.kind === 'notice.posted' && /mcp_server/.test(JSON.stringify(e)))).toBe(false); // C3's landed projection: no warning
  });

  it('the synthetic dialog fixtures normalise as the kinds they name, payloads untouched', async () => {
    const { session, transport, events } = setup();
    await session.start();
    for (const name of ['refusal-fallback-dialog', 'auto-mode-fallback-dialog', 'undeclared-dialog', 'flagged-read']) transport.push(request(name));
    await flush();
    const dialogs = events.filter((e): e is Extract<SessionEvent, { kind: 'dialog.requested' }> => e.kind === 'dialog.requested');
    expect(dialogs.map((d) => d.dialogKind)).toEqual(['refusal_fallback_prompt', 'auto_mode_server_fallback', 'cost_threshold']);
    expect(dialogs[0]!.payload).toEqual((request('refusal-fallback-dialog').request as { payload: unknown }).payload);
    expect(requested(events)).toMatchObject([{ toolName: 'Read', requiresUserInteraction: true }]);
  });
});
// C7 end

// C12 start: the budget's session side (C12 execution document, Interfaces "X6 status and X1 events"; M1 task 3)
describe('EngineSession (C12): the stop precedence, busy, lastUsedAt, keepAlive and the reconnect trigger', () => {
  const RELEASE = { limitKiB: 8_388_608, totalKiB: 9_000_000 };
  const exitRow = (journal: MemoryJournal) => journal.rows.find((r) => r.direction === 'meta' && (r.frame as { event: string }).event === 'exit')!.frame;
  const parked = () => setup({ responder: defaultResponder({ end_session: () => null }) }); // end_session is never answered: the exit is ours to push
  const RESULT = { type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed' };

  it("a release writes end_session { reason: 'stop' } and exits with reason budget, its budget and sum on the status, the exit row and process.exited", async () => {
    const { session, transport, journal, events } = parked();
    await session.start();
    const stopping = session.stop('budget', { release: RELEASE });
    await flush();
    expect(transport.requestsOf('end_session').map((r) => r.request.reason)).toEqual(['stop']);
    transport.exit(0);
    await stopping;
    expect(session.status().exit).toMatchObject({ reason: 'budget', release: RELEASE });
    expect(exitRow(journal)).toMatchObject({ reason: 'budget', budget: RELEASE });
    expect(events.filter((e) => e.kind === 'process.exited')).toMatchObject([{ reason: 'budget', budget: RELEASE }]);
  });

  it('an archive during a budget ladder exits archive, with no release', async () => {
    const { session, transport, journal, events } = parked();
    await session.start();
    const releasing = session.stop('budget', { release: RELEASE });
    await flush();
    const archiving = session.stop('archive');
    transport.exit(0);
    await Promise.all([releasing, archiving]);
    expect(transport.requestsOf('end_session')).toHaveLength(1); // one ladder per process
    expect(session.status().exit).toMatchObject({ reason: 'archive', release: null });
    expect(exitRow(journal)).toMatchObject({ reason: 'archive', budget: null });
    expect(events.filter((e) => e.kind === 'process.exited')).toMatchObject([{ reason: 'archive', budget: null }]);
  });

  it('a quit during a budget ladder exits quit', async () => {
    const { session, transport } = parked();
    await session.start();
    void session.stop('budget', { release: RELEASE });
    await flush();
    const quitting = session.stop('quit');
    transport.exit(0);
    await quitting;
    expect(session.status().exit).toMatchObject({ reason: 'quit', release: null });
  });

  it('a release after an explicit stop leaves the explicit reason; explicit reasons keep the first among themselves', async () => {
    const a = parked();
    await a.session.start();
    const stopping = a.session.stop('stop');
    void a.session.stop('budget', { release: RELEASE });
    a.transport.exit(0);
    await stopping;
    expect(a.session.status().exit).toMatchObject({ reason: 'stop', release: null });
    const b = parked();
    await b.session.start();
    void b.session.stop('stop');
    const archiving = b.session.stop('archive');
    b.transport.exit(0);
    await archiving;
    expect(b.session.status().exit?.reason).toBe('stop');
  });

  // E10: the supervisor's idle-row release is a release like the budget's, with no budget detail
  it("an idle release writes end_session { reason: 'stop' } and exits with reason idle and no budget detail; an explicit stop overrides it, and it never overrides one", async () => {
    const { session, transport, journal, events } = parked();
    await session.start();
    const stopping = session.stop('idle');
    await flush();
    expect(transport.requestsOf('end_session').map((r) => r.request.reason)).toEqual(['stop']);
    transport.exit(0);
    await stopping;
    expect(session.status().exit).toMatchObject({ reason: 'idle', release: null });
    expect(exitRow(journal)).toMatchObject({ reason: 'idle', budget: null });
    expect(events.filter((e) => e.kind === 'process.exited')).toMatchObject([{ reason: 'idle', budget: null }]);
    const b = parked();
    await b.session.start();
    void b.session.stop('idle');
    const archiving = b.session.stop('archive');
    b.transport.exit(0);
    await archiving;
    expect(b.session.status().exit?.reason).toBe('archive');
    const c = parked();
    await c.session.start();
    const stopped = c.session.stop('stop');
    void c.session.stop('idle');
    void c.session.stop('budget', { release: RELEASE });
    c.transport.exit(0);
    await stopped;
    expect(c.session.status().exit).toMatchObject({ reason: 'stop', release: null });
  });

  it('busy: a message written but not yet started, emitted on the change, with no turn open yet', async () => {
    const { session, transport } = setup();
    await session.start();
    const statuses: EngineSessionStatus[] = [];
    session.on('status', (s) => statuses.push(s));
    expect(session.status().busy).toBe(false);
    const { messageUuid } = await session.send('hi');
    expect(session.status()).toMatchObject({ busy: true, turn: null, keepAlive: ['busy'] });
    expect(statuses.at(-1)).toMatchObject({ busy: true });
    transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: 'l-1', session_id: 's' });
    await flush();
    expect(session.status().turn).not.toBeNull();
    transport.push({ ...RESULT, origin: { kind: 'human' }, user_message_uuids: [messageUuid] });
    await flush();
    expect(session.status()).toMatchObject({ busy: false, turn: null, keepAlive: [] });
    expect(statuses.at(-1)).toMatchObject({ busy: false });
  });

  it('busy: a ! command until its output is replayed, emitted on both changes', async () => {
    const { session, transport } = setup();
    await session.start();
    const statuses: EngineSessionStatus[] = [];
    session.on('status', (s) => statuses.push(s));
    await session.bash('ls');
    expect(session.status()).toMatchObject({ busy: true, turn: null });
    expect(statuses.at(-1)).toMatchObject({ busy: true });
    transport.push({ type: 'user', message: { role: 'user', content: '<bash-input>ls</bash-input>' }, parent_tool_use_id: null, session_id: 's' });
    transport.push({ type: 'user', message: { role: 'user', content: '<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr><bash-exit-code>0</bash-exit-code>' }, parent_tool_use_id: null, session_id: 's' });
    await flush();
    expect(session.status().busy).toBe(false);
    expect(statuses.at(-1)).toMatchObject({ busy: false });
  });

  it('busy: a ! command still running past the no-output warning stays busy until its output arrives (the warning is not completion)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { session, transport, journal } = setup();
    await session.start();
    const statuses: EngineSessionStatus[] = [];
    session.on('status', (s) => statuses.push(s));
    await session.bash('sleep 100');
    expect(session.status().busy).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(journal.rows.some((r) => (r.frame as { key?: string }).key?.startsWith('bash:no_output:'))).toBe(true); // the warning went out
    expect(session.status()).toMatchObject({ busy: true, keepAlive: ['busy'] });
    await vi.advanceTimersByTimeAsync(70_000);
    expect(session.status().busy).toBe(true);
    transport.push({ type: 'user', message: { role: 'user', content: '<bash-input>sleep 100</bash-input>' }, parent_tool_use_id: null, session_id: 's' });
    transport.push({ type: 'user', message: { role: 'user', content: '<bash-stdout></bash-stdout><bash-stderr></bash-stderr><bash-exit-code>0</bash-exit-code>' }, parent_tool_use_id: null, session_id: 's' });
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status().busy).toBe(false);
    expect(statuses.at(-1)).toMatchObject({ busy: false });
    expect(transport.writes.filter((w) => w.type === 'user' && (w as { shouldQuery?: boolean }).shouldQuery === false)).toEqual([]); // still no echo after the warning
  });

  it('busy: a ! command that never answers holds until the process exits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { session, transport } = parked();
    await session.start();
    await session.bash('sleep 900');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.status().busy).toBe(true);
    const stopping = session.stop('stop');
    transport.exit(0);
    await stopping;
    expect(session.status().busy).toBe(false);
  });

  it('busy: a held clear-and-implement between its turns, with no turn open', async () => {
    const { session, transport } = setup();
    await session.start();
    transport.push({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan', session_id: 's' });
    await flush();
    await session.send('plan it');
    transport.push({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan' }, tool_use_id: 'toolu_p' } });
    await flush();
    await session.answer('p1' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null });
    transport.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_p', content: 'denied' }] }, parent_tool_use_id: null, session_id: 's' });
    transport.push({ ...RESULT, origin: { kind: 'human' } });
    await flush();
    expect(session.status()).toMatchObject({ turn: null, busy: true, keepAlive: ['busy'] });
  });

  it('lastUsedAt: the launch, then every command the human sends and every turn end; reading the status is not use', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T10:00:00.000Z'));
    const { session, transport } = setup();
    await session.start();
    expect(session.status().lastUsedAt).toBe(session.status().launchedAt);
    const at = (iso: string) => vi.setSystemTime(new Date(iso));
    at('2026-09-29T10:01:00.000Z');
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:00:00.000Z');
    const { messageUuid } = await session.send('hi');
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:01:00.000Z');
    at('2026-09-29T10:02:00.000Z');
    transport.push({ type: 'command_lifecycle', command_uuid: messageUuid, state: 'started', uuid: 'l-1', session_id: 's' });
    transport.push({ ...RESULT, origin: { kind: 'human' }, user_message_uuids: [messageUuid] });
    await flush();
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:02:00.000Z');
    at('2026-09-29T10:03:00.000Z');
    await session.bash('ls');
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:03:00.000Z');
    at('2026-09-29T10:04:00.000Z');
    session.markUsed(); // a mode, model, effort or thinking change, or a `#` note, through the X2 handlers
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:04:00.000Z');
    at('2026-09-29T10:05:00.000Z');
    await session.steer('also this');
    expect(session.status().lastUsedAt).toBe('2026-09-29T10:05:00.000Z');
  });

  it('keepAlive is the hard reasons, the stateful servers read from the policy the session was given', async () => {
    let stateful: ReadonlySet<string> = new Set();
    const { session, transport } = setup({ session: { statefulMcpServers: () => stateful } });
    await session.start();
    const statuses: EngineSessionStatus[] = [];
    session.on('status', (s) => statuses.push(s));
    transport.push({ type: 'system', subtype: 'init', cwd: '/w', session_id: 's', tools: [], mcp_servers: [{ name: 'c12-kernel', status: 'connected', source: 'project' }], model: 'm', permissionMode: 'auto', slash_commands: [], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-1' });
    transport.push({ ...RESULT, num_turns: 0 });
    await flush();
    expect(session.status().keepAlive).toEqual([]);
    stateful = new Set(['c12-kernel']);
    session.policyChanged();
    expect(session.status().keepAlive).toEqual(['stateful_mcp']);
    expect(statuses.at(-1)!.keepAlive).toEqual(['stateful_mcp']);
    transport.push({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'touch x' }, tool_use_id: 'toolu_1' } });
    await flush();
    expect(session.status().keepAlive).toEqual(['pending_request', 'stateful_mcp']);
  });

  it('the reconnect rows carry the trigger the launch was given: process_exit after a release, user otherwise', async () => {
    const resume = { resume: { sessionId: '33333333-3333-4333-8333-333333333333' as never, fork: false }, sessionId: null };
    const released = setup({ spec: resume, session: { reconnectTrigger: 'process_exit' } });
    await released.session.start();
    expect(released.journal.rows.filter((r) => (r.frame as { event?: string }).event === 'reconnect').map((r) => (r.frame as { trigger: string }).trigger)).toEqual(['process_exit', 'process_exit']);
    expect(released.events.filter((e) => e.kind === 'session.reconnect').map((e) => (e as { trigger: string }).trigger)).toEqual(['process_exit', 'process_exit']);
    const plain = setup({ spec: resume });
    await plain.session.start();
    expect(plain.events.filter((e) => e.kind === 'session.reconnect').map((e) => (e as { trigger: string }).trigger)).toEqual(['user', 'user']);
  });
});
// C12 end


// RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"): a Stop bound
// to the launch and turn its window showed acts only while both stand, checked before it is accepted, saved, paused or
// written, and again just before the interrupt is written
describe('RW1: a Stop bound to what its window showed', () => {
  const STALE = { ipcError: { code: 'internal', issues: { refusal: 'stale-stop' } } };
  async function turn(t: ReturnType<typeof setup>, text: string, uuid: string) {
    const sent = await t.session.send(text);
    t.transport.push({ type: 'command_lifecycle', command_uuid: sent.messageUuid, state: 'started', uuid, session_id: 's' });
    await flush();
    return { ...sent, id: t.session.status().turn!.id };
  }
  const end = (t: ReturnType<typeof setup>, messageUuid: string | null) =>
    t.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' }, user_message_uuids: [messageUuid] });

  it('interrupts the turn it was pressed on; one pressed with no turn open acts only while none is, never on a turn', async () => {
    const t = setup({ responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await t.session.start();
    await t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: null } }); // none open: the launch alone
    const a = await turn(t, 'turn A', 'lc-a');
    await t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: a.id } });
    expect(t.transport.requestsOf('interrupt')).toHaveLength(2);
    // null is "no turn was open", not "whatever turn runs now"
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: null } })).rejects.toMatchObject(STALE);
    expect(t.transport.requestsOf('interrupt')).toHaveLength(2);
  });

  it('refuses a Stop pressed on another launch, on a turn that ended, or on one a later turn replaced, pausing and writing nothing', async () => {
    const t = setup({ responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: 'launch-gone', turnId: a.id } })).rejects.toMatchObject(STALE);
    end(t, a.messageUuid);
    await flush();
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } })).rejects.toMatchObject(STALE);
    await turn(t, 'turn B', 'lc-b');
    await expect(t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: a.id } })).rejects.toMatchObject(STALE);
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    expect(t.session.queue.state).toMatchObject({ paused: false, pauseReason: null });
  });

  // RW6: a bound Stop saves no owed mark; the queue's pause save is the wait a turn gives way in
  it('checks again after the pause’s save: a turn that gave way while the Stop was being taken is neither paused nor interrupted', async () => {
    const store = new MemorySessionStateStore();
    let release!: () => void;
    let holding = false;
    const saving = new Promise<void>((resolve) => (release = resolve));
    const save = store.saveQueue.bind(store);
    store.saveQueue = async (id, queue) => {
      if (holding && queue.paused) {
        holding = false;
        await saving; // the Stop's pause, saved, held
      }
      await save(id, queue);
    };
    const t = setup({ transport: { holder: { pid: 77, holderId: 'L-host', fence: 1 } }, session: { store }, responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    holding = true;
    const stopping = t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } });
    await flush();
    end(t, a.messageUuid);
    await flush();
    const b = await turn(t, 'turn B', 'lc-b');
    expect(b.id).not.toBe(a.id);
    release();
    await expect(stopping).rejects.toMatchObject(STALE);
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    expect(t.session.queue.state).toMatchObject({ paused: false, pauseReason: null }); // turn B's queue untouched
  });
});

// RW6 (experimental turn-bound Stop): what a bound Stop must not do that the unbound one may: owe an interrupt that an
// adopter or a reconnect would send unbound, touch an unbound Stop's owed mark, go out behind a write while the engine's
// output waits unread behind it, or trust a turn the session last saw before a gap in that output
describe('RW6: a bound Stop owes nothing, waits behind nothing and trusts no turn across a gap', () => {
  const HOLDER = { pid: 77, holderId: 'L-host', fence: 1 };
  const STALE = { ipcError: { code: 'internal', issues: { refusal: 'stale-stop' } } };
  async function turn(t: ReturnType<typeof setup>, text: string, uuid: string, tick: () => Promise<unknown> = flush) {
    const sent = await t.session.send(text);
    t.transport.push({ type: 'command_lifecycle', command_uuid: sent.messageUuid, state: 'started', uuid, session_id: 's' });
    await tick();
    return { ...sent, id: t.session.status().turn!.id };
  }
  const end = (t: ReturnType<typeof setup>, messageUuid: string | null) =>
    t.transport.push({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' }, user_message_uuids: [messageUuid] });

  it('saves no owed interrupt, so no adopter sends it unbound', async () => {
    const store = new MemorySessionStateStore();
    const marks: boolean[] = [];
    store.saveOwedInterrupt = async (_id, owed) => void marks.push(owed);
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => null }) });
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: a.id } });
    for (let i = 0; i < 50 && t.transport.requestsOf('interrupt').length === 0; i += 1) await flush();
    expect(t.transport.requestsOf('interrupt')).toHaveLength(1);
    expect(marks).toEqual([]); // written and unanswered: a crash now leaves no mark for an adopter to send unbound
    t.transport.answer('interrupt', { still_queued: [] });
    await stopping;
    await flush();
    expect(marks).toEqual([]);
    t.transport.exit(0);
    await t.session.exited;
  });

  it('leaves an earlier unbound Stop’s owed mark, and the late answer that clears it, to that Stop', async () => {
    vi.useFakeTimers();
    try {
      const store = new MemorySessionStateStore();
      const marks: boolean[] = [];
      store.saveOwedInterrupt = async (_id, owed) => void marks.push(owed);
      const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => null }) });
      const tick = () => vi.advanceTimersByTimeAsync(0);
      const starting = t.session.start();
      await tick();
      await starting;
      const a = await turn(t, 'turn A', 'lc-a', tick);
      const unbound = t.session.interrupt({ cancelEngineQueued: false }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.interrupt);
      expect(await unbound).toMatchObject({ name: 'ControlTimeout' });
      expect(marks).toEqual([true]);
      const bound = t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } });
      await tick();
      expect(t.transport.requestsOf('interrupt')).toHaveLength(2);
      t.transport.answer('interrupt', { still_queued: [] }); // the bound Stop's answer
      await bound;
      await tick();
      expect(marks).toEqual([true]); // still the unbound Stop's
      const first = t.transport.requestsOf('interrupt')[0]!;
      t.transport.push({ type: 'control_response', response: { subtype: 'success', request_id: first.request_id, response: { still_queued: [] } } });
      await tick();
      expect(marks).toEqual([true, false]);
      t.transport.exit(0);
      await t.session.exited;
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses, writing nothing, while a write is in flight and the engine’s output waits unread behind it', async () => {
    let release: (() => void) | null = null;
    let holding = false;
    const t = setup({
      transport: { holdWrite: (frame) => (holding && frame.type === 'user' ? new Promise<void>((done) => (release = done)) : null) },
      responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }),
    });
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    holding = true;
    const steering = t.session.steer('also this', { priority: 'next' });
    await flush();
    expect(release).not.toBeNull(); // the steer's write is in flight
    // the engine ends A and starts B; read while the steer's write is unsettled, both wait behind it
    end(t, a.messageUuid);
    t.transport.push({ type: 'command_lifecycle', command_uuid: 'm-b', state: 'started', uuid: 'lc-b', session_id: 's' });
    await flush();
    expect(t.session.status().turn?.id).toBe(a.id); // what the session has processed still shows A
    const stopping = t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } }).then(() => 'stopped', (error: unknown) => error);
    for (let i = 0; i < 10; i += 1) await flush();
    expect(t.transport.requestsOf('interrupt')).toEqual([]); // not written behind the steer, to land on B
    release!();
    await steering;
    expect(await stopping).toMatchObject(STALE);
    await flush();
    expect(t.session.status().turn?.id).not.toBe(a.id);
    t.transport.exit(0);
    await t.session.exited;
  });

  // One read of the pipe can carry the withdrawal's answer, more output, then A's end and B's start: the Stop goes on from
  // the answer while the rest is still being processed, so what the session shows is not yet what the engine said
  it('refuses, writing nothing, while output received with the withdrawal’s answer is still being processed, for any length of it', async () => {
    for (const between of [0, 1, 2, 5, 10, 20, 40]) {
      const t = setup({ responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }), cancel_async_message: () => null }) });
      await t.session.start();
      const a = await turn(t, 'turn A', 'lc-a');
      const steer = await t.session.steer('also this', { priority: 'next' });
      const stopping = t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: a.id } }).then(() => 'stopped', (error: unknown) => error);
      for (let i = 0; i < 50 && t.transport.requestsOf('cancel_async_message').length === 0; i += 1) await flush();
      t.transport.answer('cancel_async_message', { cancelled: false }); // taken: B is the steer's
      for (let i = 0; i < between; i += 1) t.transport.push({ type: 'tool_progress', tool_use_id: 'toolu_x', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: i, uuid: `tp-${i}`, session_id: 's' });
      end(t, a.messageUuid);
      t.transport.push({ type: 'command_lifecycle', command_uuid: steer.messageUuid, state: 'started', uuid: 'lc-b', session_id: 's' });
      expect(await stopping, `${between} between`).toMatchObject(STALE);
      expect(t.transport.requestsOf('interrupt')).toEqual([]);
      await flush();
      expect(t.session.status().turn?.id).not.toBe(a.id);
      t.transport.exit(0);
      await t.session.exited;
    }
  });

  it('refuses, writing nothing, while the session host’s transport could not hand the write on now (a reconnect, its replay)', async () => {
    const t = setup({ transport: { holder: HOLDER }, responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    let writable = false;
    (t.transport as { writable?: () => boolean }).writable = () => writable;
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } })).rejects.toMatchObject(STALE);
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    expect(t.session.queue.state).toMatchObject({ paused: false, pauseReason: null });
    // a pause the person made before it stays theirs
    await t.session.queue.setPaused(true);
    const manual = { paused: t.session.queue.state.paused, pauseReason: t.session.queue.state.pauseReason };
    await expect(t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: t.plan.launchId, turnId: a.id } })).rejects.toMatchObject(STALE);
    expect(t.session.queue.state).toMatchObject(manual);
    expect(manual.paused).toBe(true);
    await t.session.queue.setPaused(false);
    writable = true;
    await t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } });
    expect(t.transport.requestsOf('interrupt')).toHaveLength(1);
    t.transport.exit(0);
    await t.session.exited;
  });

  it('trusts no turn across a gap in the engine’s output until a fresh turn starts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'maws-rw6-gap-'));
    const t = setup({ transport: { holder: HOLDER }, session: { journal: new JournalWriter(dir, 'L1', { maxBytes: JOURNAL_MAX_BYTES }) }, responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    await t.session.start();
    const a = await turn(t, 'turn A', 'lc-a');
    t.transport.pushProblem({ kind: 'host_gap', message: 'records lost', length: 0, typeGuess: null, gap: { holderId: 'L-host', fence: 2, frontier: 5, firstSeq: 9, lostFrom: 6 } });
    await flush();
    expect(t.session.status().turn?.id).toBe(a.id); // the status still names A, which may have ended in the gap
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: a.id } })).rejects.toMatchObject(STALE);
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    end(t, a.messageUuid);
    await flush();
    await expect(t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: null } })).rejects.toMatchObject(STALE);
    const b = await turn(t, 'turn B', 'lc-b');
    await t.session.interrupt({ cancelEngineQueued: false, presented: { launchId: t.plan.launchId, turnId: b.id } });
    expect(t.transport.requestsOf('interrupt')).toHaveLength(1);
    t.transport.exit(0);
    await t.session.exited;
  });
});

// P5 O16 M2 (D12): under a session host an interrupt is owed from before its write until its answer, so an adopter after
// a crash in between sends it first; a request left unanswered keeps the mark, and a direct process never marks it
describe('P5 O16: the owed interrupt', () => {
  const HOLDER = { pid: 77, holderId: 'L-host', fence: 1 };
  it('is marked before the interrupt is written and cleared at its answer, under a session host only', async () => {
    const store = new MemorySessionStateStore();
    const marks: boolean[] = [];
    const save = store.saveOwedInterrupt.bind(store);
    store.saveOwedInterrupt = async (id, owed) => {
      marks.push(owed);
      await save(id, owed);
    };
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => null }) });
    await t.session.start();
    expect(t.session.status().holder).toEqual({ pid: 77, holderId: 'L-host', adopted: false });
    const pending = t.session.interrupt({ cancelEngineQueued: false });
    for (let i = 0; i < 50 && t.transport.requestsOf('interrupt').length === 0; i += 1) await flush();
    expect(marks).toEqual([true]);
    expect(await store.loadOwedInterrupt(t.session.status().appSessionId)).toBe(true);
    t.transport.answer('interrupt', { still_queued: [] });
    await pending;
    await flush();
    expect(marks).toEqual([true, false]);
    t.transport.exit(0);
    await t.session.exited;

    const direct = new MemorySessionStateStore();
    const directMarks: boolean[] = [];
    direct.saveOwedInterrupt = async (_id, owed) => void directMarks.push(owed);
    const d = setup({ session: { store: direct }, responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await d.session.start();
    expect(d.session.status().holder).toBeNull();
    await d.session.interrupt({ cancelEngineQueued: false });
    expect(directMarks).toEqual([]);
    d.transport.exit(0);
    await d.session.exited;
  });

  // Interfaces §C (D23, D39): a hosted record's map line goes before its row and the ack after it; a row that failed is
  // retracted and never acked; a gap is a lost range the frontier passes, with its notice
  describe('the host map', () => {
    const dirs: string[] = [];
    afterEach(() => {
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });
    function hosted() {
      const dir = mkdtempSync(join(tmpdir(), 'maws-hosted-'));
      dirs.push(dir);
      const writer = new JournalWriter(dir, 'L1', { maxBytes: JOURNAL_MAX_BYTES });
      let failNext: ((direction: string) => boolean) | null = null;
      const journal: SessionJournal = {
        get path() {
          return writer.path;
        },
        get currentPath() {
          return writer.currentPath;
        },
        get lastSeq() {
          return writer.lastSeq;
        },
        row(direction, frame) {
          if (failNext?.(direction)) {
            failNext = null;
            throw new Error('ENOSPC: no space left on device');
          }
          return writer.row(direction, frame);
        },
        close: () => writer.close(),
      };
      const t = setup({ transport: { holder: HOLDER }, session: { journal } });
      const map = () => readFileSync(mapFileOf(writer.currentPath), 'utf8').trim().split('\n');
      const rows = () => readFileSync(writer.currentPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { seq: number; direction: string; frame: Record<string, unknown> });
      return { ...t, map, rows, failOn: (check: (direction: string) => boolean) => (failNext = check) };
    }

    it('names each hosted row by its journal seq before it is acked, stderr and problems among them', async () => {
      const t = hosted();
      await t.session.start();
      t.transport.push({ type: 'system', subtype: 'status', status: null, uuid: 'u-1', session_id: 's' }, 3);
      t.transport.pushStderr('a warning', 4);
      t.transport.pushProblem({ kind: 'parse_error', message: 'not JSON', length: 7, typeGuess: null }, 5);
      await flush();
      const rows = t.rows();
      const seqOf = (match: (r: { direction: string; frame: Record<string, unknown> }) => boolean) => rows.find(match)!.seq;
      expect(t.map()).toEqual([
        `3 ${seqOf((r) => r.direction === 'in' && r.frame.uuid === 'u-1')}`,
        `4 ${seqOf((r) => r.direction === 'stderr')}`,
        `5 ${seqOf((r) => r.frame.event === 'parse_error')}`,
      ]);
      expect(t.transport.journaledSeqs).toEqual([3, 4, 5]);
      t.transport.exit(0);
      await t.session.exited;
    });

    it('retracts the line of a row whose append failed, acks nothing for it, and ends the process', async () => {
      const t = hosted();
      await t.session.start();
      t.failOn((direction) => direction === 'in');
      t.transport.push({ type: 'system', subtype: 'status', status: null, uuid: 'u-2', session_id: 's' }, 7);
      await flush();
      expect(t.map()).toEqual([expect.stringMatching(/^7 \d+$/), '7 -']);
      expect(t.transport.journaledSeqs).toEqual([]);
      expect(t.rows().some((r) => r.frame.code === 'journal_failed')).toBe(true);
      expect(t.transport.calls).toContain('kill:SIGTERM');
      t.transport.exit(null, 'SIGTERM');
      await t.session.exited;
    });

    it('journals a gap with its notice, marks the lost range in the map, and passes the frontier over it', async () => {
      const t = hosted();
      await t.session.start();
      t.transport.pushProblem({ kind: 'host_gap', message: 'records lost', length: 0, typeGuess: null, gap: { holderId: 'L-host', fence: 2, frontier: 5, firstSeq: 9, lostFrom: 6 } });
      await flush();
      const metas = t.rows().filter((r) => r.direction === 'meta').map((r) => r.frame);
      expect(metas).toContainEqual({ event: 'host_attach', holderId: 'L-host', fence: 2, frontier: 5, replayed: 'gap', firstSeq: 9 });
      expect(metas).toContainEqual(expect.objectContaining({ event: 'notice', key: 'holder:gap' }));
      expect(t.map()).toEqual(['8 *']);
      expect(t.transport.journaledSeqs).toEqual([6, 7, 8]);
      t.transport.exit(0);
      await t.session.exited;
    });
  });

  // fix wave 1: a timed-out interrupt keeps its mark until that request's own answer arrives, late included; a newer
  // interrupt owns the mark from its start, so an older one's late answer leaves it
  it('clears the mark at a timed-out interrupt\'s late answer, but never a newer interrupt\'s', async () => {
    vi.useFakeTimers();
    const store = new MemorySessionStateStore();
    const marks: boolean[] = [];
    store.saveOwedInterrupt = async (_id, owed) => void marks.push(owed);
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => null }) });
    const starting = t.session.start();
    await vi.advanceTimersByTimeAsync(0);
    await starting;
    const late = (index: number) => {
      const request = t.transport.requestsOf('interrupt')[index]!;
      t.transport.push({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response: { still_queued: [] } } });
    };
    // one interrupt, timed out, answered late: cleared
    const first = t.session.interrupt({ cancelEngineQueued: false }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.interrupt);
    expect(await first).toMatchObject({ name: 'ControlTimeout' });
    expect(marks).toEqual([true]);
    late(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(marks).toEqual([true, false]);
    // a second times out, a third starts; the second's late answer leaves the third's mark
    const second = t.session.interrupt({ cancelEngineQueued: false }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.interrupt);
    await second;
    const third = t.session.interrupt({ cancelEngineQueued: false }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(marks).toEqual([true, false, true, true]);
    late(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(marks).toEqual([true, false, true, true]);
    late(2);
    await vi.advanceTimersByTimeAsync(0);
    await third;
    expect(marks).toEqual([true, false, true, true, false]);
    t.transport.exit(0);
    await t.session.exited;
  });

  // fix wave 2: the mark's settlement outlives RPC's bounded late table; the session matches the answer itself
  it('clears the mark at a timed-out interrupt\'s answer that arrives after the late table forgot it', async () => {
    vi.useFakeTimers();
    const store = new MemorySessionStateStore();
    const marks: boolean[] = [];
    store.saveOwedInterrupt = async (_id, owed) => void marks.push(owed);
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => null }) });
    const starting = t.session.start();
    await vi.advanceTimersByTimeAsync(0);
    await starting;
    const pending = t.session.interrupt({ cancelEngineQueued: false }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS.interrupt);
    expect(await pending).toMatchObject({ name: 'ControlTimeout' });
    await vi.advanceTimersByTimeAsync(LATE_TABLE_MS + 1_000); // RPC's late table has let the request go
    const request = t.transport.requestsOf('interrupt')[0]!;
    t.transport.push({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response: { still_queued: [] } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(marks).toEqual([true, false]);
    t.transport.exit(0);
    await t.session.exited;
  });

  // fix wave 1 (fail closed): no interrupt is written without its mark on disk
  it('writes no interrupt when its mark cannot be saved, and answers the command with the failure', async () => {
    const store = new MemorySessionStateStore();
    store.saveOwedInterrupt = async () => {
      throw new Error('EROFS: read-only file system');
    };
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [] } }) }) });
    await t.session.start();
    await expect(t.session.interrupt({ cancelEngineQueued: false })).rejects.toThrow('EROFS');
    await flush();
    expect(t.transport.requestsOf('interrupt')).toEqual([]);
    expect(t.session.queue.isPaused).toBe(false);
    t.transport.exit(0);
    await t.session.exited;
  });

  it('is cleared when the engine answers the interrupt with an error', async () => {
    const store = new MemorySessionStateStore();
    const marks: boolean[] = [];
    store.saveOwedInterrupt = async (_id, owed) => void marks.push(owed);
    const t = setup({ transport: { holder: HOLDER }, session: { store }, responder: defaultResponder({ interrupt: () => ({ error: 'not now' }) }) });
    await t.session.start();
    await expect(t.session.interrupt({ cancelEngineQueued: false })).rejects.toThrow('not now');
    await flush();
    expect(marks).toEqual([true, false]);
    t.transport.exit(0);
    await t.session.exited;
  });
});

describe('F2 session lifecycle regressions', () => {
  const result = { type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', origin: { kind: 'human' } };
  async function staged(responder: Responder = {}, opts: { session?: Partial<EngineSessionOptions>; transport?: TransportOpts } = {}) {
    const t = setup({ ...opts, responder: defaultResponder({ ...responder, interrupt: () => ({ response: { still_queued: [], cancelled: [] } }) }) });
    await t.session.start();
    await t.session.send('plan it');
    t.transport.push({ type: 'control_request', request_id: 'p-f2', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: 'Build it' }, tool_use_id: 'toolu_f2' } });
    await flush();
    await t.session.answer('p-f2' as RequestId, { kind: 'plan', outcome: 'clear_and_implement', feedback: null });
    return t;
  }
  const prompts = (t: ScriptedTransport) => t.writes.filter((w) => w.type === 'user').map((w) => oneId(w.message.content));

  it('ticket 790: a Stop with nothing waiting leaves the queue unpaused, with the hold and without it', async () => {
    const t = setup({ responder: defaultResponder({ interrupt: () => ({ response: { still_queued: [], cancelled: [] } }) }) });
    await t.session.start();
    await t.session.interrupt({ cancelEngineQueued: false, holdEngineQueued: true });
    expect(t.session.queue.state).toMatchObject({ paused: false, pauseReason: null });
    await t.session.interrupt({ cancelEngineQueued: false });
    expect(t.session.queue.isPaused).toBe(false);
    t.transport.exit(0);
    await t.session.exited;
  });

  it('Stop holds a staged clear continuation through the interrupted result until Resume', async () => {
    const { session, transport } = await staged();
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    transport.push({ ...result, subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' });
    await flush();
    expect(session.queue.isPaused).toBe(true);
    expect(prompts(transport)).toEqual(['plan it']);
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    transport.push({ ...result, user_message_uuids: ['uuid' in clear ? clear.uuid : ''] });
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear', implementing('Build it')]);
    transport.exit(0);
    await session.exited;
  });

  it('Stop during mode restoration blocks /clear even when the delayed control succeeds', async () => {
    const { session, transport } = await staged({ set_permission_mode: () => null });
    transport.push(result);
    await flush();
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    transport.answer('set_permission_mode', { mode: 'auto' });
    await flush();
    expect(prompts(transport)).toEqual(['plan it']);
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    transport.exit(0);
    await session.exited;
  });

  it.each(['before', 'after'])('a pre-Stop save settling %s delayed mode restoration cannot resume the sequence', async (restoreOrder) => {
    const store = new MemorySessionStateStore();
    const { session, transport } = await staged({ set_permission_mode: () => null }, { session: { store } });
    transport.push(result);
    await flush();
    let finishSave!: () => void;
    const saveHeld = new Promise<void>((resolve) => { finishSave = resolve; });
    const save = store.saveQueue.bind(store);
    vi.spyOn(store, 'saveQueue').mockImplementationOnce(async (id, queue) => {
      await save(id, queue);
      await saveHeld;
    });
    const sending = session.send('ordinary prompt'); // captures an unpaused queue while mode restore is pending
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    if (restoreOrder === 'after') {
      transport.answer('set_permission_mode', { mode: 'auto' });
      await flush();
    }
    finishSave();
    await sending;
    if (restoreOrder === 'before') {
      transport.answer('set_permission_mode', { mode: 'auto' });
      await flush();
    }
    expect(session.queue.isPaused).toBe(true);
    expect(prompts(transport)).toEqual(['plan it']);
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    transport.exit(0);
    await session.exited;
  });

  it('Resume keeps ordinary prompts queued until the delayed implementation write and its turn finish', async () => {
    let finishWrite!: () => void;
    const held = new Promise<void>((resolve) => { finishWrite = resolve; });
    const { session, transport, journal } = await staged({}, { transport: {
      holdWrite: (frame) => frame.type === 'user' && oneId(frame.message.content) === implementing('Build it') ? held : null,
    } });
    await session.send('ordinary prompt');
    const planPrompt = transport.writes.find((w) => w.type === 'user')!;
    transport.push({ ...result, user_message_uuids: ['uuid' in planPrompt ? planPrompt.uuid : ''] });
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    transport.push({ ...result, user_message_uuids: ['uuid' in clear ? clear.uuid : ''] });
    await flush();
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    expect(session.queue.state.entries).toMatchObject([{ content: 'ordinary prompt', state: 'queued' }]);
    finishWrite();
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear', implementing('Build it')]);
    const implementation = journal.rows.find((r) => r.direction === 'out' && oneId((r.frame as { message?: { content?: string } }).message?.content) === implementing('Build it'))!;
    transport.push({ ...result, user_message_uuids: [(implementation.frame as { uuid: string }).uuid] });
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear', implementing('Build it'), 'ordinary prompt']);
    transport.exit(0);
    await session.exited;
  });

  it('a failed delayed implementation write releases its hold so the queue can be resumed', async () => {
    let failWrite!: (error: Error) => void;
    const held = new Promise<void>((_resolve, reject) => { failWrite = reject; });
    const { session, transport } = await staged({}, { transport: {
      holdWrite: (frame) => frame.type === 'user' && oneId(frame.message.content) === implementing('Build it') ? held : null,
    } });
    await session.send('ordinary prompt');
    const planPrompt = transport.writes.find((w) => w.type === 'user')!;
    transport.push({ ...result, user_message_uuids: ['uuid' in planPrompt ? planPrompt.uuid : ''] });
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    transport.push({ ...result, user_message_uuids: ['uuid' in clear ? clear.uuid : ''] });
    await flush();
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    failWrite(new Error('EPIPE'));
    await flush();
    await session.queue.setPaused(false);
    expect(prompts(transport)).toEqual(['plan it', '/clear', 'ordinary prompt']);
    transport.exit(0);
    await session.exited;
  });

  it.each(['idle', 'paused', 'unsolicited turn'] as const)('a result held behind the implementation write rechecks queue release when %s', async (gate) => {
    let finishWrite!: () => void;
    const held = new Promise<void>((resolve) => { finishWrite = resolve; });
    const { session, transport } = await staged();
    const write = transport.write.bind(transport);
    transport.write = async (frame) => {
      await write(frame); // the engine received the prompt before the pipe's completion callback
      if (frame.type === 'user' && oneId(frame.message.content) === implementing('Build it')) await held;
    };
    const planPrompt = transport.writes.find((w) => w.type === 'user')!;
    transport.push({ ...result, user_message_uuids: ['uuid' in planPrompt ? planPrompt.uuid : ''] });
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    await session.interrupt({ cancelEngineQueued: true });
    await session.send('ordinary prompt');
    transport.push({ type: 'command_lifecycle', command_uuid: 'uuid' in clear ? clear.uuid : '', state: 'completed', uuid: 'clear-done', session_id: 's' });
    await flush();
    await session.queue.setPaused(false);
    const implementation = transport.writes.find((w) => w.type === 'user' && oneId(w.message.content) === implementing('Build it'))!;
    const uuid = 'uuid' in implementation ? implementation.uuid : '';
    transport.push({ type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: 'impl-started', session_id: 's' });
    transport.push({ ...result, user_message_uuids: [uuid] });
    if (gate === 'paused') await session.queue.pause('user');
    // pass2/workflow seq 97 opens the unsolicited turn, seq 108 ends it (also covered by queue conformance).
    if (gate === 'unsolicited turn') transport.push(loadJournal('pass2', 'workflow').find((r) => r.seq === 97)!.frame);
    await flush();
    finishWrite();
    await flush();
    const throughImplementation = ['plan it', '/clear', implementing('Build it')];
    if (gate !== 'idle') {
      expect(prompts(transport)).toEqual(throughImplementation);
      if (gate === 'paused') await session.queue.setPaused(false);
      else {
        expect(session.status().turn).not.toBeNull();
        transport.push(loadJournal('pass2', 'workflow').find((r) => r.seq === 108)!.frame);
      }
      await flush();
    }
    expect(prompts(transport)).toEqual([...throughImplementation, 'ordinary prompt']);
    transport.exit(0);
    await session.exited;
  });

  it('a stale paused save cannot start implementation before a failed Resume commits', async () => {
    const store = new MemorySessionStateStore();
    const { session, transport } = await staged({}, { session: { store } });
    const planPrompt = transport.writes.find((w) => w.type === 'user')!;
    transport.push({ ...result, user_message_uuids: ['uuid' in planPrompt ? planPrompt.uuid : ''] });
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    await session.interrupt({ cancelEngineQueued: true });
    const entry = await session.send('ordinary prompt');
    transport.push({ type: 'command_lifecycle', command_uuid: 'uuid' in clear ? clear.uuid : '', state: 'completed', uuid: 'clear-done', session_id: 's' });
    await flush();
    let finishOldSave!: () => void;
    const oldSave = new Promise<void>((resolve) => { finishOldSave = resolve; });
    let failResume!: () => void;
    const resumeSave = new Promise<void>((resolve) => { failResume = resolve; });
    const save = store.saveQueue.bind(store);
    vi.spyOn(store, 'saveQueue')
      .mockImplementationOnce(async (id, queue) => { await oldSave; await save(id, queue); })
      .mockImplementationOnce(async () => { await resumeSave; throw new Error('EIO'); });
    const editing = session.queue.edit(entry.queueId, 'revised ordinary prompt');
    const resuming = session.queue.setPaused(false).catch((error: unknown) => error);
    finishOldSave();
    await editing;
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    failResume();
    expect(await resuming).toMatchObject({ message: 'EIO' });
    expect(session.queue.isPaused).toBe(true);
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    await session.queue.setPaused(false);
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear', implementing('Build it')]);
    transport.exit(0);
    await session.exited;
  });

  it('an older Resume commit cannot reopen the continuation after a newer Stop and pending Resume', async () => {
    const store = new MemorySessionStateStore();
    const { session, transport } = await staged({}, { session: { store } });
    await session.interrupt({ cancelEngineQueued: true });
    transport.push(result);
    await flush(); // mode restored, /clear still held
    let finishFirst!: () => void;
    const firstSave = new Promise<void>((resolve) => { finishFirst = resolve; });
    let finishSecond!: () => void;
    const secondSave = new Promise<void>((resolve) => { finishSecond = resolve; });
    const save = store.saveQueue.bind(store);
    vi.spyOn(store, 'saveQueue').mockImplementationOnce(async (id, queue) => {
      await save(id, queue);
      await firstSave;
    });
    const firstResume = session.queue.setPaused(false);
    await session.interrupt({ cancelEngineQueued: true });
    vi.spyOn(store, 'saveQueue').mockImplementationOnce(async (id, queue) => {
      await secondSave;
      await save(id, queue);
    });
    const secondResume = session.queue.setPaused(false);
    finishFirst();
    await firstResume;
    await flush();
    expect(prompts(transport)).toEqual(['plan it']);
    finishSecond();
    await secondResume;
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    transport.exit(0);
    await session.exited;
  });

  it('Stop after /clear holds a successful completion until Resume', async () => {
    const { session, transport } = await staged();
    transport.push(result);
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    await session.interrupt({ cancelEngineQueued: true, holdEngineQueued: true });
    transport.push({ type: 'command_lifecycle', command_uuid: 'uuid' in clear ? clear.uuid : '', state: 'completed', uuid: 'clear-done', session_id: 's' });
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    await session.queue.setPaused(false);
    expect(prompts(transport)).toEqual(['plan it', '/clear', implementing('Build it')]);
    transport.exit(0);
    await session.exited;
  });

  it.each(['cancelled', 'discarded', 'refused'])('a %s clear never starts implementation and surfaces the reason', async (state) => {
    const { session, transport, events } = await staged();
    transport.push(result);
    await flush();
    const clear = transport.writes.find((w) => w.type === 'user' && w.message.content === '/clear')!;
    transport.push({ type: 'command_lifecycle', command_uuid: 'uuid' in clear ? clear.uuid : '', state, uuid: `clear-${state}`, session_id: 's' });
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    expect(events.filter((e) => e.kind === 'notice.posted').some((e) => JSON.stringify(e).includes(state))).toBe(true);
    expect(session.status().pendingPlan).toBe('Build it');
    transport.push(result); // a later result cannot revive the failed sequence
    await flush();
    expect(prompts(transport)).toEqual(['plan it', '/clear']);
    transport.exit(0);
    await session.exited;
  });

  it('ENOSPC at process exit still closes the journal, releases lifecycle and settles exited', async () => {
    const { session, transport, journal, logs } = setup();
    await session.start();
    vi.spyOn(journal, 'row').mockImplementation(() => { throw new Error('ENOSPC'); });
    transport.exit(1);
    await flush();
    expect(session.lifecycle).toBe('exited');
    expect(journal.closed).toBe(true);
    await expect(session.exited).resolves.toMatchObject({ code: 1, reason: 'crash' });
    expect(logs.some((s) => s.includes('ENOSPC'))).toBe(true);
  });

  it('an unanswered title control request blocks budget release despite an unchanged event cursor', async () => {
    const { session, transport } = setup({ responder: defaultResponder({ get_context_usage: () => ({ error: 'not available' }) }) });
    await session.start();
    await flush();
    session.recordMemory({ sampledAt: new Date().toISOString(), treeRssKiB: 1000, rssKiB: 1000 });
    const before = session.status();
    const request = session.control!.request('generate_session_title', { description: 'name this', persist: true }, { timeoutMs: 60_000 });
    const settled = request.catch(() => {});
    await flush();
    const status = session.status();
    expect(status.lastEventSeq).toBe(before.lastEventSeq);
    expect(status.pendingRequests).toBeGreaterThan(0);
    expect(status.keepAlive).toContain('pending_request');
    expect(evaluate({ rows: [status], policy: { enabled: true, limitKiB: 1, statefulMcpServers: [] }, quiet: new Set([status.appSessionId]), releasing: null, previousOverWithoutCandidate: false }).release).toBeNull();
    transport.exit(0);
    await session.exited;
    await settled;
    expect(session.status().pendingRequests).toBe(0);
  });
});

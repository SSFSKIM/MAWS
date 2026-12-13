import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId, ToolUseId } from '@shared/graph/ids';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import type { JournalRow } from '@shared/wire/journal';
import { loadEngineJournal, loadJournal } from '../../test/support/fixtures';
import { askSteerText } from '@shared/maws/ask';
import { Normalizer, type NormalizerWarning } from './normalizer';
import { spillPathOf } from './normalizer-support';
import { JOIN_ONE } from '../../test/support/plugin-join-frames'; // board ticket 1120

const APP = 'app-1' as AppSessionId;
const SESSION = 'sess-1' as SessionId;
const AT = '2026-09-28T10:00:00.000Z';

function make(opts: { sessionId?: SessionId | null; warn?: (w: NormalizerWarning) => void } = {}) {
  return new Normalizer({ appSessionId: APP, launchId: 'LAUNCH01', sessionId: opts.sessionId === undefined ? SESSION : opts.sessionId, warn: opts.warn });
}

// Feeds rows with consecutive seqs and validates every event against X1.
function feed(n: Normalizer, rows: { direction: JournalRow['direction']; frame: unknown; at?: string }[], startSeq = 1): SessionEvent[] {
  const out: SessionEvent[] = [];
  rows.forEach((r, i) => {
    const events = n.push({ seq: startSeq + i, direction: r.direction, at: r.at ?? AT, frame: r.frame });
    for (const e of events) SessionEventSchema.parse(e);
    out.push(...events);
  });
  return out;
}

const inRow = (frame: unknown, at?: string) => ({ direction: 'in' as const, frame, at });
const outRow = (frame: unknown) => ({ direction: 'out' as const, frame });
const metaRow = (frame: unknown) => ({ direction: 'meta' as const, frame });
const kinds = (events: SessionEvent[]) => events.map((e) => e.kind);
const only = <K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) => events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);

const initFrame = {
  type: 'system', subtype: 'init', cwd: '/w', session_id: 'sess-1', tools: ['Bash'], mcp_servers: [], model: 'claude-sonnet-5', permissionMode: 'auto',
  slash_commands: ['clear'], claude_code_version: '2.1.283', output_style: 'default', uuid: 'i-1',
};
const result = (extra: Record<string, unknown> = {}) => ({
  type: 'result', subtype: 'success', session_id: 'sess-1', is_error: false, duration_ms: 10, duration_api_ms: 8, num_turns: 1, total_cost_usd: 0.01,
  usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4, output_tokens_details: { thinking_tokens: 5 } },
  modelUsage: { m: {} }, permission_denials: [], result: 'OK', terminal_reason: 'completed', origin: { kind: 'human' }, user_message_uuids: ['u-1'], result_index: 0, uuid: 'r-1', ...extra,
});
const startedIn = (uuid: string) => ({ direction: 'in' as const, frame: { type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: `s-${uuid}`, session_id: 'sess-1' } });
const userOut = (uuid: string, extra: Record<string, unknown> = {}) => ({ type: 'user', uuid, message: { role: 'user', content: 'hi' }, parent_tool_use_id: null, origin: { kind: 'human' }, ...extra });

describe('normaliser: ids, turns and the human prompt bubble', () => {
  it('derives ids from the journal row, at from the frame timestamp when present, and sessionId from the frames', () => {
    const n = make({ sessionId: null });
    const events = feed(n, [outRow(userOut('u-1')), startedIn('u-1'), inRow({ ...initFrame }, '2026-09-28T11:00:00.000Z'), inRow({ type: 'user', uuid: 'e-1', session_id: 'sess-1', timestamp: '2026-09-28T12:00:00.000Z', message: { role: 'user', content: '[Request interrupted by user]' } })]);
    expect(events.map((e) => e.id)).toEqual(['app-1:LAUNCH01:1:0', 'app-1:LAUNCH01:2:0', 'app-1:LAUNCH01:2:1', 'app-1:LAUNCH01:3:0', 'app-1:LAUNCH01:4:0']);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 2, 3, 4]);
    expect(events[0]!.at).toBe(AT);
    expect(events[4]!.at).toBe('2026-09-28T12:00:00.000Z');
    expect(events[3]!.sessionId).toBe('sess-1');
    expect(n.state.sessionId).toBe('sess-1');
  });

  it("shows the prompt at the write, opens its human turn at the engine's started lifecycle, adds nothing at system/init, and closes at result", () => {
    const n = make();
    const events = feed(n, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), inRow(result())]);
    expect(kinds(events)).toEqual(['user.message', 'command.lifecycle', 'turn.started', 'session.init', 'turn.ended', 'usage.sample']);
    expect(events[0]).toMatchObject({ kind: 'user.message', seq: 1, messageUuid: 'u-1', origin: 'human', isReplay: false, isSynthetic: false, bash: null, content: 'hi' });
    expect(events[2]).toMatchObject({ kind: 'turn.started', seq: 2, userMessageUuid: 'u-1', origin: 'human' });
    expect(events[4]).toMatchObject({ kind: 'turn.ended', isEchoReceipt: false, origin: 'human', terminalReason: 'completed', resultText: 'OK', userMessageUuids: ['u-1'], usage: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, thinkingTokens: 5 } });
    expect(events[5]).toMatchObject({ kind: 'usage.sample', source: 'result', costUsd: 0.01, modelUsage: { m: {} } });
    expect(n.state.currentTurn).toBeNull();
    expect(n.state.unstartedPrompts.size).toBe(0);
  });

  it('a written prompt waits unstarted (no turn) until its started lifecycle; startedAt equals acceptedAt', () => {
    const n = make();
    feed(n, [outRow(userOut('u-1'))]);
    expect(n.state.currentTurn).toBeNull();
    expect([...n.state.unstartedPrompts]).toEqual(['u-1']);
    feed(n, [inRow({ type: 'command_lifecycle', command_uuid: 'u-1', state: 'queued', uuid: 'q', session_id: 'sess-1' })], 2);
    expect(n.state.currentTurn).toBeNull();
    feed(n, [startedIn('u-1')], 3);
    expect(n.state.currentTurn).toMatchObject({ origin: 'human', userMessageUuids: ['u-1'], startedAt: AT, acceptedAt: AT });
    expect(n.state.unstartedPrompts.size).toBe(0);
  });

  it("a now steer that preempts the running turn opens its own turn at its own started (live 3.7 shape); the engine's replay of a prompt is suppressed once", () => {
    const n = make();
    const events = feed(n, [
      outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), outRow(userOut('u-2', { priority: 'now' })),
      inRow({ type: 'user', uuid: 'u-1', session_id: 'sess-1', isReplay: true, origin: { kind: 'human' }, message: { role: 'user', content: 'hi' } }),
      inRow({ type: 'user', uuid: 'u-1', session_id: 'sess-1', isReplay: true, origin: { kind: 'human' }, message: { role: 'user', content: 'hi' } }),
      inRow(result({ terminal_reason: 'aborted_streaming', result: '', user_message_uuids: ['u-1'] })), // the preempted turn
      inRow({ type: 'command_lifecycle', command_uuid: 'u-1', state: 'cancelled', uuid: 'l-c', session_id: 'sess-1' }),
      startedIn('u-2'), inRow(initFrame), inRow(result({ result: 'STEERED', user_message_uuids: ['u-2'] })),
    ]);
    const turns = events.filter((e) => e.kind === 'turn.started' || e.kind === 'turn.ended').map((e) => (e.kind === 'turn.started' ? `start ${e.seq} ${e.userMessageUuid}` : `end ${e.seq} ${(e as { userMessageUuids: string[] }).userMessageUuids.join(',')}`));
    expect(turns).toEqual(['start 2 u-1', 'end 7 u-1', 'start 9 u-2', 'end 11 u-2']);
    expect(only(events, 'user.message').map((e) => [e.seq, e.messageUuid, e.isReplay])).toEqual([[1, 'u-1', false], [4, 'u-2', false], [6, 'u-1', true]]); // the second replay is not ours to suppress
  });

  it('a prompt cancelled, discarded or refused before it started has no turn to close: only its command.lifecycle marks it', () => {
    for (const state of ['cancelled', 'discarded', 'refused'] as const) {
      const n = make();
      const events = feed(n, [outRow(userOut('u-1')), inRow({ type: 'command_lifecycle', command_uuid: 'u-1', state, uuid: 'l-1', session_id: 'sess-1' })]);
      expect(kinds(events)).toEqual(['user.message', 'command.lifecycle']);
      expect(n.state.currentTurn).toBeNull();
      expect(n.state.unstartedPrompts.size).toBe(0);
    }
  });

  it('a steer cancelled inside a running turn (pass1/queue-and-interrupt 146/191) and a cancel after the result close nothing; two prompts drained together share one turn', () => {
    const lifecycleIn = (uuid: string, state = 'cancelled') => inRow({ type: 'command_lifecycle', command_uuid: uuid, state, uuid: `l-${uuid}`, session_id: 'sess-1' });
    const steer = make();
    expect(kinds(feed(steer, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), outRow(userOut('u-2')), lifecycleIn('u-2')]))).toEqual(['user.message', 'command.lifecycle', 'turn.started', 'session.init', 'user.message', 'command.lifecycle']);
    expect(steer.state.currentTurn?.userMessageUuids).toEqual(['u-1']);
    const accepted = make(); // a started prompt's own result closes it (pass2/per-task-stop-on 66 → 67)
    expect(kinds(feed(accepted, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), lifecycleIn('u-1')])).slice(-1)).toEqual(['command.lifecycle']);
    expect(accepted.state.currentTurn).not.toBeNull();
    const after = make(); // pass1/queue-and-interrupt seq 200, pass2/auto-unrouted 14: after the result, a no-op
    expect(kinds(feed(after, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), inRow(result()), lifecycleIn('u-1')])).slice(-1)).toEqual(['command.lifecycle']);
    const drained = make();
    feed(drained, [outRow(userOut('u-1')), outRow(userOut('u-2')), startedIn('u-1'), startedIn('u-2')]);
    expect(drained.state.currentTurn?.userMessageUuids).toEqual(['u-1', 'u-2']);
  });

  it.each(['local_agent', 'local_bash'])('a live %s task notification preserves the running human turn', (taskType) => {
    const n = make();
    feed(n, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame)]);
    const events = feed(n, [
      inRow({ type: 'system', subtype: 'task_started', task_id: 'task-1', tool_use_id: 'toolu_1', task_type: taskType, description: 'Sample task', is_backgrounded: true }),
      inRow({ type: 'system', subtype: 'task_notification', task_id: 'task-1', tool_use_id: 'toolu_1', status: 'completed', summary: 'Done', output_file: '/tmp/task.output' }),
    ], 4);
    expect(kinds(events)).toEqual(taskType === 'local_agent' ? ['subagent.started', 'subagent.finished'] : ['task.started', 'task.notification']);
    expect(events[1]).toMatchObject({ taskId: 'task-1', status: 'completed', summary: 'Done', outputFile: '/tmp/task.output' });
    expect(n.state.currentTurn).toMatchObject({ origin: 'human', userMessageUuids: ['u-1'] });
    const ended = feed(n, [inRow(result())], 6);
    expect(only(ended, 'turn.ended')[0]).toMatchObject({ userMessageUuids: ['u-1'], origin: 'human' });
    expect(n.state.currentTurn).toBeNull();
  });

  it('system/init with no open turn opens an engine-initiated one, closed by a task-notification result', () => {
    const n = make();
    const events = feed(n, [inRow(initFrame), inRow(result({ origin: { kind: 'task-notification' }, user_message_uuids: [] }))]);
    expect(events[0]).toMatchObject({ kind: 'session.init', cwd: '/w', model: 'claude-sonnet-5', permissionMode: 'auto', engineVersion: '2.1.283', outputStyle: 'default', agents: [], skills: [], plugins: [], capabilities: [] });
    expect(events[1]).toMatchObject({ kind: 'turn.started', userMessageUuid: null, origin: 'engine' });
    expect(events[2]).toMatchObject({ kind: 'turn.ended', origin: 'task-notification' });
  });

  it('the ! echo opens no turn, its system/init opens nothing, and its empty result is the receipt', () => {
    const n = make();
    const echo = { type: 'user', uuid: 'e-1', shouldQuery: false, parent_tool_use_id: null, origin: { kind: 'human' }, message: { role: 'user', content: '<bash-input>ls</bash-input>\n<bash-stdout>a</bash-stdout>' } };
    const events = feed(n, [outRow(echo), inRow(initFrame), inRow(result({ num_turns: 0, terminal_reason: null, result: undefined, user_message_uuids: ['e-1'] })), outRow(userOut('u-9')), startedIn('u-9')]);
    expect(kinds(events)).toEqual(['user.message', 'session.init', 'turn.ended', 'usage.sample', 'user.message', 'command.lifecycle', 'turn.started']);
    expect(events[0]).toMatchObject({ kind: 'user.message', messageUuid: 'e-1', origin: 'bash_echo', isSynthetic: true, isReplay: false, bash: null });
    expect(events[2]).toMatchObject({ kind: 'turn.ended', isEchoReceipt: true });
    expect(n.state.pendingEcho).toBeNull();
    expect(events[6]).toMatchObject({ kind: 'turn.started', origin: 'human', userMessageUuid: 'u-9' });
  });

  // C7 start: the C7 M6 live run (a `!` sent while a turn ran, then `/compact`): the engine folds the echo into the
  // running turn, whose result names it, and sends no receipt of its own; the next empty result is a local command's.
  it('a ! echo written during a turn joins that turn, so a later empty result closes its own turn and is no receipt', () => {
    const n = make();
    const echo = { type: 'user', uuid: 'e-1', shouldQuery: false, parent_tool_use_id: null, origin: { kind: 'human' }, message: { role: 'user', content: '<bash-input>echo X</bash-input>\n<bash-stdout>X</bash-stdout>' } };
    const events = feed(n, [
      outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), outRow(echo), startedIn('e-1'),
      inRow(result({ num_turns: 6, user_message_uuids: ['u-1', 'e-1'] })), // the turn the echo joined
      outRow(userOut('u-2', { message: { role: 'user', content: '/compact' } })), startedIn('u-2'), inRow(initFrame),
      inRow(result({ num_turns: 0, terminal_reason: null, result: undefined, user_message_uuids: ['u-2'] })), // /compact's own result
    ]);
    expect(n.state.pendingEcho).toBeNull();
    expect(only(events, 'turn.ended').map((e) => [e.userMessageUuids, e.isEchoReceipt])).toEqual([[['u-1', 'e-1'], false], [['u-2'], false]]);
    expect(n.state.currentTurn).toBeNull();
  });

  it("an empty result naming the pending echo and another prompt closes that prompt's turn and is no receipt", () => {
    const n = make();
    const echo = { type: 'user', uuid: 'e-1', shouldQuery: false, parent_tool_use_id: null, origin: { kind: 'human' }, message: { role: 'user', content: '<bash-input>echo X</bash-input>\n<bash-stdout>X</bash-stdout>' } };
    const events = feed(n, [
      outRow(echo),
      outRow(userOut('u-2', { message: { role: 'user', content: '/compact' } })), startedIn('u-2'),
      inRow(result({ num_turns: 0, terminal_reason: null, result: undefined, user_message_uuids: ['e-1', 'u-2'] })),
    ]);
    expect(only(events, 'turn.ended').map((e) => [e.userMessageUuids, e.isEchoReceipt])).toEqual([[['e-1', 'u-2'], false]]);
    expect(n.state.currentTurn).toBeNull(); // /compact's turn closed
    expect(n.state.pendingEcho).toBeNull(); // and the echo it named waits no longer
  });
  // C7 end

  it('bash-tagged replayed user frames fill the bash field with the tags stripped', () => {
    const n = make();
    const events = feed(n, [
      inRow({ type: 'user', uuid: 'b-1', session_id: 'sess-1', isReplay: true, message: { role: 'user', content: '<bash-input>printf X</bash-input>' } }),
      inRow({ type: 'user', uuid: 'b-2', session_id: 'sess-1', isReplay: true, message: { role: 'user', content: '<bash-stdout>X</bash-stdout><bash-stderr>e</bash-stderr><bash-exit-code>3</bash-exit-code>' } }),
    ]);
    expect(events[0]).toMatchObject({ kind: 'user.message', bash: { part: 'input', command: 'printf X' }, content: 'printf X', isReplay: true });
    expect(events[1]).toMatchObject({ kind: 'user.message', bash: { part: 'output', stdout: 'X', stderr: 'e', exitCode: 3 }, content: 'X' });
  });

  it('engine-authored local-command output and interrupt markers carry their own origins and open nothing', () => {
    const n = make();
    const events = feed(n, [
      inRow({ type: 'user', uuid: 'l-1', session_id: 'sess-1', isReplay: true, message: { role: 'user', content: '<local-command-stdout>Set model to `haiku`</local-command-stdout>' } }),
      inRow({ type: 'user', uuid: 'm-1', session_id: 'sess-1', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }),
      inRow({ type: 'user', uuid: 'm-2', session_id: 'sess-1', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }),
    ]);
    expect(kinds(events)).toEqual(['user.message', 'user.message', 'user.message']);
    // UX wave U3 (UC-2, class `command`; the U3a document, Interfaces C and Acceptance 6): the output keeps the engine's
    // own tag, which says stdout or stderr
    expect(events[0]).toMatchObject({ messageUuid: 'l-1', origin: 'local-command', content: '<local-command-stdout>Set model to `haiku`</local-command-stdout>', isReplay: true, bash: null });
    expect(events[1]).toMatchObject({ messageUuid: 'm-1', origin: 'interrupt-marker', content: [{ type: 'text', text: '[Request interrupted by user]' }], bash: null });
    expect(events[2]).toMatchObject({ messageUuid: 'm-2', origin: 'interrupt-marker' });
    expect(n.state.currentTurn).toBeNull();
  });
});

describe('normaliser: tools, blocks and safeguards', () => {
  const start = (index: number, type: string, extra: Record<string, unknown> = {}) => inRow({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type, ...extra } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: `s-${index}` });
  const messageStart = inRow({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1', model: 'm' } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 'ms', user_message_uuid: 'u-1' });
  const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}) => inRow({ type: 'assistant', message: { id, role: 'assistant', model: 'm', content }, parent_tool_use_id: null, session_id: 'sess-1', uuid: `a-${content.length}`, ...extra });

  it('pairs deltas and completes by the stream index per message id; a signature delta yields nothing', () => {
    const n = make();
    const events = feed(n, [
      outRow(userOut('u-1')), startedIn('u-1'), messageStart, start(0, 'thinking'),
      inRow({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 'd0' }),
      inRow({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 'd0s' }),
      assistant('msg_1', [{ type: 'thinking', thinking: 'hm', signature: 'sig' }]),
      start(1, 'tool_use', { id: 'toolu_1', name: 'Bash', input: {} }),
      inRow({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"c":1}' } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 'd1' }),
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { c: 1 } }]),
    ]);
    const deltas = only(events, 'assistant.block.delta');
    expect(deltas).toHaveLength(3);
    // P5 O7 M10's follow-up: the thinking block's start is an empty thinking delta (below)
    expect(deltas[0]).toMatchObject({ apiMessageId: 'msg_1', blockIndex: 0, blockType: 'thinking', thinkingDelta: '' });
    expect(deltas[1]).toMatchObject({ apiMessageId: 'msg_1', blockIndex: 0, blockType: 'thinking', thinkingDelta: 'hm', textDelta: null, inputJsonDelta: null, userMessageUuid: 'u-1', toolUseId: null, toolName: null });
    // P4-A2 (X1 amendment, X35): a tool_use block's deltas carry the id and name its content_block_start announced, so the
    // host can join them to the `tools/call` that follows (its `claudecode/toolUseId`) and read the call as it streams
    expect(deltas[2]).toMatchObject({ apiMessageId: 'msg_1', blockIndex: 1, blockType: 'tool_use', inputJsonDelta: '{"c":1}', toolUseId: 'toolu_1', toolName: 'Bash' });
    const completes = only(events, 'assistant.block.complete');
    expect(completes.map((c) => [c.apiMessageId, c.blockIndex, c.block.type])).toEqual([['msg_1', 0, 'thinking'], ['msg_1', 1, 'tool_use']]);
    expect(completes[0]).toMatchObject({ messageUuid: 'a-1', model: 'm', supersedes: [], aborted: false, userMessageUuids: ['u-1'] });
    expect(only(events, 'tool.use')[0]).toMatchObject({ toolUseId: 'toolu_1', toolName: 'Bash', input: { c: 1 }, apiMessageId: 'msg_1', messageUuid: 'a-1' });
  });

  // P5 O7 M10's follow-up: on claude-opus-5-5 a thinking block's text arrives in one burst just before its end, seconds
  // after its `content_block_start` (p4-tool-summaries-thinking-edits seq 108, then seq 110 to 150 within 9 ms of the
  // whole block), so the block's start is told as an empty thinking delta at its start, the shape a delta already has
  it('a thinking block’s start is an empty thinking delta at its start row; a redacted, text or tool block’s start yields nothing', () => {
    const n = make();
    const AT = '2026-10-24T22:38:06.320Z';
    const thinkingStart = inRow({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 's-0' }, AT);
    const events = feed(n, [outRow(userOut('u-1')), startedIn('u-1'), messageStart, thinkingStart, start(1, 'redacted_thinking', { data: 'x' }), start(2, 'text', { text: '' }), start(3, 'tool_use', { id: 'toolu_1', name: 'Bash', input: {} })]);
    const deltas = only(events, 'assistant.block.delta');
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({ apiMessageId: 'msg_1', blockIndex: 0, blockType: 'thinking', thinkingDelta: '', textDelta: null, inputJsonDelta: null, userMessageUuid: 'u-1', toolUseId: null, toolName: null });
    expect(deltas[0]!.at, 'stamped at the start row').toBe(AT);
  });

  it('a message with no stream events counts block indices per message id; a type mismatch warns and still assigns', () => {
    const warn = vi.fn();
    const n = make({ warn });
    const child = { parent_tool_use_id: 'toolu_parent' };
    const events = feed(n, [
      assistant('msg_c', [{ type: 'text', text: 'a' }], child),
      assistant('msg_c', [{ type: 'tool_use', id: 'toolu_c', name: 'Read', input: {} }], child),
      assistant('msg_d', [{ type: 'text', text: 'b' }], child),
      messageStart, start(0, 'text'),
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_x', name: 'Bash', input: {} }]),
    ]);
    const completes = only(events, 'assistant.block.complete');
    expect(completes.map((c) => [c.apiMessageId, c.blockIndex, c.parentToolUseId])).toEqual([['msg_c', 0, 'toolu_parent'], ['msg_c', 1, 'toolu_parent'], ['msg_d', 0, 'toolu_parent'], ['msg_1', 0, null]]);
    expect(completes[0]!.userMessageUuids).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'block_pairing', seq: 6 }));
  });

  it('tool results carry denial, safeguard, spillPath and the agent map from an Agent launch result', () => {
    const n = make();
    const events = feed(n, [
      inRow({ type: 'stream_event', event: { type: 'message_delta', delta: { safeguard_results: [{ type: 'dangerous_tool_use', status: { type: 'available', tool_uses: { toolu_1: { type: 'evaluated', outcome: 'not_flagged' }, toolu_2: { type: 'evaluated', outcome: 'flagged' } } } }] } }, session_id: 'sess-1', parent_tool_use_id: null, uuid: 'md' }),
      inRow({ type: 'user', uuid: 'r-1', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'denied', is_error: true }] }, tool_result_meta: [{ id: 'toolu_1', non_execution_kind: 'permission-rule' }] }),
      inRow({ type: 'user', uuid: 'r-2', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_3', content: [{ type: 'text', text: 'Output too large (12 KB). Full output saved to: /tmp/x/tool-results/toolu_1.txt\n\npreview' }] }] } }),
      inRow({ type: 'user', uuid: 'r-3', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_4', content: 'ok' }] }, tool_use_result: { persistedOutputPath: '/tmp/y/toolu_4.txt', persistedOutputSize: 9 } }),
      inRow({ type: 'user', uuid: 'r-4', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_5', content: 'launched' }] }, tool_use_result: { isAsync: true, agentId: 'agent-9' } }),
      assistant('msg_k', [{ type: 'text', text: 'child' }], { parent_tool_use_id: 'toolu_5' }),
    ]);
    const safeguards = only(events, 'tool.safeguard');
    expect(safeguards.map((s) => [s.toolUseId, s.verdict, s.lane])).toEqual([['toolu_1', 'not_flagged', 'server'], ['toolu_2', 'flagged', 'server']]);
    const results = only(events, 'tool.result');
    expect(results[0]).toMatchObject({ toolUseId: 'toolu_1', denial: 'permission-rule', safeguard: 'not_flagged', isError: true, spillPath: null, content: 'denied', messageUuid: 'r-1' });
    expect(results[1]).toMatchObject({ toolUseId: 'toolu_3', denial: null, safeguard: 'not_evaluated', spillPath: '/tmp/x/tool-results/toolu_1.txt' });
    expect(results[2]).toMatchObject({ toolUseId: 'toolu_4', spillPath: '/tmp/y/toolu_4.txt', structured: { persistedOutputPath: '/tmp/y/toolu_4.txt', persistedOutputSize: 9 } });
    expect(n.state.toolUseToAgent.get('toolu_5' as never)).toBe('agent-9');
    expect(only(events, 'assistant.block.complete')[0]).toMatchObject({ parentToolUseId: 'toolu_5', agentId: 'agent-9' });
  });

  it('spillPathOf reads the Bash key first, then the notice prefix, else null', () => {
    expect(spillPathOf({ persistedOutputPath: '/a' }, 'Output too large (1 KB). Full output saved to: /b')).toBe('/a');
    expect(spillPathOf(null, [{ type: 'text', text: 'Output too large (1 KB). Full output saved to: /b\n\nrest' }])).toBe('/b');
    expect(spillPathOf('Error', 'plain')).toBeNull();
  });
});

// P4-R7z (the P4 spec's Decision Log 92): a MAWS session messages through the to-human plugin's tool, and a final message
// ends the turn with an answer the plugin makes up in place of a request. The frames around a `final: true` call are
// doperpowers #415's live MAWS check (engine 2.1.312, MAWS's launch flags, MAWS_NATIVE_TO_HUMAN=8): the call, its result
// `sent`, then a `msg_hook_` message streamed and whole (no request id, no `answeredWithoutRequest` on the wire), and a
// result naming the made-up text.
describe('normaliser: the to-human plugin’s answer after a final message (P4-R7z)', () => {
  const MESSAGE = 'Both stages ran; 37 labels are missing.';
  const MADE_UP = 'Message sent to the human.';
  const stream = (event: Record<string, unknown>, uuid: string, lane: string | null = null) => inRow({ type: 'stream_event', event, session_id: 'sess-1', parent_tool_use_id: lane, uuid });
  const assistant = (id: string, content: unknown[], uuid: string, extra: Record<string, unknown> = {}) =>
    inRow({ type: 'assistant', message: { id, role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: 'sess-1', uuid, ...extra });
  const call = (id: string, text: string, uuid: string, extra: Record<string, unknown> = {}) => assistant('msg_01Call', [{ type: 'tool_use', id, name: 'mcp__to-human__message', input: { text, final: true } }], uuid, { request_id: 'req_011Call', ...extra });
  const sent = (id: string, lane: string | null = null) => inRow({ type: 'user', uuid: `r-${id}`, session_id: 'sess-1', parent_tool_use_id: lane, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'sent' }] }] } });
  // a response a hook made up, streamed as the engine streams it, then whole
  const hookMade = (id: string, text: string) => [
    stream({ type: 'message_start', message: { id, model: 'claude-opus-5-5' } }, `ms-${id}`),
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, `cs-${id}`),
    stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, `cd-${id}`),
    assistant(id, [{ type: 'text', text }], `a-${id}`, { message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } } }),
    stream({ type: 'content_block_stop', index: 0 }, `cx-${id}`),
    stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, `md-${id}`),
    stream({ type: 'message_stop' }, `mx-${id}`),
  ];
  const ended = (text: string) => inRow(result({ result: text, num_turns: 2, stop_reason: 'end_turn' }));
  const texts = (events: SessionEvent[]) => [
    ...only(events, 'assistant.block.delta').map((e) => `delta ${e.apiMessageId}: ${e.textDelta}`),
    ...only(events, 'assistant.block.complete').map((e) => `${e.block.type} ${e.apiMessageId}: ${e.block.type === 'text' ? e.block.text : ''}`),
  ];

  it('maps the made-up answer to nothing, streamed or whole, and the turn’s reply is the final message', () => {
    const events = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), call('toolu_f', MESSAGE, 'a-call'), sent('toolu_f'), ...hookMade('msg_hook_7c0e1f52', MADE_UP), ended(MADE_UP)]);
    expect(texts(events)).toEqual(['tool_use msg_01Call: ']);
    expect(only(events, 'tool.use')).toMatchObject([{ toolUseId: 'toolu_f', toolName: 'mcp__to-human__message', input: { text: MESSAGE, final: true } }]);
    expect(only(events, 'tool.result')).toMatchObject([{ toolUseId: 'toolu_f', isError: false }]);
    expect(only(events, 'turn.ended')).toMatchObject([{ result: 'success', resultText: MESSAGE }]);
  });

  it('another hook’s made-up response streams no partials but completes whole; a model writing the same sentence streams and completes', () => {
    const other = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), ...hookMade('msg_hook_91aa', 'Checked in with the reviewer.'), ended('Checked in with the reviewer.')]);
    expect(texts(other)).toEqual(['text msg_hook_91aa: Checked in with the reviewer.']);
    expect(only(other, 'turn.ended')).toMatchObject([{ resultText: 'Checked in with the reviewer.' }]);
    const model = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), ...hookMade('msg_01Model', MADE_UP), ended(MADE_UP)]);
    expect(texts(model)).toEqual([`delta msg_01Model: ${MADE_UP}`, `text msg_01Model: ${MADE_UP}`]);
    expect(only(model, 'turn.ended')).toMatchObject([{ resultText: MADE_UP }]);
  });

  it('a turn whose message was not final keeps the result’s text, and the next turn starts with no message of its own', () => {
    const n = make();
    const first = feed(n, [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), call('toolu_a', 'Stage 1 is done.', 'a-a'), sent('toolu_a'), assistant('msg_02', [{ type: 'text', text: 'All done.' }], 'a-done'), ended('All done.')]);
    expect(only(first, 'turn.ended')).toMatchObject([{ resultText: 'All done.' }]);
    const second = feed(n, [outRow(userOut('u-2')), startedIn('u-2'), inRow(initFrame), ...hookMade('msg_hook_b2', MADE_UP), ended(MADE_UP)], 20);
    expect(texts(second)).toEqual([]);
    expect(only(second, 'turn.ended')).toMatchObject([{ resultText: null }]); // a made-up answer with no message before it in its turn
  });

  // A Stop hook that blocks the stop the made-up answer asked for runs the model again inside the same turn (the
  // blocking-hook probe): its reply, not the earlier message, is the turn's result.
  it('a response after the made-up answer (a Stop hook that blocked the stop) keeps the result’s own text', () => {
    const correction = 'Correction after the stop check.';
    const events = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), call('toolu_f', MESSAGE, 'a-call'), sent('toolu_f'), ...hookMade('msg_hook_7c0e1f52', MADE_UP), assistant('msg_03', [{ type: 'text', text: correction }], 'a-again'), ended(correction)]);
    expect(texts(events)).toEqual(['tool_use msg_01Call: ', `text msg_03: ${correction}`]);
    expect(only(events, 'turn.ended')).toMatchObject([{ resultText: correction }]);
  });

  it('a subagent’s message call is none of the main turn’s', () => {
    const lane = { parent_tool_use_id: 'toolu_agent' };
    const events = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow(initFrame), call('toolu_c', 'From the child.', 'a-child', lane), sent('toolu_c', 'toolu_agent'), ...hookMade('msg_hook_c3', MADE_UP), ended(MADE_UP)]);
    expect(only(events, 'turn.ended')).toMatchObject([{ resultText: null }]);
  });
});

describe('normaliser: requests, responses and boundaries', () => {
  const canUseTool = (request_id: string, extra: Record<string, unknown> = {}) => inRow({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'ls' }, description: 'List', tool_use_id: 'toolu_1', decision_reason_type: 'rule', ...extra } });

  it('permission.requested carries the six optional fields and agentId only when the wire does', () => {
    const n = make();
    const full = feed(n, [canUseTool('r-1', {
      decision_reason: 'matched ask rule', suppress_always_allow_rule: true, default_to_no: false,
      matched_ask_rule: { source: 'projectSettings', toolName: 'Bash', ruleContent: 'git log:*', extra: 1 }, requires_user_interaction: true,
      mcp_server: { name: 'maws-elicit', source: 'dynamic', tools: [] }, agent_id: 'agent-7',
    })])[0] as Extract<SessionEvent, { kind: 'permission.requested' }>;
    expect(full).toMatchObject({
      kind: 'permission.requested', requestId: 'r-1', toolUseId: 'toolu_1', toolName: 'Bash', displayName: 'Bash', description: 'List', decisionReasonType: 'rule', suggestions: [], blockedPath: null,
      decisionReason: 'matched ask rule', suppressAlwaysAllow: true, defaultToNo: false, matchedAskRule: { source: 'projectSettings', toolName: 'Bash', ruleContent: 'git log:*' }, requiresUserInteraction: true, mcpServer: { name: 'maws-elicit', source: 'dynamic' }, agentId: 'agent-7',
    });
    const bare = feed(make(), [canUseTool('r-2')])[0]!;
    for (const key of ['decisionReason', 'suppressAlwaysAllow', 'defaultToNo', 'matchedAskRule', 'requiresUserInteraction', 'mcpServer']) expect(key in bare).toBe(false);
    expect(bare.agentId).toBeNull();
    for (const [pass, name, seq] of [['pass2', 'grant-reapply-start', 30], ['pass2', 'grant-askrule-start', 27]] as const) {
      const row = loadJournal(pass, name).find((r) => r.seq === seq)!;
      const [event] = make().push(row);
      expect(event!.kind).toBe('permission.requested');
      for (const key of ['decisionReason', 'suppressAlwaysAllow', 'defaultToNo', 'matchedAskRule', 'requiresUserInteraction', 'mcpServer']) expect(key in event!).toBe(false);
    }
  });

  it('routes can_use_tool by tool name and resolves each kind from our control_response', () => {
    const n = make();
    const questions = [{ question: 'Color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }], multiSelect: false }];
    const events = feed(n, [
      canUseTool('q-1', { tool_name: 'AskUserQuestion', input: { questions } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'q-1', response: { behavior: 'allow', updatedInput: { questions, answers: { 'Color?': 'Red' } } } } }),
      canUseTool('p-1', { tool_name: 'ExitPlanMode', input: { plan: 'do it' } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'p-1', response: { behavior: 'deny', message: 'Keep planning.' } } }),
      canUseTool('p-2', { tool_name: 'ExitPlanMode', input: { plan: 'do it' } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'p-2', response: { behavior: 'allow', updatedInput: { plan: 'do it' } } } }),
      canUseTool('b-1'),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'b-1', response: { behavior: 'allow', updatedInput: { command: 'ls' }, updatedPermissions: [{ type: 'addRules' }] } } }),
      inRow({ type: 'control_request', request_id: 'h-1', request: { subtype: 'hook_callback', callback_id: 'maws_pre_bash', tool_use_id: 'toolu_1', input: { hook_event_name: 'PreToolUse' } } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'h-1', response: { continue: true } } }),
      inRow({ type: 'control_request', request_id: 'e-1', request: { subtype: 'elicitation', mcp_server_name: 'srv', mode: 'form', message: 'pick' } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'e-1', response: { action: 'accept', content: { color: 'teal' } } } }),
      inRow({ type: 'control_request', request_id: 'd-1', request: { subtype: 'request_user_dialog', dialog_kind: 'refusal_fallback_prompt', payload: { title: 'Model refused', options: ['retry'] } } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'd-1', response: { behavior: 'completed', result: { choice: 1 } } } }),
    ]);
    expect(kinds(events)).toEqual([
      'question.requested', 'question.answered', 'plan.requested', 'plan.resolved', 'plan.requested', 'plan.resolved', 'permission.requested', 'permission.resolved',
      'hook.callback_requested', 'hook.callback_resolved', 'elicitation.requested', 'elicitation.resolved', 'dialog.requested', 'dialog.resolved',
    ]);
    expect(events[0]).toMatchObject({ questions: [{ question: 'Color?', header: 'Color', options: [{ label: 'Red', description: 'warm', preview: null }], multiSelect: false }] });
    expect(events[1]).toMatchObject({ answers: { 'Color?': 'Red' }, toolUseId: 'toolu_1' });
    expect(events[2]).toMatchObject({ plan: 'do it' });
    expect(events[3]).toMatchObject({ outcome: 'keep_planning', feedback: 'Keep planning.' });
    expect(events[5]).toMatchObject({ outcome: 'implement', feedback: null });
    expect(events[7]).toMatchObject({ behavior: 'allow', resolvedBy: 'user', updatedPermissions: [{ type: 'addRules' }], message: null });
    expect(events[8]).toMatchObject({ callbackId: 'maws_pre_bash', hookEvent: 'PreToolUse', toolUseId: 'toolu_1' });
    expect(events[9]).toMatchObject({ callbackId: 'maws_pre_bash', response: { continue: true } });
    expect(events[10]).toMatchObject({ mcpServerName: 'srv', mode: 'form', elicitationId: null });
    expect(events[11]).toMatchObject({ action: 'accept', content: { color: 'teal' } });
    expect(events[12]).toMatchObject({ dialogKind: 'refusal_fallback_prompt', toolUseId: null });
    // C7 validates the payload against the declared kind's own schema: it is the wire `payload` value, never the whole request
    expect((events[12] as Extract<SessionEvent, { kind: 'dialog.requested' }>).payload).toEqual({ title: 'Model refused', options: ['retry'] });
    expect(events[13]).toMatchObject({ behavior: 'completed', result: { choice: 1 } });
    expect(n.state.inbound.size).toBe(0);
  });

  it('an inbound cancellation retires a pending permission with abort; the plan message names clear_and_implement', () => {
    const events = feed(make(), [
      canUseTool('b-1'),
      inRow({ type: 'control_cancel_request', request_id: 'b-1' }),
      inRow({ type: 'control_cancel_request', request_id: 'never' }),
      canUseTool('p-1', { tool_name: 'ExitPlanMode', input: { plan: 'x' } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'p-1', response: { behavior: 'deny', message: 'Plan approved; MAWS is clearing context and will restart with the plan.' } } }),
    ]);
    expect(kinds(events)).toEqual(['permission.requested', 'permission.resolved', 'plan.requested', 'plan.resolved']);
    expect(events[1]).toMatchObject({ behavior: 'deny', resolvedBy: 'abort', toolUseId: 'toolu_1' });
    expect(events[3]).toMatchObject({ outcome: 'clear_and_implement' });
  });

  // Board ticket 1120: the engine's plugin join question never holds the session, so its withdrawal (shown or still held)
  // leaves no row: its card retiring is enough. Every other question's withdrawal keeps its request error row.
  it('an engine withdrawal of the plugin join question raises nothing; another question’s raises the request error as before', () => {
    const consent = structuredClone(JOIN_ONE);
    consent.request_id = 'mods-1';
    const input = consent.request.input as { questions: Record<string, unknown>[] };
    input.questions = [{ ...input.questions[0]!, header: 'Mods' }];
    const events = feed(make(), [
      inRow(JOIN_ONE),
      inRow({ type: 'control_cancel_request', request_id: 'join-1' }),
      inRow(consent),
      inRow({ type: 'control_cancel_request', request_id: 'mods-1' }),
    ]);
    expect(kinds(events)).toEqual(['question.requested', 'question.requested', 'error.raised']);
    expect(events[2]).toMatchObject({ scope: 'request', message: 'question request withdrawn by the engine', code: 'abort', requestId: 'mods-1' });
  });

  it('the broker\'s answer note (a meta row before our response) folds into permission.resolved.message', () => {
    const n = make();
    const events = feed(n, [
      canUseTool('r-1'),
      metaRow({ event: 'answer_note', requestId: 'r-1', note: 'scope downgraded: ask rule' }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'r-1', response: { behavior: 'allow', updatedInput: { command: 'ls' }, decisionClassification: 'user_temporary' } } }),
      canUseTool('r-2'),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'r-2', response: { behavior: 'allow', updatedInput: { command: 'ls' } } } }),
    ]);
    expect(kinds(events)).toEqual(['permission.requested', 'permission.resolved', 'permission.requested', 'permission.resolved']);
    expect(events[1]).toMatchObject({ kind: 'permission.resolved', requestId: 'r-1', behavior: 'allow', message: 'scope downgraded: ask rule', updatedPermissions: [] });
    expect(events[3]).toMatchObject({ kind: 'permission.resolved', requestId: 'r-2', message: null });
    expect(n.state.answerNotes.size).toBe(0);
  });

  it('requests a response envelope re-delivers (pending_permission_requests / pending_user_dialog_requests) yield their *.requested events once', () => {
    const n = make();
    const pending = { type: 'control_request', request_id: 'r-9', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 'toolu_9' } };
    const dialog = { type: 'control_request', request_id: 'd-9', request: { subtype: 'request_user_dialog', dialog_kind: 'refusal_fallback_prompt', payload: {} } };
    const envelope = { type: 'control_response', response: { subtype: 'success', request_id: 'L-1', response: { commands: [], current_permission_mode: 'auto' }, pending_permission_requests: [pending], pending_user_dialog_requests: [dialog] } };
    const events = feed(n, [outRow({ type: 'control_request', request_id: 'L-1', request: { subtype: 'initialize' } }), inRow(envelope), inRow(envelope)]);
    expect(kinds(events)).toEqual(['permission.requested', 'dialog.requested']);
    expect(events[0]).toMatchObject({ requestId: 'r-9', toolUseId: 'toolu_9', seq: 2 });
  });

  it('boundary.rewind derives from the correlated rewind_conversation response; a refusal yields nothing', () => {
    const n = make();
    const request = (request_id: string) => outRow({ type: 'control_request', request_id, request: { subtype: 'rewind_conversation', target_message_uuid: 'u-2' } });
    const response = (request_id: string, payload: unknown) => inRow({ type: 'control_response', response: { subtype: 'success', request_id, response: payload } });
    const events = feed(n, [
      request('L-1'), response('L-1', { rewound: false, prefillText: null, precedingAssistantUuid: null, error: 'stale target', reason: 'stale_target' }),
      request('L-2'), response('L-2', { rewound: true, targetMessageUuid: 'u-2', prefillText: 'Also BANANA', precedingAssistantUuid: 'a-1' }),
      outRow({ type: 'control_request', request_id: 'L-3', request: { subtype: 'get_usage' } }), response('L-3', {}),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'boundary.rewind', seq: 4, id: 'app-1:LAUNCH01:4:0', targetMessageUuid: 'u-2', precedingAssistantUuid: 'a-1', prefillText: 'Also BANANA' });
    expect(n.state.outbound.size).toBe(0);
  });

  it('boundary.rewind’s prefill is the owner’s words: a delivered prompt’s frame line and sminos’s note cut, MAWS’s answer envelope alone none', () => {
    const request = (request_id: string) => outRow({ type: 'control_request', request_id, request: { subtype: 'rewind_conversation', target_message_uuid: 'u-2' } });
    const response = (request_id: string, prefillText: string) => inRow({ type: 'control_response', response: { subtype: 'success', request_id, response: { rewound: true, targetMessageUuid: 'u-2', prefillText, precedingAssistantUuid: 'a-1' } } });
    const lone = askSteerText('toolu_ask_lone', [{ id: 'q1', question: 'Which fruit?', header: 'Fruit', modality: 'choice', options: [{ label: 'Pear' }, { label: 'Plum' }] }], [{ id: 'q1', question: 'Which fruit?', status: 'answered', value: ['Pear'] }]);
    const prefills = [
      '[sminos message from human id=14411ef3]\nAlso BANANA',
      '[sminos message from human id=14411ef3]\nAlso BANANA\n\n[sminos] A note from sminos on this machine, not from the sender above: it woke this session.',
      'Also BANANA',
      lone,
    ];
    const events = feed(make(), prefills.flatMap((text, i) => [request(`L-${i}`), response(`L-${i}`, text)]));
    expect(events.map((event) => (event.kind === 'boundary.rewind' ? event.prefillText : event.kind))).toEqual(['Also BANANA', 'Also BANANA', 'Also BANANA', null]);
  });
});

// P5 O2 M2: the Stop callback every launch registers would otherwise copy each turn's last assistant message into the
// event stream; the journal keeps the whole frame
describe('normaliser: the host Stop callback (P5 O2 M2)', () => {
  const stop = (id: string, callbackId: string) => inRow({ type: 'control_request', request_id: id, request: { subtype: 'hook_callback', callback_id: callbackId, input: { hook_event_name: 'Stop', session_id: 's', stop_hook_active: false, last_assistant_message: 'the whole final text', background_tasks: [], session_crons: [] } } });

  it('drops last_assistant_message from a maws_Stop_* callback\'s event input, and keeps the rest', () => {
    const [event] = only(feed(make(), [stop('h-1', 'maws_Stop_1')]), 'hook.callback_requested');
    expect(event!.input).toEqual({ hook_event_name: 'Stop', session_id: 's', stop_hook_active: false, background_tasks: [], session_crons: [] });
  });

  it('keeps it for any other callback', () => {
    const [event] = only(feed(make(), [stop('h-2', 'maws_pre_stop')]), 'hook.callback_requested');
    expect(event!.input).toMatchObject({ last_assistant_message: 'the whole final text' });
  });
});

describe('normaliser: meta rows, system subtypes and the unknown', () => {
  it('a write_failed meta row yields error.raised { scope: transport } naming the request', () => {
    const events = feed(make(), [metaRow({ event: 'write_failed', frameType: 'control_response', subtype: null, requestId: 'r-1', message: 'EPIPE' })]);
    expect(events).toMatchObject([{ kind: 'error.raised', scope: 'transport', code: 'write_failed', message: 'control_response not written: EPIPE', requestId: 'r-1', toolUseId: null, taskId: null }]);
  });

  it('a host notice meta row yields notice.posted; the normaliser warning rows yield nothing', () => {
    const events = feed(make(), [
      metaRow({ event: 'notice', level: 'warning', key: 'dialog:undeclared:d-1', text: 'undeclared dialog' }),
      metaRow({ event: 'notice', level: 'info', key: null, text: 'fyi' }),
      metaRow({ event: 'block_pairing', rowSeq: 4, detail: {} }),
    ]);
    expect(kinds(events)).toEqual(['notice.posted', 'notice.posted']);
    expect(events[0]).toMatchObject({ level: 'warning', key: 'dialog:undeclared:d-1', text: 'undeclared dialog', seq: 1 });
    expect(events[1]).toMatchObject({ level: 'info', key: null, text: 'fyi' });
  });

  it('maps the host\'s meta rows and tolerates the probe\'s exit row shape', () => {
    const events = feed(make(), [
      metaRow({ event: 'spawn', bin: '/x' }),
      metaRow({ event: 'reconnect', phase: 'attempting', attempt: 1, maxAttempts: 1, trigger: 'user', reason: null }),
      metaRow({ event: 'parse_error', message: 'bad json', length: 3, typeGuess: null }),
      metaRow({ event: 'transport_error', message: 'line budget', code: 'line_budget' }),
      metaRow({ event: 'init_failed', message: 'No conversation found' }),
      metaRow({ event: 'replay_mismatch', message: 'expected seq 2 user, got x', expected: 'seq 2 user', got: 'x' }),
      metaRow({ event: 'exit', code: 0, signal: null, reason: 'stop', lostAttentionCount: 2 }),
      metaRow({ event: 'exit', code: 0, signal: null, peakRSSKiB: 1 }),
      metaRow({ event: 'exit', code: 1, signal: null }),
      metaRow({ event: 'exit', code: null, signal: 'SIGKILL' }),
      { direction: 'stderr' as const, frame: { text: 'noise' } },
    ]);
    expect(kinds(events)).toEqual(['session.reconnect', 'error.raised', 'error.raised', 'error.raised', 'error.raised', 'process.exited', 'process.exited', 'process.exited', 'process.exited']);
    expect(events[0]).toMatchObject({ phase: 'attempting', attempt: 1, maxAttempts: 1, trigger: 'user', reason: null });
    expect(events[1]).toMatchObject({ scope: 'transport', code: 'parse_error', message: 'bad json', requestId: null, toolUseId: null, taskId: null });
    expect(events[2]).toMatchObject({ scope: 'transport', code: 'line_budget' });
    expect(events[3]).toMatchObject({ scope: 'process', code: 'init_failed' });
    expect(events[4]).toMatchObject({ scope: 'transport', code: 'replay_mismatch' });
    expect(events[5]).toMatchObject({ code: 0, signal: null, reason: 'stop', lostAttentionCount: 2, seq: 7 });
    expect(events[6]).toMatchObject({ reason: 'unknown', lostAttentionCount: 0 });
    expect(events[7]).toMatchObject({ reason: 'crash' });
    expect(events[8]).toMatchObject({ reason: 'crash', signal: 'SIGKILL' });
  });

  // C12 start
  it("a release's exit row yields process.exited { reason: budget } with its budget and sum; every other exit carries budget null (C12)", () => {
    const events = feed(make(), [
      metaRow({ event: 'exit', code: 0, signal: null, reason: 'budget', lostAttentionCount: 0, budget: { limitKiB: 8_388_608, totalKiB: 9_000_000 } }),
      metaRow({ event: 'exit', code: 0, signal: null, reason: 'stop', lostAttentionCount: 0, budget: null }),
      metaRow({ event: 'exit', code: 0, signal: null, reason: 'stop', lostAttentionCount: 0 }),
      metaRow({ event: 'exit', code: 0, signal: null, reason: 'idle', lostAttentionCount: 0, budget: null }), // E10: the supervisor's idle release
    ]);
    expect(only(events, 'process.exited').map((e) => [e.reason, e.budget])).toEqual([
      ['budget', { limitKiB: 8_388_608, totalKiB: 9_000_000 }],
      ['stop', null],
      ['stop', null],
      ['idle', null],
    ]);
  });

  it('the reconnect trigger is the one the host recorded (process_exit after a release); a row without one, or with a trigger X1 does not name, reads user (C12)', () => {
    const events = feed(make(), [
      metaRow({ event: 'reconnect', phase: 'attempting', attempt: 1, maxAttempts: 1, trigger: 'process_exit', reason: null }),
      metaRow({ event: 'reconnect', phase: 'reconnected', attempt: 1, maxAttempts: 1, trigger: 'process_exit', reason: null }),
      metaRow({ event: 'reconnect', phase: 'attempting', attempt: 1, maxAttempts: 1, reason: null }),
      metaRow({ event: 'reconnect', phase: 'attempting', attempt: 1, maxAttempts: 1, trigger: 'meteor', reason: null }),
    ]);
    expect(only(events, 'session.reconnect').map((e) => e.trigger)).toEqual(['process_exit', 'process_exit', 'user', 'user']);
  });
  // C12 end

  // P5 E312 (spikes/protocol-probe/findings-p5-e312-engine.txt): the frames a launch receives in normal use on 2.1.312.
  // A frame maps to nothing when an existing path already shows its fact promptly, and to that path when it would show
  // late or not at all; none is left unknown.
  it('P5 E312: the normal-use frames of 2.1.312 map knowingly, none unknown', () => {
    const sys = (subtype: string, extra: Record<string, unknown>) => inRow({ type: 'system', subtype, session_id: 'sess-1', uuid: `s-${subtype}`, ...extra });
    const events = feed(make(), [
      sys('session_title_changed', { title: 'E312 probe name' }), // C4's title rule reads the custom-title record the rename wrote
      sys('vcs_state_changed', { kind: 'commit', branch: 'main', cwd: '/repo' }), // C4's git watcher sees the head and refs move
      sys('vcs_state_changed', { kind: 'push', cwd: '/repo' }),
      sys('permission_check_status', { tool_use_id: 'toolu_1', status: 'checking' }), // no surface shows a pending check
      sys('permission_check_status', { tool_use_id: 'toolu_1', status: 'done' }),
      sys('per_turn_effort_changed', { per_turn_effort_active: false }), // carries no effort
      sys('memory_recall', { mode: 'select', memories: [{ path: '/m/favorite-color.md', scope: 'personal' }] }), // no surface shows a recall
      sys('dev_intent', { kind: 'ios_app', trigger: 'project_scan' }), // no surface offers device tooling
      // the status tracker keeps it as the session's `published`, on which the PR row re-asks gh (session-status.ts)
      sys('code_change_published', { provider: 'github', url: 'https://github.com/o/r/pull/7', repo: 'o/r', identifier: '7', action: 'created', branch: 'feat' }),
      sys('model_fallback', { trigger: 'model_not_found', original_model: 'claude-x', fallback_model: 'claude-haiku-5-5', content: 'Switched to Haiku: claude-x was not found' }),
      sys('model_consent_fallback', { choice: 'cancelled', original_model: 'claude-fable-5', fallback_model: 'claude-opus-5-5', content: 'Switched to Opus for this session' }),
    ]);
    expect(kinds(events)).toEqual(['notice.posted', 'notice.posted']);
    expect(events[0]).toMatchObject({ level: 'warning', text: 'Switched to Haiku: claude-x was not found', key: null });
    expect(events[1]).toMatchObject({ level: 'warning', text: 'Switched to Opus for this session', key: null });
  });

  // P5 E337 (spikes/protocol-probe/findings-p5-e337-engine.txt): the same rule for 2.1.337. The lost writes would show
  // nowhere else (the engine's own line goes to stderr), so they are the run's last notice; a mod's placed rows have no
  // surface that draws them.
  it('P5 E337: the normal-use frames of 2.1.337 map knowingly, none unknown', () => {
    const sys = (subtype: string, extra: Record<string, unknown>) => inRow({ type: 'system', subtype, session_id: 'sess-1', uuid: `s-${subtype}`, ...extra });
    const events = feed(make(), [
      sys('ui_placed', { rows: [{ plugin: 'notes', id: 'r1', request_id: 'p-1', after_uuid: 'm-1' }] }),
      sys('session_writes_lost', { error_code: 'ENOSPC', lost: ['transcript'], transcript_session_ids: ['sess-1'] }),
      sys('session_writes_lost', { error_code: 'EDQUOT', lost: ['transcript', 'global_config'] }),
      sys('session_writes_lost', { error_code: 'EIO', lost: ['global_config'] }), // both sets are open
    ]);
    expect(kinds(events)).toEqual(['notice.posted', 'notice.posted', 'notice.posted']);
    expect(events.map((e) => e.kind === 'notice.posted' && [e.level, e.key, e.text])).toEqual([
      ['warning', 'session_writes_lost', 'Claude Code could not save part of the session\'s transcript because the disk was full. Resuming the session may miss part of the conversation. Free up space before the next run.'],
      ['warning', 'session_writes_lost', 'Claude Code could not save part of a conversation\'s transcript or its changes to ~/.claude.json because the disk quota was used up. Resuming that conversation may miss part of it. Free up space before the next run.'],
      ['warning', 'session_writes_lost', 'Claude Code could not save its changes to ~/.claude.json because of a disk error (EIO). Free up space before the next run.'],
    ]);
  });

  // The frame comes at exit, and `/clear` gives the engine a new session id in the same process: the transcripts that
  // lost lines may be an earlier conversation's, which resuming this session would not miss.
  it('P5 E337: the lost-writes notice speaks of resuming this session only when its own transcript is among those that lost lines', () => {
    const lost = (ids?: string[]) => inRow({
      type: 'system', subtype: 'session_writes_lost', session_id: 'sess-2', uuid: `s-lost-${ids?.join('-') ?? 'none'}`, error_code: 'ENOSPC', lost: ['transcript'], ...(ids && { transcript_session_ids: ids }),
    });
    const events = feed(make(), [
      lost(['sess-1', 'sess-2']), // this session's, and the one before a /clear
      lost(['sess-1']), // only the one before a /clear
      lost(), // none named
    ]);
    const elsewhere = 'Claude Code could not save part of a conversation\'s transcript because the disk was full. Resuming that conversation may miss part of it. Free up space before the next run.';
    expect(events.map((e) => e.kind === 'notice.posted' && e.text)).toEqual([
      'Claude Code could not save part of the session\'s transcript because the disk was full. Resuming the session may miss part of the conversation. Free up space before the next run.',
      elsewhere,
      elsewhere,
    ]);
  });

  it('maps every named system subtype and the other top-level frames', () => {
    const sys = (subtype: string, extra: Record<string, unknown>) => inRow({ type: 'system', subtype, session_id: 'sess-1', uuid: `s-${subtype}`, ...extra });
    const events = feed(make(), [
      sys('session_state_changed', { state: 'running' }),
      sys('commands_changed', { commands: [{ name: 'clear', description: 'Reset' }] }),
      sys('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 100 } }),
      inRow({ type: 'conversation_reset', new_conversation_id: 'c-2', trigger: 'clear' }),
      sys('model_refusal_fallback', { original_model: 'a', fallback_model: 'b', retracted_message_uuids: ['m-1'], content: 'refused' }),
      sys('model_refusal_no_fallback', { original_model: 'a' }),
      sys('api_retry', { attempt: 1, max_retries: 3, retry_delay_ms: 500, error_status: 529, error: 'overloaded' }),
      sys('informational', { content: 'classifier usage charged', level: 'warning' }),
      sys('notification', { key: 'k', text: 'hello', priority: 'high' }),
      sys('notification', { key: 'k2', text: 'hi' }),
      sys('permission_denied', { tool_name: 'Bash', tool_use_id: 'toolu_1', message: 'denied' }),
      sys('hook_started', { hook_id: 'h', hook_name: 'PostToolUse:Bash', hook_event: 'PostToolUse' }),
      sys('hook_progress', { hook_id: 'h', hook_name: 'PostToolUse:Bash', hook_event: 'PostToolUse', stdout: 'x' }),
      sys('hook_response', { hook_id: 'h', hook_name: 'PostToolUse:Bash', hook_event: 'PostToolUse', outcome: 'success', exit_code: 0, stdout: 'out' }),
      sys('task_started', { task_id: 'ag-1', tool_use_id: 'toolu_1', description: 'Read', subagent_type: 'general-purpose', is_backgrounded: true, spawn_depth: 1, task_type: 'local_agent', prompt: 'p' }),
      sys('task_started', { task_id: 'wf-1', tool_use_id: 'toolu_2', description: 'Flow', task_type: 'local_workflow', workflow_name: 'probe' }),
      sys('task_progress', { task_id: 'ag-1', tool_use_id: 'toolu_1', description: 'Reading', usage: { total_tokens: 1, tool_uses: 1, duration_ms: 2 }, last_tool_name: 'Read' }),
      sys('task_progress', { task_id: 'wf-1', tool_use_id: 'toolu_2', description: 'Wait', usage: { total_tokens: 0, tool_uses: 0, duration_ms: 1 }, workflow_progress: [{ type: 'workflow_phase', index: 1 }] }),
      sys('task_updated', { task_id: 'ag-1', patch: { status: 'completed', end_time: 5 } }),
      sys('task_notification', { task_id: 'ag-1', tool_use_id: 'toolu_1', status: 'completed', summary: 'ONE', output_file: '/o' }),
      sys('task_notification', { task_id: 'wf-1', tool_use_id: 'toolu_2', status: 'stopped', summary: 'Flow', output_file: '' }),
      sys('background_tasks_changed', { tasks: [{ task_id: 'ag-1', task_type: 'local_agent', description: 'Read' }] }),
      sys('peer_message_hold', { state: 'held' }),
      sys('thinking_tokens', { estimated_tokens: 1, estimated_tokens_delta: 1 }),
      sys('elicitation_complete', { mcp_server_name: 's', elicitation_id: 'e' }),
      sys('local_command_output', { content: 'Set model to haiku' }), // table: journaled, no event
      sys('control_request_progress', { request_id: 'r-1', status: 'started' }), // E3: journaled, no event
      sys('turn_starting', {}),
      inRow({ type: 'command_lifecycle', command_uuid: 'u-1', state: 'queued' }),
      inRow({ type: 'tool_progress', tool_use_id: 'toolu_1', tool_name: 'Bash', elapsed_time_seconds: 2.5 }),
      inRow({ type: 'tool_use_summary', summary: 's', preceding_tool_use_ids: [] }),
      inRow({ type: 'rate_limit_event', rate_limit_info: {} }),
      inRow({ type: 'brand_new_frame', x: 1 }),
      inRow({ type: 'system', subtype: 'init', session_id: 'sess-1' }), // a known subtype failing its schema
    ]);
    expect(kinds(events)).toEqual([
      'session.state', 'session.commands', 'boundary.compaction', 'boundary.reset', 'boundary.retraction', 'boundary.retraction', 'api.retry', 'notice.posted', 'notice.posted', 'notice.posted', 'notice.posted',
      'hook.started', 'hook.finished', 'subagent.started', 'task.started', 'subagent.progress', 'workflow.progress', 'task.updated', 'subagent.finished', 'task.notification', 'tasks.snapshot',
      'frame.unknown', 'command.lifecycle', 'tool.progress', 'frame.unknown', 'error.raised',
    ]);
    expect(events[1]).toMatchObject({ commands: [{ name: 'clear', description: 'Reset', argumentHint: null, builtin: false }] });
    expect(events[2]).toMatchObject({ trigger: 'auto', preTokens: 100, postTokens: null, logicalParentUuid: null, historical: false });
    expect(events[4]).toMatchObject({ retractedMessageUuids: ['m-1'], fallbackModel: 'b', reason: 'refused' });
    expect(events[5]).toMatchObject({ retractedMessageUuids: [], fallbackModel: null });
    expect(events[7]).toMatchObject({ level: 'warning', text: 'classifier usage charged', key: null });
    expect(events[8]).toMatchObject({ level: 'warning', key: 'k' });
    expect(events[9]).toMatchObject({ level: 'info', key: 'k2' });
    expect(events[10]).toMatchObject({ level: 'info', key: 'permission_denied:toolu_1', text: 'denied' });
    expect(events[12]).toMatchObject({ outcome: 'success', exitCode: 0, stdout: 'out', stderr: '' });
    expect(events[13]).toMatchObject({ taskId: 'ag-1', toolUseId: 'toolu_1', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1, prompt: 'p', agentId: 'ag-1' });
    expect(events[14]).toMatchObject({ taskId: 'wf-1', taskType: 'local_workflow', workflowName: 'probe', isBackground: false });
    expect(events[15]).toMatchObject({ usage: { totalTokens: 1, toolUses: 1, durationMs: 2 }, lastToolName: 'Read', summary: null });
    expect(events[16]).toMatchObject({ taskId: 'wf-1', workflowName: 'probe', progress: [{ type: 'workflow_phase', index: 1 }] });
    expect(events[17]).toMatchObject({ patch: { status: 'completed', endTime: 5 } });
    expect(events[18]).toMatchObject({ status: 'completed', summary: 'ONE', outputFile: '/o', reason: null });
    expect(events[19]).toMatchObject({ status: 'stopped', outputFile: null, toolUseId: 'toolu_2', arrivals: true }); // UX wave U3: its end is an arrival's
    expect(events[20]).toMatchObject({ tasks: [{ taskId: 'ag-1', taskType: 'local_agent', description: 'Read', ambient: false }] });
    expect(events[21]).toMatchObject({ frameType: 'system', subtype: 'turn_starting' });
    expect(events[23]).toMatchObject({ toolUseId: 'toolu_1', elapsedSeconds: 2.5, taskId: null, heartbeat: false });
    expect(events[24]).toMatchObject({ frameType: 'brand_new_frame', subtype: null });
    expect(events[25]).toMatchObject({ scope: 'transport', code: 'invalid_frame' });
  });

  it('an unknown denial kind maps to null with a warning', () => {
    const warn = vi.fn();
    const events = feed(make({ warn }), [inRow({ type: 'user', uuid: 'r', session_id: 'sess-1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] }, tool_result_meta: [{ id: 't', non_execution_kind: 'novel-kind' }] })]);
    expect(events[0]).toMatchObject({ kind: 'tool.result', denial: null });
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'unknown_denial_kind' }));
  });
});

describe('normaliser: aborted and supersedes on assistant.block.complete (debt wave 3)', () => {
  const assistantFrame = (extra: Record<string, unknown>) => ({
    type: 'assistant', uuid: 'a-1', session_id: 'sess-1', parent_tool_use_id: null,
    message: { id: 'msg_1', model: 'm', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'partial' }] }, ...extra,
  });

  it("carries the wire's aborted flag, and false when the frame has none", () => {
    expect(feed(make(), [inRow(assistantFrame({ aborted: true }))])[0]).toMatchObject({ kind: 'assistant.block.complete', aborted: true });
    expect(feed(make(), [inRow(assistantFrame({}))])[0]).toMatchObject({ kind: 'assistant.block.complete', aborted: false });
  });

  // synthetic until a live refusal fallback is recorded (debt wave 4): the wire names every block frame of the refused
  // attempt on the replacement's first frame only (SPEC 45)
  it("carries the wire's supersedes list as sent, and an empty list when the frame has none", () => {
    const events = feed(make(), [inRow(assistantFrame({ supersedes: ['old-1', 'old-2'] })), inRow(assistantFrame({ uuid: 'a-2' }))]);
    expect(events[0]).toMatchObject({ kind: 'assistant.block.complete', messageUuid: 'a-1', supersedes: ['old-1', 'old-2'] });
    expect(events[1]).toMatchObject({ kind: 'assistant.block.complete', messageUuid: 'a-2', supersedes: [] });
  });
});

describe('normaliser: context.sample (debt wave 3)', () => {
  // pass3/context-sample seq 51 and 53: the read C3's session issues at a turn's end, and the engine's answer
  const journal = loadJournal('pass3', 'context-sample');
  const request = journal.find((r) => r.seq === 51)!.frame as { request_id: string; request: { subtype: string } };
  const recorded = (journal.find((r) => r.seq === 53)!.frame as { response: { response: Record<string, unknown> } }).response.response;
  const answer = (payload: unknown, requestId = request.request_id) => inRow({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: payload } });

  it("turns a get_context_usage answer into context.sample with the engine's figures, the total from the measured input when the estimate swallows the messages", () => {
    expect(request.request.subtype).toBe('get_context_usage');
    const events = feed(make(), [outRow(request), answer(recorded)]);
    expect(events).toHaveLength(1);
    // the engine answered 30,304 (15 %) with `Messages` at 1; the last response read 10 + 9,232 + 12,252 input-side tokens
    expect(recorded).toMatchObject({ totalTokens: 30304, percentage: 15, apiUsage: { input_tokens: 10, cache_creation_input_tokens: 9232, cache_read_input_tokens: 12252 } });
    expect(events[0]).toMatchObject({
      kind: 'context.sample', seq: 2, parentToolUseId: null, agentId: null,
      totalTokens: 21495, maxTokens: 200000, percentage: 11, autoCompactThreshold: 167000, isAutoCompactEnabled: true, model: 'claude-haiku-4-5-20251001',
    });
  });

  it("keeps the engine's total before any response (no apiUsage) and once the measured input passes its estimate", () => {
    const noResponse = { ...recorded, apiUsage: null };
    expect(feed(make(), [outRow(request), answer(noResponse)])[0]).toMatchObject({ totalTokens: 30304, percentage: 15 });
    // pass3/context-full seq 311: 41,880 with `Messages` at 11,576 over a measured 41,878, so the engine's total stands
    const later = loadJournal('pass3', 'context-full').find((r) => r.seq === 311)!.frame as { response: { response: Record<string, unknown> } };
    expect(feed(make(), [outRow(request), answer(later.response.response)])[0]).toMatchObject({ totalTokens: 41880, percentage: 21 });
  });

  // Synthetic (no fixture reaches the window): the engine clamps the Messages row to the window, never its total
  // (SPEC 13.18.2), so the floor's excess comes from the non-message categories, not from total less Messages.
  it('a clamped Messages row keeps the appended estimate: the total less the floor excess, past 100 %', () => {
    const categories = [
      { name: 'System prompt', tokens: 8000, kind: 'used' }, { name: 'System tools', tokens: 22000, kind: 'used' },
      { name: 'System tools (deferred)', tokens: 23000, kind: 'deferred' }, { name: 'Messages', tokens: 170000, kind: 'used' }, { name: 'Free space', tokens: 0, kind: 'free' },
    ];
    // non-message 30,000, measured 21,000, 185,000 appended since: the engine reports 215,000 with Messages at 170,000
    const clamped = { ...recorded, categories, totalTokens: 215000, percentage: 108, apiUsage: { input_tokens: 0, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20000, output_tokens: 10 } };
    expect(feed(make(), [outRow(request), answer(clamped)])[0]).toMatchObject({ totalTokens: 206000, percentage: 103 });
  });

  it('samples nothing from an error, an answer without the figures, or an answer to another read', () => {
    expect(feed(make(), [outRow(request), inRow({ type: 'control_response', response: { subtype: 'error', request_id: request.request_id, error: 'boom' } })])).toEqual([]);
    expect(feed(make(), [outRow(request), answer({})])).toEqual([]); // a replay's empty answer to a read it never recorded
    const usage = { type: 'control_request', request_id: 'r-usage', request: { subtype: 'get_usage' } };
    expect(feed(make(), [outRow(usage), answer(recorded, 'r-usage')])).toEqual([]);
  });

  it('a missing auto-compact threshold samples as null', () => {
    const rest: Record<string, unknown> = { ...recorded };
    delete rest.autoCompactThreshold;
    expect(feed(make(), [outRow(request), answer(rest)])[0]).toMatchObject({ kind: 'context.sample', autoCompactThreshold: null });
  });
});

// R1 (charter D-9 as amended 2026-10-01): the engine's remote-surface pushes and init's plugin load issues, over the R0
// fixtures recorded on the installed 2.1.287 (pass3/mods-*), and over a synthetic init (no fixture loads a broken plugin).
describe('normaliser: plugin pushes and load issues (R1)', () => {
  const pluginEvents = (events: SessionEvent[]) => events.filter((e) => e.kind.startsWith('plugin.'));
  const replay = (name: string) => {
    const n = make({ sessionId: null });
    const events: SessionEvent[] = [];
    for (const row of loadJournal('pass3', name)) for (const e of n.push(row)) events.push(SessionEventSchema.parse(e));
    return events;
  };

  it('pass3/mods-pushes: the session.start pushes before the initialize answer, the turn.complete pair after the result, in arrival order', () => {
    const events = replay('mods-pushes');
    expect(pluginEvents(events).map((e) => [e.seq, e.kind, 'text' in e ? e.text : null])).toEqual([
      [4, 'plugin.log', 'MODS_PROBE_LOG start surface=null interactive=false'],
      [5, 'plugin.status', 'MODS_PROBE_STATUS start'],
      [6, 'plugin.toast', 'MODS_PROBE_TOAST start'],
      [30, 'plugin.log', 'MODS_PROBE_LOG turn'],
      [31, 'plugin.status', 'MODS_PROBE_STATUS turn'],
    ]);
    expect(pluginEvents(events).every((e) => 'plugin' in e && e.plugin === 'mods-probe' && e.sessionId === '43dea5ed-a8db-41ca-8424-75ab7a3450a6' && e.parentToolUseId === null)).toBe(true);
    expect(only(events, 'plugin.toast')).toMatchObject([{ timeoutMs: 4000 }]);
    // the turn's log and status arrive after its result: the turn has ended, so they sit after it, not in it
    expect(kinds(events).indexOf('turn.ended')).toBeLessThan(events.findIndex((e) => e.seq === 30));
    expect(only(events, 'frame.unknown')).toEqual([]);
  });

  it('pass3/mods-consent: the invalidate a mod load sends carries its render event; the turn toast arrives too', () => {
    const events = replay('mods-consent');
    expect(only(events, 'plugin.invalidate').map((e) => [e.seq, e.event])).toEqual([[12, 'ui.render']]);
    expect(only(events, 'plugin.toast').map((e) => e.text)).toEqual(expect.arrayContaining(['MODS_PROBE_TOAST start', 'MODS_PROBE_TOAST turn']));
    expect(only(events, 'plugin.log').map((e) => e.text)).toContain("loaded from this session's mods folder");
  });

  it("a status of null or '' is the plugin's line removed; a toast without a time takes the engine's default", () => {
    const sys = (subtype: string, extra: Record<string, unknown>) => inRow({ type: 'system', subtype, plugin: 'p', session_id: 'sess-1', uuid: `u-${subtype}`, ...extra });
    const events = feed(make(), [sys('ui_status', { text: null }), sys('ui_status', {}), sys('ui_status', { text: '' }), sys('ui_toast', { text: 'hey' }), sys('ui_invalidate', {})]);
    expect(events.map((e) => [e.kind, 'text' in e ? e.text : null])).toEqual([['plugin.status', ''], ['plugin.status', ''], ['plugin.status', ''], ['plugin.toast', 'hey'], ['plugin.invalidate', null]]);
    expect(only(events, 'plugin.toast')[0]).toMatchObject({ timeoutMs: 4000 });
    expect(only(events, 'plugin.invalidate')[0]).toMatchObject({ event: null });
  });

  it("a push without its plugin is not understood: the transport's invalid_frame, never a nameless plugin line", () => {
    const events = feed(make(), [inRow({ type: 'system', subtype: 'ui_log', text: 'x', session_id: 'sess-1' })]);
    expect(events).toMatchObject([{ kind: 'error.raised', code: 'invalid_frame' }]);
  });

  it("init's plugin errors then warnings become plugin.load_issue inside the turn the init opens; 2.1.287's nulls and a child's init make none", () => {
    const issues = {
      plugin_errors: [{ plugin: 'broken@market', type: 'hook-load-failed', message: 'hooks module failed to compile' }, { plugin: 'inline[0]', type: 'path-not-found', message: 'missing', path: '/x' }],
      plugin_warnings: [{ plugin: 'shadowed@market', type: 'shadowed-folder', message: 'commands/ shadowed by the manifest' }],
    };
    const events = feed(make(), [inRow({ ...initFrame, ...issues })]);
    expect(kinds(events)).toEqual(['session.init', 'turn.started', 'plugin.load_issue', 'plugin.load_issue', 'plugin.load_issue']);
    expect(only(events, 'plugin.load_issue').map(({ plugin, level, message }) => ({ plugin, level, message }))).toEqual([
      { plugin: 'broken@market', level: 'error', message: 'hooks module failed to compile' },
      { plugin: 'inline[0]', level: 'error', message: 'missing' },
      { plugin: 'shadowed@market', level: 'warning', message: 'commands/ shadowed by the manifest' },
    ]);
    expect(kinds(feed(make(), [inRow({ ...initFrame, plugin_errors: null, plugin_warnings: null })]))).toEqual(['session.init', 'turn.started']);
    const child = feed(make(), [inRow({ ...initFrame, ...issues, parent_tool_use_id: 'toolu_parent' })]);
    expect(kinds(child)).toEqual(['session.init']);
  });

  it("a human turn's init carries its issues into that turn, after the turn opened", () => {
    const events = feed(make(), [outRow(userOut('u-1')), startedIn('u-1'), inRow({ ...initFrame, plugin_warnings: [{ plugin: 'p', type: 't', message: 'm' }] })]);
    expect(kinds(events)).toEqual(['user.message', 'command.lifecycle', 'turn.started', 'session.init', 'plugin.load_issue']);
  });
});

it('preserves API-error envelope identity and code on completed blocks', () => {
  const events = feed(make(), [inRow({
    type: 'assistant', session_id: SESSION, uuid: 'api-error-envelope', parent_tool_use_id: null,
    isApiErrorMessage: true, error: 'authentication_failed',
    message: { id: 'msg-api-error', type: 'message', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Authentication unavailable.' }], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
  })]);
  expect(only(events, 'assistant.block.complete')).toEqual([
    expect.objectContaining({ isApiErrorMessage: true, error: 'authentication_failed', block: { type: 'text', text: 'Authentication unavailable.' } }),
  ]);
});

// The live wire spells the flag `is_api_error_message` (SPEC 45's SDKAssistantMessage; pass2/auto-unrouted seq 11), the
// transcript on disk `isApiErrorMessage` (above): either marks the envelope, or a live API error reads as an answer.
it('flags the live API-error envelope as the engine sends it (pass2/auto-unrouted seq 11)', () => {
  const normalizer = make({ sessionId: null });
  const events = loadJournal('pass2', 'auto-unrouted').filter((row) => row.seq <= 12).flatMap((row) => normalizer.push(row));
  expect(only(events, 'assistant.block.complete')).toEqual([
    expect.objectContaining({ isApiErrorMessage: true, error: 'authentication_failed', model: '<synthetic>', block: { type: 'text', text: 'Failed to authenticate: OAuth session expired and could not be refreshed' } }),
  ]);
});

// E1 (residue 1's admission rule, M2 fix wave): a `maws` tools/call is mapped only when the server would serve it, on
// the same reading of the envelope (src/shared/maws/rpc.ts): a message that is not JSON-RPC 2.0 is answered -32600 and
// one whose id is neither a string nor a number is taken as a notification, so neither opens an ask nor records a
// delivery or a pane, whatever the arguments.
describe('maws tools/call admission follows the server envelope (E1)', () => {
  const ASK = { questions: [{ question: 'Proceed?', modality: 'choice', options: [{ label: 'Yes' }] }] };
  const call = (requestId: string, message: Record<string, unknown>) => inRow({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'maws', message } });
  const answer = (requestId: string, id: unknown, result: unknown) => outRow({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: { jsonrpc: '2.0', id, result } } } });
  const meta = { 'claudecode/toolUseId': 'toolu_a' };

  it('opens a well-formed ask', () => {
    const events = feed(make(), [call('r1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: ASK, _meta: meta } })]);
    expect(kinds(events)).toEqual(['maws.ask.opened']);
  });

  // P2-C3 (the P2 spec's Decision Log 35): the tool use framed under a parent before the call names a subagent's ask,
  // which opens blocking whatever its arguments said; the main conversation's and another subagent tool's do not
  it("opens a subagent's async ask as blocking, told by its tool use's frame before the call", () => {
    const toolUse = (id: string, name: string, parent: string | null) => inRow({ type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', model: 'm', content: [{ type: 'tool_use', id, name, input: {} }] }, parent_tool_use_id: parent, session_id: 'sess-1', uuid: `a-${id}` });
    const ask = (requestId: string, toolUseId: string) => call(requestId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { ...ASK, blocking: false }, _meta: { 'claudecode/toolUseId': toolUseId } } });
    const n = make();
    const events = feed(n, [
      toolUse('toolu_sub', 'mcp__maws__ask', 'toolu_agent'), ask('r1', 'toolu_sub'),
      toolUse('toolu_main', 'mcp__maws__ask', null), ask('r2', 'toolu_main'),
      toolUse('toolu_bash', 'Bash', 'toolu_agent'),
      ask('r3', 'toolu_unseen'), // no frame named it: as today
    ]);
    expect(only(events, 'maws.ask.opened').map((e) => [e.askId, e.blocking])).toEqual([['toolu_sub', true], ['toolu_main', false], ['toolu_unseen', false]]);
    expect([n.fromSubagent('toolu_sub' as ToolUseId), n.fromSubagent('toolu_main' as ToolUseId), n.fromSubagent('toolu_bash' as ToolUseId), n.fromSubagent(null)]).toEqual([true, false, false, false]);
  });

  it('opens no ask for a message that is not JSON-RPC 2.0, nor for an id that is neither a string nor a number', () => {
    const events = feed(make(), [
      call('r1', { jsonrpc: '1.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: ASK, _meta: meta } }),
      call('r2', { jsonrpc: '2.0', id: { n: 2 }, method: 'tools/call', params: { name: 'ask', arguments: ASK, _meta: meta } }),
      call('r3', { jsonrpc: '2.0', id: null, method: 'tools/call', params: { name: 'ask', arguments: { ...ASK, blocking: false }, _meta: meta } }),
      metaRow({ event: 'maws_ask_cancelled', askId: 'toolu_a', toolUseId: 'toolu_a', reason: 'exit' }),
    ]);
    expect(events.filter((e) => e.kind.startsWith('maws.'))).toEqual([]);
  });

  // Board ticket 420 (the tool-choice plan's §D): the normaliser admits a call as records are read, `blocking` optional, so
  // a live call that leaves it out opens its ask (waiting, as a record without it did) and the host refuses it. An error
  // answer takes an open ask out of the open set, as one refused for quoting a grant (board ticket 711) is: nothing later
  // is matched to it. An answer that is no error leaves it open, as before.
  it('opens an ask with no blocking as one that waits, and takes a refused ask out of the open set', () => {
    const n = make();
    const refusal = (text: string) => ({ content: [{ type: 'text', text }], isError: true });
    const later = (askId: string) => [
      metaRow({ event: 'maws_ask_answered', askId, toolUseId: askId, answers: [{ id: 'q1', question: 'Proceed?', status: 'answered', value: ['Yes'] }] }),
      metaRow({ event: 'maws_ask_cancelled', askId, toolUseId: askId, reason: 'exit' }),
    ];
    const events = feed(n, [
      call('r1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: ASK, _meta: { 'claudecode/toolUseId': 'toolu_none' } } }),
      answer('r1', 1, refusal('ask: pass blocking: false to keep working while the user answers, or blocking: true to wait for the answers.')),
      ...later('toolu_none'),
      call('r2', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask', arguments: { ...ASK, blocking: false }, _meta: { 'claudecode/toolUseId': 'toolu_grant' } } }),
      answer('r2', 2, refusal('An ask may not quote a permission grant. Ask the question in your own words.')),
      ...later('toolu_grant'),
      call('r3', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ask', arguments: { ...ASK, blocking: false }, _meta: { 'claudecode/toolUseId': 'toolu_async' } } }),
      answer('r3', 3, { content: [{ type: 'text', text: JSON.stringify({ status: 'asked', askId: 'toolu_async' }) }] }),
      ...later('toolu_async'),
    ]);
    expect(events.filter((e) => e.kind.startsWith('maws.')).map((e) => [e.kind, (e as { askId?: string }).askId, (e as { blocking?: boolean }).blocking])).toEqual([
      ['maws.ask.opened', 'toolu_none', true],
      ['maws.ask.opened', 'toolu_grant', false],
      ['maws.ask.opened', 'toolu_async', false],
      ['maws.ask.answered', 'toolu_async', undefined],
    ]);
  });

  it('records no delivery and no pane for a send_file or show_pane outside the envelope, even when an answer follows', () => {
    const delivered = { content: [{ type: 'text', text: JSON.stringify({ status: 'delivered', deliverables: [{ id: 'd1', path: '/w/a.txt', name: 'a.txt' }] }) }] };
    const shown = { content: [{ type: 'text', text: JSON.stringify({ status: 'shown', pane: 'terminal', opened: { kind: 'panel-tool', toolId: 'terminal', tabId: 't', title: 'Terminal' } }) }] };
    const events = feed(make(), [
      call('r1', { jsonrpc: '1.0', id: 1, method: 'tools/call', params: { name: 'send_file', arguments: { files: ['a.txt'] } } }),
      answer('r1', 1, delivered),
      call('r2', { jsonrpc: '2.0', id: true, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'terminal' } } }),
      answer('r2', 0, shown),
      call('r3', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'terminal' } } }),
      answer('r3', 3, shown),
    ]);
    expect(kinds(events.filter((e) => e.kind.startsWith('maws.')))).toEqual(['maws.pane.shown']); // the well-formed one alone
  });

  // U12a (M1; Interfaces §H): a browser answer's `page` and `note` are the agent's to read; the journaled event keeps its shape
  it('maps a show_pane result that carries page and note to maws.pane.shown of the same shape as before', () => {
    const opened = { kind: 'panel-tool', toolId: 'browser', tabId: 'browser:1', title: 'Browser' };
    const result = { content: [{ type: 'text', text: JSON.stringify({ status: 'shown', pane: 'browser', opened, page: 'kept', note: 'The user is using this tab.' }) }] };
    const events = feed(make(), [
      call('r1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_pane', arguments: { pane: 'browser', target: 'https://a.test/' }, _meta: meta } }),
      answer('r1', 1, result),
    ]);
    expect(only(events, 'maws.pane.shown')).toEqual([
      expect.objectContaining({ kind: 'maws.pane.shown', toolUseId: 'toolu_a', requestId: 'r1', pane: 'browser', target: 'https://a.test/', opened, error: null }),
    ]);
    expect(Object.keys(only(events, 'maws.pane.shown')[0]!)).not.toContain('page');
    expect(Object.keys(only(events, 'maws.pane.shown')[0]!)).not.toContain('note');
  });
});

// UX wave U6d (O-44; the execution document's Interfaces §C): `show_pane` no longer takes the `artifact` pane, and a
// journal is still read with the pane list it was written under. Each journal below is one call's frames (the tool use,
// the `tools/call`, the host's answer, the tool result) and the whole list of events it yields is compared: an earlier
// build's call answered `shown` and answered with an error, this build's call answered with the refusal, and the forms
// that yield no pane event. Each case fails when either of the normaliser's two gates (the admission at the call, the read
// at the answer) parses with the execution schema in place of the recorded one.
describe('maws.pane.shown for the artifact pane, from journals of every build (UX wave U6d)', () => {
  const TOOL_USE = 'toolu_pane';
  const ARTIFACT = '0b9c7d2e-4f1a-4e3b-9c6d-8a7f5e4d3c2b';
  // the host's refusal as this build's journals hold it
  const RETIRED = 'show_pane: MAWS no longer opens an artifact for the user. Name it in your message as a Markdown link, [its title](maws-artifact:<artifactId>), and the user opens it with a click.';
  const OPENED = { kind: 'panel-tool', toolId: 'artifacts', tabId: 'artifacts:app-1', title: 'Artifacts' };
  const shownText = JSON.stringify({ status: 'shown', pane: 'artifact', opened: OPENED }, null, 2);

  const journal = (args: Record<string, unknown>, answer: { text: string; isError: boolean }) => [
    inRow({ type: 'assistant', message: { id: 'msg_pane', role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: TOOL_USE, name: 'mcp__maws__show_pane', input: args }] }, parent_tool_use_id: null, session_id: 'sess-1', uuid: 'a-pane' }),
    inRow({ type: 'control_request', request_id: 'r-pane', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'show_pane', arguments: args, _meta: { 'claudecode/toolUseId': TOOL_USE } } } } }),
    outRow({ type: 'control_response', response: { subtype: 'success', request_id: 'r-pane', response: { mcp_response: { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: answer.text }], ...(answer.isError && { isError: true }) } } } } }),
    answer.isError
      ? inRow({ type: 'user', uuid: 'u-pane', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: TOOL_USE, content: answer.text, is_error: true }] }, tool_use_result: `Error: ${answer.text}` })
      : inRow({ type: 'user', uuid: 'u-pane', session_id: 'sess-1', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: TOOL_USE, content: [{ type: 'text', text: answer.text }] }] }, tool_use_result: [{ type: 'text', text: answer.text }] }),
  ];

  // The events of a journal above, in order: the call's rows, and the pane event when one is expected.
  const envelope = (seq: number, index: number) => ({ id: `app-1:LAUNCH01:${seq}:${index}`, sessionId: SESSION, at: AT, seq, agentId: null, parentToolUseId: null });
  const expected = (args: Record<string, unknown>, answer: { text: string; isError: boolean }, pane: { target: string | null; opened: unknown; error: string | null } | null) => [
    { ...envelope(1, 0), kind: 'assistant.block.complete', messageUuid: 'a-pane', apiMessageId: 'msg_pane', blockIndex: 0, block: { type: 'tool_use', id: TOOL_USE, name: 'mcp__maws__show_pane', input: args }, model: 'm', supersedes: [], aborted: false, userMessageUuids: [] },
    { ...envelope(1, 1), kind: 'tool.use', toolUseId: TOOL_USE, toolName: 'mcp__maws__show_pane', input: args, apiMessageId: 'msg_pane', messageUuid: 'a-pane' },
    ...(pane === null ? [] : [{ ...envelope(3, 0), kind: 'maws.pane.shown', toolUseId: TOOL_USE, requestId: 'r-pane', pane: 'artifact', ...pane }]),
    {
      ...envelope(4, 0), kind: 'tool.result', toolUseId: TOOL_USE, content: answer.isError ? answer.text : [{ type: 'text', text: answer.text }], isError: answer.isError,
      structured: answer.isError ? `Error: ${answer.text}` : [{ type: 'text', text: answer.text }], spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: 'u-pane',
    },
  ];
  const normalise = (args: Record<string, unknown>, answer: { text: string; isError: boolean }) => feed(make(), journal(args, answer));

  it("reads an earlier build's call for the artifact pane, with a target and an at, answered shown", () => {
    const args = { pane: 'artifact', target: ARTIFACT, at: { tab: 't2', block: 'b7' } };
    const answer = { text: shownText, isError: false };
    expect(normalise(args, answer)).toEqual(expected(args, answer, { target: ARTIFACT, opened: OPENED, error: null }));
  });

  it("reads an earlier build's call for the artifact pane answered with an error", () => {
    const args = { pane: 'artifact', target: 'launch-plan', at: { version: 2 } };
    const answer = { text: 'show_pane: no artifact "launch-plan" in this session', isError: true };
    expect(normalise(args, answer)).toEqual(expected(args, answer, { target: 'launch-plan', opened: null, error: answer.text }));
  });

  it("reads this build's call for the artifact pane answered with the refusal", () => {
    const args = { pane: 'artifact', target: ARTIFACT, at: { slide: 's3' } };
    const answer = { text: RETIRED, isError: true };
    expect(normalise(args, answer)).toEqual(expected(args, answer, { target: ARTIFACT, opened: null, error: RETIRED }));
  });

  it('yields no pane event for the artifact pane with a line, nor for an at on another pane', () => {
    const line = { pane: 'artifact', target: ARTIFACT, line: 3 };
    const refused = { text: RETIRED, isError: true };
    expect(normalise(line, refused)).toEqual(expected(line, refused, null));
    const at = { pane: 'terminal', at: { slide: 's3' } };
    const invalid = { text: 'show_pane: invalid arguments: at: at is for the artifact pane only', isError: true };
    expect(normalise(at, invalid)).toEqual(expected(at, invalid, null));
  });
});

// E7 start: a message from another session, beside the user.message that carries it (E7 execution document, Design §4,
// over M0's recorded frames: pass3/e7-peer-a and e7-peer-b; C8b's hand-back: test/fixtures/engine/handback-pointer)
describe('peer messages (E7)', () => {
  const replay = (rows: JournalRow[]) => {
    const n = make({ sessionId: null });
    return rows.flatMap((row) => n.push(row).map((event) => SessionEventSchema.parse(event)));
  };
  const peerA = replay(loadJournal('pass3', 'e7-peer-a'));

  it('emits peer.message right after the peer user.message of an idle delivery, the same row and uuid', () => {
    const at = peerA.findIndex((e) => e.kind === 'user.message' && e.seq === 73);
    expect(peerA[at]).toMatchObject({ kind: 'user.message', origin: 'peer', isSynthetic: true });
    expect(peerA[at + 1]).toMatchObject({
      kind: 'peer.message', seq: 73, agentId: null, parentToolUseId: null, messageUuid: 'c2291cea-3cc9-4f6d-bdec-321a085cc0f7', from: 'uds:/tmp/cc-socks/10562.sock',
      fromSession: null, fromName: 'repo-b-gen1il-79', fromMode: 'prompting', fromPlugin: null, hopChain: [], text: 'E7 probe: hello from B', midTurn: false, lineage: 'peer', replyable: true,
    });
  });

  it('emits it for the bare envelope delivered mid-turn, and nowhere else in the session', () => {
    expect(only(peerA, 'peer.message').map((e) => [e.seq, e.midTurn, e.text])).toEqual([[73, false, 'E7 probe: hello from B'], [258, true, 'E7 probe: second message while you work']]);
    expect(only(peerA, 'subagent.message')).toEqual([]);
  });

  it("fills the hop chain from the frame's origin", () => {
    const peerB = replay(loadJournal('pass3', 'e7-peer-b'));
    expect(only(peerB, 'peer.message').map((e) => [e.seq, e.hopChain])).toEqual([[106, ['b4a75fd9e01cdb83eea3f9ee']], [142, []]]);
  });

  it("emits subagent.message for an in-process agent's hand-back", () => {
    const events = replay(loadEngineJournal('handback-pointer'));
    const at = events.findIndex((e) => e.kind === 'user.message' && e.seq === 207);
    expect(events[at + 1]).toMatchObject({ kind: 'subagent.message', seq: 207, direction: 'from_child', fromAgentId: 'a6a89722837fede78', toAgentId: null });
    expect(only(events, 'peer.message')).toEqual([]);
  });

  it('emits nothing beside a peer frame whose text is no envelope', () => {
    const frame = { type: 'user', uuid: 'p-1', session_id: 'sess-1', isReplay: true, isSynthetic: true, message: { role: 'user', content: 'plain words' }, origin: { kind: 'peer', from: 'uds:/x.sock' } };
    expect(kinds(feed(make(), [inRow(frame)]))).toEqual(['user.message']);
  });
});
// E7 end

// E4c start (E4c execution document, Design §10; Task 1.4): `maws.browser.action` from the host's answer to an admitted
// browser tool call, so a journal rebuild reproduces the row's facts (tab, target, URL, title, ms, deliverable, waits,
// error); a refused call, and a call the engine withdrew (never answered), yield nothing.
describe('maws.browser.action (E4c)', () => {
  const TAB = 'b_0123456789ab';
  const UUID = '6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
  const page = { status: 'ok', tabId: TAB, url: 'http://127.0.0.1:17391/form.html', title: 'E4c order form', ms: 42 };
  let n = 0;
  const pair = (name: string, args: unknown, content: unknown[], isError = false, toolUseId: string | null = `toolu_${n + 1}`) => {
    const requestId = `r${++n}`;
    const params = { name, arguments: args, ...(toolUseId !== null && { _meta: { 'claudecode/toolUseId': toolUseId } }) };
    return [
      inRow({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: n, method: 'tools/call', params } } }),
      outRow({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: { jsonrpc: '2.0', id: n, result: { content, ...(isError && { isError: true }) } } } } }),
    ];
  };
  const json = (value: unknown) => ({ type: 'text', text: JSON.stringify(value, null, 2) });
  const none = { deliverableId: null, error: null, waitedFor: null, waitedMs: null };

  it('maps each tool’s answer: action, tab, target, page and timing from the call and the first JSON block', () => {
    n = 0;
    const summary = { tabId: TAB, url: page.url, title: page.title, selected: true, loaded: true, control: 'agent', owner: 'self' };
    const header = { ...page, root: 'main', rootMatches: 1, chars: 120, lines: 4, refs: 3, truncated: false, omitted: null };
    const shot = { ...page, deliverableId: UUID, path: `/u/deliverables/app-1/screenshots/${UUID}.png`, width: 1, height: 1, bytes: 9, mimeType: 'image/png', target: null, fullPage: true };
    const rows = [
      ...pair('browser_tabs', { action: 'open', url: page.url }, [json({ status: 'ok', action: 'open', tabId: TAB, url: page.url, title: page.title, tabs: [summary], ms: 120 })]),
      ...pair('browser_tabs', { action: 'list' }, [json({ status: 'ok', action: 'list', tabId: null, url: null, title: null, tabs: [summary], ms: 1 })]),
      ...pair('browser_navigate', { tabId: TAB, url: 'back' }, [json({ ...page, waitedFor: null, waitedMs: null })]),
      ...pair('browser_navigate', { tabId: TAB, url: page.url }, [json({ ...page, waitedFor: null, waitedMs: null })]),
      ...pair('browser_snapshot', { tabId: TAB, root: 'main' }, [json(header), { type: 'text', text: '- main [ref=e1]' }]),
      ...pair('browser_act', { tabId: TAB, action: 'click', target: 'e12' }, [json({ ...page, action: 'click', target: { ref: 'e12', role: 'button', name: 'Submit' }, navigated: true, waitedFor: 'human', waitedMs: 3012 })]),
      ...pair('browser_act', { tabId: TAB, action: 'fill', target: { css: '#name', role: 'textbox' }, value: 'Ada' }, [json({ ...page, action: 'fill', target: { css: '#name', role: 'textbox', matches: 1 }, navigated: false, waitedFor: null, waitedMs: null })]),
      ...pair('browser_eval', { tabId: TAB, expression: 'document.title' }, [json({ ...page, value: 'E4c order form', truncated: false })]),
      ...pair('browser_screenshot', { tabId: TAB, fullPage: true }, [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }, json(shot)]),
      ...pair('browser_screenshot', { tabId: TAB, target: { css: '#reference' } }, [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }, json({ ...shot, target: { css: '#reference', matches: 1 }, fullPage: false })], false, null),
    ];
    const events = only(feed(make(), rows), 'maws.browser.action');
    const at = { url: page.url, title: page.title, ms: 42 };
    expect(events.map(({ kind, toolUseId, requestId, tool, action, tabId, target, url, title, ms, deliverableId, error, waitedFor, waitedMs }) => ({ kind, toolUseId, requestId, tool, action, tabId, target, url, title, ms, deliverableId, error, waitedFor, waitedMs }))).toEqual([
      { kind: 'maws.browser.action', toolUseId: 'toolu_1', requestId: 'r1', tool: 'browser_tabs', action: 'open', tabId: TAB, target: page.url, ...at, ms: 120, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_2', requestId: 'r2', tool: 'browser_tabs', action: 'list', tabId: null, target: null, url: null, title: null, ms: 1, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_3', requestId: 'r3', tool: 'browser_navigate', action: 'back', tabId: TAB, target: null, ...at, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_4', requestId: 'r4', tool: 'browser_navigate', action: 'url', tabId: TAB, target: page.url, ...at, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_5', requestId: 'r5', tool: 'browser_snapshot', action: 'snapshot', tabId: TAB, target: 'main', ...at, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_6', requestId: 'r6', tool: 'browser_act', action: 'click', tabId: TAB, target: 'e12', ...at, ...none, waitedFor: 'human', waitedMs: 3012 },
      { kind: 'maws.browser.action', toolUseId: 'toolu_7', requestId: 'r7', tool: 'browser_act', action: 'fill', tabId: TAB, target: '#name', ...at, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_8', requestId: 'r8', tool: 'browser_eval', action: 'eval', tabId: TAB, target: null, ...at, ...none },
      { kind: 'maws.browser.action', toolUseId: 'toolu_9', requestId: 'r9', tool: 'browser_screenshot', action: 'screenshot', tabId: TAB, target: 'fullPage', ...at, ...none, deliverableId: UUID },
      { kind: 'maws.browser.action', toolUseId: null, requestId: 'r10', tool: 'browser_screenshot', action: 'screenshot', tabId: TAB, target: '#reference', ...at, ...none, deliverableId: UUID },
    ]);
    // a rebuild of the same rows reproduces every event
    expect(only(feed(make(), rows), 'maws.browser.action')).toEqual(events);
  });

  it('maps an error answer with its text, the tab and target from the call; a screenshot without a target is the page', () => {
    n = 0;
    const refusal = `browser_screenshot: no tab "${TAB}" in this session; call browser_tabs {action: "list"}`;
    const events = only(feed(make(), pair('browser_screenshot', { tabId: TAB }, [{ type: 'text', text: refusal }], true)), 'maws.browser.action');
    expect(events).toMatchObject([{ tool: 'browser_screenshot', action: 'screenshot', tabId: TAB, target: 'page', url: null, title: null, ms: null, deliverableId: null, error: refusal, waitedFor: null, waitedMs: null }]);
  });

  it('yields nothing for a refused call, a malformed success, or a call the engine withdrew', () => {
    n = 0;
    const events = feed(make(), [
      ...pair('browser_tabs', { action: 'open' }, [{ type: 'text', text: 'browser_tabs: invalid arguments: url: open needs a url' }], true), // refused at admission
      ...pair('browser_act', { tabId: TAB, action: 'click', target: 'e1' }, [json({ status: 'ok' })]), // not the tool's result
      pair('browser_eval', { tabId: TAB, expression: '1' }, [])[0]!, // withdrawn: no answer row
      inRow({ type: 'control_cancel_request', request_id: `r${n}` }),
    ]);
    expect(events.filter((e) => e.kind.startsWith('maws.'))).toEqual([]);
  });
});
// E4c end

// P2-C start (2026-10-09; the P2-C document, Design §6): the host queue's `meta queue` rows of a prompt's transitions are
// `queue.transition` events, the ids and a drop's reason as the row names them; its pause and resume rows stay silent.
describe('queue.transition (P2-C)', () => {
  it('maps each transition row to one event, and the pause and resume rows to none', () => {
    const events = feed(make(), [
      metaRow({ event: 'queue', action: 'release', trigger: 'send', queueId: 'q-1', messageUuid: 'u-1' }),
      metaRow({ event: 'queue', action: 'pause', reason: 'refused' }),
      metaRow({ event: 'queue', action: 'drop', queueId: 'q-1', messageUuid: 'u-1', reason: 'refused' }),
      metaRow({ event: 'queue', action: 'withdraw', messageUuid: 'u-2' }),
      metaRow({ event: 'queue', action: 'hold', queueId: 'q-2', messageUuid: 'u-2' }),
      metaRow({ event: 'queue', action: 'remove', queueId: 'q-2' }),
      metaRow({ event: 'queue', action: 'resume', reason: 'user' }),
    ]);
    expect(kinds(events)).toEqual(['queue.transition', 'queue.transition', 'queue.transition', 'queue.transition', 'queue.transition']);
    expect(only(events, 'queue.transition').map(({ action, queueId, messageUuid, reason, seq }) => ({ action, queueId, messageUuid, reason, seq }))).toEqual([
      { action: 'release', queueId: 'q-1', messageUuid: 'u-1', reason: null, seq: 1 },
      { action: 'drop', queueId: 'q-1', messageUuid: 'u-1', reason: 'refused', seq: 3 },
      { action: 'withdraw', queueId: null, messageUuid: 'u-2', reason: null, seq: 4 },
      { action: 'hold', queueId: 'q-2', messageUuid: 'u-2', reason: null, seq: 5 },
      { action: 'remove', queueId: 'q-2', messageUuid: null, reason: null, seq: 6 },
    ]);
    expect(events[0]).toMatchObject({ id: 'app-1:LAUNCH01:1:0', at: AT, parentToolUseId: null, agentId: null });
  });

  it('reads every recorded release row of a probe fixture as a transition naming its entry and prompt', () => {
    const rows = loadJournal('pass3', 'steer-next-cancelled');
    const n = make();
    const events = rows.flatMap((row) => n.push(row));
    const releases = rows.filter((r) => r.direction === 'meta' && (r.frame as { event?: string }).event === 'queue' && (r.frame as { action?: string }).action === 'release');
    expect(releases.length).toBeGreaterThan(0);
    expect(only(events, 'queue.transition').map(({ action, queueId, messageUuid, seq }) => ({ action, queueId, messageUuid, seq }))).toEqual(
      releases.map((r) => ({ action: 'release', queueId: (r.frame as { queueId: string }).queueId, messageUuid: (r.frame as { messageUuid: string }).messageUuid, seq: r.seq })),
    );
  });
});
// P2-C end

// P5 O16 M3 (D23; holder design §3.3): a gap's reseed. The transcript records the journal's `meta transcript_reseed`
// carries yield the events the disk reader maps them to, with this row's ids and seq, marked `reseeded`; the same message
// read later from the stream (by its uuid) yields nothing again; a rebuild from the journal reproduces both.
describe('a gap reseeded from the transcript', () => {
  const message = (content: unknown[]) => ({ id: 'msg_9', model: 'claude-sonnet-5', role: 'assistant', content });
  const rows = [
    { type: 'user', uuid: 'u-9', parentUuid: 'a-8', timestamp: '2026-09-28T10:01:00.000Z', sessionId: 'sess-1', message: { role: 'user', content: 'go on' } },
    { type: 'assistant', uuid: 'a-9', parentUuid: 'u-9', timestamp: '2026-09-28T10:01:02.000Z', sessionId: 'sess-1', message: message([{ type: 'text', text: 'carried on' }]) },
  ];

  it('maps each record to the disk reader\'s events, ids and seq the row\'s, reseeded; the stream\'s copy of a reseeded message yields nothing', () => {
    const n = make();
    const events = feed(n, [metaRow({ event: 'transcript_reseed', rows })], 7);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.reseeded === true && e.seq === 7)).toBe(true);
    expect(events.map((e) => e.id)).toEqual(events.map((_, i) => `app-1:LAUNCH01:7:${i}`));
    expect(only(events, 'assistant.block.complete').map((e) => e.block)).toContainEqual(expect.objectContaining({ type: 'text', text: 'carried on' }));
    expect(only(events, 'assistant.block.complete')[0]!.at).toBe('2026-09-28T10:01:02.000Z');
    const again = feed(n, [inRow({ type: 'assistant', uuid: 'a-9', session_id: 'sess-1', parent_tool_use_id: null, message: { ...message([{ type: 'text', text: 'carried on' }]), stop_reason: 'end_turn', usage: {} } })], 8);
    expect(again).toEqual([]);
    const rebuilt = feed(make(), [metaRow({ event: 'transcript_reseed', rows })], 7);
    expect(rebuilt).toEqual(events);
  });

  // M3a fix wave 1 (review finding 6): a message the reseed restored whole streams nothing more; the stream events of
  // it that survived the gap (by its API message id, whether its start came before the gap or after) are dropped, and
  // a record a second reseed carries again yields nothing twice
  it('drops the surviving stream events of a message the reseed restored whole, and never emits a reseeded record twice', () => {
    const stream = (event: unknown) => inRow({ type: 'stream_event', uuid: `s-${JSON.stringify(event).length}`, session_id: 'sess-1', parent_tool_use_id: null, event });
    const start = stream({ type: 'message_start', message: { id: 'msg_9', role: 'assistant', model: 'claude-sonnet-5', content: [], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } } });
    const block = stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    const delta = stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'carried on' } });
    const after = make();
    feed(after, [metaRow({ event: 'transcript_reseed', rows })], 7);
    expect(feed(after, [start, block, delta], 8)).toEqual([]);
    const before = make();
    feed(before, [start, block], 1);
    feed(before, [metaRow({ event: 'transcript_reseed', rows })], 3);
    expect(feed(before, [delta], 4)).toEqual([]);
    expect(feed(before, [metaRow({ event: 'transcript_reseed', rows })], 5)).toEqual([]);
    const other = make(); // another message's deltas still stream
    feed(other, [metaRow({ event: 'transcript_reseed', rows })], 1);
    const otherStart = stream({ type: 'message_start', message: { id: 'msg_10', role: 'assistant', model: 'claude-sonnet-5', content: [], stop_reason: null, usage: { input_tokens: 0, output_tokens: 0 } } });
    expect(only(feed(other, [otherStart, block, delta], 2), 'assistant.block.delta')).toHaveLength(1);
  });
});

// The UX wave's U8b, M5 decision 1: who started a task. The engine names a subagent's shell's and monitor's starter on
// `task_started` (`owned_by_subagent`, `parent_task_id`) and on each `background_tasks_changed` entry (`parent_task_id`),
// and neither key for the main loop's (pass3/uxwave/uxwave-subagent-tasks-nodelay: the agent at seq 41, its shell at 75
// and 76, the main loop's shell at 176 and 177; findings-uxwave-U8-subagent-tasks.txt (b)).
describe('normaliser: a task’s starter', () => {
  const AGENT = 'ab2a8ea9925ee4d69';
  const events = () => {
    const n = make();
    return loadJournal('pass3', 'uxwave/uxwave-subagent-tasks-nodelay').flatMap((row) => n.push(row));
  };
  const at = (list: SessionEvent[], seq: number) => list.filter((e) => e.seq === seq);

  it('carries a subagent’s shell’s starter on task.started, and none for the main loop’s shell or an agent', () => {
    const list = events();
    for (const e of list) SessionEventSchema.parse(e);
    expect(at(list, 76)).toMatchObject([{ kind: 'task.started', taskId: 'brqab7ydc', parentTaskId: AGENT }]);
    expect(at(list, 177)).toMatchObject([{ kind: 'task.started', taskId: 'bfg1i3ud3' }]);
    expect(at(list, 177)[0]).not.toHaveProperty('parentTaskId');
    expect(at(list, 41)[0]).toMatchObject({ kind: 'subagent.started', taskId: AGENT });
    expect(at(list, 41)[0]).not.toHaveProperty('parentTaskId');
  });

  it('carries each listed task’s starter on tasks.snapshot, and none where the entry names none', () => {
    const list = events();
    expect(at(list, 75)).toEqual([expect.objectContaining({
      kind: 'tasks.snapshot',
      tasks: [
        { taskId: AGENT, taskType: 'local_agent', description: 'Run background sleep command', ambient: false },
        { taskId: 'brqab7ydc', taskType: 'local_bash', description: 'Sleep 30 seconds then print marker', ambient: false, parentTaskId: AGENT },
      ],
    })]);
  });
});

describe('normaliser: live subagent relayed messages and replies (doperpowers #852)', () => {
  it('emits notice.posted with relayed on main when a subagent message tool call succeeds, ignores errors, and maps to_human_reply meta', () => {
    const n = make();
    const out: SessionEvent[] = [];
    const push = (row: JournalRow) => out.push(...n.push(row));
    let seq = 1;
    const stdout = (frame: Record<string, unknown>): JournalRow => ({ seq: seq++, direction: 'in', at: '2026-12-13T10:00:00.000Z', frame });
    const meta = (frame: Record<string, unknown>): JournalRow => ({ seq: seq++, direction: 'meta', at: '2026-12-13T10:00:01.000Z', frame });

    // Main spawns a subagent via Agent tool_use + task_started
    const usage = { input_tokens: 1, output_tokens: 1 };
    push(stdout({
      type: 'assistant',
      session_id: 's1',
      parent_tool_use_id: null,
      uuid: 'a-spawn',
      message: { id: 'msg-spawn', role: 'assistant', model: 'claude', stop_reason: null, usage, content: [{ type: 'tool_use', id: 'toolu_spawn', name: 'Agent', input: { description: 'Review diff', subagent_type: 'reviewer', prompt: 'go' } }] },
    }));
    push(stdout({ type: 'system', session_id: 's1', subtype: 'task_started', task_id: 'agent-1', tool_use_id: 'toolu_spawn', description: 'Review diff', task_type: 'local_agent' }));

    // Subagent makes two parallel mcp__to-human__message calls resolved in the same user frame
    push(stdout({
      type: 'assistant',
      session_id: 's1',
      uuid: 'sub-a1',
      parent_tool_use_id: 'toolu_spawn',
      message: {
        id: 'msg-sub1',
        role: 'assistant',
        model: 'claude',
        stop_reason: null,
        usage,
        content: [
          { type: 'tool_use', id: 'toolu_msg1', name: 'mcp__to-human__message', input: { text: 'Found a race condition.' } },
          { type: 'tool_use', id: 'toolu_msg1b', name: 'mcp__to-human__message', input: { text: 'Second finding.' } },
        ],
      },
    }));
    push(stdout({
      type: 'user',
      session_id: 's1',
      uuid: 'sub-r1',
      parent_tool_use_id: 'toolu_spawn',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_msg1', content: 'Sent.' },
          { type: 'tool_result', tool_use_id: 'toolu_msg1b', content: 'Sent.' },
        ],
      },
    }));

    // Subagent calls mcp__to-human__message and fails -> must NOT emit relayed
    push(stdout({
      type: 'assistant',
      session_id: 's1',
      uuid: 'sub-a2',
      parent_tool_use_id: 'toolu_spawn',
      message: { id: 'msg-sub2', role: 'assistant', model: 'claude', stop_reason: null, usage, content: [{ type: 'tool_use', id: 'toolu_msg2', name: 'mcp__to-human__message', input: { text: 'Denied message.' } }] },
    }));
    push(stdout({
      type: 'user',
      session_id: 's1',
      uuid: 'sub-r2',
      parent_tool_use_id: 'toolu_spawn',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_msg2', is_error: true, content: 'denied' }] },
    }));

    // Human replies via Desktop -> meta to_human_reply
    push(meta({ event: 'to_human_reply', messageUuid: 'rep-1', to: 'Review diff', agentId: 'agent-1', replyTo: 'toolu_msg1', text: 'Please fix it.' }));

    for (const e of out) SessionEventSchema.parse(e);
    const notices = out.filter((e): e is Extract<SessionEvent, { kind: 'notice.posted' }> => e.kind === 'notice.posted');
    expect(notices).toEqual([
      expect.objectContaining({
        kind: 'notice.posted',
        parentToolUseId: null,
        agentId: null,
        text: 'Found a race condition.',
        key: 'to-human.relayed',
        relayed: { messageUuid: 'toolu_msg1', from: 'Review diff', agentId: 'agent-1', agentType: 'reviewer' },
      }),
      expect.objectContaining({
        kind: 'notice.posted',
        parentToolUseId: null,
        agentId: null,
        text: 'Second finding.',
        key: 'to-human.relayed',
        relayed: { messageUuid: 'toolu_msg1b', from: 'Review diff', agentId: 'agent-1', agentType: 'reviewer' },
      }),
      expect.objectContaining({
        kind: 'notice.posted',
        parentToolUseId: null,
        agentId: null,
        text: 'Please fix it.',
        key: 'to-human.reply',
        subagentReply: { messageUuid: 'rep-1', to: 'Review diff', agentId: 'agent-1', replyTo: 'toolu_msg1' },
      }),
    ]);
  });
});

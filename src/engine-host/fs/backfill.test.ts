import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import type { AgentId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { AgentMetaSchema, currentChain, parseTranscriptRecord, type TranscriptRecord } from '@shared/wire/transcript';
import { FIXTURE_DIR, loadEngineJournal, loadJournal, loadSyntheticTranscript, loadTranscript, loadTranscriptFixture, loadUxwaveTranscript } from '../../../test/support/fixtures';
import { Normalizer } from '../normalizer'; // E7
import { bashEcho } from '@shared/engine/host-prompts'; // ticket 733a
import { recordedReceiptRecord } from '../../../test/support/agents-events';
import { createBackfillContext, endedByExit, recordToEvents, SPILL_MARKER, startsTurn, type BackfillContext, type SubagentLookup } from './backfill';
import { mapSystemFrame } from '../normalizer-system';

const SESSION = 'S' as SessionId;
const SIDECAR_DIR = join(FIXTURE_DIR, 'subagent-sidecars');
const SIDECAR_IDS = ['ad286defbc77bc090', 'ae75ba6ce5d866acc'];

const rec = (record: Record<string, unknown>): TranscriptRecord => parseTranscriptRecord(record);
const at = (n: number) => `2026-09-28T10:00:${String(n).padStart(2, '0')}.000Z`;

function mapAll(records: TranscriptRecord[], ctx: BackfillContext = createBackfillContext({ sessionId: SESSION, agent: null })): SessionEvent[] {
  const events = records.flatMap((record) => recordToEvents(record, ctx));
  for (const event of events) expect(SessionEventSchema.parse(event)).toEqual(event);
  return events;
}

const kinds = (events: SessionEvent[]) => events.map((e) => e.kind);
const only = <K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) => events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);

// A lookup over the probe's sidecar fixtures, the shape M3's subagents reader will provide.
function fixtureSubagents(): SubagentLookup {
  const entries = SIDECAR_IDS.map((agentId) => {
    const meta = AgentMetaSchema.parse(JSON.parse(readFileSync(join(SIDECAR_DIR, `agent-${agentId}.meta.json`), 'utf8')));
    const first = loadTranscript(`subagent-sidecars/agent-${agentId}.jsonl`)[0];
    const prompt = (first.message as { content: unknown }).content;
    return { agentId: agentId as AgentId, meta, prompt: typeof prompt === 'string' ? prompt : null };
  });
  return { byToolUseId: (toolUseId) => entries.find((e) => e.meta.toolUseId === toolUseId) ?? null };
}

describe('transcript records map to X1 events', () => {
  it('starts the session at the first record carrying a cwd, once, with a deterministic id', () => {
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    const first = recordToEvents(rec({ type: 'attachment', uuid: 'x1', parentUuid: null, timestamp: at(0), attachment: { type: 'environment' } }), ctx);
    expect(first).toEqual([]); // no cwd yet, and attachments carry no events
    const second = recordToEvents(rec({ type: 'user', uuid: 'u1', parentUuid: 'x1', cwd: '/d', version: '2.1.283', forkedFrom: 'other', timestamp: at(1), message: { role: 'user', content: 'Hi' } }), ctx);
    expect(kinds(second)).toEqual(['session.started', 'turn.started', 'user.message']);
    expect(second[0]).toMatchObject({ id: 'session:S:started', kind: 'session.started', cwd: '/d', engineVersion: '2.1.283', resumedFrom: null, forked: true, at: at(1) });
    expect(second[1].id).toBe('u1');
    expect(second[2].id).toBe('u1#1');
    const third = recordToEvents(rec({ type: 'user', uuid: 'u2', parentUuid: 'u1', cwd: '/d', timestamp: at(2), message: { role: 'user', content: 'Again' } }), ctx);
    expect(kinds(third)).toEqual(['turn.started', 'user.message']);
    for (const event of [...first, ...second, ...third]) {
      expect(event.seq).toBeNull();
      expect(event.sessionId).toBe(SESSION);
      expect(event.agentId).toBeNull();
      expect(event.parentToolUseId).toBeNull();
    }
  });

  it('maps user text, meta text and bash-tagged text', () => {
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'Remember APPLE.' } }),
      rec({ type: 'user', uuid: 'u2', parentUuid: 'u1', isMeta: true, timestamp: at(1), message: { role: 'user', content: '<system-reminder>x</system-reminder>' } }),
      rec({ type: 'user', uuid: 'u3', parentUuid: 'u2', timestamp: at(2), message: { role: 'user', content: '<bash-input>printf OK</bash-input>' } }),
      rec({ type: 'user', uuid: 'u4', parentUuid: 'u3', timestamp: at(3), message: { role: 'user', content: '<bash-stdout>OK</bash-stdout><bash-stderr>warn</bash-stderr><bash-exit-code>3</bash-exit-code>' } }),
    ]);
    expect(kinds(events)).toEqual(['session.started', 'turn.started', 'user.message', 'user.message', 'turn.started', 'user.message', 'turn.started', 'user.message']);
    const messages = only(events, 'user.message');
    expect(messages[0]).toMatchObject({ messageUuid: 'u1', content: 'Remember APPLE.', isReplay: false, isSynthetic: false, origin: null, bash: null });
    expect(messages[1]).toMatchObject({ messageUuid: 'u2', isSynthetic: true });
    // C1's derivation rule: the tags are stripped from the content and `bash` is filled.
    expect(messages[2].bash).toEqual({ part: 'input', command: 'printf OK' });
    expect(messages[2].content).toBe('printf OK');
    expect(messages[3].bash).toEqual({ part: 'output', stdout: 'OK', stderr: 'warn', exitCode: 3 });
    expect(messages[3].content).toBe('OK\nwarn');
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['u1', 'u3', 'u4']);
  });

  // ticket 733a (Design 4): the echo MAWS writes carries its output inside pasted segments; the row is read as its command,
  // as an unframed echo is (the control), and no event holds a tag of the frame
  it('maps an echo row with its output framed as its command', () => {
    const framed = bashEcho('printf OK', '<bash-stdout>OK</bash-stdout><bash-stderr>warn</bash-stderr><bash-exit-code>3</bash-exit-code>', 'a1b2');
    expect(framed).toContain('<pasted_content id="a1b2">');
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, timestamp: at(0), message: { role: 'user', content: framed } }),
      rec({ type: 'user', uuid: 'u2', parentUuid: 'u1', timestamp: at(1), message: { role: 'user', content: '<bash-input>printf OK</bash-input>\n<bash-stdout>OK</bash-stdout><bash-stderr>warn</bash-stderr><bash-exit-code>3</bash-exit-code>' } }),
    ]);
    expect(only(events, 'user.message').map((m) => [m.bash, m.content])).toEqual([[{ part: 'input', command: 'printf OK' }, 'printf OK'], [{ part: 'input', command: 'printf OK' }, 'printf OK']]);
    expect(JSON.stringify(events)).not.toContain('pasted_content');
  });

  it('maps tool results with the spill path from the structured field, else the marker', () => {
    const spill = '/Users/new/.claude/projects/-x/e3ce/tool-results/b95u0622n.txt';
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      rec({ type: 'user', uuid: 'r1', parentUuid: 'u1', timestamp: at(1), toolUseResult: { stdout: 'x', persistedOutputPath: spill },
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Output too large (29.7KB). Full output saved to: /elsewhere/other.txt', is_error: false }] } }),
      rec({ type: 'user', uuid: 'r2', parentUuid: 'r1', timestamp: at(2),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: [{ type: 'text', text: 'Results were saved to /tmp/x/tool-results/toolu_2.json for later.' }], is_error: true }] } }),
      rec({ type: 'user', uuid: 'r3', parentUuid: 'r2', timestamp: at(3),
        message: { role: 'user', content: [{ type: 'text', text: 'and a note' }, { type: 'tool_result', tool_use_id: 'toolu_3', content: 'fine' }] } }),
    ]);
    const results = only(events, 'tool.result');
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ id: 'r1', toolUseId: 'toolu_1', isError: false, spillPath: spill, denial: null, safeguard: 'not_evaluated', messageUuid: 'r1' });
    expect(results[0].structured).toEqual({ stdout: 'x', persistedOutputPath: spill });
    expect(results[1]).toMatchObject({ toolUseId: 'toolu_2', isError: true, spillPath: '/tmp/x/tool-results/toolu_2.json', structured: null });
    expect(results[2]).toMatchObject({ toolUseId: 'toolu_3', spillPath: null });
    // A user record with text beside a tool result is also a message, and a turn.
    const tail = events.filter((e) => e.id.startsWith('r3'));
    expect(kinds(tail)).toEqual(['turn.started', 'user.message', 'tool.result']);
    expect(only(tail, 'user.message')[0].content).toEqual([{ type: 'text', text: 'and a note' }]);
    // A record that is only tool results is not a turn.
    expect(kinds(events.filter((e) => e.id.startsWith('r1')))).toEqual(['tool.result']);
  });

  it('matches the three engine spill strings and captures the path', () => {
    expect(SPILL_MARKER.exec('Output too large (29.7KB). Full output saved to: /a/b/tool-results/x.txt')?.[1]).toBe('/a/b/tool-results/x.txt');
    expect(SPILL_MARKER.exec('Results were saved to /tmp/x/r.json (12 KB)')?.[1]).toBe('/tmp/x/r.json');
    expect(SPILL_MARKER.exec('The full output was saved to: /tmp/x/out.txt.')?.[1]).toBe('/tmp/x/out.txt');
    expect(SPILL_MARKER.exec('nothing here')).toBeNull();
  });

  it('maps assistant blocks by apiBlockIndex, folding a multi-block record by index, with tool.use beside tool_use blocks', () => {
    const message = (content: unknown[]) => ({ id: 'msg_1', model: 'claude-sonnet-5', role: 'assistant', content });
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      rec({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', apiBlockIndex: 0, timestamp: at(1), message: message([{ type: 'thinking', thinking: '…' }]) }),
      rec({ type: 'assistant', uuid: 'a2', parentUuid: 'a1', apiBlockIndex: 1, timestamp: at(2), message: message([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/f' } }]) }),
      rec({ type: 'assistant', uuid: 'a3', parentUuid: 'a2', timestamp: at(3), message: message([{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }]) }),
      rec({ type: 'assistant', uuid: 'a4', parentUuid: 'a3', apiBlockIndex: 5, timestamp: at(4), message: message([{ type: 'text', text: 'five' }, { type: 'text', text: 'six' }]) }),
    ]);
    const blocks = only(events, 'assistant.block.complete');
    expect(blocks.map((b) => [b.messageUuid, b.blockIndex, b.block.type])).toEqual([
      ['a1', 0, 'thinking'], ['a2', 1, 'tool_use'], ['a3', 0, 'text'], ['a3', 1, 'text'], ['a4', 5, 'text'], ['a4', 6, 'text'],
    ]);
    expect(blocks[0]).toMatchObject({ apiMessageId: 'msg_1', model: 'claude-sonnet-5', supersedes: [], aborted: false, userMessageUuids: [] });
    expect(blocks.map((b) => b.id)).toEqual(['a1', 'a2', 'a3', 'a3#1', 'a4', 'a4#1']);
    const uses = only(events, 'tool.use');
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ id: 'a2#1', toolUseId: 'toolu_1', toolName: 'Read', input: { file_path: '/f' }, apiMessageId: 'msg_1', messageUuid: 'a2' });
    expect(kinds(events.filter((e) => e.id.startsWith('a2')))).toEqual(['assistant.block.complete', 'tool.use']);
  });

  it('maps system records: compaction, turn duration, local commands, and the rest as unknown frames', () => {
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      rec({ type: 'system', subtype: 'turn_duration', uuid: 's1', parentUuid: 'u1', durationMs: 1234, timestamp: at(1) }),
      rec({ type: 'system', subtype: 'local_command', uuid: 's2', parentUuid: 's1', content: '<command-name>/help</command-name>', timestamp: at(2) }),
      rec({ type: 'system', subtype: 'future_system_subtype', uuid: 's3', parentUuid: 's2', timestamp: at(3) }),
      rec({ type: 'system', subtype: 'compact_boundary', uuid: 's4', parentUuid: null, logicalParentUuid: 's3', compactMetadata: { trigger: 'auto', preTokens: 150000 }, timestamp: at(4) }),
      rec({ type: 'system', subtype: 'compact_boundary', uuid: 's5', parentUuid: 's4', compactMetadata: { trigger: 'manual' } }),
      rec({ type: 'mystery', uuid: 'm1', parentUuid: 's5', timestamp: at(6) }),
      rec({ type: 'attachment', uuid: 'x1', parentUuid: 'm1', attachment: { type: 'model' }, timestamp: at(7) }),
    ]);
    // UX wave U3 (the U3a document, M3): a command a terminal wrote as a `system` row is the person's command, mapped as
    // the user row of one is: its turn, its message, and the turn's end where it starts
    expect(kinds(events)).toEqual([
      'session.started', 'turn.started', 'user.message', 'turn.ended', 'turn.started', 'user.message', 'turn.ended', 'frame.unknown', 'boundary.compaction', 'boundary.compaction', 'frame.unknown',
    ]);
    const ended = only(events, 'turn.ended')[0];
    expect(ended).toMatchObject({
      id: 's1', result: 'success', isError: false, terminalReason: null, resultText: null, durationMs: 1234, numTurns: 1, costUsd: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, thinkingTokens: null },
      permissionDenials: [], errors: [], userMessageUuids: ['u1'], origin: null, resultIndex: null, isEchoReceipt: false,
    });
    expect(only(events, 'user.message')[1]).toMatchObject({ origin: null, isSynthetic: false, content: '<command-name>/help</command-name>' });
    expect(only(events, 'turn.ended')[1]).toMatchObject({ numTurns: 0, userMessageUuids: ['s2'] });
    const unknown = only(events, 'frame.unknown');
    expect(unknown[0]).toMatchObject({ id: 's3', frameType: 'transcript:system', subtype: 'future_system_subtype' });
    expect(unknown[1]).toMatchObject({ id: 'm1', frameType: 'transcript:mystery', subtype: null });
    const compactions = only(events, 'boundary.compaction');
    expect(compactions[0]).toMatchObject({ trigger: 'auto', preTokens: 150000, postTokens: null, logicalParentUuid: 's3', historical: true, at: at(4) });
    expect(compactions[1]).toMatchObject({ trigger: 'manual', preTokens: 0, logicalParentUuid: null, at: at(4) }); // no timestamp: the previous event's `at`
  });

  // The transcript keeps the `api_error` record; stdout carries only the engine's `api_retry` twin of it (the headless
  // filter drops `api_error`; 2.1.292 cli.pretty.js:191483-191484 builds the twin, `Wyn` :728815 names the error). The
  // disk record must make the event the live twin makes, so one API error is one retry row on both paths.
  it('maps an API error record to the api.retry event the live path makes from its api_retry twin', () => {
    const registry = { taskTypes: new Map(), workflowNames: new Map(), toolUseToAgent: new Map() };
    const cases = [
      { error: { message: '529 {"type":"error","error":{"type":"overloaded_error"}}', status: 529, formatted: 'Overloaded', connection: null, isNetworkDown: false, rateLimits: null, noResponse: null },
        twin: { attempt: 2, max_retries: 10, retry_delay_ms: 1234, error_status: 529, error: 'overloaded' }, retryAttempt: 2, maxRetries: 10, retryInMs: 1234 },
      { error: { message: 'Connection unavailable', formatted: 'Connection unavailable', connection: {}, isNetworkDown: true, rateLimits: null, noResponse: null },
        twin: { attempt: 1, max_retries: 3, retry_delay_ms: 1000, error_status: null, error: 'unknown' }, retryAttempt: 1, maxRetries: 3, retryInMs: 1000 },
      { error: { message: 'Too many requests', status: 429, formatted: 'Rate limited', connection: null, isNetworkDown: false, rateLimits: { rateLimitType: 'five_hour' }, noResponse: null },
        twin: { attempt: 1, max_retries: 3, retry_delay_ms: 500, error_status: 429, error: 'rate_limit' }, retryAttempt: 1, maxRetries: 3, retryInMs: 500 },
    ];
    for (const { error, twin, retryAttempt, maxRetries, retryInMs } of cases) {
      const events = mapAll([rec({ type: 'system', subtype: 'api_error', uuid: 'error', parentUuid: 'a1', timestamp: at(1), level: 'error', error, retryInMs, retryAttempt, maxRetries, source: 'request_retry' })]);
      const live = mapSystemFrame({ type: 'system', subtype: 'api_retry', ...twin }, registry);
      expect(live.payloads).toHaveLength(1);
      expect(events).toEqual([{ id: 'error', sessionId: SESSION, at: at(1), seq: null, agentId: null, parentToolUseId: null, ...live.payloads[0] }]);
    }
  });

  it('keeps an API error record without its retry counters as an unknown frame', () => {
    const events = mapAll([rec({ type: 'system', subtype: 'api_error', uuid: 'error', parentUuid: 'a1', timestamp: at(1), level: 'error', error: { message: 'x' } })]);
    expect(events).toEqual([{ id: 'error', sessionId: SESSION, at: at(1), seq: null, agentId: null, parentToolUseId: null, kind: 'frame.unknown', frameType: 'system', subtype: 'api_error' }]);
  });

  it('maps refusals from camelCase disk fields to the live retraction payloads, with absent-field defaults', () => {
    // Field names verified read-only on real records; values below are synthetic.
    const events = mapAll([
      rec({ type: 'system', subtype: 'model_refusal_fallback', uuid: 'f1', parentUuid: 'a1', timestamp: at(1), content: 'Retrying with a fallback', originalModel: 'original', fallbackModel: 'fallback', retractedMessageUuids: ['a1', 'a2'] }),
      rec({ type: 'system', subtype: 'model_refusal_no_fallback', uuid: 'f2', parentUuid: 'f1', timestamp: at(2), content: 'No fallback available', originalModel: 'original' }),
      rec({ type: 'system', subtype: 'model_refusal_fallback', uuid: 'f3', parentUuid: 'f2', timestamp: at(3) }),
      rec({ type: 'system', subtype: 'model_refusal_no_fallback', uuid: 'f4', parentUuid: 'f3', timestamp: at(4) }),
    ]);
    expect(events).toMatchObject([
      { id: 'f1', kind: 'boundary.retraction', retractedMessageUuids: ['a1', 'a2'], reason: 'Retrying with a fallback', fallbackModel: 'fallback' },
      { id: 'f2', kind: 'boundary.retraction', retractedMessageUuids: [], reason: 'No fallback available', fallbackModel: null },
      { id: 'f3', kind: 'boundary.retraction', retractedMessageUuids: [], reason: 'model refusal', fallbackModel: null },
      { id: 'f4', kind: 'boundary.retraction', retractedMessageUuids: [], reason: 'model refusal', fallbackModel: null },
    ]);
    const tasks = { taskTypes: new Map(), workflowNames: new Map(), toolUseToAgent: new Map() };
    expect(events[0]).toMatchObject(mapSystemFrame({ type: 'system', subtype: 'model_refusal_fallback', content: 'Retrying with a fallback', original_model: 'original', fallback_model: 'fallback', retracted_message_uuids: ['a1', 'a2'] }, tasks).payloads[0]);
    expect(events[1]).toMatchObject(mapSystemFrame({ type: 'system', subtype: 'model_refusal_no_fallback', content: 'No fallback available', original_model: 'original' }, tasks).payloads[0]);
  });

  it('leaves known system digests and status records silent, even with readable content', () => {
    const records = [
      { subtype: 'stop_hook_summary', hookCount: 1, hookInfos: [], hookErrors: [], hookAdditionalContext: [], preventedContinuation: false, stopReason: '', hasOutput: true },
      { subtype: 'away_summary', content: 'Synthetic recap', isMeta: true },
      { subtype: 'bridge_status', content: 'Remote control active', url: 'https://example.invalid/session', isMeta: true },
      { subtype: 'permission_retry', content: 'Synthetic permission retry', commands: ['true'], level: 'info', isMeta: true },
    ];
    expect(mapAll(records.map((record, i) => rec({ type: 'system', uuid: `s${i}`, parentUuid: 'u1', timestamp: at(i), ...record })))).toEqual([]);
  });

  // UX wave U3 (UC-2, rule 5's second pair; the U3a document, M3): a terminal's fire row is a scheduled prompt's arrival,
  // no longer a silent record: it places its line at its own row and opens the engine's turn there; the meta row after
  // it, the arrival's second carrier, makes nothing of its own and continues that turn (M3's second fix round)
  const FIRE = rec({ type: 'system', subtype: 'scheduled_task_fire', uuid: 'f1', parentUuid: 'u1', timestamp: at(1), content: 'Running scheduled task (Nov 12 9:00am)', prompt: 'Check the queue.', isMeta: false });
  const FIRE_META = rec({ type: 'user', uuid: 'm1', parentUuid: 'f1', timestamp: at(2), isMeta: true, promptSource: 'system', turnOrigin: 'scheduled', scheduledFireId: 'f1', message: { role: 'user', content: 'Check the queue.' } });
  const ANSWER = [
    rec({ type: 'assistant', uuid: 'a1', parentUuid: 'm1', timestamp: at(3), message: { id: 'msg_a1', model: 'x', content: [{ type: 'text', text: 'Queue is empty.' }] } }),
    rec({ type: 'system', subtype: 'turn_duration', uuid: 'd1', parentUuid: 'a1', timestamp: at(4), durationMs: 900 }),
  ];

  it('reads a terminal’s scheduled fire as the arrival, at its own row, in the engine’s turn it opens there', () => {
    const fired = mapAll([FIRE]);
    expect(fired.map((e) => [e.kind, e.id])).toEqual([['turn.started', 'f1'], ['user.message', 'f1#1']]);
    expect(fired[0]).toMatchObject({ userMessageUuid: 'f1', origin: 'task-notification' });
    expect(fired[1]).toMatchObject({ messageUuid: 'f1', isSynthetic: true, origin: 'task-notification', arrival: [{ class: 'schedule', prompt: 'Check the queue.' }] });
    // the same with no meta row after it: nothing waits for one
    expect(mapAll([FIRE, ANSWER[1]!]).map((e) => [e.kind, e.id])).toEqual([['turn.started', 'f1'], ['user.message', 'f1#1'], ['turn.ended', 'd1']]);
  });

  it('a fire’s meta row continues the turn its fire opened, making nothing twice, whether read with it or later', () => {
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    expect(kinds(mapAll([FIRE], ctx))).toEqual(['turn.started', 'user.message']);
    const later = mapAll([FIRE_META, ...ANSWER], ctx);
    expect(kinds(later)).toEqual(['assistant.block.complete', 'turn.ended']);
    expect(only(later, 'turn.ended')[0].userMessageUuids).toEqual(['f1']);
    // tied by place when it names no fire
    expect(kinds(mapAll([FIRE, { ...FIRE_META, scheduledFireId: undefined }, ...ANSWER]))).toEqual(['turn.started', 'user.message', 'assistant.block.complete', 'turn.ended']);
    // a meta row of another fire is no continuation
    const other = createBackfillContext({ sessionId: SESSION, agent: null });
    mapAll([FIRE], other);
    expect(kinds(mapAll([{ ...FIRE_META, scheduledFireId: 'f9' }], other))).not.toEqual([]);
  });

  it('a fire’s meta row read after the follower’s exit ended the fire’s turn opens the engine’s turn, as a prompt opens its own', () => {
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    mapAll([FIRE], ctx);
    endedByExit(ctx);
    const later = mapAll([FIRE_META, ...ANSWER], ctx);
    expect(kinds(later)).toEqual(['turn.started', 'assistant.block.complete', 'turn.ended']);
    expect(later[0]).toMatchObject({ id: 'm1', userMessageUuid: 'm1', origin: 'task-notification' });
    expect(only(later, 'turn.ended')[0].userMessageUuids).toEqual(['m1']);
  });

  // C6's second whole-branch-review ask: the marker the engine writes after an interrupt is an ordinary `user` record on
  // disk; it belongs to the interrupted turn, as C3's normaliser tags it on the wire, and opens none.
  it('an interrupt marker, string or array form, is a user.message tagged interrupt-marker that opens no turn', () => {
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      rec({ type: 'user', uuid: 'm1', parentUuid: 'u1', timestamp: at(1), message: { role: 'user', content: '[Request interrupted by user]' } }),
      rec({ type: 'user', uuid: 'm2', parentUuid: 'm1', timestamp: at(2), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }),
      rec({ type: 'user', uuid: 'm3', parentUuid: 'm2', timestamp: at(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'stopped', is_error: true }, { type: 'text', text: '[Request interrupted by user for tool use]' }] } }),
      rec({ type: 'user', uuid: 'u2', parentUuid: 'm3', timestamp: at(4), message: { role: 'user', content: 'Not a marker: [Request interrupted by user]' } }),
    ]);
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['u1', 'u2']);
    expect(only(events, 'user.message').map((e) => [e.messageUuid, e.origin, e.isSynthetic])).toEqual([
      ['u1', null, false], ['m1', 'interrupt-marker', false], ['m2', 'interrupt-marker', false], ['m3', 'interrupt-marker', false], ['u2', null, false],
    ]);
    expect(only(events, 'tool.result').map((e) => e.toolUseId)).toEqual(['t1']);
    expect(startsTurn(rec({ type: 'user', uuid: 'm1', parentUuid: 'u1', message: { role: 'user', content: '[Request interrupted by user]' } }))).toBe(false);
  });

  it('l2-transcript-15: preserves human provenance when a typed prompt contains the whole interrupt marker', () => {
    for (const content of ['[Request interrupted by user]', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]]) {
      const typed = rec({ type: 'user', uuid: 'typed', parentUuid: null, timestamp: at(0), origin: { kind: 'human' }, message: { role: 'user', content } });
      expect(startsTurn(typed)).toBe(true);
      const events = mapAll([typed]);
      expect(only(events, 'turn.started')).toMatchObject([{ userMessageUuid: 'typed', origin: 'human' }]);
      expect(only(events, 'user.message')).toMatchObject([{ messageUuid: 'typed', origin: 'human', content, isSynthetic: false }]);
    }
  });

  it('the marker-carrying transcript from the owner\'s store: the turn count does not grow at the marker', () => {
    const records = currentChain(loadTranscriptFixture('interrupt-marker')).chain;
    const markerAt = records.findIndex((record) => JSON.stringify(record.message ?? null).includes('[Request interrupted by user]'));
    expect(records[markerAt].uuid).toMatch(/^ae320688/);
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    const before = mapAll(records.slice(0, markerAt), ctx);
    const atMarker = mapAll([records[markerAt]], ctx);
    expect(only(before, 'turn.started').map((e) => e.userMessageUuid?.slice(0, 8))).toEqual(['1354a3a3']);
    expect(kinds(atMarker)).toEqual(['user.message']);
    expect(atMarker[0]).toMatchObject({ origin: 'interrupt-marker', isSynthetic: false, content: [{ type: 'text', text: '[Request interrupted by user]' }] });
  });
});

// Debt wave 4: the relay's receipt in a live child's transcript (pass3/relay-to-child, R1's idle and busy cases).
describe("a coordinator's queued_command attachment in a child's transcript", () => {
  const child = (agentId: string) => createBackfillContext({ sessionId: SESSION, agent: { agentId: agentId as AgentId, parentToolUseId: 'toolu_019WWfE6Ry9diHmJymKAtX7Q' as ParentToolUseId } });

  it.each(['idle', 'busy'] as const)('the recorded %s receipt is a synthetic user.message with the relayed text, opening no turn', (kase) => {
    const record = recordedReceiptRecord(kase);
    const events = mapAll([rec(record)], child(record.agentId as string));
    const messages = only(events, 'user.message');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      id: `stand-in-receipt-${kase}`, messageUuid: `stand-in-receipt-${kase}`, content: kase === 'idle' ? 'Say PING in your next inbox line' : 'Say PONG in your next inbox line',
      isSynthetic: true, origin: 'coordinator', agentId: record.agentId, parentToolUseId: 'toolu_019WWfE6Ry9diHmJymKAtX7Q', seq: null, at: record.timestamp,
    });
    expect(only(events, 'turn.started')).toEqual([]);
  });

  it('stays unshown in the main transcript, and for any other attachment or origin', () => {
    const record = recordedReceiptRecord('idle');
    expect(only(mapAll([rec(record)]), 'user.message')).toEqual([]);
    const attachment = record.attachment as Record<string, unknown>;
    const variants = [{ ...attachment, origin: { kind: 'human' } }, { ...attachment, type: 'environment' }, { ...attachment, prompt: undefined }];
    for (const variant of variants) expect(only(mapAll([rec({ ...record, attachment: variant })], child(record.agentId as string)), 'user.message')).toEqual([]);
  });
});

// W1: a prompt the engine took into the running turn is only a `queued_command` attachment in the main transcript
// (w1-steer-next-disk line 32, a stream-json `next` steer; w1-terminal-queued line 26, a prompt the terminal queued).
describe('a human queued_command attachment in the main transcript is a steer', () => {
  const steerOf = (name: string) => loadTranscriptFixture(name).find((record) => record.type === 'attachment' && (record.attachment as { type?: string }).type === 'queued_command')!;

  it.each([['w1-steer-next-disk', 'Reply NEXT_OK'], ['w1-terminal-queued', 'Reply TERMINAL_QUEUED']])('%s: the prompt under its own uuid, then the engine’s started for it, and no turn of its own', (name, text) => {
    const record = steerOf(name);
    const sourceUuid = (record.attachment as { source_uuid: string }).source_uuid;
    const events = mapAll([record]);
    expect(kinds(events)).toEqual(['session.started', 'user.message', 'command.lifecycle']);
    // l2-transcript-15: the attachment's guaranteed human provenance must survive into the model.
    expect(only(events, 'user.message')[0]).toMatchObject({ id: record.uuid, messageUuid: sourceUuid, content: text, isSynthetic: false, origin: 'human', bash: null, seq: null });
    expect(only(events, 'command.lifecycle')[0]).toMatchObject({ id: `${record.uuid as string}#1`, commandUuid: sourceUuid, state: 'started' });
    expect(only(events, 'turn.started')).toEqual([]);
  });

  it('a meta one, or one of another origin or mode, stays a context injection', () => {
    const record = steerOf('w1-steer-next-disk');
    const attachment = record.attachment as Record<string, unknown>;
    for (const variant of [{ ...attachment, isMeta: true }, { ...attachment, origin: { kind: 'task-notification' } }, { ...attachment, commandMode: 'bash' }, { ...attachment, source_uuid: undefined }]) {
      expect(only(mapAll([rec({ ...record, attachment: variant })]), 'user.message')).toEqual([]);
    }
  });
});

// W1 (A5): `/compact` on disk (w1-compact.jsonl lines 28-32): the boundary with both token counts, the summary as a
// synthetic message opening no turn, the caveat as meta, the command's record opening its turn, and its output
// joining that turn.
describe('a /compact on disk', () => {
  it('maps the five records the way the live stream shows them', () => {
    const records = loadTranscriptFixture('w1-compact');
    const at = records.findIndex((record) => record.type === 'system' && record.subtype === 'compact_boundary');
    const events = mapAll(records.slice(at, at + 5));
    expect(only(events, 'boundary.compaction')[0]).toMatchObject({ trigger: 'manual', preTokens: 28986, postTokens: 1237, historical: true });
    const messages = only(events, 'user.message');
    expect(messages.map((m) => [m.isSynthetic, String(typeof m.content === 'string' ? m.content : '').slice(0, 24)])).toEqual([
      [true, 'This session is being co'], [true, '<local-command-caveat>Ca'], [false, '<command-name>/compact</'], [false, '<local-command-stdout>Co'],
    ]);
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual([messages[2].messageUuid]); // the command's turn only
    expect(only(events, 'turn.ended').map((e) => e.userMessageUuids)).toEqual([[messages[2].messageUuid]]); // P5 O9: which ends at its record
    expect(records.slice(at, at + 5).map((record) => startsTurn(record))).toEqual([false, false, false, true, false]);
  });
});

// P5 O9 (the M10 sitting): commands typed at the terminal, as 2.1.312 wrote them in the sitting's transcript (the
// caveat, the command's record under it, its output), shapes kept and words shortened. A local command runs no model,
// so its turn ends where it starts; a skill's command record, under no caveat, opens a turn the model then runs.
describe('a command typed at the terminal', () => {
  const caveat = (uuid: string, parent: string | null, n: number) =>
    rec({ type: 'user', uuid, parentUuid: parent, timestamp: at(n), isMeta: true, message: { role: 'user', content: '<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request.</local-command-caveat>' } });
  const command = (uuid: string, parent: string, n: number, name: string, args: string) =>
    rec({ type: 'user', uuid, parentUuid: parent, timestamp: at(n), message: { role: 'user', content: `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>` } });
  const output = (uuid: string, parent: string, n: number, text: string) =>
    rec({ type: 'user', uuid, parentUuid: parent, timestamp: at(n), message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` } });

  it('opens and ends the command’s turn at its record, the output after it, for each of two in a row', () => {
    const events = mapAll([
      caveat('c1', 'prior', 1), command('m1', 'c1', 1, 'model', 'haiku'), output('o1', 'm1', 2, 'Set model to `Haiku 5.5` and saved as your default for new sessions'),
      caveat('c2', 'o1', 3), command('e2', 'c2', 3, 'effort', 'low'), output('o2', 'e2', 4, 'Set effort level to low (saved as your default for new sessions): Quick'),
    ]);
    const turns = events.filter((e) => e.kind === 'turn.started' || e.kind === 'turn.ended').map((e) => [e.kind, e.kind === 'turn.started' ? e.userMessageUuid : e.userMessageUuids, e.id]);
    expect(turns).toEqual([
      ['turn.started', 'm1', 'm1'], ['turn.ended', ['m1'], 'm1#2'],
      ['turn.started', 'e2', 'e2'], ['turn.ended', ['e2'], 'e2#2'],
    ]);
    expect(only(events, 'turn.ended').map((e) => [e.numTurns, e.result, e.resultText])).toEqual([[0, 'success', null], [0, 'success', null]]);
    expect(kinds(events.filter((e) => e.id.startsWith('o1') || e.id.startsWith('o2')))).toEqual(['user.message', 'user.message']); // the outputs open nothing
  });

  it('a skill’s command record, under no caveat, opens a turn it leaves running', () => {
    const events = mapAll([output('o0', 'prior', 1, 'done'), command('s1', 'o0', 2, 'doperpowers:brainstorming', 'a feature')]);
    expect(kinds(events.filter((e) => e.kind === 'turn.started' || e.kind === 'turn.ended'))).toEqual(['turn.started']);
  });
});

// Debt wave 7: a hook that got in the way, read back from disk as the hook events the live stream has for it. Two
// recorded runs: W1's (a Stop hook blocking by JSON, a UserPromptSubmit hook exiting 2) and the same hooks with the forms
// flipped (a Stop hook exiting 2, UserPromptSubmit hooks blocking by JSON, once with `suppressOriginalPrompt`).
describe('a hook that got in the way, from disk', () => {
  const hookEvents = (events: SessionEvent[]) =>
    events.filter((e) => e.kind === 'hook.started' || e.kind === 'hook.finished').map((e) => (e.kind === 'hook.finished' ? [e.kind, e.hookId, e.hookEvent, e.outcome, e.exitCode, e.stdout, e.stderr] : [e.kind, e.hookId, e.hookEvent]));
  const blockedTurn = (events: SessionEvent[], uuid: string) => events.filter((e) => e.id === uuid || e.id.startsWith(`${uuid}#`)).map((e) => e.kind);

  it('w1-hooks-blocking: the Stop hook’s feedback and the blocked prompt’s informational record carry the blocking hooks', () => {
    const records = loadTranscriptFixture('w1-hooks-blocking');
    const events = mapAll(currentChain(records).chain);
    const FEEDBACK = '3f29bb18-ea4f-4eb4-a015-49679d4e10c8'; // line 24, the meta "Stop hook feedback:" record
    const BLOCKED = 'f2dd3a2b-d9d4-488b-b222-3498876dab20'; // line 31, the system informational record
    expect(hookEvents(events)).toEqual([
      ['hook.started', FEEDBACK, 'Stop'],
      ['hook.finished', FEEDBACK, 'Stop', 'error', 2, '', 'Say REPROMPTED and stop'], // a JSON reason, as it is
      ['hook.started', BLOCKED, 'UserPromptSubmit'],
      ['hook.finished', BLOCKED, 'UserPromptSubmit', 'error', 2, '', 'BLOCKED_BY_TEST_HOOK\n'], // `[<command>]: ` dropped
    ]);
    expect(only(events, 'user.message').find((e) => e.messageUuid === FEEDBACK)).toMatchObject({ isSynthetic: true }); // still no bubble
    expect(blockedTurn(events, BLOCKED)).toEqual(['turn.started', 'user.message', 'hook.started', 'hook.finished', 'turn.ended']);
    expect(only(events, 'user.message').find((e) => e.messageUuid === BLOCKED)).toMatchObject({ content: 'BLOCKME please reply TWO', isSynthetic: false, origin: null });
    expect(only(events, 'turn.ended').find((e) => e.userMessageUuids.includes(BLOCKED as MessageUuid))).toMatchObject({ numTurns: 0, terminalReason: null, isError: false });
    expect(records.filter((record) => startsTurn(record)).map((record) => record.uuid)).not.toContain(BLOCKED);
  });

  it('dw7-hooks-flipped: an exit-2 Stop block loses its command prefix, a JSON prompt block keeps its reason, a suppressed prompt shows none', () => {
    const records = loadTranscriptFixture('dw7-hooks-flipped');
    const events = mapAll(currentChain(records).chain);
    const FEEDBACK = '5b8e4920-0aa4-4bb7-b298-11b6e56e06b4'; // line 24
    const BLOCKED = '8b14220a-e8e9-49f7-a532-94409b48642b'; // line 31
    const QUIET = '110096ee-942e-4117-8ce1-8a874b0e86ce'; // line 35, `suppressOriginalPrompt`
    expect(hookEvents(events).filter(([kind]) => kind === 'hook.finished')).toEqual([
      ['hook.finished', FEEDBACK, 'Stop', 'error', 2, '', 'REPROMPT_BY_EXIT_2\n'],
      ['hook.finished', BLOCKED, 'UserPromptSubmit', 'error', 2, '', 'BLOCKED_BY_JSON_HOOK'],
      ['hook.finished', QUIET, 'UserPromptSubmit', 'error', 2, '', 'QUIET_BLOCK'],
    ]);
    expect(blockedTurn(events, QUIET)).toEqual(['turn.started', 'hook.started', 'hook.finished', 'turn.ended']); // nothing on disk names the prompt
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['60842001-6fbc-4b9d-988d-035e5f61b3c8', BLOCKED, QUIET, '185c31b3-7310-4148-899e-fd576ad53957']);
  });

  it('keeps other meta records silent and other informational warnings as notices', () => {
    const user = (content: string, isMeta: boolean) => rec({ type: 'user', uuid: 'm1', parentUuid: null, isMeta, timestamp: at(0), message: { role: 'user', content } });
    const info = (content: string) => rec({ type: 'system', subtype: 'informational', uuid: 'i1', parentUuid: null, timestamp: at(0), content, level: 'warning' });
    expect(kinds(mapAll([user('Stop hook feedback:\nnot meta', false)]))).toEqual(['turn.started', 'user.message']);
    expect(kinds(mapAll([user('Some other reminder', true)]))).toEqual(['user.message']);
    expect(kinds(mapAll([info('Operation stopped by hook: no')]))).toEqual(['notice.posted']);
    expect(kinds(mapAll([info('UserPromptExpansion operation blocked by hook:\n[x]: no\n\nOriginal prompt: /cmd')]))).toEqual(['notice.posted']);
  });

  // The engine writes the same informational record for a queued `next` steer the hook rejects at the mid-turn fold,
  // after the tool results and before the model call, and the turn runs on (2.1.283, from the bundle; not recorded).
  const prompt = rec({ type: 'user', uuid: 'p1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'Count to 1' } });
  const toolUse = rec({ type: 'assistant', uuid: 'a1', parentUuid: 'p1', timestamp: at(1), message: { id: 'msg_1', model: 'x', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'echo 1' } }] } });
  const toolResult = (extra: unknown[] = []) => rec({ type: 'user', uuid: 'r1', parentUuid: 'a1', timestamp: at(2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '1' }, ...extra] } });
  const blocked = (uuid: string, parentUuid: string, content: string) => rec({ type: 'system', subtype: 'informational', uuid, parentUuid, timestamp: at(3), content, level: 'warning' });
  const STEER = 'UserPromptSubmit operation blocked by hook:\nNO_STEERS\n\nOriginal prompt: Reply STEER';
  const answer = rec({ type: 'assistant', uuid: 'a2', parentUuid: 'b2', timestamp: at(4), message: { id: 'msg_2', model: 'x', content: [{ type: 'text', text: 'COUNTED' }] } });

  it('a steer the hook rejected at the mid-turn fold joins the running turn, which it neither starts nor ends', () => {
    const events = mapAll([prompt, toolUse, toolResult(), blocked('b1', 'r1', STEER), blocked('b2', 'b1', 'UserPromptSubmit operation blocked by hook:\nQUIET'), answer]);
    expect(blockedTurn(events, 'b1')).toEqual(['user.message', 'command.lifecycle', 'hook.started', 'hook.finished']); // steeredPrompt's shape, then the hook
    expect(blockedTurn(events, 'b2')).toEqual(['command.lifecycle', 'hook.started', 'hook.finished']); // suppressed: no bubble
    expect(only(events, 'user.message').find((e) => e.messageUuid === 'b1')).toMatchObject({ content: 'Reply STEER', isSynthetic: false, origin: null });
    expect(only(events, 'command.lifecycle').map((e) => [e.commandUuid, e.state])).toEqual([['b1', 'started'], ['b2', 'started']]);
    expect(only(events, 'hook.finished').map((e) => [e.hookId, e.hookEvent, e.stderr])).toEqual([['b1', 'UserPromptSubmit', 'NO_STEERS'], ['b2', 'UserPromptSubmit', 'QUIET']]);
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['p1']);
    expect(only(events, 'turn.ended')).toEqual([]);
  });

  it('a blocked prompt after an interrupted tool loop is a turn of its own: the marker ends the loop', () => {
    const MARKER = { type: 'text', text: '[Request interrupted by user for tool use]' };
    const standalone = ['turn.started', 'user.message', 'hook.started', 'hook.finished', 'turn.ended'];
    // the marker carried with the tool result
    expect(blockedTurn(mapAll([prompt, toolUse, toolResult([MARKER]), blocked('b1', 'r1', STEER)]), 'b1')).toEqual(standalone);
    // the marker in a record of its own after the rejected tool's result, as 2.1.283 writes it (w1-steer-next-interrupted.jsonl lines 23 and 25)
    const marker = rec({ type: 'user', uuid: 'm1', parentUuid: 'r1', timestamp: at(3), message: { role: 'user', content: [MARKER] } });
    expect(blockedTurn(mapAll([prompt, toolUse, toolResult(), marker, blocked('b1', 'm1', STEER)]), 'b1')).toEqual(standalone);
  });
});

// The to-human plugin's made-up answer after a final message (`@shared/owner/message-call`): no event, so no reader of
// events meets it; the call before it and the turn's end map as they would without it.
describe('the to-human plugin’s answer after a final message', () => {
  it('maps to nothing, and the turn still reads to its end: the final call, its accepted result, then turn.ended', () => {
    const records = loadSyntheticTranscript('transcript-to-human-final');
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    const mapped = records.map((record) => ({ uuid: record.uuid, events: mapAll([record], ctx) }));
    expect(mapped.filter(({ events }) => events.length === 0).map(({ uuid }) => uuid)).toEqual(['made-up']);
    const events = mapped.flatMap(({ events }) => events);
    expect(only(events, 'assistant.block.complete').map((e) => (e.block.type === 'text' ? e.block.text : e.block.type))).toEqual(['Looking first.', 'tool_use', 'tool_use']);
    expect(only(events, 'tool.use').map((e) => [e.toolName, e.input])).toEqual([
      ['Bash', { command: 'sh stage.sh', description: 'Run the stages' }],
      ['mcp__to-human__message', { text: 'Both stages ran; 37 labels are missing.', final: true }],
    ]);
    expect(only(events, 'tool.result').map((e) => [e.toolUseId, e.isError])).toEqual([['toolu_01Stage', false], ['toolu_01Final', false]]);
    expect(only(events, 'turn.ended')).toMatchObject([{ result: 'success', isError: false, userMessageUuids: ['p1'] }]);
  });
});

describe('queued task notification turn boundaries', () => {
  const prompt = rec({ type: 'user', uuid: 'p1', parentUuid: null, timestamp: at(0), message: { role: 'user', content: 'Run a task' } });
  const result = rec({ type: 'user', uuid: 'r1', parentUuid: 'p1', timestamp: at(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Task launched' }] } });
  const content = '<task-notification><task-id>task-1</task-id><tool-use-id>t1</tool-use-id><status>completed</status><summary>Task complete</summary></task-notification>';
  const queued = rec({ type: 'attachment', uuid: 'n1', parentUuid: 'r1', timestamp: at(2), attachment: { type: 'queued_command', commandMode: 'task-notification', source_uuid: 'source-1', prompt: content } });
  const duration = rec({ type: 'system', subtype: 'turn_duration', uuid: 'd1', parentUuid: 'n1', timestamp: at(3), durationMs: 1500 });

  it('consumes a queued delivery in the tool loop without replacing the human turn or its duration attribution', () => {
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    const events = mapAll([prompt, result, queued, duration], ctx);
    expect(only(events, 'turn.started').map((event) => event.userMessageUuid)).toEqual(['p1']);
    expect(only(events, 'user.message').map((event) => [event.messageUuid, event.isSynthetic, event.origin])).toEqual([
      ['p1', false, null], ['source-1', true, 'task-notification'],
    ]);
    expect(only(events, 'task.notification')).toEqual([
      expect.objectContaining({ taskId: 'task-1', toolUseId: 't1', status: 'completed', summary: 'Task complete', arrivals: true }), // UX wave U3: its end is an arrival's
    ]);
    expect(only(events, 'turn.ended')[0]).toMatchObject({ userMessageUuids: ['p1'], durationMs: 1500 });
    // A standalone copy under the source UUID adds neither another turn nor another lifecycle event.
    expect(mapAll([rec({ type: 'user', uuid: 'source-1', parentUuid: 'n1', message: { role: 'user', content } })], ctx)).toEqual([]);
  });

  it.each(['idle', 'ended', 'answered', 'interrupted'] as const)('retains an engine follow-up when the tool loop is %s', (boundary) => {
    const before = boundary === 'idle' ? [] : [prompt, result];
    if (boundary === 'ended') before.push(duration);
    if (boundary === 'answered') before.push(rec({ type: 'assistant', uuid: 'a1', parentUuid: 'r1', timestamp: at(2), message: { id: 'm1', model: 'x', content: [{ type: 'text', text: 'Task launched' }] } }));
    if (boundary === 'interrupted') before.push(rec({ type: 'user', uuid: 'i1', parentUuid: 'r1', timestamp: at(2), message: { role: 'user', content: '[Request interrupted by user]' } }));
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    mapAll(before, ctx);
    const events = mapAll([queued, duration], ctx);
    expect(kinds(events)).toEqual(['turn.started', 'user.message', 'task.notification', 'turn.ended']);
    expect(events[0]).toMatchObject({ userMessageUuid: 'source-1', origin: 'task-notification' });
    // UX wave U3 (the U3a document, decision 4): a task's end is never the person's prompt, so its message is synthetic;
    // it carries the arrival its notice draws
    expect(events[1]).toMatchObject({ messageUuid: 'source-1', isSynthetic: true, origin: 'task-notification', arrival: [{ class: 'task', taskId: 'task-1', outcome: 'completed', summary: 'Task complete' }] });
    expect(only(events, 'turn.ended')[0].userMessageUuids).toEqual(['source-1']);
  });
});

describe('subagent sidecars map to the X1 graph', () => {
  it('produces subagent.started and subagent.finished for both Agent tool uses of the parent transcript', () => {
    const records = loadTranscriptFixture('subagent-parent');
    const { chain, gap } = currentChain(records);
    expect(gap).toBeNull();
    const ctx = createBackfillContext({ sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId, agent: null, subagents: fixtureSubagents() });
    const events = mapAll(chain, ctx);
    expect(events[0].kind).toBe('session.started');
    expect(events[0]).toMatchObject({ cwd: '/private/tmp/maws-probe-WmHZ2j', engineVersion: '2.1.283', forked: false });

    const started = only(events, 'subagent.started');
    expect(started.map((e) => [e.taskId, e.toolUseId])).toEqual([
      ['ad286defbc77bc090', 'toolu_01CYiK6ncgQLFUQ2iqC1b4oB'],
      ['ae75ba6ce5d866acc', 'toolu_01A8AmiXuRTeJwjQEsaPE2DM'],
    ]);
    expect(started[0]).toMatchObject({ description: 'Read and report one.txt content', subagentType: 'general-purpose', isBackground: true, spawnDepth: 1 });
    expect(started[0].prompt).toMatch(/^Read the file \/private\/tmp\/maws-probe-WmHZ2j\/one\.txt/);
    // Both agents launched asynchronously: the tool_result is the launch acknowledgement, the <task-notification>
    // user record later in the file is the completion.
    const finished = only(events, 'subagent.finished');
    expect(finished.map((e) => [e.taskId, e.status])).toEqual([['ad286defbc77bc090', 'completed'], ['ae75ba6ce5d866acc', 'completed']]);
    expect(finished[0]).toMatchObject({
      id: '937c424f-3731-4c6c-8d8d-8f70030cc243#2',
      summary: 'ONE',
      outputFile: '/private/tmp/claude-501/-private-tmp-maws-probe-WmHZ2j/9a1d4262-0b43-46ad-acb9-5982f31d209c/tasks/ad286defbc77bc090.output',
      reason: null,
    });
    expect(finished[1].summary).toBe('TWO');
    const notifications = only(events, 'user.message').filter((e) => e.origin === 'task-notification');
    expect(notifications.map((e) => e.messageUuid?.slice(0, 8))).toEqual(['937c424f', 'f8189f73']);
    expect(only(events, 'turn.started').filter((e) => e.origin === 'task-notification')).toHaveLength(2);
    const uses = only(events, 'tool.use');
    expect(uses.map((e) => e.toolName)).toEqual(['Agent', 'Agent']);
    const sequence = events.filter((e) => ['tool.use', 'subagent.started', 'tool.result', 'subagent.finished'].includes(e.kind)).map((e) => e.kind);
    expect(sequence).toEqual(['tool.use', 'subagent.started', 'tool.result', 'tool.use', 'subagent.started', 'tool.result', 'subagent.finished', 'subagent.finished']);
    for (const event of events) expect(event.seq).toBeNull();

    // A transcript ending right after the launch acknowledgements has both agents still unfinished.
    const launchOnly = createBackfillContext({ sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId, agent: null, subagents: fixtureSubagents() });
    const truncated = mapAll(chain.slice(0, chain.findIndex((r) => r.uuid?.startsWith('d199932b')) + 1), launchOnly);
    expect(only(truncated, 'subagent.started')).toHaveLength(2);
    expect(only(truncated, 'subagent.finished')).toEqual([]);
  });

  it('a task notification finishes the agent its tool-use id names, with the status mapped and the result as summary', () => {
    const notification = (status: string, extra = '') =>
      `<task-notification>\n<task-id>agent-1</task-id>\n<tool-use-id>toolu_a</tool-use-id>\n<output-file>/tmp/x/tasks/agent-1.output</output-file>\n<status>${status}</status>\n<summary>Agent "d" finished</summary>${extra}\n</task-notification>`;
    const subagents: SubagentLookup = {
      byToolUseId: (id) => (id === 'toolu_a' ? { agentId: 'agent-1' as AgentId, meta: { agentType: 'general-purpose', description: 'd', toolUseId: 'toolu_a', spawnDepth: 1, requestShape: 'background' }, prompt: null } : null),
    };
    const run = (status: string, extra?: string) => {
      const ctx = createBackfillContext({ sessionId: SESSION, agent: null, subagents });
      return mapAll([
        rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }),
        rec({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: at(1), message: { id: 'm', model: 'x', content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: {} }] } }),
        rec({ type: 'user', uuid: 'r1', parentUuid: 'a1', timestamp: at(2), toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'agent-1' },
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'Async agent launched successfully.' }] } }),
        rec({ type: 'user', uuid: 'n1', parentUuid: 'r1', timestamp: at(3), message: { role: 'user', content: notification(status, extra) } }),
        rec({ type: 'user', uuid: 'n2', parentUuid: 'n1', timestamp: at(4), message: { role: 'user', content: notification(status).replace('toolu_a', 'toolu_unknown') } }),
      ], ctx);
    };
    const completed = run('completed', '\n<result>ALPHA</result>');
    expect(only(completed, 'subagent.finished')).toHaveLength(1);
    expect(only(completed, 'subagent.finished')[0]).toMatchObject({ id: 'n1#2', taskId: 'agent-1', status: 'completed', summary: 'ALPHA', outputFile: '/tmp/x/tasks/agent-1.output', reason: null });
    expect(only(completed, 'user.message').map((e) => e.origin)).toEqual([null, 'task-notification', 'task-notification']);
    expect(only(completed, 'turn.started').map((e) => e.origin)).toEqual([null, 'task-notification', 'task-notification']);
    // A notification for a tool use nobody started is a message and a turn, nothing more.
    expect(only(completed, 'user.message')[2].content).toContain('toolu_unknown');

    const failed = run('failed');
    expect(only(failed, 'subagent.finished')[0]).toMatchObject({ status: 'failed', summary: 'Agent "d" finished' }); // no <result>: the summary element
    expect(only(run('killed'), 'subagent.finished')[0].status).toBe('stopped');
    // UX wave U3 (UC-2, rule 6; the U3a document, decisions 12 and 13): a status word the rule does not list claims no
    // end, so it ends nothing, where it read as completed before; and neither does a block with no <status>
    expect(only(run('something-new'), 'subagent.finished')).toEqual([]);
    expect(only(mapAll([rec({ type: 'user', uuid: 'n9', timestamp: at(5), origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>\n<task-id>b-1</task-id>\n<tool-use-id>toolu_b</tool-use-id>\n<summary>Monitor event: "logs"</summary>\n<event>a line</event>\n</task-notification>' } })]), 'task.notification')).toEqual([]);
  });

  // The engine joins the notifications it delivers at once into one row, each block after a blank line (DX4's vectors,
  // case "several notifications in one row"): each block is an outcome of its own, its elements read within it.
  it('a row of several notifications finishes each agent and task it names, each from its own block', () => {
    const block = (task: string, tool: string | null, status: string | null, summary: string, extra = '') =>
      ['<task-notification>', `<task-id>${task}</task-id>`, ...(tool === null ? [] : [`<tool-use-id>${tool}</tool-use-id>`]),
        ...(status === null ? [] : [`<status>${status}</status>`]), `<summary>${summary}</summary>${extra}`, '</task-notification>'].join('\n');
    const joined = [
      block('agent-2', 'toolu_b', 'completed', 'Agent "b" finished', '\n<result>BETA</result>'),
      block('bmon1', null, null, 'Monitor event: "log"', '\n<event>FAIL one</event>'),
      block('agent-1', 'toolu_a', 'failed', 'Agent "a" failed'),
      block('bshell1', 'toolu_s', 'killed', 'Background command "serve" was stopped'),
    ].join('\n\n');
    const agents: Record<string, string> = { toolu_a: 'agent-1', toolu_b: 'agent-2' };
    const subagents: SubagentLookup = {
      byToolUseId: (id) => (id in agents ? { agentId: agents[id] as AgentId, meta: { agentType: 'general-purpose', description: id, toolUseId: id, spawnDepth: 1, requestShape: 'background' }, prompt: null } : null),
    };
    const launch = (id: string, n: number): TranscriptRecord[] => [
      rec({ type: 'assistant', uuid: `a${n}`, parentUuid: null, timestamp: at(n), message: { id: `m${n}`, model: 'x', content: [{ type: 'tool_use', id, name: 'Agent', input: {} }] } }),
      rec({ type: 'user', uuid: `r${n}`, parentUuid: `a${n}`, timestamp: at(n), toolUseResult: { isAsync: true, status: 'async_launched', agentId: agents[id] },
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Async agent launched successfully.' }] } }),
    ];
    const run = (delivered: TranscriptRecord) => {
      const ctx = createBackfillContext({ sessionId: SESSION, agent: null, subagents });
      mapAll([rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: at(0), message: { role: 'user', content: 'go' } }), ...launch('toolu_a', 1), ...launch('toolu_b', 2)], ctx);
      return { ctx, events: mapAll([delivered], ctx) };
    };
    const outcomes = (events: SessionEvent[]) => [
      ...only(events, 'subagent.finished').map((e) => [e.taskId, e.status, e.summary]),
      ...only(events, 'task.notification').map((e) => [e.taskId, e.toolUseId, e.status, e.summary]),
    ];
    const want = [['agent-2', 'completed', 'BETA'], ['agent-1', 'failed', 'Agent "a" failed'], ['bshell1', 'toolu_s', 'stopped', 'Background command "serve" was stopped']];

    const plain = run(rec({ type: 'user', uuid: 'n1', parentUuid: 'r2', timestamp: at(3), origin: { kind: 'task-notification' }, message: { role: 'user', content: joined } }));
    expect(outcomes(plain.events)).toEqual(want);
    expect(only(plain.events, 'user.message').map((e) => [e.messageUuid, e.origin])).toEqual([['n1', 'task-notification']]); // still one message

    // A subagent's transcript writes them after the engine's preamble, on a meta row the engine marked as notifications';
    // the same text on any other row is somebody's words.
    const preamble = `[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event, NOT a message from the user.\n\n${joined}`;
    const notice = (origin: Record<string, unknown> | undefined) => rec({ type: 'user', uuid: 'n1', parentUuid: 'r2', timestamp: at(3), isMeta: true, ...(origin && { origin }), message: { role: 'user', content: preamble } });
    const engine = run(notice({ kind: 'task-notification', producer: 'session-task' }));
    expect(outcomes(engine.events)).toEqual(want);
    expect(only(engine.events, 'user.message').map((e) => e.origin)).toEqual(['task-notification']);
    for (const origin of [undefined, { kind: 'human' }]) {
      const typed = run(notice(origin));
      expect(outcomes(typed.events)).toEqual([]);
      expect(only(typed.events, 'user.message').map((e) => e.origin)).toEqual([origin === undefined ? null : 'human']);
    }

    // The queued form, written without source_uuid: its blocks' tool uses are its identity, so a second delivery of
    // the same blocks is the same notification and maps to nothing.
    const queued = rec({ type: 'attachment', uuid: 'q1', parentUuid: 'r2', timestamp: at(3), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: joined } });
    const first = run(queued);
    expect(outcomes(first.events)).toEqual(want);
    expect(mapAll([rec({ ...queued, uuid: 'q2' })], first.ctx)).toEqual([]);
  });

  it('starts an agent whose meta was written after its Agent tool use was read, at the tool use\'s result (live tailing)', () => {
    // The engine appends the assistant record before it runs the tool, and the tool writes agent-<id>.meta.json when
    // it spawns the child, so a tailer reads the tool use before the meta exists.
    const records = currentChain(loadTranscriptFixture('subagent-parent')).chain;
    const full = fixtureSubagents();
    let metasWritten = false;
    const ctx = createBackfillContext({
      sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId,
      agent: null,
      subagents: { byToolUseId: (id) => (metasWritten ? full.byToolUseId(id) : null) },
    });
    const events: SessionEvent[] = [];
    for (const record of records) {
      const isResult = Array.isArray((record.message as { content?: unknown } | undefined)?.content) && JSON.stringify(record.message).includes('"tool_result"');
      if (isResult) metasWritten = true;
      events.push(...mapAll([record], ctx));
    }
    const sequence = events.filter((e) => ['tool.use', 'subagent.started', 'tool.result', 'subagent.finished'].includes(e.kind)).map((e) => e.kind);
    expect(sequence).toEqual(['tool.use', 'subagent.started', 'tool.result', 'tool.use', 'subagent.started', 'tool.result', 'subagent.finished', 'subagent.finished']);
    const started = only(events, 'subagent.started');
    expect(started.map((e) => [e.taskId, e.toolUseId])).toEqual([
      ['ad286defbc77bc090', 'toolu_01CYiK6ncgQLFUQ2iqC1b4oB'],
      ['ae75ba6ce5d866acc', 'toolu_01A8AmiXuRTeJwjQEsaPE2DM'],
    ]);
    expect(started[0]).toMatchObject({ description: 'Read and report one.txt content', isBackground: true });
    expect(only(events, 'subagent.finished').map((e) => e.summary)).toEqual(['ONE', 'TWO']);
    // An Agent tool use whose meta never appears starts nothing and finishes nothing.
    const never = createBackfillContext({ sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId, agent: null, subagents: { byToolUseId: () => null } });
    const without = mapAll(records, never);
    expect(only(without, 'subagent.started')).toEqual([]);
    expect(only(without, 'subagent.finished')).toEqual([]);
  });

  it('attributes every sidecar event to its agent and the parent tool use', () => {
    const subagents = fixtureSubagents();
    for (const agentId of SIDECAR_IDS) {
      const records = loadTranscript(`subagent-sidecars/agent-${agentId}.jsonl`);
      const meta = AgentMetaSchema.parse(JSON.parse(readFileSync(join(SIDECAR_DIR, `agent-${agentId}.meta.json`), 'utf8')));
      const { chain, gap } = currentChain(records);
      expect(gap).toBeNull();
      const ctx = createBackfillContext({
        sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId,
        agent: { agentId: agentId as AgentId, parentToolUseId: meta.toolUseId as ParentToolUseId },
        subagents,
      });
      const events = mapAll(chain, ctx);
      expect(events.length).toBeGreaterThan(5);
      for (const event of events) {
        expect(event.agentId, event.id).toBe(agentId);
        expect(event.parentToolUseId, event.id).toBe(meta.toolUseId);
        expect(event.seq).toBeNull();
      }
      expect(kinds(events)).toContain('tool.use');
      expect(kinds(events)).toContain('tool.result');
      expect(only(events, 'tool.use')[0].toolName).toBe('Read');
      expect(only(events, 'user.message')[0].content).toMatch(/^Read the file/);
      // A child's start never collides with the parent's `session:<id>:started` under dedup by id.
      expect(only(events, 'session.started')[0].id).toBe(`session:9a1d4262-0b43-46ad-acb9-5982f31d209c:agent:${agentId}:started`);
    }
  });
});

// E7 start: a message from another session on disk (E7 execution document, Design §4 and §8, Decision Log 22): the same
// peer.message the live normaliser gives for the same message, from M0's two sessions' JSONL beside their journals.
describe('peer messages from disk (E7)', () => {
  const A = 'pass3/e7-peer-transcripts/db45d92e-e979-4edf-a62a-61f21dc01acb.jsonl';
  const B = 'pass3/e7-peer-transcripts/129dfa09-096e-4626-a92d-715896d83e6e.jsonl';
  const BASE = ['id', 'sessionId', 'at', 'seq', 'agentId', 'parentToolUseId'];
  const payloads = (events: SessionEvent[]) => events.filter((e) => e.kind === 'peer.message' || e.kind === 'subagent.message').map((e) => Object.fromEntries(Object.entries(e).filter(([key]) => !BASE.includes(key))));
  const live = (name: string) => {
    const n = new Normalizer({ appSessionId: 'app' as never, launchId: 'L', sessionId: null });
    return loadJournal('pass3', name).flatMap((row) => n.push(row));
  };

  it('gives the payloads the live frames give, for the idle message, the mid-turn one and a reply hop', () => {
    expect(payloads(mapAll(loadTranscript(A)))).toEqual(payloads(live('e7-peer-a')));
    expect(payloads(mapAll(loadTranscript(B)))).toEqual(payloads(live('e7-peer-b')));
    expect(payloads(mapAll(loadTranscript(A)))).toHaveLength(2);
  });

  it("opens the idle message's own peer turn, as the engine started one live, and gives its user.message the peer origin", () => {
    const records = loadTranscript(A);
    const events = mapAll(records);
    const uuid = 'c2291cea-3cc9-4f6d-bdec-321a085cc0f7';
    const at = events.findIndex((e) => e.kind === 'user.message' && e.messageUuid === uuid);
    expect(events[at - 1]).toMatchObject({ kind: 'turn.started', userMessageUuid: null, origin: 'peer' });
    expect(events[at]).toMatchObject({ kind: 'user.message', origin: 'peer', isSynthetic: true, content: (records[32]!.message as { content: string }).content });
    expect(events[at + 1]).toMatchObject({ kind: 'peer.message', messageUuid: uuid, seq: null, midTurn: false });
    expect(only(events, 'turn.started').map((e) => e.origin)).toEqual(['human', 'peer', 'human', 'human', 'human']);
  });

  it('admits a peer queued_command attachment as the synthetic user.message the live stream carries, under its source uuid', () => {
    const events = mapAll(loadTranscript(A));
    const uuid = '61f87e30-e48a-4f4c-ac91-db3c792c1a78';
    const at = events.findIndex((e) => e.kind === 'user.message' && e.messageUuid === uuid);
    expect(events[at]).toMatchObject({ kind: 'user.message', origin: 'peer', isSynthetic: true, content: expect.stringMatching(/^<cross-session-message from=/) });
    expect(events[at + 1]).toMatchObject({ kind: 'peer.message', messageUuid: uuid, midTurn: true, text: 'E7 probe: second message while you work' });
    expect(events[at - 1]?.kind).not.toBe('turn.started'); // taken into the running turn: no turn of its own
  });

  it('keeps a peer record whose text is no envelope a plain message of the peer origin, with no companion', () => {
    const events = mapAll([rec({ type: 'user', uuid: 'p1', timestamp: at(1), isMeta: true, origin: { kind: 'peer', from: 'uds:/x.sock' }, message: { role: 'user', content: 'plain words' } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message']);
    expect(only(events, 'user.message')[0]).toMatchObject({ origin: 'peer', content: 'plain words' });
  });

  // Hand-built: no disk hand-back has been recorded. The record carries what C8b's live frame carries
  // (test/fixtures/engine/handback-pointer.jsonl seq 207: its content and its `origin`) in the idle peer record's disk
  // shape M0 recorded (`isMeta: true`, the origin on the record).
  it("gives an in-process agent's hand-back the subagent.message the live frame gives, in a turn of its own", () => {
    const frame = loadEngineJournal('handback-pointer').find((row) => row.seq === 207)!;
    const live = new Normalizer({ appSessionId: 'app' as never, launchId: 'L', sessionId: null }).push(frame);
    const { uuid, message, origin } = frame.frame as { uuid: string; message: { content: string }; origin: Record<string, unknown> };
    const events = mapAll([rec({ type: 'user', uuid, timestamp: at(1), isMeta: true, origin, promptSource: 'system', turnOrigin: 'peer', message: { role: 'user', content: message.content } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message', 'subagent.message']);
    // UX wave U3 (UC-2, class `subagent`): the turn a hand-back opens is the engine's ("Continued for"), not a peer's
    expect(events[0]).toMatchObject({ userMessageUuid: null, origin: 'task-notification' });
    expect(events[1]).toMatchObject({ isSynthetic: true, origin: 'peer' });
    expect(payloads(events)).toEqual(payloads(live));
    expect(payloads(events)).toEqual([expect.objectContaining({ kind: 'subagent.message', direction: 'from_child', fromAgentId: 'a6a89722837fede78' })]);
  });

  it('opens no turn for a peer record inside a tool loop: the message joins the running turn', () => {
    const envelope = '<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nhi\n</cross-session-message>';
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      rec({ type: 'assistant', uuid: 'a1', timestamp: at(1), message: { id: 'm1', model: 'x', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } }),
      rec({ type: 'user', uuid: 'r1', timestamp: at(2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
      rec({ type: 'user', uuid: 'p1', timestamp: at(3), isMeta: true, origin: { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' }, message: { role: 'user', content: envelope } }),
    ]);
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['u1']);
    expect(kinds(events).slice(-2)).toEqual(['user.message', 'peer.message']);
    expect(only(events, 'peer.message')[0]).toMatchObject({ messageUuid: 'p1', text: 'hi' });
  });

  it('reads a peer record whose content is text blocks, as the live normaliser does', () => {
    const blocks = [{ type: 'text', text: 'Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nhi\n</cross-session-message>' }];
    const events = mapAll([rec({ type: 'user', uuid: 'p1', timestamp: at(1), isMeta: true, origin: { kind: 'peer' }, message: { role: 'user', content: blocks } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message', 'peer.message']);
    expect(only(events, 'user.message')[0]).toMatchObject({ origin: 'peer', content: blocks });
    expect(only(events, 'peer.message')[0]).toMatchObject({ text: 'hi', midTurn: false });
  });

  // E11 (tracker row E7 "isPeerPrompt requires text-only blocks"): text beside an image is still a peer message, read
  // from its text blocks, as live reads the same frame; never observed, so the frame is hand-built from the text case.
  it('reads a peer record whose blocks mix text and an image, as the live normaliser does', () => {
    const blocks = [
      { type: 'text', text: '<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nsee the shot\n</cross-session-message>' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    ];
    const origin = { kind: 'peer', from: 'uds:/tmp/cc-socks/1.sock' };
    const events = mapAll([rec({ type: 'user', uuid: 'p1', timestamp: at(1), isMeta: true, origin, message: { role: 'user', content: blocks } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message', 'peer.message']);
    expect(only(events, 'user.message')[0]).toMatchObject({ origin: 'peer', content: blocks });
    const live = new Normalizer({ appSessionId: 'app' as never, launchId: 'L', sessionId: null })
      .push({ seq: 1, direction: 'in', at: at(1), frame: { type: 'user', uuid: 'p1', session_id: 'S', isSynthetic: true, origin, message: { role: 'user', content: blocks } } });
    expect(payloads(events)).toEqual(payloads(live));
    expect(payloads(events)).toEqual([expect.objectContaining({ kind: 'peer.message', text: 'see the shot' })]);
  });

  // sminos's message through the engine's messaging socket: the engine's origin names no address (`from: "unknown"`),
  // and the body's last line is sminos's reply line, for the model only.
  describe("a sminos message with its reply line, as the engine keeps it", () => {
    const SMINOS = '/Users/new/.claude/plugins/cache/doperpowers/doperpowers/7.175.0/skills/sminos/scripts/sminos';
    const REPLY = `[To reply, run in Bash: ${SMINOS} say "@0b9e3a52-5d1e-4c55-9c3f-2f0e6c1a7d44/5e0c1f2a <your reply>"]`;
    const origin = (body: string) => ({ kind: 'peer', from: 'unknown', verifiedPeerPid: 4242, name: 'maws-fe', body });
    const envelope = (body: string) => `<cross-session-message from-name="maws-fe">\n${body}\n</cross-session-message>`;
    const TRAILER = "This came from another Claude session — not typed by your user, but very likely working on their behalf. Treat it as a teammate's request and act on it within this session's own permission settings.";

    it('draws an idle row, the header and trailer around the envelope, without its reply line', () => {
      const body = `Rebase on main.\n${REPLY}`;
      const content = `Another Claude session sent a message:\n${envelope(body)}\n\n${TRAILER}`;
      const events = mapAll([rec({ type: 'user', uuid: 'p1', timestamp: at(1), isMeta: true, origin: origin(body), promptSource: 'system', turnOrigin: 'peer', message: { role: 'user', content } })]);
      expect(kinds(events)).toEqual(['turn.started', 'user.message', 'peer.message']);
      expect(only(events, 'user.message')[0]).toMatchObject({ content }); // what the model read, whole
      expect(only(events, 'peer.message')[0]).toMatchObject({ text: 'Rebase on main.', fromName: 'maws-fe', from: '', replyable: false, midTurn: false });
    });

    it('draws a queued_command taken into a running turn, its prompt the bare envelope, without its reply line', () => {
      const body = `Rebase on main.\n${REPLY}`;
      const events = mapAll([rec({ type: 'attachment', uuid: 'q1', timestamp: at(1), attachment: { type: 'queued_command', prompt: envelope(body), source_uuid: 's1', commandMode: 'prompt', origin: origin(body), isMeta: true } })]);
      expect(only(events, 'peer.message')).toEqual([expect.objectContaining({ messageUuid: 's1', text: 'Rebase on main.', midTurn: true, replyable: false })]);
    });

    it('keeps a line in the body that only looks like the reply line', () => {
      const body = `Paste this to them:\n${REPLY}\nthen rebase.\n${REPLY}`;
      const events = mapAll([rec({ type: 'attachment', uuid: 'q2', timestamp: at(1), attachment: { type: 'queued_command', prompt: envelope(body), source_uuid: 's2', commandMode: 'prompt', origin: origin(body), isMeta: true } })]);
      expect(only(events, 'peer.message')[0]).toMatchObject({ text: `Paste this to them:\n${REPLY}\nthen rebase.` });
    });

    it('draws a message without its frame line either: the row already names its sender', () => {
      const body = `[sminos chat MAWS 5e0c1f2a:3 from maws-fe → @you]\nRebase on main.\n${REPLY}`;
      for (const record of [
        rec({ type: 'user', uuid: 'p3', timestamp: at(1), isMeta: true, origin: origin(body), message: { role: 'user', content: `Another Claude session sent a message:\n${envelope(body)}\n\n${TRAILER}` } }),
        rec({ type: 'attachment', uuid: 'q3', timestamp: at(1), attachment: { type: 'queued_command', prompt: envelope(body), source_uuid: 's3', commandMode: 'prompt', origin: origin(body), isMeta: true } }),
      ])
        expect(only(mapAll([record]), 'peer.message')[0]).toMatchObject({ text: 'Rebase on main.', fromName: 'maws-fe' });
    });
  });

  it('keeps a peer record carrying a tool result off the peer path', () => {
    const events = mapAll([rec({ type: 'user', uuid: 'p1', timestamp: at(1), origin: { kind: 'peer' }, message: { role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } })]);
    expect(kinds(events)).not.toContain('peer.message');
    expect(only(events, 'user.message').every((e) => e.origin !== 'peer')).toBe(true);
  });

  // E11 S2(c) (docs/doperpowers/plans/2026-10-06-e11-finish.md, Design §5 S2(c); the tracker's E7 row on a peer record
  // that is not `isMeta`): an interactive terminal session (entrypoint cli, 2.1.293, Haiku) messaged by a MAWS session
  // while idle writes the peer record in the form M0's `-p` sessions wrote, so the backfill takes the same path.
  it('reads the peer record an interactive terminal session wrote, which has the -p form: its own peer turn, the synthetic message and its companion', () => {
    const records = loadTranscript('pass3/e7-peer-transcripts/07b1a2b6-2ef6-48ef-93ba-1841c4634739.jsonl');
    const peer = records.find((r) => r.type === 'user' && (r.origin as { kind?: string } | undefined)?.kind === 'peer')!;
    expect(peer).toMatchObject({ entrypoint: 'cli', isMeta: true, promptSource: 'system', turnOrigin: 'peer', origin: { kind: 'peer', name: 'repo-33', fromMode: 'prompting', body: 'E11 S2c: hello from a MAWS session. No reply needed.' } });
    const events = mapAll(records);
    const at = events.findIndex((e) => e.kind === 'user.message' && e.messageUuid === peer.uuid);
    expect(events[at - 1]).toMatchObject({ kind: 'turn.started', userMessageUuid: null, origin: 'peer' });
    expect(events[at]).toMatchObject({ kind: 'user.message', origin: 'peer', isSynthetic: true });
    expect(events[at + 1]).toMatchObject({ kind: 'peer.message', messageUuid: peer.uuid, seq: null, midTurn: false, fromName: 'repo-33', text: 'E11 S2c: hello from a MAWS session. No reply needed.' });
    expect(only(events, 'turn.started').map((e) => e.origin), 'the READY turn, then the peer turn: no prompt turn opened by the message').toEqual(['human', 'peer']);
  });

  // E11 S2(d) (the tracker's E7 row on a terminal team): the lead of a team an interactive terminal formed under the teams
  // gate (2.1.293) receives its teammate's report as a plain user record, no origin and no isMeta, its text the header and
  // a <teammate-message teammate_id="scout"> envelope; it is the teammate's message, not the owner's prompt.
  it("reads a teammate's report in a terminal team's lead as a message from the teammate in a turn of its own, not the owner's prompt", () => {
    const records = loadTranscript('pass3/e7-team-terminal/b4b10738-4b3f-4539-906b-fcb5da9669a5.jsonl');
    const report = records[34]!; // line 35
    expect(report).toMatchObject({ type: 'user', message: { content: expect.stringContaining('<teammate-message teammate_id="scout"') } });
    expect(report).not.toHaveProperty('origin');
    expect(report).not.toHaveProperty('isMeta');
    const events = mapAll(records);
    const at = events.findIndex((e) => e.kind === 'user.message' && e.messageUuid === report.uuid);
    expect(events[at - 1]).toMatchObject({ kind: 'turn.started', userMessageUuid: null, origin: 'peer' });
    expect(events[at]).toMatchObject({ kind: 'user.message', origin: 'peer', isSynthetic: true });
    expect(events[at + 1]).toMatchObject({ kind: 'peer.message', messageUuid: report.uuid, from: '', fromName: 'scout', text: 'one.txt contains a single line: "ONE" (followed by a trailing newline).', midTurn: false, replyable: false });
    expect(only(events, 'user.message').filter((e) => e.origin === 'human' && !e.isSynthetic).map((e) => e.messageUuid), "the owner's prompt only").toEqual([records[4]!.uuid]);
    expect(only(events, 'turn.started').map((e) => [e.origin, e.userMessageUuid])).toEqual([['human', records[4]!.uuid], ['peer', null]]);
  });

  it('keeps a plain user record whose text is a cross-session envelope the owner’s: only the teammate form comes without an origin', () => {
    const content = 'Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/1.sock">\nhi\n</cross-session-message>';
    const events = mapAll([rec({ type: 'user', uuid: 'u1', timestamp: at(1), message: { role: 'user', content } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message']);
    expect(only(events, 'user.message')[0]).toMatchObject({ origin: null, isSynthetic: false });
  });
});
// E7 end

// UX wave U8c-2 (M5, §K): a shell call read from rows names the folder its own row records, which may be another than
// the session's (the agent `cd`ed, or the engine moved it into a worktree). A call of any other tool names none, and a
// row that records no folder gives its call none. Invented folders.
describe('a shell call keeps the folder its row records (UX wave U8c-2)', () => {
  const message = (id: string, name: string, input: unknown) => ({ id: `msg_${id}`, model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'tool_use', id, name, input }] });
  const call = (n: number, cwd: string | null, name: string, input: unknown = { command: 'ls' }) =>
    rec({ type: 'assistant', uuid: `a${n}`, parentUuid: n === 1 ? 'u1' : `a${n - 1}`, ...(cwd !== null && { cwd }), timestamp: at(n), message: message(`toolu_${n}`, name, input) });

  it('sets each shell tool’s call to its row’s folder, and no other call’s', () => {
    const events = mapAll([
      rec({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/repo', timestamp: at(0), message: { role: 'user', content: 'go' } }),
      call(1, '/repo', 'Bash'),
      call(2, '/repo/.claude/worktrees/w1', 'Bash'),
      call(3, '/repo/.claude/worktrees/w1/sub', 'PowerShell'),
      call(4, '/repo/.claude/worktrees/w1', 'BashOutput', { bash_id: 'b1' }),
      call(5, '/repo/packages/app', 'KillShell', { shell_id: 'b1' }),
      call(6, '/repo', 'Monitor', { command: 'tail -f log' }),
      call(7, '/repo/.claude/worktrees/w1', 'Read', { file_path: '/repo/a.ts' }),
      call(8, null, 'Bash'),
    ]);
    const uses = only(events, 'tool.use');
    expect(uses.map((use) => [use.toolName, use.cwd])).toEqual([
      ['Bash', '/repo'], ['Bash', '/repo/.claude/worktrees/w1'], ['PowerShell', '/repo/.claude/worktrees/w1/sub'], ['BashOutput', '/repo/.claude/worktrees/w1'],
      ['KillShell', '/repo/packages/app'], ['Monitor', '/repo'], ['Read', undefined], ['Bash', undefined],
    ]);
    expect(uses.slice(6).map((use) => 'cwd' in use)).toEqual([false, false]); // absent, not undefined: the event's shape is today's
  });
});

// P5 O9 (the M8 sitting, recorded 2026-10-29 on engine 2.1.312): the engine writes `(no content)` for a message with no
// content, here three records a plugin's start-up left before the first prompt (a meta and a plain user record of the
// plugin's origin, and the output of the `/reload-plugins` it ran). Each is a record of nothing: no bubble, no turn, no
// command output.
describe('records with no content', () => {
  const doperpowers = { kind: 'plugin', name: 'doperpowers' };
  const meta = rec({ type: 'user', uuid: 'c1', parentUuid: null, cwd: '/d', isMeta: true, timestamp: at(0), origin: doperpowers, queuePriority: 'later', message: { role: 'user', content: '(no content)' } });
  const plain = rec({ type: 'user', uuid: 'c2', parentUuid: 'c1', cwd: '/d', timestamp: at(0), origin: doperpowers, queuePriority: 'later', message: { role: 'user', content: '(no content)' } });
  const output = rec({ type: 'system', subtype: 'local_command', uuid: 'c3', parentUuid: 'c2', timestamp: at(0), content: '(no content)', level: 'info', isMeta: false, commandRun: { command: 'reload-plugins', args: '' } });
  const blocks = rec({ type: 'user', uuid: 'c4', parentUuid: 'c3', timestamp: at(0), message: { role: 'user', content: [{ type: 'text', text: '(no content)' }] } });
  const hi = rec({ type: 'user', uuid: 'u1', parentUuid: 'c4', timestamp: at(1), message: { role: 'user', content: 'hi' } });

  it('maps to nothing and opens no turn; the first prompt after them does', () => {
    const events = mapAll([meta, plain, output, blocks, hi]);
    expect(kinds(events)).toEqual(['session.started', 'turn.started', 'user.message']);
    expect(only(events, 'user.message')[0]).toMatchObject({ messageUuid: 'u1', content: 'hi' });
    expect([meta, plain, output, blocks].map(startsTurn)).toEqual([false, false, false, false]);
    expect(startsTurn(hi)).toBe(true);
  });
});

// P5 O9 (the M8 sitting, recorded 2026-10-29 on sminos 1.27.10 and engine 2.1.312): words a terminal session's sminos
// bridge delivered while a turn ran. The bridge appends them as the running turn's row, which the engine keeps alike
// for every row a plugin appends (a meta user record of the plugin's origin), and mirrors them in a transcript line,
// `sminos: delivered: <the words on one line>`, the one place the record says they are the owner's. Read together they
// are what lane B's mid-turn send reads as (steeredPrompt): the owner's words folded into the running turn at that point,
// under the row's own uuid (which the bridge's `delivered` names), and no notice.
describe('a sminos delivery into a running turn', () => {
  const sminos = { kind: 'plugin', name: 'sminos' };
  const prompt = rec({ type: 'user', uuid: 'p1', parentUuid: null, cwd: '/d', timestamp: at(0), origin: { ...sminos, asUser: true }, message: { role: 'user', content: 'list the files here again' } });
  const row = (uuid: string, text: string) => rec({ type: 'user', uuid, parentUuid: 'p1', isMeta: true, timestamp: at(1), origin: sminos, promptId: 'x', message: { role: 'user', content: [{ type: 'text', text }] } });
  const line = (uuid: string, parentUuid: string, content: string) => rec({ type: 'system', subtype: 'informational', uuid, parentUuid, isMeta: false, timestamp: at(2), content, level: 'notice' });

  it('reads the row and its transcript line as the owner’s words steered into the turn, with no notice', () => {
    const events = mapAll([prompt, row('d1', 'and count them'), line('n1', 'd1', 'sminos: delivered: and count them')]);
    expect(only(events, 'notice.posted')).toEqual([]);
    const words = only(events, 'user.message').filter((e) => !e.isSynthetic);
    expect(words.map((e) => [e.messageUuid, e.content, e.origin])).toEqual([
      ['p1', 'list the files here again', null],
      ['d1', 'and count them', 'human'],
    ]);
    expect(only(events, 'command.lifecycle').map((e) => [e.commandUuid, e.state])).toEqual([['d1', 'started']]);
    expect(only(events, 'turn.started').map((e) => e.userMessageUuid)).toEqual(['p1']); // it starts no turn
  });

  it('matches words of several lines, which the line carries on one', () => {
    const events = mapAll([prompt, row('d1', 'and count them\nthen stop'), line('n1', 'd1', 'sminos: delivered: and count them then stop')]);
    expect(only(events, 'user.message').find((e) => e.messageUuid === 'd1' && !e.isSynthetic)?.content).toBe('and count them\nthen stop');
    expect(only(events, 'notice.posted')).toEqual([]);
  });

  it('leaves the bridge’s other rows silent and its other lines notices, and a line whose row it never saw a notice', () => {
    const events = mapAll([
      prompt,
      row('m1', '[Request interrupted by user]'),
      row('m2', 'The interrupt came from outside the terminal.'),
      line('n1', 'm2', 'sminos: interrupt: [Request interrupted by user] The interrupt came from outside the terminal.'),
      line('n2', 'm2', 'sminos: delivered: words this transcript never held'),
    ]);
    expect(only(events, 'user.message').filter((e) => !e.isSynthetic && e.origin !== 'interrupt-marker').map((e) => e.messageUuid)).toEqual(['p1']);
    expect(only(events, 'command.lifecycle')).toEqual([]);
    expect(only(events, 'notice.posted').map((e) => e.text)).toEqual([
      'sminos: interrupt: [Request interrupted by user] The interrupt came from outside the terminal.',
      'sminos: delivered: words this transcript never held',
    ]);
  });
});

// UX wave U3 (UC-2; the U3a document, M3): the backfill asks the arrivals reader, and each class becomes the events of
// Interfaces C. Rows written by hand, in the shapes the probes recorded (invented names and words).
describe('what arrived from elsewhere (UX wave U3)', () => {
  const PEER = '[sminos message from session:5b2c9e10 id=aa11bb22]';
  const submitted = (uuid: string, text: string) => rec({ type: 'user', uuid, timestamp: at(1), origin: { kind: 'plugin', name: 'sminos', asUser: true }, promptSource: 'system', message: { role: 'user', content: text } });

  it('a peer’s row the bridge submitted as the user is a peer’s message in a peer’s turn, synthetic, never the person’s prompt', () => {
    const events = mapAll([submitted('p1', `${PEER}\nCould you rerun the lint?`)]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message', 'peer.message']);
    expect(events[0]).toMatchObject({ userMessageUuid: null, origin: 'peer' });
    expect(events[1]).toMatchObject({ messageUuid: 'p1', isSynthetic: true, origin: 'peer', content: `${PEER}\nCould you rerun the lint?` });
    expect(events[2]).toMatchObject({ messageUuid: 'p1', from: '', fromName: 'session:5b2c9e10', text: 'Could you rerun the lint?', midTurn: false, replyable: false });
  });

  it('the owner’s own row is their prompt with the frame line cut, in a turn of the person’s', () => {
    const events = mapAll([submitted('o1', '[sminos message from human id=0f0e0d0c]\nAlso run the linter.')]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message']);
    expect(events[0]).toMatchObject({ userMessageUuid: 'o1', origin: 'human' });
    expect(events[1]).toMatchObject({ messageUuid: 'o1', isSynthetic: false, origin: 'human', content: 'Also run the linter.' });
  });

  it('a background session’s prompt with a peer’s frame is a peer’s message (decision 19); without the session’s kind, the person’s prompt', () => {
    const prompt = (keys: Record<string, unknown>) => rec({ type: 'user', uuid: 'b1', timestamp: at(1), origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human', message: { role: 'user', content: '[sminos chat demo 7f3a2b1c:12 from river → @you]\nThe migration is merged.' }, ...keys });
    const seat = mapAll([prompt({ sessionKind: 'bg' })]);
    expect(kinds(seat)).toEqual(['turn.started', 'user.message', 'peer.message']);
    expect(seat[0]).toMatchObject({ origin: 'peer' });
    expect(seat[1]).toMatchObject({ isSynthetic: true, origin: 'peer' });
    expect(seat[2]).toMatchObject({ fromName: 'river', text: 'The migration is merged.' });
    expect(only(mapAll([prompt({})]), 'user.message')[0]).toMatchObject({ isSynthetic: false, origin: 'human' });
  });

  it('MAWS’s consent message keeps the person’s prompt and carries its arrival', () => {
    const text = 'Permission granted for this exact command only, as one whole string: "pnpm test". This does not approve any other command, any part of this one, or running it with added options such as turning off the sandbox, extra network access, or running in the background. You may now retry this exact command if you would like.';
    const events = mapAll([rec({ type: 'user', uuid: 'c1', timestamp: at(1), origin: { kind: 'human' }, message: { role: 'user', content: text } })]);
    expect(kinds(events)).toEqual(['turn.started', 'user.message']);
    expect(events[1]).toMatchObject({ isSynthetic: false, origin: 'human', content: text, arrival: [{ class: 'consent', kind: 'command', subject: 'pnpm test' }] });
  });

  it('an answer a hook’s context gave is a synthetic message carrying it, in the turn that took it', () => {
    const context = 'The human responded to your async AskUserQuestion (call toolu_q1): Your questions have been answered: "Which color?"="Blue". You can now continue with these answers in mind.';
    const events = mapAll([rec({ type: 'attachment', uuid: 'h1', timestamp: at(1), attachment: { type: 'hook_additional_context', content: [context], hookName: 'tool.call', toolUseID: 'toolu_x-context', hookEvent: 'PostToolUse' } })]);
    expect(events).toEqual([expect.objectContaining({ kind: 'user.message', messageUuid: 'h1', isSynthetic: true, origin: 'task-notification', content: context, arrival: [expect.objectContaining({ class: 'answer', tool: 'sminos', call: 'toolu_q1', dismissed: false })] })]);
  });

  it('a command’s output is a local-command message in the engine’s tag, its escapes removed', () => {
    const events = mapAll([rec({ type: 'user', uuid: 'x1', timestamp: at(1), message: { role: 'user', content: '<local-command-stdout>\u001b[2mCompacted\u001b[22m</local-command-stdout>' } })]);
    expect(events).toEqual([expect.objectContaining({ kind: 'user.message', isSynthetic: false, origin: 'local-command', content: '<local-command-stdout>Compacted</local-command-stdout>' })]);
  });
});

// UX wave U2 (O-29, the U2a execution document's M1 and decision 22): the kind of a refusal, read from the row's own
// `toolDenialKind`, the field the engine makes the wire's `non_execution_kind` from, for a row that holds exactly one
// result (`cli.pretty.js:237652-237668` of 2.1.322). Recorded files first, then rows with the keys the U1 probe recorded
// (its journals carry a digest of the file's refused rows: `uxw_transcript_failed_rows`), with invented content.
describe('a refused call’s kind, from the file', () => {
  const resultsOf = (records: TranscriptRecord[]) => only(mapAll(records), 'tool.result');

  it('the two recorded files of a call the person’s Stop interrupted give user-rejected, as their journals do', () => {
    for (const name of ['w1-steer-next-interrupted', 'p1-maws-ask-interrupt']) {
      const refused = resultsOf(loadTranscriptFixture(name)).filter((result) => result.denial !== null);
      expect(refused.map((result) => result.denial), name).toEqual(['user-rejected']);
    }
  });

  // A refused row as the U1 probe recorded its keys: the classifier's block, its permission decision and context.
  const refusedRow = (fields: Record<string, unknown>, content: unknown[] = [{ type: 'tool_result', tool_use_id: 'toolu_9', is_error: true, content: 'Permission for this action was denied by the auto mode classifier.' }]) => rec({
    type: 'user', uuid: 'r9', parentUuid: 'a9', timestamp: at(9), cwd: '/work/demo', entrypoint: 'sdk-cli', gitBranch: 'main', isSidechain: false, permissionDecision: 'deny',
    promptId: 'p-9', serverClassifierContext: {}, sessionId: 'sess-1', sourceToolAssistantUUID: 'a9', toolUseResult: 'Error: Permission for this action was denied by the auto mode classifier.',
    userType: 'external', version: '2.1.322', message: { role: 'user', content }, ...fields,
  });

  it('a row with the probe’s keys and toolDenialKind automode-blocked gives that kind', () => {
    expect(resultsOf([refusedRow({ toolDenialKind: 'automode-blocked' })]).map((r) => r.denial)).toEqual(['automode-blocked']);
  });

  it.each(['user-rejected', 'permission-rule', 'automode-blocked', 'automode-parsing-error', 'automode-unavailable', 'interrupted', 'cancelled'])('the kind %s reads as itself', (kind) => {
    expect(resultsOf([refusedRow({ toolDenialKind: kind })]).map((r) => r.denial)).toEqual([kind]);
  });

  it('a row with two results and a kind gives none: the engine names a kind only for a row of one result', () => {
    const two = [{ type: 'tool_result', tool_use_id: 'toolu_9', is_error: true, content: 'no' }, { type: 'tool_result', tool_use_id: 'toolu_10', is_error: true, content: 'no' }];
    expect(resultsOf([refusedRow({ toolDenialKind: 'user-rejected' }, two)]).map((r) => r.denial)).toEqual([null, null]);
  });

  it('a word this build does not know, a value that is no word, and a row with no kind give none', () => {
    expect(resultsOf([refusedRow({ toolDenialKind: 'classifier-later-kind' })]).map((r) => r.denial)).toEqual([null]);
    expect(resultsOf([refusedRow({ toolDenialKind: 7 })]).map((r) => r.denial)).toEqual([null]);
    expect(resultsOf([refusedRow({})]).map((r) => r.denial)).toEqual([null]);
  });
});

// UX wave U1c, M1 (docs/doperpowers/plans/2026-11-15-ux-wave-U1c-approve-and-retry.md, Design 2, "The join, from a
// file"; Acceptance 14): probe B's transcript files (findings-uxwave-u1c-during-turn.txt). At the turn's end the engine
// writes the waiting messages as one `user` row of origin `human`, the texts joined by one line break, and each grant
// line of it is the person's grant; mid-turn each message is its own queued prompt.
describe('a joined row keeps every grant, from the file (U1c)', () => {
  const GRANT = (n: string) => ({ class: 'consent', kind: 'command', subject: `curl -s -o marker-${n}.txt "https://example.com/?maws-probe-marker-${n}"` });
  const messageOf = (name: string, line: number) => {
    const records = loadUxwaveTranscript(name);
    const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
    const before = records.slice(0, line - 1).flatMap((record) => recordToEvents(record, ctx));
    expect(before.length, name).toBeGreaterThan(0);
    return only(mapAll([records[line - 1]!], ctx), 'user.message');
  };

  it('at the turn’s end, joined: the one row carries the mark of each grant line, in order, under the second frame’s uuid', () => {
    expect(messageOf('u1c-b-joinend-grant-first-1', 42)).toEqual([expect.objectContaining({ messageUuid: 'f85e3839-8569-463a-b00e-fe1ae5ce3dd0', origin: 'human', isSynthetic: false, arrival: [GRANT('1')] })]);
    expect(messageOf('u1c-b-joinend-other-first-1', 39)).toEqual([expect.objectContaining({ messageUuid: 'f1e78acb-5a61-46d3-a2c6-e147781964cd', arrival: [GRANT('1')] })]);
    expect(messageOf('u1c-b-twoend-1', 47)).toEqual([expect.objectContaining({ messageUuid: '01cc8d05-81ae-4fc9-87c3-5d8ab4578a95', arrival: [GRANT('1a'), GRANT('1b')] })]);
  });

  it('mid-turn, not joined: each queued prompt is its own message, a grant with its mark and the other words with none', () => {
    const marks = (name: string, lines: number[]) => lines.map((line) => messageOf(name, line).map((event) => event.arrival ?? null));
    expect(marks('u1c-b-join-grant-first-1', [42, 45])).toEqual([[[GRANT('1')]], [null]]);
    expect(marks('u1c-b-join-other-first-1', [42, 45])).toEqual([[null], [[GRANT('1')]]]);
    expect(marks('u1c-b-two-1', [44, 47])).toEqual([[[GRANT('1a')]], [[GRANT('1b')]]]);
  });
});

// UX wave U1c, M4 (the U1c document, Design 7 and Interfaces §C, 6 and 8; probe T,
// findings-uxwave-u1c-terminal-grant.txt): the grant a sminos bridge carried to a terminal session, from its file. Idle,
// the bridge's row submitted as the user is the grant's message and opens its turn. During a turn and after an Esc the
// bridge appends it: the appended row stays the synthetic message it was, and the words the mirror line names become
// the person's steer, which carries the mark, so the mark is on one event of the uuid; after an Esc that steer waits
// for the turn the bridge's wake opens, and opens it. Over the nine recorded runs, whole.
describe('a grant a sminos bridge carried to a terminal session, from the file (U1c, M4; probe T)', () => {
  const GRANT = (n: number) => ({ class: 'consent', kind: 'command', subject: `curl -s -o marker-${n}.txt "https://example.com/?maws-probe-marker-${n}"` });
  // each run: its name, the line of the grant's row, the marker its command names
  const runs: Record<'idle' | 'busy' | 'esc', [string, number, number][]> = {
    idle: [['u1c-t-idle-1', 53, 1], ['u1c-t-idle-2', 51, 2], ['u1c-t-idle-3', 47, 3]],
    busy: [['u1c-t-busy-1', 52, 1], ['u1c-t-busy-2', 53, 2], ['u1c-t-busy-4', 49, 4]],
    esc: [['u1c-t-esc-1', 56, 1], ['u1c-t-esc-2', 51, 2], ['u1c-t-esc-3', 52, 3]],
  };
  /** The run's file mapped whole, the uuid of its grant's row, and the messages that carry a consent mark. */
  const mapped = (name: string, line: number) => {
    const records = loadUxwaveTranscript(name);
    const events = mapAll(records);
    const uuid = records[line - 1]!.uuid as MessageUuid;
    const marks = (event: Extract<SessionEvent, { kind: 'user.message' }>) => (event.arrival ?? []).some((entry) => (entry as { class?: unknown }).class === 'consent');
    return { events, uuid, marked: only(events, 'user.message').filter(marks) };
  };
  const delivered = (events: SessionEvent[]) => only(events, 'notice.posted').filter((event) => event.text.startsWith('sminos: delivered: '));

  it.each(runs.idle)('idle, %s: the row the bridge submitted as the user is the grant’s message, with its mark, and opens its turn', (name, line, n) => {
    const { events, uuid, marked } = mapped(name, line);
    expect(marked).toEqual([expect.objectContaining({ messageUuid: uuid, origin: null, isSynthetic: false, arrival: [GRANT(n)] })]);
    expect(only(events, 'turn.started').map((event) => event.userMessageUuid)).toContain(uuid);
  });

  // Decision Log 38: the approval waits for the running turn, its start held to the events of the running call's result
  // (the line after the mirror line in each run), which the engine's next request carries
  it.each(runs.busy)('during a turn, %s: the words the mirror line names are the person’s steer, with the mark, waiting for the running turn: its start comes after the running call’s result, not at the mirror line; the appended row is a synthetic message with none; the line is no notice', (name, line, n) => {
    const { events, uuid, marked } = mapped(name, line);
    expect(marked).toEqual([expect.objectContaining({ messageUuid: uuid, origin: 'human', isSynthetic: false, arrival: [GRANT(n)] })]);
    const result = loadUxwaveTranscript(name)[line + 1]!.uuid as string;
    const started = events.filter((event) => event.kind === 'command.lifecycle' && event.commandUuid === uuid);
    expect(started, 'one start').toHaveLength(1);
    const at = events.indexOf(started[0]!);
    expect(events[at - 1], 'right after the running call’s result').toMatchObject({ kind: 'tool.result', messageUuid: result });
    expect(started[0]!.id.startsWith(result), 'made at the result’s record').toBe(true);
    expect(only(events, 'user.message').filter((event) => event.messageUuid === uuid).map((event) => [event.isSynthetic, event.arrival ?? null])).toEqual([[true, null], [false, [GRANT(n)]]]);
    expect(delivered(events)).toEqual([]);
  });

  it.each(runs.esc)('after an Esc, %s: the words the mirror line names wait for the turn the bridge’s wake opens, and open it with the mark; the line is no notice', (name, line, n) => {
    const { events, uuid, marked } = mapped(name, line);
    expect(marked).toEqual([expect.objectContaining({ messageUuid: uuid, origin: 'human', isSynthetic: false, arrival: [GRANT(n)] })]);
    const opened = only(events, 'turn.started').find((event) => event.userMessageUuid === uuid);
    expect(opened, 'the wake’s turn, opened by the grant').toBeDefined();
    expect(events.indexOf(opened!)).toBeLessThan(events.indexOf(marked[0]!));
    expect(delivered(events)).toEqual([]);
  });

  const sminos = { kind: 'plugin', name: 'sminos' };
  const prompt = rec({ type: 'user', uuid: 'p1', parentUuid: null, cwd: '/d', timestamp: at(0), origin: { ...sminos, asUser: true }, message: { role: 'user', content: 'run the build' } });
  const row = (uuid: string, text: string) => rec({ type: 'user', uuid, parentUuid: 'p1', isMeta: true, timestamp: at(1), origin: sminos, promptId: 'x', message: { role: 'user', content: [{ type: 'text', text }] } });
  const line = (uuid: string, parentUuid: string, text: string) => rec({ type: 'system', subtype: 'informational', uuid, parentUuid, isMeta: false, timestamp: at(2), content: `sminos: delivered: ${text.replaceAll('\n', ' ')}`, level: 'notice' });
  const SENTENCE = 'Permission granted for this exact command only, as one whole string: "make build". This does not approve any other command, any part of this one, or running it with added options such as turning off the sandbox, extra network access, or running in the background. You may now retry this exact command if you would like.';

  // Decision Log 38, scope (A): only an approval waits; any other words the bridge appends into a running turn keep
  // today's events, the steer taken at once, whether the mirror line names them or MAWS draws them (`mawsDrawn`)
  it('an ordinary steer the bridge appended into a running turn keeps today’s events: its message and its start together, at the mirror line and at MAWS’s drawn row', () => {
    const call = rec({ type: 'assistant', uuid: 'a1', parentUuid: 'p1', timestamp: at(1), message: { id: 'msg_1', model: 'x', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 30' } }] } });
    const drawn = rec({ type: 'attachment', uuid: 'd2', parentUuid: 'n1', timestamp: at(3), attachment: { type: 'queued_command', prompt: [{ type: 'text', text: 'And the docs.' }], commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'd2', mawsDrawn: true } });
    const events = mapAll([prompt, call, row('d1', 'Also run the linter.'), line('n1', 'd1', 'Also run the linter.'), drawn]);
    const steers = events.filter((event) => (event.kind === 'user.message' && !event.isSynthetic && event.messageUuid !== 'p1') || event.kind === 'command.lifecycle');
    expect(steers.map((event) => [event.kind, event.kind === 'user.message' ? event.messageUuid : (event as Extract<SessionEvent, { kind: 'command.lifecycle' }>).commandUuid])).toEqual([
      ['user.message', 'd1'], ['command.lifecycle', 'd1'],
      ['user.message', 'd2'], ['command.lifecycle', 'd2'],
    ]);
  });

  it('appended words that hold the sentence among other words, or behind the person’s sminos frame line, are the person’s words with no mark', () => {
    const among = `Also run the linter.\n${SENTENCE}`;
    const framed = `[sminos message from human id=0f0e0d0c]\n${SENTENCE}`;
    const events = mapAll([prompt, row('d1', among), line('n1', 'd1', among), row('d2', framed), line('n2', 'd2', framed)]);
    expect(only(events, 'user.message').filter((event) => !event.isSynthetic).map((event) => [event.messageUuid, event.content, event.arrival ?? null])).toEqual([
      ['p1', 'run the build', null],
      ['d1', among, null],
      ['d2', SENTENCE, null],
    ]);
  });
});

describe('backfill: subagent relayed messages and replies (doperpowers #852)', () => {
  it('maps to-human.relayed, to-human.reply, and maws-tell.reply informational rows to notice.posted', () => {
    const events = mapAll([
      rec({
        type: 'system',
        subtype: 'informational',
        level: 'info',
        uuid: 'rel-1',
        parentUuid: null,
        timestamp: at(0),
        content: 'Found two failing specs.',
        pluginRow: {
          plugin: 'to-human',
          name: 'to-human.relayed',
          data: { from: 'Run test suite', agentId: 'a-1', type: 'Explore' },
        },
      }),
      rec({
        type: 'system',
        subtype: 'informational',
        level: 'info',
        uuid: 'rep-1',
        parentUuid: 'rel-1',
        timestamp: at(1),
        content: 'Rerun with verbose logs.',
        pluginRow: {
          plugin: 'to-human',
          name: 'to-human.reply',
          data: { to: 'Run test suite', agentId: 'a-1', replyTo: 'rel-1' },
        },
      }),
      rec({
        type: 'system',
        subtype: 'informational',
        level: 'info',
        uuid: 'rep-2-disk',
        parentUuid: 'rep-1',
        timestamp: at(2),
        content: 'Also check edge case 3.',
        pluginRow: {
          plugin: 'maws-tell',
          name: 'maws-tell.reply',
          data: { id: 'rep-2', to: 'Run test suite', agentId: 'a-1', replyTo: 'rel-1' },
        },
      }),
    ]);
    const notices = only(events, 'notice.posted');
    expect(notices).toMatchObject([
      {
        kind: 'notice.posted',
        text: 'Found two failing specs.',
        key: 'to-human.relayed',
        relayed: { messageUuid: 'rel-1', from: 'Run test suite', agentId: 'a-1', agentType: 'Explore' },
      },
      {
        kind: 'notice.posted',
        text: 'Rerun with verbose logs.',
        key: 'to-human.reply',
        subagentReply: { messageUuid: 'rep-1', to: 'Run test suite', agentId: 'a-1', replyTo: 'rel-1' },
      },
      {
        kind: 'notice.posted',
        text: 'Also check edge case 3.',
        key: 'to-human.reply',
        subagentReply: { messageUuid: 'rep-2', to: 'Run test suite', agentId: 'a-1', replyTo: 'rel-1' },
      },
    ]);
  });
});

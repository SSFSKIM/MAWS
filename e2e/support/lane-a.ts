// A terminal session MAWS can drive, for `e2e:lane-a` (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md,
// "The fake bridge in e2e"): no `claude` runs. The session's transcript is seeded in the launch's engine store, a live
// terminal holds it (a registry record naming a stand-in process, its `procStart` as the engine renders it, as
// sessions.spec.ts's foreign-live scene writes one), and the fake bridge (test/support/fake-bridge.ts) serves its
// socket under the launch's scratch sminos home, with a catalog as the bridge pushes one.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LiveSessionRecord } from '@shared/wire/store';
import { startFakeBridge, type FakeBridge, type FakeBridgeOptions } from '../../test/support/fake-bridge';
import { registerWorker, type StagedMove } from '../../test/support/staged-move'; // board 940
import type { StoreFixture } from '../../test/support/store-fixture';
import { REPO_ROOT } from './launch';

const run = { class: 'run', enabled: true, measured: '2.1.300' } as const;

// The bridge's catalog: a command that runs with its argument, a panel, one the terminal alone runs, `/mcp` whose
// argument form runs, and the model widgets' routes; three models with their aliases.
export const CATALOG = {
  fingerprint: 'fp-e2e-1',
  commands: [
    { name: 'rename', description: 'Rename the session', source: 'builtin', route: { ...run, forms: { args: 'required', hint: '<name>' } } },
    { name: 'config', description: 'Open config', source: 'builtin', route: { class: 'panel', enabled: true, measured: '2.1.300' } },
    { name: 'doctor', description: 'Diagnose the install', source: 'builtin', route: { class: 'local', enabled: false, reason: 'runs only in the terminal', measured: '2.1.300' } },
    { name: 'mcp', description: 'Manage MCP servers', source: 'builtin', route: { class: 'panel', enabled: true, measured: '2.1.300' }, withArgs: { ...run, forms: { args: 'required', pattern: '(enable|disable|reconnect) .+' } } },
    { name: 'model', description: 'Set the model', source: 'builtin', route: { class: 'routed', to: 'model', enabled: true, measured: '2.1.300' } },
    { name: 'compact', description: 'Compact the conversation', source: 'builtin', route: { class: 'routed', to: 'compact', enabled: true, measured: '2.1.300' } },
  ],
  models: { options: ['opus', 'sonnet', 'haiku'], aliases: { opus: 'claude-opus-4-5', sonnet: 'claude-sonnet-4-5', haiku: 'claude-haiku-4-5', default: null } },
  measured: '2.1.300',
  skills: [],
};

export interface TerminalSession {
  bridge: FakeBridge;
  pid: number;
  record: Partial<LiveSessionRecord>; // board 940: its registry record as written, which ← parks in place
  close(): Promise<void>; // the terminal's process ends, then its bridge's socket goes and its record with it
}

// The terminal's engine process, stood in for by a child of this runner (a shell that waits on its input, so it ends
// with the runner), as the engine's registry names a live process: its pid and its start time. Ending it is the
// process going, which main tells from a bridge that goes while its process runs (ticket 701).
function liveProcess(): { child: ChildProcess; pid: number; procStart: string } {
  const child = spawn('/bin/sh', ['-c', 'read -r _'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const pid = child.pid!;
  const procStart = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' }, encoding: 'utf8' }).trim();
  return { child, pid, procStart };
}

async function ended(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill();
  await exit;
}

// A terminal holding `sessionId` (its transcript already in `store`), its bridge serving under `sminosHome`.
export async function terminalSession(opts: { store: StoreFixture; sminosHome: string; sessionId: string; cwd: string; bridge?: Partial<FakeBridgeOptions>; bridged?: boolean }): Promise<TerminalSession> {
  const { child, pid, procStart } = liveProcess();
  const bridge = opts.bridged === false ? null : await startFakeBridge({ home: opts.sminosHome, session: opts.sessionId, pid, sessionInfo: { session: opts.sessionId, cwd: opts.cwd, model: 'claude-opus-4-5', version: '2.1.300' }, ...opts.bridge });
  bridge?.emit({ type: 'catalog', ...CATALOG });
  const record = { pid, sessionId: opts.sessionId, cwd: opts.cwd, kind: 'interactive', procStart, status: 'idle' };
  await opts.store.addRegistryRecord(pid, record);
  return {
    get bridge() {
      if (!bridge) throw new Error('this terminal session has no bridge');
      return bridge;
    },
    pid,
    record,
    async close() {
      await ended(child);
      await bridge?.close();
      await opts.store.removeRegistryRecord(pid);
    },
  };
}

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M5): the background host's worker that
// carries a moved session on (test/support/staged-move.ts stages the move around it): a live process, its bridge serving
// the successor under `sminosHome` (its event streams held, snapshot unsent, while `held`, so the move stays in progress
// until the case lets it end), then its registry record. Closing it ends the process and its bridge, and removes its record.
export interface BackgroundWorker {
  bridge: FakeBridge;
  pid: number;
  close(): Promise<void>;
}
export async function backgroundWorker(opts: { store: StoreFixture; sminosHome: string; move: StagedMove; held?: boolean; turn?: string }): Promise<BackgroundWorker> {
  const { child, pid, procStart } = liveProcess();
  const bridge = await startFakeBridge({ home: opts.sminosHome, session: opts.move.y, pid, sessionInfo: { session: opts.move.y, cwd: opts.move.cwd, model: 'claude-opus-4-5', version: '2.1.333' } });
  if (opts.held === true) bridge.holdStreams(true);
  bridge.emit({ type: 'catalog', ...CATALOG });
  if (opts.turn !== undefined) bridge.emit({ type: 'turn', phase: 'start', turnId: opts.turn, agentId: null }); // a main turn running at the move, in its snapshot
  await registerWorker(opts.store, opts.move, { pid, procStart });
  return {
    bridge,
    pid,
    async close() {
      await ended(child);
      await bridge.close();
      await opts.store.removeRegistryRecord(pid);
    },
  };
}

// A model reply's rows as the engine writes them: a user prompt, and an assistant text answering it.
export function userRecord(sessionId: string, cwd: string, uuid: string, parentUuid: string | null, text: string, at: string): Record<string, unknown> {
  return { type: 'user', uuid, parentUuid, cwd, sessionId, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300', message: { role: 'user', content: text } };
}

export function assistantRecord(sessionId: string, cwd: string, uuid: string, parentUuid: string, text: string, at: string): Record<string, unknown> {
  return {
    type: 'assistant', uuid, parentUuid, cwd, sessionId, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300',
    message: { id: `msg_${uuid.slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
  };
}

// A shell the model ran in the background, as the engine writes it: the Bash call, then its result, whose toolUseResult
// names the task and whose text the output file (the rows main's lane A jobs derivation reads, by sminos's rules).
export function backgroundBashRecords(sessionId: string, cwd: string, parentUuid: string, job: { taskId: string; command: string; description: string; at: string }): Record<string, unknown>[] {
  const call = randomUUID();
  const toolUseId = `toolu_${job.taskId}`;
  const base = { cwd, sessionId, timestamp: job.at, isSidechain: false, userType: 'external', version: '2.1.300' };
  return [
    {
      ...base, type: 'assistant', uuid: call, parentUuid,
      message: { id: `msg_${call.slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command: job.command, description: job.description, run_in_background: true } }], stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
    },
    {
      ...base, type: 'user', uuid: randomUUID(), parentUuid: call, toolUseResult: { stdout: '', stderr: '', interrupted: false, isImage: false, backgroundTaskId: job.taskId },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, is_error: false, content: `Command running in background with ID: ${job.taskId}. Output is being written to: /tmp/claude/tasks/${job.taskId}.output` }] },
    },
  ];
}

// The rows the engine writes as a turn ends (`stop_hook_summary`, then `turn_duration`), after `parentUuid`.
export function turnEndRecords(sessionId: string, cwd: string, parentUuid: string, at: string): Record<string, unknown>[] {
  const base = { cwd, sessionId, timestamp: at, isSidechain: false, userType: 'external', version: '2.1.300' };
  const summary = randomUUID();
  return [
    { ...base, type: 'system', subtype: 'stop_hook_summary', uuid: summary, parentUuid, hookCount: 0, hookInfos: [], hookErrors: [], preventedContinuation: false, stopReason: '', hasOutput: false, level: 'suggestion' },
    { ...base, type: 'system', subtype: 'turn_duration', uuid: randomUUID(), parentUuid: summary, durationMs: 1200, isMeta: false },
  ];
}

// The engine's notification that a background task ended, as the attachment row it queues for the model.
// `toolUseId`: the call that started the task, which an agent's notification names (2.1.312).
export function taskNotificationRecord(sessionId: string, cwd: string, parentUuid: string, note: { taskId: string; status: string; summary: string; at: string; toolUseId?: string }): Record<string, unknown> {
  const toolUse = note.toolUseId === undefined ? '' : `<tool-use-id>${note.toolUseId}</tool-use-id>\n`;
  return {
    type: 'attachment', uuid: randomUUID(), parentUuid, cwd, sessionId, timestamp: note.at, isSidechain: false, userType: 'external', version: '2.1.300',
    attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification>\n<task-id>${note.taskId}</task-id>\n${toolUse}<status>${note.status}</status>\n<summary>${note.summary}</summary>\n</task-notification>` },
  };
}

// One tool call and its result, then the model's closing answer, as the engine writes a turn's rows after `parentUuid`.
function toolTurn(sessionId: string, cwd: string, parentUuid: string, call: { id: string; name: string; input: Record<string, unknown>; result: string; toolUseResult: Record<string, unknown>; answer: string; at: string }): Record<string, unknown>[] {
  const base = { cwd, sessionId, timestamp: call.at, isSidechain: false, userType: 'external', version: '2.1.300' };
  const [use, result, answer] = [randomUUID(), randomUUID(), randomUUID()];
  const message = (uuid: string, content: unknown[], stop: string) => ({ id: `msg_${uuid.slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } });
  return [
    { ...base, type: 'assistant', uuid: use, parentUuid, message: message(use, [{ type: 'tool_use', id: call.id, name: call.name, input: call.input }], 'tool_use') },
    { ...base, type: 'user', uuid: result, parentUuid: use, toolUseResult: call.toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, is_error: false, content: call.result }] } },
    { ...base, type: 'assistant', uuid: answer, parentUuid: result, message: message(answer, [{ type: 'text', text: call.answer }], 'end_turn') },
  ];
}

// A turn that edited a file: its divider offers Restore files.
export function editTurnRecords(sessionId: string, cwd: string, parentUuid: string, edit: { file: string; at: string }): Record<string, unknown>[] {
  return toolTurn(sessionId, cwd, parentUuid, {
    id: `toolu_${randomUUID().slice(0, 8)}`, name: 'Edit', input: { file_path: edit.file, old_string: 'once', new_string: 'twice' },
    result: `The file ${edit.file} has been updated.`, toolUseResult: { filePath: edit.file, oldString: 'once', newString: 'twice', structuredPatch: [] }, answer: 'Edited.', at: edit.at,
  });
}

// A subagent the model started in the background: the Agent call and its launch result in the main transcript
// (`backgroundAgentRecords`), and the agent's own transcript and meta beside it (`subagents/agent-<id>.*`).
export function backgroundAgentRecords(sessionId: string, cwd: string, parentUuid: string, agent: BackgroundAgent): Record<string, unknown>[] {
  return toolTurn(sessionId, cwd, parentUuid, {
    id: `toolu_${agent.agentId}`, name: 'Agent', input: { description: agent.description, prompt: agent.prompt, subagent_type: 'general-purpose', run_in_background: true },
    result: `Async agent launched successfully.\nagentId: ${agent.agentId} (internal ID - do not mention to user.)`,
    toolUseResult: { isAsync: true, status: 'async_launched', agentId: agent.agentId, description: agent.description, prompt: agent.prompt },
    answer: 'It is working in the background.', at: agent.at,
  });
}

export interface BackgroundAgent {
  agentId: string;
  description: string;
  prompt: string;
  at: string;
}

// The agent's sidecars: its meta (a nested agent's names `parent`, at spawn depth 2, as 2.1.322 writes it:
// spikes/protocol-probe/fixtures/uxwave/u8d-p3-nested-r1-subagents) and its own transcript, its prompt the first row.
// The transcript's path and the prompt row's uuid, which the agent's next rows follow (`nestedAgentRecords`).
export async function backgroundAgentSidecars(store: StoreFixture, sessionId: string, cwd: string, agent: BackgroundAgent, parent?: string): Promise<{ transcript: string; last: string }> {
  await store.addSidecar(sessionId, `subagents/agent-${agent.agentId}.meta.json`, {
    agentType: 'general-purpose', description: agent.description, toolUseId: `toolu_${agent.agentId}`, requestShape: 'background',
    ...(parent === undefined ? { spawnDepth: 1 } : { parentAgentId: parent, spawnDepth: 2 }),
  });
  const prompt = { parentUuid: null, isSidechain: true, agentId: agent.agentId, type: 'user', message: { role: 'user', content: agent.prompt }, uuid: randomUUID(), timestamp: agent.at, userType: 'external', cwd, sessionId, version: '2.1.300' };
  const transcript = await store.addSidecar(sessionId, `subagents/agent-${agent.agentId}.jsonl`, `${JSON.stringify(prompt)}\n`);
  return { transcript, last: prompt.uuid };
}

// UX wave U8d (M4): a nested agent's start in its parent's own transcript, after `parentUuid`: the parent's Agent call
// and its launch result, as rows of the parent (`isSidechain`, its `agentId`), the result with no `toolUseResult` (the
// engine drops it from a subagent's rows, B:1146825), so its launch text names it (u8d-p5-late-r1-subagents).
export function nestedAgentRecords(sessionId: string, cwd: string, parent: string, parentUuid: string, agent: BackgroundAgent): Record<string, unknown>[] {
  const base = { cwd, sessionId, timestamp: agent.at, isSidechain: true, agentId: parent, userType: 'external', version: '2.1.300' };
  const toolUseId = `toolu_${agent.agentId}`;
  const call = randomUUID();
  return [
    {
      ...base, type: 'assistant', uuid: call, parentUuid,
      message: { id: `msg_${call.slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input: { description: agent.description, prompt: agent.prompt, subagent_type: 'general-purpose', run_in_background: true } }], stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } },
    },
    {
      ...base, type: 'user', uuid: randomUUID(), parentUuid: call,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agent.agentId} (internal ID - do not mention to user.)` }] }] },
    },
  ];
}

// UX wave U8d (M4): what 2.1.322 writes about background tasks once they end, as P1 and P2 recorded it
// (spikes/protocol-probe/findings-uxwave-u8d-resume-orphans.txt, -bridge-stop-agent.txt). One block names its tasks (a
// resume ends several orphans with one block, R9), the call that started one, its output file, its status and a summary.
export interface TaskNote {
  taskIds: readonly string[];
  status: string;
  summary: string;
  at: string;
  toolUseId?: string;
  outputFile?: string;
}

function noteBlock(note: TaskNote): string {
  return [
    '<task-notification>',
    ...note.taskIds.map((id) => `<task-id>${id}</task-id>`),
    ...(note.toolUseId === undefined ? [] : [`<tool-use-id>${note.toolUseId}</tool-use-id>`]),
    ...(note.outputFile === undefined ? [] : [`<output-file>${note.outputFile}</output-file>`]),
    `<status>${note.status}</status>`,
    `<summary>${note.summary}</summary>`,
    '</task-notification>',
  ].join('\n');
}

// In the main transcript, after `parentUuid`: the engine's queue record that enqueues the block (no uuid), its dequeue,
// then the user row of origin task-notification (u8d-p1-one-r1 lines 55 to 57; u8d-p2-bg-r1 lines 42, 43 and 45). A
// resume's notification of its orphans marks that row `queueTranscriptOnly` (P1: it opens no model turn); a stop's
// does not (P2).
export function queuedNotificationRecords(sessionId: string, cwd: string, parentUuid: string, note: TaskNote, { resume = false }: { resume?: boolean } = {}): Record<string, unknown>[] {
  const block = noteBlock(note);
  return [
    { type: 'queue-operation', operation: 'enqueue', timestamp: note.at, sessionId, content: block },
    { type: 'queue-operation', operation: 'dequeue', timestamp: note.at, sessionId },
    {
      type: 'user', uuid: randomUUID(), parentUuid, cwd, sessionId, timestamp: note.at, isSidechain: false, userType: 'external', version: '2.1.322',
      promptSource: 'system', origin: { kind: 'task-notification' }, ...(resume && { queueTranscriptOnly: true }), message: { role: 'user', content: block },
    },
  ];
}

// In an agent's own transcript, after `parentUuid`: the notification of a task it started, which the engine hands to
// that agent's loop as an isMeta user row behind its notice (u8d-p5-late-r1-subagents, the parent's file, line 31).
export function agentNotificationRecord(sessionId: string, cwd: string, agentId: string, parentUuid: string, note: TaskNote): Record<string, unknown> {
  const notice = '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event, NOT a message from the user.';
  return {
    type: 'user', uuid: randomUUID(), parentUuid, cwd, sessionId, timestamp: note.at, isSidechain: true, agentId, isMeta: true, userType: 'external', version: '2.1.322',
    origin: { kind: 'task-notification', producer: 'session-task' }, message: { role: 'user', content: `${notice}\n\n${noteBlock(note)}` },
  };
}

// The sminos plugin's note when its bridge's `stop-agent` stopped an agent (u8d-p2-bg-r1 line 40): an isMeta user row
// of origin plugin, written before the engine's `killed` notification.
export function pluginStopNoteRecord(sessionId: string, cwd: string, parentUuid: string, stop: { agentId: string; at: string }): Record<string, unknown> {
  return {
    type: 'user', uuid: randomUUID(), parentUuid, cwd, sessionId, timestamp: stop.at, isSidechain: false, isMeta: true, userType: 'external', version: '2.1.322',
    origin: { kind: 'plugin', name: 'sminos' },
    message: { role: 'user', content: [{ type: 'text', text: `Agent ${stop.agentId} was stopped by the person from outside the terminal: it is not running. Do not start it again or redo its task unless the person asks.` }] },
  };
}

// UX wave U1c (M5, scene S4): a terminal session's transcript as probe T recorded it (engine 2.1.322 in a terminal, the
// grant of "Approve and retry" delivered through sminos's bridge; spikes/protocol-probe/findings-uxwave-u1c-terminal-grant.txt):
// `uxwave/<run>.transcript.jsonl`'s rows, each as this test's session writes it (its `sessionId` and `cwd` the scene's,
// everything else as recorded). Index k is the findings' line k + 1.
export function probeTerminalRecords(run: string, sessionId: string, cwd: string): Record<string, unknown>[] {
  return readFileSync(join(REPO_ROOT, 'spikes/protocol-probe/fixtures/uxwave', `${run}.transcript.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const row = JSON.parse(line) as Record<string, unknown>;
      return { ...row, ...('sessionId' in row && { sessionId }), ...('cwd' in row && { cwd }) };
    });
}

// The task graph (C8b execution document, Interfaces *The task graph*): one pure reducer family over the X1 task and
// subagent events, the status's background-task list and the engine store's sidecars and workflow runs, keyed by task
// id (an agent's task id and its sidecar's agent id are one string). Immutable by convention: every function returns
// the same graph object when nothing changed, so selectors memoise on it and tests assert identity. Wire facts and
// disk facts are kept apart: the disk half fills what the wire did not give and never overwrites a wire fact.
import type { EngineSessionStatus } from '@shared/engine/status';
import type { StatusEvidence } from 'desk-hub/protocol';
import type { SessionEvent } from '@shared/graph/events';
import { toolUseOf, type AgentId, type SessionId, type TaskId, type ToolUseId } from '@shared/graph/ids';
import type { ResultRef } from '@shared/ipc/schema/history';
import type { SubagentEntry, WorkflowRun } from '@shared/ipc/schema/fs';
import type { WorkflowSnapshot } from '@shared/wire/store';
import { SUBAGENTS_COPY } from '../copy';

export type TaskKind = 'agent' | 'workflow' | 'shell' | 'monitor' | 'other'; // local_agent, local_workflow, local_bash, /^monitor/, the rest
export type TaskStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'exited' | 'unknown';
//   running: started and not ended; completed/failed/stopped: the terminal task.notification's (or subagent.finished's) status, or task.updated.patch.status with killed → stopped;
//   exited: the parent process exited while the task was running (a fact: process.exited); unknown: known only from disk, and the sidecar says nothing

export interface AgentFacts {
  subagentType: string | null;
  spawnDepth: number | null;
  parentAgentId: AgentId | null;
  model: string | null;
  name: string | null; // the sidecar's `name` (1 of 3,000 real sidecars carries one), never the description
  prompt: string | null;
  stoppedByUser: boolean | null;
  runId: string | null; // set for a workflow's agent
  transcript: { path: string; size: number; mtimeMs: number } | null;
}

export interface WorkflowFacts {
  workflowName: string | null;
  progress: unknown[] | null; // the latest whole snapshot (wire or disk)
  runId: string | null;
  snapshot: WorkflowSnapshot | null;
}

/** X10: the job a task row or a notice actually named, even if its tab now holds another conversation. */
export function jobRef({ conversation, taskId, toolUseId, outputAgent, branch }: {
  conversation?: SessionId; taskId: TaskId | null; toolUseId?: ToolUseId | null; outputAgent?: AgentId; branch?: string;
}): ResultRef | undefined {
  if (!conversation || !taskId) return undefined;
  return { of: { conversation }, ...(outputAgent && { agent: outputAgent }), ...(branch && { branch }), item: { is: 'job', taskId, ...(toolUseId && { toolUseId }) } };
}

export interface TaskNode {
  taskId: TaskId;
  kind: TaskKind;
  taskType: string | null;
  toolUseId: ToolUseId | null;
  description: string; // the name: task.started/subagent.started description, else the sidecar's description, else the task id; progress never overwrites it
  status: TaskStatus;
  stopping: boolean; // stopping: session.stopTask sent, no terminal event yet
  startedAt: string | null; // the start event's `at`; null when the task was only ever seen in a snapshot or on disk
  endedAt: string | null; // task.updated.patch.endTime as ISO, else the terminal event's `at`
  usage: { totalTokens: number; toolUses: number; durationMs: number } | null; // latest progress or final completion report
  lastToolName: string | null;
  activity: string | null; // the latest subagent.progress description: what the agent is doing now ("Reading one.txt"), not its dispatch description
  summary: string | null; // the engine's, as sent (a handed-back agent's is a pointer to its report: outcomeSummary)
  report: string | null; // the report a background agent handed back through `SubagentHandback`, as the parent received it, or the last words its end carried
  reason: string | null;
  outputFile: string | null;
  conversation?: SessionId; // X10: the shell or agent's own, not the one now in the tab
  outputAgent?: AgentId;
  isBackground: boolean | null; // the start event's, then task.updated.patch.isBackground; null for a node with no start event
  // The UX wave's U8b (M5): the subagent that started this task, from its start or a listing (the first named is kept);
  // null for the main loop's, for one whose producer names none, and for an agent, whose parent is `agent.parentAgentId`
  parentTaskId: TaskId | null;
  agent: AgentFacts | null; // agents only
  workflow: WorkflowFacts | null; // workflows only
  provenance: { wire: boolean; disk: boolean; snapshot: boolean };
  // UX wave U8d, card C1: what an `exited` status DX4 laid rests on (`withStatuses`, lane-a/agents/task-feed.ts); absent on
  // every other node, and on an exit this app's own reads gave
  evidence?: StatusEvidence;
  // An agent whose turn is over while work it started goes on, which starts it again when that ends: `running`, and what
  // it waits on, by name (empty where that is not known). Laid over what the reads gave, as DX4's statuses are
  // (`withWaiting`, and `withStatuses`); absent on every other node.
  waitsOn?: string;
}

// order: first seen. byToolUse: every tool-use id that started a task (a resumed agent keeps both of its own). issuer:
// the dispatching agent of each `Agent`/`Task` call a child made (Gate G1 verdict (7): C3's subagent.started carries no
// parent field, but the child's own `tool.use` names it and arrives first), read when that call's task starts.
// monitorCalls: every `Monitor` call's tool-use id (P3-F L258): a command Monitor runs as a `local_bash` task whose
// `task_started` names the call (the engine's source; the tie by tool-use id is recorded for Bash, engine 2.1.295), so
// the call, not the task type, makes it a monitor.
export interface TaskGraph {
  tasks: Map<TaskId, TaskNode>;
  order: TaskId[];
  byToolUse: Map<ToolUseId, TaskId>;
  issuer: Map<ToolUseId, AgentId>;
  monitorCalls: Set<ToolUseId>;
}

export function emptyGraph(): TaskGraph {
  return { tasks: new Map(), order: [], byToolUse: new Map(), issuer: new Map(), monitorCalls: new Set() };
}

// A task type, or the label the engine's Stop callback writes for it (`Guo`, engine 2.1.322: `shell`, `subagent`,
// `workflow`, `monitor`, `MCP task`), which a status whose list a Stop wrote carries, from this build's host or build F's
// (the UX wave's U8b, fix round A; the architect's ruling of 2026-11-13). The one reading of a task type string: the
// summary's counts read it too.
export function kindOf(taskType: string): TaskKind {
  if (taskType === 'local_agent' || taskType === 'subagent') return 'agent';
  if (taskType === 'local_workflow' || taskType === 'workflow') return 'workflow';
  if (taskType === 'local_bash' || taskType === 'shell') return 'shell';
  if (taskType.startsWith('monitor')) return 'monitor';
  return 'other';
}

// A started task's kind: its type's, except a shell a Monitor call started (by the call's tool-use id), a monitor.
function startedKind(draft: Draft, taskType: string, toolUseId: ToolUseId | null): TaskKind {
  const kind = kindOf(taskType);
  return kind === 'shell' && toolUseId !== null && draft.isMonitorCall(toolUseId) ? 'monitor' : kind;
}

const TERMINAL: ReadonlySet<TaskStatus> = new Set(['completed', 'failed', 'stopped', 'exited']);
export const isEnded = (status: TaskStatus) => TERMINAL.has(status);

const blankAgent = (): AgentFacts => ({
  subagentType: null, spawnDepth: null, parentAgentId: null, model: null, name: null, prompt: null, stoppedByUser: null, runId: null, transcript: null,
});
const blankWorkflow = (): WorkflowFacts => ({ workflowName: null, progress: null, runId: null, snapshot: null });

function blankNode(taskId: TaskId, kind: TaskKind, status: TaskStatus): TaskNode {
  return {
    taskId, kind, taskType: null, toolUseId: null, description: taskId, status, stopping: false, startedAt: null, endedAt: null, usage: null,
    lastToolName: null, activity: null, summary: null, report: null, reason: null, outputFile: null, isBackground: null, parentTaskId: null,
    agent: kind === 'agent' ? blankAgent() : null, workflow: kind === 'workflow' ? blankWorkflow() : null,
    provenance: { wire: false, disk: false, snapshot: false },
  };
}

// Copy-on-write over one graph: the maps and the order are cloned on the first write, a node is replaced only when a
// field actually differs, and `result()` hands back the original object when nothing did.
class Draft {
  private tasks: Map<TaskId, TaskNode> | null = null;
  private order: TaskId[] | null = null;
  private byToolUse: Map<ToolUseId, TaskId> | null = null;
  private issuer: Map<ToolUseId, AgentId> | null = null;
  private monitorCalls: Set<ToolUseId> | null = null;

  constructor(private readonly base: TaskGraph) {}

  get(taskId: TaskId): TaskNode | undefined {
    return (this.tasks ?? this.base.tasks).get(taskId);
  }

  toolUse(toolUseId: ToolUseId): TaskId | undefined {
    return (this.byToolUse ?? this.base.byToolUse).get(toolUseId);
  }

  issuerOf(toolUseId: ToolUseId): AgentId | undefined {
    return (this.issuer ?? this.base.issuer).get(toolUseId);
  }

  isMonitorCall(toolUseId: ToolUseId): boolean {
    return (this.monitorCalls ?? this.base.monitorCalls).has(toolUseId);
  }

  nodes(): TaskNode[] {
    return (this.order ?? this.base.order).map((taskId) => this.get(taskId)!);
  }

  put(next: TaskNode): void {
    const current = this.get(next.taskId);
    if (current && sameNode(current, next)) return;
    this.tasks ??= new Map(this.base.tasks);
    if (!current) {
      this.order ??= [...this.base.order];
      this.order.push(next.taskId);
    }
    this.tasks.set(next.taskId, next);
  }

  // A patch over the node, nested `agent`/`workflow` merged one level deep.
  patch(taskId: TaskId, patch: Partial<Omit<TaskNode, 'agent' | 'workflow' | 'provenance'>> & { agent?: Partial<AgentFacts>; workflow?: Partial<WorkflowFacts>; provenance?: Partial<TaskNode['provenance']> }): void {
    const current = this.get(taskId);
    if (!current) return;
    const { agent, workflow, provenance, ...rest } = patch;
    this.put({
      ...current,
      ...rest,
      agent: agent ? { ...(current.agent ?? blankAgent()), ...agent } : current.agent,
      workflow: workflow ? { ...(current.workflow ?? blankWorkflow()), ...workflow } : current.workflow,
      provenance: provenance ? { ...current.provenance, ...provenance } : current.provenance,
    });
  }

  remove(taskId: TaskId): void {
    if (!this.get(taskId)) return;
    this.tasks ??= new Map(this.base.tasks);
    this.tasks.delete(taskId);
    this.order = (this.order ?? this.base.order).filter((t) => t !== taskId);
    const byToolUse = this.byToolUse ?? this.base.byToolUse;
    if ([...byToolUse.values()].includes(taskId)) this.byToolUse = new Map([...byToolUse].filter(([, t]) => t !== taskId));
  }

  mapToolUse(toolUseId: ToolUseId, taskId: TaskId): void {
    if (this.toolUse(toolUseId) === taskId) return;
    this.byToolUse ??= new Map(this.base.byToolUse);
    this.byToolUse.set(toolUseId, taskId);
  }

  setIssuer(toolUseId: ToolUseId, agentId: AgentId): void {
    if (this.issuerOf(toolUseId) === agentId) return;
    this.issuer ??= new Map(this.base.issuer);
    this.issuer.set(toolUseId, agentId);
  }

  addMonitorCall(toolUseId: ToolUseId): void {
    if (this.isMonitorCall(toolUseId)) return;
    this.monitorCalls ??= new Set(this.base.monitorCalls);
    this.monitorCalls.add(toolUseId);
  }

  result(): TaskGraph {
    if (!this.tasks && !this.order && !this.byToolUse && !this.issuer && !this.monitorCalls) return this.base;
    return {
      tasks: this.tasks ?? this.base.tasks, order: this.order ?? this.base.order, byToolUse: this.byToolUse ?? this.base.byToolUse, issuer: this.issuer ?? this.base.issuer,
      monitorCalls: this.monitorCalls ?? this.base.monitorCalls,
    };
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
// Arrays (a workflow's progress, a snapshot) compare by identity: each frame is a new whole snapshot.
const sameNode = (a: TaskNode, b: TaskNode) => sameValue(a, b);

const statusOfPatch = (status: string): TaskStatus | null => {
  if (status === 'killed' || status === 'stopped') return 'stopped';
  if (status === 'completed' || status === 'failed') return status;
  if (status === 'running' || status === 'pending') return 'running';
  return null;
};

function textOf(content: string | { type: string; [key: string]: unknown }[]): string {
  if (typeof content === 'string') return content;
  return content.map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : '')).join('');
}

// `Output is being written to: <path>` in the background Bash tool's result (pass2/per-task-stop-on seq 44): the path
// runs to the next whitespace and the sentence's own period is dropped.
function parseOutputPath(resultText: string): string | null {
  const match = /Output is being written to: (\S+)/.exec(resultText);
  if (!match) return null;
  const path = match[1].endsWith('.') ? match[1].slice(0, -1) : match[1];
  return path.length > 0 ? path : null;
}

// A start creates the node, fills a snapshot-born or disk-born one, and restarts an ended one (Gate G1 verdict (6): a
// `SendMessage` to a finished agent resumes it under the same task id, announced by a second start): running again,
// not stopping, no end, the new tool use and background flag, the usage and summary kept until progress replaces them.
function applyStart(draft: Draft, e: Extract<SessionEvent, { kind: 'subagent.started' | 'task.started' }>): void {
  const taskType = e.kind === 'subagent.started' ? 'local_agent' : e.taskType;
  const kind = e.kind === 'subagent.started' ? 'agent' : startedKind(draft, e.taskType, e.toolUseId);
  const prior = draft.get(e.taskId);
  const another = (kind === 'shell' || kind === 'agent') && prior?.conversation !== undefined && prior.conversation !== e.sessionId;
  const current = prior && !another ? prior : blankNode(e.taskId, kind, 'running');
  const restarted = current.status !== 'running';
  let agent = current.agent;
  if (kind === 'agent') {
    agent = { ...(current.agent ?? blankAgent()) };
    if (e.kind === 'subagent.started') Object.assign(agent, { subagentType: e.subagentType, spawnDepth: e.spawnDepth, prompt: e.prompt });
    const viaIssuer = e.toolUseId === null ? undefined : draft.issuerOf(e.toolUseId);
    const viaLane = e.parentToolUseId === null ? undefined : draft.toolUse(toolUseOf(e.parentToolUseId));
    const parent = viaIssuer ?? (viaLane !== undefined && viaLane !== e.taskId ? (viaLane as unknown as AgentId) : undefined);
    if (parent !== undefined) agent.parentAgentId = parent;
  }
  const workflow = kind === 'workflow' ? { ...(current.workflow ?? blankWorkflow()), ...(e.kind === 'task.started' && e.workflowName !== null ? { workflowName: e.workflowName } : {}) } : current.workflow;
  const parentTaskId = kind === 'agent' ? null : (current.parentTaskId ?? (e.kind === 'task.started' ? (e.parentTaskId ?? null) : null));
  draft.put({
    ...current,
    kind,
    taskType,
    toolUseId: e.toolUseId ?? current.toolUseId,
    ...(kind === 'agent' && { conversation: e.sessionId }),
    ...(kind === 'shell' && { conversation: e.sessionId, ...(e.agentId !== null && { outputAgent: e.agentId }) }),
    description: e.description || current.description,
    status: 'running',
    stopping: restarted ? false : current.stopping,
    report: restarted ? null : current.report, // the last run's
    startedAt: e.at,
    endedAt: null,
    isBackground: e.isBackground,
    parentTaskId,
    agent,
    workflow,
    provenance: { ...current.provenance, wire: true },
  });
  if (e.toolUseId !== null) draft.mapToolUse(e.toolUseId, e.taskId);
}

function applyTerminal(draft: Draft, taskId: TaskId, status: TaskStatus, e: { at: string; summary: string | null; outputFile: string | null; reason: string | null }): void {
  const current = draft.get(taskId);
  if (!current) return;
  draft.patch(taskId, {
    status,
    stopping: false,
    summary: isEnded(current.status) && current.summary && e.summary && saysNothing(e.summary) ? current.summary : e.summary || current.summary, // two events may tell one end: its words stand
    outputFile: e.outputFile || current.outputFile,
    reason: e.reason ?? current.reason,
    endedAt: current.endedAt ?? e.at,
    provenance: { wire: true },
  });
}

// A listing may precede the call or be all we have until the end. Fill only what is missing;
// a reused task id cannot move the output to another conversation or call.
function bindJobOutput(draft: Draft, taskId: TaskId, event: Extract<SessionEvent, { kind: 'tool.result' | 'task.notification' }>): boolean {
  const node = draft.get(taskId);
  if (!node) return false;
  if (node.kind !== 'shell') return true;
  if (node.conversation && node.conversation !== event.sessionId) return false;
  if (node.toolUseId && event.toolUseId && node.toolUseId !== event.toolUseId) return false;
  if (node.outputAgent && event.agentId && node.outputAgent !== event.agentId) return false;
  draft.patch(taskId, { conversation: event.sessionId, toolUseId: node.toolUseId ?? event.toolUseId, ...(event.agentId && { outputAgent: event.agentId }) });
  return true;
}

function applyEvent(draft: Draft, e: SessionEvent): void {
  switch (e.kind) {
    case 'subagent.started':
    case 'task.started':
      applyStart(draft, e);
      return;
    case 'subagent.progress': {
      if (!draft.get(e.taskId)) draft.put({ ...blankNode(e.taskId, 'agent', 'running'), taskType: 'local_agent', provenance: { wire: true, disk: false, snapshot: false } });
      draft.patch(e.taskId, { usage: e.usage, lastToolName: e.lastToolName, summary: e.summary, activity: e.description || draft.get(e.taskId)!.activity, provenance: { wire: true } });
      return;
    }
    case 'task.updated': {
      const current = draft.get(e.taskId);
      if (!current) return;
      const status = e.patch.status === undefined ? null : statusOfPatch(e.patch.status);
      const ended = status !== null && isEnded(status);
      draft.patch(e.taskId, {
        ...(status !== null ? { status } : {}),
        ...(ended ? { stopping: false } : {}),
        ...(e.patch.description ? { description: e.patch.description } : {}),
        ...(e.patch.endTime !== undefined ? { endedAt: new Date(e.patch.endTime).toISOString() } : {}),
        ...(e.patch.error !== undefined ? { reason: e.patch.error } : {}),
        ...(e.patch.isBackground !== undefined ? { isBackground: e.patch.isBackground } : {}),
        provenance: { wire: true },
      });
      return;
    }
    case 'subagent.finished':
      applyTerminal(draft, e.taskId, e.status, e);
      if (e.usage) draft.patch(e.taskId, { usage: e.usage });
      return;
    case 'task.notification':
      if (!bindJobOutput(draft, e.taskId, e)) return;
      applyTerminal(draft, e.taskId, e.status, e);
      return;
    case 'workflow.progress': {
      if (!draft.get(e.taskId)) draft.put({ ...blankNode(e.taskId, 'workflow', 'running'), taskType: 'local_workflow' });
      const current = draft.get(e.taskId)!;
      draft.patch(e.taskId, {
        workflow: { progress: Array.isArray(e.progress) ? e.progress : (current.workflow?.progress ?? null), workflowName: e.workflowName ?? current.workflow?.workflowName ?? null },
        provenance: { wire: true },
      });
      return;
    }
    case 'tasks.snapshot':
      snapshotInto(draft, e.tasks, e.sessionId);
      return;
    case 'tool.use': {
      // P3-F L258: a Monitor call types the shell task it starts, whichever of the two arrives first
      if (e.toolName === 'Monitor') {
        draft.addMonitorCall(e.toolUseId);
        const startedBy = draft.toolUse(e.toolUseId);
        if (startedBy !== undefined && draft.get(startedBy)?.kind === 'shell') draft.patch(startedBy, { kind: 'monitor' });
        return;
      }
      // A child's own Agent/Task call names its dispatcher (R5); the parent's calls (agentId null) and every other tool
      // are not the graph's.
      if ((e.toolName !== 'Agent' && e.toolName !== 'Task') || e.agentId === null) return;
      draft.setIssuer(e.toolUseId, e.agentId);
      const started = draft.toolUse(e.toolUseId);
      const child = started === undefined ? undefined : draft.get(started);
      if (child?.agent && child.agent.parentAgentId === null && child.taskId !== (e.agentId as unknown as TaskId)) draft.patch(child.taskId, { agent: { parentAgentId: e.agentId } });
      return;
    }
    case 'tool.result': {
      const structured = e.structured as { backgroundTaskId?: unknown } | null;
      const taskId = structured && typeof structured === 'object' && typeof structured.backgroundTaskId === 'string' ? (structured.backgroundTaskId as TaskId) : null;
      if (taskId === null || !bindJobOutput(draft, taskId, e)) return;
      const path = parseOutputPath(textOf(e.content));
      if (path !== null) draft.patch(taskId, { outputFile: path });
      return;
    }
    case 'process.exited':
      if (e.agentId === null) exitInto(draft, e.at);
      return;
    case 'user.message': {
      const handback = e.agentId === null && e.origin === 'peer' ? handbackOf(e.content) : null; // a peer message only: the same markup typed or quoted by the human is no report
      if (handback && draft.get(handback.taskId)) draft.patch(handback.taskId, { report: handback.report });
      // an end the message carries brings the agent's own last words, which the task's event leaves out
      for (const entry of e.arrival ?? []) {
        const { taskId, summary, detail } = entry as { taskId?: unknown; summary?: unknown; detail?: unknown };
        if (entry.class !== 'task' || typeof taskId !== 'string' || typeof detail !== 'string' || detail.trim() === '') continue;
        if (typeof summary === 'string' && POINTER.test(summary)) continue; // the report itself came as a message
        if (draft.get(taskId as TaskId)?.kind === 'agent') draft.patch(taskId as TaskId, { report: detail });
      }
      return;
    }
    default:
      return;
  }
}

// A background agent's report, as 2.1.283 delivers it to the parent (C8b live acceptance journal, seq 207: a peer user
// frame, `origin.kind: 'peer'`, `handback: true`): `Another Claude session sent a message:\n<agent-message
// from="<agent id>">\n[Subagent hand-back] … The report follows:\n` then the report with every line indented two
// spaces, then `\n</agent-message>` and the engine's trailer. The agent id is the task id (C1 Interfaces).
const AGENT_MESSAGE = /<agent-message from="([^"]+)">\n([\s\S]*?)\n<\/agent-message>/;
const HANDBACK_FRAME = /^\[Subagent hand-back\][^\n]*The report follows:\n/;

function handbackOf(content: string | { type: string; [key: string]: unknown }[]): { taskId: TaskId; report: string } | null {
  const message = AGENT_MESSAGE.exec(textOf(content));
  const frame = message ? HANDBACK_FRAME.exec(message[2]) : null;
  if (!message || !frame) return null;
  const report = message[2].slice(frame[0].length).split('\n').map((line) => line.replace(/^ {2}/, '')).join('\n');
  return { taskId: message[1] as TaskId, report };
}

// The engine's pointer in place of a handed-back agent's summary (`task_notification.summary`, 2.1.283's `zTo`: `This
// agent's report was delivered to you as a message from "<id>" (its SubagentHandback call)…`, with an auto-mode
// variant), and its two siblings that say no report came (`VTo`, `qTo`): none of them is the agent's outcome.
const POINTER = /^(This agent's report was delivered to you as a message from "|This agent has not reported yet: |The subagent ended without delivering a report through )/;

// The engine's sentences for an end that has no words of its own: they repeat the agent's name and say only what its mark
// already shows. A failure's reason after such a start is kept.
const BARE_END = /^(?:Agent "[\s\S]*" (?:finished|completed|failed|was stopped(?: by [\w ]+)?|is waiting on its own background work)|Successfully stopped task: [^\s()]+(?: \([\s\S]*\))?)\.?$/;
const NAMED_FAILURE = /^Agent "[\s\S]*?" failed: (?=\S)/;
const saysNothing = (summary: string): boolean => POINTER.test(summary) || BARE_END.test(summary.trim());

// What a Done row says the agent did: the engine's summary; where that only points at a report or says that the agent
// ended, the first line of the report the parent received (null until it has, or when none came). While it runs there is no report.
export function outcomeSummary(node: TaskNode): string | null {
  if (node.summary && !saysNothing(node.summary)) return node.summary.replace(NAMED_FAILURE, '');
  if (node.status === 'running') return null;
  const line = node.report?.split('\n').find((text) => text.trim() !== '');
  return line?.trim() ?? null;
}

// The kinds the reducer reads; every other kind returns the same graph (turn.* of any origin among them).
export const TASK_EVENT_KINDS: ReadonlySet<SessionEvent['kind']> = new Set([
  'subagent.started', 'subagent.progress', 'subagent.finished', 'task.started', 'task.updated', 'task.notification', 'tasks.snapshot',
  'workflow.progress', 'tool.use', 'tool.result', 'process.exited', 'user.message',
]);

export function applyTaskEvents(graph: TaskGraph, events: SessionEvent[]): TaskGraph {
  if (events.length === 0) return graph;
  const draft = new Draft(graph);
  for (const e of events) if (TASK_EVENT_KINDS.has(e.kind)) applyEvent(draft, e);
  return draft.result();
}

function snapshotInto(draft: Draft, tasks: EngineSessionStatus['backgroundTasks'], conversation: SessionId | null = null): void {
  for (const t of tasks) {
    const kind = kindOf(t.taskType);
    const starter = kind === 'agent' ? null : (t.parentTaskId ?? null);
    const current = draft.get(t.taskId);
    if (!current) draft.put({ ...blankNode(t.taskId, kind, 'running'), taskType: t.taskType, description: t.description || t.taskId, parentTaskId: starter, ...(kind === 'shell' && conversation !== null && { conversation }), provenance: { wire: false, disk: false, snapshot: true } });
    else if (current.parentTaskId === null && starter !== null && current.kind !== 'agent') draft.patch(t.taskId, { parentTaskId: starter });
    if (kind === 'agent' && t.parentTaskId !== undefined && draft.get(t.taskId)!.agent?.parentAgentId === null) draft.patch(t.taskId, { agent: { parentAgentId: t.parentTaskId as string as AgentId } });
  }
}

// tasks.snapshot and the status's backgroundTasks: creates, never removes (the engine's stop emits the absent snapshot
// before the terminal frames; removal is the store's resolution rule). A listing names a task's starter where its start
// did not (a session attached to after the task began); it never takes a starter away.
export function applySnapshot(graph: TaskGraph, tasks: EngineSessionStatus['backgroundTasks'], conversation: SessionId | null = null): TaskGraph {
  const draft = new Draft(graph);
  snapshotInto(draft, tasks, conversation);
  return draft.result();
}

/**
 * The graph with the agents the status lists as waiting running again, each with what it waits on: its events say that it
 * completed. One that failed or was stopped is over, whatever a list a moment older says.
 */
export function withWaiting(graph: TaskGraph, listed: EngineSessionStatus['backgroundTasks']): TaskGraph {
  const draft = new Draft(graph);
  const agents = listed.flatMap((t) => (t.waiting === true ? [t.taskId] : []));
  const waits = agents.filter((id) => {
    const node = graph.tasks.get(id);
    return node?.kind === 'agent' && node.status !== 'failed' && node.status !== 'stopped';
  });
  for (const id of waits) draft.patch(id, { status: 'running', endedAt: null, waitsOn: '' });
  for (const id of waits) {
    const under = draft.nodes().filter((n) => n.status === 'running' && (n.kind === 'agent' ? n.agent?.parentAgentId : n.parentTaskId) === (id as string));
    draft.patch(id, { waitsOn: under.map(rowTitle).join(', ') });
  }
  return draft.result();
}

function exitInto(draft: Draft, at: string): void {
  for (const n of draft.nodes()) if (n.status === 'running') draft.patch(n.taskId, { status: 'exited', stopping: false, endedAt: n.endedAt ?? at });
}

export function markExited(graph: TaskGraph, at: string): TaskGraph {
  const draft = new Draft(graph);
  exitInto(draft, at);
  return draft.result();
}

export function removeTask(graph: TaskGraph, taskId: TaskId): TaskGraph {
  const draft = new Draft(graph);
  draft.remove(taskId);
  return draft.result();
}

// The store's mark between `session.stopTask` and the terminal frames.
export function setStopping(graph: TaskGraph, taskId: TaskId, stopping: boolean): TaskGraph {
  const draft = new Draft(graph);
  draft.patch(taskId, { stopping });
  return draft.result();
}

// The sidecars (`fs.subagents`): a node per entry the graph lacks, `unknown` unless the sidecar says `stoppedByUser`
// (the one status fact a sidecar carries); every agent gains the disk-only facts and keeps its wire ones.
export function mergeSidecars(graph: TaskGraph, agents: SubagentEntry[], conversation?: SessionId | null): TaskGraph {
  const draft = new Draft(graph);
  for (const entry of agents) {
    const taskId = entry.agentId as unknown as TaskId;
    const meta = entry.meta;
    if (!draft.get(taskId)) draft.put({ ...blankNode(taskId, 'agent', 'unknown'), ...(conversation && { conversation }), provenance: { wire: false, disk: true, snapshot: false } });
    const current = draft.get(taskId)!;
    const agent = current.agent ?? blankAgent();
    const transcript = agent.transcript && agent.transcript.path === entry.transcriptPath && agent.transcript.size === entry.size && agent.transcript.mtimeMs === entry.mtimeMs
      ? agent.transcript
      : { path: entry.transcriptPath, size: entry.size, mtimeMs: entry.mtimeMs };
    draft.patch(taskId, {
      ...(current.description === current.taskId && meta?.description ? { description: meta.description } : {}),
      ...(current.status === 'unknown' && meta?.stoppedByUser === true ? { status: 'stopped' as const } : {}),
      agent: {
        model: agent.model ?? meta?.model ?? null,
        spawnDepth: agent.spawnDepth ?? meta?.spawnDepth ?? null,
        parentAgentId: agent.parentAgentId ?? ((meta?.parentAgentId as AgentId | undefined) ?? null),
        subagentType: agent.subagentType ?? meta?.agentType ?? null,
        name: meta?.name ?? agent.name,
        stoppedByUser: meta?.stoppedByUser ?? agent.stoppedByUser,
        runId: agent.runId ?? entry.runId,
        transcript,
      },
      provenance: { disk: true },
    });
  }
  return draft.result();
}

const snapshotStatus = (status: string | undefined): TaskStatus => (status === undefined ? 'unknown' : (statusOfPatch(status) ?? 'unknown'));

// The workflow runs (`fs.workflows`): matched to the wire node by the snapshot's `taskId`, else to the node an earlier
// read made for the run, else a disk node keyed by the snapshot's task id (so a start that arrives later fills it), or by
// the run id when the snapshot is not readable yet. The snapshot's status is a disk fact, taken only by a node the wire
// has not described; its progress fills the node until the wire gives one.
// A run's earlier node (read before its snapshot named the task) folds into the task-id node: its disk facts fill what
// the target lacks, and it leaves the graph.
function foldRunNode(draft: Draft, from: TaskNode, key: TaskId): void {
  const target = draft.get(key)!;
  const wireKnown = target.provenance.wire || target.provenance.snapshot;
  const workflow = target.workflow ?? blankWorkflow();
  draft.patch(key, {
    ...(target.description === target.taskId && from.description !== from.taskId ? { description: from.description } : {}),
    ...(!wireKnown && target.status === 'unknown' ? { status: from.status } : {}),
    startedAt: target.startedAt ?? from.startedAt,
    endedAt: target.endedAt ?? from.endedAt,
    workflow: {
      workflowName: workflow.workflowName ?? from.workflow?.workflowName ?? null,
      progress: workflow.progress ?? from.workflow?.progress ?? null,
      snapshot: workflow.snapshot ?? from.workflow?.snapshot ?? null,
      runId: workflow.runId ?? from.workflow?.runId ?? null,
    },
    provenance: { disk: true },
  });
  draft.remove(from.taskId);
}

export function mergeRuns(graph: TaskGraph, runs: WorkflowRun[]): TaskGraph {
  const draft = new Draft(graph);
  for (const run of runs) {
    const snapshot = run.snapshot;
    const taskIdOfRun = snapshot?.taskId as TaskId | undefined;
    const byTask = taskIdOfRun !== undefined ? draft.get(taskIdOfRun) : undefined;
    // The node an earlier read made for this run (keyed by the run id while its snapshot was unreadable, or by its task id).
    const byRun = draft.nodes().find((n) => n.kind === 'workflow' && n.workflow?.runId === run.runId && n.taskId !== taskIdOfRun);
    const key = byTask?.taskId ?? taskIdOfRun ?? byRun?.taskId ?? (run.runId as TaskId);
    if (!draft.get(key)) draft.put({ ...blankNode(key, 'workflow', 'unknown'), taskType: 'local_workflow', provenance: { wire: false, disk: true, snapshot: false } });
    if (byRun && byRun.taskId !== key) foldRunNode(draft, byRun, key); // one card per run, never a phantom beside the task's
    const current = draft.get(key)!;
    const workflow = current.workflow ?? blankWorkflow();
    const wireKnown = current.provenance.wire || current.provenance.snapshot;
    const progressFromDisk = workflow.progress === null || workflow.progress === (workflow.snapshot?.workflowProgress ?? null) || !current.provenance.wire;
    draft.patch(key, {
      ...(current.description === current.taskId && snapshot?.summary ? { description: snapshot.summary } : {}),
      ...(!wireKnown ? { status: snapshotStatus(snapshot?.status) } : {}),
      workflow: {
        runId: run.runId,
        snapshot,
        workflowName: workflow.workflowName ?? snapshot?.workflowName ?? null,
        progress: progressFromDisk && snapshot?.workflowProgress ? snapshot.workflowProgress : workflow.progress,
      },
      provenance: { disk: true },
    });
  }
  return draft.result();
}

// ---------------------------------------------------------------------------------------------------------------------
// Selectors, memoised on the graph object.

const memo = new WeakMap<TaskGraph, Map<string, unknown>>();
function memoised<T>(graph: TaskGraph, key: string, compute: () => T): T {
  let cache = memo.get(graph);
  if (!cache) memo.set(graph, (cache = new Map()));
  if (!cache.has(key)) cache.set(key, compute());
  return cache.get(key) as T;
}

const nodesOf = (graph: TaskGraph) => graph.order.map((taskId) => graph.tasks.get(taskId)!);
const endedMs = (n: TaskNode) => (n.endedAt === null ? -Infinity : Date.parse(n.endedAt));
// Newest end first; a node without an end time after the ones with one, each group in first-seen order (a stable sort).
const newestEndFirst = (nodes: TaskNode[]) => [...nodes].sort((a, b) => endedMs(b) - endedMs(a) || 0);
export const listedAgent = (n: TaskNode) => n.kind === 'agent' && (n.agent?.runId ?? null) === null;

export type AgentSection = 'active' | 'done' | 'disk';
export interface AgentRow {
  taskId: TaskId;
  depth: number;
  parentTaskId: TaskId | null;
  orphan: boolean; // orphan: the parent is known but sits in another section, or is unknown to the graph; depth 0 then
}

// A row's title and second line, one rule for the lists, the drill-in and the summaries (controller, 2026-09-29, M1 task
// 2's open item 13): the title is the sidecar's real name, else the dispatch description; the second line is the latest
// summary, else the current activity, else the description when the title is a name, else `Working`; of an agent that
// waits on work of its own, that.
const present = (text: string | null | undefined) => (text ? text : null);
export const rowTitle = (node: TaskNode): string => present(node.agent?.name) ?? node.description;
export function rowSecondLine(node: TaskNode): string {
  if (node.waitsOn !== undefined) return SUBAGENTS_COPY.waits(node.waitsOn); // its last words are of the turn that is over
  return outcomeSummary(node) ?? present(node.activity) ?? (present(node.agent?.name) ? node.description : null) ?? SUBAGENTS_COPY.working;
}

export const sectionOf = (n: TaskNode): AgentSection => (n.status === 'running' ? 'active' : n.status === 'unknown' ? 'disk' : 'done');

// One render rule for the three lists: active = running agents in first-seen order; done = ended, exited and
// stopped-by-sidecar agents, newest end first; disk = status unknown. Every section nests a child under its parent when
// the parent is in the same section and marks it orphan otherwise. A workflow's agents are in no section.
export function agentRows(graph: TaskGraph, section: AgentSection): AgentRow[] {
  return memoised(graph, `rows:${section}`, () => {
    const members = nodesOf(graph).filter((n) => listedAgent(n) && sectionOf(n) === section);
    const ordered = section === 'done' ? newestEndFirst(members) : members;
    const inSection = new Set(ordered.map((n) => n.taskId));
    const parentOf = (n: TaskNode) => (n.agent?.parentAgentId ?? null) as unknown as TaskId | null;
    const children = new Map<TaskId, TaskNode[]>();
    const roots: TaskNode[] = [];
    for (const n of ordered) {
      const parent = parentOf(n);
      if (parent !== null && parent !== n.taskId && inSection.has(parent)) children.set(parent, [...(children.get(parent) ?? []), n]);
      else roots.push(n);
    }
    const rows: AgentRow[] = [];
    const seen = new Set<TaskId>();
    const visit = (n: TaskNode, depth: number) => {
      if (seen.has(n.taskId)) return;
      seen.add(n.taskId);
      const parent = parentOf(n);
      rows.push({ taskId: n.taskId, depth, parentTaskId: parent, orphan: depth === 0 && parent !== null });
      for (const child of children.get(n.taskId) ?? []) visit(child, depth + 1);
    };
    for (const root of roots) visit(root, 0);
    for (const n of ordered) visit(n, 0); // a parent cycle leaves its members unvisited: list them flat rather than lose them
    return rows;
  });
}

// E7 start: the topology tree (E7 execution document, Design §3 and §5; Decision Log 13, 19). One tree over the listed
// agents whose status is known (On disk keeps the rest, through `agentRows`): a node's parent is its `parentAgentId`
// only when that agent is in the tree's own set, else the node is a root, and an orphan when it names a parent at all.
// A node is active when it runs or any descendant does. `agents` holds the active roots in first-seen order with their
// subtrees; `done` the other roots, newest end first, with theirs. Under a running parent its active children come
// first, then one `done-fold` row over its other children, whose rows (with their own subtrees) carry `foldedUnder`;
// a parent that is itself done lists every child unfolded, since a fold would hide why it is listed. `team` and
// `roster` rows are the teammates' grouping (`model/teammates.ts`, `withTeam`); this selector makes neither.
export type TreeRow =
  | { kind: 'agent'; taskId: TaskId; depth: number; parentTaskId: TaskId | null; orphan: boolean; foldedUnder: TaskId | null }
  | { kind: 'done-fold'; parentTaskId: TaskId; count: number; depth: number; expanded: boolean }
  | { kind: 'team'; depth: number }
  | { kind: 'roster'; name: string; ref: string | null; extras: string[]; at: string; depth: number };
type AgentTreeRow = Extract<TreeRow, { kind: 'agent' }>;

export interface AgentTree {
  agents: TreeRow[];
  done: TreeRow[];
  running: number; // the tree's running agents, nested ones included
}

export function agentTree(graph: TaskGraph): AgentTree {
  return memoised(graph, 'tree', () => {
    const members = nodesOf(graph).filter((n) => listedAgent(n) && n.status !== 'unknown');
    const inTree = new Set(members.map((n) => n.taskId));
    const named = (n: TaskNode) => (n.agent?.parentAgentId ?? null) as unknown as TaskId | null;
    const children = new Map<TaskId, TaskNode[]>();
    const roots: TaskNode[] = [];
    for (const n of members) {
      const parent = named(n);
      if (parent !== null && parent !== n.taskId && inTree.has(parent)) children.set(parent, [...(children.get(parent) ?? []), n]);
      else roots.push(n);
    }
    // Active: running, or with a running descendant. Walked up from each running agent through its parents, so a parent
    // cycle is walked once and none of its members is judged before the walk is done (E11 W-D).
    const parentOf = new Map<TaskId, TaskId>();
    for (const [parent, kids] of children) for (const kid of kids) parentOf.set(kid.taskId, parent);
    const active = new Set<TaskId>();
    for (const n of members) {
      if (n.status !== 'running') continue;
      for (let id: TaskId | undefined = n.taskId; id !== undefined && !active.has(id); id = parentOf.get(id)) active.add(id);
    }
    const isActive = (n: TaskNode): boolean => active.has(n.taskId);
    const seen = new Set<TaskId>();
    const visit = (out: TreeRow[], n: TaskNode, depth: number, foldedUnder: TaskId | null) => {
      if (seen.has(n.taskId)) return;
      seen.add(n.taskId);
      const parent = named(n);
      out.push({ kind: 'agent', taskId: n.taskId, depth, parentTaskId: parent, orphan: depth === 0 && parent !== null, foldedUnder } satisfies AgentTreeRow);
      const kids = children.get(n.taskId) ?? [];
      const rest = kids.filter((k) => !isActive(k));
      for (const k of kids.filter(isActive)) visit(out, k, depth + 1, foldedUnder);
      const folds = n.status === 'running' && rest.length > 0;
      if (folds) out.push({ kind: 'done-fold', parentTaskId: n.taskId, count: rest.length, depth: depth + 1, expanded: false });
      for (const k of rest) visit(out, k, depth + 1, folds ? (foldedUnder ?? n.taskId) : foldedUnder);
    };
    const agents: TreeRow[] = [];
    const done: TreeRow[] = [];
    for (const root of roots.filter(isActive)) visit(agents, root, 0, null);
    for (const root of newestEndFirst(roots.filter((n) => !isActive(n)))) visit(done, root, 0, null);
    for (const n of members) visit(isActive(n) ? agents : done, n, 0, null); // a parent cycle leaves its members unvisited: list them flat rather than lose them
    return { agents, done, running: members.filter((n) => n.status === 'running').length };
  });
}

// The rows a section shows: a fold's members only while the fold is expanded, each fold row saying whether it is.
export function shownRows(rows: readonly TreeRow[], expandedFolds: ReadonlySet<TaskId>): TreeRow[] {
  return rows.flatMap((row): TreeRow[] => {
    if (row.kind === 'done-fold') return [{ ...row, expanded: expandedFolds.has(row.parentTaskId) }];
    if (row.kind === 'agent' && row.foldedUnder !== null && !expandedFolds.has(row.foldedUnder)) return [];
    return [row];
  });
}
// E7 end

const runningFirst = (nodes: TaskNode[]) => [...nodes.filter((n) => n.status === 'running'), ...newestEndFirst(nodes.filter((n) => n.status !== 'running'))];

export function workflows(graph: TaskGraph): TaskNode[] {
  return memoised(graph, 'workflows', () => runningFirst(nodesOf(graph).filter((n) => n.kind === 'workflow')));
}

// A shell is listed only while it is in the background (Gate G1 verdict (8): every foreground Bash call that runs a few
// seconds registers a `local_bash` task with `isBackground: false`). A shell known only from the engine's background
// task list has no start event and so no flag, but that list is the background one (R1: it never names a foreground call).
const inBackground = (n: TaskNode) => n.isBackground === true || (n.isBackground === null && n.provenance.snapshot);
export function shells(graph: TaskGraph): TaskNode[] {
  return memoised(graph, 'shells', () => runningFirst(nodesOf(graph).filter((n) => n.kind === 'shell' && inBackground(n))));
}

export function monitors(graph: TaskGraph): TaskNode[] {
  return memoised(graph, 'monitors', () => runningFirst(nodesOf(graph).filter((n) => n.kind === 'monitor')));
}

// working: running agents; done: ended, exited and stopped-by-sidecar agents; onDisk: agents known only from disk; the
// last three: what runs now. A workflow's agents are counted nowhere.
export function counts(graph: TaskGraph): { working: number; done: number; onDisk: number; shells: number; workflows: number; monitors: number } {
  return memoised(graph, 'counts', () => {
    const agents = nodesOf(graph).filter(listedAgent);
    const running = (list: TaskNode[]) => list.filter((n) => n.status === 'running').length;
    return {
      working: agents.filter((n) => sectionOf(n) === 'active').length,
      done: agents.filter((n) => sectionOf(n) === 'done').length,
      onDisk: agents.filter((n) => sectionOf(n) === 'disk').length,
      shells: running(shells(graph)),
      workflows: running(workflows(graph)),
      monitors: running(monitors(graph)),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The UX wave's U8b start (M5; its document, Interfaces §E): the readings the Subagents and Background tasks cards and
// panels share. The agents read are the topology tree's (`agentTree`): the listed agents whose status is known. "Under"
// an agent is its descendants at any depth, agents by `agent.parentAgentId` and the other tasks by `parentTaskId`. A
// background task is a workflow, a monitor, a task of another kind, or a shell while it is in the background.

const isBackgroundTask = (n: TaskNode) => n.kind !== 'agent' && (n.kind !== 'shell' || inBackground(n));

interface Family {
  members: TaskNode[]; // first-seen order
  firstLevel: ReadonlySet<TaskId>;
  agentsUnder: ReadonlyMap<TaskId, TaskId[]>; // a member's direct child agents, none of them first level
  tasksUnder: ReadonlyMap<TaskId, TaskNode[]>; // the background tasks each agent started
}

// First level: a member whose parent is the main loop or not a member. A parent cycle reaches no such member, so its
// first member in first-seen order is taken as first level, with the rest under it, as `agentTree` lists one.
function family(graph: TaskGraph): Family {
  return memoised(graph, 'family', () => {
    const members = nodesOf(graph).filter((n) => listedAgent(n) && n.status !== 'unknown');
    const isMember = new Set(members.map((n) => n.taskId));
    const children = new Map<TaskId, TaskId[]>();
    const roots: TaskId[] = [];
    for (const n of members) {
      const parent = (n.agent?.parentAgentId ?? null) as unknown as TaskId | null;
      if (parent !== null && parent !== n.taskId && isMember.has(parent)) children.set(parent, [...(children.get(parent) ?? []), n.taskId]);
      else roots.push(n.taskId);
    }
    const firstLevel = new Set<TaskId>();
    const reached = new Set<TaskId>();
    const reach = (root: TaskId) => {
      firstLevel.add(root);
      reached.add(root);
      for (const stack = [root]; stack.length > 0; ) {
        for (const child of children.get(stack.pop()!) ?? []) {
          if (reached.has(child)) continue;
          reached.add(child);
          stack.push(child);
        }
      }
    };
    roots.forEach(reach);
    for (const n of members) if (!reached.has(n.taskId)) reach(n.taskId);
    const agentsUnder = new Map([...children].map(([parent, kids]) => [parent, kids.filter((kid) => !firstLevel.has(kid))] as const));
    const tasksUnder = new Map<TaskId, TaskNode[]>();
    for (const n of nodesOf(graph)) if (isBackgroundTask(n) && n.parentTaskId !== null && n.parentTaskId !== n.taskId) tasksUnder.set(n.parentTaskId, [...(tasksUnder.get(n.parentTaskId) ?? []), n]);
    return { members, firstLevel, agentsUnder, tasksUnder };
  });
}

// The running agents and the running background tasks below one agent, at any depth.
function runningBelow(graph: TaskGraph, taskId: TaskId): { agents: number; tasks: number } {
  return memoised(graph, `below:${taskId}`, () => {
    const { agentsUnder, tasksUnder } = family(graph);
    let agents = 0;
    let tasks = 0;
    const seen = new Set<TaskId>([taskId]);
    for (const stack = [taskId]; stack.length > 0; ) {
      const at = stack.pop()!;
      tasks += (tasksUnder.get(at) ?? []).filter((n) => n.status === 'running').length;
      for (const child of agentsUnder.get(at) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        if (graph.tasks.get(child)?.status === 'running') agents += 1;
        stack.push(child);
      }
    }
    return { agents, tasks };
  });
}

// Above zero keeps an agent whose own run has ended among the running.
export const runningUnder = (graph: TaskGraph, taskId: TaskId): number => {
  const { agents, tasks } = runningBelow(graph, taskId);
  return agents + tasks;
};
export const agentsRunningUnder = (graph: TaskGraph, taskId: TaskId): number => runningBelow(graph, taskId).agents; // the N of "(+N)"
export const tasksRunningUnder = (graph: TaskGraph, taskId: TaskId): number => runningBelow(graph, taskId).tasks; // an ended agent's "N background tasks running"

// Every running agent, nested ones included: the card's "N running" and the panel's "Running N".
export const runningAgents = (graph: TaskGraph): number => memoised(graph, 'runningAgents', () => family(graph).members.filter((n) => n.status === 'running').length);

const isActive = (graph: TaskGraph, n: TaskNode) => n.status === 'running' || runningUnder(graph, n.taskId) > 0;

// running: those that run or have running work under them, in the order they started (first seen); done: the others,
// newest end first.
function split(graph: TaskGraph, nodes: TaskNode[]): { running: TaskId[]; done: TaskId[] } {
  return {
    running: nodes.filter((n) => isActive(graph, n)).map((n) => n.taskId),
    done: newestEndFirst(nodes.filter((n) => !isActive(graph, n))).map((n) => n.taskId),
  };
}

export function firstLevelAgents(graph: TaskGraph): { running: TaskId[]; done: TaskId[] } {
  return memoised(graph, 'firstLevel', () => {
    const { members, firstLevel } = family(graph);
    return split(graph, members.filter((n) => firstLevel.has(n.taskId)));
  });
}

// A parent's direct child agents, by the same split.
export function nestedOf(graph: TaskGraph, parent: TaskId): { active: TaskId[]; done: TaskId[] } {
  return memoised(graph, `nested:${parent}`, () => {
    const { running, done } = split(graph, (family(graph).agentsUnder.get(parent) ?? []).map((taskId) => graph.tasks.get(taskId)!));
    return { active: running, done };
  });
}

// The Subagents card's narrower list: of these agents, those that run or have a running agent under them. One whose own
// run has ended with only tasks still running is not among them; the panel's lists keep it.
export function onCard(graph: TaskGraph, taskIds: readonly TaskId[]): TaskId[] {
  return taskIds.filter((taskId) => graph.tasks.get(taskId)?.status === 'running' || agentsRunningUnder(graph, taskId) > 0);
}

export function backgroundRunning(graph: TaskGraph): TaskNode[] {
  return memoised(graph, 'backgroundRunning', () => nodesOf(graph).filter((n) => isBackgroundTask(n) && n.status === 'running'));
}

// Those not running, newest end first (a workflow read from disk with no status among them, as `workflows` lists it).
export function backgroundDone(graph: TaskGraph): TaskNode[] {
  return memoised(graph, 'backgroundDone', () => newestEndFirst(nodesOf(graph).filter((n) => isBackgroundTask(n) && n.status !== 'running')));
}

export function doneByKind(nodes: readonly TaskNode[]): { workflows: number; shells: number; monitors: number; other: number } {
  const of = (kind: TaskKind) => nodes.filter((n) => n.kind === kind).length;
  return { workflows: of('workflow'), shells: of('shell'), monitors: of('monitor'), other: of('other') };
}

export function doneByOutcome(graph: TaskGraph, taskIds: readonly TaskId[]): { failed: number; stopped: number } {
  const of = (status: TaskStatus) => taskIds.filter((taskId) => graph.tasks.get(taskId)?.status === status).length;
  return { failed: of('failed'), stopped: of('stopped') };
}
// The UX wave's U8b end

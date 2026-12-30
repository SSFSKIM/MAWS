// RW10 G13. The index stores references into LightLaunch, never events. A thing's
// places are its changes, not all the events that mention it: a child's tool calls
// need its start, but reading that start doesn't bring the child's entire transcript.
import { createHash } from 'node:crypto';
import { carriedOf, sheetDeliveriesOf } from '../engine/arrival-schema';
import { readPersonsContent } from '../engine/arrival';
import { blockedCallOf, blockedKey } from '../engine/blocked-call';
import { parseCronResult } from '../engine/cron-result';
import { handbackOf } from '../engine/handback';
import { isInterruptionMarker, isLocalCommand } from '../engine/prompt-kind';
import type { EventKind, SessionEvent } from '../graph/events';
import type { EventId } from '../graph/ids';
import type { LaunchTally, OpeningShort } from '../ipc/schema/session';
import { relayedMessageOf } from '../owner/relayed';
import { readMarked } from '../owner/marked';
import { isMessageTool } from '../owner/message-call';
import { parseSheetResult } from '../sheet/call';
import { ASYNC_RESULT, SHEET_TOOL } from '../sheet/form';

// A call can wait forever, and its command can be megabytes. Match a grant
// to the whole command, not to a light prefix, without holding its text.
const subjectOf = (call: Parameters<typeof blockedKey>[0]) => createHash('sha256').update(blockedKey(call), 'utf16le').digest('base64');

type Event<K extends EventKind> = Extract<SessionEvent, { kind: K }>;
type Relation = string | null;
const call = (id: unknown): Relation => typeof id === 'string' ? 'c:' + id : null;
const task = (id: unknown): Relation => typeof id === 'string' ? 't:' + id : null;
const message = (id: unknown): Relation => typeof id === 'string' ? 'm:' + id : null;
const sheet = (id: string) => 's:' + id;
const request = (e: { requestId: string; toolUseId?: string | null }) => ['r:' + e.requestId, call(e.toolUseId)];
const ask = (e: { askId: string; toolUseId: string | null }) => ['a:' + e.askId, call(e.toolUseId)];
const child = (e: { taskId: string; toolUseId?: string | null }) => [task(e.taskId), call(e.toolUseId)];
const hook = (e: { hookId: string }) => ['h:' + e.hookId];
const block = (e: { parentToolUseId: string | null; apiMessageId: string | null; blockIndex: number }) =>
  e.apiMessageId === null ? null : 'b:' + e.parentToolUseId + ':' + e.apiMessageId + ':' + e.blockIndex;
const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};

function references(e: Event<'user.message'>): Relation[] {
  const keys = [message(e.messageUuid), ...(e.joined ?? []).map(message)];
  if (!e.isSynthetic) for (const { read } of readPersonsContent(e.content).envelopes) keys.push(call(read.askId), 'a:' + read.askId);
  if (e.origin === 'peer' && e.agentId === null) keys.push(task(handbackOf(e.content)?.taskId));
  for (const entry of carriedOf(e.arrival)) {
    if (entry.class === 'answer') keys.push(call(entry.call));
    if (entry.class === 'task') keys.push(task(entry.taskId), call(entry.toolUseId));
  }
  for (const delivery of sheetDeliveriesOf(e.arrival)) {
    for (const { id } of delivery.answered) keys.push(sheet(id));
    for (const id of delivery.dismissed) keys.push(sheet(id));
  }
  return keys;
}

// null: no relationship beyond the enclosing turn and lane. Relations carried
// in a tool's reply also depend on the tool's name (result, below).
export const thingsOf: { readonly [K in EventKind]: ((e: Event<K>) => Relation[]) | null } = {
  'session.started': null, 'session.init': null, 'session.state': null, 'session.commands': null,
  'turn.started': (e) => [message(e.userMessageUuid)],
  'turn.ended': (e) => e.userMessageUuids.map(message),
  'command.lifecycle': (e) => [message(e.commandUuid)],
  'assistant.block.delta': (e) => [block(e), call(e.toolUseId)],
  'assistant.block.complete': (e) => [block(e), message(e.messageUuid), e.block.type === 'tool_use' ? call(e.block.id) : null, ...e.supersedes.map(message)],
  'user.message': references,
  'tool.use': (e) => [call(e.toolUseId), message(e.messageUuid)],
  'tool.safeguard': (e) => [call(e.toolUseId)],
  'tool.result': (e) => [call(e.toolUseId), message(e.messageUuid), task(object(e.structured).backgroundTaskId)],
  'tool.progress': (e) => [call(e.toolUseId), task(e.taskId)],
  'tool.summary': (e) => e.toolUseIds.map(call),
  'hook.started': hook, 'hook.finished': hook, 'hook.callback_requested': request, 'hook.callback_resolved': request,
  'permission.requested': request, 'permission.resolved': request, 'question.requested': request, 'question.answered': request,
  'plan.requested': request, 'plan.resolved': request, 'dialog.requested': request, 'dialog.resolved': request,
  'elicitation.requested': request, 'elicitation.resolved': request,
  'subagent.started': child, 'subagent.progress': child, 'subagent.finished': child,
  'subagent.message': (e) => [task(e.fromAgentId), task(e.toAgentId)],
  'task.started': child, 'task.updated': child, 'task.notification': child,
  'tasks.snapshot': (e) => e.tasks.map((t) => task(t.taskId)),
  'workflow.progress': child,
  'boundary.compaction': null, 'boundary.reset': null,
  'boundary.retraction': (e) => e.retractedMessageUuids.map(message),
  'boundary.rewind': (e) => [message(e.targetMessageUuid)],
  'usage.sample': null, 'context.sample': null,
  'error.raised': (e) => [call(e.toolUseId), task(e.taskId), e.requestId && 'r:' + e.requestId],
  'api.retry': null, 'session.reconnect': null, 'notice.posted': null, 'process.exited': null,
  'plugin.toast': null, 'plugin.status': null, 'plugin.log': null, 'plugin.invalidate': null, 'plugin.load_issue': null,
  'plugin.panes': null, 'plugin.scroll': null, 'plugin.focus': null, 'plugin.ask': null,
  'frame.unknown': null,
  'maws.ask.opened': ask, 'maws.ask.answered': ask, 'maws.ask.cancelled': ask,
  'maws.delivery.file': request, 'maws.pane.shown': request, 'maws.delivery.artifact': request, 'maws.browser.action': request,
  'side.thread.opened': (e) => ['side:' + e.childAppSessionId],
  'side.thread.summarised': (e) => ['side:' + e.childAppSessionId],
  'peer.message': (e) => [message(e.messageUuid)],
  'queue.transition': (e) => [message(e.messageUuid)],
};

export interface Indexed {
  id: EventId;
  seq: number | null;
  json: string | null;
  order: number;
  turn?: Turn;
  keys?: string | string[];
  initial?: Indexed;
  named?: (string | Indexed)[];
  taken?: Indexed;
  start?: boolean;
}
interface Turn {
  edges: Indexed[];
  human: boolean;
  hidden?: Indexed;
}
const limits = { turns: Infinity, waits: 100, work: 500, now: 64, jobs: 100, blocked: 100, teammates: 100, last: 3, names: 200 };
type Sort = keyof typeof limits;
type Status = keyof LaunchTally['agents'];
const counts = () => ({ running: 0, completed: 0, failed: 0, stopped: 0, exited: 0, unknown: 0 });
const visible = (p: Indexed) => !p.taken && !p.turn?.hidden;
type Change = { at: Indexed; key: string; sort: Sort; remove: boolean };

export class LaunchThings {
  private readonly places = new Map<string, Indexed | Indexed[]>();
  private readonly blocks = new Map<string, Indexed>();
  private readonly open = new Map<Sort, Map<string, Indexed>>();
  private readonly history: Change[] = [];
  private readonly plugins = new Map<string, Map<string, Indexed>>();
  private readonly turns: Turn[] = [];
  private readonly prompts = new Map<string, Indexed>();
  private readonly messages: Indexed[] = [];
  private readonly statuses = new Map<string, { group: 'agents' | 'tasks'; status: Status; at: Indexed }>();
  private readonly totals = { agents: counts(), tasks: counts(), reviews: { evaluated: 0, flagged: 0 } };
  private readonly verdicts = new Map<string, string>();
  private readonly ended = new Set<string>();
  private readonly calls = new Map<string, { place: Indexed; tool: string; subject?: string; deletion?: string }>();
  private readonly blocked = new Map<string, Set<string>>();
  private readonly grants = new Map<string, string[]>();
  private current?: Turn;
  private stopped?: Turn;
  private promptCount = 0;
  private firstMessage?: Indexed;

  private group(sort: Sort): Map<string, Indexed> {
    let found = this.open.get(sort);
    if (!found) this.open.set(sort, (found = new Map()));
    return found;
  }

  // Only the facts a revision can uncover need a history. A take-back pays for
  // restoring them once, never a later opening or page.
  private change(at: Indexed, sort: Sort, key: string, remove = false): void {
    this.history.push({ at, key, sort, remove });
    if (visible(at)) this.set(at, sort, key, remove);
  }

  private set(at: Indexed, sort: Sort, key: string, remove = false): void {
    const things = this.group(sort);
    if (remove) things.delete(key);
    else things.set(key, at);
  }

  private revise(): void {
    for (const { key, sort } of this.history) this.group(sort).delete(key);
    for (const { at, key, sort, remove } of this.history) if (visible(at)) this.set(at, sort, key, remove);
    this.promptCount = 0;
    for (const p of this.prompts.values()) if (visible(p)) ++this.promptCount;
    for (const [id, { place }] of this.calls) this.set(place, 'work', 'c:' + id, !visible(place));
    this.firstMessage = this.messages.find(visible);
    const asked = this.turns.findLast((turn) => turn.human && !turn.hidden)?.edges[0]?.order ?? -1;
    for (const [id, { at, status }] of this.statuses) {
      if (status === 'running') continue;
      this.set(at, 'work', 't:' + id, at.order < asked);
      if (at.order >= asked) this.ended.add(id);
      else this.ended.delete(id);
    }
  }

  // Most identifiers name one place only (the message of a single block).
  // Add a backlink only when there's another event the reader needs with it.
  private link(at: Indexed, key: string): void {
    const list = this.places.get(key);
    if (list === undefined) {
      this.places.set(key, at);
      return;
    }
    const back = (p: Indexed) => {
      if (p.keys === undefined) p.keys = key;
      else if (typeof p.keys === 'string') p.keys = [p.keys, key];
      else p.keys.push(key);
    };
    if (Array.isArray(list)) {
      if (list.length < 5) this.places.set(key, [...list, at]);
      else list.push(at);
    } else {
      back(list);
      this.places.set(key, [list, at]);
    }
    back(at);
  }

  private of(key: string): Indexed[] {
    const held = this.places.get(key);
    return held === undefined ? [] : Array.isArray(held) ? held : [held];
  }

  private status(at: Indexed, id: string, status: Status, agent?: boolean): void {
    const old = this.statuses.get(id);
    if (agent === undefined && !old) return;
    const group = agent === undefined ? old!.group : agent ? 'agents' : 'tasks';
    if (old) --this.totals[old.group][old.status];
    ++this.totals[group][status];
    this.statuses.set(id, { group, status, at });
    this.set(at, 'work', 't:' + id);
    if (status === 'running') this.ended.delete(id);
    else this.ended.add(id);
  }

  private review(id: string, verdict: string): void {
    const was = this.verdicts.get(id);
    if (was === verdict || verdict === 'not_evaluated') return;
    if (was === 'flagged') --this.totals.reviews.flagged;
    if (was && was !== 'skipped') --this.totals.reviews.evaluated;
    if (verdict === 'flagged') ++this.totals.reviews.flagged;
    if (verdict !== 'skipped') ++this.totals.reviews.evaluated;
    this.verdicts.set(id, verdict);
  }

  tally(launchId: string): LaunchTally {
    return { launchId, agents: { ...this.totals.agents }, tasks: { ...this.totals.tasks }, reviews: { ...this.totals.reviews }, prompts: this.promptCount, blocked: this.group('blocked').size };
  }

  messageBefore(place: Indexed): boolean {
    return this.firstMessage !== undefined && this.firstMessage.order < place.order;
  }

  add(e: SessionEvent, p: Indexed, initial?: Indexed): void {
    // The first delta places the block. Point subsequent deltas at that one
    // rather than keeping every piece alive after a completion.
    if (initial) {
      p.initial = initial;
      return;
    }
    const keys = thingsOf[e.kind]?.(e as never) ?? [];
    for (const key of keys) {
      if (key === null) continue;
      // A finished block knows its first delta directly. No later event
      // addresses a finished block by its streaming identity.
      if (key.startsWith('b:')) {
        if (e.kind === 'assistant.block.delta') {
          const earlier = this.blocks.get(key);
          if (earlier) p.initial = earlier;
          else this.blocks.set(key, p);
        } else {
          p.initial = this.blocks.get(key);
          this.blocks.delete(key);
        }
      } else this.link(p, key);
    }
    if (e.parentToolUseId !== null) (p.named ??= []).push('c:' + e.parentToolUseId);
    if (e.agentId !== null) (p.named ??= []).push('t:' + e.agentId);
    if ('parentTaskId' in e && e.parentTaskId) (p.named ??= []).push('t:' + e.parentTaskId);
    // As the window's currentOrOpen: output between a Stop marker and the
    // next turn's start is an implicit turn. A steer can land in it too.
    if (e.parentToolUseId === null && !this.current && (e.kind === 'assistant.block.delta' || e.kind === 'assistant.block.complete' || e.kind === 'tool.use')) {
      this.current = { edges: [p], human: true };
      this.turns.push(this.current);
      this.set(p, 'turns', 'running');
      p.start = true;
    }
    if (e.parentToolUseId === null) p.turn = this.current;
    if (e.parentToolUseId === null && e.agentId === null && (
      (e.kind === 'tool.use' && isMessageTool(e.toolName)) || relayedMessageOf(e) ||
      (e.kind === 'assistant.block.complete' && e.block.type === 'text' && typeof e.block.text === 'string' && e.block.text.includes('<') && readMarked(e.block.text).spans.length > 0)
    )) {
      this.change(p, 'last', 'message');
      this.messages.push(p);
      this.firstMessage ??= p;
    }
    switch (e.kind) {
      case 'session.started': case 'session.init': case 'session.state': case 'plugin.panes': case 'process.exited': case 'session.reconnect':
        this.set(p, 'now', e.kind);
        if (e.kind === 'process.exited') {
          for (const [id, old] of this.statuses) if (old.status === 'running') this.status(p, id, 'exited');
          this.group('turns').clear();
          this.group('waits').clear();
          for (const key of this.group('work').keys()) if (key.startsWith('c:')) this.group('work').delete(key);
          this.current = undefined;
        }
        break;
      case 'plugin.log': case 'plugin.status': case 'plugin.load_issue': {
        const plugin = this.plugins.get(e.plugin) ?? new Map<string, Indexed>();
        const key = e.kind === 'plugin.load_issue' ? e.level + ':' + e.message : e.kind;
        if (e.kind !== 'plugin.load_issue' || !plugin.has(key)) plugin.set(key, p);
        this.plugins.set(e.plugin, plugin);
        break;
      }
      case 'turn.started': {
        if (e.parentToolUseId !== null) break;
        const id = e.userMessageUuid;
        const prompt = id ? this.prompts.get(id) : undefined;
        if (id) this.began(p, id);
        if (this.current && prompt && !prompt.turn) {
          prompt.turn = p.turn = this.current;
          this.current.edges.push(p);
          break;
        }
        // Run order wins over write order: starting a queued prompt after
        // an intervening turn moves it past any more recent waiting prompts.
        const intervening = this.turns.at(-1)?.edges[0];
        if (prompt && intervening && prompt.order < intervening.order) p.initial = intervening;
        const turn: Turn = { edges: [p], human: e.origin === null || e.origin === 'human' || e.origin === 'peer' };
        this.turns.push(turn);
        this.current = p.turn = turn;
        if (prompt) prompt.turn = turn;
        this.set(p, 'turns', 'running');
        (prompt ?? p).start = true;
        if (turn.human) {
          for (const ended of this.ended) this.group('work').delete('t:' + ended);
          this.ended.clear();
        }
        break;
      }
      case 'turn.ended': {
        if (e.isEchoReceipt || e.parentToolUseId !== null) break;
        const turn = e.userMessageUuids.map((id) => this.of('m:' + id).find((q) => q !== p && q.turn)?.turn).find(Boolean)
          ?? (e.userMessageUuids.length === 0 ? this.current ?? this.stopped : undefined);
        p.turn = turn;
        if (!turn) break;
        turn.edges.push(p);
        if (this.current === turn) {
          this.current = undefined;
          this.group('turns').delete('running');
        }
        if (this.stopped === turn) {
          this.stopped = undefined;
          this.group('turns').delete('stopped');
        }
        if (turn.human) this.change(p, 'last', 'asked');
        break;
      }
      case 'command.lifecycle':
        if (e.state === 'started') {
          this.began(p, e.commandUuid);
          const prompt = this.prompts.get(e.commandUuid);
          if (prompt && this.current) prompt.turn = this.current;
        } else if (e.state !== 'queued') this.group('waits').delete('m:' + e.commandUuid);
        break;
      case 'user.message':
        for (const key of keys) if (key && (key.startsWith('s:') || key.startsWith('c:'))) this.change(p, 'waits', key, true);
        this.user(e, p);
        break;
      case 'tool.use': {
        const { to, name, id } = object(e.input);
        const blocked = blockedCallOf(e.toolName, e.input);
        this.calls.set(e.toolUseId, { place: p, tool: e.toolName, subject: blocked ? subjectOf(blocked) : undefined, deletion: e.toolName === 'CronDelete' && typeof id === 'string' ? id : undefined });
        this.set(p, 'work', 'c:' + e.toolUseId);
        if (e.toolName === 'Agent' || e.toolName === 'Task') {
          if (typeof name === 'string') this.change(p, 'names', name);
        }
        if (e.toolName === 'SendMessage' || e.toolName === 'MessageAgent') {
          // A future rename cannot name this message. A rewind restores the
          // preceding entry in the name table for the next message.
          for (const who of Array.isArray(to) ? to : [to]) {
            const named = typeof who === 'string' ? this.group('names').get(who) : undefined;
            if (named) (p.named ??= []).push(named);
          }
        }
        break;
      }
      case 'tool.result': this.result(e, p); break;
      case 'tool.safeguard': this.review(e.toolUseId, e.verdict); break;
      case 'maws.ask.opened': this.change(p, 'waits', 'a:' + e.askId); break;
      case 'maws.ask.answered': case 'maws.ask.cancelled': this.change(p, 'waits', 'a:' + e.askId, true); break;
      case 'permission.requested': case 'question.requested': case 'plan.requested': case 'dialog.requested': case 'elicitation.requested':
        this.change(p, 'waits', 'r:' + e.requestId); break;
      case 'permission.resolved': case 'question.answered': case 'plan.resolved': case 'dialog.resolved': case 'elicitation.resolved':
        this.change(p, 'waits', 'r:' + e.requestId, true); break;
      case 'task.started': case 'subagent.started':
        this.status(p, e.taskId, 'running', e.kind === 'subagent.started' || e.taskType === 'local_agent' || e.taskType === 'subagent');
        this.change(p, 'names', e.taskId);
        break;
      case 'tasks.snapshot':
        for (const t of e.tasks) if (!this.statuses.has(t.taskId)) this.status(p, t.taskId, 'running', t.taskType === 'local_agent' || t.taskType === 'subagent');
        break;
      case 'subagent.progress': case 'workflow.progress':
        if (!this.statuses.has(e.taskId)) this.status(p, e.taskId, 'running', e.kind === 'subagent.progress');
        break;
      case 'task.notification': case 'subagent.finished': this.status(p, e.taskId, e.status); break;
      case 'task.updated': {
        const status = e.patch.status;
        if (status === 'completed' || status === 'failed' || status === 'stopped' || status === 'running') this.status(p, e.taskId, status);
        if (status === 'killed' || status === 'pending') this.status(p, e.taskId, status === 'killed' ? 'stopped' : 'running');
        break;
      }
      case 'peer.message': if (e.fromName) this.change(p, 'names', e.from); break;
      case 'boundary.rewind': {
        const turn = this.of('m:' + e.targetMessageUuid).find((q) => q !== p && q.turn)?.turn;
        if (!turn || turn.hidden) break;
        for (const t of this.turns.splice(this.turns.indexOf(turn))) t.hidden = p;
        if (this.current?.hidden) {
          this.current = undefined;
          this.group('turns').delete('running');
        }
        this.revise();
        break;
      }
      case 'boundary.retraction': case 'assistant.block.complete': {
        const ids = e.kind === 'boundary.retraction' ? e.retractedMessageUuids : e.supersedes;
        for (const id of ids) for (const q of this.of('m:' + id)) if (q !== p) q.taken = p;
        if (ids.length) this.revise();
        break;
      }
    }
  }

  private began(p: Indexed, uuid: string): void {
    this.group('waits').delete('m:' + uuid);
    for (const key of this.grants.get(uuid) ?? []) {
      for (const id of this.blocked.get(key) ?? []) this.change(this.prompts.get(uuid) ?? p, 'blocked', id, true);
    }
  }

  private user(e: Event<'user.message'>, p: Indexed): void {
    if (e.isSynthetic || e.parentToolUseId !== null || e.bash || e.origin === 'bash_echo' || isLocalCommand(e.origin, e.content)) return;
    if (isInterruptionMarker(e.origin, e.content)) {
      if (this.current) {
        this.current.edges.push(p);
        this.stopped = this.current;
        this.current = undefined;
        this.group('turns').delete('running');
        this.set(p, 'turns', 'stopped');
        if (this.stopped.human) this.change(p, 'last', 'asked');
      }
      return;
    }
    const id = e.messageUuid ?? e.id;
    if (this.prompts.has(id)) return;
    const started = this.of('m:' + id).find((q) => q !== p && q.turn)?.turn;
    p.turn = started;
    if (!started) this.set(p, 'waits', 'm:' + id);
    if (e.origin !== null && e.origin !== 'human') return;
    this.prompts.set(id, p);
    ++this.promptCount;
    this.change(p, 'last', 'prompt');
    const grants = carriedOf(e.arrival).flatMap((v) => v.class === 'consent' ? [subjectOf(v)] : []);
    if (grants.length) this.grants.set(id, grants);
  }

  private result(e: Event<'tool.result'>, p: Indexed): void {
    this.review(e.toolUseId, e.safeguard);
    this.group('work').delete('c:' + e.toolUseId);
    const called = this.calls.get(e.toolUseId);
    if (!called) return;
    this.calls.delete(e.toolUseId);
    const { place: use, tool: toolName, subject, deletion } = called;
    if (e.denial === 'automode-blocked' && !e.parentToolUseId && subject) {
      const same = this.blocked.get(subject) ?? new Set<string>();
      this.blocked.set(subject, same.add(e.toolUseId));
      this.change(use, 'blocked', e.toolUseId);
    }
    if (e.isError || e.parentToolUseId !== null) return;
    if (toolName === 'ListAgents') this.change(use, 'teammates', 'listing');
    if (deletion !== undefined) this.change(use, 'jobs', deletion, true);
    if (toolName !== SHEET_TOOL && toolName !== 'CronCreate') return;
    const text = typeof e.content === 'string' ? e.content : e.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (toolName === 'CronCreate') {
      const id = parseCronResult(text)?.id ?? object(e.structured).id;
      if (typeof id === 'string') this.change(use, 'jobs', id);
    } else if (toolName === SHEET_TOOL) {
      if (text.split('\n', 1)[0] === ASYNC_RESULT) this.change(use, 'waits', 'c:' + e.toolUseId);
      const result = parseSheetResult(text);
      if (result?.form !== 'sentences') return;
      for (const { id } of [...result.added, ...result.revised]) {
        this.link(p, sheet(id));
        this.change(use, 'waits', sheet(id));
      }
      for (const id of result.withdrew) {
        this.link(p, sheet(id));
        this.change(use, 'waits', sheet(id), true);
      }
    }
  }

  // Traverse each connected witness set atomically. No half of a failed task can
  // appear as a running one. A missing sort stays explicit, including on a page.
  witnesses<T extends Indexed>(part: readonly T[], includeOpen: boolean, bytes: number, cost: (event: T) => number): { events: T[]; short: OpeningShort } {
    const first = part[0]!.order;
    const kept = new Set<Indexed>();
    const done = new Set<string>();
    const short: OpeningShort = {};
    const named = new Set<string | Indexed>();
    const omittedNames = new Set<string | Indexed>();
    let work = bytes + part.length * 10;
    const take = (root: Indexed): boolean => {
      const queue = [root];
      const next = new Set<Indexed>();
      const links = new Set<string>();
      let need = 0;
      while (queue.length > 0) {
        const p = queue.pop()!;
        if (!p.json || kept.has(p) || next.has(p) || (p !== root && p.order >= first)) continue;
        if (--work < 0) return false;
        next.add(p);
        if (p.order < first && (need += cost(p as T)) > bytes) return false;
        if (p.turn) {
          for (const edge of p.turn.edges) if (edge.order < first) queue.push(edge);
          if (p.turn.hidden) queue.push(p.turn.hidden);
        }
        if (p.taken) queue.push(p.taken);
        if (p.initial) queue.push(p.initial);
        for (const key of typeof p.keys === 'string' ? [p.keys] : p.keys ?? []) {
          if (done.has(key) || links.has(key)) continue;
          links.add(key);
          const places = this.of(key);
          for (const q of places) {
            if (q.order >= first) break;
            if (--work < 0) return false;
            queue.push(q);
          }
        }
        for (const key of p.named ?? []) {
          if (named.size === limits.names && !named.has(key)) {
            omittedNames.add(key);
            short.names = named.size + omittedNames.size;
            continue;
          }
          named.add(key);
          const who = typeof key === 'string' ? this.of(key)[0] : key;
          if (who) queue.push(who);
        }
      }
      bytes -= need;
      for (const p of next) kept.add(p);
      for (const key of links) done.add(key);
      return true;
    };
    if (includeOpen) {
      for (const sort of Object.keys(limits) as Sort[]) {
        if (sort === 'names') continue; // only the names an event referred to
        if (sort === 'now') {
          let plugins = 0;
          for (const plugin of this.plugins.values()) {
            if (++plugins > limits.now || work <= 0) { short.now = this.plugins.size; break; }
            for (const p of plugin.values()) if (p.order < first && !take(p)) { short.now = this.plugins.size; break; }
          }
        }
        const open = this.group(sort);
        let n = 0;
        for (const p of open.values()) {
          if (++n > limits[sort] || work <= 0) { short[sort] = open.size; break; }
          if (p.order < first && !take(p)) short[sort] = open.size;
        }
      }
    }
    for (const p of part) if (!take(p)) short.work ??= Math.max(1, this.group('work').size);
    return { events: [...kept].filter((p) => p.order < first).sort((a, b) => a.order - b.order) as T[], short };
  }
}

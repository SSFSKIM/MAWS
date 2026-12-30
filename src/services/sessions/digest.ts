// The digest fold (C5 execution document, Interfaces "Main modules", *Digest fold*): the live facts a sidebar row, a
// hover card and a status line show, folded from X1 events by a pure reducer over the parent conversation only.
//
// Three rules come before the table. Partition: an event with `agentId` or `parentToolUseId` set is child-agent
// traffic (forwarded child messages, C4's sidecar backfill with its own turn.started/turn.ended) and touches only the
// pending count; the child-agent counts come from the parent's own subagent.started/finished. Echo receipts: a
// `turn.ended { isEchoReceipt }` and a `user.message { origin: 'bash_echo' }` are not turns. Deduplication by event id
// over a bounded window lives in `foldEvents`, since `foldDigest` is pure per event.
import { basename } from 'node:path';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionDigest } from '@shared/ipc/schema';
import type { HeldState } from '@shared/triage/facts';
import type { EngineSessionStatus } from '@shared/engine/status';
import { messageLine, previewLine } from '@shared/owner/preview';
import { isMessageTool, messageCallText } from '@shared/owner/message-call'; // P4-R7
import { relayedMessageOf } from '@shared/owner/relayed';
import { isWebFetch, webFetchUrl } from '@shared/engine/web-fetch'; // UX wave U3b

export const SEEN_WINDOW = 2_000;
const LAST_LINE_MAX = 160;

export function emptyDigest(appSessionId: AppSessionId): SessionDigest {
  return {
    appSessionId, phase: 'idle', activity: null, lastAssistantLine: null, turnStartedAt: null, lastTurnEndedAt: null,
    context: null, cost: null, childAgents: { active: 0, done: 0 }, pendingRequests: 0, revision: 0,
    availability: 'resumable', // P2-A: a placeholder; the read model derives the digest's availability at every commit
  };
}

const REQUESTED = new Set<SessionEvent['kind']>(['permission.requested', 'question.requested', 'plan.requested', 'dialog.requested', 'elicitation.requested']);
const RESOLVED = new Set<SessionEvent['kind']>(['permission.resolved', 'question.answered', 'plan.resolved', 'dialog.resolved', 'elicitation.resolved']);

const input = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function activityForTool(toolName: string, toolInput: unknown): string {
  const args = input(toolInput);
  // UX wave U3b (M5): every web fetch, the web plugin's among them
  if (isWebFetch(toolName)) {
    try {
      return `Fetching ${new URL(webFetchUrl(toolInput) ?? '').host}`;
    } catch {
      return 'Fetching';
    }
  }
  switch (toolName) {
    case 'Bash':
      return `Running ${text(args.command).slice(0, 60)}`;
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
      return `Editing ${basename(text(args.file_path))}`;
    case 'Read':
      return `Reading ${basename(text(args.file_path))}`;
    case 'Glob':
    case 'Grep':
      return 'Searching';
    default:
      return `Running ${toolName}`;
  }
}

// The line a text block shows in a summary: the owner-aware preview (E11 F2b, `@shared/owner/preview`), chosen from the
// whole block before the cap, ANSI stripped (a MessageDisplay hook's display form carries colour codes, which the
// transcript strips too; W1).
function firstLine(block: { type: string } & Record<string, unknown>): string | null {
  if (block.type !== 'text') return null;
  return previewLine(text(block.text), LAST_LINE_MAX);
}

// The engine reports cost as the process's running total (`result.total_cost_usd`; the probe's pass2/rewind results read
// 0.0555, 0.0614, 0.0674), so a sample replaces the process's total rather than adding to it. A session outlives its
// processes, and the engine carries its cost across them: at exit it records the running total in the transcript
// (2.1.283's `cost-state` entry) and a resumed process restores it, so the resumed total continues the conversation's
// (resume-fork-start ends at 0.02668, the resume of the same id, resume-fork-no-replay, reads 0.02951 after one short
// turn, and the next resume 0.03220). The restored part is the previous process's final total: the session's cost is
// what every finished process added beyond what it restored, plus what the live one has added. A resume the ledger
// cannot place alone takes its restored part from the transcript's last `cost-state` (restored-cost.ts), which the read
// model reads and applies as a correction (`restoreCost`): a first total below the restored figure, counted from zero
// until the transcript answers (a process resumed while the previous one still ran restored nothing,
// pass2/resume-live-second; one resumed after a process killed before it could record its total, SIGKILL, restored the
// older figure on disk), and any first total after an exit by a signal. Not covered: a fork restores its source's
// total (resume-fork-cli, p1-fork-session-flag) while its own transcript carries none of the source's `cost-state`, so a
// forked session starts at its source's cost. A synthesised `turn.ended` (`seq: null`, C4's backfill from disk, where no
// accounting is recorded per turn) carries no cost and leaves the ledger alone.
export interface CostLedger {
  finishedUsd: number; // what the processes that exited added beyond what each restored
  restoredUsd: number; // the live process's restored part: the previous process's final total
  runningUsd: number; // the live process's running total, restored part included
  awaitingFirst: boolean; // a process exited and its successor has reported no total yet
  signalled: boolean; // that exit was a signal's: the process may have recorded no total (SIGKILL)
  // while the transcript is to say what the live process restored: its first total and its predecessor's last sampled
  // total; a new object per process, so a correction read for one never lands on its successor
  restoring: { firstUsd: number; previousUsd: number } | null;
}

// A session's ledger when its fold begins: a cost already on the digest (scripted by the stub, seeded, or folded before
// main restarted) is the live process's running total, all of it its own.
export const costLedger = (d: SessionDigest): CostLedger => ({ finishedUsd: 0, restoredUsd: 0, runningUsd: d.cost?.totalUsd ?? 0, awaitingFirst: false, signalled: false, restoring: null });

// The session's cost the ledger holds.
export const costOf = (ledger: CostLedger) => ledger.finishedUsd + ledger.runningUsd - ledger.restoredUsd;

// A process's running total: the first one after an exit tells whether the process restored its predecessor's.
const sample = (ledger: CostLedger, totalUsd: number): CostLedger => {
  if (!ledger.awaitingFirst) return { ...ledger, runningUsd: totalUsd };
  const below = totalUsd < ledger.restoredUsd;
  const restoring = below || ledger.signalled ? { firstUsd: totalUsd, previousUsd: ledger.restoredUsd } : null;
  return { ...ledger, restoredUsd: below ? 0 : ledger.restoredUsd, runningUsd: totalUsd, awaitingFirst: false, restoring };
};

// The transcript's word on what the live process restored (restored-cost.ts: its last `cost-state` total, 0 when it holds
// none, null when it cannot say). A process's first total carries what it restored, so a figure above it was recorded
// after the process started (its predecessor still ran when it was resumed) and the ledger's own rule stands. The
// restored part is at most the predecessor's last sampled total: a figure above that one is what the predecessor spent
// after its last sample and recorded at its shutdown (stopped mid-turn, then killed past the stop ladder), its own spend
// and not its successor's, so the last sample stays the restored part.
export function restoreCost(ledger: CostLedger, restoredUsd: number | null): CostLedger {
  if (ledger.restoring === null) return ledger;
  const taken = restoredUsd !== null && restoredUsd <= ledger.restoring.firstUsd;
  return { ...ledger, restoredUsd: taken ? Math.min(restoredUsd, ledger.restoring.previousUsd) : ledger.restoredUsd, restoring: null };
}

export function foldCost(ledger: CostLedger, event: SessionEvent): CostLedger {
  if (event.agentId !== null || event.parentToolUseId !== null) return ledger; // a child's cost is inside the parent's total
  switch (event.kind) {
    case 'turn.ended':
      return event.isEchoReceipt || event.seq === null ? ledger : sample(ledger, event.costUsd);
    case 'usage.sample':
      return sample(ledger, event.costUsd);
    case 'process.exited':
      return { finishedUsd: costOf(ledger), restoredUsd: ledger.runningUsd, runningUsd: ledger.runningUsd, awaitingFirst: true, signalled: event.signal !== null, restoring: null };
    default:
      return ledger;
  }
}

const withCost = (d: SessionDigest, totalUsd: number): SessionDigest => ({ ...d, cost: { totalUsd, sinceSeenUsd: d.cost?.sinceSeenUsd ?? 0 } });

// P4-R7: a message tool's calls waiting for their results, by tool use, each with the line its message shows: the
// session's state beside the ledger, since a call and its result arrive in different batches. An accepted call's line
// becomes the last line, as a text block's does (`@shared/owner/message-call`).
export type MessageCalls = Map<string, string | null>;

/** RW10 G3: the engine session each of a digest's words is of (its `from`), the read model's to keep. */
export interface DigestSources { line?: SessionId; activity?: SessionId; context?: SessionId }
const SAID = { line: 'lastAssistantLine', activity: 'activity', context: 'context' } as const;
const PARTS = Object.keys(SAID) as (keyof DigestSources)[];
/** What moved from `prev` to `next` was said by `session`, and the line where it was said anew (`line`), the same words or not; what stands is still whose it was. */
export function noteSources(sources: DigestSources, prev: Omit<SessionDigest, 'availability'>, next: Omit<SessionDigest, 'availability'>, session: SessionId, line = false): void {
  if (line) sources.line = session;
  for (const part of PARTS) if (next[SAID[part]] !== prev[SAID[part]]) sources[part] = session;
}
/** The digest with whose its words are. */
export function withSources<D extends Omit<SessionDigest, 'availability'>>(d: D, sources: DigestSources): D {
  const { from: _from, ...rest } = d;
  void _from;
  const from = [...new Set(PARTS.flatMap((part) => (rest[SAID[part]] === null ? [] : (sources[part] ?? []))))];
  return { ...rest, ...(from.length > 0 && { from }) } as D;
}

// One event on its own: the digest's cost is taken as its process's running total (`foldEvents` carries the ledger,
// and a message call's wait for its result).
export function foldDigest(prev: SessionDigest, event: SessionEvent): SessionDigest {
  return foldWithLedger(prev, event, foldCost(costLedger(prev), event), new Map());
}

/** RW10 G3: that an agent of the session's own started or finished, which the engine host says as that agent's. */
const ofOwnAgent = (event: SessionEvent): boolean =>
  (event.kind === 'subagent.started' || event.kind === 'subagent.finished') && event.parentToolUseId === null && event.agentId === (event.taskId as string);
/** With no process there is no agent of it that runs. */
const withoutAgents = (d: SessionDigest): SessionDigest => (d.childAgents.active === 0 ? d : { ...d, childAgents: { ...d.childAgents, active: 0 } });

// `ledger` is the session's cost ledger after this event (`foldCost`); `spoke` is called where it says a last line.
function foldWithLedger(prev: SessionDigest, event: SessionEvent, ledger: CostLedger, messages: MessageCalls, spoke: () => void = () => {}): SessionDigest {
  const says = (line: string): SessionDigest => (spoke(), { ...d, lastAssistantLine: line });
  const pending = REQUESTED.has(event.kind) ? 1 : RESOLVED.has(event.kind) ? -1 : 0;
  const d = pending === 0 ? prev : { ...prev, pendingRequests: Math.max(0, prev.pendingRequests + pending) };

  if ((event.agentId !== null || event.parentToolUseId !== null) && !ofOwnAgent(event)) return d; // child traffic

  switch (event.kind) {
    case 'turn.started':
      return { ...d, phase: 'working', turnStartedAt: event.at, activity: 'Thinking' };
    case 'assistant.block.delta':
      return event.thinkingDelta !== null ? { ...d, activity: 'Thinking' } : d;
    case 'tool.use':
      // P4-R7: a message call is no work: the activity stays what it was, and its line waits for the result
      if (isMessageTool(event.toolName)) {
        const text = messageCallText(event.input);
        messages.set(event.toolUseId, text === null ? null : messageLine(text, LAST_LINE_MAX));
        return d;
      }
      return { ...d, activity: activityForTool(event.toolName, event.input) };
    case 'tool.result': {
      if (!messages.has(event.toolUseId)) return { ...d, activity: 'Working' };
      const line = messages.get(event.toolUseId);
      messages.delete(event.toolUseId);
      return line != null && !event.isError ? says(line) : d;
    }
    case 'subagent.message': {
      const relayed = relayedMessageOf(event);
      const line = relayed === null ? null : messageLine(relayed.text, LAST_LINE_MAX);
      return line === null ? d : says(line);
    }
    case 'assistant.block.complete': {
      const line = firstLine(event.block);
      return line === null ? d : says(line);
    }
    case 'session.state':
      // C12: the engine's `idle` follows every result (X6 emits the frames from C12 M5 on), so it keeps a failed turn failed
      if (event.state === 'idle' && d.phase === 'failed') return d;
      return { ...d, phase: event.state === 'requires_action' ? 'waiting' : event.state === 'running' ? 'working' : 'idle' };
    case 'turn.ended': {
      if (event.isEchoReceipt) return d;
      messages.clear(); // P4-R7: a call its turn ended without answering sent nothing
      // An interrupt is the human's stop, not a failure: `aborted_streaming` mid-reply, `aborted_tools` mid-tool (debt
      // wave 5), as C3's attention service and C6's divider (`isAbortedReason`) read every `aborted_*` reason. Nor is an
      // API error the session's end (the owner's ruling, 2026-10-30): the transcript shows it where it happened, and the
      // session waits for the next prompt like any other.
      const failed = event.isError && !event.terminalReason?.startsWith('aborted_') && event.terminalReason !== 'api_error';
      // UX wave U4a (decision 6): the turn a message sent now ended goes idle and leaves lastTurnEndedAt where it was, so
      // main's "Turn finished" and the unread mark, which hang on that time moving, fire once, at the message's own end
      const ended: SessionDigest = { ...d, phase: failed ? 'failed' : 'idle', lastTurnEndedAt: event.endedForMessage === true ? d.lastTurnEndedAt : event.at, activity: null };
      return event.seq === null ? ended : withCost(ended, costOf(ledger));
    }
    case 'context.sample':
      return {
        ...d,
        context: {
          percent: event.percentage,
          totalTokens: Math.round(event.totalTokens),
          maxTokens: Math.round(event.maxTokens),
          // no threshold applies when the engine reports autocompact off (debt wave 4), whatever figure it still sends
          autoCompactThreshold: !event.isAutoCompactEnabled || event.autoCompactThreshold === null ? null : Math.round(event.autoCompactThreshold),
        },
      };
    case 'usage.sample':
      return withCost(d, costOf(ledger));
    case 'subagent.started':
      return { ...d, childAgents: { ...d.childAgents, active: d.childAgents.active + 1 } };
    case 'subagent.finished':
      return { ...d, childAgents: { active: Math.max(0, d.childAgents.active - 1), done: d.childAgents.done + 1 } };
    case 'process.exited':
      if (d.background !== undefined || d.childAgents.active > 0) return foldWithLedger(withoutAgents(withBackground(d, null)), event, ledger, messages); // it ends with the process
      // C12: a release under the memory budget reads idle with the released mark (an existing mark kept); E10: so does
      // the supervisor's idle release, with no limit
      if (event.reason === 'budget' && event.budget !== null) return { ...d, phase: 'idle', activity: null, pendingRequests: 0, released: d.released ?? { at: event.at, reason: 'budget', limitKiB: event.budget.limitKiB } };
      if (event.reason === 'idle') return { ...d, phase: 'idle', activity: null, pendingRequests: 0, released: d.released ?? { at: event.at, reason: 'idle', limitKiB: null } }; // E10
      // The broker retires every pending item on exit (they become one `interrupted` attention item).
      // P5 O16 M3b (D58a): a crash whose cause is the handover's failed re-initialize is resumed at once: no failure
      return { ...d, phase: event.reason === 'crash' && event.cause === undefined ? 'failed' : 'exited', activity: null, pendingRequests: 0 };
    case 'session.reconnect':
      return event.phase === 'attempting' ? { ...d, activity: 'Reconnecting' } : d;
    case 'boundary.compaction':
      return d.phase === 'working' ? { ...d, activity: 'Compacting' } : d;
    default:
      return d; // user.message (bash echoes included) and every other kind leave the digest alone
  }
}

// Folds a batch, skipping ids already in `seen` (a backfill overlapping a snapshot, a repeated batch) and keeping the
// last SEEN_WINDOW ids. `seen` and `ledger` are the caller's per-session state, mutated here; insertion order is age
// order.
//
// Liveness: `live` says the session has a live process (the read model's call: an engine status in starting,
// initializing, ready or exiting, or a replay run the host plays). Without one the events are history — C4 following or
// backfilling a transcript nobody here runs — and move only the last line, context and pending count, never the
// phase, activity, turn times or child agents, so replayed history never turns a done or foreign session idle or
// gives it an active child. P4-R7: `messages`, the session's message calls awaiting results, is the caller's too.
export function foldEvents(
  prev: SessionDigest,
  seen: Set<string>,
  events: SessionEvent[],
  ledger: CostLedger = costLedger(prev),
  live = true,
  messages: MessageCalls = new Map(),
  sources: DigestSources = {}, // RW10 G3: the caller's too
): SessionDigest {
  let digest = prev;
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (seen.size > SEEN_WINDOW) seen.delete(seen.values().next().value as string);
    Object.assign(ledger, foldCost(ledger, event));
    let spoke = false;
    const next = foldWithLedger(digest, event, ledger, messages, () => (spoke = true));
    const was = digest;
    digest = live
      ? next
      : { ...next, phase: digest.phase, activity: digest.activity, turnStartedAt: digest.turnStartedAt, lastTurnEndedAt: digest.lastTurnEndedAt, childAgents: digest.childAgents };
    noteSources(sources, was, digest, event.sessionId, spoke);
  }
  return digest;
}

// C3's process table onto the digest's phase: a launching process is `starting`, an exited one `exited` unless the
// digest already says `failed`; a process that became ready while the digest still says `starting` takes the engine
// state's phase (the events that would otherwise say so may have preceded the fold).
// C12: a release (exit reason `budget`) reads idle with the released mark, an existing mark kept; a launch drops it.
// E10: the supervisor's idle release (exit reason `idle`) too, its mark with no limit.
export function applyStatusToDigest(d: SessionDigest, status: EngineSessionStatus): SessionDigest {
  const tasks = status.process === 'exited' ? [] : status.backgroundTasks.filter((task) => !task.ambient);
  const next = withBackground(d, tasks.length === 0 ? null : { waiting: tasks.filter((task) => task.waiting === true).length });
  return phaseOfStatus(status.process === 'exited' ? withoutAgents(next) : next, status);
}

/** The digest with the work that goes on in the background; null for none, the field then left out. */
function withBackground(d: SessionDigest, background: NonNullable<SessionDigest['background']> | null): SessionDigest {
  if (background !== null) return { ...d, background };
  if (d.background === undefined) return d;
  const { background: _background, ...rest } = d;
  void _background;
  return rest;
}

function phaseOfStatus(d: SessionDigest, status: EngineSessionStatus): SessionDigest {
  switch (status.process) {
    case 'starting':
    case 'initializing':
      return withoutReleased({ ...d, phase: 'starting' }); // C12
    case 'exited':
      // C12 start
      if (status.exit?.reason === 'budget' && status.exit.release !== null) return { ...d, phase: 'idle', activity: null, released: d.released ?? { at: status.exit.at, reason: 'budget', limitKiB: status.exit.release.limitKiB } };
      if (status.exit?.reason === 'idle') return { ...d, phase: 'idle', activity: null, released: d.released ?? { at: status.exit.at, reason: 'idle', limitKiB: null } }; // E10
      // C12 end
      return d.phase === 'failed' ? d : { ...d, phase: 'exited', activity: null };
    case 'ready':
      if (d.phase !== 'starting') return d;
      return { ...d, phase: status.engineState === 'running' ? 'working' : status.engineState === 'requires_action' ? 'waiting' : 'idle' };
    default:
      return d;
  }
}

// P5 O9 M6: a session a terminal or a background job holds, driven through its sminos bridge, reads its live phase from
// the bridge rather than today's `foreign` (the spine's lane A driver, src/services/lane-a/driver.ts `LaneAView`): waiting while a
// request is pending (as `requires_action` reads for a MAWS session), working while its main turn runs, else idle; the
// activity from the main loop's running tool, as the fold names one, `Working` once its result came, `Thinking` before
// any. Its availability stays `foreign_held`: MAWS never starts a second writer on it.
export interface BridgedPhase {
  running: boolean; // the main loop's turn
  pending: number; // its requests that stop it and that MAWS has not answered (UX wave U1a, UC-1: the lane A list's waiting
  // requests but asynchronous questions, src/services/lane-a/attention.ts `stopping`), not the bridge's whole `pending`
  tool: { tool: string; input: unknown; running: boolean } | null; // the main loop's latest tool call of the turn
}
// A turn that is over leaves its commands and agents running, which the bridge does not count: the engine's record of the
// process does (`held`), `busy` while an agent runs and `shell` while only commands do, an agent's own among them.
export function bridgedDigest({ running, pending, tool }: BridgedPhase, held?: HeldState): Pick<SessionDigest, 'phase' | 'activity' | 'pendingRequests' | 'background'> {
  const activity = !running ? null : tool === null ? 'Thinking' : tool.running ? activityForTool(tool.tool, tool.input) : 'Working';
  const background = !running && (held?.state === 'busy' || held?.state === 'shell');
  return { phase: pending > 0 ? 'waiting' : running ? 'working' : 'idle', activity, pendingRequests: pending, ...(background && { background: { waiting: 0 } }) };
}

// C12 start: the digest without the released mark (the field is optional, so it is left out rather than set undefined)
export function withoutReleased(d: SessionDigest): SessionDigest {
  if (d.released === undefined) return d;
  const { released: _released, ...rest } = d;
  void _released;
  return rest;
}
// C12 end

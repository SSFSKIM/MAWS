// The memory budget's policy (charter §4.4 as amended 2026-09-29; C12 execution document, Interfaces "The policy"):
// which live processes hold something an exit would lose (their hard reasons), which are candidates for a release,
// and, when the sum of the engine process trees passes the budget, the one to release now. Pure: the process table
// (process-table.ts) calls `evaluate` after each memory sample and at a policy change, and acts on the verdict.
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus, HardReason } from '@shared/engine/status';
import { listedStateful } from '@shared/engine/stateful-servers'; // perf-under-load M14

export type { HardReason } from '@shared/engine/status';

export const DEFAULT_BUDGET_FRACTION = 0.25;
export const EXITED_RING = 500; // events an exited stream keeps in memory; older ranges rebuild from the journal
export const EXITED_ROWS_MAX = 24; // exited rows the host keeps; the oldest exit goes first

// W7: `enabled` false is the budget switched off in settings: nothing is over, so nothing is released and no flag rises.
export interface BudgetPolicy { enabled: boolean; limitKiB: number; statefulMcpServers: readonly string[] }

export interface BudgetInput {
  rows: readonly EngineSessionStatus[];
  policy: BudgetPolicy;
  quiet: ReadonlySet<AppSessionId>; // rows whose lastEventSeq is unchanged since the previous sample
  releasing: AppSessionId | null; // a budget ladder still in flight
  previousOverWithoutCandidate: boolean; // the previous sample's `over && candidates === 0`
  // Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D2, R4-3): prestarts' hidden rows. Their memory
  // counts; they are in no list and no count, and one is released before any other row (its owner ends it)
  hidden?: ReadonlySet<AppSessionId>;
}

export interface BudgetVerdict {
  totalKiB: number; limitKiB: number; over: boolean; unmeasured: number; // live rows with no sample yet (counted as 0)
  release: AppSessionId | null; // at most one per evaluation; null while `releasing`
  blocked: { appSessionId: AppSessionId; reasons: HardReason[] }[]; // live rows with a hard reason, with why
  settling: number; // rows with no hard reason that are not yet candidates (engine running or waiting, not quiet, unmeasured, launching)
  candidates: number;
  overWithoutCandidate: boolean; // over with no candidate now and at the previous sample
}

// The default budget for a machine with `totalBytes` of physical memory (`os.totalmem()`), in KiB.
export function defaultBudgetKiB(totalBytes: number): number {
  return Math.floor((totalBytes / 1024) * DEFAULT_BUDGET_FRACTION);
}

// What the process holds, in a fixed order. An open turn is also the queue's `busy`, so `busy` is named only without
// one. P5 O2 M2: `background_tasks` also names a cron and unreadable work (`holdsWork`). Ambient background tasks are
// left out: the engine marks them as housekeeping it does not surface as user work (every skip_transcript task, such
// as a memory extraction or a dream, and auto-started watchers; the SDK's `SDKBackgroundTasksChangedMessage.tasks[].
// ambient`), and an auto-started watcher would otherwise hold a process forever. Grants never appear (the snapshot
// re-applies on resume), nor does a server the owner did not list.
export function hardReasons(s: EngineSessionStatus, stateful: ReadonlySet<string>): HardReason[] {
  const reasons: HardReason[] = [];
  if (s.turn !== null) reasons.push('turn');
  else if (s.busy) reasons.push('busy');
  if (s.backgroundTasks.some((t) => !t.ambient) || holdsWork(s)) reasons.push('background_tasks');
  if (s.pendingRequests > 0 || s.pendingPlan !== null) reasons.push('pending_request');
  if (s.queue.length > 0) reasons.push('queued_messages');
  if (s.heldPeerMessages.length > 0) reasons.push('held_peer_message');
  if (s.mcpServers.some((m) => listedStateful(stateful, m) && (m.status === 'connected' || m.status === 'pending'))) reasons.push('stateful_mcp');
  return reasons;
}

// P5 O2 M2: the work beyond the task list (work-state.ts): a cron the last Stop listed, or work the host cannot read now,
// which counts as work (P5 §2's strict release). Folded into `background_tasks`, since a new HardReason member would be a
// breaking change to an engine-host output; the status's `work` carries the detail. O16 M5: and a process under the
// engine that is its work (holder/descendants.ts; null, unreadable, is also `unknown`). P5 O17 M7 (Interfaces §E): and a
// headless tab's hold, `held` or `unknown`, which only the idle release's clock sets aside (isIdleRowIgnoringBrowser).
const holdsWork = (s: EngineSessionStatus): boolean => s.work !== undefined && (s.work.unknown !== null || s.work.crons.length > 0 || (s.work.descendants ?? 0) !== 0 || s.work.holds?.browser !== undefined);

// A process whose tree is in the sum: launched and not already in its termination ladder (a tree in its ladder, up
// to 7 s, is never counted twice).
const LIVE: ReadonlySet<EngineSessionStatus['process']> = new Set(['starting', 'initializing', 'ready']);

// An engine state that rules a row out: the engine said it is working or waiting. `unknown` does not: the pinned engine
// reports its state (`session_state_changed`) only under CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS, which X6 sets from
// C12 M5 on (pass3/launch-env-state-events.jsonl); before the first frame, or on a launch without it (M3's live run), a
// row reads `unknown`, and its turn, work in flight and quiet stand in for the state: an engine's own follow-up turn
// after its background tasks end moves `lastEventSeq` first and then opens a turn.
const ENGINE_ACTIVE: ReadonlySet<EngineSessionStatus['engineState']> = new Set(['running', 'requires_action']);

// P5 O16 D70: a turn under way by the host's own status: one open, the session busy, or the engine working or waiting.
// The idle row's test below and an idle reap's last read before its SIGTERM (holder/reap.ts) are this one predicate.
export function turnUnderWay(s: EngineSessionStatus): boolean {
  return s.turn !== null || s.busy || ENGINE_ACTIVE.has(s.engineState);
}

// E10: a row the supervisor's idle clock may release (E10 execution document, §Design 1 "Idle exit, and idle rows"):
// ready, holding no hard reason, and not working or waiting by the engine's own word (as the budget rules a row out).
export function isIdleRow(s: EngineSessionStatus, stateful: ReadonlySet<string>): boolean {
  return s.process === 'ready' && !turnUnderWay(s) && hardReasons(s, stateful).length === 0;
}

// P5 O17 M7 (Interfaces §E; D20): `isIdleRow` with the browser hold set aside, the idle release's clock alone: a session
// idle in every way but its headless tab starts its clock, and at its due time the release asks `mawsd` to close the
// tab rather than take the session (idle-release.ts). The due check and the reap still read `isIdleRow`.
export function isIdleRowIgnoringBrowser(s: EngineSessionStatus, stateful: ReadonlySet<string>): boolean {
  if (s.work?.holds?.browser === undefined) return isIdleRow(s, stateful);
  const holds = { ...s.work.holds };
  delete holds.browser;
  return isIdleRow({ ...s, work: { ...s.work, holds } }, stateful);
}
const NONE: ReadonlySet<string> = new Set();
// A process that has nothing of the person's or the agent's under way, so an archive may end it unasked. A headless tab
// and a server the owner listed as stateful are what it keeps, not work: both go with the session the person puts away.
export const onlyWaits = (s: EngineSessionStatus): boolean => isIdleRowIgnoringBrowser(s, NONE);

export function evaluate(input: BudgetInput): BudgetVerdict {
  const stateful = new Set(input.policy.statefulMcpServers);
  const live = input.rows.filter((s) => LIVE.has(s.process));
  let totalKiB = 0;
  let unmeasured = 0;
  const blocked: BudgetVerdict['blocked'] = [];
  const candidates: EngineSessionStatus[] = [];
  let settling = 0;
  let hidden: AppSessionId | null = null; // ticket 851, M2
  for (const s of live) {
    const tree = s.memory.treeRssKiB;
    if (tree === null) unmeasured += 1;
    else totalKiB += tree;
    if (input.hidden?.has(s.appSessionId)) {
      hidden ??= s.appSessionId;
      continue;
    }
    const reasons = hardReasons(s, stateful);
    if (reasons.length > 0) blocked.push({ appSessionId: s.appSessionId, reasons });
    else if (s.process === 'ready' && !ENGINE_ACTIVE.has(s.engineState) && tree !== null && input.quiet.has(s.appSessionId)) candidates.push(s);
    else settling += 1;
  }
  const over = input.policy.enabled && totalKiB > input.policy.limitKiB; // W7: off, never over
  const lru = candidates.reduce<EngineSessionStatus | null>((best, s) => (best === null || s.lastUsedAt < best.lastUsedAt || (s.lastUsedAt === best.lastUsedAt && s.appSessionId < best.appSessionId) ? s : best), null);
  return {
    totalKiB, limitKiB: input.policy.limitKiB, over, unmeasured,
    release: over && hidden !== null ? hidden : over && input.releasing === null && lru !== null ? lru.appSessionId : null, // ticket 851: a hidden row first
    blocked, settling, candidates: candidates.length,
    overWithoutCandidate: over && hidden === null && candidates.length === 0 && input.previousOverWithoutCandidate,
  };
}

// What a subagent is doing now, for its row's working detail line (Derivation,
// *Child traffic*): read from the turn that owns the row, whose `children` hold the child's own events (never rendered
// in the parent) and whose events hold the `subagent.progress` and completion events of its task. And what each turn
// did, whatever the reader disclosed (`turnActivity`, C8's summary).
import type { SessionEvent } from '@shared/graph/events';
import { cellOf } from './cells';
import { turnWork } from './derive';
import type { TranscriptState, TurnState, TurnWork } from './reduce';
import type { SubagentRef, TurnId } from './rows';
import { turnOrchestration, type TurnOrchestration } from './orchestration'; // E7
import { textOf, toolDoing, wordsOfCall } from './told';

type ToolUse = Extract<SessionEvent, { kind: 'tool.use' }>;

export interface SubagentActivity {
  doing: string | null; // its latest call in that call's own words ("Reading table.test.tsx"), else the engine's words for it, else its tool's
  steps: number;
  startedAt: string | null;
  finished: boolean;
}

export function subagentActivity(turn: TurnState, ref: SubagentRef): SubagentActivity {
  let reported: string | null = null;
  let finished = false;
  let startedAt: string | null = null;
  let steps = 0;
  for (const event of turn.events) {
    if ((event.kind === 'subagent.finished' || event.kind === 'task.notification') && event.taskId === ref.taskId) finished = true;
    else if (event.kind === 'subagent.progress' && event.taskId === ref.taskId) {
      // with nothing to say, the engine repeats what the agent was started for
      if (event.description !== '' && event.description !== ref.name) reported = event.description;
      else if (event.lastToolName !== null) reported = toolDoing(event.lastToolName);
      steps = event.usage.toolUses;
    } else if (startedAt === null && ((event.kind === 'tool.use' && event.toolUseId === ref.toolUseId) || (event.kind === 'subagent.started' && event.taskId === ref.taskId))) startedAt = event.at;
  }
  const child = ref.toolUseId === null ? undefined : turn.children.get(ref.toolUseId);
  const use = child?.findLast((event) => event.kind === 'tool.use');
  if (use?.kind !== 'tool.use') return { doing: reported, steps, startedAt, finished };
  return { doing: doingOf(use), steps: Math.max(steps, child!.reduce((n, event) => n + (event.kind === 'tool.use' ? 1 : 0), 0)), startedAt, finished };
}

const doings = new WeakMap<ToolUse, string>();
function doingOf(use: ToolUse): string {
  let doing = doings.get(use);
  if (doing === undefined) {
    const record = { use, result: null, safeguard: 'not_evaluated' as const, elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false };
    doings.set(use, (doing = textOf(wordsOfCall(cellOf(record, { closed: false, stopped: false, continued: new Set(), lastAt: use.at }, false)))));
  }
  return doing;
}

// What a turn did, whatever the reader disclosed (C8's ask, Public surface; the shape of C8a's proposal under C6's
// names): the files it read and edited and the tools it used, one entry per use, and its children. The disclosed rows
// drop cells and subagent rows when a turn collapses; this projection does not. A selector over the per-turn
// derivation: the work is computed with the turn's rows and memoised beside them (derive.ts, `turnWork`), and each
// entry is kept on the `TurnState` reference, which a turn keeps until an event changes it, so a ui change recomputes
// nothing.
export interface TurnActivity extends TurnWork, TurnOrchestration /* E7: the turn's cron calls and listings */ {
  turnId: TurnId;
  origin: 'human' | 'engine' | 'peer';
  state: TurnState['state'];
  startedAt: string;
  endedAt: string | null;
}

// Per lineage (its shared per-turn memo map), each turn's entry keyed on (id, version) like `turnWork`: a delta batch
// clones the open turn without bumping its version, and must not produce a new entry (whole-branch review).
const byTurn = new WeakMap<TranscriptState['memo'], Map<TurnState['id'], { version: number; activity: TurnActivity }>>();
// The list, per lineage: the same array while no turn changed.
const lists = new WeakMap<TranscriptState['memo'], TurnActivity[]>();

// One entry per turn in `state.order`; an unchanged turn keeps its entry, and an unchanged list is the same array.
export function turnActivity(state: TranscriptState): TurnActivity[] {
  let entries = byTurn.get(state.memo);
  if (!entries) byTurn.set(state.memo, (entries = new Map()));
  const known = entries;
  const list = state.order.map((id) => {
    const turn = state.turns.get(id)!;
    const kept = known.get(id);
    if (kept && kept.version === turn.version) return kept.activity;
    const activity: TurnActivity = { turnId: turn.id, origin: turn.origin, state: turn.state, startedAt: turn.startedAt, endedAt: turn.endedAt, ...turnWork(state, turn),
      ...turnOrchestration(turn) }; // E7
    known.set(id, { version: turn.version, activity });
    return activity;
  });
  const previous = lists.get(state.memo);
  if (previous && previous.length === list.length && previous.every((entry, i) => entry === list[i])) return previous;
  lists.set(state.memo, list);
  return list;
}

// The Subagents card (UX wave U8b, M8; its execution document, decisions 1 to 6 and 8, Interfaces §D, §E and §F): drawn
// while an agent of the session runs. Its heading counts every running agent (`runningAgents`, the panel's `Running N`)
// and opens the Subagents panel. Its rows are the first-level agents that run or have a running agent under them
// (`onCard`), four at most and then `N more`; each row is the agent's mark, its name, one line of its own state and a
// coarse elapsed time. A row with running agents under it shows `(+N)` and an arrow, a control of its own that opens
// them beneath the row, one level at a time, by the set the panel shares (`useOpenAgents`); a press anywhere else on a
// row opens that agent in the panel. `N finished`, the panel's Done count, is its last line and opens that fold.
import { useId, useMemo } from 'react';
import type { AgentId, AppSessionId, TaskId } from '@shared/graph/ids';
import { WAITING_TONE_CLASS } from '../../attention/derive'; // the question sheet's C3 look wave (L5)
import { selectPendingOf, useAttention } from '../../stores/attention';
import { SubagentGlyph } from '../../transcript';
import { SUBAGENTS_COPY } from '../../tools/agents/copy';
import { agentsRunningUnder, emptyGraph, firstLevelAgents, isEnded, listedAgent, nestedOf, onCard, rowSecondLine, rowTitle, runningAgents, type TaskGraph, type TaskNode } from '../../tools/agents/model/task-graph';
import { openOf, useOpenAgents } from '../../tools/agents/open-agents';
import { useTaskGraph } from '../../tools/agents/store';
import { Disclosure } from '../../tools/agents/subagents/AgentRow';
import { hiddenRunning, useHiddenAgents, useModAgentRow } from '../../tools/agents/subagents/mod-row'; // mod client repair, U4
import { agentWaitsOf, outcomeWord, refOf, type AgentWait } from '../../tools/agents/subagents/shared';
import { AGENT_TOOL_IDS } from '../../tools/agents/tool-ids';
import { Tip } from '../../ui/tip';
import { SUMMARY_COPY } from '../copy';
import { panelHost } from '../host';
import { CARD_ROWS, coarseElapsed, RunningCard, useCardClock } from './RunningCard';

const EMPTY_GRAPH = emptyGraph();

export interface CardAgentRow {
  taskId: TaskId;
  depth: number;
  orphan: boolean; // a first-level row whose parent the session does not list (`· nested`)
}

// The card's rows: the first four first-level agents `onCard` keeps, each followed, while the person has opened it, by
// its direct children by the same rule, and theirs under an opened child. Mod client repair, U4: a row a mod hides takes
// no place among the four, its children stand where it would, and it stays in the list, for its row is what asks the mod.
// Pure.
const NONE: ReadonlySet<TaskId> = new Set();
export function cardAgentRows(graph: TaskGraph, open: ReadonlySet<TaskId>, hidden: ReadonlySet<TaskId> = NONE): { rows: CardAgentRow[]; more: number } {
  const rows: CardAgentRow[] = [];
  const seen = new Set<TaskId>(); // a parent cycle the engine cannot make lists nobody twice
  const visit = (taskId: TaskId, depth: number) => {
    if (seen.has(taskId)) return;
    seen.add(taskId);
    rows.push({ taskId, depth, orphan: depth === 0 && (graph.tasks.get(taskId)?.agent?.parentAgentId ?? null) !== null });
    const gone = hidden.has(taskId);
    if (open.has(taskId) || gone) for (const child of onCard(graph, nestedOf(graph, taskId).active)) visit(child, gone ? depth : depth + 1);
  };
  const first = onCard(graph, firstLevelAgents(graph).running);
  let end = 0;
  for (let drawn = 0; end < first.length && drawn < CARD_ROWS; end += 1) if (!hidden.has(first[end]!)) drawn += 1;
  first.slice(0, end).forEach((taskId) => visit(taskId, 0));
  return { rows, more: first.length - end };
}

// The Subagents panel through the host (M8 decision 4: it comes into view in place of the tab in view), a pinned tab
// on another session following this one first.
export const openSubagents = (appSessionId: AppSessionId, params: { agentId?: AgentId; section?: 'done' } = {}) =>
  panelHost.addTool(AGENT_TOOL_IDS.subagents, { appSessionId, params: { ...params, appSessionId } });

export function SubagentsCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const graph = useTaskGraph((s) => s.entries.get(appSessionId)?.graph ?? EMPTY_GRAPH);
  const open = useOpenAgents((s) => openOf(s, appSessionId));
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  // An agent with an open request of its own: the panel's source (Interfaces §C.6).
  const waiting = useMemo(() => agentWaitsOf(pending), [pending]);
  const hidden = useHiddenAgents(appSessionId, useMemo(() => [...graph.tasks.keys()], [graph]));
  const { rows, more } = useMemo(() => cardAgentRows(graph, open, hidden), [graph, open, hidden]);
  const nodes = rows.map((row) => graph.tasks.get(row.taskId)!);
  const now = useCardClock(nodes);
  const running = runningAgents(graph);
  if (running === 0) return null;
  const drawn = running - hiddenRunning(graph, hidden);
  return (
    <RunningCard
      title={SUMMARY_COPY.sections.subagents}
      running={drawn}
      more={more}
      finished={firstLevelAgents(graph).done.length}
      onOpen={() => openSubagents(appSessionId)}
      onFinished={() => openSubagents(appSessionId, { section: 'done' })}
    >
      {rows.map((row, i) => (
        <CardAgentRowView
          key={row.taskId}
          appSessionId={appSessionId}
          row={row}
          node={nodes[i]!}
          graph={graph}
          waiting={waiting.get(row.taskId as string) ?? null}
          now={now}
          onOpen={() => openSubagents(appSessionId, { agentId: row.taskId as unknown as AgentId })}
          under={agentsRunningUnder(graph, row.taskId) > 0 ? { open: open.has(row.taskId), onToggle: () => useOpenAgents.getState().toggle(appSessionId, row.taskId) } : null}
        />
      ))}
    </RunningCard>
  );
}

// The row's one line: `Approval needed` while a request of its own waits (`Question waiting`, calm, while all that waits
// is sheet questions: `agentWaitsOf`); else its activity (`Working` without one); for
// an agent whose own run has ended, kept by an agent running under it, its outcome word without a time. Never what runs
// under it.
function stateOf(node: TaskNode, waiting: AgentWait | null): { text: string; tone: string } {
  if (waiting !== null) return { text: waiting.word, tone: WAITING_TONE_CLASS[waiting.tone] };
  if (isEnded(node.status)) return { text: outcomeWord(node), tone: node.status === 'failed' ? 'text-danger' : 'text-fg-muted' };
  return { text: rowSecondLine(node), tone: 'text-fg-muted' };
}

// Two sibling controls, as the panel's row (`AgentRow`): the row's own button laid over the whole row, its content drawn
// above it with pointer events passing through, and the disclosure between the content and the elapsed time; two
// keyboard stops, the row first. A nested row is indented 16 px with a rule at its left.
function CardAgentRowView({ appSessionId, row, node, graph, waiting, now, onOpen, under }: {
  appSessionId: AppSessionId;
  row: CardAgentRow;
  node: TaskNode;
  graph: TaskGraph;
  waiting: AgentWait | null; // its own requests' word and tone (`agentWaitsOf`)
  now: number;
  onOpen: () => void;
  under: { open: boolean; onToggle: () => void } | null;
}) {
  const id = useId();
  const mod = useModAgentRow(appSessionId, row.taskId, node.status);
  const title = mod.words ?? mod.title ?? rowTitle(node);
  const state = mod.words === null || waiting !== null ? stateOf(node, waiting) : null; // a mod's drawing stands for the row's words, never for what waits
  const parent = row.orphan ? graph.tasks.get(node.agent!.parentAgentId as unknown as TaskId) : undefined;
  const childOf = !row.orphan ? null : parent !== undefined && listedAgent(parent) ? SUBAGENTS_COPY.childOf(rowTitle(parent)) : SUBAGENTS_COPY.childOfUnlisted;
  if (mod.hidden) return null;
  return (
    <div
      data-agent-row={row.taskId}
      data-depth={row.depth}
      data-waiting={waiting !== null || undefined}
      style={{ marginInlineStart: row.depth * 16 }}
      className={`relative flex min-h-10 items-stretch ${row.depth > 0 ? 'border-l border-border-strong' : ''}`}
    >
      {/* the words over the row let the pointer through to it, so a nested row's parent is the row's tooltip and its
          description (ticket 815), the open button its keyboard owner, as the panel's row has its reason (T166) */}
      <Tip content={childOf} description={childOf}>
        <button
          type="button"
          data-part="open"
          aria-labelledby={`${id}-text ${id}-elapsed`}
          onClick={onOpen}
          className="absolute inset-0 outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2"
        />
      </Tip>
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-3">
        <SubagentGlyph agent={refOf(node)} className="shrink-0 text-ui text-accent" />
        <span id={`${id}-text`} className="min-w-0 flex-1 text-left">
          <span className="block min-w-0 truncate font-medium">
            <span data-part="title">{title}</span>
            {row.orphan && (
              <span data-part="nested" className="ml-1.5 text-ui-sm font-normal text-fg-muted">
                {SUBAGENTS_COPY.nested}
              </span>
            )}
          </span>
          {state !== null && (
            <span data-part="line" title={state.text} className={`block min-w-0 truncate text-ui-sm ${state.tone}`}>
              {state.text}
            </span>
          )}
        </span>
      </span>
      {under && <Disclosure taskId={row.taskId} title={title} graph={graph} open={under.open} onToggle={under.onToggle} />}
      <span id={`${id}-elapsed`} data-part="elapsed" className="pointer-events-none relative flex shrink-0 items-center pr-3 pl-2 text-ui-sm whitespace-nowrap text-fg-muted tabular-nums">
        {coarseElapsed(node, now)}
      </span>
    </div>
  );
}

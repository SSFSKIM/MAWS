// The Agents card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 6): the session's agents as one tree. A
// row is the agent's mark, its name, one line of what it does or found, and its time; pressing it opens that agent in
// the Agents panel, and its arrow opens the agents under it. Nothing moves under the pointer: rows keep the order they
// started in, one that ends changes its mark in place, and while the pointer is in the card nothing goes behind the count
// or folds. What the person folded and which branches they opened are the session's, kept across restarts
// (../../tools/agents/open-agents.ts); the branches are the panel's own set, so both show the same tree. A branch is
// closed until they open it, and says how many run under it; the heading's own control, or its ⌥-click, opens or closes
// every branch at once.
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import type { AgentId, AppSessionId, TaskId } from '@shared/graph/ids';
import { plainLine } from '@shared/owner/plain-line';
import { WAITING_TONE_CLASS } from '../../attention/derive';
import { readable, useWhileShown } from '../../app/shown';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { SUBAGENTS_COPY } from '../../tools/agents/copy';
import { elapsedOf, spanWords } from '../../tools/agents/model/elapsed';
import { agentsRunningUnder, emptyGraph, isEnded, outcomeSummary, rowSecondLine, rowTitle, type TaskGraph, type TaskNode } from '../../tools/agents/model/task-graph';
import { foldsOf, openOf, useOpenAgents } from '../../tools/agents/open-agents';
import { useTaskGraph } from '../../tools/agents/store';
import { hasAgentsUnder } from '../../tools/agents/subagents/panel-rows';
import { useHiddenAgents, useModAgentRow } from '../../tools/agents/subagents/mod-row';
import { agentWaitsOf, outcomeWord, SLOW_TICK_MS, useTicker, type AgentWait } from '../../tools/agents/subagents/shared';
import { AGENT_TOOL_IDS } from '../../tools/agents/tool-ids';
import { agentsNotHere, EarlierNote, useLaunchTally } from '../../lane-b/EarlierNote'; // RW10 G13
import { Mark } from '../../ui/Mark';
import { Standing } from '../../ui/standing';
import { Tip } from '../../ui/tip';
import { CARDS_COPY } from '../copy';
import { panelHost } from '../host';
import { agentCounts, agentsStand, cardAgents, firstLevel, foldedAgents, under, type AgentCounts } from './agents-model';
import { CardFrame, Chevron, Counts, FOCUS, MoreButton, RunMark, useHeldWhile, type RunState } from './parts';
import { useSaidAndDone } from './session-transcript';

const COPY = CARDS_COPY.agents;
const EMPTY_GRAPH = emptyGraph();
const graphs = readable(useTaskGraph);
const attention = readable(useAttention);
const NONE: ReadonlySet<TaskId> = new Set();

// The Agents panel through the host, a pinned tab on another session following this one first.
export const openSubagents = (appSessionId: AppSessionId, params: { agentId?: AgentId; section?: 'done' } = {}) =>
  panelHost.addTool(AGENT_TOOL_IDS.subagents, { appSessionId, params: { ...params, appSessionId } });

/** The session's agents as the card and the line over a tab count them; null when the card is not drawn. */
export function useAgents(appSessionId: AppSessionId): { graph: TaskGraph; waits: ReadonlyMap<string, AgentWait>; counts: AgentCounts; asked: string | null } | null {
  const graph = useWhileShown(graphs, (s) => s.entries.get(appSessionId)?.graph ?? EMPTY_GRAPH);
  const pending = useWhileShown(attention, (s) => selectPendingOf(s, appSessionId));
  const { asked } = useSaidAndDone(appSessionId);
  const waits = useMemo(() => agentWaitsOf(pending), [pending]);
  const waiting = useMemo(() => new Set(waits.keys()), [waits]);
  const counts = useMemo(() => agentCounts(graph, waiting, asked), [graph, waiting, asked]);
  if (!agentsStand(graph, asked)) return null;
  return { graph, waits, counts, asked };
}

export function AgentsCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const agents = useAgents(appSessionId);
  const failed = useWhileShown(graphs, (s) => {
    const entry = s.entries.get(appSessionId);
    return entry?.phase === 'failed' ? (entry.error ?? '') : null;
  });
  if (agents === null) {
    if (failed === null) return null;
    return (
      <CardFrame title={COPY.title}>
        <Standing inCard className="px-1.5! pb-1!" state={{ kind: 'failed', title: COPY.couldNot, reason: failed || null, retry: null }} />
      </CardFrame>
    );
  }
  return <Tree appSessionId={appSessionId} {...agents} />;
}

function Tree({ appSessionId, graph, waits, counts, asked }: { appSessionId: AppSessionId; graph: TaskGraph; waits: ReadonlyMap<string, AgentWait>; counts: AgentCounts; asked: string | null }) {
  const [inside, setInside] = useState(false);
  const goesOn = useHeldWhile(counts.running + counts.waiting > 0, inside);
  useEffect(() => void useOpenAgents.getState().load(), []);
  const kept = useOpenAgents((s) => foldsOf(s, appSessionId));
  const card = kept.card ?? goesOn;
  const earlier = kept.earlier ?? false;
  const open = useOpenAgents((s) => openOf(s, appSessionId));
  const hidden = useHiddenAgents(appSessionId, useMemo(() => cardAgents(graph).map((node) => node.taskId), [graph]));
  const first = useMemo(() => firstLevel(graph), [graph]);
  const waiting = useMemo(() => new Set(waits.keys()), [waits]);
  const settled = useHeldWhile(foldedAgents(graph, asked, waiting).join('\n'), inside);
  const behind = useMemo(() => (settled === '' ? NONE : new Set(settled.split('\n') as TaskId[])), [settled]);
  const now = useTicker(card && counts.running > 0, SLOW_TICK_MS);
  const hiddenOf = (state: 'running' | 'ended') => [...hidden].filter((id) => (graph.tasks.get(id)?.status === 'running') === (state === 'running')).length;
  const running = counts.running - hiddenOf('running');
  const done = counts.done - hiddenOf('ended');
  const props = { appSessionId, graph, waits, open, now, level: 0 };
  const older = first.filter((id) => behind.has(id));
  const missing = agentsNotHere(appSessionId, useLaunchTally(appSessionId));
  const branches = first.some((id) => hasAgentsUnder(graph, id));
  const anyOpen = first.some((id) => open.has(id));
  const all = () => {
    const opens = !card || !anyOpen;
    useOpenAgents.getState().setAll(appSessionId, opens ? cardAgents(graph).flatMap((node) => (hasAgentsUnder(graph, node.taskId) ? [node.taskId] : [])) : []);
    if (!card) useOpenAgents.getState().fold(appSessionId, { card: true });
  };
  return (
    <CardFrame
      title={COPY.title}
      hidden={running + done + counts.waiting + counts.failed + counts.earlier <= 0} // a mod hides every one: its rows still ask
      onInside={setInside}
      fold={{ open: card, onToggle: () => useOpenAgents.getState().fold(appSessionId, { card: !card }), ...(branches && { onAll: all }) }}
      control={card && branches && <AllBranches open={anyOpen} onClick={all} />}
      right={<Counts parts={[{ n: running, words: COPY.running }, { n: counts.waiting, words: COPY.waiting, tone: 'text-warning' }, { n: counts.failed, words: COPY.failed, tone: 'text-danger' }, { n: done, words: COPY.done }, { n: counts.earlier, words: COPY.failedEarlier }]} />}
    >
      <div onKeyDown={moveInTree}>
        {first.filter((id) => !behind.has(id)).map((id) => <Branch key={id} id={id} {...props} />)}
        {older.length > 0 && (
          <MoreButton expanded={earlier} onClick={() => useOpenAgents.getState().fold(appSessionId, { earlier: !earlier })}>
            {COPY.moreDone(older.length)}
          </MoreButton>
        )}
        {earlier && older.map((id) => <Branch key={id} id={id} {...props} />)}
        <EarlierNote appSessionId={appSessionId} count={cardAgents(graph).length} missing={missing} className="pr-2 pl-[29px]" />
      </div>
    </CardFrame>
  );
}

function AllBranches({ open, onClick }: { open: boolean; onClick(): void }) {
  const words = open ? COPY.closeAll : COPY.openAll;
  return (
    <Tip content={words}>
      <button type="button" data-part="all-branches" aria-label={words} onClick={onClick} className={`grid size-6 shrink-0 place-items-center rounded-md text-fg-muted ${FOCUS} hover:bg-bg-hover hover:text-fg`}>
        <Mark className="size-3.5">
          <path d={open ? 'm6 3.5 4 4 4-4M6 16.5l4-4 4 4' : 'm6 7.5 4-4 4 4M6 12.5l4 4 4-4'} />
        </Mark>
      </button>
    </Tip>
  );
}

interface BranchProps {
  id: TaskId;
  level: number;
  appSessionId: AppSessionId;
  graph: TaskGraph;
  waits: ReadonlyMap<string, AgentWait>;
  open: ReadonlySet<TaskId>;
  now: number;
}

// An agent and, while it is open, those under it. One a mod hides draws nothing, and its own stand where it would.
function Branch({ id, level, ...rest }: BranchProps) {
  const { appSessionId, graph, waits, open, now } = rest;
  const node = graph.tasks.get(id);
  const mod = useModAgentRow(appSessionId, id, node?.status ?? 'unknown');
  if (node === undefined) return null;
  const kids = under(graph, id);
  const opened = open.has(id);
  return (
    <>
      {!mod.hidden && (
        <AgentLine
          appSessionId={appSessionId}
          node={node}
          level={level}
          title={mod.words ?? mod.title ?? rowTitle(node)}
          own={mod.words === null}
          wait={waits.get(id as string) ?? null}
          under={kids.length === 0 ? null : { open: opened, running: agentsRunningUnder(graph, id) }}
          now={now}
        />
      )}
      {(opened || mod.hidden) && kids.map((kid) => <Branch key={kid} id={kid} level={mod.hidden ? level : level + 1} {...rest} />)}
    </>
  );
}

const STATE: Partial<Record<TaskNode['status'], RunState>> = { running: 'running', completed: 'done', failed: 'failed' };

/** What it does or found, on one line: what it waits for the person with; else its activity; else its result. */
function lineOf(node: TaskNode, wait: AgentWait | null): { text: string; tone: string } | null {
  if (wait !== null) return { text: wait.word, tone: WAITING_TONE_CLASS[wait.tone] };
  if (!isEnded(node.status)) return { text: rowSecondLine(node), tone: 'text-fg-muted' };
  const said = outcomeSummary(node);
  const found = said === null ? null : plainLine(said) || null;
  if (node.status === 'failed') return { text: found ?? node.reason ?? COPY.failedNow, tone: 'text-danger' };
  if (node.status === 'completed') return found === null ? null : { text: found, tone: 'text-fg-muted' };
  return { text: found ?? outcomeWord(node), tone: 'text-fg-muted' };
}

function AgentLine({ appSessionId, node, level, title, own, wait, under: below, now }: {
  appSessionId: AppSessionId;
  node: TaskNode;
  level: number;
  title: string;
  own: boolean; // its line is MAWS's; a mod's drawing stands for it, never for what waits
  wait: AgentWait | null;
  under: { open: boolean; running: number } | null;
  now: number;
}) {
  const id = useId();
  const line = own || wait !== null ? lineOf(node, wait) : null;
  const elapsed = elapsedOf(node, now);
  const state: RunState = wait !== null ? 'waiting' : (STATE[node.status] ?? 'stopped');
  const toggle = () => useOpenAgents.getState().toggle(appSessionId, node.taskId);
  return (
    <div data-agent-row={node.taskId} data-level={level} data-state={state} className="relative flex min-h-[29px] min-w-0 items-center rounded-md hover:bg-bg-hover" style={{ paddingInlineStart: 4 + level * 17 }}>
      {/* the row's own press lies over the whole row; its arrow, a control of its own, above it */}
      <Tip content={line === null ? title : <><span className="block font-medium">{title}</span><span className="line-clamp-6 block">{line.text}</span></>} description={null}>
        <button type="button" data-part="open" aria-labelledby={`${id}-text ${id}-time`} onClick={() => openSubagents(appSessionId, { agentId: node.taskId as unknown as AgentId })} className={`absolute inset-0 rounded-md ${FOCUS}`} />
      </Tip>
      {below === null ? (
        <span className="w-4 shrink-0" />
      ) : (
        <button type="button" data-part="under" aria-expanded={below.open} aria-label={SUBAGENTS_COPY.underLabel(below.open ? 0 : below.running, title)} onClick={toggle} className={`relative grid h-[29px] w-4 shrink-0 place-items-center rounded-sm text-fg-muted ${FOCUS} hover:text-fg`}>
          <Chevron open={below.open} />
        </button>
      )}
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-1.5 py-[3px] pr-1.5 pl-0.5">
        <span id={`${id}-text`} className="flex min-w-0 flex-1 items-center gap-1.5">
          <RunMark state={state} {...(wait !== null && { tone: WAITING_TONE_CLASS[wait.tone] })} />
          <span className="min-w-0 truncate">
            <span data-part="title">{title}</span>
            {line !== null && <span data-part="line" className={`ml-1.5 ${line.tone}`}>{line.text}</span>}
          </span>
          {below !== null && !below.open && below.running > 0 && <span aria-hidden data-part="under-count" className="shrink-0 text-ui-sm text-fg-muted tabular-nums">{COPY.under(below.running)}</span>}
        </span>
        <span id={`${id}-time`} data-part="time" className="shrink-0 text-ui-sm whitespace-nowrap text-fg-muted tabular-nums">
          {elapsed === null ? '' : spanWords(elapsed)}
        </span>
      </span>
    </div>
  );
}

// The arrow keys over the rows, as a tree has them: up and down between agents, right to open one, left to close it or
// go to the one it is under. Tab still reaches every row and arrow.
function moveInTree(event: KeyboardEvent<HTMLElement>): void {
  const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 0, ArrowLeft: 0 }[event.key];
  if (step === undefined || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-agent-row]')];
  const at = rows.findIndex((row) => row.contains(event.target as Node));
  if (at === -1) return;
  const row = rows[at]!;
  event.preventDefault();
  const focus = (to: HTMLElement | undefined) => to?.querySelector<HTMLElement>('[data-part="open"]')?.focus();
  if (step !== 0) return focus(rows[at + step]);
  const arrow = row.querySelector<HTMLElement>('[data-part="under"]');
  const opened = arrow?.getAttribute('aria-expanded') === 'true';
  if (event.key === 'ArrowRight') return opened ? focus(rows[at + 1]) : arrow?.click();
  if (opened) return arrow?.click();
  focus(rows.slice(0, at).findLast((above) => Number(above.dataset.level) < Number(row.dataset.level)));
}

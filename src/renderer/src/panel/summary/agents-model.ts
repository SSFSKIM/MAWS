// What the Agents card lists (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 6), over the session's task
// graph and pure. The whole tree in the order the agents started, so one that ends keeps its place and only its mark
// changes. Those that go on, wait or came of what was asked last stand in the list; the finished ones of before are
// behind one count, as are the earliest finished ones of a long run.
import type { TaskId } from '@shared/graph/ids';
import { agentsRunningUnder, firstLevelAgents, listedAgent, nestedOf, type TaskGraph, type TaskNode } from '../../tools/agents/model/task-graph';

export const AGENT_ROWS = 8; // the first-level rows drawn before finished ones go behind the count

/** The agents the card speaks of: those the session lists and whose end or run is known. */
export const cardAgents = (graph: TaskGraph): TaskNode[] => [...graph.tasks.values()].filter((node) => listedAgent(node) && node.status !== 'unknown');

const order = (graph: TaskGraph, ids: readonly TaskId[]): TaskId[] => {
  if (ids.length < 2) return [...ids];
  const wanted = new Set(ids);
  return [...graph.tasks.keys()].filter((id) => wanted.has(id));
};
export const firstLevel = (graph: TaskGraph): TaskId[] => {
  const { running, done } = firstLevelAgents(graph);
  return order(graph, [...running, ...done]);
};
export const under = (graph: TaskGraph, parent: TaskId): TaskId[] => {
  const { active, done } = nestedOf(graph, parent);
  return order(graph, [...active, ...done]);
};

const goesOn = (graph: TaskGraph, id: TaskId): boolean => graph.tasks.get(id)?.status === 'running' || agentsRunningUnder(graph, id) > 0;
// When it ran, as far as it is told: an agent read from a disk, as one of a terminal's session is, has no start, but its end
// has a time where it was seen to run here
const ranAt = (node: TaskNode | undefined): string | null => node?.startedAt ?? node?.endedAt ?? null;
const since = (node: TaskNode | undefined, asked: string | null): boolean => asked === null || ranAt(node) === null || Date.parse(ranAt(node)!) >= Date.parse(asked);

/**
 * Whether the card is drawn: while an agent runs, and after it until a turn someone asked for has ended having started
 * none. `asked`: when the newest of those that are over began (`last-turn.ts`); null, none is known to be over.
 */
export function agentsStand(graph: TaskGraph, asked: string | null): boolean {
  const agents = cardAgents(graph);
  if (agents.some((node) => node.status === 'running')) return true;
  // One with neither time is known from the disk alone, so it is of before what is loaded
  return agents.some((node) => ranAt(node) !== null && since(node, asked));
}

/** The first-level agents that go behind the count, by name; none of them goes on, waits or failed since the last ask. */
export function foldedAgents(graph: TaskGraph, asked: string | null, waits: ReadonlySet<string>): TaskId[] {
  const first = firstLevel(graph);
  const settled = (id: TaskId) => !goesOn(graph, id) && !waits.has(id as string);
  const before = first.filter((id) => settled(id) && !(ranAt(graph.tasks.get(id)) !== null && since(graph.tasks.get(id), asked)));
  const old = new Set(before);
  const recent = first.filter((id) => !old.has(id));
  const over = recent.length - AGENT_ROWS;
  const more = over <= 0 ? [] : recent.filter((id) => settled(id) && graph.tasks.get(id)!.status !== 'failed').slice(0, over);
  return [...before, ...more];
}

/** `failed`: since the last ask, or drawn in the list; `earlier`: the failures of before, which stand behind its count. */
export interface AgentCounts { running: number; waiting: number; done: number; failed: number; earlier: number }
export function agentCounts(graph: TaskGraph, waits: ReadonlySet<string>, asked: string | null): AgentCounts {
  const counts: AgentCounts = { running: 0, waiting: 0, done: 0, failed: 0, earlier: 0 };
  const nodes = cardAgents(graph);
  const drawn = new Set<TaskId>();
  if (nodes.some((node) => node.status === 'failed')) {
    const folded = new Set(foldedAgents(graph, asked, waits));
    for (const id of firstLevel(graph)) if (!folded.has(id)) drawn.add(id);
  }
  for (const node of nodes) {
    if (waits.has(node.taskId as string)) counts.waiting += 1;
    else if (node.status === 'running') counts.running += 1;
    else if (node.status !== 'failed') counts.done += 1;
    else if (drawn.has(node.taskId) || (ranAt(node) !== null && since(node, asked))) counts.failed += 1;
    else counts.earlier += 1;
  }
  return counts;
}

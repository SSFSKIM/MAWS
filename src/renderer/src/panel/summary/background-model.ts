// What the Background card lists (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 7), pure: the session's
// commands, workflows and monitors, the sessions it started, and its scheduled prompts, as one list in the order they
// started. What ended goes into a count, but for a failure, which stays named until the person has seen it.
import type { Peer } from '@shared/peers/model';
import type { TaskGraph, TaskNode } from '../../tools/agents/model/task-graph';
import { backgroundDone, backgroundRunning } from '../../tools/agents/model/task-graph';
import type { ScheduledRow } from '../../tools/agents/model/scheduled';

export type BackgroundItem =
  | { kind: 'task'; id: string; at: number; node: TaskNode }
  | { kind: 'session'; id: string; at: number; peer: Peer }
  | { kind: 'scheduled'; id: string; at: number; row: ScheduledRow };

export interface BackgroundFacts {
  graph: TaskGraph;
  peers: readonly Peer[]; // the sessions it started
  scheduled: readonly ScheduledRow[]; // its own
  since: string | null; // when what was asked last began: what ended before is of an earlier time
  heard: string | null; // since when a failure is named (`noteFailuresFrom`)
  seen: ReadonlySet<string>;
}

export interface BackgroundList {
  items: BackgroundItem[]; // in the order they started
  finished: BackgroundItem[]; // newest end first
  running: number;
  scheduled: number;
  failed: number; // those still named
}

/** How many failures are named, the newest ones not started again since; the rest stand in the count of what ended. */
export const NAMED_FAILURES = 2;

const time = (at: string | null): number => (at === null ? NaN : Date.parse(at));
const after = (node: TaskNode, since: string | null): boolean => since === null || !(time(node.endedAt ?? node.startedAt) < time(since));

export function backgroundList({ graph, peers, scheduled, since, heard, seen }: BackgroundFacts): BackgroundList {
  const item = (node: TaskNode): BackgroundItem => ({ kind: 'task', id: node.taskId, at: time(node.startedAt), node });
  const session = (peer: Peer): BackgroundItem => ({ kind: 'session', id: peer.target, at: time(peer.firstJoined), peer });
  const done = backgroundDone(graph).filter((node) => node.status !== 'unknown'); // a run of the disk alone whose end nothing says
  const again = new Map<string, number>(); // when what a command does was last started
  for (const node of graph.tasks.values()) if (!(time(node.startedAt) <= (again.get(node.description) ?? NaN))) again.set(node.description, time(node.startedAt));
  const unseen = done.filter((node) => node.status === 'failed' && !seen.has(node.taskId) && after(node, heard)); // newest end first
  const failed = unseen.filter((node) => !(time(node.startedAt) < again.get(node.description)!)).slice(0, NAMED_FAILURES);
  const named = new Set(failed);
  const older = new Set(unseen);
  const live = peers.filter((peer) => peer.state !== 'ended' && peer.state !== 'stopped');
  const started = [...backgroundRunning(graph), ...failed].map(item).concat(live.map(session));
  const place = new Map(graph.order.map((id, i) => [id as string, i])); // where two started at once, or a start is not known
  started.sort((a, b) => (a.at - b.at || 0) || (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || 0);
  const own = scheduled.filter((row) => row.store !== 'durable-other');
  return {
    items: [...started, ...own.map((row, i): BackgroundItem => ({ kind: 'scheduled', id: `cron:${row.store}:${row.id}:${i}`, at: NaN, row }))],
    finished: done.filter((node) => !named.has(node) && (after(node, since) || older.has(node))).map(item),
    running: backgroundRunning(graph).length + live.filter((peer) => peer.state === 'working').length,
    scheduled: own.length,
    failed: failed.length,
  };
}

/** `now`'s ids with those of `before` that are no longer among them, each at its place: what the pointer is on stays. */
export function withKept(before: readonly string[], now: readonly string[]): string[] {
  const out = [...now];
  const has = new Set(now);
  before.forEach((id, i) => {
    if (has.has(id)) return;
    const next = before.slice(i + 1).find((later) => has.has(later));
    out.splice(next === undefined ? out.length : out.indexOf(next), 0, id);
    has.add(id);
  });
  return out;
}

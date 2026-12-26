import { describe, expect, it } from 'vitest';
import type { TaskId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { event } from '../../../../../test/support/agents-events';
import { applySnapshot, applyTaskEvents, emptyGraph, markExited } from '../../tools/agents/model/task-graph';
import { AGENT_ROWS, agentCounts, agentsStand, firstLevel, foldedAgents, under } from './agents-model';

const at = (seconds: number) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + seconds * 1000).toISOString();
let seq = 0;
const starts = (taskId: string, seconds: number) => event('subagent.started', { taskId, toolUseId: `tu-${taskId}`, description: taskId }, { seq: (seq += 1), at: at(seconds) });
const ends = (taskId: string, seconds: number, status = 'completed') => event('subagent.finished', { taskId, status }, { seq: (seq += 1), at: at(seconds) });
const child = (parent: string, taskId: string, seconds: number) => [event('tool.use', { toolUseId: `tu-${taskId}`, toolName: 'Agent', input: {}, agentId: parent }, { seq: (seq += 1), at: at(seconds) }), starts(taskId, seconds)];
const graphOf = (...events: SessionEvent[]) => applyTaskEvents(emptyGraph(), events);
const NONE: ReadonlySet<string> = new Set();

describe('the Agents card', () => {
  it('lists the first level and what is under each in the order they started, ended or not', () => {
    const graph = graphOf(starts('a', 0), starts('b', 1), ...child('a', 'a1', 2), ...child('a', 'a2', 3), ends('a1', 5), ends('b', 6), starts('c', 7));
    expect(firstLevel(graph)).toEqual(['a', 'b', 'c']);
    expect(under(graph, 'a' as TaskId)).toEqual(['a1', 'a2']);
  });

  it('stays after the last ends, until something asked for later has ended having started none', () => {
    const graph = graphOf(starts('a', 10), ends('a', 20));
    expect(agentsStand(graph, at(5))).toBe(true); // of what was asked last
    expect(agentsStand(graph, null)).toBe(true);
    expect(agentsStand(graph, at(30))).toBe(false); // a later one is over and started none
    expect(agentsStand(graphOf(starts('a', 10)), at(30))).toBe(true); // it still runs
    expect(agentsStand(emptyGraph(), null)).toBe(false);
  });

  it('stays for one whose start nothing tells, once it was seen to run and its session ended', () => {
    const seen = applySnapshot(emptyGraph(), [{ taskId: 'd' as TaskId, taskType: 'local_agent', description: 'Count the files' }] as unknown as Parameters<typeof applySnapshot>[1]);
    expect(seen.tasks.get('d' as TaskId)).toMatchObject({ status: 'running', startedAt: null });
    expect(agentsStand(markExited(seen, at(20)), at(5))).toBe(true);
    expect(foldedAgents(markExited(seen, at(20)), at(5), NONE)).toEqual([]);
    expect(agentsStand(markExited(seen, at(20)), at(30))).toBe(false);
  });

  it('puts the finished ones of before behind the count, and never one that runs, waits or has a running one under it', () => {
    const graph = graphOf(starts('old', 0), ends('old', 1), starts('parent', 2), ...child('parent', 'kid', 3), ends('parent', 4), starts('waits', 5), ends('waits', 6), starts('new', 20), ends('new', 21));
    expect(foldedAgents(graph, at(10), new Set(['waits']))).toEqual(['old']);
  });

  it('of a long run, the earliest finished ones go behind it, a failure not', () => {
    const many = Array.from({ length: AGENT_ROWS + 2 }, (_, i) => [starts(`n${i}`, 20 + i), ends(`n${i}`, 40 + i, i === 0 ? 'failed' : 'completed')]).flat();
    expect(foldedAgents(graphOf(...many), at(10), NONE)).toEqual(['n1', 'n2']);
  });

  it('counts each agent once, one that waits as waiting', () => {
    const graph = graphOf(starts('a', 0), starts('b', 1), starts('c', 2), ends('c', 3, 'failed'), starts('d', 4), ends('d', 5));
    expect(agentCounts(graph, new Set(['b']), null)).toEqual({ running: 1, waiting: 1, done: 1, failed: 1, earlier: 0 });
  });

  it('counts a failure as one now while it is since the last ask or drawn in the list, else as one of before', () => {
    const graph = graphOf(
      starts('old', 0), ends('old', 1, 'failed'), // behind the count
      starts('led', 2), ends('led', 3, 'failed'), ...child('led', 'kid', 4), // drawn: one under it still runs
      starts('was', 5), ...child('was', 'wasKid', 6), ends('wasKid', 7, 'failed'), ends('was', 8),
      starts('new', 20), ends('new', 21, 'failed'), starts('fresh', 22), ...child('fresh', 'freshKid', 23), ends('freshKid', 24, 'failed'), ends('fresh', 25),
    );
    expect(agentCounts(graph, NONE, at(10))).toEqual({ running: 1, waiting: 0, done: 2, failed: 3, earlier: 2 });
    expect(agentCounts(graph, NONE, at(30))).toMatchObject({ failed: 1, earlier: 4 });
  });
});

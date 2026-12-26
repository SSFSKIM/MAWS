// What a transcript's rows take from the session's task graph of its agents at work (agent-lookup.ts): the words of the
// agents' card for one that waits on work of its own.
import { expect, it } from 'vitest';
import type { TaskId } from '@shared/graph/ids';
import { applySnapshot, emptyGraph, rowSecondLine, withWaiting } from '../../tools/agents/model/task-graph';
import { agentWaitsOf } from './agent-lookup';

const entry = (taskId: string, taskType: string, description: string, more: object = {}) => ({ taskId: taskId as TaskId, taskType, description, ambient: false, ...more });

it('gives each agent that waits the card’s own words, and none for one that works or is over', () => {
  const listed = [entry('sh1', 'local_bash', 'npm run export', { parentTaskId: 'ag1' }), entry('ag1', 'local_agent', 'Study the export', { waiting: true }), entry('ag2', 'local_agent', 'Review the parser')];
  const graph = withWaiting(applySnapshot(emptyGraph(), listed), listed);
  expect([...agentWaitsOf(graph)!]).toEqual([['ag1', rowSecondLine(graph.tasks.get('ag1' as TaskId)!)]]);
  expect(agentWaitsOf(graph)!.get('ag1')).toContain('npm run export');
  expect(agentWaitsOf(applySnapshot(emptyGraph(), listed))).toBeUndefined();
});

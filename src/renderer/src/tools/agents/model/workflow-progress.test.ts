import { describe, expect, it } from 'vitest';
import { replayed, workflowRunsOf } from '../../../../../../test/support/agents-events';
import { applyTaskEvents, emptyGraph, mergeRuns, type TaskNode } from './task-graph';
import { phasesOf, workflowTotals } from './workflow-progress';

const events = replayed('pass2', 'workflow');

describe('workflow progress', () => {
  it('drops rows of an unknown type or a broken shape, never throws, and names a phase with no phase row', () => {
    const rows = [
      { type: 'workflow_note', text: 'x' },
      { type: 'workflow_agent', label: 'no index' },
      'garbage',
      null,
      { type: 'workflow_agent', index: 1, label: 'a', phaseIndex: 2, state: 'done', startedAt: 5 },
    ];
    expect(phasesOf(rows)).toMatchObject([{ index: 2, title: 'Phase 2', done: 1, total: 1, state: 'done' }]);
    expect(phasesOf(null)).toEqual([]);
  });

  it('keeps one row per agent index, the latest', () => {
    const rows = [
      { type: 'workflow_agent', index: 1, label: 'a', phaseIndex: 1, phaseTitle: 'Only', state: 'start', startedAt: 1, attempt: 1 },
      { type: 'workflow_agent', index: 1, label: 'a', phaseIndex: 1, phaseTitle: 'Only', state: 'done', startedAt: 1, attempt: 2 },
    ];
    expect(phasesOf(rows)).toMatchObject([{ title: 'Only', done: 1, total: 1, state: 'done' }]);
  });

  it('totals the agents and tokens: the snapshot’s totalTokens, else the rows’ sum, null when no row has tokens', () => {
    const wire = [...applyTaskEvents(emptyGraph(), events).tasks.values()][0];
    expect(workflowTotals(wire, wire.workflow?.progress ?? null)).toEqual({ agents: 2, tokens: 8861 + 8857, elapsedMs: 4_050 });
    const merged = [...mergeRuns(emptyGraph(), workflowRunsOf()).tasks.values()][0];
    expect(workflowTotals(merged, merged.workflow?.progress ?? null)).toEqual({ agents: 2, tokens: 17718, elapsedMs: 4045 });
    const bare = { ...wire, workflow: { workflowName: null, progress: null, runId: null, snapshot: null } } satisfies TaskNode;
    expect(workflowTotals(bare, [{ type: 'workflow_agent', index: 1, label: 'a', phaseIndex: 1, state: 'start' }])).toEqual({ agents: 1, tokens: null, elapsedMs: 4_050 });
  });
});

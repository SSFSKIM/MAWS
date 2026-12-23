// The `Agent` calls of a lane A transcript (P5 O9, the M10 sitting), through MAWS's own store and reducer. A terminal
// session's engine runs an agent in the background, so the turn that started it ends at once while it works; the row of
// its call stays in view until every agent it names has ended, as a turn still running keeps it, then folds with the
// turn's other work.
import type { JsonObject, SubagentMeta } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import { createTranscriptStore } from '../../stores/transcript';
import type { Row } from '../../transcript/model/rows';
import { backgroundAgent, Chain, SESSION } from '../test-support/chain-rows';
import { freshSource, subagentLookupOf } from '../plane-transcript';
import { rowsOf } from '../../transcript/model/derive';
import { applyEvents, createState, withUi, type TranscriptState } from '../../transcript/model/reduce';
import { rowId } from '../../transcript/model/keys';
import { builder, task, tool, uuid } from '../../transcript/model/test-events';

async function drawn(rows: JsonObject[], metas: SubagentMeta[]): Promise<Row[]> {
  const store = createTranscriptStore();
  await store.getState().attach('fresh', freshSource(rows, SESSION, subagentLookupOf(metas)), { agentId: null as never });
  return store.getState().entries.fresh.rows;
}

const agentRows = (rows: Row[]) => rows.flatMap((row) => (row.kind === 'subagent' ? [[row.agents.map((ref) => ref.name), row.status, row.agents.map((ref) => row.statuses[ref.taskId])]] : []));

describe('a turn that started agents in the background', () => {
  const fanOut = () => {
    const c = new Chain('c4a10000', 'sminos');
    c.prompt('Spawn two subagents.');
    c.backgroundAgentCall('toolu_a', 'agent-a', 'Branch A');
    c.backgroundAgentCall('toolu_b', 'agent-b', 'Branch B');
    c.answer('I launched both.');
    c.end();
    return c;
  };
  const metas = [backgroundAgent('agent-a', 'toolu_a', 'Branch A'), backgroundAgent('agent-b', 'toolu_b', 'Branch B')];

  it('ended while they work: their one row stays in view under the folded turn', async () => {
    const rows = await drawn(fanOut().rows, metas);
    const turn = rows.find((row) => row.kind === 'user' && row.text === 'Spawn two subagents.')!.turnId;
    expect(rows.find((row) => row.kind === 'divider' && row.turnId === turn)).toMatchObject({ state: 'completed', expanded: false });
    expect(agentRows(rows)).toEqual([[['Branch A', 'Branch B'], 'started', ['started', 'started']]]); // calls after one another are one row (spec 2026-12-23)
  });

  it('one ended: the row stays for the other and says how each stands; both ended: it folds with the turn', async () => {
    const c = fanOut();
    c.agentEnded('agent-a', 'toolu_a');
    c.answer('Branch A is done.');
    c.end();
    expect(agentRows(await drawn(c.rows, metas))).toEqual([[['Branch A', 'Branch B'], 'working', ['finished', 'started']]]);
    c.agentEnded('agent-b', 'toolu_b', 'killed');
    c.answer('Branch B was stopped.');
    c.end();
    expect(agentRows(await drawn(c.rows, metas))).toEqual([]);
  });
});

// The review of the fix above: a session's process exiting ends the agents it ran, though no finish of theirs comes
// (lane B's crash or kill, which the normaliser reports as `process.exited` alone). Their call's row folds with its
// turn, reading stopped; an ordinary end of the turn ends no agent. Through MAWS's reducer, each arrival its own batch.
describe('an Agent call whose session’s process exits', () => {
  const started = () => {
    const b = builder();
    b.turn('u1', 'Spawn an agent.');
    b.toolUse('a1', 'Agent', { description: 'Survey', prompt: 'p' }, 'm1', 0);
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('a1'), description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.emit('subagent.progress', { taskId: task('k1'), description: 'Survey', usage: { totalTokens: 1, toolUses: 1, durationMs: 1 }, lastToolName: 'Read', summary: null });
    return b;
  };
  const shown = (state: TranscriptState) => rowsOf(state).flatMap((row) => (row.kind === 'subagent' ? [row.status] : []));
  const expanded = (state: TranscriptState) =>
    rowsOf({ ...state, memo: new Map(), ui: { ...state.ui, expandedTurns: new Set(state.order), collapsedTurns: new Set(), version: -1 } }).flatMap((row) => (row.kind === 'subagent' ? [row.status] : []));
  const exit = (at: number, reason: 'crash' | 'stop') => {
    const b = builder(new Date(at).toISOString());
    b.emit('process.exited', { code: null, signal: reason === 'crash' ? 'SIGKILL' : null, reason, lostAttentionCount: 0, budget: null }, { id: `exit-${reason}` });
    return b.events;
  };

  it('ended with its turn while the agent works: the row stays in view; the process then crashing folds it, stopped', () => {
    const b = started();
    b.end(['u1']);
    let state = applyEvents(createState(null, null), b.events);
    expect(shown(state)).toEqual(['working']);
    state = applyEvents(state, exit(b.at + 1_000, 'crash'));
    expect(shown(state)).toEqual([]);
    expect(expanded(state)).toEqual(['stopped']);
  });

  it('a turn the process exit closes: its working agent reads stopped and folds with it', () => {
    const b = started();
    let state = applyEvents(createState(null, null), b.events);
    state = applyEvents(state, exit(b.at + 1_000, 'stop'));
    expect(shown(state)).toEqual([]);
    expect(expanded(state)).toEqual(['stopped']);
  });

  it('in a branch a rewind hid, shown revealed: the process then exiting folds its row too', () => {
    const b = started();
    b.end(['u1']);
    b.turn('u2', 'Go on.');
    b.end(['u2']);
    const rewind = b.emit('boundary.rewind', { targetMessageUuid: uuid('u1'), precedingAssistantUuid: null, prefillText: 'Spawn an agent.' });
    b.turn('u3', 'Something else.');
    b.end(['u3']);
    const hidden = applyEvents(createState(null, null), b.events);
    const revealed = withUi(hidden, { ...hidden.ui, revealedBoundaries: new Set([rowId.boundary(rewind.id)]), global: hidden.ui.global + 1, version: hidden.ui.version + 1 }); // as the store's toggleBoundary
    expect(shown(revealed)).toEqual(['working']); // the hidden turn's rows, derived and kept
    expect(shown(applyEvents(revealed, exit(b.at + 1_000, 'crash')))).toEqual([]);
  });

  it('a child resumed through SendMessage, its start naming that call: the process then exiting folds its row too', () => {
    const b = builder();
    b.turn('u1', 'Tell the survey to go on.');
    b.toolUse('s1', 'SendMessage', { to: 'Survey', message: 'go on' }, 'm1', 0);
    b.emit('subagent.started', { taskId: task('k1'), toolUseId: tool('s1'), description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null });
    b.result('s1', 'Message sent.');
    b.end(['u1']);
    const state = applyEvents(createState(null, null), b.events);
    expect(shown(state)).toEqual(['started']);
    expect(shown(applyEvents(state, exit(b.at + 1_000, 'crash')))).toEqual([]);
  });

  it('ordered by arrival, not by clock: an exit stamped ahead of the engine (a host loss the renderer timed) ends only the agents before it', () => {
    const b = started();
    b.end(['u1']);
    let state = applyEvents(createState(null, null), b.events);
    state = applyEvents(state, exit(b.at + 3_600_000, 'crash')); // an hour ahead of the calls after it
    const next = builder(new Date(b.at + 1_000).toISOString()); // the resumed process, on the host's clock
    next.turn('u2', 'Spawn another.');
    next.toolUse('a2', 'Agent', { description: 'Second survey', prompt: 'p' }, 'm2', 0);
    next.emit('subagent.started', { taskId: task('k2'), toolUseId: tool('a2'), description: 'Second survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null }, { id: 'k2-start' });
    next.end(['u2']);
    state = applyEvents(state, next.events.map((event, i) => ({ ...event, id: `n${i}` as never })));
    expect(shown(state)).toEqual(['started']); // the second agent, still working; the first folded, stopped
    expect(expanded(state)).toEqual(['stopped', 'started']);
  });

  it('a drill-in child with a nested agent working at the parent’s exit: the row folds and reads stopped, no exit row of the child’s', () => {
    const b = started();
    b.end(['u1']); // the child's own turn ended, its nested agent working on
    let child = applyEvents(createState(null, 'agent-child' as never), b.events);
    expect(shown(child)).toEqual(['working']);
    child = applyEvents(child, exit(b.at + 1_000, 'crash')); // the parent's process, delivered into the child's slice
    expect(shown(child)).toEqual([]);
    expect(expanded(child)).toEqual(['stopped']);
    expect(rowsOf(child).some((row) => row.kind === 'error')).toBe(false);
  });

  it('an exit before the call (an earlier process’s) ends none of its agents', () => {
    const earlier = exit(Date.parse('2026-09-28T09:00:00.000Z'), 'stop');
    const b = started();
    b.end(['u1']);
    const state = applyEvents(applyEvents(createState(null, null), earlier), b.events);
    expect(shown(state)).toEqual(['working']);
  });
});


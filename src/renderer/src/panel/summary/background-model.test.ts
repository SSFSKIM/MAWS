import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer } from '@shared/peers/model';
import { event } from '../../../../../test/support/agents-events';
import { applyTaskEvents, emptyGraph } from '../../tools/agents/model/task-graph';
import type { ScheduledRow } from '../../tools/agents/model/scheduled';
import { backgroundList, withKept, type BackgroundFacts } from './background-model';

const at = (seconds: number) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + seconds * 1000).toISOString();
const shell = (taskId: string, seconds: number, seq: number) => event('task.started', { taskId, toolUseId: `toolu_${taskId}`, taskType: 'local_bash', description: taskId }, { seq, at: at(seconds) });
const ends = (taskId: string, seconds: number, seq: number, status = 'completed') => event('task.notification', { taskId, status }, { seq, at: at(seconds) });
const peer = (alias: string, seconds: number, state: Peer['state']): Peer => ({ target: alias as AppSessionId, machine: 'local' as MachineRef, alias, worksOn: '', state, released: false, thread: false, local: true, sameMachine: true, firstJoined: at(seconds), spawned: 0 });
const prompt = (id: string, store: ScheduledRow['store'] = 'session'): ScheduledRow => ({ id, schedule: 'daily', recurring: true, store, prompt: id, next: null, expiresAt: null, lastFiredAt: null, link: null, dormant: false });

const graph = applyTaskEvents(emptyGraph(), [shell('one', 0, 1), shell('two', 20, 2), shell('broke', 30, 3), shell('old-broke', -900, 4), ends('old-broke', -800, 5, 'failed'), ends('broke', 40, 6, 'failed'), shell('done', 5, 7), ends('done', 50, 8)]);
const facts: BackgroundFacts = { graph, peers: [], scheduled: [], since: at(-10), heard: at(-10), seen: new Set() };
const ids = (over: Partial<BackgroundFacts> = {}) => {
  const list = backgroundList({ ...facts, ...over });
  return { items: list.items.map((item) => (item.kind === 'scheduled' ? item.row.id : item.id)), finished: list.finished.map((item) => item.id) };
};

describe('what the Background card lists', () => {
  it('commands, sessions it started and its prompts in the order they started; what ended is counted, a failure named', () => {
    expect(ids({ peers: [peer('helper', 10, 'idle'), peer('gone', 1, 'ended')], scheduled: [prompt('check'), prompt('another session’s', 'durable-other')] })).toEqual({ items: ['one', 'helper', 'two', 'broke', 'check'], finished: ['done'] });
  });

  it('a failure stays named until it is seen, whatever is asked next, and then it is counted', () => {
    expect(ids({ since: at(100) }).items).toContain('broke');
    expect(ids({ seen: new Set(['broke']) })).toEqual({ items: ['one', 'two'], finished: ['done', 'broke'] });
  });

  it('names no failure of before the first reading, and counts none of an earlier ask', () => {
    expect(ids().items).not.toContain('old-broke');
    expect(ids().finished).not.toContain('old-broke');
  });

  it('names the newest failures and counts the older, and one that was started again since', () => {
    const many = applyTaskEvents(emptyGraph(), [
      ...[1, 2, 3, 4].flatMap((n) => [shell(`f${n}`, n * 10, n * 2), ends(`f${n}`, n * 10 + 5, n * 2 + 1, 'failed')]),
      event('task.started', { taskId: 'retry', toolUseId: 'toolu_retry', taskType: 'local_bash', description: 'f4' }, { seq: 20, at: at(60) }),
    ]);
    expect(ids({ graph: many })).toEqual({ items: ['f2', 'f3', 'retry'], finished: ['f4', 'f1'] });
    expect(ids({ graph: many, since: at(100) }).finished).toEqual(['f4', 'f1']); // counted until seen, whatever is asked next
  });

  it('counts what works, not the sessions at rest', () => {
    expect(backgroundList({ ...facts, peers: [peer('works', 1, 'working'), peer('rests', 2, 'idle')] })).toMatchObject({ running: 3, failed: 1 });
  });
});

it('what the pointer is on keeps its place among those that are left', () => {
  expect(withKept(['a', 'b', 'c'], ['a', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  expect(withKept(['a', 'b'], ['a'])).toEqual(['a', 'b']);
  expect(withKept([], ['a'])).toEqual(['a']);
});

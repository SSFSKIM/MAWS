// The Task Board's attention items (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19; Q8, Q9, Q12): a
// board item is one `async_input` item for each open blocking task whose target has not ended, on the app session the
// index holds for that target, told apart from every other item by its id, bare on the spine and lifted to an address in
// a window. The tasks are the pin's examples, changed where a case needs it; every other id is invented.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '../graph/ids';
import { addressOf } from '../machine/address';
import type { MachineRef } from '../machine/ref';
import { BoardSnapshotSchema, type BoardSnapshot, type BoardTarget, type BoardTask } from '../task-board/model';
import { sheetItemId } from './sheet-item';
import { boardItemId, boardItemsOf, localTaskOf } from './board-item';

const LIST = BoardSnapshotSchema.parse(JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
const HERE = 'machine-ref-0000000001' as MachineRef;
const THERE = 'machine-ref-0000000002' as MachineRef;
const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // t1's asker in the pin's list
const APP = 'app-board-1' as AppSessionId;

const t1 = LIST.tasks.find((task) => task.id === 't1')!;
const task = (changes: Partial<Omit<BoardTask, 'target'>> & { target?: Partial<BoardTarget> } = {}): BoardTask => {
  const { target, ...rest } = changes;
  return { ...t1, ...rest, target: { ...t1.target, ...target } };
};
const snapshot = (...tasks: BoardTask[]): BoardSnapshot => ({ v: 1, seq: 9, tasks });
const sessions = (known: Record<string, AppSessionId>) => (engine: string) => known[engine] ?? null;

describe('a deferred task (the Task Board’s B8: L17, K51)', () => {
  it('dates a returning task from the local day it came due, or a later reopen', () => {
    const outcome = LIST.tasks.find((candidate) => candidate.id === 't4')!.outcomes[0]!;
    const reopen = LIST.tasks.find((candidate) => candidate.id === 't3')!.reopens![0]!;
    const outcomes = [{ ...outcome, at: '2026-11-27T11:00:00.000Z', deferred: { until: '2026-11-28' } }];
    const opened = (changes: Partial<BoardTask>) => boardItemsOf(snapshot(task({ outcomes, ...changes })), sessions({ [ASKER]: APP })).get(APP)![0]!.stateChangedAt;
    expect(opened({})).toBe(new Date(2026, 10, 28).toISOString());
    const at = '2026-11-29T10:00:00.000Z';
    expect(opened({ reopens: [{ ...reopen, seq: 10, at }] })).toBe(at);
    expect(Date.parse(opened({ outcomes: [{ ...outcome, deferred: { until: null } }] }))).toBeNaN();
  });

  it('marks no session: a deferred blocking task waits on nobody until its day, and marks its session again once it does not stand', () => {
    const deferral = { seq: 7, at: '2026-11-27T16:20:00.000Z', until: '2099-12-10', text: 'after the release', outcome: 't1.1' };
    const known = sessions({ [ASKER]: APP });
    expect(boardItemsOf(snapshot(task({ deferred: deferral })), known).size).toBe(0);
    expect(boardItemsOf(snapshot(task({ deferred: { ...deferral, until: null } })), known).size).toBe(0);
    expect([...(boardItemsOf(snapshot(task({ deferred: null })), known).get(APP) ?? [])].map((item) => item.id)).toEqual([boardItemId('t1')]);
    expect([...(boardItemsOf(snapshot(task({ deferred: deferral }), task({ id: 't9', deferred: null })), known).get(APP) ?? [])].map((item) => item.id)).toEqual([boardItemId('t9')]);
  });
});

describe('a board item’s id', () => {
  it('is this machine’s task when bare or addressed to this machine, and no task of this machine’s when another machine’s', () => {
    expect(localTaskOf(boardItemId('t7'), HERE)).toBe('t7');
    expect(localTaskOf(addressOf(HERE, boardItemId('t7')), HERE)).toBe('t7');
    expect(localTaskOf(addressOf(THERE, boardItemId('t7')), HERE), 'another store’s t7').toBeNull();
    expect(localTaskOf(addressOf(HERE, sheetItemId('5eed0000-0000-4000-8000-000000000042', 'q1')), HERE)).toBeNull();
  });
});

describe('boardItemsOf', () => {
  it('gives none for a needed task, an optional one, a closed one, an ended target, or a session the index does not hold (or the app does not mark)', () => {
    const none = [
      task({ class: 'needed' }),
      task({ class: 'optional' }),
      task({ state: 'done' }),
      task({ state: 'declined' }),
      task({ state: 'withdrawn' }),
      task({ target: { state: 'ended' } }),
    ];
    for (const one of none) expect(boardItemsOf(snapshot(one), sessions({ [ASKER]: APP })).size, `${one.class} ${one.state} ${one.target.state}`).toBe(0);
    expect(boardItemsOf(snapshot(task()), sessions({})).size, 'a session the index does not hold, or an archived one').toBe(0);
  });

  it('gives a session each of its blocking tasks, in the snapshot’s order', () => {
    const items = boardItemsOf(snapshot(task(), task({ id: 't4', title: 'Confirm the billing address' }), task({ id: 't5', class: 'needed' })), sessions({ [ASKER]: APP }));
    expect(items.get(APP)!.map((item) => [item.id, item.summary])).toEqual([['board:t1', 'Log in to the cloud console'], ['board:t4', 'Confirm the billing address']]);
  });
});

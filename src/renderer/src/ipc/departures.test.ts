// RW11 H3: what this window keeps of the org's machines, told by main's walk of the chain: each store by its own mark, once,
// and the terminals owed an end, whose mark is in their own list.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { DepartureMark } from '@shared/machine/departures';
import type { MachineRef } from '@shared/machine/ref';
import { fakeClient } from '../../../../test/support/fake-client';
import { forgive, oweEnd, owedEnds, type OwedEnd } from '../terminal/owed-ends';
import { followDepartures } from './departures';

const [GONE, ANEW, STAYS] = ['GoneMachineRef0000000', 'AnewMachineRef0000000', 'StaysMachineRef000000'] as MachineRef[];
const at = (version: number): DepartureMark => ({ version, hash: `h${version}`, certified: {} });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const offs: (() => void)[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => offs.splice(0).forEach((off) => off()));

/** Main, at `head`: a store marked below 3 is told that GONE was removed there and ANEW enrolled again. */
function main(head = 3) {
  const state = { head: head as number | null, asked: [] as unknown[] };
  const fake = fakeClient({
    'machines.departures': ({ mark }: { mark: DepartureMark | null }) => {
      state.asked.push(mark?.version ?? null);
      if (state.head === null) return null;
      return { told: mark !== null && mark.version < 3 && state.head >= 3 ? { [GONE]: { is: 'removed', name: 'gone' }, [ANEW]: { is: 'enrolled', name: 'anew' } } : {}, mark: at(state.head) };
    },
  });
  return { ...fake, state, moves: async (to: number | null) => ((state.head = to), fake.event('machines.departuresChanged', {}), await settle()) };
}

describe('a store of this window', () => {
  it('is told at the start and at every change, once, and has nothing to write for a quiet one', async () => {
    const m = main(2);
    let mark: DepartureMark | null = null;
    const tell = vi.fn((_told: unknown, next: DepartureMark) => void (mark = next));
    offs.push(followDepartures(m.client, { mark: () => mark, tell }));
    await settle();
    await m.moves(2);
    expect(tell.mock.calls).toEqual([[new Map(), at(2)]]);
    await m.moves(null); // signed out
    await m.moves(3);
    await m.moves(4);
    expect(tell.mock.calls.slice(1)).toEqual([[new Map([[GONE, { is: 'removed', name: 'gone' }], [ANEW, { is: 'enrolled', name: 'anew' }]]), at(3)]]);
  });

  it('asks again with the mark it has by then, where another window was told first', async () => {
    const m = main(3);
    const marks = [at(1), at(3)];
    const tell = vi.fn();
    offs.push(followDepartures(m.client, { mark: () => (marks.length > 1 ? marks.shift()! : marks[0]!), tell }));
    await settle();
    expect([m.state.asked, tell.mock.calls]).toEqual([[1, 3], []]);
  });
});

describe('the ends terminals are owed', () => {
  const end = (machine: MachineRef): OwedEnd => ({ machine, tab: 'terminal:1', chat: null, session: `${machine}/app` as AppSessionId });
  const held = () => JSON.parse(localStorage.getItem('maws.terminals.owed-ends') ?? '[]') as OwedEnd[];

  it('go with a machine removed, or enrolled again, in one write with the mark, which every later write keeps', async () => {
    for (const machine of [GONE, ANEW, STAYS]) oweEnd(end(machine));
    expect(owedEnds.mark()).toBeNull();
    const m = main(2);
    offs.push(followDepartures(m.client, owedEnds));
    await settle();
    expect(owedEnds.mark()).toEqual(at(2));
    await m.moves(3);
    expect(held().map(({ machine }) => machine)).toEqual([STAYS, '']); // a build from before finds no machine to send the second
    oweEnd(end(GONE)); // to the machine as it is now
    forgive(end(STAYS));
    expect([owedEnds.mark(), held().map(({ machine }) => machine)]).toEqual([at(3), [GONE, '']]);
    await m.moves(4);
    expect(held().map(({ machine }) => machine)).toEqual([GONE, '']);
  });
});

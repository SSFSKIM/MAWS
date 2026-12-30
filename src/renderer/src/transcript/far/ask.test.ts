// RW10 P9: what no answer from a machine means, by the roster: one whose link is down is waited for, and one that MAWS
// doesn't reach at all is not.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { ipcError } from '@shared/ipc/errors';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import { preloadOf } from '../../test-support/preload-of';
import { ipcHistory } from './ask';

const before = useMachines.getState();
const machine = (ref: string, state: MachineState['state']) => ({ ref, name: ref, local: ref === TEST_MACHINE, state, since: '2026-12-30T00:00:00.000Z', generation: 0 }) as MachineState;
const roster = (...others: MachineState[]) => useMachines.getState().applyRoster([machine(TEST_MACHINE, 'up'), ...others]);
const ask = () => ipcHistory.ask(OTHER_MACHINE, { of: { conversation: 'c' as SessionId }, from: { end: true } });

beforeEach(() => {
  window.maws = preloadOf(fakeClient({ 'history.window': () => ({ ok: false, error: ipcError('host_unavailable', 'not reachable') }) } as never));
  useMachines.setState({ ...before, roster: 'unread', machines: new Map(), left: new Map() }, true);
});
afterEach(() => {
  vi.useRealTimers();
  useMachines.setState(before, true);
});

it('is away while the roster is unread, or names it with its link down', async () => {
  expect(await ask()).toEqual({ is: 'away' });
  roster(machine(OTHER_MACHINE, 'down'));
  expect(await ask()).toEqual({ is: 'away' });
});
it('runs no MAWS where an answered roster doesn’t name it; one that left the roster is not said to', async () => {
  roster();
  expect(await ask()).toEqual({ is: 'no-maws' });
  roster(machine(OTHER_MACHINE, 'down'));
  roster();
  expect(await ask()).toEqual({ is: 'unavailable' });
});
it('is waited for no longer once the roster says it is none of its machines', () => {
  vi.useFakeTimers();
  const back = vi.fn();
  ipcHistory.back(OTHER_MACHINE, back);
  roster(machine(OTHER_MACHINE, 'down'));
  vi.runAllTimers();
  expect(back).not.toHaveBeenCalled();
  roster();
  vi.runAllTimers();
  roster();
  vi.runAllTimers();
  expect(back).toHaveBeenCalledOnce();
});

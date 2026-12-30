// RW10 G2: what a press says the window showed, and which presses say it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { addressOf } from '@shared/machine/address';
import { record, status } from '../../../../test/support/builders';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { createClient } from '../ipc/client';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { connectPressedOn, pressedOn } from './pressed-on';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;
const THERE = addressOf(OTHER, 'app-1' as AppSessionId);
const HERE = addressOf(LOCAL, 'app-1' as AppSessionId);
const showing = (over: Parameters<typeof status>[1]) => useSessions.setState({ records: new Map([[THERE, record(THERE, { engineSessionId: 'eng-1' as never })]]), engine: new Map([[THERE, { ...status(THERE, over), launchId: 'L1', engineSessionId: 'eng-1' as never }]]) });

let off: () => void;
beforeEach(() => void (off = connectPressedOn()));
afterEach(() => {
  off();
  resetLaneAStore();
  useSessions.setState({ records: new Map(), engine: new Map() });
});

it('names the launch that ran and the conversation; at rest, the conversation alone', () => {
  showing({ process: 'ready' });
  expect(pressedOn('session.setModel', THERE)).toEqual({ launch: 'L1', conversation: 'eng-1' });
  showing({ process: 'exited' });
  expect(pressedOn('session.setModel', THERE)).toEqual({ launch: null, conversation: 'eng-1' });
  useSessions.setState({ engine: new Map() });
  expect(pressedOn('session.setModel', THERE)).toEqual({ launch: null, conversation: 'eng-1' });
  expect(pressedOn('session.rewind', THERE)).toHaveProperty('rows');
});

it('reads a terminal session’s launch from what its machine states', () => {
  expect(pressedOn('laneA.model', THERE)).toEqual({ launch: null, conversation: null });
  applyLaneAState(THERE, laneAState(THERE, { launch: 'W1', engineSessionId: 'eng-2' as never }));
  expect(pressedOn('laneA.model', THERE)).toEqual({ launch: 'W1', conversation: 'eng-2' });
});

it('goes with an act on another machine’s session, read as it is pressed; never with one of this Mac’s, nor with a Stop; a send by itself is a control’s', async () => {
  showing({ process: 'ready' });
  const invoke = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true, value: undefined }));
  const client = createClient(() => ({ localMachine: LOCAL, invoke, on: () => () => {} }) as unknown as PreloadBridge);
  const pressed = client.invoke('session.setModel', { appSessionId: THERE, model: 'opus' } as never);
  showing({ process: 'exited' }); // the session ends while the act is on its way out
  await pressed;
  expect(invoke.mock.calls[0]![2]).toEqual({ machine: OTHER, shown: { launch: 'L1', conversation: 'eng-1' } });
  await client.invoke('session.setModel', { appSessionId: HERE, model: 'opus' } as never);
  await client.invoke('session.interrupt', { appSessionId: THERE, cancelEngineQueued: false } as never);
  await client.invoke('session.send', { appSessionId: THERE, content: 'x' } as never);
  expect(invoke.mock.calls.slice(1).map((call) => call[2])).toEqual([LOCAL, OTHER, { machine: OTHER, shown: { launch: null, conversation: 'eng-1' } }]);
});

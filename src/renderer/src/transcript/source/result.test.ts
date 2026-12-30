import { afterEach, expect, it, vi } from 'vitest';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';
import { readResult } from './result';

afterEach(() => useMachines.setState(useMachines.getInitialState(), true));

it('says of a machine that gave no answer that it is being updated while it is, and else that it doesn’t answer', async () => {
  const client = { invoke: vi.fn(async () => ({ ok: false, error: { code: 'host_unavailable', message: '' } })) } as unknown as Pick<MawsBridge, 'invoke'>;
  const read = () => readResult(client, OTHER_MACHINE, {} as never);
  const machine: MachineState = { ref: OTHER_MACHINE, name: 'studio', local: false, state: 'down', since: new Date().toISOString(), generation: 1 };
  useMachines.getState().applyRoster([machine]);
  await expect(read()).rejects.toMatchObject({ message: 'studio doesn’t answer.', retry: true });
  const at = new Date().toISOString();
  useMachines.getState().applyRoster([{ ...machine, upkeep: { act: 'update', at, to: null, stands: 'going', build: null, quiet: at, until: null } }]);
  await expect(read()).rejects.toMatchObject({ message: 'studio is being updated.', retry: true });
});

import { expect, it } from 'vitest';
import type { AgentId } from '@shared/graph/ids';
import { RESULT_BYTES } from '@shared/ipc/schema/history';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { SESSION, tool } from '../model/test-events';
import type { Spill } from '../model/rows';
import { ipcLoadSpillOver, SPILL_READ_BYTES, spillWasTruncated } from './ipc';

it('a child in an earlier window keeps its machine and branch to the inline bound, even in a local tab', async () => {
  const client = fakeClient();
  const ref = { of: { conversation: SESSION }, agent: 'child' as AgentId, item: { is: 'spill' as const, toolUseId: tool('dump') } };
  const spill: Spill = { ref, path: '/tmp/ignored', state: 'not_loaded', content: null, bytes: null };
  const load = ipcLoadSpillOver(client.client, OTHER_MACHINE, 'earlier')(spill);
  for (let offset = 0; offset < SPILL_READ_BYTES; offset += RESULT_BYTES) {
    expect(client.invoked('history.result').at(-1)).toEqual({ ...ref, branch: 'earlier', offset, length: RESULT_BYTES, ...(offset > 0 && { version: 'v1' }) });
    expect(client.machines('history.result').at(-1)).toBe(OTHER_MACHINE);
    await client.reply('history.result', { is: 'part', offset, length: RESULT_BYTES, bytes: SPILL_READ_BYTES + 100, version: 'v1', truncated: true, content: 'a'.repeat(RESULT_BYTES) });
  }
  expect((await load).length).toBe(SPILL_READ_BYTES);
  expect(spillWasTruncated(spill)).toBe(true);
  expect(client.invoked('fs.readSpill')).toEqual([]);
  expect(client.client.localMachine).toBe(TEST_MACHINE);
});

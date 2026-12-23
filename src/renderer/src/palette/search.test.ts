import { describe, expect, it } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { searchConversations, searchedMachines } from './search';

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "Search"): the query goes to this Mac and to each
// `up` RL2 machine; the hits come back under their machine, this Mac's first; a machine that can't answer is left out.
const THIRD = 'ThirdMachineRef0000000' as MachineRef;
const entry = (ref: MachineRef, state: MachineState['state']): MachineState => ({ ref, name: ref, local: ref === TEST_MACHINE, state, since: '2026-11-01T00:00:00Z', generation: 1 });

describe('the machines a search asks', () => {
  it('each listed (RL2) machine that is up, in the roster’s order, never this Mac or a machine only a socket reaches', () => {
    const roster = new Map([TEST_MACHINE, OTHER_MACHINE, THIRD, 'SocketMachineRef000000' as MachineRef].map((m, i) => [m, entry(m, i === 2 ? 'down' : 'up')]));
    expect(searchedMachines(new Set([THIRD, OTHER_MACHINE]), roster)).toEqual([OTHER_MACHINE]);
    roster.set(THIRD, entry(THIRD, 'up'));
    expect(searchedMachines(new Set([THIRD, OTHER_MACHINE]), roster)).toEqual([OTHER_MACHINE, THIRD]);
  });
});

describe('a search across machines', () => {
  it('names any other failure with its machine, this Mac’s included, and keeps every answer it has', async () => {
    const fake = fakeClient();
    const search = searchConversations(fake.client, 'deploy', [OTHER_MACHINE]);
    await fake.fail('session.search', 'index unavailable', 'host_unavailable'); // this Mac's is never left out quietly
    await fake.fail('session.search', 'refused', 'timeout');
    expect(await search).toEqual({
      groups: [],
      indexing: false,
      incomplete: false,
      errors: [{ machine: TEST_MACHINE, message: 'index unavailable' }, { machine: OTHER_MACHINE, message: 'refused' }],
    });
  });
});

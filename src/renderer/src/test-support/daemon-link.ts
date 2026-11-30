// This machine's state as `machines.list` and `machines.changed` give it, with main's link to its daemon up or down: the
// local machine's `capabilities` are present while a daemon is welcomed on that link and absent while none is
// (src/main/machines/project-acts-peer.ts). The Task Board's store reads the link from it (stores/task-board.ts, Q5).
import type { MachineState } from '@shared/ipc/schema/machines';
import { TEST_MACHINE } from '../../../../test/support/machine';

export const daemonLink = (up: boolean): { machines: MachineState[] } => ({
  machines: [{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-29T10:00:00.000Z', generation: 0, ...(up ? { capabilities: [] } : {}) }],
});

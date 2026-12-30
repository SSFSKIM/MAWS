// `ssh.upkeep.*`'s handlers (RW11 H5; ../../shared/machine/update.ts is their contract). Electron-free, as ../ssh-add/register.ts is.
import type { CommandName } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { MainHandler } from '../ipc/router';
import type { UpkeepRuns } from './run';

export function registerUpkeepHandlers({ register, runs }: { register<N extends CommandName>(name: N, handler: MainHandler<N>): void; runs: UpkeepRuns }): void {
  register('ssh.upkeep.status', () => runs.status());
  register('ssh.upkeep.ask', ({ machine, chats }) => runs.ask(machine as MachineRef, chats));
  register('ssh.upkeep.look', ({ machine }) => runs.look(machine as MachineRef));
  register('ssh.upkeep.begin', ({ machine, question }) => runs.begin(machine as MachineRef, question));
  register('ssh.upkeep.answer', (input) => runs.answer(input)); // never logged (A15)
  register('ssh.upkeep.cancel', ({ run }) => ({ stopped: runs.cancel(run) }));
  register('ssh.upkeep.dismiss', ({ machine }) => runs.dismiss(machine as MachineRef));
}

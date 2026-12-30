// Add machine… over SSH as the window follows it (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): the
// one run main holds (`ssh.add.status`, followed by `ssh.add.changed`). Main decides it; the window draws it and holds no
// rule of the run. What a machine added so may be offered later is ./upkeep.ts's.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SshAddStatus } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';

export interface SshAddState {
  /** The run; undefined while not read, null when there is none. */
  status: SshAddStatus | undefined;
}

export const useSshAdd = create<SshAddState>()(() => ({ status: undefined }));

export function connectSshAdd(client: MawsBridge = ipc): () => void {
  let live = true;
  let heard = false; // an event heard before a read's answer is newer than it
  const off = client.on('ssh.add.changed', (status) => {
    heard = true;
    useSshAdd.setState({ status });
  });
  void client.invoke('ssh.add.status', undefined).then((result) => {
    if (live && !heard && result.ok) useSshAdd.setState({ status: result.value });
  });
  return () => {
    live = false;
    off();
  };
}

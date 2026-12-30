// What main offers for the other machines' MAWS over SSH and what runs there from here (RW11 H5; @shared/machine/update is the
// contract): `ssh.upkeep.status`, followed by `ssh.upkeep.changed`. Main decides all of it. Nothing is offered until it is read.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { UpkeepOffer, UpkeepRun, UpkeepStatus } from '@shared/machine/update';
import { ipc } from '../ipc/client';

export const useUpkeep = create<UpkeepStatus>()(() => ({ offers: [], runs: [] }));

export const offerOf = ({ offers }: UpkeepStatus, machine: MachineRef): UpkeepOffer | null => offers.find((offer) => offer.machine === machine) ?? null;
export const runOf = ({ runs }: UpkeepStatus, machine: MachineRef): UpkeepRun | null => runs.find((run) => run.machine === machine) ?? null;

export function connectUpkeep(client: MawsBridge = ipc): () => void {
  let live = true;
  let heard = false; // an event heard before the read's answer is newer than it
  const off = client.on('ssh.upkeep.changed', (status) => {
    heard = true;
    useUpkeep.setState(status);
  });
  void client.invoke('ssh.upkeep.status', undefined).then((result) => {
    if (!live || heard) return;
    if (result.ok) useUpkeep.setState(result.value);
    else console.warn('[upkeep] ssh.upkeep.status unavailable; no update is offered', result.error.code);
  });
  return () => {
    live = false;
    off();
  };
}

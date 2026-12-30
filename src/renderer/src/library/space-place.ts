// A sheet keeps the machine it opened on, not whatever library is selected when the write goes out.
import { SPACES_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { setsUp } from '../machine/beside/SetupRow';
import { useMachines, type MachinesStore } from '../stores/machines';

export type SpacePlace = { machine: MachineRef; name: string | null };

// Owners can still see and move between Spaces on a machine that predates remote Space management.
export function ownsSpaces(machine: MachineRef, state: MachinesStore, local = ipc.localMachine): boolean {
  const entry = state.machines.get(machine);
  return machine === local || (entry !== undefined && setsUp(entry));
}

export const useOwnsSpaces = (machine: MachineRef): boolean => useMachines(state => ownsSpaces(machine, state));

export function useSpacePlace(machine: MachineRef): { place: SpacePlace | null; why?: string } {
  const entry = useMachines(s => s.machines.get(machine));
  if (machine === ipc.localMachine) return { place: { machine, name: null } };
  if (!entry || !setsUp(entry) || entry.state !== 'up') return { place: null };
  if (entry.capabilities && !entry.capabilities.includes(SPACES_CAPABILITY)) return { place: null, why: `Update MAWS on ${entry.name} to change Spaces.` };
  if (!entry.capabilities || !entry.rights?.includes('machine-admin')) return { place: null };
  return { place: { machine, name: entry.name } };
}

export const onMachine = (title: string, place: SpacePlace): string => place.name === null ? title : `${title} on ${place.name}`;

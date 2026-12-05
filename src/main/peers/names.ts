// A sminos machine name to its one ref (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3): sminos names a
// machine by its enrolled name, MAWS addresses it by its ref. The org state binds each name, current and former, to one
// ref and never gives a name to another ref (`machines`, `machineNames`); a delegated machine is named by its standing
// certificate, as the set judges it (`standingCertMachines`: a retired or expired one names nothing, so a VM recreated
// under its name maps to its new ref). A contested certificate still counts, so a name two refs claim maps to none. A
// name is compared without case, as the org compares it. A name that maps to no ref, or to more than one, maps to none,
// and its rows are dropped.
import { machineNameKey, standingCertMachines, type Certificates, type OrgState } from '../../../apps/org-protocol/src/index.ts';
import type { MachineRef } from '@shared/machine/ref';

export type RefOf = (name: string) => MachineRef | null;
export const NO_NAMES: RefOf = () => null;

export async function namesOf(state: OrgState, certificates: Certificates, at: Date): Promise<RefOf> {
  const refs = new Map<string, Set<string>>();
  const add = (name: string, ref: string) => {
    const key = machineNameKey(name);
    refs.set(key, (refs.get(key) ?? new Set()).add(ref));
  };
  for (const machine of state.machines) add(machine.name, machine.ref);
  for (const named of state.machineNames) add(named.name, named.ref);
  for (const machine of await standingCertMachines(state, certificates, at)) add(machine.name, machine.ref);
  return (name) => {
    const found = refs.get(machineNameKey(name));
    return found !== undefined && found.size === 1 ? ([...found][0] as MachineRef) : null;
  };
}

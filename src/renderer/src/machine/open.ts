// The ways to a machine's page (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The page"): its row in
// the sidebar, and "See <machine>" wherever something of the machine is in the way.
import type { MachineRef } from '@shared/machine/ref';
import { openPageTab } from '../pages/open';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';

/** Whether the machine has a page: another one of the person's, that the roster names. */
export const hasPage = (machine: MachineRef): boolean => useMachines.getState().machines.get(machine)?.local === false;

export const openMachine = (machine: MachineRef): void => void (hasPage(machine) && useLayout.getState().openDestination({ kind: 'machine', ref: machine }));
export const openMachineTab = (machine: MachineRef): boolean => hasPage(machine) && openPageTab('machine', { at: { kind: 'machine', ref: machine } });

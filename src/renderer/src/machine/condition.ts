// What one of the person's other machines is like, for a render: @shared/machine/condition over what main has of it, with
// what this Mac knows of the way there. It moves with the roster and as a link's grace ends, and never by a clock of its
// own; a place that says how old something is gives the time it draws at.
import { useMemo, useSyncExternalStore } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { closedNow, conditionOf, type Condition, type Fault } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import type { Activity } from '@shared/machine/says';
import { online, usePhaseClock, whyOf } from '../app/machine-mark';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';

/** null: this Mac itself, or a machine the roster doesn't name (gone, or not read yet). */
export function useCondition(machine: MachineRef, at?: number): { entry: MachineState; condition: Condition } | null {
  const clock = usePhaseClock();
  const hub = useHubAccess((s) => s.access);
  const here = useSyncExternalStore(online, () => !navigator.onLine);
  const entry = useMachines((s) => s.machines.get(machine));
  const now = Math.max(clock, at ?? 0);
  return useMemo(() => (entry === undefined || entry.local ? null : { entry, condition: conditionOf(entry, now, { here, hub: entry.owner === undefined ? null : hub }) }), [entry, now, here, hub]);
}

/** The same outside a render. */
export function conditionNow(machine: MachineRef): Condition | null {
  const state = useMachines.getState();
  const entry = state.machines.get(machine);
  return entry === undefined || entry.local ? null : conditionOf(entry, Date.now(), whyOf(state, machine, useHubAccess.getState().access));
}

/** Why the activity can't be begun there now; null where it can, or nobody said that it can't. */
export const closedFor = (machine: MachineRef, activity: Activity): Fault | null => {
  const condition = conditionNow(machine);
  return condition === null ? null : closedNow(condition, activity);
};

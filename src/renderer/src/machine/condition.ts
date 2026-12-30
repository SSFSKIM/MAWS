// What one of the person's other machines is like, for a render: @shared/machine/condition over what main has of it, with
// what this Mac knows of the way there. It moves with the roster and as a link's grace ends, and never by a clock of its
// own; a place that says how old something is gives the time it draws at.
import { useMemo, useSyncExternalStore } from 'react';
import { ORG_HEAD_BACKSTOP_DAYS, type OrgStatus } from '@shared/ipc/schema/org';
import type { MachineState } from '@shared/ipc/schema/machines';
import { closedNow, conditionOf, type Condition, type Fault, type Renewal } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import type { Activity } from '@shared/machine/says';
import { online, usePhaseClock, whyOf } from '../app/machine-mark';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { useOrgEnroll } from '../stores/org-enroll';

// Only the machine can say that it refuses requests. This Mac's own verified head tells whether a renewal is
// needed here too. A member's role alone doesn't put Re-sign now on this Mac: its signing key must be a root.
function renewal(status: OrgStatus | null, now: number): Renewal | undefined {
  if (status?.state !== 'registered' || status.head === null || now - Date.parse(status.head.issued) <= ORG_HEAD_BACKSTOP_DAYS * 86_400_000) return;
  const { signer } = status;
  if (status.session === 'signed-in' && status.hubAccess === 'expired') return 'sign-in';
  if (signer?.pending) return 'pending';
  if (signer?.root && (status.problem === 'signing' || signer.rekey === 'unmarked')) return 'blocked';
  if (signer?.maySign && signer.due) return 'here';
  // A Mac that doesn't sign may be behind too. Only after following the hub does weekly report 'elsewhere'.
  if (signer?.warning?.why === 'elsewhere') return 'admin';
}

/** null: this Mac itself, or a machine the roster doesn't name (gone, or not read yet). */
export function useCondition(machine: MachineRef, at?: number): { entry: MachineState; condition: Condition } | null {
  const clock = usePhaseClock();
  const hub = useHubAccess((s) => s.access);
  const here = useSyncExternalStore(online, () => !navigator.onLine);
  const entry = useMachines((s) => s.machines.get(machine));
  const status = useOrgEnroll((s) => entry?.said?.heard?.may?.closed === 'org-old' ? s.status : null);
  const now = Math.max(clock, at ?? 0);
  return useMemo(() => (entry === undefined || entry.local ? null : { entry, condition: conditionOf(entry, now, { here, hub: entry.owner === undefined ? null : hub }, renewal(status, now)) }), [entry, now, here, hub, status]);
}

/** The same outside a render. */
export function conditionNow(machine: MachineRef): Condition | null {
  const state = useMachines.getState();
  const entry = state.machines.get(machine);
  const now = Date.now();
  return entry === undefined || entry.local ? null : conditionOf(entry, now, whyOf(state, machine, useHubAccess.getState().access), renewal(useOrgEnroll.getState().status, now));
}

/** Why the activity can't be begun there now; null where it can, or nobody said that it can't. */
export const closedFor = (machine: MachineRef, activity: Activity): Fault | null => {
  const condition = conditionNow(machine);
  return condition === null ? null : closedNow(condition, activity);
};

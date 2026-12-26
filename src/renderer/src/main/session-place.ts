// Where a session sits (UX wave U13a; its section's "How a tab names its place", A9): the project the sidebar files it
// under (`triage/places.ts`), named as the sidebar names it, and for a session on another machine that machine as the
// sidebar marks it (`@<name>`). Another session's conversation in this one's space says it (session tabs, 2026-12-22, Binding 4).
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useSessionRows } from '../keymap/actions-runtime';
import { useMachines } from '../stores/machines';
import { machineName, machineOfRow, rowName, selectOrgIndex, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { CHATS, isFolderGroup, type GroupKey } from '../triage/places';
import { useGroupNames, useListing } from '../triage/use-places';
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

// One session's place, or null for none: a chat with no project, a row with no name, and a session on this Mac before
// this Mac has answered. Before another machine has answered, its project is not known and the machine alone is the
// place. A machine's own row on another machine is its mark alone, which already names it.
function placeOf(row: RowKey | GroupKey | null | undefined, machine: MachineRef, local: MachineRef, nameOf: (key: RowKey | GroupKey) => string | null, machineNameOf: (machine: MachineRef) => string): string | null {
  const mark = machine === local ? null : `@${machineNameOf(machine)}`;
  if (row === undefined || row === null || row === CHATS) return mark;
  if (mark !== null && !isFolderGroup(row as GroupKey) && machineOfRow(row) !== null) return mark;
  const name = nameOf(row);
  if (name === null) return mark;
  return mark === null ? name : `${name} ${mark}`;
}

/** The place of a session, or null for none. */
export function useSessionPlace(appSessionId: AppSessionId): string | null {
  const local = ipc.localMachine;
  const index = useWhileShown(sessionsStore, (s) => selectOrgIndex(s, local));
  const machines = useMachines((s) => s.machines);
  const [row] = useSessionRows([appSessionId]);
  const group = useListing(appSessionId)?.group;
  const groupNames = useGroupNames();
  const machineNameOf = (machine: MachineRef) => machineName(machines, machine, local);
  // The sidebar's lists file every session they hold; one they do not (an archived one, a draft) is by its own row
  const filed = row !== undefined && group !== undefined;
  return placeOf(filed ? group : row, machineOf(appSessionId), local, filed ? (key) => groupNames(key as GroupKey) : (key) => rowName(index, key as RowKey, machineNameOf), machineNameOf);
}

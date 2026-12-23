// Going to a session a transcript names, and starting one on a machine it names.
import type { AppSessionId } from '@shared/graph/ids';
import { ipc } from '../ipc/client';
import { newChat } from '../keymap/actions-runtime';
import { openRow } from '../sidebar/open-row';
import { newChatElsewhere, registrySpawnTarget } from '../sidebar/registry-new-chat';
import { useMachines } from '../stores/machines';
import { localProjectOfSet, selectOrgIndex, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { machineNamed, projectKeyOf, readKnown } from './read';

/** Opens the session as its row in the sidebar does, whichever machine and lane it is on. */
export function openKnownSession(key: string): void {
  openRow(key as AppSessionId);
}

/**
 * Opens a New chat on that machine in the project of `from`; null where the project has no folder there, or no session
 * can be started there now. Read as it stands at the call, so a surface asks again when it shows the control.
 */
export function newSessionOn(machine: string, from: AppSessionId | null): (() => void) | null {
  const { machines } = useMachines.getState();
  const at = machineNamed(machines, machine);
  const row = from === null ? null : (projectKeyOf(readKnown(), from) as RowKey | null);
  if (at === null || row === null) return null;
  const sessions = useSessions.getState();
  if (at.local) {
    const project = localProjectOfSet(sessions, row, ipc.localMachine);
    return project === undefined || project.hidden ? null : () => void newChat({ row });
  }
  const registered = selectOrgIndex(sessions, ipc.localMachine).orgs.get(row)?.registry;
  const target = registered === undefined ? null : registrySpawnTarget({ ...registered, locations: registered.locations.filter((location) => location.machine === at.ref) }, machines);
  return target === null ? null : () => void newChatElsewhere(target);
}

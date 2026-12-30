// What is begun on a machine from its page and its row: a New chat set to it, and a folder of it opened. Each is the act
// New chat's own menus make (../sessions/spawn-target.ts, ../sessions/open-folder.ts), with the machine chosen already.
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { createSession } from '../keymap/actions-runtime';
import { chooseAnother, type FolderAt } from '../sessions/open-folder';
import { useRemoteSpawn } from '../sessions/spawn-target';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';

/** A New chat set to the machine, in the folder where one is given. A machine that is away takes it too: what is written waits as a draft. */
export async function newChatOn(machine: MachineRef, folder?: Pick<FolderAt, 'path' | 'label' | 'registry'>): Promise<AppSessionId | null> {
  const chat = await createSession(null, folder?.registry === undefined ? {} : { registry: folder.registry });
  if (chat === null) return null;
  const name = machineName(useMachines.getState().machines, machine, ipc.localMachine);
  useRemoteSpawn.getState().choose(chat, { machine, name, checkout: folder?.path ?? null, key: null, ...(folder?.label !== undefined && { label: folder.label }), ...(folder?.registry !== undefined && { registry: folder.registry }) });
  return chat;
}

/** The folder browser of the machine, over a New chat set to it, which the chosen folder opens in. */
export async function chooseFolderOn(machine: MachineRef): Promise<void> {
  const chat = await newChatOn(machine);
  if (chat !== null) await chooseAnother(chat);
}

// Opens, on its machine, the folder a New chat is set to there (RW9 F1; docs/doperpowers/specs/
// 2026-12-30-rw9-f1-binding-design.md). A place chosen in the machine's menu is a path until that machine opened it and
// stated which folder it is; what it states joins the chat's choice (`folder`), and the chat's tools work there
// (../ipc/place.ts). `connectChosenFolders` asks for every chat set to a path of a machine that is up and opens folders;
// what it refuses is asked again by the person's press alone, and what never answered when the machine is up again.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { elsewhereFor, folderStandingOf, forgetFolders, opensFolders, reasonOf, sayFolder, type FolderStanding } from '../ipc/place';
import { useMachines } from '../stores/machines';
import { samePlace, useRemoteSpawn, type SpawnTarget } from './spawn-target';

// The refusals a press answers by taking the folder at that path as it is now. Any other press asks after the same folder:
// one that was away is back, or something else is there now, which is then said.
const TAKES_THE_PATH: ReadonlySet<string> = new Set<FolderReason>(['enrollment', 'replaced', 'unconfirmed', 'repository-replaced']);

/** Opens the folder the chat is set to: the one it holds, asked after again, or what is at its path (above). */
export async function openChosenFolder(tab: AppSessionId, how: { open?: true } = {}, client: MawsBridge = ipc): Promise<void> {
  const target = elsewhereFor(tab);
  if (target === null || target.checkout === null || target.checkout === HOME_CHECKOUT) return;
  const was = folderStandingOf(tab);
  const { folder, checkout } = target;
  const asked = folder !== undefined && !(was?.at === 'refused' && TAKES_THE_PATH.has(was.reason)) ? { binding: folder.binding } : { path: folder?.path ?? checkout };
  sayFolder(tab, target, { at: 'opening' });
  const result = await client.invoke('folder.open', { ...asked, ...how }, { machine: target.machine }).catch(() => null);
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (now === undefined || !samePlace(now, target)) return; // chosen again meanwhile
  if (result === null || !result.ok) return sayFolder(tab, target, { at: 'unreached' });
  if (result.value.status === 'refused') {
    const { reason, path } = result.value;
    return sayFolder(tab, target, { at: 'refused', reason: reasonOf(reason), ...(path !== undefined && { path }) });
  }
  const { path, id, binding } = result.value;
  sayFolder(tab, target, null);
  if (now.folder?.binding !== binding) useRemoteSpawn.getState().choose(tab, { ...now, folder: { path, id, binding } });
}

const up = (machine: MachineRef): boolean => useMachines.getState().machines.get(machine)?.state === 'up';
const asksAlone = (target: SpawnTarget, standing: FolderStanding | null): boolean =>
  target.checkout !== null && target.checkout !== HOME_CHECKOUT && target.folder === undefined && standing === null && up(target.machine) && opensFolders(target.machine) === true;

export function connectChosenFolders(client: MawsBridge = ipc): () => void {
  let wasUp = new Set<MachineRef>();
  let was: ReadonlyMap<AppSessionId, SpawnTarget> = new Map();
  const sweep = () => {
    const { chosen } = useRemoteSpawn.getState();
    if (chosen !== was) {
      const before = was;
      was = chosen;
      // a place chosen anew is asked anew, whatever was said when it was chosen before
      for (const [tab, target] of before) if (chosen.get(tab) !== target && chosen.get(tab)?.folder === undefined) sayFolder(tab, target, null);
    }
    const nowUp = new Set([...useMachines.getState().machines.keys()].filter(up));
    for (const tab of chosen.keys()) {
      const target = elsewhereFor(tab);
      if (target === null) continue;
      if (folderStandingOf(tab)?.at === 'unreached' && nowUp.has(target.machine) && !wasUp.has(target.machine)) sayFolder(tab, target, null);
      if (asksAlone(target, folderStandingOf(tab))) void openChosenFolder(tab, {}, client);
    }
    wasUp = nowUp;
  };
  sweep();
  const offs = [useRemoteSpawn.subscribe(sweep), useMachines.subscribe(sweep)];
  return () => {
    offs.forEach((off) => off());
    forgetFolders();
  };
}

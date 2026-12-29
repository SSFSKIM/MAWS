// Opens, on its machine, the folder a New chat is set to there (RW9 F1; docs/doperpowers/specs/
// 2026-12-30-rw9-f1-binding-design.md). A place chosen in the machine's menu is a path until that machine opened it and
// stated which folder it is; what it states joins the chat's choice (`folder`), and the chat's tools work there
// (../ipc/place.ts). `connectChosenFolders` asks for every chat set to a path of a machine that is up and opens folders;
// what it refuses is asked again by the person's press alone, and what never answered when the machine is up again.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput, MawsBridge } from '@shared/ipc/schema';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { forgetRepository } from '../ipc/git-at';
import { elsewhereFor, folderStandingOf, forgetFolders, opensFolders, reasonOf, sayFolder, type FolderStanding } from '../ipc/place';
import { useMachines } from '../stores/machines';
import { toast } from '../stores/notices';
import { folderNotice } from './folder-words';
import { samePlace, useRemoteSpawn, type SpawnTarget } from './spawn-target';

// The refusals a press answers by taking the folder at that path as it is now. Any other press asks after the same folder:
// one that was away is back, or something else is there now, which is then said.
const TAKES_THE_PATH: ReadonlySet<string> = new Set<FolderReason>(['enrollment', 'replaced', 'unconfirmed', 'repository-replaced']);

/** Opens the folder the chat is set to: the one it holds, asked after again, or what is at its path (above). */
export async function openChosenFolder(tab: AppSessionId, how: { open?: true; take?: true } = {}, client: MawsBridge = ipc): Promise<void> {
  const target = elsewhereFor(tab);
  if (target === null || target.checkout === null || target.checkout === HOME_CHECKOUT) return;
  const was = folderStandingOf(tab);
  const { folder, checkout } = target;
  const { open, take } = how;
  const same = folder !== undefined && !(was?.at === 'refused' && TAKES_THE_PATH.has(was.reason)); // it asks after the folder it holds
  sayFolder(tab, target, { at: 'opening' });
  const ask = (input: CommandInput<'folder.open'>) => client.invoke('folder.open', input, { machine: target.machine }).catch(() => null);
  let result = await ask(same && open !== true && take !== true ? { binding: folder.binding } : { path: folder?.path ?? checkout, ...(open === true && { open }) });
  // a protected folder, and one whose repository changed (`take`), is opened by its path alone; another one there now is said by the one it holds, and not taken
  if (same && (open === true || take === true) && result?.ok === true && result.value.status === 'open' && result.value.id !== folder.id) result = await ask({ binding: folder.binding });
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (now === undefined || !samePlace(now, target)) return; // chosen again meanwhile
  if (result === null || !result.ok) return sayFolder(tab, target, { at: 'unreached' });
  if (result.value.status === 'refused') {
    const { reason, path } = result.value;
    return sayFolder(tab, target, { at: 'refused', reason: reasonOf(reason), ...(path !== undefined && { path }) });
  }
  const { path, id, binding, tools } = result.value;
  forgetRepository(tab);
  sayFolder(tab, target, null);
  if (now.folder?.binding !== binding) {
    const { trust, ...place } = now;
    // what the person trusted was the folder there before: another one's settings are shown to them first
    useRemoteSpawn.getState().choose(tab, { ...place, ...(trust !== undefined && (now.folder === undefined || now.folder.id === id) && { trust }), folder: { path, id, binding } });
  }
  if (!tools) sayNoTools(tab, now, folder === undefined);
}

/** A folder a chat can start in and whose files its machine doesn't give; `chosen`: the person just chose it, so it is said whatever tool is open. */
export function sayNoTools(tab: AppSessionId, target: SpawnTarget, chosen: boolean): void {
  sayFolder(tab, target, { at: 'refused', reason: 'out-of-reach' });
  const { title, detail } = folderNotice('out-of-reach', target.name);
  if (chosen) toast({ level: 'info', text: `${title}. ${detail}`, actions: [], dismissible: true });
}

/** Whether a new start in the chat's folder may be asked for: its machine is asked now if the folder is still the one that was opened. `linked`: it is in a linked worktree. */
export type StartCheck = { ok: true; linked: boolean } | { ok: false; words: string; retry: boolean } | 'changed';
export async function checkToStart(tab: AppSessionId, target: SpawnTarget, client: MawsBridge = ipc): Promise<StartCheck> {
  const { folder } = target;
  if (folder === undefined) return { ok: true, linked: false };
  const ask = (input: CommandInput<'folder.open'>) => client.invoke('folder.open', input, { machine: target.machine }).catch(() => null);
  let result = await ask({ binding: folder.binding });
  // the start names the path that was chosen, which may be a link: it has to lead to that folder still
  if (target.checkout !== null && target.checkout !== folder.path && result?.ok === true && result.value.status === 'open') {
    const led = await ask({ path: target.checkout });
    result = led?.ok === true && led.value.status === 'open' && led.value.id !== folder.id ? { ok: true, value: { status: 'refused', reason: 'replaced' } } : led;
  }
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (now === undefined || !samePlace(now, target) || now.folder?.binding !== folder.binding) return 'changed'; // set elsewhere meanwhile
  if (result === null || !result.ok) return { ok: false, words: folderNotice('unreached', target.name).title, retry: true };
  if (result.value.status === 'refused') {
    const reason = reasonOf(result.value.reason);
    sayFolder(tab, target, { at: 'refused', reason });
    return { ok: false, words: folderNotice(reason, target.name).title, retry: false };
  }
  return { ok: true, linked: result.value.repository?.linked === true };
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
    forgetRepository();
  };
}

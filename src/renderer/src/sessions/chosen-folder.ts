// Opens, on its machine, the folder a New chat is set to there (RW9 F1; docs/doperpowers/specs/
// 2026-12-30-rw9-f1-binding-design.md). A place chosen in the machine's menu is a path until that machine opened it and
// stated which folder it is; what it states joins the chat's choice (`folder`), and the chat's tools work there
// (../ipc/place.ts). `connectChosenFolders` asks for every chat set to a path of a machine that is up and opens folders;
// what it refuses is asked again by the person's press alone, and what never answered when the machine is up again.
//
// RW9 F2: a folder opened before is asked after (never opened anew) each time its machine is up again, a restart of MAWS
// among them, so what happened to it meanwhile is said whichever tool stands beside the chat; and one that wasn't there,
// or couldn't be read, when the person comes back to this window or to the chat, so it opens again by itself. Those
// questions are drawn by nobody: what was said stands until the answer.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { elsewhereFor, folderStandingOf, forgetFolders, opensFolders, reasonOf, sayFolder, type FolderStanding } from '../ipc/place';
import { useMachines } from '../stores/machines';
import { useLayout } from '../stores/layout';
import { samePlace, useRemoteSpawn, type SpawnTarget } from './spawn-target';

// The refusals a press answers by taking the folder at that path as it is now. Any other press asks after the same folder:
// one that was away is back, or something else is there now, which is then said.
const TAKES_THE_PATH: ReadonlySet<string> = new Set<FolderReason>(['enrollment', 'replaced', 'unconfirmed', 'repository-replaced']);

// What may have passed since: asked after again as the person comes back.
const MAY_BE_BACK: ReadonlySet<string> = new Set<FolderReason>(['gone', 'unreadable', 'no-folder']);

/** Opens the folder the chat is set to: the one it holds, asked after again, or what is at its path (above). `quiet`: nobody pressed, so nobody is told that it is asked, and no other folder is taken for the one it holds. */
export async function openChosenFolder(tab: AppSessionId, { quiet, ...how }: { open?: true; quiet?: true } = {}, client: MawsBridge = ipc): Promise<void> {
  const target = elsewhereFor(tab);
  if (target === null || target.checkout === null || target.checkout === HOME_CHECKOUT) return;
  const was = folderStandingOf(tab);
  const { folder, checkout } = target;
  const asked = folder !== undefined && (quiet === true || !(was?.at === 'refused' && TAKES_THE_PATH.has(was.reason))) ? { binding: folder.binding } : { path: folder?.path ?? checkout };
  if (quiet !== true) sayFolder(tab, target, { at: 'opening' });
  const result = await client.invoke('folder.open', { ...asked, ...how }, { machine: target.machine }).catch(() => null);
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (now === undefined || !samePlace(now, target)) return; // chosen again meanwhile
  if (result === null || !result.ok) return quiet === true ? undefined : sayFolder(tab, target, { at: 'unreached' });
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

/** What the window does with a chat's files as its folder's machine comes back, or leaves (../ipc/events.ts). */
export interface ChosenFolderHooks {
  /** The machine was away and its folder is still this one: what failed meanwhile is read again. */
  returned?(tab: AppSessionId): void;
  /** The machine is none of this Mac's any more: what was read of it goes. */
  left?(tab: AppSessionId): void;
}

export function connectChosenFolders(client: MawsBridge = ipc, hooks: ChosenFolderHooks = {}): () => void {
  let wasUp = new Map<MachineRef, number>(); // by the link's generation: up again within one answer of the roster counts
  let was: ReadonlyMap<AppSessionId, SpawnTarget> = new Map();
  const asked = new Map<AppSessionId, number>(); // over which link's generation each chat's folder was last asked for or after
  const left = new Set<AppSessionId>();

  const askAfter = async (tab: AppSessionId) => {
    await openChosenFolder(tab, { quiet: true }, client);
    if (folderStandingOf(tab) === null && elsewhereFor(tab)?.folder !== undefined) hooks.returned?.(tab);
  };
  const sweep = () => {
    const { chosen } = useRemoteSpawn.getState();
    if (chosen !== was) {
      const before = was;
      was = chosen;
      // a place chosen anew is asked anew, whatever was said when it was chosen before
      for (const [tab, target] of before) if (chosen.get(tab) !== target && chosen.get(tab)?.folder === undefined) sayFolder(tab, target, null);
      for (const tab of asked.keys()) if (!chosen.has(tab)) asked.delete(tab);
    }
    const { machines, roster } = useMachines.getState();
    const nowUp = new Map([...machines.values()].filter((m) => m.state === 'up').map((m) => [m.ref, m.generation]));
    for (const tab of chosen.keys()) {
      const target = elsewhereFor(tab);
      if (target === null) continue;
      const { machine, folder } = target;
      const generation = nowUp.get(machine);
      const back = generation !== undefined && wasUp.get(machine) !== generation;
      if (folderStandingOf(tab)?.at === 'unreached' && back) sayFolder(tab, target, null);
      const first = generation !== undefined && asked.get(tab) !== generation;
      if (asksAlone(target, folderStandingOf(tab))) {
        asked.set(tab, generation!);
        void openChosenFolder(tab, {}, client);
      } else if (first && folder !== undefined && opensFolders(machine) === true) {
        asked.set(tab, generation);
        void askAfter(tab);
      }
      const gone = roster === 'answered' && (!machines.has(machine) || machines.get(machine)!.refusal === 'removed');
      if (gone && !left.has(tab) && folder !== undefined) hooks.left?.(tab);
      if (gone) left.add(tab);
      else left.delete(tab);
    }
    wasUp = nowUp;
  };
  sweep();

  const lookAgain = (tabs: Iterable<AppSessionId>) => {
    for (const tab of tabs) {
      const said = folderStandingOf(tab);
      const target = elsewhereFor(tab);
      if (said?.at === 'refused' && MAY_BE_BACK.has(said.reason) && target !== null && up(target.machine)) void askAfter(tab);
    }
  };
  const focused = () => lookAgain(useRemoteSpawn.getState().chosen.keys());
  window.addEventListener('focus', focused);
  const offs = [
    useRemoteSpawn.subscribe(sweep),
    useMachines.subscribe(sweep),
    useLayout.subscribe((s, before) => void (s.shown !== before.shown && s.shown !== null && lookAgain([s.shown]))),
    () => window.removeEventListener('focus', focused),
  ];
  return () => {
    offs.forEach((off) => off());
    forgetFolders();
  };
}

// Opens, on its machine, the folder a New chat is set to there (RW9 F1; docs/doperpowers/specs/
// 2026-12-30-rw9-f1-binding-design.md). A place chosen in the machine's menu is a path until that machine opened it and
// stated which folder it is; what it states joins the chat's choice (`folder`), and the chat's tools work there
// (../ipc/place.ts). `connectChosenFolders` asks for every chat set to a path of a machine that is up and opens folders;
// what it refuses is asked again by the person's press alone, and what never answered when the machine is up again.
//
// RW9 F2: a folder opened before is asked after (never opened anew) each time its machine is up again, a restart of MAWS
// among them, so what happened to it meanwhile is said whichever tool stands beside the chat; and one that wasn't there,
// or couldn't be read, when the person comes back to this window or to the chat, so it opens again by itself. RW9 F7: and
// now and then while they stay before the chat, since it is put back from the terminal beside it, or on that machine
// itself, with this window never left. Those questions are drawn by nobody: what was said stands until the answer.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput, MawsBridge } from '@shared/ipc/schema';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { silentWordsNow } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { forgetRepository } from '../ipc/git-at';
import { elsewhereFor, folderStandingOf, forgetFolders, opensFolders, reasonOf, sayFolder, type FolderStanding } from '../ipc/place';
import { useMachines } from '../stores/machines';
import { useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { folderNotice } from './folder-words';
import { samePlace, useRemoteSpawn, type SpawnTarget } from './spawn-target';

// The refusals a press answers by taking the folder at that path as it is now. Any other press asks after the same folder:
// one that was away is back, or something else is there now, which is then said.
const TAKES_THE_PATH: ReadonlySet<string> = new Set<FolderReason>(['enrollment', 'replaced', 'unconfirmed', 'repository-replaced']);

// What may have passed since: asked after again as the person comes back.
const MAY_BE_BACK: ReadonlySet<string> = new Set<FolderReason>(['gone', 'unreadable', 'no-folder']);

/** How often the chat in front looks for the folder that wasn't there. */
export const LOOK_AGAIN_MS = 5_000;

/** Opens the folder the chat is set to: the one it holds, asked after again, or what is at its path (above). `quiet`: nobody pressed, so nobody is told that it is asked, and no other folder is taken for the one it holds. What came of it, for who asks again: `unanswered`, or `passed` where the chat has another folder by now. */
export async function openChosenFolder(tab: AppSessionId, { quiet, open, take }: { open?: true; take?: true; quiet?: true } = {}, client: MawsBridge = ipc): Promise<'answered' | 'unanswered' | 'passed'> {
  const target = elsewhereFor(tab);
  if (target === null || target.checkout === null || target.checkout === HOME_CHECKOUT) return 'passed';
  const was = folderStandingOf(tab);
  const { folder, checkout } = target;
  const same = folder !== undefined && (quiet === true || !(was?.at === 'refused' && TAKES_THE_PATH.has(was.reason))); // it asks after the folder it holds
  const ask = (input: CommandInput<'folder.open'>) => client.invoke('folder.open', input, { machine: target.machine }).catch(() => null);
  const answer = ask(same && open !== true && take !== true ? { binding: folder.binding } : { path: folder?.path ?? checkout, ...(open === true && { open }) });
  if (quiet !== true) sayFolder(tab, target, { at: 'opening', answer });
  let result = await answer;
  // a protected folder, and one whose repository changed (`take`), is opened by its path alone; another one there now is said by the one it holds, and not taken
  if (same && (open === true || take === true) && result?.ok === true && result.value.status === 'open' && result.value.id !== folder.id) result = await ask({ binding: folder.binding });
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (now === undefined || !samePlace(now, target)) return 'passed'; // chosen again meanwhile
  if (now.folder?.binding !== folder?.binding) {
    // the folder there now was taken meanwhile: what is said of the one before it is no word on that
    if (quiet !== true && folderStandingOf(tab)?.at === 'opening') sayFolder(tab, now, null);
    return 'passed';
  }
  if (result === null || !result.ok) {
    if (quiet !== true) sayFolder(tab, target, { at: 'unreached' });
    return 'unanswered';
  }
  if (result.value.status === 'refused') {
    const { reason, path } = result.value;
    sayFolder(tab, target, { at: 'refused', reason: reasonOf(reason), ...(path !== undefined && { path }) });
    return 'answered';
  }
  const { path, id, binding, tools } = result.value;
  if (quiet !== true) forgetRepository(tab); // what was said of its repository stands until the person takes that one
  sayFolder(tab, target, null);
  if (now.folder?.binding !== binding) {
    const { trust, ...place } = now;
    // what the person trusted was the folder there before: another one's settings are shown to them first
    useRemoteSpawn.getState().choose(tab, { ...place, ...(trust !== undefined && (now.folder === undefined || now.folder.id === id) && { trust }), folder: { path, id, binding } });
  }
  if (!tools) sayNoTools(tab, now, folder === undefined);
  return 'answered';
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
  if (result === null || !result.ok) return { ok: false, words: folderNotice('unreached', target.name, silentWordsNow(target.machine, target.name)).title, retry: true };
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

/** What the window does with a chat's files as its folder's machine comes back (../ipc/events.ts). */
export interface ChosenFolderHooks {
  /** The machine was away and its folder is still this one: what failed meanwhile is read again. */
  returned?(tab: AppSessionId): void;
}

export function connectChosenFolders(client: MawsBridge = ipc, hooks: ChosenFolderHooks = {}): () => void {
  let wasUp = new Map<MachineRef, number>(); // by the link's generation: up again within one answer of the roster counts
  let was: ReadonlyMap<AppSessionId, SpawnTarget> = new Map();
  const asked = new Map<AppSessionId, number>(); // over which link's generation each chat's folder was last asked for or after
  const unanswered = new Set<AppSessionId>(); // asked after quietly over a link that is up, and nothing came

  const asking = new Set<AppSessionId>(); // asked after now: looking again waits for that answer

  const askAfter = async (tab: AppSessionId) => {
    unanswered.delete(tab);
    asking.add(tab);
    const came = await openChosenFolder(tab, { quiet: true }, client).finally(() => asking.delete(tab));
    if (came === 'unanswered') unanswered.add(tab);
    if (came === 'answered' && folderStandingOf(tab) === null && elsewhereFor(tab)?.folder !== undefined) hooks.returned?.(tab);
  };
  const sweep = () => {
    const { chosen } = useRemoteSpawn.getState();
    if (chosen !== was) {
      const before = was;
      was = chosen;
      // a place chosen anew is asked anew, whatever was said when it was chosen before
      for (const [tab, target] of before) if (chosen.get(tab) !== target && chosen.get(tab)?.folder === undefined) sayFolder(tab, target, null);
      for (const tab of asked.keys()) if (!chosen.has(tab)) asked.delete(tab);
      for (const tab of unanswered) if (!chosen.has(tab)) unanswered.delete(tab);
    }
    const { machines } = useMachines.getState();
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
    }
    wasUp = nowUp;
  };
  sweep();

  const lookAgain = (tabs: Iterable<AppSessionId>) => {
    for (const tab of tabs) {
      const said = folderStandingOf(tab);
      const target = elsewhereFor(tab);
      if ((unanswered.has(tab) || (said?.at === 'refused' && MAY_BE_BACK.has(said.reason))) && target !== null && up(target.machine)) void askAfter(tab);
    }
  };
  const focused = () => lookAgain(useRemoteSpawn.getState().chosen.keys());
  window.addEventListener('focus', focused);
  const looking = setInterval(() => {
    const { shown, destination, settings } = useLayout.getState();
    if (shown !== null && destination === null && settings === null && !asking.has(shown) && document.visibilityState === 'visible') lookAgain([shown]);
  }, LOOK_AGAIN_MS);
  const offs = [
    () => clearInterval(looking),
    useRemoteSpawn.subscribe(sweep),
    useMachines.subscribe(sweep),
    // the chat comes in front: from another one, or from a page or the settings over it
    useLayout.subscribe((s, before) => {
      const uncovered = s.shown !== before.shown || s.destination !== before.destination || s.settings !== before.settings;
      if (uncovered && s.shown !== null && s.destination === null && s.settings === null) lookAgain([s.shown]);
    }),
    () => window.removeEventListener('focus', focused),
  ];
  return () => {
    offs.forEach((off) => off());
    forgetFolders();
    forgetRepository();
  };
}

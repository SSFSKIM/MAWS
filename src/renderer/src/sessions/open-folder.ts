// "Open folder", wherever the app names a folder on one of the person's machines, this Mac included (RW9 F2,
// docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, F2). A folder opens in a chat that hasn't started:
// the one that is there already, as it was left, else a new one with Files beside it. No session is made or named for it,
// and nothing is registered on its machine.
//
// A folder that is open is told by its machine and path; one chosen in the folder browser, whose path may be written
// another way, by what its machine calls it (`goToOpenFolder`'s `id`). A session in the folder is no place of it: both may
// be open at once.
import { useSyncExternalStore } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { disabledWords } from '@shared/ipc/remote-unavailable';
import type { Location, SetupIntent } from '@shared/sessions/intent';
import { silentWords } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { awayReasonNow, linkWordsNow, phaseOf, useLinkPhase } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { elsewhereFor, folderStandingOf } from '../ipc/place';
import { createSession, workOf } from '../keymap/actions-runtime';
import { GONE_WORDS } from '../lane-b/access';
import { panelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { openDialog } from './dialogs';
import { BEFORE_CHAT } from './folder-words';
import { placedAt } from './place-name';
import { readFolderPlaces } from './remote-setup';
import { isEmptyChat } from './setup-actions';
import { useRemoteSpawn } from './spawn-target';
import { useSetup } from './store';
import { toast } from '../stores/notices';
import { documentOf } from '../tools/code/files/documents';
import { fileKey, fileOfTab, heldFiles } from '../tools/code/files/tabs';
import { useViewer } from '../tools/code/viewer/viewer-store';

/** A folder as a surface names it. */
export interface FolderAt {
  machine: MachineRef;
  path: string;
  /** What it is called where it is a project's own folder, and the registry's project it is a location of. */
  label?: string;
  registry?: string;
  /** This Mac's alone: the project it is filed under, and where a chat in it starts when that isn't the folder as such (a worktree). */
  projectId?: ProjectId | null;
  location?: Location;
}

const FILES = 'files';
const clean = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path);

const pathHere = ({ location }: Pick<SetupIntent, 'location'>): string | null =>
  location == null ? null : location.kind === 'newWorktree' ? null : location.path;

/** The chat not started yet that the folder is open in: the shown one first, then the one touched last. */
export function openIn({ machine, path, id }: { machine: MachineRef; path: string; id?: string }, except: AppSessionId | null = null): AppSessionId | null {
  const { intents } = useSetup.getState();
  const { records } = useSessions.getState();
  const { shown } = useLayout.getState();
  const found: { chat: AppSessionId; at: number }[] = [];
  for (const [chat, intent] of intents) {
    if (chat === except || intent.kind !== 'create' || intent.lineage !== undefined || intent.launchedBy !== undefined || records.has(chat)) continue;
    const target = elsewhereFor(chat);
    const here = target === null ? machine === ipc.localMachine && pathHere(intent) : null;
    // where both say which folder it is that decides: another one may stand at that path now
    const plain = target !== null && target.machine === machine && (target.key === null || intent.location?.kind !== 'newWorktree'); // not a worktree that isn't made yet
    const there = plain && (id !== undefined && target.folder !== undefined ? target.folder.id === id : placedAt(target) === clean(path));
    if (here === clean(path) || there) found.push({ chat, at: chat === shown ? Infinity : Date.parse(intent.updatedAt) });
  }
  return found.sort((a, b) => b.at - a.at)[0]?.chat ?? null;
}

/** Goes to a folder's chat as it was left; one with nothing beside it shows its files. */
export function goToFolder(chat: AppSessionId): void {
  useLayout.getState().openSession(chat);
  if (workOf(chat).length === 0) showFiles(chat);
}
export const showFiles = (chat: AppSessionId): void => void panelHost.addTool(FILES, { appSessionId: chat });

/** Whether the chat holds nothing of the person's: nothing typed, and at most the tree of Files beside it. */
export const holdsNothing = (chat: AppSessionId): boolean =>
  isEmptyChat(chat) && workOf(chat).every((tab) => tab.kind === 'tool' && tab.toolId === FILES && fileOfTab(useLayout.getState().panelParams[tab.id]) === null);

/** Opens the folder: goes to the chat it is open in, else to a new one in it. */
export async function openFolder(folder: FolderAt): Promise<AppSessionId | null> {
  const open = openIn(folder);
  if (open !== null) {
    goToFolder(open);
    return open;
  }
  const { machine, label, registry } = folder;
  const path = clean(folder.path);
  if (machine === ipc.localMachine) {
    const chat = await createSession(folder.projectId ?? null, { location: folder.location ?? { kind: 'directory', path } });
    if (chat !== null) showFiles(chat);
    return chat;
  }
  const refused = whyNotOpen(machine);
  if (refused !== null) {
    toast({ level: 'warning', text: refused, actions: [], dismissible: true });
    return null;
  }
  const chat = await createSession(null, registry === undefined ? {} : { registry });
  if (chat === null) return null;
  const name = machineName(useMachines.getState().machines, machine, ipc.localMachine);
  useRemoteSpawn.getState().choose(chat, { machine, name, checkout: path, key: null, ...(label !== undefined && { label }), ...(registry !== undefined && { registry }) });
  showFiles(chat);
  return chat;
}

/** Why a folder on the machine can't be opened now, in words; null where it can. One that is open already can be gone to all the same. */
export function whyNotOpen(machine: MachineRef, phase = phaseOf(useMachines.getState().machines.get(machine), Date.now())): string | null {
  if (machine === ipc.localMachine) return null;
  const { machines, left } = useMachines.getState();
  const entry = machines.get(machine);
  if (entry === undefined) return GONE_WORDS.left(left.get(machine) ?? 'That machine');
  const name = machineName(machines, machine, ipc.localMachine);
  if (phase === 'removed') return GONE_WORDS.device(name);
  if (phase === 'connecting' || phase === 'reconnecting') return linkWordsNow(machine, name);
  const words = disabledWords('folder.open', { machine: name, phase, capabilities: entry.capabilities ?? null, owner: entry.owner ?? null, away: awayReasonNow(machine, name) }, BEFORE_CHAT.openAct);
  if (words !== null) return words;
  return entry.owner === false ? BEFORE_CHAT.ownersOnly(name) : null;
}

const SOURCES = [useMachines, useSetup, useRemoteSpawn, useLayout, useSessions] as const;
const onChange = (listener: () => void): (() => void) => {
  const offs = SOURCES.map((store) => store.subscribe(listener));
  return () => offs.forEach((off) => off());
};
/** Why the folder can't be opened now, followed in a render; null where pressing opens it, or goes to where it is open. */
export function useWhyNotOpen(folder: { machine: MachineRef; path: string }): string | null {
  const phase = useLinkPhase(folder.machine);
  return useSyncExternalStore(onChange, () => (openIn(folder) !== null ? null : whyNotOpen(folder.machine, phase)));
}

/** Asks for another folder on the machine the chat is set to: the folder browser, as the chat's place menu opens it. */
export async function chooseAnother(chat: AppSessionId): Promise<void> {
  const target = elsewhereFor(chat);
  if (target === null) return;
  const { machine, name } = target;
  const { first, home, newProject } = await readFolderPlaces(machine, name);
  if (elsewhereFor(chat)?.machine !== machine) return;
  if (first === null) return void toast({ level: 'warning', text: newProject ?? silentWords(name), actions: [], dismissible: true });
  openDialog({ kind: 'remoteSetup', request: { kind: 'folder', opens: true, tab: chat, machine, name, key: null, home, first, suggestions: [] } });
}

/**
 * The person says where a folder that is gone went: the files open beside the chat are the ones there of the same place in
 * it. One with unsaved text stays with the folder it was begun in, and so does a tab another chat has of the file too.
 * True: one went along, so what the person had open is still what they see.
 */
export function moveFiles(chat: AppSessionId, to: string): boolean {
  const said = folderStandingOf(chat);
  const target = elsewhereFor(chat);
  const from = target === null ? null : placedAt(target);
  if (target === null || said?.at !== 'refused' || said.reason !== 'gone' || from === null || from === to) return false;
  const { machine } = target;
  let went = false;
  const moved = (at: MachineRef | null | undefined, file: string): string | null => {
    if (at !== machine || !file.startsWith(`${from}/`)) return null;
    const entry = useViewer.getState().entries.get(documentOf(chat, fileKey(machine, file)));
    return entry?.dirty || entry?.saving || entry?.theirs != null ? null : `${to}${file.slice(from.length)}`;
  };
  for (const tab of workOf(chat)) {
    const layout = useLayout.getState();
    if (tab.kind === 'file') {
      const path = tab.appSessionId === chat ? moved(tab.machine, tab.path) : null;
      if (path !== null && !heldFiles(layout).some((held) => held.tabId === tab.id && held.space !== chat)) {
        layout.retargetTab(tab.id, { kind: 'file', path, line: tab.line, appSessionId: chat, machine });
        went = true;
      }
    } else if (tab.kind === 'tool' && tab.toolId === FILES) {
      const held = fileOfTab(layout.panelParams[tab.id]);
      const file = held === null ? null : moved(held.machine, held.file);
      if (file !== null) {
        layout.setPanelParams(tab.id, { ...held, file });
        went = true;
      }
    }
  }
  return went;
}

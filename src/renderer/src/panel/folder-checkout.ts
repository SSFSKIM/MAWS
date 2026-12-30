// The folder a chat is set to before it starts, as a tool that works in it needs it (RW9 F1, F4; ../ipc/place.ts): whose
// machine it is on, why there is none to work in, and, for the Git tools, its checkout. One on this Mac is its path
// (./unstarted-folder.ts); one on another machine is what that machine opened.
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_GIT_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { FolderReason } from '@shared/machine/folder-binding';
import { addressOf } from '@shared/machine/address';
import { useMachineMark, useSilentWords, type MachineMark } from '../app/machine-mark';
import { folderCheckout, useRepositoryRefusal } from '../ipc/git-at';
import { usePlace, type NoFolder } from '../ipc/place';
import { openChosenFolder } from '../sessions/chosen-folder';
import { BEFORE_CHAT, folderNotice } from '../sessions/folder-words';
import { chooseAnother } from '../sessions/open-folder';
import { usePlaceState } from '../sessions/place-state';
import { entryOf, useGit } from '../stores/git';
import { useMachines } from '../stores/machines';
import type { StandingState } from '../ui/standing';
import { awayFrom, SESSION_STANDING } from './session-standing';
import { useUnstartedFolder } from './unstarted-folder';

/** The mark of the machine a chat's tools work on, which its id doesn't name before it starts. */
export function usePlaceMark(appSessionId: AppSessionId | null): MachineMark {
  return useMachineMark(addressOf(usePlace(appSessionId).machine, 'none'));
}

/**
 * Why the folder gives a tool nothing now, with what to do about it, by the one answer the chat's own line has
 * (../sessions/place-state.ts); null: it does, or the chat works in a session. `drawn`: the tool shows what it read of
 * this folder, which stays while the machine is away.
 */
export function useFolderWhy(appSessionId: AppSessionId, subject: string, drawn: boolean): StandingState | null {
  const place = usePlace(appSessionId);
  const mark = usePlaceMark(appSessionId);
  const state = usePlaceState(appSessionId);
  const silent = useSilentWords(place.machine, state?.name ?? '');
  if (state === null || state.is === 'here') return null;
  const { name } = state;
  if (state.is === 'left') return { kind: 'nothing', title: state.words };
  if (state.is === 'no') return noticed(appSessionId, state.what, name, silent);
  if (place.at === 'folder' && drawn) return null;
  // nothing is claimed of the folder until its machine answers
  if (state.is === 'away') return awayFrom({ name, phase: 'offline', words: state.words, since: state.since }, SESSION_STANDING.returns(subject));
  if (mark.phase !== 'up') return { kind: 'reading', what: BEFORE_CHAT.connecting(name, mark.phase), retry: null };
  return place.at === 'folder' ? null : noticed(appSessionId, 'opening', name);
}

function noticed(appSessionId: AppSessionId, what: FolderReason | NoFolder, machine: string, silent?: string): StandingState {
  const { title, detail, again, choose } = folderNotice(what, machine, silent);
  const how = { ...(again?.open === true && { open: true as const }), ...(again?.take === true && { take: true as const }) };
  const run = () => void openChosenFolder(appSessionId, how);
  if (what === 'opening') return { kind: 'reading', what: title, retry: run };
  const act = again !== undefined ? { label: again.label, run } : choose !== undefined ? { label: choose.label, run: () => void chooseAnother(appSessionId) } : null;
  return { kind: 'nothing', title, ...(detail !== undefined && { detail }), ...(act !== null && { act }) };
}

/** The checkout of an unstarted chat's folder for a Git tool: what the Git stores call it, or why there is none. null: the chat works in a session, or is set to no folder yet. */
export type FolderCheckout = { directory: string; path: string; why: null } | { directory: null; path: null; why: StandingState };
export function useFolderCheckout(appSessionId: AppSessionId | null, subject: string): FolderCheckout | null {
  const place = usePlace(appSessionId);
  const drawn = useGit((s) => place.at === 'folder' && entryOf(s, place.machine, folderCheckout(place.folder))?.status != null);
  const why = useFolderWhy(appSessionId ?? NO_CHAT, subject, drawn);
  const refused = useRepositoryRefusal(appSessionId, place.at === 'folder' ? place.folder : null);
  const reads = useMachines((s) => s.machines.get(place.machine)?.capabilities?.includes(FOLDER_GIT_CAPABILITY));
  const here = useUnstartedFolder(appSessionId);
  if (appSessionId === null) return null;
  if (place.at === 'session') return here === null ? null : { directory: here, path: here, why: null };
  if (why !== null) return { directory: null, path: null, why };
  if (place.at !== 'folder') return null; // unreachable: no folder always has a why
  if (reads === false) return { directory: null, path: null, why: { kind: 'not-offered', title: SESSION_STANDING.tooOld(subject, place.name), why: BEFORE_CHAT.updateFor(subject, place.name) } };
  if (refused !== null) return { directory: null, path: null, why: noticed(appSessionId, refused, place.name) };
  return { directory: folderCheckout(place.folder), path: place.folder.path, why: null };
}
const NO_CHAT = '' as AppSessionId;

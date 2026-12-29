// The folder a chat is set to before it starts, as a tool that works in it needs it (RW9 F1, F4; ../ipc/place.ts): whose
// machine it is on, why there is none to work in, and, for the Git tools, its checkout. One on this Mac is its path
// (./unstarted-folder.ts); one on another machine is what that machine opened.
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_GIT_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { FolderReason } from '@shared/machine/folder-binding';
import { addressOf } from '@shared/machine/address';
import { useMachineMark, type MachineMark } from '../app/machine-mark';
import { folderCheckout, useRepositoryRefusal } from '../ipc/git-at';
import { useFolderStanding, usePlace, type NoFolder } from '../ipc/place';
import { openChosenFolder } from '../sessions/chosen-folder';
import { BEFORE_CHAT, folderNotice } from '../sessions/folder-words';
import { useMachines } from '../stores/machines';
import type { StandingState } from '../ui/standing';
import { SESSION_STANDING } from './session-standing';
import { useUnstartedFolder } from './unstarted-folder';

/** The mark of the machine a chat's tools work on, which its id doesn't name before it starts. */
export function usePlaceMark(appSessionId: AppSessionId | null): MachineMark {
  return useMachineMark(addressOf(usePlace(appSessionId).machine, 'none'));
}

/** Why the folder gives a tool nothing now, with what to do about it; null: it does, or the chat works in a session. */
export function useFolderWhy(appSessionId: AppSessionId, subject: string): StandingState | null {
  const place = usePlace(appSessionId);
  const said = useFolderStanding(appSessionId);
  const mark = usePlaceMark(appSessionId);
  if (place.at === 'session') return null;
  const what = said?.at === 'refused' ? said.reason : said !== null ? said.at : place.at === 'none' ? place.why : null;
  if (what === null) return null;
  if (mark.offline && what !== 'choose' && what !== 'home') return { kind: 'away', machine: place.name, since: mark.since, returns: SESSION_STANDING.returns(subject) };
  return noticed(appSessionId, what, place.name);
}

function noticed(appSessionId: AppSessionId, what: FolderReason | NoFolder, machine: string): StandingState {
  const { title, detail, again } = folderNotice(what, machine);
  const how = { ...(again?.open === true && { open: true as const }), ...(again?.take === true && { take: true as const }) };
  const run = () => void openChosenFolder(appSessionId, how);
  if (what === 'opening') return { kind: 'reading', what: title, retry: run };
  return { kind: 'nothing', title, ...(detail !== undefined && { detail }), ...(again !== undefined && { act: { label: again.label, run } }) };
}

/** The checkout of an unstarted chat's folder for a Git tool: what the Git stores call it, or why there is none. null: the chat works in a session, or is set to no folder yet. */
export type FolderCheckout = { directory: string; path: string; why: null } | { directory: null; path: null; why: StandingState };
export function useFolderCheckout(appSessionId: AppSessionId | null, subject: string): FolderCheckout | null {
  const place = usePlace(appSessionId);
  const why = useFolderWhy(appSessionId ?? NO_CHAT, subject);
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

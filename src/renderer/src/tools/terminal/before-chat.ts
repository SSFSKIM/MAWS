// What a Terminal tab says while its chat hasn't started and no terminal can start where the chat is set to on another
// machine (RW9 F5): why, and the press that helps, where there is one. The states are ../../ipc/place.ts's and, but for the
// two that are the terminal's own, their words too (../../sessions/folder-words.ts).
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { useMachineMark } from '../../app/machine-mark';
import { useFolderStanding, type Place } from '../../ipc/place';
import { SESSION_STANDING } from '../../panel/session-standing';
import { openChosenFolder } from '../../sessions/chosen-folder';
import { folderNotice } from '../../sessions/folder-words';
import { useMachines } from '../../stores/machines';
import { BEFORE_TERMINAL, startsTerminals } from '../../terminal/before-chat';
import type { StandingState } from '../../ui/standing';
import { TERMINAL } from './copy';

/** Null for a session, and for a chat whose folder there can take a terminal. */
export function useNoTerminal(chat: AppSessionId | null, place: Place): StandingState | null {
  const folder = useFolderStanding(chat);
  const mark = useMachineMark(addressOf(place.machine, 'none'));
  const starts = useMachines(() => startsTerminals(place.machine));
  if (chat === null || place.at === 'session') return null;
  const { name } = place;
  if (mark.offline) return { kind: 'away', machine: name, since: mark.since, returns: SESSION_STANDING.returns(TERMINAL.standing.subject) };
  if (starts === null) return { kind: 'reading', what: TERMINAL.opening };
  if (starts === false) return { kind: 'not-offered', title: BEFORE_TERMINAL.older(name), why: BEFORE_TERMINAL.olderWhy };
  const what = folder?.at === 'refused' ? folder.reason : folder !== null ? folder.at : place.at === 'none' ? place.why : null;
  if (what === null || what === 'home') return null;
  if (what === 'choose') return { kind: 'nothing', title: folderNotice(what, name).title, detail: BEFORE_TERMINAL.choose(name) };
  const { title, detail, again } = folderNotice(what, name);
  const run = () => void openChosenFolder(chat, again?.open === true ? { open: true } : {});
  if (what === 'opening') return { kind: 'reading', what: title, retry: run };
  return { kind: 'nothing', title, ...(detail !== undefined && { detail }), ...(again !== undefined && { act: { label: again.label, run } }) };
}

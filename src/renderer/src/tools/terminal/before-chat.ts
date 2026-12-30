// What a Terminal tab says while its chat hasn't started and no terminal can start where the chat is set to on another
// machine (RW9 F5): why, and the press that helps, where there is one. The state is the chat's one answer (RW9 F2,
// ../../sessions/place-state.ts), and but for the two that are the terminal's own, its words are the folder's.
import type { AppSessionId } from '@shared/graph/ids';
import type { Place } from '../../ipc/place';
import { useLinkPhase, useSilentWords } from '../../app/machine-mark';
import { awayFrom, SESSION_STANDING } from '../../panel/session-standing';
import { openChosenFolder } from '../../sessions/chosen-folder';
import { BEFORE_CHAT, folderNotice } from '../../sessions/folder-words';
import { chooseAnother } from '../../sessions/open-folder';
import { usePlaceState } from '../../sessions/place-state';
import { useMachines } from '../../stores/machines';
import { BEFORE_TERMINAL, startsTerminals } from '../../terminal/before-chat';
import type { StandingState } from '../../ui/standing';
import { TERMINAL } from './copy';

/** Null for a session, and for a chat whose folder there can take a terminal. */
export function useNoTerminal(chat: AppSessionId | null, place: Place): StandingState | null {
  const state = usePlaceState(chat ?? ('' as AppSessionId));
  const starts = useMachines(() => startsTerminals(place.machine));
  const phase = useLinkPhase(place.machine);
  const silent = useSilentWords(place.machine, state?.name ?? '');
  const up = phase === 'up';
  if (chat === null || state === null || place.at === 'session') return null;
  const { name } = state;
  if (state.is === 'left') return { kind: 'nothing', title: state.words };
  if (state.is === 'away') return awayFrom({ name, phase: 'offline', words: state.words, since: state.since }, SESSION_STANDING.returns(TERMINAL.standing.subject));
  if (starts === null) return { kind: 'reading', what: TERMINAL.opening };
  if (starts === false) return { kind: 'not-offered', title: BEFORE_TERMINAL.older(name), why: BEFORE_TERMINAL.olderWhy };
  const again = (how: { open?: true } = {}) => void openChosenFolder(chat, how);
  if (state.is === 'here') return null;
  // a start waits for the folder that is being opened; it may be another than the one the chat holds
  if (state.is === 'waiting') return { kind: 'reading', what: up ? folderNotice('opening', name).title : BEFORE_CHAT.connecting(name, phase), retry: up ? again : null };
  if (state.what === 'home' || state.what === 'out-of-reach') return null; // a shell may start in a home
  if (state.what === 'choose') return { kind: 'nothing', title: folderNotice('choose', name).title, detail: BEFORE_TERMINAL.choose(name) };
  const { title, detail, again: open, choose } = folderNotice(state.what, name, silent);
  const act = open !== undefined ? { label: open.label, run: () => again(open.open === true ? { open: true } : {}) } : choose !== undefined ? { label: choose.label, run: () => void chooseAnother(chat) } : null;
  return { kind: 'nothing', title, ...(detail !== undefined && { detail }), ...(act !== null && { act }) };
}

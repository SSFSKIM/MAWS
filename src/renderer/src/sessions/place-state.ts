// What the app says of the folder a chat works in on another machine before it starts (RW9 F2,
// docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, "Coming and going"): one answer, made of the
// machine's link, the roster and what the machine last said of the folder (../ipc/place.ts), for every surface that says
// it: the chat's middle (./PlaceLine.tsx), the tools, the row and Send.
//
// - What passes within a moment is `waiting`, and nobody draws it: a link connecting or coming back within its minute, a
//   folder being asked for. Nothing is claimed of the folder meanwhile.
// - A machine an answered roster doesn't name has left, whatever another machine is called now: a machine is its ref, and
//   the name kept with the choice is for words alone.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { lastHeard, linkPhaseNow, linkWordsNow, useLinkPhase, useLinkWords } from '../app/machine-mark';
import { elsewhereFor, folderStandingOf, opensFolders, placeOf, useFolderStanding, usePlace, type NoFolder } from '../ipc/place';
import { GONE_WORDS } from '../lane-b/access';
import { useHubAccess, type OrgStanding } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';

export type PlaceState = { machine: MachineRef; name: string; path: string | null } & (
  | { is: 'here' } // the folder is open as far as is known, or none is needed to start
  | { is: 'waiting' }
  | { is: 'away'; words: string; since: string | null } // `words`: what is known to keep the link down
  | { is: 'left'; words: string; signIn: boolean } // no machine of this Mac's any more; `signIn`: signing in brings it back
  | { is: 'no'; what: FolderReason | NoFolder; older?: true; spawnOnly?: true } // `older`: its MAWS opens no folder before a chat
);

/** A path as the person writes it, from the home it is under, of either system. */
export const fromHome = (path: string): string => path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

type Roster = Pick<ReturnType<typeof useMachines.getState>, 'roster' | 'machines'>;

/** Why the machine is none of this Mac's any more; null while it is, or while nobody has said. */
function leftOf({ roster, machines }: Roster, standing: OrgStanding | null, machine: MachineRef, name: string): { words: string; signIn: boolean } | null {
  const entry = machines.get(machine);
  if (entry?.refusal === 'removed') return { words: GONE_WORDS.device(name), signIn: false };
  if (standing === 'signed-out') return { words: PLACE_LEFT.signedOut(name), signIn: true };
  if (entry !== undefined || roster !== 'answered') return null;
  if (standing === 'removed') return { words: GONE_WORDS.removed, signIn: false };
  const namesake = [...machines.values()].some((other) => other.name === name);
  return { words: namesake ? PLACE_LEFT.namesake(name) : GONE_WORDS.left(name), signIn: false };
}
export const PLACE_LEFT = {
  signedOut: (machine: string) => `This Mac is signed out, so it can’t reach ${machine}`,
  namesake: (machine: string) => `The ${machine} this folder was on is no longer one of your machines`, // another machine goes by its name now
} as const;

/** The machine's name now, else the one it was chosen by. */
const nameNow = ({ machines }: Roster, machine: MachineRef, chosen: string): string => machines.get(machine)?.name ?? chosen;

function stateOf(tab: AppSessionId, roster: Roster, phase: ReturnType<typeof linkPhaseNow>, linkWords: string | null, standing: OrgStanding | null): PlaceState | null {
  const target = elsewhereFor(tab);
  if (target === null) return null;
  const { machine } = target;
  const name = nameNow(roster, machine, target.name);
  const base = { machine, name, path: target.checkout === null ? null : (target.folder?.path ?? target.checkout) };
  const left = leftOf(roster, standing, machine, name);
  if (left !== null) return { ...base, is: 'left', ...left };
  if (phase === 'offline') return { ...base, is: 'away', words: linkWords ?? '', since: lastHeard(roster.machines.get(machine), useSessions.getState().registry.seen[machine]) };
  if (phase !== 'up') return { ...base, is: 'waiting' };
  if (target.checkout === null) return { ...base, is: 'no', what: 'choose', ...(opensFolders(machine) === false && { older: true as const }) };
  if (target.checkout === HOME_CHECKOUT) return { ...base, is: 'no', what: 'home' };
  const said = folderStandingOf(tab);
  if (said?.at === 'refused') {
    // A path picked from the machine's projects, never opened as a folder, needs only a spawn grant.
    // The machine still checks the checkout and the grant. A binding whose owner changed has no such fallback.
    const spawnOnly = said.reason === 'owners-only' && target.folder === undefined && roster.machines.get(machine)?.rights?.includes('spawn') !== false;
    return { ...base, is: 'no', what: said.reason, ...(spawnOnly && { spawnOnly: true as const }) };
  }
  if (said?.at === 'unreached') return { ...base, is: 'no', what: 'unreached' };
  if (said?.at === 'opening') return { ...base, is: 'waiting' };
  const place = placeOf(tab);
  if (place.at !== 'none') return { ...base, is: 'here' };
  return place.why === 'opening' ? { ...base, is: 'waiting' } : { ...base, is: 'no', what: place.why };
}

/** The state of the folder the chat works in on another machine; null: the chat is on this Mac, or has started. */
export function placeStateOf(tab: AppSessionId): PlaceState | null {
  const target = elsewhereFor(tab);
  if (target === null) return null;
  const machines = useMachines.getState();
  return stateOf(tab, machines, linkPhaseNow(target.machine), linkWordsNow(target.machine, nameNow(machines, target.machine, target.name)), useHubAccess.getState().standing);
}

/** The same, followed in a render. */
export function usePlaceState(tab: AppSessionId): PlaceState | null {
  const place = usePlace(tab);
  const said = useFolderStanding(tab);
  const roster = useMachines((s) => s.roster);
  const machines = useMachines((s) => s.machines);
  const phase = useLinkPhase(place.machine);
  const words = useLinkWords(place.machine, nameNow({ roster, machines }, place.machine, place.at === 'session' ? '' : place.name));
  const standing = useHubAccess((s) => s.standing);
  // `place` and `said` stand for what `stateOf` reads of the chat's choice
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => stateOf(tab, { roster, machines }, phase, words, standing), [tab, place, said, roster, machines, phase, words, standing]);
}

// What a start would be refused for, or would land in another folder for: Send waits for the person meanwhile. A folder
// whose files aren't shown (an older machine, a home, MAWS's own) still starts a chat.
const HOLDS_SEND: ReadonlySet<string> = new Set<FolderReason | NoFolder>(['gone', 'replaced', 'unconfirmed', 'unreadable', 'enrollment', 'no-folder', 'outside-home', 'symlink-escape', 'owners-only', 'protected']);
/** Whether nothing may be sent into the place as it stands. */
export const holdsSend = (state: PlaceState | null): boolean => state !== null && (state.is === 'away' || state.is === 'left' || (state.is === 'no' && !state.spawnOnly && HOLDS_SEND.has(state.what)));

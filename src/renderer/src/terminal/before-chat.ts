// The terminals of a chat that hasn't started, in the folder it is set to on another machine (RW9 F5;
// docs/protocol/folder-binding.md, "Terminals"): where the next one starts, what still runs in them, how they end with the
// chat, and how they go to the session once the chat has started there.
//
// The machine holds them under the chat's word (its own id here, which that machine only compares). A tab remembers the
// machine and the word (`TerminalsThere`, in its layout params), not the chat's present choice: a terminal opened before
// the chat was set elsewhere stays where it runs, and an app started anew asks that machine for it.
//
// For the chat's own acts (its discard, its start), one place each: `runningIn`, `endAll`, `handOver`.
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { OLDER_TERMINALS } from '@shared/ipc/schema/pty';
import { bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { elsewhereFor, placeOf, reasonOf, sayFolder } from '../ipc/place';
import { folderNotice } from '../sessions/folder-words';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { toolRefs } from '../stores/spaces';
import type { Holder, StartIn } from './machine';
import { terminals } from './registry';

/** Where a tab's terminals run while no session has them, and the word they are held under. */
export interface TerminalsThere {
  machine: MachineRef;
  chat: string;
}

export const BEFORE_TERMINAL = {
  choose: (machine: string) => `Choose a project or a folder on ${machine} to start a terminal there.`,
  older: (machine: string) => `Can’t start a terminal on ${machine} yet`,
  olderWhy: 'It can once the chat has started, or after MAWS is updated there.',
  // its terminals outlive an update there, and so does the program that keeps them
  olderTerminals: (machine: string) => `Terminals on ${machine} are still the ones from before MAWS was updated there. A new one can start once they are closed`,
} as const;

/** The word another machine holds this chat's terminals under. */
export const wordOf = (chat: AppSessionId): string => (isAddress(chat) ? bareOf(chat) : chat);
const nameOf = (machine: MachineRef): string => machineName(useMachines.getState().machines, machine, ipc.localMachine);

/** Whether the machine starts a terminal in a folder before a chat; null while its link hasn't said. */
export function startsTerminals(machine: MachineRef): boolean | null {
  const capabilities = useMachines.getState().machines.get(machine)?.capabilities;
  return capabilities === undefined ? null : capabilities.includes(FOLDER_TERMINALS_CAPABILITY);
}

/** Whose terminals a new tab of the chat starts; null: the chat is set to another machine and has no place there yet, or that machine starts none. */
export function newHolder(chat: AppSessionId): Holder | null {
  const place = placeOf(chat);
  if (place.at === 'session' || (place.at === 'none' && place.why !== 'home') || startsTerminals(place.machine) !== true) return null;
  return holderThere(chat, { machine: place.machine, chat: wordOf(chat) });
}

/** The holder of a tab that has terminals on another machine: `owner` is the chat, or the session it became. */
export const holderThere = (owner: AppSessionId, { machine, chat }: TerminalsThere): Holder => ({ appSessionId: owner, machine, chat, ...(placeOf(owner).at !== 'session' && { start: () => startIn(owner) }) });

// The folder is asked of the chat at every start: it may have been opened again, or set elsewhere, since the last one.
async function startIn(chat: AppSessionId): Promise<StartIn> {
  const place = placeOf(chat);
  const target = elsewhereFor(chat);
  if (place.at === 'session' || target === null) return { words: 'this chat has started' };
  const { machine, name } = place;
  if (startsTerminals(machine) === false) return { words: BEFORE_TERMINAL.older(name) };
  const words = (reason: string) => (reason === OLDER_TERMINALS ? BEFORE_TERMINAL.olderTerminals(name) : folderNotice(reasonOf(reason), name).title);
  if (place.at === 'folder') {
    const refused = (reason: string) => {
      if (reason !== OLDER_TERMINALS) sayFolder(chat, target, { at: 'refused', reason: reasonOf(reason) }); // the folder's, so every tool of the chat hears it
      return words(reason);
    };
    return { machine, binding: place.folder.binding, refused };
  }
  if (place.why !== 'home') return { words: folderNotice(place.why, name).title };
  const home = await ipc.invoke('folder.open', { path: '~' }, { machine });
  if (!home.ok) return { words: home.error.message };
  return home.value.status === 'open' ? { machine, binding: home.value.binding, refused: words } : { words: words(home.value.reason) };
}

// ---- what still runs, and its end --------------------------------------------------------------------------------

/** A tab's params as the layout keeps them, for the machine it remembers. */
export function thereOf(params: unknown): TerminalsThere | null {
  const there = (params as { there?: Partial<TerminalsThere> } | null | undefined)?.there;
  return typeof there?.machine === 'string' && typeof there.chat === 'string' ? (there as TerminalsThere) : null;
}
const tabsOf = (space: AppSessionId) => toolRefs(useLayout.getState(), space).flatMap(({ id }) => {
  const there = thereOf(useLayout.getState().panelParams[id]);
  return there === null ? [] : [{ id, there }];
});

/** The machines this chat has, or may have, terminals on: its tabs say, shown in this run or not. */
export function machinesOf(chat: AppSessionId): MachineRef[] {
  const word = wordOf(chat);
  return [...new Set([...terminals.list().filter((info) => info.chat === word), ...tabsOf(chat).map(({ there }) => there).filter((there) => there.chat === word)].map(({ machine }) => machine))];
}

/** Whether the chat has a terminal on another machine, running or not. */
export const hasTerminalsThere = (chat: AppSessionId): boolean => machinesOf(chat).length > 0;

export interface StillRunning {
  /** Each terminal where anything but its shell runs; `program`: what is in front, where its machine could name it. */
  running: { program: string | null; machine: string }[];
  /** The machines that can't be asked now, by name: something may still run there. */
  unreached: string[];
}

async function before(machine: MachineRef, chat: string) {
  const result = await ipc.invoke('pty.listBefore', { chat }, { machine }).catch(() => null);
  return result?.ok === true ? result.value.ptys.filter((pty) => pty.appSessionId === null) : null; // a session's is no longer the chat's to end
}

/** What the chat's discard would end on the machines its terminals run on. */
export async function runningIn(chat: AppSessionId): Promise<StillRunning> {
  const found = await Promise.all(machinesOf(chat).map(async (machine) => ({ machine: nameOf(machine), ptys: await before(machine, wordOf(chat)) })));
  return {
    running: found.flatMap(({ machine, ptys }) => (ptys ?? []).filter((pty) => pty.alive && !pty.idle).map((pty) => ({ program: pty.process, machine }))),
    unreached: found.filter(({ ptys }) => ptys === null).map(({ machine }) => machine),
  };
}

/** Ends the chat's terminals, whatever runs in them; the machines that couldn't be asked, by name: theirs go on. `on`: read before the chat's tabs went. */
export async function endAll(chat: AppSessionId, on: readonly MachineRef[] = machinesOf(chat)): Promise<{ unreached: string[] }> {
  const unreached = await Promise.all(
    on.map(async (machine) => {
      const ptys = await before(machine, wordOf(chat));
      const ended = await Promise.all((ptys ?? []).map(({ ptyId }) => ipc.invoke('pty.kill', { ptyId }).catch(() => null)));
      return ptys !== null && ended.every((result) => result?.ok === true) ? null : nameOf(machine);
    }),
  );
  return { unreached: unreached.filter((name) => name !== null) };
}

// ---- the chat has started ------------------------------------------------------------------------------------------

const became = new Map<AppSessionId, AppSessionId>();
/** The session a chat became in this run of the app, else the id itself: a tab opened for the chat is the session's now. */
export const nowOf = (owner: AppSessionId): AppSessionId => became.get(owner) ?? owner;

/**
 * The chat runs on its machine as `session`: its terminals there are the session's, as they run. Called when the session's
 * id is known, before the chat's choice is dropped; it may be called again. False: the machine couldn't be told now. The
 * tabs keep what they need to find their terminals, and tell it when they are next asked for (`settle`).
 */
export async function handOver(chat: AppSessionId, session: AppSessionId): Promise<boolean> {
  became.set(chat, session);
  const word = wordOf(chat);
  terminals.follow(word, session);
  const machines = new Set([...terminals.list().filter((info) => info.chat === word).map(({ machine }) => machine), ...tabsOf(chat).concat(tabsOf(session)).filter(({ there }) => there.chat === word).map(({ there }) => there.machine)]);
  return !machines.has(machineOf(session)) || settle({ machine: machineOf(session), chat: word }, session);
}

/** Tells the machine that the session has the chat's terminals; from then on the tabs find them as any session's do. */
export async function settle({ machine, chat }: TerminalsThere, session: AppSessionId): Promise<boolean> {
  if (!isAddress(session) || machineOf(session) !== machine) return true; // a terminal of another machine stays the chat's word's
  const result = await ipc.invoke('pty.handOver', { chat, appSessionId: session }).catch(() => null);
  if (result?.ok !== true) return false;
  terminals.handedOver(chat, session, machine);
  const { panelParams, setPanelParams } = useLayout.getState();
  for (const { id, there } of tabsOf(session)) {
    if (there.machine !== machine || there.chat !== chat) continue;
    const { there: _there, ...kept } = panelParams[id] as { there: TerminalsThere };
    void _there;
    setPanelParams(id, kept);
  }
  return true;
}

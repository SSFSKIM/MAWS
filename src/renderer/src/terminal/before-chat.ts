// The terminals of a chat that hasn't started, in the folder it is set to on another machine (RW9 F5;
// docs/protocol/folder-binding.md, "Terminals"): where the next one starts, what still runs in them, how they end with the
// chat, and how they go to the session once the chat has started there.
//
// The machine holds them under the chat's word (its own id here, which that machine only compares). A tab remembers the
// machine and the word (`TerminalsThere`, in its layout params), not the chat's present choice: a terminal opened before
// the chat was set elsewhere stays where it runs, and an app started anew asks that machine for it.
//
// On this Mac (F8) a chat has its session's id from the start, so its terminals here are the session's by themselves once
// it starts here: they start where the chat is set to (`panel/unstarted-folder.ts`), and no word is needed for them. Their
// tabs remember this Mac all the same, since the chat may be set to another machine later, and start there: its terminals
// here run on, and are that session's.
//
// For the chat's own acts (its discard, its start), one place each: `runningIn`, `endAll`, `handOver`.
import type { AppSessionId } from '@shared/graph/ids';
import { FOLDER_TERMINALS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { OLDER_TERMINALS } from '@shared/ipc/schema/pty';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { elsewhereFor, placeOf, reasonOf, sayFolder } from '../ipc/place';
import { folderNotice } from '../sessions/folder-words';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { heldTabs } from '../stores/spaces';
import { machineName } from '../stores/org-projects';
import { becameOf, sayBecame } from '../sessions/became';
import { registerPlaceWork, type StillRunning } from '../sessions/place-work';
import type { Holder, StartIn } from './machine';
import { endThere } from './owed-ends';
import { terminals, type TerminalInfo } from './registry';

/** Where a tab's terminals run while no session has them, and the word they are held under. `session`: the one the chat became, until that machine has been told; a pinned tab, shown beside any other, keeps it. */
export interface TerminalsThere {
  machine: MachineRef;
  chat: string;
  session?: AppSessionId;
}

export const BEFORE_TERMINAL = {
  choose: (machine: string) => `Choose a project or a folder on ${machine} to start a terminal there.`,
  older: (machine: string) => `Can’t start a terminal on ${machine} yet`,
  olderWhy: 'It can once the chat has started, or after MAWS is updated there.',
  started: 'The chat has started',
  gone: 'The chat this terminal was opened in is gone',
  // its terminals outlive an update there, and so does the program that keeps them
  olderTerminals: (machine: string) => `Terminals on ${machine} are still the ones from before MAWS was updated there. A new one can start once they are closed`,
} as const;

/** The word another machine holds this chat's terminals under. */
export const wordOf = (chat: AppSessionId): string => (isAddress(chat) ? bareOf(chat) : chat);
const THIS_MAC = 'this Mac'; // within a sentence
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

/**
 * The holder of a tab that has terminals on another machine: the session its chat became, else the chat. Never `owner`, whom
 * the tab is shown beside, unless that is the chat itself: a pinned tab is shown beside any other.
 */
export function holderThere(owner: AppSessionId, { machine, chat, session = becameOf(chat) ?? undefined }: TerminalsThere): Holder {
  if (session !== undefined) return { appSessionId: session, machine, chat };
  const id = wordOf(owner) === chat ? owner : isAddress(owner) ? (addressOf(ipc.localMachine, chat) as AppSessionId) : (chat as AppSessionId);
  return { appSessionId: id, machine, chat, start: () => startIn(id) };
}

// The folder is asked of the chat at every start: it may have been opened again, or set elsewhere, since the last one.
async function startIn(chat: AppSessionId): Promise<StartIn> {
  const place = placeOf(chat);
  const target = elsewhereFor(chat);
  if (place.at === 'session' || target === null) return { words: becameOf(chat) !== null ? BEFORE_TERMINAL.started : BEFORE_TERMINAL.gone };
  const { machine, name } = place;
  if (startsTerminals(machine) === false) return { words: BEFORE_TERMINAL.older(name) };
  const words = (reason: string) => (reason === OLDER_TERMINALS ? BEFORE_TERMINAL.olderTerminals(name) : folderNotice(reasonOf(reason), name).title);
  if (place.at === 'folder') {
    const refused = (reason: string) => {
      if (reason !== OLDER_TERMINALS) sayFolder(chat, target, { at: 'refused', reason: reasonOf(reason) }); // the folder's, so every tool of the chat hears it
      return words(reason);
    };
    return { machine, cwd: place.folder.path, binding: place.folder.binding, refused };
  }
  if (place.why !== 'home') return { words: folderNotice(place.why, name).title };
  return homeOn(machine, name);
}

/** A terminal in the person's home folder there. */
export async function homeOn(machine: MachineRef, name: string): Promise<StartIn> {
  const words = (reason: string) => (reason === OLDER_TERMINALS ? BEFORE_TERMINAL.olderTerminals(name) : folderNotice(reasonOf(reason), name).title);
  const home = await ipc.invoke('folder.open', { path: '~' }, { machine });
  if (!home.ok) return { words: home.error.message };
  return home.value.status === 'open' ? { machine, cwd: home.value.path, binding: home.value.binding, refused: words } : { words: words(home.value.reason) };
}

// ---- what still runs, and its end --------------------------------------------------------------------------------

/** A tab's params as the layout keeps them, for the machine it remembers. */
export function thereOf(params: unknown): TerminalsThere | null {
  const there = (params as { there?: Partial<TerminalsThere> } | null | undefined)?.there;
  return typeof there?.machine === 'string' && typeof there.chat === 'string' ? { machine: there.machine, chat: there.chat, ...(typeof there.session === 'string' && { session: there.session }) } : null;
}

/** The tabs of every space whose terminals are under the word, a pinned one's too. */
const tabsUnder = (word: string) => Object.entries(useLayout.getState().panelParams).flatMap(([id, params]) => {
  const there = thereOf(params);
  return there?.chat === word ? [{ id, there }] : [];
});
// A pinned tab is no chat's own: it outlives the space it was opened in, and so does what runs in it.
export const outlivesItsChat = (tab: string): boolean => pinned().has(tab);
const pinned = (): Set<string> => new Set([...useLayout.getState().panelPinned, ...useLayout.getState().mainPins].map(({ id }) => id));

/** The other machines this chat has, or may have, terminals on: its tabs say, shown in this run or not. */
export function machinesOf(chat: AppSessionId): MachineRef[] {
  const word = wordOf(chat);
  const outlive = pinned();
  const shown = terminals.list().flatMap((info) => (info.chat === word ? [{ id: info.label, machine: info.machine }] : []));
  return [...new Set([...shown, ...tabsUnder(word).map(({ id, there }) => ({ id, machine: there.machine }))].filter(({ id, machine }) => machine !== ipc.localMachine && !outlive.has(id)).map(({ machine }) => machine))];
}

/** Whether the chat has a terminal on another machine, running or not. */
export const hasTerminalsThere = (chat: AppSessionId): boolean => machinesOf(chat).length > 0;

/** Its own Terminal tabs beside it. */
export const tabsThere = (chat: AppSessionId): string[] => {
  const word = wordOf(chat);
  const shown = terminals.list().flatMap((info) => (info.chat === word ? [info.label] : []));
  return [...new Set([...shown, ...tabsUnder(word).flatMap(({ id, there }) => (there.machine === ipc.localMachine ? [] : [id]))])].filter((id) => !outlivesItsChat(id));
};

/** Its terminals on this Mac, a pinned tab's too. */
const here = (chat: AppSessionId): TerminalInfo[] => terminals.list().filter((info) => info.chat === null && info.machine === ipc.localMachine && info.appSessionId === chat);
/** Those whose tab goes with the chat: not a pinned one, nor one that was unpinned beside another. */
const itsOwnHere = (chat: AppSessionId): TerminalInfo[] => {
  const elsewhere = new Set(heldTabs(useLayout.getState()).flatMap(({ space, tab }) => (space === chat ? [] : [tab.id])));
  return here(chat).filter(({ label }) => !outlivesItsChat(label) && !elsewhere.has(label));
};

/** What the chat's discard would end on this Mac. */
async function runningHere(chat: AppSessionId): Promise<StillRunning['running']> {
  const found = await Promise.all(itsOwnHere(chat).map(async ({ id }) => {
    try {
      if (await terminals.idle(id)) return [];
      const { process, busy } = await terminals.foreground(id);
      return [{ program: busy ? process : null, machine: THIS_MAC }];
    } catch {
      return [{ program: null, machine: THIS_MAC }]; // it couldn't say, so something may run
    }
  }));
  return found.flat();
}

/** What the chat's discard would end on the machines its terminals run on. */
export async function runningIn(chat: AppSessionId): Promise<StillRunning> {
  const outlive = pinned();
  const found = await Promise.all(machinesOf(chat).map(async (machine) => {
    const result = await ipc.invoke('pty.listBefore', { chat: wordOf(chat) }, { machine }).catch(() => null);
    // a session's is no longer the chat's to end
    return { machine: nameOf(machine), ptys: result?.ok === true ? result.value.ptys.filter((pty) => pty.appSessionId === null && !outlive.has(pty.label)) : null };
  }));
  return {
    running: found.flatMap(({ machine, ptys }) => (ptys ?? []).filter((pty) => pty.alive && !pty.idle).map((pty) => ({ program: pty.process, machine }))),
    unreached: found.filter(({ ptys }) => ptys === null).map(({ machine }) => machine),
  };
}

/** What Discard asks about, and what keeps an empty chat from going by itself. */
export const tellPlaceWork = (): (() => void) =>
  registerPlaceWork({
    holds: (chat) => hasTerminalsThere(chat) || itsOwnHere(chat).length > 0,
    tabs: (chat) => [...new Set([...tabsThere(chat), ...itsOwnHere(chat).map(({ label }) => label)])],
    async running(chat) {
      const [local, there] = await Promise.all([runningHere(chat), runningIn(chat)]);
      return { running: [...local, ...there.running], unreached: there.unreached };
    },
  });

/**
 * Ends the chat's terminals, whatever runs in them. `unreached`: the machines that couldn't be told, by name; theirs end when
 * those are back. `on`: read before the chat's tabs went.
 */
export async function endAll(chat: AppSessionId, on: readonly MachineRef[] = machinesOf(chat)): Promise<{ unreached: string[] }> {
  const word = wordOf(chat);
  const outlive = pinned();
  // a tab not shown since the page was loaded has nothing of its own that would end its shell here (F8)
  for (const { id } of itsOwnHere(chat)) terminals.close(id).catch((error: unknown) => console.error(`[terminal] could not end ${id} with its chat`, error));
  const keep = tabsUnder(word).map(({ id }) => id).filter((id) => outlive.has(id));
  const told = await Promise.all(on.map(async (machine) => ({ machine, done: await endThere({ machine, chat: word, keep }) })));
  return { unreached: told.filter(({ done }) => !done).map(({ machine }) => nameOf(machine)) };
}

// ---- the chat has started ------------------------------------------------------------------------------------------

/**
 * The chat runs on its machine as `session`: its terminals there are the session's, as they run. Called when the session's
 * id is known, before the chat's choice is dropped; it may be called again. False: the machine couldn't be told now. The
 * tabs keep what they need to find their terminals, and tell it when they are next asked for (`settle`).
 */
export async function handOver(chat: AppSessionId, session: AppSessionId): Promise<boolean> {
  sayBecame(chat, session);
  const word = wordOf(chat);
  for (const { id } of here(chat)) terminals.give(id, session);
  terminals.follow(word, session);
  const tabs = tabsUnder(word);
  const { panelParams, setPanelParams } = useLayout.getState();
  for (const { id, there } of tabs) setPanelParams(id, { ...(panelParams[id] as object), there: { ...there, session } });
  const machines = new Set([...terminals.list().filter((info) => info.chat === word).map(({ machine }) => machine), ...tabs.map(({ there }) => there.machine)]);
  return !machines.has(machineOf(session)) || settle({ machine: machineOf(session), chat: word }, session);
}

/** Tells the machine that the session has the chat's terminals; from then on the tabs find them as any session's do. */
export async function settle({ machine, chat }: TerminalsThere, session: AppSessionId): Promise<boolean> {
  if (!isAddress(session) || machineOf(session) !== machine) return true; // a terminal of another machine stays the chat's word's
  const result = await ipc.invoke('pty.handOver', { chat, appSessionId: session }).catch(() => null);
  if (result?.ok !== true) return false;
  terminals.handedOver(chat, session, machine);
  const { panelParams, setPanelParams } = useLayout.getState();
  const outlive = pinned();
  for (const { id, there } of tabsUnder(chat)) {
    if (there.machine !== machine || outlive.has(id)) continue;
    const { there: _there, ...kept } = panelParams[id] as { there: TerminalsThere };
    void _there;
    setPanelParams(id, kept);
  }
  return true;
}

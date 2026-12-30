// The folders of a machine that are projects, and what runs there, as the window's stores have them: nothing is asked of the
// machine for either.
import { useMemo } from 'react';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { readable, useWhileShown } from '../app/shown';
import { fromHome } from '../sessions/place-state';
import { isCheckout, selectOrgIndex, type OrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import type { Listing } from '../triage/places';
import { usePlaces } from '../triage/use-places';
import type { TerminalInfo } from '../terminal/registry';

const sessionsStore = readable(useSessions);

export interface FolderRow { project: ProjectRecord; path: string; shown: string; registry: string | undefined; lastAt: number }

const onIt = (id: string, machine: MachineRef): boolean => isAddress(id) && machineOf(id) === machine;

export function foldersOn(machine: MachineRef, projects: Iterable<ProjectRecord>, index: OrgIndex, listings: Iterable<Listing>): FolderRow[] {
  const lastAt = new Map<string, number>();
  for (const { id, home, activeAt } of listings) if (onIt(id, machine)) lastAt.set(home, Math.max(lastAt.get(home) ?? 0, activeAt));
  return [...projects]
    .filter((project) => onIt(project.id, machine) && isCheckout(project) && project.hidden !== true && project.state === undefined)
    .map((project) => {
      const key = index.keyOf(project);
      return { project, path: project.directory, shown: fromHome(project.directory), registry: index.orgs.get(key)?.registry?.id, lastAt: lastAt.get(key) ?? 0 };
    })
    .sort((a, b) => b.lastAt - a.lastAt || a.project.name.localeCompare(b.project.name));
}

/**
 * Whether this person may know what the machine has, as far as anyone said: of what it keeps from them nothing is drawn,
 * whatever its lists answered before or its handshake carries. The machine's own word goes before all that is known here;
 * null: nobody said.
 */
export function mayKnowOf({ owner, rights, refusal, said }: MachineState): boolean | null {
  const { facts, may, live } = said?.heard ?? {};
  if (refusal === 'removed' || rights?.length === 0) return false;
  if (facts !== undefined) return true;
  if (live === true) return false; // it speaks, and tells this person nothing of itself
  if (rights !== undefined) return true;
  return may !== undefined ? false : owner === true || null; // the last it said, or its channel did
}

export function useFoldersOn(machine: MachineRef): FolderRow[] {
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const index = useWhileShown(sessionsStore, (s) => selectOrgIndex(s, ipc.localMachine));
  const places = usePlaces(false);
  return useMemo(() => foldersOn(machine, projects.values(), index, places.values()), [machine, projects, index, places]);
}

export interface RunningThere { sessions: Listing[]; terminals: TerminalInfo[] }
const WAITS = (listing: Listing): boolean => listing.placed.place === 'attention' && (listing.placed.why === 'blocked' || listing.placed.why === 'error');
/** What this person has running there or waiting for them, what waits first. */
export function runningOn(machine: MachineRef, listings: Iterable<Listing>): Listing[] {
  return [...listings].filter((listing) => listing.mine && onIt(listing.id, machine) && (listing.running || WAITS(listing))).sort((a, b) => Number(WAITS(b)) - Number(WAITS(a)) || b.activeAt - a.activeAt);
}
export function useRunningOn(machine: MachineRef): RunningThere {
  const places = usePlaces(false);
  const all = useTerminals((s) => s.terminals);
  const sessions = useMemo(() => runningOn(machine, places.values()), [machine, places]);
  const terminals = useMemo(() => all.filter((info) => info.machine === machine && info.status === 'running'), [machine, all]);
  return { sessions, terminals };
}
export const waits = WAITS;

/** The words the machine holds terminals under for chats of this person's that aren't started yet, which no list of it says. */
export const chatsHeldOn = (machine: MachineRef, terminals: readonly TerminalInfo[]): string[] =>
  [...new Set(terminals.flatMap((info) => (info.machine === machine && info.status === 'running' && info.chat !== null ? [info.chat] : [])))].slice(0, 64);

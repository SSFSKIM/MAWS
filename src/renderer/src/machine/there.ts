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
 * Whether this person holds any right of the machine's own, as far as was ever said here: of the others' folders nothing is
 * drawn, whatever its list answers.
 */
export const mayKnowOf = ({ owner, rights, said }: MachineState): boolean => owner === true || (rights?.length ?? 0) > 0 || said?.heard?.facts !== undefined;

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

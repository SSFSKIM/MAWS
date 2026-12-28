// A group's name and folder as the Projects page writes them.
import { useMemo } from 'react';
import { machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';
import { machineOfRow, primaryCheckout, type OrgIndex, type RowKey } from '../stores/org-projects';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { Filing, GroupKey } from '../triage/places';
import { useFiling } from '../triage/use-places';
import { isProject } from './grid';

/** A path from its home, `~/code/orchard`; another machine's home is told by its shape, since nothing says it. */
export function shortPath(path: string, home: string | undefined): string {
  if (home !== undefined && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

/** The folder a project goes by: this Mac's, else the first machine's that has it. */
export const folderOf = (index: OrgIndex, key: GroupKey): ProjectRecord | null => (isProject(key) ? primaryCheckout(index, key, ipc.localMachine) : null);

/** What a group's card or block is to the context menu (`data-menu`): its folder's project, its machine, or a project known by its sessions alone. */
export function menuOf(filing: Filing, key: GroupKey): string | undefined {
  const folder = folderOf(filing.index, key);
  const machine = machineOfRow(key);
  const registry = filing.index.orgs.get(key as RowKey)?.registry;
  return folder !== null ? `project:${folder.id}` : machine !== null ? `machine:${machine}` : registry !== undefined ? `registry:${registry.id}` : undefined;
}

export function useShortPath(): (project: Pick<ProjectRecord, 'id' | 'directory'>) => string {
  const machines = useMachines((s) => s.machines);
  return useMemo(() => (project) => shortPath(project.directory, machines.get(machineOf(project.id))?.home), [machines]);
}

/** Each group's folder, with its path as written; null for one that is no project's. */
export function useFolders(): (key: GroupKey) => { project: ProjectRecord; path: string } | null {
  const { index } = useFiling();
  const path = useShortPath();
  return useMemo(
    () => (key) => {
      const project = folderOf(index, key);
      return project === null ? null : { project, path: path(project) };
    },
    [index, path],
  );
}

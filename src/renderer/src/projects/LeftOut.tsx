// The end of the grid: the scratch projects it leaves out, with why, and the projects the person took out of MAWS. Each
// is folded until asked for, and each folder in it can be added.
import { useState, type ReactNode } from 'react';
import type { ProjectRecord } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { MachineChip } from '../app/MachineChip';
import { ipc } from '../ipc/client';
import { QUIET, SECONDARY } from '../sessions/ui';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { PROJECTS } from './copy';
import { useShortPath } from './names';

export interface LeftFolder { project: ProjectRecord; why: string | null; gone: boolean }

export function LeftOut({ line, label, folders, open: forced }: { line: string; label: string; folders: readonly LeftFolder[]; open: boolean }) {
  const [opened, setOpened] = useState(false);
  const open = opened || forced;
  return (
    <section aria-label={label} className="border-t border-border py-3">
      <div className="flex min-h-7 items-center gap-2.5 text-fg-muted">
        <span className="min-w-0">{line}</span>
        {!forced && (
          <button type="button" aria-expanded={open} aria-label={`${open ? PROJECTS.hide : PROJECTS.show}: ${label}`} onClick={() => setOpened(!open)} className={`${QUIET} shrink-0`}>
            {open ? PROJECTS.hide : PROJECTS.show}
          </button>
        )}
      </div>
      {open && <ul aria-label={label} className="m-0 mt-2 list-none divide-y divide-border p-0">{folders.map((folder) => <Folder key={folder.project.id} {...folder} />)}</ul>}
    </section>
  );
}

function Folder({ project, why, gone }: LeftFolder): ReactNode {
  const path = useShortPath()(project);
  const [adding, setAdding] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const add = async () => {
    setAdding(true);
    setRefused(null);
    // what lists it is the project-list event, never this answer
    const result = await ipc.invoke('session.projects.add', { directory: project.directory }, { machine: machineOf(project.id) });
    if (!result.ok) setRefused(result.error.message);
    setAdding(false);
  };
  return (
    <li aria-label={`${project.name}, ${path}`} className="flex min-h-11 min-w-0 items-center gap-4 py-1.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-[5px]">
          <span className="truncate text-fg">{project.name}</span>
          <MachineChip address={project.id} />
        </span>
        <span className="truncate text-ui-sm text-fg-faint" title={project.directory}>{path}</span>
        {refused !== null && <span role="alert" className="text-ui-sm text-danger">{refused}</span>}
      </span>
      {why !== null && <span className="shrink-0 text-ui-sm text-fg-muted @max-xl/projects:hidden">{why}</span>}
      <UnavailableButton reason={gone ? PROJECTS.folderGone : null}>
        <button type="button" aria-label={`${PROJECTS.add}: ${project.name}, ${path}`} disabled={!gone && adding} onClick={() => void add()} className={`${SECONDARY} ${UNAVAILABLE_LOOK} shrink-0`}>
          {PROJECTS.add}
        </button>
      </UnavailableButton>
    </li>
  );
}

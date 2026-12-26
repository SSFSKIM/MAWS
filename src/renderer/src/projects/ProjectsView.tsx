// The Projects page: the grid of projects, or one project's list of its sessions, as the destination says
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md). Its name and its way back are the title bar's.
import { useEffect, useState } from 'react';
import { ipc } from '../ipc/client';
import { successorOf, type RowKey } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import type { GroupKey } from '../triage/places';
import { useFiling } from '../triage/use-places';
import { isProject } from './grid';
import { usePagePlace } from '../pages/place';
import { GRID, listOf } from './open';
import { ProjectGrid } from './ProjectGrid';
import { ProjectList } from './ProjectList';

export function ProjectsView({ project }: { project?: string }) {
  const filing = useFiling();
  const { go } = usePagePlace();
  const loaded = useSessions((s) => s.loaded);
  const [from, setFrom] = useState<GroupKey | null>(null); // the project whose list was open last
  const key = (project ?? null) as GroupKey | null;
  if (key !== null && from !== key) setFrom(key);

  // A project that is no row's any more: the one it became, else the grid (it was removed)
  const lost = key !== null && loaded && isProject(key) && !filing.all.has(key as RowKey);
  const heir = lost ? successorOf(filing.index, key as RowKey, ipc.localMachine) : null;
  const next = heir !== null && heir !== key && filing.all.has(heir) ? heir : null;
  useEffect(() => {
    if (!lost) return;
    go(next !== null ? listOf(next) : GRID);
  }, [lost, next, go]);

  return (
    <div className="@container/projects flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg">
      {key === null || lost ? <ProjectGrid from={from} /> : <ProjectList key={key} project={key} />}
    </div>
  );
}

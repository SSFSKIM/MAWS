// The Projects page: the grid of projects (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md). A project's
// sessions are its block on the Fleet page, so what still names one here, a page or a tab stored before that was so, goes
// there (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Stored layouts"). Its name and its way back are the
// title bar's.
import { useEffect } from 'react';
import { openBlock } from '../fleet-page/open';
import { usePagePlace } from '../pages/place';
import type { GroupKey } from '../triage/places';
import { GRID } from './open';
import { ProjectGrid } from './ProjectGrid';

export function ProjectsView({ project }: { project?: string }) {
  const { tab, go } = usePagePlace();
  useEffect(() => {
    if (project === undefined) return;
    if (tab !== null) go(GRID);
    openBlock(project as GroupKey);
  }, [project, tab, go]);
  return (
    <div className="@container/projects flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg">
      <ProjectGrid />
    </div>
  );
}

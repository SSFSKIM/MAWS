// The title bar over a project's list, or the head of its tab: the way back to the grid, the project's name, which names the page, and its folder.
import type { GroupKey } from '../triage/places';
import { useGroupNames } from '../triage/use-places';
import { NamedGlyph } from '../ui/glyph';
import { ChevronLeftIcon } from '../ui/icons';
import { LIST } from './copy';
import { useFolders } from './names';
import { leavePage } from './open';

export function ProjectTitle({ project, headingId, onBack = leavePage }: { project: GroupKey; headingId?: string; onBack?(): void }) {
  const name = useGroupNames()(project);
  const folder = useFolders()(project);
  return (
    <div data-page-title className="flex min-w-0 shrink items-center gap-1 pr-2">
      <NamedGlyph label={LIST.back} shortcut="Esc" onClick={onBack}><ChevronLeftIcon /></NamedGlyph>
      <h1 id={headingId} className="m-0 max-w-[24rem] shrink-0 truncate text-ui font-semibold text-fg">{name}</h1>
      {folder !== null && <span className="ml-1.5 min-w-0 truncate text-ui-sm text-fg-faint" title={folder.project.directory}>{folder.path}</span>}
    </div>
  );
}

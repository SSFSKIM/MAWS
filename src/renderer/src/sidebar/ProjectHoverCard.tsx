// A project row's hover card (§5.1 as amended 2026-10-01, W11, I6; the owner: "adopt Codex's hover-project: … cwd,
// project name, and more"), in the sidebar's shared card shell (`SidebarHoverCard`). Codex's card names the project, its
// counts and its paths (readable/chatgpt-26.928.40906/renderer/app/app-initial-27bc4044d9e8.js:525811-526198, the
// summary line at :527226-527250, the path rows home-abbreviated at :525682-525721); MAWS's says the name, the full
// path home-abbreviated, how many sessions it holds with how many wait and work, when it last moved, and its worktrees
// with their branches, read from git when the card opens (`git.worktree.list`), never while it is closed. The project
// registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §J.3): a registry project's card lists its
// locations in place of the one path, each with its machine, state and actions (`ProjectLocations.tsx`). The word cut
// (W78, W79, N174): the counts line leaves out a part at zero and is not drawn when every part is; the activity line is
// the age alone ("Active now" under a minute), not drawn before any activity; the worktrees' read is a quiet spinner.
import { useContext, useEffect, useState, type ReactNode } from 'react';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { WorktreeInfo } from '@shared/sessions/worktree';
import { formatAgo } from '@shared/app/date-format';
import { useNow } from '../app/use-now';
import { formatCwd } from '../composer/frame/LocationChip';
import { ipc } from '../ipc/client';
import { branchLabel } from '../sessions/branch-label';
import type { ProjectEntry } from './derive';
import type { Rollup } from './ProjectRow';
import { OpenedByKeyboard, SidebarHoverCard } from './HoverCard';
import { Tip } from '../ui/tip';
import { QuietSpinner } from '../ui/spinner';
import { ProjectLocations } from './ProjectLocations'; // the project registry
import { useLocationView } from './location-view'; // the project registry
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';

export interface ProjectHoverCardProps {
  entry: ProjectEntry & { project: ProjectRecord };
  rollup: Rollup;
  open: boolean;
  onOpenChange(open: boolean): void;
  keyboard: boolean; // the row's treeitem holds the keyboard's focus
  children: ReactNode;
}

export function ProjectHoverCard({ entry, rollup, open, onOpenChange, keyboard, children }: ProjectHoverCardProps) {
  return (
    <SidebarHoverCard label={entry.name} content={<Body entry={entry} rollup={rollup} />} open={open} onOpenChange={onOpenChange} keyboardElsewhere={keyboard}>
      {children}
    </SidebarHoverCard>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

function Body({ entry, rollup }: { entry: ProjectEntry & { project: ProjectRecord }; rollup: Rollup }) {
  const { project, sessions, listed, lastActivity, registry } = entry;
  const now = useNow();
  const view = useLocationView();
  const elapsed = lastActivity === null ? null : Math.max(0, now - lastActivity);
  const total = sessions.length + listed.length; // P5 O8 M2: listed rows too
  const counts = [total > 0 ? plural(total, 'session', 'sessions') : null, rollup.waiting > 0 ? `${rollup.waiting} waiting` : null, rollup.working > 0 ? `${rollup.working} working` : null].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-2 text-ui-sm text-fg">
      <h3 className="m-0 truncate text-ui leading-[18px] font-semibold">{entry.name}</h3>
      {registry === null && (
        <p data-testid="project-path" title={project.directory} className="m-0 font-mono break-all text-fg-muted">
          {formatCwd(project.directory)}
        </p>
      )}
      {counts !== '' && (
        <p data-testid="project-counts" className="m-0 text-fg-muted tabular-nums">
          {counts}
        </p>
      )}
      {elapsed !== null && (
        <p data-testid="project-activity" className="m-0 text-fg-muted tabular-nums">
          {elapsed < 60_000 ? 'Active now' : formatAgo(elapsed, { narrow: true })}
        </p>
      )}
      {registry !== null && <ProjectLocations project={registry} view={view} />}
      <Worktrees machine={machineOf(project.id)} directory={project.directory} />
    </div>
  );
}

type Read = { state: 'reading' } | { state: 'read'; worktrees: WorktreeInfo[] } | { state: 'none' };

// The checkouts of the project's repository in git's order, the main one first; nothing for a folder git does not know.
function Worktrees({ machine, directory }: { machine: MachineRef; directory: string }) {
  const [read, setRead] = useState<Read>({ state: 'reading' });
  useEffect(() => {
    let live = true;
    void ipc.invoke('git.worktree.list', { repoRoot: directory }, { machine }).then(
      (result) => live && setRead(result.ok ? { state: 'read', worktrees: result.value.worktrees } : { state: 'none' }),
      () => live && setRead({ state: 'none' }),
    );
    return () => {
      live = false;
    };
  }, [machine, directory]);

  if (read.state === 'none') return null;
  return (
    <div className="mt-1 border-t border-border pt-2">
      <h4 className="m-0 mb-1 text-ui-sm font-medium text-fg-muted">Worktrees</h4>
      {read.state === 'reading' ? (
        <QuietSpinner label="Reading worktrees" />
      ) : (
        <ul aria-label="Worktrees" className="m-0 flex max-h-40 list-none flex-col gap-0.5 overflow-y-auto p-0 [scrollbar-width:thin]">
          {read.worktrees.map((w) => (
            <Worktree key={w.path} worktree={w} />
          ))}
        </ul>
      )}
    </div>
  );
}

// A checkout's line: its branch and its folder's name, the folder's full path its tip under the pointer. Nothing in the
// card takes focus (Radix's hover card), so a card the keyboard opened draws the path at rest under the line, as the
// session card draws its worktree folder (the word cut's M4 ruling on the sidebar hover card; board ticket 815).
function Worktree({ worktree: w }: { worktree: WorktreeInfo }) {
  const atRest = useContext(OpenedByKeyboard);
  const line = (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="min-w-0 truncate">{`⎇ ${branchLabel(null, { repository: true, branch: w.branch })}`}</span>
      <span className="ml-auto shrink-0 truncate text-fg-faint">{w.isMain ? 'main checkout' : basename(w.path)}</span>
    </span>
  );
  return (
    <li className="min-w-0">
      {atRest ? (
        <>
          {line}
          <span data-worktree-path className="block font-mono text-fg-muted [overflow-wrap:anywhere]">
            {w.path}
          </span>
        </>
      ) : (
        <Tip content={w.path} description={w.path}>
          {line}
        </Tip>
      )}
    </li>
  );
}

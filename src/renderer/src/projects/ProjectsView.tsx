import { useMemo, useState } from 'react';
import type { ProjectRecord } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { SECONDARY } from '../sessions/ui';
import { projectNames } from '../sidebar/project-labels';
import { MachineChip } from '../app/MachineChip';
import { isSidebarProject, projectGroups } from '../sidebar/project-groups';
import { runAddProject, runProjectAction, useAddProjectEnabled, useProjectActionEnabled } from '../sidebar/project-actions';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { SearchField } from '../widgets/plugins/LibraryHeader';
import { machineOf } from '@shared/machine/address';
import { QuietSpinner } from '../ui/spinner';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';

// UX2-K: UX1's Add-project chooser as an app destination. Discovery is a choice, not sidebar membership;
// only the add command promotes it. Removal and the native chooser keep the shell's existing action paths. UX wave U7b
// (O-40; its execution document, M6, decision 9): the page's name is drawn once, as the title bar's level-1 heading,
// which labels the page's region; the view draws no heading of its own. The word cut (W129, W130, N171): no sentence at
// the list's top, short group heads (In sidebar, Hidden, Discovered), and a quiet spinner while the projects are first
// read; each row keeps its folder path and Hide from sidebar (W131, W132).
export function ProjectsView() {
  const projects = useSessions((s) => s.projects);
  const loaded = useSessions((s) => s.loaded);
  const groups = useMemo(() => projectGroups([...projects.values()]), [projects]);
  const machines = useMachines((s) => s.machines);
  const names = useMemo(() => projectNames([...projects.values()], (id) => (machineOf(id) === ipc.localMachine ? null : machineName(machines, machineOf(id), ipc.localMachine))), [projects, machines]);
  const canChooseFolder = useAddProjectEnabled();
  const canHide = useProjectActionEnabled('removeProject');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const found = groups.map((group) => ({ ...group, projects: group.projects.filter((p) => `${p.name} ${p.directory}`.toLowerCase().includes(q)) })).filter((group) => group.projects.length > 0);

  const show = async (project: ProjectRecord) => {
    setBusy(true);
    setError(null);
    try {
      const result = await ipc.invoke('session.projects.add', { directory: project.directory }, { machine: machineOf(project.id) });
      if (!result.ok) setError(result.error.message);
      // The revisioned project-list event updates membership, never this unrevisioned response.
    } finally { setBusy(false); }
  };

  return (
    <div className="@container/projects flex h-full min-h-0 min-w-0 flex-col bg-bg text-ui text-fg">
      <header className="shrink-0 border-b border-border">
        <div className="mx-auto flex w-full max-w-(--measure-wide) flex-wrap items-center gap-x-3 gap-y-2 px-6 py-3 @max-lg/projects:px-3">
          <div className="ml-auto flex min-w-0 items-center gap-2 @max-lg/projects:ml-0 @max-lg/projects:w-full @max-lg/projects:flex-wrap [&>label]:max-w-full @max-lg/projects:[&>label]:flex-1">
            <SearchField label="Search projects" value={query} onChange={setQuery} />
            {/* board ticket 815: greyed for a reason, a button keeps Tab and says why */}
            <UnavailableButton reason={canChooseFolder ? null : 'Not available here'}>
              <button type="button" disabled={canChooseFolder && busy} onClick={runAddProject} className={`${SECONDARY} ${UNAVAILABLE_LOOK} text-ui-sm`}>
                Choose folder…
              </button>
            </UnavailableButton>
          </div>
        </div>
      </header>
      <div className="min-h-0 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto w-full max-w-(--measure-wide) px-6 py-4 @max-lg/projects:px-3">
          {error && <p role="alert" className="m-0 mb-3 text-ui-sm text-danger">{error}</p>}
          {!loaded && projects.size === 0 ? (
            <div className="flex py-3">
              <QuietSpinner label="Loading projects" />
            </div>
          ) : found.length === 0 ? (
            <p className="m-0 py-3 text-ui-sm text-fg-muted">{q ? 'No matching projects' : 'No projects yet'}</p>
          ) : (
            found.map((group) => (
              <section key={group.label} className="mb-5">
                <h2 className="m-0 mb-2 text-ui-sm font-medium text-fg-muted">{group.label}</h2>
                <ul aria-label={group.label} className="m-0 list-none divide-y divide-border border-y border-border p-0">
                  {group.projects.map((project) => {
                    const label = names.get(project.id)!; // the row's spoken name: its folder and machine are drawn beside the name
                    const member = isSidebarProject(project);
                    const action = member ? 'Hide from sidebar' : 'Show in sidebar';
                    return (
                      <li key={project.id} aria-label={label} className="flex min-w-0 items-center gap-4 py-3 @max-lg/projects:flex-col @max-lg/projects:items-start @max-lg/projects:gap-2">
                        <div className="min-w-0 flex-1 @max-lg/projects:w-full">
                          <div className="flex min-w-0 items-baseline gap-[5px]">
                            <span className="truncate font-medium" title={project.name}>{project.name}</span>
                            <MachineChip address={project.id} />{/* P5 O6 M5 (T1): another machine's checkout */}
                          </div>
                          <div className="mt-0.5 truncate text-ui-sm text-fg-muted @max-lg/projects:break-all @max-lg/projects:whitespace-normal" title={project.directory}>{project.directory}</div>
                        </div>
                        <UnavailableButton reason={member && !canHide ? 'Not available here' : null}>
                          <button
                            type="button"
                            aria-label={`${action}: ${label}`}
                            disabled={!(member && !canHide) && busy}
                            onClick={() => { if (member) runProjectAction('removeProject', project.id); else void show(project); }}
                            className={`${SECONDARY} ${UNAVAILABLE_LOOK} shrink-0 text-ui-sm`}
                          >
                            {action}
                          </button>
                        </UnavailableButton>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

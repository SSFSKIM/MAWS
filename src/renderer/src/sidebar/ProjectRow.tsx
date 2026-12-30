// A project in the sidebar's Projects view and in its search. It is a disclosure whose folder is also the hint for the
// chevron on hover; how many of its sessions need the person and how many run stand at its end, and give way to its quick
// actions on hover or keyboard focus. One project is open at a time: what needs attention and what is in work first, then
// its snoozed and completed sessions, each folded (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"). Search results are already open and stay open.
//
// A row is an org project's, its sessions from every machine (P5 O6 M5); its actions act on its checkout
// (`entry.project`), and New chat on this machine's, or on one of a registry project's locations elsewhere. Each
// machine's own row, after the projects, holds its sessions of no project, this one's named "No project"; it has a
// context menu and no hover actions or card. A row whose machines are all offline greys. Its People toggle (P5 O8 M5) is
// offered where it can act; while it is off, "+N others" counts what it leaves out. A row whose folders are on another
// machine names its machines, and one of a project seen only through its sessions has no actions and no card.
import { useState } from 'react';
import type { ProjectId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { phaseOf, phaseWords, selectShownOffline, usePhaseClock, whyOf } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { usePeople } from '../stores/people'; // P5 O8 M5
import { Mark } from '../ui/Mark';
import { ChevronDownIcon, FolderOpenIcon, FolderIcon, Icon, PlusIcon, SearchIcon } from '../app/IconButton';
import { newChat, useSessionCreatorRegistered } from '../keymap/actions-runtime';
import { DisclosureBody } from '../ui/disclosure';
import { NamedGlyph } from '../ui/glyph';
import { WAITING_TONE_CLASS, type WaitingTone } from '../attention/derive'; // the question sheet's C3 look wave (L5)
import { PLACE_WORDS, QUIET_WORDS } from '../triage/copy';
import type { ProjectLists, RowAt } from './arrange';
import type { ProjectEntry, ProjectKey } from './derive';
import { focusVisible } from './HoverCard';
import { ProjectHoverCard } from './ProjectHoverCard';
import { machinesWords } from './locations'; // the project registry
import { registrySpawnTarget } from './registry-new-chat'; // the project registry
import type { RegistryProject } from '../stores/registry'; // the project registry
import { useLocationView } from './location-view'; // the project registry
import { runProjectAction, useProjectActionEnabled } from './project-actions';
import { openResumeChooser } from '../resume/host'; // P2-D
import { SIDEBAR } from './copy';
import { Heading, RowList, SHOW_MORE, WordRow } from './RowList';
import { foldNodeId, moreNodeId, projectNodeId, useTree, useTreeMark } from './tree';
import type { ProjectFold } from './view';

/** How many of its sessions need the person and how many run, yours alone. */
export interface Rollup { waiting: number; working: number; tone: WaitingTone }

export interface ProjectRowProps {
  entry: ProjectEntry;
  rollup: Rollup;
  open: boolean;
  lists: ProjectLists | null; // the open project's rows
  folds: ReadonlySet<ProjectFold>; // which of its folded lists are open
  dropping?: boolean; // a session of it is being dragged: its empty lists show, to be dropped on
  found?: readonly RowAt[]; // a search's matches, in place of the lists
  onToggle(key: ProjectKey): void;
  onToggleFold(id: string): void;
  onMore(id: string): void;
}

export function ProjectRow({ entry, rollup, open, lists, folds, dropping = false, found, onToggle, onToggleFold, onMore }: ProjectRowProps) {
  const { key, project, name } = entry;
  const people = usePeople((s) => (s.on.has(key) || entry.others > 0 ? s.on.has(key) : null)); // null: no toggle offered
  const now = usePhaseClock(); // the UX wave, U9 (O-39): greyed only in the offline and removed phases
  const local = ipc.localMachine;
  const away = useMachines((s) => {
    const folders = entry.org.checkouts.map((c) => c.machine);
    const machines = entry.machine !== null ? [entry.machine] : folders.length === 0 && project !== null ? [machineOf(project.id)] : folders; // one nobody added has no checkout
    if (machines.length === 0 || !machines.every((m) => selectShownOffline(s, m, now))) return null;
    return [...new Set(machines.map((m) => phaseWords(phaseOf(s.machines.get(m), now), machineName(s.machines, m, local), whyOf(s, m, null))))].join(', ');
  });
  const offline = away !== null;
  const view = useLocationView();
  const machinesLine = entry.registry !== null ? machinesWords(entry.machines, view) : null; // signed out, a row names no machine, as before
  const tree = useTree();
  const nodeId = projectNodeId(key);
  const nameId = `project-${encodeURIComponent(key)}`;
  const tabStop = useTreeMark((marks) => marks.tabStop === nodeId);
  // The rows stay as they were through the close, so the body folds over what it showed.
  const [kept, setKept] = useState(lists);
  if (open && kept !== lists) setKept(lists);
  const shown = open ? lists : kept;
  // The hover card (I6) hangs on the line, so a pointer over the expanded sessions does not open it; keyboard focus sits
  // on the treeitem, which opens it (a focus the pointer caused does not, as on every card).
  const [card, setCard] = useState(false);
  const [keyboard, setKeyboard] = useState(false); // the treeitem holds the keyboard's focus: the card draws its facts at rest

  const line = (
    <div
      data-project-line
      onClick={() => onToggle(key)}
      className="group/line flex h-8 [content-visibility:auto] [contain-intrinsic-size:auto_32px] cursor-default items-center gap-2 rounded-sm pr-2 pl-2 select-none hover:bg-bg-hover group-focus-visible/project:outline-2 group-focus-visible/project:-outline-offset-2 group-focus-visible/project:outline-focus"
    >
      <span className="relative flex size-4 shrink-0 items-center justify-center text-fg-muted">
        <span className={found === undefined ? 'group-hover/line:invisible group-focus-visible/project:invisible' : ''}>
          {open ? <FolderOpenIcon className="size-4" /> : <FolderIcon className="size-4" />}
        </span>
        {found === undefined && (
          <ChevronDownIcon className={`invisible absolute size-4 transition-transform group-hover/line:visible group-focus-visible/project:visible motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
        )}
      </span>
      <span id={nameId} className={`min-w-0 truncate text-ui font-medium ${offline ? 'grow text-fg-faint' : project ? 'flex-1 text-fg' : 'flex-1 text-fg-muted'}`}>{name}</span>
      {/* why it is away has the room the name leaves, and gives way with it */}
      {machinesLine !== null && (
        <span data-row-machines title={machinesLine} className={`${offline ? 'min-w-0' : 'max-w-[36%]'} truncate text-ui-sm text-fg-muted group-hover/line:hidden group-focus-visible/project:hidden`}>
          {machinesLine}
        </span>
      )}
      {found !== undefined && <span aria-label={`${found.length} matching sessions`} className="text-ui-sm text-fg-muted tabular-nums">{found.length}</span>}
      {entry.others > 0 && (
        <span aria-label={othersText(entry.others).slice(1)} className="shrink-0 text-ui-sm text-fg-faint tabular-nums group-hover/line:hidden group-focus-visible/project:hidden">
          {othersText(entry.others)}
        </span>
      )}
      {found === undefined && (rollup.waiting > 0 || rollup.working > 0) && (
        <span className="flex shrink-0 items-center gap-2 text-ui-sm tabular-nums group-hover/line:hidden group-focus-visible/project:hidden">
          {rollup.waiting > 0 && (
            <span aria-label={`${rollup.waiting} waiting`} data-tone={rollup.tone} className={`font-semibold ${WAITING_TONE_CLASS[rollup.tone]}`}>
              {rollup.waiting}
            </span>
          )}
          {rollup.working > 0 && (
            <span aria-label={`${rollup.working} working`} className="flex items-center gap-1 text-fg-faint">
              <Mark className="size-3"><path d="M10 2.9a7.1 7.1 0 1 1-7.1 7.1" strokeWidth="2.2" /></Mark>
              {rollup.working}
            </span>
          )}
        </span>
      )}
      {project ? (
        <ProjectActions projectId={project.id} rowKey={key} name={name} people={people} registry={entry.registry} />
      ) : entry.registry !== null && people !== null ? (
        // the project registry: a project seen only through sessions (no folder to act through) keeps its People toggle
        <span className={HOVER_ACTIONS}>
          <PeopleAction rowKey={key} name={name} people={people} />
        </span>
      ) : null}
    </div>
  );
  const fold = (id: ProjectFold, label: string, count: number, level: number) => (
    <Heading id={foldNodeId(id)} labelId={`${nameId}-${id}`} label={label} count={count} open={folds.has(id)} level={level} place={id === 'completed' ? 'completed' : 'snoozed'} onToggle={onToggleFold} />
  );
  const foldRows = (id: ProjectFold, level: number) =>
    shown !== null && folds.has(id) && (
      <>
        <RowList rows={shown.folds[id].rows} level={level} within={`${nameId}-${id} ${nameId}`} />
        {shown.folds[id].more > 0 && <WordRow id={moreNodeId(id)} label={SHOW_MORE} level={level} onPress={onMore} />}
      </>
    );

  return (
    <div
      role="treeitem"
      aria-level={1}
      aria-expanded={open}
      aria-selected={false}
      aria-label={away !== null ? `${name}, ${away}` : name}
      tabIndex={tabStop ? 0 : -1}
      data-tree-id={nodeId}
      data-kind="project"
      data-offline={offline || undefined}
      data-menu={project ? `project:${project.id}` : entry.machine !== null ? `machine:${entry.machine}` : entry.registry !== null ? `registry:${entry.registry.id}` : undefined}
      data-people={people !== null || undefined}
      onFocus={(event) => {
        if (event.target !== event.currentTarget) return;
        tree.onFocusItem(nodeId);
        const byKeyboard = focusVisible(event.currentTarget);
        setKeyboard(byKeyboard);
        if (project && byKeyboard) setCard(true);
      }}
      onBlur={(event) => {
        if (event.target !== event.currentTarget) return;
        setKeyboard(false);
        setCard(false);
      }}
      className="group/project outline-none"
    >
      {project ? (
        <ProjectHoverCard entry={{ ...entry, project }} rollup={rollup} open={card} onOpenChange={setCard} keyboard={keyboard}>
          {line}
        </ProjectHoverCard>
      ) : (
        line
      )}
      <DisclosureBody open={open} role="group" aria-label={name} className="pt-px pb-2">
        {found !== undefined ? (
          <RowList rows={found} level={2} within={nameId} />
        ) : shown !== null && (
          <>
            <RowList rows={shown.top} level={2} within={nameId} />
            {shown.top.length === 0 && <p className="m-0 px-2 py-1 text-ui-sm text-fg-muted">{SIDEBAR.nothingOpen}</p>}
            {shown.more > 0 && <WordRow id={moreNodeId('top')} label={SHOW_MORE} level={2} onPress={onMore} />}
            {(shown.folds.snoozed.count + shown.folds.quiet.count > 0 || dropping) && (
              <>
                {fold('snoozed', PLACE_WORDS.snoozed, shown.folds.snoozed.count, 2)}
                {foldRows('snoozed', 3)}
                {folds.has('snoozed') && shown.folds.quiet.count > 0 && fold('quiet', QUIET_WORDS, shown.folds.quiet.count, 3)}
                {folds.has('snoozed') && foldRows('quiet', 4)}
              </>
            )}
            {(shown.folds.completed.count > 0 || dropping) && fold('completed', PLACE_WORDS.completed, shown.folds.completed.count, 2)}
            {foldRows('completed', 3)}
          </>
        )}
      </DisclosureBody>
    </div>
  );
}

const ACTION =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted hover:bg-bg-active hover:text-fg disabled:text-fg-faint disabled:hover:bg-transparent';

const NOT_HERE = 'Not available here'; // a greyed action's reason, its tip and its description (board ticket 815)

const HOVER_ACTIONS = 'hidden shrink-0 items-center group-hover/line:flex group-focus-visible/project:flex';

// The row's People toggle (P5 O8 M5): pressed while the row draws other people's sessions.
function PeopleAction({ rowKey, name, people }: { rowKey: ProjectKey; name: string; people: boolean }) {
  return (
    <NamedGlyph
      tabIndex={-1}
      label={`${peopleActionLabel(people)} in ${name}`}
      tip={peopleActionLabel(people)}
      pressed={people}
      onClick={(event) => {
        event.stopPropagation();
        usePeople.getState().toggle(rowKey);
      }}
      className={`${ACTION} aria-pressed:bg-bg-active aria-pressed:text-fg`}
    >
      <PeopleIcon className="size-4" />
    </NamedGlyph>
  );
}

// "+N others" (P5 O8 M5): how many of other people's sessions the row's People toggle leaves out.
const othersText = (count: number) => `+${count} ${count === 1 ? 'other' : 'others'}`;
const peopleActionLabel = (on: boolean) => (on ? 'Hide people’s sessions' : 'Show people’s sessions');

// The row's hover actions, out of the tab order (the row is the tree's stop; its context menu carries the same actions
// for the keyboard): where the row offers its People toggle (`people` not null), the people icon toggles the row's other
// people's sessions, pressed while they show (P5 O8 M5, the menu's "Show people's sessions"; first, so the three after
// it keep their places), the search icon opens the Resume… picker on the project (I7, "Resume a session…"), the minus
// removes the project from the sidebar after a confirm (I5; the menu's "Remove from sidebar…"), and "+" opens an
// unstarted session tab in the project ("New chat in X", the New chat landing's open copy item).
function ProjectActions({ projectId, rowKey, name, people, registry }: { projectId: ProjectId; rowKey: ProjectKey; name: string; people: boolean | null; registry: RegistryProject | null }) {
  // the project registry: a project with no folder on this Mac starts on one of its locations elsewhere (registry-new-chat.ts)
  const machines = useMachines((s) => s.machines);
  const here = machineOf(projectId) === ipc.localMachine;
  const elsewhere = here || registry === null ? null : registrySpawnTarget(registry, machines);
  const canCreate = useSessionCreatorRegistered() && (here || elsewhere !== null);
  const canRemove = useProjectActionEnabled('removeProject');
  return (
    <span className={HOVER_ACTIONS}>
      {people !== null && <PeopleAction rowKey={rowKey} name={name} people={people} />}
      <NamedGlyph
        tabIndex={-1}
        label={`Resume a session in ${name}`}
        tip="Resume a session…"
        onClick={(event) => {
          event.stopPropagation();
          openResumeChooser(projectId, event.currentTarget);
        }}
        className={ACTION}
      >
        <SearchIcon className="size-4" />
      </NamedGlyph>
      <NamedGlyph
        tabIndex={-1}
        label={`Remove ${name} from sidebar`}
        tip="Remove from sidebar"
        unavailable={canRemove ? null : NOT_HERE}
        onClick={(event) => {
          event.stopPropagation();
          runProjectAction('removeProject', projectId);
        }}
        className={ACTION}
      >
        <Icon className="size-4"><path d="M3 8h10" /></Icon>
      </NamedGlyph>
      <NamedGlyph
        tabIndex={-1}
        label={`New chat in ${name}`}
        unavailable={canCreate ? null : NOT_HERE}
        onClick={(event) => {
          event.stopPropagation();
          void newChat({ row: rowKey }); // U13a: here, or elsewhere as `elsewhere` says
        }}
        className={ACTION}
      >
        <PlusIcon className="size-4" />
      </NamedGlyph>
    </span>
  );
}

// Two people, lucide's `users` redrawn on the 16px grid (P5 O8 M5's People toggle).
const PeopleIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <circle cx="6" cy="5.5" r="2.5" />
    <path d="M1.5 13.5v-1a3 3 0 0 1 3-3h3a3 3 0 0 1 3 3v1M10.5 3.1a2.5 2.5 0 0 1 0 4.8M14.5 13.5v-1a3 3 0 0 0-2.2-2.9" />
  </Icon>
);

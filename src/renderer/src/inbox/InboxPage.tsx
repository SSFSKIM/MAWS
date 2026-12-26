// The Inbox (docs/doperpowers/specs/2026-12-25-inbox-design.md): what the sessions say to the person and want from them, by
// project. The projects at the left; beside them the chosen one's list under a bar of its kinds. With Tasks chosen, or a
// task to show, the list is the board as it always was (../task-board-app/TaskBoardPage.tsx), of the project's tasks alone.
//
// Its address is the board's (`taskBoard` in the stored layout, with the task whose card shows), which an older build
// reads too; the project and the kind are how the page is left (./left.ts). Where there is no room for the projects beside
// the list, they give way to it, with a way back; likewise a task's card to the list it was opened from.
import { useMemo, useState } from 'react';
import type { MachineRef } from '@shared/machine/ref';
import type { BoardTask } from '@shared/task-board/model';
import { ShownProvider } from '../app/shown';
import { ipc } from '../ipc/client';
import { usePagePlace } from '../pages/place';
import { boardOnOf, cardOf, useTaskBoard } from '../stores/task-board';
import { TaskBoardPage } from '../task-board-app/TaskBoardPage';
import { useOtherMacs } from '../task-board-app/other-macs';
import { useGroupNames } from '../triage/use-places';
import type { GroupKey } from '../triage/places';
import { ChevronLeftIcon } from '../ui/icons';
import { INBOX } from './copy';
import { Projects } from './Projects';
import { InboxList } from './InboxList';
import { useInboxLeft, useInboxLeftHere, type InboxLeft } from './left';
import { readAllMessages, unreadIn, useInboxMessages } from './messages-store';
import { countOf, kindOf, KINDS, NO_PROJECT, projectRows, type Kind, type ProjectRow } from './model';
import { useInboxWaiting } from './waiting';

const LIST = { kind: 'taskBoard', task: null } as const;
const BACK = 'inline-flex h-7 min-w-0 cursor-default items-center gap-1 rounded-sm pr-2 pl-1 text-ui outline-accent hover:bg-bg-hover focus-visible:outline-2';

/** A task's own project, whichever Mac it is on and closed ones too; undefined while it is not read. */
function useTaskOf(task: string | null, machine: MachineRef | undefined): BoardTask | undefined {
  const elsewhere = machine !== undefined && machine !== ipc.localMachine;
  const own = useTaskBoard((s) => (task === null || elsewhere ? undefined : cardOf(s, task)?.task));
  const other = useOtherMacs((s) => {
    const card = task === null || !elsewhere ? undefined : s.macs.find((mac) => mac.ref === machine)?.read.card(task);
    return card !== undefined && card !== 'none' && 'task' in card ? card.task : undefined;
  });
  return own ?? other;
}

export function InboxPage({ task, machine }: { task: string | null; machine?: MachineRef }) {
  const place = usePagePlace();
  const left = useInboxLeft();
  const store = useInboxLeftHere();
  const items = useInboxWaiting((s) => s.items);
  const filer = useInboxWaiting((s) => s.filer);
  const ofTask = useInboxWaiting((s) => s.ofTask);
  const told = useInboxMessages((s) => s.projects);
  const boards = useTaskBoard((s) => s.state === null || boardOnOf(s));
  const others = useOtherMacs((s) => s.counts !== null);
  const names = useGroupNames();
  const rows = useMemo(() => projectRows(items, told ?? [], filer), [items, told, filer]);

  // a task opened from elsewhere is shown whatever project the page was left at
  const shownTask = useTaskOf(task, machine);
  const filed = shownTask === undefined || left.project === null ? left.project : ofTask(shownTask, machine ?? ipc.localMachine);
  const project = task !== null && filed !== left.project ? null : left.project;
  const tasks = boards || others || task !== null;
  const listed: Kind = left.kind === 'tasks' && !tasks ? 'all' : left.kind; // with no board to choose any more
  const kind: Kind = task !== null ? 'tasks' : listed;
  const row = project === null ? null : (rows.find((each) => each.key === project) ?? null);
  const nameOf = ({ key, given }: Pick<ProjectRow, 'key' | 'given'>): string => (key.startsWith('sminos:') ? (given ?? names('chats')) : names(key as GroupKey));
  const title = project === null ? INBOX.all : nameOf(row ?? { key: project, given: null });

  const here = project === null ? items : items.filter((item) => item.project === project);
  const counts: Record<Exclude<Kind, 'all'>, number> = {
    messages: project === null ? unreadIn(told) : (row?.unread ?? 0),
    questions: countOf(here.filter((item) => kindOf(item) === 'questions')),
    tasks: countOf(here.filter((item) => kindOf(item) === 'tasks')),
  };
  const [led, setLed] = useState<string | null>(null); // the question a message led to, until the person goes on
  const go = (next: Partial<InboxLeft>, to: string | null = null) => {
    setLed(to);
    store.setState({ project, ...next });
    if (task !== null) place.go(LIST);
  };
  const only = useMemo(() => (project === null ? null : (each: BoardTask | null, on: MachineRef) => ofTask(each, on) === project), [project, ofTask]);
  const ids = project === null ? null : (row?.ids ?? []);

  return (
    <div data-inbox="" data-inbox-projects-shown={left.projects ? '' : undefined} className="@container/inbox flex min-h-0 min-w-0 flex-1 bg-bg text-ui text-fg">
      <Projects rows={rows} chosen={project} counts={{ waiting: countOf(items), unread: unreadIn(told) }} nameOf={nameOf} shown={left.projects} onChoose={(key) => go({ project: key, projects: false })} />
      <section aria-label={title} className={`@container/list min-h-0 min-w-0 flex-1 flex-col ${left.projects ? 'hidden @min-[720px]/inbox:flex' : 'flex'}`}>
        <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-border px-3 py-1.5 @min-[560px]/list:px-4">
          {task !== null && (
            // beside its own list a card needs none; opened from another kind, that list is what it goes back to
            <button type="button" data-inbox-back="" onClick={() => place.go(LIST)} className={`${BACK} mr-1 text-fg-muted hover:text-fg ${listed === 'tasks' ? '@min-[680px]/list:hidden' : ''}`}>
              <ChevronLeftIcon className="size-4" />
              {listed === 'tasks' ? INBOX.allTasks : INBOX.back}
            </button>
          )}
          <h2 className="m-0 mr-2 hidden min-w-0 truncate text-ui font-semibold @min-[720px]/inbox:block">{title}</h2>
          {task === null && (
            <button type="button" aria-label={`${INBOX.projects}: ${title}`} onClick={() => store.setState({ projects: true })} className={`${BACK} mr-auto font-semibold @min-[720px]/inbox:hidden`}>
              <ChevronLeftIcon className="size-4 shrink-0" />
              <span className="min-w-0 truncate">{title}</span>
            </button>
          )}
          <div role="group" aria-label={INBOX.kindsName} className="order-last flex min-w-0 basis-full items-center gap-0.5 @min-[560px]/list:order-none @min-[560px]/list:basis-auto">
            {KINDS.filter((each) => each !== 'tasks' || tasks).map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={kind === each}
                onClick={() => go({ kind: each })}
                className="flex h-7 items-center gap-1 rounded-sm px-2 text-ui whitespace-nowrap text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active aria-pressed:text-fg @min-[560px]/list:px-2.5"
              >
                {INBOX.kinds[each]}
                {each !== 'all' && counts[each] > 0 && <span data-inbox-count={each} className="text-ui-sm text-fg-faint tabular-nums">{counts[each]}</span>}
              </button>
            ))}
          </div>
          {(kind === 'all' || kind === 'messages') && (
            <button type="button" disabled={counts.messages === 0} onClick={() => readAllMessages(ids)} className="ml-auto flex h-7 items-center rounded-sm px-2 text-ui whitespace-nowrap text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent">
              {INBOX.readAll}
            </button>
          )}
        </div>
        {kind === 'tasks' && <TaskBoardPage task={task} machine={machine} only={only} />}
        {/* opened from the list, a card comes over it: the list stands as it was left */}
        {listed !== 'tasks' && (
          <ShownProvider shown={kind !== 'tasks'}>
            <InboxList key={`${project} ${listed}`} hidden={kind === 'tasks'} project={project} ids={ids} kind={listed} nameOf={project === null ? (key) => nameOf(rows.find((each) => each.key === key) ?? { key, given: null }) : null} placeOf={(id) => rows.find((each) => each.ids.includes(id))?.key ?? NO_PROJECT} led={led} onLead={(item) => go({ kind: 'questions' }, item)} />
          </ShownProvider>
        )}
      </section>
    </div>
  );
}

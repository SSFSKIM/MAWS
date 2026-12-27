// The Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md) as the local page and Fleet Web both draw
// it: the projects at the left with their unread counts, and beside them the one chosen, its messages newest first. Below
// 900 px one or the other, the surface's own bar holding the way back. An unread message is drawn whole; one read before
// the project was opened is one line that opens. It keeps no store: what it draws and what a press does are handed to it,
// and each surface draws its own links and what a message has of its own there.
import { Fragment, useRef, type ReactNode } from 'react';
import type { MessagesProject, ToldMessage } from '@shared/messages/model';
import { useNow } from '../app/use-now';
import { ageOf } from '../task-board/words';
import { useSeen } from './use-seen';
import { MESSAGES as W } from './words';

// Under a finger the bar's buttons take a press past their drawn height, which stays the bar's
const REACH = "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 pointer-coarse:after:content-['']";
const TAB = `${REACH} flex h-7 items-center rounded-sm px-2 text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active aria-pressed:text-fg`;
const QUIET = `${REACH} flex h-7 items-center rounded-sm px-2 text-ui text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent`;
const NOTE = 'm-0 p-6 text-center text-fg-muted';

export type ListedProject = Pick<MessagesProject, 'id' | 'name' | 'unread' | 'lastAt'>;
export type Filter = 'unread' | 'all';
export interface ShownProject<M extends ToldMessage = ToldMessage> {
  id: string;
  filter: Filter;
  messages: M[] | null; // newest first; null until the first answer
  more: boolean; // older ones remain
  loading: boolean; // the older ones are being read
  fresh: ReadonlySet<string>; // drawn whole: unread when they came on screen
}
/** What a press or a look does, on the project shown. */
export interface MessagesActs {
  choose(filter: Filter): void;
  older(): void;
  seen(ids: readonly string[]): void; // told for as long as they are looked at and unread
  left?(id: string): void; // it is looked at no longer
  readAll(): void;
}
export interface MessagesViewProps<M extends ToldMessage> {
  projects: readonly ListedProject[] | null;
  chosen: string | null; // the project the address names
  shown: ShownProject<M> | null;
  trouble: string | null; // what is on screen stays under it
  acts: MessagesActs;
  none: { what: string; note: string }; // what it says with no project at all
  link(project: string, given: { current: boolean; className: string; children: ReactNode }): ReactNode;
  told(message: M, whole: boolean, now: number): ReactNode;
  end?: ReactNode; // after the last of the project's messages
}

export function MessagesView<M extends ToldMessage>({ projects, chosen, shown, trouble, acts, none, link, told, end }: MessagesViewProps<M>) {
  const now = useNow();
  if (projects === null) return trouble === null ? null : <p className={NOTE}>{trouble}</p>;
  if (projects.length === 0)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-fg-muted">
        <p className="m-0">{none.what}</p>
        <p className="m-0 text-ui-sm">{none.note}</p>
      </div>
    );
  return (
    <div data-messages="" className="flex min-h-0 min-w-0 flex-1 bg-bg text-ui text-fg">
      <nav aria-label={W.projects} className={`min-h-0 flex-1 overflow-y-auto border-border p-2 min-[900px]:w-[260px] min-[900px]:flex-none min-[900px]:border-r ${chosen === null ? '' : 'max-[900px]:hidden'}`}>
        <ul className="m-0 flex list-none flex-col p-0">
          {projects.map((project) => (
            <li key={project.id} data-messages-project={project.id}>
              {link(project.id, {
                current: project.id === chosen,
                className: 'flex h-8 pointer-coarse:h-11 min-w-0 items-center gap-2 rounded-sm px-2 text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current]:bg-bg-active',
                children: <ProjectRow project={project} now={now} />,
              })}
            </li>
          ))}
        </ul>
      </nav>
      {chosen === null ? (
        <p className={`${NOTE} flex-1 max-[900px]:hidden`}>{W.choose}</p>
      ) : (
        shown?.id === chosen && <Project key={`${chosen} ${shown.filter}`} shown={shown} project={projects.find((each) => each.id === chosen)} trouble={trouble} now={now} acts={acts} told={told} end={end} />
      )}
    </div>
  );
}

function ProjectRow({ project, now }: { project: ListedProject; now: number }) {
  return (
    <>
      <span className={`min-w-0 flex-1 truncate ${project.unread > 0 ? 'font-medium' : 'text-fg-muted'}`}>{project.name ?? W.noProject}</span>
      {project.unread > 0 ? (
        <span data-messages-unread="" aria-label={W.count(project.unread)} role="img" className="flex-none rounded-full bg-accent-soft px-1.5 text-ui-sm font-medium text-accent tabular-nums">
          {project.unread}
        </span>
      ) : (
        <span className="flex-none text-ui-sm text-fg-faint tabular-nums">{ageOf(project.lastAt, now)}</span>
      )}
    </>
  );
}

type ProjectProps<M extends ToldMessage> = Pick<MessagesViewProps<M>, 'trouble' | 'acts' | 'told' | 'end'> & { shown: ShownProject<M>; project: ListedProject | undefined; now: number };

function Project<M extends ToldMessage>({ shown, project, trouble, now, acts, told, end }: ProjectProps<M>) {
  const scroller = useRef<HTMLDivElement>(null);
  useSeen(scroller, shown.messages, acts.seen, false, acts.left);
  const unread = project?.unread ?? 0;
  const filter = (to: Filter, words: string) => (
    <button type="button" aria-pressed={shown.filter === to} onClick={() => acts.choose(to)} className={TAB}>
      {words}
    </button>
  );
  return (
    <section aria-label={project?.name ?? W.noProject} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-10 flex-none items-center gap-2 border-b border-border px-4">
        <h1 className="m-0 min-w-0 truncate text-ui font-medium max-[900px]:hidden">{project?.name ?? W.noProject}</h1>
        <span className="flex-none text-ui-sm text-fg-muted tabular-nums">{unread > 0 && W.count(unread)}</span>
        <span className="ml-auto flex flex-none items-center gap-0.5">
          {filter('unread', W.unread)}
          {filter('all', W.all)}
        </span>
        <button type="button" disabled={unread === 0} onClick={acts.readAll} className={QUIET}>
          {W.readAll}
        </button>
      </header>
      {trouble !== null && <p className="m-0 flex-none border-b border-border px-4 py-1.5 text-ui-sm text-fg-muted">{trouble}</p>}
      <div ref={scroller} data-messages-scroll="" className="min-h-0 flex-1 overflow-y-auto">
        {shown.messages?.length === 0 && <p className={NOTE}>{shown.filter === 'unread' ? W.allRead : W.noneHere}</p>}
        <ol className="thread-column my-0 flex list-none flex-col pt-0 pb-10">
          {shown.messages?.map((message) => (
            <Fragment key={message.id}>{told(message, shown.filter === 'unread' || shown.fresh.has(message.id), now)}</Fragment>
          ))}
        </ol>
        {shown.more ? (
          <div className="flex justify-center pb-10">
            <button type="button" disabled={shown.loading} onClick={acts.older} className={QUIET}>
              {W.older}
            </button>
          </div>
        ) : (
          shown.messages !== null && end
        )}
      </div>
    </section>
  );
}

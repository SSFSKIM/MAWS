// Messages on the page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): the projects at the left with their
// unread counts, and beside them the one chosen, its messages newest first. Below 900 px one or the other, the bar holding
// the way back, as the Task Board's list and card stand. An unread message is drawn whole; one read before the project was
// opened is one line that opens.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MessagesProject, ToldMessage } from '@shared/messages/model';
import type { OpenAsk } from '@shared/sheet/asks';
import { Message } from '../../../../src/renderer/src/messages/Message';
import { MessageFileLink, MessageFiles } from '../../../../src/renderer/src/messages/MessageFileLink';
import { useSeen } from '../../../../src/renderer/src/messages/use-seen';
import { MESSAGE } from '../../../../src/renderer/src/messages/words';
import { ageOf, whenOf } from '../../../../src/renderer/src/task-board/words';
import { MESSAGES as W } from '../copy';
import { PageLink } from '../frame/PageLink';
import type { Place } from '../route';
import type { Filter, MessagesStore, ShownProject } from './store';

const TAB = 'flex h-7 items-center rounded-sm px-2 text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active aria-pressed:text-fg';
const QUIET = 'flex h-7 items-center rounded-sm px-2 text-ui text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';
const NOTE = 'm-0 p-6 text-center text-fg-muted';

/** The time, again every half minute, so an age on screen does not stand still. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const NO_ASKS: readonly OpenAsk[] = [];

/** `asks`: the open questions the sheet's page answers for a session whose sheet holds none of them. */
export function MessagesView({ store, asks = NO_ASKS, project, navigate }: { store: MessagesStore; asks?: readonly OpenAsk[]; project: string | null; navigate(place: Place): void }) {
  const { projects, trouble, shown: read, closedApp } = useSyncExternalStore(store.subscribe, store.state);
  const shown = useMemo(() => {
    if (read === null || read.messages === null || asks.length === 0) return read;
    const answered = ({ open, session, text }: ToldMessage) => open === 'session' && asks.some((ask) => ask.session === session.id && text.includes(ask.questions[0]!.question));
    return { ...read, messages: read.messages.map((message) => (answered(message) ? { ...message, open: 'sheet' as const } : message)) };
  }, [read, asks]);
  const now = useNow();
  if (projects === null) return trouble === null ? null : <p className={NOTE}>{W[trouble]}</p>;
  if (projects.length === 0)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-fg-muted">
        <p className="m-0">{W.none}</p>
        <p className="m-0 text-ui-sm">{W.noneNote}</p>
      </div>
    );
  return (
    <div data-messages="" className="flex min-h-0 min-w-0 flex-1 bg-bg text-ui text-fg">
      <nav aria-label={W.projects} className={`min-h-0 flex-1 overflow-y-auto border-border p-2 min-[900px]:w-[260px] min-[900px]:flex-none min-[900px]:border-r ${project === null ? '' : 'max-[900px]:hidden'}`}>
        <ul className="m-0 flex list-none flex-col p-0">
          {projects.map((each) => (
            <ProjectRow key={each.id} project={each} chosen={each.id === project} now={now} navigate={navigate} />
          ))}
        </ul>
      </nav>
      {project === null ? (
        <p className={`${NOTE} flex-1 max-[900px]:hidden`}>{W.choose}</p>
      ) : (
        shown?.id === project && <Project key={`${project} ${shown.filter}`} shown={shown} project={projects.find((each) => each.id === project)} trouble={trouble} closedApp={closedApp} now={now} store={store} navigate={navigate} />
      )}
    </div>
  );
}

function ProjectRow({ project, chosen, now, navigate }: { project: MessagesProject; chosen: boolean; now: number; navigate(place: Place): void }) {
  return (
    <li data-messages-project={project.id}>
      <PageLink
        to={{ at: 'messages', project: project.id }}
        navigate={navigate}
        current={chosen}
        className="flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-[current=true]:bg-bg-active"
      >
        <span className={`min-w-0 flex-1 truncate ${project.unread > 0 ? 'font-medium' : 'text-fg-muted'}`}>{project.name ?? W.noProject}</span>
        {project.unread > 0 ? (
          <span data-messages-unread="" aria-label={W.count(project.unread)} role="img" className="flex-none rounded-full bg-accent-soft px-1.5 text-ui-sm font-medium text-accent tabular-nums">
            {project.unread}
          </span>
        ) : (
          <span className="flex-none text-ui-sm text-fg-faint tabular-nums">{ageOf(project.lastAt, now)}</span>
        )}
      </PageLink>
    </li>
  );
}

interface ProjectProps {
  shown: ShownProject;
  project: MessagesProject | undefined;
  trouble: 'unavailable' | 'failed' | null;
  closedApp: string | null;
  now: number;
  store: MessagesStore;
  navigate(place: Place): void;
}

function Project({ shown, project, trouble, closedApp, now, store, navigate }: ProjectProps) {
  const scroller = useRef<HTMLDivElement>(null);
  useSeen(scroller, shown.messages, store.seen);
  const unread = project?.unread ?? 0;
  const filter = (to: Filter, words: string) => (
    <button type="button" aria-pressed={shown.filter === to} onClick={() => store.choose(to)} className={TAB}>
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
        <button type="button" disabled={unread === 0} onClick={store.readAll} className={QUIET}>
          {W.readAll}
        </button>
      </header>
      {trouble !== null && <p className="m-0 flex-none border-b border-border px-4 py-1.5 text-ui-sm text-fg-muted">{W[trouble]}</p>}
      <div ref={scroller} data-messages-scroll="" className="min-h-0 flex-1 overflow-y-auto">
        {shown.messages?.length === 0 && <p className={NOTE}>{shown.filter === 'unread' ? W.allRead : W.noneHere}</p>}
        <ol className="thread-column my-0 flex list-none flex-col pt-0 pb-10">
          {shown.messages?.map((message) => (
            <Told key={message.id} message={message} whole={shown.filter === 'unread' || shown.fresh.has(message.id)} closedApp={closedApp === message.id} now={now} store={store} navigate={navigate} />
          ))}
        </ol>
        {shown.more && (
          <div className="flex justify-center pb-10">
            <button type="button" disabled={shown.loading} onClick={store.older} className={QUIET}>
              {W.older}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** One message, as the app's Inbox draws it, with what this page has of its own: the way to the question's sheet, and what a press of the session's name comes to with no MAWS to show it. */
function Told({ message, whole, closedApp, now, store, navigate }: { message: ToldMessage; whole: boolean; closedApp: boolean; now: number; store: MessagesStore; navigate(place: Place): void }) {
  const openFile = useCallback((path: string) => store.openFile(message.id, path), [store, message.id]);
  const { session } = message;
  return (
    <MessageFiles.Provider value={openFile}>
      <Message
        message={message}
        whole={whole}
        when={(at) => whenOf(at, now)}
        replies={store.replies}
        openTitle={W.openIn(session.title || MESSAGE.untitled)}
        onOpenSession={() => store.openSession(message)}
        note={closedApp ? (session.app === null ? W.noRecord : W.appClosed) : undefined}
        fileLink={MessageFileLink}
        foot={
          message.open === 'sheet' ? (
            <PageLink to={{ at: 'sheet', session: session.id }} navigate={navigate} className="mt-2 inline-block rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2">
              {W.toSheet}
            </PageLink>
          ) : (
            message.open === 'session' && <p className="m-0 mt-2 text-ui-sm text-fg-muted">{W.waiting}</p>
          )
        }
      />
    </MessageFiles.Provider>
  );
}

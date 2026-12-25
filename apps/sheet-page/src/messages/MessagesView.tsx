// Messages on the page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): the projects at the left with their
// unread counts, and beside them the one chosen, its messages newest first. Below 900 px one or the other, the bar holding
// the way back, as the Task Board's list and card stand. An unread message is drawn whole; one read before the project was
// opened is one line that opens.
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { MessagesProject, ToldMessage } from '@shared/messages/model';
import type { OpenAsk } from '@shared/sheet/asks';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { ageOf, fullOf, whenOf } from '../../../../src/renderer/src/task-board/words';
import { MessageFileLink, MessageFiles } from '../../../../src/renderer/src/messages/MessageFileLink';
import { PlainMessage } from '../../../../src/renderer/src/transcript/view/markdown/PlainMessage';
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
            <Message key={message.id} message={message} whole={shown.filter === 'unread' || shown.fresh.has(message.id)} closedApp={closedApp === message.id} now={now} store={store} navigate={navigate} />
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

function Message({ message, whole, closedApp, now, store, navigate }: { message: ToldMessage; whole: boolean; closedApp: boolean; now: number; store: MessagesStore; navigate(place: Place): void }) {
  const [opened, setOpened] = useState(false);
  const openFile = useCallback((path: string) => store.openFile(message.id, path), [store, message.id]);
  const { session, kind } = message;
  const title = session.title || W.untitled;
  const question = kind === 'question';
  return (
    <li data-message={message.id} data-unread={message.unread ? '' : undefined} className="flex min-w-0 flex-col gap-1.5 border-b border-border py-4 last:border-b-0">
      <div className="flex min-w-0 items-baseline gap-2">
        {/* its place is kept once the message is read, so the name beside it does not move */}
        <span role={message.unread ? 'img' : undefined} aria-label={message.unread ? W.unread : undefined} aria-hidden={message.unread ? undefined : true} className={`size-1.5 flex-none self-center rounded-full ${message.unread ? 'bg-accent' : 'bg-transparent'}`} />
        <button type="button" title={W.openIn(title)} onClick={() => store.openSession(message)} className="min-w-0 truncate rounded-sm font-medium outline-accent hover:underline focus-visible:outline-2">
          {title}
        </button>
        {question && <span className="transcript-badge flex-none">{W.question}</span>}
        <time dateTime={message.at} title={fullOf(message.at)} className="ml-auto flex-none text-ui-sm text-fg-muted tabular-nums">
          {whenOf(message.at, now)}
        </time>
      </div>
      {closedApp && <p className="m-0 pl-3.5 text-ui-sm text-fg-muted">{session.app === null ? W.noRecord : W.appClosed}</p>}
      <div className="min-w-0 pl-3.5">
        {whole || opened ? (
          <>
            <MessageFiles.Provider value={openFile}>
              <PlainMessage text={message.text} fileLink={MessageFileLink} />
            </MessageFiles.Provider>
            {message.choices.length > 0 && (
              <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                {message.choices.map((choice, i) => (
                  <li key={i} className="rounded-sm border border-border px-2.5 py-1">
                    {choice}
                  </li>
                ))}
              </ul>
            )}
            {message.answer !== null && (
              <div className="mt-2 border-l-2 border-border-strong pl-3">
                <p className="m-0 text-ui-sm text-fg-muted">{W.yourAnswer}</p>
                <p className="m-0 whitespace-pre-wrap">{message.answer}</p>
              </div>
            )}
          </>
        ) : (
          <button type="button" onClick={() => setOpened(true)} className="block w-full truncate rounded-sm text-left text-fg-muted outline-accent hover:text-fg focus-visible:outline-2">
            {plainLine(previewLine(message.text, 200) ?? message.text)}
          </button>
        )}
        {message.open === 'sheet' && (
          <PageLink to={{ at: 'sheet', session: session.id }} navigate={navigate} className="mt-2 inline-block rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2">
            {W.toSheet}
          </PageLink>
        )}
        {message.open === 'session' && <p className="m-0 mt-2 text-ui-sm text-fg-muted">{W.waiting}</p>}
      </div>
      {/* the message's end: it is read once this has been on screen a second with the page in front */}
      <span data-message-end={message.id} aria-hidden className="block h-px" />
    </li>
  );
}

const SEEN_MS = 1_000;
const LOOK_MS = 250;

/** Tells which unread messages' ends have been on screen for a second in a visible, focused page. */
function useSeen(scroller: RefObject<HTMLDivElement | null>, messages: readonly ToldMessage[] | null, onSeen: (ids: string[]) => void) {
  const since = useRef(new Map<string, number>()); // each end on screen, and since when the person could see it
  const look = useEffectEvent(() => {
    const now = Date.now();
    if (document.visibilityState !== 'visible' || !document.hasFocus()) {
      for (const id of since.current.keys()) since.current.set(id, now);
      return;
    }
    const unread = new Set(messages?.flatMap((message) => (message.unread ? [message.id] : [])));
    const seen = [...since.current].flatMap(([id, at]) => (unread.has(id) && now - at >= SEEN_MS ? [id] : []));
    if (seen.length > 0) onSeen(seen);
  });
  useEffect(() => {
    const root = scroller.current;
    if (root === null || messages === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = target.getAttribute('data-message-end')!;
          if (!isIntersecting) since.current.delete(id);
          else if (!since.current.has(id)) since.current.set(id, Date.now());
        }
      },
      { root },
    );
    for (const end of root.querySelectorAll('[data-message-end]')) observer.observe(end);
    return () => observer.disconnect();
  }, [scroller, messages]);
  useEffect(() => {
    const timer = setInterval(() => look(), LOOK_MS);
    return () => clearInterval(timer);
  }, []);
}

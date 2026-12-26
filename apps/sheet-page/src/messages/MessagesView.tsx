// Messages on the page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): the shared view
// (src/renderer/src/messages/MessagesView.tsx) over this page's store, with what this page has of its own: the way to a
// question's sheet, a file a message links, and what a press of the session's name comes to with no MAWS to show it.
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { ToldMessage } from '@shared/messages/model';
import type { OpenAsk } from '@shared/sheet/asks';
import { Message } from '../../../../src/renderer/src/messages/Message';
import { MessageFileLink, MessageFiles } from '../../../../src/renderer/src/messages/MessageFileLink';
import { MessagesView as Shared } from '../../../../src/renderer/src/messages/MessagesView';
import { MESSAGE } from '../../../../src/renderer/src/messages/words';
import { whenOf } from '../../../../src/renderer/src/task-board/words';
import { MESSAGES as W } from '../copy';
import { PageLink } from '../frame/PageLink';
import type { Place } from '../route';
import type { MessagesStore } from './store';

const NO_ASKS: readonly OpenAsk[] = [];

/** `asks`: the open questions the sheet's page answers for a session whose sheet holds none of them. */
export function MessagesView({ store, asks = NO_ASKS, project, navigate }: { store: MessagesStore; asks?: readonly OpenAsk[]; project: string | null; navigate(place: Place): void }) {
  const { projects, trouble, shown: read, closedApp } = useSyncExternalStore(store.subscribe, store.state);
  const shown = useMemo(() => {
    if (read === null || read.messages === null || asks.length === 0) return read;
    const answered = ({ open, session, text }: ToldMessage) => open === 'session' && asks.some((ask) => ask.session === session.id && text.includes(ask.questions[0]!.question));
    return { ...read, messages: read.messages.map((message) => (answered(message) ? { ...message, open: 'sheet' as const } : message)) };
  }, [read, asks]);
  return (
    <Shared
      projects={projects}
      chosen={project}
      shown={shown}
      trouble={trouble === null ? null : W[trouble]}
      acts={store}
      none={{ what: W.none, note: W.noneNote }}
      link={(to, { children, ...given }) => (
        <PageLink to={{ at: 'messages', project: to }} navigate={navigate} {...given}>
          {children}
        </PageLink>
      )}
      told={(message, whole, now) => <Told message={message} whole={whole} closedApp={closedApp === message.id} now={now} store={store} navigate={navigate} />}
    />
  );
}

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

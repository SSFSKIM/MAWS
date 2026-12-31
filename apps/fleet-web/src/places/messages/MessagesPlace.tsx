// Messages (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 6): the local page's own view
// (src/renderer/src/messages/MessagesView.tsx) over every Mac's messages as the copy holds them (store.ts), with what is
// this page's own: which Mac a message is from, how old a sleeping one's copy is, where a question is answered, a
// reply on its way, and a file it links, which its Mac sends once it is pressed (files.ts). Under V6 a message's words are
// text: a diagram is its code, a file on a Mac that does not send one its name, and a session's name leads nowhere, since
// there is no MAWS here to open it.
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { INBOX_KIND } from '@shared/inbox-store/records';
import { copyBehind } from '@shared/store-host/host';
import type { MachineCopy } from '@shared/store-client/copy';
import { partCopyOf } from '@shared/store-client/parts';
import { STORE_KINDS } from 'org-protocol';
import { useNow } from '../../../../../src/renderer/src/app/use-now';
import { Message } from '../../../../../src/renderer/src/messages/Message';
import { useDraft } from '../../../../../src/renderer/src/messages/reply-desk';
import { MessageFileLink, MessageFiles } from '../../../../../src/renderer/src/messages/MessageFileLink';
import { MessagesView } from '../../../../../src/renderer/src/messages/MessagesView';
import { MESSAGE } from '../../../../../src/renderer/src/messages/words';
import { CopyAge } from '../../../../../src/renderer/src/sheet';
import { behindOf } from '../../../../../src/renderer/src/task-board/TaskList';
import { whenOf } from '../../../../../src/renderer/src/task-board/words';
import type { Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { PageLink } from '../../shell/link';
import { useWide } from '../../shell/wide';
import { sendsFiles, type HostedFiles } from './files';
import { stands, unsent, type HostedMessage, type HostedMessages, type SentReply } from './store';
import { HOSTED as W, sentWords } from './words';

const LINK = 'rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2';
const PRESS = 'flex h-7 pointer-coarse:h-11 items-center rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

export function MessagesPlace({ route }: { route: Route }) {
  const { copy, places: { messages, files } } = useShell();
  const project = route.at === 'messages' ? route.project : null;
  useEffect(() => {
    messages.show(project);
    return () => messages.show(null);
  }, [messages, project]);
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const { projects, shown, older, trouble } = useSyncExternalStore(messages.subscribe, messages.state);
  const syncs = (machine: MachineCopy, kind: string) => machine.store && partCopyOf(machine, kind).on;
  const many = machines.filter((machine) => syncs(machine, INBOX_KIND)).length > 1;
  const senders = new Set(machines.filter(sendsFiles).map(({ ref }) => ref));
  const sheets = new Set(machines.filter((machine) => syncs(machine, STORE_KINDS.question)).map(({ ref }) => ref));
  return (
    <div data-fleet-messages="" className="flex h-full min-h-0 flex-col">
      {projects !== null && <Macs machines={machines} />}
      <MessagesView
        projects={projects}
        chosen={project}
        shown={shown}
        trouble={trouble}
        acts={messages}
        none={{ what: W.none, note: W.noneNote }}
        link={(to, { children, ...given }) => (
          <PageLink to={{ at: 'messages', project: to }} {...given}>
            {children}
          </PageLink>
        )}
        told={(message, whole, now) => <Told message={message} whole={whole} mac={many} sheets={sheets.has(message.mac.ref)} files={senders.has(message.mac.ref) ? files : null} now={now} messages={messages} />}
        end={older.length > 0 && <p className="m-0 px-6 pb-10 text-center text-ui-sm text-fg-muted">{W.older(older.join(' and '))}</p>}
      />
    </div>
  );
}

/** What each Mac's own standing leaves the list short of: a sleeping one's copy is from then, and one that sends none has none here. */
function Macs({ machines }: { machines: readonly MachineCopy[] }) {
  const now = useNow();
  const lines = machines.flatMap((machine) => {
    const { ref, name, store, indexed } = machine;
    const copy = partCopyOf(machine, INBOX_KIND);
    if (!store || !indexed) return [];
    if (copy.gone) return [{ ref, text: W.gone(name) }];
    if (!copy.on) return [{ ref, text: W.off(name) }];
    return copyBehind(copy, now) ? [{ ref, ...behindOf(name, copy, now, 'list') }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-none flex-col gap-0.5 border-b border-border px-4 py-1.5">
      {lines.map(({ ref, ...line }) => (
        <CopyAge key={ref} mark="messages-mac" {...line} />
      ))}
    </div>
  );
}

function Told({ message, whole, mac, sheets, files, now, messages }: { message: HostedMessage; whole: boolean; mac: boolean; sheets: boolean; files: HostedFiles | null; now: number; messages: HostedMessages }) {
  const { open, sheet, sent, writingTo } = message;
  const { ref, name } = message.mac;
  const said = message.id.slice(ref.length + 1); // the message's own name
  const opener = useMemo(() => (files === null ? null : { open: (path: string, signal: AbortSignal) => files.open({ ref, name, message: said }, path, signal), waiting: W.getting(name) }), [files, ref, name, said]);
  const named = (title: string) => title || MESSAGE.untitled;
  const wide = useWide(); // narrow, a machine's name beside the session's leaves that no room
  const when = (at: string) => whenOf(at, now);
  return (
    <MessageFiles.Provider value={opener}>
      <Message
        message={message}
        whole={whole || sent.length > 0}
        when={when}
        replies={messages.replies}
        replyMax={message.replyMax}
        writingTo={writingTo === null ? undefined : { title: writingTo.title, ...(writingTo.moved && { note: W.moved(named(writingTo.title), named(message.session.title)) }) }}
        coming={message.coming}
        diagrams={false}
        fileLink={opener === null ? null : MessageFileLink}
        beside={mac && wide && <span className="flex-none text-ui-sm text-fg-faint">{message.mac.name}</span>}
        note={mac && !wide ? message.mac.name : undefined}
        foot={
          open !== null &&
          (sheet !== null && sheets ? (
            <PageLink to={{ at: 'sheet', machine: message.mac.ref, id: sheet, question: null }} className={`mt-2 inline-block ${LINK}`}>
              {W.toSheet}
            </PageLink>
          ) : (
            <p className="m-0 mt-2 text-ui-sm text-fg-muted">{W.answerOn(message.mac.name)}</p>
          ))
        }
        unworded={message.settled ? W.replyOn(message.mac.name) : undefined}
        mine={(key) => message.mine.has(key)}
        sent={sent.length === 0 ? undefined : sent.map((reply) => (
          <Sent key={reply.press} reply={reply} message={message} when={when} messages={messages} />
        ))}
      />
    </MessageFiles.Provider>
  );
}

/** A reply its message's head does not list yet, drawn from its press. */
function Sent({ reply, message, when, messages }: { reply: SentReply; message: HostedMessage; when(at: string): string; messages: HostedMessages }) {
  const { at, text, standing } = reply;
  const free = useDraft(messages.replies, message.id) === null && message.replyMax > 0; // the box can take its words
  return (
    <div data-reply-press={standing.is} className="mt-2 border-l-2 border-border-strong pl-3">
      <p className="m-0 text-ui-sm text-fg-muted">
        {sentWords(standing, message.mac.name)}
        {at !== null && (
          <>
            {' · '}
            <time dateTime={at}>{when(at)}</time>
          </>
        )}
      </p>
      {text !== null && <p className="m-0 break-words whitespace-pre-wrap">{text}</p>}
      <div className="-ml-2 flex">
        {standing.is === 'waiting' && !standing.handed && (
          <button type="button" onClick={() => messages.cancel(message, reply)} className={PRESS}>
            {W.cancel}
          </button>
        )}
        {standing.is === 'unknown' && (
          <button type="button" onClick={() => messages.again(reply)} className={PRESS}>
            {W.sendAgain}
          </button>
        )}
        {unsent(standing) && text !== null && free && (
          <button type="button" onClick={() => messages.rewrite(message, reply)} className={PRESS}>
            {W.rewrite}
          </button>
        )}
        {stands(standing) && (
          <button type="button" onClick={() => messages.dismiss(reply)} className={PRESS}>
            {W.dismiss}
          </button>
        )}
      </div>
    </div>
  );
}

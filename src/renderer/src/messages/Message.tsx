// One message of a session to the person, as every place that lists them draws it: the app's Inbox and the Messages page
// of the local page server, which bundles this file. It keeps no store: what it needs is handed to it, and what one place
// has and the other has not (a link to the question's sheet, a note under the name) stands in `note` and `foot`.
//
// `replies`: where the person can answer it, each with the words they are writing; a question that still waits is answered
// as a question and nowhere else.
//
// `whole`: drawn in full; else one line that opens where it stands, and opens by itself once the message is unread. Its end
// is a mark of its own, by which `useSeen` knows that the message was read to its end: one line has none.
import { useState, type ReactNode } from 'react';
import { REPLY_MAX, takesReply, type ToldMessage } from '@shared/messages/model';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { fullOf } from '../task-board/words';
import { PlainMessage, type FileLink } from '../transcript/view/markdown/PlainMessage';
import { repliedWords, Reply, Replies, type Mine, type WritingTo } from './Reply';
import { sendAgain, useDraft, type ReplyDesk } from './reply-desk';
import { MESSAGE as W } from './words';

export interface MessageProps {
  message: ToldMessage;
  whole: boolean;
  when(at: string): string; // how it says when something was said
  replies: ReplyDesk;
  onOpenSession?(): void; // a press of the session's name, which is plain words without one
  openTitle?: string; // what that press does
  beside?: ReactNode; // after the session's name: its project, where the list holds several
  note?: ReactNode; // under the name
  foot?: ReactNode; // after its words
  unworded?: string; // under a reply it lists without its words, why they are not here
  mine?: Mine; // which of the replies it lists without their words are the person's own
  sent?: ReactNode; // after the replies it lists: those of the person's that it does not list yet
  fileLink?: FileLink | null; // opens a file its words link; without one the link is its plain name
  diagrams?: boolean; // false: a diagram's fence is drawn as its code
  coming?: boolean; // its words are not here yet: it holds its place, has no end to be read to, and takes no reply
  replyMax?: number; // the longest reply it takes; 0: it takes none here
  writingTo?: WritingTo; // whom the reply being written goes to; its session where not given
  asked?: boolean; // its question stands elsewhere on the same page to be answered: its choices are not drawn twice
}

export function Message({ message, whole, when, replies, openTitle, onOpenSession, beside, note, foot, unworded, mine, sent, fileLink = null, diagrams, coming = false, replyMax = REPLY_MAX, writingTo, asked = false }: MessageProps) {
  const [opened, setOpened] = useState(false);
  const { session, kind, unread } = message;
  if (unread && !opened) setOpened(true); // and it stays so once read, under the person's eyes
  const draft = useDraft(replies, message.id);
  const open = !coming && (whole || opened || draft !== null);
  const takes = replyMax > 0 && takesReply(message);
  const name = `min-w-0 truncate rounded-sm ${whole || unread ? 'font-medium' : 'text-fg-muted'}`;
  return (
    <li data-message={message.id} data-unread={unread ? '' : undefined} className="flex min-w-0 flex-col gap-1.5 border-b border-border py-4 last:border-b-0">
      <div className="flex min-w-0 items-baseline gap-2">
        {/* its place is kept once the message is read, so the name beside it does not move */}
        <span role={unread ? 'img' : undefined} aria-label={unread ? W.unread : undefined} aria-hidden={unread ? undefined : true} className={`size-1.5 flex-none self-center rounded-full ${unread ? 'bg-accent' : 'bg-transparent'}`} />
        {onOpenSession === undefined ? (
          <span className={name}>{session.title || W.untitled}</span>
        ) : (
          <button type="button" title={openTitle} onClick={onOpenSession} className={`${name} outline-accent hover:underline focus-visible:outline-2`}>
            {session.title || W.untitled}
          </button>
        )}
        {kind === 'question' && <span className="transcript-badge flex-none">{W.question}</span>}
        {beside}
        {!open && message.replies !== undefined && <span className="flex-none text-ui-sm text-fg-faint">{repliedWords(message.replies, mine)}</span>}
        <time dateTime={message.at} title={fullOf(message.at)} className="ml-auto flex-none pl-2 text-ui-sm text-fg-muted tabular-nums">
          {when(message.at)}
        </time>
      </div>
      {note !== undefined && <div className="pl-3.5 text-ui-sm text-fg-muted">{note}</div>}
      <div className="min-w-0 pl-3.5">
        {coming ? (
          <span role="status" aria-label={W.coming} className={`block rounded-sm bg-bg-hover ${whole ? 'h-16' : 'h-5'}`} />
        ) : open ? (
          <>
            <PlainMessage text={message.text} fileLink={fileLink} diagrams={diagrams} />
            {!asked && message.choices.length > 0 && (
              // read here, taken where the question is answered: a plain list, with nothing of a button about it
              <ul className="m-0 mt-2 flex list-disc flex-col gap-1 pl-5 marker:text-fg-faint">
                {message.choices.map((choice, i) => (
                  <li key={i}>{choice}</li>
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
        {foot}
        {open && message.replies !== undefined && <Replies replies={message.replies} when={when} unworded={unworded} mine={mine} onAgain={takes && draft === null && sent === undefined ? (text) => sendAgain(replies, message.id, text) : undefined} />}
        {open && sent}
        {open && takes && <Reply message={message} max={replyMax} draft={draft} desk={replies} to={writingTo} />}
      </div>
      {open && <span data-message-end={message.id} aria-hidden className="block h-px" />}
    </li>
  );
}

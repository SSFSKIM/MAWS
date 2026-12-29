// Under a message, wherever it is listed: what the person replied, and where they write another.
import { useEffect, useRef } from 'react';
import type { ToldMessage, ToldReply } from '@shared/messages/model';
import type { Draft, ReplyDesk } from './reply-desk';
import { MESSAGE as W } from './words';

/** Whether a reply is known here by its key as the person's own. */
export type Mine = (key: string) => boolean;

/** A reply that never arrived and was not sent again since: the same words later, or, where its words are not here, any. */
const isLost = (replies: readonly ToldReply[], { undelivered, text }: ToldReply, i: number): boolean =>
  undelivered === true && !replies.slice(i + 1).some((later) => text === '' || later.text.trim() === text.trim());

/** What is said of these replies in a word: the person's own only where the words are here, which are the replier's
 * alone, or their own press shows it. */
export function repliedWords(replies: readonly ToldReply[], mine?: Mine): string {
  const lost = replies.find((reply, i) => isLost(replies, reply, i));
  if (lost !== undefined) return lost.text !== '' || mine?.(lost.key) === true ? W.replyFailed : W.someReplyFailed;
  const sent = replies.filter(({ state }) => state !== 'unsure');
  const yours = (sent.length > 0 ? sent : replies).some(({ key, text }) => text !== '' || mine?.(key) === true);
  return sent.length > 0 ? (yours ? W.replied : W.someReplied) : yours ? W.replyUnsure : W.someReplyUnsure;
}

/** `onAgain`: sends the words of one that never arrived again, as another reply. */
export function Replies({ replies, when, unworded, mine, onAgain }: { replies: readonly ToldReply[]; when(at: string): string; unworded?: string; mine?: Mine; onAgain?(text: string): void }) {
  return replies.map((reply, i) => {
    const { key, at, text, state, why, undelivered = false } = reply;
    return (
      <div key={key} data-reply={undelivered ? 'undelivered' : state} className="mt-2 border-l-2 border-border-strong pl-3">
        <p className={`m-0 text-ui-sm ${undelivered ? 'text-warning' : 'text-fg-muted'}`}>
          {repliedWords([reply], mine)} · <time dateTime={at}>{when(at)}</time>
        </p>
        {text !== '' ? <p className="m-0 break-words whitespace-pre-wrap">{text}</p> : unworded !== undefined && <p className="m-0 text-ui-sm text-fg-muted">{unworded}</p>}
        {state === 'held' && why !== null && <p className="m-0 text-ui-sm text-fg-muted">{W.held(why)}</p>}
        {undelivered && why !== null && <p className="m-0 text-ui-sm text-fg-muted">{why}</p>}
        {isLost(replies, reply, i) && text !== '' && onAgain !== undefined && (
          <button type="button" onClick={() => onAgain(text)} className="-ml-2 flex h-7 pointer-coarse:h-11 items-center rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
            {W.sendAgain}
          </button>
        )}
      </div>
    );
  });
}

/** Whom a reply being written goes to, where that can be another than the message's session as it is shown. */
export interface WritingTo { title: string; note?: string }

export function Reply({ message: { id, session }, max, draft, desk, to = session }: { message: ToldMessage; max: number; draft: Draft | null; desk: ReplyDesk; to?: WritingTo }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false); // the box opened, or closed, by a press here: only then does the focus follow it
  const writing = draft !== null;
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (writing ? field.current : button.current)?.focus({ preventScroll: !writing });
  }, [writing]);
  if (draft === null)
    return (
      <button
        ref={button}
        type="button"
        onClick={() => {
          pressed.current = true;
          desk.begin(id);
        }}
        className="mt-1.5 -ml-2 flex h-7 pointer-coarse:h-11 items-center rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
      >
        {W.reply}
      </button>
    );
  const { text, sending, trouble } = draft;
  const cancel = () => {
    pressed.current = true;
    desk.cancel(id);
  };
  return (
    <div data-reply-box="" className="mt-2 flex flex-col gap-1.5">
      <textarea
        ref={field}
        aria-label={W.replyTo(to.title || W.untitled)}
        placeholder={W.replyPlaceholder}
        value={text}
        rows={3}
        maxLength={max}
        disabled={sending}
        onChange={(event) => desk.write(id, event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            desk.send(id);
          } else if (event.key === 'Escape' && text.trim() === '') {
            event.stopPropagation();
            cancel();
          }
        }}
        className="w-full resize-y rounded-sm border border-border-strong bg-bg px-2 py-1.5 text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
      />
      {to.note !== undefined && <p className="m-0 text-ui-sm text-fg-muted">{to.note}</p>}
      {trouble !== null && (
        <p role="alert" className="m-0 text-ui-sm text-warning">
          {trouble === 'unsure' ? W.noAnswer : trouble === 'changed' ? W.noAnswerChanged : W.notSent(trouble.why)}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <button type="button" disabled={sending || text.trim() === ''} title="⌘↩" onClick={() => desk.send(id)} className="rounded-sm border border-fg bg-fg px-2.5 py-1 pointer-coarse:min-h-11 whitespace-nowrap text-bg outline-accent hover:bg-fg-muted focus-visible:outline-2 disabled:border-fg-faint disabled:bg-fg-faint">
          {sending ? W.sending : W.send}
        </button>
        <button type="button" disabled={sending} onClick={cancel} className="rounded-sm px-2.5 py-1 pointer-coarse:min-h-11 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent">
          {W.cancel}
        </button>
      </div>
    </div>
  );
}

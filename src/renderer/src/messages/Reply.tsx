// Under a message, wherever it is listed: what the person replied, and where they write another.
import { useEffect, useRef } from 'react';
import type { ToldMessage, ToldReply } from '@shared/messages/model';
import type { Draft, ReplyDesk } from './reply-desk';
import { MESSAGE as W } from './words';

export function Replies({ replies, when, unworded }: { replies: readonly ToldReply[]; when(at: string): string; unworded?: string }) {
  return replies.map(({ key, at, text, state, why }) => (
    <div key={key} data-reply={state} className="mt-2 border-l-2 border-border-strong pl-3">
      <p className="m-0 text-ui-sm text-fg-muted">
        {state === 'unsure' ? W.replyUnsure : W.replied} · <time dateTime={at}>{when(at)}</time>
      </p>
      {text !== '' ? <p className="m-0 break-words whitespace-pre-wrap">{text}</p> : unworded !== undefined && <p className="m-0 text-ui-sm text-fg-muted">{unworded}</p>}
      {state === 'held' && why !== null && <p className="m-0 text-ui-sm text-fg-muted">{W.held(why)}</p>}
    </div>
  ));
}

export function Reply({ message: { id, session }, max, draft, desk }: { message: ToldMessage; max: number; draft: Draft | null; desk: ReplyDesk }) {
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
        aria-label={W.replyTo(session.title || W.untitled)}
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

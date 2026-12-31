// The reply on a row's hover card, of a session here or on another machine, open or not: the field the status over Fleet has
// too (`projects/reply.ts`), whose words are kept by session, so closing the card mid-send keeps both, and a reopened card
// shows the send still out (no second one).
import type { AppSessionId } from '@shared/graph/ids';
import { IntentLines } from '../intents/IntentLines'; // RW6
import { putBackReply, sendReply, useReply, useReplyTold, writeReply } from '../projects/reply';
import { useFollowWhileTyping } from '../projects/reply-follow'; // RW10 G3

export interface QuickReplyState {
  value: string;
  setValue(value: string): void;
  sending: boolean;
  message: { text: string; failed: boolean } | null;
  submit(): void;
}

export function useQuickReply(appSessionId: AppSessionId): QuickReplyState {
  const { value, sending } = useReply(appSessionId);
  const told = useReplyTold(appSessionId);
  const submit = async () => {
    if (sending || !value.trim()) return;
    await sendReply(appSessionId);
  };
  return { value, setValue: (next) => writeReply(appSessionId, next), sending, message: told === null ? null : { text: told.text, failed: told.as === 'failed' }, submit: () => void submit() };
}

export function QuickReply({ id, title, reply }: { id: AppSessionId; title: string; reply: QuickReplyState }) {
  const { value, sending, message } = reply;
  const follow = useFollowWhileTyping(id);
  return <>
    <IntentLines repliesOnly appSessionId={id} give={(text) => putBackReply(id, text)} />
    <form {...follow} onSubmit={(event) => { event.preventDefault(); reply.submit(); }} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1 rounded-sm bg-bg-hover px-2 py-1">
        <input aria-label={`Reply to ${title}`} placeholder="Reply…" value={value} readOnly={sending}
          onChange={(event) => reply.setValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }}
          className="min-w-0 flex-1 bg-transparent py-1 text-ui text-fg outline-accent focus-visible:outline-2" />
        <button type="submit" aria-label="Send reply" disabled={sending || !value.trim()}
          className="rounded-sm px-1.5 py-1 text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint">↵</button>
      </div>
      {message && <p role={message.failed ? 'alert' : 'status'} className={`m-0 pt-1 ${message.failed ? 'text-danger' : 'text-fg-muted'}`}>{message.text}</p>}
    </form>
  </>;
}

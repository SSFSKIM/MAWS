// The reply on a row's hover card, of a session here or on another machine, open or not: the field the status over Fleet has
// too (`projects/reply.ts`), whose words are kept by session, so closing the card mid-send keeps both, and a reopened card
// shows the send still out (no second one).
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { IntentLines, useSaidOf } from '../intents/IntentLines'; // RW6
import { putBackReply, sendReply, useReply, writeReply } from '../projects/reply';
import { useFollowWhileTyping } from '../projects/reply-follow'; // RW10 G3

export interface QuickReplyState {
  value: string;
  setValue(value: string): void;
  sending: boolean;
  message: { text: string; failed: boolean } | null;
  intent: string | null; // RW6: the reply whose line in the session has the words, and says the rest
  submit(): void;
}

export function useQuickReply(appSessionId: AppSessionId): QuickReplyState {
  const { value, sending, told } = useReply(appSessionId);
  const [intent, setIntent] = useState<string | null>(null);
  const submit = async () => {
    if (sending || !value.trim()) return;
    setIntent(null);
    setIntent(await sendReply(appSessionId));
  };
  return { value, setValue: (next) => writeReply(appSessionId, next), sending, message: told === null ? null : { text: told.text, failed: told.as === 'failed' }, intent, submit: () => void submit() };
}

export function QuickReply({ id, title, reply }: { id: AppSessionId; title: string; reply: QuickReplyState }) {
  const { value, sending } = reply;
  const follow = useFollowWhileTyping(id);
  const end = useSaidOf(reply.intent);
  const message = reply.intent === null ? reply.message : end === 'landed' ? { text: 'Sent', failed: false } : null;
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

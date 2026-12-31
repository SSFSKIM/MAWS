// The reply under a session's status, and the lines of the messages that are not in it yet. Where nothing here can
// send to the session, it says who holds it instead.
import type { AppSessionId } from '@shared/graph/ids';
import { IntentLines } from '../intents/IntentLines'; // RW6
import { useMachineMark } from '../app/machine-mark';
import { heldWords, useSessionControls } from '../session/controls/controls-for';
import { NamedGlyph } from '../ui/glyph';
import { STATUS } from './copy';
import { SendIcon } from './icons';
import { useFollowWhileTyping, useHeldToReply, useOpenToReply } from './reply-follow';
import { putBackReply, sendReply, useReply, useReplyTold, writeReply } from './reply';

const LOOK = { said: 'text-fg-muted', failed: 'text-danger' } as const;

export function ReplyField(props: { id: AppSessionId; title: string; waits: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <Field key={props.id} {...props} />
      <IntentLines away appSessionId={props.id} give={(text) => putBackReply(props.id, text)} />
    </div>
  );
}

function Field({ id, title, waits }: { id: AppSessionId; title: string; waits: boolean }) {
  const { value, sending } = useReply(id);
  const told = useReplyTold(id);
  const controls = useSessionControls(id);
  const send = controls?.capability('send') ?? null;
  const open = useOpenToReply(id); // another machine's session: it is followed once the field has the keyboard (./reply-follow.ts)
  const follow = useFollowWhileTyping(id);
  const machine = useMachineMark(id);
  const writing = useHeldToReply(id); // what is found out of the session once it is followed never takes the field from under the hands
  const why = open ? (machine.offline ? machine.words : null) : send === null ? STATUS.noReply(heldWords(id), waits) : send.available ? null : send.reason;
  if (why !== null && !writing) return <p className="m-0 text-ui-sm text-fg-muted">{why}</p>;
  return (
    <form
      {...follow}
      onSubmit={(event) => {
        event.preventDefault();
        void sendReply(id);
      }}
    >
      <div className="flex items-end gap-1 rounded-md border border-border-strong bg-bg-raised py-1 pr-1 pl-2.5 focus-within:border-focus">
        <textarea
          rows={1}
          value={value}
          readOnly={sending}
          aria-label={STATUS.replyTo(title)}
          placeholder={STATUS.reply}
          onChange={(event) => writeReply(id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void sendReply(id);
          }}
          className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none self-center bg-transparent text-ui text-fg outline-none placeholder:text-fg-faint"
        />
        <NamedGlyph label={STATUS.send} shortcut="↩" type="submit" unavailable={value.trim() === '' ? STATUS.nothing : null}><SendIcon /></NamedGlyph>
      </div>
      {why !== null && told === null && <p role="status" className="m-0 pt-1 text-ui-sm text-fg-muted">{why}</p>}
      {told !== null && <p role={told.as === 'said' ? 'status' : 'alert'} className={`m-0 pt-1 text-ui-sm ${LOOK[told.as]}`}>{told.text}</p>}
    </form>
  );
}

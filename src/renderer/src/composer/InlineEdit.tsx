// The bubble edited in place (W3, B6; charter line 134 and §5.3 as amended 2026-10-01; Codex's pattern, shot 13): C7
// registers `BubbleEdit` with C6, which renders it around every user bubble; for the bubble its session is editing it
// shows an editor in the bubble's place, the text as typed with its pasted placeholders, Cancel, Fork (with C10's
// provider, for an edit) and Send. Send rewinds this session to that message and resends; a prompt a hook blocked is
// sent as a new message. P2-A (2026-10-09): on a session with no ready process Send starts it first and says so.
// The resubmit's states read on the editor's own line (`resubmit-seam.ts` drives them); once the
// rewind hid the bubble with its turn and the resend still waits, `ResubmitLine` carries Send or Retry in the composer's
// dock. ⌘Enter sends, Esc cancels. Nothing is pulled into the composer.
import { AlertDialog } from 'radix-ui';
import { useEffect, useRef, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { availabilityRefusal, useAvailability } from '../sessions/availability'; // P2-A
import { useForkUnavailable } from '../lane-b/remote-unavailable'; // the UX wave, U9
import { inlineEditOf, resubmitRecordOf, setInlineText, useComposerStore, type InlineEdit, type Resubmit } from '../stores/composer';
import { useSessions } from '../stores/sessions';
import { Backdrop } from '../sessions/scrim'; // board 523 (U11a): the one scrim
import type { UserRow } from './edit-prefill';
import { INLINE_EDIT_LINE } from './inline-edit-copy';
import { CloseIcon } from '../ui/icons';
import { Tip, UNAVAILABLE_LOOK, unavailableClickProps } from '../ui/tip';
import { cancelInlineEdit, cancelRewind, confirmRewind, forkInlineEdit, keepEditing, resubmitProvider, rewindAgain, sendInlineEdit } from './resubmit-seam';
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

const BUTTON = 'rounded-sm px-2 py-0.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';
// The tooltips of the edit's buttons, which keyboard focus opens (board ticket 815)
const FORK_TIP = 'Send this in a forked session; this one stays as it is';
const SEND_TIP = { edit: 'Rewinds this session to here and sends · ⌘Enter', blocked: 'Sends it as a new message · ⌘Enter' } as const;
const LEAVE = 'Leave the edit';
const LEAVE_HELP = 'your edited text goes into the composer';
const PRIMARY = 'rounded-sm bg-accent px-2.5 py-0.5 text-ui-sm text-bg outline-accent hover:opacity-90 focus-visible:outline-2 disabled:bg-bg-active disabled:text-fg-faint';

export const BUSY_REASON = 'Wait for the turn to end, or stop it first';
export const NOT_STARTABLE = 'The session is not running'; // P2-A: a session with no record cannot be started from here

// What the resubmit's line says in each state; `warn` states read in the warning tone; null at rest.
// P2-A: `starting` while the session the edit resubmits to is started first. The word cut (C122): the waits in a word.
function lineCopy({ state, exited, sendFailed, sending }: Resubmit, starting = false): { text: string; warn: boolean } | null {
  if (sending && starting) return { text: INLINE_EDIT_LINE.starting, warn: false };
  if (sending) return { text: INLINE_EDIT_LINE.sending, warn: false };
  switch (state) {
    case 'rewinding':
      return { text: INLINE_EDIT_LINE.rewinding, warn: false };
    case 'rewind_uncertain':
      return { text: INLINE_EDIT_LINE.rewindUncertain, warn: true };
    case 'rewind_unresolved':
      return { text: INLINE_EDIT_LINE.rewindUnresolved, warn: true };
    case 'rewound_awaiting_send':
      return sendFailed ? { text: INLINE_EDIT_LINE.notSent, warn: true } : { text: INLINE_EDIT_LINE.awaitingSend, warn: false };
    default:
      return exited ? { text: INLINE_EDIT_LINE.exited, warn: true } : null;
  }
}

// Around every user bubble: the editor for the one its session edits, else the bubble itself.
export function BubbleEdit({ storeKey, row, children, client = ipc }: { storeKey: string; row: UserRow; children: ReactNode; client?: MawsBridge }) {
  const appSessionId = storeKey as AppSessionId;
  const edit = useComposerStore((s) => inlineEditOf(s, appSessionId));
  if (!edit || row.messageUuid === null || edit.messageUuid !== row.messageUuid) return children;
  return <InlineEditor appSessionId={appSessionId} edit={edit} client={client} />;
}

function InlineEditor({ appSessionId, edit, client }: { appSessionId: AppSessionId; edit: InlineEdit; client: MawsBridge }) {
  const resubmit = useComposerStore((s) => resubmitRecordOf(s, appSessionId));
  const status = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId) ?? null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  // P2-A start (2026-10-09; the execution document §5.6): a session with no ready process is started by Send; only a
  // terminal or job holding it, an archive, or no record keeps Send closed. Busy is a ready process's: an exit keeps the
  // engine's last `engineState` (a crash mid-turn leaves `running`), which closes nothing.
  const ready = status?.process === 'ready';
  const busy = ready && (status.turn !== null || status.engineState === 'running');
  const locked = resubmit.sending || resubmit.state === 'rewinding' || resubmit.state === 'rewind_uncertain';
  const startingHere = resubmit.sending && !ready; // the edit is starting its session: Cancel may leave it
  const availability = useAvailability(appSessionId);
  const holder = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId)?.holder ?? null);
  const notStartable = ready ? null : availabilityRefusal(availability, holder, NOT_STARTABLE);
  const why = notStartable ?? (edit.kind === 'edit' && busy ? BUSY_REASON : null);
  // P2-A end
  const empty = edit.text.trim() === '' && edit.images.length === 0;
  const fork = edit.kind === 'edit' && resubmitProvider() !== null;
  const sendTip = SEND_TIP[edit.kind];
  const forkUnavailable = useForkUnavailable(appSessionId); // the UX wave, U9: a fork on another machine that can't work there
  const line = lineCopy(resubmit, !ready);
  const send = () => !locked && why === null && !empty && void sendInlineEdit(client, appSessionId);

  return (
    <section aria-label="Edit your message" data-inline-edit={resubmit.state} className="flex w-full min-w-0 flex-col gap-2 rounded-2xl bg-bg-raised p-3 shadow-composer">
      <textarea
        ref={field}
        aria-label="Edited message"
        value={edit.text}
        readOnly={locked}
        rows={1}
        onChange={(event) => setInlineText(appSessionId, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            cancelInlineEdit(appSessionId);
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
        className="max-h-[40vh] min-h-11 w-full resize-none bg-transparent text-prose leading-[var(--lh-prose)] text-fg outline-none field-sizing-content read-only:text-fg-muted"
      />
      {edit.images.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {edit.images.map((image, i) => (
            <span key={i} className="rounded-sm border border-border px-1.5 text-ui-sm text-fg-muted">
              {image.name}
            </span>
          ))}
        </div>
      )}
      {line && (
        <p role="status" className={`m-0 text-ui-sm ${line.warn ? 'text-warning' : 'text-fg-muted'}`}>
          {line.text}
        </p>
      )}
      <div className="flex items-center justify-end gap-1">
        {resubmit.state === 'rewind_unresolved' ? (
          <>
            <button type="button" className={BUTTON} disabled={locked} onClick={() => void rewindAgain(client, appSessionId)}>
              Rewind again
            </button>
            <button type="button" className={BUTTON} disabled={locked} onClick={() => void sendInlineEdit(client, appSessionId, 'without_rewinding')}>
              Send without rewinding
            </button>
            <button type="button" className={BUTTON} disabled={locked} onClick={() => keepEditing(appSessionId)}>
              Keep editing
            </button>
          </>
        ) : (
          <>
            {why !== null && <span className="mr-auto text-ui-sm text-fg-muted">{why}</span>}
            <button type="button" className={BUTTON} disabled={locked && !startingHere} onClick={() => cancelInlineEdit(appSessionId)}>
              Cancel
            </button>
            {fork && (
              // board ticket 815: greyed by another machine, it keeps Tab and says why; its helper sentence otherwise
              <Tip content={forkUnavailable ?? FORK_TIP} description={forkUnavailable ?? FORK_TIP} {...unavailableClickProps(forkUnavailable)}>
                <button type="button" className={`${BUTTON} ${UNAVAILABLE_LOOK}`} disabled={forkUnavailable === null && (locked || status?.process !== 'ready' || empty)} onClick={() => void forkInlineEdit(client, appSessionId)}>
                  Fork
                </button>
              </Tip>
            )}
            <Tip content={sendTip} description={sendTip}>
              <button type="button" className={PRIMARY} disabled={locked || why !== null || empty} onClick={send}>
                Send
              </button>
            </Tip>
          </>
        )}
      </div>
      {resubmit.state === 'confirming' && <RewindConfirm onConfirm={() => void confirmRewind(client, appSessionId)} onCancel={() => cancelRewind(appSessionId)} />}
    </section>
  );
}

// Asked when a turn began after the edit did: the rewind discards it too.
function RewindConfirm({ onConfirm, onCancel }: { onConfirm(): void; onCancel(): void }) {
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay asChild>
          <Backdrop className="fixed inset-0 z-40" />
        </AlertDialog.Overlay>
        <AlertDialog.Content className="fixed top-[24%] left-1/2 z-50 flex w-[min(440px,90vw)] -translate-x-1/2 flex-col gap-3 rounded-lg border border-border-strong bg-bg-overlay p-4 text-ui text-fg">
          <AlertDialog.Title className="m-0 text-ui font-semibold">Rewind past a newer turn?</AlertDialog.Title>
          <AlertDialog.Description className="m-0 text-fg-muted">A newer turn started after you began editing. Rewinding discards it too. Rewind anyway?</AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel className="rounded-sm border border-border px-2 py-0.5 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">Cancel</AlertDialog.Cancel>
            <AlertDialog.Action className="rounded-sm bg-accent px-2 py-0.5 text-bg outline-accent hover:opacity-90 focus-visible:outline-2" onClick={onConfirm}>
              Rewind anyway
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

// The composer dock's line once the rewind hid the edited bubble and the resend still waits: Send (a late-confirmed
// rewind, the human's decision) or Retry (a failed send, never another rewind); × puts the text in the composer instead.
// Both hold while the send is with the host.
export function ResubmitLine({ resubmit, onSend, onLeave }: { resubmit: Resubmit; onSend(): void; onLeave(): void }) {
  const line = lineCopy(resubmit);
  return (
    <div data-edit-mode={resubmit.state} className={`flex w-full min-w-0 items-center gap-1 rounded-md border-l-2 bg-bg-raised px-2.5 py-1 text-ui-sm ${line?.warn ? 'border-warning' : 'border-accent'}`}>
      <span role="status" className={`min-w-0 flex-1 truncate ${line?.warn ? 'text-warning' : 'text-fg-muted'}`}>
        {line?.text}
      </span>
      <button type="button" className={BUTTON} disabled={resubmit.sending} onClick={onSend}>
        {resubmit.sendFailed ? 'Retry' : 'Send'}
      </button>
      <Tip content={`${LEAVE} · ${LEAVE_HELP}`} description={LEAVE_HELP}>
        <button type="button" aria-label={LEAVE} className={`${BUTTON} inline-flex min-h-6 items-center justify-center`} disabled={resubmit.sending} onClick={onLeave}>
          <CloseIcon className="size-4" />
        </button>
      </Tip>
    </div>
  );
}

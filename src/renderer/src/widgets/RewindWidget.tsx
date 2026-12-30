// `/rewind`, and Esc Esc on an empty composer while no turn runs (W3, B7; charter §5.4 as amended 2026-10-01): the
// terminal's rewind picker as a floating dialog. The session's own messages, newest first (the transcript's human
// prompts), and what to rewind to before the chosen one: the conversation (`session.rewind`, with the newest message
// the transcript shows as the seen cursor, pass2/rewind seq 41-42), its files (`session.rewindFiles`, the file
// checkpoint, pass3/rewind-files seq 141-142), or both (`session.rewind` with `files`). Files only while the session
// checkpoints them: without it `rewind_files` answers "File rewinding is not enabled." (pass2/rewind seq 38). After a
// conversation rewind the composer holds the engine's `prefillText`, the chosen message's text, as the Edit path does;
// the transcript hides the rewound turns from C3's boundary. Nothing is issued while a turn runs. UX wave U5a (Decision
// Log 49): a message of several comments is a target too, and a rewind onto it leaves the composer as it is, since its
// `prefillText` is MAWS's framed comments, never what the person typed. The word cut (P648, P650): "Nothing to rewind to"
// with nothing sent, and with checkpointing off no sentence under the segment: Files and Both are greyed and still in the
// keyboard, the reason their tooltip and description.
import { useEffect, useState } from 'react';
import { formatClock } from '@shared/app/date-format';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { prefillComposer } from '../composer';
import { isOwnPrompt, newestUserUuid, type UserRow } from '../composer/edit-prefill';
import { typedFromRowText } from '../composer/editor/recall';
import { ipc } from '../ipc/client';
import { useHeldInPart } from '../lane-b/EarlierNote'; // RW10 G13
import { readEarlier } from '../lane-b/open-launch';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore, type Row } from '../transcript';
import { factRowsOf } from '../stores/transcript'; // RW5
import { REWIND, WIDGET_TITLE } from './copy';
import { useDormant } from './read';
import { WidgetFrame } from './WidgetFrame';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';

type What = 'conversation' | 'files' | 'both';
const WHAT: readonly What[] = ['conversation', 'files', 'both'];
const NO_ROWS: readonly unknown[] = [];

// The human's own prompts, newest first.
function rewindTargets(rows: readonly { kind: string }[]): (UserRow & { messageUuid: MessageUuid })[] {
  return (rows as Row[]).filter((r): r is UserRow & { messageUuid: MessageUuid } => isOwnPrompt(r) && !r.pending).reverse();
}

// RW10 G13: of a launch this window holds from a place on, the rest of it is read while the picker is open. How that goes:
// null once all of it is here.
function useEarlierPrompts(appSessionId: AppSessionId): { again: (() => void) | null } | null {
  const inPart = useHeldInPart(appSessionId);
  const [tries, setTries] = useState({ n: 0, failed: false });
  useEffect(() => {
    if (!inPart) return;
    let over = false;
    void readEarlier(ipc, appSessionId, () => over).catch(() => void (over || setTries(({ n }) => ({ n, failed: true }))));
    return () => void (over = true);
  }, [appSessionId, inPart, tries.n]);
  return inPart ? { again: tries.failed ? () => setTries(({ n }) => ({ n: n + 1, failed: false })) : null } : null;
}

export function RewindWidget({ appSessionId, close }: { appSessionId: AppSessionId; args: string; close(): void }) {
  const status = useSessions((s) => s.engine.get(appSessionId) ?? null);
  const dormant = useDormant(appSessionId); // P2-A: a rewind needs the engine; Load now starts it
  const rows = useTranscriptStore((s) => (factRowsOf(s.entries[appSessionId]) ?? NO_ROWS) as readonly { kind: string }[]); // RW5: every prompt of the launch, those above the first row drawn too
  const targets = rewindTargets(rows);
  const earlier = useEarlierPrompts(appSessionId);
  const [picked, pick] = useState<MessageUuid | null>(null);
  const [what, setWhat] = useState<What>('conversation');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const target = targets.find((t) => t.messageUuid === picked) ?? targets[0] ?? null;
  const checkpointing = status?.fileCheckpointing ?? false;
  const running = status !== null && (status.turn !== null || status.engineState === 'running');
  const why = running ? REWIND.busy : null;

  const rewind = async () => {
    if (!target || busy || why !== null) return;
    setBusy(true);
    setRefusal(null);
    try {
      if (what === 'files') {
        const result = await ipc.invoke('session.rewindFiles', { appSessionId, userMessageUuid: target.messageUuid, dryRun: false });
        if (!result.ok) return setRefusal(result.error.message);
        if (!result.value.ok) return setRefusal(result.value.message ?? REWIND.filesRefused);
        toast({ level: 'info', text: REWIND.filesDone, actions: [], dismissible: true });
        return close();
      }
      const lastSeen = newestUserUuid((factRowsOf(useTranscriptStore.getState().entries[appSessionId]) ?? []) as UserRow[]) ?? target.messageUuid;
      const result = await ipc.invoke('session.rewind', { appSessionId, targetMessageUuid: target.messageUuid, lastSeenMessageUuid: lastSeen, files: what === 'both' });
      if (!result.ok) return setRefusal(result.error.message);
      if (!result.value.rewound) return setRefusal(REWIND.refused(result.value.reason ?? result.value.error ?? REWIND.noReason));
      if (result.value.prefillText !== null && target.editable) prefillComposer(appSessionId, { text: typedFromRowText(result.value.prefillText) }); // UX wave U5a; U1c: as typed
      const files = result.value.files;
      if (files !== null && !files.canRewind) toast({ level: 'warning', text: REWIND.filesNotRestored(files.error ?? REWIND.noReason), actions: [], dismissible: true });
      close();
    } finally {
      setBusy(false);
    }
  };

  return (
    <WidgetFrame appSessionId={appSessionId} title={WIDGET_TITLE.rewind} command="rewind" state={dormant?.state ?? 'ready'} error={dormant?.words ?? null} close={close}>
      <div className="flex flex-col gap-3">
        {targets.length === 0 && earlier === null ? (
          <p className="m-0 text-fg-muted">{REWIND.none}</p>
        ) : (
          <div role="radiogroup" aria-label={REWIND.messages} className="flex max-h-72 flex-col overflow-y-auto">
            {targets.map((row) => (
              <button
                key={row.messageUuid}
                type="button"
                role="radio"
                aria-checked={row.messageUuid === target?.messageUuid}
                onClick={() => pick(row.messageUuid)}
                className="flex w-full min-w-0 items-baseline gap-3 rounded-sm px-2 py-1 text-left outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-checked:bg-bg-active"
              >
                <span className="min-w-0 flex-1 truncate">{typedFromRowText(row.text).split('\n')[0]}</span>
                <span className="shrink-0 text-ui-sm text-fg-faint">{formatClock(Date.parse(row.at))}</span>
              </button>
            ))}
          </div>
        )}
        {earlier !== null && (
          <p role="status" className="m-0 flex items-center gap-1.5 text-ui-sm text-fg-muted">
            {earlier.again === null ? REWIND.earlier : REWIND.earlierFailed}
            {earlier.again !== null && <button type="button" onClick={earlier.again} className="rounded-sm px-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">{REWIND.retry}</button>}
          </p>
        )}
        <div role="radiogroup" aria-label={REWIND.what} className="flex gap-1">
          {WHAT.map((option) => {
            const off = option !== 'conversation' && !checkpointing;
            return (
              <UnavailableButton key={option} reason={off ? REWIND.noCheckpoints : null}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={option === what}
                  onClick={() => setWhat(option)}
                  className={`flex-1 rounded-sm border border-border px-2 py-0.5 text-ui-sm outline-accent hover:bg-bg-hover focus-visible:outline-2 aria-checked:bg-bg-active ${UNAVAILABLE_LOOK}`}
                >
                  {REWIND.option[option]}
                </button>
              </UnavailableButton>
            );
          })}
        </div>
        <p className="m-0 text-ui-sm text-fg-muted">{REWIND.consequence}</p>
        <div className="flex items-center justify-end gap-2">
          {why !== null && <span className="mr-auto text-ui-sm text-fg-muted">{why}</span>}
          <button
            type="button"
            disabled={busy || target === null || why !== null}
            onClick={() => void rewind()}
            className="rounded-sm bg-accent px-2 py-0.5 text-ui-sm text-bg outline-accent focus-visible:outline-2 disabled:bg-bg-active disabled:text-fg-faint"
          >
            {REWIND.rewind}
          </button>
        </div>
        {refusal && (
          <p role="alert" className="m-0 text-ui-sm text-danger">
            {refusal}
          </p>
        )}
      </div>
    </WidgetFrame>
  );
}

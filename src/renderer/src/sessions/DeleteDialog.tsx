// Delete conversation, a small confirmation sheet (D-20; mockup 05 vignette 07 for the copy): the title, the directory,
// what moves to the Trash (the transcript, its subagent transcripts, its recordings, from `session.deletions.preview`,
// which also names the store they move from: the config home the engine reads),
// and the acknowledgement "Move the transcript to the Trash" before the button acts; "Stop and delete" for a live
// session. A stop the host could not confirm and a delete that stopped half-way are said with their next step.
import { useEffect, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandOutput } from '@shared/ipc/schema';
import { useRemoteUnavailable } from '../lane-b/remote-unavailable';
import { useElsewhereMachine } from '../lane-b/remote-session';
import { ipc } from '../ipc/client';
import { toast } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { closeDialog, useDialogs } from './dialogs';
import { deleteOutcomeWords, deleteSession, useRecord } from './record-ops';
import { Sheet, SheetForm } from './Sheet';
import { CHOICE, DANGER } from './ui';
import { QuietSpinner } from '../ui/spinner';
import { DELETE_WORDS } from './copy';
import { displayTitle } from './title';

type Preview = CommandOutput<'session.deletions.preview'>;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function deletionWords(preview: Preview, machine: string | null = null): string {
  const parts = [preview.transcript === null ? 'Removes what is left of the conversation' : 'Removes the transcript'];
  if (preview.subagents > 0) parts.push(`its ${count(preview.subagents, 'subagent transcript', 'subagent transcripts')}`);
  if (preview.recordings > 0) parts.push(count(preview.recordings, 'recording', 'recordings'));
  const what = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  if (machine !== null) return `${what} from ${preview.store} to ${machine}’s Trash. You can move it back from there. Files the session edited stay where they are.`;
  return `${what} from ${preview.store} to the Trash. The terminal cannot resume it afterwards either. Files the session edited stay where they are.`;
}

export function DeleteDialog({ appSessionId }: { appSessionId: AppSessionId }) {
  const [readError, setReadError] = useState<string | null>(null);
  const record = useRecord(appSessionId, setReadError);
  const machine = useElsewhereMachine(appSessionId);
  const unavailable = useRemoteUnavailable(appSessionId, 'session.delete');
  const localLive = useSessions((s) => {
    const process = s.engine.get(appSessionId)?.process;
    return process !== undefined && process !== 'exited';
  });
  // The preview's read and the delete each keep their own outcome (the review of task 2): a confirm after a failed preview
  // asks for no preview again, so nothing brings the read's spinner back.
  const [preview, setPreview] = useState<{ answer: Preview } | { error: string } | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void ipc.invoke('session.deletions.preview', { appSessionId }).then((result) => {
      if (!active) return;
      setPreview(result.ok ? { answer: result.value } : { error: result.error.message });
    });
    return () => {
      active = false;
    };
  }, [appSessionId]);

  const shown = preview && 'answer' in preview ? preview.answer.shown : undefined;
  const changed = shown !== undefined && shown.conversation !== record?.engineSessionId;
  if (changed && acknowledged) setAcknowledged(false);
  if (record === null) return <Sheet title="Delete conversation">{unavailable ?? readError ?? 'Reading the session…'}</Sheet>;
  const live = machine === null ? localLive : shown?.launch != null;
  const ready = !changed && unavailable === null && (machine === null || shown !== undefined);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const sheet = useDialogs.getState().open;
    const outcome = await deleteSession(appSessionId, live, shown);
    setBusy(false);
    const words = deleteOutcomeWords(outcome);
    // a question about unsaved work can have taken this sheet's place: what the delete came to is then said apart from it
    const open = useDialogs.getState().open;
    const here = open === sheet;
    if (words === null) {
      if (here) closeDialog();
    } else if (here) setError(words);
    else toast({ level: 'danger', text: words, actions: [], dismissible: true });
  };

  return (
    <Sheet title={`Delete “${displayTitle(record)}”?`}>
      <SheetForm canSubmit={ready && acknowledged && !busy} onSubmit={() => void submit()} submitLabel={live ? 'Stop and delete' : 'Delete'} submitClass={DANGER}>
        <p className="m-0 font-mono text-ui-sm break-all text-fg-muted">{record.worktree?.path ?? record.directory}</p>
        {/* the word cut (N180): the read is a quiet spinner, standing only while the preview is out */}
        {preview === null ? (
          <QuietSpinner label={DELETE_WORDS.reading} />
        ) : changed ? (
          <p className="m-0 text-ui-sm text-danger">The conversation changed. Close this dialog and check it again.</p>
        ) : 'answer' in preview ? (
          <p className="m-0 text-fg-muted">{deletionWords(preview.answer, machine)}</p>
        ) : (
          <p className="m-0 text-ui-sm text-danger">{preview.error}</p>
        )}
        {live && <p className="m-0 text-ui-sm text-fg-muted">The session is running; it stops before anything moves.</p>}
        <label className="flex items-center gap-2 text-ui-sm text-fg">
          <input type="checkbox" disabled={!ready} aria-label="Move the transcript to the Trash" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className={CHOICE} />
          Move the transcript to the Trash
        </label>
        {(unavailable ?? error) && <p className="m-0 text-ui-sm text-danger">{unavailable ?? error}</p>}
      </SheetForm>
    </Sheet>
  );
}

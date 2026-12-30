// No branch deletion or bulk archive over the link. The machine reads its session's checkout again
// when the confirmation arrives. A changed checkout needs another look and another confirmation.
import { useEffect, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import type { RemovalPreview } from '@shared/sessions/worktree';
import { ipc } from '../ipc/client';
import { untilKnown } from '../lane-b/late-outcome';
import { useElsewhereMachine } from '../lane-b/remote-session';
import { useRemoteUnavailable } from '../lane-b/remote-unavailable';
import { toast } from '../stores/notices';
import { askFilesUnder } from '../tools/code/editor/register';
import { CLEANUP_WORDS } from './copy';
import { closeDialog, useDialogs } from './dialogs';
import { Sheet, SheetForm } from './Sheet';
import { CHOICE, DANGER } from './ui';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export function RemoveWorktreeDialog({ appSessionId }: { appSessionId: AppSessionId }) {
  const machine = useElsewhereMachine(appSessionId);
  const unavailable = useRemoteUnavailable(appSessionId, 'session.worktree.remove');
  const [shown, show] = useState<RemovalPreview | null>(null);
  const [ack, acknowledge] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState<string | null>(null);
  useEffect(() => {
    let open = true;
    void ipc.invoke('session.worktree.preview', { appSessionId }).then((answer) => {
      if (!open) return;
      if (answer.ok) show(answer.value);
      else fail(answer.error.message);
    });
    return () => { open = false; };
  }, [appSessionId]);

  const title = `Remove worktree on ${machine ?? machineOf(appSessionId)}?`;
  if (!shown) return <Sheet title={title}>{unavailable ?? error ?? 'Reading the worktree…'}</Sheet>;
  const changes = shown.dirty + shown.ignored;
  const archive = shown.running ? `Archive the running session${shown.running === 1 ? '' : 's'}` : '';
  const close = shown.terminals ? `${archive ? ' and close' : 'Close'} the terminal${shown.terminals === 1 ? '' : 's'}` : '';
  const why = unavailable ?? error ?? (shown.locked ? 'Git has locked this worktree.' : archive || close ? `${archive}${close} in this worktree first.` : null);
  const submit = async () => {
    const sheet = useDialogs.getState().open;
    wait(true);
    const edits = await askFilesUnder(machineOf(appSessionId), [shown.path]);
    if (edits === 'stay') {
      if (sheet === useDialogs.getState().open) closeDialog();
      return;
    }
    const result = edits === 'saved' ? { ok: false, error: { message: CLEANUP_WORDS.savedFirst } } as const
      : await untilKnown(ipc, await ipc.invoke('session.worktree.remove', { appSessionId, shown, discard: changes > 0 }));
    wait(false);
    if (sheet !== useDialogs.getState().open) {
      if (!result.ok) toast({ level: 'danger', text: result.error.message, actions: [], dismissible: true });
    } else if (result.ok) closeDialog();
    else fail(result.error.message);
  };
  return (
    <Sheet title={title}>
      <SheetForm pressOnly canSubmit={ack && !why && !busy} onSubmit={() => void submit()} submitLabel={changes ? 'Discard and remove' : 'Remove'} submitClass={DANGER}>
        <p className="m-0 font-mono text-ui-sm break-all text-fg-muted">{shown.path}</p>
        <p className="m-0">
          {count(shown.dirty, 'file')} not committed{shown.ignored > 0 && `, plus ${count(shown.ignored, 'ignored file')}`}.
          {' '}{count(shown.unpushed, 'commit')} not pushed, according to the last fetch.
        </p>
        <p className="m-0 text-fg-muted">{count(shown.other, 'other session')} here. Running here: {count(shown.running, 'session')} and {count(shown.terminals, 'terminal')}.</p>
        <p className="m-0">{shown.branch === null ? `Detached at ${shown.head.slice(0, 12)}.` : `The branch ${shown.branch} stays.`} Sessions stay in MAWS. You can’t undo this.</p>
        <label className="flex items-center gap-2">
          <input className={CHOICE} type="checkbox" checked={ack} disabled={!!why || busy} onChange={(event) => acknowledge(event.target.checked)} />
          {changes ? `Discard ${count(changes, 'file')} and remove the worktree` : 'Remove this worktree'}
        </label>
        {why && <p className="m-0 text-ui-sm text-danger">{why}</p>}
      </SheetForm>
    </Sheet>
  );
}

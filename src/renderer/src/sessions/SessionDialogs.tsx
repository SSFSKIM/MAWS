// The one place C10's sheets render (App.tsx's C10 block mounts it beside the shell), and what a session's tab shows
// of C10 above its composer: a delete that stopped half-way ("Finish deleting" or "Keep"). The card a start or a
// resume waits on docks in the composer's place (`SetupCard.tsx`).
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { ipc } from '../ipc/client';
import { ArchiveDialog } from './ArchiveDialog';
import { ArchivedSessionsDialog } from './ArchivedSessionsDialog';
import { RemoveWorktreeDialog } from './RemoveWorktreeDialog';
import { CleanupDialog } from './CleanupDialog';
import { DeleteDialog } from './DeleteDialog';
import { HiddenProjectsDialog } from './HiddenProjectsDialog'; // W11
import { closeDialog, useDialogs } from './dialogs';
import { ForkSheet } from './ForkSheet';
import { deleteOutcomeWords, deleteSession } from './record-ops';
import { RemoteSetupSheet } from './RemoteSetupSheet'; // P5 O7 M9
import { AddOwnerSheet } from './share/AddOwnerSheet'; // P5 O8 M5b
import { AddProjectSheet } from '../sidebar/AddProjectSheet'; // the project registry
import { LocateSheet, RenameProjectSheet } from '../sidebar/LocationSheets'; // the project registry
import { ShareSheet } from './share/ShareSheet'; // P5 O8 M6b
import { EnrollNewMachine } from '../settings-tab/org/EnrollSheet'; // 2026-12-01: the picker's Enroll with a code…
import { Picker } from '../machines-add/Picker'; // board 934: Add machine…'s picker
import { RunSheet } from '../machines-add/RunSheet'; // board 934: a run over SSH
import { SetUpMachine } from '../machine/setup/ReadySheet'; // RW11 H2
import { UpkeepQuestion } from '../machine/UpkeepQuestion'; // RW11 H5
import { RenameDialog } from './RenameDialog';
import { Sheet, SheetForm } from './Sheet';
import { useSetup } from './store';
// C12 start
import { WorktreesDialog } from './WorktreesDialog';
// C12 end
import { DANGER, PRIMARY, SECONDARY } from './ui';

export function SessionDialogs() {
  const open = useDialogs((s) => s.open);
  switch (open?.kind) {
    case undefined:
      return null;
    case 'rename':
      return <RenameDialog key={open.appSessionId} appSessionId={open.appSessionId} />;
    case 'fork':
      return <ForkSheet key={open.appSessionId} appSessionId={open.appSessionId} />;
    case 'archive':
      return <ArchiveDialog key={open.appSessionId} appSessionId={open.appSessionId} />;
    case 'delete':
      return <DeleteDialog key={open.appSessionId} appSessionId={open.appSessionId} />;
    case 'removeThere':
      return <RemoveWorktreeDialog key={open.appSessionId} appSessionId={open.appSessionId} />;
    case 'cleanup':
      return <CleanupDialog key={open.target.path} target={open.target} />;
    case 'archived':
      return <ArchivedSessionsDialog key={open.projectId ?? `none:${open.machine ?? ''}`} projectId={open.projectId} machine={open.machine} />;
    case 'hiddenProjects': // W11 (I5): the sidebar's "Hidden projects…"
      return <HiddenProjectsDialog />;
    // C12 start: the project menu's Worktrees… (a cleanup it opens returns here, mounting it afresh)
    case 'worktrees':
      return <WorktreesDialog key={open.projectId} projectId={open.projectId} />;
    // C12 end
    case 'remoteSetup': // P5 O7 M9
      return <RemoteSetupSheet request={open.request} />;
    case 'share': // P5 O8 M6b: a session's general access and shares
      return <ShareSheet key={open.address} address={open.address} />;
    case 'addOwner': // P5 O8 M5b: an owner added, beside Share
      return <AddOwnerSheet key={open.address} address={open.address} />;
    case 'addProject': // the project registry: Add project, and a project's Add location…
      return <AddProjectSheet key={open.into ?? ''} into={open.into} />;
    case 'locateProject': // the project registry: a missing location's Locate…
      return <LocateSheet key={open.address} address={open.address} path={open.path} />;
    case 'renameProject': // the project registry: Rename… at one location's machine
      return <RenameProjectSheet key={open.address} address={open.address} name={open.name} />;
    case 'enrollMachine': // 2026-12-01: the picker's Enroll with a code…
      return <EnrollNewMachine chat={open.chat ?? null} onClose={closeDialog} />;
    case 'setUpMachine': // RW11 H2
      return <SetUpMachine key={open.machine} machine={open.machine} press={open.press} />;
    case 'addMachine': // board 934: Add machine… and the Org page's Enroll a machine…
      return <Picker chat={open.chat} />;
    case 'sshAdd': // board 934: the run's sheet; one component across Try again, which moves it to the new run
      return <RunSheet chat={open.chat} run={open.run} />;
    case 'upkeep': // RW11 H5
      return <UpkeepQuestion key={`${open.machine}:${open.ask.act}:${open.ask.question ?? ''}`} machine={open.machine} name={open.name} ask={open.ask} shows={open.shows} />;
    case 'confirm':
      return (
        <Sheet title={open.title}>
          <SheetForm
            focusSubmit
            canSubmit
            onSubmit={() => {
              open.answer(true);
              closeDialog();
            }}
            submitLabel={open.confirmLabel}
            submitClass={open.destructive ? DANGER : PRIMARY}
          >
            <p className="m-0 text-fg-muted">{open.body}</p>
          </SheetForm>
        </Sheet>
      );
  }
}

// What a session's tab shows of C10 above its composer.
export function SessionTabNotes({ appSessionId }: { appSessionId: AppSessionId }) {
  return <DeletionNotice appSessionId={appSessionId} />;
}

// A delete of this conversation that stopped part-way (found at start, or answered `partial`).
export function DeletionNotice({ appSessionId }: { appSessionId: AppSessionId }) {
  const manifest = useSetup((s) => s.deletions.get(appSessionId) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (manifest === null) return null;

  const finish = async () => {
    setBusy(true);
    const words = deleteOutcomeWords(await deleteSession(appSessionId, false));
    setBusy(false);
    setError(words);
  };
  const keep = async () => {
    const result = await ipc.invoke('session.deletions.keep', { appSessionId });
    if (!result.ok) return setError(result.error.message);
    useSetup.getState().setDeletion(appSessionId, null);
  };

  return (
    <div role="note" className="flex flex-col gap-2 rounded-lg border border-l-2 border-border border-l-warning bg-bg-raised px-3 py-2.5 text-ui-sm">
      <p className="m-0 text-fg">
        {`Deleting this conversation stopped part-way: ${manifest.trashed.length} of ${manifest.paths.length} files moved to the Trash.`}
      </p>
      {error && <p className="m-0 text-danger">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void finish()} className={DANGER}>
          Finish deleting
        </button>
        <button type="button" disabled={busy} onClick={() => void keep()} className={SECONDARY}>
          Keep
        </button>
      </div>
    </div>
  );
}

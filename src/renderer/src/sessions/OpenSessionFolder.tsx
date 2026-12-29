// "Open folder" where a started session's folder is named (the composer's location): the folder itself, in a chat that isn't
// started, on whichever of the person's machines it is (RW9 F2; ./open-folder.ts). The session isn't touched by it.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { goneFolder, managedWorktree, workingFolder } from '@shared/sessions/working-folder';
import { machineFor } from '../ipc/machine';
import { useSessions } from '../stores/sessions';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { PLACE } from './folder-words';
import { openFolder, useWhyNotOpen, type FolderAt } from './open-folder';
import { QUIET } from './ui';

/** The folder the session works in as Open folder takes it; null: it has none, or it is gone. */
export function sessionFolder(record: SessionRecord): FolderAt | null {
  const { path } = workingFolder(record);
  if (path === '' || goneFolder(record) !== null) return null;
  const made = managedWorktree(path); // a worktree whose repository its path tells; any other folder is opened as it is
  return { machine: machineFor(record.appId), path, projectId: record.projectId, ...(made != null && { location: { kind: 'existingWorktree', repoRoot: made.main, path } }) };
}

export function OpenSessionFolder({ appSessionId, onOpened }: { appSessionId: AppSessionId; onOpened(): void }) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const folder = record === undefined ? null : sessionFolder(record);
  return folder === null ? null : <Open folder={folder} onOpened={onOpened} />;
}

function Open({ folder, onOpened }: { folder: FolderAt; onOpened(): void }) {
  const why = useWhyNotOpen(folder);
  return (
    <UnavailableButton reason={why}>
      <button
        type="button"
        className={`${QUIET} ${UNAVAILABLE_LOOK} self-start`}
        onClick={() => {
          onOpened();
          void openFolder(folder);
        }}
      >
        {PLACE.openFolder}
      </button>
    </UnavailableButton>
  );
}

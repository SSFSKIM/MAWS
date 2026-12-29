// What a chat that hasn't started is called by the folder it works in, on another machine or this one (RW9 F2): its row,
// its tab, its heading.
import type { SetupIntent } from '@shared/sessions/intent';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { awaitsChatFolder } from '@shared/machine/chat-folder';
import type { SpawnTarget } from './spawn-target';

const basename = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;

/** The folder a choice on another machine names; null: none chosen there, or its home. */
export const placedAt = ({ checkout, folder }: Pick<SpawnTarget, 'checkout' | 'folder'>): string | null => (checkout === null || checkout === HOME_CHECKOUT ? null : (folder?.path ?? checkout));

/** That folder by name: its project's where it was chosen as one. */
export function folderNameOf(target: Pick<SpawnTarget, 'checkout' | 'folder' | 'label'>): string | null {
  const path = placedAt(target);
  return path === null ? null : (target.label ?? basename(path));
}

/** The folder on this Mac by name; null: none chosen, this Mac's home, or a chat that gets a folder of its own. */
export function localFolderNameOf({ projectId, location }: Pick<SetupIntent, 'projectId' | 'location'>, project: { name: string } | undefined, home: string | undefined): string | null {
  if (location == null) return null;
  if (location.kind === 'existingWorktree') return basename(location.path);
  const path = location.kind === 'directory' ? location.path : location.repoRoot;
  if (projectId !== null) return project?.name ?? basename(path);
  return path === home || awaitsChatFolder(location) ? null : basename(path);
}

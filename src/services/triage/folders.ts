// Which projects' folders are gone, for the Projects page, which leaves out a gone folder nobody added
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page"). Asked of the disk each time, so a
// folder that comes back brings its project back. Whatever cannot be told is not gone: a folder on a volume that is not
// mounted, one this process may not read, one whose disk does not answer in time.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectId } from '@shared/graph/ids';

export const FOLDER_WAIT_MS = 1_500;
const VOLUME = /^\/Volumes\/[^/]+/;

const isGone = (code: unknown): boolean => code === 'ENOENT' || code === 'ENOTDIR';
async function kindAt(path: string): Promise<'folder' | 'gone'> {
  try {
    return (await stat(path)).isDirectory() ? 'folder' : 'gone';
  } catch (error) {
    if (isGone((error as NodeJS.ErrnoException).code)) return 'gone';
    throw error;
  }
}

async function gone(directory: string, root: string): Promise<boolean> {
  if ((await kindAt(join(root, directory))) === 'folder') return false;
  const volume = VOLUME.exec(directory)?.[0];
  return volume === undefined || (await kindAt(join(root, volume))) === 'folder';
}

/** `root`: tests only, where the paths start. */
export async function goneFolders(projects: readonly { id: ProjectId; directory: string }[], { waitMs = FOLDER_WAIT_MS, root = '/' }: { waitMs?: number; root?: string } = {}): Promise<ProjectId[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(resolve, waitMs, 'late')));
  const answers = await Promise.all(projects.map(async ({ id, directory }) => ((await Promise.race([gone(directory, root).catch(() => false), late])) === true ? id : null)));
  clearTimeout(timer);
  return answers.filter((id) => id !== null);
}

// The sheet's root as the hosted store's kinds read it outside the spine (question-seam.ts, closed-question-seam.ts):
// its records listed and stamped with the sheet's own reader functions, a file proved by its hash, and the root followed.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, stat } from 'node:fs/promises';
import { ATTACHED_HEAD_BYTES } from '@shared/attached-files/kinds';
import { pruneSheetDirectory, recordStamp, recordsListed, sheetRoot } from '../services/sheet/reader';
import { watchStore } from './store-watch';

const codeOf = (error: unknown): unknown => (error as NodeJS.ErrnoException | null)?.code;
export const isRealDirectory = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isDirectory() === true;

/** The records the sheet's root lists, by storage session; null: the root could not be listed, or is not there under a home that is not. */
export async function listSheets(home: string): Promise<string[] | null> {
  try {
    return await recordsListed(home);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') return null;
    // nothing at the root's name: a home that is there has no record yet. A root that is a link to nothing is no absence
    if ((await lstat(sheetRoot(home)).catch(() => null)) !== null) return null;
    return (await stat(home).catch(() => null))?.isDirectory() === true ? [] : null;
  }
}

/** Each record listed with its files' stamp (`recordStamp`, the service's); null as `listSheets`. */
export async function sheetStamps(home: string): Promise<Array<[string, string]> | null> {
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: Array<[string, string]> = [];
  for (const storage of listed) out.push([storage, await recordStamp(home, storage)]);
  return out;
}

/**
 * What `path` holds, opened once as itself (never through a link): a regular file's hash as read through that one
 * handle, its length and its first bytes; null for anything else, and the moment the read passes `max` bytes (a file
 * growing under the read).
 */
export async function hashOf(path: string, max: number): Promise<{ sha256: string; size: number; head: Uint8Array } | null> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (handle === null) return null;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > max) return null;
    const hash = createHash('sha256');
    const chunk = Buffer.alloc(64 * 1024);
    let head = new Uint8Array(0);
    let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      if (size === 0) head = new Uint8Array(chunk.subarray(0, Math.min(bytesRead, ATTACHED_HEAD_BYTES)));
      size += bytesRead;
      if (size > max) return null;
      hash.update(chunk.subarray(0, bytesRead));
    }
    return { sha256: hash.digest('hex'), size, head };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}

/** Follows the sheet's root under the sheet's own prune; returns its stop. */
export function watchSheets(home: () => Promise<string | null>, changed: () => void): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  void home().then((found) => {
    if (found !== null && !stopped) stop = watchStore({ roots: [sheetRoot(found)], prune: pruneSheetDirectory }, changed);
  });
  return () => {
    stopped = true;
    stop?.();
  };
}

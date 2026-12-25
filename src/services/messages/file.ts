// A file on this Mac that a message links (docs/doperpowers/specs/2026-12-25-page-files-design.md). It is opened for each
// page and closed again, so an address kept for days keeps no file open, and a page is read only from the very file that
// was found: another put at its name since is not it. Its kind is its bytes': a picture or a video by its first ones, else
// text where the whole of a file of at most LINKED_MAX reads as UTF-8, else bytes to save. A file of any size will do.
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, kindOfBytes } from '@shared/attached-files/kinds';
import { LINKED_MAX, textJudge, type LinkedKind } from '@shared/attached-files/linked';

export interface FoundFile {
  name: string;
  kind: LinkedKind;
  bytes: number;
  changedAt: string;
  read(offset: number, length: number): Promise<Buffer | null>; // null once it is gone, another, or shorter
}
export type FileTrouble = 'gone' | 'folder' | 'failed';

const opened = (path: string): Promise<FileHandle> => open(path, constants.O_RDONLY | constants.O_NONBLOCK); // a pipe at the name is not waited on

async function pageOf(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  const page = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(page, done, length - done, offset + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return page.subarray(0, done);
}

async function kindOf(handle: FileHandle, bytes: number): Promise<LinkedKind> {
  const signed = kindOfBytes(await pageOf(handle, 0, Math.min(ATTACHED_HEAD_BYTES, bytes)));
  if (signed !== null) return signed;
  if (bytes > LINKED_MAX) return 'application/octet-stream';
  const judge = textJudge();
  for (let at = 0; at < bytes; at += ATTACHED_PAGE_BYTES) judge.push(await pageOf(handle, at, Math.min(ATTACHED_PAGE_BYTES, bytes - at)));
  return judge.done() ? 'text/plain' : 'application/octet-stream';
}

export async function findFile(path: string): Promise<{ ok: true; file: FoundFile } | { ok: false; why: FileTrouble }> {
  let handle: FileHandle;
  try {
    handle = await opened(path);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return { ok: false, why: code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'failed' };
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { ok: false, why: stat.isDirectory() ? 'folder' : 'gone' };
    const { dev, ino, size: bytes, mtime } = stat;
    const kind = await kindOf(handle, bytes);
    const read = async (offset: number, length: number) => {
      let again: FileHandle | undefined;
      try {
        again = await opened(path);
        const now = await again.stat();
        if (now.dev !== dev || now.ino !== ino) return null;
        const page = await pageOf(again, offset, length);
        return page.length === length ? page : null;
      } catch {
        return null;
      } finally {
        await again?.close().catch(() => {});
      }
    };
    return { ok: true, file: { name: basename(path), kind, bytes, changedAt: mtime.toISOString(), read } };
  } catch {
    return { ok: false, why: 'failed' };
  } finally {
    await handle.close().catch(() => {});
  }
}

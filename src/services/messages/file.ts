// A file on this Mac that a message links, opened (docs/doperpowers/specs/2026-12-25-page-files-design.md). It is read
// from the one descriptor it was opened by, so what is shown is the file that was asked for, whatever takes its name
// later. Its kind is its bytes': a picture or a video by its first ones, else text where the whole of a file of at most
// LINKED_MAX reads as UTF-8, else bytes to save. A file of any size opens, since it is only ever read a page at a time.
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, kindOfBytes } from '@shared/attached-files/kinds';
import { LINKED_MAX, textJudge, type LinkedKind } from '@shared/attached-files/linked';

export interface OpenedFile {
  name: string;
  kind: LinkedKind;
  bytes: number;
  changedAt: string;
  read(offset: number, length: number): Promise<Buffer | null>; // null once its bytes do not reach there, or it was closed
  close(): void;
}
export type FileTrouble = 'gone' | 'folder' | 'failed';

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

export async function openFile(path: string): Promise<{ ok: true; file: OpenedFile } | { ok: false; why: FileTrouble }> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK); // a pipe at the name is not waited on
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return { ok: false, why: code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'failed' };
  }
  const close = () => void handle.close().catch(() => {});
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return close(), { ok: false, why: stat.isDirectory() ? 'folder' : 'gone' };
    const kind = await kindOf(handle, stat.size);
    const read = async (offset: number, length: number) => {
      const page = await pageOf(handle, offset, length).catch(() => null);
      return page?.length === length ? page : null;
    };
    return { ok: true, file: { name: basename(path), kind, bytes: stat.size, changedAt: stat.mtime.toISOString(), read, close } };
  } catch {
    close();
    return { ok: false, why: 'failed' };
  }
}

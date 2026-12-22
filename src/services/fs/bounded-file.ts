// Another program's small file, read as a boundary (MAWS #974: sminos's `held.json`, and the engine's settings the
// release service reads), as the load probe reads its switch file (src/shared/perf/load-probe.ts): opened without
// blocking, so a FIFO there answers at once instead of holding the read until a writer comes; read only as a regular
// file, within a bound, and with that bound, so an oversized file costs no read of it. Optionally without following a
// link at the last component (`noLink`) and only as this user's own file (`ownOnly`).
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';

export interface BoundedRead {
  maxBytes: number;
  noLink?: boolean; // a link at the path is refused (ELOOP), not followed
  ownOnly?: boolean; // a file another user owns is refused
}

/** Why a file was refused after it opened: not a regular file, another user's, or past the bound. */
export class RefusedFile extends Error {
  constructor(
    readonly path: string,
    readonly code: 'EIRREGULAR' | 'EOWNER' | 'EFBIG',
  ) {
    super(`${path} is ${code === 'EIRREGULAR' ? 'not a regular file' : code === 'EOWNER' ? 'another user’s' : 'past its bound'}`);
  }
}

/** The file's text; rejects with the open's own error (ENOENT for none, ELOOP for a refused link) or a RefusedFile. */
export async function readBoundedFile(path: string, read: BoundedRead): Promise<string> {
  const handle: FileHandle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (read.noLink === true ? constants.O_NOFOLLOW : 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new RefusedFile(path, 'EIRREGULAR');
    if (read.ownOnly === true && process.getuid !== undefined && stat.uid !== process.getuid()) throw new RefusedFile(path, 'EOWNER');
    if (stat.size > read.maxBytes) throw new RefusedFile(path, 'EFBIG');
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length === buffer.length) throw new RefusedFile(path, 'EFBIG'); // grown past what it said as it was read
    }
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    await handle.close().catch(() => {});
  }
}

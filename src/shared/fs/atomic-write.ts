// Whole-file replacement in a directory the caller chose (and, for stores, created). Never open an existing
// temporary path: even a guessed random name or a leftover symlink must fail without touching it.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fsyncSync, openSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { open, rename, stat, unlink } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { dirname, join } from 'node:path';

const FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const temporaryFor = (file: string) => join(dirname(file), `.${randomUUID()}.tmp`);
function requireDirectory(directory: string, isDirectory: boolean): void {
  if (!isDirectory) throw Object.assign(new Error(`not a directory: ${directory}`), { code: 'ENOTDIR' });
}

export async function atomicWriteFile(file: string, text: string): Promise<void> {
  const parent = dirname(file);
  requireDirectory(parent, (await stat(parent)).isDirectory());
  const temporary = temporaryFor(file);
  const handle = await open(temporary, FLAGS, 0o600);
  try {
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

// The binary variant, for the stored index (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-13): `chunks`
// go to the temporary file in order and are synced. Ask `commit` synchronously before opening the temp file
// and again before rename: a fence moved during the parent stat must not leave even a temp file (SB-17). Answers the written file's stats (its inode is the one
// the rename puts in place), or null when `commit` refused; a temporary file that does not land is removed.
export async function atomicWriteChunks(file: string, chunks: readonly Uint8Array[], commit: () => boolean = () => true): Promise<Stats | null> {
  const parent = dirname(file);
  requireDirectory(parent, (await stat(parent)).isDirectory());
  const temporary = temporaryFor(file);
  if (!commit()) return null;
  const handle = await open(temporary, FLAGS, 0o600);
  try {
    let stats: Stats;
    try {
      let position = 0;
      for (const chunk of chunks) {
        for (let at = 0; at < chunk.byteLength; ) {
          const { bytesWritten } = await handle.write(chunk, at, chunk.byteLength - at, position);
          at += bytesWritten;
          position += bytesWritten;
        }
      }
      await handle.sync();
      stats = await handle.stat();
    } finally {
      await handle.close();
    }
    if (!commit()) {
      await unlink(temporary);
      return null;
    }
    await rename(temporary, file);
    return stats;
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export function atomicWriteFileSync(file: string, text: string): void {
  const parent = dirname(file);
  requireDirectory(parent, statSync(parent).isDirectory());
  const temporary = temporaryFor(file);
  const fd = openSync(temporary, FLAGS, 0o600);
  try {
    try {
      writeFileSync(fd, text, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* preserve the write error */ }
    throw error;
  }
}

// A surface's file under the sminos home, confined (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md,
// §O, T18; docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §10, H6): the one confinement every
// registration `mawsd` writes is held to, the sheet's (`sheet/surfaces/`, registration.ts) and the Task Board's
// (`tasks/surfaces/`, board-registration.ts). It knows nothing of which file it writes: the caller names the two
// directories and the file. On the daemon's run path: Node builtins and the shared writer, so a heartbeat needs nothing
// loaded.
//
// Where the home does not exist nothing is written and nothing made, so a machine without sminos gets no directory from
// MAWS. The two directories are made at mode 0700 when absent, and one that is a link or not a directory is refused, as
// C3's Confinement refuses one. The file is written by replace (the shared writer: a temporary file created
// exclusively, following no link, at mode 0600, then renamed over it), so a reader in a loop never sees a part of it. A
// removal makes nothing and removes the file only while it is a regular file that still names the given pid, and, where
// the caller bounds it, no larger than that bound.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';

export type ConfinedWrite = 'written' | 'no-home' | 'refused';
export type ConfinedDirs = readonly [parent: string, child: string]; // under the home: `sheet`/`surfaces`, `tasks`/`surfaces`

// A registration is a few hundred bytes; the board's removal leaves a file past this at its name unread, as not one this
// daemon wrote. The sheet's reads its file whole, as it always has.
export const CONFINED_FILE_MAX = 4 * 1024;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

const kindOf = (path: string): 'directory' | 'other' | null => {
  try {
    return lstatSync(path).isDirectory() ? 'directory' : 'other';
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
};

// A directory of the home's, made at 0700 when absent; false when it is a link or not a directory.
function confined(dir: string): boolean {
  let kind = kindOf(dir);
  if (kind === null) {
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw error;
    }
    kind = kindOf(dir); // made meanwhile by another: looked at again
  }
  return kind === 'directory';
}

// At most `max` bytes of the open file, as text; null when it holds more
function boundedText(fd: number, max: number): string | null {
  const bytes = Buffer.alloc(max + 1);
  let size = 0;
  while (size <= max) {
    const read = readSync(fd, bytes, size, bytes.length - size, null);
    if (read === 0) break;
    size += read;
  }
  return size > max ? null : bytes.toString('utf8', 0, size);
}

const homeExists = (home: string): boolean => {
  try {
    return statSync(home).isDirectory();
  } catch {
    return false;
  }
};

/** Writes `<home>/<parent>/<child>/<file>` by replace. Throws only for a failure of the write itself, which the caller logs. */
export function writeConfined(home: string, [parent, child]: ConfinedDirs, file: string, text: string): ConfinedWrite {
  if (!homeExists(home)) return 'no-home';
  if (!confined(join(home, parent)) || !confined(join(home, parent, child))) return 'refused';
  atomicWriteFileSync(join(home, parent, child, file), text); // its temporary name, `.<uuid>.tmp`, no reader takes for a registration
  return 'written';
}

/**
 * Removes `<home>/<parent>/<child>/<file>` only while it is a regular file whose JSON names `pid`: another process's
 * file, a link, a FIFO (opened without blocking), a directory, a file that cannot be read, or one past `maxBytes` where
 * the caller gives a bound, is left as it stands. 'left' for each of those and for a file already gone; it throws only
 * for what the caller should log (a home whose permissions changed meanwhile).
 */
export function removeConfined(home: string, [parent, child]: ConfinedDirs, file: string, pid: number, { maxBytes }: { maxBytes?: number } = {}): 'removed' | 'left' {
  if (!homeExists(home) || kindOf(join(home, parent)) !== 'directory' || kindOf(join(home, parent, child)) !== 'directory') return 'left'; // the write's confinement, making nothing
  const path = join(home, parent, child, file);
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') return 'left'; // gone, or a link
    throw error;
  }
  let named: unknown;
  try {
    if (!fstatSync(fd).isFile()) return 'left';
    try {
      const text = maxBytes === undefined ? readFileSync(fd, 'utf8') : boundedText(fd, maxBytes);
      if (text === null) return 'left'; // larger than the caller's bound: not ours, left unread
      named = (JSON.parse(text) as { pid?: unknown }).pid;
    } catch {
      return 'left'; // unreadable, or not a registration: nothing of ours
    }
  } finally {
    closeSync(fd);
  }
  if (named !== pid) return 'left';
  try {
    unlinkSync(path);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return 'left'; // gone meanwhile
    throw error;
  }
  return 'removed';
}

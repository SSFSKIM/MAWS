// The board's registration (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P19, §10; the composite's X4):
// `<sminos home>/tasks/surfaces/<name>.json`, the file by which `sminos task` learns that a surface can show the board,
// and where. Its fields are the sheet's surface schema's, its `url` the board's own complete address. On the daemon's
// run path: Node builtins and the shared writer, so the heartbeat needs nothing loaded.
//
// The confinement is the sheet's registration's (registration.ts, which this module mirrors and does not edit): written
// by replace through the shared writer at mode 0600; nothing written or made where the sminos home does not exist;
// `tasks/` and `tasks/surfaces/` made at 0700 when absent, and one that is a link or not a directory refused. The
// command reads a `tasks/` with no `state.json` as no store and makes `tasks/` itself the same way, so a `tasks/` this
// module made changes nothing the readers say. At a clean stop the file is removed, under the same confinement and making
// nothing, if it is a regular file that still names this process; after a death it stays, not alive to `board_of` by its
// pid and, past 30 s, by its heartbeat.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import type { Registration, RegistrationWrite } from './registration';

export const boardSurfacesDir = (home: string): string => join(home, 'tasks', 'surfaces');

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
    kind = kindOf(dir); // made meanwhile by another (the command makes `tasks/` too): looked at again
  }
  return kind === 'directory';
}

const homeExists = (home: string): boolean => {
  try {
    return statSync(home).isDirectory();
  } catch {
    return false;
  }
};

/** Writes the board's registration by replace. Throws only for a failure of the write itself, which the caller logs. */
export function writeBoardRegistration(home: string, registration: Registration): RegistrationWrite {
  if (!homeExists(home)) return 'no-home';
  if (!confined(join(home, 'tasks')) || !confined(boardSurfacesDir(home))) return 'refused';
  atomicWriteFileSync(join(boardSurfacesDir(home), `${registration.name}.json`), `${JSON.stringify(registration)}\n`); // `.<uuid>.tmp`: no reader takes it, and the command's sweep of `tasks/.tmp-*` does not reach `surfaces/`
  return 'written';
}

/**
 * Removes the board's registration `name` only while it is a regular file that still names `pid`: another process's
 * file, a link, a FIFO (opened without blocking) or a directory at its name is left as it stands. 'left' for each of
 * those and for a file already gone; it throws only for what the caller should log.
 */
export function removeBoardRegistration(home: string, name: string, pid: number): 'removed' | 'left' {
  if (!homeExists(home) || kindOf(join(home, 'tasks')) !== 'directory' || kindOf(boardSurfacesDir(home)) !== 'directory') return 'left';
  const file = join(boardSurfacesDir(home), `${name}.json`);
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') return 'left';
    throw error;
  }
  let named: unknown;
  try {
    if (!fstatSync(fd).isFile()) return 'left';
    try {
      named = (JSON.parse(readFileSync(fd, 'utf8')) as { pid?: unknown }).pid;
    } catch {
      return 'left';
    }
  } finally {
    closeSync(fd);
  }
  if (named !== pid) return 'left';
  try {
    unlinkSync(file);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return 'left';
    throw error;
  }
  return 'removed';
}

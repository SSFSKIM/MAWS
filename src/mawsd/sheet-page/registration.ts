// The page's registration (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §O; T18; the composite's
// §7 and X4): `<sminos home>/sheet/surfaces/<name>.json`, the file by which a terminal session's tool learns that a
// surface can show its sheet, and where. On the daemon's run path: Node builtins and the shared writer (itself
// builtins alone), so the heartbeat needs nothing loaded.
//
// It is written by replace (the shared writer: a temporary file created exclusively, following no link, at mode 0600,
// then renamed over it), so a reader in a loop never sees a part of it. Where the sminos home does not exist nothing is
// written and nothing made, so a machine without sminos gets no directory from MAWS; `sheet/` and `surfaces/` are made
// at mode 0700 when absent, and one that is a link or not a directory is refused, as C3's Confinement refuses one. At a
// clean stop the file is removed, under the same confinement and making nothing, if it is a regular file that still
// names this process; after a death it stays, and its pid and its age make it not alive to a reader. The confinement is
// confined-file.ts's, which the Task Board's registration shares (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, H6).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N27, §T1): this
// surface reads a record's keeper, and says so with `<name>.keepers` beside the registration, its process's pid and a
// newline, written (by replace, under the same confinement) before the registration's first write, a marker another
// process left at the name replaced, and removed after the registration's removal while it still holds this pid. sminos
// follows a moved conversation only where every alive registration has a marker naming its pid.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { removeConfined, writeConfined, type ConfinedWrite } from './confined-file';

export interface Registration {
  v: 1;
  name: string;
  pid: number;
  url: string; // no trailing slash: a reader appends `/s/<session>` to the sheet's. The page's origin, or the hosted page's (hosted.ts)
  reach: 'local' | 'remote'; // `remote` where the address is the hosted page's
  heartbeatAt: string; // toISOString()
}

export type RegistrationWrite = ConfinedWrite;

const DIRS = ['sheet', 'surfaces'] as const;

export const surfacesDir = (home: string): string => join(home, ...DIRS);

// `mawsd` for the default profile's daemon; any other is `mawsd-<12 hex of the profile path's SHA-1>`, so a scratch
// daemon sharing a home never writes the default one's file.
export function registrationName(defaultProfile: boolean, profileDir: string): string {
  return defaultProfile ? 'mawsd' : `mawsd-${createHash('sha1').update(profileDir).digest('hex').slice(0, 12)}`;
}

/** The marker's name beside the registration `name` (§T1). */
export const markerName = (name: string): string => `${name}.keepers`;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const MARKER_MAX = 64; // a pid and a newline

// The marker at `path` when it is a regular file of at most MARKER_MAX bytes, as text; null when it is absent, a link,
// another kind of file, or larger. Opened without following a link or blocking on a FIFO.
function markerText(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP' || codeOf(error) === 'ENOTDIR') return null;
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) return null;
    const bytes = Buffer.alloc(MARKER_MAX + 1);
    const read = readSync(fd, bytes, 0, bytes.length, 0);
    return read > MARKER_MAX ? null : bytes.toString('utf8', 0, read);
  } finally {
    closeSync(fd);
  }
}

/**
 * Writes the registration by replace, its marker first (C8) where the marker does not hold this pid already. Throws only
 * for a failure of a write itself (a full volume), which the caller logs.
 */
export function writeRegistration(home: string, registration: Registration): RegistrationWrite {
  const wrote = writeMarker(home, registration.name, registration.pid);
  if (wrote !== 'written') return wrote;
  return writeConfined(home, DIRS, `${registration.name}.json`, `${JSON.stringify(registration)}\n`);
}

/**
 * C8: the marker beside the registration `name` (§T1), holding `pid`, written by replace under the registration's
 * confinement where it does not hold that pid already; `written` where it holds it now. The cards registration's
 * (src/mawsd/sheet-reach.ts) is written so too. Throws only for a failure of the write itself.
 */
export function writeMarker(home: string, name: string, pid: number): RegistrationWrite {
  const text = `${pid}\n`;
  if (markerText(join(surfacesDir(home), markerName(name))) === text) return 'written';
  return writeConfined(home, DIRS, markerName(name), text);
}

/**
 * Removes the registration `name` only while it is a regular file that still names `pid`: another process's file, a link,
 * a FIFO (opened without blocking) or a directory at its name is left as it stands. 'left' for each of those and for a
 * file already gone; it throws only for what the caller should log (a home whose permissions changed meanwhile).
 */
export function removeRegistration(home: string, name: string, pid: number): 'removed' | 'left' {
  const removed = removeConfined(home, DIRS, `${name}.json`, pid);
  removeMarker(home, name, pid);
  return removed;
}

// C8: the marker, after the registration, only while it is a regular file holding this pid, under the write's
// confinement (the home's `sheet` and `surfaces` real directories, not links), making nothing. The cards registration's
// is removed so too.
export function removeMarker(home: string, name: string, pid: number): void {
  const isDirectory = (path: string) => {
    try {
      return lstatSync(path).isDirectory();
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return false;
      throw error;
    }
  };
  if (!isDirectory(join(home, DIRS[0])) || !isDirectory(surfacesDir(home))) return;
  const path = join(surfacesDir(home), markerName(name));
  if (markerText(path) !== `${pid}\n`) return;
  try {
    unlinkSync(path);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}

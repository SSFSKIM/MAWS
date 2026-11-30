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
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { removeConfined, writeConfined, type ConfinedWrite } from './confined-file';

export interface Registration {
  v: 1;
  name: string;
  pid: number;
  url: string; // the page's origin, no path, no trailing slash: a reader appends `/s/<session>`
  reach: 'local';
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

/** Writes the registration by replace. Throws only for a failure of the write itself (a full volume), which the caller logs. */
export function writeRegistration(home: string, registration: Registration): RegistrationWrite {
  return writeConfined(home, DIRS, `${registration.name}.json`, `${JSON.stringify(registration)}\n`);
}

/**
 * Removes the registration `name` only while it is a regular file that still names `pid`: another process's file, a link,
 * a FIFO (opened without blocking) or a directory at its name is left as it stands. 'left' for each of those and for a
 * file already gone; it throws only for what the caller should log (a home whose permissions changed meanwhile).
 */
export function removeRegistration(home: string, name: string, pid: number): 'removed' | 'left' {
  return removeConfined(home, DIRS, `${name}.json`, pid);
}

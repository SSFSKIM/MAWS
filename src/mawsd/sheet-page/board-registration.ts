// The board's registration (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P19, §10, H6; the composite's
// X4): `<sminos home>/tasks/surfaces/<name>.json`, the file by which `sminos task` learns that a surface can show the
// board, and where. Its fields are the sheet's surface schema's, its `url` the board's own complete address. On the
// daemon's run path.
//
// The confinement is the sheet's registration's, confined-file.ts's, under `tasks/` and `tasks/surfaces/`. The command
// reads a `tasks/` with no `state.json` as no store and makes `tasks/` itself the same way, so a `tasks/` this module
// made changes nothing the readers say, and its sweep of `tasks/.tmp-*` does not reach `surfaces/`. At a clean stop the
// file is removed if it still names this process; after a death it stays, not alive to `board_of` by its pid and, past
// 30 s, by its heartbeat.
import { join } from 'node:path';
import { CONFINED_FILE_MAX, removeConfined, writeConfined, type ConfinedWrite } from './confined-file';
import type { Registration } from './registration';

const DIRS = ['tasks', 'surfaces'] as const;

export const boardSurfacesDir = (home: string): string => join(home, ...DIRS);

/** Writes the board's registration by replace. Throws only for a failure of the write itself, which the caller logs. */
export function writeBoardRegistration(home: string, registration: Registration): ConfinedWrite {
  return writeConfined(home, DIRS, `${registration.name}.json`, `${JSON.stringify(registration)}\n`);
}

/**
 * Removes the board's registration `name` only while it is a regular file of at most CONFINED_FILE_MAX bytes that still
 * names `pid` (confined-file.ts): the bound keeps a stop from reading a large file at the name.
 */
export function removeBoardRegistration(home: string, name: string, pid: number): 'removed' | 'left' {
  return removeConfined(home, DIRS, `${name}.json`, pid, { maxBytes: CONFINED_FILE_MAX });
}

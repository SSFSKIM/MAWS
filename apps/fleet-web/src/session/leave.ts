// The page's leaving of a signed-in state (src/fleet.ts, `FleetDeps.leave`): the document is replaced by a new one at
// the page's start, and the few flags the state left would have shown cross in the tab's session storage, read once by
// the next document. Nothing of the store is written: a note is two booleans.
import type { LeaveNote } from '../fleet';

const LEFT = 'fleet.left';

/** Keeps `note` for the next document of this tab, then replaces this one with the page's start. `storage` is read inside
 * the guard: a browser's policy can refuse the property itself. */
export function leaveTo(storage: () => Pick<Storage, 'setItem'>, location: Pick<Location, 'replace'>, note: LeaveNote): void {
  try {
    storage().setItem(LEFT, JSON.stringify({ pushNote: note.pushNote, notEnded: note.notEnded }));
  } catch {
    // Storage refused (full, or off): the next start reads where the browser stands, without the note
  }
  location.replace('/');
}

/** The note the document before this one left, once: it is removed as it is read. */
export function takeLeft(storage: () => Pick<Storage, 'getItem' | 'removeItem'>): LeaveNote | null {
  let raw: string | null;
  try {
    const kept = storage();
    raw = kept.getItem(LEFT);
    kept.removeItem(LEFT);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const read = JSON.parse(raw) as Partial<LeaveNote> | null;
    return { pushNote: read?.pushNote === true, notEnded: read?.notEnded === true };
  } catch {
    return null;
  }
}

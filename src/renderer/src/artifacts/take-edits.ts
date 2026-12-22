// One artifact open in two tabs is two replicas of one document, so what one holds and its host does not have yet can be
// put into the other: the updates merge, whatever each has typed.
import type { DocumentHandle } from '@artifacts/host';
import { applyV1, diffV1, stateVector } from '@artifacts/yjs';

/** Puts what `from` holds into `into`, which sends it to its host as an edit of its own; false when either is not open, or `into` has ended for good. */
export function takeEdits(into: DocumentHandle | null, from: DocumentHandle | null): boolean {
  if (into === null || from === null || into.state().refused !== undefined) return false;
  applyV1(into.doc, diffV1(from.doc, stateVector(into.doc)));
  return true;
}

// What a transcript's row reads of a session or a machine it names (./read.ts). A row draws again only when its own
// session's facts change, and holds still while it is not on screen.
import type { AppSessionId } from '@shared/graph/ids';
import { useWhileShown } from '../app/shown';
import { knownStore, machineAt, sessionNamed, type KnownMachine, type KnownSession } from './read';

/** The session `address` names, as it stands now; null where MAWS knows none, or more than one. `from`: the transcript's own. */
export function useKnownSession(address: string | null, from: AppSessionId | null): KnownSession | null {
  return useWhileShown(knownStore, (known) => sessionNamed(known, address, from));
}

export function useKnownMachine(name: string | null): KnownMachine | null {
  return useWhileShown(knownStore, (known) => machineAt(known, name));
}

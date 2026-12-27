// Who is a member of a team, of this Mac's sessions: whose messages stand behind the others' (../roster.ts).
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import type { Listing, Places } from '../../triage/places';
import { inTeam } from '../roster';

type Ids = readonly AppSessionId[];
export const NOBODY: Ids = [];
let last: { of: ReadonlyMap<AppSessionId, Listing>; ids: Ids } | null = null;
/** The same list until one joins a team or leaves it, whatever else moves in the places. */
export function membersIn({ of }: Places): Ids {
  if (last?.of === of) return last.ids;
  const now = [...of.values()].flatMap((listing) => (inTeam(listing) && machineOf(listing.id) === ipc.localMachine ? [listing.id] : [])).sort();
  const was = last?.ids ?? NOBODY;
  last = { of, ids: now.length === was.length && now.every((id, at) => id === was[at]) ? was : now };
  return last.ids;
}

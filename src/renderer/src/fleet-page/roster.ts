// The teams as the lists have them (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Teams in the sidebar"): each
// lead with its members that are open, worked out once for a map of places. One that needs the person is listed on its own
// besides, and is one of the team all the same.
import type { AppSessionId } from '@shared/graph/ids';
import { useWhileShown, readable } from '../app/shown';
import { useInboxMessages } from '../inbox/messages-store';
import { placesStore, type Listing } from '../triage/places';

type Of = ReadonlyMap<AppSessionId, Listing>;
export const isOpen = ({ placed }: Listing): boolean => placed.place === 'attention' || placed.place === 'working';
/** Whether what it says is told on its lead's line. One the person put away speaks for itself, as it does with no team. */
export const inTeam = (listing: Listing): boolean => listing.lead !== null && isOpen(listing);

type Ids = readonly AppSessionId[];
export type Roster = ReadonlyMap<AppSessionId, Ids>;
const NOBODY: Ids = [];
let last: { of: Of; roster: Roster } | null = null;
/** Who is in which team; a team that is as it was is the same list, so nothing draws for what its members write. */
export function rosterOf(of: Of): Roster {
  if (last?.of === of) return last.roster;
  const roster = new Map<AppSessionId, AppSessionId[]>();
  for (const listing of of.values()) {
    if (listing.lead === null || !inTeam(listing)) continue;
    const team = roster.get(listing.lead);
    if (team === undefined) roster.set(listing.lead, [listing.id]);
    else team.push(listing.id);
  }
  const was = last?.roster;
  const same = (lead: AppSessionId, team: Ids) => {
    const before = was?.get(lead);
    return before !== undefined && before.length === team.length && before.every((id, at) => id === team[at]) ? before : team;
  };
  last = { of, roster: new Map([...roster].map(([lead, team]) => [lead, same(lead, team)])) };
  return last.roster;
}
export const membersOf = (of: Of, lead: AppSessionId): Ids => rosterOf(of).get(lead) ?? NOBODY;

const messagesStore = readable(useInboxMessages);
/** How many messages of a session's the person has not read. */
export const useUnread = (id: AppSessionId): number => useWhileShown(messagesStore, (s) => s.sessions.get(id) ?? 0);
/** The same of the members of its team, together. */
export function useTeamUnread(lead: AppSessionId): number {
  const members = useWhileShown(placesStore, (places) => membersOf(places.of, lead));
  return useWhileShown(messagesStore, (s) => members.reduce((n, id) => n + (s.sessions.get(id) ?? 0), 0));
}

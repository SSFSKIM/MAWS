// The page's numbers, one for its bar and the sidebar's row (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "The
// page"): what waits, and the unread messages of the sessions the person talks to. A team's are told apart, on its lead's
// line and behind the Messages part's own.
import { useCallback } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useWhileShown } from '../app/shown';
import { unreadIn, useInboxMessages } from '../inbox/messages-store';
import { countOf, kindOf } from '../inbox/model';
import { useInboxWaiting } from '../inbox/waiting';
import { placesStore, type Places } from '../triage/places';
import { inTeam } from './roster';

/** The unread messages of members of teams, of all those unread. */
export const membersUnread = (sessions: ReadonlyMap<AppSessionId, number>, { of }: Places): number =>
  [...sessions].reduce((n, [id, unread]) => {
    const listing = of.get(id);
    return listing !== undefined && inTeam(listing) ? n + unread : n;
  }, 0);

export function useUnreadMessages(): { own: number; members: number } {
  const all = useInboxMessages((s) => unreadIn(s.projects));
  const sessions = useInboxMessages((s) => s.sessions);
  const members = useWhileShown(placesStore, useCallback((places: Places) => membersUnread(sessions, places), [sessions]));
  return { own: Math.max(0, all - members), members };
}
export const useQuestionCount = (): number => useInboxWaiting((s) => countOf(s.items.filter((item) => kindOf(item) === 'questions')));
export const useTaskCount = (): number => useInboxWaiting((s) => countOf(s.items.filter((item) => kindOf(item) === 'tasks')));

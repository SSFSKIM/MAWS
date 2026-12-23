// The record a card reads its session's folder, pull requests and facts from: this window's own. The one place the cards
// ask for it, so that a session a terminal holds on another machine is read as soon as its machine gives its record
// (`ux-remote-records`, `useHeldRecord`); until then it has none here, and each card says or leaves out what that costs.
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { useSessions } from '../stores/sessions';

export const useSessionRecord = (session: AppSessionId): SessionRecord | null => useSessions((s) => s.records.get(session) ?? null);

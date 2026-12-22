// What one session says of itself in a line, on a project's card and in its list: what it waits for, what it is doing, or
// the last thing it said. Each reads its own session, so one that streams draws its own line and no more.
import type { AppSessionId } from '@shared/graph/ids';
import { isActionable } from '@shared/attention/kinds';
import { previewLine } from '@shared/owner/preview';
import { formatAgo } from '@shared/app/date-format';
import { readable, useWhileShown } from '../app/shown';
import { nowClock } from '../app/use-now';
import { waitingItem } from '../attention/derive';
import { displayTitle, listedTitle, NEW_CHAT } from '../sessions/title';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { rowWake } from '../triage/copy';
import type { Listing } from '../triage/places';

const sessionsStore = readable(useSessions);
const attentionStore = readable(useAttention);
const LINE_MAX = 300;

export const useTitle = (id: AppSessionId): string =>
  useWhileShown(sessionsStore, (s) => {
    const record = s.records.get(id);
    const listed = s.listed.get(id);
    return record !== undefined ? displayTitle(record) : listed !== undefined ? listedTitle(listed) : NEW_CHAT;
  });

/** What it wants, or is doing; null when nothing is known of either. */
export function useLine({ id, placed, running }: Listing): string | null {
  const asked = useWhileShown(attentionStore, (s) => {
    const pending = selectPendingOf(s, id);
    const item = placed.why === 'error' ? pending.find((one) => one.kind === 'error') : waitingItem(pending)?.oldest;
    return item !== undefined && isActionable(item) ? item.summary : null;
  });
  const said = useWhileShown(sessionsStore, (s) => {
    const digest = s.digests.get(id);
    if (placed.why === 'blocked') return s.records.get(id)?.held?.what ?? null;
    return (running ? digest?.activity : null) ?? digest?.lastAssistantLine ?? null;
  });
  const waits = placed.place === 'attention' && (placed.why === 'blocked' || placed.why === 'error');
  const line = (waits ? asked : null) ?? said;
  if (line !== null) return previewLine(line, LINE_MAX) ?? line;
  return waits ? (placed.why === 'error' ? 'Stopped on an error' : 'Waits for your answer') : null;
}

export const ageOf = (at: number, now: number): string => formatAgo(Math.max(0, now - at), { narrow: true });

/** Its age, or when a snoozed one comes back. */
export const useWhen = ({ placed, activeAt }: Listing): string =>
  useWhileShown(nowClock, (now) => (placed.place === 'snoozed' && !placed.quiet ? rowWake(placed.wakesAt, now) : activeAt === 0 ? '' : ageOf(activeAt, now)));

export const useAgents = (id: AppSessionId): number => useWhileShown(sessionsStore, (s) => s.digests.get(id)?.childAgents.active ?? 0);

// What one session says of itself in a line, on a project's card and in its list: what it waits for, what it is doing, or
// the last thing it said. Each reads its own session, so one that streams draws its own line and no more.
import type { AppSessionId } from '@shared/graph/ids';
import { isActionable } from '@shared/attention/kinds';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { dateFormats } from '@shared/app/date-format';
import { readable, useWhileShown } from '../app/shown';
import { nowClock } from '../app/use-now';
import { heldLine, heldLineOf, waitingItem } from '../attention/derive';
import { MESSAGE_BACK } from '../attention/glyph';
import { agentsIn, digestOf, lastLineOf, toldOf } from '../sessions/told'; // RW10 G3
import { displayTitle, listedTitle, NEW_CHAT } from '../sessions/title';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useMessageBack } from '../stores/intents';
import { useSessions } from '../stores/sessions';
import { heldWords, requestWords, rowWake } from '../triage/copy';
import type { Listing } from '../triage/places';

const sessionsStore = readable(useSessions);
const attentionStore = readable(useAttention);
const LINE_MAX = 300;
const WORKING = 'Working';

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
    return item !== undefined && isActionable(item) ? requestWords(item) : null;
  });
  const said = useWhileShown(sessionsStore, (s) => {
    const digest = digestOf(s, id);
    const record = s.records.get(id);
    if (placed.why === 'blocked') return heldWords(record?.held?.what ?? toldOf(s, id)?.parts.held?.what);
    const last = lastLineOf(s, id);
    if (!running) return last;
    // of a session a terminal runs, with no bridge, only where it runs is known
    return digest?.activity ?? last ?? (record === undefined ? heldLineOf(toldOf(s, id)?.parts.holder) : heldLine(record)) ?? WORKING;
  });
  const back = useMessageBack(id);
  const waits = placed.place === 'attention' && (placed.why === 'blocked' || placed.why === 'error');
  if (back && !waits) return MESSAGE_BACK.label; // RW6
  const line = (waits ? asked : null) ?? said;
  if (line !== null) return plainLine(previewLine(line, LINE_MAX) ?? line);
  return waits ? (placed.why === 'error' ? 'Stopped on an error' : 'Waits for your answer') : null;
}

/** As its row in the sidebar says it: how long it has waited, when a snoozed one comes back, else its age. */
export const useWhen = ({ placed, activeAt }: Listing): string =>
  useWhileShown(nowClock, (now) => {
    if (placed.place === 'snoozed' && !placed.quiet) return rowWake(placed.wakesAt, now);
    const at = placed.place === 'attention' ? (placed.since ?? activeAt) : activeAt;
    return at === 0 ? '' : dateFormats().age(Math.max(0, now - at));
  });

/** How many agents of its own run; null where nobody said. */
export const useAgents = (id: AppSessionId): number | null => useWhileShown(sessionsStore, (s) => agentsIn(s, id));

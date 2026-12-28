// UX wave U10b (O-43; its execution document §F.3, M7 decision 6, B5): the session's mark on the bar's Open conversation
// and on Show chat, the one its sidebar row shows: a request waiting (the glyph of a session that needs approval), else
// (RW6) a message that came back unsent, in the same look, else unread (the row's dot). One mark at a time.
import type { AppSessionId } from '@shared/graph/ids';
import { calmWaiting, WAITING_TONE_CLASS, waitingItem } from '../attention/derive';
import { MESSAGE_BACK } from '../attention/glyph';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { SIDE_COPY } from '../side/copy';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useMessageBack } from '../stores/intents';
import { useSessions } from '../stores/sessions';

export type SessionMarkKind = 'waiting' | 'back' | 'unread';

// What the mark shows, in words for assistive technology (the architect's ruling of 2026-11-15): the side card's words
// for a session waiting on you, and the unread dot's own label.
export const SESSION_MARK_WORDS: Record<SessionMarkKind, string> = { waiting: SIDE_COPY.card.needs.other, back: MESSAGE_BACK.label, unread: 'Unread' };

export function useSessionMark(appSessionId: AppSessionId): SessionMarkKind | null {
  const waiting = useAttention((s) => waitingItem(selectPendingOf(s, appSessionId))?.tier === 1);
  const unread = useSessions((s) => s.records.get(appSessionId)?.unread === true);
  const back = useMessageBack(appSessionId);
  return waiting ? 'waiting' : back ? 'back' : unread ? 'unread' : null;
}

// L5 (the composite's writer, 2026-11-27): the waiting mark of a session whose waiting items are all sheet questions is calm.
export const useSessionMarkCalm = (appSessionId: AppSessionId): boolean => useAttention((s) => calmWaiting(selectPendingOf(s, appSessionId)));

// Drawn beside a control's own words or glyph; the control's name stays its own.
export function SessionMark({ mark, calm = false, className = '' }: { mark: SessionMarkKind; calm?: boolean; className?: string }) {
  const tone = calm && mark === 'waiting' ? 'calm' : 'warning';
  return mark !== 'unread' ? (
    <span aria-hidden data-session-mark={mark} data-tone={tone} className={`text-ui-sm leading-none ${WAITING_TONE_CLASS[tone]} ${className}`}>
      <AttentionSymbol char="◐" className="size-3.5" />
    </span>
  ) : (
    <span aria-hidden data-session-mark="unread" className={`block size-[5px] rounded-full bg-info ${className}`} />
  );
}

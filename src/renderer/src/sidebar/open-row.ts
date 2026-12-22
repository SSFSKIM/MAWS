// What opening a session's row does (§5.1, §5.7). It opens the session, in the focused pane or in a tab of its own; one
// that waits is opened where it waits: a question or a must-read of the owner channel at its mark, anything else at its
// request. A task of the board is in no transcript, so its session opens as any, and the row's card opens the board.
import { isBoardItem } from '@shared/attention/board-item';
import { waitsOnAnswer } from '@shared/attention/kinds';
import type { AppSessionId } from '@shared/graph/ids';
import { openAnchor, ownerAnchorOf } from '../attention/anchor';
import { waitingItem } from '../attention/derive';
import { showWaiting } from '../request-card/show-waiting';
import { openListed } from '../sessions/remote-openers';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';

/** False where nothing could open it: another machine's session, listed here alone, with no opener for its kind. */
export function openRow(id: AppSessionId, { newTab = false }: { newTab?: boolean } = {}): boolean {
  // Another machine's goes through its lane's opener whether its record is held or not: the opener also tries again for one
  // whose stream has ended
  const open = (session: AppSessionId): boolean => {
    if (openListed(session, newTab ? { newTab } : undefined)) return true;
    if (!useSessions.getState().records.has(session)) return false;
    useLayout.getState().openSession(session, newTab ? { how: 'tab' } : {});
    return true;
  };
  const oldest = waitingItem(selectPendingOf(useAttention.getState(), id))?.oldest;
  if (oldest === undefined || isBoardItem(oldest.id)) return open(id);
  const anchor = ownerAnchorOf(oldest);
  if (anchor !== null) {
    openAnchor(id, anchor, open);
    return true;
  }
  if (!open(id)) return false;
  showWaiting(id, waitsOnAnswer(oldest) ? oldest.id : null);
  return true;
}

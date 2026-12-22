// What opening a session's row does (§5.1, §5.7; session tabs, 2026-12-22). It goes to the session's space, or (`here`, the
// ⌘-click) opens its conversation as a tab of the shown one. One that waits is opened where it waits, its conversation
// uncovered in its space: a question or a must-read of the owner channel at its mark, anything else at its request. A task
// of the board is in no transcript, so its session opens as any, and the row's card opens the board.
import { isBoardItem } from '@shared/attention/board-item';
import { waitsOnAnswer } from '@shared/attention/kinds';
import type { AppSessionId } from '@shared/graph/ids';
import { openAnchor, ownerAnchorOf } from '../attention/anchor';
import { waitingItem } from '../attention/derive';
import { showWaiting } from '../request-card/show-waiting';
import { openListed } from '../sessions/remote-openers';
import { useSetup } from '../sessions/store';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';

// A record, or a chat not started yet
const heldHere = (id: AppSessionId): boolean => useSessions.getState().records.has(id) || useSetup.getState().intents.has(id);

/** False where nothing could open it: another machine's session, listed here alone, with no opener for its kind. */
export function openRow(id: AppSessionId, { here = false }: { here?: boolean } = {}): boolean {
  const oldest = waitingItem(selectPendingOf(useAttention.getState(), id))?.oldest;
  const waits = oldest !== undefined && !isBoardItem(oldest.id);
  // Another machine's goes through its lane's opener whether its record is held or not: the opener also tries again for one
  // whose stream has ended
  const open = (session: AppSessionId): boolean => {
    if (!openListed(session, here ? { here } : undefined)) {
      if (!heldHere(session)) return false;
      useLayout.getState().openSession(session, { here });
    }
    if (waits && !here) useLayout.getState().goToChat(session);
    return true;
  };
  if (!waits) return open(id);
  // Another machine's goes through its lane's opener whether its record is held or not: the opener also tries again for one
  // whose stream has ended
  const open = (session: AppSessionId): boolean => {
    if (openListed(session, here ? { here } : undefined)) return true;
    if (!heldHere(session)) return false;
    useLayout.getState().openSession(session, here ? { here } : {});
    return true;
  };
  if (here) return open(id);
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

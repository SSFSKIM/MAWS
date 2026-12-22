// What opening a session's row does (§5.1, §5.7; session tabs, 2026-12-22). It goes to the session's space, or (`here`, the
// ⌘-click) opens its conversation as a tab of the shown one. One that asks is opened where it asks: a question of the owner
// channel at its mark, anything else at its request. A task of the board is in no transcript, so its session opens as any,
// and the row's card opens the board.
import { isBoardItem } from '@shared/attention/board-item';
import { isActionable, waitsOnAnswer } from '@shared/attention/kinds';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { openAnchor, ownerAnchorOf } from '../attention/anchor';
import { waitingItem } from '../attention/derive';
import { showWaiting } from '../request-card/show-waiting';
import { openListed } from '../sessions/remote-openers';
import { useSetup } from '../sessions/store';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { conversationsInView } from '../stores/spaces';

// A record, or a chat not started yet
const heldHere = (id: AppSessionId): boolean => useSessions.getState().records.has(id) || useSetup.getState().intents.has(id);

// Something is asked of the person: a request to answer, or a question an agent left. A session that finished, failed or has
// something to read asks nothing.
const asks = (item: AttentionItem): boolean => !isBoardItem(item.id) && isActionable(item) && (waitsOnAnswer(item) || item.kind === 'async_input');

/**
 * False where nothing could open it: another machine's session, listed here alone, with no opener for its kind. A row that
 * asks is a visit for what it asks, so the chat is uncovered where it stands; any other shows the space as it was left
 * (Binding 5), its must-read reached only where the chat is in view.
 */
export function openRow(id: AppSessionId, { here = false }: { here?: boolean } = {}): boolean {
  const pending = selectPendingOf(useAttention.getState(), id);
  const asked = waitingItem(pending.filter(asks))?.oldest;
  // Another machine's goes through its lane's opener whether its record is held or not: the opener also tries again for one
  // whose stream has ended
  if (!openListed(id, here ? { here } : undefined)) {
    if (!heldHere(id)) return false;
    useLayout.getState().openSession(id, { here });
  }
  if (asked !== undefined && !here) useLayout.getState().goToChat(id);
  // Its oldest item comes first, as on its card: a must-read before the question
  const oldest = waitingItem(pending.filter((item) => !isBoardItem(item.id)))?.oldest;
  const anchor = [oldest, asked].map((item) => (item === undefined ? null : ownerAnchorOf(item))).find((at) => at !== null) ?? null;
  if (anchor !== null) {
    if (conversationsInView(useLayout.getState()).includes(id)) openAnchor(id, anchor, () => {});
  } else if (asked !== undefined) showWaiting(id, waitsOnAnswer(asked) ? asked.id : null);
  return true;
}

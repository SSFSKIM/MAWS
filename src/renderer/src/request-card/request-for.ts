// The one waiting item of a session that has a card of its own to answer in.
import type { AttentionItem } from '@shared/graph/attention';
import { isBoardItem } from '@shared/attention/board-item';
import { waitingItem } from '../attention/derive';

// Tasks have their own board lines, even when one predates a request. Held peer messages have no form.
export function requestFor(pending: AttentionItem[]) {
  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id)));
  return waiting?.tier === 1 ? waiting.oldest : null;
}

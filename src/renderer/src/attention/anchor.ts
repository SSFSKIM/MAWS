// P2-C (2026-10-10; the P2-C document, M6): where an owner-channel item points. A question an agent left or a must-read
// (`async_input`, `essential_unread`) carries the anchor of its mark (the message uuid, the text block, the span); opening
// it opens the session in its own space, in the report view, and jumps to the assistant text the anchor names once
// the tab's transcript holds its history. Every other item opens its session as before (navigation.ts).
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useLayout } from '../stores/layout';
import { goToPlace } from '../transcript/far/go';

/**
 * The marked text, and the conversation to look for it in; an older item may say none. `written`: it is the one the mark
 * was written in, and not the one its session was in when the item was last raised, which a `/clear` may have come before.
 */
export type ItemAnchor = NonNullable<AttentionItem['anchor']> & { conversation: SessionId | null; written: boolean };

// The item's anchor when it is one of the owner channel's two kinds, else null.
export const ownerAnchorOf = (item: AttentionItem): ItemAnchor | null =>
  (item.kind === 'async_input' || item.kind === 'essential_unread') && item.anchor !== undefined
    ? { ...item.anchor, conversation: item.markConversation ?? item.sessionId, written: item.markConversation !== undefined } : null;

// The session's own space with its conversation uncovered, as navigation opens it (the caller may open it its own way: the Needs-you row's).
const goToChat = (appSessionId: AppSessionId) => useLayout.getState().goToChat(appSessionId);

// The session opens at once, and the text is gone to by the one way to a place (transcript/far/go.ts). A miss where it is
// only supposed to be claims no loss.
export function openAnchor(appSessionId: AppSessionId, { messageUuid, blockIndex, conversation, written }: ItemAnchor, open: (appSessionId: AppSessionId) => void = goToChat): void {
  open(appSessionId);
  void goToPlace({
    tab: appSessionId, machine: isAddress(appSessionId) ? machineOf(appSessionId) : ipc.localMachine, view: 'report',
    place: { message: messageUuid, block: blockIndex, ...(conversation !== null && { conversation }) }, supposed: !written,
  });
}

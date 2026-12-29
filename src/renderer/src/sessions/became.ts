// The session each chat of this run became on another machine (RW9): what was under way for the chat when it started, a
// terminal's start or a page's port, goes on for the session. By the chat's id and by the bare id its machine was told.
import type { AppSessionId } from '@shared/graph/ids';
import { bareOf, isAddress } from '@shared/machine/address';

const became = new Map<string, AppSessionId>();

export function sayBecame(chat: AppSessionId, session: AppSessionId): void {
  became.set(chat, session);
  if (isAddress(chat)) became.set(bareOf(chat), session);
}
export const becameOf = (chat: string): AppSessionId | null => became.get(chat) ?? null;
/** Tests: forget what became of every chat. */
export const forgetBecame = (): void => became.clear();
/** The session a chat became, else the id itself: a tab opened for the chat is the session's now. */
export const nowOf = (owner: AppSessionId): AppSessionId => becameOf(owner) ?? owner;

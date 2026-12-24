// The Messages page's service, as the page server reaches it (docs/doperpowers/specs/2026-12-24-messages-page-design.md):
// the spine's `messages`, in process, as board-access.ts reaches the board's. On the daemon's run path, so it imports
// types and the spine seam's refusal and nothing else. A spine that cannot be had, or a root with no such service (an
// index it cannot use), is sheets.ts's `SheetsUnavailable`, which a request for data answers 503 with its reason.
import type { MessagesService } from '../../services/messages/service';
import { SpineUnavailable, type LazySpine } from '../spine-seam';
import { SheetsUnavailable } from './sheets';

export interface MessagesAccess {
  service(): Promise<MessagesService>; // rejects with SheetsUnavailable
  appOpen(): boolean; // MAWS's app is attached to this daemon, so it can be asked to show a session
}

// The stand-in a page with no spine is given: every request for data is unavailable.
export const NO_MESSAGES: MessagesAccess = { service: () => Promise.reject(new SheetsUnavailable('no-service')), appOpen: () => false };

export function messagesOf(spine: Pick<LazySpine, 'ensure'>, appOpen: () => boolean): MessagesAccess {
  return {
    appOpen,
    async service() {
      let root;
      try {
        root = await spine.ensure('command');
      } catch (error) {
        throw new SheetsUnavailable(error instanceof SpineUnavailable ? error.why : 'no-service');
      }
      if (root.messages === undefined) throw new SheetsUnavailable('no-service');
      return root.messages;
    },
  };
}

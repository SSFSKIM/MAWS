// The sessions a window's reply field is in, on a row or a card of one that no tab holds (RW10 G3). An act on another
// machine's session is made on what that session is now (its launch, its conversation), so main follows it as a tab would
// (./remote-interest.ts) from when the field has the keyboard until its message has gone, and as long after as any closed
// tab's. No row is followed for being on screen: a window names no more than it writes to, and all of them together hold
// REPLIES_MAX, the newest. Following starts no engine: that is a Send's.
//
// RW10 G10: the side threads a window draws beside their chats are named the same way (`remote.showing`), each window's own
// for as long as it draws them, with no bound over all windows: what is on screen is followed, as a tab is.
import type { ClientId, ClientRef } from '@shared/ipc/client';

export const REPLIES_MAX = 2;

export interface Replying {
  set(client: ClientRef, sessions: readonly string[]): void;
  now(): readonly string[];
}

/** What the windows name now, `most` of it over all of them. */
export function createReplying(moved: () => void, most: number = REPLIES_MAX): Replying {
  const windows = new Map<ClientId, readonly string[]>(); // the window that wrote last, last
  const known = new Set<ClientId>();
  return {
    set(client, sessions) {
      const before = windows.get(client.id) ?? [];
      if (before.length === sessions.length && before.every((id, at) => id === sessions[at])) return;
      windows.delete(client.id);
      if (sessions.length > 0) windows.set(client.id, sessions);
      if (!known.has(client.id)) {
        known.add(client.id);
        client.onGone(() => {
          known.delete(client.id);
          if (windows.delete(client.id)) moved();
        }); // at once for a page already gone
      }
      moved();
    },
    now: () => [...new Set([...windows.values()].flat().reverse())].slice(0, most),
  };
}

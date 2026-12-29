// The press that helps a folder is offered once (RW9 F2): where a tool beside the chat draws it with its reason, the line
// under the chat's heading (./PlaceLine.tsx) keeps its words, which say why nothing can be sent, and leaves the press to it.
import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';

const useDrawn = create<{ by: ReadonlyMap<AppSessionId, number> }>(() => ({ by: new Map() }));
const add = (chat: AppSessionId, n: number) =>
  useDrawn.setState(({ by }) => {
    const next = new Map(by);
    const now = (by.get(chat) ?? 0) + n;
    if (now > 0) next.set(chat, now);
    else next.delete(chat);
    return { by: next };
  });

/** Said by the tool that draws the press, while it is in view: before the page is painted, so it is never seen twice. */
export function useOffersBeside(chat: AppSessionId, offers: boolean): void {
  useLayoutEffect(() => {
    if (!offers) return;
    add(chat, 1);
    return () => add(chat, -1);
  }, [chat, offers]);
}
export const useOfferedBeside = (chat: AppSessionId): boolean => useDrawn((s) => s.by.has(chat));

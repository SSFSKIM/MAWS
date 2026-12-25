// When a message is read (docs/doperpowers/specs/2026-12-24-messages-page-design.md): its end has been on screen for a
// second with the window in front. One rule for the Messages page and the app's Inbox.
import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import type { ToldMessage } from '@shared/messages/model';

const SEEN_MS = 1_000;
const LOOK_MS = 250;

/** Tells which unread messages' ends the person has had before them. `covered`: something of the app's own stands over the list. */
export function useSeen(scroller: RefObject<HTMLElement | null>, messages: readonly Pick<ToldMessage, 'id' | 'unread'>[] | null, onSeen: (ids: string[]) => void, covered = false): void {
  const since = useRef(new Map<string, number>()); // each end on screen, and since when the person could see it
  const look = useEffectEvent(() => {
    const now = Date.now();
    if (covered || document.visibilityState !== 'visible' || !document.hasFocus()) {
      for (const id of since.current.keys()) since.current.set(id, now);
      return;
    }
    const unread = new Set(messages?.flatMap((message) => (message.unread ? [message.id] : [])));
    const seen = [...since.current].flatMap(([id, at]) => (unread.has(id) && now - at >= SEEN_MS ? [id] : []));
    if (seen.length > 0) onSeen(seen);
  });
  useEffect(() => {
    const root = scroller.current;
    if (root === null || messages === null) return;
    const ends = since.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = target.getAttribute('data-message-end')!;
          if (!isIntersecting) ends.delete(id);
          else if (!ends.has(id)) ends.set(id, Date.now());
        }
      },
      { root },
    );
    for (const end of root.querySelectorAll('[data-message-end]')) observer.observe(end);
    return () => observer.disconnect();
  }, [scroller, messages]);
  const owed = messages?.some((message) => message.unread) === true;
  useEffect(() => {
    if (!owed) return;
    const timer = setInterval(() => look(), LOOK_MS);
    return () => clearInterval(timer);
  }, [owed]);
}

// When a message is read (docs/doperpowers/specs/2026-12-24-messages-page-design.md): its end has been on screen for a
// second with the window in front. One rule for the Messages page and the app's Inbox.
import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import type { ToldMessage } from '@shared/messages/model';

const SEEN_MS = 1_000;
const LOOK_MS = 250;
const idOf = (end: Element) => end.getAttribute('data-message-end')!;

/** Tells which unread messages' ends the person has had before them. `covered`: something of the app's own stands over the
 * list. `onLeft`: a message whose end is no longer there to be seen, so that a next look at it is a new one. */
export function useSeen(scroller: RefObject<HTMLElement | null>, messages: readonly Pick<ToldMessage, 'id' | 'unread'>[] | null, onSeen: (ids: string[]) => void, covered = false, onLeft?: (id: string) => void): void {
  const since = useRef(new Map<Element, number>()); // each end on screen, and since when the person could see it
  const look = useEffectEvent(() => {
    const now = Date.now();
    if (covered || document.visibilityState !== 'visible' || !document.hasFocus()) {
      for (const end of since.current.keys()) since.current.set(end, now);
      return;
    }
    const unread = new Set(messages?.flatMap((message) => (message.unread ? [message.id] : [])));
    const seen = [...since.current].map(([end, at]) => [idOf(end), at] as const).flatMap(([id, at]) => (unread.has(id) && now - at >= SEEN_MS ? [id] : []));
    if (seen.length > 0) onSeen(seen);
  });
  const leave = useEffectEvent((end: Element) => {
    if (since.current.delete(end)) onLeft?.(idOf(end));
  });
  useEffect(() => {
    const root = scroller.current;
    if (root === null || messages === null) return;
    const ends = since.current;
    for (const end of ends.keys()) if (!end.isConnected) leave(end); // its message is one line now: drawn whole again, it is timed anew
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) leave(target);
          else if (!ends.has(target)) ends.set(target, Date.now());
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

import { useEffect, useRef, type RefObject } from 'react';
import { INBOX } from '../../inbox/copy';

export const QUIET = 'flex h-7 shrink-0 items-center rounded-sm px-2 text-ui whitespace-nowrap text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

/** Older messages come as the list's end comes near; the button is the same for the keyboard, and where they do not come of themselves (`alone` false), as
 * after a read that failed. */
export function Older({ root, loading, alone, onOlder }: { root: RefObject<HTMLDivElement | null>; loading: boolean; alone: boolean; onOlder(): void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loading || !alone || end.current === null) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting === true && onOlder(), { root: root.current, rootMargin: '600px' });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [root, loading, alone, onOlder]);
  return (
    <div ref={end} className="flex justify-center py-4">
      <button type="button" disabled={loading} onClick={onOlder} className={QUIET}>
        {INBOX.older}
      </button>
    </div>
  );
}

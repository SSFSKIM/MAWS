// When a page about another machine looks there: as it is opened, and as the person comes back to it after a while. Never by a
// clock, and not while it is behind another page or tab or in a hidden window, where nobody looks.
import { useEffect, useRef } from 'react';
import { useShown } from '../app/shown';

/** How long a look stands for a page that is opened again, and how long one is away before coming back is a look again. */
export const LOOK_AGAIN_MS = 60_000;

/** `due`: the last look is old enough, or there was none. */
export function useLookAgain(there: boolean, due: () => boolean, look: () => unknown): void {
  const shown = useShown();
  const now = useRef({ due, look });
  useEffect(() => void (now.current = { due, look }));
  useEffect(() => {
    if (!there || !shown) return;
    const again = () => { if (now.current.due()) void now.current.look(); };
    again();
    let left: number | null = null; // the window stays on screen while the person works in another
    const leave = () => void (left = Date.now());
    const back = () => {
      if (left !== null && Date.now() - left >= LOOK_AGAIN_MS) again();
      left = null;
    };
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    return () => {
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
    };
  }, [there, shown]);
}

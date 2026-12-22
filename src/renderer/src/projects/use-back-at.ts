// Where the grid was left: scrolled as it was, with the keyboard on the card of the project whose list was open.
import { useLayoutEffect, type RefObject } from 'react';
import type { GroupKey } from '../triage/places';

let scrolled = 0;

function comeBack(element: HTMLElement, from: GroupKey): void {
  element.scrollTop = scrolled;
  element.querySelector<HTMLElement>(`[data-project-card="${CSS.escape(from)}"]`)?.focus({ preventScroll: scrolled > 0 });
}

export function useBackAt(scroller: RefObject<HTMLElement | null>, from: GroupKey | null): void {
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    if (from !== null) comeBack(element, from);
    return () => void (scrolled = element.scrollTop);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- at the grid's return alone
  }, []);
}

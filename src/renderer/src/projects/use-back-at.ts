// Where the grid was left: scrolled as it was, with the keyboard on the card of the project whose list was open.
import { useLayoutEffect, useState, type RefObject } from 'react';
import { usePagePlace } from '../pages/place';
import type { GroupKey } from '../triage/places';

const left = new Map<string | null, number>(); // by the place the grid is drawn in

function comeBack(element: HTMLElement, from: GroupKey, scrolled: number): void {
  element.scrollTop = scrolled;
  element.querySelector<HTMLElement>(`[data-project-card="${CSS.escape(from)}"]`)?.focus({ preventScroll: scrolled > 0 });
}

export function useBackAt(scroller: RefObject<HTMLElement | null>, from: GroupKey | null): void {
  const [cameFrom] = useState(from); // at the grid's return alone
  const { tab } = usePagePlace();
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null) return;
    if (cameFrom !== null) comeBack(element, cameFrom, left.get(tab) ?? 0);
    return () => void left.set(tab, element.scrollTop);
  }, [scroller, cameFrom, tab]);
}

// Whether a frame's place is near the view (the Task Board's B7, Y31; J6's third condition): a frame runs only while its
// place is within NEAR_MARGIN of what its scrolling box shows, and is unmounted when it leaves. The box is the nearest
// ancestor that scrolls, not the window: an observer rooted at the window sees a place below a scrolled panel's edge as
// clipped, whatever its margin. Where the engine has no IntersectionObserver, a place is always near.
import { useEffect, useState } from 'react';

export const NEAR_MARGIN = '600px';

const scrolls = (element: Element): boolean => /(auto|scroll|overlay)/.test(getComputedStyle(element).overflowY);

function scrollParentOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) if (scrolls(parent)) return parent;
  return null;
}

/** Whether `element` is within NEAR_MARGIN of its scrolling box's view, as it changes; false until it is seen so. */
export function useNear(element: Element | null): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (element === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last !== undefined) setNear(last.isIntersecting);
    }, { root: scrollParentOf(element), rootMargin: NEAR_MARGIN });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return near;
}

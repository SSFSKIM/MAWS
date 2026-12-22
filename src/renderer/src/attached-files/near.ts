// When a place nears the view (the Task Board's B7, Y31): a picture's bytes are asked for as its place comes within
// NEAR_MARGIN of what its scrolling box shows. The box is the nearest ancestor that scrolls, not the window: an observer
// rooted at the window sees a place below a scrolled panel's edge as clipped, whatever its margin.
export const NEAR_MARGIN = '600px';

const scrolls = (element: Element): boolean => /(auto|scroll|overlay)/.test(getComputedStyle(element).overflowY);

function scrollParentOf(element: Element): Element | null {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) if (scrolls(parent)) return parent;
  return null;
}

/** Calls `near` once, when `element` comes within NEAR_MARGIN of its scrolling box's view; at once where the engine has no IntersectionObserver. Answers the stop. */
export function whenNear(element: Element, near: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    near();
    return () => {};
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      near();
    },
    { root: scrollParentOf(element), rootMargin: NEAR_MARGIN },
  );
  observer.observe(element);
  return () => observer.disconnect();
}

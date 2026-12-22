// The shell's one breakpoint, measured on the window (ux-wave's answer 10): wide from `SHELL_WIDE_PX`, one pane at a time
// below. The shell and the places that draw two panes side by side (the fleet, Messages) read it here.
import { useSyncExternalStore } from 'react';

/** Wide from here, one pane at a time below. */
export const SHELL_WIDE_PX = 900;

const WIDE = `(min-width: ${SHELL_WIDE_PX}px)`;
const subscribeWide = (changed: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const isWide = () => matchMedia(WIDE).matches;

export const useWide = (): boolean => useSyncExternalStore(subscribeWide, isWide);

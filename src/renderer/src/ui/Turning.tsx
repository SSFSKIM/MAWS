// A drawing that turns while something runs. The animation is a span's, never the svg's own: Chromium turns a box on the
// compositor, and an svg by drawing the page again at every frame of the display, which cost a quarter of a core for as
// long as one mark turned in the sidebar.
import type { AnimationEvent, ReactNode } from 'react';

// Every mark takes its steps at the same moment, whenever it began: twenty that each kept their own would have the
// window drawn for each of them
const inStep = ({ currentTarget }: AnimationEvent<HTMLElement>) => {
  for (const animation of currentTarget.getAnimations()) animation.startTime = 0;
};

/** `className` gives its size, which is its child's. */
export const Turning = ({ className, children }: { className: string; children: ReactNode }) => (
  <span onAnimationStart={inStep} className={`inline-grid shrink-0 animate-spin motion-reduce:animate-none ${className}`}>
    {children}
  </span>
);

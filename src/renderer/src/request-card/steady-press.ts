// A press that acts from a card: the pointer's own, on a block that is whole on screen, uncovered, and has stood where it
// is for a moment. A card of the session's column can move under a still pointer (another card grows, a request is
// answered and the next takes its place), so a press meant for what stood there before does nothing here. The times are
// the prompt guard's (./prompt-guard.ts); to them this adds the block's place, told by an intersection observer whose
// view is the block's own rectangle, so nothing is read while nothing moves. A press on a block not wholly in view
// brings it into view and does nothing else.
import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { PROMPT_GRACE_MS, watchPrompt } from './prompt-guard';

interface Steady {
  may(now: number): boolean;
  movedAt(now: number): number;
  dispose(): void;
}

const samePlace = (a: DOMRect, b: DOMRect) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

function watchSteady(block: HTMLElement): Steady {
  const prompt = watchPrompt(block, block);
  let place = block.getBoundingClientRect();
  let moved = -Infinity;
  let observer: IntersectionObserver | null = null;
  const arm = () => {
    observer?.disconnect();
    place = block.getBoundingClientRect();
    if (place.width === 0 || place.height === 0) return;
    let first: number | null = null;
    const margin = [place.top, window.innerWidth - place.right, window.innerHeight - place.bottom, place.left].map((side) => `${-Math.floor(side)}px`).join(' ');
    observer = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return;
        if (first === null) return void (first = entry.intersectionRatio);
        see(performance.now());
      },
      { rootMargin: margin, threshold: [0, 0.25, 0.5, 0.75, 0.9, 0.99, 1] },
    );
    observer.observe(block);
  };
  const see = (now: number) => {
    if (samePlace(place, block.getBoundingClientRect())) return;
    moved = now;
    arm();
  };
  arm();
  return {
    may: (now) => {
      see(now);
      return prompt.mayAllow(now) && now - moved >= PROMPT_GRACE_MS;
    },
    movedAt: (now) => {
      see(now);
      return moved;
    },
    dispose: () => {
      observer?.disconnect();
      prompt.dispose();
    },
  };
}

/** The handlers of a block's acting buttons. `subject`: what the block says; another starts the wait again. */
export function useSteadyPress(block: RefObject<HTMLElement | null>, subject: unknown) {
  const steady = useRef<Steady | null>(null);
  const down = useRef<{ on: EventTarget; at: number } | null>(null);
  useLayoutEffect(() => {
    if (block.current === null) return;
    const watch = watchSteady(block.current);
    steady.current = watch;
    down.current = null;
    return () => {
      watch.dispose();
      if (steady.current === watch) steady.current = null;
    };
  }, [block, subject]);
  return {
    /** The keyboard stays where the person was typing. */
    onMouseDown: (event: MouseEvent<HTMLButtonElement>) => event.preventDefault(),
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      const now = performance.now();
      down.current = null;
      if (event.button !== 0 || event.currentTarget.disabled) return;
      if (steady.current?.may(now) === true) down.current = { on: event.currentTarget, at: now };
      else block.current?.scrollIntoView({ block: 'nearest' });
    },
    /** What a click is: the pointer's own steady press, one that came too soon or moved, or not a pointer's at all. */
    read: (event: MouseEvent<HTMLButtonElement>): 'press' | 'unsteady' | 'keyboard' => {
      const held = down.current;
      down.current = null;
      if (event.detail === 0) return 'keyboard';
      return held !== null && held.on === event.currentTarget && steady.current !== null && steady.current.movedAt(performance.now()) <= held.at ? 'press' : 'unsteady';
    },
  };
}

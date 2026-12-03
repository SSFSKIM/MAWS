// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 34, Interfaces
// §K): find's chunk, loaded by a mounted transcript's lazy host (`view/find-host.tsx`) at the first ⌘F or ⌘G and never
// before, so a transcript that is never searched, the desk's included, loads none of it. It gives the host one mount: the
// controller with the app's clock, frame and reveal, and the marks of a row the list mounts.
import type { RowId } from '../../model/rows';
import { createFindController, type FindController, type FindDeps, type FindMatch } from './controller';
import { fold } from '../../model/find';
import { cssMarks, registerRowMarks, type MarkRegistry } from './marks';
import { revealAndTell, settleWatching } from './reveal';
import { OPEN_MOTION, prefersReducedMotion } from '../../../ui/disclosure';

export { FindBar } from './FindBar';

export interface FindMount {
  controller: FindController;
  /** Marks a mounted row's matches, and keeps them current while it stays mounted; the disposer takes them away. */
  attach(row: RowId, element: Element): () => void;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const CLOCK = { now: () => performance.now(), yield: () => new Promise<void>((resolve) => setTimeout(resolve, 0)) };
// A fold's opening motion run out, and the frame after it drawn (none to wait for under reduced motion)
const opened = () => new Promise<void>((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : OPEN_MOTION.ms)).then(nextFrame);

export function mountFind(deps: Omit<FindDeps, 'clock' | 'frame' | 'reveal'>, registry: MarkRegistry | null = cssMarks()): FindMount {
  const controller = createFindController({
    ...deps,
    clock: CLOCK,
    frame: nextFrame,
    reveal: async (resolve, open, stale) => {
      const list = deps.list();
      if (list !== null) await revealAndTell(resolve, { list, disclosures: { isOpen: deps.disclosures.isOpen, open }, frame: nextFrame, settle: () => settleWatching(list.scrollElement, opened), stale });
    },
  });
  return {
    controller,
    attach(row, element) {
      if (registry === null) return () => {};
      let shown: readonly FindMatch[] | null = null;
      let off = () => {};
      const follow = () => {
        const matches = controller.matchesOf(row);
        if (matches === shown) return;
        shown = matches;
        off();
        off = registerRowMarks(element, matches, fold(controller.state().query).folded, registry);
      };
      follow();
      const unsubscribe = controller.subscribe(follow);
      return () => {
        unsubscribe();
        off();
      };
    },
  };
}

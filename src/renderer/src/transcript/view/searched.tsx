// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27; decision
// 31: a row a mod draws has no scope): whether what is drawn here is MAWS's own drawing of a row's words, shown and
// unchanged. A searched part's scope (`data-find-part`) is drawn only inside one: a mod's site that rewrites the words or
// conceals MAWS's drawing, and a placeholder standing for the row, draw none, so find reads and marks nothing there.
import { createContext, useContext, type ReactNode } from 'react';

const Searched = createContext(true);

/** What its children draw is MAWS's own drawing of the row's words, shown and unchanged, only `when` it is so here and
 *  everywhere around. */
export function SearchedDrawing({ when, children }: { when: boolean; children: ReactNode }) {
  const around = useContext(Searched);
  return <Searched value={around && when}>{children}</Searched>;
}

/** Whether a searched part's scope may be drawn here. */
export function useSearched(): boolean {
  return useContext(Searched);
}

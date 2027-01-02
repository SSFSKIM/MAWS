// The fold at the foot of a list of sheets, over those with nothing left for the person. Folded each time the list opens.
import { useState, type ReactNode } from 'react';

/** A row of a list of sheets, the fold's own line among them. */
export const SHEET_ROW = 'flex w-full min-w-0 flex-wrap items-baseline gap-x-2 rounded-sm px-2.5 py-1.5 text-left text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2';

export function SheetFold({ words, children }: { words: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section data-sheet-fold="" className="flex min-w-0 flex-col gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${SHEET_ROW} text-ui-sm font-semibold text-fg-muted pointer-coarse:min-h-11 pointer-coarse:items-center`}>
        {words}
      </button>
      {open && children}
    </section>
  );
}

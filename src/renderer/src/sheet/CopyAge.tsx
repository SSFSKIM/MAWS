// KS3's line (the hosted store's H7, "The look": docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): how
// old a part's copy is, with the copy's exact time a press away. The line is a disclosure button: pressing it, by
// pointer, touch or keyboard, shows the exact time beside it (`aria-expanded`), so a phone and a keyboard reach what a
// hover alone would hide.
import { useState } from 'react';

export interface CopyAgeProps {
  text: string; // "‹Mac› · copy from 2h ago"
  exact?: string; // the copy's time in full; absent (no copy yet): the line is text alone
  className?: string;
}

export function CopyAge({ text, exact, className = '' }: CopyAgeProps) {
  const [open, setOpen] = useState(false);
  if (exact === undefined) {
    return (
      <p data-sheet-behind="" className={`m-0 text-ui-sm text-fg-muted ${className}`}>
        {text}
      </p>
    );
  }
  return (
    <p data-sheet-behind="" className={`m-0 text-ui-sm text-fg-muted ${className}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-sm text-left outline-accent hover:text-fg focus-visible:outline-2">
        {text}
      </button>
      {open && <span data-sheet-behind-exact=""> · {exact}</span>}
    </p>
  );
}

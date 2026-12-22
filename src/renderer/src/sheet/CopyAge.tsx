// KS3's line (the hosted store's H7, "The look": docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): how
// old a part's copy is, with the copy's exact time a press away. The line is a disclosure button: pressing it, by
// pointer, touch or keyboard, shows the exact time beside it (`aria-expanded`), so a phone and a keyboard reach what a
// hover alone would hide. The Task Board draws its own KS3 lines with it too, through this directory's index.
import { useState, type ComponentPropsWithoutRef } from 'react';

export interface CopyAgeProps extends Omit<ComponentPropsWithoutRef<'p'>, 'children'> {
  text: string; // "‹Mac› · copy from 2h ago"
  exact?: string; // the copy's time in full; absent (no copy yet): the line is text alone
  mark?: string; // the line's data attribute, `data-‹mark›`, and the exact time's, `data-‹mark›-exact`
}

export function CopyAge({ text, exact, mark = 'sheet-behind', className = '', ...rest }: CopyAgeProps) {
  const [open, setOpen] = useState(false);
  const lineMark = `data-${mark}`; // a computed key the React Compiler takes is an identifier
  const exactMark = `data-${mark}-exact`;
  const line = { ...rest, [lineMark]: '', className: `m-0 text-ui-sm text-fg-muted ${className}` };
  if (exact === undefined) return <p {...line}>{text}</p>;
  return (
    <p {...line}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-sm text-left outline-accent hover:text-fg focus-visible:outline-2">
        {text}
      </button>
      {open && <span {...{ [exactMark]: '' }}> · {exact}</span>}
    </p>
  );
}

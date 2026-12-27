// A part of the status under its heading, what goes with the heading after it and its act at the end of the line.
import type { ReactNode } from 'react';

export function Part({ title, beside = null, act = null, children }: { title: string; beside?: ReactNode; act?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="mb-1.5 flex min-w-0 items-center gap-2 text-ui-sm">
        <h3 className="m-0 min-w-0 truncate text-ui-sm font-semibold text-fg-muted">{title}</h3>
        {beside !== null && <span className="shrink-0 text-fg-faint tabular-nums">{beside}</span>}
        {act !== false && act !== null && <span className="ml-auto shrink-0">{act}</span>}
      </div>
      {children}
    </section>
  );
}

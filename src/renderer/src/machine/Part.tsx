// One part of a machine's page: its name beside it, or over it where the page is narrow.
import type { ReactNode } from 'react';

export function Part({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return (
    <section data-machine-part={name} aria-label={label} className="grid border-t border-border py-[9px] @xl/machine:grid-cols-[132px_minmax(0,1fr)]">
      <h3 className="m-0 px-2 pt-1.5 text-ui-sm font-normal text-fg-muted @xl/machine:px-0">{label}</h3>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

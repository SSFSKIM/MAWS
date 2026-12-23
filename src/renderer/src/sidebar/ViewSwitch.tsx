// The sidebar's two views as one switch (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): a
// tab list of two over the list beneath it, one tab stop that the arrow keys move and select in.
import type { KeyboardEvent } from 'react';
import type { SidebarView } from '@shared/ipc/schema/layout';
import { SIDEBAR } from './copy';

const VIEWS = ['attention', 'projects'] as const;

export function ViewSwitch({ view, onChange }: { view: SidebarView['view']; onChange(view: SidebarView['view']): void }) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const to = event.key === 'ArrowLeft' ? 0 : 1;
    onChange(VIEWS[to]);
    event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div role="tablist" aria-label={SIDEBAR.views} className="mx-2.5 mt-1 mb-1.5 flex shrink-0 rounded-md bg-bg-hover p-0.5">
      {VIEWS.map((one) => (
        <button
          key={one}
          type="button"
          role="tab"
          aria-selected={view === one}
          aria-controls="sidebar-list"
          tabIndex={view === one ? 0 : -1}
          onClick={() => onChange(one)}
          onKeyDown={onKeyDown}
          className={`h-6 flex-1 rounded-sm text-center text-ui-sm outline-focus select-none focus-visible:outline-2 ${view === one ? 'bg-bg-raised font-medium text-fg shadow-strip' : 'text-fg-muted hover:text-fg'}`}
        >
          {SIDEBAR[one]}
        </button>
      ))}
    </div>
  );
}

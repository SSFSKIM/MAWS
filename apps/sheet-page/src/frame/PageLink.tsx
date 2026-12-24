import type { MouseEvent, ReactNode } from 'react';
import { pathOf, type Place } from '../route';

// A plain click moves the page without a load; a modified or middle click is the browser's, as on any link
export const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

// An in-page link: a plain click moves the page without a load
export function PageLink({ to, navigate, className, current, children }: { to: Place; navigate(place: Place): void; className: string; current?: boolean; children: ReactNode }) {
  return (
    <a
      href={pathOf(to)}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        navigate(to);
      }}
      className={className}
      aria-current={current ? 'true' : undefined}
    >
      {children}
    </a>
  );
}

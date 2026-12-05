// An in-page link (the local page's PageLink, apps/sheet-page/src/frame/Frame.tsx): a real link to the address, which a
// plain click follows without a load; a modified or middle click is the browser's, as on any link.
import type { MouseEvent, ReactNode } from 'react';
import { addressOf, type Route } from '../addresses';
import { useShell } from './context';

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function PageLink({ to, className, current, children }: { to: Route | string; className: string; current?: boolean; children: ReactNode }) {
  const { go } = useShell();
  return (
    <a
      href={typeof to === 'string' ? to : addressOf(to)}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        go(to);
      }}
      className={className}
    >
      {children}
    </a>
  );
}

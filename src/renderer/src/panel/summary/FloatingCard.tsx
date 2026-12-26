import type { ReactNode } from 'react';
import { CardFrame } from './parts';

// A quiet card's fold, which is the layout store's (`cards.open`, UX wave U8b): remembered per device, across sessions and
// relaunches. `Summary.tsx` hands each card its own.
export interface CardFold { open: boolean; onToggle(): void }

// A disclosure mounts its detail only while open, so a folded card makes no read of its detail.
export function FloatingCard({ title, summary, open, onToggle, children }: { title: string; summary: ReactNode; children: ReactNode } & CardFold) {
  return (
    <CardFrame title={title} right={summary} fold={{ open, onToggle }}>
      <div className="flex min-w-0 flex-col gap-2 px-1.5 pt-1 pb-1.5">{children}</div>
    </CardFrame>
  );
}

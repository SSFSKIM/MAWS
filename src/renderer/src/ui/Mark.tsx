// The control owns the name and hit area. The drawing uses the surrounding ink, including in forced colours.
// The 20-unit canvas leaves ~2 units of air; details intended for 12–14px slots use bolder, simpler paths.
import type { ReactNode } from 'react';

export type MarkSize = { className?: string };

export function Mark({ children, className = 'size-4.5' }: MarkSize & { children: ReactNode }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      {children}
    </svg>
  );
}

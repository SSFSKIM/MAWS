// Which sheets the person has in view, so that a note on one of them is told where it is (./not-applied.ts; the hosted
// store's H8).
import { useEffect } from 'react';

/** The sheets in view, by key, each as often as it is drawn. */
const inView = new Map<string, number>();
/** Says, while a surface draws a sheet in view, that a note on it is seen. */
export function useSheetInView(key: string | null, shown: boolean): void {
  useEffect(() => {
    if (key === null || !shown) return;
    inView.set(key, (inView.get(key) ?? 0) + 1);
    return () => {
      const left = (inView.get(key) ?? 1) - 1;
      if (left > 0) inView.set(key, left);
      else inView.delete(key);
    };
  }, [key, shown]);
}

export const isInView = (key: string): boolean => inView.has(key);

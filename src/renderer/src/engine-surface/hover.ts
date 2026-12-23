// The hover groups of a mod's drawing (d.ts BoxHoverProps `scope`): every element of one mod under one `scope`, in any
// place of its session, lights while the pointer is over any of them, so a mark on a message can light a row of the band.
// Without a scope an element follows its nearest keyed Box, which SurfaceTree.tsx keeps itself.
import { useEffect, useRef, useSyncExternalStore } from 'react';

const over = new Map<string, number>(); // how many of a group's elements the pointer is over: a Box and what is in it
const listeners = new Set<() => void>();
function move(group: string, by: 1 | -1): void {
  const count = (over.get(group) ?? 0) + by;
  if (count > 0) over.set(group, count);
  else over.delete(group);
  if ((by === 1 && count === 1) || count === 0) for (const listener of listeners) listener();
}
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const never = () => () => {};

export const groupOf = (appSessionId: string, plugin: string | undefined, scope: unknown): string | null =>
  plugin !== undefined && typeof scope === 'string' && scope !== '' ? `${appSessionId}\u0000${plugin}\u0000${scope}` : null;

/** Whether a group is lit, and the pointer's coming and going over one element of it; null for an element of none. */
export function useHoverGroup(group: string | null): { lit: boolean; onMouseEnter: () => void; onMouseLeave: () => void } | null {
  const lit = useSyncExternalStore(group === null ? never : subscribe, () => group !== null && over.has(group));
  const held = useRef<string | null>(null);
  const hold = (next: string | null) => {
    if (held.current === next) return;
    if (held.current !== null) move(held.current, -1);
    held.current = next;
    if (next !== null) move(next, 1);
  };
  // an element that goes, or changes group, under a resting pointer lets its group go
  useEffect(() => () => {
    if (held.current !== null) move(held.current, -1);
    held.current = null;
  }, [group]);
  return group === null ? null : { lit, onMouseEnter: () => hold(group), onMouseLeave: () => hold(null) };
}

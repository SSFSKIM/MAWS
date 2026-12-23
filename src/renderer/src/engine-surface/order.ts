// The order of a surface's asks and of a field's round trips, on one counter: a drawing counts for a field only when it
// was asked after the field's last round trip closed (./field-sync.ts), whatever order the answers land in.
import type { SurfaceNode } from './tree';

let count = 0;
export const tick = (): number => (count += 1);

const asked = new WeakMap<object, number>();
/** Notes when the ask that drew `tree` was sent. */
export function noteAsked(tree: SurfaceNode | null, at: number): void {
  if (tree !== null && typeof tree !== 'string') asked.set(tree, at);
}
/** When the ask that drew `tree` was sent; undefined for a tree no ask of the registry's drew. */
export const askedAt = (tree: SurfaceNode): number | undefined => (typeof tree === 'string' ? undefined : asked.get(tree));

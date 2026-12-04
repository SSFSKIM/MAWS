// The types of scripts/heap-owners.mjs, for test/support/heap-summary.ts (perf-under-load M1's owners diagnostic).
export const NODE_TYPES: readonly string[];
export const NODE_CLASSES: readonly string[];
export function declaredNames(path: string): Set<string>;
export function vettedNames(declared?: Iterable<string>): Set<string>;
export interface HeapOwner {
  name: string;
  count: number;
  selfKiB: number;
  retainedKiB: number;
}
export function heapOwners(path: string, options?: { top?: number; chunkBytes?: number; names?: Set<string> }): Promise<{ totalKiB: number; objects: number; owners: HeapOwner[] }>;

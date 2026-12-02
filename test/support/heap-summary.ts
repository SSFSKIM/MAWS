// A heap snapshot's owners (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's *owners* diagnostic;
// DL-12, DL-33): retained size by owning class from the snapshot's dominator tree, through scripts/heap-owners.mjs (the
// reader M17's day summary uses), with labels only from vetted names: the runtime's and Node's classes and the names the
// build's bundles declare as a class or function. Nothing a heap holds (a transcript, a path, a title) can become a
// label. The snapshot is deleted once read, whatever happened, so only the summary leaves the machine.
import { rmSync } from 'node:fs';
import { declaredNames, heapOwners, vettedNames, type HeapOwner } from '../../scripts/heap-owners.mjs';

export interface HeapSummary {
  totalKiB: number;
  objects: number;
  owners: HeapOwner[];
}

export async function heapSummary(snapshot: string, { bundles = [], top = 30 }: { bundles?: readonly string[]; top?: number } = {}): Promise<HeapSummary> {
  try {
    const declared = bundles.flatMap((bundle) => [...declaredNames(bundle)]);
    return await heapOwners(snapshot, { top, names: vettedNames(declared) });
  } finally {
    rmSync(snapshot, { force: true });
  }
}

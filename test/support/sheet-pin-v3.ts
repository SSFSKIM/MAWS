// The question sheet's C8, M3's pin commit (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md,
// M3 "Decisions"): the set at version 3 is pinned before the reader learns its members, so the walkers that hold the
// reader's model equal to a fixture's `show.*.json` compare, for the eight cases version 3 adds and only for them, with
// the members this reader does not project yet taken out of the expected side. Green on class 1a, that is H20's
// observation that the reader before C8 reads every record of version 3. The commit after it removes this file.
const V3_CASES = new Set(['keeper-adopted', 'keeper-chain', 'seam-cleared', 'seam-landed', 'fallback-asked', 'refused-not-keeper', 'refused-fell-back', 'refused-stale']);
const TOP = ['keeper', 'keeperGen', 'formerKeepers', 'fallback'];

type Json = Record<string, unknown>;

/** The expected model of `name`'s side as the reader before C8 computes it: `show.*.json` less what it does not project. */
export function projectedBeforeC8(name: string, want: unknown): unknown {
  if (!V3_CASES.has(name) || want === null) return want;
  const model = structuredClone(want) as Json;
  for (const member of TOP) delete model[member];
  for (const entry of Object.values(model.closed as Record<string, Json>)) delete entry.reason;
  return model;
}

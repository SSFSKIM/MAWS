// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, acceptance 26): the
// measured find scenes' split of a window's tasks at find's jump. The window is read as the gaps between a message
// channel's pings, each gap bounding one task (e2e/transcript.spec.ts, `startTaskWatch`). Find's own budget runs from the
// window's start to the jump's first list command; the jump, from that command to its landing, is held to the same rows'
// own mount with find closed, plus a frame. Pure, so the rule is tested apart from the Mac runs.

/** A gap between two pings: its start, in ms from the window's start, and its length. */
export interface Gap { at: number; ms: number }
export type Side = 'find' | 'jump';
export interface JumpSplit {
  find: number; // the longest gap that ends before the jump's gap: find's pass, its count and its marks
  toCount: number; // the longest gap up to and including the count's own gap (the keystroke's scan)
  jump: number; // the longest gap from the jump's gap on: the list bringing in the rows at the new place
  mixed: boolean; // the count and the jump fell in one gap, which neither side can take
  gaps: (Gap & { side: Side })[]; // each gap of a frame or more, the count's and the jump's gaps, and each side's longest
}

const LISTED_MS = 16; // a frame
const rounded = (value: number) => Math.round(value * 10) / 10;

/**
 * The rule:
 * - a gap that holds the jump's edge, or starts after it, is the jump's;
 * - a gap that ends before the jump's gap is find's (gaps do not overlap, so it starts before the jump's gap);
 * - the window is `mixed` when one gap holds both the count (`ready`) and the jump, and only then.
 * A reference (the same jump with find closed) has no count: given only `jump`, its side is read the same way.
 * `gaps` are the window's gaps, `edges` the gaps in which the count and the jump were marked (a gap under a millisecond,
 * which the watch keeps only for an edge, is read here too).
 */
export function splitAtJump(gaps: readonly Gap[], edges: { ready?: Gap; jump: Gap }): JumpSplit {
  const all = [...new Map([...gaps, ...(edges.ready === undefined ? [] : [edges.ready]), edges.jump].map((gap) => [gap.at, gap])).values()].sort((a, b) => a.at - b.at);
  const sided = all.map((gap) => ({ ...gap, side: (gap.at < edges.jump.at ? 'find' : 'jump') as Side }));
  const longest = (of: readonly Gap[]) => of.reduce<Gap | null>((top, gap) => (top === null || gap.ms > top.ms ? gap : top), null);
  const findTop = longest(sided.filter((gap) => gap.side === 'find'));
  const jumpTop = longest(sided.filter((gap) => gap.side === 'jump'));
  const countTop = edges.ready === undefined ? null : longest(all.filter((gap) => gap.at <= edges.ready!.at));
  const listed = sided.filter((gap) => gap.ms >= LISTED_MS || gap.at === edges.ready?.at || gap.at === edges.jump.at || gap === findTop || gap === jumpTop);
  return {
    find: rounded(findTop?.ms ?? 0),
    toCount: rounded(countTop?.ms ?? 0),
    jump: rounded(jumpTop?.ms ?? 0),
    mixed: edges.ready?.at === edges.jump.at,
    gaps: listed.map((gap) => ({ at: rounded(gap.at), ms: rounded(gap.ms), side: gap.side })),
  };
}

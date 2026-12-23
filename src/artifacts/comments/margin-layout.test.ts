// P4-B1 (M1; acceptance 1 of docs/doperpowers/plans/2026-10-20-p4-b1-margin-comments.md): the margin's layout, L2, L3, L5 and L6
// of research/p4-ux-prior-art.md §1.3, with Overleaf's and Liveblocks' stacking loops as oracles. Both are restated here
// from their sources' rules (§1.1): Overleaf's `positionItems`, the primary reading of the pin, pins the focused item
// (else the first) at its anchor and runs the two walks from it, its pin sticky across a deselect as Docs' is
// (docs/doperpowers/evidence/p4/lc1/lc1-docs-margin.md item 3); Liveblocks' `AnchoredThreads` (v3.24.3), with the pinned
// thread in place of its active one, places it at its anchor, walks down with max(anchor, offset) from it and up with
// min(anchor, offset − gap − height), and with none walks down from an offset of 0. Neither clamps the top, so they are
// the oracles wherever the top is not crossed (L5 is asserted on its own).
import { describe, expect, it } from 'vitest';
import { layoutMargin, MARGIN_GAP_PX, type MarginEntry } from './margin-layout';

type Tops = Map<string, number>;

function liveblocks(entries: readonly MarginEntry[], pinned: string | null, gap: number): Tops {
  const tops: Tops = new Map();
  const k = entries.findIndex((entry) => entry.id === pinned);
  if (k === -1) {
    let offset = 0;
    for (const entry of entries) {
      const top = Math.max(entry.anchor, offset);
      tops.set(entry.id, top);
      offset = top + entry.height + gap;
    }
    return tops;
  }
  let offset = entries[k]!.anchor;
  for (let i = k; i < entries.length; i++) {
    const top = Math.max(entries[i]!.anchor, offset);
    tops.set(entries[i]!.id, top);
    offset = top + entries[i]!.height + gap;
  }
  offset = entries[k]!.anchor;
  for (let i = k - 1; i >= 0; i--) {
    const top = Math.min(entries[i]!.anchor, offset - gap - entries[i]!.height);
    tops.set(entries[i]!.id, top);
    offset = top;
  }
  return tops;
}

function overleaf(entries: readonly MarginEntry[], pinned: string | null, gap: number): Tops {
  const tops: Tops = new Map();
  if (entries.length === 0) return tops;
  const focused = Math.max(0, entries.findIndex((entry) => entry.id === pinned));
  const pin = entries[focused]!;
  tops.set(pin.id, pin.anchor);
  let topLimit = pin.anchor;
  for (let i = focused - 1; i >= 0; i--) {
    const { id, anchor, height } = entries[i]!;
    const top = Math.min(anchor, topLimit - height - gap);
    tops.set(id, top);
    topLimit = top;
  }
  let bottomLimit = pin.anchor + pin.height + gap;
  for (let i = focused + 1; i < entries.length; i++) {
    const { id, anchor, height } = entries[i]!;
    const top = Math.max(anchor, bottomLimit);
    tops.set(id, top);
    bottomLimit = top + height + gap;
  }
  return tops;
}

// mulberry32: a seeded generator, so a failing case names its seed
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A stack in document order: anchors non-decreasing with clusters (several threads on one line, as the seed's passages
// and Docs' "six comments on one line" give), heights a card's range.
function stack(next: () => number): MarginEntry[] {
  const count = Math.floor(next() * 12);
  let y = Math.floor(next() * 400);
  return Array.from({ length: count }, (_, i) => {
    if (next() > 0.4) y += Math.floor(next() * 300);
    return { id: `t${i}`, anchor: y, height: 40 + Math.floor(next() * 260) };
  });
}

const minTop = (tops: Tops) => Math.min(...tops.values());
const at = (tops: Tops, ids: string[]) => ids.map((id) => tops.get(id));

// L3: consecutive cards in order at least the gap apart, so none overlaps
function expectStacked(entries: readonly MarginEntry[], tops: Tops, gap: number) {
  for (let i = 1; i < entries.length; i++) {
    expect(tops.get(entries[i]!.id)! - (tops.get(entries[i - 1]!.id)! + entries[i - 1]!.height)).toBeGreaterThanOrEqual(gap);
  }
}

describe('layoutMargin against Overleaf and Liveblocks', () => {
  it('equals both loops on 400 seeded stacks, every thread pinned in turn and none, wherever the top is not crossed', () => {
    let compared = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const entries = stack(random(seed));
      for (const pinned of [null, ...entries.map((entry) => entry.id)]) {
        const expected = overleaf(entries, pinned, MARGIN_GAP_PX);
        if (entries.length > 0 && minTop(expected) < 0) continue; // L5's case, below
        const { tops } = layoutMargin({ entries, pinned });
        expect(tops, `seed ${seed}, pinned ${pinned}`).toEqual(expected);
        expect(tops, `seed ${seed}, pinned ${pinned}`).toEqual(liveblocks(entries, pinned, MARGIN_GAP_PX));
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(1000); // the clamp skips a minority: the comparison is not vacuous
  });

  it('keeps every invariant on the same stacks, the clamped ones included: L3 stacked, the top never crossed', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const entries = stack(random(seed));
      for (const pinned of [null, ...entries.map((entry) => entry.id)]) {
        const { tops, height } = layoutMargin({ entries, pinned });
        expect([...tops.keys()]).toEqual(entries.map((entry) => entry.id));
        expectStacked(entries, tops, MARGIN_GAP_PX);
        if (entries.length > 0) expect(minTop(tops)).toBeGreaterThanOrEqual(0);
        const last = entries.at(-1);
        expect(height).toBe(last ? tops.get(last.id)! + last.height + MARGIN_GAP_PX : 0);
      }
    }
  });
});

describe('L2 and L5', () => {
  const G = 10;
  const entry = (id: string, anchor: number, height: number): MarginEntry => ({ id, anchor, height });

  it('L2: a pinned id not in the entries (an orphan, another tab’s thread) lays out as no pin', () => {
    const entries = [entry('a', 100, 50), entry('b', 120, 30)];
    expect(layoutMargin({ entries, pinned: 'gone', gap: G })).toEqual(layoutMargin({ entries, pinned: null, gap: G }));
  });

  it('L5: the re-run moves each card only as far as the deficit needs, never back down to its anchor', () => {
    // up from c at 210: b at min(200, 210 − 110) = 100, a at min(0, 100 − 110) = −10, 10 px over the top. The re-run
    // pushes a to 0, b to 110 (its upward place was 100, not its anchor 200) and c to 220: the pinned card leaves its
    // anchor by the deficit, 10 px, not by the 100 px a re-run from the anchors would give.
    const entries = [entry('a', 0, 100), entry('b', 200, 100), entry('c', 210, 100), entry('d', 300, 50)];
    const { tops } = layoutMargin({ entries, pinned: 'c', gap: G });
    expect(at(tops, ['a', 'b', 'c', 'd'])).toEqual([0, 110, 220, 330]);
  });
});

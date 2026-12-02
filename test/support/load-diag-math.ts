// The load diagnostics' arithmetic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): what a
// replay moved in the stubs' counts, the check that the two halves of the *appends* contrast played one replay (the
// same frames by kind, images and tool writes, so their difference is the transcript chain's alone), the content deltas
// a stub delivered (the *retention* replay's x axis), and a least-squares slope.

/** The fields of a stub's counts file the diagnostics read (load-profile.d.mts's LoadCounts). */
export interface DiagCounts {
  pid: number;
  frames: Record<string, number>;
  images: number;
  toolWrites: number;
}
export interface Moved {
  frames: Record<string, number>;
  images: number;
  toolWrites: number;
}

/** What `engines`' stubs moved from `before` to `after`: each process from its own earlier counts (a new one from zero). */
export function countsMoved(before: ReadonlyMap<string, readonly DiagCounts[]>, after: ReadonlyMap<string, readonly DiagCounts[]>, engines: readonly string[]): Moved {
  const moved: Moved = { frames: {}, images: 0, toolWrites: 0 };
  for (const engine of engines) {
    for (const now of after.get(engine) ?? []) {
      const was = (before.get(engine) ?? []).find((c) => c.pid === now.pid);
      for (const [kind, n] of Object.entries(now.frames)) {
        const d = n - (was?.frames[kind] ?? 0);
        if (d !== 0) moved.frames[kind] = (moved.frames[kind] ?? 0) + d;
      }
      moved.images += now.images - (was?.images ?? 0);
      moved.toolWrites += now.toolWrites - (was?.toolWrites ?? 0);
    }
  }
  return moved;
}

/** Where two replays differ, each difference named; empty when they are one replay. */
export function replayMismatch(a: Moved, b: Moved): string[] {
  const out: string[] = [];
  for (const kind of [...new Set([...Object.keys(a.frames), ...Object.keys(b.frames)])].sort()) {
    if ((a.frames[kind] ?? 0) !== (b.frames[kind] ?? 0)) out.push(`frames ${kind} ${a.frames[kind] ?? 0} against ${b.frames[kind] ?? 0}`);
  }
  if (a.images !== b.images) out.push(`images ${a.images} against ${b.images}`);
  if (a.toolWrites !== b.toolWrites) out.push(`tool writes ${a.toolWrites} against ${b.toolWrites}`);
  return out;
}

/** The content deltas among a stub's frames, every subtype. */
export const deliveredDeltas = (frames: Record<string, number>): number => Object.entries(frames).reduce((sum, [kind, n]) => (kind.startsWith('stream_event:content_block_delta:') ? sum + n : sum), 0);

export function slope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return den === 0 ? null : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / den;
}

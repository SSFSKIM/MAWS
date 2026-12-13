// The transcript index's page cache (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §5): the
// events history follows materialised or delivered, kept for the whole engine host in one cache capped by a charge in
// bytes, the least recently used out first. It belongs to the service, never to a follow: an entry is keyed by its
// follow's number and the occurrence's position, so the cache holds no reference to a follow and a heap snapshot's
// owners count it apart (`PageCache`). It is never the truth: every answer is the same with the cap at zero.
//
// The charge is a bound known without measuring the event: twice its source row's line, or twice its form's bytes for
// an event with no row. V8 holds a string with any character past Latin-1 at two bytes a unit, so twice the line bounds
// two-byte text, and for one-byte text the second half is room for the objects around it.
import type { SessionEvent } from '@shared/graph/events';

interface Entry {
  event: SessionEvent;
  charge: number;
}

// A follow's number in the high bits and the position in the low 32: a position past 2^32 is not cached
const POSITIONS = 0x1_0000_0000;

export class PageCache {
  private readonly entries = new Map<number, Entry>(); // in use order, least recent first
  private charged = 0;
  private follows = 0;

  constructor(readonly capBytes: number) {}

  /** A number for a follow's entries, never reused in the host's life. */
  newFollow(): number {
    this.follows += 1;
    return this.follows;
  }

  get(follow: number, position: number): SessionEvent | undefined {
    const key = keyOf(follow, position);
    if (key === null) return undefined;
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    this.entries.delete(key); // the most recent now
    this.entries.set(key, entry);
    return entry.event;
  }

  put(follow: number, position: number, event: SessionEvent, charge: number): void {
    const key = keyOf(follow, position);
    if (key === null || charge > this.capBytes) return;
    const had = this.entries.get(key);
    if (had !== undefined) {
      this.charged -= had.charge;
      this.entries.delete(key);
    }
    this.entries.set(key, { event, charge });
    this.charged += charge;
    for (const [oldest, entry] of this.entries) {
      if (this.charged <= this.capBytes) break;
      this.entries.delete(oldest);
      this.charged -= entry.charge;
    }
  }

  /** Every entry of `follow` let go (its release to dormancy, its reload, its stop). */
  dropFollow(follow: number): void {
    const low = follow * POSITIONS;
    const high = low + POSITIONS;
    for (const [key, entry] of this.entries) {
      if (key < low || key >= high) continue;
      this.entries.delete(key);
      this.charged -= entry.charge;
    }
  }

  /** The charge held now, in bytes (never above the cap). */
  get bytes(): number {
    return this.charged;
  }

  get size(): number {
    return this.entries.size;
  }

  /** How many entries `follow` holds (a test's view). */
  heldBy(follow: number): number {
    const low = follow * POSITIONS;
    let held = 0;
    for (const key of this.entries.keys()) if (key >= low && key < low + POSITIONS) held += 1;
    return held;
  }
}

const keyOf = (follow: number, position: number): number | null => (position >= 0 && position < POSITIONS ? follow * POSITIONS + position : null);

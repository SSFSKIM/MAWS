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

// One entry, linked in use order: `older` toward the least recently used, `newer` toward the most
interface Entry {
  key: number;
  event: SessionEvent;
  charge: number;
  older: Entry | null;
  newer: Entry | null;
}

// A follow's number in the high bits and the position in the low 32: a position past 2^32 is not cached
const POSITIONS = 0x1_0000_0000;

// The use order is a linked list beside the map, so a put past the cap lets the oldest go in constant time: a Map's own
// order would do it too, but a first read puts every event it delivers, and a Map iterated from its start after many
// deletions there walks the deleted slots each time until it rehashes, which made the first read's puts quadratic
export class PageCache {
  private readonly entries = new Map<number, Entry>();
  private oldest: Entry | null = null;
  private newest: Entry | null = null;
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
    this.unlink(entry); // the most recent now
    this.link(entry);
    return entry.event;
  }

  put(follow: number, position: number, event: SessionEvent, charge: number): void {
    const key = keyOf(follow, position);
    if (key === null || charge > this.capBytes) return;
    const had = this.entries.get(key);
    if (had !== undefined) this.remove(had);
    const entry: Entry = { key, event, charge, older: null, newer: null };
    this.entries.set(key, entry);
    this.link(entry);
    this.charged += charge;
    while (this.charged > this.capBytes && this.oldest !== null) this.remove(this.oldest);
  }

  /** Every entry of `follow` let go (its release to dormancy, its reload, its stop). */
  dropFollow(follow: number): void {
    const low = follow * POSITIONS;
    const high = low + POSITIONS;
    for (const entry of [...this.entries.values()]) if (entry.key >= low && entry.key < high) this.remove(entry);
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

  /** The keys from the least recently used to the most (a test's view of the use order). */
  order(): number[] {
    const out: number[] = [];
    for (let entry = this.oldest; entry !== null; entry = entry.newer) out.push(entry.key);
    return out;
  }

  private remove(entry: Entry): void {
    this.entries.delete(entry.key);
    this.unlink(entry);
    this.charged -= entry.charge;
  }

  private link(entry: Entry): void {
    entry.older = this.newest;
    entry.newer = null;
    if (this.newest === null) this.oldest = entry;
    else this.newest.newer = entry;
    this.newest = entry;
  }

  private unlink(entry: Entry): void {
    if (entry.older === null) this.oldest = entry.newer;
    else entry.older.newer = entry.newer;
    if (entry.newer === null) this.newest = entry.older;
    else entry.newer.older = entry.older;
    entry.older = null;
    entry.newer = null;
  }
}

const keyOf = (follow: number, position: number): number | null => (position >= 0 && position < POSITIONS ? follow * POSITIONS + position : null);

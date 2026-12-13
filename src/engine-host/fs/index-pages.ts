// Answers read from the transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §4 and §5;
// M1b): an answer is placed over the index's occurrences as the log's is (history-answer.ts), reading their placement
// fields and kept sizes, and then its occurrences are materialised: the rows they name read by range through the follow's
// `FileReader` (B-7), each checked against what was read of it (B-8) and parsed once, and each event rebuilt from its
// form and that parse (B-1). Nothing is cached here (the cache is M2's): every answer reads what it needs.
//
// A size placement needs and the index has not measured is measured by materialising: placement is synchronous, so a
// missing size stops it (`SizeNeeded`), a step of sizes is measured and kept (B-6), and placement runs again. A step is
// what placement will next ask and nothing it will not (acceptance 2: no read begins below the lowest row the answer's
// placement names): placement is run once more with each unmeasured occurrence sized by an estimate meant to be no
// smaller than its size, so every walk stops no later than it will with the real sizes, and each unmeasured occurrence
// it asks for the real placement asks for too. The estimate is the row's whole length and the most any measured event
// has passed its row's length by (an event's JSON holds what its row says without the row's own fields, plus an
// envelope of its own: id, time, kind and keys the row has not). An event that passes its row by more than any before it
// (words it carries from another record or from outside) can make one step read a few rows the walk stops short of; the
// next measure raises the margin. A step's rows are read in few reads; a window costs a few steps. An answer is cut
// when its request is taken: the occurrence count it is placed over is fixed then, and its lookups answer as they did at
// that count.
import type { SessionEvent } from '@shared/graph/events';
import { eventBytes, eventUtf8Bytes, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { TranscriptRecord } from '@shared/wire/transcript';
import { lineFingerprint, parseLine, type FileReader, type RowPlace } from './chain-follower';
import { notThrough, pageOf, placeAnswer, placeSeam, type HistoryPage, type HistoryRequest, type HistoryView, type PlacedAnswer } from './history-answer';
import type { TranscriptIndex } from './transcript-index';

/** An answer the index cannot give yet (B-12): a reload is running, or one moved the rows twice under a read. */
export const NOT_READY = Symbol('not ready');
export type NotReady = typeof NOT_READY;

/** What the index reads through: the follower's rows and their reading, and the follow's file. */
export interface IndexSource {
  index: TranscriptIndex;
  reader: FileReader;
  rowOf(uuid: MessageUuid): RowPlace | undefined; // the row in the reading the follower holds now
  epoch(): number; // moved by every reload that swaps the rows
  reloading(): boolean; // a reload is running: the rows are being read again (IX-17)
  invalidate(): void; // B-8 failed with the epoch unmoved: the follower syncs, reloading
}

// Placement met an occurrence whose size it needs and the index has not measured
class SizeNeeded {
  constructor(readonly index: number) {}
}

// Reads are joined across gaps up to this, and each is at most READ_MAX (one row longer than that is read alone)
const READ_GAP = 64 * 1024;
const READ_MAX = 8 * 1024 * 1024;
// The first margin an event is taken to pass its row's length by, before any is measured: twice a bare event's envelope
const FIRST_EXCESS = 512;

export interface IndexAnswerOptions {
  budget: WindowBudget;
  sessionId: SessionId;
  complete: boolean;
  backfilled: boolean;
}

export class IndexPages {
  private excess = FIRST_EXCESS; // the most a measured event's UTF-8 JSON has passed its row's length by

  constructor(private readonly source: IndexSource) {}

  /**
   * The answer to `request` over the first `count` occurrences, or NOT_READY. Its first placement runs before this
   * returns, so the lookups it makes answer as the index stood when the request was taken.
   */
  answer(request: HistoryRequest, count: number, options: IndexAnswerOptions): Promise<HistoryPage | NotReady> {
    if (!options.backfilled) return Promise.resolve(notThrough(request.before ?? null));
    if (this.source.reloading()) return Promise.resolve(NOT_READY);
    const view = this.view(count);
    const memo = new Map<number, SessionEvent>();
    const place = (): PlacedAnswer | SizeNeeded => {
      try {
        return placeAnswer(view, request, options);
      } catch (error) {
        if (error instanceof SizeNeeded) return error;
        throw error;
      }
    };
    let first: PlacedAnswer | SizeNeeded;
    try {
      first = place(); // synchronous: the cut is taken now
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error))); // an unknown cursor, as the log refuses it
    }
    return (async () => {
      let placed = first;
      while (placed instanceof SizeNeeded) {
        if (!(await this.measure(this.step(request, count, options, placed.index), memo))) return NOT_READY;
        placed = place();
      }
      const wanted = [...placed.shown, ...placed.crons];
      if (!(await this.materialise(wanted, memo))) return NOT_READY;
      const take = (positions: number[]) => positions.filter((p) => !this.source.index.lostAt(p)).map((p) => memo.get(p)!);
      return pageOf(placed, take(placed.shown), take(placed.crons));
    })();
  }

  /** The seam over the first `count` occurrences (placement alone: no size, no read), or NOT_READY through a reload. */
  seam(journal: readonly MessageUuid[], count: number): EventId | null | NotReady {
    if (this.source.reloading()) return NOT_READY;
    return placeSeam(this.view(count), journal);
  }

  // The index as a placement view of its first `count` occurrences; an unmeasured size is `unmeasured`'s answer
  private view(count: number, unmeasured: (p: number, utf8: boolean) => number = (p) => { throw new SizeNeeded(p); }): HistoryView {
    const index = this.source.index;
    const positions = new Map<EventId, number | undefined>();
    const events: PlacementList = { length: count, at: (p) => (p >= 0 && p < count ? index.fields(p) : undefined) };
    const first = (uuid: MessageUuid): number => {
      const p = index.firstMessage(uuid);
      return p >= count ? -1 : p;
    };
    const size = (p: number, utf8: boolean): number => {
      const kept = index.sizesAt(p);
      if (kept !== undefined) return utf8 ? kept.utf8 : kept.json;
      if (index.lostAt(p)) return 0; // B-6: a lost occurrence never measured counts nothing
      return unmeasured(p, utf8);
    };
    return {
      events,
      position: (id) => {
        if (positions.has(id)) return positions.get(id);
        let p = index.position(id);
        // an id delivered again since the cut (the service's own events may repeat theirs): its last place within it
        if (p !== undefined && p >= count) {
          p = undefined;
          for (let q = count - 1; q >= 0 && p === undefined; q--) if (index.idAt(q) === id) p = q;
        }
        positions.set(id, p);
        return p;
      },
      firstMessage: first,
      firstOfAny: (uuids) => {
        let found = -1;
        for (const uuid of uuids) {
          const p = first(uuid);
          if (p !== -1 && (found === -1 || p < found)) found = p;
        }
        return found;
      },
      sizeOf: (p) => size(p, false),
      utf8SizeOf: (p) => size(p, true),
    };
  }

  // The unmeasured occurrences placement will size next, `needed` first among them: placement run with each sized at
  // its estimate, every one it asks for (an occurrence with no row is measured here and now: its form holds it whole,
  // nothing is read)
  private step(request: HistoryRequest, count: number, options: IndexAnswerOptions, needed: number): number[] {
    const index = this.source.index;
    const asked = new Set<number>([needed]);
    const estimate = (p: number, utf8: boolean): number => {
      const uuid = index.sourceOf(p);
      if (uuid === null) {
        const event = index.decode(p, null);
        index.keepSizes(p, eventBytes(event), eventUtf8Bytes(event));
        return utf8 ? eventUtf8Bytes(event) : eventBytes(event);
      }
      asked.add(p);
      const row = this.source.rowOf(uuid);
      return row === undefined ? Infinity : row.length + this.excess;
    };
    try {
      placeAnswer(this.view(count, estimate), request, options);
    } catch {
      // the real placement refuses nothing it did not refuse at its first pass; a step of `needed` alone still moves it
    }
    return [...asked];
  }

  // Measures and keeps the sizes of the occurrences at `positions` (those not measured or lost); false when the rows
  // cannot be read now
  private async measure(wanted: readonly number[], memo: Map<number, SessionEvent>): Promise<boolean> {
    const index = this.source.index;
    const positions = wanted.filter((p) => index.sizesAt(p) === undefined && !index.lostAt(p));
    if (!(await this.materialise(positions, memo))) return false;
    for (const p of positions) {
      const event = memo.get(p);
      if (event === undefined) continue;
      const utf8 = eventUtf8Bytes(event); // no smaller than its JSON's length, which a window counts
      index.keepSizes(p, eventBytes(event), utf8);
      const row = this.source.rowOf(index.sourceOf(p)!);
      if (row !== undefined) this.excess = Math.max(this.excess, utf8 - row.length);
    }
    return true;
  }

  // Materialises the occurrences at `positions` into `memo` (those not there and not lost): their rows read by range,
  // checked (B-8) and parsed once. A row that fails with the epoch moved is read once more against the new rows; with it
  // unmoved, the follower is told to sync (a reload) and the answer is not ready. False when not ready.
  private async materialise(positions: readonly number[], memo: Map<number, SessionEvent>): Promise<boolean> {
    const { index } = this.source;
    for (let attempt = 0; ; attempt++) {
      if (this.source.reloading()) return false;
      const epoch = this.source.epoch();
      const bySource = new Map<MessageUuid, number[]>();
      for (const p of positions) {
        if (memo.has(p) || index.lostAt(p)) continue;
        const uuid = index.sourceOf(p);
        if (uuid === null) {
          memo.set(p, index.decode(p, null)); // no row: its form keeps it whole (B-3)
          continue;
        }
        const list = bySource.get(uuid);
        if (list === undefined) bySource.set(uuid, [p]);
        else list.push(p);
      }
      if (bySource.size === 0) return true;
      const records = await this.readRows([...bySource.keys()]);
      if (records !== null) {
        for (const [uuid, list] of bySource) for (const p of list) memo.set(p, index.decode(p, records.get(uuid)!));
        return true;
      }
      if (this.source.epoch() !== epoch) {
        if (attempt === 0) continue; // a reload swapped the rows under the read: once more, against the new ones
        return false; // moved twice: not ready
      }
      if (this.source.reloading()) return false;
      this.source.invalidate(); // the file changed below the cursor, unseen by a stat (§7)
      return false;
    }
  }

  // The rows' parses, each read again by its range in the reading the follower holds now and checked (B-8): its
  // recorded length, a parse, its uuid and its fingerprint. Null when any fails (no value is taken from that read).
  private async readRows(uuids: readonly MessageUuid[]): Promise<Map<MessageUuid, TranscriptRecord> | null> {
    const rows: Array<{ uuid: MessageUuid; place: RowPlace }> = [];
    for (const uuid of uuids) {
      const place = this.source.rowOf(uuid);
      if (place === undefined) return null;
      rows.push({ uuid, place });
    }
    rows.sort((a, b) => a.place.offset - b.place.offset);
    const records = new Map<MessageUuid, TranscriptRecord>();
    for (let i = 0; i < rows.length; ) {
      // one read for a run of rows close together
      const start = rows[i]!.place.offset;
      let end = start + rows[i]!.place.length;
      let j = i + 1;
      while (j < rows.length && rows[j]!.place.offset - end <= READ_GAP && rows[j]!.place.offset + rows[j]!.place.length - start <= READ_MAX) {
        end = Math.max(end, rows[j]!.place.offset + rows[j]!.place.length);
        j += 1;
      }
      const bytes = await this.source.reader.read(start, end - start);
      for (; i < j; i++) {
        const { uuid, place } = rows[i]!;
        const from = place.offset - start;
        if (from + place.length > bytes.length) return null; // a read cut short, or another file's
        const line = bytes.subarray(from, from + place.length);
        if (lineFingerprint(line) !== place.fingerprint) return null;
        const record = parseLine(line);
        if (record === null || record.uuid !== uuid) return null;
        records.set(uuid, record);
      }
    }
    return records;
  }
}

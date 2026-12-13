// Answers read from the transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §4 and §5;
// M1b): an answer is placed over the index's occurrences as the log's is (history-answer.ts), reading their placement
// fields and kept sizes, and then its occurrences are materialised: the rows they name read by range through the follow's
// `FileReader` (B-7), each checked against what was read of it (B-8) and parsed once, and each event rebuilt from its
// form and that parse (B-1). Nothing is cached here (the cache is M2's): every answer reads what it needs.
//
// A size placement needs and the index has not measured is measured by materialising: placement is synchronous, so a
// missing size stops it (`SizeNeeded`), the sizes of a block of occurrences around it are measured and kept (B-6), and
// placement runs again. The block grows each time, so a window costs a few passes. An answer is cut when its request is
// taken: the occurrence count it is placed over is fixed then, and its lookups answer as they did at that count.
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
const FIRST_BLOCK = 64;
const LAST_BLOCK = 4096;

export interface IndexAnswerOptions {
  budget: WindowBudget;
  sessionId: SessionId;
  complete: boolean;
  backfilled: boolean;
}

export class IndexPages {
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
    const forward = (request.before ?? null) === null && request.limit != null && !request.agentId;
    let block = FIRST_BLOCK;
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
        if (!(await this.measure(placed.index, block, forward, count, memo))) return NOT_READY;
        block = Math.min(block * 2, LAST_BLOCK);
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

  // The index as a placement view of its first `count` occurrences
  private view(count: number): HistoryView {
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
      throw new SizeNeeded(p);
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

  // Measures and keeps the sizes of a block of occurrences from `at`, backward (or forward, for a first-events read),
  // skipping those already measured or lost; false when the rows cannot be read now
  private async measure(at: number, block: number, forward: boolean, count: number, memo: Map<number, SessionEvent>): Promise<boolean> {
    const index = this.source.index;
    const positions: number[] = [];
    const from = forward ? at : Math.max(0, at - block + 1);
    const to = forward ? Math.min(count, at + block) : at + 1;
    for (let p = from; p < to; p++) if (index.sizesAt(p) === undefined && !index.lostAt(p)) positions.push(p);
    if (!(await this.materialise(positions, memo))) return false;
    for (const p of positions) {
      const event = memo.get(p);
      if (event !== undefined) index.keepSizes(p, eventBytes(event), eventUtf8Bytes(event));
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

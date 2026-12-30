// Answers read from the transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §4 and §5;
// M1b): an answer is placed over the index's occurrences as the log's is (history-answer.ts), reading their placement
// fields and kept sizes, and then its occurrences are materialised: the rows they name read by range through the follow's
// `FileReader` (B-7), each checked against what was read of it (B-8) and parsed once, and each event rebuilt from its
// form and that parse (B-1). An event the follow's page cache holds (page-cache.ts, M2) is taken from it unread, and
// what is read goes into it.
//
// A size placement needs and the index has not measured is measured by materialising: placement is synchronous, so a
// missing size stops it (`SizeNeeded`), a step of sizes is measured and kept (B-6), and placement runs again. A step is
// what placement will next ask and nothing it will not (acceptance 2: no read begins below the lowest row the answer's
// placement names): placement is run once more with each unmeasured occurrence sized by an estimate meant to be no
// smaller than its size, so every walk stops no later than it will with the real sizes, and each unmeasured occurrence
// it asks for the real placement asks for too. The estimate is a bound of the occurrence's own: its row's whole length
// (what the event takes from the line is a part of it), its form's bytes (what it keeps besides, and the structure
// around its places) and an envelope (the keys and punctuation of its JSON). One event alone cannot shrink every later
// step. Should a measured event pass its own bound (one value of its line placed twice), what it passed by is added to
// every later estimate, so no step reads below the walk twice for that reason. A step's rows are read in few reads; a
// window costs a few steps. An answer is cut
// when its request is taken: the occurrence count it is placed over is fixed then, and its lookups answer as they did at
// that count.
import type { SessionEvent } from '@shared/graph/events';
import { eventBytes, eventUtf8Bytes, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { HostCommandError } from '@shared/host/runtime';
import { count as countProbe } from '@shared/perf/counters';
import type { TranscriptRecord } from '@shared/wire/transcript';
import { lineFingerprint, parseLine, type FileReader, type RowPlace } from './chain-follower';
import { notThrough, pageOf, pastLost, pastLostAnswer, placeAnswer, placeSeam, type HistoryPage, type HistoryRequest, type HistoryView, type PlacedAnswer } from './history-answer';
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
  invalidate(epoch: number): void; // B-8 failed with `epoch` unmoved: the follower syncs, reloading unless one has since
  // The follow's view of the service's page cache (§5): an event it holds, and one materialised to keep, read at `epoch`
  // (the follow keeps it only while that is still its epoch and it is not dormant)
  cache?: { get(p: number): SessionEvent | undefined; put(p: number, event: SessionEvent, epoch: number): void };
}

/** What an answer read of the file (§10's `bytesRead`): every byte its rows' reads returned. */
export interface ReadStats {
  bytesRead: number;
  prefix?: { end: number; report: { prefixRowBytes: number } }; // SB-4: a load's first usable window
  cacheHits?: number; // occurrences the page cache answered (§10's `from: 'cache'` only when it answered some and nothing was read)
  // the epoch of the reading whose rows failed their check (B-8) in this answer: a read of the file that failed, not one a
  // reload under way left unread (M4: a first window's two failed readings, §5)
  failedAt?: number;
}

/**
 * The file refused a page's read (EIO, EMFILE, EACCES): the system's, not the index's, so the answer is not ready and
 * nothing is let go or reloaded (IX-18 is for an index that throws); the next ask reads again.
 */
export class RowReadError extends Error {
  constructor(readonly reason: unknown) {
    super(`a page's rows could not be read: ${reason instanceof Error ? ((reason as NodeJS.ErrnoException).code ?? reason.name) : 'unknown'}`);
  }
}

// An answer's rows moved under it (a reload swapped them): it is placed again against the new ones
const MOVED = Symbol('moved');

/**
 * The reading of the rows an answer is placed against (§6's Order): its epoch, and whether it has moved once already, the
 * one retry. A caller that asks the same answer again (a follow waiting out a reload begun under its read, IX-27) passes
 * the same one, so the retry is shared and a second move is not ready.
 */
export interface AnswerReading {
  epoch: number;
  moved: boolean;
}

interface Reading extends AnswerReading {
  count: number; // the occurrences the answer is cut at
  wanted: number; // the bytes of the rows the answer has asked to read
  gaps: number; // and of what lay between them that its reads took too (`readRows`)
}

// Placement met an occurrence whose size it needs and the index has not measured
class SizeNeeded {
  constructor(readonly index: number) {}
}

// Reads are joined across gaps up to this, and each is at most READ_MAX (one row longer than that is read alone). An
// answer's reads take at most as many bytes of gaps as it wants of rows, or READ_GAP when that is more, so a window of
// small rows each between large skipped records reads its rows and not the records (the panel's scalpel-4#2)
const READ_GAP = 64 * 1024;
const READ_MAX = 8 * 1024 * 1024;
// What an event's JSON may hold beyond its row's bytes and its form's: its keys and punctuation. Over every recorded
// fixture and the long synthetic sessions an event passes its row and form by at most 210 bytes (most fall 200 short)
const ENVELOPE = 256;

export interface IndexAnswerOptions {
  budget: WindowBudget;
  sessionId: SessionId;
  complete: boolean;
  backfilled: boolean;
  crons?: boolean; // false: a newest window with no cron history (a first window's send, which batches never carry)
}

export class IndexPages {
  private overshoot = 0; // the most a measured event's UTF-8 JSON has passed its own bound by (`bound`): none, as a rule

  constructor(private readonly source: IndexSource) {}

  /** The same cache for Find's stepped reads of an oversized row. */
  cachedAt(p: number): SessionEvent | undefined {
    return this.source.cache?.get(p);
  }

  keepAt(p: number, event: SessionEvent, epoch: number): void {
    this.source.cache?.put(p, event, epoch);
  }

  /**
   * The answer to `request` over the first `count` occurrences, or NOT_READY. Its first placement runs before this
   * returns, so the lookups it makes answer as the index stood when the request was taken.
   */
  answer(request: HistoryRequest, count: number, options: IndexAnswerOptions, stats: ReadStats = { bytesRead: 0 }, shared?: AnswerReading): Promise<HistoryPage | NotReady> {
    if (!options.backfilled) return Promise.resolve(notThrough(request.before ?? null));
    if (this.source.reloading()) return Promise.resolve(NOT_READY);
    const view = this.view(count, undefined, options.crons !== false);
    const memo = new Map<number, SessionEvent>();
    const place = (asked: HistoryRequest, at?: number): PlacedAnswer | SizeNeeded => {
      try {
        return placeAnswer(view, asked, options, at);
      } catch (error) {
        if (error instanceof SizeNeeded) return error;
        throw error;
      }
    };
    let first: PlacedAnswer | SizeNeeded;
    try {
      first = place(request); // synchronous: the cut is taken now
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error))); // an unknown cursor, as the log refuses it
    }
    // The rows' reading the answer is placed against (§6): a reload that swaps them during the answer (a read of the old
    // file that still passed B-8, or one that failed on the new rows) moves the epoch and the lost set with it, so the
    // answer is placed again at the same count against the rows as they are then, once; a second move is not ready
    const token = shared ?? { epoch: this.source.epoch(), moved: false };
    const reading: Reading = Object.assign(token, { count, wanted: 0, gaps: 0 });
    return (async () => {
      for (let placed = first; ; placed = place(request)) {
        const page = await this.realise(request, placed, place, count, options, memo, stats, reading);
        if (page !== MOVED) return page;
      }
    })();
  }

  // An answer placed and realised: each size placement needs and the index has not measured is measured (B-6), a window
  // whose every event is lost is passed for the one before it (`pastLost`), and its events are materialised. MOVED when a
  // reload swapped the rows meanwhile, for the caller to place it again.
  private async realise(request: HistoryRequest, first: PlacedAnswer | SizeNeeded, place: (asked: HistoryRequest, at?: number) => PlacedAnswer | SizeNeeded, count: number, options: IndexAnswerOptions, memo: Map<number, SessionEvent>, stats: ReadStats, reading: Reading): Promise<HistoryPage | NotReady | typeof MOVED> {
    const lostAt = (p: number) => this.source.index.lostAt(p);
    let asked = request;
    let at: number | undefined; // a walk past lost windows' end, by position (`pastLost`)
    let placed = first;
    let passedSought = false;
    for (;;) {
      while (placed instanceof SizeNeeded) {
        const measured = await this.measure(this.step(asked, count, options, placed.index, at), memo, stats, reading);
        if (measured !== true) return measured;
        placed = place(asked, at);
      }
      const next = pastLost(asked, placed, lostAt);
      if (next === null) break;
      passedSought ||= placed.sought?.at === 'page';
      asked = next.request;
      at = next.at;
      placed = place(asked, at);
    }
    const wanted = [...placed.shown, ...placed.crons];
    const read = await this.materialise(wanted, memo, stats, reading);
    if (read !== true) return read;
    const answer = pastLostAnswer(placed, passedSought);
    const take = (positions: number[]) => positions.filter((p) => !lostAt(p)).map((p) => memo.get(p)!);
    return pageOf(answer, take(answer.shown), take(answer.crons));
  }

  /** The seam over the first `count` occurrences (placement alone: no size, no read), or NOT_READY through a reload. */
  seam(journal: readonly MessageUuid[], count: number): EventId | null | NotReady {
    if (this.source.reloading()) return NOT_READY;
    return placeSeam(this.view(count), journal);
  }

  // The index as a placement view of its first `count` occurrences; an unmeasured size is `unmeasured`'s answer
  private view(count: number, unmeasured: (p: number, utf8: boolean) => number = (p) => { throw new SizeNeeded(p); }, crons = true): HistoryView {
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
      cronHistory: crons ? (start, sizeOf, bytes) => index.cronHistoryAt(count, start, sizeOf, bytes) : () => [],
      agentSlice: (agentId, hard, sizeOf) => index.agentSliceAt(count, agentId, hard, sizeOf),
    };
  }

  // The unmeasured occurrences placement will size next, `needed` first among them: placement run with each sized at
  // its estimate, every one it asks for (an occurrence with no row is measured here and now: its form holds it whole,
  // nothing is read)
  private step(request: HistoryRequest, count: number, options: IndexAnswerOptions, needed: number, at?: number): number[] {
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
      return row === undefined ? Infinity : this.bound(p, row.length) + this.overshoot;
    };
    try {
      placeAnswer(this.view(count, estimate, options.crons !== false), request, options, at);
    } catch (error) {
      // the real placement refuses nothing it did not refuse at its first pass (an unknown cursor); a step of `needed`
      // alone still moves it. Anything else is a defect, and goes to the caller
      if (!(error instanceof HostCommandError)) throw error;
    }
    return [...asked];
  }

  // The occurrence's own bound on its event's UTF-8 JSON (the header above): its row's length, its form's bytes, an envelope
  private bound(p: number, rowLength: number): number {
    return rowLength + this.source.index.formBytes(p) + ENVELOPE;
  }

  // Measures and keeps the sizes of the occurrences at `positions` (those not measured or lost); NOT_READY when the rows
  // cannot be read now, MOVED when a reload swapped them meanwhile (nothing is kept from that read)
  private async measure(wanted: readonly number[], memo: Map<number, SessionEvent>, stats: ReadStats, reading: Reading): Promise<true | NotReady | typeof MOVED> {
    const index = this.source.index;
    const positions = wanted.filter((p) => index.sizesAt(p) === undefined && !index.lostAt(p));
    const read = await this.materialise(positions, memo, stats, reading);
    if (read !== true) return read;
    for (const p of positions) {
      const event = memo.get(p);
      if (event === undefined) continue;
      const utf8 = eventUtf8Bytes(event); // no smaller than its JSON's length, which a window counts
      index.keepSizes(p, eventBytes(event), utf8);
      const uuid = index.sourceOf(p);
      const row = uuid === null ? undefined : this.source.rowOf(uuid);
      if (row !== undefined) this.overshoot = Math.max(this.overshoot, utf8 - this.bound(p, row.length));
    }
    return true;
  }

  // X9: materialise a run of a single reading. A move invalidates the whole window, never just this run.
  async readAt(positions: readonly number[], memo: Map<number, SessionEvent>): Promise<boolean> {
    const reading = { count: this.source.index.occurrences, epoch: this.source.epoch(), moved: false, wanted: 0, gaps: 0 };
    return (await this.materialise(positions, memo, { bytesRead: 0 }, reading)) === true;
  }

  // Materialises the occurrences at `positions` into `memo` (those not there and not lost): their rows read by range,
  // checked (B-8) and parsed once. Whether the read stands is decided by the epoch after it, failed or not: unmoved, a
  // read that passed stands and one that failed has the follower told to sync (a reload) and is not ready; moved, a
  // reload swapped the rows under the read, which is MOVED the first time (the answer placed again against the new rows)
  // and not ready the second (§6: one retry).
  private async materialise(positions: readonly number[], memo: Map<number, SessionEvent>, stats: ReadStats, reading: Reading): Promise<true | NotReady | typeof MOVED> {
    const { index, cache } = this.source;
    if (this.source.reloading()) return NOT_READY;
    if (this.source.epoch() !== reading.epoch) return this.moved(reading);
    const epoch = reading.epoch;
    const bySource = new Map<MessageUuid, number[]>();
    const decoded: Array<[number, SessionEvent]> = [];
    for (const p of positions) {
      if (memo.has(p) || index.lostAt(p)) continue;
      const cached = cache?.get(p);
      if (cached !== undefined) {
        memo.set(p, cached);
        stats.cacheHits = (stats.cacheHits ?? 0) + 1;
        continue;
      }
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
    let records: Map<MessageUuid, TranscriptRecord> | null;
    try {
      records = await this.readRows([...bySource.keys()], stats, reading);
    } catch (error) {
      // a read the file refused (IX-26) is judged by the epoch after it as any other: rows a reload swapped meanwhile
      // have the answer placed again (the panel's scalpel-3#4); with none, it is refused, not ready to its caller
      if (!(error instanceof RowReadError) || this.source.reloading() || this.source.epoch() === epoch) throw error;
      return this.moved(reading);
    }
    if (this.source.reloading()) return NOT_READY;
    if (this.source.epoch() !== epoch) return this.moved(reading); // read on the old rows, or failed on the new ones
    if (records === null) {
      stats.failedAt = epoch;
      countProbe('fs.index.unreadable'); // a page whose rows cannot be read now is not ready (§6's stat table)
      this.source.invalidate(epoch); // the file changed below the cursor, unseen by a stat (§7), or is not there
      return NOT_READY;
    }
    // A row read is decoded whole while its parse is in hand: the events asked for, and their siblings below the cut (the
    // row's other events, delivered with them), which a later sizing step of this answer may ask for (the panel's
    // scalpel-1#4). The memo keeps what those events hold of the record and no more, so the parse, with whatever no event
    // reads of it, goes when this step does (the confirming review's R7)
    for (const [uuid, list] of bySource) {
      const record = records.get(uuid)!;
      const runs = new Set<number>();
      for (const p of list) {
        if (runs.has(p)) continue; // its run already walked: each run once, however many of its events are asked for
        const [start, end] = index.rowRun(p, reading.count);
        for (let q = start; q < end; q++) if (q === p || (!memo.has(q) && !index.lostAt(q) && !runs.has(q))) runs.add(q);
      }
      for (const q of runs) decoded.push([q, index.decode(q, record)]);
    }
    for (const [p, event] of decoded) {
      memo.set(p, event);
      cache?.put(p, event, epoch);
    }
    return true;
  }

  // The rows moved under an answer: once, it is placed again against the new ones; twice, it is not ready
  private moved(reading: Reading): typeof MOVED | NotReady {
    if (reading.moved) return NOT_READY;
    reading.moved = true;
    reading.epoch = this.source.epoch();
    return MOVED;
  }

  // The rows' parses, each read again by its range in the reading the follower holds now and checked (B-8): its
  // recorded length, a parse, its uuid and its fingerprint. Null when any fails (no value is taken from that read).
  private async readRows(uuids: readonly MessageUuid[], stats: ReadStats, reading: Reading): Promise<Map<MessageUuid, TranscriptRecord> | null> {
    const rows: Array<{ uuid: MessageUuid; place: RowPlace }> = [];
    for (const uuid of uuids) {
      const place = this.source.rowOf(uuid);
      if (place === undefined) return null;
      rows.push({ uuid, place });
      reading.wanted += place.length;
    }
    rows.sort((a, b) => a.place.offset - b.place.offset);
    const records = new Map<MessageUuid, TranscriptRecord>();
    for (let i = 0; i < rows.length; ) {
      // one read for a run of rows close together
      const start = rows[i]!.place.offset;
      let end = start + rows[i]!.place.length;
      let j = i + 1;
      for (; j < rows.length; j++) {
        const gap = Math.max(0, rows[j]!.place.offset - end);
        if (gap > READ_GAP || rows[j]!.place.offset + rows[j]!.place.length - start > READ_MAX || reading.gaps + gap > Math.max(READ_GAP, reading.wanted)) break;
        reading.gaps += gap;
        end = Math.max(end, rows[j]!.place.offset + rows[j]!.place.length);
      }
      const bytes = await this.source.reader.read(start, end - start).catch((error: unknown) => {
        throw new RowReadError(error);
      });
      stats.bytesRead += bytes.length;
      if (stats.prefix && start < stats.prefix.end) stats.prefix.report.prefixRowBytes += Math.min(bytes.length, stats.prefix.end - start);
      countProbe('fs.index.bytesRead', bytes.length);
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

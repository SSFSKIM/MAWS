// P7. A search has no job or subscription. Its entire walk is driven by its caller.
// An edge names the next gap even when the ask ended inside one event.
import { setImmediate as giveWay } from 'node:timers/promises';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, type HistoryEdge, type HistoryFindAnswer, type HistorySearch } from '@shared/graph/history-place';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import { fold, matchesIn, searchable } from '@shared/transcript/find';
import { lineFingerprint, parseLine, type FileReader } from './chain-follower';
import { findWords, projection, SLICE, type SearchText } from './find-words';
import type { HistoryBranch, PlaceSource } from './history-branch';
import { decode, encode, gap, type Gap } from './place-window';

const stale = { is: 'stale' } as const;
const PAUSE = Symbol('pause');
const STEP = 128 * 1024;
const LIMIT = 8 * 1024 * 1024 - 2 * 4096; // reserve both of the reading's tail checks

// A row can be larger than a whole ask. Only its reading owns this unfinished
// range; never trust even one word until the row's B-8 check has passed.
type PartialRow = { bytes: Buffer; read: number; active: boolean };
// Different readers can pause on different rows or queries. Bound abandoned
// work per reading; the reading itself expires with its short lease.
class Progress {
  readonly rows = new Map<MessageUuid, PartialRow | Map<number, SessionEvent>>();
  readonly alignment = new Map<string, number[]>();
}

const progressByBranch = new WeakMap<HistoryBranch, Progress>();
function retain<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

class Ask {
  left = LIMIT;
  readonly memo = new Map<number, SessionEvent>();
  private since = performance.now();
  private turnBytes = 0;

  partial?: PartialRow;
  constructor(private source: PlaceSource, readonly progress: Progress, private file: FileReader, private deadline: number) {}

  async ready(cost: number): Promise<boolean> {
    const now = performance.now();
    if (now - this.since >= 4 || this.turnBytes + cost >= STEP) {
      await giveWay();
      this.since = performance.now();
      this.turnBytes = 0;
    }
    if (this.left < cost || performance.now() >= this.deadline) return false;
    this.left -= cost;
    this.turnBytes += cost;
    return true;
  }

  async read(p: number, ahead?: { positions: readonly number[]; at: number; step: number }): Promise<SessionEvent | null | typeof PAUSE> {
    const { index, pages, follower } = this.source;
    const held = this.memo.get(p) ?? pages.cachedAt(p);
    if (held) return held;
    const uuid = index.sourceOf(p);
    const row = uuid && follower.rowOf(uuid);
    if (!uuid || !row || row.length <= STEP) {
      const wanted = [p];
      let cost = row ? row.length : index.formBytes(p);
      // A cold walk through short messages otherwise opens, stats, reads and closes the
      // file once per message. Let the normal checked range reader coalesce neighbours.
      // Bound the physical span (including gaps) as well as the work before yielding.
      if (row && ahead) {
        const { positions, at, step } = ahead;
        let start = row.offset;
        let end = start + row.length;
        const limit = Math.min(STEP / 2, this.left / 2);
        for (let n = 1; n < 64 && cost < limit; n++) {
          const q = positions[at + n * step];
          if (q === undefined || this.memo.has(q)) break;
          const other = index.sourceOf(q);
          if (other === null || other === uuid) continue;
          const next = follower.rowOf(other);
          if (!next) break;
          start = Math.min(start, next.offset);
          end = Math.max(end, next.offset + next.length);
          if (end - start > limit) break;
          cost = end - start;
          wanted.push(q);
        }
      }
      if (!await this.ready(cost)) return PAUSE;
      return await pages.readAt(wanted, this.memo) ? this.memo.get(p) ?? null : null;
    }
    const epoch = follower.epoch;
    const { rows } = this.progress;
    const previous = rows.get(uuid);
    if (previous instanceof Map) {
      retain(rows, uuid, previous, 4);
      return previous.get(p) ?? null;
    }
    const stage = previous ?? { bytes: Buffer.allocUnsafe(row.length), read: 0, active: false };
    retain(rows, uuid, stage, 4);
    this.partial = stage;
    // A second device can ask while this one yields. Only one writer advances
    // the checked range; the other gets progress instead of a second read.
    if (stage.active) return PAUSE;
    stage.active = true;
    try {
      while (stage.read < row.length) {
        const length = Math.min(STEP, row.length - stage.read);
        if (!await this.ready(length)) return PAUSE;
        const start = stage.read;
        const bytes = await this.file.read(row.offset + start, length);
        if (bytes.length !== length || follower.epoch !== epoch) return null;
        bytes.copy(stage.bytes, start);
        stage.read = start + length;
      }
    } finally {
      stage.active = false;
    }
    this.partial = undefined;
    rows.delete(uuid);
    const record = lineFingerprint(stage.bytes) === row.fingerprint ? parseLine(stage.bytes) : null;
    if (!record || record.uuid !== uuid) {
      void follower.invalidate(epoch);
      return null;
    }
    const [start, end] = index.rowRun(p, index.occurrences);
    const events = new Map<number, SessionEvent>();
    for (let q = start; q < end; q++) {
      const event = index.decode(q, record);
      this.memo.set(q, event);
      pages.keepAt(q, event, epoch);
      events.set(q, event);
    }
    if (!pages.cachedAt(p)) retain(rows, uuid, events, 4);
    return this.memo.get(p) ?? null;
  }
}

// One slice owns the matches that start in it (toward the present) or end in it
// (toward the past). Include the rest of a possible word across the far cut.
// A short part always folds from its start, including in reverse: e.g. aaa in
// aaaaa occurs at 0, not 2. A long part never builds the whole fold.
function scan(part: SearchText, query: string, offset: number, earlier: boolean, aligned?: number, crossing = false) {
  const size = part.text.length;
  const short = size <= SLICE;
  const edge = earlier ? offset || size : offset;
  const far = earlier ? aligned ?? Math.max(0, edge - SLICE) : Math.min(size, edge + SLICE);
  const overlap = query.length * 3 + 8; // a canonical decomposition can be longer than the folded query
  const lo = aligned ?? (short ? 0 : earlier ? Math.max(0, far - overlap) : Math.max(0, edge - (crossing ? overlap : 0)));
  const hi = short ? size : Math.min(size, earlier ? edge + (crossing ? overlap : 0) : far + overlap);
  const { words, sourceAt } = projection(part, lo, hi);
  const hits = matchesIn(words, query);
  const start = (h: { start: number }) => lo + sourceAt(h.start);
  const end = (h: { end: number }) => lo + sourceAt(h.end - 1) + 1;
  const hit = earlier
    ? hits.findLast(h => (crossing ? start(h) < edge : end(h) <= edge) && (short || end(h) > far))
    : hits.find(h => (crossing ? end(h) > edge : start(h) >= edge) && (short || start(h) < far));
  return {
    next: hit ? earlier ? start(hit) : end(hit) : far,
    // The next slice cannot start inside the last match that began in this one.
    restart: () => {
      const last = hits.findLast(h => start(h) < far);
      return last ? Math.max(far, end(last)) : far;
    },
    hit: hit && { start: lo + hit.start, end: lo + hit.end, source: { from: start(hit), to: end(hit) } },
  };
}

// A query with a proper prefix that is also a suffix ("aaa", "ababa") can
// have an arbitrarily long run where the rightmost match depends on its first.
// For reverse reads and cut windows, keep one safe restart per slice, not all hits.
async function align(p: number, query: string, part: SearchText, edge: number, budget: Ask) {
  const { alignment } = budget.progress;
  const key = p + ':' + query;
  const starts = alignment.get(key) ?? [0];
  retain(alignment, key, starts, 16);
  let at = starts.at(-1)!;
  while (at + SLICE < edge) {
    if (!await budget.ready(6 * (SLICE + query.length * 3 + 8))) return PAUSE;
    if (starts.at(-1) === at) starts.push(scan(part, query, at, false).restart());
    at = starts.at(-1)!;
  }
  return starts.findLast(start => start < edge) ?? 0;
}

// A non-empty border needn't tile the whole query: “aba” overlaps at “a”.
function overlaps(query: string): boolean {
  for (let n = 1; n < query.length; n++) if (query.startsWith(query.slice(-n))) return true;
  return false;
}

export async function placeFind(
  source: PlaceSource, list: HistoryBranch, ask: HistoryFindInput, conversation: SessionId, reader: FileReader, deadline: number,
): Promise<HistoryFindAnswer> {
  const { from } = ask;
  const { mark: branch, positions } = list;
  const n = positions.length;
  const earlier = ask.direction === 'earlier';
  const step = earlier ? -1 : 1;
  const held = progressByBranch.get(list) ?? new Progress();
  progressByBranch.set(list, held);
  const budget = new Ask(source, held, reader, deadline);
  // Window edges still owe the reader a match straddling the cut. A search
  // continuation has already considered it and must stay exclusive.
  const continuing = 'edge' in from && from.edge.startsWith('find.');
  let windowEdge: Gap | undefined;
  const progress = () => {
    const row = budget.partial;
    return { is: 'reading' as const, share: row ? row.read / row.bytes.length : 0 };
  };
  const result = (g: Gap, match: HistorySearch['match'] = null, fraction = 0): HistorySearch => {
    const next = encode(branch, g);
    const done = !g.offset && g.at === (earlier ? 0 : n);
    const passed = g.at + fraction;
    return { is: 'searched', conversation, branch, match, next: g === windowEdge ? next : ('find.' + next) as HistoryEdge, done, share: done ? 1 : (earlier ? n - passed : passed) / n };
  };
  let cursor = gap(n);
  if ('edge' in from) {
    const g = decode(continuing ? from.edge.slice(5) as HistoryEdge : from.edge, branch, n);
    if (!g) return stale;
    cursor = g;
    if (!continuing && g.offset) windowEdge = g;
  } else if ('place' in from) {
    const { message, block } = from.place;
    const first = list.messages.get(message);
    if (first === undefined) return { is: 'gone', why: list.replaced.has(message) ? 'replaced' : source.index.firstMessage(message) >= 0 ? 'rewound' : 'absent' };
    const row = source.index.sourceOf(positions[first]!);
    let last = first;
    let selected: number | undefined;
    for (let i = first; i < n; i++) {
      const p = positions[i]!;
      const fields = source.index.fields(p);
      if (fields.messageUuid !== message && source.index.sourceOf(p) !== row) break;
      last = i;
      if (block !== undefined && fields.kind === 'assistant.block.complete' && fields.messageUuid === message) {
        const event = await budget.read(p);
        if (event === PAUSE) return progress();
        if (!event) return stale;
        if (event.kind === 'assistant.block.complete' && event.blockIndex === block) {
          selected = i;
          break;
        }
      }
    }
    cursor = gap(earlier ? selected ?? first : (selected ?? last) + 1);
  }

  const initial = cursor;
  const paused = () => cursor === initial && budget.partial ? progress() : result(cursor);
  if (!searchable(ask.words)) return result(gap(earlier ? 0 : n));
  const query = fold(ask.words).folded;
  const needsAlignment = overlaps(query);
  for (let i = cursor.at - (earlier && !cursor.offset ? 1 : 0); i >= 0 && i < n; i += step) {
    const p = positions[i]!;
    const fields = source.index.fields(p);
    const { kind } = fields;
    const messageUuid = list.messageAt(p, fields);
    const beyond = gap(earlier ? i : i + 1);
    if (!await budget.ready(0)) return result(cursor);
    if (!messageUuid || (kind !== 'user.message' && kind !== 'assistant.block.complete' && kind !== 'peer.message' && kind !== 'subagent.message')) {
      cursor = beyond;
      continue;
    }
    const event = await budget.read(p, { positions, at: i, step });
    if (event === PAUSE) return paused();
    if (!event) return stale;
    let resultEvent: Extract<SessionEvent, { kind: 'tool.result' }> | null = null;
    if (event.kind === 'assistant.block.complete' && event.block.type === 'tool_use') {
      const q = list.results.get(String(event.block.id));
      if (q !== undefined) {
        const outcome = await budget.read(q);
        if (outcome === PAUSE) return paused();
        if (!outcome) return stale;
        if (outcome.kind === 'tool.result') resultEvent = outcome;
      }
    }
    const part = findWords(event, resultEvent);
    if (part?.text) {
      const length = part.text.length;
      if (cursor.offset > length) return stale;
      for (;;) {
        const offset = cursor.offset;
        const crossing = cursor === windowEdge;
        const left = earlier ? offset || length : length - offset;
        const overlap = query.length * 3 + 8;
        // Charge six bytes even for a single UTF-16 unit (an escaped JSON character).
        if (!await budget.ready(6 * (Math.min(left, SLICE + overlap) + (crossing ? overlap + SLICE : 0)))) {
          return result(cursor, null, offset / length);
        }
        const aligned = needsAlignment && (earlier || crossing) && length > SLICE ? await align(p, query, part, offset || length, budget) : undefined;
        if (aligned === PAUSE) return result(cursor, null, offset / length);
        const { hit, next } = scan(part, query, offset, earlier, aligned, crossing);
        cursor = next <= 0 || next >= length ? beyond : gap(i, next);
        if (hit) {
          const raw = pieceText(event);
          const sourceAt = raw && hit.source.from < raw.length ? hit.source.from : 0;
          return result(cursor, {
            conversation, message: messageUuid, block: part.block, words: ask.words,
            ...hit, edge: encode(branch, gap(i, sourceAt)),
          }, cursor.offset / length);
        }
        if (!cursor.offset) break;
      }
    }
    cursor = beyond;
  }
  return result(cursor);
}

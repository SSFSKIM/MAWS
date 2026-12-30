// P7. A search has no job or subscription. Its entire walk is driven by its caller.
// An edge names the next gap even when the ask ended inside one event.
import { setImmediate as giveWay } from 'node:timers/promises';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, type HistoryFindAnswer, type HistorySearch } from '@shared/graph/history-place';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import { isMessageTool } from '@shared/owner/message-call';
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
type PartialRow = { uuid: MessageUuid; bytes: Buffer; read: number; active: boolean };
const staged = new WeakMap<HistoryBranch, PartialRow>();
// A row larger than the cache still has to make progress on the next ask. Only
// the unfinished row, never a cache of prior rows. Let it go on crossing it.
const unfinished = new WeakMap<HistoryBranch, { uuid: MessageUuid; events: Map<number, SessionEvent> }>();

class Ask {
  left = LIMIT;
  readonly memo = new Map<number, SessionEvent>();
  private since = performance.now();
  private turnBytes = 0;

  constructor(private source: PlaceSource, private list: HistoryBranch, private file: FileReader, private deadline: number) {}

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

  async read(p: number): Promise<SessionEvent | null | typeof PAUSE> {
    const { index, pages, follower } = this.source;
    const held = this.memo.get(p) ?? pages.cachedAt(p) ?? unfinished.get(this.list)?.events.get(p);
    if (held) return held;
    const uuid = index.sourceOf(p);
    const row = uuid && follower.rowOf(uuid);
    if (!uuid || !row || row.length <= STEP) {
      if (!await this.ready(row ? row.length : index.formBytes(p))) return PAUSE;
      return await pages.readAt([p], this.memo) ? this.memo.get(p) ?? null : null;
    }
    const epoch = follower.epoch;
    let stage = staged.get(this.list);
    // A second device can ask while this one yields. Only one writer advances
    // the checked range; the other gets progress instead of a second read.
    if (stage?.active) return PAUSE;
    if (stage?.uuid !== uuid) {
      stage = { uuid, bytes: Buffer.allocUnsafe(row.length), read: 0, active: false };
      staged.set(this.list, stage);
    }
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
    staged.delete(this.list);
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
    if (!pages.cachedAt(p)) unfinished.set(this.list, { uuid, events });
    return this.memo.get(p) ?? null;
  }
}

// One slice owns the matches that start in it (toward the present) or end in it
// (toward the past). Include the rest of a possible word across the far cut.
// A short part always folds from its start, including in reverse: e.g. aaa in
// aaaaa occurs at 0, not 2. A long part never builds the whole fold.
function scan(part: SearchText, query: string, offset: number, earlier: boolean, aligned?: number) {
  const size = part.text.length;
  const short = size <= SLICE;
  const edge = earlier ? offset || size : offset;
  const far = aligned ?? (earlier ? Math.max(0, edge - SLICE) : Math.min(size, edge + SLICE));
  const overlap = query.length * 3 + 8; // a canonical decomposition can be longer than the folded query
  const lo = aligned ?? (short ? 0 : earlier ? Math.max(0, far - overlap) : edge);
  const hi = short ? size : earlier ? edge : Math.min(size, far + overlap);
  const { words, sourceAt } = projection(part, lo, hi);
  const hits = matchesIn(words, query);
  const start = (h: { start: number }) => lo + sourceAt(h.start);
  const end = (h: { end: number }) => lo + sourceAt(h.end - 1) + 1;
  const hit = earlier
    ? hits.findLast(h => end(h) <= edge && (short || end(h) > far))
    : hits.find(h => start(h) >= edge && (short || start(h) < far));
  return {
    next: hit ? earlier ? start(hit) : end(hit) : far,
    at: hit ? start(hit) : 0,
    // The next slice cannot start inside the last match that began in this one.
    restart: () => {
      const last = hits.findLast(h => start(h) < far);
      return last ? Math.max(far, end(last)) : far;
    },
    hit: hit && { start: lo + hit.start, end: lo + hit.end },
  };
}

// A query with a proper prefix that is also a suffix ("aaa", "ababa") can
// have an arbitrarily long run where the rightmost match depends on its first.
// For reverse reads only, remember one safe restart per slice, not all hits.
const alignment = new WeakMap<HistoryBranch, { p: number; query: string; starts: number[] }>();
async function align(list: HistoryBranch, p: number, query: string, part: SearchText, edge: number, budget: Ask) {
  let held = alignment.get(list);
  if (!held || held.p !== p || held.query !== query) {
    held = { p, query, starts: [0] };
    alignment.set(list, held);
  }
  const { starts } = held;
  let at = starts.at(-1)!;
  while (at + SLICE < edge) {
    if (!await budget.ready(6 * (SLICE + query.length * 3 + 8))) return PAUSE;
    at = scan(part, query, at, false).restart();
    starts.push(at);
  }
  return starts.findLast(start => start < edge) ?? 0;
}

export async function placeFind(
  source: PlaceSource, list: HistoryBranch, ask: HistoryFindInput, conversation: SessionId, reader: FileReader, deadline: number,
): Promise<HistoryFindAnswer> {
  const { from } = ask;
  const { mark: branch, positions } = list;
  const n = positions.length;
  const earlier = ask.direction === 'earlier';
  const step = earlier ? -1 : 1;
  const budget = new Ask(source, list, reader, deadline);
  const progress = () => {
    const row = staged.get(list);
    return { is: 'reading' as const, share: row ? row.read / row.bytes.length : 0 };
  };
  const result = (g: Gap, match: HistorySearch['match'] = null, fraction = 0): HistorySearch => {
    const held = unfinished.get(list);
    if (held) {
      const pos = positions[g.at - (earlier && !g.offset ? 1 : 0)];
      if (pos === undefined || source.index.sourceOf(pos) !== held.uuid) unfinished.delete(list);
    }
    const done = !g.offset && g.at === (earlier ? 0 : n);
    const passed = g.at + fraction;
    return { is: 'searched', conversation, branch, match, next: encode(branch, g), done, share: done ? 1 : (earlier ? n - passed : passed) / n };
  };
  let cursor = gap(n);
  if ('edge' in from) {
    const g = decode(from.edge, branch, n);
    if (!g) return stale;
    cursor = g;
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
  const paused = () => cursor === initial && staged.has(list) ? progress() : result(cursor);
  if (!searchable(ask.words)) return result(gap(earlier ? 0 : n));
  const query = fold(ask.words).folded;
  const alignReverse = earlier && (query + query).indexOf(query, 1) < query.length;
  for (let i = cursor.at - (earlier && !cursor.offset ? 1 : 0); i >= 0 && i < n; i += step) {
    const p = positions[i]!;
    const fields = source.index.fields(p);
    const { kind } = fields;
    // The subagent companion carries no id: its prompt in this very row does.
    const carrier = kind === 'subagent.message' && i > 0 && source.index.sourceOf(positions[i - 1]!) === source.index.sourceOf(p)
      ? source.index.fields(positions[i - 1]!) : null;
    const messageUuid = carrier?.kind === 'user.message' ? carrier.messageUuid : fields.messageUuid;
    const beyond = gap(earlier ? i : i + 1);
    if (!await budget.ready(0)) return result(cursor);
    if (!messageUuid || (kind !== 'user.message' && kind !== 'assistant.block.complete' && kind !== 'peer.message' && kind !== 'subagent.message')) {
      cursor = beyond;
      continue;
    }
    const event = await budget.read(p);
    if (event === PAUSE) return paused();
    if (!event) return stale;
    let sent = false;
    if (event.kind === 'assistant.block.complete' && event.block.type === 'tool_use' && isMessageTool(event.block.name)) {
      const q = list.results.get(String(event.block.id));
      if (q !== undefined) {
        const outcome = await budget.read(q);
        if (outcome === PAUSE) return paused();
        if (!outcome) return stale;
        sent = outcome.kind === 'tool.result' && !outcome.isError;
      }
    }
    const part = findWords(event, sent);
    if (part?.text) {
      const length = part.text.length;
      if (cursor.offset > length) return stale;
      for (;;) {
        const offset = cursor.offset;
        const left = earlier ? offset || length : length - offset;
        // Charge six bytes even for a single UTF-16 unit (an escaped JSON character).
        if (!await budget.ready(6 * Math.min(left, SLICE + query.length * 3 + 8))) {
          return result(cursor, null, offset / length);
        }
        const aligned = alignReverse && length > SLICE ? await align(list, p, query, part, offset || length, budget) : undefined;
        if (aligned === PAUSE) return result(cursor, null, offset / length);
        const { hit, next, at } = scan(part, query, offset, earlier, aligned);
        cursor = next <= 0 || next >= length ? beyond : gap(i, next);
        if (hit) {
          const raw = pieceText(event);
          const sourceAt = raw && at < raw.length ? at : 0;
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

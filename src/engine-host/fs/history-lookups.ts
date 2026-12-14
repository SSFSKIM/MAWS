// The transcript index's lookups for the two whole-history reads a page makes (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §2's Lookups and §4; K-1 and S-4): the newest window's cron history (history-window.ts `cronHistoryAt`) and an
// agent's slice (history-answer.ts `agentSliceAt`). Over a log each walks every event; over the index each is answered
// from what was noted as the occurrences were delivered, visiting only what it can return or needs: the cron calls,
// their results and their turns' starts, and the agent's own events with the lifecycle beside them.
//
// Each is exact for any prefix of the table, as placement asks (the first `count` occurrences, the index as it stood
// when a request was taken). The notes are taken at delivery by the same rules, in the same order, as the log's walk
// takes them, and each says where it was taken, so a prefix reads only those taken before its end: a turn a rewind
// hid is hidden from the rewind's position on, a message a retraction or supersession dropped from that position on,
// and a call's result is the last one before the end (the walk keeps the last, by tool use id).
import { CRON_HISTORY_BYTES, CRON_HISTORY_TOOLS } from '@shared/graph/history-window';
import { arrayBytes, bufferBytes, mapBytes, objectBytes, stringBytes } from './index-footprint';
import type { PlacementFields } from './transcript-index';

/** What the lookups read of the table they are kept beside. */
export interface LookupSource {
  row(uuid: string): number; // the number of the source row whose uuid this is, or -1
  key(uuid: string): number; // the number the table's key pool gives this uuid, or -1 (never interns)
  name(value: string): number; // the number the table's name pool gives this name, or -1 (never interns)
  toolUseIdAt(p: number): string | null; // the tool use id of the occurrence at p
}

// A list of positions, ascending, in a typed array grown by doubling
class Positions {
  buf = new Int32Array(4);
  length = 0;

  push(p: number): void {
    if (this.length === this.buf.length) {
      const grown = new Int32Array(this.buf.length * 2);
      grown.set(this.buf);
      this.buf = grown;
    }
    this.buf[this.length++] = p;
  }

  // How many are below `count`
  below(count: number): number {
    let lo = 0;
    let hi = this.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.buf[mid]! < count) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  trim(): void {
    if (this.buf.length > this.length) this.buf = this.buf.slice(0, Math.max(1, this.length));
  }

  bytes(): number {
    return objectBytes(2) + bufferBytes(this.buf.byteLength);
  }
}

// A turn as a message names it, encoded in one number: 0 none; v > 0 the turn at v - 1, set by an event of the message
// (the walk's `turnOfMessage` alone); v < 0 the turn at -v - 1, set by a turn's start whose prompt the message is (the
// walk's `turnOfMessage` and `turnByKey` both)
const fromEvent = (turn: number) => turn + 1;
const fromStart = (turn: number) => -turn - 1;
const turnOf = (v: number) => (v > 0 ? v - 1 : -v - 1);

const FNV = 0x811c9dc5;
function hashOf(value: string): number {
  let h = FNV;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export class HistoryLookups {
  // The walk's state as of the last occurrence: the current turn and the visible turns in order
  private turn = -1;
  private readonly order: number[] = [];
  // turnOfMessage and turnByKey, by message: the source row's number for a row's uuid, else the key pool's number (a
  // uuid met elsewhere first stays there, so one message is never in both). A turn started with no prompt is keyed by
  // its id (`e<id>`), as the walk keys it, apart
  private messageTurns = new Int32Array(256);
  private readonly pooledTurns = new Map<number, number>();
  private readonly idTurns = new Map<string, number>();
  private idKeyBytes = 0;
  // Where each note was taken: a turn's hiding, by its start's position; a message's first drop, by its key number
  private readonly hiddenAt = new Map<number, number>();
  private readonly droppedAt = new Map<number, number>();
  // The cron calls, ascending: each with its turn, its message and its tool use id (few: kept as they are)
  private readonly calls: Array<{ p: number; turn: number; message: string | null; toolUseId: string | null }> = [];
  // The top-level results by tool use id: open addressing over each result's position, -1 empty, hashed by its id
  private results = new Int32Array(64).fill(-1);
  private resultCount = 0;
  // An agent's slice: by the name pool's number, the positions whose task id it is (its lifecycle, never cut) and those
  // whose agent id it is that are not (its own, capped); and the top-level exits, which every slice carries
  private readonly lifecycle = new Map<number, Positions>();
  private readonly own = new Map<number, Positions>();
  private readonly exits = new Positions();

  constructor(private readonly source: LookupSource) {}

  /** Notes the occurrence at `p` (the next position), whose source row is number `row` (-1 for none), as the walks read it. */
  add(p: number, fields: PlacementFields, row: number, rowUuid: string | null): void {
    const topLevel = fields.agentId === null && fields.parentToolUseId === null;
    const rowOf = (uuid: string) => (uuid === rowUuid ? row : this.source.row(uuid));
    if (fields.kind === 'turn.started' && topLevel) {
      const prompt = fields.userMessageUuid;
      const key = prompt ?? `e${fields.id}`;
      const known = this.keyed(key, rowOf(key));
      if (known === undefined) {
        if (prompt !== null) this.setTurn(prompt, rowOf(prompt), fromStart(p));
        else this.keyById(key, p);
        this.order.push(p);
      }
      this.turn = known ?? p;
    }
    if (fields.kind !== 'turn.started' && fields.messageUuid !== null && this.turn >= 0) {
      const at = rowOf(fields.messageUuid);
      if (this.turnValue(fields.messageUuid, at) === 0) this.setTurn(fields.messageUuid, at, fromEvent(this.turn));
    }
    if (fields.kind === 'boundary.retraction') this.drop(fields.retractedMessageUuids, p);
    else if (fields.kind === 'assistant.block.complete') this.drop(fields.supersedes, p);
    else if (fields.kind === 'tool.result' && topLevel && fields.toolUseId !== null) this.putResult(p, fields.toolUseId);
    else if (fields.kind === 'boundary.rewind' && fields.targetMessageUuid !== null) {
      // every turn from the target's onward leaves the visible order (reduce.ts `rewind`)
      const target = fields.targetMessageUuid;
      const v = this.turnValue(target, rowOf(target));
      const turn = v !== 0 ? turnOf(v) : this.idTurns.get(target);
      const at = turn === undefined ? -1 : this.order.indexOf(turn);
      if (at >= 0) for (const hidden of this.order.splice(at)) this.hiddenAt.set(hidden, p);
    }
    if (fields.kind === 'tool.use' && topLevel && fields.toolName !== null && CRON_HISTORY_TOOLS.has(fields.toolName)) this.calls.push({ p, turn: this.turn, message: fields.messageUuid, toolUseId: fields.toolUseId });
    // an agent's slice
    if (fields.taskId !== null) this.listOf(this.lifecycle, fields.taskId).push(p);
    if (fields.agentId !== null && fields.agentId !== fields.taskId) this.listOf(this.own, fields.agentId).push(p);
    if (fields.kind === 'process.exited' && fields.agentId === null) this.exits.push(p);
  }

  /** cronHistoryAt over the first `count` occurrences: the cron calls before `start`, newest first within `bytes`, with their results and turns' starts, in order. */
  cronHistoryAt(count: number, start: number, sizeOf: (index: number) => number, bytes = CRON_HISTORY_BYTES): number[] {
    if (start <= 0) return [];
    const picked: Array<{ p: number; turn: number; result: number }> = [];
    let used = 0;
    for (let c = this.callsBelow(start) - 1; c >= 0; c--) {
      const call = this.calls[c]!;
      if (call.turn < 0 || (this.hiddenAt.get(call.turn) ?? count) < count || this.dropped(call.message, count)) continue;
      const result = call.toolUseId === null ? -1 : this.lastResult(call.toolUseId, count);
      const size = sizeOf(call.p) + (result >= 0 ? sizeOf(result) : 0) + sizeOf(call.turn);
      if (used + size > bytes) break;
      used += size;
      picked.push({ p: call.p, turn: call.turn, result });
    }
    const out: number[] = [];
    let lastTurn = -1;
    for (const call of picked.reverse()) {
      if (call.turn !== lastTurn) out.push((lastTurn = call.turn));
      out.push(call.p);
      if (call.result >= 0) out.push(call.result);
    }
    return out;
  }

  /** agentSliceAt over the first `count` occurrences: the agent's lifecycle and the top-level exits whole, its own events the newest within `hard`, in order. */
  agentSliceAt(count: number, agentId: string, hard: number | null, sizeOf: (index: number) => number): number[] {
    const id = this.source.name(agentId);
    const lifecycle = id < 0 ? undefined : this.lifecycle.get(id);
    const own = id < 0 ? undefined : this.own.get(id);
    // the own events kept: the newest, until one would pass the cap (it and every older one are left out)
    let from = own?.below(count) ?? 0;
    const ownEnd = from;
    let bytes = 0;
    while (from > 0) {
      bytes += sizeOf(own!.buf[from - 1]!);
      if (hard !== null && bytes > hard) break;
      from -= 1;
    }
    // the three lists merged in order; an exit whose task id is the agent's is in two of them
    const lists: Array<{ buf: Int32Array; at: number; end: number }> = [
      { buf: own?.buf ?? new Int32Array(0), at: from, end: ownEnd },
      { buf: lifecycle?.buf ?? new Int32Array(0), at: 0, end: lifecycle?.below(count) ?? 0 },
      { buf: this.exits.buf, at: 0, end: this.exits.below(count) },
    ];
    const slice: number[] = [];
    for (;;) {
      let next = -1;
      for (const list of lists) if (list.at < list.end && (next === -1 || list.buf[list.at]! < next)) next = list.buf[list.at]!;
      if (next === -1) return slice;
      for (const list of lists) if (list.at < list.end && list.buf[list.at] === next) list.at += 1;
      slice.push(next);
    }
  }

  /** Gives back the slack growing by doubling leaves (TranscriptIndex.compact). */
  compact(rows: number): void {
    if (this.messageTurns.length > rows) this.messageTurns = this.messageTurns.slice(0, Math.max(1, rows));
    for (const list of this.lifecycle.values()) list.trim();
    for (const list of this.own.values()) list.trim();
    this.exits.trim();
  }

  /** What the lookups hold, in bytes (B-16; the uuid and name strings are the pools', counted there). */
  bytes(): number {
    let total = bufferBytes(this.messageTurns.byteLength) + mapBytes(this.pooledTurns.size) + mapBytes(this.idTurns.size) + this.idKeyBytes;
    total += arrayBytes(this.order.length) + mapBytes(this.hiddenAt.size) + mapBytes(this.droppedAt.size);
    total += arrayBytes(this.calls.length);
    for (const call of this.calls) total += objectBytes(4) + stringBytes(call.message ?? undefined) + stringBytes(call.toolUseId ?? undefined);
    total += bufferBytes(this.results.byteLength);
    for (const lists of [this.lifecycle, this.own]) {
      total += mapBytes(lists.size);
      for (const list of lists.values()) total += list.bytes();
    }
    return total + this.exits.bytes();
  }

  // turnOfMessage's value for a message (0: none), and its turnByKey's turn (the walk's map of a prompt's turn)
  private turnValue(uuid: string, row: number): number {
    if (this.pooledTurns.size > 0) {
      const key = this.source.key(uuid);
      const pooled = key < 0 ? undefined : this.pooledTurns.get(key);
      if (pooled !== undefined) return pooled;
    }
    return row >= 0 && row < this.messageTurns.length ? this.messageTurns[row]! : 0;
  }

  // turnByKey's turn for a key: a prompt's, or a turn's id key (the walk keeps both in one map, so either finds either)
  private keyed(key: string, row: number): number | undefined {
    const v = this.turnValue(key, row);
    return v < 0 ? turnOf(v) : this.idTurns.get(key);
  }

  private setTurn(uuid: string, row: number, v: number): void {
    const key = this.pooledTurns.size > 0 || row < 0 ? this.source.key(uuid) : -1;
    if (key >= 0 && (row < 0 || this.pooledTurns.has(key))) {
      this.pooledTurns.set(key, v);
      return;
    }
    if (row < 0) throw new Error('transcript index: a message the table neither rows nor pools');
    if (row >= this.messageTurns.length) {
      const grown = new Int32Array(Math.max(row + 1, this.messageTurns.length * 2));
      grown.set(this.messageTurns);
      this.messageTurns = grown;
    }
    this.messageTurns[row] = v;
  }

  private keyById(key: string, turn: number): void {
    this.idTurns.set(key, turn);
    this.idKeyBytes += stringBytes(key);
  }

  private drop(uuids: readonly string[], p: number): void {
    for (const uuid of uuids) {
      const key = this.source.key(uuid);
      if (key >= 0 && !this.droppedAt.has(key)) this.droppedAt.set(key, p);
    }
  }

  private dropped(message: string | null, count: number): boolean {
    if (message === null || this.droppedAt.size === 0) return false;
    const key = this.source.key(message);
    return key >= 0 && (this.droppedAt.get(key) ?? count) < count;
  }

  private callsBelow(start: number): number {
    let lo = 0;
    let hi = this.calls.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.calls[mid]!.p < start) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private putResult(p: number, toolUseId: string): void {
    if ((this.resultCount + 1) * 2 > this.results.length) {
      const old = this.results;
      this.results = new Int32Array(old.length * 2).fill(-1);
      for (const q of old) if (q >= 0) this.place(q, this.source.toolUseIdAt(q)!);
    }
    this.place(p, toolUseId);
    this.resultCount += 1;
  }

  private place(p: number, toolUseId: string): void {
    const mask = this.results.length - 1;
    let slot = hashOf(toolUseId) & mask;
    while (this.results[slot] !== -1) slot = (slot + 1) & mask;
    this.results[slot] = p;
  }

  // The last top-level result for `toolUseId` before `count`, or -1
  private lastResult(toolUseId: string, count: number): number {
    const mask = this.results.length - 1;
    let found = -1;
    for (let slot = hashOf(toolUseId) & mask; this.results[slot] !== -1; slot = (slot + 1) & mask) {
      const q = this.results[slot]!;
      if (q < count && q > found && this.source.toolUseIdAt(q) === toolUseId) found = q;
    }
    return found;
  }

  private listOf(lists: Map<number, Positions>, value: string): Positions {
    const id = this.source.name(value);
    if (id < 0) throw new Error('transcript index: an agent the table does not name');
    let list = lists.get(id);
    if (list === undefined) lists.set(id, (list = new Positions()));
    return list;
  }
}

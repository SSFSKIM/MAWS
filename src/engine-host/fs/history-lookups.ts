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
//
// A checkpoint stores the notes themselves (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-3), not a replay
// of the occurrences' fields: each note was taken against the table as it stood at its delivery (whether a uuid was a
// row yet, which pool numbered it), and a replay over the whole table would ask the table as it stands at the end.
import { CRON_HISTORY_BYTES, CRON_HISTORY_TOOLS } from '@shared/graph/history-window';
import { CheckpointFormatError, type CheckpointReader, type CheckpointWriter } from './checkpoint-bytes';
import { arrayBytes, bufferBytes, mapBytes, objectBytes, stringBytes } from './index-footprint';
import { expectState, inRange } from './row-columns';
import type { PlacementFields } from './transcript-index';

const LOOKUPS_STATE = 0x4c; // L: the first byte of the lookups' state

/** What a restore checks the lookups' numbers against: the table they were noted beside, restored before them. */
export interface LookupBounds {
  count: number; // the occurrences
  rows: number; // the source rows' span
  keys: number; // the key pool's size
  names: number; // the name pool's size
}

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

  // Its positions to their count (SB-3a)
  writeState(w: CheckpointWriter): void {
    w.i32s(this.buf, this.length);
  }

  // Positions ascending and in the table, with room to grow by doubling as before
  static readState(r: CheckpointReader, count: number): Positions {
    const read = r.i32s();
    const list = new Positions();
    for (let i = 0; i < read.length; i++) {
      inRange(read[i]!, i === 0 ? 0 : read[i - 1]! + 1, count, 'a position');
    }
    list.buf = new Int32Array(Math.max(4, read.length));
    list.buf.set(read);
    list.length = read.length;
    return list;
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
  private exits = new Positions();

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

  /**
   * The notes as plain data (SB-3): the walk's state, every map in its order, the calls, the lists to their counts and the
   * message turns to `rows`, the table's source span (SB-3a),
   * and the results as their positions ascending (the open-addressing table is rebuilt over them: where a result sits in
   * it changes no answer, so the state is the same whatever order the table was filled in).
   */
  writeState(w: CheckpointWriter, rows: number): void {
    w.u8(LOOKUPS_STATE);
    w.svarint(this.turn);
    w.varint(this.order.length);
    for (const p of this.order) w.varint(p);
    w.i32s(this.messageTurns, Math.min(rows, this.messageTurns.length)); // a turn is set only at a source row's number
    w.varint(this.pooledTurns.size);
    for (const [key, v] of this.pooledTurns) {
      w.varint(key);
      w.svarint(v);
    }
    w.varint(this.idTurns.size);
    for (const [key, turn] of this.idTurns) {
      w.str(key);
      w.varint(turn);
    }
    for (const notes of [this.hiddenAt, this.droppedAt]) {
      w.varint(notes.size);
      for (const [key, p] of notes) {
        w.varint(key);
        w.varint(p);
      }
    }
    w.varint(this.calls.length);
    for (const call of this.calls) {
      w.varint(call.p);
      w.svarint(call.turn);
      w.strOrNull(call.message);
      w.strOrNull(call.toolUseId);
    }
    const results: number[] = [];
    for (const q of this.results) if (q >= 0) results.push(q);
    results.sort((a, b) => a - b);
    w.varint(results.length);
    for (const q of results) w.varint(q);
    for (const lists of [this.lifecycle, this.own]) {
      w.varint(lists.size);
      for (const [name, list] of lists) {
        w.varint(name);
        list.writeState(w);
      }
    }
    this.exits.writeState(w);
  }

  /** The notes `writeState` wrote, beside `source`, the table restored before them (its callbacks made again: no closure is state). */
  static readState(r: CheckpointReader, source: LookupSource, bounds: LookupBounds): HistoryLookups {
    expectState(r, LOOKUPS_STATE, 'the history lookups');
    const lookups = new HistoryLookups(source);
    const { count } = bounds;
    const position = (value: number) => inRange(value, 0, count, 'a position');
    const turnValue = (v: number) => (v === 0 ? v : (position(turnOf(v)), v));
    lookups.turn = inRange(r.svarint(), -1, count, 'a turn');
    const order = r.varint();
    for (let i = 0; i < order; i++) lookups.order.push(position(r.varint()));
    const turns = r.i32s();
    if (turns.length > bounds.rows) throw new CheckpointFormatError('turns past the rows');
    for (const v of turns) turnValue(v);
    lookups.messageTurns = turns;
    const pooled = r.varint();
    for (let i = 0; i < pooled; i++) lookups.pooledTurns.set(inRange(r.varint(), 0, bounds.keys, 'a key'), turnValue(r.svarint()));
    const ids = r.varint();
    for (let i = 0; i < ids; i++) {
      const key = r.str();
      lookups.idTurns.set(key, position(r.varint()));
      lookups.idKeyBytes += stringBytes(key);
    }
    const hidden = r.varint();
    for (let i = 0; i < hidden; i++) lookups.hiddenAt.set(position(r.varint()), position(r.varint()));
    const dropped = r.varint();
    for (let i = 0; i < dropped; i++) lookups.droppedAt.set(inRange(r.varint(), 0, bounds.keys, 'a key'), position(r.varint()));
    const calls = r.varint();
    for (let i = 0; i < calls; i++) {
      const p = inRange(r.varint(), i === 0 ? 0 : lookups.calls[i - 1]!.p + 1, count, 'a call');
      lookups.calls.push({ p, turn: inRange(r.svarint(), -1, count, 'a turn'), message: r.strOrNull(), toolUseId: r.strOrNull() });
    }
    // the results' table at the size the same number of puts grows it to, each placed by its tool use id
    const results = r.varint();
    let capacity = lookups.results.length;
    while (results * 2 > capacity) capacity *= 2;
    lookups.results = new Int32Array(capacity).fill(-1);
    for (let i = 0; i < results; i++) {
      const q = position(r.varint());
      const toolUseId = source.toolUseIdAt(q);
      if (toolUseId === null) throw new CheckpointFormatError('a result with no tool use id');
      lookups.place(q, toolUseId);
    }
    lookups.resultCount = results;
    for (const lists of [lookups.lifecycle, lookups.own]) {
      const size = r.varint();
      for (let i = 0; i < size; i++) {
        const name = inRange(r.varint(), 0, bounds.names, 'a name');
        if (lists.has(name)) throw new CheckpointFormatError('an agent listed twice');
        lists.set(name, Positions.readState(r, count));
      }
    }
    lookups.exits = Positions.readState(r, count);
    return lookups;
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

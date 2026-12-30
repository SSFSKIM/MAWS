// The follower's rows held in columns (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M2b and IX-19;
// Design §8: "packed into columns, about 64 B" a row, against an object of two dozen fields with its strings and its map
// entry). What the resolver reads of a row, and every decision it makes from it, is unchanged (§11): a row's fields are
// stored here by number and read back as the values they were.
//
// - `UuidKeys` numbers uuid strings: a canonical lowercase uuid is held as its 16 bytes, found through an open-addressing
//   table; any other string (a test's `u1`, an engine's odd id) in a map beside it. A number, once given, stands for its
//   string for the table's life, so a row's links to other rows (its parent, its response group, its turn) are numbers.
// - `RowTable` holds one reading's rows (a follower core's), by key number: each row's fields in typed columns, its
//   message id and agent id interned in a byte arena (`StringArena`), its timestamp as epoch milliseconds when its text
//   is the ISO form that number prints back to (`isoMs`), and in a map beside the columns when it is not.
//
// Every byte is in a typed array but the few maps, so the report (B-16) prices them exactly (index-footprint.ts).
//
// Each class writes its state to a checkpoint and is restored from one (docs/doperpowers/specs/2026-12-19-stored-index-design.md,
// SB-3 and SB-3a): only what was written (an arena to its used length, a column to its used count, never a capacity),
// with every lookup table rebuilt from what it indexes, and a restore that checks each number it reads against the
// array it names, so a malformed state throws (`CheckpointFormatError`) rather than restoring half an object.
import type { MessageUuid } from '@shared/graph/ids';
import { CheckpointFormatError, type CheckpointReader, type CheckpointWriter } from './checkpoint-bytes';
import { bufferBytes, mapBytes, stringBytes } from './index-footprint';

export const NO_KEY = -1;

// The first byte of each class's state, so a restore that reads one class's bytes as another's fails at once
const KEYS_STATE = 0x4b; // K
const ROWS_STATE = 0x52; // R
const ARENA_STATE = 0x53; // S
const TIMES_STATE = 0x54; // T

/** Throws unless the next byte is `tag`: the state read is the class's own. */
export function expectState(r: CheckpointReader, tag: number, what: string): void {
  if (r.u8() !== tag) throw new CheckpointFormatError(`not ${what}`);
}

/** Throws unless `value` is an integer in [min, max): a number read from a state that names a place in an array. */
export function inRange(value: number, min: number, max: number, what: string): number {
  if (!Number.isInteger(value) || value < min || value >= max) throw new CheckpointFormatError(`${what} out of range: ${value}`);
  return value;
}

/** A row as its fields read: the resolver's skeleton, materialised (a snapshot's, a test's view). */
export interface Skeleton {
  uuid: MessageUuid;
  parentUuid: MessageUuid | null;
  type: string;
  messageId: string | null; // assistant API response group; never the message payload
  sourceToolAssistantUuid: MessageUuid | null;
  isToolResult: boolean;
  agentId: string | null;
  isSidechain: boolean;
  isDiagnostic: boolean;
  delivery: 'tail' | 'interleave' | null;
  deliveryOwner: MessageUuid | null; // proved at adoption, never inferred across a branch
  localCommand: boolean;
  localTurnUuid: MessageUuid | null; // mapper turn owning the delivered local history
  humanPrompt: boolean; // includes blocked prompts and human queued-command attachments
  localCaveat: boolean;
  noResponse: boolean;
  isProgress: boolean;
  startsTurn: boolean; // a prompt that opens a turn (backfill's `startsTurn`): what the terminal-rewind rule reads boundaries by
  opensTurn: boolean; // E7: `startsTurn` or a peer message's record (backfill's `opensTurn`): what the unended-turn rule reads
  endsTurn: boolean; // a `system/turn_duration` record (backfill's `turn.ended`)
  own: boolean; // holder-backed writer attribution at ingestion, not entrypoint alone
  timestamp: string | null;
  offset: number; // byte position of the line (leading NULs included); re-reading [offset, offset + length) yields the record
  length: number;
  fingerprint: number; // B-8: CRC-32 of the line's bytes, [offset, offset + length), taken when it was first read
}

// The open-addressing tables grow past three quarters full
const fullAt = (capacity: number): number => (capacity * 3) >>> 2;
const pow2Above = (count: number): number => {
  let capacity = 16;
  while (fullAt(capacity) <= count) capacity *= 2;
  return capacity;
};

// A canonical uuid's 32 hex digits, lowercase
const HEX = new Int8Array(128).fill(-1);
for (let c = 0; c < 10; c++) HEX[48 + c] = c;
for (let c = 0; c < 6; c++) HEX[97 + c] = 10 + c;
const DASH = 45;
const HEX_DIGITS = Buffer.from('0123456789abcdef', 'latin1');

/**
 * Uuid strings, numbered in the order first seen. A canonical lowercase uuid (`8-4-4-4-12` hex digits) is kept as four
 * 32-bit words; anything else as its string, in a map. Never forgets a number.
 */
export class UuidKeys {
  private words = new Int32Array(64 * 4);
  private slots = new Int32Array(pow2Above(0)); // a number + 1, 0 empty
  private canonical = 0; // the numbers in `slots`
  private count = 0;
  private readonly other = new Map<string, number>(); // the numbers of the strings that are not canonical uuids
  private readonly otherOf = new Map<number, string>();
  private otherBytes = 0;
  private readonly parsed = new Int32Array(4);
  private readonly text = Buffer.alloc(36);

  get size(): number {
    return this.count;
  }

  /** The number of `uuid`, or NO_KEY when it was never given one (and is not now). */
  find(uuid: string): number {
    if (!this.parse(uuid)) return this.other.get(uuid) ?? NO_KEY;
    const slot = this.slotOf();
    return this.slots[slot]! - 1;
  }

  /** The number of `uuid`, given now if it has none. */
  intern(uuid: string): number {
    if (!this.parse(uuid)) {
      let id = this.other.get(uuid);
      if (id === undefined) {
        id = this.next();
        this.other.set(uuid, id);
        this.otherOf.set(id, uuid);
        this.otherBytes += stringBytes(uuid);
      }
      return id;
    }
    let slot = this.slotOf();
    if (this.slots[slot] !== 0) return this.slots[slot]! - 1;
    const id = this.next();
    const w = this.parsed;
    this.words[id * 4] = w[0]!;
    this.words[id * 4 + 1] = w[1]!;
    this.words[id * 4 + 2] = w[2]!;
    this.words[id * 4 + 3] = w[3]!;
    this.canonical += 1;
    if (this.canonical > fullAt(this.slots.length)) {
      this.rehash(this.slots.length * 2);
      slot = this.slotOf();
    }
    this.slots[slot] = id + 1;
    return id;
  }

  /** The string numbered `id`, as it was given. */
  uuidOf(id: number): MessageUuid {
    if (this.otherOf.size > 0) {
      const other = this.otherOf.get(id);
      if (other !== undefined) return other as MessageUuid;
    }
    const text = this.text;
    let at = 0;
    for (let w = 0; w < 4; w++) {
      const word = this.words[id * 4 + w]!;
      for (let shift = 28; shift >= 0; shift -= 4) {
        if (at === 8 || at === 13 || at === 18 || at === 23) text[at++] = DASH;
        text[at++] = HEX_DIGITS[(word >>> shift) & 0xf]!;
      }
    }
    return text.toString('latin1', 0, 36) as MessageUuid;
  }

  /** Gives back the slack growing leaves. */
  compact(): void {
    if (this.words.length > this.count * 4) this.words = this.words.slice(0, Math.max(4, this.count * 4));
  }

  /** The numbering as plain data (SB-3): each number's four words, and the strings that are not canonical uuids. The table of slots is rebuilt. */
  writeState(w: CheckpointWriter): void {
    w.u8(KEYS_STATE);
    w.varint(this.count);
    w.i32s(this.words, this.count * 4);
    w.varint(this.other.size);
    for (const [uuid, id] of this.other) {
      w.varint(id);
      w.str(uuid);
    }
  }

  /** A numbering as `writeState` wrote it: every number stands for the string it stood for, and a new one is given next. */
  static readState(r: CheckpointReader): UuidKeys {
    expectState(r, KEYS_STATE, 'a uuid numbering');
    const keys = new UuidKeys();
    const count = r.varint();
    const words = r.i32s();
    if (words.length !== count * 4) throw new CheckpointFormatError('uuid words do not match their count');
    keys.words = words;
    keys.count = count;
    const others = r.varint();
    for (let i = 0; i < others; i++) {
      const id = inRange(r.varint(), 0, count, 'a uuid number');
      const uuid = r.str();
      // a canonical uuid is found by its words, never in the map; a number stands for one string
      if (keys.parse(uuid) || keys.other.has(uuid) || keys.otherOf.has(id)) throw new CheckpointFormatError('a uuid numbered twice');
      keys.other.set(uuid, id);
      keys.otherOf.set(id, uuid);
      keys.otherBytes += stringBytes(uuid);
    }
    keys.canonical = count - others;
    let capacity = keys.slots.length;
    while (keys.canonical > fullAt(capacity)) capacity *= 2;
    keys.slots = new Int32Array(capacity);
    for (let id = 0; id < count; id++) {
      if (keys.otherOf.has(id)) continue;
      for (let i = 0; i < 4; i++) keys.parsed[i] = keys.words[id * 4 + i]!;
      const slot = keys.slotOf();
      if (keys.slots[slot] !== 0) throw new CheckpointFormatError('a uuid numbered twice');
      keys.slots[slot] = id + 1;
    }
    return keys;
  }

  /** What the table holds, in bytes (B-16). */
  bytes(): number {
    return bufferBytes(this.words.byteLength) + bufferBytes(this.slots.byteLength) + (this.other.size === 0 ? 0 : mapBytes(this.other.size) + mapBytes(this.otherOf.size) + this.otherBytes);
  }

  private next(): number {
    const id = this.count++;
    if (this.count * 4 > this.words.length) {
      const grown = new Int32Array(Math.max(this.count * 4, Math.ceil((this.words.length * 3) / 8) * 4));
      grown.set(this.words);
      this.words = grown;
    }
    return id;
  }

  // Whether `uuid` is a canonical lowercase uuid; if so its four words are in `parsed`
  private parse(uuid: string): boolean {
    if (uuid.length !== 36 || uuid.charCodeAt(8) !== DASH || uuid.charCodeAt(13) !== DASH || uuid.charCodeAt(18) !== DASH || uuid.charCodeAt(23) !== DASH) return false;
    let word = 0;
    let digits = 0;
    let w = 0;
    for (let i = 0; i < 36; i++) {
      if (i === 8 || i === 13 || i === 18 || i === 23) continue;
      const c = uuid.charCodeAt(i);
      const v = c < 128 ? HEX[c]! : -1;
      if (v < 0) return false;
      word = (word << 4) | v;
      if (++digits === 8) {
        this.parsed[w++] = word;
        word = 0;
        digits = 0;
      }
    }
    return true;
  }

  // The slot holding the parsed uuid, or the empty slot where it would go
  private slotOf(): number {
    const w = this.parsed;
    const mask = this.slots.length - 1;
    let slot = hashWords(w[0]!, w[1]!, w[2]!, w[3]!) & mask;
    for (;;) {
      const held = this.slots[slot]!;
      if (held === 0) return slot;
      const at = (held - 1) * 4;
      if (this.words[at] === w[0] && this.words[at + 1] === w[1] && this.words[at + 2] === w[2] && this.words[at + 3] === w[3]) return slot;
      slot = (slot + 1) & mask;
    }
  }

  private rehash(capacity: number): void {
    const slots = new Int32Array(capacity);
    const mask = capacity - 1;
    for (const held of this.slots) {
      if (held === 0) continue;
      const at = (held - 1) * 4;
      let slot = hashWords(this.words[at]!, this.words[at + 1]!, this.words[at + 2]!, this.words[at + 3]!) & mask;
      while (slots[slot] !== 0) slot = (slot + 1) & mask;
      slots[slot] = held;
    }
    this.slots = slots;
  }
}

function hashWords(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ b ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ c ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ d ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Strings interned as UTF-8 in one byte arena, numbered in order: equal strings get one number. */
export class StringArena {
  private bytes = Buffer.alloc(256);
  private used = 0;
  private starts = new Uint32Array(17); // starts[n] and starts[n + 1] bound string n
  private count = 0;
  private slots = new Int32Array(pow2Above(0)); // a number + 1, 0 empty

  get size(): number {
    return this.count;
  }

  intern(value: string): number {
    const length = Buffer.byteLength(value, 'utf8');
    if (this.used + length > this.bytes.length) this.bytes = grownBuffer(this.bytes, this.used + length);
    this.bytes.write(value, this.used, length, 'utf8'); // tentatively at the end: kept only if it is new
    const hash = hashBytes(this.bytes, this.used, this.used + length);
    const mask = this.slots.length - 1;
    let slot = hash & mask;
    for (;;) {
      const held = this.slots[slot]!;
      if (held === 0) break;
      const start = this.starts[held - 1]!;
      const end = this.starts[held]!;
      if (end - start === length && this.bytes.compare(this.bytes, this.used, this.used + length, start, end) === 0) return held - 1;
      slot = (slot + 1) & mask;
    }
    const id = this.count++;
    if (this.count + 1 > this.starts.length) {
      const grown = new Uint32Array(Math.max(this.count + 1, Math.ceil(this.starts.length * 1.5)));
      grown.set(this.starts);
      this.starts = grown;
    }
    this.starts[id] = this.used;
    this.used += length;
    this.starts[id + 1] = this.used;
    this.slots[slot] = id + 1;
    if (this.count > fullAt(this.slots.length)) this.rehash(this.slots.length * 2);
    return id;
  }

  get(id: number): string {
    return this.bytes.toString('utf8', this.starts[id]!, this.starts[id + 1]!);
  }

  compact(): void {
    if (this.bytes.length > this.used) this.bytes = Buffer.from(this.bytes.subarray(0, Math.max(1, this.used)));
    if (this.starts.length > this.count + 1) this.starts = this.starts.slice(0, this.count + 1);
  }

  /** The arena as plain data: its bytes to their used length and its bounds to its count (SB-3a). The slots are rebuilt. */
  writeState(w: CheckpointWriter): void {
    w.u8(ARENA_STATE);
    w.bytes(this.bytes, this.used);
    w.u32s(this.starts, this.count + 1);
  }

  static readState(r: CheckpointReader): StringArena {
    expectState(r, ARENA_STATE, 'a string arena');
    const arena = new StringArena();
    const bytes = r.bytes();
    const starts = r.u32s();
    const count = starts.length - 1;
    if (count < 0 || starts[0] !== 0 || starts[count] !== bytes.length) throw new CheckpointFormatError('string bounds do not match their bytes');
    for (let id = 0; id < count; id++) if (starts[id + 1]! < starts[id]!) throw new CheckpointFormatError('string bounds out of order');
    arena.bytes = bytes;
    arena.used = bytes.length;
    arena.starts = starts;
    arena.count = count;
    let capacity = arena.slots.length;
    while (count > fullAt(capacity)) capacity *= 2;
    arena.slots = new Int32Array(capacity);
    const mask = capacity - 1;
    for (let id = 0; id < count; id++) {
      const start = starts[id]!;
      const end = starts[id + 1]!;
      let slot = hashBytes(bytes, start, end) & mask;
      for (let held = arena.slots[slot]!; held !== 0; slot = (slot + 1) & mask, held = arena.slots[slot]!) {
        // equal strings get one number: a second is a malformed state, and intern would never find it
        if (starts[held]! - starts[held - 1]! === end - start && bytes.compare(bytes, start, end, starts[held - 1]!, starts[held]!) === 0) throw new CheckpointFormatError('a string interned twice');
      }
      arena.slots[slot] = id + 1;
    }
    return arena;
  }

  footprint(): number {
    return bufferBytes(this.bytes.length) + bufferBytes(this.starts.byteLength) + bufferBytes(this.slots.byteLength);
  }

  private rehash(capacity: number): void {
    const slots = new Int32Array(capacity);
    const mask = capacity - 1;
    for (let id = 0; id < this.count; id++) {
      let slot = hashBytes(this.bytes, this.starts[id]!, this.starts[id + 1]!) & mask;
      while (slots[slot] !== 0) slot = (slot + 1) & mask;
      slots[slot] = id + 1;
    }
    this.slots = slots;
  }
}

function hashBytes(bytes: Uint8Array, start: number, end: number): number {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193);
  return h >>> 0;
}

function grownBuffer(bytes: Buffer, need: number) {
  const grown = Buffer.alloc(Math.max(need, Math.ceil(bytes.length * 1.5)));
  bytes.copy(grown);
  return grown;
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const digit = (s: string, at: number): number => {
  const c = s.charCodeAt(at) - 48;
  return c >= 0 && c <= 9 ? c : -1000_000;
};

/**
 * A timestamp's text as epoch milliseconds, when it is exactly what `new Date(ms).toISOString()` prints for them
 * (`YYYY-MM-DDTHH:MM:SS.mmmZ`, a year from 1000 to 9999, a real day); NaN otherwise. So `isoOf(isoMs(s))` is `s`
 * whenever this answers a number.
 */
export function isoMs(s: string): number {
  if (s.length !== 24 || s.charCodeAt(4) !== 45 || s.charCodeAt(7) !== 45 || s.charCodeAt(10) !== 84 || s.charCodeAt(13) !== 58 || s.charCodeAt(16) !== 58 || s.charCodeAt(19) !== 46 || s.charCodeAt(23) !== 90) return NaN;
  const year = digit(s, 0) * 1000 + digit(s, 1) * 100 + digit(s, 2) * 10 + digit(s, 3);
  const month = digit(s, 5) * 10 + digit(s, 6);
  const day = digit(s, 8) * 10 + digit(s, 9);
  const hour = digit(s, 11) * 10 + digit(s, 12);
  const minute = digit(s, 14) * 10 + digit(s, 15);
  const second = digit(s, 17) * 10 + digit(s, 18);
  const ms = digit(s, 20) * 100 + digit(s, 21) * 10 + digit(s, 22);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59 || ms < 0) return NaN;
  const leap = month === 2 && (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
  if (day > DAYS[month - 1]! + (leap ? 1 : 0)) return NaN;
  return Date.UTC(year, month - 1, day, hour, minute, second, ms);
}

export const isoOf = (ms: number): string => new Date(ms).toISOString();

/**
 * Timestamps by number, nullable: as epoch milliseconds in a column when `isoMs` takes them, otherwise their text in a
 * map beside it (NaN in the column then).
 */
export class TimeColumn {
  private ms = new Float64Array(0);
  private readonly texts = new Map<number, string>();
  private textBytes = 0;

  set(id: number, value: string | null): void {
    if (id >= this.ms.length) this.ms = grownFloat64(this.ms, id + 1);
    const ms = value === null ? NaN : isoMs(value);
    this.ms[id] = ms;
    if (value !== null && Number.isNaN(ms)) {
      if (!this.texts.has(id)) this.textBytes += stringBytes(value);
      this.texts.set(id, value);
    } else if (this.texts.size > 0 && this.texts.has(id)) {
      this.textBytes -= stringBytes(this.texts.get(id));
      this.texts.delete(id);
    }
  }

  // a number past the column was never set: NaN there, so null unless a text was kept for it
  private msOf(id: number): number {
    return id < this.ms.length ? this.ms[id]! : NaN;
  }

  get(id: number): string | null {
    const ms = this.msOf(id);
    if (!Number.isNaN(ms)) return isoOf(ms);
    return this.texts.size === 0 ? null : (this.texts.get(id) ?? null);
  }

  /** Whether the value at `id` is `value` (the same text), without making the stored one's text. */
  is(id: number, value: string | null): boolean {
    const ms = this.msOf(id);
    if (value === null) return Number.isNaN(ms) && !this.texts.has(id);
    if (!Number.isNaN(ms)) return isoMs(value) === ms;
    return this.texts.get(id) === value;
  }

  compact(count: number): void {
    if (this.ms.length > count) this.ms = this.ms.slice(0, count);
  }

  // How many numbers the column has room for: a restore's check that a state's times lie within its rows
  get length(): number {
    return this.ms.length;
  }

  bytes(): number {
    return bufferBytes(this.ms.byteLength) + (this.texts.size === 0 ? 0 : mapBytes(this.texts.size) + this.textBytes);
  }

  /** The first `count` numbers' times as plain data (the caller's used count: SB-3a), with the texts kept beside them. */
  writeState(w: CheckpointWriter, count: number): void {
    w.u8(TIMES_STATE);
    w.f64s(this.ms, Math.min(count, this.ms.length));
    w.varint(this.texts.size);
    for (const [id, text] of this.texts) {
      w.varint(id);
      w.str(text);
    }
  }

  static readState(r: CheckpointReader): TimeColumn {
    expectState(r, TIMES_STATE, 'a time column');
    const column = new TimeColumn();
    column.ms = r.f64s();
    const texts = r.varint();
    for (let i = 0; i < texts; i++) {
      const id = inRange(r.varint(), 0, column.ms.length, 'a time');
      const text = r.str();
      // a text is kept only where the column holds no number (`set`)
      if (!Number.isNaN(column.ms[id]!) || column.texts.has(id)) throw new CheckpointFormatError('a time held twice');
      column.texts.set(id, text);
      column.textBytes += stringBytes(text);
    }
    return column;
  }
}

function grownFloat64(column: Float64Array, need: number) {
  const grown = new Float64Array(Math.max(need, Math.ceil(column.length * 1.5), 16));
  grown.set(column);
  return grown;
}

// A row's flags, beside its type code (the high half of the same word)
export const ROW_TOOL_RESULT = 1 << 0;
export const ROW_SIDECHAIN = 1 << 1;
export const ROW_DIAGNOSTIC = 1 << 2;
export const ROW_LOCAL_COMMAND = 1 << 3;
export const ROW_HUMAN_PROMPT = 1 << 4;
export const ROW_LOCAL_CAVEAT = 1 << 5;
export const ROW_NO_RESPONSE = 1 << 6;
export const ROW_PROGRESS = 1 << 7;
export const ROW_STARTS_TURN = 1 << 8;
export const ROW_OPENS_TURN = 1 << 9;
export const ROW_ENDS_TURN = 1 << 10;
export const ROW_OWN = 1 << 11;
const DELIVERY_SHIFT = 12; // two bits: 0 none, 1 tail, 2 interleave
const TOOL_SOURCE_PARENT = 1 << 14; // its sourceToolAssistantUuid is its parent (a tool result's usual shape), kept as this bit
const DELIVERIES = [null, 'tail', 'interleave'] as const;
const COMPACTED = 1 << 15; // on the branch at a compaction: out of the model context, still in history
const TYPE_SHIFT = 16;

// The record types every transcript has, numbered first so the resolver's tests of them are a comparison of numbers
export const TYPE_USER = 0;
export const TYPE_ASSISTANT = 1;
export const TYPE_ATTACHMENT = 2;
export const TYPE_SYSTEM = 3;
const KNOWN_TYPES = ['user', 'assistant', 'attachment', 'system'];

/** What a row is made of when it is first read. */
export interface RowFields {
  parent: number; // a key number, or NO_KEY
  type: string;
  messageId: string | null;
  sourceToolAssistant: number; // a key number, or NO_KEY
  agentId: string | null;
  flags: number; // the ROW_ flags
  delivery: Skeleton['delivery'];
  timestamp: string | null;
  offset: number;
  length: number;
  fingerprint: number;
}

/**
 * One reading's rows, by key number (`UuidKeys`, which the table shares with the readings before and after it). A number
 * whose `length` is 0 has no row here: a line that is a row has at least its JSON's braces.
 */
export class RowTable {
  private capacity = 0;
  private rows = 0;
  private parent = new Int32Array(0);
  private messageId = new Int32Array(0); // a `strings` number, or -1
  private flagWord = new Uint32Array(0); // the ROW_ flags, the delivery and the type code
  private offsets: Uint32Array | Float64Array = new Uint32Array(0); // a Float64Array once an offset passes 4 GiB
  private lengths = new Uint32Array(0);
  private fingerprints = new Uint32Array(0);
  private times = new TimeColumn();
  // What few rows carry, beside the columns: an agent id (a `strings` number), a sourceToolAssistantUuid that is not the
  // row's parent, the delivery owner a delivery tail is adopted by, and the turn that owns local history
  private readonly agents = new Map<number, number>();
  private readonly sourceTools = new Map<number, number>();
  private readonly owners = new Map<number, number>();
  private readonly localTurns = new Map<number, number>();
  private strings = new StringArena();
  private readonly types: string[] = [...KNOWN_TYPES];
  private readonly typeCodes = new Map(KNOWN_TYPES.map((type, code) => [type, code]));

  constructor(readonly keys: UuidKeys) {}

  /** How many rows the reading holds. */
  get size(): number {
    return this.rows;
  }

  has(id: number): boolean {
    return id >= 0 && id < this.capacity && this.lengths[id]! > 0;
  }

  /** The key number of `uuid` when this reading holds a row for it, else NO_KEY. */
  find(uuid: string | null): number {
    if (uuid === null) return NO_KEY;
    const id = this.keys.find(uuid);
    return this.has(id) ? id : NO_KEY;
  }

  add(id: number, row: RowFields): void {
    if (id >= this.capacity) this.grow(id + 1);
    let code = this.typeCodes.get(row.type);
    if (code === undefined) {
      code = this.types.length;
      if (code > 0xffff) throw new Error('transcript rows: more than 65536 record types');
      this.types.push(row.type);
      this.typeCodes.set(row.type, code);
    }
    this.parent[id] = row.parent;
    this.messageId[id] = row.messageId === null ? -1 : this.strings.intern(row.messageId);
    if (row.agentId !== null) this.agents.set(id, this.strings.intern(row.agentId));
    let flags = row.flags | (DELIVERIES.indexOf(row.delivery) << DELIVERY_SHIFT) | (code << TYPE_SHIFT);
    if (row.sourceToolAssistant !== NO_KEY && row.sourceToolAssistant === row.parent) flags |= TOOL_SOURCE_PARENT;
    else if (row.sourceToolAssistant !== NO_KEY) this.sourceTools.set(id, row.sourceToolAssistant);
    this.flagWord[id] = flags;
    if (row.offset > 0xffffffff && this.offsets instanceof Uint32Array) this.offsets = Float64Array.from(this.offsets);
    this.offsets[id] = row.offset;
    this.lengths[id] = row.length;
    this.fingerprints[id] = row.fingerprint;
    this.times.set(id, row.timestamp);
    this.rows += 1;
  }

  parentOf(id: number): number {
    return this.parent[id]!;
  }

  typeCode(id: number): number {
    return this.flagWord[id]! >>> TYPE_SHIFT;
  }

  typeOf(id: number): string {
    return this.types[this.typeCode(id)]!;
  }

  flag(id: number, flag: number): boolean {
    return (this.flagWord[id]! & flag) !== 0;
  }

  compacted(id: number): boolean {
    return this.flag(id, COMPACTED);
  }

  archive(id: number): void {
    this.flagWord[id] = this.flagWord[id]! | COMPACTED;
  }

  // Crossing a compaction back to a former root replaces that stretch (the follower redelivers the new ancestry).
  abandonFrom(offset: number): void {
    for (let id = 0; id < this.keys.size; id++) {
      if (this.compacted(id) && this.offsetOf(id) >= offset) this.flagWord[id] = this.flagWord[id]! & ~COMPACTED;
    }
  }

  delivery(id: number): Skeleton['delivery'] {
    return DELIVERIES[(this.flagWord[id]! >>> DELIVERY_SHIFT) & 3]!;
  }

  messageIdOf(id: number): number {
    return this.messageId[id]!;
  }

  agentOf(id: number): number {
    return this.agents.size === 0 ? -1 : (this.agents.get(id) ?? -1);
  }

  sourceToolOf(id: number): number {
    if (this.flagWord[id]! & TOOL_SOURCE_PARENT) return this.parent[id]!;
    return this.sourceTools.size === 0 ? NO_KEY : (this.sourceTools.get(id) ?? NO_KEY);
  }

  ownerOf(id: number): number {
    return this.owners.size === 0 ? NO_KEY : (this.owners.get(id) ?? NO_KEY);
  }

  setOwner(id: number, owner: number): void {
    if (owner === NO_KEY) this.owners.delete(id);
    else this.owners.set(id, owner);
  }

  localTurnOf(id: number): number {
    return this.localTurns.get(id) ?? NO_KEY;
  }

  setLocalTurn(id: number, turn: number): void {
    if (turn === NO_KEY) this.localTurns.delete(id);
    else this.localTurns.set(id, turn);
  }

  timestampOf(id: number): string | null {
    return this.times.get(id);
  }

  offsetOf(id: number): number {
    return this.offsets[id]!;
  }

  lengthOf(id: number): number {
    return this.lengths[id]!;
  }

  fingerprintOf(id: number): number {
    return this.fingerprints[id]!;
  }

  /** The row's fields as the resolver's skeleton was (a snapshot's, a test's view). */
  skeleton(id: number): Skeleton {
    const key = (n: number): MessageUuid | null => (n === NO_KEY ? null : this.keys.uuidOf(n));
    const text = (n: number): string | null => (n === -1 ? null : this.strings.get(n));
    return {
      uuid: this.keys.uuidOf(id),
      parentUuid: key(this.parent[id]!),
      type: this.typeOf(id),
      messageId: text(this.messageId[id]!),
      sourceToolAssistantUuid: key(this.sourceToolOf(id)),
      isToolResult: this.flag(id, ROW_TOOL_RESULT),
      agentId: text(this.agentOf(id)),
      isSidechain: this.flag(id, ROW_SIDECHAIN),
      isDiagnostic: this.flag(id, ROW_DIAGNOSTIC),
      delivery: this.delivery(id),
      deliveryOwner: key(this.ownerOf(id)),
      localCommand: this.flag(id, ROW_LOCAL_COMMAND),
      localTurnUuid: key(this.localTurnOf(id)),
      humanPrompt: this.flag(id, ROW_HUMAN_PROMPT),
      localCaveat: this.flag(id, ROW_LOCAL_CAVEAT),
      noResponse: this.flag(id, ROW_NO_RESPONSE),
      isProgress: this.flag(id, ROW_PROGRESS),
      startsTurn: this.flag(id, ROW_STARTS_TURN),
      opensTurn: this.flag(id, ROW_OPENS_TURN),
      endsTurn: this.flag(id, ROW_ENDS_TURN),
      own: this.flag(id, ROW_OWN),
      timestamp: this.timestampOf(id),
      offset: this.offsetOf(id),
      length: this.lengthOf(id),
      fingerprint: this.fingerprintOf(id),
    };
  }

  /** Every row as a skeleton, in the order read (by offset: rows are added as the file is read). */
  skeletons(): Map<MessageUuid, Skeleton> {
    const ids: number[] = [];
    for (let id = 0; id < this.capacity; id++) if (this.lengths[id]! > 0) ids.push(id);
    ids.sort((a, b) => this.offsetOf(a) - this.offsetOf(b));
    return new Map(ids.map((id) => [this.keys.uuidOf(id), this.skeleton(id)]));
  }

  /** Gives back the slack growing leaves: the columns cut to the highest key number a row holds. */
  compact(): void {
    let end = this.capacity;
    while (end > 0 && this.lengths[end - 1] === 0) end -= 1;
    if (end < this.capacity) this.resize(end);
    this.times.compact(end);
    this.strings.compact();
  }

  /**
   * The rows as plain data (SB-3): each column to the highest key number a row holds (its used count, never its capacity:
   * SB-3a), the times and the strings, the few maps beside them, and the record types past the known ones. The keys are
   * the numbering's own state, written before this (M2b).
   */
  writeState(w: CheckpointWriter): void {
    let end = this.capacity;
    while (end > 0 && this.lengths[end - 1] === 0) end -= 1;
    w.u8(ROWS_STATE);
    w.varint(this.rows);
    w.varint(end);
    w.i32s(this.parent, end);
    w.i32s(this.messageId, end);
    w.u32s(this.flagWord, end);
    w.bool(this.offsets instanceof Float64Array);
    if (this.offsets instanceof Float64Array) w.f64s(this.offsets, end);
    else w.u32s(this.offsets, end);
    w.u32s(this.lengths, end);
    w.u32s(this.fingerprints, end);
    this.times.writeState(w, end);
    for (const sparse of [this.agents, this.sourceTools, this.owners, this.localTurns]) {
      w.varint(sparse.size);
      for (const [id, value] of sparse) {
        w.varint(id);
        w.varint(value);
      }
    }
    this.strings.writeState(w);
    w.varint(this.types.length - KNOWN_TYPES.length);
    for (const type of this.types.slice(KNOWN_TYPES.length)) w.str(type);
  }

  /** The rows `writeState` wrote, over `keys`, the numbering restored before them (M2b): every key number a row names is one `keys` gives. */
  static readState(r: CheckpointReader, keys: UuidKeys): RowTable {
    expectState(r, ROWS_STATE, 'a row table');
    const table = new RowTable(keys);
    const rows = r.varint();
    const end = r.varint();
    if (end > keys.size) throw new CheckpointFormatError('rows past the numbering');
    const parent = r.i32s();
    const messageId = r.i32s();
    const flagWord = r.u32s();
    const offsets = r.bool() ? r.f64s() : r.u32s();
    const lengths = r.u32s();
    const fingerprints = r.u32s();
    for (const column of [parent, messageId, flagWord, offsets, lengths, fingerprints]) if (column.length !== end) throw new CheckpointFormatError('a row column of another length');
    const times = TimeColumn.readState(r);
    if (times.length > end) throw new CheckpointFormatError('times past the rows');
    const maps = [table.agents, table.sourceTools, table.owners, table.localTurns];
    const values = [0, keys.size, keys.size, keys.size]; // agents name strings, checked once the arena is read
    for (let m = 0; m < maps.length; m++) {
      const size = r.varint();
      for (let i = 0; i < size; i++) {
        const id = inRange(r.varint(), 0, end, 'a row');
        const value = r.varint();
        if (m > 0) inRange(value, 0, values[m]!, 'a key');
        maps[m]!.set(id, value);
      }
    }
    const strings = StringArena.readState(r);
    const extra = r.varint();
    for (let i = 0; i < extra; i++) {
      const type = r.str();
      if (table.typeCodes.has(type)) throw new CheckpointFormatError('a record type named twice');
      table.typeCodes.set(type, table.types.length);
      table.types.push(type);
    }
    let held = 0;
    for (let id = 0; id < end; id++) {
      inRange(parent[id]!, NO_KEY, keys.size, 'a parent');
      inRange(messageId[id]!, -1, strings.size, 'a message id');
      if (lengths[id] === 0) continue;
      held += 1;
      const flags = flagWord[id]!;
      inRange(flags >>> TYPE_SHIFT, 0, table.types.length, 'a record type');
      inRange((flags >>> DELIVERY_SHIFT) & 3, 0, DELIVERIES.length, 'a delivery');
    }
    if (held !== rows || (end > 0 && lengths[end - 1] === 0)) throw new CheckpointFormatError('a row count that is not the rows held');
    for (const agent of table.agents.values()) inRange(agent, 0, strings.size, 'an agent id');
    table.rows = rows;
    table.capacity = end;
    table.parent = parent;
    table.messageId = messageId;
    table.flagWord = flagWord;
    table.offsets = offsets;
    table.lengths = lengths;
    table.fingerprints = fingerprints;
    table.times = times;
    table.strings = strings;
    return table;
  }

  /** What the reading's rows hold, in bytes (B-16): its columns, its arena and its maps. */
  bytes(): number {
    let total = 0;
    for (const column of [this.parent, this.messageId, this.flagWord, this.offsets, this.lengths, this.fingerprints]) total += bufferBytes(column.byteLength);
    total += this.times.bytes() + this.strings.footprint();
    for (const sparse of [this.agents, this.sourceTools, this.owners, this.localTurns]) if (sparse.size > 0) total += mapBytes(sparse.size);
    if (this.types.length > KNOWN_TYPES.length) for (const type of this.types.slice(KNOWN_TYPES.length)) total += stringBytes(type);
    return total;
  }

  private grow(need: number): void {
    this.resize(Math.max(need, Math.ceil(this.capacity * 1.5), 64));
  }

  private resize(capacity: number): void {
    const keep = Math.min(this.capacity, capacity);
    const int32 = (column: Int32Array) => {
      const out = new Int32Array(capacity).fill(NO_KEY);
      out.set(column.subarray(0, keep));
      return out;
    };
    const uint32 = (column: Uint32Array) => {
      const out = new Uint32Array(capacity);
      out.set(column.subarray(0, keep));
      return out;
    };
    this.parent = int32(this.parent);
    this.messageId = int32(this.messageId);
    this.flagWord = uint32(this.flagWord);
    const offsets = this.offsets instanceof Float64Array ? new Float64Array(capacity) : new Uint32Array(capacity);
    offsets.set(this.offsets.subarray(0, keep));
    this.offsets = offsets;
    this.lengths = uint32(this.lengths);
    this.fingerprints = uint32(this.fingerprints);
    this.capacity = capacity;
  }
}

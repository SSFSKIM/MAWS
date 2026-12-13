// The transcript index's form (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §3): what the index
// keeps of one delivered event, so the event can be rebuilt later from the form and the parse of its source row's line
// alone (B-1). Encoding walks the event as JSON.stringify sees it (B-4) and sorts each value into one of two places: left
// to the line, recorded as a place in the line's parse, but only where the encoder compared the value with what that
// place holds and found it the same object or an equal string (B-2); or kept, stored exactly (B-3). The encoder knows
// nothing of event kinds or of the mapping that made the event, so the pair has one property that holds or fails on its
// own: decode(encode(event, record), record') serialises to the text of `event` whenever `record'` is a parse of the same
// line, provided nothing was mutated after encoding (B-18, which `deepFreeze` enforces where a check is on).
//
// A form is a run of bytes in an append-only arena, read against its codec's dictionaries (object shapes, places in a
// line, short strings kept often), whose entries never change once written; the dictionaries grow with a transcript's
// variety, not its length.
import type { TranscriptRecord } from '@shared/wire/transcript';

// Strings at least this long are looked up in the line; shorter ones are kept (a place costs a byte or two plus its
// dictionary entry, so a short string gains nothing). Timestamps, uuids and every payload string are longer.
export const MIN_PLACED_STRING = 8;
// Kept strings up to this long go into the short-string dictionary (an event's `kind`, an origin, a reason), up to
// SHORT_STRINGS of them; past that cap they are kept inline, so the dictionary stays bounded whatever the transcript.
const SHORT_STRING = 40;
const SHORT_STRINGS = 4096;

// Node tags. A leaf the form keeps is NULL to SHORT; the rest describe structure or a place in the line.
const NULL = 0;
const FALSE = 1;
const TRUE = 2;
const INT = 3; // an integer under 2^52 in magnitude, zigzag varint
const FLOAT = 4; // any other finite number, float64 little-endian
const STR = 5; // a well-formed string: byte length, UTF-8
const STR16 = 6; // a string with a lone surrogate: code units, UTF-16LE (UTF-8 cannot carry it)
const SHORT = 7; // a short-string dictionary entry
const ARR = 8; // count, then each item
const OBJ = 9; // a shape (its keys, in order), then each value
const PLACE = 10; // a place in the line: the value there
const DERIVED = 11; // a place holding a string `s`, a delivery count and an ordinal: derivedId(s, g, n)

type Key = string | number;
type Place = readonly Key[];

/**
 * The id forms the follower gives a row's events (backfill's `${uuid}#${n}`, the chain follower's `occurrenceId`):
 * `s`, then `@g` when the delivery count is past the first, then `#n` when the ordinal is past the first. A pure function
 * of a string in the line and two numbers the form holds.
 */
export function derivedId(base: string, g: number, n: number): string {
  return `${base}${g > 1 ? `@${g}` : ''}${n > 0 ? `#${n}` : ''}`;
}

// The splits of `id` that derivedId could have made, longest base first; each is checked by calling derivedId again.
function derivations(id: string): Array<{ base: string; g: number; n: number }> {
  const out: Array<{ base: string; g: number; n: number }> = [{ base: id, g: 0, n: 0 }];
  let rest = id;
  let n = 0;
  const hash = /#([1-9]\d*)$/.exec(rest);
  if (hash !== null) {
    n = Number(hash[1]);
    rest = rest.slice(0, hash.index);
    out.push({ base: rest, g: 0, n });
  }
  const at = /@([1-9]\d*)$/.exec(rest);
  if (at !== null) out.push({ base: rest.slice(0, at.index), g: Number(at[1]), n });
  return out.filter((d) => d.base.length > 0 && Number.isSafeInteger(d.g) && Number.isSafeInteger(d.n) && derivedId(d.base, d.g, d.n) === id);
}

/** Freezes a value and everything reachable from it through own properties, so a later write throws where it happens (B-18). */
export function deepFreeze<T>(value: T): T {
  const stack: unknown[] = [value];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const item = stack.pop();
    if ((typeof item !== 'object' && typeof item !== 'function') || item === null || seen.has(item)) continue;
    seen.add(item);
    Object.freeze(item);
    for (const key of Reflect.ownKeys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (descriptor !== undefined && 'value' in descriptor) stack.push(descriptor.value);
    }
  }
  return value;
}

/** A growable byte buffer: the index's form arena, or one form's scratch. */
export class ByteWriter {
  buf: Buffer;
  length = 0;

  constructor(capacity = 256) {
    this.buf = Buffer.allocUnsafe(capacity);
  }

  get capacity(): number {
    return this.buf.length;
  }

  ensure(more: number): void {
    const need = this.length + more;
    if (need <= this.buf.length) return;
    let next = Math.max(64, this.buf.length * 2);
    while (next < need) next *= 2;
    const grown = Buffer.allocUnsafe(next);
    this.buf.copy(grown, 0, 0, this.length);
    this.buf = grown;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buf[this.length++] = value;
  }

  // An unsigned integer up to 2^53, seven bits a byte.
  varint(value: number): void {
    this.ensure(8);
    let rest = value;
    while (rest >= 0x80) {
      this.buf[this.length++] = (rest % 0x80) | 0x80;
      rest = Math.floor(rest / 0x80);
    }
    this.buf[this.length++] = rest;
  }

  f64(value: number): void {
    this.ensure(8);
    this.buf.writeDoubleLE(value, this.length);
    this.length += 8;
  }

  // Gives back the capacity past what was written
  trim(): void {
    if (this.buf.length === this.length) return;
    const exact = Buffer.alloc(this.length);
    this.buf.copy(exact, 0, 0, this.length);
    this.buf = exact;
  }

  text(value: string, encoding: 'utf8' | 'utf16le' | 'latin1', bytes: number): void {
    this.ensure(bytes);
    this.length += this.buf.write(value, this.length, bytes, encoding);
  }

  // Drops everything written after `length`.
  truncate(length: number): void {
    this.length = length;
  }
}

class ByteReader {
  constructor(
    readonly buf: Buffer,
    public at: number,
  ) {}

  u8(): number {
    return this.buf[this.at++]!;
  }

  varint(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      const byte = this.buf[this.at++]!;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
      scale *= 0x80;
    }
  }

  f64(): number {
    const value = this.buf.readDoubleLE(this.at);
    this.at += 8;
    return value;
  }

  text(encoding: 'utf8' | 'utf16le', bytes: number): string {
    const value = this.buf.toString(encoding, this.at, this.at + bytes);
    this.at += bytes;
    return value;
  }
}

// A node of a line's parse: how it was reached from the root, so its place is built only when a form names it.
interface Reached {
  parent: Reached | null;
  key: Key;
  id?: number; // its place's number in the codec's dictionary, once a form has named it
}

// What one record holds, by identity for objects and arrays and by value for strings long enough to be placed.
interface LineIndex {
  record: object;
  objects: Map<object, Reached | null>; // null: the root
  strings: Map<string, Reached | null>;
  all: string[] | null; // every string in the line, built only when slices are measured
}

// `deepMin`: the least length of a string below the record's own fields that is indexed by value (the matching dial,
// IX-20); the record's own fields (its uuid, its time, its ids) are indexed from MIN_PLACED_STRING
function indexLine(record: object, deepMin = MIN_PLACED_STRING): LineIndex {
  const index: LineIndex = { record, objects: new Map(), strings: new Map(), all: null };
  const stack: Array<{ value: unknown; reached: Reached | null }> = [{ value: record, reached: null }];
  while (stack.length > 0) {
    const { value, reached } = stack.pop()!;
    if (typeof value === 'string') {
      if (value.length >= (reached === null || reached.parent === null ? MIN_PLACED_STRING : deepMin) && !index.strings.has(value)) index.strings.set(value, reached);
      continue;
    }
    if (typeof value !== 'object' || value === null || index.objects.has(value)) continue;
    index.objects.set(value, reached);
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) stack.push({ value: value[i], reached: { parent: reached, key: i } });
    } else {
      const keys = Object.keys(value);
      for (let i = keys.length - 1; i >= 0; i--) stack.push({ value: (value as Record<string, unknown>)[keys[i]!], reached: { parent: reached, key: keys[i]! } });
    }
  }
  return index;
}

function placeOf(reached: Reached | null): Key[] {
  const place: Key[] = [];
  for (let at = reached; at !== null; at = at.parent) place.push(at.key);
  return place.reverse();
}

function valueAt(record: unknown, place: Place): unknown {
  let value = record;
  for (const key of place) {
    if (typeof value !== 'object' || value === null) return undefined;
    if (typeof key === 'number' ? !Array.isArray(value) : Array.isArray(value) || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<Key, unknown>)[key];
  }
  return value;
}

// A surrogate not part of a pair: a `u` pattern reads a pair as one code point, so only a lone one matches
const LONE_SURROGATE = /\p{Surrogate}/u;

const SKIP = Symbol('skip'); // JSON's undefined: a property left out, an array item written as null

// SerializeJSONProperty's value steps: `toJSON`, then the boxed primitives; SKIP for what JSON leaves out.
function prepared(key: string, raw: unknown): unknown {
  let value = raw;
  if ((typeof value === 'object' && value !== null) || typeof value === 'bigint') {
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') value = toJSON.call(value, key);
  }
  if (typeof value === 'object' && value !== null) {
    if (value instanceof Number) value = Number(value);
    else if (value instanceof String) value = String(value);
    else if (value instanceof Boolean) value = value.valueOf();
    else if (Object.prototype.toString.call(value) === '[object BigInt]') throw new TypeError('a BigInt has no JSON form');
  }
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return SKIP;
  if (typeof value === 'bigint') throw new TypeError('a BigInt has no JSON form');
  return value;
}

/** What one encode wrote: all its bytes, the bytes of the values it kept (B-3's `literal`), and kept strings found inside a line's string (U-4). */
export interface EncodeStats {
  bytes: number;
  literal: number;
  sliceBytes: number;
}

export interface FormCodecOptions {
  // U-4: count the kept strings that are a stretch of a string in the line (a slice of a place, Design §3's advisory),
  // which the slice proof would leave to the line. Off in the product: it searches every string of the line.
  measureSlices?: boolean;
  // The matching dial (the transcript index's spec, IX-20; Design §3's advisory): strings below the record's own fields
  // shorter than this are kept in the form rather than looked for in the line. Whole subtrees are still matched by
  // identity and the record's own fields from MIN_PLACED_STRING. Absent, MIN_PLACED_STRING: every string from there.
  deepStringMin?: number;
}

/**
 * Encodes events into forms and decodes forms back, over dictionaries it owns. One codec serves one index: a form is
 * read with the codec that wrote it.
 */
export class FormCodec {
  private readonly shapes: string[][] = [];
  private readonly shapeIds = new Map<string, number>();
  private readonly places: Place[] = [];
  private readonly placeIds = new Map<string, number>();
  private readonly shorts: string[] = [];
  private readonly shortIds = new Map<string, number>();
  private line: LineIndex | null = null; // the last record indexed: a row's events are encoded one after another
  private readonly measureSlices: boolean;
  private readonly deepStringMin: number;
  private literal = 0;
  private sliceBytes = 0;

  constructor(options: FormCodecOptions = {}) {
    this.measureSlices = options.measureSlices ?? false;
    this.deepStringMin = Math.max(MIN_PLACED_STRING, options.deepStringMin ?? MIN_PLACED_STRING);
  }

  /**
   * Appends the form of `event` to `out`, proving values against `record`, the parse of the event's source row (null
   * when it has none, and the whole event is kept). Throws a TypeError for what JSON.stringify would throw on.
   */
  encode(event: unknown, record: TranscriptRecord | object | null, out: ByteWriter): EncodeStats {
    const start = out.length;
    this.literal = 0;
    this.sliceBytes = 0;
    const line = record === null ? null : this.lineOf(record);
    try {
      const value = prepared('', event);
      if (value === SKIP) throw new TypeError('an event must serialise to a value');
      this.put(value, line, out, new Set());
    } catch (error) {
      out.truncate(start);
      throw error;
    }
    return { bytes: out.length - start, literal: this.literal, sliceBytes: this.sliceBytes };
  }

  /** The value a form encodes, given a parse of the same line it was encoded against. Throws when the line holds no value at a place the form names. */
  decode(buf: Buffer, start: number, record: TranscriptRecord | object | null): unknown {
    return this.take(new ByteReader(buf, start), record);
  }

  /** The dictionaries' footprint inputs: entry counts and the characters they hold (footprint.ts prices them). */
  dictionaries(): { shapes: number; shapeKeys: string[][]; places: number; placeKeys: Place[]; shorts: string[] } {
    return { shapes: this.shapes.length, shapeKeys: this.shapes, places: this.places.length, placeKeys: this.places, shorts: this.shorts };
  }

  // Forgets the indexed line (its record and the maps over it), so no parse outlives the delivery that encoded it.
  forgetLine(): void {
    this.line = null;
  }

  get holdsLine(): boolean {
    return this.line !== null;
  }

  private lineOf(record: object): LineIndex {
    if (this.line?.record !== record) this.line = indexLine(record, this.deepStringMin);
    return this.line;
  }

  private put(value: unknown, line: LineIndex | null, out: ByteWriter, stack: Set<object>): void {
    const begin = out.length;
    if (value === null) {
      out.u8(NULL);
      this.literal += 1;
      return;
    }
    switch (typeof value) {
      case 'boolean':
        out.u8(value ? TRUE : FALSE);
        this.literal += 1;
        return;
      case 'number':
        this.putNumber(value, out);
        this.literal += out.length - begin;
        return;
      case 'string':
        this.putString(value, line, out);
        return;
      default:
        break;
    }
    const object = value as object;
    const reached = line?.objects.get(object);
    if (reached !== undefined && line !== null) {
      // The same object as the line's at that place (B-2): nothing of it is kept
      out.u8(PLACE);
      out.varint(this.placeIdOf(reached));
      return;
    }
    if (stack.has(object)) throw new TypeError('a cyclic value has no JSON form');
    stack.add(object);
    if (Array.isArray(object)) {
      out.u8(ARR);
      out.varint(object.length);
      for (let i = 0; i < object.length; i++) {
        const item = prepared(String(i), object[i]);
        if (item === SKIP) {
          out.u8(NULL);
          this.literal += 1;
        } else this.put(item, line, out, stack);
      }
    } else {
      const keys: string[] = [];
      const values: unknown[] = [];
      for (const key of Object.keys(object)) {
        const item = prepared(key, (object as Record<string, unknown>)[key]);
        if (item === SKIP) continue;
        keys.push(key);
        values.push(item);
      }
      out.u8(OBJ);
      out.varint(this.shapeId(keys));
      for (const item of values) this.put(item, line, out, stack);
    }
    stack.delete(object);
  }

  private putNumber(value: number, out: ByteWriter): void {
    if (!Number.isFinite(value)) {
      out.u8(NULL); // JSON writes NaN and the infinities as null
      return;
    }
    const number = Object.is(value, -0) ? 0 : value; // JSON writes -0 as 0
    if (Number.isInteger(number) && Math.abs(number) < 2 ** 52) {
      // its zigzag (twice it, or twice it less one) stays a safe integer
      out.u8(INT);
      out.varint(number >= 0 ? number * 2 : -number * 2 - 1);
    } else {
      out.u8(FLOAT);
      out.f64(number);
    }
  }

  private putString(value: string, line: LineIndex | null, out: ByteWriter): void {
    if (line !== null && value.length >= MIN_PLACED_STRING) {
      const reached = line.strings.get(value);
      if (reached !== undefined) {
        // An equal string at that place in the line (B-2)
        out.u8(PLACE);
        out.varint(this.placeIdOf(reached));
        return;
      }
      for (const { base, g, n } of derivations(value)) {
        if (base === value || base.length < MIN_PLACED_STRING) continue;
        const from = line.strings.get(base);
        if (from === undefined) continue;
        // A named pure function of a string at that place and of two numbers kept here, compared as it is recorded
        out.u8(DERIVED);
        out.varint(this.placeIdOf(from));
        out.varint(g);
        out.varint(n);
        return;
      }
    }
    const begin = out.length;
    const short = value.length <= SHORT_STRING ? this.shortId(value) : -1;
    if (short !== -1) {
      out.u8(SHORT);
      out.varint(short);
    } else if (!LONE_SURROGATE.test(value)) {
      const bytes = Buffer.byteLength(value, 'utf8');
      out.u8(STR);
      out.varint(bytes);
      out.text(value, 'utf8', bytes);
    } else {
      out.u8(STR16);
      out.varint(value.length);
      out.text(value, 'utf16le', value.length * 2);
    }
    this.literal += out.length - begin;
    if (this.measureSlices && line !== null && value.length >= MIN_PLACED_STRING * 2 && this.sliceOf(value, line)) this.sliceBytes += out.length - begin;
  }

  private sliceOf(value: string, line: LineIndex): boolean {
    line.all ??= allStrings(line.record);
    return line.all.some((text) => text.length > value.length && text.includes(value));
  }

  private shapeId(keys: string[]): number {
    const key = JSON.stringify(keys); // a join would make [] and [''] one shape
    let id = this.shapeIds.get(key);
    if (id === undefined) {
      id = this.shapes.length;
      this.shapes.push(keys);
      this.shapeIds.set(key, id);
    }
    return id;
  }

  // A place's number, kept on the line's node so the events of one row name it at the cost of one lookup
  private placeIdOf(reached: Reached | null): number {
    if (reached === null) return this.placeId([]);
    return (reached.id ??= this.placeId(placeOf(reached)));
  }

  private placeId(place: Key[]): number {
    const key = JSON.stringify(place);
    let id = this.placeIds.get(key);
    if (id === undefined) {
      id = this.places.length;
      this.places.push(place);
      this.placeIds.set(key, id);
    }
    return id;
  }

  private shortId(value: string): number {
    const id = this.shortIds.get(value);
    if (id !== undefined) return id;
    if (this.shorts.length >= SHORT_STRINGS) return -1;
    this.shorts.push(value);
    this.shortIds.set(value, this.shorts.length - 1);
    return this.shorts.length - 1;
  }

  private take(reader: ByteReader, record: unknown): unknown {
    const tag = reader.u8();
    switch (tag) {
      case NULL:
        return null;
      case FALSE:
        return false;
      case TRUE:
        return true;
      case INT: {
        const zigzag = reader.varint();
        return zigzag % 2 === 0 ? zigzag / 2 : -(zigzag + 1) / 2;
      }
      case FLOAT:
        return reader.f64();
      case STR:
        return reader.text('utf8', reader.varint());
      case STR16:
        return reader.text('utf16le', reader.varint() * 2);
      case SHORT:
        return this.shorts[reader.varint()]!;
      case ARR: {
        const count = reader.varint();
        const items = new Array<unknown>(count);
        for (let i = 0; i < count; i++) items[i] = this.take(reader, record);
        return items;
      }
      case OBJ: {
        const keys = this.shapes[reader.varint()]!;
        const object: Record<string, unknown> = {};
        for (const key of keys) {
          const item = this.take(reader, record);
          // an own key named __proto__ is a key, not the prototype (B-4)
          if (key === '__proto__') Object.defineProperty(object, key, { value: item, enumerable: true, writable: true, configurable: true });
          else object[key] = item;
        }
        return object;
      }
      case PLACE: {
        const place = this.places[reader.varint()]!;
        const value = valueAt(record, place);
        if (value === undefined) throw new FormMismatch(place);
        return value;
      }
      case DERIVED: {
        const place = this.places[reader.varint()]!;
        const g = reader.varint();
        const n = reader.varint();
        const base = valueAt(record, place);
        if (typeof base !== 'string') throw new FormMismatch(place);
        return derivedId(base, g, n);
      }
      default:
        throw new Error(`unknown form tag ${tag}`);
    }
  }
}

/** A form named a place its line does not hold: the line is not the one the form was encoded against. Says how deep, never what the keys are (B-17). */
export class FormMismatch extends Error {
  constructor(place: Place) {
    super(`the line holds no value at a place ${place.length} deep`);
    this.name = 'FormMismatch';
  }
}

function allStrings(record: object): string[] {
  const out: string[] = [];
  const stack: unknown[] = [record];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'object' && value !== null) stack.push(...(Array.isArray(value) ? value : Object.values(value)));
  }
  return out;
}

/** One form, with the codec that reads it: encode and decode for callers that hold no arena (tests, the check at encode time). */
export function encode(codec: FormCodec, event: unknown, record: TranscriptRecord | object | null): { buf: Buffer; stats: EncodeStats } {
  const out = new ByteWriter(64);
  const stats = codec.encode(event, record, out);
  return { buf: out.buf.subarray(0, out.length), stats };
}

export function decode(codec: FormCodec, form: Buffer, record: TranscriptRecord | object | null): unknown {
  return codec.decode(form, 0, record);
}

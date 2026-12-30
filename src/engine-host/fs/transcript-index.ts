// The transcript index's occurrence table (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §2 and §4;
// M1a): one entry per delivered event, in delivery order, each naming its source row (or none, K-4) and holding its form
// (index-form.ts) and its placement fields (B-5), with the lookups today's whole-log scans compute: an id's position, a
// message's first position, and the newest window's cron history and an agent's slice (history-lookups.ts). It holds no event payload: what a page needs of an event beyond its placement fields is
// in its form and its row's bytes. It only grows, as the log does (K-7).
//
// Columns are typed arrays, so an occurrence costs a fixed number of bytes; the few fields most events do not carry are
// kept beside them, by position. Rows are referred to by number, never by object (the index's spec, advisory notes), and
// a row's uuid and timestamp are the strings its parse held. Most ids derive from their row: `derivedId(uuid, g, n)`,
// proven at delivery by comparing it with the id sent (B-2's rule), so they need no entry of their own; the rest (K-18,
// and every event with no row) are kept in a map by id.
//
// A checkpoint holds the whole table as plain data (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-3):
// `writeState` and `readState` below. What is measured or derived is left out and made again: B-6's kept sizes (measured
// again when a placement first needs one, to the same numbers), the revision counter (a restored index has no report
// cached against it), the codec's indexed line (let go at each delivery's end) and the byte sums the report keeps.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, MessageUuid } from '@shared/graph/ids';
import { MESSAGE_TOOLS } from '@shared/owner/message-call';
import type { TranscriptRecord } from '@shared/wire/transcript';
import type { DeliveryOrigin, DeliveryRecorder, ResolverFootprint } from './chain-follower';
import { arrayBytes, bufferBytes, mapBytes, objectBytes, stringBytes } from './index-footprint';
import { CheckpointFormatError, type CheckpointReader, type CheckpointWriter } from './checkpoint-bytes';
import { expectState, inRange, TimeColumn, UuidKeys } from './row-columns';
import { HistoryLookups, type LookupSource } from './history-lookups';
import { ByteWriter, deepFreeze, derivedId, FormCodec } from './index-form';

/** What placement reads of an occurrence (B-5): the fields today's placement functions read of an event, and nothing else. */
export interface PlacementFields {
  kind: SessionEvent['kind'];
  id: EventId;
  seq: number | null;
  at: string;
  agentId: string | null;
  parentToolUseId: string | null;
  taskId: string | null;
  backgroundTaskId: string | null; // a shell launch, not a task lifecycle event
  toolUseId: string | null;
  toolName: string | null;
  messageUuid: MessageUuid | null;
  userMessageUuid: MessageUuid | null;
  targetMessageUuid: MessageUuid | null;
  retractedMessageUuids: readonly MessageUuid[];
  supersedes: readonly MessageUuid[];
}

const NONE: readonly MessageUuid[] = Object.freeze([]);

/** The placement fields of a delivered event, read off it as placement reads them (a field an event lacks is null, or empty). */
export function placementFieldsOf(event: SessionEvent): PlacementFields {
  const background = event.kind === 'tool.result' ? (event.structured as { backgroundTaskId?: unknown } | null)?.backgroundTaskId : null;
  const fields = event as unknown as Record<string, unknown>;
  const text = (key: string): string | null => (typeof fields[key] === 'string' ? (fields[key] as string) : null);
  const list = (key: string): readonly MessageUuid[] => (Array.isArray(fields[key]) && (fields[key] as unknown[]).length > 0 ? (fields[key] as MessageUuid[]) : NONE);
  return {
    kind: event.kind,
    id: event.id,
    seq: typeof event.seq === 'number' ? event.seq : null,
    at: event.at,
    agentId: text('agentId'),
    parentToolUseId: text('parentToolUseId'),
    taskId: text('taskId'),
    backgroundTaskId: typeof background === 'string' ? background : null,
    toolUseId: text('toolUseId'),
    toolName: text('toolName'),
    messageUuid: text('messageUuid') as MessageUuid | null,
    userMessageUuid: text('userMessageUuid') as MessageUuid | null,
    targetMessageUuid: text('targetMessageUuid') as MessageUuid | null,
    retractedMessageUuids: list('retractedMessageUuids'),
    supersedes: list('supersedes'),
  };
}

/** The index's report (B-16): its follow's bytes by the memory model's five terms (Design §8). */
export interface IndexBytes {
  rows: number;
  occurrences: number;
  literal: number;
  dictionaries: number;
  resolver: number;
}
export interface IndexReport {
  rows: number;
  occurrences: number;
  lost: number;
  bytes: IndexBytes;
}

export interface TranscriptIndexOptions {
  // B-18 and the check of Design §9: freeze each event and its record when encoded, decode the form at once against
  // the record in hand and compare its text and its placement fields with the event's; a difference throws. Tests and
  // shadow runs only: it doubles the encoding's work.
  check?: boolean;
  measureSlices?: boolean; // U-4 (FormCodecOptions)
  deepStringMin?: number; // the matching dial (FormCodecOptions, IX-20)
  // The numbering of the row uuids, when it is the follower's whose deliveries this index records (M2b): a source row is
  // then numbered by the follower's own key for it, the index holds no second copy of its uuid, and the keys' bytes are
  // in the follower's report. Absent, the index numbers them itself.
  keys?: UuidKeys;
}

/** A check of the table failed: named by the event's kind and id only (B-17). */
export class IndexCheckError extends Error {
  constructor(what: string, event: SessionEvent) {
    super(`transcript index: ${what} for ${event.kind} ${event.id}`);
    this.name = 'IndexCheckError';
  }
}

// Flags, a byte an occurrence
const ID_MAPPED = 1; // its id is in the id map, not derived from its row
const AT_ROW = 2; // its `at` is its row's timestamp
const EXTRAS = 4; // it has fields kept beside the columns
const MESSAGE_ROW = 8; // its `messageUuid` is its row's own uuid
const USER_ROW = 16; // its `userMessageUuid` is its row's own uuid
const NARROW = 0xff; // a delivery count or an ordinal past this is not derived (its id goes in the map)
const NO_NAME = 0xffff; // the tool name column's null; a name numbered past it is kept beside the columns
const NO_TOOL = 0xffffffff; // the tool use id column's null

// The fields few events carry, by position: names as `names` numbers, uuids as `keys` numbers, the lists copied
interface Extras {
  agentId?: number;
  parentToolUseId?: number;
  taskId?: number;
  backgroundTaskId?: number;
  toolName?: number;
  messageUuid?: number;
  userMessageUuid?: number;
  targetMessageUuid?: number;
  retractedMessageUuids?: readonly number[];
  supersedes?: readonly number[];
  seq?: number;
  at?: string;
}

// Strings interned once, numbered in order
class Pool {
  readonly values: string[] = [];
  private readonly ids = new Map<string, number>();
  private strings = 0; // the strings' bytes, summed as they come

  id(value: string): number {
    let id = this.ids.get(value);
    if (id === undefined) {
      id = this.values.length;
      this.values.push(value);
      this.ids.set(value, id);
      this.strings += stringBytes(value);
    }
    return id;
  }

  // The value's number, or -1 when it was never interned (and is not now)
  find(value: string): number {
    return this.ids.get(value) ?? -1;
  }

  bytes(): number {
    return arrayBytes(this.values.length) + mapBytes(this.ids.size) + this.strings;
  }

  writeState(w: CheckpointWriter): void {
    w.varint(this.values.length);
    for (const value of this.values) w.str(value);
  }

  // The values in their numbers' order; the map by value is made again
  static readState(r: CheckpointReader): Pool {
    const pool = new Pool();
    const count = r.varint();
    for (let i = 0; i < count; i++) {
      const value = r.str();
      if (pool.ids.has(value)) throw new CheckpointFormatError('a pooled string numbered twice');
      pool.id(value);
    }
    return pool;
  }
}

const INDEX_STATE = 0x49; // I: the first byte of an index's state
// The extras' fields, a bit each in the order an occurrence's extras are made (`add`)
const EXTRA_AT = 1 << 0;
const EXTRA_SEQ = 1 << 1;
const EXTRA_AGENT = 1 << 2;
const EXTRA_PARENT_TOOL = 1 << 3;
const EXTRA_TASK = 1 << 4;
const EXTRA_MESSAGE = 1 << 5;
const EXTRA_USER_MESSAGE = 1 << 6;
const EXTRA_TARGET = 1 << 7;
const EXTRA_RETRACTED = 1 << 8;
const EXTRA_SUPERSEDES = 1 << 9;
const EXTRA_TOOL_NAME = 1 << 10;
const EXTRA_BACKGROUND_TASK = 1 << 11;

// Nineteen bytes an occurrence
type Columns = {
  kind: Uint16Array;
  flags: Uint8Array;
  g: Uint8Array;
  n: Uint8Array;
  source: Int32Array;
  form: Uint32Array;
  toolUseId: Uint32Array; // where its tool use id is in the id arena
  toolName: Uint16Array;
};

// The columns at `capacity`, holding the first `count` occurrences of `from`
function columns(capacity: number, from?: Columns, count = 0): Columns {
  const grown: Columns = {
    kind: new Uint16Array(capacity),
    flags: new Uint8Array(capacity),
    g: new Uint8Array(capacity),
    n: new Uint8Array(capacity),
    source: new Int32Array(capacity),
    form: new Uint32Array(capacity),
    toolUseId: new Uint32Array(capacity),
    toolName: new Uint16Array(capacity),
  };
  if (from) for (const key of Object.keys(grown) as Array<keyof Columns>) grown[key].set(from[key].subarray(0, count) as never);
  return grown;
}

// The column at `capacity` (at least `need`), its new slots -1
function resized(column: Int32Array<ArrayBuffer>, capacity: number, length: number): Int32Array<ArrayBuffer> {
  const out = new Int32Array(capacity).fill(-1);
  out.set(column.subarray(0, length));
  return out;
}
const growInt32 = (column: Int32Array<ArrayBuffer>, need: number): Int32Array<ArrayBuffer> => (need <= column.length ? column : resized(column, Math.max(need, column.length * 2), column.length));

export class TranscriptIndex implements DeliveryRecorder {
  private codec: FormCodec;
  private readonly check: boolean;
  private arena = new ByteWriter(4096);
  private cols = columns(256);
  private count = 0;
  private literal = 0;
  private sliceBytes = 0;
  private kinds = new Pool();
  private names = new Pool(); // variety: tool names, agent ids, task ids
  private keys = new Pool(); // message uuids that are not their row's own (few)
  // The tool use ids, one after another: a varint of twice the length (plus one for two-byte text), then the text. Not
  // pooled: a pool's map entry costs more than the second copy of an id it saves
  private idArena = new ByteWriter(1024);
  private readonly extras = new Map<number, Extras>();
  private readonly idMap = new Map<string, number>(); // id → its last position, for ids not derived from their row
  private readonly mappedIds = new Map<number, string>(); // position → id, for the same occurrences
  // The source rows, by their uuids' key numbers (row-columns.ts, M2b: the follower's when it shares them), and the
  // timestamp each row's record had at its first delivered event. A key is a source once `numbered` says so: a shared
  // numbering also holds rows that delivered nothing, and parents never read
  private sources: UuidKeys;
  private sharedKeys: boolean;
  private numbered = new Uint8Array(0);
  private sourceSpan = 0; // the highest source's number, plus one
  private sourceAt = new TimeColumn();
  private lastSource = -1; // the source numbered last, and its record's timestamp: what most occurrences' `at` is compared with
  private lastAt: string | null = null;
  private lastUuid: string | null = null; // the uuid numbered last, and its number
  private lastUuidSource = -1;
  private sourceFirst = new Int32Array(256).fill(-1); // the first position of the row's first delivery (g = 1)
  private sourceMessage = new Int32Array(256).fill(-1); // the first position whose message is the row's own uuid
  private readonly laterGroups = new Map<number, number[]>(); // the first position of each later delivery, at g - 2
  private readonly messageFirst = new Map<string, number>(); // the first position of a message that is not its row's own
  private keyStrings = 0; // the bytes of the id map's and messageFirst's keys, summed as they come
  // B-6: each occurrence's sizes (eventBytes, eventUtf8Bytes of its materialised event), measured when a placement first
  // needs one and kept; few are (the pages read), so by position in a map
  private readonly sizes = new Map<number, { json: number; utf8: number }>();
  // B-9: the occurrences a reload lost (their rows gone or changed in the fresh read), each a bit by position
  private lostBits = new Uint8Array(0);
  private lostCount = 0;
  // The newest window's cron history and an agent's slice, noted at delivery (history-lookups.ts)
  private lookups = new HistoryLookups(this.lookupSource());

  private changes = 0;

  constructor(options: TranscriptIndexOptions = {}) {
    this.sources = options.keys ?? new UuidKeys();
    this.sharedKeys = options.keys !== undefined;
    this.check = options.check ?? false;
    this.codec = new FormCodec(this.codecOptions(options));
  }

  get occurrences(): number {
    return this.count;
  }

  // Moved by every change to what `report` counts (an add, kept sizes, a reload's losses, a compaction), so a report
  // taken at one revision is the report while it stands (a dormant follow's, cached for the budget's passes)
  get revision(): number {
    return this.changes;
  }

  // Whether the check is on (TranscriptIndexOptions.check): a failure then throws to the test, never let go
  get checking(): boolean {
    return this.check;
  }

  /** Records one delivered event at the next position (DeliveryRecorder): its form, its placement fields, its lookups. */
  add(event: SessionEvent, origin: DeliveryOrigin | null): void {
    this.changes += 1;
    const record = origin?.record ?? null;
    if (this.check) {
      deepFreeze(event);
      if (record !== null) deepFreeze(record);
    }
    const p = this.count;
    if (p === this.cols.kind.length) this.cols = columns(Math.max(256, p * 2), this.cols, p);
    const cols = this.cols;
    if (this.arena.length > 0xffffffff) throw new Error('transcript index: the form arena passed 4 GiB');
    cols.form[p] = this.arena.length;
    // An event whose record did not reach delivery is kept whole, as one with no row is (B-3)
    const stats = this.codec.encode(event, record, this.arena);
    this.literal += stats.literal;
    this.sliceBytes += stats.sliceBytes;
    const source = record !== null && origin !== null ? this.sourceNumberOf(origin.uuid, record) : -1;
    cols.source[p] = source;
    cols.kind[p] = this.kinds.id(event.kind);
    const fields = placementFieldsOf(event);
    let flags = 0;

    // The id: derived from the row, or kept in the map
    const g = origin?.g ?? 0;
    const own = source >= 0 ? origin!.uuid : null; // the source's uuid (the row's own, numbered `source`)
    const n = own !== null && g >= 1 && g <= NARROW ? ordinalOf(event.id, own, g) : -1;
    if (n >= 0 && n <= NARROW) {
      cols.g[p] = g;
      cols.n[p] = n;
      if (this.idMap.size > 0 && this.idMap.delete(event.id)) this.keyStrings -= stringBytes(event.id); // the later occurrence of an id is its position, as in the log
      this.noteGroup(source, g, p);
    } else {
      flags |= ID_MAPPED;
      cols.g[p] = 0;
      cols.n[p] = 0;
      if (!this.idMap.has(event.id)) this.keyStrings += stringBytes(event.id);
      this.idMap.set(event.id, p);
      this.mappedIds.set(p, event.id);
    }

    const extras: Extras = {};
    if (source >= 0 && (source === this.lastSource ? fields.at === this.lastAt : this.sourceAt.is(source, fields.at))) flags |= AT_ROW;
    else extras.at = fields.at;
    if (fields.seq !== null) extras.seq = fields.seq;
    for (const key of ['agentId', 'parentToolUseId', 'taskId', 'backgroundTaskId'] as const) {
      const value = fields[key];
      if (value !== null) extras[key] = this.names.id(value);
    }
    if (fields.messageUuid !== null && fields.messageUuid === own) flags |= MESSAGE_ROW;
    else if (fields.messageUuid !== null) extras.messageUuid = this.keys.id(fields.messageUuid);
    if (fields.userMessageUuid !== null && fields.userMessageUuid === own) flags |= USER_ROW;
    else if (fields.userMessageUuid !== null) extras.userMessageUuid = this.keys.id(fields.userMessageUuid);
    if (fields.targetMessageUuid !== null) extras.targetMessageUuid = this.keys.id(fields.targetMessageUuid);
    if (fields.retractedMessageUuids.length > 0) extras.retractedMessageUuids = Object.freeze(fields.retractedMessageUuids.map((uuid) => this.keys.id(uuid)));
    if (fields.supersedes.length > 0) extras.supersedes = Object.freeze(fields.supersedes.map((uuid) => this.keys.id(uuid)));
    cols.toolName[p] = NO_NAME;
    if (fields.toolName !== null) {
      const name = this.names.id(fields.toolName);
      if (name < NO_NAME) cols.toolName[p] = name;
      else extras.toolName = name;
    }
    if (Object.keys(extras).length > 0) {
      flags |= EXTRAS;
      this.extras.set(p, extras);
    }
    cols.flags[p] = flags;
    cols.toolUseId[p] = fields.toolUseId === null ? NO_TOOL : this.putToolUseId(fields.toolUseId);

    // A message's first position (the seam, `seek`): messageOf's two fields
    const message = fields.kind === 'turn.started' ? fields.userMessageUuid : fields.messageUuid;
    if (message !== null) {
      if (source >= 0 && message === own) {
        if (this.sourceMessage[source] === -1) this.sourceMessage[source] = p;
      } else if (!this.messageFirst.has(message)) {
        this.messageFirst.set(message, p);
        this.keyStrings += stringBytes(message);
      }
    }
    this.lookups.add(p, fields, source, own);
    this.count = p + 1;

    if (this.check) this.verify(p, event, record);
  }

  /**
   * The table as plain data (SB-3): the codec's dictionaries, the columns to the occurrence count and the arenas to their
   * used length (never a capacity: SB-3a), the pools, the extras, the id maps, the source bookkeeping with its last-seen
   * caches, and the lookups' notes. The numbering is written here only when it is the index's own; a shared one is the
   * follower's to write, before this (M2b). Throws on an index that holds a lost occurrence: SB-2 takes no checkpoint of
   * one, so its lost bits are never state.
   */
  writeState(w: CheckpointWriter): void {
    if (this.lostCount > 0) throw new Error('transcript index: no state is written of an index that holds a lost occurrence (SB-2)');
    const count = this.count;
    const cols = this.cols;
    w.u8(INDEX_STATE);
    w.bool(!this.sharedKeys);
    if (!this.sharedKeys) this.sources.writeState(w);
    this.codec.writeState(w);
    w.varint(count);
    w.u16s(cols.kind, count);
    w.bytes(cols.flags, count);
    w.bytes(cols.g, count);
    w.bytes(cols.n, count);
    w.i32s(cols.source, count);
    w.u32s(cols.form, count);
    w.u32s(cols.toolUseId, count);
    w.u16s(cols.toolName, count);
    this.arena.writeState(w);
    this.idArena.writeState(w);
    w.varint(this.literal);
    w.varint(this.sliceBytes);
    this.kinds.writeState(w);
    this.names.writeState(w);
    this.keys.writeState(w);
    w.varint(this.extras.size);
    for (const [p, extras] of this.extras) {
      w.varint(p);
      writeExtras(w, extras);
    }
    // the mapped ids by position, then the id map as its positions (the id at each is the mapped id there)
    w.varint(this.mappedIds.size);
    for (const [p, id] of this.mappedIds) {
      w.varint(p);
      w.str(id);
    }
    w.varint(this.idMap.size);
    for (const [id, p] of this.idMap) {
      if (this.mappedIds.get(p) !== id) throw new Error('transcript index: an id map entry its position does not hold');
      w.varint(p);
    }
    const span = this.sourceSpan;
    w.varint(span);
    w.bytes(this.numbered, span);
    this.sourceAt.writeState(w, span);
    w.i32s(this.sourceFirst, span);
    w.i32s(this.sourceMessage, span);
    w.svarint(this.lastSource);
    w.strOrNull(this.lastAt);
    w.strOrNull(this.lastUuid);
    w.svarint(this.lastUuidSource);
    w.varint(this.laterGroups.size);
    for (const [source, later] of this.laterGroups) {
      w.varint(source);
      w.varint(later.length);
      for (let i = 0; i < later.length; i++) w.svarint(later[i] ?? -1); // a hole (a count skipped) as -1
    }
    w.varint(this.messageFirst.size);
    for (const [message, p] of this.messageFirst) {
      w.str(message);
      w.varint(p);
    }
    this.lookups.writeState(w, span);
  }

  /**
   * An index as `writeState` wrote it, answering what the original answered and taking the next occurrence as the original
   * would. `options` are this index's, never the state's: the check, the codec's dials, and `keys`, the shared numbering
   * already restored (M2b), which must be given exactly when the state was written over one.
   */
  static readState(r: CheckpointReader, options: TranscriptIndexOptions = {}): TranscriptIndex {
    expectState(r, INDEX_STATE, 'a transcript index');
    const own = r.bool();
    if (own === (options.keys !== undefined)) throw new CheckpointFormatError(own ? 'an index with its own numbering, given another' : 'an index over a shared numbering, given none');
    const index = new TranscriptIndex(options);
    if (own) index.sources = UuidKeys.readState(r);
    index.codec = FormCodec.readState(r, index.codecOptions(options));
    index.restore(r);
    return index;
  }

  // The rest of `readState`, from the occurrence count on, each number checked against the array it names
  private restore(r: CheckpointReader): void {
    const count = r.varint();
    const kind = r.u16s();
    const flags = new Uint8Array(r.bytes());
    const g = new Uint8Array(r.bytes());
    const n = new Uint8Array(r.bytes());
    const source = r.i32s();
    const form = r.u32s();
    const toolUseId = r.u32s();
    const toolName = r.u16s();
    for (const column of [kind, flags, g, n, source, form, toolUseId, toolName]) if (column.length !== count) throw new CheckpointFormatError('an occurrence column of another length');
    this.arena = ByteWriter.readState(r);
    this.idArena = ByteWriter.readState(r);
    this.literal = r.varint();
    this.sliceBytes = r.varint();
    this.kinds = Pool.readState(r);
    this.names = Pool.readState(r);
    this.keys = Pool.readState(r);
    const names = this.names.values.length;
    const keys = this.keys.values.length;
    const extras = r.varint();
    for (let i = 0; i < extras; i++) {
      const p = inRange(r.varint(), 0, count, 'an occurrence');
      this.extras.set(p, readExtras(r, names, keys));
    }
    const mapped = r.varint();
    for (let i = 0; i < mapped; i++) {
      const p = inRange(r.varint(), 0, count, 'an occurrence');
      const id = r.str();
      this.mappedIds.set(p, id);
    }
    const idMap = r.varint();
    for (let i = 0; i < idMap; i++) {
      const p = inRange(r.varint(), 0, count, 'an occurrence');
      const id = this.mappedIds.get(p);
      if (id === undefined || this.idMap.has(id)) throw new CheckpointFormatError('an id map entry its position does not hold');
      this.idMap.set(id, p);
      this.keyStrings += stringBytes(id);
    }
    const span = r.varint();
    if (span > this.sources.size) throw new CheckpointFormatError('sources past the numbering');
    const numbered = new Uint8Array(r.bytes());
    const sourceAt = TimeColumn.readState(r);
    const sourceFirst = r.i32s();
    const sourceMessage = r.i32s();
    if (numbered.length !== span || sourceAt.length > span || sourceFirst.length !== span || sourceMessage.length !== span) throw new CheckpointFormatError('a source column of another length');
    for (let s = 0; s < span; s++) {
      inRange(numbered[s]!, 0, 2, 'a source mark');
      inRange(sourceFirst[s]!, -1, count, 'a first position');
      inRange(sourceMessage[s]!, -1, count, 'a first position');
    }
    if (span > 0 && numbered[span - 1] !== 1) throw new CheckpointFormatError('a source span past its last source');
    this.lastSource = inRange(r.svarint(), -1, span, 'a source');
    this.lastAt = r.strOrNull();
    this.lastUuid = r.strOrNull();
    this.lastUuidSource = r.svarint();
    if (this.lastUuid === null ? this.lastUuidSource !== -1 : this.sources.find(this.lastUuid) !== this.lastUuidSource) throw new CheckpointFormatError('a last uuid that is not its number');
    const groups = r.varint();
    for (let i = 0; i < groups; i++) {
      const s = inRange(r.varint(), 0, span, 'a source');
      const length = r.varint();
      if (length === 0 || this.laterGroups.has(s)) throw new CheckpointFormatError('a source\'s later deliveries listed twice');
      const later = new Array<number>(length);
      for (let k = 0; k < length; k++) {
        const p = inRange(r.svarint(), -1, count, 'a delivery\'s position');
        if (p >= 0) later[k] = p; // -1 is a hole: a count no event was delivered under
      }
      if (later[length - 1] === undefined) throw new CheckpointFormatError('a later delivery list ending in a hole');
      this.laterGroups.set(s, later);
    }
    const messages = r.varint();
    for (let i = 0; i < messages; i++) {
      const message = r.str();
      if (this.messageFirst.has(message)) throw new CheckpointFormatError('a message listed twice');
      this.messageFirst.set(message, inRange(r.varint(), 0, count, 'a first position'));
      this.keyStrings += stringBytes(message);
    }
    // each occurrence's numbers name what the table holds, and its flags what its fields are read from
    const arena = this.arena.length;
    const idArena = this.idArena.length;
    for (let p = 0; p < count; p++) {
      inRange(kind[p]!, 0, this.kinds.values.length, 'a kind');
      inRange(form[p]!, p === 0 ? 0 : form[p - 1]! + 1, arena, 'a form'); // each form is at least its tag, after the one before
      const s = source[p]!;
      if (s !== -1 && numbered[inRange(s, 0, span, 'a source')] !== 1) throw new CheckpointFormatError('an occurrence of a row the table never numbered');
      if (toolUseId[p] !== NO_TOOL) inRange(toolUseId[p]!, 0, idArena, 'a tool use id');
      if (toolName[p] !== NO_NAME) inRange(toolName[p]!, 0, names, 'a tool name');
      const f = flags[p]!;
      if (f >= 32 || ((f & EXTRAS) !== 0) !== this.extras.has(p) || ((f & ID_MAPPED) !== 0) !== this.mappedIds.has(p)) throw new CheckpointFormatError('an occurrence\'s flags and its fields disagree');
      if (s === -1 && (f & (AT_ROW | MESSAGE_ROW | USER_ROW) || !(f & ID_MAPPED))) throw new CheckpointFormatError('a row field of an occurrence with no row');
      if (!(f & AT_ROW) && this.extras.get(p)?.at === undefined) throw new CheckpointFormatError('an occurrence with no time');
    }
    this.cols = { kind, flags, g, n, source, form, toolUseId, toolName };
    this.count = count;
    this.numbered = numbered;
    this.sourceSpan = span;
    this.sourceAt = sourceAt;
    this.sourceFirst = resized(sourceFirst, Math.max(256, span), span);
    this.sourceMessage = resized(sourceMessage, Math.max(256, span), span);
    this.lookups = HistoryLookups.readState(r, this.lookupSource(), { count, rows: span, keys, names });
  }

  // What the lookups read of this table: closures, so never state; made again for a restored index
  private lookupSource(): LookupSource {
    return {
      row: (uuid) => this.sourceNumber(uuid),
      key: (uuid) => this.keys.find(uuid),
      name: (value) => this.names.find(value),
      toolUseIdAt: (p) => (this.cols.toolUseId[p] === NO_TOOL ? null : this.toolUseIdAt(this.cols.toolUseId[p]!)),
    };
  }

  private codecOptions(options: TranscriptIndexOptions): { measureSlices: boolean; deepStringMin?: number } {
    return { measureSlices: options.measureSlices ?? false, ...(options.deepStringMin !== undefined && { deepStringMin: options.deepStringMin }) };
  }

  /** The placement fields of the occurrence at `p` (B-5), read from the table alone. */
  fields(p: number): PlacementFields {
    this.within(p);
    const cols = this.cols;
    const flags = cols.flags[p]!;
    const source = cols.source[p]!;
    const extras = flags & EXTRAS ? this.extras.get(p)! : null;
    const name = (id: number | undefined): string | null => (id === undefined ? null : this.names.values[id]!);
    const key = (id: number | undefined): MessageUuid | null => (id === undefined ? null : (this.keys.values[id]! as MessageUuid));
    const list = (ids: readonly number[] | undefined): readonly MessageUuid[] => (ids === undefined ? NONE : ids.map((id) => this.keys.values[id]! as MessageUuid));
    const own = source >= 0 && flags & (MESSAGE_ROW | USER_ROW) ? this.sources.uuidOf(source) : null;
    return {
      kind: this.kinds.values[cols.kind[p]!] as SessionEvent['kind'],
      id: this.idAt(p),
      seq: extras?.seq ?? null,
      at: flags & AT_ROW ? this.sourceAt.get(source)! : extras!.at!,
      agentId: name(extras?.agentId),
      parentToolUseId: name(extras?.parentToolUseId),
      taskId: name(extras?.taskId),
      backgroundTaskId: name(extras?.backgroundTaskId),
      toolUseId: cols.toolUseId[p] === NO_TOOL ? null : this.toolUseIdAt(cols.toolUseId[p]!),
      toolName: cols.toolName[p] !== NO_NAME ? this.names.values[cols.toolName[p]!]! : name(extras?.toolName),
      messageUuid: flags & MESSAGE_ROW ? own : key(extras?.messageUuid),
      userMessageUuid: flags & USER_ROW ? own : key(extras?.userMessageUuid),
      targetMessageUuid: key(extras?.targetMessageUuid),
      retractedMessageUuids: list(extras?.retractedMessageUuids),
      supersedes: list(extras?.supersedes),
    };
  }

  /**
   * The newest window's cron history over the first `count` occurrences (history-window.ts `cronHistoryAt`, as it answers
   * over the same events), from the lookups noted at delivery: it visits the cron calls before `start`, their results and
   * their turns' starts, never the occurrences between them.
   */
  cronHistoryAt(count: number, start: number, sizeOf: (index: number) => number, bytes?: number): number[] {
    return this.lookups.cronHistoryAt(Math.min(count, this.count), start, sizeOf, bytes);
  }

  /**
   * Whether the main conversation called a message tool, or a subagent's message to the person stands, before `end`
   * (follow.ts `messageBefore`): a scan of the kind and tool-name columns back from there, which reads no event and stops
   * at the newest one.
   */
  messageBefore(end: number): boolean {
    const { kind, toolName, flags } = this.cols;
    const uses = [this.kinds.find('tool.use'), this.kinds.find('subagent.message')].filter((id) => id >= 0);
    const tools = MESSAGE_TOOLS.map((name) => this.names.find(name)).filter((id) => id >= 0);
    if (uses.length === 0 || tools.length === 0) return false;
    for (let p = Math.min(end, this.count) - 1; p >= 0; p--) {
      if (!uses.includes(kind[p]!)) continue;
      const extras = flags[p]! & EXTRAS ? this.extras.get(p) : undefined;
      const name = toolName[p] === NO_NAME ? extras?.toolName : toolName[p];
      if (name !== undefined && tools.includes(name) && extras?.agentId === undefined && extras?.parentToolUseId === undefined) return true;
    }
    return false;
  }

  /** An agent's slice over the first `count` occurrences (history-answer.ts `agentSliceAt`), from the lookups: it visits the agent's events and the top-level exits alone. */
  agentSliceAt(count: number, agentId: string, hard: number | null, sizeOf: (index: number) => number): number[] {
    return this.lookups.agentSliceAt(Math.min(count, this.count), agentId, hard, sizeOf);
  }

  /** The id of the occurrence at `p`. */
  idAt(p: number): EventId {
    this.within(p);
    if (this.cols.flags[p]! & ID_MAPPED) return this.mappedIds.get(p)! as EventId;
    return derivedId(this.sources.uuidOf(this.cols.source[p]!), this.cols.g[p]!, this.cols.n[p]!) as EventId;
  }

  /** The position of `id`, its last occurrence's as the log's position map answers, or undefined when the index holds none (UNKNOWN_CURSOR). */
  position(id: string): number | undefined {
    const mapped = this.idMap.get(id);
    if (mapped !== undefined) return mapped;
    let found: number | undefined;
    for (const { base, g, n } of idDerivations(id)) {
      const source = this.sourceNumber(base);
      if (source < 0) continue;
      const start = g === 1 ? this.sourceFirst[source]! : this.laterGroups.get(source)?.[g - 2];
      if (start === undefined || start < 0) continue;
      const cols = this.cols;
      for (let q = start; q < this.count && cols.source[q] === source; q++) {
        if (!(cols.flags[q]! & ID_MAPPED) && cols.g[q] === g && cols.n[q] === n) found = Math.max(found ?? -1, q);
      }
    }
    return found;
  }

  /** The first position whose message (messageOf: a turn's prompt, or an event's `messageUuid`) is `uuid`, or -1. */
  firstMessage(uuid: string): number {
    const source = this.sourceNumber(uuid);
    const own = source < 0 ? -1 : this.sourceMessage[source]!;
    const other = this.messageFirst.get(uuid) ?? -1;
    return own === -1 ? other : other === -1 ? own : Math.min(own, other);
  }

  /** The uuid of the occurrence's source row, or null when it has none (its form keeps it whole). */
  sourceOf(p: number): MessageUuid | null {
    this.within(p);
    const source = this.cols.source[p]!;
    return source < 0 ? null : this.sources.uuidOf(source);
  }

  /** The event at `p`, materialised from its form and `record`, the parse of its source row's bytes (null for one with none): B-1's two inputs. */
  decode(p: number, record: TranscriptRecord | null): SessionEvent {
    this.within(p);
    return this.codec.decode(this.arena.buf, this.cols.form[p]!, record) as SessionEvent;
  }

  /** The bytes of the occurrence's form (the kept values and the structure around its places): what bounds an event with no row. */
  formBytes(p: number): number {
    this.within(p);
    const end = p + 1 < this.count ? this.cols.form[p + 1]! : this.arena.length;
    return end - this.cols.form[p]!;
  }

  /** The occurrence's kept sizes (B-6), or undefined when none was measured. */
  sizesAt(p: number): { json: number; utf8: number } | undefined {
    return this.sizes.get(p);
  }

  /**
   * Keeps the sizes of the occurrence's materialised event (B-6): measured once and kept, lost or not; a lost one takes
   * no first size, since what was read of it was another reading's (it counts 0 where none was kept before its loss).
   */
  keepSizes(p: number, json: number, utf8: number): void {
    this.within(p);
    if (this.sizes.has(p) || this.lostAt(p)) return;
    this.sizes.set(p, { json, utf8 });
    this.changes += 1;
  }

  /**
   * The run of occurrences around `p`, below `count`, that name the same source row as `p` (a record's events, delivered
   * together): [start, end). `p` alone for one with no row.
   */
  rowRun(p: number, count: number): [number, number] {
    this.within(p);
    const source = this.cols.source[p]!;
    if (source < 0) return [p, p + 1];
    const end = Math.min(count, this.count);
    let start = p;
    while (start > 0 && this.cols.source[start - 1] === source) start -= 1;
    let after = p + 1;
    while (after < end && this.cols.source[after] === source) after += 1;
    return [start, after];
  }

  /** Whether a reload lost the occurrence (B-9): its row is gone, or its bytes differ, in a read after its delivery. */
  lostAt(p: number): boolean {
    return ((this.lostBits[p >> 3] ?? 0) & (1 << (p & 7))) !== 0;
  }

  get lost(): number {
    return this.lostCount;
  }

  /**
   * A reload swapped the follower's rows (B-9): each occurrence delivered so far is pointed, by its source row's uuid, at
   * that row in the fresh read. `same(uuid)` says whether the fresh read holds the row with the bytes it had (its length
   * and fingerprint); an occurrence whose row it does not is lost: it keeps its position, id, placement fields and kept
   * sizes, and its content exists nowhere. Called before the reload delivers anything, so the occurrences it adds are not
   * judged against the rows they were encoded from.
   */
  reloaded(same: (uuid: MessageUuid) => boolean): void {
    this.changes += 1;
    const sources = this.sourceSpan;
    if (sources === 0) return;
    const gone = new Uint8Array(sources);
    let any = false;
    for (let s = 0; s < sources; s++) {
      if (this.numbered[s] === 0 || same(this.sources.uuidOf(s))) continue;
      gone[s] = 1;
      any = true;
    }
    if (!any) return;
    if (this.lostBits.length * 8 < this.count) {
      const grown = new Uint8Array((this.count + 7) >> 3);
      grown.set(this.lostBits);
      this.lostBits = grown;
    }
    const source = this.cols.source;
    for (let p = 0; p < this.count; p++) {
      const s = source[p]!;
      if (s < 0 || gone[s] === 0 || this.lostAt(p)) continue;
      this.lostBits[p >> 3] = this.lostBits[p >> 3]! | (1 << (p & 7));
      this.lostCount += 1;
    }
  }

  /** The parse the codec last indexed is let go (DeliveryRecorder): called at the end of each delivery, so no record outlives it. */
  endBatch(): void {
    this.codec.forgetLine();
  }

  /**
   * Gives back the slack that growing by doubling leaves (columns, arenas, the source columns), so the index holds what
   * it reports and no more. M2 calls it when a follow goes dormant; it is safe at any point, and the index grows again
   * from its exact size on the next event.
   */
  compact(): void {
    this.changes += 1;
    const sources = this.sourceSpan;
    if (!this.sharedKeys) this.sources.compact();
    this.sourceAt.compact(sources);
    if (this.numbered.length > sources) this.numbered = this.numbered.slice(0, sources);
    if (this.cols.kind.length > this.count) this.cols = columns(this.count, this.cols, this.count);
    this.arena.trim();
    this.idArena.trim();
    if (this.sourceFirst.length > sources) {
      this.sourceFirst = resized(this.sourceFirst, sources, sources);
      this.sourceMessage = resized(this.sourceMessage, sources, sources);
    }
    this.lookups.compact(sources);
  }

  /** The report (B-16), with the follower's rows and state (`ChainFollower.footprint`). */
  report(resolver: ResolverFootprint): IndexReport {
    const cols = this.cols;
    let columnBytes = 0;
    for (const column of Object.values(cols)) columnBytes += bufferBytes(column.byteLength);
    let extrasBytes = mapBytes(this.extras.size);
    for (const extras of this.extras.values()) {
      extrasBytes += objectBytes(Object.keys(extras).length) + stringBytes(extras.at);
      if (extras.retractedMessageUuids) extrasBytes += arrayBytes(extras.retractedMessageUuids.length);
      if (extras.supersedes) extrasBytes += arrayBytes(extras.supersedes.length);
    }
    const messages = mapBytes(this.messageFirst.size);
    const arenaBytes = bufferBytes(this.arena.capacity);
    let occurrences = columnBytes + extrasBytes + this.keys.bytes() + bufferBytes(this.idArena.capacity) + messages + (arenaBytes - this.literal);
    occurrences += mapBytes(this.sizes.size) + this.sizes.size * objectBytes(2) + bufferBytes(this.lostBits.byteLength); // B-6's sizes, B-9's lost set
    occurrences += this.lookups.bytes(); // the cron history's and the agents' lookups
    let laterGroups = mapBytes(this.laterGroups.size);
    for (const list of this.laterGroups.values()) laterGroups += arrayBytes(list.length);
    // The source table: its uuids (the follower's report holds them when shared) and timestamps in columns
    // (row-columns.ts), exact, and each row's first positions
    const sources = (this.sharedKeys ? 0 : this.sources.bytes()) + this.sourceAt.bytes() + bufferBytes(this.numbered.byteLength) + bufferBytes(this.sourceFirst.byteLength) + bufferBytes(this.sourceMessage.byteLength) + laterGroups;
    const codec = this.codec.dictionaries();
    // the keys of the id map and of messageFirst, one sum, counted here
    let dictionaries = this.kinds.bytes() + this.names.bytes() + mapBytes(this.idMap.size) + mapBytes(this.mappedIds.size) + this.keyStrings;
    // the shapes and places lists, each one's keys, and their tries: a node object and a table a shape node, a table a place parent
    dictionaries += arrayBytes(codec.shapes) + arrayBytes(codec.places) + arrayBytes(codec.shorts.length) + mapBytes(codec.shorts.length);
    dictionaries += codec.shapeNodes * (objectBytes(2) + mapBytes(1)) + codec.placeParents * mapBytes(1) + mapBytes(codec.places);
    for (const keys of codec.shapeKeys) {
      dictionaries += arrayBytes(keys.length);
      for (const key of keys) dictionaries += stringBytes(key);
    }
    for (const place of codec.placeKeys) dictionaries += arrayBytes(place.length) + place.reduce((bytes: number, key) => bytes + (typeof key === 'string' ? stringBytes(key) : 0), 0);
    for (const short of codec.shorts) dictionaries += stringBytes(short) * 2; // the list's and the map's key are one string; twice bounds its hash entry
    return {
      rows: resolver.rows,
      occurrences: this.count,
      lost: this.lostCount,
      bytes: { rows: resolver.rowBytes + sources, occurrences, literal: this.literal, dictionaries, resolver: resolver.resolverBytes },
    };
  }

  /** What the forms kept, for U-1 and U-4: the kept bytes, those that are a stretch of a line's string (when measured), and all form bytes. */
  formStats(): { literal: number; sliceBytes: number; formBytes: number; mappedIds: number } {
    return { literal: this.literal, sliceBytes: this.sliceBytes, formBytes: this.arena.length, mappedIds: this.mappedIds.size };
  }

  // The row's number, numbering it when it is first met
  private sourceNumberOf(uuid: MessageUuid, record: TranscriptRecord): number {
    if (uuid === this.lastUuid) return this.lastUuidSource; // one row's events come together
    const source = this.sources.intern(uuid);
    this.lastUuid = uuid;
    this.lastUuidSource = source;
    if (source >= this.numbered.length || this.numbered[source] === 0) {
      const at = typeof record.timestamp === 'string' ? record.timestamp : null;
      if (source >= this.numbered.length) {
        const grown = new Uint8Array(Math.max(source + 1, Math.ceil(this.numbered.length * 1.5), 256));
        grown.set(this.numbered);
        this.numbered = grown;
      }
      this.numbered[source] = 1;
      this.sourceSpan = Math.max(this.sourceSpan, source + 1);
      this.sourceAt.set(source, at);
      this.lastSource = source;
      this.lastAt = at;
      this.sourceFirst = growInt32(this.sourceFirst, source + 1);
      this.sourceMessage = growInt32(this.sourceMessage, source + 1);
    }
    return source;
  }

  // The number of the source row whose uuid this is, or -1 (a key of the shared numbering that is no source is -1)
  private sourceNumber(uuid: string): number {
    const source = this.sources.find(uuid);
    return source >= 0 && source < this.sourceSpan && this.numbered[source] === 1 ? source : -1;
  }

  private noteGroup(source: number, g: number, p: number): void {
    if (g === 1) {
      if (this.sourceFirst[source] === -1) this.sourceFirst[source] = p;
      return;
    }
    let later = this.laterGroups.get(source);
    if (later === undefined) this.laterGroups.set(source, (later = []));
    later[g - 2] ??= p;
  }

  private putToolUseId(value: string): number {
    const at = this.idArena.length;
    if (at >= NO_TOOL) throw new Error('transcript index: the id arena passed 4 GiB');
    const oneByte = isLatin1(value);
    this.idArena.varint(value.length * 2 + (oneByte ? 0 : 1));
    this.idArena.text(value, oneByte ? 'latin1' : 'utf16le', value.length * (oneByte ? 1 : 2));
    return at;
  }

  private toolUseIdAt(at: number): string {
    const buf = this.idArena.buf;
    let header = 0;
    let scale = 1;
    let q = at;
    for (;;) {
      const byte = buf[q++]!;
      header += (byte & 0x7f) * scale;
      if (byte < 0x80) break;
      scale *= 0x80;
    }
    const length = Math.floor(header / 2);
    return header % 2 === 0 ? buf.toString('latin1', q, q + length) : buf.toString('utf16le', q, q + length * 2);
  }

  private within(p: number): void {
    if (!Number.isInteger(p) || p < 0 || p >= this.count) throw new RangeError(`transcript index: no occurrence at ${p}`);
  }

  // The check (TranscriptIndexOptions.check): the form decodes, against the record in hand, to the event's text, and the
  // table answers the event's placement fields and its position
  private verify(p: number, event: SessionEvent, record: TranscriptRecord | null): void {
    if (JSON.stringify(this.decode(p, record)) !== JSON.stringify(event)) throw new IndexCheckError('the form decodes to another text', event);
    if (JSON.stringify(this.fields(p)) !== JSON.stringify(placementFieldsOf(event))) throw new IndexCheckError('the table holds other placement fields', event);
    if (this.position(event.id) !== p) throw new IndexCheckError('the id resolves elsewhere', event);
  }
}

// An occurrence's extras: which fields it has, then each, in the order of the EXTRA_ bits
function writeExtras(w: CheckpointWriter, extras: Extras): void {
  let mask = 0;
  if (extras.at !== undefined) mask |= EXTRA_AT;
  if (extras.seq !== undefined) mask |= EXTRA_SEQ;
  if (extras.agentId !== undefined) mask |= EXTRA_AGENT;
  if (extras.parentToolUseId !== undefined) mask |= EXTRA_PARENT_TOOL;
  if (extras.taskId !== undefined) mask |= EXTRA_TASK;
  if (extras.messageUuid !== undefined) mask |= EXTRA_MESSAGE;
  if (extras.userMessageUuid !== undefined) mask |= EXTRA_USER_MESSAGE;
  if (extras.targetMessageUuid !== undefined) mask |= EXTRA_TARGET;
  if (extras.retractedMessageUuids !== undefined) mask |= EXTRA_RETRACTED;
  if (extras.supersedes !== undefined) mask |= EXTRA_SUPERSEDES;
  if (extras.toolName !== undefined) mask |= EXTRA_TOOL_NAME;
  if (extras.backgroundTaskId !== undefined) mask |= EXTRA_BACKGROUND_TASK;
  w.varint(mask);
  if (extras.at !== undefined) w.str(extras.at);
  if (extras.seq !== undefined) w.f64(extras.seq);
  for (const value of [extras.agentId, extras.parentToolUseId, extras.taskId, extras.messageUuid, extras.userMessageUuid, extras.targetMessageUuid]) if (value !== undefined) w.varint(value);
  for (const list of [extras.retractedMessageUuids, extras.supersedes]) {
    if (list === undefined) continue;
    w.varint(list.length);
    for (const key of list) w.varint(key);
  }
  if (extras.toolName !== undefined) w.varint(extras.toolName);
  if (extras.backgroundTaskId !== undefined) w.varint(extras.backgroundTaskId);
}

function readExtras(r: CheckpointReader, names: number, keys: number): Extras {
  const mask = r.varint();
  if (mask === 0 || mask >= EXTRA_BACKGROUND_TASK << 1) throw new CheckpointFormatError(`bad extras ${mask}`);
  const extras: Extras = {};
  if (mask & EXTRA_AT) extras.at = r.str();
  if (mask & EXTRA_SEQ) extras.seq = r.f64();
  const name = () => inRange(r.varint(), 0, names, 'a name');
  const key = () => inRange(r.varint(), 0, keys, 'a key');
  if (mask & EXTRA_AGENT) extras.agentId = name();
  if (mask & EXTRA_PARENT_TOOL) extras.parentToolUseId = name();
  if (mask & EXTRA_TASK) extras.taskId = name();
  if (mask & EXTRA_MESSAGE) extras.messageUuid = key();
  if (mask & EXTRA_USER_MESSAGE) extras.userMessageUuid = key();
  if (mask & EXTRA_TARGET) extras.targetMessageUuid = key();
  const list = () => Object.freeze(Array.from({ length: r.varint() }, key));
  if (mask & EXTRA_RETRACTED) extras.retractedMessageUuids = list();
  if (mask & EXTRA_SUPERSEDES) extras.supersedes = list();
  if (mask & EXTRA_TOOL_NAME) extras.toolName = name();
  if (mask & EXTRA_BACKGROUND_TASK) extras.backgroundTaskId = name();
  return extras;
}

function isLatin1(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) > 0xff) return false;
  return true;
}

// The ordinal `n` for which derivedId(uuid, g, n) is `id`, or -1 when none is
function ordinalOf(id: string, uuid: string, g: number): number {
  if (g <= 1 && id === uuid) return 0; // a row's first delivery, its first event: most of them
  const base = derivedId(uuid, g, 0);
  if (id === base) return 0;
  if (!id.startsWith(`${base}#`)) return -1;
  const rest = id.slice(base.length + 1);
  if (!/^[1-9]\d*$/.test(rest)) return -1;
  const n = Number(rest);
  return derivedId(uuid, g, n) === id ? n : -1;
}

// The (row uuid, delivery count, ordinal) whose derived id `id` could be
function idDerivations(id: string): Array<{ base: string; g: number; n: number }> {
  const out: Array<{ base: string; g: number; n: number }> = [];
  let rest = id;
  let n = 0;
  const hash = /#([1-9]\d*)$/.exec(rest);
  const candidates: Array<{ base: string; g: number; n: number }> = [{ base: id, g: 1, n: 0 }];
  if (hash !== null) {
    n = Number(hash[1]);
    rest = rest.slice(0, hash.index);
    candidates.push({ base: rest, g: 1, n });
  }
  const at = /@([1-9]\d*)$/.exec(rest);
  if (at !== null) candidates.push({ base: rest.slice(0, at.index), g: Number(at[1]), n });
  for (const candidate of candidates) {
    if (candidate.g >= 1 && candidate.g <= NARROW && candidate.n <= NARROW && derivedId(candidate.base, candidate.g, candidate.n) === id) out.push(candidate);
  }
  return out;
}

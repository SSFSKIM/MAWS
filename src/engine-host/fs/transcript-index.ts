// The transcript index's occurrence table (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §2 and §4;
// M1a): one entry per delivered event, in delivery order, each naming its source row (or none, K-4) and holding its form
// (index-form.ts) and its placement fields (B-5), with the lookups today's whole-log scans compute: an id's position and
// a message's first position. It holds no event payload: what a page needs of an event beyond its placement fields is
// in its form and its row's bytes. It only grows, as the log does (K-7).
//
// Columns are typed arrays, so an occurrence costs a fixed number of bytes; the few fields most events do not carry are
// kept beside them, by position. Rows are referred to by number, never by object (the index's spec, advisory notes), and
// a row's uuid and timestamp are the strings its parse held. Most ids derive from their row: `derivedId(uuid, g, n)`,
// proven at delivery by comparing it with the id sent (B-2's rule), so they need no entry of their own; the rest (K-18,
// and every event with no row) are kept in a map by id.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, MessageUuid } from '@shared/graph/ids';
import type { TranscriptRecord } from '@shared/wire/transcript';
import type { DeliveryOrigin, DeliveryRecorder, ResolverFootprint } from './chain-follower';
import { arrayBytes, bufferBytes, mapBytes, objectBytes, stringBytes } from './index-footprint';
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
// A uuid column's sentinels
const NULL_REF = -1;
const SOURCE_REF = -2; // the source row's own uuid
const NARROW = 0xffff; // a delivery count or an ordinal past this is not derived (its id goes in the map)

// The fields few events carry, by position
interface Extras {
  agentId?: string;
  parentToolUseId?: string;
  taskId?: string;
  targetMessageUuid?: MessageUuid;
  retractedMessageUuids?: readonly MessageUuid[];
  supersedes?: readonly MessageUuid[];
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

  bytes(): number {
    return arrayBytes(this.values.length) + mapBytes(this.ids.size) + this.strings;
  }
}

type Columns = {
  kind: Uint16Array;
  flags: Uint8Array;
  g: Uint16Array;
  n: Uint16Array;
  source: Int32Array;
  form: Uint32Array;
  messageUuid: Int32Array;
  userMessageUuid: Int32Array;
  toolUseId: Int32Array;
  toolName: Int32Array;
};

function columns(capacity: number, from?: Columns): Columns {
  const grown: Columns = {
    kind: new Uint16Array(capacity),
    flags: new Uint8Array(capacity),
    g: new Uint16Array(capacity),
    n: new Uint16Array(capacity),
    source: new Int32Array(capacity),
    form: new Uint32Array(capacity),
    messageUuid: new Int32Array(capacity),
    userMessageUuid: new Int32Array(capacity),
    toolUseId: new Int32Array(capacity),
    toolName: new Int32Array(capacity),
  };
  if (from) for (const key of Object.keys(grown) as Array<keyof Columns>) grown[key].set(from[key] as never);
  return grown;
}

function growInt32(column: Int32Array<ArrayBuffer>, need: number): Int32Array<ArrayBuffer> {
  if (need <= column.length) return column;
  const grown = new Int32Array(Math.max(need, column.length * 2)).fill(-1);
  grown.set(column);
  return grown;
}

export class TranscriptIndex implements DeliveryRecorder {
  private readonly codec: FormCodec;
  private readonly check: boolean;
  private arena = new ByteWriter(4096);
  private cols = columns(256);
  private count = 0;
  private literal = 0;
  private sliceBytes = 0;
  private readonly kinds = new Pool();
  private readonly names = new Pool(); // variety: tool names, agent ids, task ids
  private readonly keys = new Pool(); // grows with length: tool use ids, message uuids that are not their row's own
  private readonly extras = new Map<number, Extras>();
  private readonly idMap = new Map<string, number>(); // id → its last position, for ids not derived from their row
  private readonly mappedIds = new Map<number, string>(); // position → id, for the same occurrences
  // The source rows, numbered in order of their first delivered event
  private readonly sourceUuid: MessageUuid[] = [];
  private readonly sourceAt: Array<string | null> = [];
  private readonly sourceNumber = new Map<string, number>();
  private sourceFirst = new Int32Array(256).fill(-1); // the first position of the row's first delivery (g = 1)
  private sourceMessage = new Int32Array(256).fill(-1); // the first position whose message is the row's own uuid
  private readonly laterGroups = new Map<number, number[]>(); // the first position of each later delivery, at g - 2
  private readonly messageFirst = new Map<string, number>(); // the first position of a message that is not its row's own
  private keyStrings = 0; // the bytes of the id map's and messageFirst's keys, summed as they come

  constructor(options: TranscriptIndexOptions = {}) {
    this.check = options.check ?? false;
    this.codec = new FormCodec({ measureSlices: options.measureSlices ?? false });
  }

  get occurrences(): number {
    return this.count;
  }

  // Whether the check is on (TranscriptIndexOptions.check): a failure then throws to the test, never let go
  get checking(): boolean {
    return this.check;
  }

  /** Records one delivered event at the next position (DeliveryRecorder): its form, its placement fields, its lookups. */
  add(event: SessionEvent, origin: DeliveryOrigin | null): void {
    const record = origin?.record ?? null;
    if (this.check) {
      deepFreeze(event);
      if (record !== null) deepFreeze(record);
    }
    const p = this.count;
    if (p === this.cols.kind.length) this.cols = columns(p * 2, this.cols);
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
    const n = source >= 0 && g >= 1 && g <= NARROW ? ordinalOf(event.id, this.sourceUuid[source]!, g) : -1;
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
    let extra = false;
    if (source >= 0 && fields.at === this.sourceAt[source]) flags |= AT_ROW;
    else {
      extras.at = fields.at;
      extra = true;
    }
    if (fields.seq !== null) {
      extras.seq = fields.seq;
      extra = true;
    }
    for (const key of ['agentId', 'parentToolUseId', 'taskId', 'targetMessageUuid'] as const) {
      const value = fields[key];
      if (value === null) continue;
      (extras as Record<string, string>)[key] = key === 'targetMessageUuid' ? value : this.names.values[this.names.id(value)]!;
      extra = true;
    }
    if (fields.retractedMessageUuids.length > 0) {
      extras.retractedMessageUuids = fields.retractedMessageUuids;
      extra = true;
    }
    if (fields.supersedes.length > 0) {
      extras.supersedes = fields.supersedes;
      extra = true;
    }
    if (extra) {
      flags |= EXTRAS;
      this.extras.set(p, extras);
    }
    cols.flags[p] = flags;
    cols.messageUuid[p] = this.uuidRef(fields.messageUuid, source);
    cols.userMessageUuid[p] = this.uuidRef(fields.userMessageUuid, source);
    cols.toolUseId[p] = fields.toolUseId === null ? NULL_REF : this.keys.id(fields.toolUseId);
    cols.toolName[p] = fields.toolName === null ? NULL_REF : this.names.id(fields.toolName);

    // A message's first position (the seam, `seek`): messageOf's two fields
    const message = fields.kind === 'turn.started' ? fields.userMessageUuid : fields.messageUuid;
    if (message !== null) {
      if (source >= 0 && message === this.sourceUuid[source]) {
        if (this.sourceMessage[source] === -1) this.sourceMessage[source] = p;
      } else if (!this.messageFirst.has(message)) {
        this.messageFirst.set(message, p);
        this.keyStrings += stringBytes(message);
      }
    }
    this.count = p + 1;

    if (this.check) this.verify(p, event, record);
  }

  /** The placement fields of the occurrence at `p` (B-5), read from the table alone. */
  fields(p: number): PlacementFields {
    this.within(p);
    const cols = this.cols;
    const flags = cols.flags[p]!;
    const source = cols.source[p]!;
    const extras = flags & EXTRAS ? this.extras.get(p)! : null;
    return {
      kind: this.kinds.values[cols.kind[p]!] as SessionEvent['kind'],
      id: this.idAt(p),
      seq: extras?.seq ?? null,
      at: flags & AT_ROW ? this.sourceAt[source]! : extras!.at!,
      agentId: extras?.agentId ?? null,
      parentToolUseId: extras?.parentToolUseId ?? null,
      taskId: extras?.taskId ?? null,
      toolUseId: cols.toolUseId[p] === NULL_REF ? null : this.keys.values[cols.toolUseId[p]!]!,
      toolName: cols.toolName[p] === NULL_REF ? null : this.names.values[cols.toolName[p]!]!,
      messageUuid: this.uuidAt(cols.messageUuid[p]!, source),
      userMessageUuid: this.uuidAt(cols.userMessageUuid[p]!, source),
      targetMessageUuid: extras?.targetMessageUuid ?? null,
      retractedMessageUuids: extras?.retractedMessageUuids ?? NONE,
      supersedes: extras?.supersedes ?? NONE,
    };
  }

  /** The id of the occurrence at `p`. */
  idAt(p: number): EventId {
    this.within(p);
    if (this.cols.flags[p]! & ID_MAPPED) return this.mappedIds.get(p)! as EventId;
    return derivedId(this.sourceUuid[this.cols.source[p]!]!, this.cols.g[p]!, this.cols.n[p]!) as EventId;
  }

  /** The position of `id`, its last occurrence's as the log's position map answers, or undefined when the index holds none (UNKNOWN_CURSOR). */
  position(id: string): number | undefined {
    const mapped = this.idMap.get(id);
    if (mapped !== undefined) return mapped;
    let found: number | undefined;
    for (const { base, g, n } of idDerivations(id)) {
      const source = this.sourceNumber.get(base);
      if (source === undefined) continue;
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
    const source = this.sourceNumber.get(uuid);
    const own = source === undefined ? -1 : this.sourceMessage[source]!;
    const other = this.messageFirst.get(uuid) ?? -1;
    return own === -1 ? other : other === -1 ? own : Math.min(own, other);
  }

  /** The uuid of the occurrence's source row, or null when it has none (its form keeps it whole). */
  sourceOf(p: number): MessageUuid | null {
    this.within(p);
    const source = this.cols.source[p]!;
    return source < 0 ? null : this.sourceUuid[source]!;
  }

  /** The event at `p`, materialised from its form and `record`, the parse of its source row's bytes (null for one with none): B-1's two inputs. */
  decode(p: number, record: TranscriptRecord | null): SessionEvent {
    this.within(p);
    return this.codec.decode(this.arena.buf, this.cols.form[p]!, record) as SessionEvent;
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
    const occurrences = columnBytes + extrasBytes + this.keys.bytes() + messages + (arenaBytes - this.literal);
    let laterGroups = mapBytes(this.laterGroups.size);
    for (const list of this.laterGroups.values()) laterGroups += arrayBytes(list.length);
    // The source table's uuid and timestamp strings are the rows' own (the skeletons hold the same strings)
    const sources = arrayBytes(this.sourceUuid.length) * 2 + mapBytes(this.sourceNumber.size) + bufferBytes(this.sourceFirst.byteLength) + bufferBytes(this.sourceMessage.byteLength) + laterGroups;
    const codec = this.codec.dictionaries();
    // the keys of the id map and of messageFirst, one sum, counted here
    let dictionaries = this.kinds.bytes() + this.names.bytes() + mapBytes(this.idMap.size) + mapBytes(this.mappedIds.size) + this.keyStrings;
    dictionaries += arrayBytes(codec.shapes) + mapBytes(codec.shapes) + arrayBytes(codec.places) + mapBytes(codec.places) + arrayBytes(codec.shorts.length) + mapBytes(codec.shorts.length);
    for (const keys of codec.shapeKeys) {
      dictionaries += arrayBytes(keys.length) + stringBytes(JSON.stringify(keys));
      for (const key of keys) dictionaries += stringBytes(key);
    }
    for (const place of codec.placeKeys) dictionaries += arrayBytes(place.length) + stringBytes(JSON.stringify(place)) + place.reduce((bytes: number, key) => bytes + (typeof key === 'string' ? stringBytes(key) : 0), 0);
    for (const short of codec.shorts) dictionaries += stringBytes(short) * 2; // the list's and the map's key are one string; twice bounds its hash entry
    return {
      rows: resolver.rows,
      occurrences: this.count,
      lost: 0,
      bytes: { rows: resolver.rowBytes + sources, occurrences, literal: this.literal, dictionaries, resolver: resolver.resolverBytes },
    };
  }

  /** What the forms kept, for U-1 and U-4: the kept bytes, those that are a stretch of a line's string (when measured), and all form bytes. */
  formStats(): { literal: number; sliceBytes: number; formBytes: number; mappedIds: number } {
    return { literal: this.literal, sliceBytes: this.sliceBytes, formBytes: this.arena.length, mappedIds: this.mappedIds.size };
  }

  // The row's number, numbering it when it is first met
  private sourceNumberOf(uuid: MessageUuid, record: TranscriptRecord): number {
    let source = this.sourceNumber.get(uuid);
    if (source === undefined) {
      source = this.sourceUuid.length;
      this.sourceUuid.push(uuid);
      this.sourceAt.push(typeof record.timestamp === 'string' ? record.timestamp : null);
      this.sourceNumber.set(uuid, source);
      this.sourceFirst = growInt32(this.sourceFirst, source + 1);
      this.sourceMessage = growInt32(this.sourceMessage, source + 1);
    }
    return source;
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

  private uuidRef(value: MessageUuid | null, source: number): number {
    if (value === null) return NULL_REF;
    if (source >= 0 && value === this.sourceUuid[source]) return SOURCE_REF;
    return this.keys.id(value);
  }

  private uuidAt(ref: number, source: number): MessageUuid | null {
    if (ref === NULL_REF) return null;
    if (ref === SOURCE_REF) return this.sourceUuid[source]!;
    return this.keys.values[ref]! as MessageUuid;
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

// The ordinal `n` for which derivedId(uuid, g, n) is `id`, or -1 when none is
function ordinalOf(id: string, uuid: string, g: number): number {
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

// What the transcript index holds, priced (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, B-16): exact
// for buffers, and for objects by the per-entry figures stated here, from V8's layouts. A tagged slot is a word, four
// bytes where the engine host's V8 compresses pointers and eight where it does not; an object is a header of three
// slots (its map, properties and elements) and one slot a field; a string is a header and its characters, one byte each
// when all are Latin-1 and two otherwise; a Map or Set is a hash table whose capacity is the next power of two at or
// above its size (at least four), three slots an entry for a Map and two for a Set, with a bucket per two entries. M3
// checks these against a heap snapshot (B-16: within a fifth), so a figure found off is corrected here, in one place.
import type { Skeleton } from './chain-follower';

const pointerCompression = (process.config?.variables as Record<string, unknown> | undefined)?.v8_enable_pointer_compression;
export const WORD = pointerCompression === true || pointerCompression === 1 || pointerCompression === 'true' ? 4 : 8;
const align = (bytes: number): number => Math.ceil(bytes / 8) * 8;
// A typed array or a Buffer: its JS object, its ArrayBuffer and the backing store's record, besides the bytes
const VIEW_BYTES = 160;

export const objectBytes = (fields: number): number => align(WORD * (3 + fields));

// A character past Latin-1 makes V8 hold the whole string at two bytes a character (a long one is priced at one)
function twoByte(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) > 0xff) return true;
  return false;
}
export const stringBytes = (value: string | null | undefined): number => (typeof value !== 'string' ? 0 : align(WORD + 8 + value.length * (value.length < 4096 && twoByte(value) ? 2 : 1)));

const capacity = (size: number): number => {
  let cap = 4;
  while (cap < size) cap *= 2;
  return cap;
};
// The JSMap or JSSet object and its table: two header slots, three counts, the buckets and the entries
export const mapBytes = (size: number): number => objectBytes(1) + WORD * (5 + capacity(size) / 2 + capacity(size) * 3);
export const setBytes = (size: number): number => objectBytes(1) + WORD * (5 + capacity(size) / 2 + capacity(size) * 2);
export const arrayBytes = (length: number): number => objectBytes(1) + WORD * (2 + length);
export const bufferBytes = (byteLength: number): number => VIEW_BYTES + byteLength;

// A skeleton's fields, and the strings it alone holds: `type` is a short string V8 internalises when it parses JSON,
// and `deliveryOwner` and `localTurnUuid` name other rows' uuid strings
const SKELETON_FIELDS = 27;
export function skeletonBytes(skeleton: Skeleton): number {
  return objectBytes(SKELETON_FIELDS) + stringBytes(skeleton.uuid) + stringBytes(skeleton.parentUuid) + stringBytes(skeleton.messageId) + stringBytes(skeleton.sourceToolAssistantUuid) + stringBytes(skeleton.agentId) + stringBytes(skeleton.timestamp);
}

/**
 * A structure of plain objects, arrays, Maps, Sets, strings and buffers, priced by the figures above: each object once,
 * functions as nothing (their closures are shared), `skip` naming top-level keys left out (a lookup into the service).
 */
export function roughBytes(value: unknown, skip: readonly string[] = [], seen = new Set<object>()): number {
  if (typeof value === 'string') return stringBytes(value);
  if (typeof value !== 'object' || value === null || seen.has(value)) return 0;
  seen.add(value);
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return bufferBytes(value.byteLength);
  if (value instanceof Map) {
    let bytes = mapBytes(value.size);
    for (const [key, item] of value) bytes += roughBytes(key, [], seen) + roughBytes(item, [], seen);
    return bytes;
  }
  if (value instanceof Set) {
    let bytes = setBytes(value.size);
    for (const item of value) bytes += roughBytes(item, [], seen);
    return bytes;
  }
  if (Array.isArray(value)) {
    let bytes = arrayBytes(value.length);
    for (const item of value) bytes += roughBytes(item, [], seen);
    return bytes;
  }
  const keys = Object.keys(value);
  let bytes = objectBytes(keys.length);
  for (const key of keys) if (!skip.includes(key)) bytes += roughBytes((value as Record<string, unknown>)[key], [], seen);
  return bytes;
}

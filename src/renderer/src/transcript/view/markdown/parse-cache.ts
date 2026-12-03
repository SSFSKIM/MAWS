// perf-under-load M18 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §6 and M18): a
// finished block's Markdown parse, kept across mounts. Streamdown keeps a unified processor per set of plugins but parses
// every block again on every mount, so each tab switch and each scroll back parsed every reply it showed again.
//
// The seam is the parser itself. `remarkParseCache`, a remark plugin, wraps the processor's parser when unified builds
// the processor, so the cache is keyed by the block's text, and each processor instance keeps its own entries. Every
// transformer still runs on every mount: only the text-to-tree step is skipped. A hit hands out a copy of the kept tree,
// never the tree itself, because later plugins edit the tree they are given in place.
//
// Fail-closed: a tree is kept only if the check can vouch that a plain copy reproduces it exactly. Every object must be a
// plain object or a plain array: no symbol keys, no accessors, no non-enumerable, read-only or inherited properties, no
// holes or extra properties on an array, no object reached twice, and only strings, numbers, booleans, null and
// undefined as values, and no deeper than PARSE_CACHE_DEPTH. Any other tree is not kept, and is parsed every time, as it
// was before the cache. remark-parse's trees pass.
//
// Only finished text reaches it: Markdown.tsx puts the plugin only where the caller says the text is finished, never in a
// live block's list, so a streaming text is never kept.
//
// An entry keeps nothing beyond its own text: on a miss it parses a fresh copy of the text, so neither its key nor any
// string in its tree is a view into a longer string the text was cut from (a folded head's span of a reply).
//
// Two bounds, across every processor, each with no entry over a quarter of it, the least recently used evicted first:
// - 400,000 source characters (M6 set 500,000; a full cache of prose at that bound held 11.5 MiB of heap);
// - 120,000 objects in the kept trees, counted by the same walk. This is the bound that holds the heap under 10 MiB on
//   dense text (lists and tables make many more nodes per character than prose: 400,000 characters of short list items
//   held about 37 MiB). Each kept object costs about 70 bytes with its strings, so 120,000 objects is about 8.5 MiB.
// The figures are in the spec's M18 As-built.
//
// The parse is timed as `time.markdown.parse`, a hit's copy included. While the probe counts, each parse is also marked
// as a `performance.measure` span (PARSE_MEASURE), so the switch diagnostic can place it inside a switch's own trace
// span and take it out of the phase it ran in; the entry is cleared at once, so the page's buffer never grows. A module
// switch, on by default, turns the cache off (the diagnostic flips it through the page's probe,
// src/renderer/src/perf/load-probe.ts).
import { count, probing, timed } from '@shared/perf/counters';
import type { Plugin } from 'unified';

export const PARSE_CACHE_CHARS = 400_000;
export const PARSE_CACHE_ENTRY_CHARS = PARSE_CACHE_CHARS / 4;
export const PARSE_CACHE_OBJECTS = 120_000;
export const PARSE_CACHE_ENTRY_OBJECTS = PARSE_CACHE_OBJECTS / 4;
// The deepest a kept tree may be, in nested objects and arrays. The check and the copy recurse once per level, so a tree
// deep enough (thousands of nested quotes) would overflow the stack after its parse had succeeded and fail the reply.
// A tree deeper than this is not kept, and is parsed every time. 500 is far past real replies (a list nested twelve deep
// is 57) and far under the stack: the review saw the walk overflow at about 3,100 nested objects.
export const PARSE_CACHE_DEPTH = 500;
export const PARSE_MEASURE = 'maws.markdown.parse'; // test/support/load-trace.ts `PARSE_SPAN` reads it

interface Entry {
  text: string;
  tree: unknown;
  objects: number; // objects and arrays in the kept tree
  owner: Map<string, Entry>; // its processor's entries
}

let enabled = true;
let chars = 0;
let objects = 0;
const order = new Set<Entry>(); // every processor's entries, least recently used first

/** Turns the cache on or off; either way it starts empty. */
export function setParseCache(on: boolean): void {
  enabled = on;
  for (const entry of order) entry.owner.delete(entry.text);
  order.clear();
  chars = 0;
  objects = 0;
}

export function parseCacheOn(): boolean {
  return enabled;
}

/** What the cache holds now: entries, their source characters, and the objects in their trees. */
export function parseCacheSize(): { entries: number; chars: number; objects: number } {
  return { entries: order.size, chars, objects };
}

const REJECT = Symbol('reject'); // a value the copy cannot vouch for

// Whether an own property is a plain data property: one a copy by assignment makes the same.
function plainProperty(of: object, key: string): boolean {
  const d = Object.getOwnPropertyDescriptor(of, key)!;
  return 'value' in d && d.writable === true && d.enumerable === true && d.configurable === true;
}

// A copy of `value`, or REJECT if a plain copy would not reproduce it exactly. `walk.objects` counts what it copied, and
// the walk stops at `limit` objects (REJECT), so an oversized tree costs no more than the limit to refuse. `depth` is how
// many objects enclose `value`; past PARSE_CACHE_DEPTH the walk stops too (REJECT), so it never runs out of stack.
function vouchedCopy(value: unknown, walk: { seen: Set<object>; objects: number; limit: number }, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean') return value;
  if (type !== 'object') return REJECT; // a function, a symbol, a bigint
  const object = value as object;
  if (depth >= PARSE_CACHE_DEPTH || walk.seen.has(object) || !Object.isExtensible(object)) return REJECT;
  walk.seen.add(object);
  walk.objects += 1;
  if (walk.objects > walk.limit) return REJECT;
  const keys = Reflect.ownKeys(object);
  if (Array.isArray(object)) {
    if (Object.getPrototypeOf(object) !== Array.prototype || keys.length !== object.length + 1) return REJECT; // holes or extra properties
    const length = Object.getOwnPropertyDescriptor(object, 'length')!;
    if (length.writable !== true) return REJECT; // a copy's length is always writable
    const out = new Array<unknown>(object.length);
    for (let i = 0; i < object.length; i += 1) {
      if (!Object.hasOwn(object, i) || !plainProperty(object, String(i))) return REJECT;
      const item = vouchedCopy(object[i], walk, depth + 1);
      if (item === REJECT) return REJECT;
      out[i] = item;
    }
    return out;
  }
  if (Object.getPrototypeOf(object) !== Object.prototype) return REJECT;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof key !== 'string' || key === '__proto__' || !plainProperty(object, key)) return REJECT;
    const item = vouchedCopy((object as Record<string, unknown>)[key], walk, depth + 1);
    if (item === REJECT) return REJECT;
    out[key] = item;
  }
  return out;
}

// A copy of a kept tree, whose shape the check vouched for: own enumerable string keys and dense arrays only, and no
// deeper than PARSE_CACHE_DEPTH.
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) out[i] = copy(value[i]);
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) out[key] = copy((value as Record<string, unknown>)[key]);
  return out;
}

function keep(owner: Map<string, Entry>, text: string, tree: unknown): void {
  if (text.length > PARSE_CACHE_ENTRY_CHARS) return;
  const walk = { seen: new Set<object>(), objects: 0, limit: PARSE_CACHE_ENTRY_OBJECTS };
  const kept = vouchedCopy(tree, walk);
  if (kept === REJECT) return;
  const entry: Entry = { text, tree: kept, objects: walk.objects, owner };
  owner.set(text, entry);
  order.add(entry);
  chars += text.length;
  objects += walk.objects;
  for (const oldest of order) {
    if (chars <= PARSE_CACHE_CHARS && objects <= PARSE_CACHE_OBJECTS) break;
    order.delete(oldest);
    oldest.owner.delete(oldest.text);
    chars -= oldest.text.length;
    objects -= oldest.objects;
  }
}

type Parser = (text: string, file: unknown) => unknown;

// A copy of `text` with storage of its own. A JSON round trip builds a new string character by character, lone
// surrogates included (`JSON.stringify` escapes them, `JSON.parse` restores them), so the copy is never a view into the
// string it came from. Checked against V8 in parse-cache.test.ts: twenty spans cut from 1 MB replies, kept, retain
// about 0.03 MiB this way and about 19 MiB without.
const ownCopy = (text: string): string => JSON.parse(JSON.stringify(text)) as string;

/**
 * The remark plugin: wraps the parser of the processor it is attached to, with entries of that processor instance's own.
 * What the key separates is processor instances, not every set of options: the text-to-tree step depends only on the
 * parser's configuration, which unified fixes when it freezes the processor (the micromark and mdast extensions and
 * settings the plugins before and after this one registered), so a hit always comes from the same configuration that
 * made the kept tree. Streamdown keys its processors by the plugins' function names and options (read in streamdown's
 * dist), so two prop sets it maps to one processor share that processor's entries, as they already share its transforms.
 * The name is set outright because a minifier may rename the function.
 */
export const remarkParseCache: Plugin = Object.defineProperty(function remarkParseCache() {
  const self = this as unknown as { parser: Parser | undefined };
  const parse = self.parser;
  if (parse === undefined) return; // no parser to wrap (remark-parse attaches first in Streamdown's processor)
  const entries = new Map<string, Entry>();
  self.parser = (text, file) => {
    if (!probing()) return answer(text, file);
    const start = performance.now();
    try {
      return timed('markdown.parse', () => answer(text, file));
    } finally {
      performance.measure(PARSE_MEASURE, { start, end: performance.now() });
      performance.clearMeasures(PARSE_MEASURE);
    }
  };
  // the parse, or a copy of the kept tree (timed, and counted, only while the probe is on)
  const answer = (text: string, file: unknown): unknown => {
    if (!enabled) return parse(text, file);
    const hit = entries.get(text);
    if (hit !== undefined) {
      count('markdown.cache.hit');
      order.delete(hit);
      order.add(hit);
      return copy(hit.tree);
    }
    count('markdown.cache.miss');
    if (text.length > PARSE_CACHE_ENTRY_CHARS) return parse(text, file); // never kept
    // Parse a fresh copy of the text, never the text itself: the text may be a short cut of a much longer string, which
    // V8 keeps as a view into the longer string's storage, and the tree's strings are cut from what the parser was given.
    // Parsed from the copy, the entry (its key and every string in its tree) keeps only its own text alive.
    const own = ownCopy(text);
    const tree = parse(own, file);
    keep(entries, own, tree);
    return tree;
  };
} as Plugin, 'name', { value: 'remarkParseCache' });

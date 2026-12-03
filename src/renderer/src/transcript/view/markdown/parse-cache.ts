// perf-under-load M18 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §6 and M18): a
// finished block's Markdown parse, kept across mounts. Streamdown keeps a unified processor per set of plugins but parses
// every block again on every mount, so each tab switch and each scroll back parsed every reply it showed again.
//
// The seam is the parser itself. `remarkParseCache`, a remark plugin, wraps the processor's parser when unified builds
// the processor, so the cache is keyed by the block's text, and each processor (one per set of plugins, so per set of
// options) keeps its own entries. Every transformer still runs on every mount: only the text-to-tree step is skipped, and
// that step depends on nothing but the processor and the text. A hit hands out a copy of the kept tree, never the tree
// itself, because later plugins edit the tree they are given in place. A tree is kept only if it is plain data (objects,
// arrays and primitives, nothing referenced twice), so a plain copy of it is exactly the parser's tree.
//
// Only finished text reaches it: Markdown.tsx puts the plugin in a static block's plugins and never in a live block's,
// so a streaming text is never kept. The bound is on source characters across every processor: 400,000 in all, no
// entry over a quarter of that, the least recently used evicted first. (M6 set 500,000; a full cache at that bound held
// 11.5 MiB of heap, about 24 bytes per source character, over the 10 MiB the cache may cost, so it was lowered.)
//
// The parse is timed as `time.markdown.parse`, a hit's copy included, so the switch diagnostic reads it. A module switch,
// on by default, turns the cache off (the diagnostic flips it through the page's probe, src/renderer/src/perf/load-probe.ts).
import { count, timed } from '@shared/perf/counters';
import type { Plugin } from 'unified';

export const PARSE_CACHE_CHARS = 400_000;
export const PARSE_CACHE_ENTRY_CHARS = PARSE_CACHE_CHARS / 4;

interface Entry {
  text: string;
  tree: unknown;
  owner: Map<string, Entry>; // its processor's entries
}

let enabled = true;
let chars = 0;
const order = new Set<Entry>(); // every processor's entries, least recently used first

/** Turns the cache on or off; either way it starts empty. */
export function setParseCache(on: boolean): void {
  enabled = on;
  for (const entry of order) entry.owner.delete(entry.text);
  order.clear();
  chars = 0;
}

export function parseCacheOn(): boolean {
  return enabled;
}

/** What the cache holds now: entries and their source characters. */
export function parseCacheSize(): { entries: number; chars: number } {
  return { entries: order.size, chars };
}

// A copy of `value` if it is plain data with nothing referenced twice, else null.
function plainCopy(value: unknown, seen: Set<object>): unknown {
  if (typeof value !== 'object' || value === null) return typeof value === 'function' || typeof value === 'symbol' ? null : value;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    const out = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      out[i] = plainCopy(item, seen);
      if (out[i] === null && item !== null) return null;
    }
    return out;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return null;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key];
    const copied = plainCopy(item, seen);
    if (copied === null && item !== null) return null;
    out[key] = copied;
  }
  return out;
}

// A copy of a kept tree, which is plain data by construction.
function copy(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(copy);
  const out: Record<string, unknown> = {};
  for (const key in value) out[key] = copy((value as Record<string, unknown>)[key]);
  return out;
}

function keep(owner: Map<string, Entry>, text: string, tree: unknown): void {
  if (text.length > PARSE_CACHE_ENTRY_CHARS) return;
  const kept = plainCopy(tree, new Set());
  if (kept === null) return;
  const entry: Entry = { text, tree: kept, owner };
  owner.set(text, entry);
  order.add(entry);
  chars += text.length;
  for (const oldest of order) {
    if (chars <= PARSE_CACHE_CHARS) break;
    order.delete(oldest);
    oldest.owner.delete(oldest.text);
    chars -= oldest.text.length;
  }
}

type Parser = (text: string, file: unknown) => unknown;

/**
 * The remark plugin: wraps the parser of the processor it is attached to. Streamdown keys its processors by the plugins'
 * function names (read in streamdown's dist), so the name is set outright: a minifier may rename the function.
 */
export const remarkParseCache: Plugin = Object.defineProperty(function remarkParseCache() {
  const self = this as unknown as { parser: Parser | undefined };
  const parse = self.parser;
  if (parse === undefined) return; // no parser to wrap (remark-parse attaches first in Streamdown's processor)
  const entries = new Map<string, Entry>();
  self.parser = (text, file) =>
    timed('markdown.parse', () => {
      if (!enabled) return parse(text, file);
      const hit = entries.get(text);
      if (hit !== undefined) {
        count('markdown.cache.hit');
        order.delete(hit);
        order.add(hit);
        return copy(hit.tree);
      }
      count('markdown.cache.miss');
      const tree = parse(text, file);
      keep(entries, text, tree);
      return tree;
    });
} as Plugin, 'name', { value: 'remarkParseCache' });

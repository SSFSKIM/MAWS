// perf-under-load M18 (board 951): the parse cache's proof figures, measured, not asserted. Skipped unless MAWS_PERF=1,
// since a timing on a shared machine is indicative only. Run with the collector exposed so the heap reading is after a
// full collection:
//   MAWS_PERF=1 NODE_OPTIONS=--expose-gc pnpm vitest run --project renderer src/renderer/src/transcript/view/markdown/parse-cache.perf.test.ts --silent=false
// It prints (a) the heap the cache retains when full at its bound (the heap after GC with it full, less the heap after
// GC with it emptied), beside the kept trees' JSON size as a proxy, and (b) the largest fixture block's miss (a parse)
// against its hit (the copy), each the median of 50 runs.
import { describe, expect, it } from 'vitest';
import { getHeapStatistics } from 'node:v8';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { SessionEvent } from '@shared/graph/events';
import { listSyntheticJournals, loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import { synthesise } from '../../../../../../test/support/synth-transcript';
import { journalToEvents } from '../../dev/journal';
import { STREAMDOWN_OPTIONS } from './options';
import { PARSE_CACHE_CHARS, parseCacheSize, remarkParseCache, setParseCache } from './parse-cache';
import { math } from './plugins';

const enabled = process.env.MAWS_PERF === '1';
const texts = (events: SessionEvent[]): string[] => events.flatMap((e) => (e.kind === 'assistant.block.complete' && e.block.type === 'text' ? [String(e.block.text)] : []));
// A static block's processor as Streamdown builds its parser: remark-parse, then the plugins Markdown.tsx hands it
const processor = () => unified().use(remarkParse).use([remarkParseCache, ...STREAMDOWN_OPTIONS.remarkPlugins, math.remarkPlugin]).freeze();
const gc = (globalThis as { gc?: () => void }).gc;
const heap = () => {
  gc?.();
  gc?.();
  return getHeapStatistics().used_heap_size;
};
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const MiB = (bytes: number) => Math.round((bytes / 1_048_576) * 100) / 100;

describe.skipIf(!enabled)('the parse cache’s figures', () => {
  it('(a) the heap it retains full at its bound, on against off', () => {
    const p = processor();
    setParseCache(false);
    // distinct finished replies, synthetic as the 300-reply case's, enough to pass the bound
    const all: string[] = [];
    for (let seed = 1; all.reduce((n, t) => n + t.length, 0) < 2 * PARSE_CACHE_CHARS; seed += 1) all.push(...texts(synthesise({ turns: 300, seed })));
    const unique = [...new Set(all)];
    const off = heap();
    setParseCache(true);
    let json = 0;
    for (const text of unique) json += JSON.stringify(p.parse(text)).length;
    const size = parseCacheSize();
    const on = heap();
    setParseCache(false);
    const emptied = heap();
    console.log(JSON.stringify({ gc: gc !== undefined, bound: PARSE_CACHE_CHARS, kept: size, heapOnMiB: MiB(on), heapOffMiB: MiB(off), heapEmptiedMiB: MiB(emptied), retainedMiB: MiB(on - emptied), treesJsonPerKeptCharEstimateMiB: MiB((json * size.chars) / unique.reduce((n, t) => n + t.length, 0)) }));
    expect(size.chars).toBeLessThanOrEqual(PARSE_CACHE_CHARS);
    setParseCache(true);
  });

  it('(b) the largest fixture block: a miss (the parse) against a hit (the copy)', () => {
    const blocks = [...listSyntheticJournals().flatMap((name) => texts(journalToEvents(loadSyntheticJournal(name)))), ...texts(synthesise({ turns: 300, seed: 7 }))];
    const largest = blocks.reduce((a, b) => (b.length > a.length ? b : a));
    const p = processor();
    const time = (run: () => void) => {
      for (let i = 0; i < 10; i += 1) run();
      return median(Array.from({ length: 50 }, () => {
        const start = performance.now();
        run();
        return performance.now() - start;
      }));
    };
    setParseCache(false);
    const miss = time(() => p.parse(largest));
    setParseCache(true);
    p.parse(largest);
    const hit = time(() => p.parse(largest));
    console.log(JSON.stringify({ chars: largest.length, missMs: Math.round(miss * 1000) / 1000, hitMs: Math.round(hit * 1000) / 1000, ratio: Math.round((miss / hit) * 10) / 10 }));
    expect(hit).toBeLessThan(miss);
  });
});

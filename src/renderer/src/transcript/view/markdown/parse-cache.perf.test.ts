// perf-under-load M18 (board 951): the parse cache's proof figures, measured, not asserted. Skipped unless MAWS_PERF=1,
// since a timing on a shared machine is indicative only. Run with the collector exposed so the heap reading is after a
// full collection:
//   MAWS_PERF=1 NODE_OPTIONS=--expose-gc pnpm vitest run --project renderer src/renderer/src/transcript/view/markdown/parse-cache.perf.test.ts --silent=false
// It prints (a) the heap the cache retains when full, for prose and for dense text (lists, tables and inline marks,
// which make many more tree nodes per character): the heap after GC with it full, less the heap after GC with it
// emptied; and (b) for the largest fixture block, the uncached baseline (the cache off: a plain parse), an enabled miss
// (the cache on, the text not yet kept: the parse plus the check and copy a first visit pays) and a hit (the copy).
import { describe, expect, it } from 'vitest';
import { getHeapStatistics } from 'node:v8';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { SessionEvent } from '@shared/graph/events';
import { listSyntheticJournals, loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import { synthesise } from '../../../../../../test/support/synth-transcript';
import { journalToEvents } from '../../dev/journal';
import { STREAMDOWN_OPTIONS } from './options';
import { PARSE_CACHE_CHARS, PARSE_CACHE_OBJECTS, parseCacheSize, remarkParseCache, setParseCache } from './parse-cache';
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

// Distinct finished texts until there are twice the character bound's worth
function corpus(make: (i: number) => string): string[] {
  const out: string[] = [];
  for (let i = 0, n = 0; n < 2 * PARSE_CACHE_CHARS; i += 1) {
    const text = make(i);
    out.push(text);
    n += text.length;
  }
  return out;
}
// Each corpus is built only when its test runs, so a run that skips these tests builds nothing
const prose = () => {
  const all: string[] = [];
  for (let seed = 1; all.reduce((n, t) => n + t.length, 0) < 2 * PARSE_CACHE_CHARS; seed += 1) all.push(...texts(synthesise({ turns: 300, seed })));
  return [...new Set(all)];
};
// Dense: about 10,000 characters a block, as the review's case (forty lists of about 10,000 characters)
const KINDS: Record<string, () => string[]> = {
  prose,
  lists: () => corpus((i) => Array.from({ length: 1_000 }, (_, j) => `- i${i}x${j}`).join('\n')),
  tables: () => corpus((i) => ['| a | b | c |', '|---|---|---|', ...Array.from({ length: 600 }, (_, j) => `| ${i} | ${j} | z |`)].join('\n')),
  inline: () => corpus((i) => Array.from({ length: 500 }, (_, j) => `**b${i}** _e${j}_ \`c\``).join(' ')),
};

describe.skipIf(!enabled)('the parse cache’s figures', () => {
  it.each(Object.keys(KINDS))('(a) the heap it retains full at its bounds, on against off: %s', (kind) => {
    const p = processor();
    setParseCache(true);
    const texts = KINDS[kind]!();
    const empty = heap();
    for (const text of texts) p.parse(text);
    const size = parseCacheSize();
    const full = heap();
    setParseCache(false);
    const emptied = heap();
    const retained = full - Math.min(empty, emptied);
    console.log(JSON.stringify({ kind, gc: gc !== undefined, bounds: { chars: PARSE_CACHE_CHARS, objects: PARSE_CACHE_OBJECTS }, kept: size, retainedMiB: MiB(retained), bytesPerObject: Math.round(retained / Math.max(1, size.objects)) }));
    expect(size.chars).toBeLessThanOrEqual(PARSE_CACHE_CHARS);
    expect(size.objects).toBeLessThanOrEqual(PARSE_CACHE_OBJECTS);
    expect(retained).toBeLessThan(10 * 1_048_576);
    setParseCache(true);
  });

  it('(c) short spans cut from long replies, as a folded head caches them: what twenty kept spans retain', () => {
    const p = processor();
    setParseCache(true);
    p.parse('A **warm-up** parse, so the processor\'s own first-use work is not counted.');
    setParseCache(true);
    const before = heap();
    for (let i = 0; i < 20; i += 1) {
      const reply = `reply ${i} `.padEnd(1_000_000, `w${i} `) + `<message>The run ${i} passed: **twelve** of twelve.</message> after`;
      p.parse(reply.slice(reply.indexOf('<message>') + 9, reply.indexOf('</message>')).trim());
    }
    const retained = heap() - before;
    console.log(JSON.stringify({ kind: 'spans of 1 MB replies', kept: parseCacheSize(), retainedMiB: MiB(retained) }));
    expect(retained).toBeLessThan(2 * 1_048_576);
  });

  it('(b) the largest fixture block: the uncached baseline, an enabled miss and a hit', () => {
    const blocks = [...listSyntheticJournals().flatMap((name) => texts(journalToEvents(loadSyntheticJournal(name)))), ...texts(synthesise({ turns: 300, seed: 7 }))];
    const largest = blocks.reduce((a, b) => (b.length > a.length ? b : a));
    const time = (run: () => void, before: () => void = () => {}) => {
      const runs = Array.from({ length: 60 }, () => {
        before();
        const start = performance.now();
        run();
        return performance.now() - start;
      });
      return median(runs.slice(10));
    };
    const p = processor();
    setParseCache(false);
    const uncached = time(() => p.parse(largest));
    setParseCache(true);
    const miss = time(() => p.parse(largest), () => setParseCache(true)); // emptied before each: the text is never kept yet
    p.parse(largest);
    const hit = time(() => p.parse(largest));
    const ms = (v: number) => Math.round(v * 1000) / 1000;
    console.log(JSON.stringify({ chars: largest.length, uncachedMs: ms(uncached), enabledMissMs: ms(miss), hitMs: ms(hit), hitSpeedup: Math.round((uncached / hit) * 10) / 10 }));
    expect(hit).toBeLessThan(uncached);
  });
});

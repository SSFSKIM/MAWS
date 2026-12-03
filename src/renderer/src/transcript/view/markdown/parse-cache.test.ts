// perf-under-load M18 (board 951): a finished block's parse kept across mounts. The plugin wraps the parser of the
// processor it is attached to; these cases attach it to a stand-in processor whose parser counts its calls, so what is
// pinned is the cache's own contract: a hit is an equal tree that shares nothing with the kept one, each processor keeps
// its own entries, the character bound and the per-entry cap hold, the least recently used entry goes first, the switch
// turns it all off, and the parse is timed as `time.markdown.parse`.
import { afterEach, describe, expect, it } from 'vitest';
import { collectCounts } from '@shared/perf/counters';
import { PARSE_CACHE_CHARS, PARSE_CACHE_ENTRY_CHARS, parseCacheSize, remarkParseCache, setParseCache } from './parse-cache';

interface Tree {
  type: string;
  children: { type: string; value: string; position: { start: { offset: number }; end: { offset: number } } }[];
  data?: unknown;
}

// A processor as unified hands it to a plugin at freeze: its parser already set by remark-parse.
function processor(build: (text: string) => Tree = (text) => ({ type: 'root', children: [{ type: 'text', value: text.slice(0, 8), position: { start: { offset: 0 }, end: { offset: text.length } } }] })) {
  const calls: string[] = [];
  // the processor's parser as unified calls it, with the text and its file (unused here)
  const self: { parser: (text: string, file: unknown) => Tree | undefined } = { parser: (text) => (calls.push(text), build(text)) };
  (remarkParseCache as unknown as (this: typeof self) => void).call(self);
  return { parse: (text: string) => self.parser(text, undefined) as Tree, calls };
}

afterEach(() => setParseCache(true)); // on, and empty, for the next case

describe('the parse cache', () => {
  it('answers a repeat with a tree equal to the first but sharing nothing with it or with the kept one', () => {
    setParseCache(true);
    const p = processor();
    const first = p.parse('# a heading');
    const second = p.parse('# a heading');
    expect(p.calls).toEqual(['# a heading']); // parsed once
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.children[0]).not.toBe(first.children[0]);
    expect(second.children[0]!.position.start).not.toBe(first.children[0]!.position.start);
    // a later plugin edits the tree it was given in place: neither the first tree's edit nor the second's reaches a hit
    first.children[0]!.value = 'edited';
    second.children.push({ type: 'text', value: 'added', position: { start: { offset: 0 }, end: { offset: 0 } } });
    const third = p.parse('# a heading');
    expect(third.children).toHaveLength(1);
    expect(third.children[0]!.value).toBe('# a head');
  });

  it('keeps each processor’s entries apart: the same text under another processor is parsed by that one', () => {
    const a = processor();
    const b = processor((text) => ({ type: 'root', children: [{ type: 'text', value: `b:${text}`, position: { start: { offset: 0 }, end: { offset: 0 } } }] }));
    expect(a.parse('same').children[0]!.value).toBe('same');
    expect(b.parse('same').children[0]!.value).toBe('b:same');
    expect(b.parse('same').children[0]!.value).toBe('b:same');
    expect([a.calls, b.calls]).toEqual([['same'], ['same']]);
    expect(parseCacheSize()).toEqual({ entries: 2, chars: 8 });
  });

  it('never holds more than its character bound in all, evicting the least recently used first', () => {
    const p = processor();
    const quarter = (c: string) => c.repeat(PARSE_CACHE_ENTRY_CHARS);
    for (const c of 'abcd') p.parse(quarter(c)); // exactly the bound
    expect(parseCacheSize()).toEqual({ entries: 4, chars: PARSE_CACHE_CHARS });
    p.parse(quarter('a')); // a hit: `a` is now the most recently used, `b` the least
    p.parse(quarter('e')); // one over the bound: `b` goes
    expect(parseCacheSize()).toEqual({ entries: 4, chars: PARSE_CACHE_CHARS });
    p.calls.length = 0;
    for (const c of 'acde') p.parse(quarter(c));
    expect(p.calls).toEqual([]); // all four kept
    p.parse(quarter('b'));
    expect(p.calls).toEqual([quarter('b')]); // `b` was evicted, and is parsed again
    expect(parseCacheSize().chars).toBeLessThanOrEqual(PARSE_CACHE_CHARS);
  });

  it('keeps no text over a quarter of the bound', () => {
    const p = processor();
    const long = 'x'.repeat(PARSE_CACHE_ENTRY_CHARS + 1);
    p.parse(long);
    p.parse(long);
    expect(p.calls).toHaveLength(2);
    expect(parseCacheSize()).toEqual({ entries: 0, chars: 0 });
  });

  it('keeps no tree that is not plain data, since a plain copy of it would not be the parser’s tree', () => {
    class Point { constructor(readonly offset: number) {} }
    const shared = { offset: 0 };
    const odd = processor((text) => ({ type: 'root', children: [], data: text === 'class' ? new Point(1) : { a: shared, b: shared } }));
    for (const text of ['class', 'class', 'shared', 'shared']) odd.parse(text);
    expect(odd.calls).toEqual(['class', 'class', 'shared', 'shared']);
    expect(parseCacheSize().entries).toBe(0);
  });

  it('switched off, parses every time and keeps nothing; switching it empties it', () => {
    const p = processor();
    p.parse('kept');
    expect(parseCacheSize().entries).toBe(1);
    setParseCache(false);
    expect(parseCacheSize()).toEqual({ entries: 0, chars: 0 });
    p.parse('kept');
    p.parse('kept');
    expect(p.calls).toEqual(['kept', 'kept', 'kept']);
    expect(parseCacheSize().entries).toBe(0);
    setParseCache(true);
    p.parse('kept');
    p.parse('kept');
    expect(p.calls).toHaveLength(4);
  });

  it('times every parse it answers as `time.markdown.parse`, on or off, and counts its hits and misses while on', () => {
    const busy = (text: string): Tree => {
      const until = performance.now() + 2;
      while (performance.now() < until); // a parse that takes measurable time
      return { type: 'root', children: [{ type: 'text', value: text, position: { start: { offset: 0 }, end: { offset: text.length } } }] };
    };
    const p = processor(busy);
    const read = collectCounts();
    p.parse('timed');
    p.parse('timed');
    setParseCache(false);
    p.parse('timed');
    const counts = read();
    expect(counts['markdown.cache.miss']?.n).toBe(1);
    expect(counts['markdown.cache.hit']?.n).toBe(1); // the switched-off parse counts neither
    expect(counts['time.markdown.parse']!.n).toBeGreaterThanOrEqual(4); // two real parses of 2 ms, and the hit's copy
  });
});

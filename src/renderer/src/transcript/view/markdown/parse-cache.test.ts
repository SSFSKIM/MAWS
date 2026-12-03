// perf-under-load M18 (board 951): a finished block's parse kept across mounts. The plugin wraps the parser of the
// processor it is attached to; these cases attach it to a stand-in processor whose parser counts its calls, so what is
// pinned is the cache's own contract: a hit is an equal tree that shares nothing with the kept one, each processor keeps
// its own entries, the character bound and the per-entry cap hold, the least recently used entry goes first, the switch
// turns it all off, and the parse is timed as `time.markdown.parse`. Round 1 (the M18 review): the weight bound (objects
// in the kept trees, which is what the heap pays for, beside source characters), and a check that keeps only trees whose
// exact shape a plain copy reproduces, run end to end through a real remark processor.
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { toHtml } from 'hast-util-to-html';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified, type Processor } from 'unified';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectCounts } from '@shared/perf/counters';
import { PARSE_CACHE_CHARS, PARSE_CACHE_DEPTH, PARSE_CACHE_ENTRY_CHARS, PARSE_CACHE_ENTRY_OBJECTS, PARSE_CACHE_OBJECTS, PARSE_MEASURE, parseCacheSize, remarkParseCache, setParseCache } from './parse-cache';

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
    expect(parseCacheSize()).toEqual({ entries: 2, chars: 8, objects: 2 * 6 }); // each tree: the root, its children array, a text node, its position and two points
  });

  it('never holds more than its character bound in all, evicting the least recently used first', () => {
    const p = processor();
    const quarter = (c: string) => c.repeat(PARSE_CACHE_ENTRY_CHARS);
    for (const c of 'abcd') p.parse(quarter(c)); // exactly the bound
    expect(parseCacheSize()).toMatchObject({ entries: 4, chars: PARSE_CACHE_CHARS });
    p.parse(quarter('a')); // a hit: `a` is now the most recently used, `b` the least
    p.parse(quarter('e')); // one over the bound: `b` goes
    expect(parseCacheSize()).toMatchObject({ entries: 4, chars: PARSE_CACHE_CHARS });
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
    expect(parseCacheSize()).toEqual({ entries: 0, chars: 0, objects: 0 });
  });

  // A tree of `n` objects for a short text: a root with n - 2 leaves in its children array
  const heavy = (n: number) => processor((text) => ({ type: 'root', children: Array.from({ length: n - 2 }, () => ({ type: 'x' })) as never, data: undefined, value: text }) as never);

  it('never holds more objects in its trees than its weight bound, however short the texts, evicting the least recently used first', () => {
    const p = heavy(PARSE_CACHE_ENTRY_OBJECTS);
    for (const c of 'abcd') p.parse(c); // four quarter-weight trees: exactly the bound, in four characters
    expect(parseCacheSize()).toEqual({ entries: 4, chars: 4, objects: PARSE_CACHE_OBJECTS });
    p.parse('a'); // a hit: `b` is now the least recently used
    p.parse('e'); // over the weight bound: `b` goes
    expect(parseCacheSize()).toEqual({ entries: 4, chars: 4, objects: PARSE_CACHE_OBJECTS });
    p.calls.length = 0;
    for (const c of 'acdeb') p.parse(c);
    expect(p.calls).toEqual(['b']);
  });

  it('keeps no tree over a quarter of the weight bound', () => {
    const p = heavy(PARSE_CACHE_ENTRY_OBJECTS + 1);
    p.parse('short');
    p.parse('short');
    expect(p.calls).toHaveLength(2);
    expect(parseCacheSize()).toEqual({ entries: 0, chars: 0, objects: 0 });
  });

  // Shapes a plain copy would not reproduce exactly: each must be parsed every time and never kept (fail-closed)
  const node = (extra: (n: Record<string, unknown>) => void) => () => {
    const n: Record<string, unknown> = { type: 'text', value: 'v' };
    extra(n);
    return { type: 'root', children: [n] } as never;
  };
  class Point { constructor(readonly offset: number) {} }
  const shared = { offset: 0 };
  const REJECTED: [string, () => Tree][] = [
    ['an instance of a class', () => ({ type: 'root', children: [], data: new Point(1) })],
    ['an object referenced twice', () => ({ type: 'root', children: [], data: { a: shared, b: shared } })],
    ['a symbol key', node((n) => (n[Symbol('mark') as never] = 1))],
    ['an accessor', node((n) => Object.defineProperty(n, 'value', { get: () => 'v', enumerable: true, configurable: true }))],
    ['a non-enumerable property', node((n) => Object.defineProperty(n, 'hidden', { value: 1, writable: true, configurable: true }))],
    ['a read-only property', node((n) => Object.defineProperty(n, 'value', { writable: false }))],
    ['a frozen node', node((n) => Object.freeze(n))],
    ['an own __proto__ key', node((n) => Object.defineProperty(n, '__proto__', { value: { evil: true }, enumerable: true, writable: true, configurable: true }))],
    ['an object with no prototype', () => ({ type: 'root', children: [Object.assign(Object.create(null), { type: 'text', value: 'v' })] })],
    ['an inherited property', () => ({ type: 'root', children: [Object.setPrototypeOf({ type: 'text' }, { value: 'v' })] })],
    ['a sparse array', () => {
      const children: unknown[] = [];
      children[1] = { type: 'text', value: 'v' }; // index 0 is a hole
      return { type: 'root', children } as never;
    }],
    ['an array whose length is read-only', () => ({ type: 'root', children: Object.defineProperty([{ type: 'text', value: 'v' }], 'length', { writable: false }) })],
    ['an extra property on an array', () => ({ type: 'root', children: Object.assign([{ type: 'text', value: 'v', position: { start: { offset: 0 }, end: { offset: 1 } } }], { extra: 1 }) })],
    ['a function', () => ({ type: 'root', children: [], data: () => 1 })],
    ['a bigint', () => ({ type: 'root', children: [], data: 1n })],
  ];
  it.each(REJECTED)('keeps no tree with %s: it is parsed every time, never a hit, never an entry', (_name, build) => {
    const p = processor(build);
    const read = collectCounts();
    const first = p.parse('odd');
    const second = p.parse('odd');
    const counts = read();
    expect(p.calls).toEqual(['odd', 'odd']);
    expect(counts['markdown.cache.hit']).toBeUndefined();
    expect(parseCacheSize().entries).toBe(0);
    expect(second).not.toBe(first); // each the parser's own tree
  });

  it('a tree it cannot vouch for, through a real remark processor, is parsed every time and draws what it draws uncached', () => {
    // a parser that marks each root with a symbol key, as a plugin attached before the cache might
    const marked = (cache: boolean) => {
      let parses = 0;
      const marking = function (this: Processor) {
        const parse = this.parser!;
        this.parser = (text, file) => {
          parses += 1;
          const tree = parse(text, file);
          (tree as unknown as Record<symbol, number>)[Symbol.for('maws.test')] = 1;
          return tree;
        };
      };
      const full = unified().use(remarkParse).use(marking).use(cache ? [remarkParseCache] : []).use(remarkRehype).freeze();
      return { html: (text: string) => toHtml(full.runSync(full.parse(text)) as never), parses: () => parses };
    };
    const TEXT = '# Title\n\n- one\n- **two**\n\n| a | b |\n| - | - |\n| 1 | 2 |';
    const cached = marked(true);
    const plain = marked(false);
    expect(cached.html(TEXT)).toBe(plain.html(TEXT));
    expect(cached.html(TEXT)).toBe(plain.html(TEXT));
    expect(cached.parses()).toBe(2);
    expect(parseCacheSize().entries).toBe(0);
  });

  it('a tree remark-parse builds is kept, and its hit draws what a fresh parse draws', () => {
    const p = unified().use(remarkParse).use(remarkParseCache).use(remarkRehype).freeze();
    const plain = unified().use(remarkParse).use(remarkRehype).freeze();
    const html = (proc: typeof p, text: string) => toHtml(proc.runSync(proc.parse(text)) as never);
    const TEXT = '# Title\n\n- one\n- **two** [link](https://example.com)\n\n> quote\n\n```ts\nconst a = 1;\n```';
    const read = collectCounts();
    expect(html(p, TEXT)).toBe(html(plain, TEXT));
    expect(html(p, TEXT)).toBe(html(plain, TEXT));
    expect(read()['markdown.cache.hit']?.n).toBe(1);
  });

  // perf-under-load M18's review (board 951): the check and the copy recurse once per level of the tree, so a tree deep
  // enough overflowed the stack after its parse had succeeded and failed the reply. A tree past the depth bound is not
  // kept: it is parsed every time and draws what it draws uncached.
  it('keeps no tree deeper than its depth bound, and never fails the parse of one, however deep', () => {
    // a chain of nested nodes, each a node and its children array: deep enough to overflow a recursive walk
    const chain = (levels: number) => () => {
      let tree: Record<string, unknown> = { type: 'text', value: 'v' };
      for (let i = 0; i < levels; i += 1) tree = { type: 'blockquote', children: [tree] };
      return tree as never;
    };
    const deep = processor(chain(PARSE_CACHE_ENTRY_OBJECTS));
    expect(() => deep.parse('deep')).not.toThrow();
    expect(() => deep.parse('deep')).not.toThrow();
    expect(deep.calls).toEqual(['deep', 'deep']);
    expect(parseCacheSize().entries).toBe(0);
    // at the bound, kept; one level past it, parsed every time (the chain's depth in objects: two a level, and the leaf)
    const levels = Math.floor((PARSE_CACHE_DEPTH - 1) / 2); // 2 * levels + 1 <= the bound < 2 * (levels + 1) + 1
    const at = processor(chain(levels));
    at.parse('at');
    at.parse('at');
    expect(at.calls).toEqual(['at']);
    const past = processor(chain(levels + 1));
    past.parse('past');
    past.parse('past');
    expect(past.calls).toEqual(['past', 'past']);
    expect(parseCacheSize().entries).toBe(1);
  });

  it('a real remark tree past the depth bound draws what it draws uncached, every time', () => {
    const p = unified().use(remarkParse).use(remarkParseCache).use(remarkRehype).freeze();
    const plain = unified().use(remarkParse).use(remarkRehype).freeze();
    const html = (proc: typeof p, text: string) => toHtml(proc.runSync(proc.parse(text)) as never);
    const TEXT = `${'> '.repeat(PARSE_CACHE_DEPTH)}deep **quote**\n\nafter`; // a blockquote is two objects a level, and more
    expect(html(p, TEXT)).toBe(html(plain, TEXT));
    expect(html(p, TEXT)).toBe(html(plain, TEXT));
    expect(parseCacheSize().entries).toBe(0);
    const SHALLOW = `${'> '.repeat(12)}a **quote**`; // a quote nested twelve deep is kept
    expect(html(p, SHALLOW)).toBe(html(plain, SHALLOW));
    expect(parseCacheSize().entries).toBe(1);
  });

  it('switched off, parses every time and keeps nothing; switching it empties it', () => {
    const p = processor();
    p.parse('kept');
    expect(parseCacheSize().entries).toBe(1);
    setParseCache(false);
    expect(parseCacheSize()).toEqual({ entries: 0, chars: 0, objects: 0 });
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

  it('marks each parse as a `performance.measure` span while the probe counts, so a trace places it; nothing otherwise', () => {
    const measure = vi.spyOn(performance, 'measure');
    try {
      const p = processor();
      p.parse('unprobed');
      expect(measure).not.toHaveBeenCalled();
      const read = collectCounts();
      p.parse('probed');
      p.parse('probed'); // a hit is marked too: its copy is the parse's cost now
      read();
      expect(measure.mock.calls.map(([name]) => name)).toEqual([PARSE_MEASURE, PARSE_MEASURE]);
      expect(performance.getEntriesByName(PARSE_MEASURE)).toHaveLength(0); // cleared as made: the page's buffer never grows
    } finally {
      measure.mockRestore();
    }
  });

  it('a kept entry pins none of the larger text its source was cut from', () => {
    // a folded head caches a short span cut from a long reply (`markedSpans`: slice, then trim); V8 makes such a cut a view
    // into the reply's own storage, so a tree or key that keeps the cut keeps the whole reply alive
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const heap = () => {
      gc();
      gc();
      return getHeapStatistics().used_heap_size;
    };
    const p = unified().use(remarkParse).use(remarkParseCache).freeze();
    const before = heap();
    for (let i = 0; i < 20; i += 1) {
      const reply = `reply ${i} `.padEnd(1_000_000, `w${i} `) + `<message>The run ${i} passed: **twelve** of twelve.</message> after`; // 1 MB each
      const span = reply.slice(reply.indexOf('<message>') + 9, reply.indexOf('</message>')).trim();
      p.parse(span);
    }
    const retained = heap() - before;
    expect(parseCacheSize()).toMatchObject({ entries: 20 }); // all twenty kept
    expect(retained).toBeLessThan(2 * 1_048_576); // their own text and trees; pinned, it read about 19 MiB
  });
});

import { createHighlighter, type BundledLanguage } from 'shiki';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { describe, expect, it } from 'vitest';
import { collectCounts } from '@shared/perf/counters';
import { CACHE_CHARACTERS, createTranscriptCodePlugin, LIVE_KEPT, type HighlightResult } from './code-plugin';

const THEMES = ['github-light', 'github-dark'] as const;

function highlight(plugin: ReturnType<typeof createTranscriptCodePlugin>, code: string, language = 'ts'): Promise<HighlightResult> {
  return new Promise((resolve) => {
    const ready = plugin.highlight({ code, language, themes: [...THEMES] }, resolve);
    if (ready) resolve(ready);
  });
}

const text = (result: HighlightResult) => result.tokens.map((line) => line.map((token) => token.content).join('')).join('\n');

// Two blocks of equal length that share their first and last hundred characters: the key @streamdown/code 1.1.1
// uses (language, themes, length, head, tail) cannot tell them apart.
const padding = '// '.padEnd(100, 'x');
const blockA = `${padding}\nconst a = 1;\n${padding}`;
const blockB = `${padding}\nlet  b = 2;;\n${padding}`;

describe('code highlight cache', () => {
  it('highlights two equal-length blocks sharing their first and last hundred characters differently', async () => {
    expect(blockA.length).toBe(blockB.length);
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const a = await highlight(plugin, blockA);
    const b = await highlight(plugin, blockB);
    expect(text(a)).toBe(blockA);
    expect(text(b)).toBe(blockB);
  });

  it('answers synchronously from the cache once a block has been highlighted', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const first = await highlight(plugin, 'const x = 1;');
    expect(plugin.highlight({ code: 'const x = 1;', language: 'ts', themes: [...THEMES] })).toBe(first);
  });

  it('returns null first and calls every waiting callback once the tokens are ready', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const results: HighlightResult[] = [];
    const done = new Promise<void>((resolve) => {
      const waiter = () => (result: HighlightResult) => {
        results.push(result);
        if (results.length === 2) resolve();
      };
      expect(plugin.highlight({ code: 'print(1)', language: 'py', themes: [...THEMES] }, waiter())).toBeNull();
      expect(plugin.highlight({ code: 'print(1)', language: 'py', themes: [...THEMES] }, waiter())).toBeNull();
    });
    await done;
    expect(results[0]).toBe(results[1]);
  });

  it('highlights an unknown language as plain text and resolves aliases', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    expect(plugin.supportsLanguage('sh')).toBe(true);
    expect(plugin.supportsLanguage('not-a-language')).toBe(false);
    const unknown = await highlight(plugin, 'plain words', 'not-a-language');
    expect(text(unknown)).toBe('plain words');
  });
});

// perf-under-load M5a (board 951): a streamed block is tokenized once per line. The highlighter keeps each open stream's
// complete lines with the grammar state after the last of them, and tokenizes only what a request adds past that line.

// Ten languages, each with a construct left open across lines (a comment, a string, an embedded block), so the grammar
// state carried from one line to the next is what decides the colours.
const FIXTURES: Record<string, string> = {
  ts: ['/* a comment', '   over lines */', 'export const greet = (name: string) => `hello ${', '  name', '}, welcome`;', 'const n: number = 42; // done', 'class Box<T> { constructor(private v: T) {} }'].join('\n'),
  tsx: ['export function Card({ title }: { title: string }) {', '  return (', '    <section className="card"', '      data-open={true}>', '      <h2>{title}</h2>', '    </section>', '  );', '}'].join('\n'),
  python: ['def greet(name):', '    """A docstring', '    over two lines."""', "    return f'hello {name}'", '', '@cached', 'class Box:', '    value: int = 3'].join('\n'),
  rust: ['/* outer /* nested */ still', '   a comment */', 'fn main() {', '    let raw = r#"line one', '    line two"#;', '    println!("{}", raw);', '}'].join('\n'),
  go: ['package main', '', 'import "fmt"', '', 'var text = `raw', 'string over', 'lines`', '', 'func main() { fmt.Println(text) }'].join('\n'),
  json: ['{', '  "name": "maws",', '  "nested": {', '    "list": [1, 2.5, true, null],', '    "text": "a \\"quoted\\" word"', '  }', '}'].join('\n'),
  bash: ['cat <<EOF > out.txt', 'line one $HOME', 'line two', 'EOF', 'for i in $(seq 1 3); do', '  echo "row $i"', 'done | wc -l'].join('\n'),
  html: ['<!-- a comment', '     over lines -->', '<style>', '  .card { color: red; }', '</style>', '<script>', '  const x = { a: 1 };', '</script>', '<p class="x">text</p>'].join('\n'),
  css: ['/* a comment', '   over lines */', '.card > h2:hover {', '  color: red;', '  margin: 0 auto;', '}', '@media (min-width: 600px) { .card { display: grid; } }'].join('\n'),
  sql: ['/* report', '   query */', "SELECT name, 'it''s' AS quote", 'FROM sessions', 'WHERE id IN (1, 2, 3)', '  AND note = \'a', 'b\';'].join('\n'),
};
const LANGUAGES = Object.keys(FIXTURES) as BundledLanguage[];

// Today's highlighting, whole block at a time: the reference every streamed answer must equal, colours included.
const reference = createHighlighter({ themes: [...THEMES], langs: [...LANGUAGES, 'markdown'], engine: createJavaScriptRegexEngine({ forgiving: true }) });
async function whole(code: string, language: string) {
  const { tokens, fg, bg, rootStyle } = (await reference).codeToTokens(code, { lang: language as BundledLanguage, themes: { light: THEMES[0], dark: THEMES[1] } });
  return { tokens, fg, bg, rootStyle };
}
const drawn = ({ tokens, fg, bg, rootStyle }: HighlightResult) => ({ tokens, fg, bg, rootStyle });

// The prefixes a block streams through, `size(n)` characters a delta.
function deltas(code: string, size: (n: number) => number): string[] {
  const out: string[] = [];
  for (let at = 0, n = 0; at < code.length; n += 1) {
    at = Math.min(code.length, at + size(n));
    out.push(code.slice(0, at));
  }
  return out;
}
const lineCount = (code: string) => code.split('\n').length;

// The lines one request tokenized, from the probe's counter.
async function counted(plugin: ReturnType<typeof createTranscriptCodePlugin>, code: string, language: string): Promise<{ result: HighlightResult; lines: number }> {
  const stop = collectCounts();
  const result = await highlight(plugin, code, language);
  return { result, lines: stop()['highlight.lines']?.n ?? 0 };
}

describe('the streaming block highlights incrementally (perf-under-load M5a)', () => {
  it('answers every prefix of a streamed block in ten languages exactly as the whole block highlights, at 8 characters a delta and at uneven ones', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    for (const language of LANGUAGES) {
      for (const size of [() => 8, (n: number) => 1 + ((n * 7) % 13)]) {
        for (const code of deltas(FIXTURES[language], size)) expect(drawn(await highlight(plugin, code, language)), `${language}: ${JSON.stringify(code.slice(-24))}`).toEqual(await whole(code, language));
      }
    }
  });

  it('answers a block cut mid-line inside an open construct as the whole block, and the same text in another language by that language', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const code = FIXTURES.ts.slice(0, FIXTURES.ts.indexOf('name\n') + 2); // inside the template literal's interpolation, mid-line
    for (const prefix of deltas(code, () => 8)) await highlight(plugin, prefix, 'ts');
    expect(drawn(await highlight(plugin, code, 'ts'))).toEqual(await whole(code, 'ts'));
    // the info string changes the block's language: a kept stream of one language never answers another
    const python = `${code}\nx = 1`;
    expect(drawn(await highlight(plugin, python, 'python'))).toEqual(await whole(python, 'python'));
    const tsx = `${code}\n<p/>`;
    expect(drawn(await highlight(plugin, tsx, 'tsx'))).toEqual(await whole(tsx, 'tsx'));
  });

  it('tokenizes no more lines per delta than the delta completed, plus the open line, over a 150-line fence', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const fence = Array.from({ length: 150 }, (_, i) => `export const line${i} = { value: ${i}, label: 'row ${i}' }; // x`.padEnd(60, 'x')).join('\n');
    let before = '';
    let total = 0;
    const over: string[] = [];
    for (const code of deltas(fence, () => 8)) {
      const { lines } = await counted(plugin, code, 'ts');
      const completed = lineCount(code) - lineCount(before);
      if (lines > completed + 1) over.push(`${lines} lines for a delta completing ${completed}, at ${code.length}`);
      total += lines;
      before = code;
    }
    expect(over).toEqual([]);
    expect(total).toBeLessThanOrEqual(150 + deltas(fence, () => 8).length);
  });

  it('answers the fence closing (its code back to a line boundary) from the kept lines, tokenizing nothing', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const body = FIXTURES.go;
    for (const code of deltas(`${body}\n\``, () => 8)) await highlight(plugin, code, 'go');
    await highlight(plugin, `${body}\n\`\``, 'go');
    const streams = plugin.cached().streams;
    const { result, lines } = await counted(plugin, body, 'go'); // the closing fence arrived: Streamdown strips it
    expect(drawn(result)).toEqual(await whole(body, 'go'));
    expect(lines).toBe(0);
    expect(plugin.cached().streams).toBe(streams - 1); // the block is done: its kept state goes, its tokens stay cached
    expect(plugin.highlight({ code: body, language: 'go', themes: [...THEMES] })).toBe(result);
  });

  // perf-under-load M5a's review (board 951): a large delta that completes many lines keeps the grammar state only after
  // the last of them. When the fence then closes, every line it asks for is a kept line, so nothing is tokenized again,
  // however sparse the kept states are.
  it('answers the fence closing after one large delta from the kept lines, tokenizing nothing', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const body = Array.from({ length: 40 }, (_, i) => (i % 9 === 0 ? `/* open ${i}` : i % 9 === 1 ? `   closed ${i} */` : `const v${i} = \`t${i}\`;`)).join('\n');
    const cut = body.indexOf('\n', body.indexOf('\n') + 1) + 4; // two lines and a piece of the third
    await highlight(plugin, body.slice(0, cut), 'ts');
    await highlight(plugin, body.slice(0, cut + 1), 'ts'); // the fence streams: it is live
    await highlight(plugin, `${body}\n\`\``, 'ts'); // the rest of the block in one delta, ending in two closing backticks
    const { result, lines } = await counted(plugin, body, 'ts'); // the closing fence arrived: Streamdown strips it
    expect(drawn(result)).toEqual(await whole(body, 'ts'));
    expect(lines).toBe(0);
    expect(plugin.cached().streams).toBe(0);
  });

  it('keeps one cache entry for a streaming block, so a 500-line block leaves other blocks cached and the cache under its character bound', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const other = await highlight(plugin, 'const kept = true;', 'ts');
    const fence = Array.from({ length: 500 }, (_, i) => `row ${i}: ${'word '.repeat(10)}`).join('\n');
    let most = 0;
    for (const code of deltas(fence, () => 64)) {
      await highlight(plugin, code, 'text');
      most = Math.max(most, plugin.cached().characters);
    }
    expect(most).toBeLessThanOrEqual(CACHE_CHARACTERS);
    expect(most).toBeLessThan(2 * fence.length + 1_000); // the block's latest answer, its kept lines and the other block: no prefixes
    expect(plugin.highlight({ code: 'const kept = true;', language: 'ts', themes: [...THEMES] })).toBe(other);
  });

  it('bounds the cache by characters, evicting the oldest blocks first', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const block = (i: number) => `${i}\n${'plain words '.repeat(10_000)}`; // about 120,000 characters each
    for (let i = 0; i < 12; i += 1) await highlight(plugin, block(i), 'text');
    expect(plugin.cached().characters).toBeLessThanOrEqual(CACHE_CHARACTERS);
    expect(plugin.highlight({ code: block(0), language: 'text', themes: [...THEMES] })).toBeNull();
    expect(plugin.highlight({ code: block(11), language: 'text', themes: [...THEMES] })).not.toBeNull();
  });
});

// perf-under-load M5a review round 1 (board 951): what is reused is checked line by line, finished blocks never take a
// live stream's place, and the budget counts what the streams keep.
describe('what the highlighter keeps (perf-under-load M5a, review round 1)', () => {
  it('answers a CRLF fence closing onto a line ending in a lone CR as the whole block does', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const body = 'hello\r\n---\r\n\r\n';
    for (const code of deltas(`${body}\``, () => 2)) expect(drawn(await highlight(plugin, code, 'md')), JSON.stringify(code)).toEqual(await whole(code, 'markdown'));
    const close = 'hello\r\n---\r'; // Streamdown's request once the closer arrives: the code up to the fence, its last "\n" dropped
    expect(drawn(await highlight(plugin, close, 'md'))).toEqual(await whole(close, 'markdown'));
  });

  it('answers a block whose finished line changed as the whole block does, tokenizing from that line', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const lines = FIXTURES.ts.split('\n');
    for (const code of deltas(FIXTURES.ts, () => 8)) await highlight(plugin, code, 'ts');
    const edited = [...lines.slice(0, 2), 'const changed = "a string /* not a comment";', ...lines.slice(3)].join('\n');
    const { result, lines: tokenized } = await counted(plugin, edited, 'ts');
    expect(drawn(result)).toEqual(await whole(edited, 'ts'));
    expect(tokenized).toBeLessThanOrEqual(lines.length - 2 + 1); // from the changed line on, at most one earlier line
    // the opened comment's colours reach the next line: a commented-out line two
    const commented = [lines[0], 'x /* open', ...lines.slice(2)].join('\n');
    expect(drawn(await highlight(plugin, commented, 'ts'))).toEqual(await whole(commented, 'ts'));
  });

  it('keeps a live fence incremental while finished blocks from history are highlighted between its deltas', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const fence = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;';
    for (const code of deltas(fence, () => 8)) await highlight(plugin, code, 'ts');
    for (let i = 0; i < LIVE_KEPT + 4; i += 1) await highlight(plugin, `// history ${i}\nconst h${i} = ${i};\nexport { h${i} };`, 'ts');
    const { result, lines } = await counted(plugin, `${fence}x`, 'ts');
    expect(lines).toBe(1); // the open line alone
    expect(drawn(result)).toEqual(await whole(`${fence}x`, 'ts'));
    // interleaved one by one, as a tab switch while it streams draws them
    let code = `${fence}x`;
    for (let i = 0; i < 6; i += 1) {
      await highlight(plugin, `// other ${i}\nlet o${i} = ${i};`, 'ts');
      code += i % 2 === 0 ? '\nlet e = 5;' : ' // more';
      const step = await counted(plugin, code, 'ts');
      expect(step.lines, `step ${i}`).toBeLessThanOrEqual(2);
      expect(drawn(step.result)).toEqual(await whole(code, 'ts'));
    }
  });

  it('drops a live stream when its fence closes onto an answer already cached', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const body = 'const a = 1;\nconst b = 2;';
    await highlight(plugin, body, 'ts'); // the same block, already drawn elsewhere
    for (const code of deltas(`${body}\n\`\``, () => 4)) await highlight(plugin, `${code}`, 'ts');
    expect(plugin.cached().streams).toBe(1);
    expect(plugin.highlight({ code: body, language: 'ts', themes: [...THEMES] })).not.toBeNull(); // the cache answers the close
    expect(plugin.cached().streams).toBe(0);
  });

  it('keeps no prefixes of a fence that has no line break yet: 4,000 characters at 8 a delta hold about one answer', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const line = 'plain words '.repeat(400).slice(0, 4_000);
    for (const code of deltas(line, () => 8)) await highlight(plugin, code, 'text');
    expect(plugin.cached().characters).toBeLessThanOrEqual(2 * line.length);
  });

  it('keeps and caches nothing longer than the budget, and counts a live stream’s kept lines within it', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const huge = `${'plain words\n'.repeat(Math.ceil(CACHE_CHARACTERS / 12) + 10)}end`;
    const answer = await highlight(plugin, huge, 'text');
    expect(answer.tokens).toHaveLength(huge.split('\n').length);
    expect(plugin.cached()).toMatchObject({ characters: 0, streams: 0, candidates: 0 });
    // a live stream counts what it keeps: a 300,000-character fence holds its answer and its lines
    const fence = 'row of plain words\n'.repeat(16_000);
    for (let at = 0; at < fence.length; at += 40_000) await highlight(plugin, fence.slice(0, at + 40_000), 'text');
    const { characters, streams } = plugin.cached();
    expect(streams).toBe(1);
    expect(characters).toBeGreaterThanOrEqual(2 * fence.length - 1);
    expect(characters).toBeLessThanOrEqual(CACHE_CHARACTERS);
  });
});

// perf-under-load M5a review round 2 (board 951): a block with very many lines still gets its answer (no per-line array
// is spread into a call, which V8 caps at about 120,000 arguments); and a finished block that happens to extend a kept
// request is a false match the plugin cannot tell apart, which may cost a saving but never a wrong colour.
describe('the highlighter at the edges of what it can infer (perf-under-load M5a, review round 2)', () => {
  it('delivers its answer for a block of 150,000 lines', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const code = 'x\n'.repeat(150_000);
    const answer = await highlight(plugin, code, 'text');
    expect(answer.tokens).toHaveLength(150_001);
  });

  it('answers a history block that falsely extends a kept one as shiki answers the whole block', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    const start = '/* a comment\n   that stays open';
    await highlight(plugin, start, 'ts'); // a block drawn earlier, kept as a candidate
    const history = `${start}\n*/ const after = "a string";\nexport { after };`; // another block that starts with it
    expect(drawn(await highlight(plugin, history, 'ts'))).toEqual(await whole(history, 'ts'));
    // promoted as if it were streaming; a shorter block from history then reads as its fence closing
    const shorter = `${start}\n*/ const after`;
    expect(drawn(await highlight(plugin, shorter, 'ts'))).toEqual(await whole(shorter, 'ts'));
    expect(plugin.cached().streams).toBe(0);
  });
});

// UX wave U3b, landing 2 (acceptance 26; the ruling of 2026-12-04): the idle warm-up's steps make the highlighter real
// blocks use and tokenize short samples on it, and keep nothing: no answer, no live stream, no candidate.
describe('the warm-up target', () => {
  it('makes the highlighter and tokenizes its samples, keeping nothing in any of the three stores', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    await highlight(plugin, 'const kept = 1;', 'ts'); // something cached before, so "unchanged" is not "empty"
    const before = plugin.cached();
    const warm = plugin.warm;
    expect(warm.has('python')).toBe(false);
    warm.create('python');
    expect(warm.has('python')).toBe(true);
    await expect.poll(() => warm.ready('python')).toBe(true);
    for (let n = 0; n < warm.samples('python'); n += 1) warm.sample('python', n);
    expect(warm.samples('python')).toBeGreaterThanOrEqual(3);
    expect(plugin.cached()).toEqual(before);
  });

  it('shares its highlighter with real requests: one a request made is not made again, and a block still answers after warming', async () => {
    const plugin = createTranscriptCodePlugin({ themes: [...THEMES] });
    await highlight(plugin, 'x = 1', 'python');
    expect(plugin.warm.has('python')).toBe(true);
    expect(plugin.warm.ready('python')).toBe(true);
    plugin.warm.create('json');
    await expect.poll(() => plugin.warm.ready('json')).toBe(true);
    plugin.warm.sample('json', 0);
    expect(text(await highlight(plugin, '{"a": 1}', 'json'))).toBe('{"a": 1}');
  });
});

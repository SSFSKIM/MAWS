// scripts/latin1-bundles.ts: the main-process, host and preload bundles' re-print to Latin-1 text keeps every value the
// program computes, and the build fails where it cannot (a tagged template's raw text) or where the re-print was missed.
// Main's minified re-print keeps them too, and its source map leads a stack frame back to the line it came from.
import { SourceMap } from 'node:module';
import { runInNewContext } from 'node:vm';
import type { Rollup } from 'vite';
import { describe, expect, it } from 'vitest';
import { latin1Bundles, minifyToLatin1, toLatin1 } from '../scripts/latin1-bundles';

const ABOVE_LATIN1 = /[\u0100-\uffff]/;

// The program's value before and after the re-print, and the re-print itself
async function both(source: string): Promise<{ before: unknown; after: unknown; printed: string }> {
  const printed = await toLatin1(source);
  return { before: runInNewContext(source), after: runInNewContext(printed), printed };
}

describe('toLatin1', () => {
  it('escapes strings, untagged templates, identifiers and property names, and their values do not change', async () => {
    const { before, after, printed } = await both("const naïveπ = 1; const o = { '‘k’': 'a—b', π: `x — ${naïveπ} 😀`, naïveπ }; [naïveπ, o['‘k’'], o.π, Object.keys(o)]");
    expect(printed).not.toMatch(ABOVE_LATIN1);
    expect(after).toEqual(before);
  });

  it('escapes a regular expression literal’s characters to the same matches, an identity escape and astral characters included', async () => {
    const samples = ['—', '——', 'x—y', '\\u2014', 'u2014', '×', '😀', '\ud83d', '’-', 'ᄀ', 'ᅟ', 'ᄑ', 'Ａ'];
    const literals = ['/[—-―]/', '/\\—/', '/[\\—]/', '/\\\\—/', '/😀/', '/[😀]/u', '/^[\\p{L}]+(?:[’-][\\p{L}]+)*$/u', '/[ᄀ-ᅟ＀-｠]/v', '/(?<名>—)\\k<名>/'];
    for (const literal of literals) {
      const source = `const re = ${literal}; JSON.stringify(${JSON.stringify(samples)}.map((s) => re.test(s)).concat(re.flags))`;
      const { before, after, printed } = await both(source);
      expect(printed, literal).not.toMatch(ABOVE_LATIN1);
      expect(after, literal).toBe(before);
    }
  });

  it('fails, naming the place, on a tagged template whose raw text holds a character above U+00FF, since an escape would change it', async () => {
    await expect(toLatin1('const a = 1;\nconst s = String.raw`a—b`;\n', 'host.js')).rejects.toThrow(/^host\.js:2:\d+: U\+2014 outside a comment or regular expression/);
    await expect(toLatin1('const tag = (s) => s.raw[0];\ntag`→`;\n')).rejects.toThrow(/U\+2192/);
  });
});

describe('minifyToLatin1', () => {
  it('maps a thrown error’s frame in the minified text back to the line and column it was written at, past escaped regular expressions and comments', async () => {
    const source = ['/* a comment — escaped */', 'const dashes = /—+/;', 'function check() {', '  return dashes.test("——") && /\\—/.test("—");', '}', 'function fail() {', "  throw new Error('here');", '}', 'check() && fail();'].join('\n');
    const { code, map } = await minifyToLatin1(source, 'main.js');
    expect(code).not.toMatch(ABOVE_LATIN1);
    let stack = '';
    const runners = Error.prepareStackTrace; // the test runner's, which would rewrite the frame through maps of its own
    Reflect.deleteProperty(Error, 'prepareStackTrace');
    try {
      runInNewContext(code, {}, { filename: 'main.js' });
    } catch (error) {
      stack = String((error as Error).stack); // formatted at its first read
    } finally {
      if (runners !== undefined) Error.prepareStackTrace = runners;
    }
    const [, line, column] = /at fail \(main\.js:(\d+):(\d+)\)/.exec(stack) ?? [];
    expect(Number(line), stack).toBe(1);
    const origin = new SourceMap(JSON.parse(map) as ConstructorParameters<typeof SourceMap>[0]).findOrigin(Number(line), Number(column)) as { lineNumber: number; columnNumber: number };
    expect(origin.lineNumber).toBe(7);
    expect(source.split('\n')[6]!.slice(origin.columnNumber - 1)).toMatch(/^(throw )?new Error\('here'\)/);
  });
});

// The plugin's hook, called as Rollup calls it, with a context whose `error` throws as Rollup's does
const context = { error: (message: string) => { throw new Error(message); } } as unknown as Rollup.PluginContext;
const generateBundle = latin1Bundles().generateBundle as (...args: unknown[]) => unknown;
const chunk = (fileName: string, code: string) => ({ type: 'chunk', fileName, code }) as unknown as Rollup.OutputChunk;
const asset = (fileName: string, source: string | Uint8Array) => ({ type: 'asset', fileName, source }) as unknown as Rollup.OutputAsset;

describe('latin1Bundles', () => {
  it('fails the build when an emitted .js file, chunk or host asset, still holds a character above U+00FF', () => {
    const generate = (bundle: Record<string, Rollup.OutputChunk | Rollup.OutputAsset>) => generateBundle.call(context, {}, bundle);
    expect(() => generate({ 'index.js': chunk('index.js', "'é'"), 'index-host.js': asset('index-host.js', 'x\n\\u2014'), 'notes.txt': asset('notes.txt', '—') })).not.toThrow();
    expect(() => generate({ 'index-host.js': asset('index-host.js', 'x;\n// —') })).toThrow(/^index-host\.js:2:4: a character above U\+00FF survived/);
    expect(() => generate({ 'index-host.js': asset('index-host.js', new TextEncoder().encode('"→"')) })).toThrow(/^index-host\.js:1:2: /);
    expect(() => generate({ 'chunks/a.js': chunk('chunks/a.js', '"→"') })).toThrow(/^chunks\/a\.js:1:2: /);
  });
});

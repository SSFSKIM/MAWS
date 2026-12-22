// Main-process, host and preload bundles as Latin-1 text. Node keeps every loaded file's source in the heap for V8's
// lazy compilation, and one character above U+00FF anywhere in a file (a log line's ’, a comment's —) makes V8 hold the
// whole file at two bytes a character: the engine host's 4.5 M characters are 9 MB as UTF-16, 4.5 MB as Latin-1.
//
// esbuild re-prints a file holding such a character with `charset: 'ascii'`, which escapes it wherever an escape means
// the same thing: strings, untagged templates, identifiers. It leaves three places verbatim, and acorn's parse of the
// re-print finds each: comments, written out as `\uXXXX` text (inert there); regular expression literals, where
// `\uXXXX` matches the same code unit (`\` before the character, an identity escape, folds into it); and tagged
// templates (`String.raw` among them), whose raw text an escape would change, so one there fails the build, as does
// any character found anywhere else. The output plugin re-prints each chunk and fails the build if any emitted `.js`
// file, a `?modulePath` host's included, still holds a character above U+00FF.
//
// With `minify` (main's build; acceptance 14), every chunk is re-printed, and with esbuild's `minifyWhitespace` too: V8
// holds comments and indentation as source like the rest. Names and syntax are kept, so a stack trace names the same
// functions, and the re-print's source map goes to Rollup, which chains it to the sources: a minified file's frame is
// read through the `.map` beside it (scripts/map-stack.mjs). The escapes made after the re-print move the map's columns
// with them. (esbuild's `lineLimit` is not used: it breaks a string with a line continuation, which splits the chunk
// hash placeholders Rollup replaces after this hook.)
import { parse, type Options, type Token } from 'acorn';
import { transform } from 'esbuild';
import type { Rollup } from 'vite';

const ABOVE_LATIN1 = /[\u0100-\uffff]/;
const ABOVE_LATIN1_ALL = /[\u0100-\uffff]/g;

const escape = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

// Line and column (1-based) of an offset, for an error that names the place
function where(code: string, at: number): string {
  const before = code.slice(0, at);
  const line = before.split('\n').length;
  return `${line}:${at - before.lastIndexOf('\n')}`;
}

// The ranges of a program's comments and regular expression literals, sorted by start
function inertRanges(code: string): { comments: [number, number][]; regexps: [number, number][] } {
  const comments: [number, number][] = [];
  const regexps: [number, number][] = [];
  const options: Options = {
    ecmaVersion: 'latest',
    allowHashBang: true,
    allowReturnOutsideFunction: true,
    onComment: (_block: boolean, _text: string, start: number, end: number) => comments.push([start, end]),
    onToken: (token: Token) => {
      if (token.type.label === 'regexp') regexps.push([token.start, token.end]);
    },
  };
  try {
    parse(code, { ...options, sourceType: 'script' });
  } catch {
    comments.length = 0;
    regexps.length = 0;
    parse(code, { ...options, sourceType: 'module' });
  }
  return { comments, regexps };
}

function within(ranges: [number, number][], at: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = ranges[mid];
    if (at < start) hi = mid - 1;
    else if (at >= end) lo = mid + 1;
    else return true;
  }
  return false;
}

// On 0-based `line` of the re-print, every column from `from` on stands `delta` characters further along after the escapes
type Move = { line: number; from: number; delta: number };

// The re-print with what esbuild left above U+00FF escaped (see the header), and the moves the escapes made; throws,
// naming the place, where an escape would change the program
function escapeResidue(printed: string, name: string): { code: string; moves: Move[] } {
  if (!ABOVE_LATIN1.test(printed)) return { code: printed, moves: [] };
  const { comments, regexps } = inertRanges(printed);
  const moves: Move[] = [];
  let out = '';
  let from = 0;
  let line = 0;
  let lineStart = 0;
  for (const match of printed.matchAll(ABOVE_LATIN1_ALL)) {
    const at = match.index;
    const c = match[0];
    let start = at;
    if (within(regexps, at)) {
      let slashes = 0;
      while (printed[at - 1 - slashes] === '\\') slashes++;
      // An odd run of backslashes ends in an identity escape (`\—`, Annex B), which `\u2014` replaces whole
      if (slashes % 2 === 1) start = at - 1;
    } else if (!within(comments, at)) {
      const shown = JSON.stringify(printed.slice(Math.max(0, at - 40), at + 40));
      throw new Error(`${name}:${where(printed, at)}: U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')} outside a comment or regular expression (a tagged template's raw text?) cannot be escaped without changing the program: ${shown}`);
    }
    out += printed.slice(from, start) + escape(c);
    for (let newline = printed.indexOf('\n', lineStart); newline !== -1 && newline < at; newline = printed.indexOf('\n', newline + 1)) {
      line++;
      lineStart = newline + 1;
    }
    moves.push({ line, from: at + 1 - lineStart, delta: escape(c).length - (at + 1 - start) });
    from = at + 1;
  }
  return { code: out + printed.slice(from), moves };
}

// `code` with no character above U+00FF and the same meaning; throws, naming the place, where that cannot be shown.
// A file already within Latin-1 comes back as it is.
export async function toLatin1(code: string, name = 'bundle'): Promise<string> {
  if (!ABOVE_LATIN1.test(code)) return code;
  const { code: printed } = await transform(code, { loader: 'js', charset: 'ascii', legalComments: 'inline' });
  return escapeResidue(printed, name).code;
}

// `code` minified (whitespace and comments only, legal comments kept) as Latin-1 text with the same meaning, and the
// source map from it to `code`; throws as toLatin1 does
export async function minifyToLatin1(code: string, name = 'bundle'): Promise<{ code: string; map: string }> {
  const { code: printed, map } = await transform(code, { loader: 'js', charset: 'ascii', minifyWhitespace: true, legalComments: 'inline', sourcemap: 'external', sourcefile: name });
  const { code: escaped, moves } = escapeResidue(printed, name);
  return { code: escaped, map: moveColumns(map, moves) };
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// A source map segment's first field (its generated column, relative to the segment before it on the line) and the rest
// of the segment as written: the other fields are relative to the segment before, which no move changes
function readColumn(segment: string): [number, string] {
  let value = 0;
  let scale = 1;
  let i = 0;
  let digit: number;
  do {
    digit = BASE64.indexOf(segment[i++]!);
    value += (digit & 31) * scale;
    scale *= 32;
  } while (digit & 32);
  return [value % 2 === 1 ? -(value - 1) / 2 : value / 2, segment.slice(i)];
}

function writeColumn(value: number): string {
  let rest = value < 0 ? -value * 2 + 1 : value * 2;
  let out = '';
  do {
    const digit = rest % 32;
    rest = Math.floor(rest / 32);
    out += BASE64[rest > 0 ? digit | 32 : digit];
  } while (rest > 0);
  return out;
}

// esbuild's map of the re-print with each segment's generated column moved as the escapes moved the text
function moveColumns(map: string, moves: readonly Move[]): string {
  if (moves.length === 0) return map;
  const parsed = JSON.parse(map) as { mappings: string };
  const lines = parsed.mappings.split(';');
  const byLine = new Map<number, Move[]>();
  for (const move of moves) byLine.set(move.line, [...(byLine.get(move.line) ?? []), move]);
  for (const [line, list] of byLine) {
    let column = 0; // the segment's column in the re-print
    let written = 0; // the column the segment before it was written at
    let next = 0;
    let shift = 0;
    lines[line] = (lines[line] ?? '')
      .split(',')
      .filter(Boolean)
      .map((segment) => {
        const [delta, rest] = readColumn(segment);
        column += delta;
        while (next < list.length && list[next]!.from <= column) shift += list[next++]!.delta;
        const out = writeColumn(column + shift - written) + rest;
        written = column + shift;
        return out;
      })
      .join(',');
  }
  parsed.mappings = lines.join(';');
  return JSON.stringify(parsed);
}

const sourceText = (file: Rollup.OutputChunk | Rollup.OutputAsset): string =>
  file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);

// The output plugin: each chunk re-printed as it renders, and every emitted `.js` file checked as the bundle is written;
// with `minify`, each also minified, and checked to have its source map beside it
export function latin1Bundles({ minify = false }: { minify?: boolean } = {}): Rollup.OutputPlugin {
  return {
    name: 'maws:latin1-bundles',
    renderStart(options) {
      if (minify && !options.sourcemap) this.error('latin1-bundles minifies chunks only with `sourcemap` on: a stack trace from a minified file is read through its map');
      // The plain re-print carries no source map through; none is built where it runs (the preloads)
      if (!minify && options.sourcemap) this.error('latin1-bundles re-prints chunks without chaining source maps unless it minifies; chain them before turning `sourcemap` on');
    },
    async renderChunk(code, chunk) {
      try {
        return minify ? await minifyToLatin1(code, chunk.fileName) : await toLatin1(code, chunk.fileName);
      } catch (error) {
        this.error(error instanceof Error ? error.message : String(error));
      }
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (!file.fileName.endsWith('.js')) continue;
        const text = sourceText(file);
        const at = text.search(ABOVE_LATIN1);
        if (at !== -1) this.error(`${file.fileName}:${where(text, at)}: a character above U+00FF survived the Latin-1 re-print (V8 would hold the whole file at two bytes a character)`);
        if (minify && !(`${file.fileName}.map` in bundle)) this.error(`${file.fileName}: minified, and no ${file.fileName}.map beside it to read its stack traces through`);
      }
    },
  };
}

#!/usr/bin/env node
// A stack trace from main's minified files read back to the sources (acceptance 14: electron.vite.config.ts minifies
// out/main, whitespace and comments only, with a source map beside each file; scripts/latin1-bundles.ts).
//
//   node scripts/map-stack.mjs [--out <the build's out/main>] < stack.txt
//
// Each frame line at `<anything>/out/main/<file>.js:<line>:<column>`, named (`at f (<location>)`) or bare (`at
// <location>`), the path holding spaces or parentheses or not (an installed app's asar, a mawsd release, a checkout),
// has its location written as `<source>:<line>:<column>`, the source relative to the build's root; every other line passes as it is,
// and so does a frame whose file has no map under --out or that the map does not cover. --out names the out/main the
// trace's files came from, by default this checkout's: a rebuild names its files anew, so the maps are the build's own,
// beside its files (an app's, read through its asar by the app's binary run as Node; a mawsd release's).
import { existsSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// A named frame's location runs from the first ` (` to the line's closing paren; a bare one's from `at ` to the end
const NAMED = /^(\s*at .*? \()(.*\/out\/main\/(.+?\.js)):(\d+):(\d+)\)$/;
const BARE = /^(\s*at )(.*\/out\/main\/(.+?\.js)):(\d+):(\d+)$/;

/** `text` with each frame in a file of `outDir` (a build's out/main) written as the source position it came from. */
export function mapStack(text, outDir) {
  const root = resolve(outDir, '..', '..');
  const maps = new Map();
  const mapOf = (file) => {
    if (!maps.has(file)) {
      const path = resolve(outDir, `${file}.map`);
      maps.set(file, existsSync(path) ? new SourceMap(JSON.parse(readFileSync(path, 'utf8'))) : null);
    }
    return maps.get(file);
  };
  return text
    .split('\n')
    .map((frame) => {
      const named = NAMED.exec(frame);
      const [, head, , file, line, column] = named ?? BARE.exec(frame) ?? [];
      const origin = file === undefined ? undefined : mapOf(file)?.findOrigin(Number(line), Number(column));
      if (!origin?.fileName) return frame;
      return `${head}${relative(root, resolve(outDir, dirname(file), origin.fileName))}:${origin.lineNumber}:${origin.columnNumber}${named ? ')' : ''}`;
    })
    .join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--out');
  const outDir = at === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), '../out/main') : resolve(process.argv[at + 1]);
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk; // a pipe's reads, never readFileSync(0)'s EAGAIN on one not yet written
  process.stdout.write(mapStack(text, outDir));
}

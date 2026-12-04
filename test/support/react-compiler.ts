// The React Compiler as the shipped renderer build runs it (electron.vite.config.ts: @vitejs/plugin-react with
// babel-plugin-react-compiler and no options), for the suites that hold what it compiles: test/react-compiler.test.ts
// (named components of named files) and src/renderer/src/perf/compiler-coverage.test.ts (every renderer file).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { LoggerEvent } from 'babel-plugin-react-compiler';

const ROOT = resolve(__dirname, '../..');
// babel as the build loads it, through @vitejs/plugin-react
const babel = createRequire(createRequire(resolve(ROOT, 'package.json')).resolve('@vitejs/plugin-react'))('@babel/core') as typeof import('@babel/core');

/** The compiler's events for one file (relative to the repository root), compiled as plugin-react's transform does. */
export function compilerEvents(file: string): LoggerEvent[] {
  const events: LoggerEvent[] = [];
  const path = resolve(ROOT, file);
  babel.transformSync(readFileSync(path, 'utf8'), {
    babelrc: false,
    configFile: false,
    root: ROOT,
    filename: path,
    code: false,
    parserOpts: { sourceType: 'module', allowAwaitOutsideFunction: true, plugins: ['jsx', 'typescript'] }, // its parser plugins for a .tsx
    // the logger only reports; it changes nothing the compiler does
    plugins: [['babel-plugin-react-compiler', { logger: { logEvent: (_: string | null, event: LoggerEvent) => events.push(event) } }]],
  });
  return events;
}

/** A refusal in words: where, and the compiler's reason; null for an event that refuses nothing. */
export function refusalOf(event: LoggerEvent): string | null {
  const where = 'fnLoc' in event ? `line ${event.fnLoc?.start.line ?? '?'}` : 'the file';
  if (event.kind === 'CompileError') return `${where}: ${event.detail.reason}`;
  if (event.kind === 'CompileSkip') return `${where}: skipped, ${event.reason}`;
  if (event.kind === 'PipelineError') return `${where}: ${String(event.data)}`;
  return null;
}

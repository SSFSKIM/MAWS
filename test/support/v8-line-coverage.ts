// Line coverage of chosen source files over one test file's run, from V8's own block counts through the inspector, for
// a run that needs it without a coverage provider installed (the transcript index's U-3: which branches of the mapping
// and the resolver its differential suite never reaches). Start it before the code under test first runs; the lines it
// answers are the original source's, mapped back through the inline source map the test runner gives each module.
import { Session } from 'node:inspector/promises';

interface Range {
  startOffset: number;
  endOffset: number;
  count: number;
}

export interface FileCoverage {
  file: string;
  lines: number; // lines with code
  reached: number[]; // 1-based lines some mapped piece of code of which ran
  unreached: number[]; // 1-based lines whose every mapped piece of code ran zero times
  // blocks V8 counted zero times (an untaken arm, a branch, a callback) that start on a line some code of which ran:
  // each by its first original line and column, 1-based line, 0-based column
  partial: Array<{ line: number; column: number }>;
}

export async function startLineCoverage(): Promise<{ stop(files: readonly string[]): Promise<FileCoverage[]> }> {
  const session = new Session();
  session.connect();
  const scripts = new Map<string, string>(); // url → script id
  session.on('Debugger.scriptParsed', ({ params }) => scripts.set(params.url, params.scriptId));
  await session.post('Debugger.enable');
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  return {
    async stop(files) {
      const { result } = await session.post('Profiler.takePreciseCoverage');
      const out: FileCoverage[] = [];
      for (const file of files) {
        const script = result.find((entry) => entry.url.includes(file) && !entry.url.includes('.test.'));
        if (script === undefined) throw new Error(`no coverage of ${file} (scripts: ${result.filter((entry) => entry.url.includes(file.split('/').pop()!)).map((entry) => entry.url).join(', ') || 'none by that name'})`);
        const { scriptSource } = await session.post('Debugger.getScriptSource', { scriptId: script.scriptId });
        const inline = /\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/m.exec(scriptSource);
        if (inline === null) throw new Error(`no inline source map for ${file}`);
        const map = JSON.parse(Buffer.from(inline[1]!, 'base64').toString('utf8')) as SourceMap;
        const ranges: Range[] = script.functions.flatMap((fn) => fn.ranges);
        const lineStarts = [0];
        for (let i = 0; i < scriptSource.length; i++) if (scriptSource.charCodeAt(i) === 10) lineStarts.push(i + 1);
        // the count at an offset: the innermost range holding it (V8 lists a function's range before its blocks)
        const countAt = (offset: number): number => {
          let count = -1;
          let width = Infinity;
          for (const range of ranges) {
            if (offset < range.startOffset || offset >= range.endOffset) continue;
            const span = range.endOffset - range.startOffset;
            if (span <= width) {
              width = span;
              count = range.count;
            }
          }
          return count;
        };
        const ran = new Map<number, boolean>(); // original line → whether any of its code ran
        const name = file.split('/').pop()!;
        eachMapping(map, (mapping) => {
          if (mapping.source.split('/').pop() !== name) return;
          const count = countAt(lineStarts[mapping.generatedLine - 1]! + mapping.generatedColumn);
          if (count < 0) return;
          ran.set(mapping.originalLine, (ran.get(mapping.originalLine) ?? false) || count > 0);
        });
        // each zero-count block's start, as the first mapped segment at or after it in the generated code
        const segments: Array<{ offset: number; line: number; column: number }> = [];
        eachMapping(map, (mapping) => {
          if (mapping.source.split('/').pop() === name) segments.push({ offset: lineStarts[mapping.generatedLine - 1]! + mapping.generatedColumn, line: mapping.originalLine, column: mapping.originalColumn });
        });
        segments.sort((a, b) => a.offset - b.offset);
        const partial = new Map<string, { line: number; column: number }>();
        for (const range of ranges) {
          if (range.count !== 0) continue;
          const at = segments.find((segment) => segment.offset >= range.startOffset && segment.offset < range.endOffset);
          if (at === undefined || ran.get(at.line) !== true) continue;
          partial.set(`${at.line}:${at.column}`, { line: at.line, column: at.column });
        }
        out.push({ file, partial: [...partial.values()].sort((a, b) => a.line - b.line || a.column - b.column), lines: ran.size, reached: [...ran].filter(([, any]) => any).map(([line]) => line).sort((a, b) => a - b), unreached: [...ran].filter(([, any]) => !any).map(([line]) => line).sort((a, b) => a - b) });
      }
      await session.post('Profiler.stopPreciseCoverage');
      session.disconnect();
      return out;
    },
  };
}

interface SourceMap {
  sources: string[];
  mappings: string;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Each segment of a source map's mappings that names a source (lines 1-based, columns 0-based), as the format sets out
function eachMapping(map: SourceMap, visit: (mapping: { generatedLine: number; generatedColumn: number; source: string; originalLine: number; originalColumn: number }) => void): void {
  let source = 0;
  let originalLine = 0;
  let originalColumn = 0;
  map.mappings.split(';').forEach((line, index) => {
    let generatedColumn = 0;
    for (const segment of line.split(',')) {
      if (segment === '') continue;
      const fields: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = BASE64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      generatedColumn += fields[0]!;
      if (fields.length < 4) continue;
      source += fields[1]!;
      originalLine += fields[2]!;
      originalColumn += fields[3]!;
      visit({ generatedLine: index + 1, generatedColumn, source: map.sources[source]!, originalLine: originalLine + 1, originalColumn });
    }
  });
}

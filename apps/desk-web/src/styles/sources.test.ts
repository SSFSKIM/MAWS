// The phone's cards draw a session's sheet with MAWS's sheet components as they stand (C6.3; the composite's §6), and
// Tailwind generates only the utility classes of the directories app.css names with `@source`. Every component the sheet
// draws at run time is therefore in such a directory, or its classes are missing on the phone and nothing says so. The
// question sheet's C9 (its MAWS plan's M7, E8): the sheet now draws B7's file part, whose tile for a recording the desk
// cannot read stands on the cards, and the frame part, imported though the desk mounts no frame.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = import.meta.dirname;
const RENDERER = resolve(here, '../../../../src/renderer/src');
const SHEET = join(RENDERER, 'sheet', 'index.ts');

/** The directories app.css names with `@source`, resolved from its own directory. */
function sourced(): string[] {
  const css = readFileSync(join(here, 'app.css'), 'utf8');
  return [...css.matchAll(/^@source\s+"([^"]+)";/gm)].map((match) => resolve(here, match[1]!));
}

/** The specifiers a module imports at run time (`import type` and `import { type … }`-only lines are erased). */
function runtimeImports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers: string[] = [];
  for (const match of source.matchAll(/^\s*(import|export)\s+([^'";]*?)\s*from\s*['"]([^'"]+)['"]/gm)) {
    const clause = match[2]!;
    const typeOnly = /^type\s/.test(clause) || /^\{\s*(type\s+[\w$]+\s*(as\s+[\w$]+\s*)?,?\s*)+\}$/.test(clause);
    if (!typeOnly) specifiers.push(match[3]!);
  }
  for (const match of source.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) specifiers.push(match[1]!);
  for (const match of source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) specifiers.push(match[1]!);
  return specifiers;
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
function resolved(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find(isFile) ?? null;
}

/** The renderer's modules `entry` reaches at run time by relative imports. */
function graph(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const specifier of runtimeImports(file)) {
      if (!specifier.startsWith('.')) continue;
      const next = resolved(file, specifier);
      if (next !== null && next.startsWith(RENDERER + sep)) walk(next);
    }
  };
  walk(entry);
  return seen;
}

describe('the styles of the sheet the cards draw', () => {
  it('are generated for every component the sheet’s components draw at run time', () => {
    const sources = sourced();
    const components = [...graph(SHEET)].filter((file) => file.endsWith('.tsx'));
    expect(components.length, 'the walk reaches the sheet’s components').toBeGreaterThan(10);
    const unscanned = components.filter((file) => !sources.some((dir) => file.startsWith(dir + sep))).map((file) => relative(RENDERER, file));
    expect(unscanned).toEqual([]);
  });

  it('walks run-time imports and passes over type-only ones', () => {
    const files = [...graph(SHEET)].map((file) => relative(RENDERER, file));
    expect(files).toContain(join('attached-files', 'AttachedFile.tsx')); // the file part, drawn for a recording
    expect(files).toContain(join('sheet', 'QuestionCard.tsx'));
    expect(runtimeImports(join(RENDERER, 'sheet', 'host.ts')).filter((specifier) => specifier.includes('attached-files'))).toEqual([]); // its import of the part's host is a type's
  });
});

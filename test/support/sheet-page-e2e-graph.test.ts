// What the sheet page's Playwright runs load (apps/sheet-page/*.config.ts and e2e/*.ts, the live rigs among them) reaches
// no path alias. The page's package is `"type": "module"`, so Playwright loads its configs and tests as ES modules, and a
// module of the repository's root they import (test/support, src/shared, ...) is loaded through Node's CommonJS
// translator, whose require knows no tsconfig `paths`: one `@shared/` import anywhere in that graph stops the run before
// any test, as the Task Board's B8 page rig did on the mini (`Cannot find module '@shared/attached-files/kinds'`, from
// src/shared/task-board/model.ts through test/support/task-notice.ts). No hosted gate loads the live rigs' configs, so
// this walks each graph as its imports name it: relative specifiers followed, a type-only import passed over (the
// transform drops it), every other specifier that is a page alias a failure, named with the chain that reached it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const PAGE = join(ROOT, 'apps/sheet-page');
// the page's own aliases, as its tsconfig (which holds comments, so TypeScript reads it) names them
const ALIASES = Object.keys((ts.readConfigFile(join(PAGE, 'tsconfig.json'), ts.sys.readFile).config as { compilerOptions: { paths: Record<string, string[]> } }).compilerOptions.paths).map((key) => key.replace(/\*$/, ''));

/** The specifiers a module imports or re-exports for their values: a declaration whose every name is a type is passed over. */
export function valueSpecifiers(source: string, fileName: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) continue;
      const named = clause?.namedBindings;
      const onlyTypes = clause !== undefined && clause.name === undefined && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
      if (!onlyTypes) out.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier) && !node.isTypeOnly) {
      out.push(node.moduleSpecifier.text);
    }
  }
  return out;
}

const resolveRelative = (from: string, specifier: string): string | null => {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.mjs`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && !candidate.endsWith('/')) {
      try {
        if (readdirSync(candidate).length >= 0) continue; // a directory
      } catch {
        return candidate;
      }
    }
  }
  return null;
};

/** Each value import of a page alias the graph from `entries` reaches, with the chain of modules that reached it. */
export function aliasImports(entries: readonly string[]): string[] {
  const seen = new Map<string, string[]>();
  const found: string[] = [];
  const queue = entries.map((entry) => ({ file: entry, chain: [relative(ROOT, entry)] }));
  while (queue.length > 0) {
    const { file, chain } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.set(file, chain);
    if (!/\.(m?ts|tsx)$/.test(file)) continue;
    for (const specifier of valueSpecifiers(readFileSync(file, 'utf8'), file)) {
      if (specifier.startsWith('.')) {
        const next = resolveRelative(file, specifier);
        if (next !== null) queue.push({ file: next, chain: [...chain, relative(ROOT, next)] });
      } else if (ALIASES.some((alias) => specifier.startsWith(alias))) {
        found.push(`${specifier} ← ${[...chain].reverse().join(' ← ')}`);
      }
    }
  }
  return found;
}

describe('the sheet page’s Playwright graphs', () => {
  it('reads value imports and passes over type-only ones', () => {
    const source = [
      "import { a } from './a';",
      "import type { B } from '@shared/b';",
      "import { type C, type D } from '@shared/c';",
      "import { type E, f } from '@shared/e';",
      "import * as g from '@shared/g';",
      "export { h } from './h';",
      "export type { I } from '@shared/i';",
    ].join('\n');
    expect(valueSpecifiers(source, 'x.ts')).toEqual(['./a', '@shared/e', '@shared/g', './h']);
  });

  it('knows the page’s aliases from its tsconfig', () => {
    expect(ALIASES).toContain('@shared/');
  });

  it('reach no path alias from any config or e2e module of the page, the live rigs’ among them', () => {
    const entries = [
      ...readdirSync(PAGE).filter((name) => name.endsWith('.config.ts')).map((name) => join(PAGE, name)),
      ...readdirSync(join(PAGE, 'e2e')).filter((name) => /\.(m?ts|tsx)$/.test(name)).map((name) => join(PAGE, 'e2e', name)),
    ];
    expect(entries.map((entry) => relative(PAGE, entry))).toEqual(expect.arrayContaining(['board-live.config.ts', 'e2e/board-live.rig.ts']));
    expect(aliasImports(entries)).toEqual([]);
  });
});

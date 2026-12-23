// What the board's and the sheet's components run imports the protocol package as types alone (the hosted store's H7,
// "Constraints that bind every milestone": docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). The
// components are bundled into the local page, which does not depend on `org-protocol`, and into the hosted page, where
// a change to what it bundles is reviewed as a security change; a value import here would put the package's code in
// both. What a host runs to read a copy (`src/shared/task-board/copied.ts`, `src/shared/sheet/store.ts`, and the store's
// client, `src/shared/store-client/`) may import its values, and is not scanned; a component imports those, and
// `src/shared/task-store/records.ts`, but for a type. As
// tokens-guard scans for a colour, this scans the sources for a value import of any of them.
//
// Nothing either kind reaches, through any chain of imports and by type alike, names Node's own (`node:*`): a
// browser-only consumer's typecheck (Fleet Web's page) loads every module a type is read from, and fails on a Node
// module it cannot find. The walk starts at the components' sources and the hosts' readers of a copy; a test's own
// support beside them is no root, since no component imports it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');
/** The first kind of module: what a component runs. A path not there yet is a later milestone's (M2's `presses.ts`). */
const COMPONENT_RUN = [
  'src/shared/store-host',
  'src/shared/sheet/store-host.ts',
  'src/shared/task-board/presses.ts',
  'src/renderer/src/task-board',
  'src/renderer/src/sheet',
];
const PROTOCOL = /^org-protocol(\/|$)/;
/** What a host runs, which imports the package's values (or Node's): a component takes a type of them alone. */
const HOST_RUN = ['src/shared/task-board/copied', 'src/shared/sheet/store', 'src/shared/task-store/records', ...['client', 'copy', 'press', 'parts', 'hosts/board', 'hosts/sheet'].map((name) => `src/shared/store-client/${name}`)];

/** Where the browser's graph starts: what a component runs (its directories less their test support, which no
 *  component imports) and a host's readers of a copy, which reach a browser too. */
const BROWSER_ROOTS = [...COMPONENT_RUN, 'src/shared/task-board/copied.ts', 'src/shared/sheet/store.ts', 'src/shared/store-client'];
const NODE = /^node:/;
const ALIASES: Record<string, string> = { '@shared/': 'src/shared/', '@artifacts/': 'src/artifacts/' };

/** A source tree to walk: the repository's files, or a test's own. */
type Tree = { read(path: string): string | null };
const DISK: Tree = { read: (path) => (existsSync(join(ROOT, path)) && statSync(join(ROOT, path)).isFile() ? readFileSync(join(ROOT, path), 'utf8') : null) };

/** The module of `tree` that `specifier` names from `file` (both relative to the root), by an alias or a relative
 *  path; null for a package's or Node's own. */
function moduleAt(tree: Tree, specifier: string, file: string): string | null {
  const alias = Object.keys(ALIASES).find((prefix) => specifier.startsWith(prefix));
  const path = alias !== undefined ? ALIASES[alias]! + specifier.slice(alias.length) : specifier.startsWith('.') ? relative(ROOT, resolve(ROOT, dirname(file), specifier)) : null;
  if (path === null) return null;
  const bare = path.replace(/\.js$/, '');
  return [bare, `${bare}.ts`, `${bare}.tsx`, join(bare, 'index.ts'), join(bare, 'index.tsx')].find((candidate) => /\.tsx?$/.test(candidate) && tree.read(candidate) !== null) ?? null;
}

/** Each module specifier `source` names: an import, an export from, an `import()` and a type's `import('…')`, by kind
 *  or by type alike, with its line. */
function specifiers(source: string, file: string): { specifier: string; line: number }[] {
  const found: { specifier: string; line: number }[] = [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node: ts.Node) => {
    const named =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
            ? node.argument.literal
            : undefined;
    if (named !== undefined && ts.isStringLiteralLike(named)) found.push({ specifier: named.text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Every way from `roots` (files of `tree`) to Node's own, following every specifier by kind or by type through the
 *  tree's modules, each module once: a browser-only typecheck of a root would load the module that names Node's. Each
 *  way is written `root:line -> … -> module:line node:x`. A plain scan of the sources: nothing is typechecked. */
export function nodeReaches(roots: readonly string[], tree: Tree = DISK): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (file: string, way: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const { specifier, line } of specifiers(tree.read(file)!, file)) {
      const here = [...way, `${file}:${line}`];
      if (NODE.test(specifier)) found.push(`${here.join(' -> ')} ${specifier}`);
      const next = moduleAt(tree, specifier, file);
      if (next !== null) walk(next, here);
    }
  };
  for (const root of roots) walk(root, []);
  return found;
}

/** Whether `specifier`, written in `file` (relative to the repository), names the package or a module a host runs. */
function guarded(specifier: string, file: string): boolean {
  if (PROTOCOL.test(specifier)) return true;
  const path = specifier.startsWith('@shared/') ? join('src/shared', specifier.slice('@shared/'.length)) : specifier.startsWith('.') ? relative(ROOT, resolve(ROOT, dirname(file), specifier)) : null;
  return path !== null && HOST_RUN.includes(path.replace(/\.[jt]sx?$/, ''));
}

/** Each import, export or `import()` in `source` of the protocol package or of a module a host runs that is not
 *  `import type` / `export type`. `file` is the source's path from the repository's root. */
export function protocolValueImports(source: string, file = 'src/renderer/src/sheet/inline.ts'): string[] {
  const found: string[] = [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const named = (node: ts.Expression | undefined) => node !== undefined && ts.isStringLiteralLike(node) && guarded(node.text, file);
  const at = (node: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && named(node.moduleSpecifier) && !node.importClause?.isTypeOnly) found.push(at(node));
    else if (ts.isExportDeclaration(node) && named(node.moduleSpecifier) && !node.isTypeOnly) found.push(at(node));
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && named(node.arguments[0])) found.push(at(node));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function sources(path: string): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return sources(child);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [join(ROOT, child)] : [];
  });
}

describe('what a component runs imports org-protocol as types alone', () => {
  it('finds a value import, a mixed one, a re-export, a bare one and a dynamic one', () => {
    const source = [
      "import type { PressFate } from 'org-protocol';",
      "export type { StoreRead } from 'org-protocol';",
      "import { isPressFate } from 'org-protocol';",
      "import { type PressFate as F } from 'org-protocol';",
      "export { PRESS_ENDS } from 'org-protocol';",
      "import 'org-protocol/vectors';",
      "export const load = () => import('org-protocol');",
      "import { other } from 'org-protocolx';",
      'export const later = () => import(`org-protocol`);',
    ].join('\n');
    expect(protocolValueImports(source).map((at) => at.split(':')[1])).toEqual(['3', '4', '5', '6', '7', '9']);
  });

  it('finds a value import of a module a host runs, by its alias or a relative path, and lets its types through', () => {
    const source = [
      "import type { QuestionBody } from '@shared/sheet/store';",
      "import { pressBy } from '@shared/sheet/store';",
      "import { boardOfCopy } from '../../../shared/task-board/copied';",
      "import { taskRecord } from '@shared/task-store/records';",
      "import type { TaskBody } from '../../../shared/task-store/records';",
      "import { sheetTakes } from '@shared/sheet/store-host';",
      "import { pressBy as by } from '@shared/sheet/store.js';",
    ].join('\n');
    expect(protocolValueImports(source).map((at) => at.split(':')[1])).toEqual(['2', '3', '4', '7']);
  });

  it('holds for every source a component runs', () => {
    const files = COMPONENT_RUN.flatMap(sources);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) => protocolValueImports(readFileSync(file, 'utf8'), relative(ROOT, file)));
    expect(found).toEqual([]);
  });
});

describe('what a component or a copy reader runs reaches no module of Node’s, even for a type', () => {
  /** A tree of the test's own sources. */
  const tree = (files: Record<string, string>): Tree => ({ read: (path) => files[path] ?? null });

  it('finds Node’s own through any chain of imports, type re-exports and a type’s `import(…)`, by alias or relative path', () => {
    const files = {
      'src/renderer/src/sheet/root.ts': "export type { Body } from '@shared/guard/barrel';\nexport type Late = import('../../../shared/guard/late').Late;",
      'src/shared/guard/barrel.ts': "export type { Body } from './middle';",
      'src/shared/guard/middle.ts': "import type { Made } from './node-only';\nexport type Body = Made;",
      'src/shared/guard/node-only.ts': "import { createHash } from 'node:crypto';\nexport type Made = ReturnType<typeof createHash>;",
      'src/shared/guard/late.ts': "export type Late = typeof import('node:path');",
    };
    expect(nodeReaches(['src/renderer/src/sheet/root.ts'], tree(files))).toEqual([
      'src/renderer/src/sheet/root.ts:1 -> src/shared/guard/barrel.ts:1 -> src/shared/guard/middle.ts:1 -> src/shared/guard/node-only.ts:1 node:crypto',
      'src/renderer/src/sheet/root.ts:2 -> src/shared/guard/late.ts:1 node:path',
    ]);
  });

  it('lets a Node-only module through that no root reaches, as a test’s fixture beside the components', () => {
    const files = {
      'src/renderer/src/sheet/root.ts': "import type { Clean } from './clean';\nexport type R = Clean;",
      'src/renderer/src/sheet/clean.ts': "export type Clean = { v: 1 };",
      'src/renderer/src/sheet/test-support/fixture.ts': "import { readFileSync } from 'node:fs';\nexport const read = readFileSync;",
    };
    expect(nodeReaches(['src/renderer/src/sheet/root.ts'], tree(files))).toEqual([]);
  });

  it('holds from every root of the browser’s graph: what a component runs and every host’s reader of a copy', () => {
    const roots = BROWSER_ROOTS.flatMap(sources).map((file) => relative(ROOT, file)).filter((file) => !file.split('/').includes('test-support'));
    expect(roots.length).toBeGreaterThan(0);
    expect(nodeReaches(roots)).toEqual([]);
  });
});

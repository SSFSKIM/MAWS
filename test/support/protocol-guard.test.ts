// What the board's and the sheet's components run imports the protocol package as types alone (the hosted store's H7,
// "Constraints that bind every milestone": docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). The
// components are bundled into the local page, which does not depend on `org-protocol`, and into the hosted page, where
// a change to what it bundles is reviewed as a security change; a value import here would put the package's code in
// both. What a host runs to read a copy (`src/shared/task-board/copied.ts`, `src/shared/sheet/store.ts`) may import its
// values, and is not scanned; a component imports those two, and `src/shared/task-store/records.ts`, but for a type. As
// tokens-guard scans for a colour, this scans the sources for a value import of any of them.
//
// Neither kind imports, even for a type, a module that imports Node's own (`node:*`): a browser-only consumer's
// typecheck (Fleet Web's page) loads every module a type is read from, and fails on a Node module it cannot find.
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
const HOST_RUN = ['src/shared/task-board/copied', 'src/shared/sheet/store', 'src/shared/task-store/records'];

/** What a host runs to read a copy, which reaches a browser too: neither it nor a component imports a module of Node's. */
const COPY_READERS = ['src/shared/task-board/copied.ts', 'src/shared/sheet/store.ts'];
const NODE = /^node:/;

/** The repository's module `specifier` names from `file` (both relative to the root), by `@shared` or a relative path. */
function moduleAt(specifier: string, file: string): string | null {
  const path = specifier.startsWith('@shared/') ? join('src/shared', specifier.slice('@shared/'.length)) : specifier.startsWith('.') ? relative(ROOT, resolve(ROOT, dirname(file), specifier)) : null;
  if (path === null) return null;
  const bare = path.replace(/\.js$/, '');
  return [bare, `${bare}.ts`, `${bare}.tsx`, join(bare, 'index.ts'), join(bare, 'index.tsx')].find((candidate) => existsSync(join(ROOT, candidate)) && statSync(join(ROOT, candidate)).isFile()) ?? null;
}

/** Each module specifier `source` imports, exports from or `import()`s, by kind or by type. */
function specifiers(source: string, file: string): { specifier: string; node: ts.Node; sf: ts.SourceFile }[] {
  const found: { specifier: string; node: ts.Node; sf: ts.SourceFile }[] = [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (node: ts.Node) => {
    const named = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    if (named !== undefined && ts.isStringLiteralLike(named)) found.push({ specifier: named.text, node, sf });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Each import in `source`, a type's among them, of Node's own or of a module of the repository that imports Node's
 *  own: a browser-only typecheck of `file` would load it. `file` is the source's path from the repository's root. */
export function nodeReachingImports(source: string, file: string): string[] {
  return specifiers(source, file).flatMap(({ specifier, node, sf }) => {
    const target = NODE.test(specifier) ? null : moduleAt(specifier, file);
    const reaches = NODE.test(specifier) || (target !== null && specifiers(readFileSync(join(ROOT, target), 'utf8'), target).some((entry) => NODE.test(entry.specifier)));
    return reaches ? [`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`] : [];
  });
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
  it('finds a type imported from a module that imports Node’s own, and Node’s own imported directly', () => {
    const source = [
      "import type { TaskBody } from '@shared/task-store/records';",
      "import type { TaskBody as Body } from '@shared/task-store/body';",
      "export type { TaskBody as B } from '../../../shared/task-store/records';",
      "import { readFileSync } from 'node:fs';",
      "import type { PressFate } from 'org-protocol';",
    ].join('\n');
    expect(nodeReachingImports(source, 'src/renderer/src/sheet/inline.ts').map((at) => at.split(':')[1])).toEqual(['1', '3', '4']);
  });

  it('holds for every source a component runs and every host’s reader of a copy', () => {
    const files = [...COMPONENT_RUN, ...COPY_READERS].flatMap(sources);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) => nodeReachingImports(readFileSync(file, 'utf8'), relative(ROOT, file)));
    expect(found).toEqual([]);
  });
});

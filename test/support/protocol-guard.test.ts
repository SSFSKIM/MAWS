// What the board's and the sheet's components run imports the protocol package as types alone (the hosted store's H7,
// "Constraints that bind every milestone": docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). The
// components are bundled into the local page, which does not depend on `org-protocol`, and into the hosted page, where
// a change to what it bundles is reviewed as a security change; a value import here would put the package's code in
// both. What a host runs to read a copy (`src/shared/task-board/copied.ts`, `src/shared/sheet/store.ts`) may import its
// values, and is not scanned. As tokens-guard scans for a colour, this scans the sources for a value import.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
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

/** Each import, export or `import()` of the protocol package in `source` that is not `import type` / `export type`. */
export function protocolValueImports(source: string, file = 'inline.ts'): string[] {
  const found: string[] = [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const named = (node: ts.Expression | undefined) => node !== undefined && ts.isStringLiteral(node) && PROTOCOL.test(node.text);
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
    ].join('\n');
    expect(protocolValueImports(source)).toEqual(['inline.ts:3', 'inline.ts:4', 'inline.ts:5', 'inline.ts:6', 'inline.ts:7']);
  });

  it('holds for every source a component runs', () => {
    const files = COMPONENT_RUN.flatMap(sources);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) => protocolValueImports(readFileSync(file, 'utf8'), relative(ROOT, file)));
    expect(found).toEqual([]);
  });
});

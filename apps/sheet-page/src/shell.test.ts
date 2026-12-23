// The built page's chunks (T28): what the chunk gate lets through is one fetch, since a chunk it asks for imports,
// statically, only chunks the page's own load already fetched (vite.config.ts's `manualChunks`); a static import of any
// other chunk is a request the browser makes past the gate. Built here, unminified and unwritten, with the page's own
// Vite config, and read from the bundle's own graph. The gate itself, over the built page in a browser, is
// e2e/chunks.spec.ts's.
import { resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';

type Built = { output: { type: string; fileName: string; isEntry?: boolean; imports?: string[]; dynamicImports?: string[] }[] };

it('loads no chunk past the gate: every chunk the gate asks for imports, statically, only chunks of the page’s load (T28)', { timeout: 120_000 }, async () => {
  const root = resolve(import.meta.dirname, '..');
  const { output } = (await build({ configFile: resolve(root, 'vite.config.ts'), root, logLevel: 'silent', build: { write: false, emptyOutDir: false, minify: false, cssMinify: false } })) as Built;
  const chunks = new Map(output.filter((file) => file.type === 'chunk').map((chunk) => [chunk.fileName, chunk]));
  const importsOf = (name: string) => chunks.get(name)?.imports ?? [];
  const startup = new Set([...chunks.values()].filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  for (const todo = [...startup]; todo.length > 0; ) for (const next of importsOf(todo.pop()!)) if (!startup.has(next) && startup.add(next)) todo.push(next);
  expect(startup.size).toBeGreaterThan(0);
  const gated = new Set([...chunks.values()].flatMap((chunk) => chunk.dynamicImports ?? []));
  expect(gated.size).toBeGreaterThan(100); // the grammars, the themes, the diagram renderer and its kinds
  const past = [...gated].flatMap((chunk) => importsOf(chunk).filter((name) => !startup.has(name)).map((name) => `${chunk} -> ${name}`));
  expect(past).toEqual([]);
});

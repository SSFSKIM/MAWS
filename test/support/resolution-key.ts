// What a module's transform takes from beside the module, for vitest's module cache (`--fsModuleCache`; the unit gate
// restores one written on master, .github/workflows/unit-transforms.yml). Vitest keys an entry by the module's path and
// text and by its project's config, and forgets the cache when the lockfile changes. A transform also names the file
// each import resolves to, which a file added, removed or renamed next to it changes while its own text stays: `./rows`
// is `rows.ts`, then `rows.tsx` or `rows/index.ts`. So the key also holds, for each relative or aliased path the text
// names, the files that could answer it. A module that globs is never cached: its transform lists every file that matches
// (vitest passes over the untyped `import.meta.glob(` alone, not `import.meta.glob<string>(`). What is left, the tsconfigs
// and the packages' own manifests, is in the key the gate stores the cache under.
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Plugin } from 'vitest/config';

const ROOT = join(__dirname, '../..');
const ALIASES: Record<string, string> = { '@shared/': join(ROOT, 'src/shared'), '@artifacts/': join(ROOT, 'src/artifacts') };
const PATH = /(['"`])((?:\.{1,2}|@shared|@artifacts)\/[^'"`\n?]*|\.{1,2}(?=\1))/g; // `.` and `..` are their folder's index

const listing = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** The files that could answer the paths `source`, the text of the module at `id`, names; false where no key can hold them. */
export function answersTo(id: string, source: string): string | false {
  if (source.includes('import.meta.glob')) return false;
  const named = new Set<string>();
  for (const [, , path] of source.matchAll(PATH)) {
    const alias = Object.keys(ALIASES).find((prefix) => path!.startsWith(prefix));
    named.add(alias ? join(ALIASES[alias]!, path!.slice(alias.length)) : join(dirname(id.split('?')[0]!), path!));
  }
  return [...named]
    .sort()
    .map((target) => {
      const stem = basename(target).replace(/\.[cm]?[jt]sx?$/, '');
      const beside = listing(dirname(target)).filter((name) => name === stem || name.startsWith(`${stem}.`));
      const inside = beside.includes(stem) ? listing(join(dirname(target), stem)).filter((name) => /^(?:index\.|package\.json$)/.test(name)) : [];
      return `${target}:${beside.sort().join()}/${inside.sort().join()}`;
    })
    .join('\n');
}

const keyed = new WeakSet<object>();

/** One key for every project of a run: vitest applies it to them all, whichever project's plugin defines it. */
export const resolutionKey = (): Plugin => ({
  name: 'maws:resolution-key',
  configureVitest({ vitest, defineCacheKeyGenerator }) {
    if (keyed.has(vitest)) return;
    keyed.add(vitest);
    defineCacheKeyGenerator(({ id, sourceCode }) => answersTo(id, sourceCode));
  },
});

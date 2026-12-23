// B-14 and acceptance 7 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): after Stage 2 the whole-log
// follow lives as test support only, and no production module imports it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../..');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'test-support') out.push(...sources(path));
    } else if (/\.(ts|tsx|mts|js|mjs)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

describe("the transcript index's oracle (B-14)", () => {
  it('is imported by no production module', () => {
    const production = sources(join(ROOT, 'src'));
    expect(production.length).toBeGreaterThan(100);
    const importing = production.filter((path) => /oracle-follow/.test(readFileSync(path, 'utf8'))).map((path) => relative(ROOT, path));
    expect(importing).toEqual([]);
  });
});

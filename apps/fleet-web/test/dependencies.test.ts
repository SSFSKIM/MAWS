// What Fleet Web's page may bundle (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md; the composite's V6):
// any code the site's origin serves can press as the owner, so a change to the page's dependencies is reviewed as a
// security change. This list is that review's record: a package added or moved here is a deliberate edit a reviewer
// sees, and never rides in on a lockfile alone. A manifest's range admits a lockfile-only update, so what the lockfile
// resolves each direct dependency to is pinned too: its own version, and its patch where the lockfile applies one.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const REVIEWED = {
  '@noble/hashes': '1.8.0',
  'desk-hub': 'workspace:*',
  'org-protocol': 'workspace:*',
  'radix-ui': '^1.6.7',
  react: '^19.3.0',
  'react-dom': '^19.3.0',
  zod: '^4.6.5',
};

it('declares the dependencies reviewed for the page, and no other', () => {
  const declared = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')) as { dependencies: Record<string, string> };
  expect(declared.dependencies).toEqual(REVIEWED);
});

/** What the lockfile resolves each direct dependency to, reviewed. A workspace package is linked, not resolved. */
const RESOLVED = {
  '@noble/hashes': '1.8.0',
  'desk-hub': 'link:../desk-hub',
  'org-protocol': 'link:../org-protocol',
  'radix-ui': '1.6.7',
  react: '19.3.0',
  'react-dom': '19.3.0',
  zod: '4.6.5+patch_hash=7b44dc4b2ee1051fad3863cb24ed06f60136b807ef6971b77b7d9c533ae559b3',
};

/** `pnpm-lock.yaml`'s `apps/fleet-web` importer's `dependencies`, each as its own version (the peer contexts pnpm
 * appends in parentheses dropped, each peer being pinned by its own entry) with its patch hash where there is one. */
function resolvedDependencies(lockfile: string): Record<string, string> {
  const lines = lockfile.split('\n');
  const start = lines.indexOf('  apps/fleet-web:');
  expect(start).toBeGreaterThan(0);
  const out: Record<string, string> = {};
  let inDependencies = false;
  let name: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break; // the next importer, or the next section
    if (/^ {4}\S/.test(line)) {
      inDependencies = line === '    dependencies:';
      continue;
    }
    if (!inDependencies) continue;
    const entry = /^ {6}'?([^':]+)'?:$/.exec(line);
    if (entry) name = entry[1];
    const version = /^ {8}version: (.+)$/.exec(line);
    if (version && name) {
      const patch = /patch_hash=([0-9a-f]+)/.exec(version[1]);
      out[name] = version[1].split('(')[0] + (patch ? `+patch_hash=${patch[1]}` : '');
    }
  }
  return out;
}

it('resolves each of them, in the lockfile, to the version reviewed', () => {
  const lockfile = readFileSync(resolve(import.meta.dirname, '../../../pnpm-lock.yaml'), 'utf8');
  expect(resolvedDependencies(lockfile)).toEqual(RESOLVED);
});

it('reads a lockfile-only update as a change', () => {
  const lockfile = readFileSync(resolve(import.meta.dirname, '../../../pnpm-lock.yaml'), 'utf8');
  const bumped = lockfile.replace(/(\n {2}apps\/fleet-web:\n[\s\S]*?\n {6}react:\n {8}specifier: \^19\.3\.0\n {8}version: )19\.3\.0/, '$119.4.1');
  expect(bumped).not.toBe(lockfile);
  expect(resolvedDependencies(bumped).react).toBe('19.4.1');
});

// What Fleet Web's page may bundle (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md; the composite's V6):
// any code the site's origin serves can press as the owner, so a change to the page's dependencies is reviewed as a
// security change. This list is that review's record: a package added or moved here is a deliberate edit a reviewer
// sees, and never rides in on a lockfile alone.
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

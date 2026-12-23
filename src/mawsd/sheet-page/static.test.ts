// The bundle's table (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §M; T13): static files are
// served from a table made once, never from a path a requester wrote.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBundle } from './static';

let scratch: string;

beforeEach(() => void (scratch = mkdtempSync(join(tmpdir(), 'maws-sheet-static-'))));
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

describe('readBundle', () => {
  it('is a lookup: no path a requester writes is joined to the directory', async () => {
    const bundle = join(scratch, 'bundle');
    mkdirSync(join(bundle, 'assets'), { recursive: true });
    writeFileSync(join(bundle, 'index.html'), '<!doctype html>');
    writeFileSync(join(scratch, 'secret.js'), 'secret');
    const table = await readBundle(bundle);
    for (const path of ['/../secret.js', '/assets/../../secret.js', '/assets%2F..%2F..%2Fsecret.js', '/%2e%2e/secret.js', '//secret.js', '/assets/', '/assets', '']) expect(table.get(path), path).toBeNull();
  });
});

// Index migration 14 and its staging step (P5 O3-A; docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §2 and §4): the
// browser's tables leave the index, copied first into the browser database's staging tables beside it. The transfer's
// crash cases and the promotion are the browser's suites (src/main/browser/data/index.test.ts); these are the index's
// own: a broken target.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_TABLES, stagingTable } from '@shared/browser/data-schema';
import { tempDir } from '../../../test/support/index-fixture';
import { browserDataBeside } from './browser-staging';
import { Index } from './index';

const STAGING = BROWSER_TABLES.map(stagingTable).sort();

function tables(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
  } finally {
    db.close();
  }
}

describe('index migration 14 (P5 O3-A)', () => {
  let dir: ReturnType<typeof tempDir>;
  let path: string;
  beforeEach(() => {
    dir = tempDir();
    path = join(dir.path, 'index.sqlite');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    dir.dispose();
  });

  it('a browser database SQLite reports as not a database is moved aside, never deleted, and staged afresh', () => {
    const target = browserDataBeside(path);
    new Index(join(dir.path, 'first.sqlite')).close(); // makes <dir>/browser/
    const garbage = 'this is not a database, but it is sixteen bytes and more of text';
    writeFileSync(target, garbage);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const index = new Index(path);
    try {
      expect(index.applied).toContain(14);
    } finally {
      index.close();
    }
    const aside = readdirSync(join(dir.path, 'browser')).filter((name) => /^browser\.sqlite\.broken-\d+$/.test(name));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir.path, 'browser', aside[0]!), 'utf8')).toBe(garbage);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(aside[0]!));
    expect(tables(target)).toEqual(STAGING);
  });
});

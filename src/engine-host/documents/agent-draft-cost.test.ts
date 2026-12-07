// UX wave U10b (M5, the architect's pin of M4's cost; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.1,
// §C.5): what the fence on a deleted artifact and the agent-draft mark's upkeep cost on the path every content row takes.
// Each of their reads is one keyed lookup (a search by the primary key or an index, never a scan of a table), so a change
// that turns either into a scan cannot land silently.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteDocumentStorage } from './storage';

// The statements, as `storage.ts` writes them.
const FENCE = 'SELECT deletedAt FROM artifacts WHERE id = ?';
const MARK_READ = 'SELECT value FROM meta WHERE key = ?';
const NEWEST = 'SELECT MAX(seq) AS s FROM artifact_updates WHERE artifactId IN (?, ?)';

let dir: string;
let storage: SqliteDocumentStorage;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-agent-draft-cost-'));
  storage = SqliteDocumentStorage.open(join(dir, 'store.sqlite'), { log: () => {} });
});
afterEach(() => {
  storage.close();
  rmSync(dir, { recursive: true, force: true });
});

// Each row of the statement's query plan, with every parameter bound to a text.
const plan = (text: string) =>
  (storage.db.prepare(`EXPLAIN QUERY PLAN ${text}`).all(...Array.from(text.matchAll(/\?/g), () => 'x')) as { detail: string }[]).map((row) => row.detail);

describe('the cost of the fence and of the mark’s upkeep', () => {
  it('each read of the fence and of the mark is one keyed lookup, never a scan', () => {
    for (const text of [FENCE, MARK_READ, NEWEST]) {
      const details = plan(text);
      expect(details.length, text).toBeGreaterThan(0);
      for (const detail of details) expect(detail, text).toMatch(/^SEARCH \S+ USING (INTEGER PRIMARY KEY|PRIMARY KEY|(COVERING )?INDEX \S+) \(/);
    }
    expect(plan(FENCE)).toEqual([expect.stringContaining('(id=?)')]);
    expect(plan(MARK_READ)).toEqual([expect.stringContaining('(key=?)')]);
  });
});

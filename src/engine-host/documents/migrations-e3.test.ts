// E3 M1 (docs/doperpowers/plans/2026-10-16-p3-e3-live-datasets.md R1; E's Decision Log 48 (1)): schema 3 of the host's
// artifact store, the query-snapshot retention. `artifact_assets` gains `querySnapshot` (0 or 1, 0 for every existing
// row) and `retiredAt` (null: active); `artifact_query_snapshots` is the bounded per-query membership, its rows tied to
// their asset by a composite foreign key that cascades. H's schema-2 cases stay in migrations.test.ts (bound to V2);
// these run the schema-3 list they were written for (P4-B4's schema 4 is migrations-search.test.ts's).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore, STORE_MIGRATIONS } from './migrations';

const V2 = STORE_MIGRATIONS.slice(0, 2);
const V3 = STORE_MIGRATIONS.slice(0, 3);
let dir: string;
const fresh = () => (dir = mkdtempSync(join(tmpdir(), 'maws-store-e3-')));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const quiet = () => {};
const artifact = "INSERT INTO artifacts (id, kind, title, createdBy, createdAt, updatedAt) VALUES ('a1', 'dashboard', 'Board', 'human', 1, 1)";
const asset = (id: string) => `INSERT INTO artifact_assets (artifactId, assetId, name, mime, size, sha256, createdAt, createdBy) VALUES ('a1', '${id}', '${id}.json', 'application/json', 2, '${id}', 1, 'human')`;

describe('openStore: schema 3 (E3, query snapshot retention)', () => {
  it('upgrades a populated schema-2 store in place: every existing asset ordinary and active, no membership', () => {
    const path = join(fresh(), 'store.sqlite');
    const first = openStore(path, V2, quiet);
    first.db.prepare(artifact).run();
    first.db.prepare(asset('old')).run();
    first.db.prepare("INSERT INTO artifact_connector_grants (artifactId, server, tool, fingerprint, mode, grantedAt) VALUES ('a1', 'fixture', 'rows', 'f1', 'read', 2)").run();
    first.db.close();

    const upgraded = openStore(path, V3, quiet);
    expect(upgraded.applied).toEqual([3]);
    expect(upgraded.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 3 });
    expect(upgraded.db.prepare('SELECT assetId, querySnapshot, retiredAt FROM artifact_assets').all()).toEqual([{ assetId: 'old', querySnapshot: 0, retiredAt: null }]);
    expect(upgraded.db.prepare('SELECT COUNT(*) AS n FROM artifact_query_snapshots').get()).toEqual({ n: 0 });
    expect(upgraded.db.prepare('SELECT server, tool FROM artifact_connector_grants').all()).toEqual([{ server: 'fixture', tool: 'rows' }]);
    upgraded.db.close();
    const again = openStore(path, V3, quiet);
    expect(again.applied).toEqual([]);
    again.db.close();
  });
});

import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore, STORE_MIGRATIONS } from './migrations';

const V1 = STORE_MIGRATIONS.slice(0, 1);

let dir: string;
const fresh = () => (dir = mkdtempSync(join(tmpdir(), 'maws-store-')));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const quiet = () => {};

describe('openStore', () => {
  it('takes back a failing migration whole, leaving the file at its old version', () => {
    const path = join(fresh(), 'store.sqlite');
    openStore(path, V1, quiet).db.close();
    const broken = [...V1, { version: 2, sql: 'CREATE TABLE extra (id TEXT); CREATE TABLE extra (id TEXT);' }];
    expect(() => openStore(path, broken, quiet)).toThrow();
    const reopened = new DatabaseSync(path);
    expect(reopened.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
    expect(reopened.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'extra'").get()).toEqual({ n: 0 });
    reopened.close();
  });

  it('moves a file that is not a database aside and creates a fresh store', () => {
    const path = join(fresh(), 'store.sqlite');
    writeFileSync(path, 'this is not a database, only some text long enough to fill a header');
    const lines: string[] = [];
    const { db, status, applied } = openStore(path, V1, (line) => lines.push(line));
    expect(status).toBe('recovered');
    expect(applied).toEqual([1]);
    expect(readdirSync(dir).some((name) => name.startsWith('store.sqlite.broken-'))).toBe(true);
    expect(lines.join('\n')).toMatch(/moved aside/);
    db.close();
    expect(existsSync(path)).toBe(true);
  });
});

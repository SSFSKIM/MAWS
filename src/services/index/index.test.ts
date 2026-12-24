import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { preAmendmentIndex, summary, tempDir } from '../../../test/support/index-fixture';
import { openDb } from './db';
import { Index } from './index';
import { MIGRATIONS, REPAIRS } from './migrations';

describe('the index opens, migrates and refuses what it cannot own', () => {
  let dir: ReturnType<typeof tempDir>;
  let opened: Index[];
  beforeEach(() => {
    dir = tempDir();
    opened = [];
  });
  afterEach(() => {
    for (const index of opened) index.close();
    dir.dispose();
  });
  const open = (path = join(dir.path, 'index.sqlite')) => {
    const index = new Index(path);
    opened.push(index);
    return index;
  };
  const inspect = (path: string) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((row) => row.name);
      const mode = (db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode;
      return { version, tables, mode };
    } finally {
      db.close();
    }
  };

  // P5 O7 M4 (ADDED_COLUMNS): `launched_by` is added at any version without moving `user_version`, so a file the build
  // before wrote gains it, and the build before (which knows 15) still opens a file this one wrote; a record keeps its
  // `launchedBy` across opens, and one written without it reads none.
  it('adds launched_by to a file at 15 that lacks it, user_version unmoved, and a record keeps its launchedBy', () => {
    const path = join(dir.path, 'index.sqlite');
    const first = open(path);
    const kept = first.sessions.createForLaunch({ directory: '/w', additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null } }).record;
    first.close();
    const raw = new DatabaseSync(path);
    raw.exec('ALTER TABLE sessions DROP COLUMN launched_by'); // the file as the build before leaves it
    raw.close();
    const reopened = open(path);
    expect(reopened.applied).toEqual([]);
    expect(reopened.sessions.get(kept.appId)?.launchedBy).toBeUndefined();
    const launchedBy = { member: 'mem-a', device: 'dev-1', opId: 'op-1', action: { action: 'session.spawn', signature: 'sig' } };
    const spawned = reopened.sessions.createForLaunch({ directory: '/w', additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null }, launchedBy }).record;
    reopened.close();
    expect(inspect(path).version).toBe(15);
    const again = open(path);
    expect(again.applied).toEqual([]);
    expect(again.sessions.get(spawned.appId)?.launchedBy).toEqual(launchedBy);
  });

  // P5 O8 M7b (the architect's ruling on M7b Task 1): a table no earlier build reads is an ADDED_TABLES entry, created with
  // its indexes after the migrations at any version, `user_version` unmoved, so the build before still opens the file
  // (a newer `user_version` would cost a downgraded build its whole index); a file that lacks it gains it, rows elsewhere
  // untouched, and one that holds it keeps its rows
  it('creates each added table and its indexes on any file that lacks it, user_version unmoved, and keeps one it holds', () => {
    const path = join(dir.path, 'index.sqlite');
    const first = open(path);
    const member = 'b'.repeat(32);
    const appId = first.sessions.upsertFromSummary(summary()).record.appId;
    first.sessions.setPinned(appId, true, member);
    first.drafts.set(appId, { doc: null, attachments: [], updatedAt: '2026-11-07T10:00:00.000Z' }, member);
    first.channel.record({ project: 'p', appSessionId: null, engineSessionId: null, lane: 'A', kind: 'message', text: 'kept', at: new Date().toISOString(), src: 'p/w/1' }, Date.now());
    first.close();
    opened.pop();
    expect(inspect(path).version).toBe(15);
    const again = open(path);
    expect(again.applied).toEqual([]);
    expect(again.channel.history({ project: 'p', limit: 10 }, Date.now()).entries.map((entry) => entry.text)).toEqual(['kept']);
    expect(again.sessions.get(appId, member)?.pinned).toBe(true);
    expect(again.drafts.get(appId, member)).not.toBeNull();
    again.close();
    opened.pop();
    const raw = new DatabaseSync(path);
    raw.exec('DROP TABLE channel_entries; DROP TABLE reader_state; DROP TABLE member_drafts'); // the file as the build before leaves it
    raw.close();
    const reopened = open(path);
    expect(reopened.applied).toEqual([]);
    expect(reopened.channel.history({ project: 'p', limit: 10 }, Date.now()).entries).toEqual([]);
    expect(reopened.sessions.get(appId, member)?.pinned).toBe(false);
    expect(reopened.drafts.get(appId, member)).toBeNull();
    expect(reopened.sessions.get(appId)?.appId).toBe(appId); // rows elsewhere untouched
    reopened.close();
    opened.pop();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect((db.prepare("SELECT name FROM sqlite_master WHERE tbl_name = 'channel_entries' ORDER BY name").all() as { name: string }[]).map((row) => row.name)).toEqual(['channel_entries', 'channel_entries_at', 'channel_entries_project_at', 'sqlite_autoindex_channel_entries_1']);
      for (const table of ['reader_state', 'member_drafts']) expect((db.prepare('SELECT name FROM sqlite_master WHERE tbl_name = ? ORDER BY name').all(table) as { name: string }[]).map((row) => row.name)).toEqual([table, `sqlite_autoindex_${table}_1`]); // its primary key
      expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(15);
    } finally {
      db.close();
    }
  });

  // W9 (H2): the branch is the one the transcript's latest record names, `HEAD` being none; the one the row held is not kept
  it('drops the branch a row held once its transcript names none, and takes the next one it names', () => {
    const { sessions } = open();
    const onMain = summary({ gitBranch: 'main' });
    const branchAt = (gitBranch: string | null, hour: number) => sessions.upsertFromSummary({ ...onMain, gitBranch, lastRecordAt: `2026-09-28T${hour}:00:00.000Z` }).record.branch;
    expect([branchAt('main', 10), branchAt('HEAD', 11), branchAt('topic', 12), branchAt(null, 13)]).toEqual(['main', null, 'topic', null]);
  });

  // `sessions.removed_at` was amended into the released v1 entry; a database created before that is at version 3 without
  // it, and every discovery update of an existing record failed with `no such column: removed_at`.
  describe('the schema repair (a released entry amended after some database applied it)', () => {
    afterEach(() => vi.restoreAllMocks());
    const sessionColumns = (path: string) => {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        return (db.prepare('PRAGMA table_info(sessions)').all() as { name: string; type: string; notnull: number }[]).map((c) => [c.name, c.type, c.notnull]);
      } finally {
        db.close();
      }
    };
    it('a pre-amendment database at user_version 3 gains sessions.removed_at on open, and discovery updates its existing records', () => {
      const path = join(dir.path, 'index.sqlite');
      const live = summary();
      const ownerArchived = summary();
      preAmendmentIndex(path, [
        { appId: 'live', sessionId: live.sessionId, archived: 0 },
        { appId: 'owner-archived', sessionId: ownerArchived.sessionId, archived: 1 },
      ]);
      expect(sessionColumns(path).map(([name]) => name)).not.toContain('removed_at');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const index = open(path);
      // E3's migration 4 (and any later entry) is pending on a version-3 database and applies after the repair
      const pending = MIGRATIONS.filter((m) => m.version > 3).map((m) => m.version);
      expect(index.applied).toEqual(pending);
      expect(inspect(path).version).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
      expect(sessionColumns(path)).toContainEqual(['removed_at', 'TEXT', 0]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('sessions.removed_at'));

      const updated = index.sessions.upsertFromSummary({ ...live, lastRecordAt: '2026-09-28T11:00:00.000Z' });
      expect(updated).toMatchObject({ created: false, record: { appId: 'live', archived: false } });
      // a repaired row's mark is null, so the owner's own archive is not taken for the removal's and stays
      expect(index.sessions.upsertFromSummary(ownerArchived).record).toMatchObject({ appId: 'owner-archived', archived: true });
      // and the column carries the removal mark from now on: removed, then back, lifts the removal's archive
      index.sessions.markTranscriptRemoved(live.sessionId);
      expect(index.sessions.upsertFromSummary(live).record).toMatchObject({ appId: 'live', archived: false });
    });

    // A later entry is written against the amended history, so the repair comes first; and it shares the opening
    // transaction, so a pending entry that fails leaves the database as found.
    it('runs before the pending migrations, inside their transaction', () => {
      const path = join(dir.path, 'index.sqlite');
      preAmendmentIndex(path);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const next = MIGRATIONS[MIGRATIONS.length - 1].version + 1; // past every released entry (E4a took 5)
      const pending = MIGRATIONS.filter((m) => m.version > 3).map((m) => m.version);
      const failing = [...MIGRATIONS, { version: next, sql: 'CREATE TABLE later (x); SELECT * FROM no_such_table;' }];
      expect(() => openDb(path, failing, REPAIRS)).toThrow(/no_such_table/);
      expect(sessionColumns(path).map(([name]) => name)).not.toContain('removed_at');
      expect(inspect(path)).toMatchObject({ version: 3, tables: ['attention_items', 'drafts', 'projects', 'replay_fixtures', 'sessions'] });

      const later = [...MIGRATIONS, { version: next, sql: 'CREATE INDEX sessions_removed ON sessions(removed_at);' }];
      const db = openDb(path, later, REPAIRS);
      try {
        expect(db.applied).toEqual([...pending, next]);
        expect(db.get<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = 'sessions_removed'")).toEqual({ n: 1 });
      } finally {
        db.close();
      }
    });
  });

  it('a database at a user_version newer than the app knows opens read-only and is unavailable: nothing reads or writes a schema it does not know', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    // A future version whose sessions table has another shape entirely.
    raw.exec("CREATE TABLE sessions (id INTEGER PRIMARY KEY, blob BLOB); INSERT INTO sessions (blob) VALUES (x'00'); PRAGMA user_version = 99");
    raw.close();

    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const index = open(path);
    expect(index.readOnly).toBe(true);
    expect(index.unavailable).toBe('user_version 99 is newer than this app knows (15)');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('user_version 99'));
    const message = 'index unavailable: user_version 99 is newer than this app knows (15)';
    expect(() => index.sessions.list()).toThrow(message);
    expect(() => index.sessions.get('x' as AppSessionId)).toThrow(message);
    expect(() => index.sessions.setPinned('x' as AppSessionId, true)).toThrow(message);
    expect(() => index.projects.list()).toThrow(message);
    expect(() => index.drafts.get('x' as AppSessionId)).toThrow(message);
    expect(inspect(path).version).toBe(99);
  });

  it('a newer-version database is left exactly as found: its DELETE journal mode kept, no -wal or -shm, the bytes identical', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    raw.exec('CREATE TABLE sessions (id INTEGER PRIMARY KEY); PRAGMA user_version = 99');
    raw.close();
    const before = readFileSync(path);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const index = open(path);
    expect(index.unavailable).not.toBeNull();
    index.close();
    opened.pop();
    expect(readdirSync(dir.path)).toEqual(['index.sqlite']);
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(inspect(path)).toMatchObject({ version: 99, mode: 'delete' });
  });

  // P5 O3-A (the O3 document §2): a run refused the spine opens no file at all, the index's or a new one, and so stages
  // nothing for the browser (§4)
  it('an index refused the spine is unavailable with the reason and never opens its file: an existing file keeps its bytes, an absent one stays absent', () => {
    const path = join(dir.path, 'index.sqlite');
    const reason = 'spine.lock is held by pid 4242 (build 1.0.0 abc)';
    const absent = new Index(path, { refused: reason });
    opened.push(absent);
    expect(absent.unavailable).toBe(reason);
    expect(absent.readOnly).toBe(true);
    expect(() => absent.sessions.list()).toThrow(`index unavailable: ${reason}`);
    expect(readdirSync(dir.path)).toEqual([]);

    open(path).close();
    opened.pop();
    const before = readFileSync(path);
    const refused = new Index(path, { refused: reason });
    opened.push(refused);
    expect(() => refused.projects.list()).toThrow(`index unavailable: ${reason}`);
    refused.close();
    opened.pop();
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(readdirSync(dir.path).sort()).toEqual(['browser', 'index.sqlite']); // the browser's directory from the first open's migration 14
  });

  it('a file SQLite reports as not a database is moved aside as index.sqlite.broken-<epoch>, never deleted, and a fresh index is created', () => {
    const path = join(dir.path, 'index.sqlite');
    const garbage = 'this is not a database, but it is sixteen bytes and more of text';
    writeFileSync(path, garbage);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const index = open(path);
    expect(index.readOnly).toBe(false);
    const aside = readdirSync(dir.path).filter((name) => /^index\.sqlite\.broken-\d+$/.test(name));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir.path, aside[0]), 'utf8')).toBe(garbage);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(aside[0]));
    expect(existsSync(path)).toBe(true);
    expect(inspect(path).version).toBe(MIGRATIONS.length);
  });

  it('a transient failure at open (another connection holds the lock) throws and leaves the file untouched', () => {
    const path = join(dir.path, 'index.sqlite');
    const other = new DatabaseSync(path);
    other.exec('CREATE TABLE held (x); PRAGMA user_version = 1');
    other.exec('BEGIN EXCLUSIVE');
    const before = readFileSync(path);
    try {
      expect(() => open(path)).toThrow(/locked|busy/i);
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
    expect(readdirSync(dir.path).filter((name) => name.includes('broken'))).toEqual([]);
    expect(readFileSync(path).equals(before)).toBe(true);
  }, 10_000);

  it('stamps one revision per committed change, in commit order; a rolled-back transaction consumes none', () => {
    const index = open();
    const stamped: number[] = [];
    index.sessions.onChange((_record, _cause, revision) => stamped.push(revision));
    const before = index.revision;
    const { record } = index.sessions.upsertFromSummary(summary());
    index.sessions.setPinned(record.appId as AppSessionId, true);
    expect(stamped).toEqual([before + 1, before + 2]);
    expect(index.revision).toBe(before + 2);

    expect(() =>
      index.transaction(() => {
        index.sessions.setPinned(record.appId, false);
        index.sessions.upsertFromSummary(summary());
        throw new Error('abandoned');
      }),
    ).toThrow('abandoned');
    expect(index.revision).toBe(before + 2);
    expect(stamped).toHaveLength(2);
  });
});

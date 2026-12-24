import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { preAmendmentIndex, summary, tempDir } from '../../../test/support/index-fixture';
import { openDb } from './db';
import { Index } from './index';
import { ADDED_COLUMNS, ADDED_TABLES, MIGRATIONS, REPAIRS } from './migrations';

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

  // P3-L: version 10's four library tables, the FTS5 table with its five shadow tables; P5 O3-A: no browser table since 14
  it('a fresh index has user_version 15 and the seventeen tables (with AUTOINCREMENT\'s sqlite_sequence and FTS5\'s shadow tables), in WAL mode', () => {
    const path = join(dir.path, 'index.sqlite');
    const index = open(path);
    expect(index.readOnly).toBe(false);
    expect(index.applied).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    expect(MIGRATIONS).toHaveLength(15); // P5 O6 M5: 13; P5 O3-A: 14; search resume: 15
    expect(inspect(path)).toEqual({
      version: 15,
      tables: [
        'attention_items', 'channel_entries' /* P5 O8 M7b: an ADDED_TABLES entry */, 'drafts', 'index_meta' /* the project registry: ADDED_TABLES */,
        'library_artifacts', 'library_links', 'library_spaces', 'library_text', 'library_text_config', 'library_text_content', 'library_text_data', 'library_text_docsize', 'library_text_idx', // P3-L
        'member_drafts' /* P5 O8 M6a: ADDED_TABLES */, 'owner_channel_marks', 'owner_channel_sessions', 'projects', 'reader_state' /* P5 O8 M6a */, 'replay_fixtures', 'session_text', 'session_text_chunks', 'session_text_config', 'session_text_content', 'session_text_data', 'session_text_docsize', 'session_text_idx', 'session_text_state', 'session_continuations' /* board 940: ADDED_TABLES */, 'sessions', 'side_threads', 'sqlite_sequence', 'session_triage', 'triage_handovers' /* the attention sidebar: ADDED_TABLES */,
      ].sort(),
      mode: 'wal',
    });
    // The removal mark was amended into v1 (see the repair cases below for databases created before that).
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const columns = (db.prepare('PRAGMA table_info(sessions)').all() as { name: string; type: string; notnull: number }[]).map((c) => [c.name, c.type, c.notnull]);
      expect(columns).toContainEqual(['removed_at', 'TEXT', 0]);
      expect(columns).toContainEqual(['gateway_routed', 'INTEGER', 0]); // v2: null is unknown
      expect(columns).toContainEqual(['launched_by', 'TEXT', 0]); // P5 O7 M4's added column (ADDED_COLUMNS): null for every session but a remote spawn
      expect(columns).toContainEqual(['gateway_route', 'TEXT', 0]); // P5 O7 M9's (ADDED_COLUMNS): null but on the machine route
      expect(columns).toContainEqual(['gateway_observed', 'TEXT', 0]);
      expect(columns).toContainEqual(['maws_tools', 'TEXT', 0]); // board ticket 421's (ADDED_COLUMNS): null at the full set
      expect(columns).toContainEqual(['described_session_id', 'TEXT', 0]); // board 940's (ADDED_COLUMNS): null but in phase 1
    } finally {
      db.close();
    }
  });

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
    expect(ADDED_TABLES.map((table) => table.table)).toEqual(['channel_entries', 'reader_state', 'member_drafts', 'index_meta', 'session_continuations', 'session_triage', 'triage_handovers']); // P5 O8 M6a: a member's reader state and drafts; the project registry: the index's own facts; board 940: the continuations; the attention sidebar: the person's acts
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

  // P5 O7 M4 (the architect's conditions on ADDED_COLUMNS): the guard iterates the constant itself, so every future entry
  // is held to exist on a fresh file once its migrations have run
  it('a fresh file holds every added column once its migrations have run, user_version at the last migration', () => {
    const path = join(dir.path, 'index.sqlite');
    const index = open(path);
    expect(index.applied).toEqual(MIGRATIONS.map((migration) => migration.version));
    index.close();
    opened.pop();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      for (const { table, column } of ADDED_COLUMNS) {
        const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((info) => info.name);
        expect(columns, `${table}.${column}`).toContain(column);
      }
    } finally {
      db.close();
    }
    expect(inspect(path).version).toBe(MIGRATIONS.length);
  });

  it('adds no column to a file at a newer user_version: it stays read-only and unavailable, its bytes unchanged', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    for (const migration of MIGRATIONS) raw.exec(migration.sql); // the schema as this app knows it, but no added column
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`); // as a newer build leaves it
    raw.close();
    const before = readFileSync(path);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const index = open(path);
    expect(index.readOnly).toBe(true);
    expect(index.unavailable).toBe(`user_version ${MIGRATIONS.length + 1} is newer than this app knows (${MIGRATIONS.length})`);
    index.close();
    opened.pop();
    expect(readFileSync(path).equals(before)).toBe(true);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      for (const { table, column } of ADDED_COLUMNS) {
        const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((info) => info.name);
        expect(columns, `${table}.${column}`).not.toContain(column);
      }
    } finally {
      db.close();
    }
    expect(inspect(path).version).toBe(MIGRATIONS.length + 1);
  });

  it('v2 makes a v1 default routed flag unknown and keeps the ones a verification wrote', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    raw.exec(MIGRATIONS[0].sql);
    raw.exec('PRAGMA user_version = 1');
    const columnsOf = (db: DatabaseSync) => (db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).map((c) => c.name).sort();
    const v1Columns = columnsOf(raw);
    const insert = raw.prepare(
      "INSERT INTO sessions (app_id, directory, gateway_routed, gateway_base_url, created_at, updated_at) VALUES (?, '/w', ?, ?, 't', 't')",
    );
    insert.run('discovered', 1, null); // v1's default for a session found on disk
    insert.run('routed', 1, 'http://127.0.0.1:8641');
    insert.run('direct', 0, null);
    insert.run('mismatch', 0, 'http://127.0.0.1:9999'); // verified, but not through the relay
    raw.exec("UPDATE sessions SET custom_title = 'Kept', pinned = 1, gateway_auto_mode_server = 'enabled', engine_session_id = 'e-routed' WHERE app_id = 'routed'");
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    const routed = (appId: string) => index.sessions.get(appId as AppSessionId)?.gateway.routed;
    expect([routed('discovered'), routed('routed'), routed('direct'), routed('mismatch')]).toEqual([null, true, false, false]);
    // The rebuild touches only the flag: every other column, its values and the project index survive.
    expect(index.sessions.get('routed' as AppSessionId)).toMatchObject({
      engineSessionId: 'e-routed',
      title: { text: 'Kept', source: 'user' },
      pinned: true,
      gateway: { routed: true, baseUrl: 'http://127.0.0.1:8641', autoModeServer: 'enabled' },
    });
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect(columnsOf(db)).toEqual([...v1Columns, 'lineage', 'lineage_source', 'root_uuid', 'transcript_birthtime_ms', 'launched_by', 'gateway_route', 'gateway_observed', 'launch_folder', 'agent_folder', 'maws_tools', 'described_session_id', 'person_facts', 'pull_requests', 'read_ahead'].sort()); // v4 adds four; P5 O7 M4 adds launched_by at any version (ADDED_COLUMNS), P5 O7 M9 the gateway's route and observed, UX wave U8c-2 the record's two facts, board ticket 421 the set of MAWS's tools, board 940 the described transcript, the attention sidebar the facts of the person, the Messages page its marks
      const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sessions'").all() as { name: string }[]).map((i) => i.name);
      expect(indexes).toContain('sessions_project');
    } finally {
      db.close();
    }
  });

  // W9 (H2): `HEAD` and empty are no branch names; rows an earlier summary filled with them are cleared once, and a later
  // summary naming `HEAD` brings back neither them nor a branch the row held before.
  it('v3 clears the HEAD and empty branches earlier summaries stored, and a later HEAD summary stores none', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    raw.exec(MIGRATIONS[0].sql);
    raw.exec(MIGRATIONS[1].sql);
    raw.exec('PRAGMA user_version = 2');
    const insert = raw.prepare('INSERT INTO sessions (app_id, engine_session_id, directory, worktree_path, worktree_branch, branch, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, \'t\', \'t\')');
    const nonRepo = summary({ gitBranch: 'HEAD', directory: '/tmp/not-a-repo' });
    const onMain = summary({ gitBranch: 'main' });
    insert.run('non-repo', nonRepo.sessionId, '/tmp/not-a-repo', null, null, 'HEAD', JSON.stringify(nonRepo));
    insert.run('empty', summary().sessionId, '/w', '/w/.claude/worktrees/x', '', '', null);
    insert.run('on-main', onMain.sessionId, '/w', '/w/.claude/worktrees/y', 'HEAD', 'main', JSON.stringify(onMain));
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    const of = (appId: string) => index.sessions.get(appId as AppSessionId)!;
    expect([of('non-repo').branch, of('empty').branch, of('empty').worktree, of('on-main').branch, of('on-main').worktree]).toEqual([
      null,
      null,
      { path: '/w/.claude/worktrees/x', branch: null },
      'main',
      { path: '/w/.claude/worktrees/y', branch: null },
    ]);
    expect(index.sessions.summaryOf('non-repo' as AppSessionId)?.gitBranch).toBeNull();
    expect(index.sessions.summaryOf('on-main' as AppSessionId)?.gitBranch).toBe('main');

    // the index boundary: a summary still naming HEAD (an older host's, a kept one) stores none, and a row that named a
    // branch does not keep it once the transcript's latest record names HEAD
    expect(index.sessions.upsertFromSummary(nonRepo).record.branch).toBeNull();
    expect(index.sessions.upsertFromSummary({ ...onMain, gitBranch: 'HEAD', lastRecordAt: '2026-09-28T11:00:00.000Z' }).record.branch).toBeNull();
    expect(index.sessions.upsertFromSummary({ ...onMain, gitBranch: 'topic', lastRecordAt: '2026-09-28T12:00:00.000Z' }).record.branch).toBe('topic');
  });

  // E3 (X11, A-16): lineage and the disk signal's columns, the side-thread rows, and one forced re-summarise of every
  // engine transcript so the root uuid and the birth time fill for transcripts already indexed
  it('v4 adds lineage, the root uuid, the birth time and the side-thread table, and forces one re-summarise of engine transcripts', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    for (const migration of MIGRATIONS.slice(0, 3)) raw.exec(migration.sql);
    raw.exec('PRAGMA user_version = 3');
    const insert = raw.prepare("INSERT INTO sessions (app_id, engine_session_id, directory, transcript_path, transcript_size, transcript_mtime_ms, kind, created_at, updated_at) VALUES (?, ?, '/w', ?, ?, ?, ?, 't', 't')");
    insert.run('on-disk', 'e-1', '/cfg/projects/-w/e-1.jsonl', 4096, 1_000, 'engine');
    insert.run('no-transcript', 'e-2', null, null, null, 'engine');
    insert.run('replay', 'e-3', '/fixtures/r.jsonl', 10, 2_000, 'replay');
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const columns = (db.prepare('PRAGMA table_info(sessions)').all() as { name: string; type: string }[]).map((c) => [c.name, c.type]);
      expect(columns).toEqual(expect.arrayContaining([['lineage', 'TEXT'], ['lineage_source', 'TEXT'], ['root_uuid', 'TEXT'], ['transcript_birthtime_ms', 'REAL']]));
      const sideColumns = (db.prepare('PRAGMA table_info(side_threads)').all() as { name: string }[]).map((c) => c.name);
      expect(sideColumns).toEqual(['child_app_id', 'parent_app_id', 'opened_at', 'summarised_at', 'text', 'is_error', 'turns', 'last_turn_event_id']);
      const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((i) => i.name);
      expect(indexes).toEqual(['channel_entries_at', 'channel_entries_project_at' /* P5 O8 M7b: ADDED_TABLES */, 'library_artifacts_updated', 'library_links_session', 'owner_channel_marks_session', 'session_continuations_app', 'session_continuations_successor' /* board 940: ADDED_TABLES */, 'session_text_chunks_app', 'sessions_project', 'sessions_root', 'side_threads_parent']); // P2-C: v8; P3-L: v10; the browser's (v5 to v7) went with their tables at v14 (P5 O3-A)
      const sizes = db.prepare('SELECT app_id, transcript_size, transcript_mtime_ms, lineage, lineage_source FROM sessions ORDER BY app_id').all();
      expect(sizes).toEqual([
        { app_id: 'no-transcript', transcript_size: null, transcript_mtime_ms: null, lineage: null, lineage_source: null },
        { app_id: 'on-disk', transcript_size: 4096, transcript_mtime_ms: -1, lineage: null, lineage_source: null }, // the next sync re-summarises it
        { app_id: 'replay', transcript_size: 10, transcript_mtime_ms: 2_000, lineage: null, lineage_source: null },
      ]);
    } finally {
      db.close();
    }
    // the host is told the on-disk transcript as known with an mtime no file has, so its next scan re-reads it and, the
    // row staying in `known`, still marks it removed when the file went while MAWS was closed (the whole-branch review)
    expect(index.sessions.bindings().find((b) => b.appSessionId === 'on-disk')).toMatchObject({ size: 4096, mtimeMs: -1 });
    expect(index.sessions.get('on-disk' as AppSessionId)!.lineage).toBeNull();
  });

  // P2-C start (2026-10-09): the owner channel's two tables (the P2-C document, §10), added to a version-7 database
  it('v8 adds the owner channel’s session and mark tables beside a v7 database’s rows, each going with its record', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    for (const migration of MIGRATIONS.slice(0, 7)) raw.exec(migration.sql);
    raw.exec('PRAGMA user_version = 7');
    raw.prepare("INSERT INTO sessions (app_id, engine_session_id, directory, kind, created_at, updated_at) VALUES ('kept', 'e-1', '/w', 'engine', 't', 't')").run();
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([8, 9, 10, 11, 12, 13, 14, 15]); // P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    expect(index.sessions.get('kept' as AppSessionId)).not.toBeNull();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(columns('owner_channel_sessions')).toEqual(['app_session_id', 'override', 'enabled_at', 'launch_id', 'launched_at', 'desired', 'recorded', 'appended', 'snapshot_off', 'off_unavailable', 'applied', 'style', 'observed_style', 'style_mismatch', 'advertised']); // UX wave U2b: `advertised` (ADDED_COLUMNS)
      expect(columns('owner_channel_marks')).toEqual(['id', 'app_session_id', 'kind', 'message_uuid', 'block_index', 'span', 'grammar', 'head', 'at', 'item', 'live', 'state', 'answer_text', 'answer_origin', 'answer_members', 'answered_at', 'answer_attempts', 'read_at', 'state_changed_at']);
    } finally {
      db.close();
    }
    index.ownerChannel.setOverride('kept' as AppSessionId, 'off');
    expect(index.ownerChannel.override('kept' as AppSessionId)).toBe('off');
    expect(() => index.ownerChannel.setOverride('kept' as AppSessionId, 'sometimes' as 'off')).toThrow(/CHECK/);
  });
  // P2-C end

  // P2-C2 start (2026-10-13): the supplemented source (the P2 spec's Decision Log 31), a v8 table rebuilt with a wider CHECK
  it('v9 keeps every v8 owner-channel row whole and admits external-style-plus-supplement; the CHECK still refuses an unknown source', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    for (const migration of MIGRATIONS.slice(0, 8)) raw.exec(migration.sql);
    raw.exec('PRAGMA user_version = 8');
    const sources = ['maws-contract', 'external-compatible-style', 'off'];
    const session = raw.prepare("INSERT INTO sessions (app_id, engine_session_id, directory, kind, created_at, updated_at) VALUES (?, ?, '/w', 'engine', 't', 't')");
    const row = raw.prepare(
      'INSERT INTO owner_channel_sessions (app_session_id, override, enabled_at, launch_id, launched_at, desired, recorded, appended, snapshot_off, off_unavailable, applied, style, observed_style, style_mismatch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    sources.forEach((source, k) => {
      session.run(`s-${k}`, `e-${k}`);
      row.run(`s-${k}`, ['inherit', 'on', 'off'][k]!, `2026-10-0${k + 1}T00:00:00.000Z`, `launch-${k}`, `2026-10-1${k}T00:00:00.000Z`, source, ['unrecorded', 'contract:1', 'none'][k]!, k % 2, 1 - (k % 2), k === 2 ? 1 : 0, source, `style-${k}`, k === 1 ? 'other' : null, k === 1 ? 1 : 0);
    });
    session.run('bare', 'e-bare');
    raw.prepare("INSERT INTO owner_channel_sessions (app_session_id) VALUES ('bare')").run(); // the defaults, nothing decided yet
    const dump = (db: DatabaseSync) => db.prepare('SELECT * FROM owner_channel_sessions ORDER BY app_session_id').all();
    const before = dump(raw);
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([9, 10, 11, 12, 13, 14, 15]); // P3-L's 10 follows
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect(dump(db)).toEqual(before.map((row) => ({ ...row, advertised: null }))); // UX wave U2b: the added column, null for every row
      const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'owner_channel_sessions'").get() as { sql: string }).sql;
      expect(sql).toContain('external-style-plus-supplement');
      expect(sql).toContain('REFERENCES sessions(app_id) ON DELETE CASCADE');
      expect((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length).toBe(0);
    } finally {
      db.close();
    }
    const launch = { launchId: 'launch-9', at: '2026-10-13T00:00:00.000Z', laneOn: true, desired: 'external-style-plus-supplement', recorded: 'supplement:1', appended: true, snapshotOff: false, offUnavailable: false, applied: 'external-style-plus-supplement', style: 'doperpowers:to-human' } as const;
    index.ownerChannel.recordLaunch('s-0' as AppSessionId, launch);
    expect(index.ownerChannel.session('s-0' as AppSessionId)).toMatchObject({ desired: 'external-style-plus-supplement', recorded: 'supplement:1', applied: 'external-style-plus-supplement', override: 'inherit' });
    expect(() => index.ownerChannel.recordLaunch('s-1' as AppSessionId, { ...launch, desired: 'something-else' as 'off' })).toThrow(/CHECK/);
  });
  // P2-C2 end

  // P3-L start (2026-10-13): the library's derived tables (the P3-L document, Decision Log 6; X15's slot rule: 10),
  // added to a version-9 database whose rows stay
  it('v10 adds the library’s four tables beside a v9 database’s rows, and the store reads and searches them', () => {
    const path = join(dir.path, 'index.sqlite');
    const raw = new DatabaseSync(path);
    for (const migration of MIGRATIONS.slice(0, 9)) raw.exec(migration.sql);
    raw.exec('PRAGMA user_version = 9');
    raw.prepare("INSERT INTO sessions (app_id, engine_session_id, directory, kind, created_at, updated_at) VALUES ('kept', 'e-1', '/w', 'engine', 't', 't')").run();
    raw.prepare("INSERT INTO owner_channel_sessions (app_session_id, override) VALUES ('kept', 'off')").run();
    raw.close();

    const index = open(path);
    expect(index.applied).toEqual([10, 11, 12, 13, 14, 15]);
    expect(index.sessions.get('kept' as AppSessionId)).not.toBeNull();
    expect(index.ownerChannel.override('kept' as AppSessionId)).toBe('off');
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(columns('library_artifacts')).toEqual([
        'id', 'kind', 'title', 'handle', 'space_id', 'project_id', 'created_by', 'created_at', 'updated_at', 'last_viewed_at', 'pinned',
        'design_system_id', 'linked_path', 'agent_edits_as_suggestions', 'revision', 'last_editor', 'last_edited_at', 'text_revision', 'text_rowid', 'built_in', 'seed_only',
      ]);
      expect(columns('library_links')).toEqual(['artifact_id', 'app_session_id', 'role', 'last_at']);
      expect(columns('library_spaces')).toEqual(['id', 'name', 'linked_dir', 'created_at']);
      expect(columns('library_text')).toEqual(['artifact_id', 'title', 'body']);
    } finally {
      db.close();
    }
    const id = '33333333-3333-4333-8333-333333333333';
    index.library.reconcile({
      artifacts: [{ id, kind: 'html', title: 'Launch notes', createdBy: { kind: 'human' }, createdAt: 1, updatedAt: 2, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 2 }],
      links: [{ artifactId: id, appSessionId: 'kept' as AppSessionId, role: 'created', lastAt: 1 }],
      spaces: [],
    });
    expect(index.library.list({ query: 'launch' }).rows.map((row) => [row.id, row.sessions.map((s) => s.appSessionId)])).toEqual([[id, ['kept']]]);
  });
  // P3-L end

  it('opening it again runs no migration and keeps its rows', () => {
    const path = join(dir.path, 'index.sqlite');
    const first = open(path);
    const { record } = first.sessions.upsertFromSummary(summary());
    first.sessions.setPinned(record.appId, true);
    first.close();
    opened.pop();

    const second = open(path);
    expect(second.applied).toEqual([]);
    expect(second.sessions.get(record.appId)).toMatchObject({ appId: record.appId, pinned: true });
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

    // The owner's archive sheet failed with `no such column: removed_at` (E11's sitting; owner-notes report A): the
    // archive writes the removal mark, so every history that applied v1 before the amendment must be repaired before it
    // runs, whether migrations are pending (3, 4) or not (5, the current version).
    describe.each([3, 4, 5])('an archive on a pre-amendment database carried to user_version %i', (version) => {
      const removedAt = (path: string, appId: string) => {
        const db = new DatabaseSync(path, { readOnly: true });
        try {
          return db.prepare('SELECT archived, removed_at FROM sessions WHERE app_id = ?').get(appId);
        } finally {
          db.close();
        }
      };

      it('archives, clears the removal mark, survives a reopen and the next discovery', () => {
        const path = join(dir.path, 'index.sqlite');
        const live = summary();
        preAmendmentIndex(path, [{ appId: 'live', sessionId: live.sessionId, archived: 0 }], version);
        expect(sessionColumns(path).map(([name]) => name)).not.toContain('removed_at');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const index = open(path);
        expect(index.applied).toEqual(MIGRATIONS.filter((m) => m.version > version).map((m) => m.version));
        expect(warn).toHaveBeenCalledTimes(1); // the repair ran, with or without a pending migration
        const appId = 'live' as AppSessionId;
        expect(index.sessions.update(appId, { archived: true })).toMatchObject({ appId, archived: true });
        expect(removedAt(path, appId)).toEqual({ archived: 1, removed_at: null });
        index.close();
        opened.pop();

        const again = open(path);
        expect(again.applied).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1); // nothing left to repair
        expect(again.sessions.get(appId)).toMatchObject({ archived: true });
        // the owner's archive is not the removal's: discovery seeing the transcript again leaves it archived
        expect(again.sessions.upsertFromSummary({ ...live, lastRecordAt: '2026-10-08T09:00:00.000Z' }).record).toMatchObject({ appId, archived: true });
        expect(again.sessions.update(appId, { archived: false })).toMatchObject({ archived: false });
      });
    });

    it('a fresh database, created with the column, is unchanged by the repair on this open or the next', () => {
      const path = join(dir.path, 'index.sqlite');
      const reference = join(dir.path, 'reference.sqlite');
      const raw = new DatabaseSync(reference);
      for (const migration of MIGRATIONS) raw.exec(migration.sql);
      for (const { sql } of ADDED_TABLES) raw.exec(sql);
      for (const { table, column, definition } of ADDED_COLUMNS) raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); // P5 O7 M4
      raw.close();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      open(path).close();
      opened.pop();
      expect(sessionColumns(path)).toEqual(sessionColumns(reference));
      expect(open(path).applied).toEqual([]);
      expect(sessionColumns(path)).toEqual(sessionColumns(reference));
      expect(warn).not.toHaveBeenCalled();
    });

    it('the repair is idempotent: a second open of the repaired database adds nothing and logs nothing', () => {
      const path = join(dir.path, 'index.sqlite');
      preAmendmentIndex(path);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      open(path).close();
      opened.pop();
      const repaired = sessionColumns(path);
      expect(warn).toHaveBeenCalledTimes(1);

      open(path);
      expect(sessionColumns(path)).toEqual(repaired);
      expect(repaired.filter(([name]) => name === 'removed_at')).toHaveLength(1);
      expect(warn).toHaveBeenCalledTimes(1);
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
    expect(index.applied).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
    const aside = readdirSync(dir.path).filter((name) => /^index\.sqlite\.broken-\d+$/.test(name));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir.path, aside[0]), 'utf8')).toBe(garbage);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(aside[0]));
    expect(existsSync(path)).toBe(true);
    expect(inspect(path).version).toBe(15); // cua board #90: 7; P2-C: 8; P2-C2: 9; P3-L: 10; P5 O3-A: 14; search resume: 15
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

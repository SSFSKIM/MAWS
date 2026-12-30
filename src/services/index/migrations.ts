// The index's schema history (C4 execution document, Interfaces "Index"; residue *Index schema and location*). An
// ordered list: version N is the N-th entry, applied once, inside the one transaction that opens a database behind the
// app, with `PRAGMA user_version` recording the last applied. Never edit a released entry; append.
// A migration that rebuilds a table (create a new one, copy, drop the old, rename) must carry that table's ADDED_COLUMNS
// entries (below) into the new table and its copy: they are added once, after the migrations, and a rebuild that drops
// one would lose its values for every row (P5 O7 M4).
import type { DatabaseSync } from 'node:sqlite';
import { stageBrowserTables } from './browser-staging'; // P5 O3-A

export interface Migration {
  version: number;
  sql: string;
  // P5 O3-A: work outside the index that must precede `sql`, run by the opener with its connection and the index's path,
  // in the migration transaction, after the earlier pending entries and only while this entry is pending. A throw rolls
  // the open back as a failing `sql` does.
  before?: (db: DatabaseSync, path: string) => void;
}

// A column a released entry was amended to add after some database had already applied it, so that database lacks it.
// The opener adds each one missing from a database at or past `version`, before the pending entries (which are written
// against the amended history) and in their transaction. `definition` is what follows the column name in
// `ALTER TABLE … ADD COLUMN`, so SQLite's limits on an added column apply to it. A repair holds at every later version
// (a branch without it may have carried a database past the amended entry), so a later entry that drops or renames the
// column, or its table, must bound the repair to the versions before it, or the opener would add the column back.
export interface Repair {
  version: number; // the amended entry
  table: string;
  column: string;
  definition: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    // The five tables of §4.4 as amended: what the engine does not hold. `sessions.summary` (beyond the document's
    // column list, advisory) keeps the last TranscriptSummary whole, so `SessionStore.summaries()` answers what discovery
    // said without a column per fact; the named columns stay for queries and the Title rule. `sessions.removed_at` marks
    // an archive made by `fs.sessionRemoved` (not the owner's), which a returning transcript lifts (whole-branch review).
    // It was amended into this entry in the belief that v1 was unshipped; it had shipped, and the owner's database,
    // created before the amendment, reached version 3 without the column (REPAIRS below adds it). The lesson: a released
    // entry is never amended, even one believed unshipped; a repair entry carries the fix.
    sql: `
CREATE TABLE projects (id TEXT PRIMARY KEY, directory TEXT NOT NULL UNIQUE, name TEXT NOT NULL, slug TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('user','discovered')), hidden INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, last_activity_at TEXT);
CREATE TABLE sessions (app_id TEXT PRIMARY KEY, engine_session_id TEXT UNIQUE, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  directory TEXT NOT NULL, additional_directories TEXT NOT NULL DEFAULT '[]', worktree_path TEXT, worktree_branch TEXT, branch TEXT,
  custom_title TEXT, ai_title TEXT, title_override TEXT, title_override_engine_title TEXT, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  holder TEXT NOT NULL DEFAULT '{"kind":"none"}', last_seen_uuid TEXT, last_seen_at TEXT, unread INTEGER NOT NULL DEFAULT 0,
  engine_version TEXT, gateway_routed INTEGER NOT NULL DEFAULT 1, gateway_base_url TEXT, gateway_auto_mode_server TEXT NOT NULL DEFAULT 'unknown',
  model_requested TEXT, model_resolved TEXT, effort TEXT, pm_requested TEXT NOT NULL DEFAULT 'auto', pm_effective TEXT NOT NULL DEFAULT 'auto', pm_refusal TEXT,
  transcript_path TEXT, transcript_size INTEGER, transcript_mtime_ms REAL, first_record_at TEXT, last_record_at TEXT, last_assistant_text TEXT, first_prompt TEXT,
  summary TEXT, removed_at TEXT,
  kind TEXT NOT NULL DEFAULT 'engine' CHECK (kind IN ('engine','replay')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX sessions_project ON sessions(project_id, archived, last_record_at DESC);
CREATE TABLE attention_items (id TEXT PRIMARY KEY, app_session_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE, session_id TEXT,
  kind TEXT NOT NULL, request_id TEXT, tool_use_id TEXT, task_id TEXT, agent_id TEXT, summary TEXT NOT NULL, created_at TEXT NOT NULL,
  state TEXT NOT NULL, state_changed_at TEXT NOT NULL, expires_at TEXT);
CREATE TABLE drafts (app_session_id TEXT PRIMARY KEY REFERENCES sessions(app_id) ON DELETE CASCADE, doc TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL);
CREATE TABLE replay_fixtures (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL UNIQUE, session_id TEXT,
  added_at TEXT NOT NULL, last_played_at TEXT);
`,
  },
  {
    version: 2,
    // X1's `gateway.routed` becomes `boolean | null`, null meaning no verification ran (a session discovered on disk, not
    // launched by MAWS). SQLite cannot drop a NOT NULL in place, so the column is rebuilt. A v1 row keeps its value only
    // where a verification wrote it: false (direct or mismatch; v1's default was 1), or true beside the verified base URL.
    // A true with no base URL is v1's default, now unknown.
    sql: `
ALTER TABLE sessions ADD COLUMN gateway_routed_v2 INTEGER;
UPDATE sessions SET gateway_routed_v2 = CASE WHEN gateway_routed = 0 OR gateway_base_url IS NOT NULL THEN gateway_routed END;
ALTER TABLE sessions DROP COLUMN gateway_routed;
ALTER TABLE sessions RENAME COLUMN gateway_routed_v2 TO gateway_routed;
`,
  },
  {
    version: 3,
    // W9 (H2; waves plan §2 H): `HEAD` and the empty string are not branch names (the engine writes `HEAD` for a folder
    // that is no repository and for a detached checkout alike). Discovery stores null for them from now on; the rows an
    // earlier summary filled are cleared once here, the kept summary's `gitBranch` with them.
    sql: `
UPDATE sessions SET branch = NULL WHERE branch IN ('HEAD', '');
UPDATE sessions SET worktree_branch = NULL WHERE worktree_branch IN ('HEAD', '');
UPDATE sessions SET summary = json_set(summary, '$.gitBranch', json('null')) WHERE summary IS NOT NULL AND json_extract(summary, '$.gitBranch') IN ('HEAD', '');
`,
  },
  {
    version: 4,
    // E3 (P1 X11, A-16; E3 execution document, Interfaces "Index migration 4"): a session's lineage (X11 as JSON, null for a
    // root) with where it came from (`intent`: MAWS launched it so, never recomputed; `disk`: the disk rule's reading,
    // recomputed per family), the transcript's root uuid and birth time the disk rule groups and orders a fork family
    // by, and one row per side thread mirroring its two app-synthesised events. Every indexed engine transcript is
    // re-summarised once so the new columns fill: an mtime of -1, which no file has, fails the next scan's `known` match
    // while the row stays in `known` (its size kept), so a transcript deleted while MAWS was closed is still marked
    // removed; a null size would make the row bare, bound rather than known, and never checked for removal.
    sql: `
ALTER TABLE sessions ADD COLUMN lineage TEXT;
ALTER TABLE sessions ADD COLUMN lineage_source TEXT CHECK (lineage_source IN ('intent','disk'));
ALTER TABLE sessions ADD COLUMN root_uuid TEXT;
ALTER TABLE sessions ADD COLUMN transcript_birthtime_ms REAL;
CREATE INDEX sessions_root ON sessions(project_id, root_uuid);
CREATE TABLE side_threads (child_app_id TEXT PRIMARY KEY REFERENCES sessions(app_id) ON DELETE CASCADE, parent_app_id TEXT NOT NULL,
  opened_at TEXT NOT NULL, summarised_at TEXT, text TEXT, is_error INTEGER NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0,
  last_turn_event_id TEXT);
CREATE INDEX side_threads_parent ON side_threads(parent_app_id);
UPDATE sessions SET transcript_mtime_ms = -1 WHERE kind = 'engine' AND transcript_path IS NOT NULL;
`,
  },
  // E4a start
  {
    version: 5,
    // E4a (P1 ledger §4; E4a execution document, Design §6): MAWS's own browser history, one row per (partition, url),
    // fed by the tabs' committed navigations and read by the address field's suggestions. `source` is 'imported' for a
    // row E4b brought in from a Chrome profile (kept so when MAWS visits it again); the index serves the most recent
    // rows of one partition.
    sql: `
CREATE TABLE browser_history (partition TEXT NOT NULL, url TEXT NOT NULL, title TEXT, visit_count INTEGER NOT NULL DEFAULT 0,
  typed_count INTEGER NOT NULL DEFAULT 0, last_visit_ms INTEGER NOT NULL, source TEXT NOT NULL CHECK (source IN ('maws','imported')),
  PRIMARY KEY (partition, url));
CREATE INDEX browser_history_recent ON browser_history(partition, last_visit_ms DESC);
`,
  },
  // E4a end
  {
    version: 6,
    // cua board #93: the agent's browser activity (src/shared/browser/activity.ts), so the rows a transcript shows under
    // an agent's cua_repl `js` call survive an app restart. One row per activity main told the windows, in the order it
    // told them (`id`), the session's last BROWSER_ACTIVITIES_KEPT kept; a row goes with its session's record.
    sql: `
CREATE TABLE browser_activity (id INTEGER PRIMARY KEY, app_session_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE,
  tab_id TEXT NOT NULL, at TEXT NOT NULL, activity TEXT NOT NULL);
CREATE INDEX browser_activity_session ON browser_activity(app_session_id, id);
`,
  },
  {
    version: 7,
    // cua board #90 (P1 ledger §4, taken 2026-10-08): an imported Chrome profile's bookmarks, a read-only mirror of its
    // `Bookmarks` file, one row per node keyed per partition and replaced whole at every sync. The three roots have no
    // parent; `(partition, parent_id, position)` serves the tree, `(partition, url)` the address field's suggestions.
    sql: `
CREATE TABLE browser_bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partition TEXT NOT NULL,
  parent_id INTEGER,            -- NULL for the three roots
  root TEXT NOT NULL CHECK (root IN ('bar','other','mobile')),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('url','folder')),
  name TEXT NOT NULL,
  url TEXT,                     -- NULL for folders
  added_at_ms INTEGER
);
CREATE INDEX browser_bookmarks_tree ON browser_bookmarks (partition, parent_id, position);
CREATE INDEX browser_bookmarks_url ON browser_bookmarks (partition, url);
`,
  },
  // P2-C start (2026-10-09)
  {
    version: 8,
    // P2-C (the P2-C document, §10; X15's slot): the owner channel. `owner_channel_sessions` holds per session the
    // to-human lane's override, the watermark from which marks may raise attention items, the last decided launch (its
    // desired, recorded and applied states, the flags passed, whether a wanted `--system-prompt-snapshot off` was
    // unavailable so the change waits for a compaction, the resolved style) and the style the engine reported;
    // `owner_channel_marks` holds per question and essential its state, its delivered answer (text, origin, members, time),
    // the answers still on their way (`answer_attempts`, JSON) and its times. `attention_items`
    // stays a projection of the marks: it cannot keep a delivered answer, a read time or an override once its item
    // retires. Both go with the session's record.
    sql: `
CREATE TABLE owner_channel_sessions (app_session_id TEXT PRIMARY KEY REFERENCES sessions(app_id) ON DELETE CASCADE,
  override TEXT NOT NULL DEFAULT 'inherit' CHECK (override IN ('inherit','on','off')),
  enabled_at TEXT,
  launch_id TEXT, launched_at TEXT,
  desired TEXT CHECK (desired IN ('maws-contract','external-compatible-style','off')),
  recorded TEXT,
  appended INTEGER NOT NULL DEFAULT 0, snapshot_off INTEGER NOT NULL DEFAULT 0, off_unavailable INTEGER NOT NULL DEFAULT 0,
  applied TEXT CHECK (applied IN ('maws-contract','external-compatible-style','off')),
  style TEXT, observed_style TEXT, style_mismatch INTEGER NOT NULL DEFAULT 0);
CREATE TABLE owner_channel_marks (id TEXT PRIMARY KEY,
  app_session_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('need-input','essential')),
  message_uuid TEXT NOT NULL, block_index INTEGER NOT NULL, span INTEGER NOT NULL, grammar INTEGER NOT NULL,
  head TEXT NOT NULL, at TEXT NOT NULL, item INTEGER NOT NULL, live INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('unanswered','queued','unconfirmed','delivered','unread','read','retired')),
  answer_text TEXT, answer_origin TEXT CHECK (answer_origin IN ('answer','reply','legacy')),
  answer_members TEXT NOT NULL DEFAULT '[]',
  answered_at TEXT, answer_attempts TEXT NOT NULL DEFAULT '[]', read_at TEXT, state_changed_at TEXT NOT NULL);
CREATE INDEX owner_channel_marks_session ON owner_channel_marks(app_session_id, state);
`,
  },
  // P2-C end
  // P2-C2 start (2026-10-13)
  {
    version: 9,
    // P2-C2 (the P2 spec's Decision Log 31; X15's slot, allocated at landing): a launch's `desired` and `applied` source
    // gains `external-style-plus-supplement`, a message-tool style with MAWS's supplement beside it. SQLite changes a
    // CHECK only by rebuilding the table: migration 8's `owner_channel_sessions` again with the wider CHECK, its rows
    // copied whole. No table references it and it has no index.
    sql: `
CREATE TABLE owner_channel_sessions_9 (app_session_id TEXT PRIMARY KEY REFERENCES sessions(app_id) ON DELETE CASCADE,
  override TEXT NOT NULL DEFAULT 'inherit' CHECK (override IN ('inherit','on','off')),
  enabled_at TEXT,
  launch_id TEXT, launched_at TEXT,
  desired TEXT CHECK (desired IN ('maws-contract','external-compatible-style','external-style-plus-supplement','off')),
  recorded TEXT,
  appended INTEGER NOT NULL DEFAULT 0, snapshot_off INTEGER NOT NULL DEFAULT 0, off_unavailable INTEGER NOT NULL DEFAULT 0,
  applied TEXT CHECK (applied IN ('maws-contract','external-compatible-style','external-style-plus-supplement','off')),
  style TEXT, observed_style TEXT, style_mismatch INTEGER NOT NULL DEFAULT 0);
INSERT INTO owner_channel_sessions_9 (app_session_id, override, enabled_at, launch_id, launched_at, desired, recorded, appended, snapshot_off,
  off_unavailable, applied, style, observed_style, style_mismatch)
  SELECT app_session_id, override, enabled_at, launch_id, launched_at, desired, recorded, appended, snapshot_off,
  off_unavailable, applied, style, observed_style, style_mismatch FROM owner_channel_sessions;
DROP TABLE owner_channel_sessions;
ALTER TABLE owner_channel_sessions_9 RENAME TO owner_channel_sessions;
`,
  },
  // P2-C2 end
  // P3-L start (2026-10-13)
  {
    version: 10,
    // P3-L (the P3-L document, Decision Log 6; X15's slot rule: 10, P2-C2 having landed 9): the library, a view derived
    // from the engine host's artifact store (main never opens it), rebuilt from the host's change events and replaced
    // whole by a reconciliation at every host connection. `library_artifacts` holds each live artifact as the host's
    // `library.entry` answers it (actors as `actorKey`, times in epoch ms) with the revision its indexed text was
    // extracted at (`text_revision`, null until fetched) and its row in `library_text` (`text_rowid`, so the text is
    // reached by rowid, never by scanning the unindexed id); `library_links` its session links; `library_spaces` the
    // Spaces. `library_text` is the search index over titles and extracted text: FTS5 with the trigram tokenizer
    // (substring matching that works for Korean and for identifiers). Deleted artifacts are not kept.
    sql: `
CREATE TABLE library_artifacts (id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('document','presentation','design','design_system','dashboard','html','file')),
  title TEXT NOT NULL, handle TEXT, space_id TEXT, project_id TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_viewed_at INTEGER,
  pinned INTEGER NOT NULL DEFAULT 0, design_system_id TEXT, linked_path TEXT, agent_edits_as_suggestions INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL, last_editor TEXT NOT NULL, last_edited_at INTEGER NOT NULL,
  text_revision INTEGER, text_rowid INTEGER NOT NULL);
CREATE INDEX library_artifacts_updated ON library_artifacts(updated_at DESC);
CREATE TABLE library_links (artifact_id TEXT NOT NULL REFERENCES library_artifacts(id) ON DELETE CASCADE, app_session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('created','edited','viewed','commented')), last_at INTEGER NOT NULL,
  PRIMARY KEY (artifact_id, app_session_id, role));
CREATE INDEX library_links_session ON library_links(app_session_id);
CREATE TABLE library_spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, linked_dir TEXT, created_at INTEGER NOT NULL);
CREATE VIRTUAL TABLE library_text USING fts5(artifact_id UNINDEXED, title, body, tokenize = 'trigram');
`,
  },
  // P3-L end
  { version: 11, sql: 'ALTER TABLE library_artifacts ADD COLUMN built_in INTEGER NOT NULL DEFAULT 0; ALTER TABLE library_artifacts ADD COLUMN seed_only INTEGER NOT NULL DEFAULT 0;' },
  { version: 12, sql: `
CREATE TABLE session_text_state(app_id TEXT PRIMARY KEY REFERENCES sessions(app_id) ON DELETE CASCADE, session_id TEXT NOT NULL,
  size INTEGER NOT NULL, mtime_ms REAL NOT NULL, status TEXT NOT NULL CHECK (status IN ('indexing','ready','error')), tail TEXT NOT NULL DEFAULT '');
CREATE TABLE session_text_chunks(id INTEGER PRIMARY KEY, app_id TEXT NOT NULL REFERENCES session_text_state(app_id) ON DELETE CASCADE);
CREATE INDEX session_text_chunks_app ON session_text_chunks(app_id);
CREATE VIRTUAL TABLE session_text USING fts5(body, tokenize = 'trigram');
CREATE TRIGGER session_text_delete AFTER DELETE ON session_text_chunks BEGIN DELETE FROM session_text WHERE rowid = old.id; END;
` },
  {
    version: 13,
    // P5 O6 M5 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "Persisting and refreshing"; OX3): each
    // project's org project as this machine derived it (src/services/index/org-project.ts), stored on its row so the first
    // paint groups at once, and refreshed at every index start. Null until derived; nothing is re-indexed.
    sql: `
ALTER TABLE projects ADD COLUMN org_key TEXT;
ALTER TABLE projects ADD COLUMN org_name TEXT;
ALTER TABLE projects ADD COLUMN org_source TEXT CHECK (org_source IN ('smns','remote','repository','folder'));
ALTER TABLE projects ADD COLUMN org_smns_id TEXT;
`,
  },
  {
    version: 14,
    // P5 O3-A (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §4): the browser's tables leave the index, which holds only
    // the machine's data before it moves, for the client's own database, <profile>/browser/browser.sqlite. `before` first
    // replaces that database's staging tables with a full copy of these three, committed there before this entry
    // commits here (browser-staging.ts); the browser promotes staging once it reads the index at 14
    // (src/main/browser/data/), and keeps `browser_activity`'s cascade to `sessions` itself.
    sql: 'DROP TABLE IF EXISTS browser_history; DROP TABLE IF EXISTS browser_activity; DROP TABLE IF EXISTS browser_bookmarks;',
    before: stageBrowserTables,
  },
  // The conversation-search index resumes a transcript where it last stopped (src/services/index/session-search.ts): a
  // ready text's checkpoint, JSON, null until its next full pass.
  { version: 15, sql: 'ALTER TABLE session_text_state ADD COLUMN resume TEXT;' },
];

export const REPAIRS: readonly Repair[] = [{ version: 1, table: 'sessions', column: 'removed_at', definition: 'TEXT' }];

// A column added without moving `user_version` (P5 O7 M4), so the build before it still opens the file: a build that
// meets a newer `user_version` leaves the whole index unavailable (db.ts), which on a downgrade would cost every read,
// while a column it does not know costs it nothing (it reads and writes the columns it names, so it leaves this one
// null). The opener adds each one a database lacks once its migrations have run, at any version. Only a nullable column
// no build depends on being set qualifies, and one is never dropped or renamed; anything else is a migration.
export interface AddedColumn {
  table: string;
  column: string;
  definition: string; // what follows the name in `ALTER TABLE … ADD COLUMN`
}

export const ADDED_COLUMNS: readonly AddedColumn[] = [
  // RW10 G5: public message ids at their starts in this chunk's text, including its overlap. Null for older writes.
  { table: 'session_text_chunks', column: 'spans', definition: 'TEXT' },
  // a session a remote spawn launched keeps who asked and the signed action (`SessionRecord.launchedBy`, JSON), for O12's
  // observer (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §O); null for every other session
  { table: 'sessions', column: 'launched_by', definition: 'TEXT' },
  // RW10 G6: the host's own folder word for a remote start whose signed action doesn't name the launch folder.
  { table: 'sessions', column: 'start_folder', definition: 'TEXT' },
  // P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §U): the record gateway's `route` (the
  // route the session launched on) and `observed` (what get_status reported of it, JSON), beside `gateway_routed`, which
  // an older build reads and writes as before; null for a session never verified on the machine route
  { table: 'sessions', column: 'gateway_route', definition: 'TEXT' },
  { table: 'sessions', column: 'gateway_observed', definition: 'TEXT' },
  // The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §F.1; its Plan of Work's
  // decision 14): a row's stored statement, a minted id (a random UUID, lower case) and a link's target beside it; the
  // anchor of the folder it was made on (JSON `{dev, ino, birth}`); the counter of its last rename; and its folder's state
  // (`missing`, `replaced`). With them, what the rule last observed beside the label (`org_*`): the repository's remote
  // key and, as 0, a `.smns` deciding the project that names no hub of the org (null otherwise); and, below, how it decided
// and where. Each is written on an enrolled machine only. A build from before reads
  // none of them, so it files these rows by their files alone.
  { table: 'projects', column: 'stated_minted', definition: 'TEXT' },
  { table: 'projects', column: 'stated_linked', definition: 'TEXT' },
  { table: 'projects', column: 'anchor', definition: 'TEXT' },
  { table: 'projects', column: 'name_rev', definition: 'INTEGER' },
  { table: 'projects', column: 'location_state', definition: "TEXT CHECK (location_state IN ('missing','replaced'))" },
  { table: 'projects', column: 'org_remote', definition: 'TEXT' },
  { table: 'projects', column: 'org_hub', definition: 'INTEGER' },
  // M8's review 1 (finding 12): how the rule last decided (`link`, `minted`, `smns`, `remote`, `machine`) and the folder
  // that decided, so a row under a stored statement, its own or one above, is known as stated across a restart
  { table: 'projects', column: 'org_by', definition: 'TEXT' },
  { table: 'projects', column: 'org_at', definition: 'TEXT' },
  // UX wave U8c-2 (docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md, §C): the record's two facts
  // beside the columns build F knows, which keep F's rule. Where the session was launched (JSON `{folder, size,
  // mtimeMs}`) and where its agent is (JSON `{checkout, cwd, branch, linked, size, mtimeMs}`), each null where it does
  // not differ from what those columns say, and each believed only while its size and mtime are the row's: build F never
  // writes either, and moves the size and mtime when it files a newer transcript.
  { table: 'sessions', column: 'launch_folder', definition: 'TEXT' },
  { table: 'sessions', column: 'agent_folder', definition: 'TEXT' },
  // UX wave U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, Interfaces §A and §F): the session's
  // last reserved launch advertisement (JSON `{launchId, number, plugin, at}`), written before the launch is sent and
  // bound to its id after. Build F and the installed build read the row by column name and never write this column
  { table: 'owner_channel_sessions', column: 'advertised', definition: 'TEXT' },
  // An owner mark's original block stays in its conversation across a /clear. Never infer it for an older mark.
  { table: 'owner_channel_marks', column: 'engine_session_id', definition: 'TEXT' },
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E): the set of MAWS's tools a session's
  // first launch served (JSON), written once and only when it is not the full set; null for every other session, which
  // resumes and forks at the full set. A build from before reads the row by column name and never writes this column
  { table: 'sessions', column: 'maws_tools', definition: 'TEXT' },
  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): the engine session whose transcript the
  // row's facts describe, while it is not the row's own: set when a continuation re-points the row to a successor that has
  // no transcript yet (phase 1), cleared when the successor's first summary lands (phase 2). Null means the engine
  // session id; a build from before never writes it, and reads the row as its engine session's.
  { table: 'sessions', column: 'described_session_id', definition: 'TEXT' },
  // RW10 X8 (docs/protocol/whose-session.md): the only engine session a row has had, which so is whose everything kept under
  // it is; '' once it had another. Null for a row from before, and it is believed only while it is the row's engine session,
  // since a build from before re-points a row without it
  { table: 'sessions', column: 'only_session_id', definition: 'TEXT' },
  // The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The facts it needs"): the
  // transcript's facts of the person (`PersonFacts`, JSON), stamped with the size and mtime the same write stores and
  // believed only while they are the row's, as `launch_folder` is: a build from before moves those and never writes this
  { table: 'sessions', column: 'person_facts', definition: 'TEXT' },
  // The pull requests the session created (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, Binding 7): JSON,
  // the record's `pullRequests`, only ever added to. A build from before never writes it
  { table: 'sessions', column: 'pull_requests', definition: 'TEXT' },
  // The Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): the messages of the session the person
  // read there (JSON, the record's `readAhead`), and the tool call a journal entry was. A build from before writes neither
  { table: 'sessions', column: 'read_ahead', definition: 'TEXT' },
  { table: 'channel_entries', column: 'call', definition: 'TEXT' },
];

// A table added without moving `user_version` (P5 O8 M7b; the spec's Decision Log, the architect's rulings on M7b Task
// 1's report), for the reason ADDED_COLUMNS gives: the build before still opens the file, and a table it does not know
// costs it nothing. Only a table no earlier build reads qualifies. Its SQL creates it and its indexes `IF NOT EXISTS`; the
// opener runs it, after the migrations and before the added columns (one of which may be on such a table), on any file that lacks the table, at any version. One is
// never dropped or renamed; anything else is a migration.
export interface AddedTable {
  table: string;
  sql: string; // CREATE TABLE IF NOT EXISTS … and its CREATE INDEX IF NOT EXISTS …
}

export const ADDED_TABLES: readonly AddedTable[] = [
  // P5 O8 M7b (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O): the project channel's
  // journal (src/services/channel/journal.ts), the to-human entries this machine's sessions wrote per org project
  // (sminos's id), lane B's read from the owner channel's batches and MAWS asks, lane A's handed in by the endpoint. `src`
  // is each entry's origin, so a resend or a replay adds no row; `at` is epoch milliseconds, so entries from either lane
  // order by time whatever their ISO spelling. Kept to the newest 2,000 per project and 30 days; no foreign key: an entry
  // stays the project's history after its session goes. `id` is AUTOINCREMENT (M7b Task 2 fix wave 3): a pruned entry's id
  // is never issued again (its row in sqlite_sequence keeps the highest), since the endpoint seals a member's cursor from it
  // and a device dedupes entries by that cursor.
  {
    table: 'channel_entries',
    sql: `
CREATE TABLE IF NOT EXISTS channel_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, app_session_id TEXT, engine_session_id TEXT,
  lane TEXT NOT NULL CHECK (lane IN ('A','B')), kind TEXT NOT NULL CHECK (kind IN ('message','question','answered')),
  text TEXT NOT NULL, choices TEXT, at INTEGER NOT NULL, src TEXT NOT NULL, UNIQUE(src));
CREATE INDEX IF NOT EXISTS channel_entries_project_at ON channel_entries(project, at, id);
CREATE INDEX IF NOT EXISTS channel_entries_at ON channel_entries(at);
`,
  },
  // P5 O8 M6a (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M6a, Interfaces §P; P5 Decision Log 36): reader
  // state and composer drafts per member. The session row's `pinned`, `last_seen_*` and `unread`, and `drafts`, stay the
  // machine owners' (local access, and a remote member who owns the machine); every other member who reads a session over
  // RL2 has a row here, keyed by their member id, made at their first write (a member with no row reads unpinned, read
  // and never seen). Each goes with its session's record. The primary key serves every read (a member's row, a session's
  // rows when a turn ends), so neither has an index of its own.
  {
    table: 'reader_state',
    sql: `
CREATE TABLE IF NOT EXISTS reader_state (app_session_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE, member TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, last_seen_uuid TEXT, last_seen_at TEXT, unread INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_session_id, member));
`,
  },
  {
    table: 'member_drafts',
    sql: `
CREATE TABLE IF NOT EXISTS member_drafts (app_session_id TEXT NOT NULL REFERENCES sessions(app_id) ON DELETE CASCADE, member TEXT NOT NULL,
  doc TEXT NOT NULL, attachments TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL,
  PRIMARY KEY (app_session_id, member));
`,
  },
  // The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §F.1): the index's own facts.
  // `index_id`, a random UUID written when the table is first made, which tells the endpoint a rebuilt index from an
  // upgraded one (§H's restore); `statements_gen`, raised in every transaction that changes a stored statement or a
  // declared row's path, which ties a checked removal's rule to its hide (§G); `minting`, '1' once the rows that existed
  // when stored statements became possible were minted (§F.4's moment (c)), cleared when they stop being possible.
  {
    table: 'index_meta',
    sql: `
CREATE TABLE IF NOT EXISTS index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO index_meta (key, value) VALUES ('index_id', lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4'
  || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(lower(hex(randomblob(2))), 2) || '-'
  || lower(hex(randomblob(6))));
INSERT OR IGNORE INTO index_meta (key, value) VALUES ('statements_gen', '0');
`,
  },
  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3, "The store"): one row per edge, an old
  // engine session X continued in its successor Y. A `joined` entry is keyed to the row X is part of (an id has at most
  // one), and outlives that row as a tombstone (`app_id` null) until X's file is gone; an `apart` entry joins nothing and
  // keeps its edge from being applied again. `seam_at` is X's seam (the offset past its `continued-in` row; X's size when
  // the edge was made with no row known), `clear_to` the size up to which X is known to hold no conversation row past it,
  // `summary` X's last summary (JSON) once the row describes a later transcript.
  {
    table: 'session_continuations',
    sql: `
CREATE TABLE IF NOT EXISTS session_continuations (
  engine_session_id TEXT NOT NULL,
  successor TEXT NOT NULL,
  app_id TEXT REFERENCES sessions(app_id) ON DELETE SET NULL,
  state TEXT NOT NULL,
  seam_at INTEGER,
  clear_to INTEGER,
  summary TEXT,
  source TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (engine_session_id, successor)
);
CREATE INDEX IF NOT EXISTS session_continuations_app ON session_continuations(app_id);
CREATE INDEX IF NOT EXISTS session_continuations_successor ON session_continuations(successor);
`,
  },
  // The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state";
  // src/services/triage/store.ts): what the person did with each session last. `session` is this machine's bare app id or
  // another machine's address, so there is no foreign key; `covers` (JSON) is what the act does not come back for;
  // `previous` (JSON) the state, end, time and cover it replaced, which an undo restores; `written_at` when this row was
  // written, which an undo moves and `at` does not. `engine_session_id` follows the local transcript across bindings.
  // `triage_handovers` keeps the ids of the terminal's hand-over files
  // that were applied, so a crash before a file's removal applies it once.
  {
    table: 'session_triage',
    sql: `
CREATE TABLE IF NOT EXISTS session_triage (session TEXT PRIMARY KEY, state TEXT NOT NULL, until TEXT, at TEXT NOT NULL, covers TEXT NOT NULL,
  revision INTEGER NOT NULL, previous TEXT, written_at TEXT NOT NULL, engine_session_id TEXT);
`,
  },
  {
    table: 'triage_handovers',
    sql: `
CREATE TABLE IF NOT EXISTS triage_handovers (id TEXT PRIMARY KEY, at TEXT NOT NULL);
`,
  },
  // The person's replies to messages, sent from where those are listed (docs/doperpowers/specs/
  // 2026-12-24-messages-page-design.md, "Replying"; src/services/messages/replies.ts). `key` is the press's, written before
  // anything is sent, so one press is one message whatever is asked again; `message` what the message is marked read by;
  // `read_to` when the person was last known to have had the session itself in front of them.
  {
    table: 'message_replies',
    sql: `
CREATE TABLE IF NOT EXISTS message_replies (key TEXT PRIMARY KEY, message TEXT NOT NULL, session TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL,
  state TEXT NOT NULL, why TEXT, read_to INTEGER NOT NULL);
`,
  },
  // What sminos says of a reply later (doperpowers#1050): `ref` the id it gave a reply sent from here, `undelivered` how one
  // it gave up on ended, `told_at` when that was learned here, `seen` whether the person has been shown it.
  {
    table: 'message_reply_fates',
    sql: `
CREATE TABLE IF NOT EXISTS message_reply_fates (key TEXT PRIMARY KEY, ref TEXT, undelivered TEXT, told_at INTEGER, seen INTEGER NOT NULL);
`,
  },
  // The Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md; src/services/teams/store.ts). `session_stands`:
  // where the person put a session by hand (`stand`, JSON; null once it was given up, its revision kept so that an older
  // Undo matches nothing), by this machine's bare app id or another machine's address. `session_written`: the last account
  // of a session's work they had written.
  {
    table: 'session_stands',
    sql: `
CREATE TABLE IF NOT EXISTS session_stands (session TEXT PRIMARY KEY, stand TEXT, revision INTEGER NOT NULL);
`,
  },
  {
    table: 'session_written',
    sql: `
CREATE TABLE IF NOT EXISTS session_written (session TEXT PRIMARY KEY, text TEXT NOT NULL, at TEXT NOT NULL);
`,
  },
];

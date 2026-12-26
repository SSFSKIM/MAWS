// The index's one SQLite connection (C4 execution document, M4; residue *SQLite binding*): `node:sqlite`'s synchronous
// `DatabaseSync` behind a small wrapper, so a swap to another driver is this file. Statements are cached by SQL text;
// `transaction` is `BEGIN IMMEDIATE` … `COMMIT` (a nested call joins the outer one); work deferred with `defer` runs once
// per key after the outermost commit and is dropped on rollback, which is how the stores notify only what committed;
// `firstInTransaction` answers once per key per transaction, for work whose answer stands until it ends; `scoped` keeps
// one value per key for the open transaction and drops it at its end (a fresh one each call outside one).
import { existsSync, renameSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { AddedColumn, AddedTable, Migration, Repair } from './migrations';

export type Row = Record<string, SQLInputValue>;
// What a column may be given: SQLite's own values, plus booleans stored as 0/1.
export type Value = SQLInputValue | boolean;

export class Db {
  private readonly statements = new Map<string, StatementSync>();
  private deferred: Map<string, () => void> | null = null; // non-null exactly while a transaction is open
  private seen: Set<string> | null = null; // the keys `firstInTransaction` took in the open transaction
  private kept: Map<string, unknown> | null = null; // the values `scoped` made in the open transaction
  private undo: (() => void)[] | null = null; // board 940: what `onRollback` asked to undo should the open transaction fail

  constructor(
    private readonly db: DatabaseSync,
    readonly applied: readonly number[], // the migrations this open ran
    // Why the index cannot be used (a newer app's schema), or null. Every statement then fails with this reason.
    readonly unavailable: string | null = null,
  ) {}

  get readOnly(): boolean {
    return this.unavailable !== null;
  }

  exec(sql: string): void {
    this.usable();
    this.db.exec(sql);
  }

  prepare(sql: string): StatementSync {
    this.usable();
    let statement = this.statements.get(sql);
    if (!statement) this.statements.set(sql, (statement = this.db.prepare(sql)));
    return statement;
  }

  get<T>(sql: string, ...params: SQLInputValue[]): T | null {
    return (this.prepare(sql).get(...params) as T | undefined) ?? null;
  }

  all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.prepare(sql).run(...params).changes);
  }

  // `INSERT INTO <table> (<keys>) VALUES (<:keys>)`. Keys are the code's own column names, never input.
  insert(table: string, values: Record<string, Value>): void {
    const keys = Object.keys(values);
    this.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((k) => `:${k}`).join(', ')})`).run(bind(values));
  }

  // `UPDATE <table> SET <keys> WHERE <keyColumn> = :key`; answers the number of rows changed.
  update(table: string, keyColumn: string, key: string, values: Record<string, Value>): number {
    const keys = Object.keys(values);
    if (keys.length === 0) return 0;
    const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = :${k}`).join(', ')} WHERE ${keyColumn} = :key__`;
    return Number(this.prepare(sql).run({ ...bind(values), key__: key }).changes);
  }

  transaction<T>(fn: () => T): T {
    this.usable();
    if (this.deferred) return fn();
    const deferred = new Map<string, () => void>();
    this.db.exec('BEGIN IMMEDIATE');
    this.deferred = deferred;
    this.seen = new Set();
    this.kept = new Map();
    const undo: (() => void)[] = [];
    this.undo = undo;
    let result: T;
    try {
      result = fn();
      this.db.exec('COMMIT');
    } catch (error) {
      this.deferred = null;
      this.seen = null;
      this.kept = null;
      this.undo = null;
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      for (const run of undo.reverse()) {
        try {
          run();
        } catch (failure) {
          console.error('[index] undoing in-memory work after a rollback failed:', failure);
        }
      }
      throw error;
    }
    this.deferred = null;
    this.seen = null;
    this.kept = null;
    this.undo = null;
    for (const [key, run] of deferred) {
      try {
        run();
      } catch (error) {
        console.error(`[index] after-commit work ${key} failed:`, error);
      }
    }
    return result;
  }

  // Runs `fn` after the open transaction commits, once per key (the first registration wins); at once outside one.
  defer(key: string, fn: () => void): void {
    if (!this.deferred) fn();
    else if (!this.deferred.has(key)) this.deferred.set(key, fn);
  }

  // Board 940: runs `fn` should the open transaction roll back, after the rollback, the latest registered first; nothing
  // outside one. For in-memory state a caller changed inside the transaction, which the rollback does not restore.
  onRollback(fn: () => void): void {
    this.undo?.push(fn);
  }

  // Whether `key` is new to the open transaction, which then holds it until the transaction ends; true every time
  // outside one.
  firstInTransaction(key: string): boolean {
    if (!this.seen) return true;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  // The value `make` gave `key` first in the open transaction, kept until it ends; `make()` every time outside one.
  scoped<T>(key: string, make: () => T): T {
    if (!this.kept) return make();
    if (!this.kept.has(key)) this.kept.set(key, make());
    return this.kept.get(key) as T;
  }

  private usable(): void {
    if (this.unavailable !== null) throw new Error(`index unavailable: ${this.unavailable}`);
  }

  close(): void {
    this.statements.clear();
    if (this.db.isOpen) this.db.close();
  }
}

function bind(values: Record<string, Value>): Record<string, SQLInputValue> {
  const bound: Record<string, SQLInputValue> = {};
  for (const [key, value] of Object.entries(values)) bound[key] = typeof value === 'boolean' ? (value ? 1 : 0) : value;
  return bound;
}

// SQLite result codes that mean the file itself is not a usable database (primary codes; extended codes carry them in
// the low byte). Everything else at open — SQLITE_BUSY from a second instance, an I/O error — is transient or
// environmental and must never cost the owner a valid index.
const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

export function isBrokenFile(error: unknown): boolean {
  const code = (error as { errcode?: unknown }).errcode;
  return typeof code === 'number' && [SQLITE_CORRUPT, SQLITE_NOTADB].includes(code & 0xff);
}

// Moves a database file SQLite cannot use aside as `<path>.broken-<epoch>`, with its -wal and -shm; answers that name.
export function moveAside(path: string): string {
  const aside = `${path}.broken-${Date.now()}`;
  for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
  return aside;
}

// Opens the index file and brings it to the newest schema (residue *Index schema and location*): a file SQLite reports
// as corrupt or not a database is moved aside as `<path>.broken-<epoch>` (with its -wal and -shm) and a fresh one
// created, never deleted; any other failure at open propagates. A file whose `user_version` is newer than the app knows
// is opened read-only, with one logged error, and marked unavailable: its schema may not be the one this app reads, so
// every statement fails with `index unavailable: <reason>` rather than reading or writing it. Before the pending
// migrations, in their transaction, each repair the file lacks is applied and logged (`Repair`); a pending entry's
// `before` step runs just before its SQL, in the same transaction (P5 O3-A). Then each added column the file lacks is
// added, then each added table the file lacks is created, `user_version` unmoved (`AddedColumn`, P5 O7 M4; `AddedTable`,
// P5 O8 M7b).
export function openDb(
  path: string,
  migrations: readonly Migration[],
  repairs: readonly Repair[],
  added: readonly AddedColumn[] = [],
  tables: readonly AddedTable[] = [],
): Db {
  const known = migrations.length;
  let db: DatabaseSync;
  let version: number;
  try {
    ({ db, version } = probe(path));
  } catch (error) {
    if (!isBrokenFile(error)) throw error;
    const aside = moveAside(path);
    console.error(`[index] ${path} is not a usable database (${error instanceof Error ? error.message : String(error)}); moved aside as ${aside}`);
    ({ db, version } = probe(path));
  }

  if (version > known) {
    db.close();
    const reason = `user_version ${version} is newer than this app knows (${known})`;
    console.error(`[index] ${path}: ${reason}; the index is unavailable this run and the file is left as it is`);
    const readOnly = new DatabaseSync(path, { readOnly: true });
    return new Db(readOnly, [], reason);
  }

  // Only a database of a version this app knows is changed: WAL, synchronous, foreign keys.
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON');
  } catch (error) {
    db.close();
    throw error;
  }

  const pending = migrations.slice(version);
  let missing: Repair[];
  try {
    missing = repairs.filter((repair) => repair.version <= version && !hasColumn(db, repair.table, repair.column));
  } catch (error) {
    db.close();
    throw error;
  }
  if (pending.length > 0 || missing.length > 0) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const repair of missing) db.exec(`ALTER TABLE ${repair.table} ADD COLUMN ${repair.column} ${repair.definition}`);
      for (const migration of pending) {
        migration.before?.(db, path);
        db.exec(migration.sql);
      }
      db.exec(`PRAGMA user_version = ${known}`);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      db.close();
      throw error;
    }
    for (const repair of missing) {
      console.warn(`[index] ${path}: added ${repair.table}.${repair.column}, which migration ${repair.version} was amended to create after this database had applied it`);
    }
  }
  try {
    const absent = added.filter((column) => !hasColumn(db, column.table, column.column));
    const absentTables = tables.filter((table) => !hasTable(db, table.table));
    if (absent.length > 0 || absentTables.length > 0) {
      db.exec('BEGIN IMMEDIATE');
      for (const table of absentTables) db.exec(table.sql); // first: a column can be an added table's
      for (const column of absent) db.exec(`ALTER TABLE ${column.table} ADD COLUMN ${column.column} ${column.definition}`);
      db.exec('COMMIT');
    }
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  return new Db(
    db,
    pending.map((migration) => migration.version),
  );
}

// P5 O3-A (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §2): the index of a run refused the spine, because another
// live process holds `<profile>/spine.lock`. The file is never opened, so this run neither reads a schema another process
// may be migrating nor takes a lock on it; every statement fails with `index unavailable: <reason>`, as for a newer file.
export function refusedDb(reason: string): Db {
  return new Db(new DatabaseSync(':memory:'), [], reason);
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((info) => info.name === column);
}

// Opens the file and reads its schema version, changing nothing: `busy_timeout` is a property of this connection, and
// every pragma that writes (the journal mode above all) waits until the version is known to be this app's. Reading
// `user_version` is also what surfaces SQLITE_NOTADB / SQLITE_CORRUPT for a file that is not a database.
function probe(path: string): { db: DatabaseSync; version: number } {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    return { db, version: user_version };
  } catch (error) {
    db.close();
    throw error;
  }
}

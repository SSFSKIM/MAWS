// What the person did with each session last, in the index (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "Stored state"; `session_triage`). The process that owns the index is the only writer, so acts from two windows and
// from a terminal are one sequence of revisions. An undo is an act too: it goes back only from the revision it names.
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { SessionStore } from '../index/sessions';
import type { TriageEntry } from '@shared/ipc/schema/triage';
import { COVERS_NOTHING, CoversSchema, TriageStateSchema, type Covers, type Triage } from '@shared/triage/state';
import type { Db } from '../index/db';

export interface TriageAct { session: string; state: 'snoozed' | 'completed' | 'open'; until: string | null; covers: Covers }

interface Row { session: string; engine_session_id: SessionId | null; state: string; until: string | null; at: string; covers: string; revision: number; previous: string | null; written_at: string }

// A transcript can lose its row before discovery has made its history row. Such an act has no public address yet.
const pending = (id: SessionId) => `unbound:${id}`;
const HANDED_KEPT_MS = 30 * 86_400_000; // past the longest a hand-over file may wait
const HIDDEN_KEY = 'triageHidden';
// When a session taken as hidden counts as written: nobody knows when it was hidden, so any act of the person's is
// later, one typed in a terminal before it was taken included, whichever of the two is read first.
const HIDDEN_AT = new Date(0).toISOString();
const UNTOUCHED: Omit<Triage, 'at'> = { state: 'none', until: null, covers: COVERS_NOTHING };

const contentOf = (row: Row): Triage => {
  const covers = CoversSchema.safeParse(JSON.parse(row.covers));
  return { state: TriageStateSchema.parse(row.state), until: row.until, at: row.at, covers: covers.success ? covers.data : COVERS_NOTHING };
};
const entryOf = (row: Row): TriageEntry => ({ session: row.session, ...contentOf(row), revision: row.revision, undoable: row.previous !== null });

export class TriageStore {
  private readonly listeners = new Set<(entry: TriageEntry) => void>();

  constructor(private readonly db: Db, private readonly sessions: SessionStore) {
    if (db.readOnly) return;
    // An index that already has the table may lack the transcript binding. Like the table, this is additive.
    if (!db.get("SELECT 1 FROM pragma_table_info('session_triage') WHERE name = 'engine_session_id'")) db.exec('ALTER TABLE session_triage ADD COLUMN engine_session_id TEXT');
    this.reconcile(); // an older build can change the bindings without knowing of this table
    sessions.onBinding(({ appSessionId, sessionId, earlier }) => {
      if (this.row(appSessionId) || (sessionId && this.row(pending(sessionId))) || earlier.some((id) => this.row(pending(id)))) this.reconcile();
    });
  }

  // Read the committed bindings as a set: one /clear can move two acts at once, the old conversation to history
  // and a discovered successor to the live row. The revision at each address advances past both windows' views.
  private reconcile(): void {
    this.db.transaction(() => {
      const rows = this.db.all<Row>('SELECT * FROM session_triage');
      const current = new Map(rows.map((row) => [row.session, row]));
      const moving = new Set<string>();
      const incoming = new Map<string, Row>();
      for (const row of rows) {
        const described = this.sessions.describedSessionOf(row.session as AppSessionId);
        if (row.engine_session_id === described) continue;
        if (row.engine_session_id === null) {
          // An act made on an unstarted session takes its first transcript. Empty addresses have no act.
          if (row.written_at !== '') this.db.update('session_triage', 'session', row.session, { engine_session_id: described });
          continue;
        }
        const record = this.sessions.getByEngineId(row.engine_session_id);
        const bound = record && this.sessions.describedSessionOf(record.appId);
        // The transcript a provisional row describes still belongs to its old conversation, not its possible successor.
        const confirmed = record && record.engineSessionId === bound;
        const target = record && (confirmed || bound === row.engine_session_id) ? record.appId : pending(row.engine_session_id);
        const engine = confirmed ? bound : row.engine_session_id;
        if (target === row.session) {
          if (engine !== row.engine_session_id) this.db.update('session_triage', 'session', row.session, { engine_session_id: engine });
          continue;
        }
        moving.add(row.session);
        const other = incoming.get(target);
        if (!other || other.written_at < row.written_at) incoming.set(target, { ...row, engine_session_id: engine });
      }
      for (const session of moving) {
        const row = current.get(session)!;
        if (session.startsWith('unbound:')) this.db.run('DELETE FROM session_triage WHERE session = ?', session);
        else if (!incoming.has(session)) {
          // A vacant address invalidates stale undo, but is not a newer act than a waiting hand-over file.
          this.db.update('session_triage', 'session', session, { state: 'none', until: null, covers: JSON.stringify(COVERS_NOTHING), revision: row.revision + 1, previous: null, written_at: '', engine_session_id: null });
          this.tell(session);
        }
      }
      for (const [session, act] of incoming) {
        const old = current.get(session);
        if (old && !moving.has(session) && old.written_at > act.written_at) continue;
        const hidden = session.startsWith('unbound:');
        const revision = hidden ? act.revision : Math.max(act.revision, old?.revision ?? 0) + 1;
        const row = { ...act, session, revision };
        if (old) this.db.update('session_triage', 'session', session, row);
        else this.db.insert('session_triage', row);
        if (!hidden) this.tell(session);
      }
    });
  }

  onChange(listener: (entry: TriageEntry) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  list(): TriageEntry[] {
    return this.db.all<Row>("SELECT * FROM session_triage WHERE session NOT LIKE 'unbound:%'").map(entryOf);
  }

  get(session: string): TriageEntry | null {
    const row = this.row(session);
    return row === null ? null : entryOf(row);
  }

  // `holds`: whether the entry's act still puts the session where it did; one that does is not made again by its repeat.
  act({ session, state, until, covers }: TriageAct, at: string, holds: (entry: TriageEntry) => boolean): { entry: TriageEntry; changed: boolean } {
    return this.db.transaction(() => {
      const row = this.row(session);
      if (row !== null && state !== 'open' && row.state === state && row.until === until && holds(entryOf(row))) return { entry: entryOf(row), changed: false };
      return { entry: this.write(session, { state, until, at, covers }, row, at, row === null ? { ...UNTOUCHED, at } : contentOf(row)), changed: true };
    });
  }

  undo(session: string, revision: number, now: string): { entry: TriageEntry | null; undone: boolean } {
    return this.db.transaction(() => {
      const row = this.row(session);
      if (row === null || row.revision !== revision || row.previous === null) return { entry: row === null ? null : entryOf(row), undone: false };
      return { entry: this.write(session, JSON.parse(row.previous) as Triage, row, now, null), undone: true };
    });
  }

  /** Several sessions' acts as one: each is made or none is. Answers those that were not standing already. */
  actAll(acts: readonly TriageAct[], at: string, holdsOf: (session: string) => (entry: TriageEntry) => boolean): TriageEntry[] {
    const each = new Map(acts.map((act) => [act.session, act])); // one act a session, however often it is named
    return this.db.transaction(() => [...each.values()].flatMap((act) => {
      const { entry, changed } = this.act(act, at, holdsOf(act.session));
      return changed ? [entry] : [];
    }));
  }

  /** Takes them back together, only while each is its session's last act. */
  undoAll(acts: readonly { session: string; revision: number }[], now: string): { entries: TriageEntry[]; undone: boolean } {
    return this.db.transaction(() => {
      const undone = acts.every(({ session, revision }) => {
        const row = this.row(session);
        return row !== null && row.revision === revision && row.previous !== null;
      });
      return { entries: acts.flatMap(({ session, revision }) => (undone ? this.undo(session, revision, now).entry : this.get(session)) ?? []), undone };
    });
  }

  // An act a terminal handed over as the file `id`: made once whatever becomes of the file, and not over a later one.
  hand(id: string, act: (TriageAct & { at: string }) | null, holds: (entry: TriageEntry) => boolean): void {
    this.db.transaction(() => {
      if (this.handed(id)) return;
      this.db.run('INSERT INTO triage_handovers (id, at) VALUES (?, ?)', id, new Date().toISOString());
      if (act === null) return;
      const row = this.row(act.session);
      if (row !== null && Date.parse(act.at) < Date.parse(row.written_at)) return;
      this.act(act, act.at, row?.written_at === HIDDEN_AT ? () => false : holds);
    });
  }

  handed(id: string): boolean {
    return this.db.get('SELECT id FROM triage_handovers WHERE id = ?', id) !== null;
  }

  forgetHanded(now: number): void {
    this.db.run('DELETE FROM triage_handovers WHERE at < ?', new Date(now - HANDED_KEPT_MS).toISOString());
  }

  // The hidden sessions of an earlier build, once per index.
  takeHidden(sessions: readonly { session: string; covers: Covers }[], at: string): boolean {
    return this.db.transaction(() => {
      if (this.db.get('SELECT value FROM index_meta WHERE key = ?', HIDDEN_KEY) !== null) return false;
      this.db.run("INSERT INTO index_meta (key, value) VALUES (?, '1')", HIDDEN_KEY);
      for (const { session, covers } of sessions) if (this.row(session) === null) this.write(session, { state: 'snoozed', until: null, at, covers }, null, HIDDEN_AT, null);
      return true;
    });
  }

  private row(session: string): Row | null {
    return this.db.get<Row>('SELECT * FROM session_triage WHERE session = ?', session);
  }

  private write(session: string, next: Triage, row: Row | null, now: string, previous: Triage | null): TriageEntry {
    const values = {
      engine_session_id: this.sessions.describedSessionOf(session as AppSessionId),
      state: next.state, until: next.until, at: next.at, covers: JSON.stringify(next.covers), revision: (row?.revision ?? 0) + 1,
      previous: previous === null ? null : JSON.stringify(previous), written_at: now,
    };
    if (row === null) this.db.insert('session_triage', { session, ...values });
    else this.db.update('session_triage', 'session', session, values);
    this.tell(session);
    return this.get(session)!;
  }

  private tell(session: string): void {
    this.db.defer(`triage:${session}`, () => {
      const committed = this.get(session);
      if (committed !== null) for (const listener of [...this.listeners]) listener(committed);
    });
  }
}

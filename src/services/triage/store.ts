// What the person did with each session last, in the index (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "Stored state"; `session_triage`). The process that owns the index is the only writer, so acts from two windows and
// from a terminal are one sequence of revisions. An undo is an act too: it goes back only from the revision it names.
import type { TriageEntry } from '@shared/ipc/schema/triage';
import { COVERS_NOTHING, CoversSchema, TriageStateSchema, type Covers, type Triage } from '@shared/triage/state';
import type { Db } from '../index/db';

export interface TriageAct { session: string; state: 'snoozed' | 'completed' | 'open'; until: string | null; covers: Covers }

interface Row { session: string; state: string; until: string | null; at: string; covers: string; revision: number; previous: string | null; written_at: string }

const HANDED_KEPT_MS = 30 * 86_400_000; // past the longest a hand-over file may wait
const HIDDEN_KEY = 'triageHidden';
const UNTOUCHED: Omit<Triage, 'at'> = { state: 'none', until: null, covers: COVERS_NOTHING };

const contentOf = (row: Row): Triage => {
  const covers = CoversSchema.safeParse(JSON.parse(row.covers));
  return { state: TriageStateSchema.parse(row.state), until: row.until, at: row.at, covers: covers.success ? covers.data : COVERS_NOTHING };
};
const entryOf = (row: Row): TriageEntry => ({ session: row.session, ...contentOf(row), revision: row.revision, undoable: row.previous !== null });

export class TriageStore {
  private readonly listeners = new Set<(entry: TriageEntry) => void>();

  constructor(private readonly db: Db) {}

  onChange(listener: (entry: TriageEntry) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  list(): TriageEntry[] {
    return this.db.all<Row>('SELECT * FROM session_triage').map(entryOf);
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

  // An act a terminal handed over as the file `id`: made once whatever becomes of the file, and not over a later one.
  hand(id: string, act: (TriageAct & { at: string }) | null, holds: (entry: TriageEntry) => boolean): void {
    this.db.transaction(() => {
      if (this.handed(id)) return;
      this.db.run('INSERT INTO triage_handovers (id, at) VALUES (?, ?)', id, new Date().toISOString());
      if (act === null) return;
      const row = this.row(act.session);
      if (row !== null && Date.parse(act.at) < Date.parse(row.written_at)) return;
      this.act(act, act.at, holds);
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
      for (const { session, covers } of sessions) if (this.row(session) === null) this.write(session, { state: 'snoozed', until: null, at, covers }, null, at, null);
      return true;
    });
  }

  private row(session: string): Row | null {
    return this.db.get<Row>('SELECT * FROM session_triage WHERE session = ?', session);
  }

  private write(session: string, next: Triage, row: Row | null, now: string, previous: Triage | null): TriageEntry {
    const values = {
      state: next.state, until: next.until, at: next.at, covers: JSON.stringify(next.covers), revision: (row?.revision ?? 0) + 1,
      previous: previous === null ? null : JSON.stringify(previous), written_at: now,
    };
    if (row === null) this.db.insert('session_triage', { session, ...values });
    else this.db.update('session_triage', 'session', session, values);
    const entry = this.get(session)!;
    this.db.defer(`triage:${session}`, () => {
      const committed = this.get(session);
      if (committed !== null) for (const listener of [...this.listeners]) listener(committed);
    });
    return entry;
  }
}

// What the person's own arrangement of their sessions adds to what sminos says of them, in the index
// (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts" and "Where the work stands"): the team or the block they
// put a session in by hand (`session_stands`), and the last account of its work they had written (`session_written`).
// The process that owns the index is the only writer, so two windows' moves are one sequence.
import type { Stand, StandEntry, Written } from '@shared/teams/model';
import { StandSchema } from '@shared/teams/model';
import type { Db } from '../index/db';

const STANDS_KEPT = 5_000;
const WRITTEN_KEPT = 300;

interface Row { session: string; stand: string | null; revision: number }
const entryOf = ({ session, stand, revision }: Row): StandEntry => {
  const read = stand === null ? null : StandSchema.safeParse(JSON.parse(stand));
  return { session, stand: read?.success === true ? read.data : null, revision };
};

export class TeamsStore {
  private readonly listeners = new Set<(told: { stand?: StandEntry; written?: Written }) => void>();

  constructor(private readonly db: Db) {}

  onChange(listener: (told: { stand?: StandEntry; written?: Written }) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  stands(): StandEntry[] {
    return this.db.all<Row>('SELECT * FROM session_stands WHERE stand IS NOT NULL ORDER BY revision').map(entryOf).filter(({ stand }) => stand !== null);
  }

  /** The last revision given. */
  through(): number {
    return this.db.get<{ last: number | null }>('SELECT MAX(revision) AS last FROM session_stands')?.last ?? 0;
  }

  /** `from`: only while that is the session's last revision; `heir`: only where nothing was ever kept of it; with neither, whatever stands. */
  stand(session: string, stand: Stand | null, { from, heir = false }: { from?: number; heir?: boolean } = {}): { entry: StandEntry | null; changed: boolean } {
    return this.db.transaction(() => {
      const row = this.row(session);
      if ((from !== undefined && row?.revision !== from) || (heir && row !== null)) return { entry: row === null ? null : entryOf(row), changed: false };
      const said = stand === null ? null : JSON.stringify(StandSchema.parse(stand));
      if (said === (row?.stand ?? null)) return { entry: row === null ? null : entryOf(row), changed: false };
      // Numbered over every session, and the newest row is never let go: a revision is never given twice, and an Undo made
      // before its row was let go matches none
      const revision = this.through() + 1;
      if (row === null) this.db.insert('session_stands', { session, stand: said, revision });
      else this.db.update('session_stands', 'session', session, { stand: said, revision });
      this.db.run('DELETE FROM session_stands WHERE session IN (SELECT session FROM session_stands ORDER BY stand IS NOT NULL DESC, revision DESC LIMIT -1 OFFSET ?) AND revision < ?', STANDS_KEPT, revision);
      this.db.defer(`stand:${session}`, () => {
        const committed = this.row(session);
        if (committed !== null) this.tell({ stand: entryOf(committed) });
      });
      return { entry: { session, stand, revision }, changed: true };
    });
  }

  written(): Written[] {
    return this.db.all<Written>('SELECT session, text, at FROM session_written ORDER BY at DESC');
  }

  /** The newest is kept, whichever of two is told last. */
  write({ session, text, at }: Written): void {
    this.db.transaction(() => {
      const kept = this.db.get<{ at: string }>('SELECT at FROM session_written WHERE session = ?', session);
      if (kept !== null && Date.parse(kept.at) > Date.parse(at)) return;
      if (kept === null) this.db.insert('session_written', { session, text, at });
      else this.db.update('session_written', 'session', session, { text, at });
      this.db.run('DELETE FROM session_written WHERE session IN (SELECT session FROM session_written ORDER BY at DESC LIMIT -1 OFFSET ?)', WRITTEN_KEPT);
      this.db.defer(`written:${session}`, () => this.tell({ written: { session, text, at } }));
    });
  }

  private row(session: string): Row | null {
    return this.db.get<Row>('SELECT * FROM session_stands WHERE session = ?', session);
  }

  private tell(told: { stand?: StandEntry; written?: Written }): void {
    for (const listener of [...this.listeners]) listener(told);
  }
}

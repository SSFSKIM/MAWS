// The hosted store's notices for one machine (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M4; H0's
// "Notices before a baseline"): which notice ids the hub has seen for each kind (the ledger), and whether each kind
// has its baseline. The machine decides what deserves a notification; the hub sends each once. Each method is part of
// one of StoreCopy's synchronous steps, which calls it, over the same storage.
//
// A kind has its baseline from the end of the step in which its held list says it is on and the copy matches that list
// (StoreCopy's `matches`, the test a list's answer wants nothing by). It is lost with the copy and when a list says the
// kind is off, so what a first sync brings up is never announced, the record that completes it included: a notice is
// announced only where the kind had its baseline before the step began.
//
// The ledger: before a kind's baseline, an id on any record taken (whole, arriving or erased) is written and never
// announced. An id met on a shown copy is written in that step, and, with a baseline, handed to the Registry once in the
// report that follows the step (`take`). It is written before it is sent: an object's outgoing call waits for its earlier writes to be confirmed (the platform's output gate), and a call that
// fails is not made again, so a notice is pushed at most once. An id leaves only when the machine dropped what carried
// it: at a step that ends with the copy matching its list and the record not in it. Not when the hub drops its own copy
// to rebuild it (a sparse stream, a record whose owners changed), which is no news.
import type { StoreNotice } from 'org-protocol';
import type { StoreReport } from './store-gate';
import type { StoreAudience } from './store-copy';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS notices (kind TEXT NOT NULL, notice TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (kind, notice, record));
CREATE INDEX IF NOT EXISTS notices_record ON notices (kind, record);
CREATE TABLE IF NOT EXISTS baselines (kind TEXT PRIMARY KEY);
`;

export class StoreNotices {
  /** What the steps since the last `take` announce. */
  private outgoing: StoreReport['notices'] = [];

  constructor(private readonly storage: DurableObjectStorage) {
    this.migrate();
  }

  migrate(): void {
    this.storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  /** What the steps since the last call announce; each is handed on once. */
  take(): StoreReport['notices'] {
    const taken = this.outgoing;
    this.outgoing = [];
    return taken;
  }

  /** Whether `kind` has its baseline: read during a step, it is the baseline as the step began (`settle` moves it). */
  had(kind: string): boolean {
    return this.sql.exec('SELECT 1 FROM baselines WHERE kind = ?', kind).toArray().length > 0;
  }

  /** Whether the ledger holds `notice` for `record`: its row's whole key, since a notice's id need only be its own within
   * one record (a sheet's question id, `q1`, is every sheet's first). */
  private holds(kind: string, notice: string, record: string): boolean {
    return this.sql.exec('SELECT 1 FROM notices WHERE kind = ? AND notice = ? AND record = ? LIMIT 1', kind, notice, record).toArray().length > 0;
  }

  /** A record of `kind` was taken before the kind has its baseline, shown, arriving or erased: its notice is backlog
   * (H0's "Notices before a baseline": every id sent before the baseline is as already pushed), written and announced
   * never. With a baseline, a notice is met when its copy is shown (`shown`). */
  taken(kind: string, record: string, notice: StoreNotice | undefined): void {
    if (notice !== undefined && !this.had(kind)) this.sql.exec('INSERT OR IGNORE INTO notices (kind, notice, record) VALUES (?, ?, ?)', kind, notice.id, record);
  }

  /** A copy of `kind` became shown: its notice is written, and announced to `whose` where the id is new and the kind had
   * its baseline. */
  shown(kind: string, record: string, notice: StoreNotice | undefined, whose: StoreAudience, session: string | null): void {
    if (notice === undefined) return;
    const known = this.holds(kind, notice.id, record);
    this.sql.exec('INSERT OR IGNORE INTO notices (kind, notice, record) VALUES (?, ?, ?)', kind, notice.id, record);
    // The alias goes out with the notice it announces and is written nowhere (H5): the ledger keeps ids alone.
    if (!known && this.had(kind)) this.outgoing.push({ kind, record, notice: notice.id, line: notice.line, whose, session, ...(notice.alias === undefined ? {} : { alias: notice.alias }) });
  }

  /** Whether a record's id the ledger holds names a record the copy holds no longer (whole, or erased): one a matching
   * copy would let go. */
  orphaned(kind: string): boolean {
    return (
      this.sql
        .exec('SELECT 1 FROM notices n WHERE n.kind = ? AND NOT EXISTS (SELECT 1 FROM records r WHERE r.kind = n.kind AND r.id = n.record AND r.slot = 0) LIMIT 1', kind)
        .toArray().length > 0
    );
  }

  /**
   * The end of a step that touched `kind`: the baseline lost where the kind is not on, gained where it is and the copy
   * `matches` its list; and where it matches, every record's id whose record the copy no longer holds leaves.
   * `matches` is asked only where it decides something.
   */
  settle(kind: string, on: boolean, matches: () => boolean): void {
    if (!on) this.sql.exec('DELETE FROM baselines WHERE kind = ?', kind);
    const gains = on && !this.had(kind);
    if (!gains && !this.orphaned(kind)) return;
    if (!matches()) return;
    if (gains) this.sql.exec('INSERT OR IGNORE INTO baselines (kind) VALUES (?)', kind);
    this.sql.exec('DELETE FROM notices WHERE kind = ? AND NOT EXISTS (SELECT 1 FROM records r WHERE r.kind = notices.kind AND r.id = notices.record AND r.slot = 0)', kind);
  }

  /** The silent machine's copy went: the baselines with it, and the ledger, since the hub keeps a notice's id no longer
   * than the record. The next sync, a first one, announces nothing of what returns. */
  clear(): void {
    this.sql.exec('DELETE FROM notices');
    this.sql.exec('DELETE FROM baselines');
  }

  /** The ledger and the baselines, for a seam. */
  view(): { notices: Array<{ kind: string; notice: string; record: string }>; baselines: string[] } {
    return {
      notices: this.sql
        .exec<{ kind: string; notice: string; record: string }>('SELECT kind, notice, record FROM notices ORDER BY kind, notice, record')
        .toArray(),
      baselines: this.sql.exec<{ kind: string }>('SELECT kind FROM baselines ORDER BY kind').toArray().map((b) => b.kind),
    };
  }
}

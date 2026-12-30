// The browser's history (E4a execution document, Design §6; index migration 5's `browser_history`, in the browser's own
// database since P5 O3-A): one row per (partition, url), written on a tab's committed http(s) navigation and read by the
// address field as it is typed. History is a convenience, so browser data not in use (inert: the index not yet at 14,
// or a newer app's file) drops visits and suggests nothing rather than failing the navigation that fed it. The agent
// never reads this table in P1.
import { BROWSER_SUGGESTIONS_MAX } from '@shared/browser/tab';
import { isLoopbackLink } from '@shared/machine/loopback-link';
import type { BrowserDb } from './db';

const SUGGEST_PAGE = 200; // rows read at a time where some are passed over

export interface BrowserSuggestion {
  url: string;
  title: string | null;
}

// LIKE's wildcards in typed text are text.
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

export class BrowserHistoryStore {
  constructor(private readonly db: BrowserDb) {}

  // One visit at `at` (epoch ms); `typed` when the address field navigated. A row E4b imported stays 'imported'.
  visit(partition: string, url: string, { typed, at }: { typed: boolean; at: number }): void {
    if (this.db.inert) return;
    this.db.run(
      `INSERT INTO browser_history (partition, url, visit_count, typed_count, last_visit_ms, source) VALUES (?, ?, 1, ?, ?, 'maws')
       ON CONFLICT (partition, url) DO UPDATE SET visit_count = visit_count + 1, typed_count = typed_count + excluded.typed_count,
         last_visit_ms = excluded.last_visit_ms`,
      partition, url, typed ? 1 : 0, at,
    );
  }

  // The page's title for a URL already visited; a URL with no row gains none.
  setTitle(partition: string, url: string, title: string): void {
    if (this.db.inert) return;
    this.db.run('UPDATE browser_history SET title = ? WHERE partition = ? AND url = ?', title, partition, url);
  }

  // Rows whose URL or title holds `query` (ASCII case-insensitively, SQLite's LIKE), typed most first, then visited
  // most, then the latest; an empty query answers the most recent.
  suggest(partition: string, query: string, limit = BROWSER_SUGGESTIONS_MAX): BrowserSuggestion[] {
    return this.rows([partition], query, limit, 0).map(({ url, title }) => ({ url, title }));
  }

  // RW9 F5: for a tab that means another machine by `localhost`: the partition's rows without its own loopback pages, and
  // that machine's, kept under its storage (null: it has none), ranked as one.
  suggestElsewhere(partition: string, storage: string | null, query: string, limit = BROWSER_SUGGESTIONS_MAX): BrowserSuggestion[] {
    const kept: BrowserSuggestion[] = [];
    for (let skip = 0; ; skip += SUGGEST_PAGE) {
      const rows = this.rows(storage === null ? [partition] : [partition, storage], query, SUGGEST_PAGE, skip);
      for (const row of rows) {
        if (row.partition === partition && isLoopbackLink(row.url)) continue;
        if (kept.push({ url: row.url, title: row.title }) === limit) return kept;
      }
      if (rows.length < SUGGEST_PAGE) return kept;
    }
  }

  private rows(partitions: readonly string[], query: string, limit: number, skip: number): (BrowserSuggestion & { partition: string })[] {
    if (this.db.inert) return [];
    const of = JSON.stringify(partitions);
    return query === ''
      ? this.db.all('SELECT partition, url, title FROM browser_history WHERE partition IN (SELECT value FROM json_each(?)) ORDER BY last_visit_ms DESC LIMIT ? OFFSET ?', of, limit, skip)
      : this.db.all(
          `SELECT partition, url, title FROM browser_history WHERE partition IN (SELECT value FROM json_each(?1)) AND (url LIKE ?2 ESCAPE '\\' OR title LIKE ?2 ESCAPE '\\')
           ORDER BY typed_count DESC, visit_count DESC, last_visit_ms DESC LIMIT ?3 OFFSET ?4`,
          of, likePattern(query), limit, skip,
        );
  }

  // E4b's "Remove imported profile".
  removePartition(partition: string): void {
    if (this.db.inert) return;
    this.db.run('DELETE FROM browser_history WHERE partition = ?', partition);
  }

  // E4b start
  // An import's rows (E4b Design §6), in one transaction per call: Chrome's counts carried, so `suggest` ranks them as
  // Chrome's omnibox would. A conflict replaces the counts rather than adding (Decision Log 16), so importing the same
  // rows twice never doubles them; the later visit and a title the import lacks are kept. Answers the rows written. An
  // inert store fails the history category (Design §13) rather than dropping the rows silently, with the code an
  // unavailable index had (P5 O3-A), which the renderer words.
  importRows(partition: string, rows: readonly BrowserHistoryImportRow[]): number {
    if (this.db.inert) throw Object.assign(new Error('the browser data is not in use'), { code: 'indexUnavailable' });
    return this.db.transaction(() => {
      let written = 0;
      for (const row of rows) {
        written += this.db.run(
          `INSERT INTO browser_history (partition, url, title, visit_count, typed_count, last_visit_ms, source) VALUES (?, ?, ?, ?, ?, ?, 'imported')
           ON CONFLICT (partition, url) DO UPDATE SET visit_count = excluded.visit_count, typed_count = excluded.typed_count,
             last_visit_ms = max(last_visit_ms, excluded.last_visit_ms), title = coalesce(excluded.title, title), source = 'imported'`,
          partition, row.url, row.title, row.visitCount, row.typedCount, row.lastVisitMs,
        );
      }
      return written;
    });
  }

  // The boot sweep (E4b Design §14; Decision Log 26): every row of a partition named with `prefix` that `keep` does not
  // list, whatever its source (an import's rows, or visits a restored tab made in it); answers the rows removed.
  removeImportedExcept(prefix: string, keep: readonly string[]): number {
    if (this.db.inert) return 0;
    return this.db.run(
      'DELETE FROM browser_history WHERE substr(partition, 1, length(?1)) = ?1 AND partition NOT IN (SELECT value FROM json_each(?2))',
      prefix, JSON.stringify(keep),
    );
  }

  // A partition's rows, read by "Remove imported profile" just before E4a's `removePartition` (which answers nothing).
  countPartition(partition: string): number {
    if (this.db.inert) return 0;
    return this.db.get<{ rows: number }>('SELECT count(*) AS rows FROM browser_history WHERE partition = ?', partition)?.rows ?? 0;
  }
  // E4b end
}

// E4b start
// One row of a Chrome import (E4b's history decoder yields this shape): the URL as the browser serialises it.
export interface BrowserHistoryImportRow {
  url: string;
  title: string | null;
  visitCount: number;
  typedCount: number;
  lastVisitMs: number;
}
// E4b end

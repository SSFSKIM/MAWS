// The browser's history (E4a execution document, Design §6; index migration 5, the browser's own database since P5
// O3-A): one row per (partition, url), fed by the tabs' committed navigations and read by the address field's
// suggestions.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserDataFile, browserDataIn } from '../../../../test/support/browser-data';
import { tempDir } from '../../../../test/support/index-fixture';
import type { BrowserData } from './index';

const P = 'persist:maws-browser';
const OTHER = 'persist:maws-chrome-Default';

describe('BrowserHistoryStore', () => {
  let dir: ReturnType<typeof tempDir>;
  let path: string;
  let data: BrowserData;
  const raw = <T,>(sql: string, ...params: (string | number)[]): T[] => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare(sql).all(...params) as T[];
    } finally {
      db.close();
    }
  };
  const row = (url: string, partition = P) =>
    raw<{ visit_count: number; typed_count: number; last_visit_ms: number; title: string | null; source: string }>(
      'SELECT visit_count, typed_count, last_visit_ms, title, source FROM browser_history WHERE partition = ? AND url = ?', partition, url,
    )[0];

  beforeEach(() => {
    dir = tempDir();
    path = browserDataFile(dir.path);
    data = browserDataIn(dir.path);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    data.close();
    dir.dispose();
  });

  it('counts each visit, and a typed one apart, keeping the latest time', () => {
    data.history.visit(P, 'https://a.example/', { typed: false, at: 1000 });
    expect(row('https://a.example/')).toEqual({ visit_count: 1, typed_count: 0, last_visit_ms: 1000, title: null, source: 'maws' });
    data.history.visit(P, 'https://a.example/', { typed: true, at: 2000 });
    expect(row('https://a.example/')).toEqual({ visit_count: 2, typed_count: 1, last_visit_ms: 2000, title: null, source: 'maws' });
  });

  // RW9 F5
  it('suggests, where localhost means another machine, that machine’s pages and none of this one’s, ranked with the rest', () => {
    const THERE = 'persist:maws-machine-0123456789abcdef';
    for (let i = 0; i < 250; i++) data.history.visit(P, `http://localhost:3000/${i}`, { typed: true, at: 5000 + i });
    data.history.visit(P, 'http://127.0.0.1:8080/', { typed: true, at: 6000 });
    data.history.visit(P, 'https://localhost.example/', { typed: false, at: 1000 });
    data.history.visit(THERE, 'http://localhost:3000/', { typed: false, at: 2000 });
    data.history.setTitle(THERE, 'http://localhost:3000/', 'B’s');
    data.history.visit('persist:maws-machine-fedcba9876543210', 'http://localhost:3000/', { typed: false, at: 2000 });
    const all = [{ url: 'http://localhost:3000/', title: 'B’s' }, { url: 'https://localhost.example/', title: null }];
    expect(data.history.suggestElsewhere(P, THERE, 'local')).toEqual(all);
    expect(data.history.suggestElsewhere(P, THERE, '')).toEqual(all);
    expect(data.history.suggestElsewhere(P, THERE, '', 1)).toEqual(all.slice(0, 1));
    expect(data.history.suggestElsewhere(P, null, 'local')).toEqual(all.slice(1));
    expect(data.history.suggest(P, 'localhost:3000').every(({ title }) => title === null)).toBe(true);
  });

  it('keeps an imported row imported when it is visited again', () => {
    data.close();
    const db = new DatabaseSync(path);
    db.prepare("INSERT INTO browser_history (partition, url, title, visit_count, typed_count, last_visit_ms, source) VALUES (?, ?, 'Imported', 5, 2, 10, 'imported')").run(OTHER, 'https://i.example/');
    db.close();
    data = browserDataIn(dir.path);
    data.history.visit(OTHER, 'https://i.example/', { typed: false, at: 20 });
    expect(row('https://i.example/', OTHER)).toEqual({ visit_count: 6, typed_count: 2, last_visit_ms: 20, title: 'Imported', source: 'imported' });
  });

  it('suggests rows whose URL or title holds the query, any case, typed first, then most visited, then most recent', () => {
    const visit = (url: string, at: number, typed = false) => data.history.visit(P, url, { typed, at });
    visit('https://docs.example/electron', 1);
    visit('https://docs.example/electron', 2);
    visit('https://wiki.example/Electron_(software)', 3, true);
    visit('https://news.example/', 4);
    data.history.setTitle(P, 'https://news.example/', 'ELECTRON weekly');
    visit('https://recent.example/electron', 5);
    visit('https://unrelated.example/', 6);
    data.history.visit(OTHER, 'https://docs.example/electron-other', { typed: true, at: 7 });

    expect(data.history.suggest(P, 'Electron')).toEqual([
      { url: 'https://wiki.example/Electron_(software)', title: null }, // typed once
      { url: 'https://docs.example/electron', title: null }, // visited twice
      { url: 'https://recent.example/electron', title: null }, // once, the latest
      { url: 'https://news.example/', title: 'ELECTRON weekly' }, // by its title
    ]);
    expect(data.history.suggest(P, 'electron', 2)).toHaveLength(2);
    expect(data.history.suggest(OTHER, 'electron')).toEqual([{ url: 'https://docs.example/electron-other', title: null }]);
  });

  it('answers the eight most recent for an empty query, and treats LIKE’s wildcards as text', () => {
    for (let n = 1; n <= 10; n += 1) data.history.visit(P, `https://s${n}.example/`, { typed: n === 1, at: n });
    expect(data.history.suggest(P, '').map((s) => s.url)).toEqual([10, 9, 8, 7, 6, 5, 4, 3].map((n) => `https://s${n}.example/`));
    data.history.visit(P, 'https://q.example/?p=50%25_off', { typed: false, at: 11 });
    expect(data.history.suggest(P, '%').map((s) => s.url)).toEqual(['https://q.example/?p=50%25_off']);
    expect(data.history.suggest(P, '_off').map((s) => s.url)).toEqual(['https://q.example/?p=50%25_off']);
    expect(data.history.suggest(P, 's_.')).toEqual([]);
  });
});

// E4b start
describe('BrowserHistoryStore.removeImportedExcept (E4b Design §14: the boot sweep’s history pattern)', () => {
  let dir: ReturnType<typeof tempDir>;
  let data: BrowserData;
  beforeEach(() => {
    dir = tempDir();
    data = browserDataIn(dir.path);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    data.close();
    dir.dispose();
  });

  it('removes every row of a prefixed partition no record lists, whatever its source, and nothing else', () => {
    const history = data.history;
    const LISTED = 'persist:maws-chrome-Profile 1';
    const ORPHAN = 'persist:maws-chrome-Default';
    for (const partition of [P, LISTED, ORPHAN]) history.visit(partition, 'https://a.example/', { typed: false, at: 1 });
    history.visit(ORPHAN, 'https://b.example/', { typed: false, at: 2 });
    expect(history.removeImportedExcept('persist:maws-chrome-', [LISTED])).toBe(2);
    expect(history.suggest(ORPHAN, '')).toEqual([]);
    expect(history.suggest(LISTED, '')).toHaveLength(1);
    expect(history.suggest(P, '')).toHaveLength(1);
    expect(history.removeImportedExcept('persist:maws-chrome-', [])).toBe(1);
  });

  it('counts one partition\'s rows, for the removal\'s answer (E4a\'s removePartition answers nothing)', () => {
    const history = data.history;
    const IMPORTED = 'persist:maws-chrome-Default';
    history.visit(IMPORTED, 'https://a.example/', { typed: false, at: 1 });
    history.visit(IMPORTED, 'https://b.example/', { typed: false, at: 2 });
    history.visit(P, 'https://a.example/', { typed: false, at: 1 });
    expect(history.countPartition(IMPORTED)).toBe(2);
    history.removePartition(IMPORTED);
    expect(history.countPartition(IMPORTED)).toBe(0);
    expect(history.countPartition(P)).toBe(1);
  });
});

describe('BrowserHistoryStore.importRows (E4b Design §6; Decision Log 16: Chrome’s counts carried, a conflict replaces)', () => {
  let dir: ReturnType<typeof tempDir>;
  let path: string;
  let data: BrowserData;
  const IMPORTED = 'persist:maws-chrome-Default';
  const rowOf = (url: string) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return db.prepare('SELECT title, visit_count, typed_count, last_visit_ms, source FROM browser_history WHERE partition = ? AND url = ?').get(IMPORTED, url);
    } finally {
      db.close();
    }
  };
  const rows = [
    { url: 'https://a.example/', title: 'A', visitCount: 40, typedCount: 7, lastVisitMs: 5000 },
    { url: 'https://b.example/', title: null, visitCount: 3, typedCount: 0, lastVisitMs: 4000 },
  ];
  beforeEach(() => {
    dir = tempDir();
    path = browserDataFile(dir.path);
    data = browserDataIn(dir.path);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    data.close();
    dir.dispose();
  });

  it('inserts the rows as imported with Chrome’s counts, so suggest ranks them as Chrome would', () => {
    expect(data.history.importRows(IMPORTED, rows)).toBe(2);
    expect(rowOf('https://a.example/')).toEqual({ title: 'A', visit_count: 40, typed_count: 7, last_visit_ms: 5000, source: 'imported' });
    expect(rowOf('https://b.example/')).toEqual({ title: null, visit_count: 3, typed_count: 0, last_visit_ms: 4000, source: 'imported' });
    expect(data.history.suggest(IMPORTED, 'example').map((s) => s.url)).toEqual(['https://a.example/', 'https://b.example/']);
    expect(data.history.suggest('persist:maws-browser', '')).toEqual([]);
  });

  it('over a row visited in MAWS: replaces the counts, keeps the later visit and a title the import lacks, marks it imported', () => {
    data.history.visit(IMPORTED, 'https://b.example/', { typed: true, at: 9000 });
    data.history.setTitle(IMPORTED, 'https://b.example/', 'Seen in MAWS');
    data.history.importRows(IMPORTED, rows);
    expect(rowOf('https://b.example/')).toEqual({ title: 'Seen in MAWS', visit_count: 3, typed_count: 0, last_visit_ms: 9000, source: 'imported' });
  });
});
// E4b end

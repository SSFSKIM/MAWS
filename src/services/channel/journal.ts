// The project channel's journal (P5 O8 M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces
// §O; the index's ADDED_TABLES): the to-human entries this machine's sessions wrote, per org project, as `channel.history`
// pages them. An entry is recorded once by its `src` (a resend, a replayed batch or a state stated again adds nothing),
// and the journal keeps the newest CHANNEL_BOUNDS.perProject of each project and nothing older than
// CHANNEL_BOUNDS.maxAgeMs: pruned at each record and at start, and never read past the age bound in between. An entry's
// words are kept to a size the desk hub carries as one event, cut with a visible marker past it (`boundedEntry`).
import { sheetOfSrc, type HostEntry, type NewHostEntry } from '@shared/ipc/schema/channel';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { Db } from '../index/db';

export const CHANNEL_BOUNDS = {
  perProject: 2_000,
  maxAgeMs: 30 * 24 * 60 * 60_000,
  // What one entry's words may take, in UTF-8 bytes, and a question's options. The desk hub refuses an event over 1 MiB of
  // canonical JSON (apps/desk-hub/src/objects/log-store.ts:79, FRAME_LIMIT at apps/desk-hub/src/protocol/parts.ts:5);
  // the entry rides in one with its envelope, possibly sealed (base64, 4/3) after JSON's escaping (up to 6 bytes for a
  // control character's one), so its words are held to an eighth of that and less: 64 KiB of text and 32 options of 512
  // bytes, 80 KiB, at most 640 KiB on the wire.
  textBytes: 64 * 1024,
  choiceBytes: 512,
  choices: 32,
  // What lane B holds while a session's project waits for its org id at start (./lane-b.ts), the oldest let go past it.
  held: 1_000,
  // The most a `channel.history` page is, in bytes of its entries' JSON, whatever its `limit` (the endpoint's page is held
  // to the same, src/endpoint/channel-view.ts): 200 entries at the text bound would be ~13 MiB. A page holds its first
  // entry whatever its size (at most ~640 KiB, above), and `more` says an older entry remains.
  pageBytes: 1024 * 1024,
} as const;

// What ends a text cut at its bound.
export const CUT_MARKER = '\n… [cut]';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The text whole when it fits `bytes`, else cut at a character and ended with CUT_MARKER, `bytes` in all.
function cut(text: string, bytes: number): string {
  const encoded = encoder.encode(text);
  if (encoded.length <= bytes) return text;
  let end = bytes - encoder.encode(CUT_MARKER).length;
  while (end > 0 && (encoded[end]! & 0xc0) === 0x80) end -= 1; // a continuation byte: back to its character's start
  return decoder.decode(encoded.subarray(0, end)) + CUT_MARKER;
}

// The entry with its words within CHANNEL_BOUNDS: its text and each option cut at their bound, and no option past the
// count.
export function boundedEntry(entry: NewHostEntry): NewHostEntry {
  const text = cut(entry.text, CHANNEL_BOUNDS.textBytes);
  if (entry.choices === undefined) return text === entry.text ? entry : { ...entry, text };
  return { ...entry, text, choices: entry.choices.slice(0, CHANNEL_BOUNDS.choices).map((choice) => cut(choice, CHANNEL_BOUNDS.choiceBytes)) };
}

interface EntryRow {
  id: number;
  project: string;
  app_session_id: string | null;
  engine_session_id: string | null;
  lane: HostEntry['lane'];
  kind: HostEntry['kind'];
  text: string;
  choices: string | null; // JSON, a question's options
  at: number; // epoch ms
  src: string;
}

const entryOf = (row: EntryRow): HostEntry => ({
  id: String(row.id), project: row.project, appSessionId: row.app_session_id as AppSessionId | null, engineSessionId: row.engine_session_id as SessionId | null,
  lane: row.lane, kind: row.kind, text: row.text, ...(row.choices === null ? {} : { choices: JSON.parse(row.choices) as string[] }), at: new Date(row.at).toISOString(), src: row.src,
});

/** An entry as the Messages page counts it: the journal's own number, and `at` in epoch milliseconds. */
export interface ToldEntry {
  id: number;
  project: string;
  appSessionId: AppSessionId | null;
  engineSessionId: SessionId | null;
  kind: HostEntry['kind'];
  at: number;
  src: string;
  call: string | null;
}
/** The same, with its words. */
export interface SpokenEntry extends ToldEntry { text: string; choices: string[] }
type ToldRow = Pick<EntryRow, 'id' | 'project' | 'app_session_id' | 'engine_session_id' | 'kind' | 'at' | 'src'> & { call: string | null };
type SpokenRow = ToldRow & Pick<EntryRow, 'text' | 'choices'>;
const toldOf = (row: ToldRow): ToldEntry => ({ id: row.id, project: row.project, appSessionId: row.app_session_id as AppSessionId | null, engineSessionId: row.engine_session_id as SessionId | null, kind: row.kind, at: row.at, src: row.src, call: row.call });
const spokenOf = (row: SpokenRow): SpokenEntry => ({ ...toldOf(row), text: row.text, choices: row.choices === null ? [] : (JSON.parse(row.choices) as string[]) });

// A MAWS-run session's words reach the journal by both lanes, lane B's at once and lane A's once sminos wrote them down,
// under two origins: the same words of the same session are one message, lane A's.
const LANE_A = `FROM channel_entries a WHERE channel_entries.lane = 'B' AND a.project = channel_entries.project AND a.lane = 'A'
  AND a.at BETWEEN channel_entries.at - 1000 AND channel_entries.at + 86400000 AND a.kind = channel_entries.kind
  AND a.engine_session_id = channel_entries.engine_session_id AND a.text = channel_entries.text`;
const ONCE = `NOT EXISTS (SELECT 1 ${LANE_A})`;
const NEWEST_FIRST = 'ORDER BY at DESC, id DESC';

// The question sheet's C5, M5's fix wave 2: where a sheet question stands in the journal (the project of its first
// question row, by either lane; null while only an outcome is held) and the projects that hold its outcome.
interface SheetPlace {
  project: string | null;
  answered: Set<string>;
}
const sheetKey = (engineSessionId: string, id: string) => `${engineSessionId}\n${id}`;

export class ChannelJournal {
  // The sheet entries' places (`sheetSrc`'s srcs), loaded by one read when first asked and kept with each row recorded;
  // dropped when a prune deletes a row, and loaded again at the next ask. No sheet lookup scans the table otherwise.
  private sheets: Map<string, SheetPlace> | null = null;

  constructor(private readonly db: Db) {}

  /**
   * The entry as the journal now holds it; null when its `src` is already recorded, or when the bounds would not keep it
   * (older than the age bound, or than every entry its project keeps). `entry.at` is a valid ISO-8601 time (the schema's).
   * Its words are kept within CHANNEL_BOUNDS (`boundedEntry`).
   */
  record(said: NewHostEntry, now: number): HostEntry | null {
    const entry = boundedEntry(said);
    const at = Date.parse(entry.at);
    const stored = this.db.transaction(() => {
      const added = this.db.run(
        'INSERT INTO channel_entries (project, app_session_id, engine_session_id, lane, kind, text, choices, at, src, call) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(src) DO NOTHING',
        entry.project, entry.appSessionId, entry.engineSessionId, entry.lane, entry.kind, entry.text, entry.choices === undefined ? null : JSON.stringify(entry.choices), at, entry.src, entry.call ?? null,
      );
      if (added === 0) {
        // sminos sends its last 50 again: a row from before the column takes its call then
        if (entry.call !== undefined) this.db.run('UPDATE channel_entries SET call = ? WHERE src = ? AND call IS NULL', entry.call, entry.src);
        return null;
      }
      this.prune(now, entry.project);
      const row = this.db.get<EntryRow>('SELECT * FROM channel_entries WHERE src = ?', entry.src);
      return row === null ? null : entryOf(row);
    });
    if (stored !== null && this.sheets !== null) noteSheet(this.sheets, stored.src, stored.kind, stored.project); // once committed
    return stored;
  }

  // Whether an entry of this `src` is held (lane B answers only a question it recorded).
  has(src: string): boolean {
    return this.db.get('SELECT 1 AS held FROM channel_entries WHERE src = ?', src) !== null;
  }

  /**
   * Where a sheet question is recorded (`sheetSrc`'s `<project>/sheet/<engine session>/<id>`, by either lane): the project
   * of its first question row, and whether its outcome is recorded there; null when no question row holds it. A question
   * and its outcome stay on that project whatever project the session joins later (the question sheet's composite, §11).
   */
  sheetPlace(engineSessionId: string, id: string): { project: string; answered: boolean } | null {
    const place = this.sheetPlaces().get(sheetKey(engineSessionId, id));
    if (place === undefined || place.project === null) return null;
    return { project: place.project, answered: place.answered.has(place.project) };
  }

  /** The project a sheet question is recorded under (`sheetPlace`), null when none holds it. */
  sheetQuestionProject(engineSessionId: string, id: string): string | null {
    return this.sheetPlace(engineSessionId, id)?.project ?? null;
  }

  private sheetPlaces(): Map<string, SheetPlace> {
    if (this.sheets !== null) return this.sheets;
    const sheets = new Map<string, SheetPlace>();
    for (const row of this.db.all<Pick<EntryRow, 'project' | 'kind' | 'src'>>("SELECT project, kind, src FROM channel_entries WHERE kind IN ('question', 'answered') AND instr(src, '/sheet/') > 0 ORDER BY id")) noteSheet(sheets, row.src, row.kind, row.project);
    this.sheets = sheets;
    return sheets;
  }

  /** A project's entries, newest first (one time ordered by arrival), `limit` of them from before the entry `before` names. */
  history({ project, before, limit }: { project: string; before?: string; limit: number }, now: number): { entries: HostEntry[]; more: boolean } {
    const cutoff = now - CHANNEL_BOUNDS.maxAgeMs;
    let rows: EntryRow[];
    if (before === undefined) {
      rows = this.db.all<EntryRow>(`SELECT * FROM channel_entries WHERE project = ? AND at >= ? ${NEWEST_FIRST} LIMIT ?`, project, cutoff, limit + 1);
    } else {
      const cursor = /^[1-9][0-9]{0,15}$/.test(before) ? this.db.get<Pick<EntryRow, 'id' | 'at'>>('SELECT id, at FROM channel_entries WHERE id = ? AND project = ?', Number(before), project) : null;
      if (cursor === null || cursor.at < cutoff) return { entries: [], more: false }; // pruned past the bounds, with all before it
      rows = this.db.all<EntryRow>(
        `SELECT * FROM channel_entries WHERE project = ? AND at >= ? AND (at < ? OR (at = ? AND id < ?)) ${NEWEST_FIRST} LIMIT ?`,
        project, cutoff, cursor.at, cursor.at, cursor.id, limit + 1,
      );
    }
    const entries: HostEntry[] = [];
    let bytes = 0;
    for (const row of rows.slice(0, limit)) {
      const entry = entryOf(row);
      bytes += Buffer.byteLength(JSON.stringify(entry));
      if (entries.length > 0 && bytes > CHANNEL_BOUNDS.pageBytes) break;
      entries.push(entry);
    }
    return { entries, more: rows.length > entries.length };
  }

  // ---- the Messages page's reads (src/services/messages/service.ts) ------------------------------------------------------

  /** Every entry kept, without its words, oldest first. */
  told(now: number): ToldEntry[] {
    const since = now - CHANNEL_BOUNDS.maxAgeMs;
    return this.db.all<ToldRow>(`SELECT id, project, app_session_id, engine_session_id, kind, at, src, call FROM channel_entries WHERE at >= ? AND ${ONCE} ORDER BY at, id`, since).map(toldOf);
  }

  /** Each origin a message or a question kept was recorded under, with the number of the entry `told` tells it as: of a session's same words said twice, the nearest in time. */
  origins(now: number): { src: string; id: number }[] {
    return this.db.all<{ src: string; id: number }>(`SELECT src, COALESCE((SELECT id FROM (SELECT a.id AS id, a.call IS NOT channel_entries.call AS other, ABS(a.at - channel_entries.at) AS apart ${LANE_A}) ORDER BY other, apart, id LIMIT 1), id) AS id FROM channel_entries WHERE at >= ? AND kind != 'answered'`, now - CHANNEL_BOUNDS.maxAgeMs);
  }

  /** The newest entry's number, 0 with none: it moves with every entry recorded. */
  newest(): number {
    return this.db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM channel_entries')?.id ?? 0;
  }

  /** A project's messages and questions, newest first, `limit` of them from before the entry `before`; an unknown one answers none. */
  tellings(project: string, { before, limit }: { before: number | null; limit: number }, now: number): SpokenEntry[] {
    const since = now - CHANNEL_BOUNDS.maxAgeMs;
    const cursor = before === null ? null : this.db.get<Pick<EntryRow, 'id' | 'at'>>('SELECT id, at FROM channel_entries WHERE id = ? AND project = ?', before, project);
    if (before !== null && cursor === null) return [];
    const from = cursor === null ? '' : 'AND (at < ? OR (at = ? AND id < ?))';
    return this.db
      .all<SpokenRow>(`SELECT * FROM channel_entries WHERE project = ? AND at >= ? AND kind != 'answered' AND ${ONCE} ${from} ${NEWEST_FIRST} LIMIT ?`, project, since, ...(cursor === null ? [] : [cursor.at, cursor.at, cursor.id]), limit)
      .map(spokenOf);
  }

  /** The entries `ids` names, newest first. */
  spoken(ids: readonly number[]): SpokenEntry[] {
    if (ids.length === 0) return [];
    return this.db.all<SpokenRow>(`SELECT * FROM channel_entries WHERE id IN (SELECT value FROM json_each(?)) ${NEWEST_FIRST}`, JSON.stringify(ids)).map(spokenOf);
  }

  /** The answers a project's sessions were given at or after `since`, oldest first. */
  answersSince(project: string, since: number): SpokenEntry[] {
    return this.db.all<SpokenRow>("SELECT * FROM channel_entries WHERE project = ? AND at >= ? AND kind = 'answered' ORDER BY at, id", project, since).map(spokenOf);
  }

  // Every entry past the age bound; and, given a project, its entries past the newest CHANNEL_BOUNDS.perProject.
  prune(now: number, project?: string): void {
    let deleted = this.db.run('DELETE FROM channel_entries WHERE at < ?', now - CHANNEL_BOUNDS.maxAgeMs);
    if (project !== undefined) {
      deleted += this.db.run(
        `DELETE FROM channel_entries WHERE id IN (SELECT id FROM channel_entries WHERE project = ? ${NEWEST_FIRST} LIMIT -1 OFFSET ?)`,
        project, CHANNEL_BOUNDS.perProject,
      );
    }
    if (deleted > 0) this.sheets = null; // a sheet row may have gone: loaded again when next asked
  }
}

// A sheet row recorded: its question's first project, or its outcome's project.
function noteSheet(sheets: Map<string, SheetPlace>, src: string, kind: string, project: string): void {
  const sheet = sheetOfSrc(src);
  if (sheet === null || sheet.kind !== kind) return;
  const key = sheetKey(sheet.engineSessionId, sheet.id);
  const place = sheets.get(key) ?? { project: null, answered: new Set<string>() };
  sheets.set(key, place);
  if (kind === 'question') place.project ??= project;
  else place.answered.add(project);
}

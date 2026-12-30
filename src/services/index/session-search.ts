import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { titleFromPrompt } from '@shared/sessions/prompt-title';
import type { Place } from '@shared/graph/history-place';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { SearchCheckpoint, SearchSpan } from '@shared/ipc/schema/fs';
import { SESSION_SEARCH_LIMIT } from '@shared/ipc/schema/session';
import { SearchTextReader } from '../../engine-host/fs/search-text';
import type { Db } from './db';

/**
 * RW10 X8: `sessionId`, the engine session whose conversation (its text, or the title it gave) matched, read with the
 * match; null for a title of a session that has had several, where the one it describes now didn't give it.
 */
export interface SessionSearchHit { appSessionId: AppSessionId; snippet: string | null; sessionId: SessionId | null; place?: Place; locate?: string; title?: string; lastAt?: string }
type Within = readonly { app: string; session: string | null }[];
interface TextStamp { appId: AppSessionId; sessionId: SessionId; size: number; mtimeMs: number }
const TITLE = "coalesce(json_extract(s.title_override, '$.text'), s.custom_title, s.ai_title, s.first_prompt, '')";
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): a row's text is its described
// transcript's, which is its engine session's but between a continuation and the successor's first summary
const DESCRIBED = 'coalesce(s.described_session_id, s.engine_session_id)';
// RW10 X8: whose the title is. A row that has had several engine sessions keeps the title and the first prompt of the ones
// before where its own conversation gave none, and a name the person gave it says not when they did.
const ALONE = `s.only_session_id = ${DESCRIBED}`;
const TITLED = `CASE WHEN ${ALONE} THEN ${DESCRIBED} WHEN s.title_override IS NOT NULL THEN NULL
  WHEN coalesce(s.custom_title, s.ai_title, s.first_prompt) IS CASE WHEN s.custom_title IS NOT NULL THEN json_extract(s.summary, '$.customTitle') WHEN s.ai_title IS NOT NULL THEN json_extract(s.summary, '$.aiTitle') ELSE json_extract(s.summary, '$.firstPrompt') END THEN ${DESCRIBED} END`;
/** One of `within`'s pairs, as SQL compares it. */
const pair = (app: string, session: string | null) => `${app}\n${session ?? ''}`;
const SAME_STAMP = `st.session_id = ${DESCRIBED} AND st.size = s.transcript_size AND st.mtime_ms = s.transcript_mtime_ms`;
const BOUND = `SELECT 1 FROM sessions s WHERE s.app_id = ? AND ${DESCRIBED} = ?`;
// session.search accepts at most 1000 UTF-16 code units. Retaining that much of
// the preceding text makes every accepted literal searchable across page edges.
const OVERLAP = 1000;

// The overlap is part of the searchable text, so its message starts have to travel with it too.
interface Starts { length: number; spans: SearchSpan[] }
function joined(previous: Starts | null, overlap: number, spans: SearchSpan[]): SearchSpan[] {
  if (!overlap) return spans;
  const kept: SearchSpan[] = [];
  if (previous) {
    const drop = previous.length - overlap;
    for (const [start, message, block] of previous.spans) {
      if (start <= drop) kept.length = 0;
      const at = Math.max(0, start - drop);
      kept.push(block === undefined ? [at, message] : [at, message!, block]);
    }
  }
  for (const [start, message, block] of spans) kept.push(block === undefined ? [start + overlap, message] : [start + overlap, message!, block]);
  return kept;
}

function firstPlace(conversation: SessionId, spans: SearchSpan[]): Place | undefined {
  const [, message, block] = spans.find(([, id]) => !!id) ?? [];
  return message ? { conversation, message: message as MessageUuid, ...(block !== undefined && { block }) } : undefined;
}

function matchIn(text: string, query: string, conversation: SessionId, spans: SearchSpan[]) {
  const found = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu').exec(text);
  if (!found) return null;
  const at = found.index;
  const [, message, block] = spans.findLast(([start]) => start <= at) ?? [];
  const place: Place | undefined = message ? { conversation, message: message as MessageUuid, words: found[0], ...(block !== undefined && { block }) } : undefined;
  const start = Math.max(0, at - 40);
  const end = at + found[0].length + 65;
  return { snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''), ...(place && { place }) };
}

const permitted = (session: string) => `AND (s.app_id || char(10) || coalesce(${session}, '')) IN (SELECT value FROM json_each(?))`;
const cutFor = (within?: Within, sessions?: readonly string[]) => (session: string) =>
  within ? permitted(session) : sessions ? 'AND s.app_id IN (SELECT value FROM json_each(?))' : '';
const names = (within?: Within, sessions?: readonly string[]) =>
  within ? [JSON.stringify(within.map(({ app, session }) => pair(app, session)))] : sessions ? [JSON.stringify(sessions)] : [];

export class SessionSearchStore {
  // Even a disk-full/read-only failure must stop polling. Only stamps that could
  // not be persisted live here; ordinary failures and successes remain in SQLite.
  private readonly unpersisted = new Map<AppSessionId, TextStamp>();
  constructor(private readonly db: Db) {}
  current(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number): boolean {
    return !this.failedWrite(appId, sessionId, size, mtimeMs) && this.stamped(appId, sessionId, size, mtimeMs, 'ready');
  }
  failed(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number): boolean {
    return this.failedWrite(appId, sessionId, size, mtimeMs) || this.stamped(appId, sessionId, size, mtimeMs, 'error');
  }
  private failedWrite(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number): boolean {
    const stamp = this.unpersisted.get(appId);
    return stamp?.sessionId === sessionId && stamp.size === size && stamp.mtimeMs === mtimeMs;
  }
  private stamped(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number, status: string): boolean {
    return this.db.get('SELECT 1 FROM session_text_state WHERE app_id = ? AND session_id = ? AND size = ? AND mtime_ms = ? AND status = ?', appId, sessionId, size, mtimeMs, status) !== null;
  }
  // Where a ready text ended, for the next pass to resume at; null when the text is not ready, or was written without one.
  resume(appId: AppSessionId, sessionId: SessionId): SearchCheckpoint | null {
    const row = this.db.get<{ resume: string | null }>(`SELECT st.resume FROM session_text_state st JOIN sessions s ON s.app_id = st.app_id AND ${DESCRIBED} = st.session_id WHERE st.app_id = ? AND st.session_id = ? AND st.status = 'ready'`, appId, sessionId);
    return row?.resume ? JSON.parse(row.resume) as SearchCheckpoint : null;
  }
  replace(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number, body: string, complete = true, checkpoint: SearchCheckpoint | null = null, spans?: SearchSpan[]): void {
    this.db.transaction(() => {
      // A deleted/rebound session must never get an old in-flight read attached to it.
      if (!this.db.get(BOUND, appId, sessionId)) return;
      this.db.run("INSERT INTO session_text_state(app_id, session_id, size, mtime_ms, status) VALUES (?, ?, ?, ?, 'indexing') ON CONFLICT(app_id) DO UPDATE SET session_id=excluded.session_id, size=excluded.size, mtime_ms=excluded.mtime_ms, status='indexing', tail='', resume=NULL", appId, sessionId, size, mtimeMs);
      this.db.run('DELETE FROM session_text_chunks WHERE app_id = ?', appId);
      this.append(appId, sessionId, body, complete, checkpoint, spans);
    });
  }
  // The first page of a pass that carries on from `from` (a stored checkpoint's offset): the text after it joins what is
  // stored, whose tail keeps the overlap. Until the pass completes the checkpoint is gone, so a pass cut short (the
  // text is then only part-appended) is never resumed, and the next one reads the whole file. False when the stored
  // text is no longer ready at `from`.
  extend(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number, from: number, body: string, complete = true, checkpoint: SearchCheckpoint | null = null, spans?: SearchSpan[]): boolean {
    return this.db.transaction(() => {
      if (this.resume(appId, sessionId)?.offset !== from) return false;
      this.db.run("UPDATE session_text_state SET size = ?, mtime_ms = ?, status = 'indexing', resume = NULL WHERE app_id = ?", size, mtimeMs, appId);
      this.append(appId, sessionId, body, complete, checkpoint, spans);
      return true;
    });
  }
  append(appId: AppSessionId, sessionId: SessionId, body: string, complete: boolean, checkpoint: SearchCheckpoint | null = null, spans?: SearchSpan[]): void {
    this.db.transaction(() => {
      const state = this.db.get<{ tail: string }>(`SELECT st.tail FROM session_text_state st JOIN sessions s ON s.app_id = st.app_id AND ${DESCRIBED} = st.session_id WHERE st.app_id = ? AND st.session_id = ? AND st.status = 'indexing'`, appId, sessionId);
      if (!state) return;
      const text = state.tail + body;
      if (body) {
        const prior = state.tail && spans ? this.db.get<{ spans: string | null }>('SELECT spans FROM session_text_chunks WHERE app_id = ? ORDER BY id DESC LIMIT 1', appId)?.spans : null;
        const starts = spans ? JSON.stringify({ length: text.length, spans: joined(prior ? JSON.parse(prior) as Starts : null, state.tail.length, spans) }) : null;
        const chunk = this.db.prepare('INSERT INTO session_text_chunks(app_id, spans) VALUES (?, ?)').run(appId, starts).lastInsertRowid;
        this.db.run('INSERT INTO session_text(rowid, body) VALUES (?, ?)', chunk, text);
      }
      this.db.run('UPDATE session_text_state SET tail = ?, status = ?, resume = ? WHERE app_id = ?', text.slice(-OVERLAP), complete ? 'ready' : 'indexing', complete && checkpoint ? JSON.stringify(checkpoint) : null, appId);
      if (complete) this.db.defer(`session-search:${appId}`, () => this.unpersisted.delete(appId));
    });
  }
  fail(appId: AppSessionId, sessionId: SessionId, size: number, mtimeMs: number): void {
    if (!this.db.get(BOUND, appId, sessionId)) return;
    try {
      this.db.transaction(() => {
        // the text stored is of the engine session read last: another's stamp must not take it over (RW10 X8)
        if (this.db.get('SELECT 1 FROM session_text_state WHERE app_id = ? AND session_id <> ?', appId, sessionId)) this.db.run('DELETE FROM session_text_chunks WHERE app_id = ?', appId);
        this.db.run("INSERT INTO session_text_state(app_id, session_id, size, mtime_ms, status) VALUES (?, ?, ?, ?, 'error') ON CONFLICT(app_id) DO UPDATE SET session_id=excluded.session_id, size=excluded.size, mtime_ms=excluded.mtime_ms, status='error', tail=CASE WHEN session_id = excluded.session_id THEN tail ELSE '' END, resume=CASE WHEN session_id = excluded.session_id THEN resume ELSE NULL END", appId, sessionId, size, mtimeMs);
      });
    } catch (error) { this.unpersisted.set(appId, { appId, sessionId, size, mtimeMs }); throw error; }
  }
  retryFailures(): void {
    this.db.run("UPDATE session_text_state SET status = 'indexing' WHERE status = 'error'");
    this.unpersisted.clear();
  }
  indexing(within?: Within, sessions?: readonly string[]): boolean {
    const pending = `FROM sessions s LEFT JOIN session_text_state st ON st.app_id = s.app_id
      WHERE s.archived = 0 AND s.transcript_path IS NOT NULL AND (st.app_id IS NULL OR NOT (${SAME_STAMP}) OR st.status = 'indexing') ${cutFor(within, sessions)(DESCRIBED)}`;
    if (this.unpersisted.size === 0) return this.db.get(`SELECT 1 ${pending} LIMIT 1`, ...names(within, sessions)) !== null;
    return this.db.all<TextStamp>(`SELECT s.app_id AS appId, ${DESCRIBED} AS sessionId, s.transcript_size AS size, s.transcript_mtime_ms AS mtimeMs ${pending}`, ...names(within, sessions))
      .some((stamp) => !this.failedWrite(stamp.appId, stamp.sessionId, stamp.size, stamp.mtimeMs));
  }
  incomplete(within?: Within, sessions?: readonly string[]): boolean {
    if (this.db.get(`SELECT 1 FROM sessions s JOIN session_text_state st ON st.app_id = s.app_id
      WHERE s.archived = 0 AND s.transcript_path IS NOT NULL AND ${SAME_STAMP} AND st.status = 'error' ${cutFor(within, sessions)(DESCRIBED)} LIMIT 1`, ...names(within, sessions)) !== null) return true;
    for (const stamp of this.unpersisted.values()) if ((within ? within.some((p) => p.app === stamp.appId && p.session === stamp.sessionId) : !sessions || sessions.includes(stamp.appId)) && this.db.get(`SELECT 1 FROM sessions s WHERE s.app_id = ? AND ${DESCRIBED} = ? AND s.transcript_size = ? AND s.transcript_mtime_ms = ? AND s.archived = 0 AND s.transcript_path IS NOT NULL`, stamp.appId, stamp.sessionId, stamp.size, stamp.mtimeMs)) return true;
    return false;
  }
  // `sessions` (P5 O7 M6): only these sessions are searched, applied before the limit in both queries, so the limit is
  // spent on them (a remote member's viewable set; the endpoint still cuts the answer itself).
  // `within` (RW10 X8) instead: the sessions by whose words of each may be searched, so what else matches takes no place in
  // the limit and is told by nothing. A text whose read isn't done is left out where the row has had several: a build before
  // X8 could stamp one conversation's text with the next one.
  search(raw: string, limit = SESSION_SEARCH_LIMIT, sessions?: readonly AppSessionId[], within?: Within, places = false): SessionSearchHit[] {
    const query = raw.trim();
    const cut = cutFor(within, sessions);
    const only = cut('st.session_id') + (within === undefined ? '' : ` AND (st.status = 'ready' OR ${ALONE})`);
    const named = names(within, sessions);
    const titles = this.db.all<SessionSearchHit>(`SELECT s.app_id AS appSessionId, NULL AS snippet, ${TITLED} AS sessionId FROM sessions s WHERE s.archived = 0 AND instr(lower(${TITLE}), lower(?)) > 0 ${cut(TITLED)} ORDER BY s.updated_at DESC, s.app_id LIMIT ?`, query, ...named, limit);
    if (!query || (!places && titles.length === limit)) return titles;
    const long = [...query].length >= 3;
    const where = long ? 'session_text MATCH ?' : 'instr(lower(session_text.body), lower(?)) > 0';
    if (places) {
      // Materialize ids only. Fetch at most one page per winner; the snippet and the place come from the same occurrence.
      const winners = this.db.all<{ appSessionId: AppSessionId; sessionId: SessionId; id: number }>(`
        SELECT s.app_id AS appSessionId, st.session_id AS sessionId, min(c.id) AS id
        FROM session_text JOIN session_text_chunks c ON c.id = session_text.rowid
        JOIN session_text_state st ON st.app_id = c.app_id
        JOIN sessions s ON s.app_id = st.app_id AND ${DESCRIBED} = st.session_id
        WHERE s.archived = 0 AND ${where} ${only}
        GROUP BY s.app_id ORDER BY s.app_id IN (SELECT value FROM json_each(?)) DESC, s.updated_at DESC, s.app_id LIMIT ?`,
        long ? `"${query.replaceAll('"', '""')}"` : query, ...named, JSON.stringify(titles.map((hit) => hit.appSessionId)), limit);
      const found = new Map(titles.map((hit) => [hit.appSessionId, hit]));
      for (const { appSessionId, sessionId, id } of winners) {
        if (found.size >= limit && !found.has(appSessionId)) break;
        const chunk = this.db.get<{ body: string; spans: string | null; size: number; mtime: number }>(`
          SELECT t.body, c.spans, st.size, st.mtime_ms AS mtime FROM session_text t JOIN session_text_chunks c ON c.id = t.rowid
          JOIN session_text_state st ON st.app_id = c.app_id WHERE t.rowid = ?`, id)!;
        const match = matchIn(chunk.body, query, sessionId, chunk.spans ? (JSON.parse(chunk.spans) as Starts).spans : []);
        if (!match) {
          // The tokenizer can fold text differently. Keep the authorized winner, but don't guess at an occurrence.
          if (!found.has(appSessionId)) found.set(appSessionId, { appSessionId, sessionId, snippet: null });
          continue;
        }
        // The opaque key grants nothing: locate repeats this same authorized search. No cursor or checkpoint goes out.
        const locate = match.place ? undefined : createHash('sha256').update(JSON.stringify([appSessionId, sessionId, chunk.size, chunk.mtime, query, match.snippet])).digest('hex');
        found.set(appSessionId, { appSessionId, sessionId, ...match, ...(locate && { locate }) });
      }
      return [...found.values()];
    }
    const snippet = long ? "snippet(session_text, 0, '', '', '…', 48)" : 'substr(session_text.body, max(1, instr(lower(session_text.body), lower(?)) - 60), 180)';
    // The first matching chunk per session supplies its snippet; dedup before LIMIT.
    const rows = this.db.all<SessionSearchHit>(`WITH matches AS MATERIALIZED (
      SELECT s.app_id AS appSessionId, s.updated_at, c.id, ${snippet} AS snippet, st.session_id AS sessionId
      FROM session_text JOIN session_text_chunks c ON c.id = session_text.rowid
      JOIN session_text_state st ON st.app_id = c.app_id
      JOIN sessions s ON s.app_id = st.app_id AND ${DESCRIBED} = st.session_id
      WHERE s.archived = 0 AND ${where} AND NOT (instr(lower(${TITLE}), lower(?)) > 0 ${cut(TITLED)}) ${only}
    ) SELECT appSessionId, snippet, sessionId FROM (
      SELECT *, row_number() OVER (PARTITION BY appSessionId ORDER BY id) AS ordinal FROM matches
    ) WHERE ordinal = 1 ORDER BY updated_at DESC, appSessionId LIMIT ?`, ...(long ? [] : [query]), long ? `"${query.replaceAll('"', '""')}"` : query, query, ...named, ...named, limit - titles.length);
    return [...titles, ...rows];
  }
  // A dropped session has no listing to lend the search result a name or a tab.
  // Name it only from its own conversation. A title hit alone goes to the first message.
  describe(hit: SessionSearchHit, query: string): SessionSearchHit {
    const { appSessionId, sessionId } = hit;
    if (!sessionId) return hit;
    const row = this.db.get<{ title: string | null; prompt: number; lastAt: string | null; size: number | null; mtime: number; spans: string | null }>(`
      SELECT CASE WHEN ${TITLED} = ? THEN ${TITLE} END AS title, s.last_record_at AS lastAt, st.size, st.mtime_ms AS mtime,
        s.title_override IS NULL AND s.custom_title IS NULL AND s.ai_title IS NULL AS prompt,
        (SELECT spans FROM session_text_chunks WHERE app_id = st.app_id ORDER BY id LIMIT 1) AS spans
      FROM sessions s LEFT JOIN session_text_state st ON st.app_id = s.app_id AND ${SAME_STAMP} AND st.status = 'ready'
      WHERE s.app_id = ? AND ${DESCRIBED} = ?`, sessionId, appSessionId, sessionId);
    if (!row) return hit;
    const title = row.prompt ? titleFromPrompt(row.title) : row.title;
    const named = { ...hit, ...(title && { title: title.slice(0, 512) }), ...(row.lastAt && { lastAt: row.lastAt.slice(0, 64) }) };
    if (hit.snippet !== null) return named;
    const first = row.spans && firstPlace(sessionId, (JSON.parse(row.spans) as Starts).spans);
    if (first) return { ...named, place: first };
    const locate = createHash('sha256').update(JSON.stringify([appSessionId, sessionId, row.size, row.mtime, query, null])).digest('hex');
    return { ...named, locate };
  }

  // Only on opening an older match, not per query or on upgrade. Never pick an occurrence in a changed transcript.
  async locate(hit: SessionSearchHit, query: string): Promise<SessionSearchHit[]> {
    const { appSessionId, sessionId } = hit;
    if (!sessionId || !hit.locate) return [];
    const binding = () => this.db.get<{ path: string; size: number; mtime: number }>(`
      SELECT s.transcript_path AS path, st.size, st.mtime_ms AS mtime FROM session_text_state st JOIN sessions s ON s.app_id = st.app_id
      WHERE s.app_id = ? AND st.session_id = ? AND ${SAME_STAMP} AND s.transcript_path IS NOT NULL`, appSessionId, sessionId);
    const stamp = binding();
    if (!stamp) return [];
    const reader = new SearchTextReader('legacy');
    try {
      let cursor: string | undefined;
      let tail = '';
      let prior: Starts | null = null;
      do {
        const page = await reader.read(stamp.path, cursor);
        if (page.size !== stamp.size || page.mtimeMs !== stamp.mtime) break;
        const text = tail + page.text;
        prior = { length: text.length, spans: joined(prior, tail.length, page.spans) };
        const first = hit.snippet === null ? firstPlace(sessionId, page.spans) : undefined;
        const match = hit.snippet === null ? first && { place: first } : matchIn(text, query.trim(), sessionId, prior.spans);
        if (match) {
          const end = await stat(stamp.path).catch(() => null);
          const current = binding();
          if (!match.place || end?.size !== stamp.size || end.mtimeMs !== stamp.mtime || current?.path !== stamp.path || current.size !== stamp.size || current.mtime !== stamp.mtime) return [];
          return [{ appSessionId, sessionId, snippet: hit.snippet, place: match.place, ...(hit.title && { title: hit.title }) }];
        }
        tail = text.slice(-OVERLAP);
        cursor = page.cursor ?? undefined;
      } while (cursor);
      return [];
    } finally { reader.stop(); }
  }
}

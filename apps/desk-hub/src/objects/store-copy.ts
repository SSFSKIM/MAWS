// The hosted store's copy of one machine, as its `Store` object keeps it (objects/store.ts; the transitions are
// docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1). Every method here is one synchronous step over the
// object's SQLite storage: nothing awaits between what it reads and what it writes, so each step is the moment its
// transition happens. The bucket, the relay and the clock are the object's; this module only decides.
//
// For each kind the copy holds the machine's latest list (its entries, or its streams) and, for each record, at most
// two copies: the held one (slot 0), which is either shown, whole, and what a member reads, or erased (its id, digest,
// whose digest and stream number, nothing of its text), and the arriving one (slot 1), taken under the latest list's
// digest and still waiting for a file. A record is shown only once every file it names is held; until then the shown
// copy before it stands, or none.
//
// A file's row says whether its bytes are arriving (admitted, not yet confirmed), held, or leaving (being deleted from
// the bucket: a step marks it, the object deletes it, a step removes the row). Which copies name a file is `names`;
// `unnamed` is when the last of them stopped naming it, from which it is kept a day.
import {
  canonicalize,
  recordDigest,
  recordFits,
  sha256Hex,
  STORE_FILE_MAX_BYTES,
  streamDigest,
  whoseDigest,
  type Hex64,
  type StoreList,
  type StoreListAnswer,
  type StoreRecord,
  type StoreRecordsAnswer,
  type StoreRecordsCall,
  type StoreRecordTaken,
  type StoreStream,
  type StoreStreamWant,
} from 'org-protocol';
import { DAY_MS, SILENCE_MS } from './store-times';

/** The `Store` object of a machine: its ref under the org, beside the relay's (`<org>:ref:<ref>`). Here, and exported
 * again by store.ts, so the relay can name it without importing the object that imports the relay. */
export const storeObjectName = (org: string, ref: string) => `${org}:store:${ref}`;
/** Where a machine's file lives in the bucket: under the org and the ref, by its SHA-256. */
export const storeBytesKey = (org: string, ref: string, sha256: Hex64) => `${org}/${ref}/${sha256}`;


/** What a step answers: a value, or a refusal the Worker gives the status `STORE_REFUSALS` names. */
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; message?: string; detail?: string };

const ok = <T>(value: T): Answer<T> => ({ ok: true, value });
const refused = (error: string, message?: string): Answer<never> => ({ ok: false, error, ...(message ? { message } : {}) });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lists (
  kind TEXT PRIMARY KEY, link INTEGER NOT NULL, list INTEGER NOT NULL, digest TEXT NOT NULL, form TEXT NOT NULL,
  status TEXT NOT NULL, listed INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries (kind TEXT NOT NULL, id TEXT NOT NULL, digest TEXT NOT NULL, whose TEXT NOT NULL, PRIMARY KEY (kind, id));
CREATE TABLE IF NOT EXISTS streams (
  kind TEXT NOT NULL, project TEXT NOT NULL, writer TEXT NOT NULL, whose TEXT NOT NULL, low INTEGER NOT NULL,
  high INTEGER NOT NULL, count INTEGER NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (kind, project, writer));
CREATE TABLE IF NOT EXISTS records (
  kind TEXT NOT NULL, id TEXT NOT NULL, slot INTEGER NOT NULL, erased INTEGER NOT NULL, digest TEXT NOT NULL,
  whose TEXT NOT NULL, project TEXT, writer TEXT, seq INTEGER, lapses INTEGER, envelope TEXT, body TEXT,
  replaced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, id, slot));
CREATE INDEX IF NOT EXISTS records_lapses ON records (lapses) WHERE erased = 0;
CREATE INDEX IF NOT EXISTS records_seq ON records (kind, project, writer, seq);
CREATE TABLE IF NOT EXISTS names (
  sha256 TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, slot INTEGER NOT NULL, size INTEGER NOT NULL,
  PRIMARY KEY (sha256, kind, id, slot));
CREATE INDEX IF NOT EXISTS names_copy ON names (kind, id, slot);
CREATE TABLE IF NOT EXISTS files (sha256 TEXT PRIMARY KEY, state TEXT NOT NULL, size INTEGER, unnamed INTEGER, admission TEXT NOT NULL);
`;

/** The held copy of a record (shown or erased), and the arriving one. */
const HELD = 0;
const ARRIVING = 1;

type Row = { kind: string; id: string; slot: number; erased: number; digest: string; whose: string; project: string | null; writer: string | null; seq: number | null };
type ListRow = { kind: string; link: number; list: number; digest: string; form: string; status: string; listed: number };
type StreamRow = { project: string; writer: string; whose: string; low: number; high: number; count: number; digest: string };
type FileState = 'arriving' | 'held' | 'leaving';

const ROW = 'kind, id, slot, erased, digest, whose, project, writer, seq';
const streamKey = (s: { project: string | null; writer: string | null }) => `${s.project}\n${s.writer}`;

/** What a seam reads of the copy (the suites' Store). */
export type CopyView = {
  lists: Array<{ kind: string; link: number; list: number; form: string; listed: number }>;
  records: Array<{ kind: string; id: string; state: 'shown' | 'erased' | 'arriving'; digest: string; seq: number | null }>;
  files: Array<{ sha256: string; state: string; size: number | null; unnamed: number | null }>;
  maxLink: number | null;
  heard: number | null;
  silent: number | null;
  rows: number;
};

export class StoreCopy {
  constructor(private readonly storage: DurableObjectStorage) {
    this.migrate();
  }

  /** The tables, made where they are missing: at construction, and again once a purge has emptied the object. */
  migrate(): void {
    this.storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  private get kv() {
    return this.storage.kv;
  }

  // ---- The machine's clock -------------------------------------------------------------------------------------

  /** A store call under the machine's credential: its silence starts again from `now`. */
  hear(now: number): void {
    this.kv.put('heard', now);
  }

  /** Whether the copy holds a list of any kind (`store-ask`'s `lists` is its negation). */
  holdsList(): boolean {
    return this.sql.exec('SELECT 1 FROM lists LIMIT 1').toArray().length > 0;
  }

  /**
   * Applies what the clock has made due by `now`, in the order of the due times: every copy past its `lapses` is erased,
   * and a machine silent `SILENCE_MS` loses its copy, its lists and its files (marked leaving, for the alarm to delete),
   * `max-link` kept. Every entry of the object runs this first, a member's read and a machine's call alike, so a late
   * alarm serves nothing that has lapsed.
   */
  due(now: number): void {
    const lapsed = this.sql
      .exec<Row & { lapses: number }>(`SELECT ${ROW}, lapses FROM records WHERE erased = 0 AND lapses IS NOT NULL AND lapses <= ? ORDER BY lapses, slot`, now)
      .toArray();
    for (const row of lapsed) {
      // An earlier erasure in this step may have taken the row already (an arriving copy's takes the held one).
      if (this.copy(row.kind, row.id, row.slot)?.erased !== 0) continue;
      this.erase(row, row.lapses);
    }
    const heard = this.kv.get<number>('heard');
    if (heard !== undefined && heard + SILENCE_MS <= now && this.holdsAnything()) this.dropCopy(heard + SILENCE_MS);
  }

  private holdsAnything(): boolean {
    return this.sql.exec("SELECT 1 FROM lists UNION ALL SELECT 1 FROM records UNION ALL SELECT 1 FROM files WHERE state != 'leaving' LIMIT 1").toArray().length > 0;
  }

  /** The silent machine's copy goes: its lists, records and names now, its files marked leaving. */
  private dropCopy(at: number): void {
    this.storage.transactionSync(() => {
      for (const table of ['lists', 'entries', 'streams', 'records', 'names']) this.sql.exec(`DELETE FROM ${table}`);
      this.sql.exec("UPDATE files SET state = 'leaving'");
      this.kv.put('silent', at);
    });
  }

  // ---- Lists ---------------------------------------------------------------------------------------------------

  /**
   * A list, once the relay's half of the fence has passed it (the object asks the relay before this step). Refused
   * `stale-link` below the highest link a list was installed on (the fence's second half), `stale-list` below the held
   * list's number on its link, `list-reused` for the held number with other text; the held number with the same text
   * is answered again from what the copy lacks now, nothing installed. Any other list is installed: see `install`.
   */
  takeList(list: StoreList, now: number): Answer<StoreListAnswer> {
    if (list.link < (this.kv.get<number>('max-link') ?? 0)) return refused('stale-link', 'a list was taken on a newer link');
    const held = this.listRow(list.kind);
    const digest = sha256Hex(canonicalize(list));
    if (held && held.link === list.link) {
      if (list.list < held.list) return refused('stale-list', `the list taken last for ${list.kind} on this link is ${held.list}`);
      if (list.list === held.list) return digest === held.digest ? ok(this.answer(list, null)) : refused('list-reused', `list ${held.list} was taken with other content`);
    }
    return ok(this.storage.transactionSync(() => this.install(list, digest, now)));
  }

  private listRow(kind: string): ListRow | undefined {
    return this.sql.exec<ListRow>('SELECT kind, link, list, digest, form, status, listed FROM lists WHERE kind = ?', kind).toArray()[0];
  }

  /**
   * Installs `list` as its kind's: every copy the list does not name goes, and so does a copy that disagrees with its
   * entry (a shown one of another `whose`, an erased or arriving one of another digest, any arriving copy of a stream
   * kind). The list's entries are written where they differ from the ones held, so a list that changes nothing writes
   * the list's own row alone.
   */
  private install(list: StoreList, digest: string, now: number): StoreListAnswer {
    const { kind } = list;
    if (list.form === 'whole') {
      const entries = new Map(list.entries.map((e) => [e.id, e]));
      const before = new Map(this.sql.exec<{ id: string; digest: string; whose: string }>('SELECT id, digest, whose FROM entries WHERE kind = ?', kind).toArray().map((e) => [e.id, e]));
      for (const [id, e] of entries) {
        const b = before.get(id);
        if (!b || b.digest !== e.digest || b.whose !== e.whose) this.sql.exec('INSERT OR REPLACE INTO entries (kind, id, digest, whose) VALUES (?, ?, ?, ?)', kind, id, e.digest, e.whose);
      }
      for (const id of before.keys()) if (!entries.has(id)) this.sql.exec('DELETE FROM entries WHERE kind = ? AND id = ?', kind, id);
      this.sql.exec('DELETE FROM streams WHERE kind = ?', kind);
      for (const row of this.rows(kind)) {
        const e = entries.get(row.id);
        const drop =
          !e ||
          row.seq !== null ||
          (row.slot === HELD && (row.erased === 1 ? row.digest !== e.digest : row.whose !== e.whose)) ||
          (row.slot === ARRIVING && row.digest !== e.digest);
        if (drop) this.removeCopy(row.kind, row.id, row.slot, now);
      }
    } else {
      const streams = new Map(list.streams.map((s) => [streamKey(s), s]));
      const before = new Map(this.streamRows(kind).map((s) => [streamKey(s), s]));
      for (const [key, s] of streams) {
        const b = before.get(key);
        if (!b || b.whose !== s.whose || b.low !== s.from || b.high !== s.to || b.count !== s.count || b.digest !== s.digest) {
          this.sql.exec(
            'INSERT OR REPLACE INTO streams (kind, project, writer, whose, low, high, count, digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            kind, s.project, s.writer, s.whose, s.from, s.to, s.count, s.digest,
          );
        }
      }
      for (const [key, b] of before) if (!streams.has(key)) this.sql.exec('DELETE FROM streams WHERE kind = ? AND project = ? AND writer = ?', kind, b.project, b.writer);
      this.sql.exec('DELETE FROM entries WHERE kind = ?', kind);
      // An arriving copy belongs to the list it was taken under: a stream listed again without its number never shows it.
      for (const row of this.rows(kind)) {
        const s = row.seq === null ? undefined : streams.get(streamKey(row));
        if (row.slot === ARRIVING || !s || row.seq! < s.from || row.seq! > s.to) this.removeCopy(row.kind, row.id, row.slot, now);
      }
    }
    this.sql.exec(
      'INSERT OR REPLACE INTO lists (kind, link, list, digest, form, status, listed) VALUES (?, ?, ?, ?, ?, ?, ?)',
      kind, list.link, list.list, digest, list.form, JSON.stringify(list.status), now,
    );
    if (list.link > (this.kv.get<number>('max-link') ?? 0)) this.kv.put('max-link', list.link);
    if (this.kv.get('silent') !== undefined) this.kv.delete('silent');
    return this.answer(list, now);
  }

  /**
   * What the copy wants for `list`. A whole list wants every entry the copy does not hold whole or erased under the
   * entry's digest. A stream list wants, for each stream, nothing when the digest of the numbers held (whole or erased)
   * is the entry's; all of it (`after: null`) when its copies are of another `whose`, or when as many numbers are held as
   * the entry counts and the digests differ, the stream's copy dropped first when `now` is given (an install, at that
   * time); else what lies above the highest number held.
   */
  private answer(list: StoreList, now: number | null): StoreListAnswer {
    const head = { v: 1 as const, link: list.link, list: list.list, kind: list.kind };
    const held = this.sql.exec<Row>(`SELECT ${ROW} FROM records WHERE kind = ? AND slot = ?`, list.kind, HELD).toArray();
    if (list.form === 'whole') {
      const digests = new Map(held.map((r) => [r.id, r.digest]));
      return { ...head, form: 'whole', want: list.entries.filter((e) => digests.get(e.id) !== e.digest).map((e) => e.id) };
    }
    const byStream = new Map<string, Row[]>();
    for (const row of held) if (row.seq !== null) byStream.set(streamKey(row), [...(byStream.get(streamKey(row)) ?? []), row]);
    const replaced = new Set(
      this.sql.exec<{ id: string }>('SELECT id FROM records WHERE kind = ? AND slot = ? AND replaced = 1', list.kind, HELD).toArray().map((r) => r.id),
    );
    const want: StoreStreamWant[] = [];
    for (const s of list.streams) {
      const w = this.streamWant(list.kind, s, byStream.get(streamKey(s)) ?? [], replaced, now);
      if (w) want.push(w);
    }
    return { ...head, form: 'streams', want };
  }

  private streamWant(kind: string, s: StoreStream, copies: Row[], replaced: ReadonlySet<string>, now: number | null): StoreStreamWant | null {
    const all = { project: s.project, writer: s.writer, after: null, held: 0 };
    const drop = () => {
      if (now !== null) for (const c of copies) this.removeCopy(kind, c.id, c.slot, now);
      return all;
    };
    if (copies.some((c) => c.whose !== s.whose)) return drop();
    // A number whose held record the machine replaced is not held: it is asked for until the replacement is shown.
    const kept = copies.filter((c) => !replaced.has(c.id));
    const seqs = kept.map((c) => c.seq!);
    if (streamDigest(seqs) === s.digest) {
      // The machine holds exactly the numbers kept: a replaced number is none of them, and goes.
      if (now !== null) for (const c of copies) if (replaced.has(c.id)) this.removeCopy(kind, c.id, c.slot, now);
      return null;
    }
    if (seqs.length >= s.count) return drop();
    if (seqs.length === 0) return all;
    return { project: s.project, writer: s.writer, after: Math.max(...seqs), held: seqs.length };
  }

  private streamRows(kind: string): StreamRow[] {
    return this.sql.exec<StreamRow>('SELECT project, writer, whose, low, high, count, digest FROM streams WHERE kind = ?', kind).toArray();
  }

  // ---- Records -------------------------------------------------------------------------------------------------

  /** A records call: refused `stale-list` unless it names its kind's held list; then each record by itself. */
  takeRecords(call: StoreRecordsCall, now: number): Answer<StoreRecordsAnswer> {
    const held = this.listRow(call.kind);
    if (!held || held.link !== call.link || held.list !== call.list) return refused('stale-list', `the records name a list that is not the latest taken for ${call.kind}`);
    const records = this.storage.transactionSync(() => call.records.map((record) => this.takeRecord(held.form, call.kind, record, now)));
    return ok({ v: 1, link: call.link, list: call.list, kind: call.kind, records });
  }

  /**
   * One record: `too-large` over `STORE_RECORD_MAX_BYTES`; `not-listed` where the list does not name it; `other-digest`
   * where it is not the record the list named. A record the copy holds already under its digest changes nothing. One
   * already past its `lapses` is taken as erased. Any other becomes the arriving copy, with the files the copy lacks (or
   * holds at another size than the record gives) as `lacks`, and is shown at once when it lacks none.
   */
  private takeRecord(form: string, kind: string, record: StoreRecord, now: number): StoreRecordTaken {
    const { envelope, body } = record;
    const id = envelope.id;
    if (!recordFits(record)) return { id, taken: false, why: 'too-large' };
    if (envelope.kind !== kind) return { id, taken: false, why: 'not-listed' };
    const digest = recordDigest(envelope, body);
    const whose = whoseDigest(envelope.whose);
    let held: Row | undefined;
    const at = envelope.stream;
    if (form === 'whole') {
      if (at !== undefined) return { id, taken: false, why: 'not-listed' };
      const e = this.sql.exec<{ digest: string; whose: string }>('SELECT digest, whose FROM entries WHERE kind = ? AND id = ?', kind, id).toArray()[0];
      if (!e) return { id, taken: false, why: 'not-listed' };
      if (digest !== e.digest || whose !== e.whose) return { id, taken: false, why: 'other-digest' };
      held = this.copy(kind, id, HELD);
    } else {
      if (at === undefined) return { id, taken: false, why: 'not-listed' };
      const s = this.sql.exec<StreamRow>('SELECT project, writer, whose, low, high, count, digest FROM streams WHERE kind = ? AND project = ? AND writer = ?', kind, at.project, at.writer).toArray()[0];
      if (!s || at.seq < s.low || at.seq > s.high) return { id, taken: false, why: 'not-listed' };
      if (whose !== s.whose) return { id, taken: false, why: 'other-digest' };
      // A stream's number holds one record. The same record again changes nothing; another at a number held replaces it
      // as an updated record does (the machine is the copy's one writer), shown once whole. Within a ref a message
      // should never change, so that is logged.
      // The held record stays shown until the replacement is whole, but no longer counts as held at its number (`answer`),
      // so a replacement dropped before it is whole is asked for again.
      const numbered = this.sql.exec<Row>(`SELECT ${ROW} FROM records WHERE kind = ? AND project = ? AND writer = ? AND seq = ? AND slot = ?`, kind, at.project, at.writer, at.seq, HELD).toArray()[0];
      const others = this.sql.exec<{ id: string }>('SELECT id FROM records WHERE kind = ? AND project = ? AND writer = ? AND seq = ? AND slot = ? AND id != ?', kind, at.project, at.writer, at.seq, ARRIVING, id).toArray();
      if (numbered?.digest === digest) {
        for (const other of others) this.removeCopy(kind, other.id, ARRIVING, now);
        if (numbered.id === id) this.removeCopy(kind, id, ARRIVING, now);
        this.sql.exec('UPDATE records SET replaced = 0 WHERE kind = ? AND id = ? AND slot = ?', kind, numbered.id, HELD);
        return { id, taken: true, digest, lacks: [] };
      }
      if (numbered) {
        console.log(JSON.stringify({ desk: 'store', event: 'stream-record-replaced', kind, id, seq: at.seq }));
        this.sql.exec('UPDATE records SET replaced = 1 WHERE kind = ? AND id = ? AND slot = ?', kind, numbered.id, HELD);
      }
      for (const other of others) this.removeCopy(kind, other.id, ARRIVING, now);
    }
    if (held && held.digest === digest) return { id, taken: true, digest, lacks: [] };
    this.removeCopy(kind, id, ARRIVING, now);
    const lapses = envelope.lapses === null ? null : Date.parse(envelope.lapses);
    const where = { project: at?.project ?? null, writer: at?.writer ?? null, seq: at?.seq ?? null };
    if (lapses !== null && lapses <= now) {
      this.removeCopy(kind, id, HELD, now);
      if (at) this.removeHeldAt(kind, at, now);
      this.insertErased({ kind, id, slot: HELD, erased: 1, digest, whose, ...where });
      return { id, taken: true, digest, lacks: [] };
    }
    this.sql.exec(
      'INSERT INTO records (kind, id, slot, erased, digest, whose, project, writer, seq, lapses, envelope, body) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
      kind, id, ARRIVING, digest, whose, where.project, where.writer, where.seq, lapses, JSON.stringify(envelope), JSON.stringify(body),
    );
    for (const file of envelope.bytes) {
      this.sql.exec('INSERT OR REPLACE INTO names (sha256, kind, id, slot, size) VALUES (?, ?, ?, ?, ?)', file.sha256, kind, id, ARRIVING, file.size);
      this.sql.exec('UPDATE files SET unnamed = NULL WHERE sha256 = ?', file.sha256);
    }
    // A file is had only when its bytes are held at the size this record gives it: a hash names its bytes, so another
    // size is the record's own mistake, and the record waits.
    const lacks = envelope.bytes.filter((b) => !this.hasFile(b.sha256, b.size)).map((b) => b.sha256);
    if (lacks.length === 0) this.promote(kind, id, now);
    return { id, taken: true, digest, lacks };
  }

  private rows(kind: string): Row[] {
    return this.sql.exec<Row>(`SELECT ${ROW} FROM records WHERE kind = ?`, kind).toArray();
  }

  private copy(kind: string, id: string, slot: number): Row | undefined {
    return this.sql.exec<Row>(`SELECT ${ROW} FROM records WHERE kind = ? AND id = ? AND slot = ?`, kind, id, slot).toArray()[0];
  }

  private insertErased(row: Row): void {
    this.sql.exec(
      'INSERT INTO records (kind, id, slot, erased, digest, whose, project, writer, seq, lapses, envelope, body) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, NULL, NULL, NULL)',
      row.kind, row.id, HELD, row.digest, row.whose, row.project, row.writer, row.seq,
    );
  }

  /** A copy past its `lapses` is erased: the held copy becomes its id, digest and number (an arriving one's digest, when
   * it is the arriving copy that lapsed, which in a stream also takes the place of the record held at its number), its
   * text and files gone. */
  private erase(row: Row, at: number): void {
    // A held record the machine replaced stays replaced as a tombstone, so its number is still asked for.
    const replaced = row.slot === HELD && this.sql.exec('SELECT 1 FROM records WHERE kind = ? AND id = ? AND slot = ? AND replaced = 1', row.kind, row.id, HELD).toArray().length > 0;
    this.removeCopy(row.kind, row.id, HELD, at);
    if (row.slot === ARRIVING) {
      this.removeCopy(row.kind, row.id, ARRIVING, at);
      // A number holds one record: the lapsed replacement's tombstone takes the place of the record it replaced.
      if (row.seq !== null) this.removeHeldAt(row.kind, { project: row.project!, writer: row.writer!, seq: row.seq }, at);
    }
    this.insertErased(row);
    if (replaced) this.sql.exec('UPDATE records SET replaced = 1 WHERE kind = ? AND id = ? AND slot = ?', row.kind, row.id, HELD);
  }

  /** The arriving copy, now whole, becomes the shown one, replacing the held copy before it: of its id, and of its number
   * in its stream. */
  private promote(kind: string, id: string, now: number): void {
    this.removeCopy(kind, id, HELD, now);
    const at = this.copy(kind, id, ARRIVING);
    if (at && at.seq !== null) this.removeHeldAt(kind, { project: at.project!, writer: at.writer!, seq: at.seq }, now);
    this.sql.exec('UPDATE records SET slot = ? WHERE kind = ? AND id = ? AND slot = ?', HELD, kind, id, ARRIVING);
    this.sql.exec('UPDATE names SET slot = ? WHERE kind = ? AND id = ? AND slot = ?', HELD, kind, id, ARRIVING);
  }

  /** Removes the held copy at a stream's number, whatever its id: a number holds one record. */
  private removeHeldAt(kind: string, at: { project: string; writer: string; seq: number }, now: number): void {
    for (const other of this.sql.exec<{ id: string }>('SELECT id FROM records WHERE kind = ? AND project = ? AND writer = ? AND seq = ? AND slot = ?', kind, at.project, at.writer, at.seq, HELD).toArray()) {
      this.removeCopy(kind, other.id, HELD, now);
    }
  }

  /** Removes a copy and its names; a file it was the last to name is unnamed from `at`. */
  private removeCopy(kind: string, id: string, slot: number, at: number): void {
    const shas = this.sql.exec<{ sha256: string }>('SELECT sha256 FROM names WHERE kind = ? AND id = ? AND slot = ?', kind, id, slot).toArray().map((r) => r.sha256);
    this.sql.exec('DELETE FROM names WHERE kind = ? AND id = ? AND slot = ?', kind, id, slot);
    this.sql.exec('DELETE FROM records WHERE kind = ? AND id = ? AND slot = ?', kind, id, slot);
    for (const sha of shas) {
      this.sql.exec('UPDATE files SET unnamed = ? WHERE sha256 = ? AND unnamed IS NULL AND NOT EXISTS (SELECT 1 FROM names WHERE sha256 = ?)', at, sha, sha);
    }
  }

  // ---- Files ---------------------------------------------------------------------------------------------------

  /** A file's row's state, or undefined where the copy keeps no row for it. */
  fileState(sha: string): FileState | undefined {
    return this.sql.exec<{ state: FileState }>('SELECT state FROM files WHERE sha256 = ?', sha).toArray()[0]?.state;
  }

  /** Whether the bucket holds the file's bytes at `size`, the size the bucket verified them at. */
  private hasFile(sha: string, size: number): boolean {
    return this.sql.exec("SELECT 1 FROM files WHERE sha256 = ? AND state = 'held' AND size = ?", sha, size).toArray().length > 0;
  }

  /**
   * An upload's leave, judged before the bucket is touched: `not-wanted` unless a shown or arriving copy names the file,
   * `too-large` over `STORE_FILE_MAX_BYTES`, `bad-shape` unless `length` (the request's `Content-Length`) is the size a
   * copy gives it. The file's row is written as arriving before the answer (a held one stays held), and the answer is
   * the row's admission: `held` takes the upload's bytes only for the row that admitted it, never for one written after
   * the row it was admitted under was deleted. A leaving row is the object's to settle before this step.
   */
  admit(sha: Hex64, length: number | null): Answer<{ admission: string }> {
    const sizes = this.sql.exec<{ size: number }>('SELECT size FROM names WHERE sha256 = ?', sha).toArray().map((r) => r.size);
    if (sizes.length === 0 || this.fileState(sha) === 'leaving') return refused('not-wanted', 'no record the hub holds for this machine names the file');
    if (length !== null && length > STORE_FILE_MAX_BYTES) return refused('too-large', `a file is at most ${STORE_FILE_MAX_BYTES} bytes`);
    if (length === null || !sizes.includes(length)) return refused('bad-shape', 'Content-Length is required, and is the size the record gives the file');
    this.sql.exec("INSERT INTO files (sha256, state, size, unnamed, admission) VALUES (?, 'arriving', NULL, NULL, ?) ON CONFLICT (sha256) DO NOTHING", sha, crypto.randomUUID());
    return ok({ admission: this.sql.exec<{ admission: string }>('SELECT admission FROM files WHERE sha256 = ?', sha).one().admission });
  }

  /**
   * The bucket holds the file's bytes at `size`, as the Worker wrote and the bucket verified them, for the upload `admit`
   * answered `admission`: its row is held, and every arriving copy that now has each of its files at the size it gives
   * is shown. False where the row is leaving (the bytes are being deleted), gone, or another than the one that admitted
   * the upload (its bytes may have been deleted with the row before): the object then deletes what was written.
   */
  held(sha: Hex64, size: number, admission: string, now: number): boolean {
    const row = this.sql.exec<{ state: FileState; admission: string }>('SELECT state, admission FROM files WHERE sha256 = ?', sha).toArray()[0];
    if (!row || row.state === 'leaving' || row.admission !== admission) return false;
    this.storage.transactionSync(() => {
      this.sql.exec("UPDATE files SET state = 'held', size = ? WHERE sha256 = ?", size, sha);
      const waiting = this.sql.exec<{ kind: string; id: string }>('SELECT DISTINCT kind, id FROM names WHERE sha256 = ? AND slot = ?', sha, ARRIVING).toArray();
      for (const { kind, id } of waiting) {
        const lacking = this.sql
          .exec("SELECT 1 FROM names n LEFT JOIN files f ON f.sha256 = n.sha256 WHERE n.kind = ? AND n.id = ? AND n.slot = ? AND (f.state IS NULL OR f.state != 'held' OR f.size IS NOT n.size) LIMIT 1", kind, id, ARRIVING)
          .toArray().length > 0;
        if (!lacking) this.promote(kind, id, now);
      }
    });
    return true;
  }

  /** Of `shas` (every file when not given), those whose rows are leaving. */
  leaving(shas?: readonly string[]): string[] {
    if (shas === undefined) return this.sql.exec<{ sha256: string }>("SELECT sha256 FROM files WHERE state = 'leaving'").toArray().map((r) => r.sha256);
    return [...new Set(shas)].filter((sha) => this.fileState(sha) === 'leaving');
  }

  /** The bytes of `shas` are deleted from the bucket: their rows go, where they are still leaving. */
  left(shas: readonly string[]): void {
    for (const sha of shas) this.sql.exec("DELETE FROM files WHERE sha256 = ? AND state = 'leaving'", sha);
  }

  /** Writes a leaving row for bytes the object must delete that no row tracks (a refused upload's, written after its
   * row went), so the deletion is retried until it is done. A row already there is left as it is. */
  owe(sha: Hex64): void {
    this.sql.exec("INSERT INTO files (sha256, state, size, unnamed, admission) VALUES (?, 'leaving', NULL, NULL, ?) ON CONFLICT (sha256) DO NOTHING", sha, crypto.randomUUID());
  }

  /** Marks leaving every file no copy has named for a day, and answers every file leaving. */
  collect(now: number): string[] {
    this.sql.exec("UPDATE files SET state = 'leaving' WHERE state != 'leaving' AND unnamed IS NOT NULL AND unnamed <= ?", now - DAY_MS);
    return this.leaving();
  }

  /**
   * The soonest time something falls due, in the object's clock: a copy's `lapses`, the machine's silence while it holds
   * anything, a file's day, and now for a file leaving where a bucket is bound to delete it from; null for none.
   */
  nextDue(now: number, canDelete: boolean): number | null {
    const due: number[] = [];
    const lapses = this.sql.exec<{ at: number | null }>('SELECT MIN(lapses) AS at FROM records WHERE erased = 0').one().at;
    if (lapses !== null) due.push(lapses);
    const heard = this.kv.get<number>('heard');
    if (heard !== undefined && this.holdsAnything()) due.push(heard + SILENCE_MS);
    const unnamed = this.sql.exec<{ at: number | null }>("SELECT MIN(unnamed) AS at FROM files WHERE state != 'leaving'").one().at;
    if (unnamed !== null) due.push(unnamed + DAY_MS);
    if (canDelete && this.leaving().length > 0) due.push(now);
    return due.length === 0 ? null : Math.min(...due);
  }

  // ---- Reads ---------------------------------------------------------------------------------------------------

  /** What the copy holds and shows, for a seam. */
  view(): CopyView {
    const count = (table: string) => this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
    return {
      lists: this.sql.exec<CopyView['lists'][number]>('SELECT kind, link, list, form, listed FROM lists ORDER BY kind').toArray(),
      records: this.sql
        .exec<Row>(`SELECT ${ROW} FROM records ORDER BY kind, id, slot`)
        .toArray()
        .map((r) => ({ kind: r.kind, id: r.id, state: r.slot === ARRIVING ? 'arriving' : r.erased === 1 ? 'erased' : 'shown', digest: r.digest, seq: r.seq })),
      files: this.sql.exec<CopyView['files'][number]>('SELECT sha256, state, size, unnamed FROM files ORDER BY sha256').toArray(),
      maxLink: this.kv.get<number>('max-link') ?? null,
      heard: this.kv.get<number>('heard') ?? null,
      silent: this.kv.get<number>('silent') ?? null,
      rows: ['lists', 'entries', 'streams', 'records', 'names', 'files'].reduce((sum, table) => sum + count(table), 0),
    };
  }
}

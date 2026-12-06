// The hosted store's inbox for one machine, as its `Store` object keeps it (objects/store.ts; the design is
// docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M3). Every method here is one synchronous step over the
// object's SQLite storage, as the copy's are (store-copy.ts): that step is the moment its transition happens, so a
// cancel and a delivery of one press can never both win.
//
// A press (H0's Z2) is recorded `waiting`, made `handed` in the step that gives it to the machine, and `answered` by the
// machine's first refusal or receipt, or by the hub's own end (the member's cancel while it waits, thirty days from its
// signing, the machine's silence). The hub never judges a press: the Registry proved it and held it to the present at
// the intake (`checkPress`, arriving), and whether the member may do the act is the machine's to decide. An answered
// press keeps its key, member, device, kind, record, fingerprint, its lines' keys, its times and its answer; its lines,
// bound, signature and certificate are erased in the step that answers it. Its row goes seven days after it ended, or,
// when a receipt answered it, thirty-seven days after it was signed, so a line's verdict that comes days later finds it.
// A row that goes leaves its key spent (`spent_keys`, the key alone) for as long as the object lasts (a purge alone
// empties it): a key is taken once a machine (H0), and a machine that comes back may send a part it was never confirmed
// at any later time, which must find no other press under that key.
//
// A file a press brings is one its member uploaded for the machine and the hub holds. The `files` rows are the copy's
// (one a hash, whoever's bytes they are); this module names them too: an upload names its file at the moment it is made,
// and an open press for as long as it is open (`press_files`). A file's `unnamed` is null while a record, an open press
// or an upload names it, and otherwise the last moment one did, from which the copy's collector keeps it a day.
import {
  answerRef,
  canonicalize,
  pressFingerprint,
  STORE_CALL_MAX_BYTES,
  STORE_FILE_MAX_BYTES,
  STORE_RECORDS_MAX,
  type HandedPress,
  type Hex64,
  type MemberId,
  type Press,
  type PressAnswer,
  type PressAnswerRef,
  type PressChecked,
  type PressEnd,
  type PressFate,
  type PressRefusal,
  type PressState,
  type StoreAnswersAnswer,
  type StoreAnswersCall,
  type StorePressesAnswer,
  type StorePressesCall,
  type StorePressSummary,
  type StorePressView,
} from 'org-protocol';
import type { Answer, StoreCaller } from './store-copy';
import { DAY_MS, PRESS_ENDED_MS, PRESS_OPEN_MS, PRESS_RECEIPT_MS, SILENCE_MS } from './store-times';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS presses (
  key TEXT PRIMARY KEY, member TEXT NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL, record TEXT,
  fingerprint TEXT NOT NULL, signed INTEGER NOT NULL, recorded INTEGER NOT NULL, state TEXT NOT NULL, press TEXT,
  lines TEXT NOT NULL, answered INTEGER, answer TEXT, goes INTEGER);
CREATE INDEX IF NOT EXISTS presses_order ON presses (state, recorded, key);
CREATE INDEX IF NOT EXISTS presses_member ON presses (member, recorded, key);
CREATE TABLE IF NOT EXISTS press_verdicts (key TEXT NOT NULL, line TEXT NOT NULL, verdict TEXT NOT NULL, PRIMARY KEY (key, line));
CREATE TABLE IF NOT EXISTS press_files (sha256 TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (sha256, key));
CREATE INDEX IF NOT EXISTS press_files_key ON press_files (key);
CREATE TABLE IF NOT EXISTS uploads (member TEXT NOT NULL, sha256 TEXT NOT NULL, at INTEGER NOT NULL, held INTEGER NOT NULL, PRIMARY KEY (member, sha256));
CREATE TABLE IF NOT EXISTS spent_keys (key TEXT PRIMARY KEY);
`;

/** The most open presses one member holds on a machine, the most rows kept a member a machine (the oldest ended going
 * first), and the most uploads of one member a machine that no open press of theirs brings. */
const OPEN_MAX = 256;
const ROWS_MAX = 1024;
const UPLOADS_MAX = 64;
/** The bytes a presses page spends beyond its presses' text, and one press beyond its own: keys, its time, a comma. */
const PAGE_OVERHEAD = 64;
const HANDED_OVERHEAD = 64;

/** An answer as a row keeps it, its canonical text in the row: the hub's end, a machine's refusal, or a door's receipt. */
type Stored = { end: PressEnd } | { refusal: PressRefusal; detail?: string } | { receipt: Record<string, unknown> };
type PressRow = {
  key: string;
  member: string;
  device: string;
  kind: string;
  record: string | null;
  fingerprint: string;
  signed: number;
  recorded: number;
  state: PressState;
  lines: string;
  answered: number | null;
  answer: string | null;
  goes: number | null;
};
/** A row with its press as it was taken, while it is open; null once it is answered. */
type PressRead = PressRow & { press: string | null };
const COLUMNS = 'key, member, device, kind, record, fingerprint, signed, recorded, state, lines, answered, answer, goes';
const OPEN = "state != 'answered'";
/** That the upload `u` names (an uploads row) is one no open press of its member brings. */
const unbrought = (u: string) => `NOT EXISTS (SELECT 1 FROM press_files f JOIN presses p ON p.key = f.key WHERE f.sha256 = ${u}.sha256 AND p.member = ${u}.member AND p.${OPEN})`;

const iso = (ms: number) => new Date(ms).toISOString();
const utf8Length = (text: string) => new TextEncoder().encode(text).length;
const ok = <T>(value: T): Answer<T> => ({ ok: true, value });
const refused = (error: string, message: string): Answer<never> => ({ ok: false, error, message });

/** What a seam reads of the inbox (the suites' Store). */
export type InboxView = {
  presses: Array<{ key: string; member: string; state: string; press: string | null; lines: string[]; answer: string | null; goes: number | null }>;
  uploads: Array<{ member: string; sha256: string; held: number }>;
};

export class StoreInbox {
  /** The presses the steps since the last `takeChanges` changed, each once: its member's index and fate to read again. */
  private changes = new Map<string, { member: MemberId; key: string }>();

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

  private changed(member: MemberId, key: string): void {
    this.changes.set(`${member}\n${key}`, { member, key });
  }

  /** The presses changed since the last call, each once, for their members alone. */
  takeChanges(): Array<{ member: MemberId; key: string }> {
    const taken = [...this.changes.values()];
    this.changes = new Map();
    return taken;
  }

  private row(key: string): PressRead | undefined {
    return this.sql.exec<PressRead>(`SELECT ${COLUMNS}, press FROM presses WHERE key = ?`, key).toArray()[0];
  }

  /** Whether a press waits or is handed (`store-ask`'s `presses`). */
  holdsOpen(): boolean {
    return this.sql.exec(`SELECT 1 FROM presses WHERE ${OPEN} LIMIT 1`).toArray().length > 0;
  }

  /** The moment the machine's silence reached its bound, when it has by `now` (`heard` is the copy's, StoreCopy.hear). */
  private silenceAt(now: number): number | null {
    const heard = this.storage.kv.get<number>('heard');
    return heard !== undefined && heard + SILENCE_MS <= now ? heard + SILENCE_MS : null;
  }

  // ---- The clock -----------------------------------------------------------------------------------------------

  /**
   * Applies what the clock has made due by `now`, in the order of the due times: a press open thirty days from its
   * signing is ended `expired` at that moment, then, where the machine has been silent past its bound, every press still
   * open is ended `machine-gone` and every upload is forgotten (the copy's own step deletes the files: a silent machine
   * holds nothing); a row past its time goes (its key spent), and an upload past its day that no open press of its
   * member brings. The Store runs it at each of these due times in turn, the copy's steps due before each
   * applied first (Store.applyDue), at every entry of the object, so a late alarm hands nothing that has expired.
   */
  due(now: number): void {
    const silence = this.silenceAt(now);
    const expired = this.sql
      .exec<PressRow>(`SELECT ${COLUMNS} FROM presses WHERE ${OPEN} AND signed <= ? ORDER BY signed, key`, (silence ?? now) - PRESS_OPEN_MS)
      .toArray();
    for (const row of expired) this.end(row, 'expired', row.signed + PRESS_OPEN_MS);
    if (silence !== null) {
      const open = this.sql.exec<PressRow>(`SELECT ${COLUMNS} FROM presses WHERE ${OPEN} ORDER BY recorded, key`).toArray();
      for (const row of open) this.end(row, 'machine-gone', Math.max(silence, row.recorded));
      if (open.length > 0) this.silent(silence);
      this.sql.exec('DELETE FROM uploads');
    }
    for (const { key } of this.sql.exec<{ key: string }>('SELECT key FROM presses WHERE goes <= ?', now).toArray()) this.remove(key);
    this.sql.exec(`DELETE FROM uploads WHERE at <= ? AND ${unbrought('uploads')}`, now - DAY_MS);
  }

  /** The index says the machine is silent, from `at`, where it does not already. */
  private silent(at: number): void {
    if (this.storage.kv.get('silent') === undefined) this.storage.kv.put('silent', at);
  }

  /** A press's row goes, its member told, and its key stays spent while the object lasts. */
  private remove(key: string): void {
    const { member } = this.sql.exec<{ member: string }>('SELECT member FROM presses WHERE key = ?', key).one();
    this.sql.exec('DELETE FROM press_verdicts WHERE key = ?', key);
    this.sql.exec('DELETE FROM presses WHERE key = ?', key);
    this.sql.exec('INSERT OR IGNORE INTO spent_keys (key) VALUES (?)', key);
    this.changed(member, key);
  }

  /** The soonest time something of the inbox falls due: an open press's thirty days, the machine's silence while a press
   * is open, a row's time to go; null for none. */
  nextDue(): number | null {
    const due: number[] = [];
    const signed = this.sql.exec<{ at: number | null }>(`SELECT MIN(signed) AS at FROM presses WHERE ${OPEN}`).one().at;
    if (signed !== null) {
      due.push(signed + PRESS_OPEN_MS);
      const heard = this.storage.kv.get<number>('heard');
      if (heard !== undefined) due.push(heard + SILENCE_MS);
    }
    const goes = this.sql.exec<{ at: number | null }>('SELECT MIN(goes) AS at FROM presses').one().at;
    if (goes !== null) due.push(goes);
    return due.length === 0 ? null : Math.min(...due);
  }

  // ---- Files ---------------------------------------------------------------------------------------------------

  /** `sha` was named at `at`: its `unnamed` stays null while a record or an open press names it, else becomes the latest
   * moment it was named, from which the collector keeps it a day (StoreCopy.collect). */
  private named(sha: string, at: number): void {
    this.sql.exec(
      `UPDATE files SET unnamed = CASE
         WHEN EXISTS (SELECT 1 FROM names WHERE sha256 = ?) OR EXISTS (SELECT 1 FROM press_files WHERE sha256 = ?) THEN NULL
         ELSE MAX(COALESCE(unnamed, 0), ?) END
       WHERE sha256 = ?`,
      sha, sha, at, sha,
    );
  }

  /** A press of `member`'s no longer names its files: each is named for the last time at `at`. An upload it brought is
   * one no open press brings again, so the member's oldest such past `UPLOADS_MAX` are forgotten; a file's `unnamed`
   * stays as it is, so its day is not shortened. */
  private release(member: MemberId, key: string, at: number): void {
    const shas = this.sql.exec<{ sha256: string }>('SELECT sha256 FROM press_files WHERE key = ?', key).toArray().map((r) => r.sha256);
    if (shas.length === 0) return;
    this.sql.exec('DELETE FROM press_files WHERE key = ?', key);
    for (const sha of shas) this.named(sha, at);
    this.sql.exec(
      `DELETE FROM uploads WHERE member = ? AND sha256 IN (SELECT u.sha256 FROM uploads u WHERE u.member = ? AND ${unbrought('u')} ORDER BY u.at DESC, u.sha256 DESC LIMIT -1 OFFSET ?)`,
      member, member, UPLOADS_MAX,
    );
  }

  /**
   * A member's upload's leave, judged before the bucket is touched: `bad-shape` without a `Content-Length`, `too-large`
   * over `STORE_FILE_MAX_BYTES`, `not-wanted` on a machine silent past its bound (it holds nothing) and while the file is
   * being deleted, `too-many` where the member holds `UPLOADS_MAX` other uploads for the machine that no open press of
   * theirs brings. The file's row is written as arriving where there is none (a held one stays held), the upload is
   * written down and names the file from now, and the answer is the row's admission, which the copy's `held` takes the
   * bytes for. The upload is not one a press may bring until its own bytes are confirmed (`uploaded`): a hash alone
   * opens nothing.
   */
  admitUpload(member: MemberId, sha: Hex64, length: number | null, now: number): Answer<{ admission: string }> {
    if (length === null) return refused('bad-shape', 'Content-Length is required');
    if (length > STORE_FILE_MAX_BYTES) return refused('too-large', `a file is at most ${STORE_FILE_MAX_BYTES} bytes`);
    if (this.silenceAt(now) !== null) return refused('not-wanted', 'the machine has been silent past its bound: the store holds nothing for it');
    const state = this.sql.exec<{ state: string }>('SELECT state FROM files WHERE sha256 = ?', sha).toArray()[0]?.state;
    if (state === 'leaving') return refused('not-wanted', 'the file is being removed: send it again');
    const pending = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM uploads u WHERE u.member = ? AND u.sha256 != ? AND ${unbrought('u')}`, member, sha).one().n;
    if (pending >= UPLOADS_MAX) return refused('too-many', `a member holds at most ${UPLOADS_MAX} uploads for a machine that no open press brings`);
    this.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO files (sha256, state, size, unnamed, admission) VALUES (?, 'arriving', NULL, NULL, ?) ON CONFLICT (sha256) DO NOTHING", sha, crypto.randomUUID());
      this.sql.exec('INSERT INTO uploads (member, sha256, at, held) VALUES (?, ?, ?, 0) ON CONFLICT (member, sha256) DO UPDATE SET at = excluded.at', member, sha, now);
      this.named(sha, now);
    });
    return ok({ admission: this.sql.exec<{ admission: string }>('SELECT admission FROM files WHERE sha256 = ?', sha).one().admission });
  }

  /** Whether the member's upload of `sha` is still admitted: its row not forgotten since its leave (by its day, the
   * bound, the machine's silence). Only such an upload is confirmed (Store.uploadHeld). */
  admitted(member: MemberId, sha: Hex64): boolean {
    return this.sql.exec('SELECT 1 FROM uploads WHERE member = ? AND sha256 = ?', member, sha).toArray().length > 0;
  }

  /** The member's own bytes of `sha` are held (the copy's `held` took them) for their admitted upload: a press of theirs
   * may bring the file. */
  uploaded(member: MemberId, sha: Hex64, now: number): void {
    this.sql.exec('UPDATE uploads SET at = ?, held = 1 WHERE member = ? AND sha256 = ?', now, member, sha);
    this.named(sha, now);
  }

  /** Whether `member` uploaded `sha` for this machine and its bytes are held. */
  private brings(member: MemberId, sha: string): boolean {
    return this.sql.exec("SELECT 1 FROM uploads u JOIN files f ON f.sha256 = u.sha256 WHERE u.member = ? AND u.sha256 = ? AND u.held = 1 AND f.state = 'held'", member, sha).toArray().length > 0;
  }

  /** A file the machine may fetch: held, and named by a press that waits or is handed; `not-found` otherwise. */
  file(sha: Hex64): Answer<{ size: number }> {
    const row = this.sql
      .exec<{ size: number }>("SELECT size FROM files WHERE sha256 = ? AND state = 'held' AND EXISTS (SELECT 1 FROM press_files WHERE sha256 = ?)", sha, sha)
      .toArray()[0];
    return row ? ok({ size: row.size }) : { ok: false, error: 'not-found' };
  }

  // ---- Presses -------------------------------------------------------------------------------------------------

  /**
   * A press, as the Registry proved it (`verdict`) for `caller`. In this order: a key this member holds under the same
   * fingerprint is answered with its view whatever the verdict, since a press whose first answer was lost is sent again
   * after it would no longer pass as arriving; a refused verdict is `press-refused`; another press under a held or spent
   * key is `key-used`; a file its member did not upload, or the hub does not hold, is `unknown-bytes`; a member's 257th
   * open press is `too-many`. Then it is recorded `waiting` at `now`, naming its files, and the member's oldest ended
   * rows past `ROWS_MAX` go. On a machine silent past its bound, which holds no upload, it is recorded and ended
   * `machine-gone` at once, and the index says the machine is silent.
   */
  take(caller: StoreCaller, press: Press, verdict: PressChecked, now: number): Answer<{ view: StorePressView; made: boolean }> {
    const fingerprint = pressFingerprint(press);
    const held = this.row(press.key);
    if (held && held.member === caller.member && held.fingerprint === fingerprint) return ok({ view: this.viewOf(held), made: false });
    if (!verdict.ok) {
      return { ok: false, error: 'press-refused', message: `the press is not taken: ${verdict.refusal}`, refusal: verdict.refusal, ...(verdict.detail ? { detail: verdict.detail } : {}) };
    }
    const spent = this.sql.exec('SELECT 1 FROM spent_keys WHERE key = ?', press.key).toArray().length > 0;
    if (held || spent) return refused('key-used', 'another press holds this key on this machine, or held it');
    if (press.bytes.some((sha) => !this.brings(caller.member, sha))) return refused('unknown-bytes', 'the press names a file its member did not upload for this machine, or that the hub does not hold');
    const open = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM presses WHERE member = ? AND ${OPEN}`, caller.member).one().n;
    if (open >= OPEN_MAX) return refused('too-many', `a member holds at most ${OPEN_MAX} open presses on a machine`);
    const silence = this.silenceAt(now);
    this.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO presses (key, member, device, kind, record, fingerprint, signed, recorded, state, press, lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)`,
        press.key, press.member, press.device, press.kind, press.record, fingerprint, Date.parse(press.signed), now, JSON.stringify(press), JSON.stringify(press.lines.map((l) => l.key)),
      );
      if (silence !== null) {
        this.end(this.row(press.key)!, 'machine-gone', now);
        this.silent(silence);
      } else {
        for (const sha of press.bytes) {
          this.sql.exec('INSERT INTO press_files (sha256, key) VALUES (?, ?)', sha, press.key);
          this.named(sha, now);
        }
      }
      const over = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM presses WHERE member = ?', caller.member).one().n - ROWS_MAX;
      if (over > 0) {
        for (const { key } of this.sql.exec<{ key: string }>("SELECT key FROM presses WHERE member = ? AND state = 'answered' ORDER BY answered, key LIMIT ?", caller.member, over).toArray()) this.remove(key);
      }
    });
    this.changed(caller.member, press.key);
    return ok({ view: this.viewOf(this.row(press.key)!), made: true });
  }

  /** A press's view, for the member who pressed it alone, with its lines while it is open where `lines` asks for them;
   * `not-found` for any other, as for a key never pressed. */
  fate(member: MemberId, key: string, lines: boolean): Answer<StorePressView> {
    const row = this.row(key);
    return row && row.member === member ? ok(this.viewOf(row, lines)) : { ok: false, error: 'not-found' };
  }

  /** The member's cancel: a waiting press ends `cancelled`; a handed one is `handed`, an answered one `answered`. */
  cancel(member: MemberId, key: string, now: number): Answer<StorePressView> {
    const row = this.row(key);
    if (!row || row.member !== member) return { ok: false, error: 'not-found' };
    if (row.state === 'handed') return refused('handed', 'the machine was handed the press: it can no longer be cancelled');
    if (row.state === 'answered') return refused('answered', 'the press was answered');
    this.storage.transactionSync(() => this.end(row, 'cancelled', now));
    return ok(this.viewOf(this.row(key)!));
  }

  /** The hub's own end of an open press, at `at`. */
  private end(row: PressRow, end: PressEnd, at: number): void {
    this.close(row, { end }, at, at + PRESS_ENDED_MS);
  }

  /** A press answered at `at`, its row kept until `goes`: its text erased, its files named no more. */
  private close(row: PressRow, answer: Stored, at: number, goes: number): void {
    this.sql.exec("UPDATE presses SET state = 'answered', press = NULL, answered = ?, answer = ?, goes = ? WHERE key = ?", at, canonicalize(answer), goes, row.key);
    this.release(row.member, row.key, at);
    this.changed(row.member, row.key);
  }

  /**
   * One page of the machine's presses: those that wait or are handed, in the order `(recorded, key)` from the call's
   * place, at most `STORE_RECORDS_MAX` and within a call's bytes, and whether more remain. Each waiting press it gives is
   * made handed in this step, which is what keeps a cancel and a delivery from both winning.
   */
  hand(call: StorePressesCall): StorePressesAnswer {
    const select = `SELECT key, member, state, press, recorded FROM presses WHERE ${OPEN}`;
    const order = 'ORDER BY recorded, key LIMIT ?';
    type Open = { key: string; member: string; state: PressState; press: string; recorded: number };
    const rows =
      call.after === null
        ? this.sql.exec<Open>(`${select} ${order}`, STORE_RECORDS_MAX + 1).toArray()
        : this.sql
            .exec<Open>(`${select} AND (recorded > ? OR (recorded = ? AND key > ?)) ${order}`, Date.parse(call.after.recorded), Date.parse(call.after.recorded), call.after.key, STORE_RECORDS_MAX + 1)
            .toArray();
    const presses: HandedPress[] = [];
    let spent = PAGE_OVERHEAD;
    this.storage.transactionSync(() => {
      for (const row of rows) {
        const cost = utf8Length(row.press) + HANDED_OVERHEAD;
        if (presses.length === STORE_RECORDS_MAX || (presses.length > 0 && spent + cost > STORE_CALL_MAX_BYTES)) break;
        presses.push({ press: JSON.parse(row.press) as HandedPress['press'], recorded: iso(row.recorded) });
        spent += cost;
        if (row.state === 'waiting') {
          this.sql.exec("UPDATE presses SET state = 'handed' WHERE key = ?", row.key);
          this.changed(row.member, row.key);
        }
      }
    });
    return { v: 1, presses, more: presses.length < rows.length };
  }

  /**
   * The machine's answers, each part disposed of once: `confirmed` where the hub holds it (the first, or the same
   * again), `gone` where it never will, and in neither list a refusal or a receipt for a press still waiting, which no
   * machine can hold. A refusal or a receipt answers a handed press; a verdict is taken once a line of a press a receipt
   * answered. Answered at `now`.
   */
  answer(call: StoreAnswersCall, now: number): StoreAnswersAnswer {
    const confirmed: PressAnswerRef[] = [];
    const gone: PressAnswerRef[] = [];
    this.storage.transactionSync(() => {
      for (const part of call.answers) {
        const disposed = this.dispose(part, now);
        if (disposed === 'confirmed') confirmed.push(answerRef(part));
        if (disposed === 'gone') gone.push(answerRef(part));
      }
    });
    return { v: 1, confirmed, gone };
  }

  private dispose(part: PressAnswer, now: number): 'confirmed' | 'gone' | null {
    const row = this.row(part.key);
    if (!row) return 'gone';
    if (part.part === 'verdict') {
      // A line's verdict is the press's only once a receipt answered it, and only for a line it carries.
      if (row.answer === null || !('receipt' in (JSON.parse(row.answer) as Stored))) return 'gone';
      if (!(JSON.parse(row.lines) as string[]).includes(part.line)) return 'gone';
      const text = canonicalize(part.verdict);
      const kept = this.sql.exec<{ verdict: string }>('SELECT verdict FROM press_verdicts WHERE key = ? AND line = ?', part.key, part.line).toArray()[0];
      if (kept) return kept.verdict === text ? 'confirmed' : 'gone';
      this.sql.exec('INSERT INTO press_verdicts (key, line, verdict) VALUES (?, ?, ?)', part.key, part.line, text);
      this.changed(row.member, row.key);
      return 'confirmed';
    }
    const answer: Stored = part.part === 'refusal' ? { refusal: part.refusal, ...(part.detail !== undefined ? { detail: part.detail } : {}) } : { receipt: part.receipt };
    if (row.state === 'waiting') return null;
    if (row.state === 'handed') {
      this.close(row, answer, now, part.part === 'receipt' ? row.signed + PRESS_RECEIPT_MS : now + PRESS_ENDED_MS);
      return 'confirmed';
    }
    return row.answer === canonicalize(answer) ? 'confirmed' : 'gone';
  }

  // ---- What a member reads -------------------------------------------------------------------------------------

  private fateOf(row: PressRow): PressFate {
    if (row.state !== 'answered') return { key: row.key, state: row.state };
    const head = { key: row.key, state: 'answered' as const, at: iso(row.answered!) };
    const answer = JSON.parse(row.answer!) as Stored;
    if ('end' in answer) return { ...head, end: answer.end };
    if ('refusal' in answer) return { ...head, refusal: answer.refusal, ...(answer.detail !== undefined ? { detail: answer.detail } : {}) };
    const verdicts = this.sql.exec<{ line: string; verdict: string }>('SELECT line, verdict FROM press_verdicts WHERE key = ? ORDER BY line', row.key).toArray();
    return { ...head, receipt: answer.receipt, verdicts: Object.fromEntries(verdicts.map((v) => [v.line, JSON.parse(v.verdict) as Record<string, unknown>])) };
  }

  /** A press's view, which only its member is given. With `lines`, a read that asked for them, it carries the press's
   * lines while it is open, which its member's every surface draws it from; once it is answered they are erased. A
   * press's take and cancel never carry them: a reader of before refuses a view with them. */
  private viewOf(row: PressRead, lines = false): StorePressView {
    const view: StorePressView = { fate: this.fateOf(row), kind: row.kind, record: row.record, recorded: iso(row.recorded) };
    return !lines || row.press === null ? view : { ...view, lines: (JSON.parse(row.press) as Press).lines };
  }

  /** A summary of each of the member's own presses, in the order they were recorded: what the index carries. `parts` is
   * the answer's parts held, which rises when the fate is worth reading again. */
  summaries(member: MemberId): StorePressSummary[] {
    const verdicts = new Map(
      this.sql
        .exec<{ key: string; n: number }>('SELECT v.key, COUNT(*) AS n FROM press_verdicts v JOIN presses p ON p.key = v.key WHERE p.member = ? GROUP BY v.key', member)
        .toArray()
        .map((r) => [r.key, r.n]),
    );
    return this.sql
      .exec<Pick<PressRow, 'key' | 'kind' | 'record' | 'recorded' | 'state'>>('SELECT key, kind, record, recorded, state FROM presses WHERE member = ? ORDER BY recorded, key', member)
      .toArray()
      .map((row) => ({
        key: row.key,
        kind: row.kind,
        record: row.record,
        recorded: iso(row.recorded),
        state: row.state,
        parts: row.state === 'answered' ? 1 + (verdicts.get(row.key) ?? 0) : 0,
      }));
  }

  /** What the inbox holds, for a seam. */
  view(): InboxView {
    return {
      presses: this.sql
        .exec<PressRead>(`SELECT ${COLUMNS}, press FROM presses ORDER BY recorded, key`)
        .toArray()
        .map((r) => ({ key: r.key, member: r.member, state: r.state, press: r.press, lines: JSON.parse(r.lines) as string[], answer: r.answer, goes: r.goes })),
      uploads: this.sql.exec<InboxView['uploads'][number]>('SELECT member, sha256, held FROM uploads ORDER BY member, sha256').toArray(),
    };
  }
}

// RL4's operation ledger (O10 M7; RL §4.7; Interfaces §H): the one durable record an executing side keeps for each
// remote action's `opId`, bound to the operation and its sender, so an action runs once, never twice, and a lost
// acknowledgement resolves by `query`. The engine host keeps one for lane B (`<profile>/supervisor/ops.jsonl`) and the
// endpoint one for its own actions (`<stateDir>/ops.jsonl`); sminos keeps lane A's in its own code. O3's services in
// `mawsd` can keep theirs the same way when main's commands move there.
//
// One JSON record per line, appended and fsynced: the claim before the run, then its result, or a tombstone for an op a
// query answered `not-received`:
//   { opId, opCreated, at, claim: { member, device, fingerprint, target, name, context?, action? } }
//   { opId, result }        (P5 O7 M5a: the result in json-bytes' tagged form, so an answer's bytes read back as bytes)
//   { opId, opCreated, at, tombstone: true }
//   { opId: 'ledger-name', result: <name> }   (RW6; no operation's id has that form, and an older build drops a result for
//                                             an op it doesn't hold)
// Every entry binds its `opId` to one operation and one sender: a known id met again under another fingerprint or member
// is `op-conflict`, and nothing of the stored one is said. Everything is synchronous, so a caller's checks, the claim and
// the start of the run happen in one turn of the event loop, with no other request between them.
//
// At open the file is read whole and compacted: entries claimed more than KEPT_S ago go (by then any query for them is
// past the horizon, `expired`), and a torn last line (a crash mid-append) is cut, a whole last record that lost only its
// newline kept. A line before the last that doesn't parse, a record of no known shape, or a file that is a symlink, not
// this uid's, or open to others makes the ledger unreadable, and an unreadable ledger answers every op `unavailable`,
// never `not-received`: it can't say what it holds. So does one whose append failed (a claim, a result or a tombstone):
// the file may then hold a record the entries don't (an fsync that failed after the write) or a torn tail, and a later
// append would bury that tail mid-file. It stays closed until it is opened again (a restart of its owner), when the load
// reconciles it with the file as above; a restart is also where a claim left in progress is settled.
//
// P5 O7 M4: with `orphanAtOpen` (the services' ledger, `machine.op`; P5 O12 M11: the endpoint's own, whose actions are
// idempotent; P5 O16 M3c: the engine host's `host.op`, for a claim its predecessor left, killed or past its handover's
// exit bound), a claim the file holds with no result is the last process's, which is gone, so nothing in this one can
// finish it: it is orphaned, and a query answers it `expired`, the RL4 state for an op whose outcome the executor can no
// longer say (a device settles it unknown and stops asking). It is never run again (its id still answers `in-progress` to
// a new act), and its outcome, if it arrives later (a run that outlived the process, read back by its owner and given to
// `finish`), replaces it: a query then answers `done`. Nothing of this is written; each open derives it from the file.
// Without the option such a claim stays `in-progress`.
//
// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md): the ledger has a name of its own, which goes with its
// file and nothing else. A missing file is an empty ledger, so its `not-received` is no proof about an op the lost one
// may hold; the name tells the two apart to whoever noted it. It is on disk before it is said (`name`).
//
// What the file holds may have reached only the page cache (an fsync that failed in the last process), and a restart
// does not flush it: the open fsyncs the file and its directory before it serves a record, and one that can't stays
// closed. A closed ledger logs one line naming its file and why, and says why as a word (`closed`): `unreadable`,
// `unsynced` or `write-failed`, for its owner's status.
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { KEPT_S, OP_HORIZON_S } from 'org-protocol';
import { fromWire, toWire } from './json-bytes';

/** Who sent an operation and what it is: the binding a query is authorized against. `target` is the executor's own word
 * for what the op acts on (the engine host's appSessionId; null for the machine itself). */
export type OpClaim = { member: string; device: string; fingerprint: string; target: string | null; name: string; context?: unknown; action?: unknown }; // P5 O7 M4: `action`, the sealed action `machine.op` keeps

/** What a new act under a known id meets, or why it is refused before anything is claimed. */
export type OpAnswer = { state: 'done'; result: unknown } | { state: 'in-progress' } | { state: 'refused'; reason: string };

/** RL4's query answer, with the stored binding when the op is held. */
export type OpQueryAnswer =
  | ({ state: 'done'; outcome: unknown } & Omit<OpClaim, 'context'>)
  | ({ state: 'in-progress' } & Omit<OpClaim, 'context'>)
  | { state: 'not-received' | 'expired' | 'unavailable' };

/** Why a ledger is closed: its file can't be read, what it holds can't be made durable, or a write failed. */
export type OpLedgerClosed = 'unreadable' | 'unsynced' | 'write-failed';

/** The id of the record that holds the ledger's name: too short to be an operation's. */
const NAME_ID = 'ledger-name';

type Entry = { opCreated: string; at: number; claim: OpClaim | null; result?: { value: unknown }; orphaned?: true };

/** How a ledger opens: its clock and log, and whether a claim found with no result is the last process's orphan. */
export type OpLedgerOptions = { now?(): number; log?(line: string): void; orphanAtOpen?: boolean };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

function isClaim(value: unknown): value is OpClaim {
  return (
    isObject(value) &&
    isText(value.member) &&
    isText(value.device) &&
    isText(value.fingerprint) &&
    (value.target === null || isText(value.target)) &&
    isText(value.name)
  );
}

/** RW6: a query's answer from `ledger`, a `not-received` naming it: another ledger's is no word on an op this one never saw. */
export function namedAnswer(ledger: OpLedger, answer: OpQueryAnswer): OpQueryAnswer & { ledgerName?: string } {
  const name = answer.state === 'not-received' ? ledger.name : null;
  return name === null ? answer : { ...answer, ledgerName: name };
}

export class OpLedger {
  readonly #path: string;
  readonly #dir: string;
  readonly #now: () => number;
  readonly #log: (line: string) => void;
  readonly #entries = new Map<string, Entry>();
  #closed: OpLedgerClosed | null = null;
  /** The name the file holds, or null before it was given one. */
  #name: string | null = null;

  readonly #orphanAtOpen: boolean;

  private constructor(dir: string, name: string, options: OpLedgerOptions) {
    this.#dir = dir;
    this.#path = join(dir, name);
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
    this.#orphanAtOpen = options.orphanAtOpen === true;
  }

  /** The ledger `dir/name`, read and compacted; nothing is created until the first record (then `dir` too, 0700). */
  static open(dir: string, name: string, options: OpLedgerOptions = {}): OpLedger {
    const ledger = new OpLedger(dir, name, options);
    ledger.#load();
    return ledger;
  }

  /** The claims this open found orphaned and no outcome has replaced yet (`orphanAtOpen`), for their owner to read back. */
  orphans(): { opId: string; claim: OpClaim }[] {
    const found: { opId: string; claim: OpClaim }[] = [];
    for (const [opId, entry] of this.#entries) if (entry.orphaned && entry.claim !== null && entry.result === undefined) found.push({ opId, claim: entry.claim });
    return found;
  }

  /** Whether the ledger answers: not when its file could not be read or an append failed; every op is then `unavailable`. */
  get readable(): boolean {
    return this.#closed === null;
  }

  /** Why the ledger answers nothing until it is opened again, or null while it answers. */
  get closed(): OpLedgerClosed | null {
    return this.#closed;
  }

  /** RW6: the ledger's own name, given to its file the first time it is asked for; null while the ledger is closed. */
  get name(): string | null {
    if (this.#closed !== null) return null;
    if (this.#name === null) {
      const name = randomBytes(16).toString('base64url');
      try {
        this.#append({ opId: NAME_ID, result: name });
      } catch (error) {
        this.#failed('its name could not be written', error);
        return null;
      }
      this.#name = name;
    }
    return this.#name;
  }

  /**
   * A new act under `opId`: a known id is answered from the ledger (its result, `in-progress` while only claimed, a
   * tombstone `tombstoned`, another fingerprint or member `op-conflict`); an op past the horizon is `expired`; then
   * `check` may refuse it (the executor's own checks: its context, its digest); else the claim is written and fsynced,
   * and the caller runs it and calls `finish`. Nothing is claimed for an op refused.
   */
  begin(opId: string, opCreated: string, claim: OpClaim, check: () => string | null): { kind: 'claimed' } | { kind: 'answered'; answer: OpAnswer } {
    const answered = (answer: OpAnswer) => ({ kind: 'answered' as const, answer });
    if (this.#closed !== null) return answered({ state: 'refused', reason: 'unavailable' });
    const known = this.#entries.get(opId);
    if (known !== undefined) {
      if (known.claim === null) return answered({ state: 'refused', reason: 'tombstoned' });
      if (known.claim.member !== claim.member || known.claim.fingerprint !== claim.fingerprint) return answered({ state: 'refused', reason: 'op-conflict' });
      return answered(known.result === undefined ? { state: 'in-progress' } : { state: 'done', result: known.result.value });
    }
    if (this.#expired(opCreated)) return answered({ state: 'refused', reason: 'expired' });
    const refusal = check();
    if (refusal !== null) return answered({ state: 'refused', reason: refusal });
    const at = this.#now();
    try {
      this.#append({ opId, opCreated, at, claim });
    } catch (error) {
      this.#failed('an operation could not be claimed', error);
      return answered({ state: 'refused', reason: 'unavailable' });
    }
    this.#entries.set(opId, { opCreated, at, claim });
    return { kind: 'claimed' };
  }

  /**
   * The claimed op's result, appended; one that can't be written closes the ledger (logged), its op `in-progress` on disk.
   * RW6: false when it is not kept, on a ledger already closed too, so that its caller doesn't answer `done`: whoever asked
   * would be told what no ledger can say again.
   */
  finish(opId: string, result: unknown): boolean {
    const entry = this.#entries.get(opId);
    if (entry === undefined || entry.claim === null) return false;
    if (entry.result !== undefined) return true;
    entry.result = { value: result };
    try {
      this.#append({ opId, result: toWire(result) });
    } catch (error) {
      this.#failed('the result of an operation could not be kept', error);
      return false;
    }
    return true;
  }

  /**
   * RL4's query: `expired` past the horizon by the asker's `opCreated`, whatever the ledger holds; the stored result
   * (`done`) or `in-progress`, each with its binding; else `not-received`, which with `tombstoneIfAbsent` is said only
   * once a tombstone is on disk, so a copy arriving later is refused and never runs.
   */
  query(opId: string, opCreated: string, tombstoneIfAbsent: boolean): OpQueryAnswer {
    if (this.#closed !== null) return { state: 'unavailable' };
    if (this.#expired(opCreated)) return { state: 'expired' };
    const entry = this.#entries.get(opId);
    if (entry?.claim != null) {
      const { member, device, fingerprint, target, name } = entry.claim;
      const binding = { member, device, fingerprint, target, name };
      if (entry.result === undefined && entry.orphaned) return { state: 'expired' }; // P5 O7 M4: the last process's, which no one can finish
      return entry.result === undefined ? { state: 'in-progress', ...binding } : { state: 'done', outcome: entry.result.value, ...binding };
    }
    if (entry === undefined && tombstoneIfAbsent) {
      const at = this.#now();
      try {
        this.#append({ opId, opCreated, at, tombstone: true });
      } catch (error) {
        this.#failed('an operation could not be tombstoned', error);
        return { state: 'unavailable' };
      }
      this.#entries.set(opId, { opCreated, at, claim: null });
    }
    return { state: 'not-received' };
  }

  #expired(opCreated: string): boolean {
    const created = Date.parse(opCreated);
    return !Number.isFinite(created) || this.#now() - created > OP_HORIZON_S * 1000;
  }

  // ---- The file -----------------------------------------------------------------------------------------------------

  #load(): void {
    let text: string;
    try {
      if (ledgerFile(this.#path) === null) return;
      text = fs.readFileSync(this.#path, 'utf8');
    } catch (error) {
      return this.#close('unreadable', `it cannot be read (${(error as Error).message})`);
    }
    try {
      syncFile(this.#path);
      syncDirectory(this.#dir);
    } catch (error) {
      return this.#close('unsynced', `what it holds cannot be made durable (${(error as Error).message})`);
    }
    const raw = text.split('\n');
    const terminated = raw[raw.length - 1] === '';
    if (terminated) raw.pop();
    let tidy = !terminated;
    for (let i = 0; i < raw.length; i++) {
      let record: unknown;
      try {
        record = JSON.parse(raw[i]);
      } catch {
        // Only the last line may be torn: a crash mid-append. One before it means the file is not what was written.
        if (i === raw.length - 1 && !terminated) continue;
        return this.#close('unreadable', `line ${i + 1} does not parse`);
      }
      if (!this.#take(record)) return this.#close('unreadable', `line ${i + 1} is no ledger record`);
    }
    const cutoff = this.#now() - KEPT_S * 1000;
    for (const [opId, entry] of this.#entries) {
      if (entry.at < cutoff) {
        this.#entries.delete(opId);
        tidy = true;
      } else if (this.#orphanAtOpen && entry.claim !== null && entry.result === undefined) entry.orphaned = true;
    }
    if (!tidy) return;
    try {
      this.#rewrite();
    } catch (error) {
      this.#close('write-failed', `its compaction cannot be written (${(error as Error).message})`);
    }
  }

  /** One record read into the entries; false for one of no known shape. A result for an op no longer held is dropped. */
  #take(record: unknown): boolean {
    if (!isObject(record) || !isText(record.opId)) return false;
    const { opId } = record;
    if (opId === NAME_ID) {
      this.#name = isText(record.result) ? record.result : null;
      return true;
    }
    if ('result' in record) {
      const entry = this.#entries.get(opId);
      if (entry?.claim != null && entry.result === undefined) entry.result = { value: fromWire(record.result) };
      return true;
    }
    if (!isText(record.opCreated) || typeof record.at !== 'number') return false;
    if (record.tombstone === true) {
      if (!this.#entries.has(opId)) this.#entries.set(opId, { opCreated: record.opCreated, at: record.at, claim: null });
      return true;
    }
    if (!isClaim(record.claim)) return false;
    if (!this.#entries.has(opId)) this.#entries.set(opId, { opCreated: record.opCreated, at: record.at, claim: record.claim });
    return true;
  }

  /** The ledger closed: every op `unavailable` until it is opened again, said once in the log. */
  #close(why: OpLedgerClosed, detail: string): void {
    this.#closed = why;
    this.#name = null;
    this.#entries.clear();
    this.#log(`the operation ledger ${this.#path} is closed (${why}): ${detail}; every operation is unavailable until its process restarts`);
  }

  /** A failed append: the ledger answers every op `unavailable` until it is opened again. */
  #failed(what: string, error: unknown): void {
    this.#close('write-failed', `${what} (${(error as Error).message})`);
  }

  /** The kept entries written whole to a temporary file, fsynced and renamed over the ledger. */
  #rewrite(): void {
    const out: string[] = this.#name === null ? [] : [JSON.stringify({ opId: NAME_ID, result: this.#name })];
    for (const [opId, entry] of this.#entries) {
      if (entry.claim === null) out.push(JSON.stringify({ opId, opCreated: entry.opCreated, at: entry.at, tombstone: true }));
      else {
        out.push(JSON.stringify({ opId, opCreated: entry.opCreated, at: entry.at, claim: entry.claim }));
        if (entry.result !== undefined) out.push(JSON.stringify({ opId, result: toWire(entry.result.value) }));
      }
    }
    beside(this.#path, out.map((line) => `${line}\n`).join(''), (temporary) => fs.renameSync(temporary, this.#path));
    syncDirectory(this.#dir);
  }

  #append(record: object): void {
    fs.mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const created = lstatOrNull(this.#path) === null;
    writeAll(this.#path, 'a', `${JSON.stringify(record)}\n`);
    if (created) syncDirectory(this.#dir);
  }
}

/**
 * RW11 H5: throws where a ledger that is opened now as `dir/name` could not write: what its opening checks of the file,
 * an open for append, and a file written whole beside it as its compaction does. Nothing is written to the ledger, and
 * none is made. Asked by who doesn't own it, while its owner may be writing.
 */
export function tryLedger(dir: string, name: string): void {
  const path = join(dir, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (ledgerFile(path) !== null) fs.closeSync(fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW));
  beside(path, ' '.repeat(4096), (temporary) => fs.unlinkSync(temporary)); // a block, so that a full disk can't take it into one that it has already
  syncDirectory(dir);
}

/** The ledger's file, or null where there is none; one that isn't a private regular file of this user is refused. */
function ledgerFile(path: string): fs.Stats | null {
  const stat = lstatOrNull(path);
  if (stat !== null && (stat.isSymbolicLink() || !stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)) throw new Error('is not a private regular file of this user');
  return stat;
}

/** `text` in a new file beside `path`, fsynced and given to `then`; removed where either fails. */
function beside(path: string, text: string, then: (temporary: string) => void): void {
  const temporary = `${path}.${randomBytes(6).toString('base64url')}.tmp`;
  try {
    writeAll(temporary, 'wx', text);
    then(temporary);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function lstatOrNull(path: string): fs.Stats | null {
  try {
    return fs.lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** `text` written to `path` (opened with `flags`, created 0600) and fsynced before the file is closed. */
function writeAll(path: string, flags: string, text: string): void {
  const fd = fs.openSync(path, flags, 0o600);
  try {
    const bytes = Buffer.from(text, 'utf8');
    let at = 0;
    while (at < bytes.length) at += fs.writeSync(fd, bytes, at, bytes.length - at);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function syncFile(path: string): void {
  const fd = fs.openSync(path, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function syncDirectory(dir: string): void {
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

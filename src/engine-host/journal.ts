// The X8 journal (charter §13 X8; C3 execution document, Interfaces "Journal"): every frame in and out of an engine
// process, one row per line `{seq, direction, at, frame}`, one file per process launch under
// `<userData>/engine-host/journal/<appSessionId>/<launchId>.jsonl`. The journal is the source of `EventBase.seq`,
// the input to the replay transport, and what `session.events` reads when its ring no longer holds a range, so a row
// is on disk (a synchronous append) before the host normalises it and `row()` returns exactly the row the file holds:
// the production journal is a faithful record (Reload survival, binding), never redacted. The accepted posture: the
// `spawn` row lists environment key names only, never their values, but journals the argument list verbatim, the
// `--mcp-config` and `--settings` JSON included, and conversation content is kept verbatim, as the engine's own
// transcript under `~/.claude` already keeps it. One exception, made before the row is written (withheld.ts, the mod
// client repair's U2): what a person types into a mod's field or the message box, or selects. The probe's redaction is
// applied only when a journal is exported as a fixture (`redactJournal`, test/live/support/live.ts); the writer's `redact` option serves that path and tests.
// Rotation at `maxBytes` continues in `<launchId>.<n>.jsonl` with `seq` continuing; pruning keeps recent launches.
// P3-HD (P3 co-work Decision Logs 97 and 98): a faithful record is kept owner-only, as `~/.claude` keeps the engine's
// transcript. The journal root and session directories are 0700 and every file the writer opens, base and rotations, is
// 0600: created so whatever the umask, and tightened at open when an earlier build left them wider. Directories above
// the journal root keep the modes they have; launch files the writer does not open sit behind the 0700 directories.
import { chmodSync, closeSync, createReadStream, existsSync, fchmodSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmdirSync, statSync, truncateSync, unlinkSync, writeSync } from 'node:fs';
import { timed } from '@shared/perf/load-probe'; // perf-under-load M0
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseJournalRow, type JournalDirection, type JournalRow } from '@shared/wire/journal';

export const JOURNAL_MAX_BYTES = 128 * 1024 * 1024;
export const JOURNAL_KEEP_PER_SESSION = 20;
export const JOURNAL_MAX_AGE_DAYS = 30;

const identity = (line: string) => line;

// P3-HD start (Decision Logs 97 and 98)
export const JOURNAL_DIR_MODE = 0o700;
export const JOURNAL_FILE_MODE = 0o600;

// A journal directory (the root, a session's): its missing ancestors are created as before, the directory itself
// owner-only, and an existing one is tightened.
export function ownerOnlyJournalDirectory(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(path, { recursive: true, mode: JOURNAL_DIR_MODE });
  chmodSync(path, JOURNAL_DIR_MODE);
}

// A launch file opened for append, owner-only whether new or left wider; the descriptor is changed, never a path.
function openOwnerOnly(path: string): number {
  const fd = openSync(path, 'a', JOURNAL_FILE_MODE);
  try {
    fchmodSync(fd, JOURNAL_FILE_MODE);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return fd;
}
// P3-HD end

export interface JournalPosition {
  file: string;
  index: number;
  offset: number;
}

export class JournalWriter {
  readonly path: string; // the launch's first file
  private current: string;
  private fd: number | null;
  private index = 0;
  private bytes = 0;
  private seq = 0;

  private readonly redact: (line: string) => string;

  // `redact` transforms each serialised line before it is written; production passes none (identity). A writer given
  // a redactor no longer returns what the file holds, which is why only the fixture-export path and tests use one.
  constructor(
    readonly dir: string,
    readonly launchId: string,
    private readonly opts: { maxBytes: number; redact?: (line: string) => string },
    at: { index: number; seq: number; bytes: number } = { index: 0, seq: 0, bytes: 0 }, // P5 O16: where resume() continues
  ) {
    this.redact = opts.redact ?? identity;
    ownerOnlyJournalDirectory(dir); // P3-HD
    this.path = join(dir, `${launchId}.jsonl`);
    this.index = at.index;
    this.seq = at.seq;
    this.bytes = at.bytes;
    this.current = at.index === 0 ? this.path : join(dir, `${launchId}.${at.index}.jsonl`);
    this.fd = openOwnerOnly(this.current); // P3-HD
  }

  // P5 O16 (Interfaces §C): a writer that continues a launch's journal, as an adopter does: the latest file opened for
  // append with `seq` and the rotation index continued from its tail, the file first cut back to its last newline so a
  // torn last row (a crash mid-writeSync) never stays as an interior line `JournalReader.rows` would throw on. A launch
  // with no file starts at seq 0, as a new writer does.
  static resume(dir: string, launchId: string, opts: { maxBytes: number; redact?: (line: string) => string }): JournalWriter {
    const latest = existsSync(dir) ? launchesIn(dir).find((launch) => launch.launchId === launchId)?.files.at(-1) : undefined;
    if (latest === undefined) return new JournalWriter(dir, launchId, opts);
    const text = readFileSync(latest, 'utf8');
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    if (whole.length !== text.length) truncateSync(latest, Buffer.byteLength(whole));
    const lines = whole.split('\n').filter((line) => line.length > 0);
    // a rotation's first row may be the one that rotated: an empty latest file keeps the previous file's last seq
    let seq = 0;
    for (const file of [...launchesIn(dir).find((launch) => launch.launchId === launchId)!.files].reverse()) {
      const rows = file === latest ? lines : readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0);
      if (rows.length > 0) {
        seq = parseJournalRow(JSON.parse(rows.at(-1)!)).seq;
        break;
      }
    }
    const index = Number(/\.(\d+)\.jsonl$/.exec(latest)?.[1] ?? 0);
    return new JournalWriter(dir, launchId, opts, { index, seq, bytes: Buffer.byteLength(whole) });
  }

  // The file rows go to now (`path`, or the rotation `<launchId>.<n>.jsonl`).
  get currentPath(): string {
    return this.current;
  }

  get lastSeq(): number {
    return this.seq;
  }

  // P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §L): where the last row written ends, for the
  // session stream's checkpoints: the file by name, its rotation index (its place among the launch's files) and the
  // bytes written to it. Null under a redactor, whose file no longer holds the rows the live normaliser saw.
  get position(): JournalPosition | null {
    return this.opts.redact ? null : { file: basename(this.current), index: this.index, offset: this.bytes };
  }

  // Appends the row synchronously and returns it; with no redactor the file holds exactly this row. Throws after close.
  row(direction: JournalDirection, frame: unknown): JournalRow {
    if (this.fd === null) throw new Error(`journal ${this.path} is closed`);
    const row: JournalRow = { seq: this.seq + 1, direction, at: new Date().toISOString(), frame };
    const line = this.redact(JSON.stringify(row)) + '\n';
    const length = Buffer.byteLength(line);
    if (this.bytes > 0 && this.bytes + length > this.opts.maxBytes) this.rotate();
    const fd = this.fd;
    timed('journal.write', () => writeSync(fd, line)); // perf-under-load M0
    this.bytes += length;
    this.seq = row.seq;
    return row;
  }

  private rotate(): void {
    closeSync(this.fd!);
    this.index += 1;
    this.current = join(this.dir, `${this.launchId}.${this.index}.jsonl`);
    this.fd = openOwnerOnly(this.current); // P3-HD
    this.bytes = 0;
  }

  async close(): Promise<void> {
    if (this.fd === null) return;
    closeSync(this.fd);
    this.fd = null;
  }
}

// The characters numbersReadBack reads, by code unit.
const QUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const MINUS = 0x2d;
const PLUS = 0x2b;
const DOT = 0x2e;
const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;
const LOWER_E = 0x65;
const UPPER_E = 0x45;

// P5 O15 M2b (§L; Decision Log 30): whether every value of an engine line's JSON reads back from the journal as the
// engine host read it. The journal writes the parsed frame with JSON.stringify, which writes each finite number as the
// shortest text that parses back to the same double, and every string, key and structure so that it parses back the
// same; the two values it changes are a negative zero (written `0`) and an overflow to ±Infinity (written `null`). So a
// line reads back unchanged unless one of its number tokens parses to one of those. One pass: a string literal is
// jumped over to its closing quote (`indexOf`, past escaped quotes) and never looked inside, so a `-0`, an exponent or
// a long digit run in the text of a message, a path or an id is not a number; a token is parsed only when it could be
// one of the two (an exponent, a leading `-0`, or more than 300 characters, the least an overflow without an exponent
// needs). A long digit run and a positive underflow to 0 are not among them: both read back as the same double.
export function numbersReadBack(line: string): boolean {
  const end = line.length;
  let i = 0;
  while (i < end) {
    const c = line.charCodeAt(i);
    if (c === QUOTE) {
      let close = line.indexOf('"', i + 1);
      while (close !== -1 && escapedAt(line, close)) close = line.indexOf('"', close + 1);
      if (close === -1) return true; // no JSON: JSON.parse refused it before any row was written
      i = close + 1;
    } else if (c === MINUS || (c >= DIGIT_0 && c <= DIGIT_9)) {
      let k = i + 1;
      let exponent = false;
      for (; k < end; k += 1) {
        const d = line.charCodeAt(k);
        if (d === LOWER_E || d === UPPER_E) exponent = true;
        else if (!((d >= DIGIT_0 && d <= DIGIT_9) || d === DOT || d === PLUS || d === MINUS)) break;
      }
      if (exponent || k - i > 300 || (c === MINUS && line.charCodeAt(i + 1) === DIGIT_0)) {
        const value = Number(line.slice(i, k)); // the same double JSON.parse made of the token
        if (value === 0 ? Object.is(value, -0) : !Number.isFinite(value)) return false;
      }
      i = k;
    } else i += 1;
  }
  return true;
}

// A quote preceded by an odd run of backslashes is escaped.
function escapedAt(line: string, quote: number): boolean {
  let run = 0;
  for (let p = quote - 1; p >= 0 && line.charCodeAt(p) === BACKSLASH; p -= 1) run += 1;
  return run % 2 === 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading

// The host mints eight base32 characters; the reader accepts any id so a hand-named journal (tests, copies) lists too.
const LAUNCH_FILE = /^([A-Za-z0-9_-]+?)(?:\.(\d+))?\.jsonl$/;
const FIRST_ROW_PROBE_BYTES = 256 * 1024;

export interface LaunchFiles {
  launchId: string;
  startedAt: number; // epoch ms of the first row's `at` (spawn), else the base file's mtime
  files: string[]; // base file then rotations in order
}

// The `at` of the first row without reading the whole file (the spawn row can be long; 256 KiB covers it).
function firstRowAt(file: string): number | null {
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(FIRST_ROW_PROBE_BYTES);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.toString('utf8', 0, read);
    const nl = text.indexOf('\n');
    const line = nl < 0 ? text : text.slice(0, nl);
    if (line.length === 0) return null;
    const { at } = parseJournalRow(JSON.parse(line));
    const ms = Date.parse(at);
    return Number.isNaN(ms) ? null : ms;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function launchesIn(dir: string): LaunchFiles[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const groups = new Map<string, { base: string | null; rotations: { n: number; file: string }[] }>();
  for (const name of readdirSync(dir)) {
    const match = LAUNCH_FILE.exec(name);
    if (!match) continue;
    const launchId = match[1]!;
    const group = groups.get(launchId) ?? { base: null, rotations: [] };
    if (match[2] === undefined) group.base = join(dir, name);
    else group.rotations.push({ n: Number(match[2]), file: join(dir, name) });
    groups.set(launchId, group);
  }
  const launches: LaunchFiles[] = [];
  for (const [launchId, group] of groups) {
    const rotations = group.rotations.sort((a, b) => a.n - b.n).map((r) => r.file);
    const files = group.base ? [group.base, ...rotations] : rotations;
    const first = files[0]!;
    const startedAt = firstRowAt(first) ?? statSync(first).mtimeMs;
    launches.push({ launchId, startedAt, files });
  }
  return launches.sort((a, b) => a.startedAt - b.startedAt || a.launchId.localeCompare(b.launchId));
}

export class JournalReader {
  // Parsed rows of one file, in order; throws on a row that fails X8.
  static async *rows(path: string): AsyncIterable<JournalRow> {
    const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of lines) {
      if (line.length === 0) continue;
      yield parseJournalRow(JSON.parse(line));
    }
  }

  // A session directory's launch files in launch order (by the first row's `at`), each launch's rotations following
  // its base file. Empty for a missing directory.
  static forSession(dir: string): string[] {
    return launchesIn(dir).flatMap((launch) => launch.files);
  }

  // P2-A (2026-10-09): the same listing by launch (X17's recovery folds launch by launch, newest first).
  static launches(dir: string): LaunchFiles[] {
    return launchesIn(dir);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Pruning at host start: keep the most recent launches per session and nothing older than the age limit; a session
// directory left empty goes too. Counts launches removed. E10: `keep` names launches never removed whatever their age
// or rank (the rows the host holds, once pruning also runs in a host that has been up for days).
// P5 O16 M2 (Interfaces §C): a hosted launch's host map files, `<launchId>.hseq` and its rotations (holder/checkpoint.ts).
const HOST_MAP_FILE = /^([A-Za-z0-9_-]+?)(?:\.(\d+))?\.hseq$/;
function hostMapsOf(dir: string, launchId: string): string[] {
  return readdirSync(dir).filter((name) => HOST_MAP_FILE.exec(name)?.[1] === launchId).map((name) => join(dir, name));
}

export async function pruneJournals(root: string, opts: { keepPerSession: number; maxAgeDays: number; now?: Date; keep?: ReadonlySet<string> }): Promise<{ removed: number }> {
  if (!existsSync(root) || !statSync(root).isDirectory()) return { removed: 0 };
  const cutoff = (opts.now ?? new Date()).getTime() - opts.maxAgeDays * 86_400_000;
  let removed = 0;
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    if (!statSync(dir).isDirectory()) continue;
    const launches = launchesIn(dir).reverse(); // newest first
    launches.forEach((launch, index) => {
      if ((index < opts.keepPerSession && launch.startedAt >= cutoff) || opts.keep?.has(launch.launchId)) return;
      for (const file of launch.files) unlinkSync(file);
      for (const file of hostMapsOf(dir, launch.launchId)) unlinkSync(file); // P5 O16 M2: a hosted launch's map goes with it
      removed += 1;
    });
    if (readdirSync(dir).length === 0) rmdirSync(dir);
  }
  return { removed };
}

// E10 (E10 execution document, §Design 1 "Long-lived host hygiene"): the detached supervisor outlives the app by days,
// so pruning runs at host start and every 24 h after, keeping every launch the host still holds a row for (`keep`, read
// at each run). A failed run is logged; the next one comes at the next interval. Answers the stop.
export const JOURNAL_PRUNE_EVERY_MS = 24 * 60 * 60_000;

export function scheduleJournalPruning(root: string, opts: { keep: () => ReadonlySet<string>; log: (line: string) => void; everyMs?: number }): () => void {
  const run = () => {
    void (async () => pruneJournals(root, { keepPerSession: JOURNAL_KEEP_PER_SESSION, maxAgeDays: JOURNAL_MAX_AGE_DAYS, keep: opts.keep() }))().catch((error: unknown) =>
      opts.log(`journal pruning failed: ${error instanceof Error ? error.message : String(error)}`),
    );
  };
  run();
  const timer = setInterval(run, opts.everyMs ?? JOURNAL_PRUNE_EVERY_MS);
  (timer as { unref?: () => void }).unref?.(); // the host's own work keeps it alive, never this clock
  return () => clearInterval(timer);
}

// How long resumed sessions took to start on a real profile (spawn to the engine's handshake answer, a lower bound),
// and which cache lifetime the engine's requests used there, read from what the engine host and the engine already keep
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16: the real-profile figures of what a release costs).
// A person runs it on their own machine; it writes nothing, starts nothing and signals nothing:
//
//   node scripts/resume-times.mjs [--profile <dir>] [--claude-dir <dir>]
//   node scripts/resume-times.mjs cache [--claude-dir <dir>]
//
// --profile is the profile's data directory (default ~/Library/Application Support/MAWS); --claude-dir is the engine's
// store, where its transcripts are (default $CLAUDE_CONFIG_DIR, else ~/.claude).
//
// Resume times. Every engine launch has a journal, `<profile>/engine-host/journal/<session>/<launch>.jsonl`, whose
// `spawn` row holds the engine's arguments and which gets an `initialize` row when the engine has answered its
// handshake (src/engine-host/session.ts). The journal writes no row when the session becomes ready, which comes after
// that: the surface attach, the gateway check (its `status_check` row, when get_status answers), the grants re-applied
// and the queue recovered, any of which can still fail the start (an `init_failed` row). So the time read is spawn to
// initialize, a lower bound on launch to ready, never a figure for it. A launch is a resume when its spawn's arguments
// name `--resume`; its time is the spawn row's `at` to the first initialize row's after it. A launch that wrote an
// `exit` row first ended before it initialized; one whose `init_failed` row follows its initialize row failed after it
// and counts as no start (read within AFTER_INITIALIZE_ROWS rows, where a start that fails writes it); one with neither
// in its first rows has no initialize stamp. Only the first rows of each launch's first file are read. The resumed
// transcript's size is read by `stat` alone (`projects/<the folder's slug>/<id>.jsonl`): its size now, which may have
// grown since that launch. Journals are kept 30 days, 20 launches a session.
//
// Cache lifetime (`cache`). Each reply the engine records carries the API's usage, whose `cache_creation` splits the
// tokens written to the cache into those kept five minutes and those kept an hour. The two totals are summed over the
// engine store's transcripts (every `.jsonl` under `projects/`, subagents' included) changed in the last CACHE_DAYS days,
// at most the CACHE_FILES most recent, each reply counted once (a reply's blocks are recorded on lines of their own,
// each with the same usage). Only lines naming those fields are parsed, and nothing but the two counts is kept.
//
// What it prints: counts, durations in milliseconds, transcript size buckets (doubling from 1 MiB) and the two token
// totals, nothing else. No session id, folder, file name, time of day or text from the journals or transcripts, and no
// error's own text (which would carry a path): a file or directory that cannot be read is counted as skipped.
import { createReadStream, lstatSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';

const MIB = 1_048_576;
const LAUNCH_FILE = /^[A-Za-z0-9_-]+\.jsonl$/; // a launch's first file; its rotations are `<launch>.<n>.jsonl`
const HEAD_ROWS = 5_000; // the handshake is answered within the first rows; a launch with none by here is not read further
const AFTER_INITIALIZE_ROWS = 200; // the rows of the start's last steps after the initialize row, where a failed start writes init_failed
export const CACHE_DAYS = 30;
export const CACHE_FILES = 2_000;

/** A size bucket in MiB, doubling from 1 (src/engine-host/load-counts.ts's sizeBucketMiB). */
export function sizeBucket(bytes) {
  if (bytes === null) return null;
  return 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(bytes, 1) / MIB)));
}

const metaRow = (row, ...events) => row?.direction === 'meta' && events.includes(row.frame?.event);

/**
 * A launch from its first rows: whether it resumes, what (the resumed id and the folder), and its milliseconds from the
 * spawn row to the first initialize row after it (a lower bound on launch to ready); null, with `ended`, when an exit
 * row came first, null with `failed` when an init_failed row follows the initialize row before any reconnect row (a
 * handover's own attempt), and null with no stamp when
 * neither came. Null when the rows hold no spawn row.
 */
export function launchOf(rows) {
  const spawn = rows.find((row) => metaRow(row, 'spawn'));
  if (spawn === undefined) return null; // a prestart's or a reconnect's rows may come before it
  const args = Array.isArray(spawn.frame.args) ? spawn.frame.args : [];
  const at = args.indexOf('--resume');
  const resume = at !== -1 && typeof args[at + 1] === 'string';
  const after = rows.slice(rows.indexOf(spawn) + 1);
  const end = after.find((row) => metaRow(row, 'initialize', 'exit'));
  const initialized = end?.frame.event === 'initialize';
  // an init_failed is this spawn's only before a handover's reconnect, which starts an attempt of its own
  const rest = after.slice(after.indexOf(end) + 1);
  const attempt = rest.findIndex((row) => metaRow(row, 'reconnect'));
  const failed = initialized && (attempt === -1 ? rest : rest.slice(0, attempt)).some((row) => metaRow(row, 'init_failed'));
  const initializeMs = initialized && !failed ? Date.parse(end.at) - Date.parse(spawn.at) : null;
  return { resume, sessionId: resume ? args[at + 1] : null, cwd: typeof spawn.frame.cwd === 'string' ? spawn.frame.cwd : null, initializeMs: Number.isFinite(initializeMs) ? initializeMs : null, ended: end?.frame.event === 'exit', failed };
}

// Each line of a file until `visit` answers false, the stream destroyed however the reading ends; a read error rejects
async function eachLine(file, visit) {
  const input = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const failed = new Promise((_, reject) => input.once('error', reject));
  failed.catch(() => {});
  const reading = (async () => {
    for await (const line of lines) if (visit(line) === false) break;
  })();
  reading.catch(() => {});
  try {
    await Promise.race([reading, failed]);
  } finally {
    lines.close();
    input.destroy();
  }
}

// The first rows of a launch file: up to its first exit after the spawn, or past its first initialize up to an
// init_failed or exit or AFTER_INITIALIZE_ROWS more rows; a line that does not parse skipped
async function headRows(file) {
  const rows = [];
  let initializedAt = null;
  await eachLine(file, (line) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      return true;
    }
    rows.push(row);
    if (rows.length >= HEAD_ROWS || rows.length < 2) return rows.length < HEAD_ROWS;
    if (initializedAt === null) {
      if (metaRow(row, 'exit')) return false;
      if (metaRow(row, 'initialize')) initializedAt = rows.length;
      return true;
    }
    return !(metaRow(row, 'init_failed', 'exit', 'reconnect') || rows.length - initializedAt >= AFTER_INITIALIZE_ROWS);
  });
  return rows;
}

// A directory's names, or null when it cannot be read
function namesIn(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return null;
  }
}

// The resumed transcript's size now: the folder's slug first, then any project directory holding that id
function transcriptBytes(claudeDir, cwd, sessionId) {
  const projects = join(claudeDir, 'projects');
  const name = `${sessionId}.jsonl`;
  const candidates = cwd === null ? [] : [join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'), name)];
  for (const dir of namesIn(projects) ?? []) candidates.push(join(projects, dir, name));
  for (const file of candidates) {
    try {
      return statSync(file).size;
    } catch {
      // not there
    }
  }
  return null;
}

/**
 * Every resumed launch in the profile's journals, `{ initializeMs, ended, failed, bucketMiB }` (null where it did not
 * initialize, or failed after, or its transcript was not found), and how many journal directories and files could not
 * be read.
 */
export async function readResumes({ profile, claudeDir }) {
  const root = join(profile, 'engine-host', 'journal');
  const resumes = [];
  let skipped = 0;
  const sessions = namesIn(root);
  if (sessions === null) {
    try {
      lstatSync(root);
      skipped += 1; // there, but not readable as a directory
    } catch {
      // no journals at all
    }
    return { resumes, skipped };
  }
  for (const session of sessions) {
    const names = namesIn(join(root, session));
    if (names === null) {
      skipped += 1;
      continue;
    }
    for (const name of names.filter((n) => LAUNCH_FILE.test(n))) {
      let launch;
      try {
        launch = launchOf(await headRows(join(root, session, name)));
      } catch {
        skipped += 1;
        continue;
      }
      if (launch === null || !launch.resume) continue;
      resumes.push({ initializeMs: launch.initializeMs, ended: launch.ended, failed: launch.failed, bucketMiB: sizeBucket(transcriptBytes(claudeDir, launch.cwd, launch.sessionId)) });
    }
  }
  return { resumes, skipped };
}

const ms = (n) => `${Math.round(n).toLocaleString('en-US')} ms`;
const bucketLabel = (bucket) => (bucket === null ? 'not found' : `≤${bucket} MiB`);
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const nearestRank = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(p * values.length) - 1)];
const skippedLine = (skipped, one, many) => (skipped === 0 ? [] : [skipped === 1 ? `1 ${one} could not be read and was skipped` : `${skipped} ${many} could not be read and were skipped`]);

// The launches that did not initialize, in words: an exit row came first, an init_failed row came after, or neither
const notInitializedParts = (of) => {
  const failed = of.filter((r) => r.failed).length;
  const ended = of.filter((r) => r.initializeMs === null && r.ended).length;
  const unstamped = of.filter((r) => r.initializeMs === null && !r.ended && !r.failed).length;
  return [...(failed > 0 ? [`${failed} failed after initialize`] : []), ...(ended > 0 ? [`${ended} ended before initialize`] : []), ...(unstamped > 0 ? [`${unstamped} with no initialize stamp`] : [])];
};

/** The printed reading of resume times: counts, durations and size buckets only. */
export function report({ resumes, skipped }) {
  if (resumes.length === 0) return `${['resume-times: no resumed launch in this profile’s engine-host journals', ...skippedLine(skipped, 'journal file or directory', 'journal files or directories')].join('\n')}\n`;
  const initialized = resumes.filter((r) => r.initializeMs !== null);
  const lines = [
    `resume-times: ${resumes.length} resumed launches in this profile’s engine-host journals`,
    'spawn to initialize, from the engine’s spawn row to its initialize row: a lower bound on launch to ready (the journal writes no ready row; a session is ready only after its surface attach, gateway check, grants and queue recovery)',
    [`${initialized.length} initialized`, ...notInitializedParts(resumes)].join(', '),
    ...skippedLine(skipped, 'journal file or directory', 'journal files or directories'),
  ];
  if (initialized.length > 0) {
    const times = initialized.map((r) => r.initializeMs);
    lines.push(`initialized: median ${ms(median(times))}, p90 ${ms(nearestRank(times, 0.9))}, max ${ms(Math.max(...times))}`);
  }
  lines.push('by transcript size (its size now, which may have grown since that launch):');
  const buckets = [...new Set(resumes.map((r) => r.bucketMiB))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  for (const bucket of buckets) {
    const of = resumes.filter((r) => r.bucketMiB === bucket);
    const times = of.flatMap((r) => (r.initializeMs === null ? [] : [r.initializeMs]));
    lines.push(`  ${bucketLabel(bucket).padEnd(11)} ${[...(times.length > 0 ? [`${times.length} initialized, median ${ms(median(times))}`] : []), ...notInitializedParts(of)].join('; ')}`);
  }
  if (initialized.length > 0) {
    lines.push('each initialized launch, slowest first:');
    for (const r of [...initialized].sort((a, b) => b.initializeMs - a.initializeMs)) lines.push(`  ${ms(r.initializeMs)}  ${bucketLabel(r.bucketMiB)}`);
  }
  return `${lines.join('\n')}\n`;
}

// Every transcript under `dir`, with its modification time; symbolic links are not followed
function transcriptsUnder(dir, out, failed) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    failed.count += 1;
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) transcriptsUnder(path, out, failed);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        out.push({ path, mtimeMs: statSync(path).mtimeMs });
      } catch {
        failed.count += 1;
      }
    }
  }
}

const tokens = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * The tokens the engine store's recent transcripts wrote to the cache for five minutes and for an hour: the transcripts
 * changed in the last `days` days, at most the `files` most recent, each reply's usage counted once. `replies` counts the
 * replies whose usage carried the split by lifetime; a file that fails, even partway, adds nothing and is counted in
 * `skipped`; `rootUnreadable` says the store's projects directory itself could not be read.
 */
export async function readCacheLifetimes({ claudeDir, days = CACHE_DAYS, files = CACHE_FILES, now = Date.now() }) {
  const found = [];
  const failed = { count: 0 };
  const projects = join(claudeDir, 'projects');
  const rootUnreadable = namesIn(projects) === null;
  if (!rootUnreadable) transcriptsUnder(projects, found, failed);
  const recent = found.filter((f) => f.mtimeMs >= now - days * 86_400_000).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, files);
  let fiveMinute = 0;
  let oneHour = 0;
  let replies = 0;
  let read = 0;
  for (const { path } of recent) {
    const seen = new Set(); // each reply's ids, this file only, so a reply recorded across lines counts once
    const file = { fiveMinute: 0, oneHour: 0, replies: 0 };
    try {
      await eachLine(path, (line) => {
        if (!line.includes('"ephemeral_')) return true;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          return true;
        }
        const usage = row?.message?.usage?.cache_creation;
        if (usage === null || typeof usage !== 'object') return true;
        const five = tokens(usage.ephemeral_5m_input_tokens);
        const hour = tokens(usage.ephemeral_1h_input_tokens);
        if (five === null && hour === null) return true;
        const id = `${row.message.id ?? ''}\u0000${row.requestId ?? ''}`;
        if (id !== '\u0000') {
          if (seen.has(id)) return true;
          seen.add(id);
        }
        file.fiveMinute += five ?? 0;
        file.oneHour += hour ?? 0;
        file.replies += 1;
        return true;
      });
    } catch {
      failed.count += 1;
      continue;
    }
    fiveMinute += file.fiveMinute;
    oneHour += file.oneHour;
    replies += file.replies;
    read += 1;
  }
  return { fiveMinute, oneHour, replies, read, skipped: failed.count, rootUnreadable, days, files };
}

/**
 * The printed reading of cache lifetimes: the two totals, with what they were read over; `unavailable` when the store
 * could not be read or no reply carried the split, and `partial` when some files could not be read.
 */
export function cacheReport({ fiveMinute, oneHour, replies, read, skipped, rootUnreadable, days, files }) {
  const n = (value) => value.toLocaleString('en-US');
  const head = `cache-lifetime: tokens the engine wrote to the cache, over its transcripts changed in the last ${days} days (at most the ${n(files)} most recent; ${n(read)} read, ${n(replies)} replies with the split by lifetime)`;
  const unavailable = rootUnreadable ? 'the engine store\u2019s projects directory could not be read' : replies === 0 ? 'no reply recorded the split by lifetime' : null;
  if (unavailable !== null) return `${head}\nunavailable: ${unavailable}\n`;
  return `${[
    head,
    ...(skipped > 0 ? [`partial (${n(skipped)} skipped): the totals leave out the transcript files or directories that could not be read`] : []),
    `kept 5 minutes: ${n(fiveMinute)}`,
    `kept 1 hour: ${n(oneHour)}`,
  ].join('\n')}\n`;
}

function option(argv, name) {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return null;
  if (i + 1 >= argv.length) throw new Error(`--${name} needs a directory`);
  return resolve(argv[i + 1]);
}

// Run as a script, never when imported: e2e/release-cost.spec.ts imports `launchOf` through Playwright's CommonJS
// transform, where neither import.meta nor a top-level await is allowed, so the check reads the script's name. A failure
// is told in fixed words: an error's own text would carry a path.
if (process.argv[1] !== undefined && basename(process.argv[1]) === 'resume-times.mjs') {
  const fail = (what) => {
    process.stderr.write(`resume-times: ${what}\n`);
    process.exitCode = 1;
  };
  try {
    const argv = process.argv.slice(2);
    const profile = option(argv, 'profile') ?? join(homedir(), 'Library', 'Application Support', 'MAWS');
    const claudeDir = option(argv, 'claude-dir') ?? (process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude'));
    const reading = argv[0] === 'cache' ? readCacheLifetimes({ claudeDir }).then(cacheReport) : readResumes({ profile, claudeDir }).then(report);
    reading.then((text) => process.stdout.write(text), () => fail('the reading stopped on an error, whose text is not printed since it would name a path'));
  } catch {
    fail('usage: node scripts/resume-times.mjs [cache] [--profile <dir>] [--claude-dir <dir>]');
  }
}

// How long resumed sessions took to start on a real profile, read from what the engine host already keeps
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16: the real-profile figure of what a release costs).
// A person runs it on their own machine; it writes nothing and starts nothing:
//
//   node scripts/resume-times.mjs [--profile <dir>] [--claude-dir <dir>]
//
// --profile is the profile's data directory (default ~/Library/Application Support/MAWS); --claude-dir is the engine's
// store, where its transcripts are (default $CLAUDE_CONFIG_DIR, else ~/.claude).
//
// What it reads. Every engine launch has a journal, `<profile>/engine-host/journal/<session>/<launch>.jsonl`, whose
// first row is the `spawn` row (the engine's arguments) and which gets an `initialize` row when the engine has answered
// its handshake, just before the session reads as ready (src/engine-host/session.ts). A launch is a resume when its
// spawn's arguments name `--resume`; its time is the spawn row's `at` to the initialize row's. A launch that wrote an
// `exit` row first ended before it was ready. Only the first rows of each launch's first file are read. The resumed
// transcript's size is read from the engine's store by `stat` alone (`projects/<the folder's slug>/<id>.jsonl`): its
// size now, which may have grown since that launch. Journals are kept 30 days, 20 launches a session.
//
// What it prints: counts, durations in milliseconds and transcript size buckets (doubling from 1 MiB), nothing else.
// No session id, folder, time of day or text from the journals or transcripts is printed.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';

const MIB = 1_048_576;
const LAUNCH_FILE = /^[A-Za-z0-9_-]+\.jsonl$/; // a launch's first file; its rotations are `<launch>.<n>.jsonl`
const HEAD_ROWS = 5_000; // the handshake is answered within the first rows; a launch with none by here is not read further

/** A size bucket in MiB, doubling from 1 (src/engine-host/load-counts.ts's sizeBucketMiB). */
export function sizeBucket(bytes) {
  if (bytes === null) return null;
  return 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(bytes, 1) / MIB)));
}

/**
 * A launch from its first rows: whether it resumes, what (the resumed id and the folder), and its milliseconds from the
 * spawn row to the first initialize row after it, or null with `ended` when an exit row came first. Null when the rows
 * hold no spawn row.
 */
export function launchOf(rows) {
  const spawn = rows.find((row) => row?.direction === 'meta' && row.frame?.event === 'spawn');
  if (spawn === undefined) return null; // a prestart's or a reconnect's rows may come before it
  const args = Array.isArray(spawn.frame.args) ? spawn.frame.args : [];
  const at = args.indexOf('--resume');
  const resume = at !== -1 && typeof args[at + 1] === 'string';
  const after = rows.slice(rows.indexOf(spawn) + 1);
  const end = after.find((row) => row?.direction === 'meta' && (row.frame?.event === 'initialize' || row.frame?.event === 'exit'));
  const readyMs = end?.frame.event === 'initialize' ? Date.parse(end.at) - Date.parse(spawn.at) : null;
  return { resume, sessionId: resume ? args[at + 1] : null, cwd: typeof spawn.frame.cwd === 'string' ? spawn.frame.cwd : null, readyMs: Number.isFinite(readyMs) ? readyMs : null, ended: end?.frame.event === 'exit' };
}

// The first rows of a launch file, up to its first initialize or exit after the spawn, a line that does not parse skipped
async function headRows(file) {
  const rows = [];
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      rows.push(row);
      if (rows.length >= HEAD_ROWS || (row?.direction === 'meta' && (row.frame?.event === 'initialize' || row.frame?.event === 'exit') && rows.length > 1)) break;
    }
  } finally {
    lines.close();
  }
  return rows;
}

// The resumed transcript's size now: the folder's slug first, then any project directory holding that id
function transcriptBytes(claudeDir, cwd, sessionId) {
  const projects = join(claudeDir, 'projects');
  const name = `${sessionId}.jsonl`;
  const candidates = cwd === null ? [] : [join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'), name)];
  if (existsSync(projects)) for (const dir of readdirSync(projects)) candidates.push(join(projects, dir, name));
  for (const file of candidates) {
    try {
      return statSync(file).size;
    } catch {
      // not there
    }
  }
  return null;
}

/** Every resumed launch in the profile's journals: `{ readyMs, bucketMiB }`, null where not ready or not found. */
export async function readResumes({ profile, claudeDir }) {
  const root = join(profile, 'engine-host', 'journal');
  if (!existsSync(root)) return [];
  const out = [];
  for (const session of readdirSync(root)) {
    const dir = join(root, session);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir).filter((n) => LAUNCH_FILE.test(n))) {
      const launch = launchOf(await headRows(join(dir, name)));
      if (launch === null || !launch.resume) continue;
      out.push({ readyMs: launch.readyMs, bucketMiB: sizeBucket(transcriptBytes(claudeDir, launch.cwd, launch.sessionId)) });
    }
  }
  return out;
}

const ms = (n) => `${Math.round(n).toLocaleString('en-US')} ms`;
const bucketLabel = (bucket) => (bucket === null ? 'not found' : `≤${bucket} MiB`);
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const nearestRank = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(p * values.length) - 1)];

/** The printed reading: counts, durations and size buckets only. */
export function report(resumes) {
  if (resumes.length === 0) return 'resume-times: no resumed launch in this profile’s engine-host journals\n';
  const ready = resumes.filter((r) => r.readyMs !== null);
  const ended = resumes.length - ready.length;
  const lines = [
    `resume-times: ${resumes.length} resumed launches in this profile’s engine-host journals`,
    `launch to ready, from the engine’s spawn row to its initialize row: ${ready.length} ready, ${ended} ended before it was ready`,
  ];
  if (ready.length > 0) {
    const times = ready.map((r) => r.readyMs);
    lines.push(`ready: median ${ms(median(times))}, p90 ${ms(nearestRank(times, 0.9))}, max ${ms(Math.max(...times))}`);
  }
  lines.push('by transcript size (its size now, which may have grown since that launch):');
  const buckets = [...new Set(resumes.map((r) => r.bucketMiB))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  for (const bucket of buckets) {
    const of = resumes.filter((r) => r.bucketMiB === bucket);
    const times = of.flatMap((r) => (r.readyMs === null ? [] : [r.readyMs]));
    const notReady = of.length - times.length;
    const parts = [...(times.length > 0 ? [`${times.length} ready, median ${ms(median(times))}`] : []), ...(notReady > 0 ? [`${notReady} ended before ready`] : [])];
    lines.push(`  ${bucketLabel(bucket).padEnd(11)} ${parts.join('; ')}`);
  }
  if (ready.length > 0) {
    lines.push('each ready launch, slowest first:');
    for (const r of [...ready].sort((a, b) => b.readyMs - a.readyMs)) lines.push(`  ${ms(r.readyMs)}  ${bucketLabel(r.bucketMiB)}`);
  }
  return `${lines.join('\n')}\n`;
}

function option(argv, name) {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return null;
  if (i + 1 >= argv.length) throw new Error(`--${name} needs a directory`);
  return resolve(argv[i + 1]);
}

// Run as a script, never when imported: e2e/release-cost.spec.ts imports `launchOf` through Playwright's CommonJS
// transform, where neither import.meta nor a top-level await is allowed, so the check reads the script's name
if (process.argv[1] !== undefined && basename(process.argv[1]) === 'resume-times.mjs') {
  const argv = process.argv.slice(2);
  const profile = option(argv, 'profile') ?? join(homedir(), 'Library', 'Application Support', 'MAWS');
  const claudeDir = option(argv, 'claude-dir') ?? (process.env.CLAUDE_CONFIG_DIR ? resolve(process.env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude'));
  readResumes({ profile, claudeDir }).then((resumes) => process.stdout.write(report(resumes)), (error) => {
    process.stderr.write(`resume-times: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}

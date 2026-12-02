// node --test scripts/resume-times.test.mjs. scripts/resume-times.mjs
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16): over a fixture profile's engine-host journals and
// a fixture engine store, the resumed launches' spawn-to-initialize times by transcript size (a lower bound on launch
// to ready, since the journal writes no ready row), and the cache writes by lifetime, and nothing else: no id, path,
// time or text of the fixtures reaches the output, the command's own included, even when a file cannot be read.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, test } from 'node:test';
import { cacheReport, launchOf, readCacheLifetimes, readResumes, report, sizeBucket } from './resume-times.mjs';

const MIB = 1_048_576;
const CWD1 = '/Users/somebody/Projects/secret-launch';
const CWD2 = '/Users/somebody/Projects/other one';
const SID = ['5eed0000-dead-4bee-8000-00000000f001', '5eed0000-dead-4bee-8000-00000000f002', '5eed0000-dead-4bee-8000-00000000f003', '5eed0000-dead-4bee-8000-00000000f004'];
const APP = ['app-secret-alpha', 'app-secret-beta', 'app-secret-gamma'];
const TEXT = 'the quick brown fox told the agent hello';
const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
const SCRIPT = join(import.meta.dirname, 'resume-times.mjs');
const slug = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

let root;
let profile;
let claude;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'resume-times-'));
  profile = join(root, 'profile');
  claude = join(root, 'claude');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// A launch file of rows `[ms after T0, direction, frame]`, written as the journal writes them
function launch(app, name, rows) {
  const dir = join(profile, 'engine-host', 'journal', app);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), rows.map(([ms, direction, frame], i) => (typeof frame === 'string' ? frame : JSON.stringify({ seq: i + 1, direction, at: new Date(T0 + ms).toISOString(), frame }))).join('\n') + '\n');
}
const spawn = (cwd, args) => ({ event: 'spawn', bin: '/Users/somebody/.local/bin/claude', args: ['-p', '--input-format', 'stream-json', ...args], envKeys: ['HOME'], cwd, launchId: 'L', sessionId: 'S' });
const said = { type: 'assistant', message: { content: [{ type: 'text', text: TEXT }] } };
const initialize = { event: 'initialize', current_permission_mode: 'default' };
function transcript(cwd, sid, bytes) {
  const dir = join(claude, 'projects', slug(cwd));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${sid}.jsonl`);
  writeFileSync(file, `${JSON.stringify({ type: 'user', message: { content: TEXT }, cwd })}\n`);
  truncateSync(file, bytes); // a sparse file of that size
}
const secrets = () => [...SID, ...APP, CWD1, CWD2, slug(CWD1), TEXT, root, 'somebody', 'launch-', '2026', 'EISDIR', 'ENOTDIR', 'EACCES', 'Error'];
const assertClean = (text) => {
  for (const secret of secrets()) assert.ok(!text.includes(secret), `the output carries ${secret}`);
};
const cli = (args) => new Promise((done) => execFile(process.execPath, [SCRIPT, ...args], (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout, stderr })));

function fixture() {
  // a resume of a 300 KB transcript, ready 2,345 ms after its spawn; its rotation holds rows of its own
  launch(APP[0], 'launch-a.jsonl', [[0, 'meta', spawn(CWD1, ['--resume', SID[0]])], [400, 'in', said], [2_345, 'meta', initialize], [2_400, 'meta', initialize]]);
  launch(APP[0], 'launch-a.1.jsonl', [[9_000, 'meta', spawn(CWD1, ['--resume', SID[0]])], [9_100, 'meta', initialize]]);
  // a fresh launch: not a resume
  launch(APP[0], 'launch-b.jsonl', [[0, 'meta', spawn(CWD1, ['--session-id', SID[1]])], [900, 'meta', initialize]]);
  // a forked resume of a 100 MB transcript in a folder whose name has a space, ready after 5,100 ms
  launch(APP[1], 'launch-c.jsonl', [[0, 'meta', spawn(CWD2, ['--resume', SID[1], '--fork-session', '--session-id', SID[2]])], [5_100, 'meta', initialize]]);
  // a resume that ended before it was ready, of a 1 KB transcript
  launch(APP[1], 'launch-d.jsonl', [[0, 'meta', spawn(CWD1, ['--resume', SID[2]])], [30_000, 'meta', { event: 'exit', code: 1, signal: null, reason: null }]]);
  // a resume whose transcript is gone, ready after 1,500 ms; a line broken mid-write before it
  launch(APP[2], 'launch-e.jsonl', [[0, 'meta', spawn(CWD2, ['--resume', SID[3]])], [10, 'in', `{"seq":2,"direction":"in","at":"${TEXT}`], [1_500, 'meta', initialize]]);
  // an adopted launch's file (no spawn row) and a host map: neither is a launch to read
  launch(APP[2], 'launch-f.jsonl', [[0, 'meta', { event: 'host_attach' }], [10, 'meta', initialize]]);
  writeFileSync(join(profile, 'engine-host', 'journal', APP[2], 'launch-e.hseq'), `${SID[3]}\n`);
  // a resume of the 300 KB transcript with neither an initialize nor an exit row: no ready stamp
  launch(APP[2], 'launch-g.jsonl', [[0, 'meta', spawn(CWD1, ['--resume', SID[0]])], [100, 'in', said]]);
  // a resume that answered its handshake and then failed before ready (its queue could not be recovered)
  launch(APP[2], 'launch-i.jsonl', [[0, 'meta', spawn(CWD1, ['--resume', SID[0]])], [700, 'meta', initialize], [750, 'meta', { event: 'status_check', verified: 'routed' }], [800, 'meta', { event: 'init_failed', message: `the session's queue could not be recovered: ${TEXT}` }], [850, 'meta', { event: 'exit', code: null, signal: 'SIGTERM', reason: null }]]);
  // a launch file that cannot be read (a directory where the file should be)
  mkdirSync(join(profile, 'engine-host', 'journal', APP[2], 'launch-h.jsonl'));
  transcript(CWD1, SID[0], 300_000);
  transcript(CWD2, SID[1], 100 * MIB);
  transcript(CWD1, SID[2], 1_000);
}

const EXPECTED = [
  'resume-times: 6 resumed launches in this profile’s engine-host journals',
  'spawn to initialize, from the engine’s spawn row to its initialize row: a lower bound on launch to ready (the journal writes no ready row; a session is ready only after its surface attach, gateway check, grants and queue recovery)',
  '3 initialized, 1 failed after initialize, 1 ended before initialize, 1 with no initialize stamp',
  '1 journal file or directory could not be read and was skipped',
  'initialized: median 2,345 ms, p90 5,100 ms, max 5,100 ms',
  'by transcript size (its size now, which may have grown since that launch):',
  '  ≤1 MiB      1 initialized, median 2,345 ms; 1 failed after initialize; 1 ended before initialize; 1 with no initialize stamp',
  '  ≤128 MiB    1 initialized, median 5,100 ms',
  '  not found   1 initialized, median 1,500 ms',
  'each initialized launch, slowest first:',
  '  5,100 ms  ≤128 MiB',
  '  2,345 ms  ≤1 MiB',
  '  1,500 ms  not found',
  '',
].join('\n');

test('a launch: a resume when its spawn names --resume, initialized at its first initialize row, ended at an exit row first, failed at an init_failed row after it, unstamped with neither', () => {
  const rows = (frames) => frames.map(([ms, frame]) => ({ direction: 'meta', at: new Date(T0 + ms).toISOString(), frame }));
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [2_345, initialize], [3_000, initialize]])), { resume: true, sessionId: SID[0], cwd: CWD1, initializeMs: 2_345, ended: false, failed: false });
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--session-id', SID[0]])], [900, initialize]])), { resume: false, sessionId: null, cwd: CWD1, initializeMs: 900, ended: false, failed: false });
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [800, { event: 'exit' }], [900, initialize]])), { resume: true, sessionId: SID[0], cwd: CWD1, initializeMs: null, ended: true, failed: false });
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])]])), { resume: true, sessionId: SID[0], cwd: CWD1, initializeMs: null, ended: false, failed: false });
  // the handshake answered, then the start failed before ready: never counted as a start
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [700, initialize], [800, { event: 'init_failed', message: 'x' }], [850, { event: 'exit' }]])), { resume: true, sessionId: SID[0], cwd: CWD1, initializeMs: null, ended: false, failed: true });
  // a handover's reconnect after the start is another attempt: its init_failed is not the original spawn's
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [700, initialize], [60_000, { event: 'reconnect', phase: 'attempting' }], [61_000, { event: 'init_failed', message: 'x' }]])), { resume: true, sessionId: SID[0], cwd: CWD1, initializeMs: 700, ended: false, failed: false });
  assert.equal(launchOf(rows([[0, { event: 'host_attach' }], [10, initialize]])), null);
});

test('a size bucket doubles from 1 MiB', () => {
  assert.deepEqual([0, 1, MIB, MIB + 1, 3 * MIB, 100 * MIB].map(sizeBucket), [1, 1, 1, 2, 4, 128]);
  assert.equal(sizeBucket(null), null);
});

test('the resumed launches of a profile, each with its spawn to initialize and its transcript size bucket, and the files skipped', async () => {
  fixture();
  const { resumes, skipped } = await readResumes({ profile, claudeDir: claude });
  assert.equal(skipped, 1);
  assert.deepEqual(resumes.sort((a, b) => (a.initializeMs ?? Infinity) - (b.initializeMs ?? Infinity) || Number(a.ended) - Number(b.ended) || Number(a.failed) - Number(b.failed)), [
    { initializeMs: 1_500, ended: false, failed: false, bucketMiB: null },
    { initializeMs: 2_345, ended: false, failed: false, bucketMiB: 1 },
    { initializeMs: 5_100, ended: false, failed: false, bucketMiB: 128 },
    { initializeMs: null, ended: false, failed: false, bucketMiB: 1 },
    { initializeMs: null, ended: false, failed: true, bucketMiB: 1 },
    { initializeMs: null, ended: true, failed: false, bucketMiB: 1 },
  ]);
});

test('the report prints durations and size buckets and nothing of the fixtures', async () => {
  fixture();
  const text = report(await readResumes({ profile, claudeDir: claude }));
  assert.equal(text, EXPECTED);
  assertClean(text);
});

test('the command prints the report and nothing on stderr, and a journal root it cannot read as a skip, never its error', async () => {
  fixture();
  assert.deepEqual(await cli(['--profile', profile, '--claude-dir', claude]), { code: 0, stdout: EXPECTED, stderr: '' });
  rmSync(join(profile, 'engine-host', 'journal'), { recursive: true });
  writeFileSync(join(profile, 'engine-host', 'journal'), 'not a directory\n');
  const broken = await cli(['--profile', profile, '--claude-dir', claude]);
  assert.deepEqual(broken, { code: 0, stdout: 'resume-times: no resumed launch in this profile’s engine-host journals\n1 journal file or directory could not be read and was skipped\n', stderr: '' });
  const usage = await cli(['--profile']);
  assert.deepEqual(usage, { code: 1, stdout: '', stderr: 'resume-times: usage: node scripts/resume-times.mjs [cache] [--profile <dir>] [--claude-dir <dir>]\n' });
});

test('a profile with no journals says so and nothing else', async () => {
  mkdirSync(profile, { recursive: true });
  assert.equal(report(await readResumes({ profile, claudeDir: claude })), 'resume-times: no resumed launch in this profile’s engine-host journals\n');
});

// Transcripts with cache writes: a reply recorded across two lines (its usage counted once), a reply kept an hour, a
// subagent's transcript, a prompt whose text names the fields, and a transcript older than the window
function cacheFixture() {
  const dir = join(claude, 'projects', slug(CWD1));
  mkdirSync(join(dir, SID[0], 'subagents'), { recursive: true });
  const reply = (id, five, hour, text = TEXT) => JSON.stringify({ type: 'assistant', requestId: `req_${id}`, cwd: CWD1, sessionId: SID[0], message: { id: `msg_${id}`, content: [{ type: 'text', text }], usage: { input_tokens: 3, cache_read_input_tokens: 10_000, cache_creation_input_tokens: five + hour, cache_creation: { ephemeral_5m_input_tokens: five, ephemeral_1h_input_tokens: hour } } } });
  writeFileSync(join(dir, `${SID[0]}.jsonl`), [
    JSON.stringify({ type: 'user', cwd: CWD1, message: { content: `${TEXT} "ephemeral_5m_input_tokens": 99999` } }),
    reply('a', 1_000, 0),
    reply('a', 1_000, 0, 'the same reply, its second block'),
    reply('b', 0, 500),
    '{"type":"assistant","message":{"usage":{"cache_creation":{"ephemeral_5m_input',
  ].join('\n') + '\n');
  writeFileSync(join(dir, SID[0], 'subagents', 'agent-1.jsonl'), `${reply('c', 200, 300)}\n`);
  const old = join(dir, `${SID[1]}.jsonl`);
  writeFileSync(old, `${reply('d', 99_999, 99_999)}\n`);
  const fortyDays = (Date.now() - 40 * 86_400_000) / 1_000;
  utimesSync(old, fortyDays, fortyDays);
}

test('the cache writes of the recent transcripts by lifetime, each reply once, nothing older than the window', async () => {
  cacheFixture();
  const reading = await readCacheLifetimes({ claudeDir: claude });
  assert.deepEqual(reading, { fiveMinute: 1_200, oneHour: 800, replies: 3, read: 2, skipped: 0, rootUnreadable: false, days: 30, files: 2_000 });
  assert.deepEqual(await readCacheLifetimes({ claudeDir: claude, files: 1, now: Date.now() + 1_000 }).then((r) => r.read), 1); // the most recent only
  const text = cacheReport(reading);
  assert.equal(text, [
    'cache-lifetime: tokens the engine wrote to the cache, over its transcripts changed in the last 30 days (at most the 2,000 most recent; 2 read, 3 replies with the split by lifetime)',
    'kept 5 minutes: 1,200',
    'kept 1 hour: 800',
    '',
  ].join('\n'));
  assertClean(text);
  assert.deepEqual(await cli(['cache', '--claude-dir', claude]), { code: 0, stdout: text, stderr: '' });
});

test('no store, or no reply with the split by lifetime, reads as unavailable, not as zero', async () => {
  const head = (read, replies) => `cache-lifetime: tokens the engine wrote to the cache, over its transcripts changed in the last 30 days (at most the 2,000 most recent; ${read} read, ${replies} replies with the split by lifetime)`;
  assert.equal(cacheReport(await readCacheLifetimes({ claudeDir: claude })), `${head(0, 0)}\nunavailable: the engine store’s projects directory could not be read\n`);
  const dir = join(claude, 'projects', slug(CWD1));
  mkdirSync(dir, { recursive: true });
  // a reply from before the split was recorded: its cache write has no lifetime
  writeFileSync(join(dir, `${SID[0]}.jsonl`), `${JSON.stringify({ type: 'assistant', message: { id: 'msg_x', usage: { cache_creation_input_tokens: 700, cache_creation: { ephemeral_note: 'none' } } } })}\n`);
  const none = await cli(['cache', '--claude-dir', claude]);
  assert.deepEqual(none, { code: 0, stdout: `${head(1, 0)}\nunavailable: no reply recorded the split by lifetime\n`, stderr: '' });
});

test('a transcript directory it cannot read makes the totals partial, counted, never named', { skip: process.getuid?.() === 0 ? 'root reads an unreadable directory' : false }, async () => {
  cacheFixture();
  const locked = join(claude, 'projects', slug(CWD1), SID[0], 'subagents');
  chmodSync(locked, 0o000);
  try {
    const result = await cli(['cache', '--claude-dir', claude]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^partial \(1 skipped\): the totals leave out the transcript files or directories that could not be read$/m);
    assert.match(result.stdout, /^kept 5 minutes: 1,000$/m);
    assertClean(result.stdout);
  } finally {
    chmodSync(locked, 0o755);
  }
});

// node --test scripts/resume-times.test.mjs. scripts/resume-times.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M16): over a fixture profile's engine-host journals and a fixture engine store, the resumed launches' launch-to-ready
// times by transcript size, and nothing else: no id, path, time or text of the fixtures reaches the output.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { launchOf, readResumes, report, sizeBucket } from './resume-times.mjs';

const MIB = 1_048_576;
const CWD1 = '/Users/somebody/Projects/secret-launch';
const CWD2 = '/Users/somebody/Projects/other one';
const SID = ['5eed0000-dead-4bee-8000-00000000f001', '5eed0000-dead-4bee-8000-00000000f002', '5eed0000-dead-4bee-8000-00000000f003', '5eed0000-dead-4bee-8000-00000000f004'];
const APP = ['app-secret-alpha', 'app-secret-beta', 'app-secret-gamma'];
const TEXT = 'the quick brown fox told the agent hello';
const T0 = Date.UTC(2026, 10, 20, 9, 0, 0);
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
  transcript(CWD1, SID[0], 300_000);
  transcript(CWD2, SID[1], 100 * MIB);
  transcript(CWD1, SID[2], 1_000);
}

test('a launch: a resume when its spawn names --resume, ready at its first initialize row, ended at an exit row first', () => {
  const rows = (frames) => frames.map(([ms, frame]) => ({ direction: 'meta', at: new Date(T0 + ms).toISOString(), frame }));
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [2_345, initialize], [3_000, initialize]])), { resume: true, sessionId: SID[0], cwd: CWD1, readyMs: 2_345, ended: false });
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--session-id', SID[0]])], [900, initialize]])), { resume: false, sessionId: null, cwd: CWD1, readyMs: 900, ended: false });
  assert.deepEqual(launchOf(rows([[0, spawn(CWD1, ['--resume', SID[0]])], [800, { event: 'exit' }], [900, initialize]])), { resume: true, sessionId: SID[0], cwd: CWD1, readyMs: null, ended: true });
  assert.equal(launchOf(rows([[0, { event: 'host_attach' }], [10, initialize]])), null);
});

test('a size bucket doubles from 1 MiB', () => {
  assert.deepEqual([0, 1, MIB, MIB + 1, 3 * MIB, 100 * MIB].map(sizeBucket), [1, 1, 1, 2, 4, 128]);
  assert.equal(sizeBucket(null), null);
});

test('the resumed launches of a profile, each with its time to ready and its transcript size bucket', async () => {
  fixture();
  const resumes = await readResumes({ profile, claudeDir: claude });
  assert.deepEqual(resumes.sort((a, b) => (a.readyMs ?? Infinity) - (b.readyMs ?? Infinity)), [
    { readyMs: 1_500, bucketMiB: null },
    { readyMs: 2_345, bucketMiB: 1 },
    { readyMs: 5_100, bucketMiB: 128 },
    { readyMs: null, bucketMiB: 1 },
  ]);
});

test('the report prints durations and size buckets and nothing of the fixtures', async () => {
  fixture();
  const text = report(await readResumes({ profile, claudeDir: claude }));
  assert.equal(text, [
    'resume-times: 4 resumed launches in this profile’s engine-host journals',
    'launch to ready, from the engine’s spawn row to its initialize row: 3 ready, 1 ended before it was ready',
    'ready: median 2,345 ms, p90 5,100 ms, max 5,100 ms',
    'by transcript size (its size now, which may have grown since that launch):',
    '  ≤1 MiB      1 ready, median 2,345 ms; 1 ended before ready',
    '  ≤128 MiB    1 ready, median 5,100 ms',
    '  not found   1 ready, median 1,500 ms',
    'each ready launch, slowest first:',
    '  5,100 ms  ≤128 MiB',
    '  2,345 ms  ≤1 MiB',
    '  1,500 ms  not found',
    '',
  ].join('\n'));
  for (const secret of [...SID, ...APP, CWD1, CWD2, TEXT, root, 'somebody', 'launch-', '2026']) assert.ok(!text.includes(secret), `the report carries ${secret}`);
});

test('a profile with no journals says so and nothing else', async () => {
  mkdirSync(profile, { recursive: true });
  assert.equal(report(await readResumes({ profile, claudeDir: claude })), 'resume-times: no resumed launch in this profile’s engine-host journals\n');
});

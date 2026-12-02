// node --test scripts/load-day.test.mjs. scripts/load-day.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M17): `start` against a scratch profile and a process table of fixtures, signalling nothing but the probe's roles
// and refusing a build without the probe; `outside` over the same table with M0's footprint reader; the heap reader over
// a snapshot written by hand and one of this process; and `summarize` over a fixture of probe files, whose summary
// holds none of the strings the fixtures carry in their payloads, ids or paths.
import assert from 'node:assert/strict';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { afterEach, beforeEach, test } from 'node:test';
import { getHeapSnapshot } from 'node:v8';
import { classify, findRoles, heapOwners, outside, parsePs, reduceDay, start, summarize } from './load-day.mjs';

const SESSION = '5eed0000-dead-4bee-8000-00000000f00d';
const SECRET_PATH = '/Users/somebody/Projects/secret-launch';
const TITLE = 'Fix the login bug for Acme';
const TEXT = 'the quick brown fox told the agent hello';
const ORIGIN = Date.UTC(2026, 0, 5, 9, 0, 0);
const MINUTE = 60_000;

let root;
let profile; // has a space in it, as a Mac's default profile does
let app;
let dir;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'load-day-'));
  profile = join(root, 'Application Support', 'MAWS');
  mkdirSync(profile, { recursive: true });
  app = join(root, 'Fake.app', 'Contents');
  mkdirSync(join(app, 'Resources'), { recursive: true });
  writeFileSync(join(app, 'Resources', 'app.asar'), `header ${'x'.repeat(5_000)} const SWITCH_FILE = "load-probe.json"; ${'y'.repeat(5_000)}`);
  dir = join(profile, 'load-day');
  symlinkSync('a-host-100', join(profile, 'SingletonLock'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const asar = () => join(app, 'Resources', 'app.asar');
const exe = () => join(app, 'MacOS', 'Fake');

function psText() {
  return [
    `  100     1 ${exe()}`,
    `  101   100 ${app}/Frameworks/Fake Helper (Renderer).app/Contents/MacOS/Fake Helper (Renderer) --type=renderer --user-data-dir=${profile}`,
    `  102   100 ${app}/Frameworks/Fake Helper.app/Contents/MacOS/Fake Helper --type=gpu-process --user-data-dir=${profile}`,
    `  200     1 ${exe()} --disable-sigusr1 ${asar()}/out/main/mawsd.js run --unit --dir ${profile}/mawsd`,
    `  201   200 maws-supervisor --disable-sigusr1 ${asar()}/out/main/index-abc.js --detached ${profile}/supervisor`,
    `  202   200 /usr/bin/git status --porcelain`,
    `  300     1 ${app}/Resources/session-host/maws-session-host ${profile}/supervisor/hosts/a.sock --hosts ${profile}/supervisor/hosts`,
    `  301   300 /opt/claude/claude -p --input-format stream-json`,
    `  302   301 node mcp-server.js`,
    `  310     1 ${app}/Resources/session-host/maws-session-host ${profile}/supervisor/hosts/b.sock --hosts ${profile}/supervisor/hosts`,
    `  311   310 /opt/claude/claude -p --input-format stream-json`,
    '  400     1 /Applications/Other.app/Contents/MacOS/Other',
    `  500     1 ${exe()} --disable-sigusr1 ${asar()}/out/main/mawsd.js run --unit --dir ${root}/Other Profile/mawsd`,
    `  501   500 maws-supervisor --disable-sigusr1 ${asar()}/out/main/index-abc.js --detached ${root}/Other Profile/supervisor`,
  ].join('\n');
}

// lsof's -Fpfin for each pid, every one holding `file` open (its inode now unless told otherwise)
function lsofText(pids, file = asar(), inode = String(statSync(file, { bigint: true }).ino)) {
  return pids.map((pid) => `p${pid}\nfcwd\ni2\nn/\nf16\ni${inode}\nn${file}`).join('\n');
}

// A fake probe: lines in `dir` for a signalled pid, a clock that moves only by sleep
function fakeDeps({ silent = [], lsof } = {}) {
  let now = ORIGIN;
  const kills = [];
  const out = [];
  const log = [];
  const roleOf = { 100: 'main', 200: 'mawsd', 201: 'engine-host' };
  return {
    kills,
    out,
    log,
    deps: {
      ps: psText,
      lsof: lsof ?? ((pids) => lsofText(pids)),
      exec: () => '',
      kill(pid, signal) {
        kills.push([pid, signal]);
        if (!silent.includes(pid) && existsSync(dir)) writeFileSync(join(dir, `${roleOf[pid]}-${pid}.jsonl`), `${JSON.stringify({ at: now + 1_000, role: roleOf[pid], pid })}\n`, { flag: 'a' });
      },
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      out: (text) => out.push(text),
      log: (line) => log.push(line),
    },
  };
}

test('the process table: the probe\'s roles of this profile only, main by its SingletonLock', () => {
  const roles = findRoles(parsePs(psText()), profile, 100);
  assert.deepEqual(roles, { main: [100], mawsd: [200], 'engine-host': [201], 'pty-host': [], 'render-host': [] });
  const { processes } = classify(parsePs(psText()), profile, 100);
  const byPid = Object.fromEntries(processes.map(({ pid, role, tree }) => [pid, tree === undefined ? role : `${role}#${tree}`]));
  assert.deepEqual(byPid, { 100: 'main', 101: 'app.renderer', 102: 'app.gpu-process', 200: 'mawsd', 201: 'engine-host', 202: 'mawsd.child', 300: 'session-host', 301: 'engine#1', 302: 'engine.children#1', 310: 'session-host', 311: 'engine#2' });
});

test('start writes the switch file, signals only the probe\'s running roles and confirms each one reports', async () => {
  const { deps, kills, out } = fakeDeps();
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 0, out.join(''));
  assert.deepEqual(kills, [[100, 'SIGUSR2'], [200, 'SIGUSR2'], [201, 'SIGUSR2']]); // never a helper, a session host, an engine or another profile's
  assert.deepEqual(JSON.parse(readFileSync(join(profile, 'load-probe.json'), 'utf8')), { dir, until: ORIGIN + 24 * 3_600_000 });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const text = out.join('');
  assert.match(text, /pty-host\s+not running/);
  assert.match(text, /render-host\s+not running/);
  assert.match(text, /engine-host\s+pid 201: reporting/);
  assert.match(text, /The day has started/);
});

test('start refuses a running process without the probe, and writes and signals nothing', async () => {
  writeFileSync(asar(), 'a build from before M0: no switch file name anywhere');
  const { deps, kills, out } = fakeDeps();
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 1);
  assert.deepEqual(kills, []);
  assert.equal(existsSync(join(profile, 'load-probe.json')), false);
  assert.equal(existsSync(dir), false);
  assert.match(out.join(''), /mawsd\s+pid 200: runs a build without the load probe/);
});

test('start refuses a process whose bundle was replaced since it started, and one with no bundle open', async () => {
  const replaced = fakeDeps({ lsof: (pids) => lsofText(pids, asar(), '1') });
  assert.equal(await start({ profile, hours: 24, dir: null }, replaced.deps), 1);
  assert.deepEqual(replaced.kills, []);
  assert.match(replaced.out.join(''), /replaced or removed since it started; run `mawsd restart`/);
  const unpacked = fakeDeps({ lsof: (pids) => lsofText(pids.filter((pid) => pid !== 100)) });
  assert.equal(await start({ profile, hours: 24, dir: null }, unpacked.deps), 1);
  assert.deepEqual(unpacked.kills, []);
  assert.match(unpacked.out.join(''), /main\s+pid 100: cannot tell whether it has the probe/);
});

test('start names a running role that stays silent, with what restarts it, and the day has not started', async () => {
  const { deps, out } = fakeDeps({ silent: [201] });
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 1);
  const text = out.join('');
  assert.match(text, /engine-host\s+pid 201: silent; run `mawsd restart --engine-host`/);
  assert.match(text, /mawsd\s+pid 200: reporting/);
  assert.match(text, /The day has not started/);
});

test('start refuses with mawsd not running, and over an earlier reading\'s files', async () => {
  const none = fakeDeps();
  none.deps.ps = () => '';
  assert.equal(await start({ profile, hours: 24, dir: null }, none.deps), 1);
  assert.match(none.out.join(''), /mawsd is not running/);
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'mawsd-77.jsonl'), '{}\n');
  const earlier = fakeDeps();
  assert.equal(await start({ profile, hours: 24, dir: null }, earlier.deps), 1);
  assert.deepEqual(earlier.kills, []);
  assert.match(earlier.out.join(''), /holds an earlier reading's files: run summarize first/);
});

test('outside reads the tree\'s footprint by role with M0\'s reader, the engine trees apart', async () => {
  const footprint = [
    [100, 'Fake', 200], [101, 'Fake Helper (Renderer)', 150], [102, 'Fake Helper', 50], [200, 'Fake', 60], [201, 'maws-supervisor', 80],
    [202, 'git', 2], [300, 'maws-session-host', 4], [301, 'claude', 300], [310, 'maws-session-host', 4], [311, 'claude', 250],
  ].map(([pid, name, mib]) => `${name} [${pid}]: 64-bit    Footprint: ${mib * 1_048_576} B (16384 bytes per page)\n  Auxiliary data:\n    phys_footprint: ${mib * 1_048_576} B\n`).join('\n');
  const asked = [];
  const { deps, out } = fakeDeps();
  deps.exec = (tool, args) => {
    asked.push([tool, args]);
    return tool.endsWith('/footprint') ? footprint : '2\n';
  };
  assert.equal(await outside({ profile }, deps), 0);
  assert.deepEqual(asked.map(([tool]) => tool), ['/usr/bin/footprint', '/usr/sbin/sysctl']);
  assert.deepEqual(asked[0][1].filter((arg) => /^\d+$/.test(arg)).map(Number).sort((a, b) => a - b), [100, 101, 102, 200, 201, 202, 300, 301, 302, 310, 311]);
  const snapshot = JSON.parse(out.join(''));
  assert.equal(snapshot.pressure, 2);
  assert.deepEqual(snapshot.notRunning, ['pty-host', 'render-host']);
  assert.deepEqual(snapshot.roles['engine.children'], { processes: 1, footprintKiB: 0, unread: 1 }); // 302 was not read: kept, not dropped
  assert.equal(snapshot.roles['app.renderer'].footprintKiB, 150 * 1_024);
  assert.deepEqual(snapshot.engines, { live: 2, trees: [{ tree: 1, engineKiB: 300 * 1_024, childrenKiB: 0 }, { tree: 2, engineKiB: 250 * 1_024, childrenKiB: 0 }] });
  assert.deepEqual(snapshot.totals, { mawsKiB: (200 + 150 + 50 + 60 + 80 + 2 + 4 + 4) * 1_024, enginesKiB: 550 * 1_024, unread: 1 });
});

// A snapshot written by hand: the root holds A and D; A holds B, C and a string; D holds C too, so C is the root's
// alone to retain; E is reached only by a weak edge.
const NODE_TYPES = ['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'];
const EDGE_TYPES = ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'];
function handSnapshot() {
  const strings = ['', 'Holder', 'Leaf', `${TITLE} ${SECRET_PATH}`, `${TEXT} ${SESSION}`, 'Weakling', 'held', 'run'];
  const t = (name) => NODE_TYPES.indexOf(name);
  const e = (name) => EDGE_TYPES.indexOf(name);
  // type, name, id, self_size, edge_count, trace_node_id, detachedness
  const nodes = [
    [t('synthetic'), 0, 1, 0, 3, 0, 0], // 0 root
    [t('object'), 1, 3, 10 * 1_024, 3, 0, 0], // 1 A, Holder
    [t('object'), 2, 5, 100 * 1_024, 0, 0, 0], // 2 B, Leaf
    [t('object'), 2, 7, 50 * 1_024, 0, 0, 0], // 3 C, Leaf
    [t('object'), 3, 9, 5 * 1_024, 1, 0, 0], // 4 D, named by a string no code has
    [t('string'), 4, 11, 7 * 1_024, 0, 0, 0], // 5 S, a string's text
    [t('object'), 5, 13, 1_000 * 1_024, 0, 0, 0], // 6 E, Weakling
    [t('closure'), 7, 15, 2 * 1_024, 0, 0, 0], // 7 F, a function `run`
  ];
  const to = (node) => node * 7;
  const edges = [
    [e('property'), 6, to(1)], [e('property'), 6, to(4)], [e('weak'), 6, to(6)], // root
    [e('property'), 6, to(2)], [e('property'), 6, to(3)], [e('internal'), 6, to(5)], // A
    [e('property'), 6, to(3)], // D
  ];
  nodes[0][4] = 4;
  edges.splice(3, 0, [e('property'), 6, to(7)]); // the root also holds F
  const meta = { node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'], node_types: [NODE_TYPES, 'string', 'number', 'number', 'number', 'number', 'number'], edge_fields: ['type', 'name_or_index', 'to_node'], edge_types: [EDGE_TYPES, 'string_or_number', 'node'] };
  return `{"snapshot":{"meta":${JSON.stringify(meta)},"node_count":${nodes.length},"edge_count":${edges.length},"trace_function_count":0},\n"nodes":[${nodes.map((n) => n.join(',')).join('\n,')}],\n"edges":[${edges.map((n) => n.join(',')).join('\n,')}],\n"trace_function_infos":[],\n"trace_tree":[],\n"samples":[],\n"locations":[],\n"strings":[${strings.map((s) => JSON.stringify(s)).join(',\n')}]}`;
}

test('the heap reader: retained size by class from the dominator tree, names kept only when they are code names', async () => {
  const path = join(root, 'hand.heapsnapshot');
  writeFileSync(path, handSnapshot());
  const whole = await heapOwners(path);
  assert.equal(whole.totalKiB, 10 + 100 + 50 + 5 + 7 + 2); // E is reached only weakly
  assert.equal(whole.objects, 7);
  assert.deepEqual(whole.owners, [
    { name: 'Leaf', count: 2, selfKiB: 150, retainedKiB: 150 }, // B under A and C under the root, neither under a Leaf
    { name: 'Holder', count: 1, selfKiB: 10, retainedKiB: 117 }, // A, B and the string; not C, which D holds too
    { name: '(string)', count: 1, selfKiB: 7, retainedKiB: 7 },
    { name: '(object)', count: 1, selfKiB: 5, retainedKiB: 5 }, // D, whose name is no code name
    { name: 'run()', count: 1, selfKiB: 2, retainedKiB: 2 },
  ]);
  assert.deepEqual(await heapOwners(path, { chunkBytes: 7 }), whole); // read across chunk boundaries anywhere
});

class LoadDayBallast {
  constructor(i) {
    this.payload = new Array(256).fill(i);
  }
}

test('the heap reader reads a snapshot of a real heap', async () => {
  const held = Array.from({ length: 3_000 }, (_, i) => new LoadDayBallast(i));
  const path = join(root, 'real.heapsnapshot');
  await pipeline(getHeapSnapshot(), createWriteStream(path));
  const { totalKiB, owners } = await heapOwners(path, { top: 200 });
  const ballast = owners.find((owner) => owner.name === 'LoadDayBallast');
  assert.ok(ballast !== undefined, 'the ballast is among the owners');
  assert.ok(ballast.count >= held.length);
  assert.ok(ballast.retainedKiB > ballast.selfKiB, 'each instance retains its payload');
  assert.ok(totalKiB > ballast.retainedKiB);
});

// ---------------------------------------------------------------------------------------------------------------------
// The day's fixture: two hours of lines every minute, main restarted once, the engine host's counters reset once

const line = (role, pid, minute, extra) => ({ at: ORIGIN + minute * MINUTE, role, pid, mem: { rss: 1, heapTotal: 2, heapUsed: (100 + minute) * 1_024, external: 0, arrayBuffers: 0 }, loop: { p50: 1, p99: minute === 30 ? 80 : 4, max: minute === 30 ? 120 : 9 }, cpu: { user: minute * 500_000, system: minute * 500_000 }, counters: {}, gauges: {}, hist: {}, ...extra });

function writeDay(into) {
  const write = (name, rows) => writeFileSync(join(into, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, { mode: 0o600 });
  const minutes = Array.from({ length: 121 }, (_, minute) => minute);
  const app = [{ type: 'Browser', pid: 100, workingSetKiB: 200_000, cpu: { percent: 1, seconds: 3 } }, { type: 'Tab', pid: 101, workingSetKiB: 300_000, cpu: { percent: 1, seconds: 3 } }, { type: `Tab ${SECRET_PATH}`, pid: 103, workingSetKiB: 1, cpu: { percent: 0, seconds: 0 } }];
  const extension = { type: 'Tab', pid: 105, workingSetKiB: 50_000, cpu: { percent: 0, seconds: 1 }, ext: true }; // an extension's page, marked by main
  write('main-100.jsonl', minutes.filter((m) => m < 60).map((m) => line('main', 100, m, { app: [...app, extension], title: TITLE, counters: { [`windows.out.session.eventBatch#${SESSION}`]: { n: m * 10, bytes: null } }, gauges: { 'views.loaded': 3, [`views.${SESSION}`]: 1 } })));
  // main again from minute 61, a second extension process with it; no browser tab loaded from minute 61 to 89
  write('main-104.jsonl', minutes.filter((m) => m >= 61).map((m) => line('main', 104, m, { app: [...app.slice(0, 2), extension, { ...extension, pid: 106 }], gauges: { 'views.loaded': m < 90 ? 0 : 1 } })));
  write('mawsd-200.jsonl', minutes.map((m) => line('mawsd', 200, m, {
    counters: { 'spawn.git': { n: m * 2, bytes: null }, 'spawn.git.status': { n: m, bytes: null }, 'spawn.git.rev-parse': { n: m, bytes: null }, 'spawn.git.ms': { n: m * 30, bytes: null }, [`spawn.git.${SECRET_PATH}`]: { n: m, bytes: null }, 'socket.out.session.eventBatch#3': { n: m * 4, bytes: m * 4_096 } },
    machine: { pressure: m >= 10 && m <= 14 ? 2 : 1, processes: [{ role: 'main', pid: 100, footprintKiB: 200_000 + m }, { role: 'mawsd', pid: 200, footprintKiB: 60_000 }, { role: 'engine-host', pid: 201, footprintKiB: 80_000 }, { role: 'app.Tab', pid: 101, footprintKiB: 150_000 }, { role: 'app.Tab', pid: 105, footprintKiB: 40_000 }, ...(m >= 61 ? [{ role: 'app.Tab', pid: 106, footprintKiB: 20_000 }] : []), { role: 'session-host', pid: 300, footprintKiB: null }, { role: SECRET_PATH, pid: 9, footprintKiB: 1 }, { role: `app.${TITLE}`, pid: 8, footprintKiB: 1 }] },
  })));
  // the engine host: its counters and histogram reset at minute 90 (the probe stopped and started again in the process)
  const engineMinute = (m) => (m < 90 ? m : m - 90);
  write('engine-host-201.jsonl', minutes.map((m) => {
    const c = engineMinute(m);
    const trees = [{ rssKiB: 300_000, childrenKiB: 100_000, hostPid: 9001, sessionId: SESSION }, { rssKiB: 250_000, childrenKiB: 150_000, hostPid: 9002, title: TITLE }];
    if (m >= 60) trees.push({ rssKiB: 200_000, childrenKiB: 200_000, hostPid: 9003, cwd: SECRET_PATH });
    return line('engine-host', 201, m, {
      engines: trees,
      resumes: m === 45 ? [{ ms: 4_200, sizeMiB: 8, path: SECRET_PATH }] : [],
      counters: { [`frames.in.stream_event#${SESSION}`]: { n: c * 3, bytes: c * 300 }, 'frames.in.stream_event#2': { n: c * 2, bytes: c * 200 }, 'frames.delta.text_delta': { n: c, bytes: null }, 'frames.delta.input_json_delta': { n: c * 3, bytes: null }, 'frames.ping': { n: c * 3, bytes: null }, 'frames.large': { n: c === 0 ? 0 : 1, bytes: c === 0 ? 0 : 300 * 1_024 }, 'spawn.ps': { n: c * 6, bytes: null }, 'spawn.ps.ms': { n: c * 60, bytes: null } },
      hist: { 'rows.active': [c * 6, c * 2, c, c, 0, 0, m === 120 ? 1 : 0, 0, 0] },
      gauges: { 'sessions.live': trees.length, follows: 2 },
    });
  }));
}

test('the day\'s reduction: the parts of Interfaces §C from the probe\'s files', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  const day = await reduceDay(dir);
  assert.equal(day.hours, 2);
  assert.deepEqual(day.processes, { main: 2, mawsd: 1, 'engine-host': 1, 'pty-host': 0, 'render-host': 0 });
  // footprint: the last reading of each hour, the forms footprint.ts writes kept and nothing else
  assert.deepEqual(day.footprint.byHour[0], { hour: 0, total: 200_059 + 60_000 + 80_000 + 190_000, unread: 1, roles: { main: 200_059, mawsd: 60_000, 'engine-host': 80_000, 'app.Tab': 190_000 } });
  // the extension processes (main's marked pids, joined to mawsd's footprint by pid), in total and with no tab loaded
  assert.deepEqual(day.extensions, { unit: 'KiB', note: day.extensions.note, processes: 2, readings: 121, meanKiB: Math.round((61 * 40_000 + 60 * 60_000) / 121), maxKiB: 60_000, noTabLoaded: { readings: 29, meanKiB: 60_000, maxKiB: 60_000 } });
  assert.equal(day.footprint.byHour.length, 3);
  // heap: each hour's last line of each process; main's two processes never overlap
  assert.deepEqual(day.heap.byRole.main, [159, 219, 220]);
  assert.deepEqual(day.heap.byRole.mawsd, [159, 219, 220]);
  // CPU: one second per minute of lines; the engine host's restart is not a negative
  assert.equal(day.cpu.byRole.mawsd.byHour[0], 59);
  assert.equal(day.loop.byRole.mawsd.max, 120);
  // engines, numbered by appearance, split into the engine and its children
  assert.equal(day.engines.trees, 3);
  assert.deepEqual(day.engines.byHour[1].trees.map(({ tree }) => tree), [1, 2, 3]);
  assert.equal(day.engines.childrenShareAtThreeOrMoreLive, round3(450_000 / 1_200_000));
  // stream rows per active second: the histogram's growth across the reset
  assert.deepEqual(day.streamRows.buckets, { 1: 89 * 6 + 30 * 6, 2: 89 * 2 + 30 * 2, '3-4': 89 + 30, '5-8': 89 + 30, '9-16': 0, '17-32': 0, '33-64': 1, '65-128': 0, '129+': 0 });
  assert.equal(day.streamRows.median, '1');
  assert.equal(day.streamRows.max, '33-64');
  assert.deepEqual(day.mix.bySubtype, { text_delta: { n: 119, share: 0.25 }, input_json_delta: { n: 357, share: 0.75 } });
  assert.deepEqual(day.mix.ping, { n: 357, share: 0.6 });
  assert.equal(day.largeFrames.total, 2);
  assert.equal(day.spawns.byForm.git.perMinute, 2);
  assert.equal(day.spawns.byForm.git.msEach, 15);
  assert.equal(day.spawns.byForm['git.status'].perMinute, 1);
  assert.equal(day.spawns.byForm.ps.msEach, 10);
  assert.deepEqual(day.resumes.list, [{ ms: 4_200, sizeMiB: 8 }]);
  assert.deepEqual(day.app.byHour[0].main, { Browser: { count: 1, workingSetKiB: 200_000 }, Tab: { count: 2, workingSetKiB: 350_000 }, other: { count: 1, workingSetKiB: 1 } });
  assert.deepEqual(day.pressure.runs, [[0, 9, 1], [10, 14, 2], [15, 120, 1]]);
  assert.equal(day.gauges.main[1]['views.loaded'], 1);
  assert.equal(day.counters.byRole.main['windows.out.session.eventBatch'].perMinute, round3(590 / 120));
  assert.equal(day.ranked[0].role, 'engines (resident)');
  assert.deepEqual(day.heapByOwner.mawsd, { unavailable: 'no heap snapshot' });
});

const round3 = (value) => Math.round(value * 1_000) / 1_000;

test('summarize takes a heap snapshot of each daemon, stops the probe, deletes the raw files and prints a summary with no string of the fixtures', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(profile, 'load-probe.json'), JSON.stringify({ dir, until: ORIGIN + 3_600_000 }));
  const { deps, kills, out } = fakeDeps();
  deps.kill = (pid, signal) => kills.push([pid, signal]);
  const served = [];
  deps.sleep = async () => {
    for (const [role, pid] of [['mawsd', 200], ['engine-host', 201]]) {
      const request = join(dir, `snapshot-request-${role}`);
      if (!existsSync(request)) continue;
      rmSync(request);
      served.push(role);
      writeFileSync(join(dir, `${role}-${pid}-1.heapsnapshot`), handSnapshot());
    }
  };
  assert.equal(await summarize({ profile, dir: null }, deps), 0);
  assert.deepEqual(served.sort(), ['engine-host', 'mawsd']);
  assert.deepEqual(kills, [[100, 'SIGUSR2'], [200, 'SIGUSR2'], [201, 'SIGUSR2']]); // to read the switch file's absence and stop
  assert.equal(existsSync(join(profile, 'load-probe.json')), false);
  assert.equal(existsSync(dir), false, 'the raw files are deleted');
  const text = out.join('');
  const summary = JSON.parse(text);
  assert.equal(summary.heapByOwner.mawsd.owners[0].name, 'Leaf');
  assert.deepEqual(summary.heapByOwner['pty-host'], { unavailable: 'not running' });
  for (const secret of [SESSION, '5eed0000', SECRET_PATH, TITLE, TEXT, 'Acme', 'secret-launch', 'somebody', 'Users', root, profile, dir, String(ORIGIN), 'hostPid', 'sessionId', 'cwd']) assert.equal(text.includes(secret), false, `the summary holds ${secret}`);
});

test('summarize keeps a directory that holds anything but the probe\'s files', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(dir, 'notes.txt'), 'mine');
  const { deps, kills, out } = fakeDeps();
  assert.equal(await summarize({ profile, dir }, deps), 0);
  assert.deepEqual(kills, []); // no switch file of this reading: nothing to stop
  assert.deepEqual(readdirSync(dir), ['notes.txt']);
  assert.equal(JSON.parse(out.join('')).heapByOwner.mawsd.unavailable, 'the probe had stopped before summarize');
});

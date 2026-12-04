// node --test scripts/load-day.test.mjs. scripts/load-day.mjs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M17) and scripts/heap-owners.mjs: `start` against a scratch profile and a process table of fixtures, signalling only
// the probe's roles of this exact profile, each revalidated right before its signal, and refusing a build without the
// probe; `outside` over the same table with M0's footprint reader; the heap reader over a snapshot written by hand and
// one of this process; the day's reduction, by timestamp across restarts; and `summarize` over a fixture of probe files,
// whose summary holds none of the strings the fixtures carry in their payloads, ids, names or paths.
import assert from 'node:assert/strict';
import { chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pipeline } from 'node:stream/promises';
import { afterEach, beforeEach, test } from 'node:test';
import { getHeapSnapshot } from 'node:v8';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { heapOwners } from './heap-owners.mjs';
import { CAUGHT_ABI, caughtMasks, classify, discover, lstartOf, metricName, outside, parseCaught, parsePs, privateDirProblem, readSwitch, reduceDay, start, summarize } from './load-day.mjs';

const SESSION = '5eed0000-dead-4bee-8000-00000000f00d';
const SECRET_PATH = '/Users/somebody/Projects/secret-launch';
const TITLE = 'Fix the login bug for Acme';
const TEXT = 'the quick brown fox told the agent hello';
const WORD = 'Kestrelwood'; // a private single word: a project's or a person's name
const WORD2 = 'Marrowfield';
const FILE = 'roadmap.md'; // a relative filename
const ORIGIN = Date.UTC(2026, 0, 5, 9, 0, 0);
const MINUTE = 60_000;
const STARTED = 'Mon Jan  5 08:00:00 2026';

let root;
let profile; // has a space in it, as a Mac's default profile does
let app;
let dir;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'load-day-'));
  profile = join(root, 'Application Support', 'MAWS');
  mkdirSync(profile, { recursive: true });
  mkdirSync(`${profile} Test`, { recursive: true });
  app = join(root, 'Fake.app', 'Contents');
  mkdirSync(join(app, 'Resources'), { recursive: true });
  writeFileSync(join(app, 'Resources', 'app.asar'), `header ${'x'.repeat(5_000)} const SWITCH_FILE = "load-probe.json"; class Holder {} class Leaf extends Holder {} ${'y'.repeat(5_000)}`);
  dir = join(profile, 'load-day');
  symlinkSync('a-host-100', join(profile, 'SingletonLock'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const asar = () => join(app, 'Resources', 'app.asar');
const exe = () => join(app, 'MacOS', 'Fake');

// The process table: this profile's MAWS, and a second profile whose path this one's is a space-delimited prefix of
function table() {
  const other = `${profile} Test`;
  return [
    [100, 1, `${exe()}`],
    [101, 100, `${app}/Frameworks/Fake Helper (Renderer).app/Contents/MacOS/Fake Helper (Renderer) --type=renderer --user-data-dir=${profile}`],
    [102, 100, `${app}/Frameworks/Fake Helper.app/Contents/MacOS/Fake Helper --type=gpu-process --user-data-dir=${profile}`],
    [200, 1, `${exe()} --disable-sigusr1 ${asar()}/out/main/mawsd.js run --unit --dir ${profile}/mawsd`],
    [201, 200, `maws-supervisor --disable-sigusr1 ${asar()}/out/main/index-abc.js --detached ${profile}/supervisor`],
    [202, 200, '/usr/bin/git status --porcelain'],
    [300, 1, `${app}/Resources/session-host/maws-session-host ${profile}/supervisor/hosts/a.sock --hosts ${profile}/supervisor/hosts`],
    [301, 300, '/opt/claude/claude -p --input-format stream-json'],
    [302, 301, 'node mcp-server.js'],
    [310, 1, `${app}/Resources/session-host/maws-session-host ${profile}/supervisor/hosts/b.sock --hosts ${profile}/supervisor/hosts`],
    [311, 310, '/opt/claude/claude -p --input-format stream-json'],
    [400, 1, '/Applications/Other.app/Contents/MacOS/Other'],
    [500, 1, `${exe()} --disable-sigusr1 ${asar()}/out/main/mawsd.js run --unit --dir ${other}/mawsd`],
    [501, 500, `maws-supervisor --disable-sigusr1 ${asar()}/out/main/index-abc.js --detached ${other}/supervisor`],
    [502, 500, `maws-pty-host --disable-sigusr1 ${asar()}/out/main/pty.js --detached ${other}/mawsd/pty-host`],
    [503, 500, `maws-render-host --render-host ${other}`],
  ].map(([pid, ppid, args]) => ({ pid, ppid, start: STARTED, args }));
}

const psText = (rows) => rows.map(({ pid, ppid, start, args }) => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${start} ${args}`).join('\n');

// lsof's -Fpfin for each pid, every one holding `file` open (its inode now unless told otherwise)
function lsofText(pids, file = asar(), inode = String(statSync(file, { bigint: true }).ino)) {
  return pids.map((pid) => `p${pid}\nfcwd\ni2\nn/\nf16\ni${inode}\nn${file}`).join('\n');
}

// A fake probe: lines in `dir` for a signalled pid, a clock that moves only by sleep, a table a test may change, and a
// kernel that shows every pid catching SIGUSR2 but those `uncaught` (no handler) and `unreadable` (no mask read)
function fakeDeps({ silent = [], lsof, gone = [], uncaught = [], unreadable = [] } = {}) {
  let now = ORIGIN;
  const state = { rows: table() };
  const kills = [];
  const out = [];
  const log = [];
  const roleOf = { 100: 'main', 200: 'mawsd', 201: 'engine-host', 220: 'mawsd' };
  const killedAt = [];
  return {
    state,
    kills,
    killedAt,
    out,
    log,
    deps: {
      ps: () => psText(state.rows),
      lsof: lsof ?? ((pids) => lsofText(pids)),
      caught: (pids) => new Map(pids.filter((pid) => !unreadable.includes(pid)).map((pid) => [pid, !uncaught.includes(pid)])),
      exec: () => '',
      kill(pid, signal) {
        if (gone.includes(pid)) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
        kills.push([pid, signal]);
        killedAt.push([pid, now]);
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

test('the process table: the probe\'s roles of this exact profile only, main by its SingletonLock', () => {
  const rows = parsePs(psText(table()));
  assert.equal(rows[0].start, STARTED);
  assert.deepEqual(discover(rows, profile, 100).map(({ role, pid }) => `${role} ${pid}`), ['main 100', 'mawsd 200', 'engine-host 201']); // never 500-503, whose profile only begins with this one's path
  assert.deepEqual(discover(rows, `${profile} Test`, null).map(({ role, pid }) => `${role} ${pid}`), ['mawsd 500', 'engine-host 501', 'pty-host 502', 'render-host 503']);
  const { processes } = classify(rows, profile, 100);
  const byPid = Object.fromEntries(processes.map(({ pid, role, tree }) => [pid, tree === undefined ? role : `${role}#${tree}`]));
  assert.deepEqual(byPid, { 100: 'main', 101: 'app.renderer', 102: 'app.gpu-process', 200: 'mawsd', 201: 'engine-host', 202: 'mawsd.child', 300: 'session-host', 301: 'engine#1', 302: 'engine.children#1', 310: 'session-host', 311: 'engine#2' });
});

test('start writes the switch file, signals only the probe\'s running roles and confirms each one reports', async () => {
  const { deps, kills, out } = fakeDeps();
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 0, out.join(''));
  assert.deepEqual(kills, [[100, 'SIGUSR2'], [200, 'SIGUSR2'], [201, 'SIGUSR2']]); // never a helper, a session host, an engine or another profile's
  assert.deepEqual(JSON.parse(readFileSync(join(profile, 'load-probe.json'), 'utf8')), { dir, until: ORIGIN + 24 * 3_600_000 });
  assert.equal(statSync(join(profile, 'load-probe.json')).mode & 0o777, 0o600);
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

test('start revalidates each role right before its signal: a pid that turned over, or one gone at the signal, has left', async () => {
  const { deps, kills, out, state } = fakeDeps({ gone: [201] });
  const ps = deps.ps;
  let calls = 0;
  deps.ps = () => {
    calls += 1;
    if (calls === 2) state.rows = state.rows.map((row) => (row.pid === 100 ? { ...row, start: 'Mon Jan  5 09:00:01 2026' } : row)); // main's pid is another process by the signal
    return ps();
  };
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 0, out.join(''));
  assert.deepEqual(kills, [[200, 'SIGUSR2']]);
  const text = out.join('');
  assert.match(text, /main\s+pid 100: left before it was signalled \(it exited, or its pid is another process now\)/);
  assert.match(text, /engine-host\s+pid 201: left before it was signalled \(it exited before the signal\)/);
});

test('start signals only a role the kernel shows catching SIGUSR2: an older one without the handler, or unread, is named with its restart', async () => {
  const { deps, kills, out, state } = fakeDeps({ uncaught: [210, 230], unreadable: [201] });
  state.rows = [
    ...state.rows,
    { pid: 210, ppid: 200, start: lstartOf(ORIGIN), args: `maws-pty-host --disable-sigusr1 ${asar()}/out/main/pty.js --detached ${profile}/mawsd/pty-host` }, // still loading as the switch file was written
    { pid: 230, ppid: 200, start: STARTED, args: `maws-render-host --render-host ${profile}` }, // an hour up, a verified bundle, and no handler
  ];
  const sleep = deps.sleep;
  deps.sleep = async (ms) => {
    await sleep(ms);
    if (existsSync(dir)) writeFileSync(join(dir, 'pty-host-210.jsonl'), `${JSON.stringify({ at: deps.now(), role: 'pty-host', pid: 210 })}\n`); // it read the switch at its start
  };
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 1);
  assert.deepEqual(kills, [[100, 'SIGUSR2'], [200, 'SIGUSR2']]); // never 201, 210 nor 230, whatever their age
  const text = out.join('');
  assert.match(text, /pty-host\s+pid 210: reporting/);
  assert.match(text, /render-host\s+pid 230: not signalled: it catches no SIGUSR2 yet \(its handler is not installed\), so the signal could end it; it ends when its render work ends/);
  assert.match(text, /engine-host\s+pid 201: not signalled: its caught-signal mask could not be read .*; run `mawsd restart --engine-host`.*, then run start again/);
  assert.match(text, /The day has not started: a running process does not report/);
});

test('the caught-signal mask: SIGUSR2 is bit 30 of the kernel\'s p_sigcatch, read only on a verified system and record size', () => {
  const rows = '967 648 60004602\n968 648 20004602\n969 656 60004602\n999999 -\n';
  assert.deepEqual(parseCaught(`abi 27 arm64\n${rows}`), new Map([[967, true], [968, false]])); // never 969, a record of another size, nor 999999, unread
  for (const abi of ['abi 26 arm64', 'abi 28 arm64', 'abi 27 x86_64', 'abi - -', '']) assert.deepEqual(parseCaught(`${abi}\n${rows}`), new Map(), abi);
});

// Two throwaway node processes, one with a SIGUSR2 listener and one without, read as the reader reads them: on a system
// of the allowlist (the developer tools' python3 says which), the listener's caught and the other's not; anywhere else,
// nothing read
const readerSystem = (() => {
  try {
    const developer = execFileSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const python = join(developer, 'usr', 'bin', 'python3');
    if (!existsSync(python)) return null;
    const [macos, arch] = execFileSync(python, ['-I', '-c', "import platform; print(platform.mac_ver()[0].split('.')[0] or '-', platform.machine() or '-')"], { encoding: 'utf8' }).trim().split(' ');
    return { macos, arch };
  } catch {
    return null; // not macOS, or no developer tools
  }
})();

test('the caught-signal mask as this system\'s kernel records it, read only on a verified system', async () => {
  const verified = readerSystem !== null && CAUGHT_ABI.some(({ macos, arch }) => macos === readerSystem.macos && arch === readerSystem.arch);
  const child = (code) => spawn(process.execPath, ['-e', `${code}; process.stdout.write('ready\\n'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const listening = child("process.on('SIGUSR2', () => {})");
  const plain = child('');
  try {
    await Promise.all([once(listening.stdout, 'data'), once(plain.stdout, 'data')]);
    assert.deepEqual(caughtMasks([listening.pid, plain.pid, 0x7ffffff0]), verified ? new Map([[listening.pid, true], [plain.pid, false]]) : new Map());
  } finally {
    listening.kill();
    plain.kill();
  }
});

test('start run again on the same reading keeps its switch file, so roles restarted under it report, with every mask unread', async () => {
  const { deps, kills, out, state } = fakeDeps({ unreadable: [100, 200, 201, 110, 220, 221] });
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 1);
  assert.deepEqual(kills, []);
  assert.match(out.join(''), /mawsd\s+pid 200: not signalled: its caught-signal mask could not be read/);
  const written = readFileSync(join(profile, 'load-probe.json'), 'utf8');
  // an hour on, the owner has restarted each role as its line said: each new process read the switch file at its start,
  // and probes while the file says what it read (M0)
  await deps.sleep(3_600_000);
  rmSync(join(profile, 'SingletonLock'));
  symlinkSync('a-host-110', join(profile, 'SingletonLock'));
  const restarted = [
    { pid: 110, ppid: 1, role: 'main', args: exe() },
    { pid: 220, ppid: 1, role: 'mawsd', args: `${exe()} --disable-sigusr1 ${asar()}/out/main/mawsd.js run --unit --dir ${profile}/mawsd` },
    { pid: 221, ppid: 220, role: 'engine-host', args: `maws-supervisor --disable-sigusr1 ${asar()}/out/main/index-abc.js --detached ${profile}/supervisor` },
  ];
  state.rows = [...state.rows.filter((row) => ![100, 200, 201].includes(row.pid)), ...restarted.map(({ pid, ppid, args }) => ({ pid, ppid, start: lstartOf(deps.now()), args }))];
  const sleep = deps.sleep;
  deps.sleep = async (ms) => {
    await sleep(ms);
    if (readFileSync(join(profile, 'load-probe.json'), 'utf8') !== written) return; // changed: each probe has stopped
    for (const { pid, role } of restarted) writeFileSync(join(dir, `${role}-${pid}.jsonl`), `${JSON.stringify({ at: deps.now(), role, pid })}\n`, { flag: 'a' });
  };
  out.length = 0;
  assert.equal(await start({ profile, hours: 24, dir: null }, deps), 0, out.join(''));
  assert.deepEqual(kills, []);
  assert.equal(readFileSync(join(profile, 'load-probe.json'), 'utf8'), written, 'the switch file is untouched');
  const text = out.join('');
  assert.match(text, /the reading begun earlier, its switch file kept as it was/);
  for (const { pid, role } of restarted) assert.match(text, new RegExp(`${role}\\s+pid ${pid}: reporting`));
  assert.match(text, /The day has started/);
});

test('start refuses with mawsd not running, and over an earlier reading\'s files', async () => {
  const none = fakeDeps();
  none.state.rows = [];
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

// A snapshot written by hand: the root holds A, D, F and G; A holds B, C and a string; D holds C too, so C is the root's
// alone to retain; E is reached only by a weak edge. D and G are named by strings no code declares.
const NODE_TYPES = ['hidden', 'array', 'string', 'object', 'code', 'closure', 'regexp', 'number', 'native', 'synthetic', 'concatenated string', 'sliced string', 'symbol', 'bigint', 'object shape'];
const EDGE_TYPES = ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'];
function handSnapshot() {
  const strings = ['', 'Holder', 'Leaf', `${TITLE} ${SECRET_PATH}`, `${TEXT} ${SESSION}`, 'Weakling', 'held', 'run', WORD];
  const t = (name) => NODE_TYPES.indexOf(name);
  const e = (name) => EDGE_TYPES.indexOf(name);
  // type, name, id, self_size, edge_count, trace_node_id, detachedness
  const nodes = [
    [t('synthetic'), 0, 1, 0, 5, 0, 0], // 0 root
    [t('object'), 1, 3, 10 * 1_024, 3, 0, 0], // 1 A, Holder
    [t('object'), 2, 5, 100 * 1_024, 0, 0, 0], // 2 B, Leaf
    [t('object'), 2, 7, 50 * 1_024, 0, 0, 0], // 3 C, Leaf
    [t('object'), 3, 9, 5 * 1_024, 1, 0, 0], // 4 D, named by a title and a path
    [t('string'), 4, 11, 7 * 1_024, 0, 0, 0], // 5 S, a string's text
    [t('object'), 5, 13, 1_000 * 1_024, 0, 0, 0], // 6 E, Weakling
    [t('closure'), 7, 15, 2 * 1_024, 0, 0, 0], // 7 F, a function `run`
    [t('object'), 8, 17, 3 * 1_024, 0, 0, 0], // 8 G, named by a private single word
  ];
  const to = (node) => node * 7;
  const edges = [
    [e('property'), 6, to(1)], [e('property'), 6, to(4)], [e('weak'), 6, to(6)], [e('property'), 6, to(7)], [e('property'), 6, to(8)], // root
    [e('property'), 6, to(2)], [e('property'), 6, to(3)], [e('internal'), 6, to(5)], // A
    [e('property'), 6, to(3)], // D
  ];
  const meta = { node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id', 'detachedness'], node_types: [NODE_TYPES, 'string', 'number', 'number', 'number', 'number', 'number'], edge_fields: ['type', 'name_or_index', 'to_node'], edge_types: [EDGE_TYPES, 'string_or_number', 'node'] };
  return `{"snapshot":{"meta":${JSON.stringify(meta)},"node_count":${nodes.length},"edge_count":${edges.length},"trace_function_count":0},\n"nodes":[${nodes.map((n) => n.join(',')).join('\n,')}],\n"edges":[${edges.map((n) => n.join(',')).join('\n,')}],\n"trace_function_infos":[],\n"trace_tree":[],\n"samples":[],\n"locations":[],\n"strings":[${strings.map((s) => JSON.stringify(s)).join(',\n')}]}`;
}

test('the heap reader: retained size by class from the dominator tree, labels from the vetted list only', async () => {
  const path = join(root, 'hand.heapsnapshot');
  writeFileSync(path, handSnapshot());
  const names = new Set(['Holder', 'Leaf']);
  const whole = await heapOwners(path, { names });
  assert.equal(whole.totalKiB, 10 + 100 + 50 + 5 + 7 + 2 + 3); // E is reached only weakly
  assert.equal(whole.objects, 8);
  assert.deepEqual(whole.owners, [
    { name: 'Leaf', count: 2, selfKiB: 150, retainedKiB: 150 }, // B under A and C under the root, neither under a Leaf
    { name: 'Holder', count: 1, selfKiB: 10, retainedKiB: 117 }, // A, B and the string; not C, which D holds too
    { name: 'other', count: 2, selfKiB: 8, retainedKiB: 8 }, // D and G, whose names no code declares
    { name: '(string)', count: 1, selfKiB: 7, retainedKiB: 7 },
    { name: '(closure)', count: 1, selfKiB: 2, retainedKiB: 2 }, // every function is one label
  ]);
  assert.deepEqual(await heapOwners(path, { names, chunkBytes: 7 }), whole); // read across chunk boundaries anywhere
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
  const { totalKiB, owners } = await heapOwners(path, { top: 200, names: new Set(['LoadDayBallast']) });
  const ballast = owners.find((owner) => owner.name === 'LoadDayBallast');
  assert.ok(ballast !== undefined, 'the ballast is among the owners');
  assert.ok(ballast.count >= held.length);
  assert.ok(ballast.retainedKiB > ballast.selfKiB, 'each instance retains its payload');
  assert.ok(totalKiB > ballast.retainedKiB);
});

test('a counter\'s name keeps only the probe\'s names and their known values', () => {
  assert.equal(metricName(`frames.in.stream_event#${SESSION}`), 'frames.in.stream_event');
  assert.equal(metricName(`frames.in.${WORD}`), 'frames.in.other');
  assert.equal(metricName('frames.delta.text_delta'), 'frames.delta.text_delta');
  assert.equal(metricName(`frames.delta.${WORD2}`), 'frames.delta.other');
  assert.equal(metricName('socket.out.session.eventBatch#3'), 'socket.out.session.eventBatch');
  assert.equal(metricName(`socket.out.${WORD}`), 'socket.out.other');
  assert.equal(metricName('spawn.git.rev-parse'), 'spawn.git.rev-parse');
  assert.equal(metricName(`spawn.git.${FILE}`), 'spawn.git.other');
  assert.equal(metricName('spawn.ps.all'), 'spawn.ps.all');
  assert.equal(metricName('spawn.ps.trees'), 'spawn.ps.trees');
  assert.equal(metricName(`spawn.ps.${FILE}`), 'spawn.ps.other');
  assert.equal(metricName(`spawn.${WORD}.ms`), 'spawn.other.ms');
  assert.equal(metricName(`time.${WORD}`), 'time.other');
  assert.equal(metricName('highlight.lines'), 'highlight.lines'); // perf-under-load M5a: the lines the code highlighter tokenized
  assert.equal(metricName(FILE), 'other');
});

// ---------------------------------------------------------------------------------------------------------------------
// The day's fixture: two hours of lines every minute, main restarted once, the engine host's counters reset once, and a
// private word, a relative filename, an id, a title or a path wherever a line carries a name or a string

const line = (role, pid, minute, extra) => ({ at: ORIGIN + minute * MINUTE, role, pid, mem: { rss: 1, heapTotal: 2, heapUsed: (100 + minute) * 1_024, external: 0, arrayBuffers: 0 }, loop: { p50: 1, p99: minute === 30 ? 80 : 4, max: minute === 30 ? 120 : 9 }, cpu: { user: minute * 500_000, system: minute * 500_000 }, counters: {}, gauges: {}, hist: {}, ...extra });

function writeDay(into) {
  const write = (name, rows) => writeFileSync(join(into, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, { mode: 0o600 });
  const minutes = Array.from({ length: 121 }, (_, minute) => minute);
  const app = [{ type: 'Browser', pid: 100, workingSetKiB: 200_000, cpu: { percent: 1, seconds: 3 } }, { type: 'Tab', pid: 101, workingSetKiB: 300_000, cpu: { percent: 1, seconds: 3 } }, { type: `Tab ${SECRET_PATH}`, pid: 103, workingSetKiB: 1, cpu: { percent: 0, seconds: 0 } }, { type: WORD2, pid: 107, workingSetKiB: 1, cpu: { percent: 0, seconds: 0 } }];
  const extension = { type: 'Tab', pid: 105, workingSetKiB: 50_000, cpu: { percent: 0, seconds: 1 }, ext: true }; // an extension's page, marked by main
  write('main-100.jsonl', minutes.filter((m) => m < 60).map((m) => line('main', 100, m, { app: [...app, extension], title: TITLE, counters: { [`windows.out.session.eventBatch#${SESSION}`]: { n: m * 10, bytes: null }, [FILE]: { n: m, bytes: null } }, gauges: { 'views.loaded': 3, [`views.${SESSION}`]: 1, [WORD]: 2, [`git.holds.${WORD2}`]: 1 } })));
  // main again from minute 61, a second extension process with it; no browser tab loaded from minute 61 to 89
  write('main-104.jsonl', minutes.filter((m) => m >= 61).map((m) => line('main', 104, m, { app: [...app.slice(0, 2), extension, { ...extension, pid: 106 }], gauges: { 'views.loaded': m < 90 ? 0 : 1 } })));
  write('mawsd-200.jsonl', minutes.map((m) => line('mawsd', 200, m, {
    counters: { 'spawn.git': { n: m * 2, bytes: null }, 'spawn.git.status': { n: m, bytes: null }, 'spawn.git.rev-parse': { n: m, bytes: null }, 'spawn.git.ms': { n: m * 30, bytes: null }, [`spawn.git.${SECRET_PATH}`]: { n: m, bytes: null }, [`spawn.git.${FILE}`]: { n: 0, bytes: null }, 'socket.out.session.eventBatch#3': { n: m * 4, bytes: m * 4_096 }, [`socket.out.${WORD}`]: { n: m, bytes: m } },
    machine: { pressure: m >= 10 && m <= 14 ? 2 : 1, processes: [{ role: 'main', pid: 100, footprintKiB: 200_000 + m }, { role: 'mawsd', pid: 200, footprintKiB: 60_000 }, { role: 'engine-host', pid: 201, footprintKiB: 80_000 }, { role: 'app.Tab', pid: 101, footprintKiB: 150_000 }, { role: 'app.Tab', pid: 105, footprintKiB: 40_000 }, ...(m >= 61 ? [{ role: 'app.Tab', pid: 106, footprintKiB: m >= 100 && m <= 104 ? null : 20_000 }] : []), { role: 'session-host', pid: 300, footprintKiB: null }, { role: SECRET_PATH, pid: 9, footprintKiB: 1 }, { role: `app.${TITLE}`, pid: 8, footprintKiB: 1 }, { role: `render-host.${FILE}`, pid: 7, footprintKiB: 1 }] },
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
      counters: { [`frames.in.stream_event#${SESSION}`]: { n: c * 3, bytes: c * 300 }, 'frames.in.stream_event#2': { n: c * 2, bytes: c * 200 }, [`frames.in.${WORD}#2`]: { n: c, bytes: c }, 'frames.delta.text_delta': { n: c, bytes: null }, 'frames.delta.input_json_delta': { n: c * 3, bytes: null }, [`frames.delta.${WORD2}`]: { n: 0, bytes: null }, 'frames.ping': { n: c * 3, bytes: null }, 'frames.large': { n: c === 0 ? 0 : 1, bytes: c === 0 ? 0 : 300 * 1_024 }, 'spawn.ps': { n: c * 6, bytes: null }, 'spawn.ps.ms': { n: c * 60, bytes: null }, [`time.${WORD}`]: { n: 1, bytes: null } },
      hist: { 'rows.active': [c * 6, c * 2, c, c, 0, 0, m === 120 ? 1 : 0, 0, 0], [WORD]: [1, 0, 0, 0, 0, 0, 0, 0, 0] },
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
  // which roles reported over which hours: main is absent in no whole hour here, the pty host and render host never ran
  assert.deepEqual(day.reported.byRole, { main: [[0, 2]], mawsd: [[0, 2]], 'engine-host': [[0, 2]], 'pty-host': [], 'render-host': [] });
  // footprint: the latest reading of each hour, footprint.ts's forms kept and unknown process types as `other`
  assert.deepEqual(day.footprint.byHour[0], { hour: 0, total: 200_059 + 60_000 + 80_000 + 190_000 + 2, unread: 1, roles: { main: 200_059, mawsd: 60_000, 'engine-host': 80_000, 'app.Tab': 190_000, 'app.other': 1, 'render-host.other': 1 } });
  assert.equal(day.footprint.byHour.length, 3);
  // heap: each hour's latest line of the role, whichever of its processes wrote it
  assert.deepEqual(day.heap.byRole.main, [159, 219, 220]);
  assert.deepEqual(day.heap.byRole.mawsd, [159, 219, 220]);
  // CPU: one second per minute of lines after the first; the engine host's counter reset is not a negative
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
  assert.deepEqual(day.mix.bySubtype, { text_delta: { n: 119, share: 0.25 }, input_json_delta: { n: 357, share: 0.75 }, other: { n: 0, share: 0 } });
  assert.deepEqual(day.mix.ping, { n: 357, share: 0.6 });
  assert.equal(day.counters.byRole['engine-host']['frames.in.other'].perMinute, round3(119 / 120));
  assert.equal(day.largeFrames.total, 2);
  assert.equal(day.spawns.byForm.git.perMinute, 2);
  assert.equal(day.spawns.byForm.git.msEach, 15);
  assert.equal(day.spawns.byForm['git.status'].perMinute, 1);
  assert.equal(day.spawns.byForm['git.other'].perMinute, 1);
  assert.equal(day.spawns.byForm.ps.msEach, 10);
  assert.deepEqual(day.resumes.list, [{ ms: 4_200, sizeMiB: 8 }]);
  assert.deepEqual(day.app.byHour[0].main, { Browser: { count: 1, workingSetKiB: 200_000 }, Tab: { count: 2, workingSetKiB: 350_000 }, other: { count: 2, workingSetKiB: 2 } });
  // the extension processes, joined to mawsd's footprint by pid: 106 unread at minutes 100 to 104 (partial, never 0)
  assert.equal(day.extensions.processes, 2);
  assert.match(day.extensions.note, /a floor: an extension whose background is a Manifest V3 service worker alone/);
  assert.equal(day.extensions.readings, 121);
  assert.deepEqual([day.extensions.samplesRead, day.extensions.samplesUnread], [121 + 55, 5]);
  assert.deepEqual(day.extensions.measured, { readings: 116, meanKiB: Math.round((61 * 40_000 + 55 * 60_000) / 116), maxKiB: 60_000 }); // every marked process read
  assert.deepEqual({ ...day.extensions.partial, note: undefined }, { readings: 5, meanKiB: 40_000, maxKiB: 40_000, note: undefined }); // 106 unread: apart, a lower bound
  assert.deepEqual(day.extensions.noTabLoaded, { readings: 29, samplesRead: 58, samplesUnread: 0, measured: { readings: 29, meanKiB: 60_000, maxKiB: 60_000 } });
  assert.deepEqual(day.pressure.runs, [[0, 9, 1], [10, 14, 2], [15, 120, 1]]);
  assert.deepEqual(day.gauges.main[0], { 'views.loaded': 3, other: 3, 'git.holds.other': 1 });
  assert.equal(day.gauges.main[1]['views.loaded'], 1);
  assert.equal(day.counters.byRole.main['windows.out.session.eventBatch'].perMinute, round3(590 / 120));
  assert.equal(day.ranked[0].role, 'engines (resident)');
  assert.deepEqual(day.heapByOwner.mawsd, { unavailable: 'no heap snapshot' });
});

const round3 = (value) => Math.round(value * 1_000) / 1_000;

test('unavailable is not zero: an extension never read, and machine readings with no pressure level', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const minutes = Array.from({ length: 10 }, (_, m) => m);
  write('main-100.jsonl', minutes.map((m) => ({ at: ORIGIN + m * MINUTE, app: [{ type: 'Tab', pid: 105, workingSetKiB: 1, ext: true }], gauges: { 'views.loaded': 0 } })));
  write('mawsd-200.jsonl', minutes.map((m) => ({ at: ORIGIN + m * MINUTE, machine: { processes: [{ role: 'main', pid: 100, footprintKiB: 1_000 }, { role: 'app.Tab', pid: 105, footprintKiB: null }] } })));
  const day = await reduceDay(dir);
  assert.deepEqual({ ...day.extensions, note: undefined, unit: undefined }, { note: undefined, unit: undefined, processes: 1, readings: 10, samplesRead: 0, samplesUnread: 10, unavailable: 'no marked process was read', noTabLoaded: { readings: 10, samplesRead: 0, samplesUnread: 10, unavailable: 'no marked process was read' } });
  assert.deepEqual(day.pressure, { unavailable: 'the machine readings carry no pressure level' });
});

test('the hourly values follow time, not file order: a daemon restarted within the hour', async () => {
  mkdirSync(dir, { mode: 0o700 });
  // the old engine host (pid 900) ran minutes 0 to 20, its successor (pid 100) minutes 25 to 50; the successor's file
  // is read first, as its name sorts first
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  write('engine-host-900.jsonl', span(0, 20).map((m) => ({ at: ORIGIN + m * MINUTE, mem: { heapUsed: 900 * 1_024 }, cpu: { user: 50e6 + m * 1e6, system: 0 }, engines: [{ rssKiB: 1, childrenKiB: 1, hostPid: 7001 }] })));
  write('engine-host-100.jsonl', span(25, 50).map((m) => ({ at: ORIGIN + m * MINUTE, mem: { heapUsed: 100 * 1_024 }, cpu: { user: 3e6 + (m - 25) * 1e6, system: 0 }, engines: [{ rssKiB: 2, childrenKiB: 2, hostPid: 7002 }] })));
  assert.deepEqual(readdirSync(dir), ['engine-host-100.jsonl', 'engine-host-900.jsonl']);
  const day = await reduceDay(dir);
  assert.deepEqual(day.heap.byRole['engine-host'], [100]); // the successor's, never the departed pid's, nor both added
  assert.equal(day.cpu.byRole['engine-host'].byHour[0], 20 + 25); // each process from its own first line
  assert.deepEqual(day.engines.byHour[0].trees, [{ tree: 2, engineKiB: 2, childrenKiB: 2 }]); // numbered by first appearance in time
  assert.equal(day.processes['engine-host'], 2);
});

// board 951 panel: what the summary counts once, splits at a restart, and leaves unavailable rather than zero
test('each delivery is counted once: a series with its per-session twin counts the series alone; a counter kept per session only is summed across sessions', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const minutes = Array.from({ length: 11 }, (_, m) => m);
  write('mawsd-200.jsonl', minutes.map((m) => line('mawsd', 200, m, { counters: { 'socket.out.session.eventBatch': { n: m * 4, bytes: m * 400 }, 'socket.out.session.eventBatch#1': { n: m * 3, bytes: m * 300 }, 'socket.out.session.eventBatch#2': { n: m, bytes: m * 100 } } })));
  write('main-100.jsonl', minutes.map((m) => line('main', 100, m, { counters: { 'windows.out.session.eventBatch': { n: m * 2, bytes: null }, 'windows.out.session.eventBatch#1': { n: m * 2, bytes: null }, 'windows.out.events': { n: m * 10, bytes: null }, 'windows.out.events#1': { n: m * 10, bytes: null } } })));
  write('engine-host-201.jsonl', minutes.map((m) => line('engine-host', 201, m, { counters: { 'frames.in.stream_event#1': { n: m * 3, bytes: m * 30 }, 'frames.in.stream_event#2': { n: m, bytes: m * 10 } } })));
  const day = await reduceDay(dir);
  assert.deepEqual(day.counters.byRole.mawsd['socket.out.session.eventBatch'], { perMinute: 4, kibPerMinute: round3(kib(4_000) / 10) });
  assert.equal(day.counters.byRole.main['windows.out.session.eventBatch'].perMinute, 2);
  assert.equal(day.counters.byRole.main['windows.out.events'].perMinute, 10);
  assert.equal(day.counters.byRole['engine-host']['frames.in.stream_event'].perMinute, 4);
});
const kib = (bytes) => Math.round(bytes / 1_024);

test('a probe armed again in the same process is split on its run, not only on a decrease: its counts, bytes and buckets start again from zero', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  // run 1 ends at 3; run 2's first line already reads 5, more than 3
  const rows = [[0, 1, 1], [1, 1, 2], [2, 1, 3], [3, 2, 5], [4, 2, 6]].map(([m, run, n]) => line('engine-host', 201, m, { run, counters: { 'frames.ping': { n, bytes: n * 10 }, 'frames.large': { n, bytes: n * 1_024 } }, hist: { 'rows.active': [n, 0, 0, 0, 0, 0, 0, 0, 0] } }));
  write('engine-host-201.jsonl', rows);
  const day = await reduceDay(dir);
  assert.equal(day.mix.ping.n, 3 + 6);
  assert.equal(day.largeFrames.total, 9);
  assert.equal(day.streamRows.buckets['1'], 9);
});

test('a same-role replacement that reused the pid starts again in one file: its counters split on the run, and no CPU delta crosses the two processes', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  // process A (started at 100) ends with 4 pings and 10 s of CPU; process B (started at 900), the same pid, starts at 2 pings and 50 s
  write('engine-host-201.jsonl', [[0, 100, 1, 2], [1, 100, 4, 10], [2, 900, 2, 50], [3, 900, 3, 53]].map(([m, proc, n, cpuS]) => line('engine-host', 201, m, { proc, run: `${proc}:1`, cpu: { user: cpuS * 1e6, system: 0 }, counters: { 'frames.ping': { n, bytes: null } } })));
  const day = await reduceDay(dir);
  assert.equal(day.mix.ping.n, 4 + 3);
  assert.equal(day.cpu.byRole['engine-host'].byHour[0], 8 + 3); // A's own 8 s and B's own 3 s, never B's 50 less A's 10
});

test('a day whose every footprint attempt read nothing keeps its hours and their failure counts', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  write('mawsd-200.jsonl', Array.from({ length: 3 }, (_, m) => line('mawsd', 200, m, { machine: { pressure: 1, processes: { unavailable: 'footprint read none of the processes' } } })));
  const day = await reduceDay(dir);
  assert.equal(day.footprint.unavailable, 'the probe read no footprint');
  assert.deepEqual(day.footprint.byHour, [{ hour: 0, unavailable: 'footprint read no process at the hour\u2019s latest reading', failedReadings: 3 }]);
});

test('CPU with no measured interval is unavailable, not zero; footprint attempts that read nothing stay in the hour; an unread engine is left out of the mean, with its coverage', async () => {
  mkdirSync(dir, { mode: 0o700 });
  const write = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  // the pty host: a process and its successor, one line each; mawsd: minutes 0 to 10, its hour's last reading failed
  write('pty-host-300.jsonl', [line('pty-host', 300, 1)]);
  write('pty-host-301.jsonl', [line('pty-host', 301, 5)]);
  const read = (kib) => ({ pressure: 1, processes: [{ role: 'mawsd', pid: 200, footprintKiB: kib }] });
  write('mawsd-200.jsonl', Array.from({ length: 11 }, (_, m) => line('mawsd', 200, m, { machine: m === 10 ? { pressure: 1, processes: { unavailable: 'footprint read none of the processes' } } : read(60_000 + m) })));
  // the engine host: two trees, the second unread at the first hour's latest line
  write('engine-host-201.jsonl', [0, 1, 60, 62].map((m) => line('engine-host', 201, m, { engines: [{ rssKiB: 100, childrenKiB: 50, hostPid: 9001 }, { rssKiB: m === 1 ? null : 200, childrenKiB: m === 1 ? null : 50, hostPid: 9002 }] })));
  const day = await reduceDay(dir);
  assert.equal(day.cpu.byRole['pty-host'].perHour, null);
  assert.equal(day.cpu.byRole['pty-host'].measuredHours, 0);
  assert.equal(day.cpu.byRole.mawsd.measuredHours, round3(10 / 60));
  assert.equal(day.footprint.byHour[0].unavailable, 'footprint read no process at the hour’s latest reading');
  assert.equal(day.footprint.byHour[0].failedReadings, 1);
  assert.equal(day.ranked.find(({ role }) => role === 'mawsd').meanKiB, 60_009); // the hour's latest reading that read it, the failed one after it left out
  // the first hour's reading has a tree unread: only the complete one makes the mean, and the coverage says so
  const engines = day.ranked.find(({ role }) => role === 'engines (resident)');
  assert.deepEqual(engines, { role: 'engines (resident)', meanKiB: 400, cpuPerHour: null, readings: 2, complete: 1 });
});

test('the live-profile switch is read only as this user\'s own regular file of a few KiB: never a symlink, a named pipe, or an oversized one', () => {
  const at = join(profile, 'load-probe.json');
  const body = JSON.stringify({ dir, until: Date.now() + 60_000 });
  writeFileSync(join(root, 'elsewhere.json'), body);
  for (const make of [() => symlinkSync(join(root, 'elsewhere.json'), at), () => writeFileSync(at, body + ' '.repeat(64 * 1_024)), () => execFileSync('mkfifo', [at])]) {
    make();
    const started = Date.now();
    assert.equal(readSwitch(profile), null);
    assert.ok(Date.now() - started < 2_000);
    rmSync(at);
  }
  writeFileSync(at, body);
  assert.deepEqual(readSwitch(profile), JSON.parse(body));
});

test('a directory carrying an ACL entry is not private (macOS)', { skip: process.platform !== 'darwin' }, () => {
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, 0o700);
  assert.equal(privateDirProblem(dir), null);
  execFileSync('/bin/chmod', ['+a', 'everyone allow list,search,read,file_inherit,directory_inherit', dir]);
  assert.match(privateDirProblem(dir), /access control list/);
});

test('summarize takes a heap snapshot of each daemon, stops the probe, deletes the raw files and prints a summary with no string of the fixtures', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(dir, 'mawsd-200-1.heapsnapshot'), 'a stale snapshot from before the request: never read');
  utimesSync(join(dir, 'mawsd-200-1.heapsnapshot'), new Date(Date.now() + 3_600_000), new Date(Date.now() + 3_600_000)); // newer than any request by its clock, but there before it
  writeFileSync(join(profile, 'load-probe.json'), JSON.stringify({ dir, until: ORIGIN + 3_600_000 }));
  const { deps, kills, out } = fakeDeps();
  const served = [];
  const sleep = deps.sleep;
  deps.sleep = async (ms) => {
    await sleep(ms); // the clock moves: the engine host, never served, is waited for until the deadline
    const request = join(dir, 'snapshot-request-mawsd');
    if (existsSync(request)) {
      rmSync(request);
      served.push('mawsd');
      writeFileSync(join(dir, 'mawsd-200-2.heapsnapshot'), handSnapshot());
    }
  };
  assert.equal(await summarize({ profile, dir: null, snapshotWaitMs: 10_000 }, deps), 0);
  assert.deepEqual(served, ['mawsd']);
  assert.deepEqual(kills, []); // the stop is the switch file's removal: no signal
  assert.equal(existsSync(join(profile, 'load-probe.json')), false);
  assert.equal(existsSync(dir), false, 'the raw files are deleted');
  const text = out.join('');
  const summary = JSON.parse(text);
  assert.deepEqual(summary.heapByOwner.mawsd.owners.map(({ name }) => name), ['Leaf', 'Holder', 'other', '(string)', '(closure)']); // the build declares Holder and Leaf
  assert.deepEqual(summary.heapByOwner['engine-host'], { unavailable: 'its snapshot did not arrive in time' });
  assert.deepEqual(summary.heapByOwner['pty-host'], { unavailable: 'not running' });
  for (const secret of [SESSION, '5eed0000', SECRET_PATH, TITLE, TEXT, 'Acme', 'secret-launch', 'somebody', 'Users', WORD, WORD2, FILE, 'roadmap', root, profile, dir, String(ORIGIN), 'hostPid', 'sessionId', 'cwd']) assert.equal(text.includes(secret), false, `the summary holds ${secret}`);
});

test('summarize stops waiting for a daemon whose pid turned over during the snapshot wait, and signals nothing', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(profile, 'load-probe.json'), JSON.stringify({ dir, until: ORIGIN + 3_600_000 }));
  const { deps, kills, out, state } = fakeDeps();
  deps.kill = (pid, signal) => kills.push([pid, signal]);
  const sleep = deps.sleep;
  deps.sleep = async (ms) => {
    await sleep(ms);
    // the engine host exits and its pid is another program's now; mawsd never answers in time
    state.rows = state.rows.map((row) => (row.pid === 201 ? { ...row, start: 'Mon Jan  5 11:00:00 2026', args: '/usr/bin/git status --porcelain' } : row));
  };
  assert.equal(await summarize({ profile, dir: null, snapshotWaitMs: 10_000 }, deps), 0);
  assert.deepEqual(kills, []);
  const summary = JSON.parse(out.join(''));
  assert.deepEqual(summary.heapByOwner['engine-host'], { unavailable: 'it left before its snapshot arrived' });
  assert.deepEqual(summary.heapByOwner.mawsd, { unavailable: 'its snapshot did not arrive in time' });
});

// A probe in `dir` writing a line at each sleep while `writes(now)` holds; answers when it wrote
function probing(deps, file, writes) {
  const wrote = [];
  const sleep = deps.sleep;
  deps.sleep = async (ms) => {
    await sleep(ms);
    if (!writes(deps.now())) return;
    writeFileSync(join(dir, file), `${JSON.stringify({ at: deps.now(), role: 'mawsd', pid: 220 })}\n`, { flag: 'a' });
    wrote.push(deps.now());
  };
  return wrote;
}

test('summarize removes the switch file and reduces only once every line file is still, one that started near the removal too', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(profile, 'load-probe.json'), JSON.stringify({ dir, until: ORIGIN + 3_600_000 }));
  const { deps, kills, out } = fakeDeps();
  let removedAt = null;
  // a mawsd that restarted as 220 near the removal: it writes until its next period after it, 5 s on, then stops
  const wrote = probing(deps, 'mawsd-220.jsonl', (now) => {
    if (removedAt === null && !existsSync(join(profile, 'load-probe.json'))) removedAt = now;
    return removedAt === null || now < removedAt + 5_000;
  });
  assert.equal(await summarize({ profile, dir: null, snapshotWaitMs: 10_000 }, deps), 0, out.join(''));
  assert.deepEqual(kills, []);
  assert.ok(wrote.at(-1) >= removedAt + 4_000, 'it wrote after the removal');
  assert.ok(deps.now() >= wrote.at(-1) + 12_000, 'reduced only after its last line had been still for two periods and a margin');
  assert.equal(existsSync(dir), false, 'the raw files are deleted');
  assert.equal(JSON.parse(out.join('')).processes.mawsd, 2); // 200's file and 220's, both reduced
});

test('summarize states an error, keeps the raw files and still prints the summary when a line file never stops', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(profile, 'load-probe.json'), JSON.stringify({ dir, until: ORIGIN + 3_600_000 }));
  const { deps, kills, out, log } = fakeDeps();
  probing(deps, 'mawsd-220.jsonl', () => true); // a probe that never stops
  assert.equal(await summarize({ profile, dir: null, snapshotWaitMs: 10_000 }, deps), 1);
  assert.deepEqual(kills, []);
  assert.match(log.join('\n'), /error: mawsd \(pid 220\) still writes 27 s after the switch file's removal; its probe has not stopped; to stop it, run `mawsd restart`/);
  assert.match(log.join('\n'), /the raw files are kept in /);
  assert.ok(existsSync(join(dir, 'mawsd-220.jsonl')) && existsSync(join(dir, 'main-100.jsonl')), 'the raw files are kept');
  assert.equal(JSON.parse(out.join('')).version, 2, 'the summary is printed');
  assert.equal(existsSync(join(profile, 'load-probe.json')), false);
});

test('summarize keeps a directory that holds anything but the probe\'s files', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  writeFileSync(join(dir, 'notes.txt'), 'mine');
  const { deps, kills, out } = fakeDeps();
  assert.equal(await summarize({ profile, dir }, deps), 0);
  assert.deepEqual(kills, []);
  assert.deepEqual(readdirSync(dir), ['notes.txt']);
  assert.equal(JSON.parse(out.join('')).heapByOwner.mawsd.unavailable, 'the probe had stopped before summarize');
});

test('summarize reads and deletes nothing in a directory others can read, or behind a symlink', async () => {
  mkdirSync(dir, { mode: 0o700 });
  writeDay(dir);
  chmodSync(dir, 0o755);
  const open = fakeDeps();
  assert.equal(await summarize({ profile, dir }, open.deps), 1);
  assert.match(open.out.join(''), /refused, nothing read or deleted\. .* is readable by others/);
  assert.equal(readdirSync(dir).length, 4);
  chmodSync(dir, 0o700);
  const link = join(root, 'link-to-day');
  symlinkSync(dir, link);
  const linked = fakeDeps();
  assert.equal(await summarize({ profile, dir: link }, linked.deps), 1);
  assert.match(linked.out.join(''), /is a symbolic link/);
  assert.equal(readdirSync(dir).length, 4);
});

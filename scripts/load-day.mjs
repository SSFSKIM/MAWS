// The real-day reading (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M17; the summary is Interfaces §C).
// A person runs it on their own machine, with their OK at that time:
//
//   node scripts/load-day.mjs start       writes the probe's switch file, signals the MAWS processes already running,
//                                         and confirms each running one reports (M0's probe, src/shared/perf/)
//   node scripts/load-day.mjs outside     one footprint snapshot of the running MAWS tree by role, read from outside
//                                         with no probe (macOS's /usr/bin/footprint, as M0's machine reading)
//   node scripts/load-day.mjs summarize   a heap snapshot of each daemon, the day reduced to its summary, the raw files
//                                         deleted, the summary printed
//
// Options: --profile <dir> (the profile's data directory; default ~/Library/Application Support/MAWS), --dir <dir> (the
// raw files; default <profile>/load-day), --hours <n> (start: the probe's life, at most 26; default 24).
//
// What is signalled. SIGUSR2 goes only to the probe's own roles (main, mawsd, the engine host, the pty host, the render
// host), each found in the process table by what its command line names of this profile (main by the profile's
// SingletonLock), never to an engine, a session host or an Electron helper. Before M0 a SIGUSR2 ended main and every
// host, so a process is signalled only once it is known to run a build with the probe: it holds open an app.asar that
// is the very file at that path now (the same inode, so not one replaced since it started), and that file holds the
// probe's switch file name, which no build before M0 carries. If any running role fails that, nothing is written and
// nothing is signalled.
//
// What leaves. The summary carries no session id, title, path, text or timestamp: hours and minutes count from the
// reading's first line, engine trees are numbered in order of appearance, and every name in it is a role from a fixed
// list, a counter, gauge or process type reduced to code characters, or a constructor or function name from a heap
// snapshot; no other string from the raw files is copied.
import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';

export const ROLES = ['main', 'mawsd', 'engine-host', 'pty-host', 'render-host'];
export const DAEMONS = ['mawsd', 'engine-host', 'pty-host']; // the roles summarize asks for a heap snapshot
export const SWITCH_FILE = 'load-probe.json'; // src/shared/perf/load-probe.ts's SWITCH_FILE
export const PROBE_MARKER = 'load-probe.json'; // the string a build with M0's probe carries and one without does not
export const PERIOD_MS = 5_000; // the probe's period on a real profile (load-probe.ts's PROBE_PERIOD_MS)
export const MAX_HOURS = 26; // load-probe.ts's SWITCH_MAX_AHEAD_MS
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const LINE_FILE = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)\.jsonl$/;
const ARTIFACT = /^(main|mawsd|engine-host|pty-host|render-host)-\d+-\d+\.(heapsnapshot|cpuprofile)(\.partial)?$/;
const REQUEST = /^(snapshot|profile)-request-(main|mawsd|engine-host|pty-host|render-host)$/;
const BUCKET_LABELS = ['1', '2', '3-4', '5-8', '9-16', '17-32', '33-64', '65-128', '129+']; // counters.ts's doubling buckets

// What restarts a role, for one that cannot be signalled or stays silent
export const RESTART = {
  main: 'quit MAWS and open it again',
  mawsd: 'run `mawsd restart` (its hosts and their sessions keep running)',
  'engine-host': 'run `mawsd restart --engine-host` (its sessions are handed over and keep running)',
  'pty-host': 'close every terminal and quit MAWS: mawsd parks it, and it reads the switch file when it next starts',
  'render-host': 'it ends when its render work ends, and reads the switch file when it next starts',
};

// ---------------------------------------------------------------------------------------------------------------------
// The process table

/** `ps -axww -o pid=,ppid=,args=` as rows. */
export function parsePs(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (match) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), args: match[3].trim() });
  }
  return rows;
}

// `args` passes `flag value` as its last words, or with more after them
const passes = (args, flag, value) => args.endsWith(` ${flag} ${value}`) || args.includes(` ${flag} ${value} `);
const firstWord = (args) => args.split(' ')[0];

/** Main's pid from the profile's SingletonLock (`<host>-<pid>`, Chromium's single-instance lock), or null. */
export function singletonPid(profile) {
  try {
    const target = readlinkSync(join(profile, 'SingletonLock'));
    const pid = Number(target.slice(target.lastIndexOf('-') + 1));
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** The probe's roles running for `profile`: role → pids (empty when it is not running). */
export function findRoles(rows, profile, mainPid) {
  const found = Object.fromEntries(ROLES.map((role) => [role, []]));
  const mawsdDir = join(profile, 'mawsd');
  for (const { pid, args } of rows) {
    if (args.includes('--type=')) continue; // an Electron helper
    if (/\/mawsd\.js run /.test(args) && passes(args, '--dir', mawsdDir)) found.mawsd.push(pid);
    else if (firstWord(args) === 'maws-supervisor' && passes(args, '--detached', join(profile, 'supervisor'))) found['engine-host'].push(pid);
    else if (firstWord(args) === 'maws-pty-host' && passes(args, '--detached', join(mawsdDir, 'pty-host'))) found['pty-host'].push(pid);
    else if (passes(args, '--render-host', profile)) found['render-host'].push(pid);
    else if (pid === mainPid) found.main.push(pid);
  }
  return found;
}

/** Every process of the MAWS tree for `profile` by role, for the outside snapshot; engine trees numbered by pid. */
export function classify(rows, profile, mainPid) {
  const roles = findRoles(rows, profile, mainPid);
  const role = new Map(); // pid → role
  const tree = new Map(); // pid → engine tree number, for `engine` and `engine.children`
  for (const [name, pids] of Object.entries(roles)) for (const pid of pids) role.set(pid, name);
  const hosts = join(profile, 'supervisor', 'hosts');
  for (const { pid, args } of rows) if (!role.has(pid) && basename(firstWord(args)) === 'maws-session-host' && passes(args, '--hosts', hosts)) role.set(pid, 'session-host');
  const children = new Map();
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
  let trees = 0;
  const walk = (pid, as, number) => {
    for (const child of children.get(pid) ?? []) {
      if (role.has(child.pid)) continue;
      role.set(child.pid, as);
      if (number !== null) tree.set(child.pid, number);
      walk(child.pid, as, number);
    }
  };
  for (const [pid, name] of [...role].sort(([a], [b]) => a - b)) {
    for (const child of children.get(pid) ?? []) {
      if (role.has(child.pid)) continue;
      if (name === 'session-host') {
        const number = ++trees;
        role.set(child.pid, 'engine');
        tree.set(child.pid, number);
        walk(child.pid, 'engine.children', number);
        continue;
      }
      const type = /--type=([A-Za-z0-9_-]+)/.exec(child.args)?.[1];
      const as = type !== undefined && (name === 'main' || name === 'render-host') ? `${name === 'main' ? 'app' : 'render-host'}.${type}` : `${name}.child`;
      role.set(child.pid, as);
      walk(child.pid, as, null);
    }
  }
  return { roles, processes: [...role].map(([pid, name]) => ({ role: name, pid, ...(tree.has(pid) && { tree: tree.get(pid) }) })) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Whether a running process has the probe

/** `lsof -Fpfin` as the app.asar each pid holds open: pid → { inode, name }. */
export function parseLsof(text) {
  const held = new Map();
  let pid = null;
  let inode = null;
  for (const line of text.split('\n')) {
    const field = line[0];
    const value = line.slice(1);
    if (field === 'p') pid = Number(value);
    else if (field === 'f') inode = null;
    else if (field === 'i') inode = value;
    else if (field === 'n' && pid !== null && inode !== null && basename(value) === 'app.asar') held.set(pid, { inode, name: value });
  }
  return held;
}

/** Whether `path` holds `marker`, read in chunks. */
export function fileHolds(path, marker) {
  const needle = Buffer.from(marker);
  const fd = openSync(path, 'r');
  try {
    const chunk = Buffer.alloc(1 << 22);
    let carry = Buffer.alloc(0);
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) return false;
      const window = Buffer.concat([carry, chunk.subarray(0, read)]);
      if (window.includes(needle)) return true;
      carry = window.subarray(Math.max(0, window.length - needle.length + 1));
    }
  } finally {
    closeSync(fd);
  }
}

/** Each running role pid's verdict: ok, or why it may not be signalled. */
export function probeCheck(roles, lsofText) {
  const held = parseLsof(lsofText);
  const holds = new Map(); // path → whether it carries the marker
  const verdicts = [];
  for (const role of ROLES) {
    for (const pid of roles[role]) {
      const asar = held.get(pid);
      let problem = null;
      if (asar === undefined) problem = 'cannot tell whether it has the probe: it holds no app.asar open (run a packaged build)';
      else {
        let now = null;
        try {
          now = String(statSync(asar.name, { bigint: true }).ino);
        } catch {
          // gone: replaced or removed since it started
        }
        if (now !== asar.inode) problem = 'runs a bundle that was replaced or removed since it started';
        else {
          if (!holds.has(asar.name)) holds.set(asar.name, fileHolds(asar.name, PROBE_MARKER));
          if (!holds.get(asar.name)) problem = 'runs a build without the load probe (it predates M0)';
        }
      }
      verdicts.push({ role, pid, problem });
    }
  }
  return verdicts;
}

// ---------------------------------------------------------------------------------------------------------------------
// The commands' shared parts

function parseArgs(argv) {
  const options = { command: argv[0] ?? null, profile: null, dir: null, hours: 24 };
  for (let i = 1; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--profile' && value !== undefined) options.profile = resolve(value);
    else if (flag === '--dir' && value !== undefined) options.dir = resolve(value);
    else if (flag === '--hours' && value !== undefined) options.hours = Number(value);
    else return { error: `unknown argument ${flag}` };
    i += 1;
  }
  if (!['start', 'outside', 'summarize'].includes(options.command)) return { error: 'name a command: start, outside or summarize' };
  if (!(options.hours > 0 && options.hours <= MAX_HOURS)) return { error: `--hours takes a number above 0 and at most ${MAX_HOURS}` };
  return options;
}

export const USAGE = 'usage: node scripts/load-day.mjs start|outside|summarize [--profile <dir>] [--dir <dir>] [--hours <n>]';

export const defaultProfile = () => join(homedir(), 'Library', 'Application Support', 'MAWS');

function readSwitch(profile) {
  try {
    const body = JSON.parse(readFileSync(join(profile, SWITCH_FILE), 'utf8'));
    return typeof body?.dir === 'string' && typeof body?.until === 'number' ? body : null;
  } catch {
    return null;
  }
}

const probeFiles = (dir) => {
  try {
    return readdirSync(dir).filter((name) => LINE_FILE.test(name) || ARTIFACT.test(name) || REQUEST.test(name));
  } catch {
    return [];
  }
};

// `length` bytes of a file from `position` (the end's last ones for a negative position), as text; '' when unreadable
function readPart(path, position, length) {
  let fd = null;
  try {
    fd = openSync(path, 'r');
    const size = statSync(path).size;
    const from = position < 0 ? Math.max(0, size + position) : position;
    const buffer = Buffer.alloc(Math.min(length, size - from));
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, from)).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

const TAIL_BYTES = 1 << 22; // more than any one line

// The newest whole line's `at` in a line file, or null (a mid-day file is long: only its end is read)
function lastAt(path) {
  const lines = readPart(path, -TAIL_BYTES, TAIL_BYTES).split('\n');
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    try {
      return JSON.parse(lines[at]).at;
    } catch {
      // a torn or partial line
    }
  }
  return null;
}

const pad = (text, width) => text.padEnd(width);

function running(deps, profile) {
  const rows = parsePs(deps.ps());
  return { rows, mainPid: singletonPid(profile) };
}

// ---------------------------------------------------------------------------------------------------------------------
// start

/** Writes the switch file, signals the running roles and waits for their fresh lines. Answers the exit code. */
export async function start(options, deps) {
  const { profile, hours } = options;
  const dir = options.dir ?? join(profile, 'load-day');
  const say = deps.out;
  const { rows, mainPid } = running(deps, profile);
  const roles = findRoles(rows, profile, mainPid);
  if (roles.mawsd.length === 0) {
    say('load-day start: refused, nothing written. mawsd is not running for this profile: open MAWS first.\n');
    return 1;
  }
  const pids = ROLES.flatMap((role) => roles[role]);
  const verdicts = probeCheck(roles, deps.lsof(pids));
  const refused = verdicts.filter((verdict) => verdict.problem !== null);
  if (refused.length > 0) {
    say('load-day start: refused, nothing written and nothing signalled.\n');
    for (const { role, pid, problem } of refused) say(`  ${pad(role, 12)} pid ${pid}: ${problem}; ${RESTART[role]}\n`);
    return 1;
  }
  const current = readSwitch(profile);
  const continuing = current !== null && current.dir === dir && current.until > deps.now();
  if (!continuing && probeFiles(dir).length > 0) {
    say(`load-day start: refused, nothing written. ${dir} holds an earlier reading's files: run summarize first.\n`);
    return 1;
  }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
    say(`load-day start: refused, nothing written. ${dir} must be a directory only you can read (mode 0700).\n`);
    return 1;
  }
  const until = deps.now() + hours * HOUR_MS;
  const partial = join(profile, `${SWITCH_FILE}.${process.pid}`);
  writeFileSync(partial, JSON.stringify({ dir, until }), { mode: 0o600 });
  renameSync(partial, join(profile, SWITCH_FILE));
  const signalledAt = deps.now();
  for (const { pid } of verdicts) deps.kill(pid, 'SIGUSR2');
  // Fresh lines from every running role within two periods
  const deadline = signalledAt + 2 * PERIOD_MS + 2_000;
  const fresh = (pid, role) => (lastAt(join(dir, `${role}-${pid}.jsonl`)) ?? -Infinity) >= signalledAt;
  let silent = verdicts;
  for (;;) {
    silent = silent.filter(({ role, pid }) => !fresh(pid, role));
    if (silent.length === 0 || deps.now() >= deadline) break;
    await deps.sleep(500);
  }
  say(`load-day start: profile ${profile}\n`);
  for (const role of ROLES) {
    if (roles[role].length === 0) say(`  ${pad(role, 12)} not running; it reads the switch file when it starts\n`);
    for (const pid of roles[role]) say(`  ${pad(role, 12)} pid ${pid}: ${silent.some((s) => s.pid === pid) ? `silent; ${RESTART[role]}, then run start again` : 'reporting'}\n`);
  }
  if (silent.length > 0) {
    say('The day has not started: a running process does not report.\n');
    return 1;
  }
  say(`The day has started. Raw files: ${dir}. The probe stops by itself at ${new Date(until).toLocaleString()}, or at summarize.\n`);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// outside

// src/shared/perf/footprint.ts, M0's machine reader, as a module this script can import: its source with the types
// removed (esbuild, which the checkout already has), so no Node flag or warning is needed for a .ts file
export async function loadFootprintReader() {
  const { transformSync } = await import('esbuild');
  const source = readFileSync(new URL('../src/shared/perf/footprint.ts', import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'ts', format: 'esm', target: 'node22' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** One footprint snapshot of the MAWS tree by role, with the engine trees apart. */
export async function outside(options, deps) {
  const { profile } = options;
  const reader = await loadFootprintReader();
  const { rows, mainPid } = running(deps, profile);
  const { roles, processes } = classify(rows, profile, mainPid);
  if (processes.length === 0) {
    deps.out(`${JSON.stringify({ kind: 'maws-load-outside', at: deps.now(), unavailable: 'no MAWS process runs for this profile' })}\n`);
    return 1;
  }
  const footprintText = deps.exec(reader.FOOTPRINT_TOOL, reader.footprintArgs(processes.map(({ pid }) => pid)));
  const pressureText = deps.exec(reader.SYSCTL_TOOL, reader.PRESSURE_ARGS);
  const reading = reader.machineReading(processes, footprintText, pressureText);
  deps.out(`${JSON.stringify(outsideSnapshot(deps.now(), roles, processes, reading))}\n`);
  return 0;
}

export function outsideSnapshot(at, roles, processes, reading) {
  const notRunning = ROLES.filter((role) => roles[role].length === 0);
  if (!Array.isArray(reading.processes)) return { kind: 'maws-load-outside', at, pressure: reading.pressure, notRunning, unavailable: 'footprint read none of the processes' };
  const tree = new Map(processes.map(({ pid, tree }) => [pid, tree]));
  const byRole = {};
  const trees = new Map();
  const totals = { mawsKiB: 0, enginesKiB: 0, unread: 0 };
  for (const { role, pid, footprintKiB } of reading.processes) {
    const entry = (byRole[role] ??= { processes: 0, footprintKiB: 0, unread: 0 });
    entry.processes += 1;
    if (footprintKiB === null) {
      entry.unread += 1;
      totals.unread += 1;
      continue;
    }
    entry.footprintKiB += footprintKiB;
    if (role === 'engine' || role === 'engine.children') {
      totals.enginesKiB += footprintKiB;
      const number = tree.get(pid);
      const one = trees.get(number) ?? { tree: number, engineKiB: 0, childrenKiB: 0 };
      if (role === 'engine') one.engineKiB += footprintKiB;
      else one.childrenKiB += footprintKiB;
      trees.set(number, one);
    } else totals.mawsKiB += footprintKiB;
  }
  return { kind: 'maws-load-outside', at, pressure: reading.pressure, notRunning, roles: byRole, engines: { live: processes.filter(({ role }) => role === 'engine').length, trees: [...trees.values()].sort((a, b) => a.tree - b.tree) }, totals };
}

// ---------------------------------------------------------------------------------------------------------------------
// The heap snapshot's owners: retained size by constructor, as DevTools' Summary counts it

const SECTION = { nodes: Buffer.from('"nodes":['), edges: Buffer.from('"edges":['), strings: Buffer.from('"strings":[') };

/**
 * A V8 heap snapshot read as a stream: the node and edge fields this reduction needs, and of its strings only those
 * `wantStrings(graph)` names once the graph is read (a snapshot of a large heap is too long for one JSON.parse).
 */
export async function readHeapSnapshot(path, wantStrings, chunkBytes = 1 << 22) {
  let head = Buffer.alloc(0);
  let meta = null;
  let state = 'head';
  let nodes = null;
  let edges = null;
  let value = 0;
  let inNumber = false;
  let at = 0; // numbers read in the section
  let pending = Buffer.alloc(0); // a section marker's search window
  const strings = new Map();
  let stringIndex = 0;
  let inString = false;
  let escaped = false;
  let parts = null; // the string being kept
  let stringsWanted = null;
  const begin = (section) => {
    state = section;
    at = 0;
    value = 0;
    inNumber = false;
  };
  const stash = (index, number) => {
    if (state === 'nodes') {
      const field = index % meta.nodeFields;
      const node = (index - field) / meta.nodeFields;
      if (field === meta.nf.type) nodes.type[node] = number;
      else if (field === meta.nf.name) nodes.name[node] = number;
      else if (field === meta.nf.self) nodes.self[node] = number;
      else if (field === meta.nf.edges) nodes.edgeCount[node] = number;
    } else {
      const field = index % meta.edgeFields;
      const edge = (index - field) / meta.edgeFields;
      if (field === meta.ef.type) edges.type[edge] = number;
      else if (field === meta.ef.to) edges.to[edge] = number / meta.nodeFields;
    }
  };
  // Numbers until the section's `]`; answers where it ended, or -1
  const numbers = (chunk, from) => {
    for (let i = from; i < chunk.length; i += 1) {
      const byte = chunk[i];
      if (byte >= 48 && byte <= 57) {
        value = value * 10 + (byte - 48);
        inNumber = true;
        continue;
      }
      if (inNumber) {
        stash(at, value);
        at += 1;
        value = 0;
        inNumber = false;
      }
      if (byte === 93) return i + 1;
    }
    return -1;
  };
  // Looks for `marker` across chunks; answers the offset after it in `chunk`, or -1
  const seek = (chunk, from, marker) => {
    const window = Buffer.concat([pending, chunk.subarray(from)]);
    const found = window.indexOf(marker);
    if (found === -1) {
      pending = window.subarray(Math.max(0, window.length - marker.length + 1));
      return -1;
    }
    const after = found + marker.length - pending.length + from;
    pending = Buffer.alloc(0);
    return after;
  };
  const readStrings = (chunk, from) => {
    let start = inString ? from : -1;
    for (let i = from; i < chunk.length; i += 1) {
      const byte = chunk[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (byte === 92) escaped = true;
        else if (byte === 34) {
          inString = false;
          if (parts !== null) {
            parts.push(chunk.subarray(start, i + 1));
            strings.set(stringIndex, JSON.parse(Buffer.concat(parts).toString('utf8')));
            parts = null;
          }
          stringIndex += 1;
        }
        continue;
      }
      if (byte === 34) {
        inString = true;
        start = i;
        parts = stringsWanted.has(stringIndex) ? [] : null;
      } else if (byte === 93) return true;
    }
    if (inString && parts !== null) parts.push(chunk.subarray(start));
    return false;
  };
  for await (const chunk of createReadStream(path, { highWaterMark: chunkBytes })) {
    let offset = 0;
    while (offset < chunk.length && state !== 'done') {
      if (state === 'head') {
        const window = Buffer.concat([head, chunk.subarray(offset)]);
        const found = window.indexOf(SECTION.nodes);
        if (found === -1) {
          head = window;
          offset = chunk.length;
          continue;
        }
        const text = window.subarray(0, found).toString('utf8').trim().replace(/,$/, '');
        const { snapshot } = JSON.parse(`${text}}`);
        meta = metaOf(snapshot);
        nodes = { type: new Uint8Array(meta.nodeCount), name: new Uint32Array(meta.nodeCount), self: new Float64Array(meta.nodeCount), edgeCount: new Uint32Array(meta.nodeCount) };
        edges = { type: new Uint8Array(meta.edgeCount), to: new Uint32Array(meta.edgeCount) };
        offset = found + SECTION.nodes.length - head.length + offset;
        head = Buffer.alloc(0);
        begin('nodes');
      } else if (state === 'nodes' || state === 'edges') {
        const ended = numbers(chunk, offset);
        if (ended === -1) offset = chunk.length;
        else {
          offset = ended;
          if (state === 'nodes') begin('seek-edges');
          else {
            stringsWanted = wantStrings({ meta, nodes, edges }); // the graph is whole: the strings it names are known
            begin('seek-strings');
          }
        }
      } else if (state === 'seek-edges' || state === 'seek-strings') {
        const found = seek(chunk, offset, state === 'seek-edges' ? SECTION.edges : SECTION.strings);
        if (found === -1) offset = chunk.length;
        else {
          offset = found;
          begin(state === 'seek-edges' ? 'edges' : 'strings');
        }
      } else if (state === 'strings') {
        const done = readStrings(chunk, offset);
        offset = chunk.length;
        if (done) state = 'done';
      }
    }
  }
  if (meta === null || state !== 'done') throw new Error('not a whole heap snapshot');
  return { meta, nodes, edges, strings };
}

function metaOf(snapshot) {
  const { meta } = snapshot;
  const nodeFields = meta.node_fields.length;
  const edgeFields = meta.edge_fields.length;
  const nodeTypes = meta.node_types[0];
  const edgeTypes = meta.edge_types[0];
  return {
    nodeFields,
    edgeFields,
    nodeCount: snapshot.node_count,
    edgeCount: snapshot.edge_count,
    nodeTypes,
    edgeTypes,
    nf: { type: meta.node_fields.indexOf('type'), name: meta.node_fields.indexOf('name'), self: meta.node_fields.indexOf('self_size'), edges: meta.node_fields.indexOf('edge_count') },
    ef: { type: meta.edge_fields.indexOf('type'), to: meta.edge_fields.indexOf('to_node') },
  };
}

// The dominator tree (Cooper, Harvey and Kennedy's iterative algorithm over a postorder, as DevTools builds it), each
// object's retained size, and the retained size by class: a class counts an object only when no object of the same
// class dominates it, so nested instances are not counted twice. A weak edge never retains; a shortcut only from the root.
export function heapOwnersOf({ meta, nodes, edges }, { candidates = 100 } = {}) {
  const n = meta.nodeCount;
  const first = new Uint32Array(n + 1);
  for (let i = 0; i < n; i += 1) first[i + 1] = first[i] + nodes.edgeCount[i];
  const weak = meta.edgeTypes.indexOf('weak');
  const shortcut = meta.edgeTypes.indexOf('shortcut');
  const essential = (from, edge) => edges.type[edge] !== weak && (edges.type[edge] !== shortcut || from === 0);
  // postorder from the root
  const order = new Uint32Array(n);
  const post = new Int32Array(n).fill(-1);
  const cursor = new Uint32Array(n);
  const stack = new Uint32Array(n);
  const seen = new Uint8Array(n);
  let top = 0;
  let count = 0;
  stack[top++] = 0;
  seen[0] = 1;
  cursor[0] = first[0];
  while (top > 0) {
    const node = stack[top - 1];
    let next = -1;
    for (let edge = cursor[node]; edge < first[node + 1]; edge += 1) {
      const to = edges.to[edge];
      if (!seen[to] && essential(node, edge)) {
        cursor[node] = edge + 1;
        next = to;
        break;
      }
    }
    if (next === -1) {
      cursor[node] = first[node + 1];
      top -= 1;
      post[node] = count;
      order[count] = node;
      count += 1;
    } else {
      seen[next] = 1;
      cursor[next] = first[next];
      stack[top++] = next;
    }
  }
  // predecessors of each reachable node, by postorder number
  const predCount = new Uint32Array(count + 1);
  for (let node = 0; node < n; node += 1) {
    if (post[node] === -1) continue;
    for (let edge = first[node]; edge < first[node + 1]; edge += 1) if (essential(node, edge) && post[edges.to[edge]] !== -1) predCount[post[edges.to[edge]] + 1] += 1;
  }
  for (let k = 0; k < count; k += 1) predCount[k + 1] += predCount[k];
  const preds = new Uint32Array(predCount[count]);
  const fill = predCount.slice(0, count);
  for (let node = 0; node < n; node += 1) {
    if (post[node] === -1) continue;
    for (let edge = first[node]; edge < first[node + 1]; edge += 1) {
      const to = post[edges.to[edge]];
      if (essential(node, edge) && to !== -1) preds[fill[to]++] = post[node];
    }
  }
  const root = count - 1;
  const dom = new Int32Array(count).fill(-1);
  dom[root] = root;
  const intersect = (a, b) => {
    while (a !== b) {
      while (a < b) a = dom[a];
      while (b < a) b = dom[b];
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = root - 1; k >= 0; k -= 1) {
      let idom = -1;
      for (let p = predCount[k]; p < predCount[k + 1]; p += 1) {
        const pred = preds[p];
        if (dom[pred] === -1) continue;
        idom = idom === -1 ? pred : intersect(pred, idom);
      }
      if (idom !== -1 && dom[k] !== idom) {
        dom[k] = idom;
        changed = true;
      }
    }
  }
  const retained = new Float64Array(count);
  for (let k = 0; k < count; k += 1) retained[k] = nodes.self[order[k]];
  for (let k = 0; k < root; k += 1) retained[dom[k]] += retained[k];
  // classes: an object's or closure's name, else its type
  const object = meta.nodeTypes.indexOf('object');
  const closure = meta.nodeTypes.indexOf('closure');
  const classIds = new Map();
  const classOf = new Uint32Array(count);
  const keys = [];
  for (let k = 0; k < count; k += 1) {
    const node = order[k];
    const type = nodes.type[node];
    const key = type === object || type === closure ? `${type}:${nodes.name[node]}` : `t:${type}`;
    let id = classIds.get(key);
    if (id === undefined) {
      id = keys.length;
      classIds.set(key, id);
      keys.push({ type, name: type === object || type === closure ? nodes.name[node] : null, count: 0, self: 0, retained: 0 });
    }
    classOf[k] = id;
    keys[id].count += 1;
    keys[id].self += nodes.self[node];
  }
  // retained by class, walking the dominator tree with each class's open count
  const childCount = new Uint32Array(count + 1);
  for (let k = 0; k < root; k += 1) childCount[dom[k] + 1] += 1;
  for (let k = 0; k < count; k += 1) childCount[k + 1] += childCount[k];
  const kids = new Uint32Array(Math.max(childCount[count], 1));
  const place = childCount.slice(0, count);
  for (let k = 0; k < root; k += 1) kids[place[dom[k]]++] = k;
  const open = new Uint32Array(keys.length);
  const walk = new Int32Array(2 * count + 1);
  let depth = 0;
  walk[depth++] = root;
  while (depth > 0) {
    const item = walk[--depth];
    if (item < 0) {
      open[classOf[~item]] -= 1;
      continue;
    }
    const id = classOf[item];
    if (open[id] === 0) keys[id].retained += retained[item];
    open[id] += 1;
    walk[depth++] = ~item;
    for (let c = childCount[item]; c < childCount[item + 1]; c += 1) walk[depth++] = kids[c];
  }
  const synthetic = meta.nodeTypes.indexOf('synthetic');
  const ranked = keys.filter((key) => key.type !== synthetic).sort((a, b) => b.retained - a.retained).slice(0, candidates);
  return { totalBytes: retained[root], reachable: count, ranked };
}

const CODE_NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** A heap snapshot's top owners: constructor and function names with counts and sizes, and nothing else of its strings. */
export async function heapOwners(path, { top = 30, chunkBytes } = {}) {
  let found = null;
  const snapshot = await readHeapSnapshot(path, (graph) => {
    found = heapOwnersOf(graph);
    return new Set(found.ranked.filter((key) => key.name !== null).map((key) => key.name));
  }, chunkBytes);
  const { nodeTypes } = snapshot.meta;
  const merged = new Map();
  for (const key of found.ranked) {
    const typeName = nodeTypes[key.type];
    let name = `(${typeName})`;
    if (key.name !== null) {
      const text = snapshot.strings.get(key.name);
      name = typeof text === 'string' && text.length <= 80 && CODE_NAME.test(text) ? text : key.type === nodeTypes.indexOf('closure') ? '(anonymous closure)' : '(object)';
      if (typeName === 'closure' && name !== '(anonymous closure)') name = `${name}()`;
    }
    const entry = merged.get(name) ?? { name, count: 0, selfKiB: 0, retainedKiB: 0 };
    entry.count += key.count;
    entry.selfKiB += key.self / 1_024;
    entry.retainedKiB += key.retained / 1_024;
    merged.set(name, entry);
  }
  const owners = [...merged.values()].sort((a, b) => b.retainedKiB - a.retainedKiB).slice(0, top).map((entry) => ({ ...entry, selfKiB: Math.round(entry.selfKiB), retainedKiB: Math.round(entry.retainedKiB) }));
  return { totalKiB: Math.round(found.totalBytes / 1_024), objects: found.reachable, owners };
}

// ---------------------------------------------------------------------------------------------------------------------
// The day's reduction

// A counter's, gauge's or process type's name is kept only as code words: dot-separated words that start with a letter,
// with no run of three digits, so an id, a path or a person's text that found its way into a name never leaves
const codeName = (name) => typeof name === 'string' && name.length <= 120 && !/\d{3}/.test(name) && name.split('.').every((word) => /^[A-Za-z][A-Za-z0-9_:-]{0,47}$/.test(word));
const cleanName = (name) => {
  const bare = name.split('#')[0]; // a `#<session>` suffix names a session
  return codeName(bare) ? bare : null;
};
const kib = (bytes) => Math.round(bytes / 1_024);
const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

async function* lines(path) {
  const input = createReadStream(path, { encoding: 'utf8' });
  for await (const text of createInterface({ input, crlfDelay: Infinity })) {
    if (text.trim() === '') continue;
    try {
      const line = JSON.parse(text);
      if (typeof line === 'object' && line !== null && typeof line.at === 'number') yield line;
    } catch {
      // a torn line
    }
  }
}

function firstAt(path) {
  try {
    return JSON.parse(readPart(path, 0, TAIL_BYTES).split('\n')[0]).at;
  } catch {
    return null;
  }
}

// A cumulative series' growth, a restart (a value below the last) counting from zero again
const grown = (now, before) => (before === undefined ? now : now >= before ? now - before : now);

const percentileBucket = (buckets, fraction) => {
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  let seen = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    seen += buckets[i];
    if (seen >= fraction * total) return BUCKET_LABELS[i];
  }
  return BUCKET_LABELS.at(-1);
};

const hourMap = () => new Map(); // hour → pid → value
const setAt = (map, hour, pid, value) => {
  if (!map.has(hour)) map.set(hour, new Map());
  map.get(hour).set(pid, value);
};

/** The day's summary (Interfaces §C) from the probe's line files in `dir` and the daemons' heap owners. */
export async function reduceDay(dir, heapByRole = {}) {
  const files = readdirSync(dir).flatMap((name) => {
    const match = LINE_FILE.exec(name);
    return match ? [{ role: match[1], pid: Number(match[2]), path: join(dir, name) }] : [];
  });
  const starts = files.map(({ path }) => firstAt(path)).filter((at) => typeof at === 'number');
  if (starts.length === 0) return { kind: 'maws-load-day', version: 1, unavailable: 'no probe line was read' };
  const origin = Math.min(...starts);
  let last = origin;
  const hourOf = (at) => Math.floor((at - origin) / HOUR_MS);
  const minuteOf = (at) => Math.floor((at - origin) / MINUTE_MS);
  const processes = Object.fromEntries(ROLES.map((role) => [role, 0]));
  const heap = Object.fromEntries(ROLES.map((role) => [role, hourMap()]));
  const cpu = Object.fromEntries(ROLES.map((role) => [role, new Map()])); // hour → seconds
  const loop = Object.fromEntries(ROLES.map((role) => [role, { p99: [], max: 0 }]));
  const gauges = Object.fromEntries(ROLES.map((role) => [role, hourMap()])); // hour → pid → {name: value}
  const counters = Object.fromEntries(ROLES.map((role) => [role, new Map()])); // name → { n, bytes }
  const hist = new Map(); // name → buckets grown
  const footprint = new Map(); // hour → { roles, unread }
  const pressure = new Map(); // minute → level
  let machineSeen = false;
  const engines = new Map(); // hour → entries
  const treeOf = new Map(); // a session host's pid → its tree's number
  const share = { all: [0, 0], three: [0, 0] }; // children, whole trees
  const app = hourMap(); // hour → pid → { role, types }
  let resumes = [];
  let engineHostSeen = false;
  const extensionSpans = new Map(); // a pid main marked as an extension's → [first, last] at
  const views = []; // main's views.loaded: [at, value]
  const appFootprints = []; // mawsd's readings of app.* processes: { at, entries: [pid, KiB] }
  for (const { role, pid, path } of files) {
    processes[role] += 1;
    const before = new Map(); // a cumulative value's last reading in this file, by key
    for await (const line of lines(path)) {
      last = Math.max(last, line.at);
      const hour = hourOf(line.at);
      if (typeof line.mem?.heapUsed === 'number') setAt(heap[role], hour, pid, line.mem.heapUsed);
      if (typeof line.cpu?.user === 'number' && typeof line.cpu?.system === 'number') {
        const total = line.cpu.user + line.cpu.system;
        cpu[role].set(hour, (cpu[role].get(hour) ?? 0) + grown(total, before.get('cpu')) / 1e6);
        before.set('cpu', total);
      }
      if (typeof line.loop?.p99 === 'number') {
        loop[role].p99.push(line.loop.p99);
        loop[role].max = Math.max(loop[role].max, line.loop.max ?? 0);
      }
      if (typeof line.gauges === 'object' && line.gauges !== null) {
        const named = {};
        for (const [name, value] of Object.entries(line.gauges)) if (codeName(name) && typeof value === 'number') named[name] = value;
        setAt(gauges[role], hour, pid, named);
      }
      if (typeof line.counters === 'object' && line.counters !== null) {
        for (const [raw, value] of Object.entries(line.counters)) {
          const name = cleanName(raw);
          if (name === null || typeof value?.n !== 'number') continue;
          const total = counters[role].get(name) ?? { n: 0, bytes: null };
          total.n += grown(value.n, before.get(`n${raw}`));
          before.set(`n${raw}`, value.n);
          if (typeof value.bytes === 'number') {
            total.bytes = (total.bytes ?? 0) + grown(value.bytes, before.get(`b${raw}`));
            before.set(`b${raw}`, value.bytes);
          }
          counters[role].set(name, total);
        }
      }
      if (typeof line.hist === 'object' && line.hist !== null) {
        for (const [raw, buckets] of Object.entries(line.hist)) {
          const name = cleanName(raw);
          if (name === null || !Array.isArray(buckets)) continue;
          const total = hist.get(name) ?? new Array(BUCKET_LABELS.length).fill(0);
          buckets.slice(0, BUCKET_LABELS.length).forEach((n, i) => {
            if (typeof n !== 'number') return;
            total[i] += grown(n, before.get(`h${raw}.${i}`));
            before.set(`h${raw}.${i}`, n);
          });
          hist.set(name, total);
        }
      }
      if (role === 'mawsd' && typeof line.machine === 'object' && line.machine !== null) {
        machineSeen = true;
        if (typeof line.machine.pressure === 'number') pressure.set(minuteOf(line.at), line.machine.pressure);
        if (Array.isArray(line.machine.processes)) {
          const roles = {};
          let unread = 0;
          for (const entry of line.machine.processes) {
            const name = typeof entry?.role === 'string' ? footprintRole(entry.role) : null;
            if (name === null) continue;
            if (typeof entry.footprintKiB === 'number') roles[name] = (roles[name] ?? 0) + entry.footprintKiB;
            else unread += 1;
          }
          footprint.set(hour, { roles, unread });
          appFootprints.push({ at: line.at, entries: line.machine.processes.filter((entry) => typeof entry?.role === 'string' && entry.role.startsWith('app.') && typeof entry.footprintKiB === 'number').map((entry) => [entry.pid, entry.footprintKiB]) });
        }
      }
      if (role === 'engine-host') {
        engineHostSeen = true;
        if (Array.isArray(line.engines)) {
          const trees = line.engines.filter((entry) => typeof entry === 'object' && entry !== null).map((entry) => {
            const host = typeof entry.hostPid === 'number' ? entry.hostPid : null;
            if (host !== null && !treeOf.has(host)) treeOf.set(host, treeOf.size + 1);
            return { tree: host === null ? null : treeOf.get(host), engineKiB: numberOrNull(entry.rssKiB), childrenKiB: numberOrNull(entry.childrenKiB) };
          });
          engines.set(hour, trees);
          for (const { engineKiB, childrenKiB } of trees) {
            if (engineKiB === null || childrenKiB === null) continue;
            share.all[0] += childrenKiB;
            share.all[1] += engineKiB + childrenKiB;
            if (trees.length >= 3) {
              share.three[0] += childrenKiB;
              share.three[1] += engineKiB + childrenKiB;
            }
          }
        }
        if (Array.isArray(line.resumes)) resumes = resumes.concat(line.resumes.filter((entry) => typeof entry?.ms === 'number').map((entry) => ({ ms: entry.ms, sizeMiB: numberOrNull(entry.sizeMiB) })));
      }
      if ((role === 'main' || role === 'render-host') && Array.isArray(line.app)) {
        const types = {};
        for (const entry of line.app) {
          const type = codeName(entry?.type) ? entry.type : 'other';
          const one = (types[type] ??= { count: 0, workingSetKiB: 0 });
          one.count += 1;
          if (typeof entry.workingSetKiB === 'number') one.workingSetKiB += entry.workingSetKiB;
        }
        setAt(app, hour, pid, { role, types });
        if (role === 'main') {
          for (const entry of line.app) {
            if (entry?.ext !== true || !Number.isInteger(entry.pid)) continue;
            const span = extensionSpans.get(entry.pid);
            if (span === undefined) extensionSpans.set(entry.pid, [line.at, line.at]);
            else span[1] = line.at;
          }
        }
      }
      if (role === 'main' && typeof line.gauges?.['views.loaded'] === 'number') views.push([line.at, line.gauges['views.loaded']]);
    }
  }
  const hours = Math.max(1, hourOf(last) + 1);
  const coveredHours = round((last - origin) / HOUR_MS);
  const minutes = Math.max(1, (last - origin) / MINUTE_MS);
  const hourList = Array.from({ length: hours }, (_, hour) => hour);
  const sumByHour = (map, read) => hourList.map((hour) => {
    const pids = map.get(hour);
    return pids === undefined ? null : [...pids.values()].reduce((sum, value) => sum + read(value), 0);
  });
  const allCounters = new Map();
  for (const role of ROLES) for (const [name, value] of counters[role]) {
    const total = allCounters.get(name) ?? { n: 0, bytes: null };
    total.n += value.n;
    if (value.bytes !== null) total.bytes = (total.bytes ?? 0) + value.bytes;
    allCounters.set(name, total);
  }
  const counter = (name) => allCounters.get(name) ?? { n: 0, bytes: null };
  const summary = { kind: 'maws-load-day', version: 1, hours: coveredHours, processes };

  summary.footprint = !machineSeen
    ? { unavailable: 'no machine reading from mawsd' }
    : footprint.size === 0
      ? { unavailable: 'the probe read no footprint' }
      : { unit: 'KiB', note: 'each hour: the last reading in it; engines are under engines', byHour: hourList.map((hour) => (footprint.has(hour) ? { hour, total: Object.values(footprint.get(hour).roles).reduce((sum, n) => sum + n, 0), unread: footprint.get(hour).unread, roles: footprint.get(hour).roles } : { hour, unavailable: 'no reading this hour' })) };

  summary.heap = { unit: 'KiB', note: 'heap used; each hour: the last line of each process in it', byRole: Object.fromEntries(ROLES.filter((role) => processes[role] > 0).map((role) => [role, sumByHour(heap[role], kib)])) };

  summary.cpu = { unit: 'CPU seconds', byRole: Object.fromEntries(ROLES.filter((role) => processes[role] > 0).map((role) => [role, { perHour: round([...cpu[role].values()].reduce((sum, n) => sum + n, 0) / Math.max(coveredHours, 1 / 60)), byHour: hourList.map((hour) => (cpu[role].has(hour) ? round(cpu[role].get(hour)) : null)) }])) };

  summary.loop = { unit: 'ms', byRole: Object.fromEntries(ROLES.filter((role) => loop[role].p99.length > 0).map((role) => [role, { p99Median: median(loop[role].p99), max: loop[role].max }])) };

  summary.engines = !engineHostSeen
    ? { unavailable: 'no engine host line was read' }
    : {
        unit: 'KiB resident (the engine host\'s own process sample)',
        trees: treeOf.size,
        childrenShare: share.all[1] === 0 ? null : round(share.all[0] / share.all[1], 3),
        childrenShareAtThreeOrMoreLive: share.three[1] === 0 ? null : round(share.three[0] / share.three[1], 3),
        byHour: hourList.map((hour) => (engines.has(hour) ? { hour, live: engines.get(hour).length, trees: engines.get(hour) } : { hour, unavailable: 'no line this hour' })),
      };

  const rows = hist.get('rows.active');
  summary.streamRows = rows === undefined || rows.every((n) => n === 0)
    ? { unavailable: 'no stream rows were counted' }
    : { note: 'stream rows per active second across all sessions, as doubling buckets', activeSeconds: rows.reduce((sum, n) => sum + n, 0), median: percentileBucket(rows, 0.5), p99: percentileBucket(rows, 0.99), max: BUCKET_LABELS[rows.findLastIndex((n) => n > 0)], buckets: Object.fromEntries(BUCKET_LABELS.map((label, i) => [label, rows[i]])) };

  const deltas = [...allCounters].filter(([name]) => name.startsWith('frames.delta.'));
  const deltaTotal = deltas.reduce((sum, [, value]) => sum + value.n, 0);
  const streamFrames = counter('frames.in.stream_event').n;
  summary.mix = !engineHostSeen
    ? { unavailable: 'no engine host line was read' }
    : {
        contentDeltas: deltaTotal,
        bySubtype: Object.fromEntries(deltas.map(([name, value]) => [name.slice('frames.delta.'.length), { n: value.n, share: deltaTotal === 0 ? null : round(value.n / deltaTotal, 3) }])),
        streamRows: streamFrames,
        ping: { n: counter('frames.ping').n, share: streamFrames === 0 ? null : round(counter('frames.ping').n / streamFrames, 3) },
      };

  summary.largeFrames = !engineHostSeen ? { unavailable: 'no engine host line was read' } : { note: 'inbound engine frames over 256 KiB', total: counter('frames.large').n, perHour: round(counter('frames.large').n / Math.max(coveredHours, 1 / 60)), kibPerHour: round(kib(counter('frames.large').bytes ?? 0) / Math.max(coveredHours, 1 / 60)) };

  const spawns = [...allCounters].filter(([name]) => name.startsWith('spawn.') && !name.endsWith('.ms'));
  summary.spawns = { unit: 'per minute', byForm: Object.fromEntries(spawns.map(([name, value]) => {
    const ms = counter(`${name}.ms`).n;
    return [name.slice('spawn.'.length), { perMinute: round(value.n / minutes, 3), ...(allCounters.has(`${name}.ms`) && { msEach: value.n === 0 ? null : round(ms / value.n, 1) }) }];
  })) };

  summary.resumes = !engineHostSeen ? { unavailable: 'no engine host line was read' } : { note: 'milliseconds from start to ready; the transcript\'s size as a doubling bucket in MiB', list: resumes };

  summary.heapByOwner = Object.fromEntries(DAEMONS.map((role) => [role, heapByRole[role] ?? { unavailable: 'no heap snapshot' }]));

  summary.app = app.size === 0 ? { unavailable: 'no app line from main or the render host' } : { unit: 'KiB working set', note: 'each hour: the last line of main and of the render host in it', byHour: hourList.map((hour) => {
    const pids = app.get(hour);
    if (pids === undefined) return { hour, unavailable: 'no line this hour' };
    const byRole = {};
    for (const { role, types } of pids.values()) {
      const into = (byRole[role] ??= {});
      for (const [type, value] of Object.entries(types)) {
        const one = (into[type] ??= { count: 0, workingSetKiB: 0 });
        one.count += value.count;
        one.workingSetKiB += value.workingSetKiB;
      }
    }
    return { hour, ...byRole };
  }) };

  summary.extensions = processes.main === 0 ? { unavailable: 'no line from main' } : !machineSeen ? { unavailable: 'no machine reading from mawsd' } : extensionReading(extensionSpans, views, appFootprints);

  summary.gauges = Object.fromEntries(ROLES.filter((role) => gauges[role].size > 0).map((role) => [role, hourList.map((hour) => {
    const pids = gauges[role].get(hour);
    if (pids === undefined) return null;
    const total = {};
    for (const named of pids.values()) for (const [name, value] of Object.entries(named)) total[name] = (total[name] ?? 0) + value;
    return total;
  })]));

  summary.pressure = !machineSeen
    ? { unavailable: 'no machine reading from mawsd' }
    : { note: 'the memory-pressure level by minute from the first line (1 normal, 2 warning, 4 critical), as runs [from, to, level]; minutes with no reading are left out', minutesByLevel: countBy([...pressure.values()]), runs: runsOf(pressure) };

  summary.counters = { unit: 'per minute, the day\'s total over its minutes', byRole: Object.fromEntries(ROLES.filter((role) => counters[role].size > 0).map((role) => [role, Object.fromEntries([...counters[role]].sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => [name, { perMinute: round(value.n / minutes, 3), ...(value.bytes !== null && { kibPerMinute: round(kib(value.bytes) / minutes, 1) }) }]))])) };

  const meanFootprint = (role) => {
    const values = [...footprint.values()].map(({ roles }) => roles[role]).filter((n) => typeof n === 'number');
    return values.length === 0 ? null : Math.round(values.reduce((sum, n) => sum + n, 0) / values.length);
  };
  const footprintRoles = new Set([...footprint.values()].flatMap(({ roles }) => Object.keys(roles)));
  const enginesMean = (() => {
    const values = [...engines.values()].map((trees) => trees.reduce((sum, { engineKiB, childrenKiB }) => sum + (engineKiB ?? 0) + (childrenKiB ?? 0), 0));
    return values.length === 0 ? null : Math.round(values.reduce((sum, n) => sum + n, 0) / values.length);
  })();
  summary.ranked = [...[...footprintRoles].map((role) => ({ role, meanKiB: meanFootprint(role), cpuPerHour: ROLES.includes(role) ? (summary.cpu.byRole[role]?.perHour ?? null) : null })), ...(enginesMean === null ? [] : [{ role: 'engines (resident)', meanKiB: enginesMean, cpuPerHour: null }])].sort((a, b) => (b.meanKiB ?? 0) - (a.meanKiB ?? 0));
  return summary;
}

// Design §9's live floor: the footprint of the app processes main marked as hosting an extension, at each machine reading
// (a pid counts while main named it, give or take a minute, since mawsd reads main's last line), in total and over the
// readings when main's views.loaded gauge last read 0 (no browser tab loaded)
function extensionReading(spans, views, readings) {
  if (spans.size === 0) return { processes: 0, note: 'main marked no extension process' };
  views.sort((a, b) => a[0] - b[0]);
  const viewsAt = (at) => {
    let low = 0;
    let high = views.length - 1;
    let found = null;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (views[mid][0] <= at) {
        found = views[mid][1];
        low = mid + 1;
      } else high = mid - 1;
    }
    return found;
  };
  const all = [];
  const noTab = [];
  for (const { at, entries } of readings) {
    let total = 0;
    for (const [pid, footprintKiB] of entries) {
      const span = spans.get(pid);
      if (span !== undefined && at >= span[0] - MINUTE_MS && at <= span[1] + MINUTE_MS) total += footprintKiB;
    }
    all.push(total);
    if (viewsAt(at) === 0) noTab.push(total);
  }
  const stats = (values) => (values.length === 0 ? { readings: 0, unavailable: 'no reading' } : { readings: values.length, meanKiB: Math.round(values.reduce((sum, n) => sum + n, 0) / values.length), maxKiB: Math.max(...values) });
  return { unit: 'KiB', note: 'physical footprint of the processes main marked as hosting an extension, at each machine reading; noTabLoaded: the readings while no browser tab was loaded', processes: spans.size, ...stats(all), noTabLoaded: stats(noTab) };
}

// A machine reading's role, kept only in its known forms (footprint.ts's)
function footprintRole(role) {
  if (ROLES.includes(role) || role === 'session-host') return role;
  const match = /^(app|render-host)\.(.+)$/.exec(role);
  return match && codeName(match[2]) ? role : null;
}

const numberOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : round((sorted[mid - 1] + sorted[mid]) / 2);
}

function countBy(values) {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

function runsOf(byMinute) {
  const runs = [];
  for (const minute of [...byMinute.keys()].sort((a, b) => a - b)) {
    const level = byMinute.get(minute);
    const run = runs.at(-1);
    if (run !== undefined && run[2] === level && run[1] >= minute - 1) run[1] = minute;
    else runs.push([minute, minute, level]);
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------------------------------
// summarize

/** Asks each daemon for a heap snapshot, stops the probe, reduces the day, deletes the raw files and prints the summary. */
export async function summarize(options, deps) {
  const { profile } = options;
  const current = readSwitch(profile);
  const dir = options.dir ?? current?.dir ?? join(profile, 'load-day');
  const files = probeFiles(dir).filter((name) => LINE_FILE.test(name));
  if (files.length === 0) {
    deps.out(`load-day summarize: no reading in ${dir}\n`);
    return 1;
  }
  const { rows, mainPid } = running(deps, profile);
  const roles = findRoles(rows, profile, mainPid);
  const pids = ROLES.flatMap((role) => roles[role]);
  const verified = pids.length === 0 ? [] : probeCheck(roles, deps.lsof(pids)).filter((verdict) => verdict.problem === null);
  // the snapshots, from the daemons whose current process reports into this directory, while the probe is still on
  const live = current !== null && current.dir === dir && current.until > deps.now();
  const asked = live ? verified.filter(({ role, pid }) => DAEMONS.includes(role) && files.includes(`${role}-${pid}.jsonl`)) : [];
  const snapshots = {};
  for (const { role } of asked) writeFileSync(join(dir, `snapshot-request-${role}`), '', { mode: 0o600 });
  const deadline = deps.now() + (options.snapshotWaitMs ?? 600_000);
  let waiting = asked;
  if (asked.length > 0) deps.log(`load-day summarize: waiting for a heap snapshot of ${asked.map(({ role }) => role).join(', ')}`);
  for (;;) {
    waiting = waiting.filter(({ role, pid }) => {
      const name = readdirSync(dir).find((file) => file.startsWith(`${role}-${pid}-`) && file.endsWith('.heapsnapshot'));
      if (name !== undefined) snapshots[role] = join(dir, name);
      return name === undefined;
    });
    if (waiting.length === 0 || deps.now() >= deadline) break;
    await deps.sleep(1_000);
  }
  // the probe stopped: the switch file gone, and each running probe told to read it again
  if (current !== null && current.dir === dir) {
    unlinkSync(join(profile, SWITCH_FILE));
    for (const { pid } of verified) deps.kill(pid, 'SIGUSR2');
  }
  const heapByRole = {};
  for (const role of DAEMONS) {
    if (snapshots[role] !== undefined) {
      deps.log(`load-day summarize: reading ${role}'s heap snapshot`);
      heapByRole[role] = await heapOwners(snapshots[role]);
    } else if (asked.some((one) => one.role === role)) heapByRole[role] = { unavailable: 'its snapshot did not arrive in time' };
    else heapByRole[role] = { unavailable: live ? 'not running' : 'the probe had stopped before summarize' };
  }
  const summary = await reduceDay(dir, heapByRole);
  for (const name of probeFiles(dir)) unlinkSync(join(dir, name));
  try {
    rmdirSync(dir); // only once empty: nothing but the probe's own files is removed
  } catch {
    deps.log(`load-day summarize: ${dir} holds other files and was kept`);
  }
  deps.out(`${JSON.stringify(summary, null, 2)}\n`);
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// The command line

const tool = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: 'C' } });
  } catch (error) {
    return typeof error?.stdout === 'string' ? error.stdout : ''; // lsof and footprint exit non-zero when a pid is gone; what they printed stands
  }
};

export const systemDeps = {
  ps: () => tool('/bin/ps', ['-axww', '-o', 'pid=,ppid=,args=']),
  lsof: (pids) => (pids.length === 0 ? '' : tool('/usr/sbin/lsof', ['-w', '-n', '-P', '-a', '-p', pids.join(','), '-Fpfin'])),
  exec: tool,
  kill: (pid, signal) => process.kill(pid, signal),
  now: () => Date.now(),
  sleep: (ms) => delay(ms),
  out: (text) => void process.stdout.write(text),
  log: (line) => void process.stderr.write(`${line}\n`),
};

export async function main(argv, deps = systemDeps) {
  const options = parseArgs(argv);
  if (options.error) {
    deps.out(`${options.error}\n${USAGE}\n`);
    return 2;
  }
  options.profile ??= defaultProfile();
  if (!isAbsolute(options.profile) || !existsSync(options.profile)) {
    deps.out(`no profile at ${options.profile}\n${USAGE}\n`);
    return 2;
  }
  if (process.platform !== 'darwin' && deps === systemDeps) {
    deps.out('load-day reads a Mac: it runs on macOS only\n');
    return 2;
  }
  return { start, outside, summarize }[options.command](options, deps);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

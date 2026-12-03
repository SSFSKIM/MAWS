// The real-day reading (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M17; the summary is Interfaces §C).
// A person runs it on their own machine, with their OK at that time:
//
//   node scripts/load-day.mjs start       writes the probe's switch file, signals the MAWS processes already running,
//                                         and confirms each running one reports (M0's probe, src/shared/perf/)
//   node scripts/load-day.mjs outside     one footprint snapshot of the running MAWS tree by role, read from outside
//                                         with no probe (macOS's /usr/bin/footprint, as M0's machine reading)
//   node scripts/load-day.mjs summarize   a heap snapshot of each daemon, the switch file removed (every probe it
//                                         started stops at its next period, with no signal), the day reduced to its
//                                         summary once every line file is still, the raw files deleted, the summary
//                                         printed
//
// Options: --profile <dir> (the profile's data directory; default ~/Library/Application Support/MAWS), --dir <dir> (the
// raw files; default <profile>/load-day), --hours <n> (start: the probe's life, at most 26; default 24).
//
// What is signalled. SIGUSR2 goes only to the probe's own roles (main, mawsd, the engine host, the pty host, the render
// host), never to an engine, a session host or an Electron helper. A role is a process whose command line ends with
// exactly the arguments its launcher gives it for this profile (`ps` joins argv with spaces, so only a match that runs to
// the line's end tells `/x/MAWS` from `/x/MAWS Test`); main is the pid in this profile's SingletonLock. Before M0 a
// SIGUSR2 ended main and every host, so a process is signalled only once it is shown to run a build with the probe: it
// holds open an app.asar that is the very file at that path now (the same inode, so not one replaced since it started),
// and that file holds the probe's switch file name, which no build before M0 carries. Its identity is its pid, its start
// time and its command line; right before each signal the table and the bundle are read again, and a process whose
// identity moved (it exited, or its pid is another process now) is reported as having left and is not signalled. And
// a process is signalled only when the kernel shows it catches SIGUSR2 (its `p_sigcatch` mask, read by `caughtMasks` on
// a verified system only),
// so the signal cannot end it whatever it is doing: Node installs the handler when the probe adds its listener, and a
// process still loading has none. One whose mask shows no handler, or cannot be read, is named with what restarts it;
// restarted, it reads the switch file at its start.
//
// What leaves. The summary carries no session id, title, path, text or timestamp: hours and minutes count from the
// reading's first line, engine trees are numbered in order of appearance, and every name in it is from a fixed list
// (roles, the probe's metric names and their known values, Electron's process types; an unknown value is counted under
// `other`) or a heap owner's vetted label (./heap-owners.mjs); no other string from the raw files is copied.
import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import { closeSync, constants, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, renameSync, rmdirSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';
import { declaredNames, heapOwners, vettedNames } from './heap-owners.mjs';

export const ROLES = ['main', 'mawsd', 'engine-host', 'pty-host', 'render-host'];
export const DAEMONS = ['mawsd', 'engine-host', 'pty-host']; // the roles summarize asks for a heap snapshot
export const SWITCH_FILE = 'load-probe.json'; // src/shared/perf/load-probe.ts's SWITCH_FILE
export const PROBE_MARKER = 'load-probe.json'; // the string a build with M0's probe carries and one without does not
export const PERIOD_MS = 5_000; // the probe's period on a real profile (load-probe.ts's PROBE_PERIOD_MS)
export const STILL_MS = 2 * PERIOD_MS + 2_000; // a line file unchanged this long has stopped
export const STOP_WAIT_MS = 3 * PERIOD_MS + STILL_MS; // a line file that changed this late after the removal still writes
export const MAX_HOURS = 26; // load-probe.ts's SWITCH_MAX_AHEAD_MS
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const LINE_FILE = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)\.jsonl$/;
const SNAPSHOT = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)-\d+\.heapsnapshot$/;
const ARTIFACT = /^(main|mawsd|engine-host|pty-host|render-host)-\d+-\d+\.(heapsnapshot|cpuprofile)(\.partial)?$/;
const REQUEST = /^(snapshot|profile)-request-(main|mawsd|engine-host|pty-host|render-host)$/;
const BUCKET_LABELS = ['1', '2', '3-4', '5-8', '9-16', '17-32', '33-64', '65-128', '129+']; // counters.ts's doubling buckets
const NEW_FILE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `ms` as `ps -o lstart` prints it under LC_ALL=C TZ=UTC (tests). */
export function lstartOf(ms) {
  const at = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][at.getUTCDay()]} ${MONTHS[at.getUTCMonth()]} ${String(at.getUTCDate()).padStart(2)} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())} ${at.getUTCFullYear()}`;
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4})\s(.*)$/;

/** `ps -axww -o pid=,ppid=,lstart=,args=` (LC_ALL=C TZ=UTC) as rows; `start` is the process's start time as ps prints it. */
export function parsePs(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const match = PS_LINE.exec(line);
    if (match) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), start: match[3], args: match[4].trim() });
  }
  return rows;
}

// What precedes `suffix` when the line ends with it exactly, else null
const before = (args, suffix) => (args.endsWith(suffix) ? args.slice(0, -suffix.length) : null);

/** The probe's role a command line is for `profile`, by the arguments its launcher ends it with; null for any other. */
export function roleOf(args, profile) {
  if (args.includes('--type=')) return null; // an Electron helper
  const mawsd = before(args, ` --dir ${join(profile, 'mawsd')}`); // mawsd run --unit|--private --dir <profile>/mawsd
  if (mawsd !== null && /\/mawsd\.js run --(?:unit|private)$/.test(mawsd)) return 'mawsd';
  const engineHost = before(args, ` --detached ${join(profile, 'supervisor')}`); // detached-transport.ts's spawn
  if (engineHost !== null && engineHost.startsWith('maws-supervisor ')) return 'engine-host';
  const ptyHost = before(args, ` --detached ${join(profile, 'mawsd', 'pty-host')}`); // mawsd's pty host
  if (ptyHost !== null && ptyHost.startsWith('maws-pty-host ')) return 'pty-host';
  const renderHost = before(args, ` --render-host ${profile}`); // render-seam.ts's command
  if (renderHost !== null && renderHost.startsWith('maws-render-host')) return 'render-host';
  return null;
}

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

/** The probe's roles running for `profile`: each process as { role, pid, start, args }, its identity. */
export function discover(rows, profile, mainPid) {
  const found = [];
  for (const { pid, start, args } of rows) {
    const role = roleOf(args, profile) ?? (pid === mainPid && !args.includes('--type=') ? 'main' : null);
    if (role !== null) found.push({ role, pid, start, args });
  }
  return found.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.pid - b.pid);
}

const byRole = (identities) => Object.fromEntries(ROLES.map((role) => [role, identities.filter((one) => one.role === role)]));

/** Every process of the MAWS tree for `profile` by role, for the outside snapshot; engine trees numbered by pid. */
export function classify(rows, profile, mainPid) {
  const identities = discover(rows, profile, mainPid);
  const role = new Map(identities.map(({ pid, role: name }) => [pid, name]));
  const tree = new Map(); // pid → engine tree number, for `engine` and `engine.children`
  const hosts = join(profile, 'supervisor', 'hosts');
  for (const { pid, args } of rows) {
    const head = before(args, ` --hosts ${hosts}`);
    if (!role.has(pid) && head !== null && head.includes('/maws-session-host ')) role.set(pid, 'session-host');
  }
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
  return { roles: byRole(identities), processes: [...role].map(([pid, name]) => ({ role: name, pid, ...(tree.has(pid) && { tree: tree.get(pid) }) })) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Whether a running process has the probe, and signalling it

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

/** Each identity with its bundle and its verdict: `problem` null when it may be signalled, else why not. */
export function probeCheck(identities, lsofText, holds = new Map()) {
  const held = parseLsof(lsofText);
  return identities.map((identity) => {
    const asar = held.get(identity.pid);
    if (asar === undefined) return { ...identity, asar: null, problem: 'cannot tell whether it has the probe: it holds no app.asar open (run a packaged build)' };
    let now = null;
    try {
      now = String(statSync(asar.name, { bigint: true }).ino);
    } catch {
      // gone: replaced or removed since it started
    }
    if (now !== asar.inode) return { ...identity, asar: null, problem: 'runs a bundle that was replaced or removed since it started' };
    if (!holds.has(asar.name)) holds.set(asar.name, fileHolds(asar.name, PROBE_MARKER));
    if (!holds.get(asar.name)) return { ...identity, asar: asar.name, problem: 'runs a build without the load probe (it predates M0)' };
    // main is the app's own executable of that bundle, not another program that took a stale lock's pid
    const bundle = asar.name.replace(/\/Contents\/Resources\/app\.asar$/, '');
    if (identity.role === 'main' && !identity.args.startsWith(`${bundle}/Contents/MacOS/`)) return { ...identity, asar: asar.name, problem: 'is not the app of the bundle it holds' };
    return { ...identity, asar: asar.name, problem: null };
  });
}

const sameProcess = (a, b) => a.pid === b.pid && a.start === b.start && a.args === b.args && a.role === b.role;

export const SIGUSR2_BIT = 1 << 30; // signal 31's bit in a sigset_t

// The kernel record layouts this reader was verified against: macOS's major version and the machine, as the reader's
// python3 reports them, and the size of the kinfo_proc record. A signal on a wrong reading could end the process, so
// any other system reads no mask, and nothing is signalled.
export const CAUGHT_ABI = [{ macos: '27', arch: 'arm64', size: 648 }];

// The kernel's record of each pid (sysctl CTL_KERN, KERN_PROC, KERN_PROC_PID: a kinfo_proc, which opens with
// <sys/proc.h>'s struct extern_proc, declared here through p_sigcatch), printed as `<pid> <record size> <p_sigcatch in
// hex>`, or `<pid> -` when unread or another pid's; after a first line `abi <macOS major> <machine>`. macOS's ps prints
// no caught mask, and Node has no sysctl, so this runs in the developer tools' own python3.
const CAUGHT_PY = `import ctypes as c, platform, sys
class Timeval(c.Structure):
    _fields_ = [('tv_sec', c.c_long), ('tv_usec', c.c_int32)]
class Links(c.Structure):
    _fields_ = [('p_forw', c.c_void_p), ('p_back', c.c_void_p)]
class Un(c.Union):
    _fields_ = [('p_st1', Links), ('p_starttime', Timeval)]
class ExternProc(c.Structure):
    _fields_ = [('p_un', Un), ('p_vmspace', c.c_void_p), ('p_sigacts', c.c_void_p), ('p_flag', c.c_int), ('p_stat', c.c_char),
                ('p_pid', c.c_int32), ('p_oppid', c.c_int32), ('p_dupfd', c.c_int), ('user_stack', c.c_void_p), ('exit_thread', c.c_void_p),
                ('p_debugger', c.c_int), ('sigwait', c.c_int), ('p_estcpu', c.c_uint), ('p_cpticks', c.c_int), ('p_pctcpu', c.c_uint32),
                ('p_wchan', c.c_void_p), ('p_wmesg', c.c_void_p), ('p_swtime', c.c_uint), ('p_slptime', c.c_uint),
                ('p_realtimer', Timeval * 2), ('p_rtime', Timeval), ('p_uticks', c.c_uint64), ('p_sticks', c.c_uint64), ('p_iticks', c.c_uint64),
                ('p_traceflag', c.c_int), ('p_tracep', c.c_void_p), ('p_siglist', c.c_int), ('p_textvp', c.c_void_p), ('p_holdcnt', c.c_int),
                ('p_sigmask', c.c_uint32), ('p_sigignore', c.c_uint32), ('p_sigcatch', c.c_uint32)]
libc = c.CDLL('/usr/lib/libSystem.B.dylib')
print('abi', platform.mac_ver()[0].split('.')[0] or '-', platform.machine() or '-')
for arg in sys.argv[1:]:
    pid = int(arg)
    mib = (c.c_int * 4)(1, 14, 1, pid)
    size = c.c_size_t(4096)
    buf = c.create_string_buffer(4096)
    if libc.sysctl(mib, 4, buf, c.byref(size), None, 0) != 0 or size.value < c.sizeof(ExternProc):
        print(pid, '-')
        continue
    proc = ExternProc.from_buffer_copy(buf.raw[:c.sizeof(ExternProc)])
    print(pid, size.value, '%08x' % proc.p_sigcatch) if proc.p_pid == pid else print(pid, '-')`;

/** `caughtMasks`' output as pid → whether SIGUSR2 is caught: only on a system and a record size of `abis`; a pid not read is absent. */
export function parseCaught(text, abis = CAUGHT_ABI) {
  const caught = new Map();
  const [head = '', ...rows] = text.split('\n');
  const [, macos, arch] = /^abi (\S+) (\S+)$/.exec(head.trim()) ?? [];
  const sizes = abis.filter((abi) => abi.macos === macos && abi.arch === arch).map(({ size }) => size);
  for (const row of rows) {
    const match = /^(\d+) (\d+) ([0-9a-f]{8})$/.exec(row.trim());
    if (match && sizes.includes(Number(match[2]))) caught.set(Number(match[1]), (Number.parseInt(match[3], 16) & SIGUSR2_BIT) !== 0);
  }
  return caught;
}

/**
 * Whether each of `pids` catches SIGUSR2, as the kernel records it. Read only through an installed developer directory's
 * python3, named by `xcode-select -p`, never the /usr/bin shim, which without the tools opens an install dialog; with
 * none installed nothing is known, and nothing is signalled.
 */
export function caughtMasks(pids, run = tool) {
  if (pids.length === 0) return new Map();
  const developer = run('/usr/bin/xcode-select', ['-p']).trim();
  const python = developer === '' ? null : join(developer, 'usr', 'bin', 'python3');
  if (python === null || !existsSync(python)) return new Map();
  return parseCaught(run(python, ['-I', '-c', CAUGHT_PY, ...pids.map(String)]));
}

/**
 * Sends SIGUSR2 to each of `targets` that is still the same process (pid, start time, command line, role for this
 * profile), still runs a build with the probe, read again now, and is shown by the kernel to catch SIGUSR2. One whose
 * mask shows no handler, or could not be read, is `uncaught` and not signalled; the rest, and any the signal finds gone,
 * have `left`.
 */
export function signalRoles(deps, profile, targets) {
  const result = { signalled: [], left: [], uncaught: [] };
  if (targets.length === 0) return result;
  const now = discover(parsePs(deps.ps()), profile, singletonPid(profile));
  const still = targets.filter((target) => now.some((one) => sameProcess(one, target)));
  for (const target of targets) if (!still.includes(target)) result.left.push({ ...target, why: 'it exited, or its pid is another process now' });
  const checked = still.length === 0 ? [] : probeCheck(still, deps.lsof(still.map(({ pid }) => pid)));
  const ready = checked.filter((target) => target.problem === null);
  for (const target of checked) if (target.problem !== null) result.left.push({ ...target, why: target.problem });
  const caught = deps.caught(ready.map(({ pid }) => pid));
  for (const target of ready) {
    if (caught.get(target.pid) !== true) {
      result.uncaught.push({ ...target, why: caught.has(target.pid) ? 'it catches no SIGUSR2 yet (its handler is not installed), so the signal could end it' : 'its caught-signal mask could not be read (the reader needs the developer tools\' python3, from Xcode or the Command Line Tools, on a macOS version and machine it was verified on)' });
      continue;
    }
    try {
      deps.kill(target.pid, 'SIGUSR2');
      result.signalled.push(target);
    } catch (error) {
      if (error?.code !== 'ESRCH') throw error;
      result.left.push({ ...target, why: 'it exited before the signal' });
    }
  }
  return result;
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

export const SWITCH_MAX_BYTES = 4_096; // load-probe.ts's

/**
 * The switch file, read as the probe reads it (load-probe.ts `readSwitchText`): only as this user's own regular file of
 * at most SWITCH_MAX_BYTES, opened without following a symlink and without blocking on a named pipe; null for anything
 * else, or none.
 */
export function readSwitch(profile) {
  let fd;
  try {
    fd = openSync(join(profile, SWITCH_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.size > SWITCH_MAX_BYTES) return null;
    const buffer = Buffer.alloc(SWITCH_MAX_BYTES + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    if (read > SWITCH_MAX_BYTES) return null;
    const body = JSON.parse(buffer.subarray(0, read).toString('utf8'));
    return typeof body?.dir === 'string' && typeof body?.until === 'number' ? body : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Whether `ls -lde` lists an ACL on what it shows: a `+` after the mode, or an entry line (load-probe.ts `aclListed`). */
export function aclListed(lsText) {
  const [head = '', ...entries] = lsText.split('\n');
  return /^\S{10}\+/.test(head) || entries.some((line) => /^\s*\d+:\s/.test(line));
}

// macOS: whether `dir` carries an ACL entry, which could let another account read what a 0700 directory holds; one `ls`
// cannot list counts as one
function hasAcl(dir) {
  if (process.platform !== 'darwin') return false;
  try {
    return aclListed(execFileSync('/bin/ls', ['-lde', dir], { encoding: 'utf8', env: { LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return true;
  }
}

/** Why `dir` is not the owner's private directory (a directory, not a symlink, this user's, mode 0700, no ACL entry), or null. */
export function privateDirProblem(dir) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return 'does not exist';
  }
  if (stat.isSymbolicLink()) return 'is a symbolic link';
  if (!stat.isDirectory()) return 'is not a directory';
  if (stat.uid !== process.getuid()) return 'is not yours';
  if ((stat.mode & 0o777) !== 0o700) return 'is readable by others (it must be mode 0700)';
  if (hasAcl(dir)) return 'carries an access control list (ACL) entry, which can let another account read it (`chmod -N` removes them)';
  return null;
}

// Writes `text` to a new file at `path`, never through a symlink nor over a file there; answers the open file's stats
function writeNew(path, text) {
  const fd = openSync(path, NEW_FILE, 0o600);
  try {
    writeSync(fd, text);
    return fstatSync(fd);
  } finally {
    closeSync(fd);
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
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const size = fstatSync(fd).size;
    const from = position < 0 ? Math.max(0, size + position) : position;
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - from)));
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

const identitiesOf = (deps, profile) => discover(parsePs(deps.ps()), profile, singletonPid(profile));

// ---------------------------------------------------------------------------------------------------------------------
// start

/** Writes the switch file, signals the running roles and waits for their fresh lines. Answers the exit code. */
export async function start(options, deps) {
  const { profile, hours } = options;
  const dir = options.dir ?? join(profile, 'load-day');
  const say = deps.out;
  const identities = identitiesOf(deps, profile);
  if (!identities.some(({ role }) => role === 'mawsd')) {
    say('load-day start: refused, nothing written. mawsd is not running for this profile: open MAWS first.\n');
    return 1;
  }
  const refused = probeCheck(identities, deps.lsof(identities.map(({ pid }) => pid))).filter(({ problem }) => problem !== null);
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
  const made = !existsSync(dir);
  if (made) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const problem = privateDirProblem(dir);
  if (problem !== null) {
    if (made) rmdirSync(dir); // made just now and refused (an ACL it inherited): taken back
    say(`load-day start: refused, nothing written. ${dir} ${problem}.\n`);
    return 1;
  }
  // A start run again on this reading leaves its switch file as it is: a probe started under it stops when it changes
  // (M0), so rewriting it would stop the roles just restarted for this retry. Only the freshness cutoff is this run's.
  const until = continuing ? current.until : deps.now() + hours * HOUR_MS;
  if (!continuing) {
    const staged = join(profile, `${SWITCH_FILE}.${process.pid}`);
    try {
      unlinkSync(staged); // a staging file an interrupted start left
    } catch {
      // none
    }
    writeNew(staged, JSON.stringify({ dir, until }));
    renameSync(staged, join(profile, SWITCH_FILE));
  }
  const switchAt = deps.now();
  const { signalled, left, uncaught } = signalRoles(deps, profile, identities);
  // Fresh lines from every role signalled, and from each not signalled (one that started as the switch file was written
  // read it at its start), within two periods
  const deadline = switchAt + 2 * PERIOD_MS + 2_000;
  const fresh = ({ role, pid }) => (lastAt(join(dir, `${role}-${pid}.jsonl`)) ?? -Infinity) >= switchAt;
  let silent = [...signalled, ...uncaught];
  for (;;) {
    silent = silent.filter((one) => !fresh(one));
    if (silent.length === 0 || deps.now() >= deadline) break;
    await deps.sleep(500);
  }
  say(`load-day start: profile ${profile}${continuing ? ' (the reading begun earlier, its switch file kept as it was)' : ''}\n`);
  for (const role of ROLES) {
    const mine = identities.filter((one) => one.role === role);
    if (mine.length === 0) say(`  ${pad(role, 12)} not running; it reads the switch file when it starts\n`);
    for (const { pid } of mine) {
      const gone = left.find((one) => one.pid === pid);
      const held = uncaught.find((one) => one.pid === pid);
      const quiet = silent.some((one) => one.pid === pid);
      const state = gone !== undefined
        ? `left before it was signalled (${gone.why})`
        : !quiet
          ? 'reporting'
          : held !== undefined
            ? `not signalled: ${held.why}; ${RESTART[role]}, then run start again`
            : `silent; ${RESTART[role]}, then run start again`;
      say(`  ${pad(role, 12)} pid ${pid}: ${state}\n`);
    }
  }
  const mawsdReports = [...signalled, ...uncaught].some(({ role, pid }) => role === 'mawsd' && !silent.some((one) => one.pid === pid));
  if (silent.length > 0 || !mawsdReports) {
    say(`The day has not started: ${silent.length > 0 ? 'a running process does not report' : 'mawsd does not report'}.\n`);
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
  const { roles, processes } = classify(parsePs(deps.ps()), profile, singletonPid(profile));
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
  const perRole = {};
  const trees = new Map();
  const totals = { mawsKiB: 0, enginesKiB: 0, unread: 0 };
  for (const { role, pid, footprintKiB } of reading.processes) {
    const entry = (perRole[role] ??= { processes: 0, footprintKiB: 0, unread: 0 });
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
  return { kind: 'maws-load-outside', at, pressure: reading.pressure, notRunning, roles: perRole, engines: { live: processes.filter(({ role }) => role === 'engine').length, trees: [...trees.values()].sort((a, b) => a.tree - b.tree) }, totals };
}

// ---------------------------------------------------------------------------------------------------------------------
// What a name may be in the summary: the probe's own metric names (Interfaces §A) with their known values, anything else
// counted under `other`

// Engine frame types the pinned engine writes on stdout (spikes/protocol-probe/fixtures), `unknown` the probe's own
const FRAME_TYPES = new Set(['stream_event', 'system', 'assistant', 'user', 'result', 'control_request', 'control_response', 'control_cancel_request', 'tool_progress', 'tool_use_summary', 'keep_alive', 'rate_limit_event', 'auth_status', 'command_lifecycle', 'conversation_reset', 'bash_command', 'unknown']);
const DELTA_TYPES = new Set(['text_delta', 'input_json_delta', 'thinking_delta', 'signature_delta', 'citations_delta']);
const SPAWN_BINARIES = new Set(['git', 'sminos', 'ps']);
const PS_FORMS = new Set(['all', 'trees']); // M10's two process samples: the machine-wide pid/ppid/rss read and the session trees' detail
const GIT_SUBCOMMANDS = new Set(['status', 'rev-parse', 'stash', 'remote', 'diff', 'log', 'ls-files', 'show', 'for-each-ref', 'worktree', 'branch', 'config', 'merge-base', 'cat-file', 'check-ignore', 'symbolic-ref', 'rev-list', 'apply', 'add', 'commit', 'fetch', 'push', 'pull', 'checkout', 'switch', 'reset', 'restore', 'rm', 'mv', 'tag', 'init', 'clone', 'blame', 'grep', 'describe', 'name-rev', 'update-index', 'ls-tree', 'hash-object', 'show-ref', 'var', 'version', 'none']);
const TIMERS = new Set(['store.notify', 'sessions.write', 'highlight', 'markdown.pass', 'markdown.parse', 'journal.write', 'status.sign', 'catalogue.clone']);
const PLAIN = new Set(['frames.ping', 'frames.large', 'files.list', 'status.out', 'usage.readdir', 'windows.out.events', 'highlight.lines']); // highlight.lines: perf-under-load M5a
const SOCKET_KINDS = new Set(['res', 'req', 'evt', 'message']); // a socket line with no name, by its kind
const GAUGES = new Set(['timers', 'views.loaded', 'sessions.live', 'follows']);
// Electron's ProcessMetric types
export const APP_TYPES = new Set(['Browser', 'Tab', 'Utility', 'Zygote', 'Sandbox helper', 'GPU', 'Pepper Plugin', 'Pepper Plugin Broker', 'Unknown']);

let wireNames = null;
// The wire's event and command names (src/shared/ipc/wire-manifest.json), the names socket and window counters carry
function wire() {
  if (wireNames === null) {
    const { entries } = JSON.parse(readFileSync(new URL('../src/shared/ipc/wire-manifest.json', import.meta.url), 'utf8'));
    wireNames = new Set(Object.keys(entries).map((key) => key.slice(key.indexOf('.') + 1)));
  }
  return wireNames;
}

/** A counter's name as the summary may carry it: its `#<session>` suffix dropped, an unknown value as `other`. */
export function metricName(raw) {
  const name = raw.split('#')[0];
  if (PLAIN.has(name)) return name;
  const tail = (prefix) => (name.startsWith(prefix) ? name.slice(prefix.length) : null);
  let value;
  if ((value = tail('frames.in.')) !== null) return `frames.in.${FRAME_TYPES.has(value) ? value : 'other'}`;
  if ((value = tail('frames.delta.')) !== null) return `frames.delta.${DELTA_TYPES.has(value) ? value : 'other'}`;
  if ((value = tail('socket.out.')) !== null) return `socket.out.${wire().has(value) || SOCKET_KINDS.has(value) ? value : 'other'}`;
  if ((value = tail('windows.out.')) !== null) return `windows.out.${wire().has(value) ? value : 'other'}`;
  if ((value = tail('time.')) !== null) return `time.${TIMERS.has(value) ? value : 'other'}`;
  if ((value = tail('spawn.')) !== null) {
    const dot = value.indexOf('.');
    const binary = dot === -1 ? value : value.slice(0, dot);
    const form = dot === -1 ? null : value.slice(dot + 1);
    const known = SPAWN_BINARIES.has(binary) ? binary : 'other';
    if (form === null) return `spawn.${known}`;
    if (form === 'ms') return `spawn.${known}.ms`;
    const forms = known === 'git' ? GIT_SUBCOMMANDS : known === 'ps' ? PS_FORMS : null;
    return `spawn.${known}.${forms?.has(form) ? form : 'other'}`;
  }
  return 'other';
}

const gaugeName = (name) => (GAUGES.has(name) ? name : /^(git|files)\.holds\./.test(name) ? `${name.split('.')[0]}.holds.other` : 'other');
const appType = (type) => (APP_TYPES.has(type) ? type : 'other');

// A machine reading's role, in footprint.ts's forms, its process type from Electron's list
function footprintRole(role) {
  if (typeof role !== 'string') return null;
  if (ROLES.includes(role) || role === 'session-host') return role;
  const match = /^(app|render-host)\.(.+)$/.exec(role);
  return match ? `${match[1]}.${appType(match[2])}` : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The day's reduction

const kib = (bytes) => Math.round(bytes / 1_024);
const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const numberOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

async function* lines(path) {
  const input = createReadStream(path, { encoding: 'utf8', flags: constants.O_RDONLY | constants.O_NOFOLLOW });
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

// A counter's growth since its last reading in the same process; a value below the last is a probe started again in
// that process, counting from zero (a counter starts at zero with its probe, so the first reading is growth)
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

// A role's value at each hour: the observation with the latest timestamp in it, whichever of the role's processes made
// it, so a restarted process's older pid never stands for the hour its successor ran in
class Latest {
  constructor() {
    this.byHour = new Map();
  }
  offer(hour, at, value) {
    const held = this.byHour.get(hour);
    if (held === undefined || at > held.at) this.byHour.set(hour, { at, value });
  }
  at(hour) {
    return this.byHour.get(hour)?.value;
  }
  get size() {
    return this.byHour.size;
  }
  values() {
    return [...this.byHour.values()].map(({ value }) => value);
  }
}

function runsOf(sortedNumbers) {
  const runs = [];
  for (const n of sortedNumbers) {
    const run = runs.at(-1);
    if (run !== undefined && run[1] >= n - 1) run[1] = n;
    else runs.push([n, n]);
  }
  return runs;
}

/** The day's summary (Interfaces §C) from the probe's line files in `dir` and the daemons' heap owners. */
export async function reduceDay(dir, heapByRole = {}) {
  const files = readdirSync(dir).flatMap((name) => {
    const match = LINE_FILE.exec(name);
    if (!match || !lstatSync(join(dir, name)).isFile()) return [];
    return [{ role: match[1], pid: Number(match[2]), path: join(dir, name) }];
  });
  const starts = files.map(({ path }) => firstAt(path)).filter((at) => typeof at === 'number');
  if (starts.length === 0) return { kind: 'maws-load-day', version: 2, unavailable: 'no probe line was read' };
  const origin = Math.min(...starts);
  let last = origin;
  const hourOf = (at) => Math.floor((at - origin) / HOUR_MS);
  const minuteOf = (at) => Math.floor((at - origin) / MINUTE_MS);
  const each = (make) => Object.fromEntries(ROLES.map((role) => [role, make()]));
  const processes = each(() => 0);
  const reported = each(() => new Set()); // hours in which the role wrote a line
  const heap = each(() => new Latest());
  const cpu = each(() => new Map()); // hour → seconds
  const cpuSpan = each(() => 0); // ms between the lines the CPU seconds were measured over
  const loop = each(() => ({ p99: [], max: 0 }));
  const gauges = each(() => new Latest());
  const counters = each(() => new Map()); // name → { n, bytes }
  const app = { main: new Latest(), 'render-host': new Latest() };
  const hist = new Map(); // name → buckets grown
  const footprint = new Latest(); // mawsd's machine readings, a failed one as { failed: true }
  const footprintRead = new Latest(); // the same, those that read a process
  const footprintFailed = new Map(); // hour → readings that read no process
  const pressure = new Map(); // minute → level
  let machineSeen = false;
  const engines = new Latest();
  const treeOf = new Map(); // a session host's pid → its tree's number, by first appearance in time
  const share = { all: [0, 0], three: [0, 0] }; // children, whole trees
  let resumes = [];
  let engineHostSeen = false;
  const extensionSpans = new Map(); // a pid main marked as an extension's → [first, last] at
  const views = []; // main's views.loaded: [at, value]
  const appReadings = []; // mawsd's readings of app processes: { at, entries: Map pid → KiB or null }
  const engineLines = []; // [at, hour, engines], numbered in time order below
  for (const { role, path } of files) {
    processes[role] += 1;
    const seen = new Map(); // a cumulative value's last reading in this process's current arming, by key
    let run; // that arming (the line's `run`, load-probe.ts)
    let proc; // that process (the line's `proc`, its start)
    for await (const line of lines(path)) {
      // a successor that reused the pid is another process: nothing seen of the one before carries over, its CPU included
      if (Number.isFinite(line.proc)) {
        if (proc !== undefined && line.proc !== proc) seen.clear();
        proc = line.proc;
      }
      // a probe armed again in the process counts from zero: what was seen of the earlier arming goes, but not the CPU,
      // which is the process's own since it started
      if (typeof line.run === 'string' || Number.isInteger(line.run)) {
        if (run !== undefined && line.run !== run) for (const key of [...seen.keys()]) if (key !== 'cpu' && key !== 'cpuAt') seen.delete(key);
        run = line.run;
      }
      last = Math.max(last, line.at);
      const hour = hourOf(line.at);
      reported[role].add(hour);
      if (typeof line.mem?.heapUsed === 'number') heap[role].offer(hour, line.at, line.mem.heapUsed);
      if (typeof line.cpu?.user === 'number' && typeof line.cpu?.system === 'number') {
        // cumulative since the process started: only what it used after its first line counts
        const total = line.cpu.user + line.cpu.system;
        const previous = seen.get('cpu');
        if (previous !== undefined) {
          cpu[role].set(hour, (cpu[role].get(hour) ?? 0) + Math.max(0, total - previous) / 1e6);
          cpuSpan[role] += line.at - seen.get('cpuAt');
        }
        seen.set('cpu', total);
        seen.set('cpuAt', line.at);
      }
      if (typeof line.loop?.p99 === 'number') {
        loop[role].p99.push(line.loop.p99);
        loop[role].max = Math.max(loop[role].max, numberOrNull(line.loop.max) ?? 0);
      }
      if (typeof line.gauges === 'object' && line.gauges !== null) {
        const named = {};
        for (const [name, value] of Object.entries(line.gauges)) if (typeof value === 'number') named[gaugeName(name)] = (named[gaugeName(name)] ?? 0) + value;
        gauges[role].offer(hour, line.at, named);
      }
      if (typeof line.counters === 'object' && line.counters !== null) {
        for (const [raw, value] of Object.entries(line.counters)) {
          if (typeof value?.n !== 'number') continue;
          // a series the line also keeps whole counts each delivery once there: its per-session twin would count it again
          const hash = raw.indexOf('#');
          if (hash !== -1 && line.counters[raw.slice(0, hash)] !== undefined) continue;
          const name = metricName(raw);
          const total = counters[role].get(name) ?? { n: 0, bytes: null };
          total.n += grown(value.n, seen.get(`n${raw}`));
          seen.set(`n${raw}`, value.n);
          if (typeof value.bytes === 'number') {
            total.bytes = (total.bytes ?? 0) + grown(value.bytes, seen.get(`b${raw}`));
            seen.set(`b${raw}`, value.bytes);
          }
          counters[role].set(name, total);
        }
      }
      if (Array.isArray(line.hist?.['rows.active'])) {
        const total = hist.get('rows.active') ?? new Array(BUCKET_LABELS.length).fill(0);
        line.hist['rows.active'].slice(0, BUCKET_LABELS.length).forEach((n, i) => {
          if (typeof n !== 'number') return;
          total[i] += grown(n, seen.get(`h${i}`));
          seen.set(`h${i}`, n);
        });
        hist.set('rows.active', total);
      }
      if (role === 'mawsd' && typeof line.machine === 'object' && line.machine !== null) {
        machineSeen = true;
        if (typeof line.machine.pressure === 'number') pressure.set(minuteOf(line.at), line.machine.pressure);
        if (Array.isArray(line.machine.processes)) {
          const roles = {};
          let unread = 0;
          const entries = new Map();
          for (const entry of line.machine.processes) {
            const name = footprintRole(entry?.role);
            if (name === null) continue;
            const kibs = numberOrNull(entry.footprintKiB);
            if (kibs !== null) roles[name] = (roles[name] ?? 0) + kibs;
            else unread += 1;
            if (name.startsWith('app.') && Number.isInteger(entry.pid)) entries.set(entry.pid, kibs);
          }
          footprint.offer(hour, line.at, { roles, unread });
          footprintRead.offer(hour, line.at, { roles, unread });
          appReadings.push({ at: line.at, entries });
        } else {
          // a reading that read no process stays in its hour, so an earlier one is never taken for the latest
          footprint.offer(hour, line.at, { failed: true });
          footprintFailed.set(hour, (footprintFailed.get(hour) ?? 0) + 1);
        }
      }
      if (role === 'engine-host') {
        engineHostSeen = true;
        if (Array.isArray(line.engines)) engineLines.push([line.at, hour, line.engines.filter((entry) => typeof entry === 'object' && entry !== null)]);
        if (Array.isArray(line.resumes)) resumes = resumes.concat(line.resumes.filter((entry) => typeof entry?.ms === 'number').map((entry) => ({ at: line.at, ms: entry.ms, sizeMiB: numberOrNull(entry.sizeMiB) })));
      }
      if ((role === 'main' || role === 'render-host') && Array.isArray(line.app)) {
        const types = {};
        for (const entry of line.app) {
          const one = (types[appType(entry?.type)] ??= { count: 0, workingSetKiB: 0 });
          one.count += 1;
          one.workingSetKiB += numberOrNull(entry?.workingSetKiB) ?? 0;
          if (role === 'main' && entry?.ext === true && Number.isInteger(entry.pid)) {
            const span = extensionSpans.get(entry.pid);
            extensionSpans.set(entry.pid, span === undefined ? [line.at, line.at] : [Math.min(span[0], line.at), Math.max(span[1], line.at)]);
          }
        }
        app[role].offer(hour, line.at, types);
      }
      if (role === 'main' && typeof line.gauges?.['views.loaded'] === 'number') views.push([line.at, line.gauges['views.loaded']]);
    }
  }
  // the engine trees, numbered by their session host's first appearance in time
  engineLines.sort((a, b) => a[0] - b[0]);
  for (const [at, hour, entries] of engineLines) {
    const trees = entries.map((entry) => {
      const host = Number.isInteger(entry.hostPid) ? entry.hostPid : null;
      if (host !== null && !treeOf.has(host)) treeOf.set(host, treeOf.size + 1);
      return { tree: host === null ? null : treeOf.get(host), engineKiB: numberOrNull(entry.rssKiB), childrenKiB: numberOrNull(entry.childrenKiB) };
    });
    engines.offer(hour, at, trees);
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
  const hours = Math.max(1, hourOf(last) + 1);
  const coveredHours = round((last - origin) / HOUR_MS);
  const minutes = Math.max(1, (last - origin) / MINUTE_MS);
  const perHourOf = Math.max(coveredHours, 1 / 60);
  const hourList = Array.from({ length: hours }, (_, hour) => hour);
  const present = ROLES.filter((role) => processes[role] > 0);
  const allCounters = new Map();
  for (const role of ROLES) for (const [name, value] of counters[role]) {
    const total = allCounters.get(name) ?? { n: 0, bytes: null };
    total.n += value.n;
    if (value.bytes !== null) total.bytes = (total.bytes ?? 0) + value.bytes;
    allCounters.set(name, total);
  }
  const counter = (name) => allCounters.get(name) ?? { n: 0, bytes: null };
  const summary = { kind: 'maws-load-day', version: 2, hours: coveredHours, processes };

  // which roles reported over which hours: a stretch with mawsd and no main is a daemon-only one (the app quit)
  summary.reported = { note: 'hours, counted from the first line, in which each role wrote a line, as runs [from, to]; mawsd with no main is a stretch with the app quit', byRole: Object.fromEntries(ROLES.map((role) => [role, runsOf([...reported[role]].sort((a, b) => a - b))])) };

  summary.footprint = !machineSeen
    ? { unavailable: 'no machine reading from mawsd' }
    : { ...(footprintRead.size === 0 && { unavailable: 'the probe read no footprint' }), unit: 'KiB', note: 'each hour: the latest reading in it, unavailable when that reading read no process; failedReadings: the hour\'s readings that read no process; engines are under engines', byHour: hourList.map((hour) => {
        const reading = footprint.at(hour);
        const failed = footprintFailed.get(hour) ?? 0;
        const more = failed > 0 ? { failedReadings: failed } : {};
        if (reading === undefined) return { hour, unavailable: 'no reading this hour' };
        if (reading.failed) return { hour, unavailable: 'footprint read no process at the hour\u2019s latest reading', ...more };
        return { hour, total: Object.values(reading.roles).reduce((sum, n) => sum + n, 0), unread: reading.unread, roles: reading.roles, ...more };
      }) };

  summary.heap = { unit: 'KiB', note: 'heap used; each hour: the latest line of the role in it', byRole: Object.fromEntries(present.map((role) => [role, hourList.map((hour) => {
    const used = heap[role].at(hour);
    return used === undefined ? null : kib(used);
  })])) };

  summary.cpu = { unit: 'CPU seconds', note: 'used after each process\'s first line; perHour: the day\'s total over its hours, null when no interval was measured (no process of the role wrote a second line); measuredHours: the intervals between lines that total covers', byRole: Object.fromEntries(present.map((role) => [role, { perHour: cpuSpan[role] === 0 ? null : round([...cpu[role].values()].reduce((sum, n) => sum + n, 0) / perHourOf), measuredHours: round(cpuSpan[role] / HOUR_MS, 3), byHour: hourList.map((hour) => (cpu[role].has(hour) ? round(cpu[role].get(hour)) : null)) }])) };

  summary.loop = { unit: 'ms', byRole: Object.fromEntries(ROLES.filter((role) => loop[role].p99.length > 0).map((role) => [role, { p99Median: median(loop[role].p99), max: loop[role].max }])) };

  summary.engines = !engineHostSeen
    ? { unavailable: 'no engine host line was read' }
    : {
        unit: 'KiB resident (the engine host\'s own process sample)',
        trees: treeOf.size,
        childrenShare: share.all[1] === 0 ? null : round(share.all[0] / share.all[1], 3),
        childrenShareAtThreeOrMoreLive: share.three[1] === 0 ? null : round(share.three[0] / share.three[1], 3),
        byHour: hourList.map((hour) => {
          const trees = engines.at(hour);
          return trees === undefined ? { hour, unavailable: 'no line this hour' } : { hour, live: trees.length, trees };
        }),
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

  summary.largeFrames = !engineHostSeen ? { unavailable: 'no engine host line was read' } : { note: 'inbound engine frames over 256 KiB', total: counter('frames.large').n, perHour: round(counter('frames.large').n / perHourOf), kibPerHour: round(kib(counter('frames.large').bytes ?? 0) / perHourOf) };

  const spawns = [...allCounters].filter(([name]) => name.startsWith('spawn.') && !name.endsWith('.ms'));
  summary.spawns = { unit: 'per minute', byForm: Object.fromEntries(spawns.map(([name, value]) => [name.slice('spawn.'.length), { perMinute: round(value.n / minutes, 3), ...(allCounters.has(`${name}.ms`) && { msEach: value.n === 0 ? null : round(counter(`${name}.ms`).n / value.n, 1) }) }])) };

  summary.resumes = !engineHostSeen ? { unavailable: 'no engine host line was read' } : { note: 'milliseconds from start to ready; the transcript\'s size as a doubling bucket in MiB', list: resumes.sort((a, b) => a.at - b.at).map(({ ms, sizeMiB }) => ({ ms, sizeMiB })) };

  summary.heapByOwner = Object.fromEntries(DAEMONS.map((role) => [role, heapByRole[role] ?? { unavailable: 'no heap snapshot' }]));

  summary.app = app.main.size + app['render-host'].size === 0 ? { unavailable: 'no app line from main or the render host' } : { unit: 'KiB working set', note: 'each hour: the latest line of main and of the render host in it', byHour: hourList.map((hour) => {
    const roles = Object.fromEntries(['main', 'render-host'].filter((role) => app[role].at(hour) !== undefined).map((role) => [role, app[role].at(hour)]));
    return Object.keys(roles).length === 0 ? { hour, unavailable: 'no line this hour' } : { hour, ...roles };
  }) };

  summary.extensions = processes.main === 0 ? { unavailable: 'no line from main' } : !machineSeen ? { unavailable: 'no machine reading from mawsd' } : extensionReading(extensionSpans, views, appReadings);

  summary.gauges = Object.fromEntries(ROLES.filter((role) => gauges[role].size > 0).map((role) => [role, hourList.map((hour) => gauges[role].at(hour) ?? null)]));

  summary.pressure = !machineSeen
    ? { unavailable: 'no machine reading from mawsd' }
    : pressure.size === 0
      ? { unavailable: 'the machine readings carry no pressure level' }
      : { note: 'the memory-pressure level by minute from the first line (1 normal, 2 warning, 4 critical), as runs [from, to, level]; minutes with no reading are left out', minutesByLevel: countBy([...pressure.values()]), runs: levelRuns(pressure) };

  summary.counters = { unit: 'per minute, the day\'s total over its minutes', byRole: Object.fromEntries(ROLES.filter((role) => counters[role].size > 0).map((role) => [role, Object.fromEntries([...counters[role]].sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => [name, { perMinute: round(value.n / minutes, 3), ...(value.bytes !== null && { kibPerMinute: round(kib(value.bytes) / minutes, 1) }) }]))])) };

  const footprintValues = footprintRead.values(); // each hour's latest reading that read a process
  const footprintRoles = new Set(footprintValues.flatMap(({ roles }) => Object.keys(roles)));
  const meanFootprint = (role) => {
    const values = footprintValues.map(({ roles }) => roles[role]).filter((n) => typeof n === 'number');
    return values.length === 0 ? null : Math.round(values.reduce((sum, n) => sum + n, 0) / values.length);
  };
  // the engines' mean over the hourly readings that read every live tree: one with a tree unread is a partial sum, left out
  // and counted apart (readings against complete)
  const engineReadings = engines.values();
  const completeEngines = engineReadings.filter((trees) => trees.every(({ engineKiB, childrenKiB }) => engineKiB !== null && childrenKiB !== null)).map((trees) => trees.reduce((sum, { engineKiB, childrenKiB }) => sum + engineKiB + childrenKiB, 0));
  const enginesRanked = engineReadings.length === 0 ? [] : [{ role: 'engines (resident)', meanKiB: completeEngines.length === 0 ? null : Math.round(completeEngines.reduce((sum, n) => sum + n, 0) / completeEngines.length), cpuPerHour: null, readings: engineReadings.length, complete: completeEngines.length }];
  summary.ranked = [...[...footprintRoles].map((role) => ({ role, meanKiB: meanFootprint(role), cpuPerHour: summary.cpu.byRole[role]?.perHour ?? null })), ...enginesRanked].sort((a, b) => (b.meanKiB ?? 0) - (a.meanKiB ?? 0));
  return summary;
}

// Design §9's live floor: the footprint of the app processes main marked as hosting an extension, at each machine
// reading (a pid counts from main's first line naming it to its last, give or take a minute, since mawsd reads main's
// last line), in total and over the readings when main's views.loaded gauge last read 0 (no browser tab loaded). A
// marked process the reading names with no footprint, or does not name inside its span, is an unread sample, never 0.
function extensionReading(spans, views, readings) {
  const note = 'physical footprint of the app processes main marked as hosting an extension (a background page, or a page at a chrome-extension:// URL), at each machine reading; a floor: an extension whose background is a Manifest V3 service worker alone has no page, and is counted only while one of its pages is open. noTabLoaded: the readings while no browser tab was loaded';
  if (spans.size === 0) return { note, processes: 0, unavailable: 'main marked no extension process' };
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
  const group = () => ({ readings: 0, measured: [], partial: [], samplesRead: 0, samplesUnread: 0 });
  const all = group();
  const noTab = group();
  for (const { at, entries } of readings) {
    let total = 0;
    let read = 0;
    let unread = 0;
    for (const [pid, [from, to]] of spans) {
      const named = entries.has(pid);
      if (named && at >= from - MINUTE_MS && at <= to + MINUTE_MS) {
        const footprintKiB = entries.get(pid);
        if (footprintKiB === null) unread += 1;
        else {
          total += footprintKiB;
          read += 1;
        }
      } else if (!named && at >= from && at <= to) unread += 1;
    }
    if (read + unread === 0) continue;
    for (const into of viewsAt(at) === 0 ? [all, noTab] : [all]) {
      into.readings += 1;
      into.samplesRead += read;
      into.samplesUnread += unread;
      if (unread === 0) into.measured.push(total);
      else if (read > 0) into.partial.push(total);
    }
  }
  const stats = (totals) => ({ readings: totals.length, meanKiB: Math.round(totals.reduce((sum, n) => sum + n, 0) / totals.length), maxKiB: Math.max(...totals) });
  // a reading with every marked process read is measured; one with some unread sums only what was read, and is kept apart
  const summarized = ({ readings: count, measured, partial, samplesRead, samplesUnread }) => {
    if (count === 0) return { readings: 0, unavailable: 'no reading named a marked process' };
    if (samplesRead === 0) return { readings: count, samplesRead, samplesUnread, unavailable: 'no marked process was read' };
    return {
      readings: count,
      samplesRead,
      samplesUnread,
      measured: measured.length === 0 ? { readings: 0, unavailable: 'no reading had every marked process read' } : stats(measured),
      ...(partial.length > 0 && { partial: { ...stats(partial), note: 'readings with a marked process unread: the sum of those read, a lower bound' } }),
    };
  };
  return { unit: 'KiB', note, processes: spans.size, ...summarized(all), noTabLoaded: summarized(noTab) };
}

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

function levelRuns(byMinute) {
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

// A new request file for `role`, made only by this call (never through a symlink); answers its modification time
function request(dir, role) {
  const path = join(dir, `snapshot-request-${role}`);
  try {
    unlinkSync(path); // an earlier request nobody served: this one replaces it
  } catch {
    // none
  }
  return writeNew(path, '').mtimeMs;
}

// A snapshot of `target` written after its request: a new name, a regular file of this user's, no older than the request
function snapshotOf(dir, { role, pid, before: existing, requestedAt }) {
  for (const name of readdirSync(dir)) {
    const match = SNAPSHOT.exec(name);
    if (!match || match[1] !== role || Number(match[2]) !== pid || existing.has(name)) continue;
    const stat = lstatSync(join(dir, name));
    if (stat.isFile() && stat.uid === process.getuid() && stat.mtimeMs >= requestedAt) return join(dir, name);
  }
  return null;
}

// After the switch file is removed, every probe it started stops at its next period, and one that read it just before
// stops before it arms (M0). Waits until each line file in `dir`, one appearing meanwhile too, has been unchanged for
// STILL_MS, as this process sees its size; answers the names of those still changing STOP_WAIT_MS after the removal.
async function stillLines(deps, dir) {
  const removedAt = deps.now();
  const seen = new Map(); // name → { size, changedAt }
  for (;;) {
    const now = deps.now();
    for (const name of probeFiles(dir).filter((one) => LINE_FILE.test(one))) {
      let size;
      try {
        size = lstatSync(join(dir, name)).size;
      } catch {
        continue; // gone meanwhile
      }
      const was = seen.get(name);
      if (was === undefined || was.size !== size) seen.set(name, { size, changedAt: now });
    }
    const changing = [...seen].filter(([, { changedAt }]) => now - changedAt < STILL_MS).map(([name]) => name);
    if (changing.length === 0 || now >= removedAt + STOP_WAIT_MS) return changing;
    await deps.sleep(1_000);
  }
}

/**
 * Asks each daemon for a heap snapshot, stops the probe, reduces the day, deletes the raw files and prints the summary.
 * A line file still written to after the stop is an error: the summary is printed, and the raw files are kept.
 */
export async function summarize(options, deps) {
  const { profile } = options;
  const current = readSwitch(profile);
  const dir = options.dir ?? current?.dir ?? join(profile, 'load-day');
  const problem = privateDirProblem(dir);
  if (problem !== null) {
    deps.out(`load-day summarize: refused, nothing read or deleted. ${dir} ${problem}.\n`);
    return 1;
  }
  const files = probeFiles(dir).filter((name) => LINE_FILE.test(name));
  if (files.length === 0) {
    deps.out(`load-day summarize: no reading in ${dir}\n`);
    return 1;
  }
  const identities = identitiesOf(deps, profile);
  const verified = identities.length === 0 ? [] : probeCheck(identities, deps.lsof(identities.map(({ pid }) => pid))).filter(({ problem: why }) => why === null);
  // the snapshots, from the daemons whose current process reports into this directory, while the probe is still on
  const live = current !== null && current.dir === dir && current.until > deps.now();
  const asked = (live ? verified.filter(({ role, pid }) => DAEMONS.includes(role) && files.includes(`${role}-${pid}.jsonl`)) : []).map((target) => {
    const existing = new Set(readdirSync(dir));
    return { ...target, before: existing, requestedAt: request(dir, target.role) };
  });
  const snapshots = {};
  const departed = new Set();
  const deadline = deps.now() + (options.snapshotWaitMs ?? 600_000);
  let waiting = asked;
  if (asked.length > 0) deps.log(`load-day summarize: waiting for a heap snapshot of ${asked.map(({ role }) => role).join(', ')}`);
  for (let pass = 0; ; pass += 1) {
    waiting = waiting.filter((target) => {
      const path = snapshotOf(dir, target);
      if (path !== null) snapshots[target.role] = path;
      return path === null;
    });
    if (waiting.length > 0 && pass % 5 === 4) {
      // a daemon that left will write nothing more: stop waiting for it
      const now = identitiesOf(deps, profile);
      for (const target of waiting) if (!now.some((one) => sameProcess(one, target))) departed.add(target.role);
      waiting = waiting.filter(({ role }) => !departed.has(role));
    }
    if (waiting.length === 0 || deps.now() >= deadline) break;
    await deps.sleep(1_000);
  }
  // the probe stopped: the switch file gone, and every line file still
  if (current !== null && current.dir === dir) unlinkSync(join(profile, SWITCH_FILE));
  const writing = await stillLines(deps, dir);
  const declared = new Set();
  for (const asar of new Set(verified.map((one) => one.asar).filter((path) => path !== null))) for (const name of declaredNames(asar)) declared.add(name);
  const names = vettedNames(declared);
  const heapByRole = {};
  for (const role of DAEMONS) {
    if (snapshots[role] !== undefined) {
      deps.log(`load-day summarize: reading ${role}'s heap snapshot`);
      heapByRole[role] = await heapOwners(snapshots[role], { names });
    } else if (departed.has(role)) heapByRole[role] = { unavailable: 'it left before its snapshot arrived' };
    else if (asked.some((one) => one.role === role)) heapByRole[role] = { unavailable: 'its snapshot did not arrive in time' };
    else heapByRole[role] = { unavailable: live ? 'not running' : 'the probe had stopped before summarize' };
  }
  const summary = await reduceDay(dir, heapByRole);
  if (writing.length > 0) {
    for (const name of writing) {
      const [, role, pid] = LINE_FILE.exec(name);
      deps.log(`load-day summarize: error: ${role} (pid ${pid}) still writes ${STOP_WAIT_MS / 1_000} s after the switch file's removal; its probe has not stopped; to stop it, ${RESTART[role]}`);
    }
    deps.log(`load-day summarize: the raw files are kept in ${dir}: delete it once nothing writes there`);
    deps.out(`${JSON.stringify(summary, null, 2)}\n`);
    return 1;
  }
  for (const name of probeFiles(dir)) unlinkSync(join(dir, name)); // unlink removes a name, never what a link points at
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
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } });
  } catch (error) {
    return typeof error?.stdout === 'string' ? error.stdout : ''; // lsof and footprint exit non-zero when a pid is gone; what they printed stands
  }
};

export const systemDeps = {
  ps: () => tool('/bin/ps', ['-axww', '-o', 'pid=,ppid=,lstart=,args=']),
  lsof: (pids) => (pids.length === 0 ? '' : tool('/usr/sbin/lsof', ['-w', '-n', '-P', '-a', '-p', pids.join(','), '-Fpfin'])),
  caught: (pids) => caughtMasks(pids),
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

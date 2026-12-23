// The load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): a Node-side MAWS
// process (main, mawsd, the engine host, the pty host, the render host) reports itself to a file. Off unless switched
// on, and it adds no IPC name and no wire entry (the spec's DL-5).
//
// Two switches. A test launch sets MAWS_LOAD_PROBE_DIR (and MAWS_LOAD_PROBE_MS, the period); the daemons inherit it from
// the app that starts them. A real profile, whose daemons launchd starts with an environment of its own, is switched by
// `<the profile's data directory>/load-probe.json`, `{ "dir": <absolute>, "until": <ms since epoch> }`, at most
// SWITCH_MAX_AHEAD_MS ahead: read at the start, and again on SIGUSR2 by a process already running (no timer watches for
// it while off). The probe's SIGUSR2 listener is one beside any other (mawsd's e2e report, the spine's idle reading) and
// does nothing else: the file read again starts the probe, moves its expiry, or stops it when the file is gone or no
// longer valid, so a signal sent for another reason changes nothing. A probe the file started reads it again at every
// period, before its line, and once more right after it opens its line file, before it arms: gone, changed or past its
// expiry, the probe stops and writes nothing more, so removing the file stops every probe it started with no signal,
// even one that read it just before the removal. A probe past its expiry stops and writes nothing more.
//
// While on, every period it appends one line to `<dir>/<role>-<pid>.jsonl` (synchronously: a line is small, and an
// asynchronous write would be I/O in flight for the idle collector), its `proc` the process's start and its `run` this
// arming, `<proc>:<n>` (a probe stopped and started again, or a successor that reused the pid, appends to the same file
// with counters from zero), and serves a request file found
// then: `<dir>/snapshot-request-<role>` a heap snapshot, `<dir>/profile-request-<role>` 30 s of CPU profile,
// `<dir>/memory-request-<role>` a memory reading (files, not a signal: the hosts run with --disable-sigusr1), and
// `<dir>/<name>-request-<role>` for a name a process's own code registered (`onProbeRequest`). A CPU
// profile or a memory reading belongs to the probe that started it: a stop or an expiry ends it, and nothing is written
// once the probe is gone or past its expiry. The directory is the owner's alone:
// one the probe makes is 0700, and an existing one is taken only if it is already this user's 0700 directory and not a
// symlink, else refused untouched; on macOS either is refused if it carries an ACL entry. The switch file is read only
// as this user's own regular file of a few KiB, never through a symlink and never blocking on a named pipe. Every file
// is opened without following a symlink and is 0600. An artifact is written to a new `<name>.partial` and published
// under its name only once whole, never over a file already there; a snapshot or profile the probe stops or expires
// under is deleted, so a reader never meets a part of one.
//
// A memory reading (MAWS #1048: what V8's own statistics count beside the process's footprint, and what its last-resort
// collection gives back) is three readings, each `process.memoryUsage()` with V8's heap, space and code statistics whole:
// one before V8's last-resort collection (timed), one right after it, and one MEMORY_LATE_MS later, since V8 releases
// some pages on a background task; published after the last as `<role>-<pid>-<n>.memory.json`. A request file may hold
// an id (MEMORY_REQUEST_ID), which names the reading `<role>-<pid>-<n>.<id>.memory.json` and is its body's `request`, so
// its asker tells its reply from one to an older request, and a probe armed again, its count back at one, publishes
// beside its earlier readings. Nothing else that forces a collection is served while one is under way: a snapshot
// request (a snapshot collects first) and another memory request wait for it.
//
// mawsd's line adds, about once a minute, the `machine` field: every MAWS process by role with its physical footprint,
// and the memory pressure (./footprint.ts reads them; this file schedules and publishes).
//
// Off, the probe loads nothing it would only need on (acceptance 14's idle bound): `node:perf_hooks` and the global
// `performance` are asked for when it arms, `node:inspector` when a CPU profile is requested, `node:vm` when a memory
// reading is (its collection's gc, made here as ../host/idle-collect.ts makes it: importing that module would bring its
// `node:vm` to the start of main and the render host, which run no idle collector). Builtins, through
// process.getBuiltinModule rather than a deferred import(), which the guarded-entry rule refuses for anything but a chunk
// beside the entry (test/support/guarded-entry.ts).
import { execFileSync } from 'node:child_process';
import { chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, rmdirSync, unlinkSync, writeFileSync, writeSync, type Stats } from 'node:fs';
import type { Session } from 'node:inspector';
import { isAbsolute, join } from 'node:path';
import type { monitorEventLoopDelay } from 'node:perf_hooks';
import { getHeapCodeStatistics, getHeapSnapshot, getHeapSpaceStatistics, getHeapStatistics, setFlagsFromString } from 'node:v8';
import { gauge, holdProbe, lineField, readProbe, type LoadProbeRole } from './counters';
import { FOOTPRINT_TOOL, sampleMachine } from './footprint';

export * from './counters';

export const SWITCH_FILE = 'load-probe.json';
export const SWITCH_MAX_AHEAD_MS = 26 * 3_600_000;
export const PROBE_PERIOD_MS = 5_000;
export const PROFILE_MS = 30_000;
export const MACHINE_MS = 60_000;
export const MEMORY_LATE_MS = 10_000; // a memory reading's last reading, after its collection
export const MEMORY_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/; // what a memory request's file may hold (its text, trimmed)
export const SWITCH_MAX_BYTES = 4_096; // the switch file is a line of JSON: anything longer is not one

export interface LoadProbeOptions {
  env?: Record<string, string | undefined>; // default process.env
  profileDir?: string; // the profile's data directory; default the environment's MAWS_USER_DATA (main passes its userData)
  profileMs?: number; // a requested CPU profile's length; default PROFILE_MS
  machineMs?: number; // mawsd's machine reading's period; default MACHINE_MS
  platform?: NodeJS.Platform; // default process.platform (tests)
  footprintTool?: string; // default FOOTPRINT_TOOL (tests)
  psTool?: string; // the machine reading's start-time reader; default footprint.ts's PS_TOOL (tests)
  memoryLateMs?: number; // a memory reading's last reading, after its collection; default MEMORY_LATE_MS
  memoryCollect?: () => void; // a memory reading's collection; default V8's last-resort collection (tests)
}

interface Config {
  role: LoadProbeRole;
  env: Record<string, string | undefined>;
  profileDir: string | null;
  periodMs: number;
  profileMs: number;
  machineMs: number;
  platform: NodeJS.Platform;
  footprintTool: string;
  psTool?: string;
  memoryLateMs: number;
  memoryCollect?: () => void;
}

interface Capture {
  session: Session;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Running {
  source: 'env' | 'file';
  dir: string;
  until: number | null; // the switch file's expiry; null under the environment
  fd: number; // the line file, opened once
  timer: ReturnType<typeof setInterval>;
  loop: LoopHistogram | null;
  release: () => void;
  run: string; // `<process start>:<arming>`, on each line: its counters start from zero with it
  served: number; // artifacts begun, numbering the next
  capture: Capture | null; // the CPU profile under way
  memory: ReturnType<typeof setTimeout> | null; // the memory reading under way: its last reading's timer
  machineAt: number; // when mawsd's machine reading last started
  machine: unknown; // mawsd's last machine reading, not yet in a line
}

type LoopHistogram = ReturnType<typeof monitorEventLoopDelay>;

let config: Config | null = null;
let running: Running | null = null;
let listening = false;
let armings = 0; // numbers each arming in this process
// The process's start (ms since the epoch): a line's `proc`, and the head of its `run`, so a replacement that reuses
// the pid and appends to the same file is told apart from the process before it. Read at the first arming (see above).
let startedAt: number | null = null;
const processStart = (): number => (startedAt ??= Math.round(performance.timeOrigin));

gauge('timers', () => process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length);
lineField('machine', () => {
  if (running === null) return undefined;
  const taken = running.machine;
  running.machine = undefined;
  return taken;
});

/** Nothing unless switched on (see above). Installs the SIGUSR2 listener either way, so a switch file can start it later. */
export function startLoadProbe(role: LoadProbeRole, options: LoadProbeOptions = {}): void {
  stopRunning();
  const env = options.env ?? process.env;
  const period = Number(env.MAWS_LOAD_PROBE_MS);
  config = {
    role,
    env,
    profileDir: options.profileDir ?? env.MAWS_USER_DATA ?? null,
    periodMs: Number.isInteger(period) && period > 0 ? period : PROBE_PERIOD_MS,
    profileMs: options.profileMs ?? PROFILE_MS,
    machineMs: options.machineMs ?? MACHINE_MS,
    platform: options.platform ?? process.platform,
    footprintTool: options.footprintTool ?? FOOTPRINT_TOOL,
    ...(options.psTool !== undefined && { psTool: options.psTool }),
    memoryLateMs: options.memoryLateMs ?? MEMORY_LATE_MS,
    ...(options.memoryCollect !== undefined && { memoryCollect: options.memoryCollect }),
  };
  if (!listening) {
    process.on('SIGUSR2', reread);
    listening = true;
  }
  const dir = env.MAWS_LOAD_PROBE_DIR;
  if (dir && isAbsolute(dir)) start(dir, null, 'env');
  else reread();
}

/** Stops the probe and its listener (tests; a process's own probe runs until it exits or expires). */
export function stopLoadProbe(): void {
  stopRunning();
  if (listening) process.removeListener('SIGUSR2', reread);
  listening = false;
  config = null;
}

// The switch file read again: started, its expiry moved, or stopped. A probe the environment switched on is left alone.
function reread(): void {
  if (config === null || running?.source === 'env') return;
  const wanted = readSwitch(config.profileDir, Date.now());
  if (wanted === null) return stopRunning();
  if (running !== null && running.dir === wanted.dir) {
    running.until = wanted.until;
    return;
  }
  stopRunning();
  start(wanted.dir, wanted.until, 'file');
}

// Whether the switch file still says what a probe was started under: there, unchanged and before its expiry
function switchHolds(dir: string, until: number | null, now = Date.now()): boolean {
  const wanted = readSwitch(config?.profileDir ?? null, now);
  return wanted !== null && wanted.dir === dir && wanted.until === until;
}

function readSwitch(profileDir: string | null, now: number): { dir: string; until: number } | null {
  if (profileDir === null) return null;
  const text = readOwnText(join(profileDir, SWITCH_FILE), SWITCH_MAX_BYTES);
  if (text === null) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null; // not JSON
  }
  const { dir, until } = (typeof body === 'object' && body !== null ? body : {}) as { dir?: unknown; until?: unknown };
  if (typeof dir !== 'string' || !isAbsolute(dir) || typeof until !== 'number') return null;
  return until > now && until <= now + SWITCH_MAX_AHEAD_MS ? { dir, until } : null;
}

// A file's text (the switch file's, a memory request's), read only as this user's own regular file of at most `maxBytes`:
// opened without following a symlink and without blocking (a named pipe there would otherwise hold the process's start
// until a writer came), and read with a bound. Null for anything else, or none.
function readOwnText(path: string, maxBytes: number): string | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (process.getuid !== undefined && stat.uid !== process.getuid()) || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(maxBytes + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return read > maxBytes ? null : buffer.subarray(0, read).toString('utf8');
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Whether `ls -lde` lists an ACL on what it shows: a `+` after the mode, or an entry line (`<n>: …`). */
export function aclListed(lsText: string): boolean {
  const [head = '', ...entries] = lsText.split('\n');
  return /^\S{10}\+/.test(head) || entries.some((line) => /^\s*\d+:\s/.test(line));
}

// macOS: whether `dir` carries an ACL entry (one granting another account a read would pass the 0700 test, and a file
// made in it could inherit the grant). Node has no reader of ACLs, so `ls` prints them; one it cannot list counts as one.
// Read only as a probe starts, and only on macOS: the system the process runs on, never the footprint reader's
// platform option, which tests set to drive that reader.
function hasAcl(dir: string): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    return aclListed(execFileSync('/bin/ls', ['-lde', dir], { encoding: 'utf8', env: { LC_ALL: 'C' }, timeout: 5_000 }));
  } catch {
    return true;
  }
}

// The output directory, the owner's alone. One the probe makes is made 0700. One that exists is taken only as it is: a
// directory, not a symlink, this user's, and 0700; anything else is refused and left unchanged. Answers whether it was
// `made` now or `taken` as it was, or null when refused.
function privateDir(dir: string): 'made' | 'taken' | null {
  const ours = (stat: Stats) => stat.isDirectory() && (process.getuid === undefined || stat.uid === process.getuid()) && (stat.mode & 0o777) === 0o700 && !hasAcl(dir);
  try {
    return ours(lstatSync(dir)) ? 'taken' : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700); // the probe's own, made just now: the umask may have narrowed it
    if (ours(lstatSync(dir))) return 'made';
    rmdirSync(dir); // an ACL it inherited: refused, and taken back
    return null;
  } catch {
    return null;
  }
}

// Every file the probe makes is opened without following a symlink at its path, and is 0600. An artifact (a snapshot, a
// profile) is a new file, never an existing one; the line file may exist, as this process's own regular file.
const NEW_FILE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const LINE_FILE = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;

function openLineFile(path: string): number | null {
  let fd: number;
  try {
    fd = openSync(path, LINE_FILE, 0o600);
  } catch {
    return null; // a symlink there, or nowhere to write
  }
  const stat = fstatSync(fd);
  if (!stat.isFile() || (process.getuid !== undefined && stat.uid !== process.getuid())) {
    closeSync(fd);
    return null;
  }
  fchmodSync(fd, 0o600);
  return fd;
}

function start(dir: string, until: number | null, source: Running['source']): void {
  const { role, periodMs } = config!;
  const found = privateDir(dir);
  if (found === null) return;
  const path = join(dir, `${role}-${process.pid}.jsonl`);
  const fd = openLineFile(path);
  if (fd === null) return;
  // The switch file may have gone since it was read (summarize removed it, and read the directory): nothing is armed,
  // and what this start made is taken back
  if (source === 'file' && !switchHolds(dir, until)) {
    const empty = fstatSync(fd).size === 0;
    closeSync(fd);
    try {
      if (empty) unlinkSync(path);
      if (found === 'made') rmdirSync(dir);
    } catch {
      // something else in it now: left as it is
    }
    return;
  }
  let loop: LoopHistogram | null;
  try {
    loop = process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({ resolution: 10 });
    loop.enable();
  } catch {
    loop = null; // a runtime without it reports no delay
  }
  const timer = setInterval(tick, periodMs);
  timer.unref();
  running = { source, dir, until, fd, timer, loop, release: holdProbe(source === 'file' ? 'ordinal' : 'id'), run: `${processStart()}:${++armings}`, served: 0, capture: null, memory: null, machineAt: -Infinity, machine: undefined };
}

function stopRunning(): void {
  const probe = running;
  if (probe === null) return;
  running = null;
  clearInterval(probe.timer);
  probe.loop?.disable();
  endCapture(probe);
  if (probe.memory !== null) clearTimeout(probe.memory);
  probe.release();
  closeSync(probe.fd);
}

// Whether `probe` is still the running one and before its expiry: what any write it started rechecks first
const current = (probe: Running): boolean => running === probe && (probe.until === null || Date.now() < probe.until);

const ms = (ns: number): number => (Number.isFinite(ns) ? Math.round(ns / 10_000) / 100 : 0);

function tick(): void {
  const probe = running;
  if (probe === null || config === null) return;
  const now = Date.now();
  if (probe.source === 'file' && !switchHolds(probe.dir, probe.until, now)) return stopRunning(); // gone, changed or expired
  const reading = readProbe(now);
  if (reading === null) return;
  const { rss, heapTotal, heapUsed, external, arrayBuffers } = process.memoryUsage();
  const loop = probe.loop;
  const delay = loop === null || loop.count === 0 ? { p50: 0, p99: 0, max: 0 } : { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) };
  loop?.reset();
  const line = {
    at: now,
    role: config.role,
    pid: process.pid,
    proc: processStart(),
    run: probe.run,
    mem: { rss, heapTotal, heapUsed, external, arrayBuffers },
    loop: delay,
    cpu: process.cpuUsage(),
    counters: reading.counters,
    gauges: reading.gauges,
    hist: reading.hist,
    ...reading.fields,
  };
  try {
    writeSync(probe.fd, `${JSON.stringify(line)}\n`);
  } catch {
    // a full or vanished directory loses the line, never the process
  }
  serveRequests(probe, config);
  if (config.role === 'mawsd' && now - probe.machineAt >= config.machineMs) {
    probe.machineAt = now;
    sampleMachine(probe.dir, config, (reading) => {
      if (running === probe) probe.machine = reading;
    });
  }
}

// A request file is claimed by removing it, so of two processes of one role only one serves it.
const claim = (path: string): boolean => {
  if (!existsSync(path)) return false;
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
};

// Request files a process's own code serves beside the probe's three (`onProbeRequest`), by name
const extraRequests = new Map<string, (text: string) => void>();
export const PROBE_REQUEST_MAX_BYTES = 256;

/**
 * Serves `<dir>/<name>-request-<role>` while the probe is on: found at a period, claimed as the others are (removed, so
 * of two processes of one role only one serves it), and `serve` given its text, trimmed (empty for a file longer than
 * PROBE_REQUEST_MAX_BYTES or not this user's own). A test seam's channel (the transcript index's eviction seam): no
 * name is registered unless a process's code asks for one. Answers the registration's undoing.
 */
export function onProbeRequest(name: string, serve: (text: string) => void): () => void {
  extraRequests.set(name, serve);
  return () => {
    if (extraRequests.get(name) === serve) extraRequests.delete(name);
  };
}

// A memory request claimed, with the id its file held (null for none, or for anything MEMORY_REQUEST_ID refuses); null
// when there is none to claim. Read before the claim: the process that removes it serves it.
function claimMemory(path: string): { id: string | null } | null {
  if (!existsSync(path)) return null;
  const text = (readOwnText(path, 256) ?? '').trim();
  return claim(path) ? { id: MEMORY_REQUEST_ID.test(text) ? text : null } : null;
}

function serveRequests(probe: Running, { role, profileMs, memoryLateMs, memoryCollect }: Config): void {
  const named = (extension: string) => join(probe.dir, `${role}-${process.pid}-${++probe.served}.${extension}`);
  // a memory reading first, and no snapshot while one is under way: a snapshot's own collection would land inside it
  const asked = probe.memory === null ? claimMemory(join(probe.dir, `memory-request-${role}`)) : null;
  if (asked !== null) memory(probe, role, asked.id, named(asked.id === null ? 'memory.json' : `${asked.id}.memory.json`), memoryLateMs, memoryCollect);
  if (probe.memory === null && claim(join(probe.dir, `snapshot-request-${role}`))) snapshot(probe, named('heapsnapshot'));
  if (probe.capture === null && claim(join(probe.dir, `profile-request-${role}`))) profile(probe, named('cpuprofile'), profileMs);
  for (const [name, serve] of extraRequests) {
    const path = join(probe.dir, `${name}-request-${role}`);
    if (!existsSync(path)) continue;
    const text = (readOwnText(path, PROBE_REQUEST_MAX_BYTES) ?? '').trim();
    if (!claim(path)) continue;
    try {
      serve(text);
    } catch (error) {
      console.error(`[load-probe] the ${name} request failed: ${error instanceof Error ? error.name : 'error'}`); // a name, never text
    }
  }
}

// An artifact being written: a new staging file, published whole under `path` or discarded (see the header)
interface Staged {
  fd: number;
  path: string;
  partial: string;
  settled: boolean;
}

function stage(path: string): Staged | null {
  const partial = `${path}.partial`;
  try {
    return { fd: openSync(partial, NEW_FILE, 0o600), path, partial, settled: false };
  } catch {
    return null; // something already at the staging name: nothing is written
  }
}

// Publishes `staged` under its name if `keep`, by a link, which fails rather than replace a file already there; the
// staging name is removed either way.
function settle(staged: Staged, keep: boolean): void {
  if (staged.settled) return;
  staged.settled = true;
  try {
    closeSync(staged.fd);
    if (keep) linkSync(staged.partial, staged.path);
  } catch {
    // unwritable, or the name taken meanwhile: nothing is published
  }
  try {
    unlinkSync(staged.partial);
  } catch {
    // already gone
  }
}

// A heap snapshot, taken at once if `probe` is current and published when its stream ends with `probe` still current
function snapshot(probe: Running, path: string): void {
  if (!current(probe)) return;
  const staged = stage(path);
  if (staged === null) return;
  try {
    const stream = getHeapSnapshot();
    const abandon = () => {
      stream.destroy();
      settle(staged, false);
    };
    stream.on('data', (chunk: Buffer) => {
      if (staged.settled) return;
      if (!current(probe)) return abandon();
      try {
        writeFileSync(staged.fd, chunk); // the whole chunk or a throw: a short write is never published
      } catch {
        abandon();
      }
    });
    stream.on('end', () => settle(staged, current(probe)));
    stream.on('error', () => settle(staged, false));
    stream.on('close', () => settle(staged, false)); // closed without its end: incomplete
  } catch {
    settle(staged, false);
  }
}

// A CPU profile of `length` ms, owned by `probe`: written only if `probe` is still running and before its expiry when it
// ends; a stop ends it first (endCapture).
function profile(probe: Running, path: string, length: number): void {
  const capture: Capture = { session: new (process.getBuiltinModule('node:inspector').Session)(), timer: null };
  try {
    capture.session.connect();
  } catch {
    return;
  }
  probe.capture = capture;
  const live = () => probe.capture === capture && current(probe);
  capture.session.post('Profiler.enable', (enabled) => {
    if (enabled || !live()) return endCapture(probe, capture);
    capture.session.post('Profiler.start', (started) => {
      if (started || !live()) return endCapture(probe, capture);
      capture.timer = setTimeout(() => {
        capture.timer = null;
        if (!live()) return endCapture(probe, capture);
        capture.session.post('Profiler.stop', (stopped, result) => {
          const staged = !stopped && live() ? stage(path) : null;
          if (staged !== null) {
            let whole = false;
            try {
              writeFileSync(staged.fd, JSON.stringify(result.profile)); // the whole profile or a throw
              whole = true;
            } catch {
              // unwritable: nothing is published
            }
            settle(staged, whole && live()); // serializing and writing may cross the deadline
          }
          endCapture(probe, capture);
        });
      }, length);
      capture.timer.unref();
    });
  });
}

type GcExtension = (options: { type: 'major'; execution: 'sync'; flavor: 'last-resort' }) => void;
let gcExtension: GcExtension | null = null;

// V8's last-resort collection as ../host/idle-collect.ts's lastResortCollect runs it, its gc extension made once (in a
// fresh context of its own, with --expose-gc on only while that context is created) or a process's own --expose-gc
// one used. Answers the collection to run: made before a memory reading's first reading, so the extension's own context
// is in all three.
function lastResort(): () => void {
  if (gcExtension === null) {
    const started = (globalThis as { gc?: GcExtension }).gc;
    if (typeof started === 'function') gcExtension = started;
    else {
      setFlagsFromString('--expose-gc');
      try {
        gcExtension = process.getBuiltinModule('node:vm').runInNewContext('gc') as GcExtension;
      } finally {
        setFlagsFromString('--no-expose-gc');
      }
    }
  }
  const gc = gcExtension;
  return () => gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}

const memoryReading = () => ({ at: Date.now(), memoryUsage: process.memoryUsage(), heap: getHeapStatistics(), spaces: getHeapSpaceStatistics(), code: getHeapCodeStatistics() });
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// A memory reading (see the header), owned by `probe`: its first two readings and the collection between them now, its
// last `lateMs` later, published then if `probe` is still current. A collection that fails is written as failed, with
// its reason, between readings taken all the same.
function memory(probe: Running, role: LoadProbeRole, request: string | null, path: string, lateMs: number, collector?: () => void): void {
  if (!current(probe)) return;
  let collect: (() => void) | { failed: string };
  try {
    collect = collector ?? lastResort();
  } catch (error) {
    collect = { failed: reason(error) };
  }
  const before = memoryReading();
  let collected: { ms: number } | { failed: string };
  if (typeof collect !== 'function') collected = collect;
  else {
    const started = performance.now();
    try {
      collect();
      collected = { ms: Math.round((performance.now() - started) * 100) / 100 };
    } catch (error) {
      collected = { failed: reason(error) };
    }
  }
  const after = memoryReading();
  probe.memory = setTimeout(() => {
    probe.memory = null;
    if (!current(probe)) return;
    const late = memoryReading();
    const staged = stage(path);
    if (staged === null) return;
    const versions = { node: process.versions.node, v8: process.versions.v8, electron: process.versions.electron ?? null };
    let whole = false;
    try {
      writeFileSync(staged.fd, JSON.stringify({ role, pid: process.pid, proc: processStart(), run: probe.run, request, versions, before, collect: collected, after, late }));
      whole = true;
    } catch {
      // unwritable: nothing is published
    }
    settle(staged, whole && current(probe));
  }, lateMs);
  probe.memory.unref();
}

// Ends `probe`'s capture (or only `which`, if it is still the one under way): its timer cleared, its session closed.
function endCapture(probe: Running, which?: Capture): void {
  const capture = probe.capture;
  if (capture === null || (which !== undefined && which !== capture)) return;
  probe.capture = null;
  if (capture.timer !== null) clearTimeout(capture.timer);
  try {
    capture.session.disconnect();
  } catch {
    // already closed
  }
}

/**
 * Main's `app` line field from `app.getAppMetrics()`: each process's type and pid, working set in KiB and CPU, and
 * `ext: true` on a pid of `extensions` (M17: the extension processes' footprint, Design §9).
 */
export function appProcesses(metrics: readonly { type: string; pid: number; memory: { workingSetSize: number }; cpu: { percentCPUUsage: number; cumulativeCPUUsage?: number } }[], extensions: ReadonlySet<number> = new Set()): { type: string; pid: number; workingSetKiB: number; cpu: { percent: number; seconds: number | null }; ext?: true }[] {
  return metrics.map((p) => ({ type: p.type, pid: p.pid, workingSetKiB: p.memory.workingSetSize, cpu: { percent: p.cpu.percentCPUUsage, seconds: p.cpu.cumulativeCPUUsage ?? null }, ...(extensions.has(p.pid) && { ext: true as const }) }));
}

/** The pids hosting an extension among `contents` (`webContents.getAllWebContents()`): a background page, or a page at a `chrome-extension://` URL. Neither URL nor id is kept. */
export function extensionPids(contents: readonly { getType(): string; getURL(): string; getOSProcessId(): number }[]): Set<number> {
  const pids = new Set<number>();
  for (const one of contents) {
    try {
      if (one.getType() === 'backgroundPage' || one.getURL().startsWith('chrome-extension://')) pids.add(one.getOSProcessId());
    } catch {
      // destroyed while read
    }
  }
  return pids;
}

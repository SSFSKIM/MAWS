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
// asynchronous write would be I/O in flight for the idle collector), and serves a request file found then:
// `<dir>/snapshot-request-<role>` a heap snapshot, `<dir>/profile-request-<role>` 30 s of CPU profile (files, not a
// signal: the hosts run with --disable-sigusr1). A CPU profile belongs to the probe that started it: a stop or an expiry
// ends it, and nothing is written once the probe is gone or past its expiry. The directory is the owner's alone: one the
// probe makes is 0700, and an existing one is taken only if it is already this user's 0700 directory and not a symlink,
// else refused untouched. Every file is opened without following a symlink and is 0600. An artifact is written to a new
// `<name>.partial` and published under its name only once whole, never over a file already there; a snapshot or
// profile the probe stops or expires under is deleted, so a reader never meets a part of one.
//
// mawsd's line adds, about once a minute, the `machine` field: every MAWS process by role with its physical footprint,
// and the memory pressure (./footprint.ts reads them; this file schedules and publishes).
import { chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync, writeSync, type Stats } from 'node:fs';
import { Session } from 'node:inspector';
import { isAbsolute, join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { getHeapSnapshot } from 'node:v8';
import { gauge, holdProbe, lineField, readProbe, type LoadProbeRole } from './counters';
import { FOOTPRINT_TOOL, sampleMachine } from './footprint';

export * from './counters';

export const SWITCH_FILE = 'load-probe.json';
export const SWITCH_MAX_AHEAD_MS = 26 * 3_600_000;
export const PROBE_PERIOD_MS = 5_000;
export const PROFILE_MS = 30_000;
export const MACHINE_MS = 60_000;

export interface LoadProbeOptions {
  env?: Record<string, string | undefined>; // default process.env
  profileDir?: string; // the profile's data directory; default the environment's MAWS_USER_DATA (main passes its userData)
  profileMs?: number; // a requested CPU profile's length; default PROFILE_MS
  machineMs?: number; // mawsd's machine reading's period; default MACHINE_MS
  platform?: NodeJS.Platform; // default process.platform (tests)
  footprintTool?: string; // default FOOTPRINT_TOOL (tests)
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
  served: number; // snapshots and profiles written, numbering the next
  capture: Capture | null; // the CPU profile under way
  machineAt: number; // when mawsd's machine reading last started
  machine: unknown; // mawsd's last machine reading, not yet in a line
}

type LoopHistogram = ReturnType<typeof monitorEventLoopDelay>;

let config: Config | null = null;
let running: Running | null = null;
let listening = false;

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
  let body: unknown;
  try {
    body = JSON.parse(readFileSync(join(profileDir, SWITCH_FILE), 'utf8'));
  } catch {
    return null; // none, or not JSON
  }
  const { dir, until } = (typeof body === 'object' && body !== null ? body : {}) as { dir?: unknown; until?: unknown };
  if (typeof dir !== 'string' || !isAbsolute(dir) || typeof until !== 'number') return null;
  return until > now && until <= now + SWITCH_MAX_AHEAD_MS ? { dir, until } : null;
}

// The output directory, the owner's alone. One the probe makes is made 0700. One that exists is taken only as it is: a
// directory, not a symlink, this user's, and 0700; anything else is refused and left unchanged. Answers whether it was
// `made` now or `taken` as it was, or null when refused.
function privateDir(dir: string): 'made' | 'taken' | null {
  const ours = (stat: Stats) => stat.isDirectory() && (process.getuid === undefined || stat.uid === process.getuid()) && (stat.mode & 0o777) === 0o700;
  try {
    return ours(lstatSync(dir)) ? 'taken' : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700); // the probe's own, made just now: the umask may have narrowed it
    return ours(lstatSync(dir)) ? 'made' : null;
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
    loop = monitorEventLoopDelay({ resolution: 10 });
    loop.enable();
  } catch {
    loop = null; // a runtime without it reports no delay
  }
  const timer = setInterval(tick, periodMs);
  timer.unref();
  running = { source, dir, until, fd, timer, loop, release: holdProbe(source === 'file' ? 'ordinal' : 'id'), served: 0, capture: null, machineAt: -Infinity, machine: undefined };
}

function stopRunning(): void {
  const probe = running;
  if (probe === null) return;
  running = null;
  clearInterval(probe.timer);
  probe.loop?.disable();
  endCapture(probe);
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

function serveRequests(probe: Running, { role, profileMs }: Config): void {
  const named = (extension: string) => join(probe.dir, `${role}-${process.pid}-${++probe.served}.${extension}`);
  if (claim(join(probe.dir, `snapshot-request-${role}`))) snapshot(probe, named('heapsnapshot'));
  if (probe.capture === null && claim(join(probe.dir, `profile-request-${role}`))) profile(probe, named('cpuprofile'), profileMs);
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
  const capture: Capture = { session: new Session(), timer: null };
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

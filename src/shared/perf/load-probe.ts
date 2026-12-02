// The load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): a Node-side MAWS
// process (main, mawsd, the engine host, the pty host, the render host) reports itself to a file. Off unless switched
// on, and it adds no IPC name and no wire entry (the spec's DL-5).
//
// Two switches. A test launch sets MAWS_LOAD_PROBE_DIR (and MAWS_LOAD_PROBE_MS, the period); the daemons inherit it from
// the app that starts them. A real profile, whose daemons launchd starts with an environment of its own, is switched by
// `<the profile's data directory>/load-probe.json`, `{ "dir": <absolute>, "until": <ms since epoch> }`, at most
// SWITCH_MAX_AHEAD_MS ahead: read at the start, and again on SIGUSR2 by a process already running (no timer watches for
// it). The probe's SIGUSR2 listener is one beside any other (mawsd's e2e report, the spine's idle reading) and does
// nothing else: the file read again starts the probe, moves its expiry, or stops it when the file is gone or no longer
// valid, so a signal sent for another reason changes nothing. A probe past its expiry stops and writes nothing more.
//
// While on, every period it appends one line to `<dir>/<role>-<pid>.jsonl` (synchronously: a line is small, and an
// asynchronous write would be I/O in flight for the idle collector), and serves a request file found then:
// `<dir>/snapshot-request-<role>` a heap snapshot, `<dir>/profile-request-<role>` 30 s of CPU profile (files, not a
// signal: the hosts run with --disable-sigusr1). A CPU profile belongs to the probe that started it: a stop or an expiry
// ends it, and nothing is written once the probe is gone or past its expiry. The directory is the owner's alone (0700,
// made so when it already exists, else refused) and every file the probe writes is 0600: profiles name paths.
//
// mawsd's line adds, about once a minute, the machine's memory pressure and the physical footprint (./footprint.ts) of
// every MAWS process by role: each process with a line file in the directory, the app's processes main's last line
// names (`app`, by type), and the session hosts the engine host's last line names (`engines[].hostPid`). The reader
// is macOS's own `footprint` and `sysctl`; elsewhere, or where `footprint` is missing, the field says it is unavailable
// and nothing is spawned.
import { execFile } from 'node:child_process';
import { appendFileSync, chmodSync, closeSync, existsSync, fchmodSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { isAbsolute, join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { writeHeapSnapshot } from 'node:v8';
import { gauge, holdProbe, lineField, readProbe, type LoadProbeRole } from './counters';
import { FOOTPRINT_TOOL, footprintArgs, parseFootprint, parsePressure, PRESSURE_ARGS, SYSCTL_TOOL } from './footprint';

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
  file: string;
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

// The output directory, the owner's alone: made 0700, or made so when it exists; one that cannot be (another owner's,
// not a directory) is refused.
function privateDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!statSync(dir).isDirectory()) return false;
    chmodSync(dir, 0o700);
    return true;
  } catch {
    return false;
  }
}

// A file the probe writes, 0600 even when it existed
function privateFile(path: string): void {
  const fd = openSync(path, 'a', 0o600);
  try {
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
}

function start(dir: string, until: number | null, source: Running['source']): void {
  const { role, periodMs } = config!;
  const file = join(dir, `${role}-${process.pid}.jsonl`);
  if (!privateDir(dir)) return;
  try {
    privateFile(file);
  } catch {
    return; // nowhere to write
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
  running = { source, dir, until, file, timer, loop, release: holdProbe(source === 'file' ? 'ordinal' : 'id'), served: 0, capture: null, machineAt: -Infinity, machine: undefined };
}

function stopRunning(): void {
  const probe = running;
  if (probe === null) return;
  running = null;
  clearInterval(probe.timer);
  probe.loop?.disable();
  endCapture(probe);
  probe.release();
}

// Whether `probe` is still the running one and before its expiry: what any write it started rechecks first
const current = (probe: Running): boolean => running === probe && (probe.until === null || Date.now() < probe.until);

const ms = (ns: number): number => (Number.isFinite(ns) ? Math.round(ns / 10_000) / 100 : 0);

function tick(): void {
  const probe = running;
  if (probe === null || config === null) return;
  const now = Date.now();
  if (probe.until !== null && now >= probe.until) return stopRunning();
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
    appendFileSync(probe.file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  } catch {
    // a full or vanished directory loses the line, never the process
  }
  serveRequests(probe, config);
  if (config.role === 'mawsd' && now - probe.machineAt >= config.machineMs) {
    probe.machineAt = now;
    readMachine(probe, config);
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
  if (claim(join(probe.dir, `snapshot-request-${role}`))) {
    try {
      const path = named('heapsnapshot');
      writeHeapSnapshot(path);
      chmodSync(path, 0o600);
    } catch {
      // unwritable: the request is gone and nothing is written
    }
  }
  if (probe.capture === null && claim(join(probe.dir, `profile-request-${role}`))) profile(probe, named('cpuprofile'), profileMs);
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
          if (!stopped && live()) {
            try {
              writeFileSync(path, JSON.stringify(result.profile), { mode: 0o600 });
            } catch {
              // as a snapshot
            }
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

const LINE_FILE = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)\.jsonl$/;
const TAIL_BYTES = 1 << 20;

// The last whole line of a line file, parsed; null when there is none
function lastLine(path: string): Record<string, unknown> | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = statSync(path).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').split('\n').filter((line) => line.trim() !== '');
    for (let at = lines.length - 1; at >= 0; at -= 1) {
      try {
        return JSON.parse(lines[at]!) as Record<string, unknown>;
      } catch {
        // a torn first line of the tail; an earlier whole one is older still
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Every MAWS process mawsd's machine reading covers, by role: each live process with a line file in `dir`; the app's
 * processes main's last line names (`app.<type>`); the session hosts the engine host's last line names (`session-host`).
 * A pid is listed once, under its first role.
 */
export function machineProcesses(dir: string, isAlive: (pid: number) => boolean = alive): { role: string; pid: number }[] {
  const listed = new Map<number, string>();
  const add = (role: string, pid: unknown) => {
    if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && !listed.has(pid) && isAlive(pid)) listed.set(pid, role);
  };
  let files: { role: string; pid: number; name: string }[];
  try {
    files = readdirSync(dir).flatMap((name) => {
      const match = LINE_FILE.exec(name);
      return match ? [{ role: match[1]!, pid: Number(match[2]), name }] : [];
    });
  } catch {
    return [];
  }
  for (const { role, pid } of files) add(role, pid);
  for (const { role, pid, name } of files) {
    if (!listed.has(pid) || (role !== 'main' && role !== 'engine-host')) continue;
    const line = lastLine(join(dir, name));
    if (role === 'main' && Array.isArray(line?.app)) for (const entry of line.app as { type?: unknown; pid?: unknown }[]) add(`app.${typeof entry.type === 'string' ? entry.type : 'unknown'}`, entry.pid);
    if (role === 'engine-host' && Array.isArray(line?.engines)) for (const entry of line.engines as { hostPid?: unknown }[]) add('session-host', entry.hostPid);
  }
  return [...listed].map(([pid, role]) => ({ role, pid }));
}

// mawsd's machine reading: started on a tick, kept on the probe for its next line; nothing spawned where the reader is not
function readMachine(probe: Running, { platform, footprintTool }: Config): void {
  if (platform !== 'darwin') return void (probe.machine = { unavailable: `no footprint reader on ${platform}` });
  if (!existsSync(footprintTool)) return void (probe.machine = { unavailable: `${footprintTool} is missing` });
  const processes = machineProcesses(probe.dir);
  if (processes.length === 0) return;
  const pids = processes.map(({ pid }) => pid);
  let footprintText: string | null = null;
  let pressureText: string | null = null;
  const settle = () => {
    if (footprintText === null || pressureText === null || running !== probe) return;
    const read = parseFootprint(footprintText);
    probe.machine = {
      pressure: parsePressure(pressureText),
      processes: processes.flatMap(({ role, pid }) => {
        const bytes = read.get(pid);
        return bytes === undefined ? [] : [{ role, pid, footprintKiB: Math.round(bytes / 1_024) }];
      }),
    };
  };
  // `footprint` exits non-zero only when it found none of the pids; what it printed for the others is still read
  execFile(footprintTool, footprintArgs(pids), { encoding: 'utf8', timeout: 20_000 }, (_error, text) => {
    footprintText = text ?? '';
    settle();
  });
  execFile(SYSCTL_TOOL, PRESSURE_ARGS, { encoding: 'utf8', timeout: 5_000 }, (_error, text) => {
    pressureText = text ?? '';
    settle();
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Main's `app` line field from `app.getAppMetrics()`: each process's type and pid, working set in KiB and CPU. */
export function appProcesses(metrics: readonly { type: string; pid: number; memory: { workingSetSize: number }; cpu: { percentCPUUsage: number; cumulativeCPUUsage?: number } }[]): { type: string; pid: number; workingSetKiB: number; cpu: { percent: number; seconds: number | null } }[] {
  return metrics.map((p) => ({ type: p.type, pid: p.pid, workingSetKiB: p.memory.workingSetSize, cpu: { percent: p.cpu.percentCPUUsage, seconds: p.cpu.cumulativeCPUUsage ?? null } }));
}

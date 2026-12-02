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
// signal: the hosts run with --disable-sigusr1). mawsd's line adds, once a minute, the machine's memory pressure and the
// physical footprint of every process that has a line file in the directory, by role (./footprint.ts's reader).
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { isAbsolute, join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { writeHeapSnapshot } from 'node:v8';
import { gauge, holdProbe, lineField, readProbe, type LoadProbeRole } from './counters';
import { FOOTPRINT_READER, footprints, readerMachine } from './footprint';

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
}

interface Config {
  role: LoadProbeRole;
  env: Record<string, string | undefined>;
  profileDir: string | null;
  periodMs: number;
  profileMs: number;
  machineMs: number;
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
  profiling: boolean;
  machineAt: number; // when mawsd's machine reading last started
}

type LoopHistogram = ReturnType<typeof monitorEventLoopDelay>;

let config: Config | null = null;
let running: Running | null = null;
let listening = false;
let machine: unknown; // mawsd's last machine reading, not yet in a line

gauge('timers', () => process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length);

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

function start(dir: string, until: number | null, source: Running['source']): void {
  const { role, periodMs } = config!;
  try {
    mkdirSync(dir, { recursive: true });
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
  running = { source, dir, until, file: join(dir, `${role}-${process.pid}.jsonl`), timer, loop, release: holdProbe(source === 'file' ? 'ordinal' : 'id'), served: 0, profiling: false, machineAt: -Infinity };
  if (role === 'mawsd' && process.platform === 'darwin' && hasPython()) lineField('machine', takeMachine);
}

function stopRunning(): void {
  if (running === null) return;
  clearInterval(running.timer);
  running.loop?.disable();
  running.release();
  running = null;
  machine = undefined;
}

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
    appendFileSync(probe.file, `${JSON.stringify(line)}\n`);
  } catch {
    // a full or vanished directory loses the line, never the process
  }
  serveRequests(probe, config);
  if (config.role === 'mawsd' && process.platform === 'darwin' && now - probe.machineAt >= config.machineMs) {
    probe.machineAt = now;
    readMachine(probe.dir);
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
      writeHeapSnapshot(named('heapsnapshot'));
    } catch {
      // unwritable: the request is gone and nothing is written
    }
  }
  if (!probe.profiling && claim(join(probe.dir, `profile-request-${role}`))) profile(probe, named('cpuprofile'), profileMs);
}

function profile(probe: Running, path: string, length: number): void {
  const session = new Session();
  const done = () => {
    probe.profiling = false;
    session.disconnect();
  };
  try {
    session.connect();
  } catch {
    return;
  }
  probe.profiling = true;
  session.post('Profiler.enable', (enabled) => {
    if (enabled) return done();
    session.post('Profiler.start', (started) => {
      if (started) return done();
      setTimeout(() => {
        session.post('Profiler.stop', (stopped, result) => {
          if (!stopped) {
            try {
              writeFileSync(path, JSON.stringify(result.profile));
            } catch {
              // as a snapshot
            }
          }
          done();
        });
      }, length).unref();
    });
  });
}

// The system's python3 is a stub that asks to install the developer tools when they are missing: the machine reading
// runs only where they are, so a probe never raises that dialog.
let python: boolean | null = null;
function hasPython(): boolean {
  if (python === null) {
    try {
      execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 5_000 });
      python = true;
    } catch {
      python = false;
    }
  }
  return python;
}

const LINE_FILE = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)\.jsonl$/;

// Every process with a line file in the directory that is still running, by role, read in one call; what it read waits
// for the next line.
function readMachine(dir: string): void {
  let processes: { role: string; pid: number }[];
  try {
    processes = readdirSync(dir).flatMap((name) => {
      const match = LINE_FILE.exec(name);
      return match ? [{ role: match[1]!, pid: Number(match[2]) }] : [];
    });
  } catch {
    return;
  }
  processes = processes.filter(({ pid }) => alive(pid));
  const pids = processes.map(({ pid }) => pid);
  execFile('/usr/bin/python3', ['-I', '-c', FOOTPRINT_READER, ...pids.map(String)], { encoding: 'utf8', timeout: 10_000 }, (error, text) => {
    if (error || running === null) return;
    try {
      const read = footprints(text, pids);
      machine = {
        pressure: readerMachine(text).pressureLevel,
        processes: processes.flatMap(({ role, pid }) => {
          const footprint = read.get(pid);
          return footprint !== undefined && 'footprintKiB' in footprint ? [{ role, pid, footprintKiB: Math.round(footprint.footprintKiB) }] : [];
        }),
      };
    } catch {
      // a reader that printed something else reads nothing this minute
    }
  });
}

function takeMachine(): unknown {
  const taken = machine;
  machine = undefined;
  return taken;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

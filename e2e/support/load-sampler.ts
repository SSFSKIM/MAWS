// The load scene's outside readings (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, "What
// the measured scene records"): every 5 s, for every process of the tree, its physical footprint, CPU time and wakeups
// through test/support/daemon-idle.ts's reader; the app's own processes labelled from app.getAppMetrics() and the web
// contents that live in them, the detached ones from the process table by argv0, stub engines and browser tab renderers
// labelled apart; with every sample, the cores' cumulative times, from which a window's other work follows (DL-44); and
// the machine's 1-minute load every 30 s, a column no verdict reads. A base build without the probe is read the same
// way, so these are the readings both arms of Landing 1's comparison carry.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import type { ElectronApplication } from '@playwright/test';
import { cpuTimes, readFootprints } from '../../test/support/daemon-idle';
import { failureOf, type FailedOperation } from '../../test/support/load-failure';
import type { ProcSample, Sample } from '../../test/support/load';

export interface AppProcesses {
  metrics: { pid: number; type: string }[];
  contents: { pid: number; type: string; web: boolean }[]; // web: a page from the network (a browser tab), not the app's own
}

/** The app's processes and its web contents' pids, read in main. */
export async function appProcesses(app: ElectronApplication): Promise<AppProcesses> {
  return app.evaluate(({ app: electronApp, webContents }) => ({
    metrics: electronApp.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type })),
    contents: webContents.getAllWebContents().map((w) => ({ pid: w.getOSProcessId(), type: w.getType(), web: /^https?:/.test(w.getURL()) })),
  }));
}

// A detached process's role by its argv0 (src/main/hosts, src/mawsd): the engine host runs as `maws-supervisor`.
const DETACHED: Record<string, string> = { mawsd: 'mawsd', 'maws-supervisor': 'engine-host', 'maws-pty-host': 'pty-host', 'maws-session-host': 'session-host' };

/** Every process of the scene's tree with its role; `root` is a path every process MAWS starts for the scratch profile names. */
export function labelProcesses(table: readonly { pid: number; command: string }[], root: string, app: AppProcesses): { pid: number; role: string }[] {
  const out = new Map<number, string>();
  for (const { pid, command } of table) {
    if (!command.includes(root)) continue;
    if (command.includes('latency-engine-stub.mjs')) out.set(pid, 'stub');
    else if (command.includes('--render-host') || command.includes('/render-host')) out.set(pid, 'render-host');
    else {
      const argv0 = command.split(' ')[0]!.split('/').at(-1)!;
      if (argv0 in DETACHED) out.set(pid, DETACHED[argv0]!);
    }
  }
  const tabs = new Set(app.contents.filter((c) => c.web).map((c) => c.pid));
  const windows = new Set(app.contents.filter((c) => !c.web && c.type === 'window').map((c) => c.pid));
  for (const { pid, type } of app.metrics) {
    if (out.has(pid)) continue;
    const role = type === 'Browser' ? 'main' : type === 'GPU' ? 'gpu' : type === 'Utility' ? 'utility' : type === 'Tab' ? (tabs.has(pid) ? 'tab' : windows.has(pid) ? 'renderer' : 'renderer.other') : `app.${type.toLowerCase().replaceAll(' ', '-')}`;
    out.set(pid, role);
  }
  return [...out].map(([pid, role]) => ({ pid, role }));
}

export function processTable(): { pid: number; command: string }[] {
  return execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), command: m[2]! }));
}

/** One sample of every labelled process: footprint, CPU in ms and wakeups, cumulative; null where the reader failed. */
export function readSample(procs: readonly { pid: number; role: string }[], at: number, window: string | null): Sample {
  if (procs.length === 0) return { at, window, procs: [], machine: cpuTimes() };
  const { processes, machine } = readFootprints(procs.map((p) => p.pid));
  const { numer, denom } = machine.timebase;
  return {
    at,
    window,
    machine: cpuTimes(), // read just after the tree, so the window's other work is the machine's less the tree's (DL-44)
    procs: procs.map(({ pid, role }): ProcSample => {
      const read = processes.get(pid);
      if (!read || 'errno' in read) return { pid, role, footprintKiB: null, cpuMs: null, wakeups: null };
      return { pid, role, footprintKiB: read.footprintKiB, cpuMs: (read.cpuTicks * numer) / denom / 1e6, wakeups: read.idleWakeups + read.interruptWakeups };
    }),
  };
}

/**
 * The machine's cores alone, every `everyMs`, the last ten minutes kept (DL-65): before an arm launches there is no scene
 * to sample, so the wait for quiet before it reads every busy core as other work.
 */
export function startMachineMeter(everyMs = 5_000) {
  const samples: Sample[] = [];
  const read = () => {
    samples.push({ at: Date.now(), window: null, procs: [], machine: cpuTimes() });
    if (samples.length > (10 * 60_000) / everyMs) samples.shift();
  };
  read();
  const timer = setInterval(read, everyMs);
  return { samples, stop: () => clearInterval(timer) };
}

/**
 * The sampler: every `everyMs` a sample of the tree into `file` (samples.jsonl) and memory, labelled with the window
 * `current()` names, and every 30 s the machine's load. A reading that fails is said in the samples by its step and a
 * controlled code (load-failure.ts), never thrown, so a process that exits between the table and the reader does not end
 * the run.
 */
export function startSampler(o: { app: () => ElectronApplication | null; root: string; file: string; arm: number; current: () => string | null; everyMs?: number }) {
  const samples: Sample[] = [];
  const host: { at: number; load1: number }[] = [];
  let stopped = false;
  let busy = false;
  // perf-under-load M12: a diagnostic's idle stretch reads a fixed process list, so no tick asks main anything (an
  // `app.evaluate` is main's own work, which the stretch measures); null: each tick reads the tree afresh
  let pinned: { pid: number; role: string }[] | null = null;
  const listed = async (app: ElectronApplication) => labelProcesses(processTable(), o.root, await appProcesses(app));
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    let step: FailedOperation = 'app-metrics';
    try {
      const app = o.app();
      if (app === null) return;
      let procs = pinned;
      if (procs === null) {
        const metrics = await appProcesses(app);
        step = 'process-table';
        procs = labelProcesses(processTable(), o.root, metrics);
      }
      step = 'footprints';
      const sample = readSample(procs, Date.now(), o.current());
      samples.push(sample);
      step = 'write';
      appendFileSync(o.file, `${JSON.stringify({ arm: o.arm, ...sample })}\n`);
    } catch (error) {
      // the step and a controlled code only: an error's text can carry a path or a command line (DL-12)
      appendFileSync(o.file, `${JSON.stringify({ arm: o.arm, at: Date.now(), failed: failureOf(step, error) })}\n`);
    } finally {
      busy = false;
    }
  };
  const load = () => host.push({ at: Date.now(), load1: loadavg()[0]! });
  load();
  const timers = [setInterval(() => void tick(), o.everyMs ?? 5_000), setInterval(load, 30_000)];
  void tick();
  return {
    samples,
    host,
    /** One sample now, outside the period (a window's edge). */
    now: tick,
    /** The tree's labelled processes now, read once (it asks main for its processes). */
    processes: async () => {
      const app = o.app();
      return app === null ? [] : listed(app);
    },
    /**
     * One sample now of the tree as it is listed now, labelled `window` rather than the current window, kept and written
     * as the period's are, and answered (perf-under-load DL-67: the sample after `cool`'s collection). Null with no app.
     */
    take: async (window: string): Promise<Sample | null> => {
      const app = o.app();
      if (app === null) return null;
      const sample = readSample(await listed(app), Date.now(), window);
      samples.push(sample);
      appendFileSync(o.file, `${JSON.stringify({ arm: o.arm, ...sample })}\n`);
      return sample;
    },
    /** Read only these processes, asking main nothing, until unpinned (null). */
    pin: (procs: { pid: number; role: string }[] | null) => {
      pinned = procs;
    },
    stop: () => {
      stopped = true;
      for (const t of timers) clearInterval(t);
    },
  };
}

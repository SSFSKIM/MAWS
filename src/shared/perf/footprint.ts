// The load probe's machine reading (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0): which MAWS processes
// there are, by role, and each one's physical footprint with the machine's memory pressure. ./load-probe.ts only
// schedules it (mawsd, about once a minute) and publishes what it read as the line's `machine` field.
//
// The processes, from the probe's own directory: each live process with a line file (`<role>-<pid>.jsonl`); the Electron
// processes the last line of main and of the render host name in their `app` field (`app.<type>`, `render-host.<type>`);
// the session hosts the engine host's last line names (`engines[].hostPid`, `session-host`). A pid is listed once, under
// the first role that names it, and only while the process under it started no later than the line that names it (a line
// file's own last line, or its creation before it has one): a pid recycled since is another program's, and neither it
// nor what its old line names is counted. Start times come from one `ps -o pid=,lstart= -p <pids>`.
//
// The footprint is the kernel's `phys_footprint` ledger, the value e2e:daemon-idle reads through proc_pid_rusage
// (test/support/daemon-idle.ts), read with tools every Mac ships. `footprint --noCategories -f bytes` prints, per pid it
// found, a header `<name> [<pid>]: … Footprint: <n> B …` and under "Auxiliary data" `phys_footprint: <n> B`; a pid it
// cannot find is a line on stderr and no section, and it exits non-zero only when it found none. `sysctl -n
// kern.memorystatus_vm_pressure_level` prints the pressure level (1 normal, 2 warning, 4 critical). Neither needs the
// developer tools, whose absence makes the system's python3 a stub that opens an install dialog on the person's screen.
// Every listed pid stays in the reading, with `footprintKiB: null` where it was not read, so a failed read never looks
// like a smaller tree; when it read none, the processes are `{ unavailable }` and the pressure is kept.
import { execFile } from 'node:child_process';
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';

export const FOOTPRINT_TOOL = '/usr/bin/footprint';
export const PS_TOOL = '/bin/ps';
export const SYSCTL_TOOL = '/usr/sbin/sysctl';
export const PRESSURE_ARGS = ['-n', 'kern.memorystatus_vm_pressure_level'];

export const footprintArgs = (pids: readonly number[]): string[] => ['--noCategories', '-f', 'bytes', ...pids.flatMap((pid) => ['-p', String(pid)])];
export const startArgs = (pids: readonly number[]): string[] => ['-o', 'pid=,lstart=', '-p', pids.join(',')]; // run under LC_ALL=C TZ=UTC

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Each pid's start, in ms since the epoch, from `ps -o pid=,lstart=` under LC_ALL=C TZ=UTC; a pid it did not print is absent. */
export function parseStarts(text: string): Map<number, number> {
  const starts = new Map<number, number>();
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+[A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d\d):(\d\d):(\d\d) (\d{4})\s*$/.exec(line);
    const month = match === null ? -1 : MONTHS.indexOf(match[2]!);
    if (match === null || month === -1) continue;
    starts.set(Number(match[1]), Date.UTC(Number(match[7]), month, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])));
  }
  return starts;
}

/** `phys_footprint` in bytes by pid, for each pid `footprint` printed a section for. */
export function parseFootprint(text: string): Map<number, number> {
  const read = new Map<number, number>();
  let pid: number | null = null;
  for (const line of text.split('\n')) {
    const header = /\[(\d+)\]:.*Footprint:/.exec(line);
    if (header) {
      pid = Number(header[1]);
      continue;
    }
    const ledger = /^\s*phys_footprint:\s*(\d+) B\s*$/.exec(line);
    if (ledger && pid !== null && !read.has(pid)) read.set(pid, Number(ledger[1]));
  }
  return read;
}

/** The pressure level `sysctl -n` printed, or null for anything else. */
export function parsePressure(text: string): number | null {
  const level = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(level) ? level : null;
}

export interface MachineProcess {
  role: string;
  pid: number;
}

export type MachineReading = { pressure: number | null; processes: (MachineProcess & { footprintKiB: number | null })[] | { unavailable: string } } | { unavailable: string };

const LINE_FILE = /^(main|mawsd|engine-host|pty-host|render-host)-(\d+)\.jsonl$/;
const TAIL_BYTES = 1 << 20;
// The line fields that name more processes, by the role of the line that carries them
const NAMED: Record<string, (line: Record<string, unknown>) => { role: string; pid: unknown }[]> = {
  main: (line) => electronProcesses('app', line.app),
  'render-host': (line) => electronProcesses('render-host', line.app),
  'engine-host': (line) => (Array.isArray(line.engines) ? (line.engines as { hostPid?: unknown }[]).map((entry) => ({ role: 'session-host', pid: entry.hostPid })) : []),
};

function electronProcesses(prefix: string, app: unknown): { role: string; pid: unknown }[] {
  if (!Array.isArray(app)) return [];
  return (app as { type?: unknown; pid?: unknown }[]).map((entry) => ({ role: `${prefix}.${typeof entry.type === 'string' ? entry.type : 'unknown'}`, pid: entry.pid }));
}

// The last whole line of a line file, parsed; null when there is none
function lastLine(path: string): Record<string, unknown> | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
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

// A process the directory names, with the time of the line that names it (its own file's last line, or the file's
// creation before it has a line) and, for one another line names, the pid of the process whose line that is
interface Candidate extends MachineProcess {
  at: number;
  parent: number | null;
}

/** Every process the probe's directory names, by role, unverified (see above). */
export function machineCandidates(dir: string): Candidate[] {
  let files: { role: string; pid: number; name: string }[];
  try {
    files = readdirSync(dir).flatMap((name) => {
      const match = LINE_FILE.exec(name);
      return match ? [{ role: match[1]!, pid: Number(match[2]), name }] : [];
    });
  } catch {
    return [];
  }
  const candidates: Candidate[] = [];
  for (const { role, pid, name } of files) {
    const path = join(dir, name);
    const line = lastLine(path);
    let at = typeof line?.at === 'number' ? line.at : null;
    if (at === null) {
      try {
        at = lstatSync(path).birthtimeMs;
      } catch {
        continue; // gone meanwhile
      }
    }
    candidates.push({ role, pid, at, parent: null });
    const named = NAMED[role];
    if (named === undefined || line === null) continue;
    for (const entry of named(line)) if (typeof entry.pid === 'number' && Number.isInteger(entry.pid) && entry.pid > 0) candidates.push({ role: entry.role, pid: entry.pid, at, parent: pid });
  }
  return candidates;
}

/**
 * The candidates whose process started no later than the line that names them (`starts`: pid → start in ms; a pid absent
 * there runs no more), a named one only while its parent's own line file is still its process's; each pid once, under
 * the first role that names it.
 */
export function verifiedProcesses(candidates: readonly Candidate[], starts: ReadonlyMap<number, number>): MachineProcess[] {
  const same = (pid: number, at: number) => starts.has(pid) && starts.get(pid)! <= at;
  const owners = new Set(candidates.filter((c) => c.parent === null && same(c.pid, c.at)).map((c) => `${c.role}\u0000${c.pid}`));
  const roleOf = new Map(candidates.filter((c) => c.parent === null).map((c) => [c.pid, c.role]));
  const listed = new Map<number, string>();
  for (const candidate of [...candidates.filter((c) => c.parent === null), ...candidates.filter((c) => c.parent !== null)]) {
    if (listed.has(candidate.pid) || !same(candidate.pid, candidate.at)) continue;
    if (candidate.parent !== null && !owners.has(`${roleOf.get(candidate.parent)}\u0000${candidate.parent}`)) continue;
    listed.set(candidate.pid, candidate.role);
  }
  return [...listed].map(([pid, role]) => ({ role, pid }));
}

/** Every MAWS process the probe's directory names, by role, kept only where `starts` shows the same process (see above). */
export function machineProcesses(dir: string, starts: ReadonlyMap<number, number>): MachineProcess[] {
  return verifiedProcesses(machineCandidates(dir), starts);
}

/** What `footprint` and `sysctl` printed, as the machine reading: every process kept, null where its pid was not read. */
export function machineReading(processes: readonly MachineProcess[], footprintText: string, pressureText: string): MachineReading {
  const read = parseFootprint(footprintText);
  const pressure = parsePressure(pressureText);
  if (read.size === 0) return { pressure, processes: { unavailable: 'footprint read none of the processes' } };
  return { pressure, processes: processes.map(({ role, pid }) => ({ role, pid, footprintKiB: read.has(pid) ? Math.round(read.get(pid)! / 1_024) : null })) };
}

export interface MachineSampler {
  platform: NodeJS.Platform;
  footprintTool: string;
  psTool?: string; // default PS_TOOL (tests)
}

/**
 * Reads the machine for the processes `dir` names and hands the reading to `done` once its tools answered; nothing is
 * spawned where the reader is not (another platform, `footprint` missing), and `done` is told so at once. The pressure
 * is read beside the start times; a start-time read that yields none still publishes, the footprints unavailable.
 */
export function sampleMachine(dir: string, { platform, footprintTool, psTool = PS_TOOL }: MachineSampler, done: (reading: MachineReading) => void): void {
  if (platform !== 'darwin') return done({ unavailable: `no footprint reader on ${platform}` });
  if (!existsSync(footprintTool)) return done({ unavailable: `${footprintTool} is missing` });
  const candidates = machineCandidates(dir);
  if (candidates.length === 0) return;
  let processes: MachineProcess[] | null = null; // verified, once the start times are in; [] when none could be
  let footprintText: string | null = null;
  let pressureText: string | null = null;
  const settle = () => {
    if (processes === null || pressureText === null) return;
    if (processes.length === 0) return done({ pressure: parsePressure(pressureText), processes: { unavailable: 'the processes\' start times could not be read' } });
    if (footprintText !== null) done(machineReading(processes, footprintText, pressureText));
  };
  execFile(SYSCTL_TOOL, PRESSURE_ARGS, { encoding: 'utf8', timeout: 5_000 }, (_error, text) => {
    pressureText = text ?? '';
    settle();
  });
  // the start times first (`ps` prints those it found, whatever its exit; mawsd's own pid is always among them, so none
  // means the read failed), then the footprint of the processes they confirm
  execFile(psTool, startArgs([...new Set(candidates.map(({ pid }) => pid))]), { encoding: 'utf8', timeout: 10_000, env: { LC_ALL: 'C', TZ: 'UTC' } }, (_startError, startText) => {
    processes = verifiedProcesses(candidates, parseStarts(startText ?? ''));
    if (processes.length === 0) return settle();
    // what `footprint` printed is read whatever its exit: a non-zero one only says it found none of the pids
    execFile(footprintTool, footprintArgs(processes.map(({ pid }) => pid)), { encoding: 'utf8', timeout: 20_000 }, (_error, text) => {
      footprintText = text ?? '';
      settle();
    });
  });
}

// What an unshown terminal costs, from the terminals diagnostic's readings (e2e/support/load-terminals.ts, MAWS #1049;
// docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §1 and §9): per process, the slope over how many
// are open, one a launch, their mean and spread, and how many unshown terminals the mean puts at Design §2's floor. Pure,
// so it is pinned on any machine.
import type { IdleReading } from './load-diag-math';
import { slope } from './load-diag-math';
import { OUTSIDE_LIMIT_CORES } from './load';

export const OPEN_LEVELS = [0, 1, 5, 10] as const;
export const MOST = OPEN_LEVELS[OPEN_LEVELS.length - 1]!;
/** Design §2's floor: 30 MiB; or 1% of one core, in the CPU seconds a minute the readings are in. */
export const FLOOR = { memMiB: 30, cpuPerMin: 0.6 } as const;
/** The processes a terminal's output, screen and checkpoints touch, and MAWS's sum. */
export const TERMINAL_ROLES = ['renderer', 'gpu', 'pty-host', 'main', 'mawsd', 'engine-host', 'maws'] as const;

/** One stretch with some terminals unshown; `invalid` says why its CPU counts for nothing, null when it counts. */
export interface Stretch {
  invalid: string | null;
  setAside: string | null; // why a first take was read again, null when it was not
  cpu: IdleReading;
  longTasks: { count: number; ms: number } | null; // the renderer's, over 50 ms each
}
export interface Level {
  open: number; // terminals open, every one unshown
  mem: Record<string, number | null>; // MiB by process after one full collection in each that runs V8 (DL-67): what they hold
  uncollected: { role: string; why: string }[]; // the processes that collection missed, whose memory reads null
  // the GPU process's footprint before that collection, 5 s after the last one was hidden: a WebGL context the emulator
  // dropped is freed only once the renderer collects it. No other process has such a reading, since the instrument's own
  // reads of the buffers leave garbage in the renderer in proportion to how many are open
  gpuBeforeMiB: number | null;
  heapMiB: number | null; // the renderer's JS heap after that collection (its cell arrays are outside it)
  idle: Stretch;
  slow?: Stretch; // a line a second arriving in each
  fast?: Stretch; // twenty lines a second arriving in each
}
export interface TerminalLaunch {
  levels: Level[]; // OPEN_LEVELS in order
  closed: Level; // every terminal closed again after the last level
}

export interface PerTerminal {
  perLaunch: (number | null)[];
  mean: number | null;
  spread: number | null; // the launches' range; null with fewer than two
  clear: boolean | null; // the mean is more than twice the spread (Design §2's bar); null with no spread
  floorAt: number | null; // unshown terminals at which the mean reaches the floor; null when it never does
}

const round3 = (v: number) => Math.round(v * 1_000) / 1_000;

/** Each launch's figure, their mean and spread, and where the mean meets `floor`. */
export function perTerminal(perLaunch: readonly (number | null)[], floor: number): PerTerminal {
  const read = perLaunch.filter((v): v is number => v !== null);
  const mean = read.length === 0 ? null : read.reduce((s, v) => s + v, 0) / read.length;
  const spread = read.length < 2 ? null : Math.max(...read) - Math.min(...read);
  return {
    perLaunch: perLaunch.map((v) => (v === null ? null : round3(v))),
    mean: mean === null ? null : round3(mean),
    spread: spread === null ? null : round3(spread),
    clear: mean === null || spread === null ? null : mean > 2 * spread,
    floorAt: mean === null || mean <= 0 ? null : Math.round((floor / mean) * 10) / 10,
  };
}

/** A launch's slope over how many are open; a level read null is left out, never taken as zero, and no top level, no slope. */
export function launchSlope(points: readonly { open: number; value: number | null }[]): number | null {
  const read = points.filter((p): p is { open: number; value: number } => p.value !== null);
  if (!read.some((p) => p.open === MOST)) return null;
  return slope(read.map((p) => ({ x: p.open, y: p.value })));
}

const cpuOf = (stretch: Stretch | undefined, role: string) => (stretch === undefined || stretch.invalid !== null ? null : stretch.cpu[role]?.cpu ?? null);
const byRole = <T>(of: (role: string) => T) => Object.fromEntries(TERMINAL_ROLES.map((role) => [role, of(role)])) as Record<(typeof TERMINAL_ROLES)[number], T>;

/**
 * What one more unshown terminal adds, by process: memory held (`memMiB`), the GPU process's before the collection, and
 * what closing gives back (the last level less `closed`, over its terminals: the reading nearest what a cap would save); CPU
 * seconds a minute idle, with a line a second arriving, and with twenty (the last level alone, against its own idle).
 * With none open nothing can arrive, so the slow slope takes the idle stretch at zero.
 */
export function terminalCosts(launches: readonly TerminalLaunch[]) {
  const each = (of: (l: TerminalLaunch) => number | null, floor: number) => perTerminal(launches.map(of), floor);
  const top = (l: TerminalLaunch) => l.levels.find((v) => v.open === MOST);
  const less = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : (a - b) / MOST);
  return {
    memMiB: byRole((role) => each((l) => launchSlope(l.levels.map((v) => ({ open: v.open, value: v.mem[role] ?? null }))), FLOOR.memMiB)),
    memBeforeMiB: { gpu: each((l) => launchSlope(l.levels.map((v) => ({ open: v.open, value: v.gpuBeforeMiB }))), FLOOR.memMiB) },
    memGivenBackMiB: byRole((role) => each((l) => less(top(l)?.mem[role], l.closed.mem[role]), FLOOR.memMiB)),
    cpuIdle: byRole((role) => each((l) => launchSlope(l.levels.map((v) => ({ open: v.open, value: cpuOf(v.idle, role) }))), FLOOR.cpuPerMin)),
    cpuSlow: byRole((role) => each((l) => launchSlope(l.levels.filter((v) => v.open === 0 || v.slow !== undefined).map((v) => ({ open: v.open, value: cpuOf(v.open === 0 ? v.idle : v.slow, role) }))), FLOOR.cpuPerMin)),
    cpuFast: byRole((role) => each((l) => less(cpuOf(top(l)?.fast, role), cpuOf(top(l)?.idle, role)), FLOOR.cpuPerMin)),
  };
}

/** The costs as lines to read in the job's log: a row a reading and process, `clear` and the floor beside each. */
export function costLines(costs: ReturnType<typeof terminalCosts>): string[] {
  const unit = (reading: string) => (reading.startsWith('mem') ? 'MiB' : 's/min');
  const show = (v: number | null) => (v === null ? 'n/a' : v.toFixed(3));
  return [
    `terminals: per unshown terminal; the floor is ${FLOOR.memMiB} MiB or ${FLOOR.cpuPerMin} CPU s/min (1% of a core); other work voids a stretch above ${OUTSIDE_LIMIT_CORES} cores`,
    ...Object.entries(costs).flatMap(([reading, roles]) =>
      Object.entries(roles).map(([role, c]) => `${reading.padEnd(17)} ${role.padEnd(12)} ${unit(reading).padEnd(6)} ${show(c.mean).padStart(9)}  spread ${show(c.spread).padStart(7)}  ${c.clear === null ? 'no spread' : c.clear ? 'clear' : 'in the noise'}  floor at ${c.floorAt ?? 'never'}`),
    ),
  ];
}

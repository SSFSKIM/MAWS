// The load scene's numbers (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, Interfaces §B):
// its windows, the summary's contract and arithmetic, the machine's load rule, the probe's counters per window, the
// counted readings and their budget, the validity checks every arm must pass before any of its numbers count, the
// baseline, and the refusal of a comparison whose product is not the pinned one. e2e/load.spec.ts and
// e2e/support/load-scene.ts drive the app and read the processes; everything here is pure, so test/support/load.test.ts
// holds on any machine what would let a measurement or a bound pass on something it did not read. The stop rule itself
// is scripts/load-compare.mjs's.
//
// Nothing here is a sampled bound. A measured run asserts its validity and nothing about a sampled value; a counted run
// asserts its validity and LOAD_COUNT_BUDGET. A reading no head produces yet is pending, with the milestone or run that
// will first produce it, and is never read as zero.
import type { CpuTimes } from './daemon-idle';

// ---- windows ---------------------------------------------------------------------------------------------------------

export type WindowName = 'floor' | 'settle' | 'idle' | 'idle.panel-hidden' | 'stream' | 'stream.burst' | 'stream.board' | 'stream.window-hidden' | 'cool';
export interface LoadWindow {
  name: WindowName;
  seconds: number;
}
/** A window a run plays: recorded, or played only to age the scene as the whole scene would have by then. */
export interface PlannedWindow extends LoadWindow {
  record: boolean;
}

// Design §1's table. `floor` runs before the load is built, `settle` right after it.
const MEASURED_WINDOWS: readonly LoadWindow[] = [
  { name: 'floor', seconds: 180 },
  { name: 'settle', seconds: 120 },
  { name: 'idle', seconds: 240 },
  { name: 'idle.panel-hidden', seconds: 60 },
  { name: 'stream', seconds: 360 },
  { name: 'stream.burst', seconds: 60 },
  { name: 'stream.board', seconds: 120 },
  { name: 'stream.window-hidden', seconds: 60 },
  { name: 'cool', seconds: 300 },
];

// The counted scene: `settle`, then a minute of each window it counts (Design §1).
const COUNTED_WINDOWS: readonly LoadWindow[] = [
  { name: 'settle', seconds: 120 },
  { name: 'idle', seconds: 60 },
  { name: 'idle.panel-hidden', seconds: 60 },
  { name: 'stream', seconds: 60 },
  { name: 'stream.burst', seconds: 60 },
  { name: 'stream.board', seconds: 60 },
  { name: 'stream.window-hidden', seconds: 60 },
];

/**
 * The windows a run plays: all of its scene's, recorded; or, for a repeat, those `only` (MAWS_LOAD_WINDOWS, a comma
 * list) names recorded, and every window of the built scene before the last of them played unrecorded, so the repeat's
 * windows see the scene aged as the whole scene's did (an engine released, a hidden tab suspended after so long). The
 * `floor` runs before the load is built and ages nothing of it, so it is played only when named.
 */
function windowPlan(mode: 'measured' | 'counted', only = ''): PlannedWindow[] {
  const all = mode === 'measured' ? MEASURED_WINDOWS : COUNTED_WINDOWS;
  const named = only.split(',').map((name) => name.trim()).filter(Boolean);
  const unknown = named.filter((name) => !all.some((w) => w.name === name));
  if (unknown.length > 0) throw new Error(`MAWS_LOAD_WINDOWS names ${unknown.join(', ')}, not a window of the ${mode} scene (${all.map((w) => w.name).join(', ')})`);
  if (named.length === 0) return all.map((w) => ({ ...w, record: true }));
  const last = Math.max(...named.map((name) => all.findIndex((w) => w.name === name)));
  return all.slice(0, last + 1).filter((w) => named.includes(w.name) || w.name !== 'floor').map((w) => ({ ...w, record: named.includes(w.name) }));
}

// ---- the run's switches (Interfaces §B) -----------------------------------------------------------------------------

export interface LoadConfig {
  mode: 'counted' | 'measured' | 'diag' | null; // null: no load run (the spec file loads in every e2e group, and skips)
  windows: PlannedWindow[];
  sessions: number; // live sessions on the stub engine
  tabs: number; // of them, in tabs
  ab: boolean; // base, tested, base over the peer build
  peerRoot: string | null; // the base build's checkout (MAWS_E2E_PEER_ROOT)
  diagOnly: 'terminals' | null; // the one diagnostic a diag run takes, in place of the whole set (MAWS_LOAD_DIAG_ONLY; null: the whole set)
  headProduct: string | null; // the commit the tested arm runs instead of the checkout (MAWS_LOAD_HEAD_PRODUCT; null: the checkout)
}

// The switch that asks for each mode. A run is one mode, and both how it runs and how it is judged follow that mode.
const MODE_SWITCHES = { counted: 'MAWS_LOAD_COUNTS', measured: 'MAWS_LOAD_PERF', diag: 'MAWS_LOAD_DIAG' } as const;

/**
 * The run's switches (Interfaces §B), as the package scripts set them. Refused: two mode switches at once (a counted
 * switch on a measured script would otherwise run measured and be judged counted); a counted A/B/A, since the counted
 * budget holds the tested build alone; MAWS_LOAD_DIAG_ONLY outside a diag run, or naming no diagnostic that runs alone
 * (it would otherwise be a run of something else, unsaid); and a mix the scene cannot build (load-scene.ts's buildLoad), which needs two
 * resumed and two streaming sessions in tabs (four tabs) and an untabbed streamer (a session more than the tabs).
 */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): LoadConfig {
  const asked = (Object.keys(MODE_SWITCHES) as (keyof typeof MODE_SWITCHES)[]).filter((mode) => env[MODE_SWITCHES[mode]] === '1');
  if (asked.length > 1) throw new Error(`one load mode a run: ${asked.map((mode) => `${MODE_SWITCHES[mode]}=1`).join(' and ')} are set together`);
  const mode = asked[0] ?? null;
  const int = (name: string, fallback: number) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1) throw new Error(`${name} is not a count: ${env[name]}`);
    return value;
  };
  const sessions = int('MAWS_LOAD_SESSIONS', 10);
  const tabs = int('MAWS_LOAD_TABS', 5);
  if (tabs < 4 || sessions <= tabs) throw new Error(`the scene needs at least four tabs and at least one session without a tab: ${sessions} sessions, ${tabs} tabs`);
  if (mode === 'counted' && env.MAWS_LOAD_AB === '1') throw new Error('the counted scene runs the tested build alone, and its budget holds that build: MAWS_LOAD_COUNTS=1 cannot run as an A/B/A (MAWS_LOAD_AB=1)');
  const only = env.MAWS_LOAD_DIAG_ONLY || null;
  if (only !== null && mode !== 'diag') throw new Error(`MAWS_LOAD_DIAG_ONLY=${only} takes one diagnostic of a diag run: it needs MAWS_LOAD_DIAG=1`);
  if (only !== null && only !== 'terminals') throw new Error(`MAWS_LOAD_DIAG_ONLY names ${only}, not a diagnostic that runs alone (terminals)`);
  return {
    mode,
    diagOnly: only,
    windows: mode === 'counted' || mode === 'measured' ? windowPlan(mode, env.MAWS_LOAD_WINDOWS ?? '') : [],
    sessions,
    tabs,
    ab: env.MAWS_LOAD_AB === '1',
    peerRoot: env.MAWS_E2E_PEER_ROOT || null,
    headProduct: env.MAWS_LOAD_HEAD_PRODUCT || null,
  };
}

// ---- the summary's contract (Interfaces §B) --------------------------------------------------------------------------

export interface Metric {
  value: number | null; // null: unavailable in this arm
  unit: string;
}
export interface Validity {
  check: string;
  ok: boolean;
  detail: string;
}
export interface WindowSummary {
  valid: boolean;
  void: string[]; // why not, when not
  metrics: Record<string, Metric>;
}
export interface Arm {
  build: 'base' | 'head';
  product: string; // the commit whose src/ this arm ran
  tree?: string; // that commit's source tree, so an A/B/A of one build against itself is known as one (DL-67; scripts/load-baseline.mjs)
  driver: string; // the commit whose scene drove it
  order: number;
  probe: boolean; // false: outside readings only (every arm of an A/B/A, launched without it, or a build before the probe)
  probeOff?: string; // present: the arm launched with the probe switched off, and why (probeOffReason)
  validity: Validity[];
  windows: Record<string, WindowSummary>;
  waits?: QuietWait[]; // present when the arm waited for other work (DL-65)
  retakes?: SetAside[]; // present when the arm set a take aside and played its window again (DL-65)
  collection?: CollectionPass; // present when the arm recorded `cool` in a measured scene: what its collection pass did (DL-67)
}
/**
 * `cool`'s collection pass (DL-67): when the sample after it was taken, how long it waited for the collections to settle,
 * and each process the sample read that runs V8 and was not collected, with why: its `.collected` row is null.
 */
export interface CollectionPass {
  at: number;
  settleMs: number;
  missed: { role: string; pid: number; why: string }[];
}
/** A wait for the machine's other work to fall under the limit (DL-65), kept when other work was over the limit in it. */
export interface QuietWait {
  before: string; // `launch`, `build`, or the window whose take it preceded
  take?: number; // a window's: 1 for its first take, 2 for its retake
  at: number; // when it began
  ms: number; // how long it waited
  boundMs: number; // how long it could
  cores: number | null; // other work over the last minute when it began (null: not yet a minute of readings)
  after: number | null; // and when it ended
  quiet: boolean; // false: its bound ran out with other work over the limit, or with no reading since
}
/** A take other work made loud, set aside for the retake that followed it (DL-65); none of its readings count. */
export interface SetAside {
  window: string;
  take: number;
  from: number; // its clock
  to: number;
  cores: number; // other work in it
  streams?: Validity; // its directives' check, which no verdict reads; present for a window that streams
}
/**
 * Why an arm launches with the probe switched off, or null when it launches with it on (DL-54). The probe costs each
 * process it runs in (its loop-delay histogram wakes it about 100 times a second, and it adds work of its own), so a
 * comparison that judges CPU runs with it in no arm: every arm of an A/B/A launches without it, whatever either build
 * carries, and the comparison stands on outside readings, which every primary metric is (the sampler's CPU and memory,
 * the page's heap, long tasks, frames and switches). A single run (counted, measured, stress) keeps it on: the readings
 * and bounds that need it (the counted budget, `gitStatusCheck`'s `git.missed.run`) are judged there.
 */
export function probeOffReason(config: Pick<LoadConfig, 'ab'>): string | null {
  return config.ab ? 'an A/B/A runs every arm without the probe, so the comparison stands on outside readings that no arm’s probe costs (DL-54)' : null;
}
export interface LoadSummary {
  variant: { sessions: number; tabs: number; profile: number; build: 'harness' };
  arms: Arm[]; // one for a single run; base, head, base for an A/B/A, in run order
  host: { at: number; load1: number }[]; // the machine's load every 30 s, the whole run
  baseline: { commit: string; spreads: Record<string, number> } | null; // LOAD_BASELINE's spreads, keyed `<window>/<metric>`, for load-compare
}

// ---- the sampled metrics -------------------------------------------------------------------------------------------

// One process at one 5 s sample. `role` is the app's own processes' label from app.getAppMetrics() (main, renderer for
// the app window's page, gpu, utility), a detached process's from its argv0 (mawsd, engine-host, pty-host, render-host,
// session-host), `tab` for a browser tab's renderer and `stub` for a stub engine. The cumulative readings are null where
// the reader could not read the process.
export interface ProcSample {
  pid: number;
  role: string;
  footprintKiB: number | null;
  cpuMs: number | null; // user and system time, cumulative
  wakeups: number | null; // idle and interrupt wakeups, cumulative
}
export interface Sample {
  at: number;
  window: string | null;
  procs: ProcSample[];
  machine?: CpuTimes; // every core's cumulative times (os.cpus(), summed, in ms) at the sample; absent in samples older than the rule below
}

// The roles kept out of MAWS's sum: the browser's tabs are summed apart, the stub engines are the scene's.
const APART: Record<string, string> = { tab: 'tabs', stub: 'stubs' };

/**
 * The samples taken inside a window's clock, `from` to `to`. The time decides, not the sample's label: the label is set
 * before the window's own state is set up and cleared only after its end reads and its directives drain, so a sample
 * labelled with the window can fall outside it.
 */
export const samplesIn = (samples: readonly Sample[], from: number, to: number): Sample[] => samples.filter((x) => x.at >= from && x.at <= to);

/** A window's CPU seconds per minute, wakeups per minute and footprint at its last sample, by role and summed. */
export function windowMetrics(samples: readonly Sample[]): Record<string, Metric> {
  const sorted = [...samples].sort((x, y) => x.at - y.at);
  const spanMin = sorted.length < 2 ? 0 : (sorted.at(-1)!.at - sorted[0]!.at) / 60_000;
  const roles = new Set(sorted.flatMap((s) => s.procs.map((p) => p.role)));
  const metrics: Record<string, Metric> = {};
  const sums: Record<string, { cpu: number | null; wakeups: number | null; mem: number | null }> = {};
  const add = (sum: string, kind: 'cpu' | 'wakeups' | 'mem', value: number | null) => {
    sums[sum] ??= { cpu: 0, wakeups: 0, mem: 0 };
    const was = sums[sum][kind];
    sums[sum][kind] = was === null || value === null ? null : was + value;
  };
  const last = sorted.at(-1);
  for (const role of [...roles].sort()) {
    // each process's own first and last readings in the window, over the window's span
    const rate = (read: (p: ProcSample) => number | null, per: number): number | null => {
      if (spanMin === 0) return null;
      let total = 0;
      for (const pid of new Set(sorted.flatMap((s) => s.procs.filter((p) => p.role === role).map((p) => p.pid)))) {
        const seen = sorted.flatMap((s) => s.procs.filter((p) => p.pid === pid && p.role === role));
        const values = seen.map(read);
        if (values.some((v) => v === null)) return null;
        total += (values.at(-1)! - values[0]!) / per;
      }
      return round(total / spanMin);
    };
    const cpu = rate((p) => p.cpuMs, 1_000);
    const wakeups = rate((p) => p.wakeups, 1);
    const atEnd = last?.procs.filter((p) => p.role === role) ?? [];
    const mem = atEnd.length === 0 ? 0 : atEnd.some((p) => p.footprintKiB === null) ? null : round(atEnd.reduce((sum, p) => sum + p.footprintKiB!, 0) / 1_024);
    metrics[`cpu.${role}`] = { value: cpu, unit: 's/min' };
    metrics[`wakeups.${role}`] = { value: wakeups, unit: '/min' };
    metrics[`mem.${role}`] = { value: mem, unit: 'MiB' };
    const sum = APART[role] ?? 'maws';
    add(sum, 'cpu', cpu);
    add(sum, 'wakeups', wakeups);
    add(sum, 'mem', mem);
  }
  for (const [sum, { cpu, wakeups, mem }] of Object.entries(sums)) {
    metrics[`cpu.${sum}`] = { value: cpu === null ? null : round(cpu), unit: 's/min' };
    metrics[`wakeups.${sum}`] = { value: wakeups === null ? null : round(wakeups), unit: '/min' };
    metrics[`mem.${sum}`] = { value: mem === null ? null : round(mem), unit: 'MiB' };
  }
  return metrics;
}

const round = (value: number, places = 4) => Math.round(value * 10 ** places) / 10 ** places;

// ---- the reading after a collection (DL-67) ---------------------------------------------------------------------------
//
// A footprint at the last sample of `cool` swings with whether V8 happened to release pages during `stream` (one large
// release or none: the engine host read 168 and 461 MiB in two identical runs). So after `cool`'s last regular sample
// every process that runs V8 does one full, memory-reducing collection, and one more sample, once they have settled,
// gives the `.collected` rows that P-mem and P-heap compare (e2e/support/load-collect.ts takes it). With DL-63's
// --no-memory-pool, freed pages go back at once, so the footprint after a collection follows what the process still
// holds. The rows at the last regular sample stay, as information.

/** The suffix of the rows read after `cool`'s collection pass. */
export const COLLECTED = '.collected';

/**
 * The roles that run no V8, read after the pass as they stand: Electron's GPU and utility processes (the scene's hosts
 * all run detached, none as a utility process) and the session host, which is Go.
 */
export const NO_V8_ROLES: ReadonlySet<string> = new Set(['gpu', 'utility', 'session-host']);

/**
 * The `.collected` rows from the sample after the pass: each role's footprint and the sums, as windowMetrics sums them
 * (`maws`, `tabs` apart). A role that runs V8 has a reading only when the pass collected every one of its processes
 * (`collected`, by pid), else null, so a row is never a reading taken without a collection; a role that runs no V8 is read
 * as it stands. The stub engines are the scene's, collected by nothing: they have no row.
 */
export function collectedMetrics(sample: Sample, collected: ReadonlySet<number>): Record<string, Metric> {
  const metrics: Record<string, Metric> = {};
  const sums = new Map<string, number | null>();
  for (const role of [...new Set(sample.procs.map((p) => p.role))].sort()) {
    if (role === 'stub') continue;
    const procs = sample.procs.filter((p) => p.role === role);
    const read = procs.every((p) => p.footprintKiB !== null && (NO_V8_ROLES.has(role) || collected.has(p.pid)));
    const mem = read ? round(procs.reduce((sum, p) => sum + p.footprintKiB!, 0) / 1_024) : null;
    metrics[`mem.${role}${COLLECTED}`] = { value: mem, unit: 'MiB' };
    const sum = APART[role] ?? 'maws';
    const was = sums.has(sum) ? sums.get(sum)! : 0;
    sums.set(sum, was === null || mem === null ? null : was + mem);
  }
  for (const [sum, mem] of sums) metrics[`mem.${sum}${COLLECTED}`] = { value: mem === null ? null : round(mem), unit: 'MiB' };
  return metrics;
}

// ---- the machine's other work ---------------------------------------------------------------------------------------

// The cores other work may use before a window is void (DL-44): the measured lane's steady background is about 2.1
// cores of its 10 (l2diag3 to l2diag5, the scene's own tree left out), and a window is void only when other work adds
// more than about one more core on average.
export const OUTSIDE_LIMIT_CORES = 3.4;

const busyMs = (t: CpuTimes) => t.user + t.nice + t.sys + t.irq;

/**
 * The cores the rest of the machine used over a window, on average: every core's busy time between the window's first
 * and last sample, less the CPU time of the scene's own tree (each process from its first to its last reading in the
 * window, stubs and browser tabs included), over the window's span. Null when the samples carry no two machine readings.
 */
export function outsideCores(samples: readonly Sample[]): number | null {
  const timed = [...samples].filter((s) => s.machine !== undefined).sort((x, y) => x.at - y.at);
  if (timed.length < 2) return null;
  const first = timed[0]!;
  const last = timed.at(-1)!;
  const spanMs = last.at - first.at;
  if (spanMs <= 0) return null;
  const seen = new Map<number, { from: number; to: number }>();
  for (const sample of timed)
    for (const p of sample.procs) {
      if (p.cpuMs === null) continue;
      const was = seen.get(p.pid);
      seen.set(p.pid, { from: was?.from ?? p.cpuMs, to: p.cpuMs });
    }
  let treeMs = 0;
  for (const { from, to } of seen.values()) treeMs += to - from;
  return round((busyMs(last.machine!) - busyMs(first.machine!) - treeMs) / spanMs, 2);
}

/** Why a window is void on the machine's other work, or null when it is not (DL-44). */
export function cpuVoid(samples: readonly Sample[]): string | null {
  return coresVoid(outsideCores(samples));
}

const coresVoid = (cores: number | null): string | null => (cores === null ? 'no CPU reading' : cores > OUTSIDE_LIMIT_CORES ? `other work used ${cores.toFixed(1)} cores (limit ${OUTSIDE_LIMIT_CORES})` : null);
const quietAt = (cores: number | null) => cores !== null && cores <= OUTSIDE_LIMIT_CORES;

// ---- the machine's other work in bursts (DL-65) -----------------------------------------------------------------------
//
// Other work on the measured lane comes in bursts, and a window it voids is otherwise lost to the whole run. An arm waits
// for quiet where waiting moves no reading, and retakes a window only where the retake reads what the window means. The
// scene is read on two clocks. The build starts one: the hidden browser tabs suspend ten minutes after it, about 2.5
// minutes into `stream`, and when they did in Landing 1's comparison the tabs' CPU fell 2.8 s/min and the GPU's 3.6, so
// a minute's shift of `stream` moves its readings past the floor; `settle` to `stream` are each read at their place on
// it. The streams' end starts the other, which `cool` reads from. So an arm waits before it launches and before its
// build, which moves neither clock, and inside the scene waits for and retakes `stream.burst` alone: the renderer's
// frames it reads are touched by neither clock, and it is the one window past `stream` that the comparison reads.

// The span other work is read over before a window starts, and how often: the sampler's period.
export const QUIET_SPAN_MS = 60_000;
export const QUIET_POLL_MS = 5_000;
// What the test's timeout gives each arm past its windows (setup, edges, teardown), and the margin past every arm.
export const ARM_SETUP_MINUTES = 8;
export const TIMEOUT_MARGIN_MINUTES = 10;
// An A/B/A's spare: the 20 minutes its job holds for a pinned product's own build (E2E_MINUTES, ee0d8c7f7), which an
// unpinned comparison never spent. A pinned build spends it first; the waits and retakes spend what is left.
export const AB_SPARE_MINUTES = 20;
// The longest wait before a take of `stream.burst`: the background and untabbed streamers' gap between directives stays
// far under their 15-minute idle release.
const BURST_WAIT_MS = 2 * 60_000;
// A retake's edges besides its clock: the directive started, closed and its burst read.
const RETAKE_EDGE_MS = 30_000;
const MAX_RETAKES = 1;

/** An arm's planned length in minutes: the windows it plays and ARM_SETUP_MINUTES. */
export const armMinutes = (windows: readonly LoadWindow[]): number => windows.reduce((sum, w) => sum + w.seconds, 0) / 60 + ARM_SETUP_MINUTES;

/** The load test's timeout in minutes: each arm's planned length, an A/B/A's spare whether or not it pins a product, and the margin. */
export function testMinutes(config: Pick<LoadConfig, 'windows' | 'ab'>): number {
  return config.ab ? armMinutes(config.windows) * 3 + AB_SPARE_MINUTES + TIMEOUT_MARGIN_MINUTES : armMinutes(config.windows) + TIMEOUT_MARGIN_MINUTES;
}

/**
 * What an arm may still spend on waits and retakes: the deadline less the arm's start, its planned length, what it spent
 * already, each later arm's planned length and the margin. An arm that runs under its plan is not credited, so a slow one
 * after it still fits; a single run's timeout holds no spare, so it has none.
 */
export function spareMs(o: { deadline: number; armStart: number; spentMs: number; armMs: number; armsAfter: number }): number {
  return Math.max(0, o.deadline - o.armStart - o.armMs - o.spentMs - o.armsAfter * o.armMs - TIMEOUT_MARGIN_MINUTES * 60_000);
}

/**
 * Whether a run's arms wait for quiet and retake: an A/B/A of the measured scene only. A single run's job holds no spare,
 * so it takes the path it always took, its summary and table as before (#1050's baseline is single runs: a window other
 * work voids there means another run); the counted scene reads no CPU.
 */
export const waitsForQuiet = (config: Pick<LoadConfig, 'mode' | 'ab'>): boolean => config.mode === 'measured' && config.ab;

/**
 * Other work's cores over the last `spanMs` before `now`, read from `since` on; null until the readings cover it (to
 * within two periods). Before a launch the machine meter reads no tree, so `since` starts it after the instrument's own
 * work (the last arm's close, the checkout's reset, a pinned product's build), which would otherwise read as other work.
 */
export function quietCores(samples: readonly Sample[], now: number, since = -Infinity, spanMs = QUIET_SPAN_MS): number | null {
  const inside = samplesIn(samples, Math.max(since, now - spanMs), now)
    .filter((s) => s.machine !== undefined)
    .sort((x, y) => x.at - y.at);
  if (inside.length < 2 || inside.at(-1)!.at - inside[0]!.at < spanMs - 2 * QUIET_POLL_MS) return null;
  return outsideCores(inside);
}

/**
 * Waits until `read` (quietCores) is at or under the limit, or `boundMs` has passed, reading every `pollMs`. `cores` and
 * `after` are its first and last readings; `loud`, whether any reading was over the limit, which tells a wait for other
 * work from one for the readings to cover their span.
 */
export async function waitForQuiet(read: () => number | null, o: { boundMs: number; pollMs?: number; sleep: (ms: number) => Promise<unknown>; now?: () => number }): Promise<{ ms: number; cores: number | null; after: number | null; quiet: boolean; loud: boolean }> {
  const now = o.now ?? Date.now;
  const start = now();
  const cores = read();
  let after = cores;
  let loud = cores !== null && !quietAt(cores);
  while (!quietAt(after) && now() - start < o.boundMs) {
    await o.sleep(Math.min(o.pollMs ?? QUIET_POLL_MS, start + o.boundMs - now()));
    after = read();
    if (after !== null && !quietAt(after)) loud = true;
  }
  return { ms: now() - start, cores, after, quiet: quietAt(after), loud };
}

/** How long an arm may wait for quiet before `before` (`launch`, `build`, or a window's take), given its spare. */
export function waitBoundMs(before: string, spare: number): number {
  if (before === 'launch' || before === 'build') return spare;
  return before === 'stream.burst' ? Math.min(BURST_WAIT_MS, spare) : 0;
}

// Why each window but `stream.burst` is not retaken: its reading is tied to a clock, or no comparison reads it.
const AFTER_BUILD = 'it reads the scene at its place after the build, where the hidden tabs suspend during stream';
const NO_COMPARISON = 'it enters no comparison';
const NOT_RETAKEN: Record<string, string> = {
  floor: NO_COMPARISON,
  settle: AFTER_BUILD,
  idle: AFTER_BUILD,
  'idle.panel-hidden': AFTER_BUILD,
  stream: AFTER_BUILD,
  'stream.board': NO_COMPARISON,
  'stream.window-hidden': NO_COMPARISON,
  cool: 'it reads the scene from the moment the streams end',
};

/**
 * Whether a take that other work made loud (`cores` over the limit) is played again: only `stream.burst`, once, after
 * its directives closed, and while the spare covers the retake (its clock and RETAKE_EDGE_MS); then `waitMs` is the
 * longest wait for quiet before it. Otherwise why not, or null when the take was not loud from other work.
 */
export function retakeOf(o: { window: string; seconds: number; takes: number; cores: number | null; closed: boolean; spareMs: number }): { retake: true; waitMs: number } | { retake: false; why: string | null } {
  if (o.cores === null || quietAt(o.cores)) return { retake: false, why: null };
  const held = NOT_RETAKEN[o.window];
  if (held !== undefined) return { retake: false, why: held };
  if (o.takes > MAX_RETAKES) return { retake: false, why: 'it was retaken once already' };
  if (!o.closed) return { retake: false, why: 'its directives had not closed' };
  const left = o.spareMs - o.seconds * 1_000 - RETAKE_EDGE_MS;
  if (left < 0) return { retake: false, why: 'the run has no spare time left for a retake' };
  return { retake: true, waitMs: waitBoundMs(o.window, left) };
}

/** Why a window's kept take is void on the machine's other work, with what the arm did about it (DL-65); null when it is not. */
export function loadVoid(cores: number | null, o: { setAside: readonly number[]; why: string | null }): string | null {
  const reason = coresVoid(cores);
  if (reason === null || cores === null) return reason;
  if (o.setAside.length > 0) return `${reason} in its retake, after ${o.setAside.map((c) => c.toFixed(1)).join(' and ')} in the take set aside (DL-65)`;
  return o.why === null ? reason : `${reason}; not retaken: ${o.why} (DL-65)`;
}

/** The highest 1-minute load inside a window, the reading just before it included: a column, read by no verdict. */
export function peakLoad(host: readonly { at: number; load1: number }[], from: number, to: number): number | null {
  const sorted = [...host].sort((x, y) => x.at - y.at);
  const before = sorted.filter((h) => h.at <= from).at(-1);
  const inside = [...(before ? [before] : []), ...sorted.filter((h) => h.at > from && h.at <= to)];
  return inside.length === 0 ? null : Math.max(...inside.map((h) => h.load1));
}

// ---- the probe's counters ------------------------------------------------------------------------------------------

// One line of a process's probe file (Interfaces §A); the fields the scene reads.
export interface ProbeLine {
  at: number;
  role: 'main' | 'mawsd' | 'engine-host' | 'pty-host' | 'render-host';
  pid: number;
  run: string;
  counters: Record<string, { n: number; bytes: number | null }>;
  gauges: Record<string, number>;
  mem: { rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number };
  loop: { p50: number; p99: number; max: number };
  statuses?: StatusSent[]; // the engine host's alone, and only on a line whose period sent one
}

// A status the engine host sent, as its line says it (src/engine-host/load-counts.ts `countStatusOut`): the fields that
// moved since the session's last one, and the two memory figures it carries, before and after.
export interface StatusSent {
  session: string;
  at: number;
  moved: string[];
  rssKiB: [number | null, number | null]; // the engine's own process
  treeRssKiB: [number | null, number | null]; // with its children
}

// Design §5's rule for a memory sample: published once the tree has moved by this fraction of the last figure published.
// The scene's own copy, not the product's constant, so a product that publishes at less is seen to.
const MEMORY_STEP = 0.02;

/**
 * Whether a status of an idle session was owed to it: nothing moved in it but the memory figure, by the rule's fraction or
 * more, and it was the engine's own process that moved, not what runs under it (an idle engine has no children, so a
 * tree that moved otherwise is something MAWS put there). An engine's size moves with nothing said to it: its garbage is
 * collected, or the machine, short of memory, compresses its pages and gives them back.
 */
export function owedStatus({ moved, rssKiB, treeRssKiB }: StatusSent): boolean {
  const [before, after] = treeRssKiB;
  if (moved.length !== 1 || moved[0] !== 'memory' || before === null || after === null || rssKiB[0] === null || rssKiB[1] === null) return false;
  return Math.abs(after - before) >= before * MEMORY_STEP && before - rssKiB[0] === after - rssKiB[1];
}

/** A status in one line: the fields it moved, its memory figures when it moved those, and whether it was owed. */
export function statusLine(status: StatusSent): string {
  const [before, after] = status.treeRssKiB;
  const memory = !status.moved.includes('memory') ? '' : ` (${before ?? 'unread'} to ${after ?? 'unread'} KiB${before && after !== null ? `, ${after < before ? '' : '+'}${(((after - before) / before) * 100).toFixed(1)}%` : ''})`;
  return `${status.session} moved ${status.moved.join(', ') || 'nothing'}${memory}: ${owedStatus(status) ? 'owed, the engine’s own memory by the 2% rule' : 'not owed'}`;
}

/**
 * What each role counted between `from` and `to`, as `<role>:<counter>`: per process run, from its last line at or
 * before `from` (from zero when the run began inside) to its last line at or before `to`; `seconds`, the span the
 * window's lines cover. A run is a process's arming of its probe: its counters start from zero with it. `statuses`: the
 * statuses on the same lines the counts are read from.
 */
export function probeDelta(lines: readonly ProbeLine[], from: number, to: number): { counters: Record<string, number>; bytes: Record<string, number>; seconds: number; statuses: StatusSent[] } {
  const runs = new Map<string, ProbeLine[]>();
  for (const line of lines) {
    const key = `${line.role}\u0000${line.pid}\u0000${line.run}`;
    runs.set(key, [...(runs.get(key) ?? []), line]);
  }
  const counters: Record<string, number> = {};
  const bytes: Record<string, number> = {};
  const statuses: StatusSent[] = [];
  let span = 0;
  for (const own of runs.values()) {
    own.sort((x, y) => x.at - y.at);
    const end = own.filter((l) => l.at <= to).at(-1);
    if (!end || end.at <= from) continue;
    const start = own.filter((l) => l.at <= from).at(-1);
    span = Math.max(span, end.at - (start?.at ?? from));
    for (const line of own) if (line.at <= end.at && (start === undefined || line.at > start.at)) statuses.push(...(line.statuses ?? []));
    for (const [name, { n, bytes: b }] of Object.entries(end.counters)) {
      const key = `${end.role}:${name}`;
      const moved = n - (start?.counters[name]?.n ?? 0);
      if (moved !== 0) counters[key] = (counters[key] ?? 0) + moved;
      if (b !== null) bytes[key] = (bytes[key] ?? 0) + b - (start?.counters[name]?.bytes ?? 0);
    }
  }
  return { counters, bytes, seconds: span / 1_000, statuses };
}

// The roles whose probe every counted reading depends on: the hops H1 to H3, the statuses, the spawns and listings.
export const PROBE_ROLES = ['main', 'mawsd', 'engine-host'] as const;

/** The roles a window's counts need: the floor runs before any session is made, so only main is sure to be up. */
export const probeRolesOf = (window: string): readonly string[] => (window === 'floor' ? ['main'] : PROBE_ROLES);

/**
 * The roles of `required` whose probe did not report near both of the window's edges (a line within two periods of its
 * start, and one within two periods before its end): a role that reported once and stopped, or began late, would read as
 * a low count or none, so what it counted there is unknown, not zero.
 */
export function probeGaps(lines: readonly ProbeLine[], from: number, to: number, required: readonly string[] = PROBE_ROLES, periodMs = 5_000): string[] {
  const near = (role: string, lo: number, hi: number) => lines.some((l) => l.role === role && l.at >= lo && l.at <= hi);
  return required.filter((role) => !(near(role, from - 2 * periodMs, from + 2 * periodMs) && near(role, to - 2 * periodMs, to)));
}

/**
 * Where a window's counts start, once its own state is set at `after` (the side column hidden, say): the moment by which
 * every role in `roles` has written a probe line at or after `after`; null while one has not. The probe cannot be asked
 * for a line, so each role's next line is the fresh reading of its counters. probeDelta counts each role from its last
 * line at or before a window's start, so with the start here a command that ended during the setup, a visible panel's
 * last listing among them, is never the window's. What the edge cannot tell apart, since a counter moves when its command
 * ends: a command that started after `after` and ended before the edge (within one probe period) is not counted, and one
 * that started before `after` and is still running at the edge is.
 */
export function countEdge(lines: readonly ProbeLine[], after: number, roles: readonly string[]): number | null {
  let edge = after;
  for (const role of roles) {
    const first = lines.filter((l) => l.role === role && l.at >= after).reduce<number | null>((min, l) => (min === null || l.at < min ? l.at : min), null);
    if (first === null) return null;
    edge = Math.max(edge, first);
  }
  return edge;
}

// ---- the counted readings ------------------------------------------------------------------------------------------

export interface SceneSessions {
  shown: string; // the streaming session shown in its tab
  unshown: string[]; // the streaming sessions in a background tab and with no tab
  streaming: string[];
  live: string[];
}

const sumOf = (counters: Record<string, number>, test: (name: string) => boolean) => Object.entries(counters).reduce((sum, [name, n]) => (test(name) ? sum + n : sum), 0);
const counterName = (qualified: string) => qualified.slice(qualified.indexOf(':') + 1);

/**
 * A window's counts: each hop by session per second (H0 the engine host's frames, H1 its batches out, H2 mawsd's, H3
 * main's to the windows, H4 the page's payloads, validations and listener runs), spawns, listings and reads per minute,
 * the attributed timers in ms per second; and the readings LOAD_COUNT_BUDGET holds (Acceptance 3, 4 and 5).
 * `roots` is the number of checkouts a visible consumer holds.
 */
export function countReadings(input: {
  counters: Record<string, number>;
  bytes: Record<string, number>; // what the counters carried, as probeDelta keys them
  statuses?: readonly StatusSent[]; // the statuses the counters counted (probeDelta); absent, none of them is known to be owed
  renderer: Record<string, number> | null; // null: the build has no page probe
  gauges?: Record<string, number> | null; // the page probe's gauges at the window's end edge; null or absent: not read
  seconds: number;
  sessions: SceneSessions;
  idle: readonly string[]; // the sessions idle throughout this window, a streamer among them before its stream
  gaps: readonly string[]; // probeGaps: a role missing here leaves every reading unknown
  roots: number;
}): { metrics: Record<string, Metric>; readings: Record<string, number | null> } {
  const { counters, bytes, statuses = [], renderer, gauges = null, seconds, sessions, idle, gaps, roots } = input;
  const metrics: Record<string, Metric> = {};
  const perSecond = (n: number) => round(n / seconds);
  const perMinute = (n: number) => round((n * 60) / seconds);
  const hop = (role: string, prefix: string, session: string) => counters[`${role}:${prefix}#${session}`] ?? 0;
  const frames = (session: string) => sumOf(counters, (q) => q.startsWith('engine-host:frames.in.') && q.endsWith(`#${session}`));
  const batches = { h1: ['engine-host', 'socket.out.session.eventBatch'], h2: ['mawsd', 'socket.out.session.eventBatch'], h3: ['main', 'windows.out.session.eventBatch'] } as const;
  for (const session of sessions.live) {
    metrics[`h0.frames#${session}`] = { value: perSecond(frames(session)), unit: '/s' };
    for (const [id, [role, prefix]] of Object.entries(batches)) metrics[`${id}.batches#${session}`] = { value: perSecond(hop(role, prefix, session)), unit: '/s' };
    // bytes at H1 and H2 only: main counts messages and events, not bytes (Design §1, P-msgs)
    for (const id of ['h1', 'h2'] as const) metrics[`${id}.bytes#${session}`] = { value: perSecond(bytes[`${batches[id][0]}:${batches[id][1]}#${session}`] ?? 0), unit: 'B/s' };
    metrics[`status.out#${session}`] = { value: hop('engine-host', 'status.out', session), unit: 'count' };
  }
  const page = (name: string) => (renderer === null ? null : perSecond(renderer[name] ?? 0));
  metrics['h4.payloads'] = { value: page('ipc.in.session.eventBatch'), unit: '/s' };
  metrics['h4.validations'] = { value: page('ipc.validate.session.eventBatch'), unit: '/s' };
  metrics['h4.listeners'] = { value: page('ipc.listener.session.eventBatch'), unit: '/s' };
  metrics['h4.prescans'] = { value: renderer !== null && 'ipc.prescan.session.eventBatch' in renderer ? page('ipc.prescan.session.eventBatch') : null, unit: '/s' }; // M3 adds the pre-scan
  // spawns, listings and reads, every role together
  const byName = new Map<string, number>();
  for (const [qualified, n] of Object.entries(counters)) byName.set(counterName(qualified), (byName.get(counterName(qualified)) ?? 0) + n);
  for (const [name, n] of byName) {
    if (name.startsWith('spawn.') && !name.endsWith('.ms')) metrics[name] = { value: perMinute(n), unit: '/min' };
    if (name === 'files.list' || name === 'usage.readdir') metrics[name] = { value: perMinute(n), unit: '/min' };
  }
  for (const [qualified, n] of Object.entries(counters)) if (counterName(qualified).startsWith('time.')) metrics[qualified] = { value: perSecond(n), unit: 'ms/s' };
  for (const [name, n] of Object.entries(renderer ?? {})) if (name.startsWith('time.')) metrics[`renderer:${name}`] = { value: perSecond(n), unit: 'ms/s' };

  // the unshown sessions' batches as a share of the shown session's, on each batched hop, the worst unshown session
  const share = (role: string, prefix: string) => {
    const shown = hop(role, prefix, sessions.shown);
    if (shown === 0) return null;
    return round((Math.max(0, ...sessions.unshown.map((s) => hop(role, prefix, s))) / shown) * 100);
  };
  const gitForms = [...byName].filter(([name]) => name.startsWith('spawn.git.') && name !== 'spawn.git.ms' && !name.endsWith('.ms'));
  // H4 (M3): the page's counts, over the window. What the unshown sessions' batches of deltas alone cost past their
  // pre-scan (the client's `ipc.deltas.*#<session>`), read only once every unshown session had such a batch; the batches
  // carrying a prompt ask, counted whatever was declared, that the listeners declaring `plugin.ask` ran on other than
  // exactly once (`ipc.ask.not-once`: none or several, so a miss and a double never cancel); and the batches that arrived
  // and were not pre-scanned. With nothing of the kind in the window, or no page probe, there is no reading, never a zero.
  const counted = (name: string) => renderer?.[name] ?? 0;
  const unshownDeltas = (step: string) => sessions.unshown.reduce((sum, s) => sum + counted(`ipc.deltas.${step}#${s}`), 0);
  const deltasRead = renderer !== null && sessions.unshown.length > 0 && sessions.unshown.every((s) => counted(`ipc.deltas.prescan#${s}`) > 0);
  const arrived = counted('ipc.in.session.eventBatch');
  const sent = idle.reduce((sum, s) => sum + hop('engine-host', 'status.out', s), 0);
  const owed = statuses.filter((status) => idle.includes(status.session) && owedStatus(status)).length;
  const readings: Record<string, number | null> = {
    // every status of an idle session but those owed to it (owedStatus), which are counted beside it
    'status.out.unchanged': sent - owed,
    'status.out.memory': owed,
    'h1.unshown-share': share(...batches.h1),
    'h2.unshown-share': share(...batches.h2),
    'h3.unshown-share': share(...batches.h3),
    'files.list': perMinute(byName.get('files.list') ?? 0),
    // perf-under-load M19: the file events mawsd's git watcher missed in the window (a timed re-read that found a change
    // no event told; `git.missed`), a count, not a rate
    'git.missed': byName.get('git.missed') ?? 0,
    'spawn.git.status': perMinute(gitForms.filter(([name]) => name === 'spawn.git.status').reduce((sum, [, n]) => sum + n, 0)) / roots,
    'spawn.git.other': perMinute(gitForms.filter(([name]) => name !== 'spawn.git.status').reduce((sum, [, n]) => sum + n, 0)) / roots,
    // each git form apart, per minute per root (gitPassCheck): a status pass's own three always, 0 when none ran
    ...Object.fromEntries(STATUS_PASS_FORMS.map((form) => [`spawn.git.${form}`, 0])),
    ...Object.fromEntries(gitForms.filter(([name]) => name !== 'spawn.git.status').map(([name, n]) => [name, perMinute(n) / roots])),
    // the span the counts cover, so a check can turn a rate back into the count it was read from (gitPassCheck)
    seconds,
    'h4.unwanted.validations': deltasRead ? unshownDeltas('validate') : null,
    'h4.unwanted.listeners': deltasRead ? unshownDeltas('listener') : null,
    // read only when every ask batch was classified (once + not-once = batches): a skipped classification is no reading, never a zero
    'h4.asks.not-once': counted('ipc.ask.batches') > 0 && counted('ipc.ask.once') + counted('ipc.ask.not-once') === counted('ipc.ask.batches') ? counted('ipc.ask.not-once') : null,
    'h4.unscanned': arrived > 0 ? Math.abs(arrived - counted('ipc.prescan.session.eventBatch')) : null,
    // perf-under-load M7: the holds the panel's surfaces keep at the window's end (a level, not a count over it); gauges
    // that name no panel owner were never fed by one, so they give no reading, never a 0
    'holds.panel': gauges === null || !Object.keys(gauges).some(isPanelHold) ? null : sumOf(gauges, isPanelHold),
  };
  if (gaps.length > 0) {
    // unknown, never zero: every reading, and every metric the processes' counters gave (the page's own stay)
    for (const key of Object.keys(readings)) readings[key] = null;
    for (const [key, metric] of Object.entries(metrics)) if (!key.startsWith('h4.') && !key.startsWith('renderer:')) metric.value = null;
  }
  return { metrics, readings };
}

/**
 * H0's parity over a whole run (Acceptance 4): the streaming sessions whose stream rows the engine host received
 * (`frames.in.stream_event#<session>` at its last line, read once every directive has ended and a probe line has followed)
 * differ at all from what their stubs wrote. Read over the run, since the probe's lines and the stubs' counts are taken at
 * different moments of a window's edge; the host drained, the counts are exact.
 */
export function h0Unmatched(received: Record<string, number>, written: Record<string, number>, streaming: readonly string[]): number {
  return streaming.filter((s) => (received[s] ?? 0) !== (written[s] ?? 0)).length;
}

// perf-under-load M7 (board 951): the owners of the side column's holds, by the gauges the git and Files stores keep by
// owner (`git.holds.<owner>`, `files.holds.<owner>`): Files, its file tabs (the scene's are the side column's; a main-area
// file tab shown would hold under `viewer` too), Review and Source control. The cards are the main region's.
export const PANEL_OWNERS = ['files', 'viewer', 'review', 'scm'] as const;
const holdsOf = (owner: string) => [`git.holds.${owner}`, `files.holds.${owner}`];
const isPanelHold = (name: string) => PANEL_OWNERS.some((owner) => holdsOf(owner).includes(name));

/**
 * The owners in `owners` that hold nothing by `gauges` (perf-under-load M7, review round 1): read before the side column
 * is hidden, so a `holds.panel` of 0 after it means the holds were given back, not that they were never taken.
 */
/**
 * Whether an arm checks the panel's holds before the side column hides (perf-under-load M7, review round 2): only a
 * counted run of the head build. The holds gauges came with M7, so an older build (an A/B run's base) has none, and a
 * measured run asserts nothing about them; checking there would void the arm for something it cannot show.
 */
export function checksPanelHolds(mode: LoadConfig['mode'], build: 'base' | 'head'): boolean {
  return mode === 'counted' && build === 'head';
}

export function unheldOwners(gauges: Record<string, number> | null, owners: readonly string[]): string[] {
  return owners.filter((owner) => !holdsOf(owner).some((name) => (gauges?.[name] ?? 0) > 0));
}

// ---- the counted budget --------------------------------------------------------------------------------------------

// `allowance`: a count a periodic timer drives over a fixed window passes one tick of the window's phase over its ceiling
// (the window can hold one tick more or less as the timer falls against its edges), in the reading's units; `max` stays
// the count read. No other entry has one.
export type CountBudgetEntry = { window: string; target: number } & ({ max: number; since: string; allowance?: number } | { pending: string });

// M1's first e2e:load-counts run on a macOS lane, whose readings set the ceilings below. A per-minute reading is a whole
// count over a window a few milliseconds past its minute (29.97 is 30 listings), so its ceiling is that whole count.
const FIRST_READ = '037356305';
// Landing 2's counted run on a macOS lane: the first to read M3's H4 counts and M7's holds gauges, each at its target,
// and the one where `status.out.unchanged` reached its target.
const LANDING2_READ = '8a2b626b1';
// The load-counts repair's first run: the first to record what each idle status moved (DL-68).
const OWED_READ = '0bc5402e3';

// For each counted bound of Acceptance, read in the window it names: the target once the tree has reached it, until then
// a ceiling at the count read at the first head that produces it (with that head), and pending, asserting nothing, while
// no head has produced it. Shares and rates are per minute or per cent as countReadings states.
const LOAD_COUNT_BUDGET: Record<string, CountBudgetEntry> = {
  // Acceptance 3: no status for a session whose state did not change, in `idle` (M10). Those owed to an engine whose own
  // memory moved are out of it (owedStatus, DL-68), so it reads the same on a loaded machine as on a quiet one
  'status.out.unchanged': { window: 'idle', target: 0, max: 0, since: LANDING2_READ },
  // the owed ones, at half the samples: ten idle sessions, sampled every 10 s for a minute, are 60. An engine at rest moves
  // and settles, and a machine short of memory has reached 25; figures that swing by the step at most samples are the
  // product's (two sources that disagree, engines it keeps waking), and each such status is owed when judged alone
  'status.out.memory': { window: 'idle', target: 30, max: 30, since: OWED_READ },
  // Acceptance 4, H0: each streaming session's frames reach the engine host as its stub emitted them
  'h0.unmatched': { window: 'stream', target: 0, max: 0, since: FIRST_READ }, // at its target from the first reading
  // H1 to H3 are reported, not bounded (LOAD_COUNT_REPORTED)
  // Acceptance 4, H4: a batch of deltas alone with no mounted reader costs one pre-scan and no validation or listener run;
  // a prompt ask batch reaches its declared listener exactly once; every batch that arrives is pre-scanned (counts over
  // the window). M3 added the counters; the first counted run that read them (8a2b626b1) read each at its target.
  'h4.unwanted.validations': { window: 'stream', target: 0, max: 0, since: LANDING2_READ },
  'h4.unwanted.listeners': { window: 'stream', target: 0, max: 0, since: LANDING2_READ },
  'h4.asks.not-once': { window: 'stream', target: 0, max: 0, since: LANDING2_READ },
  'h4.unscanned': { window: 'stream', target: 0, max: 0, since: LANDING2_READ },
  // Acceptance 5, with the panel hidden: no panel-owned hold (M7 adds the holds gauges), no directory listed, and at most
  // one git pass per 5 s per visible root, each pass exactly four commands. The commands besides status are held per pass
  // (gitPassCheck), never per minute: the watcher waits 30 times its own sweep's time between sweeps
  // (src/services/git/watcher.ts), so a faster machine makes more passes a minute, and a per-minute ceiling would measure
  // the machine (DL-47; final since M9 was cut, DL-49).
  'holds.panel': { window: 'idle.panel-hidden', target: 0, max: 0, since: LANDING2_READ }, // read from the page's gauges (PANEL_OWNERS)
  'files.list': { window: 'idle.panel-hidden', target: 0, max: 30, since: FIRST_READ, allowance: 1 }, // the 2 s listing: a tick is one listing
  // `git status` itself is held by gitStatusCheck (M19, DL-53): its bound depends on whether mawsd missed a file event
};

// Counted readings reported and never bounded, by reading: the window each is read in and why it has no bound. H1 to H3,
// an unshown session's batches as a share of the shown session's (Acceptance 4): M11, which would have bounded them, was
// cut (DL-50), and equal frame totals do not make equal batch counts in a sampled window, so a share can pass 100%.
const LOAD_COUNT_REPORTED: Record<string, { window: string; why: string }> = {
  'h1.unshown-share': { window: 'stream', why: 'DL-50' },
  'h2.unshown-share': { window: 'stream', why: 'DL-50' },
  'h3.unshown-share': { window: 'stream', why: 'DL-50' },
};

/** The budget held against a run's readings by window: misses fail the run; pending entries assert nothing; reported readings are said and fail nothing. */
export function budgetCheck(readings: Record<string, Record<string, number | null>>, budget: Record<string, CountBudgetEntry> = LOAD_COUNT_BUDGET): { misses: string[]; pending: string[]; reached: string[]; reported: string[] } {
  const misses: string[] = [];
  const pending: string[] = [];
  const reached: string[] = [];
  const reported = Object.entries(LOAD_COUNT_REPORTED).map(([key, { window, why }]) => `${key} in ${window}: ${readings[window]?.[key] ?? 'not read'} (reported, not bounded: ${why})`);
  for (const [key, entry] of Object.entries(budget)) {
    const at = `${key} in ${entry.window}`;
    if ('pending' in entry) {
      pending.push(`${at}: pending until ${entry.pending}`);
      continue;
    }
    const value = readings[entry.window]?.[key] ?? null;
    if (value === null) misses.push(`${at}: not read`);
    else if (value > entry.max + (entry.allowance ?? 0)) misses.push(`${at}: ${value} over its ceiling ${entry.max}${entry.allowance === undefined ? '' : ` and its tick of window phase (${entry.allowance})`} (read at ${entry.since})`);
    else if (value <= entry.target && entry.max > entry.target) reached.push(`${at}: ${value} reaches its target ${entry.target}; record the target`);
  }
  return { misses, pending, reached, reported };
}

// ---- the git status pass -------------------------------------------------------------------------------------------

// What one status pass spawns besides `git status` (src/services/git/service.ts's status): `rev-parse` for the root,
// `stash list`, and `config` for the remote's URL (the scene's checkout is detached, so it has no upstream).
const STATUS_PASS_FORMS = ['rev-parse', 'stash', 'config'] as const;
// The windows where git runs only as the watcher's passes: no session's tools or the panel's reads.
const PASS_WINDOWS = ['idle', 'idle.panel-hidden'];
// One tick of window phase: the window can hold one pass more or less as the passes fall against its edges.
const PASS_TICK = 1;

/**
 * Each window's git commands are whole status passes (Acceptance 5, DL-49): the commands besides status are three a
 * pass, each of rev-parse, stash and config one a pass, and no other form runs. One tick of window phase is allowed each
 * way: one pass for a form, three commands for their sum. The tick is a whole command, so it is held on counts: the
 * readings are per minute per root over the span the probe's lines cover (countReadings' `seconds`, never exactly a
 * minute), and are turned back into the counts they were read from. A reading written before the forms were counted
 * apart is held on its sum alone.
 */
export function gitPassCheck(readings: Record<string, Record<string, number | null>>, windows: readonly string[] = PASS_WINDOWS): string[] {
  const misses: string[] = [];
  for (const name of windows) {
    const at = readings[name];
    const seconds = at?.seconds ?? null;
    const counted = (key: string) => {
      const rate = at?.[key];
      return rate === undefined || rate === null || seconds === null ? null : Math.round(((rate * seconds) / 60) * 100) / 100;
    };
    const status = counted('spawn.git.status');
    const other = counted('spawn.git.other');
    if (status === null || other === null) {
      misses.push(`git in ${name}: not read`);
      continue;
    }
    const span = `in ${seconds} s`;
    const want = STATUS_PASS_FORMS.length;
    if (Math.abs(other - want * status) > want * PASS_TICK) misses.push(`git in ${name}: ${other} commands besides status against ${status} status passes ${span} (${want} a pass, within ${want * PASS_TICK})`);
    for (const form of STATUS_PASS_FORMS) {
      const n = counted(`spawn.git.${form}`);
      if (n !== null && Math.abs(n - status) > PASS_TICK) misses.push(`git in ${name}: ${form} ${n} against ${status} status passes ${span} (1 a pass, within ${PASS_TICK})`);
    }
    const foreign = Object.keys(at!)
      .filter((key) => key.startsWith('spawn.git.'))
      .map((key) => key.slice('spawn.git.'.length))
      .filter((form) => form !== 'status' && form !== 'other' && !(STATUS_PASS_FORMS as readonly string[]).includes(form))
      .sort();
    for (const form of foreign) {
      const n = counted(`spawn.git.${form}`) ?? 0;
      if (n > 0) misses.push(`git in ${name}: ${form} ${n} ${span}, not a status pass’s command`);
    }
  }
  return misses;
}

// ---- the git status rate (M19) -------------------------------------------------------------------------------------

// perf-under-load M19 (Design §7a, DL-53): a shown root is re-read once a minute on a Mac whose file events arrive; a root
// only listed, never. After a missed file event, #908's bound: one read per 5 s.
export const SHOWN_STATUS_PERIOD_S = 60;
export const MISSED_STATUS_PERIOD_S = 5;

/**
 * `git status` in each of `windows` (Acceptance 5, DL-53), held in whole reads over the span the probe saw, as
 * gitPassCheck holds its passes: reads a period apart number at most `floor(span / period) + 1` in a span, the one more
 * being the window's phase. The period is SHOWN_STATUS_PERIOD_S per shown root, or MISSED_STATUS_PERIOD_S once mawsd
 * missed a file event by the window's end (`git.missed.run`, counted from the arm's start), and the report says which.
 * The scene's one checkout is shown (the composer and the cards hold it), so a read of a root only listed would be one
 * too many. The readings are per minute per shown root (countReadings' `roots`). `report` is a line a window.
 */
export function gitStatusCheck(readings: Record<string, Record<string, number | null>>, windows: readonly string[] = PASS_WINDOWS): { misses: string[]; report: string[] } {
  const misses: string[] = [];
  const report: string[] = [];
  for (const name of windows) {
    const at = readings[name];
    const rate = at?.['spawn.git.status'] ?? null;
    const seconds = at?.seconds ?? null;
    const missed = at?.['git.missed.run'] ?? null;
    if (rate === null || seconds === null || missed === null) {
      misses.push(`git status in ${name}: not read`);
      continue;
    }
    const reads = Math.round(((rate * seconds) / 60) * 100) / 100;
    const period = missed > 0 ? MISSED_STATUS_PERIOD_S : SHOWN_STATUS_PERIOD_S;
    const bound = Math.floor(seconds / period) + 1;
    const inWindow = at?.['git.missed'] ?? 0;
    const why = missed > 0 ? `mawsd logged ${missed} missed file event${missed === 1 ? '' : 's'} by this window’s end (${inWindow} in it), so the bound is #908’s, one read per 5 s` : 'no missed file event logged, so the bound is one read a minute per shown root';
    const line = `git status in ${name}: ${reads} read${reads === 1 ? '' : 's'} in ${seconds} s, at most ${bound} (one per ${period} s and one for the window’s phase): ${why}`;
    report.push(line);
    if (reads > bound) misses.push(line);
  }
  return { misses, report };
}

// ---- the long tasks ------------------------------------------------------------------------------------------------

/**
 * The page's long tasks since its last read (e2e/support/load-page.ts): each task's start, on the wall clock the window
 * edges are read on, and its length; and the start of the latest task the page dropped past its bound (null: none).
 */
export interface LongTaskRead {
  entries: { at: number; ms: number }[];
  droppedThrough: number | null;
}

/**
 * A window's long tasks: those that started inside its clock, `from` to `to`, whenever the page was read. Null when the
 * page dropped a task that could have started inside, since the count would be low, not known.
 */
export function longTasksIn(read: LongTaskRead, from: number, to: number): { count: number; ms: number } | null {
  if (read.droppedThrough !== null && read.droppedThrough >= from) return null;
  const inside = read.entries.filter((e) => e.at >= from && e.at <= to);
  return { count: inside.length, ms: inside.reduce((sum, e) => sum + e.ms, 0) };
}

// ---- the validity checks -------------------------------------------------------------------------------------------

// One directive a stub was given: what it played, and how far (a directive under way has no end yet).
export interface StubDirective {
  profile: string;
  seconds: number;
  startedAt: number;
  endedAt: number | null;
  playedSeconds: number;
  append?: boolean;
}

// A stub's counts file (test/support/latency-engine-stub.mjs's load mode, Interfaces §B), one per stub process.
export interface StubCounts {
  sessionId: string;
  pid: number;
  at: number;
  frames: Record<string, number>;
  directives: StubDirective[];
  prompts: { asked: number; answered: number };
  transcriptBytes: number;
  toolWrites: number;
  images: number; // the base64 images its tool results carried
  launch: string; // the process's own id, as its starts-file line has it
  ack: string | null; // the last request token it answered
  exited: boolean; // written at the process's exit
}

// ---- asking the stubs for their counts -----------------------------------------------------------------------------

/**
 * The launches (each stub process's own id, from the starts file) that have not answered a counts request: answered is a
 * counts file of that launch whose `ack` is the request's token, or whose `exited` says its exit wrote its last counts.
 * Keyed by launch, not pid, so a pid reused by another process answers for nothing; no process is signalled (the stub
 * polls for the token), so none can be wrongly named.
 */
export function unanswered(starts: readonly { launch: string }[], counts: readonly StubCounts[], token: string): string[] {
  return starts.map((x) => x.launch).filter((launch) => !counts.some((c) => c.launch === launch && (c.ack === token || c.exited)));
}

/**
 * The stubs' counts the prompt asks check reads (board 951): read now, and again every `pauseMs` while some ask they hold
 * is open, until none is or `byMs` has passed; the last read either way. An unshown session's ask is open the host's 4 s
 * until refused, and the sessions' asks run in step from their attach, so a single read at a fixed moment can find every
 * unshown session's latest ask open at once; one never answered stays open to the bound and the check says so.
 */
export async function drainedCounts<T>(read: () => Promise<T>, drained: (counts: T) => boolean, o: { byMs: number; pauseMs: number; sleep: (ms: number) => Promise<unknown>; now?: () => number }): Promise<T> {
  const now = o.now ?? Date.now;
  const by = now() + o.byMs;
  let counts = await read();
  while (!drained(counts) && now() < by) {
    await o.sleep(o.pauseMs);
    counts = await read();
  }
  return counts;
}

const check = (name: string, problems: string[]): Validity => ({ check: name, ok: problems.length === 0, detail: problems.join('; ') });
const sumFrames = (counts: readonly StubCounts[]) => {
  const out: Record<string, number> = {};
  for (const c of counts) for (const [kind, n] of Object.entries(c.frames)) out[kind] = (out[kind] ?? 0) + n;
  return out;
};

/**
 * A build that has the probe (the tested arm, and any base that carries it) proves it in every window it played: each
 * role PROBE_ROLES names wrote a line inside it (`gaps`, probeGaps'), and the page's probe answered. What it would have
 * counted is otherwise unknown, and a count must never read an absent source as zero.
 */
export function probeCheck(windows: readonly { name: string; gaps: readonly string[] }[], page: boolean): Validity {
  const problems = windows.flatMap((w) => w.gaps.map((role) => `no ${role} line in ${w.name}`));
  if (!page) problems.push('the page has no probe');
  return check('probe', problems);
}

/** A directive the scene sent: what it asked the stub to play, and for how long. */
export interface SentDirective {
  profile: string;
  seconds: number;
}

// How far a stream's directive may sit from its window's clock: the clock starts at the last of the window's directives
// to start, so each started at most this long before it, and each must still have been playing at its end.
const STREAM_SKEW_MS = 3_000;

/**
 * A window's streams (Design §1's frame mix, window by window), from three readings of each streaming session's counts:
 * `before` at the window's start edge (before its directives were sent), `atEnd` at its end edge, and `closed` once each
 * directive has closed. The directives played are exactly those sent, each the profile and length sent; each started
 * within STREAM_SKEW_MS before the window's clock and was still playing at its end (`closed`'s end at most the skew before
 * it); at the end edge each had played its length but the skew; the frames between the two edges are, kind by kind, within
 * 5% of the profile's for what had played by then; and each closed after. A launch that starts inside (a resume) counts
 * from zero.
 */
export function windowStreamCheck(window: { name: string; from: number; to: number }, sessions: readonly { id: string; sent: readonly SentDirective[]; before: readonly StubCounts[]; atEnd: readonly StubCounts[]; closed: readonly StubCounts[] }[], expected: (directive: StubDirective) => Record<string, number>): Validity {
  const problems: string[] = [];
  const key = (c: StubCounts, d: StubDirective) => `${c.launch}:${d.startedAt}`;
  const newOf = (before: readonly StubCounts[], list: readonly StubCounts[]) => {
    const seen = new Set(before.flatMap((c) => c.directives.map((d) => key(c, d))));
    return list.flatMap((c) => c.directives.filter((d) => !seen.has(key(c, d))).map((d) => ({ key: key(c, d), d }))).sort((x, y) => x.d.startedAt - y.d.startedAt);
  };
  const s = (ms: number) => `${Math.round(ms / 100) / 10} s`;
  for (const { id, sent, before, atEnd, closed } of sessions) {
    const at = `${id} in ${window.name}`;
    if (closed.length === 0 || atEnd.length === 0) {
      problems.push(`${at}: no counts`);
      continue;
    }
    const played = newOf(before, closed);
    const edge = new Map(newOf(before, atEnd).map((x) => [x.key, x.d]));
    if (played.length !== sent.length) problems.push(`${at}: played ${played.length} directives of ${sent.length} sent`);
    played.forEach(({ key: k, d }, i) => {
      const name = `load:${d.profile}:${d.seconds}`;
      const want = sent[i];
      if (want && (d.profile !== want.profile || d.seconds !== want.seconds)) {
        problems.push(`${at}: played ${name} for load:${want.profile}:${want.seconds}`);
        return;
      }
      if (window.from - d.startedAt > STREAM_SKEW_MS || d.startedAt - window.from > STREAM_SKEW_MS) problems.push(`${at}: ${name} started ${s(window.from - d.startedAt)} before the window`);
      const atEdge = edge.get(k);
      if (!atEdge) problems.push(`${at}: ${name} had not started at the window’s end`);
      else if (atEdge.endedAt === null && atEdge.playedSeconds < d.seconds - STREAM_SKEW_MS / 1_000) problems.push(`${at}: ${name} had played ${atEdge.playedSeconds} s of ${d.seconds} at the window’s end`);
      if (d.endedAt === null) problems.push(`${at}: ${name} did not close`);
      else if (window.to - d.endedAt > STREAM_SKEW_MS) problems.push(`${at}: ${name} ended ${s(window.to - d.endedAt)} before the window’s end`);
    });
    // the frames between the two edges, against the profile's for what had played by the end edge
    const want: Record<string, number> = {};
    for (const d of edge.values()) for (const [kind, n] of Object.entries(expected(d))) want[kind] = (want[kind] ?? 0) + n;
    const was = sumFrames(before.filter((c) => atEnd.some((a) => a.launch === c.launch)));
    const now = sumFrames(atEnd);
    for (const kind of new Set([...Object.keys(want), ...Object.keys(now)])) {
      const w = want[kind] ?? 0;
      const g = (now[kind] ?? 0) - (was[kind] ?? 0);
      if (Math.abs(g - w) > Math.max(1, w * 0.05)) problems.push(`${at}: ${kind} ${g} of ${w} between the edges`);
    }
  }
  return check('streams', problems);
}

/**
 * Each live session's stub asked `ui_prompt_read` every 30 s of its life (one fewer for the attach after the start) and,
 * the asks drained before the verdict, was answered every time. A process that ended (`exited`, the idle release among
 * them) may leave the one ask it had in flight unanswered: the release can land inside the host's 4 s wait for an
 * answer. A live process has no such excuse. A session with no counts file, or no recorded start (`liveSeconds` null),
 * is said: its life is unknown, never zero.
 */
export function promptAskCheck(sessions: readonly { id: string; counts: readonly StubCounts[]; liveSeconds: number | null }[]): Validity {
  const problems: string[] = [];
  for (const { id, counts, liveSeconds } of sessions) {
    if (counts.length === 0) {
      problems.push(`${id} has no counts`);
      continue;
    }
    if (liveSeconds === null) {
      problems.push(`${id} has no recorded start`);
      continue;
    }
    const asked = counts.reduce((sum, c) => sum + c.prompts.asked, 0);
    const answered = counts.reduce((sum, c) => sum + c.prompts.answered, 0);
    if (asked < Math.floor(liveSeconds / 30) - 1) problems.push(`${id} asked ${asked} in ${liveSeconds} s`);
    const inFlight = counts.filter((c) => c.exited).length; // at most one open ask per ended process
    if (answered > asked || answered < asked - inFlight) problems.push(`${id} answered ${answered} of ${asked}`);
  }
  return check('prompt asks', problems);
}

/** Each streaming session's transcript grew, and the index's record of it reached the file's size. */
export function transcriptCheck(sessions: readonly { id: string; before: number; after: number; indexed: number | null }[]): Validity {
  const problems: string[] = [];
  for (const { id, before, after, indexed } of sessions) {
    if (after <= before) problems.push(`${id} did not grow (${after} bytes)`);
    else if (indexed === null || indexed < after) problems.push(`${id} indexed at ${indexed ?? 'nothing'} of ${after} bytes`);
  }
  return check('transcripts', problems);
}

/** In `stream`, the shown session was shown throughout but for the planned switches, and the unshown ones never. */
export function shownCheck(readings: readonly { at: number; shown: readonly string[] }[], plan: { shown: string; unshown: readonly string[]; from: number; to: number; switches: readonly { from: number; to: number }[] }): Validity {
  const inside = readings.filter((r) => r.at >= plan.from && r.at <= plan.to);
  if (inside.length === 0) return check('shown', ['no reading of what was shown']);
  const problems: string[] = [];
  const s = (at: number) => `${Math.round((at - plan.from) / 1_000)} s`;
  for (const r of inside) {
    const switching = plan.switches.some((w) => r.at >= w.from && r.at <= w.to);
    if (!switching && !r.shown.includes(plan.shown)) problems.push(`${plan.shown} not shown at ${s(r.at)}`);
    for (const id of plan.unshown) if (r.shown.includes(id)) problems.push(`${id} shown at ${s(r.at)}`);
  }
  return check('shown', problems.slice(0, 5));
}

export interface SurfaceFacts {
  expandedDirectories: number;
  fileTabs: number;
  reviewFiles: number;
  sideThread: boolean;
  channelRows: number;
  boardTasks: number;
  browserTabs: number;
  placedBrowserTabs: number; // of the six, those main shows placed: visible, attached and owned by a pane
  placedIntended: boolean; // the one placed is the page the scene placed
}
export const SCENE_SURFACES: SurfaceFacts = { expandedDirectories: 3, fileTabs: 2, reviewFiles: 1, sideThread: true, channelRows: 1, boardTasks: 50, browserTabs: 6, placedBrowserTabs: 1, placedIntended: true };

/** The surfaces were loaded at setup (Design §1). */
export function surfacesCheck(facts: SurfaceFacts): Validity {
  const problems: string[] = [];
  if (facts.expandedDirectories < SCENE_SURFACES.expandedDirectories) problems.push(`the Files tree has ${facts.expandedDirectories} directories expanded of ${SCENE_SURFACES.expandedDirectories}`);
  if (facts.fileTabs < SCENE_SURFACES.fileTabs) problems.push(`${facts.fileTabs} file tabs of ${SCENE_SURFACES.fileTabs}`);
  if (facts.reviewFiles < SCENE_SURFACES.reviewFiles) problems.push('Review shows no diff');
  if (!facts.sideThread) problems.push('no side thread with its comment');
  if (facts.channelRows < SCENE_SURFACES.channelRows) problems.push('the channel shows no rows');
  if (facts.boardTasks !== SCENE_SURFACES.boardTasks) problems.push(`the board shows ${facts.boardTasks} tasks of ${SCENE_SURFACES.boardTasks}`);
  if (facts.browserTabs !== SCENE_SURFACES.browserTabs) problems.push(`${facts.browserTabs} browser tabs loaded of ${SCENE_SURFACES.browserTabs}`);
  if (facts.placedBrowserTabs !== SCENE_SURFACES.placedBrowserTabs) problems.push(`${facts.placedBrowserTabs} browser tabs placed of ${SCENE_SURFACES.placedBrowserTabs}`);
  else if (!facts.placedIntended) problems.push('the placed browser tab is not the page placed at setup');
  return check('surfaces', problems);
}

/**
 * The burst painted in its own take (DL-65): the fence's last line in a row of the shown session's transcript view that
 * was not mounted when the take began. A take set aside before a retake leaves its fence row mounted (the view keeps rows
 * past the bottom one, Transcript.tsx's OVERSCAN), so the line anywhere in the view would pass for the retake's.
 */
export const paintedInTake = (rows: { withLine: readonly string[] }, mountedBefore: readonly string[]): boolean => rows.withLine.some((id) => !mountedBefore.includes(id));

/** The burst painted: the fence's last line is in a row of the shown session's transcript view that its take mounted (paintedInTake), and in what its transcript file gained during that take (DL-65). */
export const burstCheck = (burst: { painted: boolean; written: boolean }): Validity =>
  check('burst painted', [...(burst.painted ? [] : ['the fence’s last line is not in the shown session’s transcript view']), ...(burst.written ? [] : ['the fence’s last line is not in the shown session’s transcript file'])]);

/** An arm's windows with their validity: every window void when a check failed, and a window past the load limit void alone. */
export function armWindows(windows: Record<string, { metrics: Record<string, Metric>; load: string | null }>, validity: readonly Validity[]): Record<string, WindowSummary> {
  const failed = validity.filter((v) => !v.ok).map((v) => `${v.check}: ${v.detail}`);
  return Object.fromEntries(
    Object.entries(windows).map(([name, { metrics, load }]) => {
      const why = [...failed, ...(load === null ? [] : [load])];
      return [name, { valid: why.length === 0, void: why, metrics }];
    }),
  );
}

// ---- the baseline --------------------------------------------------------------------------------------------------

export interface LoadBaseline {
  commit: string; // master with Landing 1 in
  runs: string[]; // the three readings' run ids: two single e2e:load runs and an A/B/A's first base arm
  variant: LoadSummary['variant'];
  metrics: Record<string, BaselineEntry | { pending: string }>; // keyed `<window>/<metric>`; pending: why it has no spread
}
/** One metric's three readings; `from` names their run where it is not the record's own (DL-67's `.collected` rows). */
export interface BaselineEntry {
  median: number;
  min: number;
  max: number;
  unit: string;
  from?: { commit: string; runs: string[] };
}

// Three readings of the measured scene on master with Landing 1 in (Design §1; #1050; DL-66), each a window-valid
// measured-scene summary of the measured lane, in the LoadSummary shape:
//   - the first two are single `e2e:load` runs at the commit below, probe on;
//   - the third is the first base arm (arm order 0) of an A/B/A at 345a4a36b381a36d038e17150ae110a1599746ad, probe off
//     (an A/B/A runs every arm without it, DL-54). `git diff 345a4a36b f0482d846 -- src/` is empty, so that arm measured
//     the same product. Landing 1's own tested arm (the first e2e:load-ab) is not used: three landings' changes lie
//     between it and this commit, and a product difference would count in the spread as noise.
// The record names a metric only where the readings can give it a spread, and says why where they cannot, never zero:
//   - a metric the probe produces has no value in the third reading, and two values are a weak spread: pending (PROBE_ONLY).
//     The stop rule compares none of them (load-compare's PRIMARY reads cpu.*, mem.*, heap.renderer, longtasks.*,
//     frame.p95 and switch.median), so the tolerance loses nothing by it;
//   - a metric the probe's own work lands in (CPU, wakeups: DL-54) reads differently with the probe on and off, so a spread
//     over two on and one off measures the probe, not the noise: pending (PROBE_COST). The stop rule does compare the CPU
//     rows, and its tolerance falls back to the base arms' gap and the floor for them, as it did before this record;
//   - the per-session counters keyed by a session id (`h0.frames#<id>`, `h1.bytes#<id>`, `status.out#<id>`, ...) are left out:
//     an id is new in every run, so no run has a second reading of it;
//   - the rows read after `cool`'s collection (DL-67), which P-mem and P-heap compare, are none of the three readings': they
//     are the three arms of one A/B/A of that change against itself on the measured lane, named in each entry's `from`
//     (`node scripts/load-baseline.mjs <summary.json> --run <id>` printed them). The stubs have no such row (collectedMetrics).
const PROBE_ONLY = { pending: 'read only with the probe on: the A/B/A reading has no value, and two values are a weak spread' };
const PROBE_COST = { pending: "the probe's own cost lands in it (DL-54): two readings with the probe on and one off, so their spread measures the probe" };
const NO_READING = { pending: 'no reading in any of the three runs' };
// DL-67's A/B/A of a3d5908b2 against itself on the measured lane, every window valid, nothing missed by the collection
const COLLECTED_FROM = { commit: 'a3d5908b28fe4bd0e769fc1f950f3e4079b60ca0', runs: ['49961969589#arm0', '49961969589#arm1', '49961969589#arm2'] };
export const LOAD_BASELINE: LoadBaseline | { pending: string } = {
  commit: 'f0482d846e611d0e2c900650abf9e4068e0d5014', // the two single runs' product; the third's src/ is the same
  runs: ['f0482d846e61-20261213T070137Z', 'f0482d846e61-20261213T073311Z', '7ffc4c5e0ce4-20261212T170732Z#arm0'],
  variant: { sessions: 10, tabs: 5, profile: 1, build: 'harness' },
  metrics: {
    'cool/cpu.engine-host': PROBE_COST,
    'cool/cpu.gpu': PROBE_COST,
    'cool/cpu.main': PROBE_COST,
    'cool/cpu.maws': PROBE_COST,
    'cool/cpu.mawsd': PROBE_COST,
    'cool/cpu.pty-host': PROBE_COST,
    'cool/cpu.renderer': PROBE_COST,
    'cool/cpu.session-host': PROBE_COST,
    'cool/cpu.stub': PROBE_COST,
    'cool/cpu.stubs': PROBE_COST,
    'cool/cpu.tab': PROBE_COST,
    'cool/cpu.tabs': PROBE_COST,
    'cool/cpu.utility': PROBE_COST,
    'cool/engine-host:time.journal.write': PROBE_ONLY,
    'cool/engine-host:time.status.sign': PROBE_ONLY,
    'cool/h4.listeners': PROBE_ONLY,
    'cool/h4.payloads': PROBE_ONLY,
    'cool/h4.prescans': PROBE_ONLY,
    'cool/h4.validations': PROBE_ONLY,
    'cool/heap.engine-host': PROBE_ONLY,
    'cool/heap.main': PROBE_ONLY,
    'cool/heap.mawsd': PROBE_ONLY,
    'cool/heap.pty-host': PROBE_ONLY,
    'cool/heap.renderer': { median: 118.55, min: 111.38, max: 119.31, unit: 'MiB' },
    'cool/heap.renderer.collected': { median: 112.01, min: 111.62, max: 112.62, unit: 'MiB', from: COLLECTED_FROM },
    'cool/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'cool/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'cool/loop.p99.engine-host': PROBE_ONLY,
    'cool/loop.p99.main': PROBE_ONLY,
    'cool/loop.p99.mawsd': PROBE_ONLY,
    'cool/loop.p99.pty-host': PROBE_ONLY,
    'cool/machine.load1': { median: 3.8936, min: 3.5181, max: 6.9463, unit: 'load' },
    'cool/machine.outside': { median: 1.47, min: 1.43, max: 1.59, unit: 'cores' },
    'cool/mem.engine-host': { median: 253.5174, min: 168.3923, max: 460.9394, unit: 'MiB' },
    'cool/mem.engine-host.collected': { median: 113.8923, min: 112.5485, max: 124.8299, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.gpu': { median: 90.1729, min: 89.8135, max: 91.7354, unit: 'MiB' },
    'cool/mem.gpu.collected': { median: 90.7199, min: 89.2042, max: 91.423, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.main': { median: 94.2363, min: 94.0488, max: 94.5332, unit: 'MiB' },
    'cool/mem.main.collected': { median: 91.8145, min: 90.6739, max: 92.5645, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.maws': { median: 852.6251, min: 763.9532, max: 1057.4067, unit: 'MiB' },
    'cool/mem.maws.collected': { median: 673.2034, min: 664.047, max: 679.3596, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.mawsd': { median: 64.3765, min: 63.3765, max: 65.6264, unit: 'MiB' },
    'cool/mem.mawsd.collected': { median: 53.9703, min: 53.6265, max: 57.6421, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.pty-host': { median: 25.9699, min: 25.3449, max: 26.0637, unit: 'MiB' },
    'cool/mem.pty-host.collected': { median: 25.4075, min: 25.1419, max: 25.6887, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.renderer': { median: 258.3301, min: 253.3458, max: 260.0177, unit: 'MiB' },
    'cool/mem.renderer.collected': { median: 226.127, min: 224.3302, max: 235.5959, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.session-host': { median: 57.0211, min: 54.8024, max: 57.6618, unit: 'MiB' },
    'cool/mem.session-host.collected': { median: 54.974, min: 53.9896, max: 57.8333, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.stub': { median: 311.0931, min: 308.843, max: 315.6084, unit: 'MiB' },
    'cool/mem.stubs': { median: 311.0931, min: 308.843, max: 315.6084, unit: 'MiB' },
    'cool/mem.tab': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'cool/mem.tab.collected': { median: 17.9232, min: 17.8919, max: 17.97, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.tabs': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'cool/mem.tabs.collected': { median: 17.9232, min: 17.8919, max: 17.97, unit: 'MiB', from: COLLECTED_FROM },
    'cool/mem.utility': { median: 8.2509, min: 8.1572, max: 8.2509, unit: 'MiB' },
    'cool/mem.utility.collected': { median: 8.2041, min: 8.126, max: 8.2822, unit: 'MiB', from: COLLECTED_FROM },
    'cool/renderer:time.highlight': PROBE_ONLY,
    'cool/renderer:time.markdown.parse': PROBE_ONLY,
    'cool/renderer:time.markdown.pass': PROBE_ONLY,
    'cool/renderer:time.sessions.write': PROBE_ONLY,
    'cool/renderer:time.store.notify': PROBE_ONLY,
    'cool/spawn.git': PROBE_ONLY,
    'cool/spawn.git.config': PROBE_ONLY,
    'cool/spawn.git.rev-parse': PROBE_ONLY,
    'cool/spawn.git.stash': PROBE_ONLY,
    'cool/spawn.git.status': PROBE_ONLY,
    'cool/spawn.ps': PROBE_ONLY,
    'cool/spawn.ps.all': PROBE_ONLY,
    'cool/spawn.sminos': PROBE_ONLY,
    'cool/usage.readdir': PROBE_ONLY,
    'cool/wakeups.engine-host': PROBE_COST,
    'cool/wakeups.gpu': PROBE_COST,
    'cool/wakeups.main': PROBE_COST,
    'cool/wakeups.maws': PROBE_COST,
    'cool/wakeups.mawsd': PROBE_COST,
    'cool/wakeups.pty-host': PROBE_COST,
    'cool/wakeups.renderer': PROBE_COST,
    'cool/wakeups.session-host': PROBE_COST,
    'cool/wakeups.stub': PROBE_COST,
    'cool/wakeups.stubs': PROBE_COST,
    'cool/wakeups.tab': PROBE_COST,
    'cool/wakeups.tabs': PROBE_COST,
    'cool/wakeups.utility': PROBE_COST,
    'floor/cpu.engine-host': PROBE_COST,
    'floor/cpu.gpu': PROBE_COST,
    'floor/cpu.main': PROBE_COST,
    'floor/cpu.maws': PROBE_COST,
    'floor/cpu.mawsd': PROBE_COST,
    'floor/cpu.pty-host': PROBE_COST,
    'floor/cpu.renderer': PROBE_COST,
    'floor/cpu.utility': PROBE_COST,
    'floor/h4.listeners': PROBE_ONLY,
    'floor/h4.payloads': PROBE_ONLY,
    'floor/h4.prescans': NO_READING,
    'floor/h4.validations': PROBE_ONLY,
    'floor/heap.engine-host': PROBE_ONLY,
    'floor/heap.main': PROBE_ONLY,
    'floor/heap.mawsd': PROBE_ONLY,
    'floor/heap.pty-host': PROBE_ONLY,
    'floor/heap.renderer': { median: 44.45, min: 44.4, max: 44.52, unit: 'MiB' },
    'floor/longtasks.count': { median: 1, min: 1, max: 1, unit: 'count' },
    'floor/longtasks.ms': { median: 59, min: 59, max: 60, unit: 'ms' },
    'floor/loop.p99.engine-host': PROBE_ONLY,
    'floor/loop.p99.main': PROBE_ONLY,
    'floor/loop.p99.mawsd': PROBE_ONLY,
    'floor/loop.p99.pty-host': PROBE_ONLY,
    'floor/machine.load1': { median: 3.1284, min: 3.0059, max: 4.7344, unit: 'load' },
    'floor/machine.outside': { median: 1.52, min: 1.43, max: 1.77, unit: 'cores' },
    'floor/mem.engine-host': { median: 58.1264, min: 57.767, max: 58.2827, unit: 'MiB' },
    'floor/mem.gpu': { median: 57.8917, min: 57.0479, max: 58.0791, unit: 'MiB' },
    'floor/mem.main': { median: 84.0957, min: 83.5175, max: 84.2519, unit: 'MiB' },
    'floor/mem.maws': { median: 402.775, min: 402.1658, max: 406.947, unit: 'MiB' },
    'floor/mem.mawsd': { median: 47.6264, min: 46.9388, max: 47.6264, unit: 'MiB' },
    'floor/mem.pty-host': { median: 26.0637, min: 24.8605, max: 26.2043, unit: 'MiB' },
    'floor/mem.renderer': { median: 122.6736, min: 122.6423, max: 126.8923, unit: 'MiB' },
    'floor/mem.utility': { median: 7.0634, min: 7.0478, max: 7.1884, unit: 'MiB' },
    'floor/renderer:time.sessions.write': PROBE_ONLY,
    'floor/spawn.sminos': PROBE_ONLY,
    'floor/usage.readdir': PROBE_ONLY,
    'floor/wakeups.engine-host': PROBE_COST,
    'floor/wakeups.gpu': PROBE_COST,
    'floor/wakeups.main': PROBE_COST,
    'floor/wakeups.maws': PROBE_COST,
    'floor/wakeups.mawsd': PROBE_COST,
    'floor/wakeups.pty-host': PROBE_COST,
    'floor/wakeups.renderer': PROBE_COST,
    'floor/wakeups.utility': PROBE_COST,
    'idle.panel-hidden/cpu.engine-host': PROBE_COST,
    'idle.panel-hidden/cpu.gpu': PROBE_COST,
    'idle.panel-hidden/cpu.main': PROBE_COST,
    'idle.panel-hidden/cpu.maws': PROBE_COST,
    'idle.panel-hidden/cpu.mawsd': PROBE_COST,
    'idle.panel-hidden/cpu.pty-host': PROBE_COST,
    'idle.panel-hidden/cpu.renderer': PROBE_COST,
    'idle.panel-hidden/cpu.session-host': PROBE_COST,
    'idle.panel-hidden/cpu.stub': PROBE_COST,
    'idle.panel-hidden/cpu.stubs': PROBE_COST,
    'idle.panel-hidden/cpu.tab': PROBE_COST,
    'idle.panel-hidden/cpu.tabs': PROBE_COST,
    'idle.panel-hidden/cpu.utility': PROBE_COST,
    'idle.panel-hidden/engine-host:time.journal.write': PROBE_ONLY,
    'idle.panel-hidden/engine-host:time.status.sign': PROBE_ONLY,
    'idle.panel-hidden/h4.listeners': PROBE_ONLY,
    'idle.panel-hidden/h4.payloads': PROBE_ONLY,
    'idle.panel-hidden/h4.prescans': PROBE_ONLY,
    'idle.panel-hidden/h4.validations': PROBE_ONLY,
    'idle.panel-hidden/heap.engine-host': PROBE_ONLY,
    'idle.panel-hidden/heap.main': PROBE_ONLY,
    'idle.panel-hidden/heap.mawsd': PROBE_ONLY,
    'idle.panel-hidden/heap.pty-host': PROBE_ONLY,
    'idle.panel-hidden/heap.renderer': { median: 84.57, min: 77.22, max: 84.64, unit: 'MiB' },
    'idle.panel-hidden/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'idle.panel-hidden/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'idle.panel-hidden/loop.p99.engine-host': PROBE_ONLY,
    'idle.panel-hidden/loop.p99.main': PROBE_ONLY,
    'idle.panel-hidden/loop.p99.mawsd': PROBE_ONLY,
    'idle.panel-hidden/loop.p99.pty-host': PROBE_ONLY,
    'idle.panel-hidden/machine.load1': { median: 2.8311, min: 2.7949, max: 3.564, unit: 'load' },
    'idle.panel-hidden/machine.outside': { median: 1.45, min: 1.43, max: 1.62, unit: 'cores' },
    'idle.panel-hidden/mem.engine-host': { median: 407.5331, min: 405.0955, max: 500.5175, unit: 'MiB' },
    'idle.panel-hidden/mem.gpu': { median: 97.2979, min: 95.8917, max: 97.6573, unit: 'MiB' },
    'idle.panel-hidden/mem.main': { median: 99.1738, min: 98.5488, max: 99.3301, unit: 'MiB' },
    'idle.panel-hidden/mem.maws': { median: 944.2344, min: 940.5159, max: 1049.2817, unit: 'MiB' },
    'idle.panel-hidden/mem.mawsd': { median: 60.2203, min: 59.0484, max: 62.267, unit: 'MiB' },
    'idle.panel-hidden/mem.pty-host': { median: 26.6887, min: 25.3449, max: 26.7981, unit: 'MiB' },
    'idle.panel-hidden/mem.renderer': { median: 204.4238, min: 202.5488, max: 217.1582, unit: 'MiB' },
    'idle.panel-hidden/mem.session-host': { median: 40.8024, min: 40.693, max: 41.2243, unit: 'MiB' },
    'idle.panel-hidden/mem.stub': { median: 283.1697, min: 277.5603, max: 287.3885, unit: 'MiB' },
    'idle.panel-hidden/mem.stubs': { median: 283.1697, min: 277.5603, max: 287.3885, unit: 'MiB' },
    'idle.panel-hidden/mem.tab': { median: 176.5388, min: 176.2419, max: 176.8982, unit: 'MiB' },
    'idle.panel-hidden/mem.tabs': { median: 176.5388, min: 176.2419, max: 176.8982, unit: 'MiB' },
    'idle.panel-hidden/mem.utility': { median: 8.5947, min: 8.5634, max: 8.6103, unit: 'MiB' },
    'idle.panel-hidden/renderer:time.markdown.parse': PROBE_ONLY,
    'idle.panel-hidden/renderer:time.markdown.pass': PROBE_ONLY,
    'idle.panel-hidden/renderer:time.sessions.write': PROBE_ONLY,
    'idle.panel-hidden/renderer:time.store.notify': PROBE_ONLY,
    'idle.panel-hidden/spawn.git': PROBE_ONLY,
    'idle.panel-hidden/spawn.git.config': PROBE_ONLY,
    'idle.panel-hidden/spawn.git.rev-parse': PROBE_ONLY,
    'idle.panel-hidden/spawn.git.stash': PROBE_ONLY,
    'idle.panel-hidden/spawn.git.status': PROBE_ONLY,
    'idle.panel-hidden/spawn.ps': PROBE_ONLY,
    'idle.panel-hidden/spawn.ps.all': PROBE_ONLY,
    'idle.panel-hidden/spawn.sminos': PROBE_ONLY,
    'idle.panel-hidden/usage.readdir': PROBE_ONLY,
    'idle.panel-hidden/wakeups.engine-host': PROBE_COST,
    'idle.panel-hidden/wakeups.gpu': PROBE_COST,
    'idle.panel-hidden/wakeups.main': PROBE_COST,
    'idle.panel-hidden/wakeups.maws': PROBE_COST,
    'idle.panel-hidden/wakeups.mawsd': PROBE_COST,
    'idle.panel-hidden/wakeups.pty-host': PROBE_COST,
    'idle.panel-hidden/wakeups.renderer': PROBE_COST,
    'idle.panel-hidden/wakeups.session-host': PROBE_COST,
    'idle.panel-hidden/wakeups.stub': PROBE_COST,
    'idle.panel-hidden/wakeups.stubs': PROBE_COST,
    'idle.panel-hidden/wakeups.tab': PROBE_COST,
    'idle.panel-hidden/wakeups.tabs': PROBE_COST,
    'idle.panel-hidden/wakeups.utility': PROBE_COST,
    'idle/cpu.engine-host': PROBE_COST,
    'idle/cpu.gpu': PROBE_COST,
    'idle/cpu.main': PROBE_COST,
    'idle/cpu.maws': PROBE_COST,
    'idle/cpu.mawsd': PROBE_COST,
    'idle/cpu.pty-host': PROBE_COST,
    'idle/cpu.renderer': PROBE_COST,
    'idle/cpu.session-host': PROBE_COST,
    'idle/cpu.stub': PROBE_COST,
    'idle/cpu.stubs': PROBE_COST,
    'idle/cpu.tab': PROBE_COST,
    'idle/cpu.tabs': PROBE_COST,
    'idle/cpu.utility': PROBE_COST,
    'idle/engine-host:time.journal.write': PROBE_ONLY,
    'idle/engine-host:time.status.sign': PROBE_ONLY,
    'idle/h4.listeners': PROBE_ONLY,
    'idle/h4.payloads': PROBE_ONLY,
    'idle/h4.prescans': PROBE_ONLY,
    'idle/h4.validations': PROBE_ONLY,
    'idle/heap.engine-host': PROBE_ONLY,
    'idle/heap.main': PROBE_ONLY,
    'idle/heap.mawsd': PROBE_ONLY,
    'idle/heap.pty-host': PROBE_ONLY,
    'idle/heap.renderer': { median: 85.48, min: 78.12, max: 85.53, unit: 'MiB' },
    'idle/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'idle/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'idle/loop.p99.engine-host': PROBE_ONLY,
    'idle/loop.p99.main': PROBE_ONLY,
    'idle/loop.p99.mawsd': PROBE_ONLY,
    'idle/loop.p99.pty-host': PROBE_ONLY,
    'idle/machine.load1': { median: 3.8579, min: 2.9995, max: 8.3369, unit: 'load' },
    'idle/machine.outside': { median: 1.52, min: 1.5, max: 2.19, unit: 'cores' },
    'idle/mem.engine-host': { median: 408.4237, min: 403.5174, max: 498.7987, unit: 'MiB' },
    'idle/mem.gpu': { median: 90.9386, min: 88.5948, max: 91.2355, unit: 'MiB' },
    'idle/mem.main': { median: 98.9082, min: 98.7988, max: 99.0488, unit: 'MiB' },
    'idle/mem.maws': { median: 935.5784, min: 933.0783, max: 1036.7972, unit: 'MiB' },
    'idle/mem.mawsd': { median: 58.4859, min: 58.439, max: 62.0327, unit: 'MiB' },
    'idle/mem.pty-host': { median: 26.6887, min: 25.3449, max: 26.7981, unit: 'MiB' },
    'idle/mem.renderer': { median: 204.0957, min: 201.0175, max: 215.8457, unit: 'MiB' },
    'idle/mem.session-host': { median: 40.8024, min: 40.6618, max: 41.2086, unit: 'MiB' },
    'idle/mem.stub': { median: 280.9509, min: 275.3572, max: 297.4666, unit: 'MiB' },
    'idle/mem.stubs': { median: 280.9509, min: 275.3572, max: 297.4666, unit: 'MiB' },
    'idle/mem.tab': { median: 176.2889, min: 175.695, max: 176.7107, unit: 'MiB' },
    'idle/mem.tabs': { median: 176.2889, min: 175.695, max: 176.7107, unit: 'MiB' },
    'idle/mem.utility': { median: 8.5947, min: 8.5634, max: 8.6103, unit: 'MiB' },
    'idle/renderer:time.markdown.parse': PROBE_ONLY,
    'idle/renderer:time.markdown.pass': PROBE_ONLY,
    'idle/renderer:time.sessions.write': PROBE_ONLY,
    'idle/renderer:time.store.notify': PROBE_ONLY,
    'idle/spawn.git': PROBE_ONLY,
    'idle/spawn.git.config': PROBE_ONLY,
    'idle/spawn.git.rev-parse': PROBE_ONLY,
    'idle/spawn.git.stash': PROBE_ONLY,
    'idle/spawn.git.status': PROBE_ONLY,
    'idle/spawn.ps': PROBE_ONLY,
    'idle/spawn.ps.all': PROBE_ONLY,
    'idle/spawn.sminos': PROBE_ONLY,
    'idle/usage.readdir': PROBE_ONLY,
    'idle/wakeups.engine-host': PROBE_COST,
    'idle/wakeups.gpu': PROBE_COST,
    'idle/wakeups.main': PROBE_COST,
    'idle/wakeups.maws': PROBE_COST,
    'idle/wakeups.mawsd': PROBE_COST,
    'idle/wakeups.pty-host': PROBE_COST,
    'idle/wakeups.renderer': PROBE_COST,
    'idle/wakeups.session-host': PROBE_COST,
    'idle/wakeups.stub': PROBE_COST,
    'idle/wakeups.stubs': PROBE_COST,
    'idle/wakeups.tab': PROBE_COST,
    'idle/wakeups.tabs': PROBE_COST,
    'idle/wakeups.utility': PROBE_COST,
    'settle/cpu.engine-host': PROBE_COST,
    'settle/cpu.gpu': PROBE_COST,
    'settle/cpu.main': PROBE_COST,
    'settle/cpu.maws': PROBE_COST,
    'settle/cpu.mawsd': PROBE_COST,
    'settle/cpu.pty-host': PROBE_COST,
    'settle/cpu.renderer': PROBE_COST,
    'settle/cpu.session-host': PROBE_COST,
    'settle/cpu.stub': PROBE_COST,
    'settle/cpu.stubs': PROBE_COST,
    'settle/cpu.tab': PROBE_COST,
    'settle/cpu.tabs': PROBE_COST,
    'settle/cpu.utility': PROBE_COST,
    'settle/engine-host:time.journal.write': PROBE_ONLY,
    'settle/engine-host:time.status.sign': PROBE_ONLY,
    'settle/h4.listeners': PROBE_ONLY,
    'settle/h4.payloads': PROBE_ONLY,
    'settle/h4.prescans': PROBE_ONLY,
    'settle/h4.validations': PROBE_ONLY,
    'settle/heap.engine-host': PROBE_ONLY,
    'settle/heap.main': PROBE_ONLY,
    'settle/heap.mawsd': PROBE_ONLY,
    'settle/heap.pty-host': PROBE_ONLY,
    'settle/heap.renderer': { median: 85.37, min: 78.14, max: 85.47, unit: 'MiB' },
    'settle/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'settle/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'settle/loop.p99.engine-host': PROBE_ONLY,
    'settle/loop.p99.main': PROBE_ONLY,
    'settle/loop.p99.mawsd': PROBE_ONLY,
    'settle/loop.p99.pty-host': PROBE_ONLY,
    'settle/machine.load1': { median: 3.1182, min: 2.6572, max: 4.4263, unit: 'load' },
    'settle/machine.outside': { median: 1.49, min: 1.45, max: 1.56, unit: 'cores' },
    'settle/mem.engine-host': { median: 403.2987, min: 399.1268, max: 494.2675, unit: 'MiB' },
    'settle/mem.gpu': { median: 90.1573, min: 89.4073, max: 90.9386, unit: 'MiB' },
    'settle/mem.main': { median: 98.252, min: 97.4551, max: 98.6426, unit: 'MiB' },
    'settle/mem.maws': { median: 944.5159, min: 934.6877, max: 1046.5004, unit: 'MiB' },
    'settle/mem.mawsd': { median: 56.5953, min: 56.1578, max: 59.4545, unit: 'MiB' },
    'settle/mem.pty-host': { median: 26.9699, min: 25.3449, max: 27.0793, unit: 'MiB' },
    'settle/mem.renderer': { median: 220.5957, min: 212.5175, max: 231.2051, unit: 'MiB' },
    'settle/mem.session-host': { median: 40.7399, min: 40.5837, max: 41.1305, unit: 'MiB' },
    'settle/mem.stub': { median: 287.4492, min: 265.5586, max: 306.9336, unit: 'MiB' },
    'settle/mem.stubs': { median: 287.4492, min: 265.5586, max: 306.9336, unit: 'MiB' },
    'settle/mem.tab': { median: 164.9139, min: 164.445, max: 165.3982, unit: 'MiB' },
    'settle/mem.tabs': { median: 164.9139, min: 164.445, max: 165.3982, unit: 'MiB' },
    'settle/mem.utility': { median: 8.5947, min: 8.5634, max: 8.6259, unit: 'MiB' },
    'settle/renderer:time.markdown.parse': PROBE_ONLY,
    'settle/renderer:time.markdown.pass': PROBE_ONLY,
    'settle/renderer:time.sessions.write': PROBE_ONLY,
    'settle/renderer:time.store.notify': PROBE_ONLY,
    'settle/spawn.git': PROBE_ONLY,
    'settle/spawn.git.config': PROBE_ONLY,
    'settle/spawn.git.rev-parse': PROBE_ONLY,
    'settle/spawn.git.stash': PROBE_ONLY,
    'settle/spawn.git.status': PROBE_ONLY,
    'settle/spawn.ps': PROBE_ONLY,
    'settle/spawn.ps.all': PROBE_ONLY,
    'settle/spawn.sminos': PROBE_ONLY,
    'settle/usage.readdir': PROBE_ONLY,
    'settle/wakeups.engine-host': PROBE_COST,
    'settle/wakeups.gpu': PROBE_COST,
    'settle/wakeups.main': PROBE_COST,
    'settle/wakeups.maws': PROBE_COST,
    'settle/wakeups.mawsd': PROBE_COST,
    'settle/wakeups.pty-host': PROBE_COST,
    'settle/wakeups.renderer': PROBE_COST,
    'settle/wakeups.session-host': PROBE_COST,
    'settle/wakeups.stub': PROBE_COST,
    'settle/wakeups.stubs': PROBE_COST,
    'settle/wakeups.tab': PROBE_COST,
    'settle/wakeups.tabs': PROBE_COST,
    'settle/wakeups.utility': PROBE_COST,
    'stream.board/cpu.engine-host': PROBE_COST,
    'stream.board/cpu.gpu': PROBE_COST,
    'stream.board/cpu.main': PROBE_COST,
    'stream.board/cpu.maws': PROBE_COST,
    'stream.board/cpu.mawsd': PROBE_COST,
    'stream.board/cpu.pty-host': PROBE_COST,
    'stream.board/cpu.renderer': PROBE_COST,
    'stream.board/cpu.session-host': PROBE_COST,
    'stream.board/cpu.stub': PROBE_COST,
    'stream.board/cpu.stubs': PROBE_COST,
    'stream.board/cpu.tab': PROBE_COST,
    'stream.board/cpu.tabs': PROBE_COST,
    'stream.board/cpu.utility': PROBE_COST,
    'stream.board/engine-host:time.catalogue.clone': PROBE_ONLY,
    'stream.board/engine-host:time.journal.write': PROBE_ONLY,
    'stream.board/engine-host:time.status.sign': PROBE_ONLY,
    'stream.board/h4.listeners': PROBE_ONLY,
    'stream.board/h4.payloads': PROBE_ONLY,
    'stream.board/h4.prescans': PROBE_ONLY,
    'stream.board/h4.validations': PROBE_ONLY,
    'stream.board/heap.engine-host': PROBE_ONLY,
    'stream.board/heap.main': PROBE_ONLY,
    'stream.board/heap.mawsd': PROBE_ONLY,
    'stream.board/heap.pty-host': PROBE_ONLY,
    'stream.board/heap.renderer': { median: 119.87, min: 112.63, max: 120.54, unit: 'MiB' },
    'stream.board/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'stream.board/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'stream.board/loop.p99.engine-host': PROBE_ONLY,
    'stream.board/loop.p99.main': PROBE_ONLY,
    'stream.board/loop.p99.mawsd': PROBE_ONLY,
    'stream.board/loop.p99.pty-host': PROBE_ONLY,
    'stream.board/machine.load1': { median: 4.2725, min: 3.376, max: 4.9507, unit: 'load' },
    'stream.board/machine.outside': { median: 1.62, min: 1.58, max: 1.67, unit: 'cores' },
    'stream.board/mem.engine-host': { median: 316.9081, min: 168.4548, max: 461.4394, unit: 'MiB' },
    'stream.board/mem.gpu': { median: 130.126, min: 128.1417, max: 131.7042, unit: 'MiB' },
    'stream.board/mem.main': { median: 98.7051, min: 97.5332, max: 98.8457, unit: 'MiB' },
    'stream.board/mem.maws': { median: 975.8908, min: 826.5315, max: 1110.3131, unit: 'MiB' },
    'stream.board/mem.mawsd': { median: 65.3452, min: 63.4703, max: 66.189, unit: 'MiB' },
    'stream.board/mem.pty-host': { median: 26.1731, min: 25.3449, max: 26.2981, unit: 'MiB' },
    'stream.board/mem.renderer': { median: 270.4708, min: 269.1739, max: 274.7988, unit: 'MiB' },
    'stream.board/mem.session-host': { median: 56.7399, min: 54.7868, max: 57.4274, unit: 'MiB' },
    'stream.board/mem.stub': { median: 309.3118, min: 307.5461, max: 311.5928, unit: 'MiB' },
    'stream.board/mem.stubs': { median: 309.3118, min: 307.5461, max: 311.5928, unit: 'MiB' },
    'stream.board/mem.tab': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'stream.board/mem.tabs': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'stream.board/mem.utility': { median: 8.2509, min: 8.1572, max: 8.2509, unit: 'MiB' },
    'stream.board/renderer:time.highlight': PROBE_ONLY,
    'stream.board/renderer:time.markdown.parse': PROBE_ONLY,
    'stream.board/renderer:time.markdown.pass': PROBE_ONLY,
    'stream.board/renderer:time.sessions.write': PROBE_ONLY,
    'stream.board/renderer:time.store.notify': PROBE_ONLY,
    'stream.board/spawn.git': PROBE_ONLY,
    'stream.board/spawn.git.config': PROBE_ONLY,
    'stream.board/spawn.git.rev-parse': PROBE_ONLY,
    'stream.board/spawn.git.stash': PROBE_ONLY,
    'stream.board/spawn.git.status': PROBE_ONLY,
    'stream.board/spawn.ps': PROBE_ONLY,
    'stream.board/spawn.ps.all': PROBE_ONLY,
    'stream.board/spawn.sminos': PROBE_ONLY,
    'stream.board/usage.readdir': PROBE_ONLY,
    'stream.board/wakeups.engine-host': PROBE_COST,
    'stream.board/wakeups.gpu': PROBE_COST,
    'stream.board/wakeups.main': PROBE_COST,
    'stream.board/wakeups.maws': PROBE_COST,
    'stream.board/wakeups.mawsd': PROBE_COST,
    'stream.board/wakeups.pty-host': PROBE_COST,
    'stream.board/wakeups.renderer': PROBE_COST,
    'stream.board/wakeups.session-host': PROBE_COST,
    'stream.board/wakeups.stub': PROBE_COST,
    'stream.board/wakeups.stubs': PROBE_COST,
    'stream.board/wakeups.tab': PROBE_COST,
    'stream.board/wakeups.tabs': PROBE_COST,
    'stream.board/wakeups.utility': PROBE_COST,
    'stream.burst/cpu.engine-host': PROBE_COST,
    'stream.burst/cpu.gpu': PROBE_COST,
    'stream.burst/cpu.main': PROBE_COST,
    'stream.burst/cpu.maws': PROBE_COST,
    'stream.burst/cpu.mawsd': PROBE_COST,
    'stream.burst/cpu.pty-host': PROBE_COST,
    'stream.burst/cpu.renderer': PROBE_COST,
    'stream.burst/cpu.session-host': PROBE_COST,
    'stream.burst/cpu.stub': PROBE_COST,
    'stream.burst/cpu.stubs': PROBE_COST,
    'stream.burst/cpu.tab': PROBE_COST,
    'stream.burst/cpu.tabs': PROBE_COST,
    'stream.burst/cpu.utility': PROBE_COST,
    'stream.burst/engine-host:time.journal.write': PROBE_ONLY,
    'stream.burst/engine-host:time.status.sign': PROBE_ONLY,
    'stream.burst/frame.p95': { median: 18.3, min: 18.2, max: 18.3, unit: 'ms' },
    'stream.burst/h4.listeners': PROBE_ONLY,
    'stream.burst/h4.payloads': PROBE_ONLY,
    'stream.burst/h4.prescans': PROBE_ONLY,
    'stream.burst/h4.validations': PROBE_ONLY,
    'stream.burst/heap.engine-host': PROBE_ONLY,
    'stream.burst/heap.main': PROBE_ONLY,
    'stream.burst/heap.mawsd': PROBE_ONLY,
    'stream.burst/heap.pty-host': PROBE_ONLY,
    'stream.burst/heap.renderer': { median: 117.94, min: 110.59, max: 118.63, unit: 'MiB' },
    'stream.burst/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'stream.burst/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'stream.burst/loop.p99.engine-host': PROBE_ONLY,
    'stream.burst/loop.p99.main': PROBE_ONLY,
    'stream.burst/loop.p99.mawsd': PROBE_ONLY,
    'stream.burst/loop.p99.pty-host': PROBE_ONLY,
    'stream.burst/machine.load1': { median: 3.7891, min: 3.4468, max: 4.9507, unit: 'load' },
    'stream.burst/machine.outside': { median: 1.89, min: 1.6, max: 2.11, unit: 'cores' },
    'stream.burst/mem.engine-host': { median: 302.1268, min: 146.5797, max: 461.3144, unit: 'MiB' },
    'stream.burst/mem.gpu': { median: 184.5948, min: 183.9854, max: 186.1104, unit: 'MiB' },
    'stream.burst/mem.main': { median: 109.5176, min: 109.3769, max: 110.3613, unit: 'MiB' },
    'stream.burst/mem.maws': { median: 1151.8595, min: 959.6095, max: 1286.2974, unit: 'MiB' },
    'stream.burst/mem.mawsd': { median: 73.6109, min: 72.8453, max: 77.3139, unit: 'MiB' },
    'stream.burst/mem.pty-host': { median: 26.4856, min: 25.3449, max: 26.6262, unit: 'MiB' },
    'stream.burst/mem.renderer': { median: 368.5646, min: 349.9708, max: 390.7051, unit: 'MiB' },
    'stream.burst/mem.session-host': { median: 56.3336, min: 54.443, max: 56.9118, unit: 'MiB' },
    'stream.burst/mem.stub': { median: 316.9523, min: 312.6552, max: 327.5928, unit: 'MiB' },
    'stream.burst/mem.stubs': { median: 316.9523, min: 312.6552, max: 327.5928, unit: 'MiB' },
    'stream.burst/mem.tab': { median: 17.7669, min: 17.72, max: 17.8606, unit: 'MiB' },
    'stream.burst/mem.tabs': { median: 17.7669, min: 17.72, max: 17.8606, unit: 'MiB' },
    'stream.burst/mem.utility': { median: 8.2353, min: 8.1572, max: 8.2509, unit: 'MiB' },
    'stream.burst/renderer:time.highlight': PROBE_ONLY,
    'stream.burst/renderer:time.markdown.parse': PROBE_ONLY,
    'stream.burst/renderer:time.markdown.pass': PROBE_ONLY,
    'stream.burst/renderer:time.sessions.write': PROBE_ONLY,
    'stream.burst/renderer:time.store.notify': PROBE_ONLY,
    'stream.burst/spawn.git': PROBE_ONLY,
    'stream.burst/spawn.git.config': PROBE_ONLY,
    'stream.burst/spawn.git.rev-parse': PROBE_ONLY,
    'stream.burst/spawn.git.stash': PROBE_ONLY,
    'stream.burst/spawn.git.status': PROBE_ONLY,
    'stream.burst/spawn.ps': PROBE_ONLY,
    'stream.burst/spawn.ps.all': PROBE_ONLY,
    'stream.burst/spawn.sminos': PROBE_ONLY,
    'stream.burst/usage.readdir': PROBE_ONLY,
    'stream.burst/wakeups.engine-host': PROBE_COST,
    'stream.burst/wakeups.gpu': PROBE_COST,
    'stream.burst/wakeups.main': PROBE_COST,
    'stream.burst/wakeups.maws': PROBE_COST,
    'stream.burst/wakeups.mawsd': PROBE_COST,
    'stream.burst/wakeups.pty-host': PROBE_COST,
    'stream.burst/wakeups.renderer': PROBE_COST,
    'stream.burst/wakeups.session-host': PROBE_COST,
    'stream.burst/wakeups.stub': PROBE_COST,
    'stream.burst/wakeups.stubs': PROBE_COST,
    'stream.burst/wakeups.tab': PROBE_COST,
    'stream.burst/wakeups.tabs': PROBE_COST,
    'stream.burst/wakeups.utility': PROBE_COST,
    'stream.window-hidden/cpu.engine-host': PROBE_COST,
    'stream.window-hidden/cpu.gpu': PROBE_COST,
    'stream.window-hidden/cpu.main': PROBE_COST,
    'stream.window-hidden/cpu.maws': PROBE_COST,
    'stream.window-hidden/cpu.mawsd': PROBE_COST,
    'stream.window-hidden/cpu.pty-host': PROBE_COST,
    'stream.window-hidden/cpu.renderer': PROBE_COST,
    'stream.window-hidden/cpu.session-host': PROBE_COST,
    'stream.window-hidden/cpu.stub': PROBE_COST,
    'stream.window-hidden/cpu.stubs': PROBE_COST,
    'stream.window-hidden/cpu.tab': PROBE_COST,
    'stream.window-hidden/cpu.tabs': PROBE_COST,
    'stream.window-hidden/cpu.utility': PROBE_COST,
    'stream.window-hidden/engine-host:time.catalogue.clone': PROBE_ONLY,
    'stream.window-hidden/engine-host:time.journal.write': PROBE_ONLY,
    'stream.window-hidden/engine-host:time.status.sign': PROBE_ONLY,
    'stream.window-hidden/h4.listeners': PROBE_ONLY,
    'stream.window-hidden/h4.payloads': PROBE_ONLY,
    'stream.window-hidden/h4.prescans': PROBE_ONLY,
    'stream.window-hidden/h4.validations': PROBE_ONLY,
    'stream.window-hidden/heap.engine-host': PROBE_ONLY,
    'stream.window-hidden/heap.main': PROBE_ONLY,
    'stream.window-hidden/heap.mawsd': PROBE_ONLY,
    'stream.window-hidden/heap.pty-host': PROBE_ONLY,
    'stream.window-hidden/heap.renderer': { median: 118.54, min: 111.26, max: 119.17, unit: 'MiB' },
    'stream.window-hidden/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'stream.window-hidden/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'stream.window-hidden/loop.p99.engine-host': PROBE_ONLY,
    'stream.window-hidden/loop.p99.main': PROBE_ONLY,
    'stream.window-hidden/loop.p99.mawsd': PROBE_ONLY,
    'stream.window-hidden/loop.p99.pty-host': PROBE_ONLY,
    'stream.window-hidden/machine.load1': { median: 3.5181, min: 2.9136, max: 3.6499, unit: 'load' },
    'stream.window-hidden/machine.outside': { median: 1.57, min: 1.54, max: 1.6, unit: 'cores' },
    'stream.window-hidden/mem.engine-host': { median: 316.0956, min: 167.486, max: 461.955, unit: 'MiB' },
    'stream.window-hidden/mem.gpu': { median: 264.798, min: 260.5792, max: 266.2667, unit: 'MiB' },
    'stream.window-hidden/mem.main': { median: 116.3301, min: 116.0332, max: 117.002, unit: 'MiB' },
    'stream.window-hidden/mem.maws': { median: 1139.1879, min: 984.9064, max: 1310.1568, unit: 'MiB' },
    'stream.window-hidden/mem.mawsd': { median: 63.892, min: 62.1109, max: 64.7203, unit: 'MiB' },
    'stream.window-hidden/mem.pty-host': { median: 26.3762, min: 25.3449, max: 26.5012, unit: 'MiB' },
    'stream.window-hidden/mem.renderer': { median: 287.1739, min: 283.8302, max: 313.7208, unit: 'MiB' },
    'stream.window-hidden/mem.session-host': { median: 56.7711, min: 55.1149, max: 57.4899, unit: 'MiB' },
    'stream.window-hidden/mem.stub': { median: 309.4681, min: 307.6711, max: 311.7491, unit: 'MiB' },
    'stream.window-hidden/mem.stubs': { median: 309.4681, min: 307.6711, max: 311.7491, unit: 'MiB' },
    'stream.window-hidden/mem.tab': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'stream.window-hidden/mem.tabs': { median: 17.7669, min: 17.72, max: 17.845, unit: 'MiB' },
    'stream.window-hidden/mem.utility': { median: 8.2509, min: 8.1572, max: 8.2509, unit: 'MiB' },
    'stream.window-hidden/renderer:time.highlight': PROBE_ONLY,
    'stream.window-hidden/renderer:time.markdown.parse': PROBE_ONLY,
    'stream.window-hidden/renderer:time.markdown.pass': PROBE_ONLY,
    'stream.window-hidden/renderer:time.sessions.write': PROBE_ONLY,
    'stream.window-hidden/renderer:time.store.notify': PROBE_ONLY,
    'stream.window-hidden/spawn.git': PROBE_ONLY,
    'stream.window-hidden/spawn.git.config': PROBE_ONLY,
    'stream.window-hidden/spawn.git.rev-parse': PROBE_ONLY,
    'stream.window-hidden/spawn.git.stash': PROBE_ONLY,
    'stream.window-hidden/spawn.git.status': PROBE_ONLY,
    'stream.window-hidden/spawn.ps': PROBE_ONLY,
    'stream.window-hidden/spawn.ps.all': PROBE_ONLY,
    'stream.window-hidden/spawn.sminos': PROBE_ONLY,
    'stream.window-hidden/usage.readdir': PROBE_ONLY,
    'stream.window-hidden/wakeups.engine-host': PROBE_COST,
    'stream.window-hidden/wakeups.gpu': PROBE_COST,
    'stream.window-hidden/wakeups.main': PROBE_COST,
    'stream.window-hidden/wakeups.maws': PROBE_COST,
    'stream.window-hidden/wakeups.mawsd': PROBE_COST,
    'stream.window-hidden/wakeups.pty-host': PROBE_COST,
    'stream.window-hidden/wakeups.renderer': PROBE_COST,
    'stream.window-hidden/wakeups.session-host': PROBE_COST,
    'stream.window-hidden/wakeups.stub': PROBE_COST,
    'stream.window-hidden/wakeups.stubs': PROBE_COST,
    'stream.window-hidden/wakeups.tab': PROBE_COST,
    'stream.window-hidden/wakeups.tabs': PROBE_COST,
    'stream.window-hidden/wakeups.utility': PROBE_COST,
    'stream/cpu.engine-host': PROBE_COST,
    'stream/cpu.gpu': PROBE_COST,
    'stream/cpu.main': PROBE_COST,
    'stream/cpu.maws': PROBE_COST,
    'stream/cpu.mawsd': PROBE_COST,
    'stream/cpu.pty-host': PROBE_COST,
    'stream/cpu.renderer': PROBE_COST,
    'stream/cpu.session-host': PROBE_COST,
    'stream/cpu.stub': PROBE_COST,
    'stream/cpu.stubs': PROBE_COST,
    'stream/cpu.tab': PROBE_COST,
    'stream/cpu.tabs': PROBE_COST,
    'stream/cpu.utility': PROBE_COST,
    'stream/engine-host:time.catalogue.clone': PROBE_ONLY,
    'stream/engine-host:time.journal.write': PROBE_ONLY,
    'stream/engine-host:time.status.sign': PROBE_ONLY,
    'stream/frame.p95': { median: 18.3, min: 18.3, max: 18.4, unit: 'ms' },
    'stream/h4.listeners': PROBE_ONLY,
    'stream/h4.payloads': PROBE_ONLY,
    'stream/h4.prescans': PROBE_ONLY,
    'stream/h4.validations': PROBE_ONLY,
    'stream/heap.engine-host': PROBE_ONLY,
    'stream/heap.main': PROBE_ONLY,
    'stream/heap.mawsd': PROBE_ONLY,
    'stream/heap.pty-host': PROBE_ONLY,
    'stream/heap.renderer': { median: 93.86, min: 86.37, max: 94.07, unit: 'MiB' },
    'stream/longtasks.count': { median: 0, min: 0, max: 0, unit: 'count' },
    'stream/longtasks.ms': { median: 0, min: 0, max: 0, unit: 'ms' },
    'stream/loop.p99.engine-host': PROBE_ONLY,
    'stream/loop.p99.main': PROBE_ONLY,
    'stream/loop.p99.mawsd': PROBE_ONLY,
    'stream/loop.p99.pty-host': PROBE_ONLY,
    'stream/machine.load1': { median: 4.0605, min: 3.4194, max: 4.6978, unit: 'load' },
    'stream/machine.outside': { median: 1.63, min: 1.59, max: 1.64, unit: 'cores' },
    'stream/mem.engine-host': { median: 295.1581, min: 137.0172, max: 451.1112, unit: 'MiB' },
    'stream/mem.gpu': { median: 218.6104, min: 215.2511, max: 230.173, unit: 'MiB' },
    'stream/mem.main': { median: 115.3457, min: 114.3769, max: 118.0645, unit: 'MiB' },
    'stream/mem.maws': { median: 1072.2659, min: 923.2189, max: 1270.1567, unit: 'MiB' },
    'stream/mem.mawsd': { median: 60.5483, min: 59.2203, max: 66.939, unit: 'MiB' },
    'stream/mem.pty-host': { median: 26.2668, min: 25.3449, max: 26.4074, unit: 'MiB' },
    'stream/mem.renderer': { median: 301.2052, min: 294.5488, max: 317.174, unit: 'MiB' },
    'stream/mem.session-host': { median: 55.818, min: 55.8024, max: 56.6305, unit: 'MiB' },
    'stream/mem.stub': { median: 312.3733, min: 309.7643, max: 331.8735, unit: 'MiB' },
    'stream/mem.stubs': { median: 312.3733, min: 309.7643, max: 331.8735, unit: 'MiB' },
    'stream/mem.tab': { median: 17.7825, min: 17.72, max: 17.8606, unit: 'MiB' },
    'stream/mem.tabs': { median: 17.7825, min: 17.72, max: 17.8606, unit: 'MiB' },
    'stream/mem.utility': { median: 8.2353, min: 8.1572, max: 8.2353, unit: 'MiB' },
    'stream/renderer:time.markdown.parse': PROBE_ONLY,
    'stream/renderer:time.markdown.pass': PROBE_ONLY,
    'stream/renderer:time.sessions.write': PROBE_ONLY,
    'stream/renderer:time.store.notify': PROBE_ONLY,
    'stream/spawn.git': PROBE_ONLY,
    'stream/spawn.git.config': PROBE_ONLY,
    'stream/spawn.git.rev-parse': PROBE_ONLY,
    'stream/spawn.git.stash': PROBE_ONLY,
    'stream/spawn.git.status': PROBE_ONLY,
    'stream/spawn.ps': PROBE_ONLY,
    'stream/spawn.ps.all': PROBE_ONLY,
    'stream/spawn.sminos': PROBE_ONLY,
    'stream/switch.median': { median: 34.35, min: 34.2, max: 34.55, unit: 'ms' },
    'stream/usage.readdir': PROBE_ONLY,
    'stream/wakeups.engine-host': PROBE_COST,
    'stream/wakeups.gpu': PROBE_COST,
    'stream/wakeups.main': PROBE_COST,
    'stream/wakeups.maws': PROBE_COST,
    'stream/wakeups.mawsd': PROBE_COST,
    'stream/wakeups.pty-host': PROBE_COST,
    'stream/wakeups.renderer': PROBE_COST,
    'stream/wakeups.session-host': PROBE_COST,
    'stream/wakeups.stub': PROBE_COST,
    'stream/wakeups.stubs': PROBE_COST,
    'stream/wakeups.tab': PROBE_COST,
    'stream/wakeups.tabs': PROBE_COST,
    'stream/wakeups.utility': PROBE_COST,
  },
};

/** Each recorded metric's spread (max - min), keyed `<window>/<metric>`; none while the baseline or the metric is pending. */
export function baselineSpreads(baseline: LoadBaseline | { pending: string }): Record<string, number> {
  if ('pending' in baseline) return {};
  return Object.fromEntries(Object.entries(baseline.metrics).flatMap(([key, m]) => ('pending' in m ? [] : [[key, round(m.max - m.min)]])));
}

// ---- the pinned product --------------------------------------------------------------------------------------------

// Landing 1's merge commit, the product its retrospective comparison measures (Design §1). A pin is opt-in: a comparison
// runs the checkout itself unless MAWS_LOAD_HEAD_PRODUCT names a commit, so a landing's own comparison measures that
// landing. Landing 1's look-back sets MAWS_LOAD_HEAD_PRODUCT to this; the mini's job reads it here, as a quoted full sha.
export const LOAD_HEAD_PRODUCT: string | null = 'ede53b5b1be93ad62564b37a200962200519f991'; // Landing 1's merge (#981); never read as a default

/**
 * Why a run is refused, or null: the tested arm's product must be the commit MAWS_LOAD_HEAD_PRODUCT names (Landing 1's
 * merge commit for its retrospective comparison), so the scene measures that product and no other; `git` runs git in the
 * tested checkout. No pin, no check.
 */
export function productRefusal(expected: string | undefined, git: (args: readonly string[]) => { status: number | null; stderr: string }): string | null {
  if (!expected) return null;
  const { status, stderr } = git(['diff', '--quiet', expected, 'HEAD', '--', 'src/']);
  if (status === 0) return null;
  if (status === 1) return `src/ differs from the pinned product ${expected} (MAWS_LOAD_HEAD_PRODUCT): this comparison would not measure that product, so it is refused`;
  return `cannot compare src/ with the pinned product ${expected} (MAWS_LOAD_HEAD_PRODUCT): ${stderr.trim() || `git exited ${status}`}`;
}

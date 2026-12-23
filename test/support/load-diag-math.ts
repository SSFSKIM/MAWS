// The load diagnostics' arithmetic (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): what a
// replay moved in the stubs' counts, the check that the two halves of the *appends* contrast played one replay (the
// same frames by kind, images and tool writes, so their difference is the transcript chain's alone), the content deltas
// a stub delivered (the *retention* replay's x axis), and a least-squares slope. perf-under-load M12: the outside readings
// of an idle stretch by role, and the probe's own cost as the same stretch with the probe on against off.
import { windowMetrics, type Sample } from './load';

/** The fields of a stub's counts file the diagnostics read (load-profile.d.mts's LoadCounts). */
export interface DiagCounts {
  pid: number;
  frames: Record<string, number>;
  images: number;
  toolWrites: number;
  directives?: { profile: string; seconds: number; startedAt: number; endedAt: number | null }[];
}
export interface Moved {
  frames: Record<string, number>;
  images: number;
  toolWrites: number;
}

/** What `engines`' stubs moved from `before` to `after`: each process from its own earlier counts (a new one from zero). */
export function countsMoved(before: ReadonlyMap<string, readonly DiagCounts[]>, after: ReadonlyMap<string, readonly DiagCounts[]>, engines: readonly string[]): Moved {
  const moved: Moved = { frames: {}, images: 0, toolWrites: 0 };
  for (const engine of engines) {
    for (const now of after.get(engine) ?? []) {
      const was = (before.get(engine) ?? []).find((c) => c.pid === now.pid);
      for (const [kind, n] of Object.entries(now.frames)) {
        const d = n - (was?.frames[kind] ?? 0);
        if (d !== 0) moved.frames[kind] = (moved.frames[kind] ?? 0) + d;
      }
      moved.images += now.images - (was?.images ?? 0);
      moved.toolWrites += now.toolWrites - (was?.toolWrites ?? 0);
    }
  }
  return moved;
}

/** Where two replays differ, each difference named; empty when they are one replay. */
export function replayMismatch(a: Moved, b: Moved): string[] {
  const out: string[] = [];
  for (const kind of [...new Set([...Object.keys(a.frames), ...Object.keys(b.frames)])].sort()) {
    if ((a.frames[kind] ?? 0) !== (b.frames[kind] ?? 0)) out.push(`frames ${kind} ${a.frames[kind] ?? 0} against ${b.frames[kind] ?? 0}`);
  }
  if (a.images !== b.images) out.push(`images ${a.images} against ${b.images}`);
  if (a.toolWrites !== b.toolWrites) out.push(`tool writes ${a.toolWrites} against ${b.toolWrites}`);
  return out;
}

/** The content deltas among a stub's frames, every subtype. */
export const deliveredDeltas = (frames: Record<string, number>): number => Object.entries(frames).reduce((sum, [kind, n]) => (kind.startsWith('stream_event:content_block_delta:') ? sum + n : sum), 0);

export function slope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return den === 0 ? null : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / den;
}

// ---- a replay's completion -----------------------------------------------------------------------------------------

/**
 * Where a replay stands: for each engine, the directives that started since `before` (by process and start, so an
 * earlier replay's closed directives never stand in) against the ones this phase `sent` it, in order. Not `done` while
 * one sent has not started or one started has not closed. Once done, its `problems`: a directive not the one sent, more
 * played than sent, and every frame kind the engine moved other than its plan (`expected`, a whole directive's frames)
 * summed over what was sent. An engine sent nothing is held to playing nothing.
 */
export function replayState(
  before: ReadonlyMap<string, readonly DiagCounts[]>,
  after: ReadonlyMap<string, readonly DiagCounts[]>,
  sent: Readonly<Record<string, readonly { profile: string; seconds: number }[]>>,
  expected: (profile: string, seconds: number) => Record<string, number>,
): { done: boolean; problems: string[] } {
  const waiting: string[] = [];
  const problems: string[] = [];
  for (const [engine, wanted] of Object.entries(sent)) {
    const known = new Set((before.get(engine) ?? []).flatMap((c) => (c.directives ?? []).map((d) => `${c.pid}:${d.startedAt}`)));
    const fresh = (after.get(engine) ?? []).flatMap((c) => (c.directives ?? []).filter((d) => !known.has(`${c.pid}:${d.startedAt}`))).sort((x, y) => x.startedAt - y.startedAt);
    if (fresh.length < wanted.length) waiting.push(`${engine} started ${fresh.length} of ${wanted.length} directives`);
    fresh.forEach((d, i) => d.endedAt === null && waiting.push(`${engine} directive ${i + 1} not closed`));
    if (fresh.length > wanted.length) problems.push(`${engine} played ${fresh.length} directives, ${wanted.length} sent`);
    wanted.forEach((w, i) => {
      const d = fresh[i];
      if (d && (d.profile !== w.profile || d.seconds !== w.seconds)) problems.push(`${engine} directive ${i + 1} is ${d.profile}:${d.seconds}, not ${w.profile}:${w.seconds}`);
    });
    const plan: Record<string, number> = {};
    for (const w of wanted) for (const [kind, n] of Object.entries(expected(w.profile, w.seconds))) plan[kind] = (plan[kind] ?? 0) + n;
    const moved = countsMoved(before, after, [engine]).frames;
    for (const kind of [...new Set([...Object.keys(plan), ...Object.keys(moved)])].sort()) {
      if ((moved[kind] ?? 0) !== (plan[kind] ?? 0)) problems.push(`${engine} frames ${kind} ${moved[kind] ?? 0} of ${plan[kind] ?? 0}`);
    }
  }
  return waiting.length > 0 ? { done: false, problems: waiting } : { done: true, problems };
}

// ---- a contrast's arithmetic ---------------------------------------------------------------------------------------

const round3 = (v: number) => Math.round(v * 1_000) / 1_000;
type Reading = Record<string, number | null>;

/**
 * Three repeats of a contrast, by process: each repeat's difference b - a, and over the repeats its mean and spread. A
 * process whose reading is missing or null on either side of any repeat is unavailable (null), and listed, never read as
 * zero.
 */
export function contrastOf(repeats: readonly { a: Reading; b: Reading }[]): { repeats: { a: Reading; b: Reading; diff: Reading }[]; mean: Reading; spread: Reading; unavailable: string[] } {
  const out = repeats.map(({ a, b }) => ({ a, b, diff: Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, a[k] == null || b[k] == null ? null : round3(b[k]! - a[k]!)])) }));
  const keys = [...new Set(out.flatMap((r) => Object.keys(r.diff)))];
  const each = (k: string) => out.map((r) => r.diff[k] ?? null);
  const whole = (k: string) => (each(k).every((v) => v !== null) ? (each(k) as number[]) : null);
  const mean = Object.fromEntries(keys.map((k) => [k, whole(k) === null ? null : round3(whole(k)!.reduce((s, v) => s + v, 0) / out.length)]));
  const spread = Object.fromEntries(keys.map((k) => [k, whole(k) === null ? null : round3(Math.max(...whole(k)!) - Math.min(...whole(k)!))]));
  return { repeats: out, mean, spread, unavailable: keys.filter((k) => mean[k] === null).sort() };
}

// ---- the switch's round trip ---------------------------------------------------------------------------------------

/** The round-trip probe's readings: only an answered request is a time; a refused or failed one is counted apart. */
export function roundTripSummary(readings: readonly { ok: boolean; ms: number }[]): { medianMs: number | null; answered: number; failed: number } {
  const times = readings.filter((r) => r.ok).map((r) => r.ms).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const medianMs = times.length === 0 ? null : times.length % 2 ? times[mid]! : (times[mid - 1]! + times[mid]!) / 2;
  return { medianMs, answered: times.length, failed: readings.length - times.length };
}

// ---- the probe's own cost (perf-under-load M12) ----------------------------------------------------------------------

export type IdleReading = Record<string, { cpu: number | null; wakeups: number | null }>;

/** Each role's CPU seconds and wakeups per minute over an idle stretch's outside readings; a role unread is null. */
export function idleReading(samples: readonly Sample[], roles: readonly string[]): IdleReading {
  const metrics = windowMetrics(samples);
  return Object.fromEntries(roles.map((role) => [role, { cpu: metrics[`cpu.${role}`]?.value ?? null, wakeups: metrics[`wakeups.${role}`]?.value ?? null }]));
}

/** An idle stretch's reading, and whether its processes were the same at both ends (perf-under-load M12). */
export interface IdleStretch {
  reading: IdleReading;
  valid: boolean;
  reason: string | null;
  otherWork: string | null; // why the machine's other work voids it (DL-44), null when it does not
}

/**
 * Whether an idle stretch read the same processes it started with: a stretch reads a process list fixed before it, so a
 * process that left or came meanwhile (a restart) would be read as idle, or not at all. Compared by pid and role.
 */
export function stretchValidity(before: readonly { pid: number; role: string }[], after: readonly { pid: number; role: string }[]): { valid: boolean; reason: string | null } {
  const key = (p: { pid: number; role: string }) => `${p.role}:${p.pid}`;
  const was = new Set(before.map(key));
  const now = new Set(after.map(key));
  const gone = [...was].filter((k) => !now.has(k)).map((k) => k.split(':')[0]);
  const came = [...now].filter((k) => !was.has(k)).map((k) => k.split(':')[0]);
  if (gone.length === 0 && came.length === 0) return { valid: true, reason: null };
  return { valid: false, reason: `the processes changed during the stretch (${[...gone.map((r) => `${r} left`), ...came.map((r) => `${r} came`)].join(', ')})` };
}

/**
 * The probe's cost by role: the same idle stretch with the probe on and off, each side and on less off. One reading a
 * side, from two launches of one build: a figure to name beside the readings taken with the probe on, not a verdict.
 */
export function probeCost(on: IdleReading, off: IdleReading) {
  const less = (a: number | null, b: number | null) => (a === null || b === null ? null : round3(a - b));
  return Object.fromEntries(Object.keys(on).map((role) => {
    const o = on[role]!;
    const f = off[role] ?? { cpu: null, wakeups: null };
    return [role, { on: o, off: f, cost: { cpu: less(o.cpu, f.cpu), wakeups: less(o.wakeups, f.wakeups) } }];
  }));
}


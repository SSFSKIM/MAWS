// RW8's check between two Macs (docs/doperpowers/specs/2026-12-29-rw8-two-macs-proposal.md): which attempts, when a third
// one is worth making, and what the result says. It looks for a difference a person would notice, so it judges a few
// attempts against the owner's targets and the simulated runs, and never gives a percentile.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Attempt } from './evidence.ts';
import { roster, smallRoster, smallSchedule, type Cell } from './scenarios.ts';

/** What the two halves and the script agree on, written once by the script. */
export const runFile = z.strictObject({
  collection: z.string().regex(/^[a-f0-9]{32}$/),
  build: z.strictObject({
    release: z.literal('191b1ff1c941dda6f6af10fd6c36cf6fb54a9795'),
    output: z.string().regex(/^[0-9a-f]{64}$/), instruments: z.string().regex(/^[0-9a-f]{40}$/),
    producer: z.string().regex(/^[0-9a-f]{40}$/),
  }).optional(),
  hubPort: z.int().min(1024).max(65534), // the hub takes the next one too
  address: z.string().regex(/^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/), // the host Mac's own tailnet address
  port: z.int().min(1024).max(65535),
  socket: z.string().startsWith('/').max(100), // macOS holds a Unix socket's path to 103 bytes
  only: z.string().min(1).optional(), // a short run: MOST attempts of each cell this names
  rehearsal: z.string().optional(), // hosted or Linux rehearsal: one attempt of each selected cell; no load verdict
});
export type RunFile = z.infer<typeof runFile>;

// Pool only: exercise the overnight counts and pacing without ever taking a load or issuing a time verdict.
export const shortRehearsal = (rehearsal?: string) => !!rehearsal &&
  !(process.platform === 'linux' && process.env.RW_REHEARSAL_FULL === '1');

// The extension runs on its own slots of the existing two-Mac rig. Their diagnostic keys are
// distinct from the cells that provide their fixtures: no diagnostic enters the old comparison.
export const nightSlots = (only = '.') => (['keys', 'history-A', 'history-B', 'recovery', 'mixed'] as const).flatMap(part =>
  (['direct', 'relay'] as const).map(carrier => {
    const path = 'macos/' + carrier + '/quick';
    const scene = part === 'history-A' ? 'A/older' : part === 'history-B' ? 'B/older' : 'B/send';
    const cell = roster.find(c => c.path === path && c.scene.id === scene)!;
    return { key: 'night/' + part + ':' + path, part, carrier, cell, ordinal: 0,
      minutes: part === 'keys' ? 8 : part === 'mixed' ? 13 : part === 'recovery' ? 21 : 18 };
  })).filter(slot => new RegExp(only).test(slot.key));
export type NightSlot = ReturnType<typeof nightSlots>[number];
export type NightEvidence = {
  key: string; started: boolean; complete: boolean; seconds?: number;
  load?: { valid: boolean }; hostLoad?: number; result?: unknown; summary?: string; fault?: string;
};
export const nightFile = (dir: string, key: string) => attemptFile(dir, key, 0);
export function readNight(dir: string, only?: string) {
  return nightSlots(only).map(({ key }) => {
    const file = nightFile(dir, key);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as NightEvidence :
      { key, started: false, complete: false, fault: 'not run' } as NightEvidence;
  });
}

// The two starts each change route forty times. Group by the direction of the actual change,
// never by the initial path of a long exercise. A missing or failed trial rules out a verdict.
export function changesByDirection(night: NightEvidence[]) {
  const changes = night.filter(row => row.key.startsWith('night/recovery:'));
  const shape = z.object({ samples: z.array(z.object({
    kind: z.string(), from: z.string(), actual: z.string().nullable(), currentMs: z.number().nonnegative().optional(),
    failedAt: z.string().optional(), upload: z.object({ finishedMs: z.number().nonnegative().optional() }).optional(),
  })) });
  const rows = changes.flatMap(item => shape.safeParse(item.result).data?.samples ?? []).filter(s => s.kind === 'change');
  return ['direct', 'relay'].map(from => {
    const to = from === 'direct' ? 'relay' : 'direct';
    const made = rows.filter(s => s.from === from);
    const ok = made.filter(s => !s.failedAt && s.actual === to && s.currentMs !== undefined && s.upload?.finishedMs !== undefined);
    const enough = changes.every(item => item.complete && item.load?.valid) && ok.length === made.length && ok.length >= 40;
    const p95 = (values: number[]) => enough ? values.sort((a, b) => a - b)[Math.ceil(.95 * values.length) - 1] : null;
    return { from, to, made: made.length, verified: ok.length, currentP95: p95(ok.map(s => s.currentMs!)),
      uploadP95: p95(ok.map(s => s.upload!.finishedMs!)), withinSecond: ok.filter(s => s.currentMs! <= 1000).length };
  });
}

// Raw exceptions and screenshots can carry member data. Keep source coordinates only.
export function faultAt(error: unknown): string {
  const stack = error instanceof Error ? error.stack ?? '' : '';
  const locations = stack.match(/(?:[\w.-]+\.(?:ts|cjs|js)):\d+:\d+/g);
  return (error instanceof AggregateError ? 'cleanup failed: ' : 'fault: ') +
    (locations?.slice(0, 6).join(' ← ') ?? 'no source coordinates');
}

export const ROUNDS = 2;
export const MOST = 4; // attempts of one cell, void ones included
/** What an attempt may take: 1 to 2 as a rule, near 7 with every wait of it run out. Its test ends itself two minutes
 * earlier, Playwright is killed one earlier, and the rest is for clearing up. None starts with less left. */
export const ATTEMPT_MINUTES = 8;

/** The small baseline's twenty cells, or those of them a short run names. */
export const pairCells = (only = '.'): Cell[] => smallRoster.filter((c) => new RegExp(only).test(c.key));

export type Work = { key: string; ordinal: number };
/** Every cell once, in the simulated runs' own order, so drift in either Mac falls on all of them. */
export const round = (ordinal: number): Work[] => smallSchedule().filter((w) => w.ordinal === ordinal);

export interface PairAttempt extends Work {
  started: boolean; // the action was made: with no attempt beside it, its outcome is unknown
  quiet: boolean | null; // the app's Mac got quiet before the action
  route: string | null; // what went wrong with the route during the action
  attempt: Pick<Attempt, 'outcome' | 'elapsed' | 'host' | 'rtt' | 'violations'> | null;
  load: { valid: boolean } | null; // the app's Mac, over the action
  hostLoad: number[]; // the other Mac's one-minute load, just before the action
  phases: Record<string, number | undefined>;
  reader?: 'attached' | 'detached'; // whether a switch came back to a reader the app had kept
  refused?: string; // what the app said where it did not take the act
  error?: string;
}
export const attemptFile = (dir: string, key: string, ordinal: number) => join(dir, key.replace(/[/:]/g, '-') + '-' + ordinal + '.json');

export function readAttempts(dir: string): PairAttempt[] {
  return pairCells().flatMap(({ key }) => Array.from({ length: MOST }, (_, i) => attemptFile(dir, key, i))
    .filter((file) => existsSync(file)).map((file) => JSON.parse(readFileSync(file, 'utf8')) as PairAttempt));
}

// The harness says a mark up to about 200 ms after the frame that shows it (RW3's ledger, "Figures"). A miss of a target
// by less is not shown to be the app's.
export const DRIVER_MS = 200;
/** The bound below which an act and its answer read as one: a smaller difference from the simulated run is not noticed. */
export const NOTICE_MS = 100;

/** The owner's targets (the design's table), by journey and mark; `rtt` is the attempt's own measured round trip. */
export function target(journey: string, mark: string, rtt: number): number | null {
  if (journey === 'cold-long') return rtt + 300;
  if (journey === 'switch') return mark === 'warm' ? 100 : null; // no target for how soon it is current again
  if (journey === 'short-drop') return 1000;
  if (journey === 'send' || journey === 'stop') return mark === 'feedback' ? 100 : mark === 'receipt' ? rtt + 100 : null;
  return null;
}
const journeyOf = (key: string) => key.split(':')[0]!.split('/')[1]!;

/** A short drop on the direct way whose session came back over the relay, and how soon. The baseline refuses such an attempt, as
 * not its cell's route, and blanks its time. To the person who waits it is the same return, so here it is read as one. */
export function otherWay({ key, route, attempt, error, phases }: PairAttempt): number | null {
  return journeyOf(key) === 'short-drop' && route === 'carrier switched' && attempt?.outcome === 'failed' &&
    attempt.violations.length === 0 && error === undefined ? phases.measurementMs ?? null : null;
}

/** An attempt's times where it did what was asked, by either way; null for one that did not. */
function timesOf(a: PairAttempt): Record<string, number> | null {
  const other = otherWay(a);
  return other !== null ? { controllable: other } : a.attempt?.outcome === 'ok' ? a.attempt.elapsed : null;
}
/** An attempt in which nothing can be read: it never started, or its times were taken on a busy Mac. A failure is not one. */
export const isVoid = (a: PairAttempt) => a.attempt === null ? !a.started : timesOf(a) !== null && a.load?.valid !== true;

/** What the app did wrong, however fast. Every send of the simulated runs has a `text-loss` too: the composer trims a final
 * line break, on purpose. */
const violated = (a: PairAttempt): string[] => a.attempt?.violations.filter((v) => v !== 'text-loss') ?? [];

/** What a person would have noticed in one attempt, each in a few words; none for an attempt that went as it should. */
export function noticed(a: PairAttempt): string[] {
  if (a.attempt === null) return a.started ? ['acted, and no outcome was seen: ' + (a.error ?? 'unknown')] : [];
  const times = timesOf(a);
  if (times === null) return [a.attempt.outcome + (a.route ? ' (' + a.route + ')' : '') + (a.refused ? ': ' + a.refused : '')];
  const wrong = violated(a);
  for (const [mark, ms] of Object.entries(times)) {
    const limit = target(journeyOf(a.key), mark, a.attempt.rtt);
    if (limit !== null && ms > limit + DRIVER_MS) wrong.push(`${mark} ${ms} ms, target ${limit}`);
  }
  return wrong;
}

/** The cells that need one attempt more: until two can be read and agree there is nothing to notice, or `MOST` are made. */
export function owed(attempts: PairAttempt[]): Work[] {
  return pairCells().flatMap(({ key }) => {
    const made = attempts.filter((a) => a.key === key);
    if (made.length >= MOST) return [];
    const seen = made.filter((a) => !isVoid(a));
    const settled = seen.length >= ROUNDS && (seen.length > ROUNDS || seen.every((a) => noticed(a).length === 0));
    return settled ? [] : [{ key, ordinal: made.length }];
  });
}

const middle = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b);
  return v.length === 0 ? null : v.length % 2 ? v[(v.length - 1) / 2]! : Math.round((v[v.length / 2 - 1]! + v[v.length / 2]!) / 2);
};

/** The part of the small baseline's one-Mac report (RW3 and RW8, `small-report`) that is compared. */
export const simulatedReport = z.looseObject({
  header: z.looseObject({ maws: z.string() }),
  cells: z.array(z.looseObject({ key: z.string(), rtt: z.looseObject({ p50: z.number() }).optional(),
    metrics: z.record(z.string(), z.looseObject({ p50: z.number() })) })),
});

export function report(attempts: PairAttempt[], only?: string, simulated?: z.infer<typeof simulatedReport>) {
  const cells = pairCells(only).map((cell) => {
    const made = attempts.filter((a) => a.key === cell.key);
    const seen = made.filter((a) => !isVoid(a));
    const good = seen.flatMap((a) => { const times = timesOf(a); return times && a.attempt ? [{ ...a.attempt, elapsed: times }] : []; });
    const rtt = middle(good.map((a) => a.rtt));
    const reference = simulated?.cells.find((c) => c.key === cell.key);
    const marks = cell.scene.marks.map((name) => {
      const took = good.map((a) => a.elapsed[name]!);
      const sim = reference?.metrics[name]?.p50 ?? null;
      const real = middle(took);
      // The journey's own round trips scale with the route's; only what is beyond one more of them counts as slower.
      const slower = real !== null && sim !== null && real - sim > NOTICE_MS + Math.max(0, rtt! - (reference?.rtt?.p50 ?? rtt!));
      return { name, took, simulated: sim, slower };
    });
    const troubles = seen.map(noticed).filter((words) => words.length > 0);
    // One late attempt out of three is this network's jitter until it is seen twice. A journey that failed, or that lost,
    // doubled or moved something, counts at once.
    const failed = seen.some((a) => timesOf(a) === null || violated(a).length > 0);
    const verdict = seen.length < ROUNDS ? 'not enough read' as const
      : failed || troubles.length > 1 || marks.some((m) => m.slower) ? 'differs' as const : 'nothing to notice' as const;
    // On the host's own clock, from the request's arrival to its last stage: a slow attempt with a quick host is the link's
    // or the app's, and one with a slow host is that Mac's load.
    const hostMs = good.map((a) => Math.max(0, ...Object.values(a.host)));
    return { key: cell.key, verdict, made: made.length, read: seen.length, rtt, marks, hostMs, troubles: troubles.flat(),
      otherWay: seen.flatMap((a) => otherWay(a) ?? []),
      hostLoad: made.flatMap((a) => a.hostLoad), readers: seen.flatMap((a) => a.reader ?? []) };
  });
  const count = (verdict: string) => cells.filter((c) => c.verdict === verdict).length;
  return { attempts: attempts.length, differs: count('differs'), unread: count('not enough read'), cells };
}

export function reportText(r: ReturnType<typeof report>): string {
  const rows = r.cells.map((c) => `| ${c.key} | ${c.verdict} | ${c.read} of ${c.made} | ${c.rtt ?? '–'} | ${
    c.marks.map((m) => `${m.name} ${m.took.join(' ') || '–'}${m.simulated === null ? '' : ` (simulated ${m.simulated})`}${m.slower ? ' slower' : ''}`).join('; ')} | ${
    [...c.troubles, ...c.otherWay.map((ms) => `back over the relay in ${ms} ms`), ...(c.hostMs.length ? ['host took ' + c.hostMs.join(' ')] : []), ...(c.hostLoad.length ? ['host load ' + c.hostLoad.map((l) => l.toFixed(0)).join(' ')] : [])].join('; ')} |`);
  return [`${r.differs} of ${r.cells.length} cells differ, ${r.unread} could not be read, ${r.attempts} attempts.`, '',
    '| Cell | Verdict | Read | Round trip, ms | Marks, ms | Seen |', '|---|---|---|---|---|---|', ...rows, ''].join('\n');
}

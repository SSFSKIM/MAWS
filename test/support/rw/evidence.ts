import { z } from 'zod';
import { deadline, maxCalibrationAge, roundTripMs, streamMarkers, type Cell } from './scenarios.ts';

const count = z.int().nonnegative().max(1_000_000_000);
const ms = count.max(3_600_000);
const hop = z.enum(['na', 'real', 'standin', 'skipped', 'failed']);
const mark = z.tuple([z.string(), ms]);
const observed = {
  barrier: z.string(),
  marks: z.array(mark),
  result: z.string(),
};
const interventions = z.strictObject({
  retries: count, stalls: count, flaps: count, disruptions: count, retypes: count, clicks: count,
});

export const attemptSchema = z.strictObject({
  outcome: z.enum(['ok', 'partial', 'withheld', 'timeout', 'refused', 'failed', 'unknown']),
  end: ms, marker: count.optional(),
  violations: z.array(z.enum(['gap', 'wrong-target', 'duplicate', 'access', 'lost-draft', 'jump', 'false-state',
    'focus', 'ambiguous', 'prompt', 'text-loss', 'stale-action', 'replay', 'history-blocked', 'echo', 'privacy'])),
  sender: z.strictObject({
    ...observed, clock: z.enum(['mac', 'peer']), start: z.string(), bytes: count,
    confirmation: z.tuple([ms, ms]).nullable(), interventions,
    hops: z.strictObject({ window: hop, route: hop }),
  }),
  executor: z.strictObject({
    ...observed, clock: z.literal('host'), owner: z.enum(['A', 'B', 'peer', 'folder', 'machine']),
    reads: count, repeated: count, wireBytes: count,
    hops: z.strictObject({ endpoint: hop, daemon: hop, bridge: hop, inbox: hop, uplink: hop }),
  }),
  probe: z.strictObject({ barrier: z.string(), path: z.string(), ageMs: ms.max(maxCalibrationAge), rtt: z.array(ms.positive()) }),
});

export class EvidenceError extends Error {}

export function requireEvidence(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new EvidenceError(reason);
}

type Marks = [string, number][];
type Times = Record<string, number>;

// Missing suffixes belong to failed attempts. Diagnostic marks never substitute for a required milestone.
function timeline(marks: Marks, required: string[], optional: string[], complete: boolean): Times {
  let next = 0;
  let last = 0;
  const times: Times = {};
  for (const [name, at] of marks) {
    requireEvidence(at >= last && !(name in times), 'duplicate or reversed mark');
    if (name === required[next]) next++;
    else requireEvidence(optional.includes(name), 'unexpected or reordered milestone');
    times[name] = last = at;
  }
  requireEvidence(!complete || next === required.length, 'missing milestone');
  return times;
}

export function hostMarks(effect: string): string[] {
  if (effect === 'observed' || effect === 'pending') return ['receive', 'snapshot'];
  if (['not-sent', 'refused', 'preserved', 'held'].includes(effect)) return ['audit', 'verified'];
  if (effect === 'answered') return ['receive', 'admit', 'submitted', 'entered', 'effect'];
  return ['receive', 'admit', 'effect'];
}

export function applicability(cell: Cell) {
  const remote = cell.path.includes('/');
  const peer = cell.sender === 'peer';
  const audit = hostMarks(cell.scene.effect)[0] === 'audit';
  const offline = cell.scene.effect === 'not-sent';
  const terminal = cell.protocol === 'terminal-session';
  const daemon = !offline && (peer || (remote && terminal));
  const bridge = terminal && !audit;
  const inbox = ['peer/deliver', 'peer/wake', 'peer/lost-reply'].includes(cell.scene.id);
  return { window: !peer, route: remote, endpoint: remote && !offline, daemon, bridge, inbox, uplink: daemon && remote };
}

// `unshaped`: a cell taken over a real network (two-macs.ts), whose round trip is whatever that network's is.
export function readAttempt(cell: Cell & { unshaped?: true }, index: number, raw: unknown, collection: string) {
  const parsed = attemptSchema.safeParse(raw);
  requireEvidence(parsed.success, 'invalid attempt shape');
  const { sender, executor, probe, outcome, end, violations } = parsed.data;
  const { scene, path, key } = cell;
  const expectedMarker = scene.id.endsWith('/stream') ? streamMarkers[index % streamMarkers.length] : undefined;
  requireEvidence(parsed.data.marker === expectedMarker, 'wrong stream marker');
  const complete = outcome === 'ok';
  const remote = path.includes('/');
  const barrier = collection + ':' + key + '#' + index;
  requireEvidence([sender, executor, probe].every(side => side.barrier === barrier), 'unmatched barrier');
  requireEvidence(probe.path === path && probe.rtt.length === (remote ? 5 : 0), 'missing same-path calibration');
  const minimumRTT = cell.unshaped ? 0 : roundTripMs(path);
  requireEvidence(probe.rtt.every(t => t + 1 >= minimumRTT), 'probe bypassed shaper');
  requireEvidence(executor.repeated <= Math.max(0, executor.reads - 1), 'invalid repeated reads');
  requireEvidence(executor.owner === scene.owner && sender.start === scene.start &&
    sender.clock === cell.sender, 'wrong actor or origin');
  const applicable = applicability(cell);
  const hops = { ...sender.hops, ...executor.hops };
  for (const [name, status] of Object.entries(hops)) {
    requireEvidence(applicable[name as keyof typeof applicable]
      ? status !== 'na' && (!complete || status === 'real' || status === 'standin')
      : status === 'na', 'incompatible hop');
  }

  const elapsed = timeline(sender.marks, scene.marks, ['callback', 'partial', 'cached', 'progress'], complete);
  const required = hostMarks(scene.effect);
  const host = timeline(executor.marks, required,
    ['queued', 'socketRead', 'dispatch', 'bridgeConnect', 'firstSnapshot', 'build', 'emit', 'index', 'read', 'serialize'], complete);
  requireEvidence(!executor.marks.length || executor.marks[0][0] === required[0], 'missing host origin');
  const received = host[required[0]];
  for (const name of Object.keys(host)) host[name] -= received;
  delete host[required[0]];
  requireEvidence(Object.values(host).every(Number.isFinite), 'host stage before receive');
  requireEvidence(sender.marks.every(([, at]) => at <= end), 'mark after observation');
  requireEvidence(outcome !== 'timeout' || end >= deadline, 'premature timeout');
  for (const side of [sender, executor]) {
    const intermediate = scene.effect === 'answered' && ['submitted', 'entered'].includes(side.result);
    requireEvidence(side.result === scene.effect || (!complete && (intermediate || ['unknown', 'failed', 'refused', 'held'].includes(side.result))),
      'incompatible effect');
  }
  // Keep an early useful paint on later failure only if the useful result was actually present.
  const useful = scene.marks.some(mark => mark !== 'window' && mark in elapsed);
  requireEvidence(!useful || sender.bytes === scene.bytes, 'different logical result');
  // Nested intervals can be compared even when their clocks have unrelated origins.
  // Allow 1 ms for independently rounded observations at the two ends.
  const roundTrip = ['press', 'key', 'invoke', 'save', 'confirm-resume', 'create'].includes(scene.start);
  function witnessed(mark: string, cause: string, transit = roundTrip) {
    const floor = remote && transit ? minimumRTT : 0;
    if (mark in elapsed) requireEvidence(host[cause] + floor <= elapsed[mark] + 1, 'unconfirmed or impossible ' + mark);
  }
  if (required.at(-1) === 'snapshot') {
    // Current is the synchronization point, not the later older page or an earlier cached paint.
    const fresh = scene.marks.includes('current') ? 'current' : scene.marks.at(-1)!;
    witnessed(fresh, 'snapshot', fresh === 'cold');
  }
  if (scene.effect === 'answered') {
    for (const side of [sender, executor]) {
      const marks = side === sender ? elapsed : host;
      const answered = side === sender ? 'answered' : 'effect';
      const progress = answered in marks ? 'answered' : 'entered' in marks ? 'entered' : 'submitted' in marks ? 'submitted' : null;
      requireEvidence(progress ? side.result === progress : !['submitted', 'entered', 'answered'].includes(side.result),
        'inconsistent peer evidence');
    }
    witnessed('submitted', 'submitted');
    witnessed('entered', 'entered');
  }
  if ('effect' === required.at(-1)) witnessed(scene.marks.at(-1)!, 'effect');

  if ('recent' in elapsed || (scene.start === 'launch' && 'readable' in elapsed)) {
    const content = 'recent' in elapsed ? 'recent' : 'readable';
    elapsed.launchContent = elapsed[content];
    elapsed[content] -= elapsed.window;
  }
  if (sender.confirmation) {
    const [from, to] = sender.confirmation;
    requireEvidence(scene.confirmation && from >= elapsed.feedback && from < to && to <= (elapsed.receipt ?? end),
      'invalid human confirmation interval');
    if ('receipt' in elapsed) elapsed.receipt -= to - from;
  }

  witnessed('receipt', 'admit');

  // A real earlier milestone still counts; the unproven result never enters a survivor-only percentile.
  const status = end >= deadline ? 'timeout' : outcome;
  const penalty = Math.max(deadline, end);
  for (const name of scene.marks) elapsed[name] ??= penalty;
  if (scene.start === 'launch' && (scene.marks.includes('recent') || scene.marks.includes('readable'))) elapsed.launchContent ??= penalty;
  if (status !== 'ok') elapsed[scene.marks.at(-1)!] = penalty;
  return {
    elapsed, host, outcome: status, violations, hops, interventions: sender.interventions,
    reads: executor.reads, repeated: executor.repeated, wireBytes: executor.wireBytes, rtt: probe.rtt.sort((a, b) => a - b)[2] ?? 0,
  };
}
export type Attempt = ReturnType<typeof readAttempt>;

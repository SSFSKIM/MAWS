// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16; read by e2e/release-cost.spec.ts).
// Two readings of the requests the loopback Messages stand-in keeps:
//   - the prefix: the last request before the engine was released against the first after it resumed, compared byte
//     for byte in the order the cache reads a prompt (tools, then system, then messages), with the cache markers set
//     aside since moving a breakpoint changes no cached content. A segment is one tool, one system block or one message,
//     serialized as the engine sent it (JSON.parse keeps its key order). What the earlier request's cache write covered
//     runs to its last marker; what a release makes the cache write again is that part less what the resume repeated.
//   - the lifetime: every `cache_control` the requests carry, its `ttl`, or the API's five minutes where none is named.
// The verdict follows Design §3's three cases, and says plainly when the largest transcript's median passes 5 s.

export type Body = Record<string, unknown>;

export interface CacheMarker {
  where: string; // tools[i], system[i], messages[i].content[j]
  ttl: string;
  ms: number | null;
}

export interface PrefixReading {
  identical: boolean;
  firstDifference: string | null; // the first segment of the earlier request the resumed one does not repeat
  beforeBytes: number; // the earlier request's whole prompt: tools, system, messages
  cachedBytes: number; // of it, the segments through its last marker: what its cache write covered
  sharedBytes: number; // of it, the segments the resumed request repeats from the start
  rewriteBytes: number; // cached less shared: what the cache writes again because of the release
  tools: { before: string[]; after: string[] };
}

const DEFAULT_TTL = '5m'; // the Messages API's ephemeral cache, when a marker names no ttl

export function lifetimeMs(ttl: string): number | null {
  const match = /^(\d+)([smh])$/.exec(ttl);
  if (match === null) return null;
  return Number(match[1]) * { s: 1_000, m: 60_000, h: 3_600_000 }[match[2] as 's' | 'm' | 'h'];
}

const asArray = (value: unknown): unknown[] | null => (Array.isArray(value) ? value : null);
const markerOf = (value: unknown): { ttl?: unknown } | null => {
  if (value === null || typeof value !== 'object') return null;
  const marker = (value as { cache_control?: unknown }).cache_control;
  return marker !== null && typeof marker === 'object' ? (marker as { ttl?: unknown }) : null;
};

/** Every cache marker of a request, in the cache's order. */
export function cacheMarkers(body: Body): CacheMarker[] {
  const out: CacheMarker[] = [];
  const add = (where: string, value: unknown) => {
    const marker = markerOf(value);
    if (marker === null) return;
    const ttl = typeof marker.ttl === 'string' ? marker.ttl : DEFAULT_TTL;
    out.push({ where, ttl, ms: lifetimeMs(ttl) });
  };
  (asArray(body.tools) ?? []).forEach((tool, i) => add(`tools[${i}]`, tool));
  (asArray(body.system) ?? []).forEach((block, i) => add(`system[${i}]`, block));
  (asArray(body.messages) ?? []).forEach((message, i) => {
    add(`messages[${i}]`, message);
    (asArray((message as { content?: unknown })?.content) ?? []).forEach((block, j) => add(`messages[${i}].content[${j}]`, block));
  });
  return out;
}

// A value with every cache_control removed, its keys otherwise in their order
function unmarked(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unmarked);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'cache_control').map(([key, inner]) => [key, unmarked(inner)]));
}

interface Segment {
  where: string;
  text: string;
  marked: boolean;
}
function segments(body: Body): Segment[] {
  const marked = (value: unknown) => markerOf(value) !== null || (asArray((value as { content?: unknown } | null)?.content) ?? []).some((block) => markerOf(block) !== null);
  const of = (where: string, value: unknown): Segment => ({ where, text: JSON.stringify(unmarked(value)), marked: marked(value) });
  const system = body.system;
  return [
    ...(asArray(body.tools) ?? []).map((tool, i) => of(`tools[${i}]`, tool)),
    ...(typeof system === 'string' ? [of('system', system)] : (asArray(system) ?? []).map((block, i) => of(`system[${i}]`, block))),
    ...(asArray(body.messages) ?? []).map((message, i) => of(`messages[${i}]`, message)),
  ];
}
const toolNames = (body: Body) => (asArray(body.tools) ?? []).map((tool) => String((tool as { name?: unknown })?.name ?? '?'));

/** The earlier request's whole prompt against the resumed one's, segment by segment from the start. */
export function comparePrefix(before: Body, after: Body): PrefixReading {
  const earlier = segments(before);
  const later = segments(after);
  let shared = 0;
  let sharedBytes = 0;
  while (shared < earlier.length && later[shared]?.where === earlier[shared]!.where && later[shared]!.text === earlier[shared]!.text) {
    sharedBytes += Buffer.byteLength(earlier[shared]!.text);
    shared += 1;
  }
  const lastMarked = earlier.findLastIndex((segment) => segment.marked);
  const cachedBytes = earlier.slice(0, lastMarked + 1).reduce((n, segment) => n + Buffer.byteLength(segment.text), 0);
  const identical = shared === earlier.length;
  return {
    identical,
    firstDifference: identical ? null : earlier[shared]!.where,
    beforeBytes: earlier.reduce((n, segment) => n + Buffer.byteLength(segment.text), 0),
    cachedBytes,
    sharedBytes,
    rewriteBytes: cachedBytes - Math.min(sharedBytes, cachedBytes),
    tools: { before: toolNames(before), after: toolNames(after) },
  };
}

export interface KeptRequest {
  n: number;
  main: boolean;
  body: Body;
}
/**
 * The turn's main request: the one whose last message carries the turn's `tag`, the first with `n` past `after`, or
 * the last with `n` up to `before`. A main request of something else (a suggestion, a recap) does not end on the prompt.
 */
export function turnRequest<T extends KeptRequest>(requests: readonly T[], tag: string, at: { before: number } | { after: number }): T | null {
  const carries = (request: T) => request.main && JSON.stringify((asArray(request.body.messages) ?? []).at(-1) ?? null).includes(tag);
  if ('after' in at) return requests.find((r) => r.n > at.after && carries(r)) ?? null;
  return requests.findLast((r) => r.n <= at.before && carries(r)) ?? null;
}

export interface ReleaseRun {
  k: number;
  sendToPaintMs: number | null; // the page's Send press to its first painted row of the reply; null when none painted
  launchToReadyMs: number | null; // the engine host's journal: the resumed launch's spawn row to its initialize row
  firstDifference: string | null; // the prefix reading's, when compared
  rewriteBytes: number | null;
  lifetimesMs: number[]; // the distinct lifetimes the two requests' markers name
  error: string | null;
}

export interface SizeSummary {
  label: string;
  bytes: number;
  runs: number;
  counted: number; // runs that reached their first row
  medianSendToPaintMs: number | null;
  medianLaunchToReadyMs: number | null;
  compared: number; // runs whose two requests were compared
  identical: number;
  firstDifferences: string[];
  rewriteBytesMax: number;
  lifetimesMs: number[];
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function summarizeSize(label: string, bytes: number, runs: readonly ReleaseRun[]): SizeSummary {
  const compared = runs.filter((r) => r.error === null);
  return {
    label, bytes, runs: runs.length,
    counted: runs.filter((r) => r.sendToPaintMs !== null).length,
    medianSendToPaintMs: median(runs.flatMap((r) => (r.sendToPaintMs === null ? [] : [r.sendToPaintMs]))),
    medianLaunchToReadyMs: median(runs.flatMap((r) => (r.launchToReadyMs === null ? [] : [r.launchToReadyMs]))),
    compared: compared.length,
    identical: compared.filter((r) => r.firstDifference === null).length,
    firstDifferences: [...new Set(compared.flatMap((r) => (r.firstDifference === null ? [] : [r.firstDifference])))],
    rewriteBytesMax: Math.max(0, ...compared.map((r) => r.rewriteBytes ?? 0)),
    lifetimesMs: [...new Set(runs.flatMap((r) => r.lifetimesMs))].sort((a, b) => a - b),
  };
}

const seconds = (ms: number) => `${(ms / 1_000).toFixed(1)} s`;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;
export const SLOW_RESUME_MS = 5_000; // Design §3, M16's verdict: said plainly at the top when the largest median passes it

/**
 * The statements the owner is shown first, in Design §3's terms. `idleMs` is the release's idle time (15 minutes by
 * default); `control` is the same comparison across a live turn with no release, so a difference every turn makes is
 * not laid at the release's door.
 */
export function releaseCostVerdict(sizes: readonly SizeSummary[], opts: { idleMs: number; control: { firstDifference: string | null } | null }): string[] {
  const out: string[] = [];
  const largest = [...sizes].sort((a, b) => b.bytes - a.bytes)[0];
  if (largest?.medianSendToPaintMs != null && largest.medianSendToPaintMs > SLOW_RESUME_MS) out.push(`The first reply on a released ${largest.label} session waits ${seconds(largest.medianSendToPaintMs)} (median), over ${seconds(SLOW_RESUME_MS).replace('.0', '')}.`);
  const compared = sizes.reduce((n, s) => n + s.compared, 0);
  if (compared === 0) return [...out, 'No resume reached a comparison of its requests, so what a release re-sends is not known from this run.'];
  const lifetimes = [...new Set(sizes.flatMap((s) => s.lifetimesMs))];
  if (lifetimes.length === 0) return [...out, 'The engine’s requests carry no cache marker: nothing is cached, so a release adds no cache write.'];
  const longest = Math.max(...lifetimes);
  const differing = compared - sizes.reduce((n, s) => n + s.identical, 0);
  const first = sizes.flatMap((s) => s.firstDifferences)[0] ?? null;
  const idle = minutes(opts.idleMs);
  if (longest < opts.idleMs) {
    out.push(`The cache lifetime is ${minutes(longest)}, shorter than the ${idle} idle time: the cache has lapsed before a release, so the release adds no cache write${differing === 0 ? '' : ` (the prefix differed at ${first} on ${differing} of ${compared} resumes)`}.`);
  } else if (differing === 0) {
    out.push(`The prefix repeats byte for byte after every resume and the cache lifetime (${minutes(longest)}) is longer than the ${idle} idle time: a release costs nothing in tokens.`);
  } else if (opts.control !== null && opts.control.firstDifference !== null && opts.control.firstDifference === first) {
    out.push(`The prefix differs after a resume at ${first}, and a live turn with no release differs there too: the release adds no cache write a turn would not make.`);
  } else {
    const rewrite = Math.max(...sizes.map((s) => s.rewriteBytesMax));
    const control = opts.control === null ? 'no live turn was compared' : opts.control.firstDifference === null ? 'a live turn repeats the prefix whole' : `a live turn differs at ${opts.control.firstDifference}`;
    out.push(`A release re-sends a prefix the cache would otherwise have served: up to ${rewrite.toLocaleString('en-US')} bytes written to the cache again (first difference at ${first}; ${control}). The cache lifetime is ${minutes(longest)}, longer than the ${idle} idle time.`);
  }
  return out;
}

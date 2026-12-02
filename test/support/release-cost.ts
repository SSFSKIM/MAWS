// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16; read by e2e/release-cost.spec.ts).
// Readings of the requests the loopback Messages stand-in keeps:
//   - the prefix: the last request before the engine was released against the first after it resumed, compared byte
//     for byte in the order the cache reads a prompt (tools, then system, then messages), with the cache markers set
//     aside since moving a breakpoint changes no cached content. A segment is one tool, one system block or one message,
//     serialized as the engine sent it (JSON.parse keeps its key order). The reading keeps each segment's size, the
//     longest-lived marker on it and whether it repeated at its place, and no content, so any verdict can be computed
//     again from a run's artifact.
//   - what the release loses (`costAt`): each marker of the EARLIER request caches the prefix through its segment for its
//     own lifetime (its `ttl`, or the API's five minutes), refreshed by that request. At the idle time only the markers
//     that outlive it still hold anything; the prefix through the last of them is what was still cached, and what of it
//     the resumed request does not repeat from the start is written again. A marker only the resumed request carries
//     claims nothing, and a difference behind markers that lapse before the idle time costs the release nothing.
//   - the control: the same comparison across a live turn with no release, read with no idle time. A resume's loss is
//     laid at the release's door only when the live turn repeated past the point where the resume broke; when the live
//     turn broke there or earlier too, the run cannot tell, and says so with both readings.
// The verdict says plainly when the largest transcript's median passes 5 s, then what each size showed.

export type Body = Record<string, unknown>;

export interface CacheMarker {
  where: string; // tools[i], system[i], messages[i].content[j]
  ttl: string;
  ms: number | null;
}

export interface SegmentRecord {
  where: string; // tools[i], system[i] (or `system`, a string prompt), messages[i]
  bytes: number; // its serialization, markers set aside
  ttl: string | null; // the longest-lived marker on it or inside it, null with none
  ms: number | null; // that lifetime, null with none or one not read
  same?: boolean; // the earlier request's: repeated at its place in the later one
}

export interface PrefixReading {
  identical: boolean;
  firstDifference: string | null;
  differences: string[]; // every segment of the earlier request not repeated at its place
  beforeBytes: number; // the earlier request's whole prompt
  sharedBytes: number; // of it, the segments the later request repeats from the start
  before: SegmentRecord[];
  after: SegmentRecord[];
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
const ttlOf = (marker: { ttl?: unknown }) => (typeof marker.ttl === 'string' ? marker.ttl : DEFAULT_TTL);

/** Every cache marker of a request, in the cache's order. */
export function cacheMarkers(body: Body): CacheMarker[] {
  const out: CacheMarker[] = [];
  const add = (where: string, value: unknown) => {
    const marker = markerOf(value);
    if (marker === null) return;
    const ttl = ttlOf(marker);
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

interface Segment extends SegmentRecord {
  text: string;
}
function segments(body: Body): Segment[] {
  const of = (where: string, value: unknown): Segment => {
    const markers = [markerOf(value), ...(asArray((value as { content?: unknown } | null)?.content) ?? []).map(markerOf)].filter((m) => m !== null);
    const longest = markers.map((m) => ({ ttl: ttlOf(m), ms: lifetimeMs(ttlOf(m)) })).sort((a, b) => (b.ms ?? -1) - (a.ms ?? -1))[0] ?? null;
    const text = JSON.stringify(unmarked(value));
    return { where, text, bytes: Buffer.byteLength(text), ttl: longest?.ttl ?? null, ms: longest?.ms ?? null };
  };
  const system = body.system;
  return [
    ...(asArray(body.tools) ?? []).map((tool, i) => of(`tools[${i}]`, tool)),
    ...(typeof system === 'string' ? [of('system', system)] : (asArray(system) ?? []).map((block, i) => of(`system[${i}]`, block))),
    ...(asArray(body.messages) ?? []).map((message, i) => of(`messages[${i}]`, message)),
  ];
}
const record = ({ where, bytes, ttl, ms }: Segment): SegmentRecord => ({ where, bytes, ttl, ms });
const toolNames = (body: Body) => (asArray(body.tools) ?? []).map((tool) => String((tool as { name?: unknown })?.name ?? '?'));

/** The earlier request's whole prompt against the later one's, segment by segment at the same places. */
export function comparePrefix(before: Body, after: Body): PrefixReading {
  const earlier = segments(before);
  const later = segments(after);
  const same = earlier.map((segment, i) => later[i]?.where === segment.where && later[i]!.text === segment.text);
  const shared = same.indexOf(false) === -1 ? earlier.length : same.indexOf(false);
  const differences = earlier.filter((_, i) => !same[i]).map((segment) => segment.where);
  return {
    identical: differences.length === 0,
    firstDifference: differences[0] ?? null,
    differences,
    beforeBytes: earlier.reduce((n, segment) => n + segment.bytes, 0),
    sharedBytes: earlier.slice(0, shared).reduce((n, segment) => n + segment.bytes, 0),
    before: earlier.map((segment, i) => ({ ...record(segment), same: same[i]! })),
    after: later.map(record),
    tools: { before: toolNames(before), after: toolNames(after) },
  };
}

/**
 * What the earlier request's markers still held after `idleMs`, and what of it the later request lost: the prefix
 * through the last segment whose marker outlives the idle time, less what the later request repeated from the start.
 */
export function costAt(reading: Pick<PrefixReading, 'before' | 'sharedBytes'>, idleMs: number): { liveCachedBytes: number; lostBytes: number; liveMarkers: string[] } {
  const live = reading.before.map((segment) => segment.ms !== null && segment.ms > idleMs);
  const last = live.lastIndexOf(true);
  const liveCachedBytes = reading.before.slice(0, last + 1).reduce((n, segment) => n + segment.bytes, 0);
  return { liveCachedBytes, lostBytes: liveCachedBytes - Math.min(reading.sharedBytes, liveCachedBytes), liveMarkers: reading.before.filter((_, i) => live[i]).map((segment) => segment.where) };
}

/**
 * How each named tool reaches the model in a request: in the tool list, in it but deferred (`defer_loading`), named only
 * in the request's text (a deferred-tools listing in a message or the system prompt), or absent.
 */
export function toolVisibility(body: Body, names: readonly string[]): Record<string, 'listed' | 'deferred' | 'named' | 'absent'> {
  const tools = (asArray(body.tools) ?? []) as { name?: unknown; defer_loading?: unknown }[];
  const text = JSON.stringify({ ...body, tools: undefined });
  return Object.fromEntries(names.map((name) => {
    const listed = tools.find((t) => t?.name === name);
    return [name, listed !== undefined ? (listed.defer_loading === true ? 'deferred' : 'listed') : text.includes(name) ? 'named' : 'absent'];
  }));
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
  firstKeyToPaintMs: number | null; // the first key press in the composer to the same row (typing included)
  launchToReadyMs: number | null; // the engine host's journal: the resumed launch's spawn row to its initialize row
  prefix: PrefixReading | null; // null when not compared
  error: string | null;
}

export interface SizeSummary {
  label: string;
  bytes: number;
  runs: number;
  counted: number; // runs that painted their first row
  medianSendToPaintMs: number | null;
  medianFirstKeyToPaintMs: number | null;
  medianLaunchToReadyMs: number | null;
  compared: number;
  identical: number;
  release: { runs: number[]; bytesMax: number; differences: string[] }; // lost live cache a live turn kept
  unattributed: { runs: number[]; bytesMax: number; differences: string[] }; // lost live cache where a live turn broke too
  lapsed: { runs: number[]; differences: string[] }; // differed, but only where nothing outlived the idle time
  lifetimes: string[]; // what the earlier requests' markers name
  live: { through: string; ttl: string } | null; // the last marker outliving the idle time, in the first compared run
  control: { identical: boolean; differences: string[]; rewriteBytes: number } | null;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// A segment's place in the cache's order: tools, then system, then messages, each by index
function placeOf(where: string): number {
  const match = /^(tools|system|messages)(?:\[(\d+)\])?$/.exec(where);
  if (match === null) return Number.POSITIVE_INFINITY;
  return { tools: 0, system: 1, messages: 2 }[match[1] as 'tools' | 'system' | 'messages'] * 1e9 + Number(match[2] ?? 0);
}
const union = (lists: readonly string[][]) => [...new Set(lists.flat())];
const medianOf = (runs: readonly ReleaseRun[], pick: (r: ReleaseRun) => number | null) => median(runs.flatMap((r) => { const v = pick(r); return v === null ? [] : [v]; }));

export function summarizeSize(label: string, bytes: number, runs: readonly ReleaseRun[], opts: { control: PrefixReading | null; idleMs: number }): SizeSummary {
  const compared = runs.filter((r): r is ReleaseRun & { prefix: PrefixReading } => r.error === null && r.prefix !== null);
  const controlBreak = opts.control === null || opts.control.firstDifference === null ? Number.POSITIVE_INFINITY : placeOf(opts.control.firstDifference);
  const lost = compared.map((r) => ({ run: r, cost: costAt(r.prefix, opts.idleMs) }));
  const losing = lost.filter((l) => l.cost.lostBytes > 0);
  // the release's when a live turn repeated past where the resume broke; with no control nothing can be told apart
  const byRelease = losing.filter((l) => opts.control !== null && placeOf(l.run.prefix.firstDifference!) < controlBreak);
  const unclear = losing.filter((l) => !byRelease.includes(l));
  const lapsed = lost.filter((l) => l.cost.lostBytes === 0 && !l.run.prefix.identical);
  const first = lost[0];
  const lastLive = first?.cost.liveMarkers.at(-1);
  return {
    label, bytes, runs: runs.length,
    counted: runs.filter((r) => r.sendToPaintMs !== null).length,
    medianSendToPaintMs: medianOf(runs, (r) => r.sendToPaintMs),
    medianFirstKeyToPaintMs: medianOf(runs, (r) => r.firstKeyToPaintMs),
    medianLaunchToReadyMs: medianOf(runs, (r) => r.launchToReadyMs),
    compared: compared.length,
    identical: compared.filter((r) => r.prefix.identical).length,
    release: { runs: byRelease.map((l) => l.run.k), bytesMax: Math.max(0, ...byRelease.map((l) => l.cost.lostBytes)), differences: union(byRelease.map((l) => l.run.prefix.differences)) },
    unattributed: { runs: unclear.map((l) => l.run.k), bytesMax: Math.max(0, ...unclear.map((l) => l.cost.lostBytes)), differences: union(unclear.map((l) => l.run.prefix.differences)) },
    lapsed: { runs: lapsed.map((l) => l.run.k), differences: union(lapsed.map((l) => l.run.prefix.differences)) },
    lifetimes: union(compared.map((r) => r.prefix.before.flatMap((s) => (s.ttl === null ? [] : [s.ttl])))),
    live: first === undefined || lastLive === undefined ? null : { through: lastLive, ttl: first.run.prefix.before.find((s) => s.where === lastLive)!.ttl! },
    control: opts.control === null ? null : { identical: opts.control.identical, differences: opts.control.differences, rewriteBytes: costAt(opts.control, 0).lostBytes },
  };
}

const seconds = (ms: number) => `${(ms / 1_000).toFixed(1)} s`;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;
const ttlWords = (ttl: string) => {
  const ms = lifetimeMs(ttl);
  return ms === null ? ttl : minutes(ms);
};
const count = (n: number) => n.toLocaleString('en-US');
export const SLOW_RESUME_MS = 5_000; // Design §3, M16's verdict: said plainly at the top when the largest median passes it

/** The statements the owner is shown first, one per size after the 5 s one. `idleMs` is the release's idle time. */
export function releaseCostVerdict(sizes: readonly SizeSummary[], opts: { idleMs: number }): string[] {
  const out: string[] = [];
  const largest = [...sizes].sort((a, b) => b.bytes - a.bytes)[0];
  if (largest?.medianSendToPaintMs != null && largest.medianSendToPaintMs > SLOW_RESUME_MS) out.push(`The first reply on a released ${largest.label} session waits ${seconds(largest.medianSendToPaintMs)} (median), over ${seconds(SLOW_RESUME_MS).replace('.0', '')}.`);
  const idle = minutes(opts.idleMs);
  for (const s of sizes) {
    const said: string[] = [];
    const of = `of ${s.compared}`;
    if (s.compared === 0) said.push('no resume reached a comparison of its requests, so what a release re-sends is not known from this run.');
    else {
      if (s.release.runs.length > 0) said.push(`${s.release.runs.length} ${of} resumes re-sent a prefix the cache would still have held at ${idle}: up to ${count(s.release.bytesMax)} bytes written to the cache again (differences at ${s.release.differences.join(', ')}).`);
      if (s.unattributed.runs.length > 0) said.push(`${s.unattributed.runs.length} ${of} resumes did not repeat up to ${count(s.unattributed.bytesMax)} bytes of what the cache still held at ${idle} (differences at ${s.unattributed.differences.join(', ')}), but a live turn with no release broke there too, so this run cannot tell what the release adds.`);
      const lapsedAt = s.lapsed.differences.join(', ');
      if (s.live === null) {
        said.push(`no marker of the earlier request outlives ${idle} (it names ${s.lifetimes.map(ttlWords).join(', ') || 'none'}): the cache has lapsed before a release, which adds no cache write${s.lapsed.runs.length > 0 ? ` (${s.lapsed.runs.length} ${of} resumes differed, at ${lapsedAt})` : ''}.`);
      } else {
        if (s.release.runs.length === 0 && s.unattributed.runs.length === 0) said.push(`every resume repeated what the cache still held at ${idle} (the prefix through ${s.live.through}, kept ${ttlWords(s.live.ttl)}): a release costs nothing in tokens.`);
        if (s.lapsed.runs.length > 0) said.push(`${s.lapsed.runs.length} ${of} differed only behind markers that lapse before ${idle} (at ${lapsedAt}).`);
      }
    }
    said.push(s.control === null ? 'No live control was compared.' : s.control.identical ? 'The live control repeated its prefix whole.' : `The live control differed at ${s.control.differences.join(', ')}, re-writing ${count(s.control.rewriteBytes)} bytes.`);
    const [head, ...rest] = said;
    out.push([`At ${s.label}, ${head}`, ...rest.map((line) => line[0]!.toUpperCase() + line.slice(1))].join(' '));
  }
  return out;
}

// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16; read by e2e/release-cost.spec.ts).
// Readings of the requests the loopback Messages stand-in keeps:
//   - the prefix: the last request before the engine was released against the first after it resumed, compared byte
//     for byte in the order the cache reads a prompt (tools, then system, then messages), with the cache markers set
//     aside since moving a breakpoint changes no cached content. A segment is one tool, one system block or one content
//     block of a message (with its role), serialized as the engine sent it (JSON.parse keeps its key order), so each
//     marker sits at its own block boundary. The reading keeps each segment's size, its own marker and whether it
//     repeated at its place, and no content, so any verdict can be computed again from a run's artifact.
//   - the still-live prefix (`prefixAt`): each marker of the EARLIER request caches the prefix through its block for its
//     own lifetime (its `ttl`, or the API's five minutes). After the idle time only the markers that outlive it still
//     hold anything; the prefix through the last of them is the still-live prefix, and what of it the resumed request
//     no longer shares from the start is the figure read. The stand-in observes no cache write, so it is bytes of
//     still-live prefix no longer shared, not bytes written again. A marker only the resumed request carries claims
//     nothing.
//   - the control: the same comparison across a live turn with no release, beside each size's runs. A run is said to
//     stop sharing earlier than the live turn only when its first difference comes before the control's.
//   - the follow-up's markers: where the resumed request places its own cache markers against where the live control's
//     follow-up placed them, each at its place relative to the request (a message block by its distance from the newest
//     message, so a transcript one turn longer compares at the same places) with its lifetime. Equal content does not
//     show an equal cache read: a request that drops a boundary the live one keeps reads less of a longer-lived cache.
//     A run is said to have lost nothing of the still-live prefix, or to add no cache write once its cache lapsed, only
//     when its markers are also the live follow-up's.
// The verdict says plainly when the largest transcript's median passes 5 s, then what each size's runs showed, counted
// run by run.

export type Body = Record<string, unknown>;

export interface CacheMarker {
  where: string; // tools[i], system[i], messages[i].content[j]
  ttl: string;
  ms: number | null;
}

export interface SegmentRecord {
  where: string; // tools[i], system[i] (or `system`, a string prompt), messages[i].content[j] (or messages[i], string content)
  role?: string; // a message block's role
  bytes: number; // its serialization, markers set aside
  ttl: string | null; // its own marker's lifetime, null with none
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
  const of = (where: string, value: unknown, role?: string): Segment => {
    const marker = markerOf(value);
    const ttl = marker === null ? null : ttlOf(marker);
    const text = JSON.stringify(unmarked(value));
    return { where, ...(role !== undefined && { role }), text, bytes: Buffer.byteLength(text), ttl, ms: ttl === null ? null : lifetimeMs(ttl) };
  };
  const system = body.system;
  return [
    ...(asArray(body.tools) ?? []).map((tool, i) => of(`tools[${i}]`, tool)),
    ...(typeof system === 'string' ? [of('system', system)] : (asArray(system) ?? []).map((block, i) => of(`system[${i}]`, block))),
    ...(asArray(body.messages) ?? []).flatMap((message, i) => {
      const { role, content } = (message ?? {}) as { role?: unknown; content?: unknown };
      const r = typeof role === 'string' ? role : '?';
      const blocks = asArray(content);
      return blocks === null ? [of(`messages[${i}]`, content, r)] : blocks.map((block, j) => of(`messages[${i}].content[${j}]`, block, r));
    }),
  ];
}
const record = ({ where, role, bytes, ttl, ms }: Segment): SegmentRecord => ({ where, ...(role !== undefined && { role }), bytes, ttl, ms });
const toolNames = (body: Body) => (asArray(body.tools) ?? []).map((tool) => String((tool as { name?: unknown })?.name ?? '?'));

/** The earlier request's whole prompt against the later one's, segment by segment at the same places. */
export function comparePrefix(before: Body, after: Body): PrefixReading {
  const earlier = segments(before);
  const later = segments(after);
  const same = earlier.map((segment, i) => later[i]?.where === segment.where && later[i]!.role === segment.role && later[i]!.text === segment.text);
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
 * A request's cache markers, each as `<place> <ttl>` at its place relative to the request: a message block by its
 * distance from the newest message (`messages[-1]`), tools and system as they are.
 */
export function followUpMarkers(segments: readonly SegmentRecord[]): string[] {
  const messages = 1 + Math.max(-1, ...segments.map((segment) => Number(/^messages\[(\d+)\]/.exec(segment.where)?.[1] ?? -1)));
  return segments.filter((segment) => segment.ttl !== null).map((segment) => `${segment.where.replace(/^messages\[(\d+)\]/, (_, i: string) => `messages[-${messages - Number(i)}]`)} ${segment.ttl}`);
}
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

export interface LivePrefix {
  liveMarkers: number; // the earlier request's markers that outlive the idle time
  lapsedMarkers: number; // its markers that do not
  through: string | null; // the last live marker's block
  ttl: string | null; // that marker's lifetime
  liveBytes: number; // the prefix through that block
  notSharedBytes: number; // of it, what the later request no longer shares from the start
}
/**
 * The earlier request's prefix still cached `idleMs` after it, each marker at its own block for its own lifetime, and
 * what of it the later request no longer shares from the start.
 */
export function prefixAt(reading: Pick<PrefixReading, 'before' | 'sharedBytes'>, idleMs: number): LivePrefix {
  const marked = reading.before.filter((segment) => segment.ttl !== null);
  const live = reading.before.map((segment) => segment.ms !== null && segment.ms > idleMs);
  const last = live.lastIndexOf(true);
  const liveBytes = reading.before.slice(0, last + 1).reduce((n, segment) => n + segment.bytes, 0);
  const liveMarkers = live.filter(Boolean).length;
  return {
    liveMarkers,
    lapsedMarkers: marked.length - liveMarkers,
    through: last === -1 ? null : reading.before[last]!.where,
    ttl: last === -1 ? null : reading.before[last]!.ttl,
    liveBytes,
    notSharedBytes: liveBytes - Math.min(reading.sharedBytes, liveBytes),
  };
}

export type Visibility = 'listed' | 'deferred' | 'named' | 'absent';
// Every string of a value, its own text blocks' included
const stringsOf = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(stringsOf) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(stringsOf) : []);
const DEFERRED_LISTING = /deferred tools/i; // the engine's reminder that lists the tools tool search can load
/**
 * How each named tool reaches the model in a request: in the tool list (`listed`, or `deferred` when marked
 * `defer_loading`), named in a text that lists deferred tools (`deferred`: the engine's reminder of the tools its tool
 * search can load), named elsewhere in the request's text (`named`), or `absent`.
 */
export function toolVisibility(body: Body, names: readonly string[]): Record<string, Visibility> {
  const tools = (asArray(body.tools) ?? []) as { name?: unknown; defer_loading?: unknown }[];
  const texts = stringsOf({ ...body, tools: undefined });
  return Object.fromEntries(names.map((name): [string, Visibility] => {
    const listed = tools.find((t) => t?.name === name);
    if (listed !== undefined) return [name, listed.defer_loading === true ? 'deferred' : 'listed'];
    const naming = texts.filter((text) => text.includes(name));
    return [name, naming.some((text) => DEFERRED_LISTING.test(text)) ? 'deferred' : naming.length > 0 ? 'named' : 'absent'];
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
  launchToInitializeMs: number | null; // the engine host's journal: the resumed launch's spawn row to its initialize row, a lower bound on launch to ready (no row marks ready)
  prefix: PrefixReading | null; // null when not compared
  error: string | null;
}

export interface RunReading extends LivePrefix {
  k: number;
  identical: boolean;
  firstDifference: string | null;
  earlierThanControl: boolean | null; // its first difference comes before the control's; null with no control or no difference
  lifetimes: string[]; // what the earlier request's markers name
  markers: string[]; // the resumed request's own markers (`followUpMarkers`)
  markersAsLive: boolean | null; // they are the live control's follow-up's; null with no control
}
export interface ControlReading extends LivePrefix {
  identical: boolean;
  firstDifference: string | null;
  differences: string[];
  markers: string[]; // the live follow-up's own markers (`followUpMarkers`)
}

export interface SizeSummary {
  label: string;
  bytes: number;
  runs: number;
  counted: number; // runs that painted their first row
  medianSendToPaintMs: number | null;
  medianFirstKeyToPaintMs: number | null;
  medianLaunchToInitializeMs: number | null; // a lower bound on launch to ready
  compared: number;
  identical: number;
  readings: RunReading[]; // each compared run, at the idle time
  lifetimes: string[]; // what the earlier requests' markers name
  control: ControlReading | null; // the live turn, every marker live (no idle time)
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// A segment's place in the cache's order: tools, then system, then messages, each by index and block
function placeOf(where: string): number {
  const match = /^(tools|system|messages)(?:\[(\d+)\])?(?:\.content\[(\d+)\])?$/.exec(where);
  if (match === null) return Number.POSITIVE_INFINITY;
  return { tools: 0, system: 1, messages: 2 }[match[1] as 'tools' | 'system' | 'messages'] * 1e12 + Number(match[2] ?? 0) * 1e5 + Number(match[3] ?? 0);
}
const union = (lists: readonly string[][]) => [...new Set(lists.flat())];
const medianOf = (runs: readonly ReleaseRun[], pick: (r: ReleaseRun) => number | null) => median(runs.flatMap((r) => { const v = pick(r); return v === null ? [] : [v]; }));

export function summarizeSize(label: string, bytes: number, runs: readonly ReleaseRun[], opts: { control: PrefixReading | null; idleMs: number }): SizeSummary {
  const compared = runs.filter((r): r is ReleaseRun & { prefix: PrefixReading } => r.error === null && r.prefix !== null);
  const control = opts.control;
  return {
    label, bytes, runs: runs.length,
    counted: runs.filter((r) => r.sendToPaintMs !== null).length,
    medianSendToPaintMs: medianOf(runs, (r) => r.sendToPaintMs),
    medianFirstKeyToPaintMs: medianOf(runs, (r) => r.firstKeyToPaintMs),
    medianLaunchToInitializeMs: medianOf(runs, (r) => r.launchToInitializeMs),
    compared: compared.length,
    identical: compared.filter((r) => r.prefix.identical).length,
    readings: compared.map((r) => ({
      k: r.k, identical: r.prefix.identical, firstDifference: r.prefix.firstDifference,
      earlierThanControl: control === null || r.prefix.firstDifference === null ? null : control.firstDifference === null || placeOf(r.prefix.firstDifference) < placeOf(control.firstDifference),
      lifetimes: union([r.prefix.before.flatMap((seg) => (seg.ttl === null ? [] : [seg.ttl]))]),
      markers: followUpMarkers(r.prefix.after),
      markersAsLive: control === null ? null : sameList(followUpMarkers(r.prefix.after), followUpMarkers(control.after)),
      ...prefixAt(r.prefix, opts.idleMs),
    })),
    lifetimes: union(compared.map((r) => r.prefix.before.flatMap((s) => (s.ttl === null ? [] : [s.ttl])))),
    control: control === null ? null : { identical: control.identical, firstDifference: control.firstDifference, differences: control.differences, markers: followUpMarkers(control.after), ...prefixAt(control, 0) },
  };
}

const seconds = (ms: number) => `${(ms / 1_000).toFixed(1)} s`;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;
const ttlWords = (ttl: string) => {
  const ms = lifetimeMs(ttl);
  return ms === null ? ttl : ms >= 3_600_000 && ms % 3_600_000 === 0 ? `${ms / 3_600_000} h` : minutes(ms);
};
const count = (n: number) => n.toLocaleString('en-US');
const runs = (ks: readonly number[]) => (ks.length === 1 ? `run ${ks[0]}` : `runs ${ks.join(', ')}`);
export const SLOW_RESUME_MS = 5_000; // Design §3, M16's verdict: said plainly at the top when the largest median passes it

/**
 * The statements the owner is shown first, one per size after the 5 s one: what the compared runs showed, counted run
 * by run, with the size's live control beside them. `idleMs` is the release's idle time.
 */
export function releaseCostVerdict(sizes: readonly SizeSummary[], opts: { idleMs: number }): string[] {
  const out: string[] = [];
  const largest = [...sizes].sort((a, b) => b.bytes - a.bytes)[0];
  if (largest?.medianSendToPaintMs != null && largest.medianSendToPaintMs > SLOW_RESUME_MS) out.push(`The first reply on a released ${largest.label} session waits ${seconds(largest.medianSendToPaintMs)} (median), over ${seconds(SLOW_RESUME_MS).replace('.0', '')}.`);
  const idle = minutes(opts.idleMs);
  for (const s of sizes) {
    const said: string[] = [];
    const of = (n: number) => `in ${n} of ${s.compared} runs`;
    if (s.compared === 0) said.push('no resume reached a comparison of its requests, so what a release re-sends is not known from this run.');
    else {
      // a run whose own markers are not the live follow-up's is claimed nothing of its cache: the marker sentence names it
      const lapsed = s.readings.filter((r) => r.liveMarkers === 0 && r.markersAsLive !== false);
      const kept = s.readings.filter((r) => r.liveMarkers > 0 && r.notSharedBytes === 0 && r.markersAsLive !== false);
      const lost = s.readings.filter((r) => r.notSharedBytes > 0);
      if (lapsed.length > 0) {
        const named = union(lapsed.map((r) => r.lifetimes)).map(ttlWords).join(', ');
        const differed = lapsed.filter((r) => !r.identical).map((r) => r.k);
        said.push(`${of(lapsed.length)} no marker of the request before the release outlives ${idle} (${named === '' ? 'it carries none' : `the markers name ${named}`}): its cache would have lapsed before the release, which adds no cache write${differed.length > 0 ? ` (${runs(differed)} did not share the whole prefix)` : ''}.`);
      }
      if (kept.length > 0) said.push(`${of(kept.length)} the resume shared the whole still-live prefix (${kept.map((r) => `run ${r.k} through ${r.through}, kept ${ttlWords(r.ttl!)}`).join('; ')}): no prefix the release lost was observed.`);
      if (lost.length > 0) {
        said.push(`${of(lost.length)} the resume no longer shared part of the still-live prefix (${lost.map((r) => `run ${r.k}: ${count(r.notSharedBytes)} bytes of still-live prefix no longer shared from ${r.firstDifference}, ${r.liveMarkers} live and ${r.lapsedMarkers} lapsed markers`).join('; ')}).`);
        const earlier = lost.filter((r) => r.earlierThanControl === true).map((r) => r.k);
        const notEarlier = lost.filter((r) => r.earlierThanControl !== true).map((r) => r.k);
        if (earlier.length > 0) said.push(`${runs(earlier)} stopped sharing earlier in the prefix than the live control did.`);
        if (notEarlier.length > 0) said.push(s.control === null ? `With no live control, ${runs(notEarlier)} cannot be told from a live turn.` : `The live control stopped sharing at the same place or earlier than ${runs(notEarlier)}, so these do not separate the release from a live turn.`);
      }
      const moved = s.readings.filter((r) => r.markersAsLive === false);
      const list = (markers: readonly string[]) => (markers.length === 0 ? 'none' : markers.join(', '));
      if (s.control !== null && moved.length === 0) said.push(`Every resumed request placed its cache markers as the live follow-up did (${list(s.control.markers)}).`);
      if (s.control !== null && moved.length > 0) {
        const one = moved.length === 1;
        said.push(`${runs(moved.map((r) => r.k)).replace(/^r/, 'R')} placed ${one ? 'its' : 'their'} cache markers otherwise than the live follow-up (${moved.map((r) => `${one ? '' : `run ${r.k} `}resumed ${list(r.markers)}`).join('; ')}; live ${list(s.control.markers)}), so ${one ? 'its' : 'their'} cache reads are not shown equal to a live turn's and nothing is claimed of ${one ? 'its' : 'their'} cache.`);
      }
    }
    const c = s.control;
    said.push(c === null ? 'No live control was compared.' : c.identical ? 'Its live control shared the whole prefix.' : `Its live control stopped sharing at ${c.firstDifference} (differences at ${c.differences.join(', ')}; ${count(c.notSharedBytes)} bytes of marked prefix no longer shared, ${c.liveMarkers} markers).`);
    const [head, ...rest] = said;
    out.push([`At ${s.label}, ${head}`, ...rest.map((line) => line[0]!.toUpperCase() + line.slice(1))].join(' '));
  }
  return out;
}

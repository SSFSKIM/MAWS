// The *switch* diagnostic's reduction (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, DL-27):
// a tab switch's parts, from a Chrome trace of the app window's renderer taken over the switches, for M18's entry reading
// (the largest part).
//
// The main thread's busy time inside a switch is each trace event's own time (its span less its children's spans, each
// clipped to the switch), counted once, by the part its name belongs to: script, style and layout, paint; an event of no
// part takes its nearest ancestor's, and one with none is other (a task wrapper's own time). The main thread idle inside
// the switch is the wait. Script is split into Design §1's named phases by the V8 sampler's stacks in the same trace
// (the `disabled-by-default-v8.cpu_profiler` category's Profile event on the main thread and its ProfileChunks; the renderer
// is built unminified, so its functions keep their names): each sample's time goes to the innermost frame that names a
// phase in PHASES (validation and copy, reduce and derive, the composer's remount, query refetches, measurement), and
// measurement in script is counted with style and layout. A sample counts only for the script time it overlaps (a
// sample's stack can stand over an idle stretch), and runs to the next sample, the last for one sampling interval.
// Where the samples cover less than PHASE_COVERAGE of the switch's script time, the phases are withheld (null) rather
// than guessed. Markdown parse is the page probe's own timers, which the diagnostic reads around each switch. What no
// phase names stays `scriptRestMs`, so a reader sees how much of script the names cover. Only part names and times leave.
//
// Trace events are the protocol's: complete events (`ph: 'X'`) with `ts` and `dur` in microseconds, the main thread
// (`CrRendererMain`) named by its `thread_name` metadata event.
export interface TraceEvent {
  name: string;
  ph: string;
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  id?: string;
  args?: { name?: string; data?: ProfileData };
}

interface ProfileNode {
  id: number;
  parent?: number;
  callFrame: { functionName: string; url?: string };
}
interface ProfileData {
  startTime?: number;
  cpuProfile?: { nodes?: ProfileNode[]; samples?: number[] };
  timeDeltas?: number[];
}

const SCRIPT = new Set(['FunctionCall', 'EvaluateScript', 'RunMicrotasks', 'TimerFire', 'EventDispatch', 'FireAnimationFrame', 'v8.callFunction', 'V8.Execute', 'v8.run', 'ParseHTML', 'XHRReadyStateChange', 'FireIdleCallback', 'v8.compile', 'v8.produceCache', 'MajorGC', 'MinorGC', 'V8.GCScavenger', 'V8.GCCompactor']);
const LAYOUT = new Set(['Layout', 'UpdateLayoutTree', 'RecalculateStyles', 'UpdateLayerTree', 'HitTest', 'IntersectionObserverController::computeIntersections', 'ScheduleStyleRecalculation', 'ResizeObserverController::DeliverObservations']);
const PAINT = new Set(['Paint', 'PrePaint', 'Layerize', 'CompositeLayers', 'Commit', 'RasterTask', 'PaintImage']);
type Part = 'script' | 'layout' | 'paint' | 'other';
const partOf = (name: string): Part | null => (SCRIPT.has(name) ? 'script' : LAYOUT.has(name) ? 'layout' : PAINT.has(name) ? 'paint' : null);

// Design §1's phases of a switch, by the renderer's own function names at this head (src/renderer/src/ipc/client.ts's
// validation and addressing lift, the transcript model's and stores' apply/fold/reduce/derive functions, the composer's
// components, TanStack Query's fetch path and the app's query hooks, any measuring function). The innermost match wins.
export const PHASES: { phase: 'validation' | 'reduce' | 'composer' | 'query' | 'measure'; name: RegExp }[] = [
  { phase: 'validation', name: /^(validateCommandOutput|validateEventPayload|validateCommandInput|lift)$/ },
  { phase: 'measure', name: /measure|^getBoundingClientRect$/i },
  { phase: 'reduce', name: /^(apply|fold|reduce|derive)[A-Z]\w*$/ },
  { phase: 'composer', name: /^Composer\w*$/ },
  { phase: 'query', name: /^#?(executeFetch|fetchOptimistic|fetchQuery|refetch|onQueryUpdate|useCommand|useQuery|useBaseQuery|useQueries)$/ },
];

export const PHASE_COVERAGE = 0.9;

export interface SwitchParts {
  totalMs: number; // click to paint
  scriptMs: number; // script, less measurement
  validationMs: number | null; // null: withheld, the samples covering too little of script
  reduceMs: number | null;
  composerMs: number | null;
  queryMs: number | null;
  scriptRestMs: number | null; // script no phase names
  phaseCoverage: number; // the share of the switch's script time the samples cover
  layoutMs: number; // style, layout and measurement
  paintMs: number;
  otherMs: number; // the main thread busy in events of no part
  waitMs: number; // the main thread idle inside the switch
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * The main thread's sampled stacks: each sample's time and the innermost phase its stack names (null: none). Chrome writes
 * the profile's `Profile` event on the profiled thread and its `ProfileChunk`s from the sampler's own thread
 * (`v8:ProfEvntProc`), so a chunk belongs to the profile its process and id name, whatever thread wrote it.
 */
function samplesOf(events: readonly TraceEvent[], pid: number, tid: number): { at: number; end: number; phase: string | null }[] {
  const out: { at: number; end: number; phase: string | null }[] = [];
  const profiles = new Map<string, { at: number; nodes: Map<number, ProfileNode>; samples: { at: number; end: number; phase: string | null }[] }>();
  for (const e of events) {
    if (e.ph !== 'P' || e.pid !== pid || e.id === undefined) continue;
    if (e.name === 'Profile' && e.tid === tid) profiles.set(e.id, { at: e.args?.data?.startTime ?? e.ts, nodes: new Map(), samples: [] });
    if (e.name !== 'ProfileChunk') continue;
    const profile = profiles.get(e.id);
    if (!profile) continue;
    for (const n of e.args?.data?.cpuProfile?.nodes ?? []) profile.nodes.set(n.id, n);
    const deltas = e.args?.data?.timeDeltas ?? [];
    (e.args?.data?.cpuProfile?.samples ?? []).forEach((id, i) => {
      profile.at += deltas[i] ?? 0;
      let phase: string | null = null;
      for (let n = profile.nodes.get(id); n !== undefined && phase === null; n = n.parent === undefined ? undefined : profile.nodes.get(n.parent)) {
        const name = n.callFrame.functionName;
        phase = PHASES.find((p) => p.name.test(name))?.phase ?? null;
      }
      profile.samples.push({ at: profile.at, end: profile.at, phase });
    });
  }
  // each sample runs to its profile's next; the last for the interval before it
  for (const { samples } of profiles.values()) {
    samples.forEach((s, i) => (s.end = i + 1 < samples.length ? samples[i + 1]!.at : s.at + (i > 0 ? s.at - samples[i - 1]!.at : 0)));
    for (const s of samples) out.push(s); // not a spread: a whole replay's samples overflow a call's arguments
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The time `[a0, a1)` shares with sorted disjoint `intervals`. */
function within(a0: number, a1: number, intervals: readonly [number, number][]): number {
  let lo = 0;
  let hi = intervals.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (intervals[mid]![1] <= a0) lo = mid + 1;
    else hi = mid;
  }
  let total = 0;
  for (let i = lo; i < intervals.length && intervals[i]![0] < a1; i += 1) total += overlap(a0, a1, intervals[i]![0], intervals[i]![1]);
  return total;
}

/** Each switch's parts, `switches` the click and paint times in the trace's own clock (µs). */
export function switchParts(events: readonly TraceEvent[], switches: readonly { from: number; to: number }[], rendererPid: number): SwitchParts[] {
  const main = events.find((e) => e.ph === 'M' && e.name === 'thread_name' && e.pid === rendererPid && e.args?.name === 'CrRendererMain');
  if (!main) throw new Error(`the trace has no main thread for renderer ${rendererPid}`);
  // the main thread's complete events as a tree: an event's parent is the innermost earlier one whose span holds it
  const own = events.filter((e) => e.ph === 'X' && e.pid === rendererPid && e.tid === main.tid && typeof e.dur === 'number').sort((a, b) => a.ts - b.ts || b.dur! - a.dur!);
  const nodes = own.map((e) => ({ e, part: partOf(e.name), children: [] as TraceEvent[] }));
  const stack: typeof nodes = [];
  for (const node of nodes) {
    while (stack.length > 0 && stack.at(-1)!.e.ts + stack.at(-1)!.e.dur! <= node.e.ts) stack.pop();
    const parent = stack.at(-1);
    if (parent) {
      parent.children.push(node.e);
      node.part ??= parent.part; // a name of no part takes its nearest ancestor's
    }
    stack.push(node);
  }
  // the script events' own time as disjoint intervals: each script event's span less its children's
  const script: [number, number][] = [];
  for (const { e, part, children } of nodes) {
    if (part !== 'script') continue;
    let at = e.ts;
    for (const c of [...children].sort((x, y) => x.ts - y.ts)) {
      if (c.ts > at) script.push([at, c.ts]);
      at = Math.max(at, c.ts + c.dur!);
    }
    if (e.ts + e.dur! > at) script.push([at, e.ts + e.dur!]);
  }
  script.sort((a, b) => a[0] - b[0]);
  const samples = samplesOf(events, rendererPid, main.tid);
  const ms = (us: number) => Math.round(us / 10) / 100;

  return switches.map(({ from, to }) => {
    const parts: Record<Part, number> = { script: 0, layout: 0, paint: 0, other: 0 };
    for (const { e, part, children } of nodes) {
      const inside = overlap(e.ts, e.ts + e.dur!, from, to);
      if (inside === 0) continue;
      const self = inside - children.reduce((sum, c) => sum + overlap(c.ts, c.ts + c.dur!, from, to), 0);
      parts[part ?? 'other'] += Math.max(0, self);
    }
    // each sample's time inside the switch and inside script, by its phase; what the samples cover of script
    const phases: Record<string, number> = { validation: 0, reduce: 0, composer: 0, query: 0, measure: 0 };
    let covered = 0;
    for (const s of samples) {
      if (s.end <= from || s.at >= to) continue;
      const t = within(Math.max(s.at, from), Math.min(s.end, to), script);
      covered += t;
      if (s.phase !== null) phases[s.phase]! += t;
    }
    const coverage = parts.script === 0 ? 1 : covered / parts.script;
    const known = coverage >= PHASE_COVERAGE;
    const measure = known ? Math.min(phases.measure!, parts.script) : 0;
    const scriptOwn = parts.script - measure;
    const named = phases.validation! + phases.reduce! + phases.composer! + phases.query!;
    const busy = parts.script + parts.layout + parts.paint + parts.other;
    const phase = (us: number) => (known ? ms(us) : null);
    return {
      totalMs: ms(to - from),
      scriptMs: ms(scriptOwn),
      validationMs: phase(phases.validation!),
      reduceMs: phase(phases.reduce!),
      composerMs: phase(phases.composer!),
      queryMs: phase(phases.query!),
      scriptRestMs: phase(Math.max(0, scriptOwn - named)),
      phaseCoverage: Math.round(coverage * 100) / 100,
      layoutMs: ms(parts.layout + measure),
      paintMs: ms(parts.paint),
      otherMs: ms(parts.other),
      waitMs: ms(Math.max(0, to - from - busy)),
    };
  });
}

/**
 * The switches the page marked in the renderer (`load-switch-from` at the click, `load-switch-to` at the paint): each from
 * mark with the to mark right after it. Anything but exactly `expected` complete switches is refused: an incomplete set
 * would give M18 a median of other switches than the ones asked for.
 */
export function switchSpans(events: readonly TraceEvent[], rendererPid: number, expected: number): { from: number; to: number }[] {
  const marks = events.filter((e) => e.pid === rendererPid && (e.name === 'load-switch-from' || e.name === 'load-switch-to')).sort((a, b) => a.ts - b.ts);
  const spans: { from: number; to: number }[] = [];
  for (let i = 0; i + 1 < marks.length; i += 1) if (marks[i]!.name === 'load-switch-from' && marks[i + 1]!.name === 'load-switch-to') spans.push({ from: marks[i]!.ts, to: marks[i + 1]!.ts });
  if (spans.length !== expected) throw new Error(`the trace holds ${spans.length} complete switches of ${expected}`);
  return spans;
}

// The parts a switch spends, of which M18's entry reading is the largest: the wait (the main thread idle, which the
// round trip and any other awaited answer fill) and the total are read beside them, not among them.
export const SPENT_PARTS = ['validationMs', 'reduceMs', 'markdownMs', 'layoutMs', 'composerMs', 'queryMs', 'paintMs', 'scriptRestMs', 'otherMs'] as const;

/** The median of each part over the switches that have it (null where none has), and the largest spent part, if known. */
export function switchSummary(parts: readonly Record<string, number | null>[]): { medians: Record<string, number | null>; largest: string | null } {
  const keys = [...new Set(parts.flatMap((p) => Object.keys(p)))];
  const medians: Record<string, number | null> = {};
  for (const k of keys) {
    const values = parts.map((p) => p[k]).filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    medians[k] = values.length === 0 ? null : values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  }
  const spent = SPENT_PARTS.filter((k) => k in medians);
  const largest = spent.some((k) => medians[k] === null) ? null : ([...spent].sort((a, b) => medians[b]! - medians[a]!)[0] ?? null);
  return { medians, largest };
}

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
// phase in PHASES (validation and copy, reduce and derive, the composer's remount, query refetches, measurement, and
// React's own render pass and commit with its effects), and measurement in script is counted with style and layout. A sample counts only for the script time it overlaps (a
// sample's stack can stand over an idle stretch), and runs to the next sample, the last for one sampling interval.
// Where the samples cover less than PHASE_COVERAGE of the switch's script time, the phases are withheld (null) rather
// than guessed. Markdown parse is the page probe's own timers, which the diagnostic reads around each switch. What no
// phase names stays `scriptRestMs`, so a reader sees how much of script the names cover. Each switch also names its top
// functions by self time inside script (the sampled leaf frame), each with how much of `scriptRestMs` it is, so the unnamed
// rest has names. Only part names, function names, a file's basename and times leave (DL-12: no path).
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
  id2?: { local?: string; global?: string }; // an async span's id (a `performance.measure`'s `b` and `e`)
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
// React's own work (react-dom 19's client, whose function names the unminified harness build keeps): its render pass,
// under the root's render loop, and its commit with the layout and passive effects. A frame of the app's own inside them
// (a component, an effect) is theirs unless an inner phase names it. The root's `performWorkOnRoot` holds both, so it is
// neither.
export const PHASES: { phase: 'validation' | 'reduce' | 'composer' | 'query' | 'measure' | 'reactRender' | 'reactCommit'; name: RegExp }[] = [
  { phase: 'validation', name: /^(validateCommandOutput|validateEventPayload|validateCommandInput|lift)$/ },
  { phase: 'measure', name: /measure|^getBoundingClientRect$/i },
  { phase: 'reduce', name: /^(apply|fold|reduce|derive)[A-Z]\w*$/ },
  { phase: 'composer', name: /^Composer\w*$/ },
  { phase: 'query', name: /^#?(executeFetch|fetchOptimistic|fetchQuery|refetch|onQueryUpdate|useCommand|useQuery|useBaseQuery|useQueries)$/ },
  { phase: 'reactRender', name: /^(renderRootSync|renderRootConcurrent|workLoopSync|workLoopConcurrentByScheduler|performUnitOfWork|beginWork|completeWork|completeUnitOfWork|renderWithHooks)$/ },
  { phase: 'reactCommit', name: /^(commitRoot|flushPendingEffects|flushPassiveEffects|flushMutationEffects|flushLayoutEffects|flushSpawnedWork|commit[A-Za-z]*OnFiber|recursivelyTraverse[A-Za-z]*Effects)$/ },
];

// The top functions a switch names, by self time inside its script
export const TOP_FUNCTIONS = 8;
export interface TopFunction {
  name: string; // the frame's function name, `(anonymous)` for none
  file: string; // its script's basename, never a path ('' for V8's own frames)
  selfMs: number; // its sampled self time inside the switch's script
  restMs: number; // of which in no named phase
  restShare: number; // restMs as a share of the switch's scriptRestMs
}

export const PHASE_COVERAGE = 0.9;

export interface SwitchParts {
  totalMs: number; // click to paint
  scriptMs: number; // script, less measurement
  validationMs: number | null; // null: withheld, the samples covering too little of script
  reduceMs: number | null;
  composerMs: number | null;
  queryMs: number | null;
  reactRenderMs: number | null; // React's render pass (components' own render included)
  reactCommitMs: number | null; // React's commit and its layout and passive effects
  scriptRestMs: number | null; // script no phase names
  topFunctions: TopFunction[] | null; // null where the phases are withheld
  phaseCoverage: number; // the share of the switch's script time the samples cover
  layoutMs: number; // style, layout and measurement
  paintMs: number;
  otherMs: number; // the main thread busy in events of no part
  waitMs: number; // the main thread idle inside the switch
  // perf-under-load M18: the main thread's scheduler tasks (TASKS) over 50 ms that overlap the switch, and the longest one
  // that does, each counted whole; null when the trace holds no scheduler task to read
  longTasks: number | null;
  longestTaskMs: number | null;
  markdownParseMs: number; // the page's parse spans (PARSE_SPAN) in the switch's script time; taken out of the phases and the rest
}

export const LONG_TASK_MS = 50;
// The scheduler's task events, the first a trace holds (as e2e/support/design-frames.ts reads them); a long-task
// observer's tasks are these
export const TASKS = ['RunTask', 'ThreadControllerImpl::RunTask'];
// The span the page's parse cache marks around each parse with `performance.measure` while its probe is on
// (src/renderer/src/transcript/view/markdown/parse-cache.ts `PARSE_MEASURE`); Chrome writes it as a `b` and an `e` paired by id
export const PARSE_SPAN = 'maws.markdown.parse';

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * The main thread's sampled stacks: each sample's time and the innermost phase its stack names (null: none). Chrome writes
 * the profile's `Profile` event on the profiled thread and its `ProfileChunk`s from the sampler's own thread
 * (`v8:ProfEvntProc`), so a chunk belongs to the profile its process and id name, whatever thread wrote it.
 */
type Sampled = { at: number; end: number; phase: string | null; leaf: string };
const basename = (url: string | undefined) => (url ? (url.split(/[?#]/)[0]!.split('/').pop() ?? '') : '');
function samplesOf(events: readonly TraceEvent[], pid: number, tid: number): Sampled[] {
  const out: Sampled[] = [];
  const profiles = new Map<string, { at: number; nodes: Map<number, ProfileNode>; samples: Sampled[] }>();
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
      const top = profile.nodes.get(id)?.callFrame;
      const leaf = `${top?.functionName || '(anonymous)'}\u0000${basename(top?.url)}`;
      profile.samples.push({ at: profile.at, end: profile.at, phase, leaf });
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
  // the scheduler's tasks: the first task name the main thread holds, each outermost event of it
  const taskName = TASKS.find((n) => own.some((e) => e.name === n));
  const tasks: [number, number][] = [];
  for (const e of own) {
    if (e.name !== taskName) continue;
    const last = tasks.at(-1);
    if (last && e.ts < last[1]) continue; // inside a task already counted
    tasks.push([e.ts, e.ts + e.dur!]);
  }
  // the page's parse spans, as disjoint intervals; and those parts of them that are script, which the samples split
  const open = new Map<string, number>();
  const parse: [number, number][] = [];
  for (const e of [...events].filter((x) => x.pid === rendererPid && x.name === PARSE_SPAN && (x.ph === 'b' || x.ph === 'e')).sort((a, b) => a.ts - b.ts)) {
    const id = e.id2?.local ?? e.id2?.global ?? e.id ?? '';
    if (e.ph === 'b') open.set(id, e.ts);
    else if (open.has(id)) {
      parse.push([open.get(id)!, e.ts]);
      open.delete(id);
    }
  }
  parse.sort((a, b) => a[0] - b[0]);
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
  const parseScript: [number, number][] = [];
  for (const [a0, a1] of parse) for (const [b0, b1] of script) if (b0 < a1 && b1 > a0) parseScript.push([Math.max(a0, b0), Math.min(a1, b1)]);
  parseScript.sort((a, b) => a[0] - b[0]);
  const samples = samplesOf(events, rendererPid, main.tid);
  const ms = (us: number) => Math.round(us / 10) / 100;

  return switches.map(({ from, to }) => {
    const parts: Record<Part, number> = { script: 0, layout: 0, paint: 0, other: 0 };
    const overlapping = tasks.filter(([a, b]) => overlap(a, b, from, to) > 0).map(([a, b]) => b - a);
    const longTasks = taskName === undefined ? null : overlapping.filter((d) => d > LONG_TASK_MS * 1_000).length;
    const longest = taskName === undefined ? null : Math.max(0, ...overlapping);
    for (const { e, part, children } of nodes) {
      const inside = overlap(e.ts, e.ts + e.dur!, from, to);
      if (inside === 0) continue;
      const self = inside - children.reduce((sum, c) => sum + overlap(c.ts, c.ts + c.dur!, from, to), 0);
      parts[part ?? 'other'] += Math.max(0, self);
    }
    // each sample's time inside the switch and inside script, by its phase; what the samples cover of script
    const phases: Record<string, number> = { validation: 0, reduce: 0, composer: 0, query: 0, measure: 0, reactRender: 0, reactCommit: 0 };
    const parsed: Record<string, number> = {}; // the parse inside each phase's samples ('' for none)
    const leaves = new Map<string, { self: number; rest: number }>();
    let covered = 0;
    for (const s of samples) {
      if (s.end <= from || s.at >= to) continue;
      const t = within(Math.max(s.at, from), Math.min(s.end, to), script);
      if (t === 0) continue;
      covered += t;
      if (s.phase !== null) phases[s.phase]! += t;
      const p = within(Math.max(s.at, from), Math.min(s.end, to), parseScript);
      if (p > 0) parsed[s.phase ?? ''] = (parsed[s.phase ?? ''] ?? 0) + p;
      const leaf = leaves.get(s.leaf) ?? { self: 0, rest: 0 };
      leaf.self += t;
      if (s.phase === null) leaf.rest += t;
      leaves.set(s.leaf, leaf);
    }
    const coverage = parts.script === 0 ? 1 : covered / parts.script;
    const known = coverage >= PHASE_COVERAGE;
    // the parse is markdown's, not any phase's. Each sampled part of it leaves the phase it was sampled in (a sampled
    // part under measurement stays in script, as the rest of script's); the part in script the samples missed leaves the
    // rest of script, where unsampled script falls. So the phases, the rest and the parse add up to script.
    const parseInScript = within(from, to, parseScript);
    const sampledParse = Object.values(parsed).reduce((sum, v) => sum + v, 0);
    const measure = known ? Math.min(Math.max(0, phases.measure! - (parsed.measure ?? 0)), parts.script) : 0;
    const scriptOwn = parts.script - measure;
    const named = phases.validation! + phases.reduce! + phases.composer! + phases.query! + phases.reactRender! + phases.reactCommit!;
    const rest = Math.max(0, scriptOwn - named);
    const restParse = (parsed[''] ?? 0) + (parsed.measure ?? 0) + Math.max(0, parseInScript - sampledParse);
    const less = (phase: string, us: number) => Math.max(0, us - (phase === '' ? restParse : (parsed[phase] ?? 0)));
    const topFunctions = [...leaves]
      .sort((a, b) => b[1].self - a[1].self)
      .slice(0, TOP_FUNCTIONS)
      .map(([key, { self, rest: r }]) => {
        const [name, file] = key.split('\u0000') as [string, string];
        return { name, file, selfMs: ms(self), restMs: ms(r), restShare: rest === 0 ? 0 : Math.round((r / rest) * 100) / 100 };
      });
    const busy = parts.script + parts.layout + parts.paint + parts.other;
    const phase = (us: number) => (known ? ms(us) : null);
    return {
      totalMs: ms(to - from),
      scriptMs: ms(scriptOwn),
      validationMs: phase(less('validation', phases.validation!)),
      reduceMs: phase(less('reduce', phases.reduce!)),
      composerMs: phase(less('composer', phases.composer!)),
      queryMs: phase(less('query', phases.query!)),
      reactRenderMs: phase(less('reactRender', phases.reactRender!)),
      reactCommitMs: phase(less('reactCommit', phases.reactCommit!)),
      scriptRestMs: phase(less('', rest)),
      topFunctions: known ? topFunctions : null,
      phaseCoverage: Math.round(coverage * 100) / 100,
      layoutMs: ms(parts.layout + measure),
      paintMs: ms(parts.paint),
      otherMs: ms(parts.other),
      waitMs: ms(Math.max(0, to - from - busy)),
      longTasks,
      longestTaskMs: longest === null ? null : ms(longest),
      markdownParseMs: ms(parseInScript), // a parse is script; a span outside script time is none of it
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

/**
 * perf-under-load M18: a switch's markdown part. The parse is the trace's own (`markdownParseMs`, the page's parse spans
 * inside the switch, already taken out of the phases its samples fell in: mostly React's render pass, where Streamdown
 * parses each block as it renders it). The whole-text passes and the highlighting are the page's counters read around
 * the switch (`time.markdown.pass`, `time.highlight`), and leave the rest of script as before, never below zero; a
 * withheld rest (null) stays withheld.
 */
export function withMarkdown<P extends { scriptRestMs: number | null; markdownParseMs: number }>(parts: P, timers: { passMs: number; highlightMs: number }): P & { markdownMs: number } {
  const round = (v: number) => Math.round(v * 1_000) / 1_000;
  const others = timers.passMs + timers.highlightMs;
  return { ...parts, scriptRestMs: parts.scriptRestMs === null ? null : round(Math.max(0, parts.scriptRestMs - others)), markdownMs: round(others + parts.markdownParseMs) };
}

// The parts a switch spends, of which M18's entry reading is the largest: the wait (the main thread idle, which the
// round trip and any other awaited answer fill) and the total are read beside them, not among them.
export const SPENT_PARTS = ['validationMs', 'reduceMs', 'markdownMs', 'layoutMs', 'composerMs', 'queryMs', 'reactRenderMs', 'reactCommitMs', 'paintMs', 'scriptRestMs', 'otherMs'] as const;

/** The median of each part over the switches that have it (null where none has), and the largest spent part, if known. */
export function switchSummary(parts: readonly Record<string, unknown>[]): { medians: Record<string, number | null>; largest: string | null } {
  const keys = [...new Set(parts.flatMap((p) => Object.keys(p)))].filter((k) => k !== 'topFunctions'); // a list, not a part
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

/**
 * The top functions over several switches (a session's): each function's self and unnamed time per switch, averaged over
 * `parts` (a switch that did not name it counts zero), its share of their unnamed rest, the largest `n` first. Each
 * switch names its own top TOP_FUNCTIONS only, so a function below that in every switch is not among them.
 */
export function topFunctionsOf(parts: readonly Pick<SwitchParts, 'topFunctions' | 'scriptRestMs'>[], n = TOP_FUNCTIONS): TopFunction[] {
  const sums = new Map<string, { name: string; file: string; self: number; rest: number }>();
  let rest = 0;
  for (const p of parts) {
    rest += p.scriptRestMs ?? 0;
    for (const f of p.topFunctions ?? []) {
      const key = `${f.name}\u0000${f.file}`;
      const sum = sums.get(key) ?? { name: f.name, file: f.file, self: 0, rest: 0 };
      sum.self += f.selfMs;
      sum.rest += f.restMs;
      sums.set(key, sum);
    }
  }
  const per = (x: number) => Math.round((x / Math.max(1, parts.length)) * 100) / 100;
  return [...sums.values()]
    .sort((a, b) => b.self - a.self)
    .slice(0, n)
    .map((f) => ({ name: f.name, file: f.file, selfMs: per(f.self), restMs: per(f.rest), restShare: rest === 0 ? 0 : Math.round((f.rest / rest) * 100) / 100 }));
}

/**
 * perf-under-load M18's question of the switches to one session with the parse cache on. A long task remains if any
 * switch holds a scheduler task over 50 ms: `withLongTask` of `switches` say how many (null: the trace had no task to
 * read), with the median of each switch's longest task beside it as context only.
 *
 * The parts are compared over the same switches: those with a reading of every spent part (`compared` of `switches`;
 * `missing` names the parts some switch lacks). `ranked` is each part's median over them, largest first. `largest` and
 * `nextLargest` (the largest past markdown, the part to take next) are named only when at least half the switches are
 * compared; with fewer, the missing readings could change the ranking, so both are withheld (null).
 */
export function cacheReading(parts: readonly Record<string, unknown>[]): { switches: number; withLongTask: number | null; longTask: boolean | null; medianLongestTaskMs: number | null; compared: number; missing: string[]; ranked: [string, number][]; largest: string | null; nextLargest: string | null } {
  const spent = SPENT_PARTS.filter((k) => parts.some((p) => k in p));
  const missing = spent.filter((k) => parts.some((p) => typeof p[k] !== 'number'));
  const complete = parts.filter((p) => spent.every((k) => typeof p[k] === 'number'));
  const { medians } = switchSummary(complete);
  const ranked = spent.flatMap((k) => (typeof medians[k] === 'number' ? [[k, medians[k]] as [string, number]] : [])).sort((a, b) => b[1] - a[1]);
  const read = parts.length > 0 && parts.every((p) => typeof p.longTasks === 'number');
  const withLongTask = read ? parts.filter((p) => (p.longTasks as number) > 0).length : null;
  const enough = complete.length > 0 && complete.length * 2 >= parts.length;
  return {
    switches: parts.length,
    withLongTask,
    longTask: withLongTask === null ? null : withLongTask > 0,
    medianLongestTaskMs: switchSummary(parts).medians.longestTaskMs ?? null,
    compared: complete.length,
    missing,
    ranked,
    largest: enough ? (ranked[0]?.[0] ?? null) : null,
    nextLargest: enough ? (ranked.find(([k]) => k !== 'markdownMs')?.[0] ?? null) : null,
  };
}

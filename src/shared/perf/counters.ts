// The load probe's counting core (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): the
// counters, timers, gauges and histograms every process's call sites feed, and the renderer's page reads in its own
// world. It imports nothing of Node or the DOM, so the page bundles it; the Node side that writes a process's lines,
// `startLoadProbe`, is ./load-probe.ts, which re-exports this.
//
// Off unless something holds it: a started probe (./load-probe.ts), a `collectCounts` (unit tests), or the page's
// switch (src/renderer/src/perf/load-probe.ts). Off, `count`, `timed`, `observe` and `observePerSecond` return at once;
// `gauge`, `lineField` register a reader by name (replacing any earlier one of that name) that nothing calls until a
// probe reads a line. A call site that builds a counter's name from parts asks `probing()` first, so an off probe costs
// it no string.

export type LoadProbeRole = 'main' | 'mawsd' | 'engine-host' | 'pty-host' | 'render-host';
export type Counters = Record<string, { n: number; bytes: number | null }>; // bytes null where only messages are counted

// The histograms' buckets, doubling: 1, 2, 3-4, 5-8, 9-16, 17-32, 33-64, 65-128, 129 and over.
export const HIST_BUCKETS = 9;

export function bucketOf(value: number): number {
  return value <= 1 ? 0 : Math.min(HIST_BUCKETS - 1, Math.ceil(Math.log2(value)));
}

// How a `#<session>` suffix names a session: its app session id in a test launch, its number in order of appearance in
// this process under the switch file, so a real profile's files hold no id.
export type SessionTags = 'id' | 'ordinal';

interface OpenSecond {
  name: string;
  second: number;
  n: number;
}

interface State {
  counters: Map<string, { n: number; bytes: number | null }>;
  hist: Map<string, number[]>;
  seconds: Map<string, OpenSecond>; // by name and key: the second each key last counted in, not yet observed
  entries: Map<string, unknown[]>; // the period's entries by line field, taken by each line
  ordinals: Map<string, number>;
}

let state: State | null = null;
let holders = 0;
let tags: SessionTags = 'id';
const gauges = new Map<string, () => number>();
const fields = new Map<string, () => unknown>();
const running = new Set<string>(); // the timers whose run is on the stack, so a nested one of the same name counts once

const fresh = (): State => ({ counters: new Map(), hist: new Map(), seconds: new Map(), entries: new Map(), ordinals: new Map() });

/** Whether anything counts now. */
export function probing(): boolean {
  return state !== null;
}

/**
 * Starts counting in memory (or joins what already counts) and answers the call that lets go; counting stops, and what
 * was counted is dropped, when the last holder lets go. `ordinal` asks for numbered sessions (the switch file's).
 */
export function holdProbe(sessionTags: SessionTags = 'id'): () => void {
  if (state === null) {
    state = fresh();
    tags = sessionTags;
  } else if (sessionTags === 'ordinal') tags = 'ordinal';
  holders += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
    if (holders === 0) state = null;
  };
}

export function count(name: string, n = 1, bytes?: number): void {
  if (state === null) return;
  const entry = state.counters.get(name);
  if (entry === undefined) state.counters.set(name, { n, bytes: bytes ?? null });
  else {
    entry.n += n;
    if (bytes !== undefined) entry.bytes = (entry.bytes ?? 0) + bytes;
  }
}

/** Adds `run`'s wall milliseconds to `time.<name>`; synchronous work only, since an await would count the wait. */
export function timed<T>(name: string, run: () => T): T {
  if (state === null || running.has(name)) return run();
  running.add(name);
  const start = performance.now();
  try {
    return run();
  } finally {
    running.delete(name);
    count(`time.${name}`, performance.now() - start);
  }
}

/** Read at each line (and each page read); one reader per name. */
export function gauge(name: string, read: () => number): void {
  gauges.set(name, read);
}

/** One subprocess of `binary` that ran `ms` of wall time: `spawn.<binary>`, `spawn.<binary>.ms`, and `spawn.<binary>.<form>` (git's subcommand). */
export function countSpawn(binary: string, ms: number, form?: string): void {
  if (state === null) return;
  count(`spawn.${binary}`);
  count(`spawn.${binary}.ms`, ms);
  if (form !== undefined) count(`spawn.${binary}.${form}`);
}

/** Adds one observation to the histogram `name`, in doubling buckets. */
export function observe(name: string, value: number): void {
  if (state === null) return;
  let buckets = state.hist.get(name);
  if (buckets === undefined) state.hist.set(name, (buckets = new Array<number>(HIST_BUCKETS).fill(0)));
  buckets[bucketOf(value)]! += 1;
}

/**
 * Counts one occurrence for `key` in the current second; each second in which a key counted any is observed into the
 * histogram `name` once it is over (at the key's next count in a later second, or at the next line). The key never
 * reaches the histogram.
 */
export function observePerSecond(name: string, key: string, now = Date.now()): void {
  if (state === null) return;
  const second = Math.floor(now / 1_000);
  const slot = `${name}\u0000${key}`;
  const open = state.seconds.get(slot);
  if (open !== undefined && open.second === second) {
    open.n += 1;
    return;
  }
  if (open !== undefined) observe(name, open.n);
  state.seconds.set(slot, { name, second, n: 1 });
}

/** The `#<session>` suffix's name for a session (see `SessionTags`). */
export function sessionTag(id: string): string {
  if (state === null || tags === 'id') return id;
  let n = state.ordinals.get(id);
  if (n === undefined) state.ordinals.set(id, (n = state.ordinals.size + 1));
  return String(n);
}

/** A field of each line a role adds (main's `app`, the engine host's `engines`); one reader per name; undefined adds none. */
export function lineField(name: string, read: () => unknown): void {
  fields.set(name, read);
}

/** One entry of the period under the line field `name` (the engine host's `resumes`); the next line takes them. */
export function lineEntry(name: string, value: unknown): void {
  if (state === null) return;
  const list = state.entries.get(name);
  if (list === undefined) state.entries.set(name, [value]);
  else list.push(value);
}

export interface ProbeReading {
  counters: Counters;
  gauges: Record<string, number>;
  hist: Record<string, number[]>;
  fields: Record<string, unknown>; // each field's reading and the period's entries, taken
}

/** What is counted now, gauges and fields read; the seconds that are over are observed first. Null when off. */
export function readProbe(now = Date.now()): ProbeReading | null {
  if (state === null) return null;
  const second = Math.floor(now / 1_000);
  for (const [slot, open] of state.seconds) {
    if (open.second >= second) continue;
    observe(open.name, open.n);
    state.seconds.delete(slot);
  }
  const reading: ProbeReading = { counters: countersOf(state), gauges: {}, hist: {}, fields: {} };
  for (const [name, buckets] of state.hist) reading.hist[name] = [...buckets];
  for (const [name, read] of gauges) {
    try {
      const value = read();
      if (Number.isFinite(value)) reading.gauges[name] = value;
    } catch {
      // a gauge whose owner is gone reads nothing
    }
  }
  for (const [name, read] of fields) {
    try {
      const value = read();
      if (value !== undefined) reading.fields[name] = value;
    } catch {
      // as a gauge
    }
  }
  for (const [name, list] of state.entries) reading.fields[name] = list;
  state.entries = new Map();
  return reading;
}

const countersOf = (from: State): Counters => Object.fromEntries([...from.counters].map(([name, { n, bytes }]) => [name, { n, bytes }]));

/** Counts in memory from now; the returned call stops and answers them (unit tests, the renderer). */
export function collectCounts(): () => Counters {
  const before = state === null ? {} : countersOf(state);
  const release = holdProbe();
  let answer: Counters | null = null;
  return () => {
    if (answer !== null) return answer;
    const now = state === null ? {} : countersOf(state);
    answer = {};
    for (const [name, { n, bytes }] of Object.entries(now)) {
      const was = before[name];
      const moved = { n: n - (was?.n ?? 0), bytes: bytes === null ? null : bytes - (was?.bytes ?? 0) };
      if (moved.n !== 0 || (moved.bytes ?? 0) !== 0) answer[name] = moved;
    }
    release();
    return answer;
  };
}

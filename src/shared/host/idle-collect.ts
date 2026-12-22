// The idle collection (P5 Decision Log 124, owed (2): O2's lever on V8's sizing; Decision Log 273's second entry). Each
// of MAWS's long-lived Node processes (`mawsd`, the engine host, the pty host) runs one memory-reducing collection when
// it goes idle by its own facts: once after its start, and again on each later return to idle. V8 sizes its young
// generation and keeps freed pages by the last active phase, and an idle process allocates too little to collect again,
// so without this it holds whatever its last collection happened to leave: in the daemon-idle scene one `mawsd` build
// read anywhere from 28 to 42 MB with its heap's live size the same, and `mawsd` alone sat at 46 MB with its start's
// 16 MB new space never shrunk. An entry that finds the heap, in use and in pages, within GROWTH_BYTES of what the last
// collection left collects nothing, so a client that comes and goes costs nothing after the first. Garbage neither size
// shows (a session released while the process stays idle, whose objects die without the heap growing) is the caller's
// to name: `dropped` collects past the guard.
//
// Two kinds of entry. The idle entry is the process's own idle predicate coming true (`set`). The quiet entry (Decision
// Log 273, for a process that opts in with `activity`) is a quiet period: ACTIVITY_QUIET_MS with no activity told, while
// the idle predicate may stay false, as it does for `mawsd` while any client stays connected. Activity is what starts or
// carries work, told where it comes in: a request or command received, a work lifetime's begin and end, a host event
// that reports a change of state, a change the store's watcher hears, a chunk on a cua pipe or a document port. What
// does not start work is not: a line the process writes out (an answer ends a request's lifetime, an event passed on was
// counted where it came in), and a periodic sample, which `eventNews` tells apart (an event whose only change since its
// last of the same subject is telemetry: a session's memory, the budget's total and sample time). Its clock is armed
// by activity alone and runs out once per quiet period: a period that ends collects at most once (and nothing when the
// guard finds nothing grown), and the next is armed only by the next activity, so an idle process is never woken by it
// more than once after its last activity, and never periodically.
//
// A collection is synchronous (12 to 28 ms at an idle entry; 48 to 54 ms for the engine host's quiet entries on the
// mini, run 43310045595), so it must never land on work. The entry's telling can come late: a source can begin work
// before it tells (a send marks its use before its queue changes, and tells that only once its save
// settles). So the moment of collecting asks the process's own predicate again, over its live state: `quiet` for an idle
// entry; for a quiet one, its caller's `settled` (nothing in flight or running, clients or not), no work lifetime open
// (`work()`, for work that runs past a request or outside one: a response body still streaming, a sync with the hub),
// no activity told since the period ran out, and no I/O of the process's own in flight (a file read or write, a socket
// write not yet flushed: `ioInFlight`, which sees background work no caller tells, a periodic reconcile's or a watch
// callback's reads). A process it finds busy is not idle: an idle entry's collection waits for the next entry, a
// dropped holding still owed; a quiet one's for the next quiet period, which the work's end arms (the end of a request
// or of a work lifetime is activity), or, held off by I/O alone, is asked again IO_RETRY_MS later, IO_RETRIES times at
// most before the period is given up. A late signal can only delay a collection, never land one on work.
//
// What no hook names can still be under way when a quiet collection lands: work that runs past its answer with no
// lifetime, on no I/O at that instant (an async step parked on a timer, a CPU pass between macrotasks). The cost is one
// pause of that work per quiet period, about 50 ms (48 to 54 ms measured on the mini), behind the growth guard, never a
// lost or wrong result; the rule that keeps it rare is that a new kind of long-running work (an operation that answers
// before it ends, a background loop) takes a work lifetime where it is created.
//
// The diagnosis, for a process that opts in with `diagnose`, is log-only: it changes no guard, arms no timer and wakes
// nothing. A run that does not collect says which guard held it (the work open by its source, the caller's own facts
// behind `quiet` or `settled`, or the I/O a period was given up on), and the quiet clock's own early firing says, once
// DIAGNOSE_AFTER_MS passed with no collection, which sources of activity kept every period from running out. Each
// source is the caller's label at `activity` or `work`, counted from the last collection, held to a safe character set
// and a length, and past LABELS_MAX distinct labels counted under one; one line of either kind at most every
// DIAGNOSE_EVERY_MS, so a process busy for good adds about two lines an hour. A process that does not opt in reads no
// clock for it.
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/** A collection that gives memory back: what an idle entry runs. */
export type Collect = () => void;

// How far the heap, in use or in pages, must have grown since the last collection for an entry to collect: a young
// generation's worth.
export const GROWTH_BYTES = 1 << 20;

// Decision Log 273: a quiet entry's period. Long enough that a burst of work, a person's or an agent's (seconds between
// its steps), has ended rather than paused, so the collection's pause (48 to 54 ms measured on the mini) lands after it;
// short enough that the garbage of a scene is given back well inside the measured scenes' 120 s settle, before their
// first sample.
export const ACTIVITY_QUIET_MS = 30_000;

// A quiet entry held off by the process's own I/O alone is asked again this much later, so many times at most (I/O that
// never settles, a socket write to a peer that stopped reading, must not become a clock).
export const IO_RETRY_MS = 1_000;
export const IO_RETRIES = 5;

// The diagnosis: activity that kept every quiet period from running out is said once this long passed with no
// collection (or none since the start), and no line of either kind follows another sooner than DIAGNOSE_EVERY_MS.
export const DIAGNOSE_AFTER_MS = 30 * 60_000;
export const DIAGNOSE_EVERY_MS = 30 * 60_000;
const DIAGNOSE_TOP = 5; // the sources named, the most active first
const UNNAMED = 'unnamed';
// A label as counted: these characters (anything else `_`), at most LABEL_MAX of them, and at most LABELS_MAX labels a
// map, the rest under OVERFLOW, so a caller's varied or hostile strings never grow a map or split a line
const LABEL_MAX = 64;
const LABELS_MAX = 64;
const OVERFLOW = 'other';
const UNSAFE = /[^A-Za-z0-9 ._:/()-]/g;

// The kinds of libuv request `process.getActiveResourcesInfo()` lists while I/O is in flight: a file system request, a
// file handle's, a socket write or shutdown not yet flushed, a DNS lookup. Handles (sockets, servers, timers) are the
// process's standing state, not work, and are not among them.
const IO_REQUEST = /^(FSReq|FileHandle)|(WriteWrap|ShutdownWrap|GetAddrInfoReqWrap|GetNameInfoReqWrap|QueryWrap)$/;

/** The process's own I/O requests in flight now, by their kind (the quiet entry's last check before it collects). */
export function requestsInFlight(resources: readonly string[] = process.getActiveResourcesInfo()): string[] {
  return resources.filter((type) => IO_REQUEST.test(type));
}

/** Whether any of the process's own I/O is in flight now. */
export function ioInFlight(resources: readonly string[] = process.getActiveResourcesInfo()): boolean {
  return requestsInFlight(resources).length > 0;
}

// The events a periodic sample re-sends: each one's subject and its reading with the telemetry left out (the engine host's
// 10 s memory sample moves a live session's `memory` and the budget's `totalKiB` and `sampledAt`, and nothing else).
// `ends` says the subject is gone (an exited session), so its reading is dropped.
const TELEMETRY: Record<string, (payload: unknown) => { subject: string; reading: string; ends: boolean } | null> = {
  'session.status': (payload) => {
    const { appSessionId, status } = (payload ?? {}) as { appSessionId?: unknown; status?: unknown };
    if (typeof appSessionId !== 'string' || typeof status !== 'object' || status === null) return null;
    return { subject: `session ${appSessionId}`, reading: JSON.stringify({ ...status, memory: null }), ends: (status as { process?: unknown }).process === 'exited' };
  },
  'engine.budget': (payload) => (typeof payload === 'object' && payload !== null ? { subject: 'budget', reading: JSON.stringify({ ...payload, totalKiB: null, sampledAt: null }), ends: false } : null),
};

// The most subjects a reader keeps, the oldest reading let go first: a subject let go only makes its next sample news once.
export const EVENT_NEWS_SUBJECTS = 1_024;

export interface EventNews {
  /**
   * Whether a host event is news, a change of state that is activity: any event but one of TELEMETRY's whose reading,
   * telemetry left out, is the last one seen for its subject. A session's exit or removal lets its subject go.
   */
  news(name: string, payload: unknown): boolean;
  reset(): void; // the stream of events broke (its host's link ended): every reading goes
  size(): number; // the subjects it holds
}

/** One reader per stream of events it is told in order. */
export function eventNews(cap = EVENT_NEWS_SUBJECTS): EventNews {
  const last = new Map<string, string>();
  return {
    news(name, payload) {
      if (name === 'session.removed') {
        const { appSessionId } = (payload ?? {}) as { appSessionId?: unknown };
        if (typeof appSessionId === 'string') last.delete(`session ${appSessionId}`);
        return true;
      }
      const read = TELEMETRY[name]?.(payload) ?? null;
      if (read === null) return true;
      const { subject, reading, ends } = read;
      if (ends) return (last.delete(subject), true);
      if (last.get(subject) === reading) return false;
      last.delete(subject); // to the newest end, so the cap lets the oldest go
      last.set(subject, reading);
      if (last.size > cap) last.delete(last.keys().next().value!);
      return true;
    },
    reset: () => last.clear(),
    size: () => last.size,
  };
}

type GcExtension = (options: { type: 'major'; execution: 'sync'; flavor: 'last-resort' }) => void;
let gc: GcExtension | null = null;

/**
 * V8's last-resort full collection (repeated mark-compacts that shrink the young generation and release pooled pages,
 * V8's response to a low-memory notification). Its gc extension is made for this module alone: `--expose-gc` is on only
 * while one fresh context is created, so this process's own context and every context made after hold no `gc`, and
 * nothing outside this closure can call it.
 */
export function lastResortCollect(): void {
  const started = (globalThis as { gc?: GcExtension }).gc; // a process started with --expose-gc (a test's) has one to use
  if (gc === null && typeof started === 'function') gc = started;
  if (gc === null) {
    setFlagsFromString('--expose-gc');
    try {
      gc = runInNewContext('gc') as GcExtension;
    } finally {
      setFlagsFromString('--no-expose-gc');
    }
  }
  gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}

/** The heap as an entry weighs it: what is in use (live or not yet collected) and the pages V8 holds for it. */
export interface HeapSize {
  used: number; // v8's used_heap_size
  physical: number; // v8's total_physical_size
}

export interface IdleCollectorOptions {
  log(line: string): void;
  // The process's quiet as its live state reads now, asked at the moment of collecting: the same facts its caller tells
  // through `set`, read from their sources (not from what was last told)
  quiet(): boolean;
  // Decision Log 273's quiet entry, for a process whose idle predicate can stay false with nothing happening (clients
  // connected): `settled` is its live state's answer to "nothing in flight or running now", asked at the moment of
  // collecting; without it `activity()` does nothing
  activity?: { settled(): boolean; quietMs?: number /* ACTIVITY_QUIET_MS */ };
  // The diagnosis (log-only, the header's): `explain` is the caller's facts behind `quiet` and `settled` as they read now
  // (what it holds, what it has in flight), asked only for a line about to be said; the times are a test's
  diagnose?: { explain?(): string; afterMs?: number /* DIAGNOSE_AFTER_MS */; everyMs?: number /* DIAGNOSE_EVERY_MS */ };
  // test seams
  collect?: Collect; // lastResortCollect
  heap?(): HeapSize; // getHeapStatistics()
  defer?(run: () => void): void; // setImmediate: the entry's caller finishes its turn first
  now?(): number; // performance.now()
  timer?(run: () => void, ms: number): () => void; // an unref'd setTimeout, and its clear
  io?(): boolean | readonly string[]; // requestsInFlight: the requests in flight, or whether any is
}

export interface IdleCollector {
  /**
   * The process's idle as its facts stand now, told at each reading of them (not only at a change). An entry (from busy,
   * from never told, or from a collection that found it busy) collects once.
   */
  set(idle: boolean): void;
  /**
   * Something happened (a command handled, an event passed on, work begun or ended): the quiet period starts again from
   * now, and its clock is armed if none is. Cheap, for every message. `source`, a short label the diagnosis counts it by.
   */
  activity(source?: string): void;
  /**
   * Work that runs past a request or outside one begins: activity now, the quiet entry held off while it is open, and
   * activity again at its end (the returned call, which a second time does nothing). `source`, as `activity`'s.
   */
  work(source?: string): () => void;
  /** A holding was dropped while idle (a session released, a process ended): its garbage is collected, past the guard. */
  dropped(): void;
  /** The process is exiting: nothing collects from now on, a collection already queued included. */
  stop(): void;
}

export function idleCollector(options: IdleCollectorOptions): IdleCollector {
  const collect = options.collect ?? lastResortCollect;
  const heap = options.heap ?? ((): HeapSize => {
    const { used_heap_size: used, total_physical_size: physical } = getHeapStatistics();
    return { used, physical };
  });
  const defer = options.defer ?? ((run: () => void) => void setImmediate(run));
  const now = options.now ?? (() => performance.now());
  const timer = options.timer ?? ((run: () => void, ms: number) => {
    const handle = setTimeout(run, ms);
    handle.unref(); // the process's own work keeps it alive, not this clock
    return () => clearTimeout(handle);
  });
  const quietMs = options.activity?.quietMs ?? ACTIVITY_QUIET_MS;
  const io = options.io ?? (() => requestsInFlight());
  let idle: boolean | null = null;
  let deferred = false;
  let entry: 'idle' | 'quiet' | null = null; // what the queued run answers: an idle entry outranks a quiet one
  let forced = false; // a dropped holding is queued: the run skips the guard
  let stopped = false;
  let floor: HeapSize | null = null; // what the last collection left
  let lastActivity = 0; // when activity was last told (now()'s clock)
  let cancel: (() => void) | null = null; // the quiet period's clock, while armed
  let ranOut = 0; // when the last quiet period ran out: activity after it holds its collection off
  let open = 0; // work lifetimes begun and not ended
  let retries = 0; // this period's asks again, held off by I/O alone
  // The diagnosis (the header's): activity by source since the last collection, the work open by source, and its clocks
  const diagnose = options.diagnose;
  const sources = new Map<string, number>();
  const openBy = new Map<string, number>();
  const startedAt = diagnose === undefined ? 0 : now(); // the clock read only for a process that opts in
  let collectedAt: number | null = null;
  let saidAt = -Infinity;
  // `source` as counted in `counts`: a key there is a safe label already, which keeps the common case to one lookup
  const labelIn = (counts: ReadonlyMap<string, number>, source: string | undefined): string => {
    if (source === undefined) return UNNAMED;
    if (counts.has(source)) return source;
    const safe = source.slice(0, LABEL_MAX).replace(UNSAFE, '_');
    return counts.has(safe) || counts.size < LABELS_MAX ? safe : OVERFLOW;
  };
  const add = (counts: Map<string, number>, source: string, by: number) => {
    const n = (counts.get(source) ?? 0) + by;
    if (n > 0) counts.set(source, n);
    else counts.delete(source);
  };
  const tally = (counts: ReadonlyMap<string, number>, top = Infinity) => {
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    const named = sorted.slice(0, top).map(([source, n]) => `${source} ${n}`);
    return sorted.length > top ? [...named, `${sorted.length - top} more`].join(', ') : named.join(', ');
  };
  const facts = () => {
    const told = diagnose?.explain?.() ?? '';
    return told === '' ? '' : ` (${told})`;
  };
  // One line at most every `everyMs`, worked out only when it is said
  const say = (line: () => string) => {
    if (diagnose === undefined) return;
    const at = now();
    if (at - saidAt < (diagnose.everyMs ?? DIAGNOSE_EVERY_MS)) return;
    saidAt = at;
    options.log(`idle: ${line()}`);
  };
  // The quiet clock fired early (activity came meanwhile): past `afterMs` with no collection, the sources that kept it so
  const unquiet = () => {
    if (diagnose === undefined) return;
    const since = now() - (collectedAt ?? startedAt);
    if (since < (diagnose.afterMs ?? DIAGNOSE_AFTER_MS)) return;
    say(() => `no collection in ${Math.round(since / 60_000)} min; activity since: ${tally(sources, DIAGNOSE_TOP)}`);
  };
  const mib = (bytes: number) => (bytes / 1_048_576).toFixed(1);
  // An entry that finds neither size grown by GROWTH_BYTES since the last collection has nothing to give back.
  const grown = (before: HeapSize) => floor === null || before.used >= floor.used + GROWTH_BYTES || before.physical >= floor.physical + GROWTH_BYTES;
  const run = () => {
    deferred = false;
    const kind = entry;
    entry = null;
    if (stopped) return;
    if (kind === 'idle') {
      if (idle !== true) return; // busy again before the loop turned
      if (!options.quiet()) {
        idle = false; // busy by its live state, told or not yet: the next reading that finds it quiet is an entry
        say(() => `an idle entry's collection held off: not quiet${facts()}`);
        return;
      }
    } else {
      // held off by activity since it ran out, open work or a caller not settled: what ends each is activity, and the
      // next period answers it
      if (lastActivity >= ranOut) return;
      if (open > 0) return say(() => `a quiet period's collection held off: work open (${tally(openBy, DIAGNOSE_TOP)})`);
      if (!options.activity!.settled()) return say(() => `a quiet period's collection held off: not settled${facts()}`);
      const inFlight = io();
      if (Array.isArray(inFlight) ? inFlight.length > 0 : inFlight === true) {
        if (retries < IO_RETRIES && cancel === null) {
          retries += 1;
          arm(IO_RETRY_MS); // asked again unless activity comes first, which moves the period on
        } else if (cancel === null) {
          const kinds = new Map<string, number>();
          if (Array.isArray(inFlight)) for (const kind of inFlight as readonly string[]) add(kinds, kind, 1);
          say(() => `a quiet period given up: I/O in flight (${kinds.size === 0 ? UNNAMED : tally(kinds)})`);
        }
        return;
      }
    }
    const before = heap();
    if (!forced && !grown(before)) return;
    const started = now();
    forced = false; // the collection attempt consumes the bypass, even if it fails
    try {
      collect();
    } catch (error) {
      options.log(`idle: the collection failed: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    floor = heap();
    collectedAt = now();
    sources.clear();
    options.log(`idle: collected in ${Math.round(now() - started)} ms, heap ${mib(before.physical)} to ${mib(floor.physical)} MiB (used ${mib(before.used)} to ${mib(floor.used)})${kind === 'quiet' ? `, after ${Math.round(quietMs / 1000)} s with no activity` : ''}`);
  };
  const queue = (kind: 'idle' | 'quiet') => {
    if (stopped) return;
    if (entry !== 'idle') entry = kind;
    if (deferred) return;
    deferred = true;
    defer(run);
  };
  // The quiet period's clock: armed by activity, it runs out once quietMs passed with none, and then stays unarmed until
  // the next activity. Activity while it is armed moves only `lastActivity`; the clock, when it fires early, waits out
  // the rest.
  const arm = (ms: number) => {
    cancel = timer(() => {
      cancel = null;
      if (stopped) return;
      const left = lastActivity + quietMs - now();
      if (left > 0) {
        arm(left); // the deadline first: writing the line never moves it
        return unquiet();
      }
      ranOut = now();
      queue('quiet');
    }, ms);
  };
  const activity = (source?: string) => {
    if (stopped || options.activity === undefined) return;
    if (diagnose !== undefined) add(sources, labelIn(sources, source), 1);
    lastActivity = now();
    retries = 0;
    if (cancel === null) arm(quietMs);
  };
  return {
    set(next) {
      const entered = next && idle !== true;
      idle = next;
      if (entered) queue('idle');
    },
    activity,
    work(source) {
      if (stopped || options.activity === undefined) return () => {};
      const named = diagnose === undefined ? UNNAMED : labelIn(openBy, source);
      open += 1;
      if (diagnose !== undefined) add(openBy, named, 1);
      activity(source);
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        open -= 1;
        if (diagnose !== undefined) add(openBy, named, -1);
        activity(source);
      };
    },
    dropped() {
      if (idle !== true) return; // the next entry weighs it
      forced = true;
      queue('idle');
    },
    stop() {
      stopped = true;
      forced = false;
      cancel?.();
      cancel = null;
    },
  };
}

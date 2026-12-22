// The load scene's diagnostics (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1 and §2): replays
// on the built scene, outside every compared window, because attributing a cost perturbs it. Each writes its summary to
// test-results/load/diag/<name>.json, which the conditional milestones' entry checks read:
//
//   cadence     three times, 60 s with the shown session streaming alone, then 60 s with the two unshown ones too: the
//               difference in CPU seconds per minute, per process, a process without readings on both sides unavailable,
//               never zero (M11)
//   timings     the probe's named timers, ms per second, over three replays of `stream` and of `stream.burst`, with each
//               replay's long tasks (count over 50 ms and total ms; M5b's reading) (M4, M5b, M7, M12)
//   appends     three times, a minute of `stream` with the stubs appending to their transcripts and a minute without: the
//               engine host's and mawsd's difference (M12). Both halves must play one replay (the same frames by kind,
//               images and tool writes, from the stubs' counts), or the contrast is refused
//
// Every replay is held to what it sent: each directive it sent each session started and closed, and each session's stub
// moved exactly the planned frames of those directives (load-diag-math.ts `replayState`), or the diagnostic is refused.
//   usage       three times, two idle minutes with main's usage poll and two with it off (the reader's test-only switch):
//               main's difference (M9)
//   switch      twenty tab switches with the markdown parse cache off, then twenty with it on, each split into Design
//               §1's phases from a trace of the renderer with its sampled stacks (test/support/load-trace.ts) and the
//               page's markdown work (the parse from its own spans in the trace, taken out of the phase it ran in; the
//               passes and highlighting from its counters), with each switch's scheduler tasks over 50 ms; anything but
//               twenty complete switches a series is refused (M18). It answers how many switches to the shown session
//               still hold a task over 50 ms with the cache on, and if any do, names the next largest part; and what
//               the cache holds at the end, with the renderer's heap after GC with it full and emptied. A `session.events` round trip, timed after each switch, is reported
//               apart as a probe (the switch's own request is not separable from the wait), never among the parts
//   owners      each daemon's heap by owner, the retained size by class from a heap snapshot's dominator tree (M13)
//   retention   five minutes of deltas at burst rate into the shown session, as fifteen 20 s burst turns (about a
//               thousand deltas each), the heap after GC read before the first and after each, once its stub closed it
//               with its planned deltas and the renderer had taken the turn's end: each heap point paired with the
//               deltas delivered and drained by then; then forty sessions opened (each hydrated in its own view) and
//               closed (its tab gone), the heap every ten: retained bytes per delta and per session as least-squares
//               slopes (M4)
//   prices      each spawned form timed in three loops of 20 runs under /usr/bin/time -l, keyed as the probe counts it (M9)
//   mainIdle    in a launch of the scene with the probe off (its loop histogram wakes every process it runs in): main's
//               CPU and wakeups per minute from outside over the 60 s settle after the load is built (nothing streams; the
//               diagnostics label no windows, so this is their idle stretch), then 30 s of main's CPU profile through its
//               own inspector, its functions by self time with their bundle file (M12)
//   probeCost   the same settle with the probe on (the main launch) against off (mainIdle's launch), by role: CPU and
//               wakeups per minute from outside, one reading each, so readings taken with the probe on name its cost
//   followRelease  the 300 MiB resumed session's quiet follow let go and its tab switched back to, three times (M12), in
//               a launch of the scene of its own, the only one whose grace is shortened (DIAG_FOLLOW_RELEASE_MS), so every
//               reading above is taken at the product's two minutes: each release confirmed from the engine host's own
//               probe entries, never assumed; from the tab's click to the transcript store's `phase: 'live'`, with the
//               engine host's reads that served it by name (`historySeam`, `eventsSnapshot`) and the follow's read-through,
//               summarised by the kind of cycle, never pooled (the third to the fifth, with nothing done between release
//               and click, are the ordinary switch back, M12's median of three); the engine host's physical footprint before
//               the first release and 30 s after it, in a cycle with no heap snapshot, both read from the host that released;
//               and the engine host's heap owners before and after the second, `QuietFollow` and `Follow` as rows of their
//               own, both snapshots from that host. A cycle whose engine host changed pid (a restart) is invalid and says so.
//               For the transcript index (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, §10): the
//               session's first read-through in the launch (`firstReadThrough`, with whether it began before the step,
//               while the launch was built) and the step's own (`stepReadThrough`), U-2's absolute time, the report of the
//               index each release let go (`releases[].kept`), and beside each owners reading the indexes alive at its
//               snapshot (`indexes`), which the packing rule's S is summed from. From M2 a released follow in interest
//               sleeps and the switch back wakes it, so each wait is for the follow to be ready (load-release.ts
//               `readyAfter`: a wake, a reload or a fresh read-through, K-13), and each switch says how it was ready, with
//               its cause, the bytes it read and whether a serving read waited for it; an ordinary cycle whose switch back
//               was a rebuild is invalid and says why; and the session's newest-window reads before the step, outside
//               the seam (`newestWindowReads`: its tab opened while it was disk-only, as the launch was built). A sixth
//               cycle (`eviction`, IX-24) drops the released session's dormant index through the eviction seam (the
//               budget's own path), waits EVICTION_QUIET_MS with nothing asked, and switches back: a rebuild caused by
//               eviction, the head's cold read, written apart as `coldRead` and never counted as an ordinary switch.
//               Last (IX-31 as amended, `eventFollow`): three sessions read from disk and never started, their 100 MiB
//               transcripts written only then, each in a folder of its own, each opened in turn and timed in the page from
//               the ⌘-click to its first `fs.followState` `following`, the figure a head and master are compared by, with
//               the median of three (e2e:load-counts' shadow launch runs the same step once on 20 MiB, to prove the path);
//               the file is written before that step and again after it, and a run that records no such read fails.
//               `node scripts/index-reading.mjs followRelease.json` prints that reading.
//               The stored index's M4 (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 5), under
//               `storeReadings` alone, which only runDiagnostics sets (e2e:load-diag): the store's runtime seam and the
//               per-open CPU hook armed in this launch (load-scene.ts); the sixth cycle run with the store switched off,
//               so IX-24's cold read stays a rebuild caused by eviction; a seventh (`store-write`) with it on, whose
//               switch back loads or rebuilds and so leaves a history checkpoint as the file stands, its report waited
//               for and the store's writes settled; an eighth (`checked-load`) whose eviction is followed by a
//               controlled append (STORE_APPEND_BYTES) before its quiet, so its switch back must load the checkpoint
//               with cause `checked` and parse exactly the bytes appended; after IX-31's opens, the first disk session
//               reopened with the store on (a fast load) and off (a read from nothing), each with its CPU
//               (load-scene.ts reopenStep); and every checkpoint written, its encode and its write. All of it is
//               evidence in followRelease.json's `store`, judged by scripts/index-reading.mjs; without the option the
//               step is as it was
//   memory      MAWS #1048, whether mawsd and the engine host give physical memory back (test/support/load-memory.ts):
//               for each at once, footprint's regions by category, then the probe's memory reading (V8's statistics
//               around its last-resort collection), the regions again as that reading appears and 60 s later, with the
//               idle collector's own collections around them from each one's log. Once after the settle, before the first
//               replay (`fresh`); once after retention (`loaded`: the same processes, unless one was replaced, which the
//               pid and process start on every step show); once at the end of the follow-release launch, and there on each
//               side of the seventh cycle's eviction (`index-dormant`, `index-dropped`: what a dropped index gives back,
//               the stored index's SI-5). Every step read
//               is kept, a failed one with a code, and nothing is asserted. memory.json holds numbers and codes alone
//               (DL-12): footprint's rows summed into fixed buckets (v8, VM tag 255; partitionAlloc, 253; otherAppTags;
//               malloc; images; other) and the probe's reply as its known numbers. footprint's text, the reply and the
//               idle collector's lines, whole, go to MEMORY_RAW at the checkout's root, which no upload of the gate's
//               takes (none reaches past test-results/, playwright-report/ and the build caches) and git ignores (*.log),
//               for reading on the machine that ran it. It is best-effort: a point whose entries it could not take says
//               so (`raw`), and the run goes on
//
// Only summaries leave: names of classes, functions, counters, phases and processes with sizes, times and counts, never
// strings, paths or contents (DL-12). Snapshots are deleted as they are read.
import { appendFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import { declaredNames } from '../../scripts/heap-owners.mjs';
import { heapSummary, type HeapSummary } from '../../test/support/heap-summary';
import { longTasksIn, probeDelta, windowMetrics, type LoadConfig, type StubCounts } from '../../test/support/load';
import { contrastOf, countsMoved, deliveredDeltas, idleReading, probeCost, stretchValidity, type IdleStretch, replayMismatch, replayState, roundTripSummary, slope, type DiagCounts, type Moved } from '../../test/support/load-diag-math';
import { PROFILE_FIXTURE, expectedFrames, readProfiles } from '../../test/support/load-profile.mjs';
import { TEST_FIXTURE_DIR } from '../../test/support/fixtures';
import { memoryPoint, regionArgs, REGION_LATE_MS, type MemoryPoint } from '../../test/support/load-memory';
import { PRICE_FORMS, SMINOS_PRICE_S, priceName } from '../../test/support/load-prices';
import { checkedLoadEvidence, evictedAfter, FOLLOW_CLASSES, followingAfter, footprintAround, INDEX_EVICT_REQUEST_FILE, INDEX_STORE_REQUEST_FILE, indexReports, newestWindowReads, ownersHostChange, ownersReading, pinReading, readThroughs, readyAfter, releasedAfter, servingReads, snapshotPid, storeOffCycleEvidence, storeSwitchedAfter, storeWriteBefore, storeWritesFigure, switchBackByKind, writeRequest, type ReadEntry, type Ready, type ReleaseEntry, type ReleaseLine } from '../../test/support/load-release';
import { appendLoadTurns, type AppendedTurns } from '../../test/support/load-transcript';
import { selfTimeTop, type CpuProfile } from '../../test/support/profile-summary';
import { cacheReading, switchParts, switchSpans, switchSummary, topFunctionsOf, withMarkdown, type TraceEvent } from '../../test/support/load-trace';
import { addressed } from './address';
import { invoke, value } from './c7-replay';
import { REPO_ROOT } from './launch';
import type { LoadPages } from './load-pages';
import { DIAG_FOLLOW_RELEASE_MS, EVENT_READ, RETENTION, buildLoad, engineIdOf, eventFollowStep, launchScene, longTranscriptPath, retentionSession, type Scene, type SceneSession } from './load-scene';
import { probeLines, resetCheckout } from './load-scratch';
import { menu } from './menu';
import { mainTabById } from './shell';
import { sidebarRow } from './sidebar';

const SEC = 1_000;
const SWITCHES = 20;
// the memory section's raw text (footprint's, the idle collector's lines): see the header
const MEMORY_RAW = join(REPO_ROOT, 'load-diag-memory.log');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const round = (v: number, places = 3) => Math.round(v * 10 ** places) / 10 ** places;
const role = (scene: Scene, r: SceneSession['role']) => scene.sessions.find((s) => s.role === r)!;

/** The scene's outside readings: the diagnostics run on a measured scene, which has them. */
function samplerOf(scene: Scene): NonNullable<Scene['sampler']> {
  if (scene.sampler === null) throw new Error('the diagnostics need the outside readings of a measured scene');
  return scene.sampler;
}

/** The stubs' counts as the diagnostics compare them. */
async function countsOf(scene: Scene): Promise<Map<string, DiagCounts[]>> {
  const all = await scene.stubs();
  return new Map([...all].map(([engine, list]) => [engine, list.map((c: StubCounts) => ({ pid: c.pid, frames: c.frames, images: c.images, toolWrites: c.toolWrites, directives: c.directives }))]));
}

const PROFILES = readProfiles(join(TEST_FIXTURE_DIR, PROFILE_FIXTURE));
const planned = (profile: string, seconds: number) => expectedFrames(PROFILES, profile, seconds, { complete: true });

/** What a replay sent, by engine: the directives each was given (an engine given none is held to none). */
type Sent = Record<string, { profile: string; seconds: number }[]>;

/** A replay begun: the stubs' counts before it, and what it sent. `closed()` holds it to that, or refuses. */
interface Played {
  mark: Map<string, DiagCounts[]>;
  sent: Sent;
}

/** Sends `roles` the directive (`<s>` its seconds), every streamer held to it: the others to playing nothing. */
async function play(scene: Scene, streamers: Map<SceneSession['role'], string>, roles: readonly SceneSession['role'][], directive: string, seconds: number): Promise<Played> {
  const mark = await countsOf(scene);
  const text = directive.replace('<s>', String(seconds));
  const [, profile] = text.split(':');
  const sent: Sent = Object.fromEntries([...streamers.values()].map((engine) => [engine, []]));
  for (const r of roles) {
    await scene.direct(role(scene, r), text);
    sent[streamers.get(r)!]!.push({ profile: profile!, seconds });
  }
  return { mark, sent };
}

/** Until each directive the replay sent has started and closed, then its frames held to the plan; refused otherwise. */
async function closed(scene: Scene, played: Played, timeoutMs = 90 * SEC): Promise<Map<string, DiagCounts[]>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const now = await countsOf(scene);
    const state = replayState(played.mark, now, played.sent, planned);
    if (state.done && state.problems.length === 0) return now;
    if (state.done) throw new Error(`a replay did not play as sent: ${state.problems.join('; ')}`);
    if (Date.now() > deadline) throw new Error(`a replay did not finish: ${state.problems.join('; ')}`);
    await sleep(SEC);
  }
}

/** CPU seconds per minute by process between `from` and `to`, from the sampler's readings; null where unread. */
function cpuOf(scene: Scene, from: number, to: number): Record<string, number | null> {
  const samples = samplerOf(scene).samples.filter((s) => s.at >= from && s.at <= to);
  if (samples.length < 2) throw new Error('a contrast phase has fewer than two outside readings');
  const metrics = windowMetrics(samples);
  return Object.fromEntries(Object.entries(metrics).flatMap(([k, m]) => (k.startsWith('cpu.') ? [[k.slice(4), m.value]] : [])));
}

/**
 * Three repeats of `a` then `b`, each `seconds` long: by process, the difference b - a in each repeat, its mean and
 * spread (contrastOf: a process unread on either side is unavailable). A phase that sent directives is held to them once
 * its reading is taken; `after` then runs, told which phase it was and what the replay moved.
 */
async function contrast(scene: Scene, seconds: number, a: () => Promise<Played | null>, b: () => Promise<Played | null>, after: (phase: 'a' | 'b', played: Played | null, now: Map<string, DiagCounts[]> | null) => void = () => {}) {
  const sampler = samplerOf(scene);
  const repeats: { a: Record<string, number | null>; b: Record<string, number | null> }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const phase = async (start: () => Promise<Played | null>, name: 'a' | 'b') => {
      const played = await start();
      await sampler.now();
      const from = Date.now();
      await sleep(seconds * SEC);
      await sampler.now();
      const read = cpuOf(scene, from, Date.now());
      after(name, played, played === null ? null : await closed(scene, played));
      return read;
    };
    const ra = await phase(a, 'a');
    const rb = await phase(b, 'b');
    repeats.push({ a: ra, b: rb });
  }
  return { unit: 's/min', seconds, ...contrastOf(repeats) };
}

/** The probe's timers and the page's, ms per second over a replay, with the replay's long tasks. */
async function replay(scene: Scene, seconds: number, start: () => Promise<Played>): Promise<{ timers: Record<string, number>; longTasks: { count: number; ms: number } | null }> {
  const before = (await scene.reader.counters()) ?? {};
  await scene.reader.longTasks(); // the page's list emptied, so it holds this replay's alone
  const from = Date.now();
  const played = await start();
  await sleep(seconds * SEC + 2 * SEC);
  const to = Date.now();
  const after = (await scene.reader.counters()) ?? {};
  const longTasks = longTasksIn(await scene.reader.longTasks(), from, to); // every entry is a task over 50 ms; null: the page dropped some
  await sleep(1_500); // a probe period past the end, so each process's line covers it
  const delta = probeDelta(probeLines(scene.probeDir), from, to);
  const span = (to - from) / SEC;
  const timers: Record<string, number> = {};
  for (const [name, n] of Object.entries(delta.counters)) if (name.split(':')[1]!.startsWith('time.')) timers[name] = round(n / (delta.seconds || span));
  for (const [name, n] of Object.entries(after)) if (name.startsWith('time.')) timers[`renderer:${name}`] = round((n - (before[name] ?? 0)) / span);
  await closed(scene, played);
  return { timers, longTasks: longTasks === null ? null : { count: longTasks.count, ms: Math.round(longTasks.ms) } };
}

/** A Chrome trace of the app window's renderer over `run`, with the V8 sampler's stacks. */
async function traced(page: Page, run: () => Promise<void>): Promise<TraceEvent[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Tracing.start', { transferMode: 'ReturnAsStream', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8.execute', 'blink.user_timing', 'toplevel', 'disabled-by-default-v8.cpu_profiler', '__metadata'] } } as never);
    await run();
    const complete = new Promise<{ stream?: string }>((resolve) => cdp.once('Tracing.tracingComplete', (event) => resolve(event as { stream?: string })));
    await cdp.send('Tracing.end');
    const { stream: handle } = await complete;
    if (!handle) throw new Error('the trace came back with no stream');
    let text = '';
    for (;;) {
      const chunk = (await cdp.send('IO.read', { handle })) as { data: string; eof: boolean; base64Encoded?: boolean };
      text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString('utf8') : chunk.data;
      if (chunk.eof) break;
    }
    await cdp.send('IO.close', { handle });
    const parsed = JSON.parse(text) as TraceEvent[] | { traceEvents: TraceEvent[] };
    return Array.isArray(parsed) ? parsed : parsed.traceEvents;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * Sets the page's markdown parse cache on or off through its load probe (perf-under-load M18) and answers whether it is
 * on; a page without the probe's switch refuses, since a series it could not switch would be the other series again.
 */
const parseCache = (page: Page, on: boolean): Promise<boolean> =>
  page.evaluate((value) => {
    const probe = (window as unknown as { __maws_loadProbe?: { parseCache?: (on?: boolean) => boolean } }).__maws_loadProbe;
    if (typeof probe?.parseCache !== 'function') throw new Error('the page has no parse cache switch');
    return probe.parseCache(value);
  }, on);

/** What the page's parse cache holds now (perf-under-load M18): entries, source characters and objects in its trees. */
const parseCacheHolds = (page: Page): Promise<{ entries: number; chars: number; objects: number }> =>
  page.evaluate(() => {
    const probe = (window as unknown as { __maws_loadProbe?: { parseCacheSize?: () => { entries: number; chars: number; objects: number } } }).__maws_loadProbe;
    if (typeof probe?.parseCacheSize !== 'function') throw new Error('the page has no parse cache reading');
    return probe.parseCacheSize();
  });

/** A `session.events` round trip for a session, as the page's bridge makes it: whether it was answered, and its ms. */
const roundTrip = (page: Page, appSessionId: string): Promise<{ ok: boolean; ms: number }> =>
  page.evaluate(async (id) => {
    const started = performance.now();
    const result = (await window.maws.invoke('session.events' as never, { appSessionId: id, afterSeq: null, limit: null } as never)) as { ok: boolean };
    return { ok: result.ok === true, ms: performance.now() - started }; // the bridge answers a refusal as a value
  }, appSessionId);

/** The first `<role>-<pid>-<n>.<extension>` artifact the probe published (never a `.partial`), within `timeoutMs`. */
async function artifactOf(scene: Scene, r: 'mawsd' | 'engine-host' | 'main', extension: 'heapsnapshot', timeoutMs: number): Promise<string> {
  const found: { path: string | null } = { path: null };
  await expect
    .poll(() => {
      found.path = readdirSync(scene.probeDir).filter((name) => name.startsWith(`${r}-`) && name.endsWith(`.${extension}`)).map((name) => join(scene.probeDir, name))[0] ?? null;
      return found.path;
    }, { timeout: timeoutMs, message: `${r}'s ${extension}` })
    .not.toBeNull();
  return found.path!;
}

const IDLE_ROLES = ['main', 'engine-host', 'mawsd', 'renderer'];
// what stays in main through an idle stretch, in every launch and arm alike: how the test drives the app
const STRETCH_INSTRUMENT = "Playwright's debugger connection to main stays open in every launch and arm; no profiler and no inspector session of the diagnostic's own is open during the stretch";

/**
 * A 60 s idle stretch read from outside (the sampler's readings at its edges and between), by role. The tree's process
 * list is read once before it and pinned, so no reading inside the stretch asks main anything (an `app.evaluate` is
 * main's own work); it is read again after, and a stretch whose set of processes changed is not valid (a process that
 * restarted would read as idle). Playwright's debugger connection to main stays open throughout, as in every launch.
 */
async function idleStretch(scene: Scene): Promise<IdleStretch> {
  const sampler = samplerOf(scene);
  const before = await sampler.processes();
  sampler.pin(before);
  let samples: typeof sampler.samples;
  try {
    // the clock first, then the opening sample, whose time is taken before its reads: the stretch keeps its opening point
    const from = Date.now();
    await sampler.now();
    await sleep(60 * SEC);
    await sampler.now();
    samples = sampler.samples.filter((x) => x.at >= from && x.at <= Date.now());
  } finally {
    sampler.pin(null);
  }
  const after = await sampler.processes();
  if (samples.length < 2) throw new Error('an idle stretch has fewer than two outside readings');
  return { reading: idleReading(samples, IDLE_ROLES), ...stretchValidity(before, after) };
}

/**
 * perf-under-load M12: `ms` of CPU profile of main, through an inspector session main opens on itself (Node's own
 * Profiler, as the probe's request uses), so a launch with the probe off is profiled with no probe in it.
 */
async function mainProfile(app: ElectronApplication, ms: number): Promise<CpuProfile> {
  const text = await app.evaluate(async (_electron, length) => {
    const { Session } = process.getBuiltinModule('node:inspector') as typeof import('node:inspector');
    const session = new Session();
    session.connect();
    const post = (method: string) => new Promise<unknown>((resolve, reject) => session.post(method, (error, result) => (error ? reject(error) : resolve(result))));
    try {
      await post('Profiler.enable');
      await post('Profiler.start');
      await new Promise((resolve) => setTimeout(resolve, length));
      return JSON.stringify(((await post('Profiler.stop')) as { profile: unknown }).profile);
    } finally {
      session.disconnect();
    }
  }, ms);
  return JSON.parse(text) as CpuProfile;
}

/** The built main bundles, whose declared class and function names label the heap owners. */
const mainBundles = (): string[] => readdirSync(join(REPO_ROOT, 'out', 'main')).filter((name) => name.endsWith('.js')).map((name) => join(REPO_ROOT, 'out', 'main', name));

/** A role's heap by owning class, from a snapshot it writes on request (deleted once read). */
async function ownersOf(scene: Scene, r: 'mawsd' | 'engine-host' | 'main', bundles: readonly string[]): Promise<HeapSummary> {
  return (await ownersWithPid(scene, r, bundles)).owners;
}

/**
 * ownersOf, with the pid of the process the snapshot came from (its file name), so two snapshots can be paired, and the
 * moment it was asked for, so the probe line of the tick that took it can be found (load-release.ts `indexReports`).
 */
async function ownersWithPid(scene: Scene, r: 'mawsd' | 'engine-host' | 'main', bundles: readonly string[]): Promise<{ owners: HeapSummary; pid: number | null; requestedAt: number }> {
  const requestedAt = Date.now();
  writeFileSync(join(scene.probeDir, `snapshot-request-${r}`), '');
  const path = await artifactOf(scene, r, 'heapsnapshot', 180 * SEC);
  return { owners: await heapSummary(path, { bundles, top: 30 }), pid: snapshotPid(path), requestedAt };
}

/**
 * perf-under-load M12: a click on `target` timed to the transcript store's `phase: 'live'` for `key` (the session's
 * address), after the hydration the click starts. The clock starts at the target's own pointerdown, heard on the window
 * in its capture phase, so before React handles it; a pointerdown elsewhere starts nothing. Answers the click's and the
 * live moment's wall times too, to place the engine host's reads inside it. A page without the probe's phase reading
 * refuses, and so does a failed hydration.
 */
async function clickToLive(page: Page, target: Locator, key: string): Promise<{ ms: number; clickAt: number; liveAt: number }> {
  type Phase = 'hydrating' | 'live' | 'failed';
  type Probe = { onTranscriptPhase?: (key: string, listener: (phase: Phase) => void) => () => void };
  const element = await target.elementHandle();
  if (element === null) throw new Error('the switch back has no tab to click');
  try {
    await page.evaluate(({ el, k }) => {
      const w = window as unknown as { __maws_loadProbe?: Probe; __loadLive?: Promise<{ ms: number; clickAt: number; liveAt: number }> };
      const probe = w.__maws_loadProbe;
      if (typeof probe?.onTranscriptPhase !== 'function') throw new Error('the page has no transcript phase reading');
      const watch = probe.onTranscriptPhase;
      w.__loadLive = new Promise((resolve, reject) => {
        const t = { start: 0, clickAt: 0, hydrating: false };
        const down = (event: Event) => {
          if (!(event.target instanceof Node) || !el.contains(event.target)) return;
          removeEventListener('pointerdown', down, true);
          t.start = performance.now();
          t.clickAt = Date.now();
        };
        addEventListener('pointerdown', down, true);
        const end = () => {
          clearTimeout(timer);
          removeEventListener('pointerdown', down, true);
          off();
        };
        const timer = setTimeout(() => {
          end();
          reject(new Error('the switch back did not reach live in 120 s'));
        }, 120_000);
        const off = watch(k, (phase) => {
          if (t.start === 0) return;
          if (phase === 'hydrating') t.hydrating = true;
          else if (phase === 'failed') {
            end();
            reject(new Error('the switch back failed to hydrate'));
          } else if (t.hydrating) {
            end();
            resolve({ ms: performance.now() - t.start, clickAt: t.clickAt, liveAt: Date.now() });
          }
        });
      });
    }, { el: element, k: key });
    await target.click();
    return await page.evaluate(() => (window as unknown as { __loadLive: Promise<{ ms: number; clickAt: number; liveAt: number }> }).__loadLive);
  } finally {
    await element.dispose();
  }
}

// The eviction cycle's quiet (IX-24): from the dormant index's drop to the click, nothing asked of the engine host, so the
// switch back's read is a cold read alone, as a person's after the budget dropped an index while they looked elsewhere
const EVICTION_QUIET_MS = 10 * SEC;
// The stored index's checked-load cycle (its spec, Acceptance 5): the controlled append to the 300 MiB transcript after the
// eviction and before the quiet, nonempty and of a known size, so the load's suffix is held to it exactly
const STORE_APPEND_BYTES = 1_048_576;

/**
 * followRelease (perf-under-load M12), in a launch of its own whose grace is DIAG_FOLLOW_RELEASE_MS, so the shortened
 * grace reaches none of the other diagnostics: the scene's longest transcript, its quiet follow let go while its tab
 * stays open, then switched back to, over six release cycles (see the header). The first cycle reads the footprint and
 * takes no heap snapshot, so an ordinary release is read with no diagnostic GC in the process; the second takes the heap
 * owners before and after its release; the third to the fifth only time their switch back, M12's median of three; the
 * sixth drops the dormant index through the eviction seam before its switch back, the head's cold read (IX-24).
 * `beforeEviction` runs once the fifth cycle is through and before the sixth begins, and the step's counters are read
 * there too, so what was read after five cycles before the eviction cycle existed is still read after five.
 */
async function followRelease(scene: Scene, write: (name: string, body: unknown) => void, beforeEviction: () => Promise<void>, o: { storeReadings?: boolean; memoryAround?: (side: 'dormant' | 'dropped') => Promise<void> } = {}): Promise<void> {
  const longest = scene.sessions.find((s) => s.role === 'resumed' && s.transcriptMiB === 300);
  if (longest === undefined) throw new Error('followRelease: the scene has no session resumed from the 300 MiB transcript');
  const bundles = mainBundles();
  const shownOne = role(scene, 'shown');
  const sampler = samplerOf(scene);
  const declared = new Set(bundles.flatMap((bundle) => [...declaredNames(bundle)]));
  const bundleNames = Object.fromEntries(FOLLOW_CLASSES.map((name) => [name, declared.has(name)])); // the owners' rows can name it
  const hostLines = () => probeLines(scene.probeDir) as unknown as ReleaseLine[];
  const longTab = mainTabById(scene.page, `session:${longest.address}`);
  const select = async (s: SceneSession) => {
    await expect(async () => {
      await mainTabById(scene.page, `session:${s.address}`).click({ timeout: 2 * SEC });
      await expect(mainTabById(scene.page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
    }).toPass({ timeout: 30 * SEC });
    await scene.page.mouse.move(700, 20);
  };
  const until = async <T>(read: () => T | null, timeoutMs: number, what: string): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = read();
      if (value !== null) return value;
      if (Date.now() > deadline) throw new Error(`followRelease: ${what}`);
      await sleep(SEC);
    }
  };
  // the follow ready again after its tab was shown: woken from dormancy, reloaded, or read through afresh (K-13: with an
  // index a wake reads no transcript through, so a wait for a read-through alone would never end)
  const ready = (since: number) => until(() => readyAfter(hostLines(), longest.id, since - SEC), 180 * SEC, 'the quiet follow was not ready (woken or read through) within 180 s of its tab being shown');
  // shown, its quiet follow held and ready (the switch's history read starts one; any it had before was let go, or put
  // to sleep, while the load was built with other tabs in front; or, if the build left it awake, already following, as
  // a line after the show says), then a settle with nothing asked of the engine host
  const stepFrom = Date.now();
  await select(longest);
  const stepReady = await until(() => readyAfter(hostLines(), longest.id, stepFrom - SEC) ?? (followingAfter(hostLines(), longest.id, stepFrom + SEC) && ('following' as const)), 180 * SEC, 'the quiet follow was not ready (woken, read through or following) within 180 s of its tab being shown');
  await sleep(30 * SEC);

  // what each cycle does to the engine host between its release and the click: the third to the fifth do nothing, so they
  // are the ordinary switch back, M12's figure (DL-52), a median of three; the others are figures of their own, never
  // pooled with it; the sixth drops the dormant index through the eviction seam (IX-24), the head's cold read
  const kindOf = (cycle: number) => (cycle === 1 ? 'after-footprint-wait' : cycle === 2 ? 'after-heap-snapshot' : cycle === 6 ? 'eviction' : cycle === 7 ? 'store-write' : cycle === 8 ? 'checked-load' : 'ordinary');
  // the stored index's M4 (`storeReadings`): the seam's `on` or `off` written and acknowledged once the store's queued
  // writes settled; a seam that does not answer within 30 s leaves the acknowledgement absent, which its reading refuses
  const switchStore = async (enabled: boolean): Promise<number> => {
    const askedAt = Date.now();
    writeRequest(scene.probeDir, INDEX_STORE_REQUEST_FILE, enabled ? 'on' : 'off');
    await until(() => storeSwitchedAfter(hostLines(), enabled, askedAt), 30 * SEC, `the store was not acknowledged ${enabled ? 'on' : 'off'} within 30 s`).catch(() => null);
    return askedAt;
  };
  const storeCycles: Record<number, { clickAt: number; clickToLiveMs: number; back: Ready; releasedPid: number; invalid: string | null }> = {};
  let storeOffAskedAt: number | null = null;
  let appended: (AppendedTurns & { at: number }) | null = null;
  const releases: { cycle: number; afterUnshownS: number; pid: number; kept: NonNullable<ReleaseEntry['kept']> | null }[] = [];
  // readThroughMs: until the follow was ready again (readyAfter's ms: its wake, reload or read-through); how, cause and
  // bytesRead as readyAfter says them; waited, whether a read that served the switch waited for the wake
  const perSwitch: { cycle: number; kind: string; clickToLiveMs: number; serving: ReadEntry[]; other: ReadEntry[]; readThroughMs: number; how: Ready['how']; cause: Ready['cause']; bytesRead: number | null; waited: boolean; invalid: string | null }[] = [];
  let footprint: ReturnType<typeof footprintAround> | null = null;
  let ownersBefore: Awaited<ReturnType<typeof ownersWithPid>> | null = null;
  let ownersAfter: Awaited<ReturnType<typeof ownersWithPid>> | null = null;
  let ownersInvalid: string | null = null;
  type Evicted = { at: number; bytes: number; pid: number; quietMs: number };
  let eviction: Evicted | null = null;
  const evictions: Record<number, Evicted | null> = {}; // each eviction cycle's (the sixth's is `eviction`)
  let stepCounts: Record<string, number> | null = null;
  for (const cycle of o.storeReadings === true ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4, 5, 6]) {
    if (cycle === 6) {
      // the engine host's own counters over the ordinary step and the memory point after it, both before the eviction
      // cycle, like for like with the runs before it
      stepCounts = probeDelta(probeLines(scene.probeDir), stepFrom, Date.now()).counters;
      await beforeEviction();
      // the stored index's M4: IX-24's cold read with the store off, so it stays the rebuild it measures
      if (o.storeReadings === true) storeOffAskedAt = await switchStore(false);
    }
    if (cycle === 8) {
      // the stored index's M4: the history checkpoint the checked load will read, its report waited for, then the
      // store's queued writes settled (the seventh cycle's switch back may have just written a newer one)
      await until(() => storeWriteBefore(hostLines(), longest.id, 'history', Date.now()), 60 * SEC, 'no history checkpoint of the session was reported written within 60 s').catch(() => null);
      await switchStore(true);
    }
    if (cycle === 2) ownersBefore = await ownersWithPid(scene, 'engine-host', bundles); // held and read through again by now
    const unshownAt = Date.now();
    await select(shownOne);
    const released = await until(() => releasedAfter(hostLines(), longest.id, unshownAt), 150 * SEC, `the quiet follow was not let go within 150 s of its tab leaving the front (cycle ${cycle})`);
    const releasedAt = released.at;
    releases.push({ cycle, afterUnshownS: round((releasedAt - unshownAt) / SEC, 1), pid: released.pid, kept: released.kept });
    if (cycle === 1) {
      // the footprint: a reading within 10 s before the release (the sampler reads every 5 s) and one at least 30 s after
      // it, each waited for within a bound; a side the sampler did not read refuses the step, never passes as null
      await sleep(releasedAt + 30 * SEC - Date.now());
      const deadline = Date.now() + 60 * SEC;
      for (;;) {
        await sampler.now();
        footprint = footprintAround(sampler.samples, 'engine-host', releasedAt, 30 * SEC, { beforeWithinMs: 10 * SEC, pid: released.pid });
        if (footprint.after !== null || Date.now() > deadline) break;
        await sleep(SEC);
      }
      if (footprint.before === null) throw new Error("followRelease: no reading of the engine host's footprint in the 10 s before the release");
      if (footprint.after === null) throw new Error("followRelease: no reading of the engine host's footprint from 30 s to 90 s after the release");
    }
    if (cycle === 2) {
      ownersAfter = await ownersWithPid(scene, 'engine-host', bundles);
      ownersInvalid = ownersHostChange(released.pid, ownersBefore!.pid, ownersAfter.pid);
    }
    let evicted: Evicted | null = null;
    if (cycle >= 6 && released.kept?.dormant === true) {
      // the eviction seam (src/engine-host/fs/service.ts indexEvictSeamOf, armed in this launch only): the engine host's
      // probe drops the session's dormant index as the budget drops one, and logs it; then the quiet before the click
      // probe drops the session's dormant index as the budget drops one, and logs it; then the quiet before the click. A
      // seam that drops nothing leaves `eviction` null, and the cycle is invalid for it rather than the step lost
      // SI-5: the seventh cycle, whose switch back is timed by nothing, reads the host's memory on each side of the drop
      if (cycle === 7) await o.memoryAround?.('dormant');
      const askedAt = Date.now();
      writeRequest(scene.probeDir, INDEX_EVICT_REQUEST_FILE, longest.id);
      const dropped = await until(() => evictedAfter(hostLines(), longest.id, askedAt - SEC), 30 * SEC, 'the dormant index was not dropped within 30 s of the eviction request').catch(() => null);
      if (dropped !== null) {
        // the stored index's checked-load cycle: the controlled append once nothing follows the transcript, before the
        // quiet, which then runs from the append
        if (cycle === 8) appended = { at: Date.now(), ...appendLoadTurns(longTranscriptPath(scene, 300), STORE_APPEND_BYTES) };
        if (cycle === 7) await o.memoryAround?.('dropped');
        await sleep(Math.max(dropped.at, appended?.at ?? 0) + EVICTION_QUIET_MS - Date.now());
        evicted = { ...dropped, quietMs: Date.now() - dropped.at };
      }
      evictions[cycle] = evicted;
      if (cycle === 6) eviction = evicted;
    }
    const { ms, clickAt, liveAt } = await clickToLive(scene.page, longTab, longest.address);
    await scene.page.mouse.move(700, 20);
    const back = await ready(clickAt); // a follow still reading would make the next cycle's release another one
    await sleep(1_500); // a probe period past the wake or read-through, so the engine host's lines hold the switch's reads
    const { serving, other } = servingReads(hostLines(), longest.id, clickAt, liveAt);
    // the host that made the session ready again is the one that released it, or the switch found a restarted host; a
    // cycle whose engine host changed pid anywhere in it (its footprint, its owners snapshots) is invalid as a whole; and
    // an ordinary switch back that read the transcript again is a fall back, never a switch back's figure
    const invalid =
      back.pid !== released.pid
        ? `the engine host that released (pid ${released.pid}) is not the one that made the session ready after the switch (pid ${back.pid})`
        : cycle === 1
          ? footprint!.invalid
          : cycle === 2
            ? ownersInvalid
            : cycle >= 6
              ? evicted === null
                ? released.kept?.dormant === true
                  ? 'the eviction seam dropped nothing within 30 s'
                  : 'the release did not keep the index dormant, so the eviction seam had none to drop'
                : evicted.pid !== released.pid
                  ? `the engine host that dropped the index (pid ${evicted.pid}) is not the one that released it (pid ${released.pid})`
                  : cycle === 6
                    ? back.how !== 'rebuild' || back.cause !== 'eviction'
                      ? `the switch back after the eviction was ${back.how} (cause ${back.cause ?? 'none named'}), not a rebuild caused by eviction`
                      : null
                    : cycle === 7
                      ? back.how !== 'load' && (back.how !== 'rebuild' || back.cause !== 'eviction')
                        ? `the switch back with the store on was ${back.how} (cause ${back.cause ?? 'none named'}), neither a load nor a rebuild caused by eviction`
                        : null
                      : back.how !== 'load' || back.cause !== 'checked'
                        ? `the switch back after the append was ${back.how} (cause ${back.cause ?? 'none named'}), not a load caused checked`
                        : null
              : back.how === 'rebuild'
                ? `the switch back was a rebuild (cause ${back.cause ?? 'none named'}), not a wake: the follow read the transcript again`
                : back.how !== 'hit' && back.how !== 'caught-up'
                  ? `the switch back was ${String(back.how)}, not a wake that was a hit or caught up`
                  : null;
    perSwitch.push({ cycle, kind: kindOf(cycle), clickToLiveMs: round(ms, 1), serving, other, readThroughMs: back.ms, how: back.how, cause: back.cause, bytesRead: back.bytesRead, waited: serving.some((r) => r.waited === true), invalid });
    if (o.storeReadings === true && cycle >= 6) {
      storeCycles[cycle] = { clickAt, clickToLiveMs: round(ms, 1), back, releasedPid: released.pid, invalid };
      if (cycle === 6) await switchStore(true); // back on for the store's own cycles
    }
  }
  // the engine host's own counters over the step's five ordinary cycles (read before the sixth), beside its entries: each
  // read by name and each quiet release
  const counted = Object.fromEntries(['fs.historySeam', 'fs.historySeam.ms', 'fs.eventsSnapshot', 'fs.eventsSnapshot.ms', 'fs.release.quiet', 'fs.release.follow'].map((name) => [name, round(stepCounts![`engine-host:${name}`] ?? 0, 1)]));
  // the transcript index's spec (§8, §10): beside each owners reading, the indexes alive at its snapshot, which the packing
  // rule's S is summed from; and the session's first read-through in this launch, U-2's absolute time (K-22: nothing of
  // the probe's own lines leaves the run, so the reading is all in this file)
  const lines = hostLines();
  const ownersSide = (o: Awaited<ReturnType<typeof ownersWithPid>>) => ownersReading(o.owners, o.pid, o.requestedAt, indexReports(lines, o.requestedAt, o.pid));
  // the launch's first read-through (`beforeStep`: begun while the launch was built, many sessions resuming at once, so
  // contended) apart from the step's own, which it waited on with nothing else asked of the host
  const throughs = readThroughs(lines, longest.id, stepFrom - SEC);
  const named = (r: ReadEntry) => ({ read: r.read, page: r.page, ms: r.ms, outcome: r.outcome, bytesRead: r.bytesRead ?? null, from: r.from ?? null, waited: r.waited ?? null });
  const body = {
    unit: 'ms; MiB; index reports in bytes',
    session: 'resumed, 300 MiB transcript, live',
    graceMs: DIAG_FOLLOW_RELEASE_MS,
    bundleNames,
    stepFrom,
    firstReadThrough: throughs.first,
    stepReadThrough: throughs.step, // null when the step's follow woke rather than read through
    // IX-30: the first windows' pins over this launch: their peak together, the first reads refused a pin, and the most a
    // probe line found held (null on a host that predates it); the spec's author revisits PIN_BUDGET_BYTES with it
    pins: pinReading(lines),
    // the session's newest-window reads outside the seam before the step: its tab opened while it was disk-only, as the
    // launch was built (load-release.ts newestWindowReads says which of them placement over the whole index answered)
    newestWindowReads: newestWindowReads(lines, longest.id, stepFrom).map(named),
    // how the step's follow was ready: a wake, a reload or a read-through, or already following at the show
    stepReady: stepReady === 'following' ? { how: 'following' } : { how: stepReady.how, cause: stepReady.cause, ms: stepReady.ms, bytesRead: stepReady.bytesRead, pid: stepReady.pid },
    releases,
    counted, // every session's, over the step's five ordinary cycles
    // the switch back to live and the follow made ready again, by the kind of cycle each closed and never pooled; `reads` are
    // the first-page reads that served the switch, each switch's other reads of the session listed apart
    switchBack: {
      figure: 'ordinary: M12’s switch back (DL-52), with nothing done to the engine host between the release and the click',
      byKind: switchBackByKind(perSwitch.map((s) => ({ kind: s.kind, invalid: s.invalid, clickToLiveMs: s.clickToLiveMs, reads: s.serving, readThroughMs: s.readThroughMs, how: s.how, bytesRead: s.bytesRead }))),
      perSwitch: perSwitch.map((s) => ({ ...s, serving: s.serving.map(named), other: s.other.map(named) })),
    },
    // IX-24: the head's cold read, from the eviction cycle: the switch back after the dormant index was dropped (by the
    // budget's own path) and EVICTION_QUIET_MS of quiet; `readThroughMs` until the fresh read was through, and the click
    // to live; U-2's figure against master's ordinary switch back in the same span. Never pooled with `ordinary`
    coldRead: (() => {
      const cold = perSwitch.find((s) => s.kind === 'eviction')!;
      return { figure: 'the head’s cold read (IX-24): the switch back after the eviction seam dropped the dormant index, after quiet', cycle: cold.cycle, readThroughMs: cold.readThroughMs, clickToLiveMs: cold.clickToLiveMs, how: cold.how, cause: cold.cause, bytesRead: cold.bytesRead, evictedBytes: eviction?.bytes ?? null, quietMs: eviction?.quietMs ?? null, invalid: cold.invalid };
    })(),
    footprint: { role: 'engine-host', cycle: 1, afterMs: 30 * SEC, ...footprint! },
    owners: { cycle: 2, before: ownersSide(ownersBefore!), after: ownersSide(ownersAfter!), invalid: ownersInvalid },
  };
  // the stored index's M4 (`storeReadings`): the eviction cycles' evidence, judged by scripts/index-reading.mjs
  const labels = new Map([[longest.id as string, 'resumed-300']]);
  const store = o.storeReadings !== true ? null : (() => {
    const off = storeCycles[6];
    const checked = storeCycles[8];
    const dropped8 = evictions[8] ?? null;
    const dropped6 = evictions[6] ?? null;
    return {
      figure: 'the stored index’s Acceptance 5: evidence for each reading, judged by scripts/index-reading.mjs',
      appendBytesAsked: STORE_APPEND_BYTES,
      checkedLoad: checkedLoadEvidence(lines, longest.id, { cycle: 8, append: appended, eviction: dropped8 === null ? null : { at: dropped8.at, bytes: dropped8.bytes, quietMs: dropped8.quietMs, pid: dropped8.pid }, clickAt: checked?.clickAt ?? null, clickToLiveMs: checked?.clickToLiveMs ?? null, back: checked?.back ?? null, releasedPid: checked?.releasedPid ?? null, invalid: checked === undefined ? 'the checked-load cycle did not run' : checked.invalid }),
      // each cycle's own invalid reason carried through (a host restarted after the eviction, a seam that dropped nothing)
      storeOff: storeOffCycleEvidence(lines, { cycle: 6, askedAt: storeOffAskedAt, eviction: dropped6 === null ? null : { at: dropped6.at, bytes: dropped6.bytes, quietMs: dropped6.quietMs, pid: dropped6.pid }, clickAt: off?.clickAt ?? null, back: off?.back ?? null, releasedPid: off?.releasedPid ?? null, invalid: off === undefined ? 'the store-off cycle did not run' : off.invalid }),
      writes: storeWritesFigure(lines, labels),
      error: null as string | null,
    };
  })();
  // written before IX-31's step, every reading above taken from the lines before it, so a failed step loses none of them
  write('followRelease', store === null ? body : { ...body, store });

  // IX-31 (as amended): an event-delivering follow's first read, the figure compared head against master. Last, so it
  // disturbs no reading above: three sessions read from disk, their 100 MiB transcripts written only now, each in a folder
  // of its own; each opened in turn after EVICTION_QUIET_MS with nothing asked, timed in the page from the click to its
  // `following`, and closed. A run that records no such read fails (load-scene.ts eventFollowStep)
  if (store === null) {
    write('followRelease', { ...body, eventFollow: await eventFollowStep(scene, { ...EVENT_READ, quietMs: EVICTION_QUIET_MS }) });
    return;
  }
  // the stored index's M4: IX-31's figures as they are, then the first disk session's two reopens (load-scene.ts
  // reopenStep), and every checkpoint written in the launch, read once the step is through
  const { reopen, ...eventFollow } = await eventFollowStep(scene, { ...EVENT_READ, quietMs: EVICTION_QUIET_MS, reopen: { labels } });
  const reopened = reopen === undefined || 'error' in reopen ? { fastLoad: null, storeOffOpen: null, error: reopen?.error ?? 'the reopens did not run' } : reopen;
  write('followRelease', { ...body, eventFollow, store: { ...store, ...reopened, writes: storeWritesFigure(hostLines(), labels) } });
}

export async function runDiagnostics(o: { config: LoadConfig; root: string; checkout: string; pages: LoadPages; out: string; driver: string }): Promise<void> {
  const scene = await launchScene({ config: o.config, root: o.root, label: 'diag', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, 'samples.jsonl'), arm: 0, retention: true });
  const write = (name: string, body: unknown) => writeFileSync(join(o.out, `${name}.json`), `${JSON.stringify({ driver: o.driver, ...((body as object) ?? {}) }, null, 2)}\n`);
  // memory (MAWS #1048): each point written as soon as it is read, so a later failure of the run loses none of them; the
  // raw text to MEMORY_RAW alone, begun afresh at the run's first entry, inside the scene's guard (a write that fails is
  // said in the point's `raw` by memoryPoint, and stops nothing)
  const memory: MemoryPoint[] = [];
  let rawBegun = false;
  const raw = (entry: string) => {
    if (!rawBegun) {
      writeFileSync(MEMORY_RAW, `# the load diagnostics' memory section, raw: driver ${o.driver}, begun ${new Date().toISOString()}\n`);
      rawBegun = true;
    }
    appendFileSync(MEMORY_RAW, entry);
  };
  const memoryAt = async (of: Scene, point: string, launch: string) => {
    const mawsdLog = daemonPaths(of.userData).log;
    const hostLog = join(of.userData, 'supervisor', 'host.log');
    memory.push(await memoryPoint({ point, launch, probeDir: of.probeDir, logs: { mawsd: [`${mawsdLog}.1`, mawsdLog], 'engine-host': [`${hostLog}.1`, hostLog] }, raw }));
    write('memory', {
      unit: 'bytes; at, startedAt, endedAt, requestedAt, start: ms since the epoch (start, a process\'s, in whole seconds); ms: milliseconds',
      command: `footprint ${regionArgs(0).slice(0, -1).join(' ')} <pid>`,
      steps: `per role: before, its regions; request, the probe's memory reading under its id (V8's statistics before, right after and 10 s after its last-resort collection, its known numbers); after, the regions as soon as that reading appeared; late, the regions ${REGION_LATE_MS / 1_000} s after that; idleCollections, the idle collector's own lines from its log, from 120 s before the point to its end, as numbers. A region reading's rows are summed into fixed buckets: v8 (VM tag 255), partitionAlloc (253), otherAppTags (the rest of 240 to 255), malloc, images (the segments of mapped binaries) and other, each with its rows counted; footprint's own names, and every text, are in the raw file on the machine that ran it`,
      points: memory,
    });
  };
  let leftover: unknown;
  let probeOn: IdleStretch | undefined;
  try {
    await buildLoad(scene, o);
    const engineOf = new Map<string, string>();
    for (const s of scene.sessions) engineOf.set(s.id, await engineIdOf(scene.page, s.id));
    const streamers = new Map((['shown', 'background', 'untabbed'] as const).map((r) => [r, engineOf.get(role(scene, r).id)!] as const));
    const engines = [...streamers.values()];
    const all = ['shown', 'background', 'untabbed'] as const;
    // a settle before the first replay, nothing streaming; its outside readings are probeCost's probe-on side (M12)
    probeOn = await idleStretch(scene);
    await memoryAt(scene, 'fresh', 'diag'); // after the settle, before any replay

    // cadence: the shown session alone, then with the two unshown ones
    write('cadence', await contrast(
      scene,
      60,
      () => play(scene, streamers, ['shown'], 'load:realistic:<s>', 60),
      () => play(scene, streamers, all, 'load:realistic:<s>', 60),
    ));

    // attributed timings over three replays of `stream` and of `stream.burst`, each with its long tasks
    const timings: { stream: Awaited<ReturnType<typeof replay>>[]; burst: Awaited<ReturnType<typeof replay>>[] } = { stream: [], burst: [] };
    for (let i = 0; i < 3; i += 1) {
      timings.stream.push(await replay(scene, 60, () => play(scene, streamers, all, 'load:realistic:<s>', 60)));
      timings.burst.push(await replay(scene, 60, () => play(scene, streamers, ['shown'], 'load:burst:<s>', 60)));
    }
    write('timings', { unit: 'ms/s; long tasks: count over 50 ms and total ms per replay', ...timings });

    // appends: the summary and index chain, with the stubs appending and without; both halves one replay
    const moved: Record<'a' | 'b', Moved[]> = { a: [], b: [] };
    const appends = await contrast(scene, 60, () => play(scene, streamers, all, 'load:realistic:<s>:noappend', 60), () => play(scene, streamers, all, 'load:realistic:<s>', 60), (phase, played, now) => {
      moved[phase].push(countsMoved(played!.mark, now!, engines));
    });
    const mismatches = moved.a.map((a, i) => replayMismatch(a, moved.b[i]!));
    write('appends', { ...appends, replays: { same: mismatches.every((m) => m.length === 0), mismatches } });
    if (mismatches.some((m) => m.length > 0)) throw new Error(`the appends contrast's halves played different replays: ${mismatches.flat().join('; ')}`);

    // usage: main's poll off, then on (the reader's test-only switch)
    const poll = (off: boolean) => scene.app.evaluate((_electron, value) => void ((globalThis as { __maws_e2eUsagePollOff?: boolean }).__maws_e2eUsagePollOff = value), off);
    const usage = await contrast(scene, 120, async () => (await poll(true), null), async () => (await poll(false), null));
    await poll(false);
    write('usage', usage);

    // switch: twenty switches between the shown session and a resumed one with the markdown parse cache off, then twenty
    // with it on (perf-under-load M18), each series traced with the sampler's stacks; the page's markdown timers read
    // around each switch, and the target's `session.events` round trip timed after it
    const resumed = scene.sessions.find((s) => s.role === 'resumed' && s.tab)!;
    const shownOne = role(scene, 'shown');
    const rendererPid = await scene.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId());
    const series = async (cache: boolean) => {
      if ((await parseCache(scene.page, cache)) !== cache) throw new Error(`the page did not turn the parse cache ${cache ? 'on' : 'off'}`);
      const perSwitch: { to: SceneSession['role']; clickMs: number; timers: { passMs: number; highlightMs: number }; roundTrip: { ok: boolean; ms: number } }[] = [];
      const events = await traced(scene.page, async () => {
        for (let i = 0; i < SWITCHES; i += 1) {
          const to = i % 2 === 0 ? resumed : shownOne;
          const before = (await scene.reader.counters()) ?? {};
          const clickMs = await scene.reader.clickToPaint(mainTabById(scene.page, `session:${to.address}`), `[data-region="main"] [data-composer="${to.address}"]`);
          const after = (await scene.reader.counters()) ?? {};
          const timer = (k: string) => round((after[k] ?? 0) - (before[k] ?? 0));
          await sleep(1_500); // the switch's own work settled before the probe's round trip
          perSwitch.push({ to: to.role, clickMs, timers: { passMs: timer('time.markdown.pass'), highlightMs: timer('time.highlight') }, roundTrip: await roundTrip(scene.page, to.id) });
          await scene.page.mouse.move(700, 20);
        }
      });
      const spans = switchSpans(events, rendererPid, SWITCHES);
      if (perSwitch.length !== SWITCHES) throw new Error(`${perSwitch.length} switches read of ${SWITCHES}`);
      // each switch with the session it goes to, by its role in the scene (never an id or a path). The parse is read from
      // the trace (the page's parse spans inside the switch's own marks, each taken out of the phase its samples fell in,
      // switchParts); the passes and highlighting are the page's counters around the switch and leave the rest of script
      // (withMarkdown)
      const parts = switchParts(events, spans, rendererPid).map((p, i) => ({ to: perSwitch[i]!.to, ...withMarkdown(p, perSwitch[i]!.timers) }));
      // Design §1's phases a switch spends (validation and copy, reduce and derive, markdown, measurement and layout, the
      // composer's remount, query refetches; then paint, the rest of script and other work), the wait beside them, and the
      // round trip as a probe apart: a request of its own after the switch, so never a part and never the largest
      const { medians, largest } = switchSummary(parts);
      // and per session switched to: its own medians and largest part, the functions its switches spend script in, and
      // M18's reading of it (how many switches held a task over 50 ms, the parts ranked, the largest past markdown)
      const bySession = Object.fromEntries(
        [...new Set(parts.map((p) => p.to))].map((to) => {
          const own = parts.filter((p) => p.to === to);
          return [to, { switches: own.length, ...switchSummary(own), topFunctions: topFunctionsOf(own), reading: cacheReading(own) }];
        }),
      );
      return { cache, switches: parts.length, clickMs: perSwitch.map((p) => round(p.clickMs)), parts, medians, largest, bySession, topFunctions: topFunctionsOf(parts), roundTripProbe: roundTripSummary(perSwitch.map((p) => p.roundTrip)) };
    };
    const off = await series(false);
    const on = await series(true); // the first switch to each session fills the cache, as a first visit does
    // the memory the cache costs on the scene's own content: what it holds after the on series, and the renderer's heap
    // after GC with it full, then emptied (turned off); then back on, the product's default for the diagnostics after this
    const kept = await parseCacheHolds(scene.page);
    const heapOnMiB = round(await scene.reader.heapAfterGc());
    await parseCache(scene.page, false);
    const heapOffMiB = round(await scene.reader.heapAfterGc());
    await parseCache(scene.page, true);
    // M18's answer: with the cache on, how many switches to the shown session still hold a task over 50 ms (any one means
    // a long task remains), and if so which part comes next; and the markdown part and the total, off against on
    const shownOn = on.bySession.shown?.reading ?? null;
    write('switch', {
      unit: 'ms per switch',
      off,
      on,
      cache: {
        markdownMs: { off: off.medians.markdownMs ?? null, on: on.medians.markdownMs ?? null },
        totalMs: { off: off.medians.totalMs ?? null, on: on.medians.totalMs ?? null },
        shown: shownOn === null ? null : {
          switches: shownOn.switches,
          withLongTask: shownOn.withLongTask, // k of `switches` held a task over 50 ms
          longTask: shownOn.longTask,
          medianLongestTaskMs: shownOn.medianLongestTaskMs, // context only
          next: shownOn.longTask ? shownOn.nextLargest : null, // null while fewer than half the switches have every reading
          compared: shownOn.compared, // the switches the parts were compared over: those with every reading
          missing: shownOn.missing, // the parts some switch has no reading of
          ranked: shownOn.ranked,
        },
        memory: { kept, heapOnMiB, heapOffMiB, retainedMiB: round(heapOnMiB - heapOffMiB) },
      },
    });

    // owners: each daemon's heap by owning class, from a snapshot each process writes on request
    const bundles = mainBundles();
    const owners: Record<string, unknown> = {};
    for (const r of ['mawsd', 'engine-host', 'main'] as const) owners[r] = await ownersOf(scene, r, bundles);
    write('owners', { unit: 'KiB', owners });

    // retention: five minutes of deltas at burst rate into the shown session, as fifteen 20 s burst turns, the heap read
    // before the first and after each once it is drained: its stub closed it with its planned deltas and the renderer has
    // taken the turn's end (the composer no longer offers Stop)
    const shownEngine = streamers.get('shown')!;
    await expect(async () => {
      await mainTabById(scene.page, `session:${shownOne.address}`).click({ timeout: 2 * SEC });
      await expect(mainTabById(scene.page, `session:${shownOne.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
    }).toPass({ timeout: 30 * SEC });
    const stop = scene.page.locator(`[data-region="main"] [data-composer="${shownOne.address}"]`).getByRole('button', { name: 'Stop', exact: true });
    const CHUNKS = 15;
    const CHUNK_S = 20;
    const chunkDeltas = deliveredDeltas(planned('burst', CHUNK_S));
    const base = await countsOf(scene);
    const perDelta: { x: number; y: number }[] = [{ x: 0, y: await scene.reader.heapAfterGc() }]; // before any burst
    for (let k = 1; k <= CHUNKS; k += 1) {
      const now = await closed(scene, await play(scene, streamers, ['shown'], 'load:burst:<s>', CHUNK_S));
      await expect(stop).toHaveCount(0, { timeout: 30 * SEC });
      const x = deliveredDeltas(countsMoved(base, now, [shownEngine]).frames);
      if (x !== k * chunkDeltas) throw new Error(`retention: ${x} deltas delivered after ${k} bursts of ${chunkDeltas}`);
      perDelta.push({ x, y: await scene.reader.heapAfterGc() });
    }

    // then forty sessions, each hydrated in its own view and its tab gone before it counts
    const perSession: { x: number; y: number }[] = [{ x: 0, y: await scene.reader.heapAfterGc() }];
    let opened = 0;
    for (let f = 0; f < RETENTION.folders; f += 1) {
      for (let n = 0; n < RETENTION.perFolder; n += 1) {
        const engine = retentionSession(f, n);
        const id = value(await invoke(scene.page, 'session.list', {})).sessions.find((r) => r.engineSessionId === engine)?.appId;
        if (!id) throw new Error(`retention session ${f}.${n} was not indexed`);
        const tab = mainTabById(scene.page, `session:${await addressed(scene.page, id)}`);
        const address = await addressed(scene.page, id);
        await expect(async () => {
          await (await sidebarRow(scene.page, { appSessionId: id })).click({ modifiers: ['Meta'], timeout: 2 * SEC });
          await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 5 * SEC });
        }).toPass({ timeout: 60 * SEC });
        // hydrated: its own composer in main, and main's transcript holding its rows
        await expect(scene.page.locator(`[data-region="main"] [data-composer="${address}"]`)).toBeVisible({ timeout: 30 * SEC });
        await expect.poll(() => scene.page.locator('[data-region="main"] [data-transcript-scroller] [data-row-id]').count(), { timeout: 30 * SEC, message: `retention session ${f}.${n} hydrated` }).toBeGreaterThan(0);
        await menu(scene.app, 'tab.close');
        await expect(tab).toHaveCount(0, { timeout: 10 * SEC });
        opened += 1;
        if (opened % 10 === 0) perSession.push({ x: opened, y: await scene.reader.heapAfterGc() });
      }
    }
    const toBytes = (points: { x: number; y: number }[]) => points.map((p) => ({ x: p.x, y: p.y * 1_048_576 }));
    write('retention', {
      unit: 'bytes',
      perDelta: { points: perDelta.map((p) => ({ deltas: p.x, heapMiB: round(p.y) })), slope: slope(toBytes(perDelta)) },
      perSession: { points: perSession.map((p) => ({ sessions: p.x, heapMiB: round(p.y) })), slope: slope(toBytes(perSession)) },
    });
    await memoryAt(scene, 'loaded', 'diag'); // the replays and retention done, in the processes `fresh` read

    // prices: each counted form in the checkout, three loops of 20 runs
    const prices = Object.fromEntries(Object.entries(PRICE_FORMS).map(([name, forms]) => [name, priceName(scene.checkout, forms)]));
    write('prices', { unit: 'ms of CPU per run', prices: { ...prices, 'spawn.sminos': { cpuMsPerRun: SMINOS_PRICE_S * 1_000, forms: {} } } });

  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover;
  if (!existsSync(join(o.out, 'prices.json'))) throw new Error('the diagnostics did not finish');

  // mainIdle and probeCost in a launch with the probe off: the probe's loop histogram wakes each process it runs in,
  // so main's idle CPU is read from outside with no probe in the tree; the profile is taken through main's own
  // inspector, after the stretch, so it costs the stretch nothing
  resetCheckout(o.checkout);
  const idle = await launchScene({ config: o.config, root: o.root, label: 'diag-idle', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, 'samples-idle.jsonl'), arm: 2, retention: true, probe: false });
  try {
    await buildLoad(idle, o);
    const probeOff = await idleStretch(idle);
    const profile = await mainProfile(idle.app, 30 * SEC);
    write('mainIdle', {
      unit: 'CPU s/min and wakeups/min from outside; profile: ms of self time, share of its length',
      window: 'the 60 s settle after the load is built, nothing streaming, in a launch with the probe off; the process list read once before it, so nothing inside it asks main anything',
      instrument: STRETCH_INSTRUMENT,
      valid: probeOff.valid,
      ...(probeOff.valid ? {} : { invalid: probeOff.reason }),
      main: probeOff.reading.main,
      profile: { window: 'the 30 s after that stretch', ...selfTimeTop(profile) },
    });
    write('probeCost', {
      unit: 'CPU s/min and wakeups/min, from outside',
      window: 'the 60 s settle after the load is built, nothing streaming: the main launch (probe on) against a launch with the probe off, one reading each, same build',
      instrument: STRETCH_INSTRUMENT,
      valid: probeOn!.valid && probeOff.valid,
      ...(probeOn!.valid && probeOff.valid ? {} : { invalid: [probeOn!.reason, probeOff.reason].filter(Boolean).join('; ') }),
      roles: probeCost(probeOn!.reading, probeOff.reading),
    });
  } finally {
    leftover = await idle.close();
  }
  if (leftover !== null) throw leftover;

  // followRelease in a launch of its own, the only one with the shortened grace, over the same checkout put back as it was
  resetCheckout(o.checkout);
  // the stored index's M4 readings (`storeReadings`): set here alone, so only e2e:load-diag's follow-release launch arms the
  // store's seam and the CPU hook and runs the step's store cycles and reopens
  const release = await launchScene({ config: o.config, root: o.root, label: 'diag-release', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, 'samples-followRelease.jsonl'), arm: 1, followReleaseMs: DIAG_FOLLOW_RELEASE_MS, indexEvict: true, storeReadings: true });
  try {
    await buildLoad(release, o);
    await sleep(60 * SEC); // a settle, as the main launch's
    // the memory point after the five ordinary cycles, before the eviction cycle, as it was read before that cycle existed
    await followRelease(release, write, () => memoryAt(release, 'after-follow-release', 'diag-release'), { storeReadings: true, memoryAround: (side) => memoryAt(release, `index-${side}`, 'diag-release') });
  } finally {
    leftover = await release.close();
  }
  if (leftover !== null) throw leftover;
  if (!existsSync(join(o.out, 'followRelease.json'))) throw new Error('the follow-release diagnostic did not finish');
}

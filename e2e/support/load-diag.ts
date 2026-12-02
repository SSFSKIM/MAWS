// The load scene's diagnostics (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1 and §2): replays
// on the built scene, outside every compared window, because attributing a cost perturbs it. Each writes its summary to
// test-results/load/diag/<name>.json, which the conditional milestones' entry checks read:
//
//   cadence     three times, 60 s with the shown session streaming alone, then 60 s with the two unshown ones too: the
//               difference in CPU seconds per minute, per process (M11)
//   timings     the probe's named timers, ms per second, over three replays of `stream` and of `stream.burst`, with each
//               replay's long tasks (count over 50 ms and total ms; M5b's reading) (M4, M5b, M7, M12)
//   appends     three times, a minute of `stream` with the stubs appending to their transcripts and a minute without: the
//               engine host's and mawsd's difference (M12). Both halves must play one replay (the same frames by kind,
//               images and tool writes, from the stubs' counts), or the contrast is refused
//   usage       three times, two idle minutes with main's usage poll and two with it off (the reader's test-only switch):
//               main's difference (M9)
//   switch      twenty tab switches, each split into Design §1's phases from a trace of the renderer with its sampled
//               stacks (test/support/load-trace.ts), the page's markdown timers, and the `session.events` round trip timed
//               apart after each switch; anything but twenty complete switches is refused (M18)
//   owners      each daemon's heap by owner, the retained size by class from a heap snapshot's dominator tree (M13)
//   retention   five minutes of deltas at burst rate into the shown session, the heap after GC against the deltas the
//               stub delivered (its counts) about every thousand; once the burst's result is written, forty sessions
//               opened (each hydrated in its own view) and closed (its tab gone), the heap every ten: retained bytes per
//               delta and per session as least-squares slopes (M4)
//   prices      each spawned form timed in three loops of 20 runs under /usr/bin/time -l, keyed as the probe counts it (M9)
//
// Only summaries leave: names of classes, functions, counters, phases and processes with sizes, times and counts, never
// strings, paths or contents (DL-12). Snapshots are deleted as they are read.
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { heapSummary } from '../../test/support/heap-summary';
import { probeDelta, windowMetrics, type StubCounts } from '../../test/support/load';
import { countsMoved, deliveredDeltas, replayMismatch, slope, type DiagCounts, type Moved } from '../../test/support/load-diag-math';
import { PRICE_FORMS, SMINOS_PRICE_S, priceName } from '../../test/support/load-prices';
import { switchParts, switchSpans, type TraceEvent } from '../../test/support/load-trace';
import { addressed } from './address';
import { invoke, value } from './c7-replay';
import { REPO_ROOT } from './launch';
import { median } from './load-page';
import type { LoadPages } from './load-pages';
import { RETENTION, buildLoad, engineIdOf, launchScene, retentionSession, type Scene, type SceneSession } from './load-scene';
import { probeLines, type LoadConfig } from './load-scratch';
import { menu } from './menu';
import { mainTabById } from './shell';
import { sidebarRow } from './sidebar';

const SEC = 1_000;
const SWITCHES = 20;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const round = (v: number, places = 3) => Math.round(v * 10 ** places) / 10 ** places;
const role = (scene: Scene, r: SceneSession['role']) => scene.sessions.find((s) => s.role === r)!;

/** The scene's outside readings: the diagnostics run on a measured scene, which has them. */
function samplerOf(scene: Scene): NonNullable<Scene['sampler']> {
  if (scene.sampler === null) throw new Error('the diagnostics need the outside readings of a measured scene');
  return scene.sampler;
}

/** The stubs' counts as the diagnostics read them (a counts file carries images beside the fields load.ts types). */
async function countsOf(scene: Scene): Promise<Map<string, DiagCounts[]>> {
  const all = await scene.stubs();
  return new Map([...all].map(([engine, list]) => [engine, list.map((c: StubCounts & { images?: number }) => ({ pid: c.pid, frames: c.frames, images: c.images ?? 0, toolWrites: c.toolWrites }))]));
}

/** Until every one of `engines`' directives has its result written (a directive's closing runs past its seconds). */
async function directivesEnded(scene: Scene, engines: readonly string[], timeoutMs = 60 * SEC): Promise<void> {
  const ended = (all: Map<string, StubCounts[]>) => engines.every((e) => (all.get(e) ?? []).flatMap((c) => c.directives).every((d) => d.endedAt !== null));
  const deadline = Date.now() + timeoutMs;
  while (!ended(await scene.stubs())) {
    if (Date.now() > deadline) throw new Error('a replay’s directives did not end');
    await sleep(SEC);
  }
}

/** CPU seconds per minute by process between `from` and `to`, from the sampler's readings. */
function cpuOf(scene: Scene, from: number, to: number): Record<string, number> {
  const metrics = windowMetrics(samplerOf(scene).samples.filter((s) => s.at >= from && s.at <= to));
  return Object.fromEntries(Object.entries(metrics).flatMap(([k, m]) => (k.startsWith('cpu.') && m.value !== null ? [[k.slice(4), m.value]] : [])));
}

/**
 * Three repeats of `a` then `b`, each `seconds` long: by process, the difference b - a in each repeat, its mean and
 * spread. `after` runs once each phase's reading is taken, told which phase it was.
 */
async function contrast(scene: Scene, seconds: number, a: () => Promise<unknown>, b: () => Promise<unknown>, after: (phase: 'a' | 'b') => Promise<unknown> = async () => {}) {
  const sampler = samplerOf(scene);
  const repeats: { a: Record<string, number>; b: Record<string, number>; diff: Record<string, number> }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const phase = async (start: () => Promise<unknown>, name: 'a' | 'b') => {
      await start();
      await sampler.now();
      const from = Date.now();
      await sleep(seconds * SEC);
      await sampler.now();
      const read = cpuOf(scene, from, Date.now());
      await after(name);
      return read;
    };
    const ra = await phase(a, 'a');
    const rb = await phase(b, 'b');
    repeats.push({ a: ra, b: rb, diff: Object.fromEntries(Object.keys({ ...ra, ...rb }).map((k) => [k, round((rb[k] ?? 0) - (ra[k] ?? 0))])) });
  }
  const keys = new Set(repeats.flatMap((r) => Object.keys(r.diff)));
  const mean = Object.fromEntries([...keys].map((k) => [k, round(repeats.reduce((sum, r) => sum + (r.diff[k] ?? 0), 0) / repeats.length)]));
  const spread = Object.fromEntries([...keys].map((k) => [k, round(Math.max(...repeats.map((r) => r.diff[k] ?? 0)) - Math.min(...repeats.map((r) => r.diff[k] ?? 0)))]));
  return { unit: 's/min', seconds, repeats, mean, spread };
}

/** The streamers' directives, each `seconds` long, sent together. */
async function stream(scene: Scene, roles: SceneSession['role'][], directive: string, seconds: number): Promise<void> {
  for (const r of roles) await scene.direct(role(scene, r), directive.replace('<s>', String(seconds)));
}

/** The probe's timers and the page's, ms per second over a replay, with the replay's long tasks. */
async function replay(scene: Scene, seconds: number, start: () => Promise<void>): Promise<{ timers: Record<string, number>; longTasks: { count: number; ms: number } }> {
  const before = (await scene.reader.counters()) ?? {};
  await scene.reader.longTasks(); // from here
  const from = Date.now();
  await start();
  await sleep(seconds * SEC + 2 * SEC);
  const to = Date.now();
  const after = (await scene.reader.counters()) ?? {};
  const longTasks = await scene.reader.longTasks(); // every entry is a task over 50 ms
  await sleep(1_500); // a probe period past the end, so each process's line covers it
  const delta = probeDelta(probeLines(scene.probeDir), from, to);
  const span = (to - from) / SEC;
  const timers: Record<string, number> = {};
  for (const [name, n] of Object.entries(delta.counters)) if (name.split(':')[1]!.startsWith('time.')) timers[name] = round(n / (delta.seconds || span));
  for (const [name, n] of Object.entries(after)) if (name.startsWith('time.')) timers[`renderer:${name}`] = round((n - (before[name] ?? 0)) / span);
  return { timers, longTasks: { count: longTasks.count, ms: Math.round(longTasks.ms) } };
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

/** The `session.events` round trip for a session, as the page's bridge makes it, in ms. */
const roundTrip = (page: Page, appSessionId: string): Promise<number> =>
  page.evaluate(async (id) => {
    const started = performance.now();
    await window.maws.invoke('session.events' as never, { appSessionId: id, afterSeq: null, limit: null } as never);
    return performance.now() - started;
  }, appSessionId);

export async function runDiagnostics(o: { config: LoadConfig; root: string; checkout: string; pages: LoadPages; out: string; driver: string }): Promise<void> {
  const scene = await launchScene({ config: o.config, root: o.root, label: 'diag', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, 'samples.jsonl'), arm: 0, retention: true });
  const write = (name: string, body: unknown) => writeFileSync(join(o.out, `${name}.json`), `${JSON.stringify({ driver: o.driver, ...((body as object) ?? {}) }, null, 2)}\n`);
  let leftover: unknown;
  try {
    await buildLoad(scene, o);
    const engineOf = new Map<string, string>();
    for (const s of scene.sessions) engineOf.set(s.id, await engineIdOf(scene.page, s.id));
    const streamers = (['shown', 'background', 'untabbed'] as const).map((r) => engineOf.get(role(scene, r).id)!);
    await sleep(60 * SEC); // a settle before the first replay

    // cadence: the shown session alone, then with the two unshown ones
    write('cadence', await contrast(
      scene,
      60,
      () => stream(scene, ['shown'], 'load:realistic:<s>', 60),
      () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>', 60),
      () => directivesEnded(scene, streamers),
    ));

    // attributed timings over three replays of `stream` and of `stream.burst`, each with its long tasks
    const timings: { stream: Awaited<ReturnType<typeof replay>>[]; burst: Awaited<ReturnType<typeof replay>>[] } = { stream: [], burst: [] };
    for (let i = 0; i < 3; i += 1) {
      timings.stream.push(await replay(scene, 60, () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>', 60)));
      await directivesEnded(scene, streamers);
      timings.burst.push(await replay(scene, 60, () => stream(scene, ['shown'], 'load:burst:<s>', 60)));
      await directivesEnded(scene, streamers);
    }
    write('timings', { unit: 'ms/s; long tasks: count over 50 ms and total ms per replay', ...timings });

    // appends: the summary and index chain, with the stubs appending and without; both halves one replay
    const moved: Record<'a' | 'b', Moved[]> = { a: [], b: [] };
    const mark: { at: Map<string, DiagCounts[]> } = { at: new Map() };
    const playing = (directive: string) => async () => {
      mark.at = await countsOf(scene);
      await stream(scene, ['shown', 'background', 'untabbed'], directive, 60);
    };
    const appends = await contrast(scene, 60, playing('load:realistic:<s>:noappend'), playing('load:realistic:<s>'), async (phase) => {
      await directivesEnded(scene, streamers);
      moved[phase].push(countsMoved(mark.at, await countsOf(scene), streamers));
    });
    const mismatches = moved.a.map((a, i) => replayMismatch(a, moved.b[i]!));
    write('appends', { ...appends, replays: { same: mismatches.every((m) => m.length === 0), mismatches } });
    if (mismatches.some((m) => m.length > 0)) throw new Error(`the appends contrast's halves played different replays: ${mismatches.flat().join('; ')}`);

    // usage: main's poll off, then on (the reader's test-only switch)
    const poll = (off: boolean) => scene.app.evaluate((_electron, value) => void ((globalThis as { __maws_e2eUsagePollOff?: boolean }).__maws_e2eUsagePollOff = value), off);
    const usage = await contrast(scene, 120, () => poll(true), () => poll(false));
    await poll(false);
    write('usage', usage);

    // switch: twenty switches between the shown session and a resumed one, traced with the sampler's stacks; the page's
    // markdown timers read around each, and the target's `session.events` round trip timed after it
    const resumed = scene.sessions.find((s) => s.role === 'resumed' && s.tab)!;
    const shownOne = role(scene, 'shown');
    const perSwitch: { clickMs: number; markdownMs: number; roundTripMs: number }[] = [];
    const events = await traced(scene.page, async () => {
      for (let i = 0; i < SWITCHES; i += 1) {
        const to = i % 2 === 0 ? resumed : shownOne;
        const before = (await scene.reader.counters()) ?? {};
        const clickMs = await scene.reader.clickToPaint(mainTabById(scene.page, `session:${to.address}`), `[data-region="main"] [data-composer="${to.address}"]`);
        const after = (await scene.reader.counters()) ?? {};
        const timer = (k: string) => (after[k] ?? 0) - (before[k] ?? 0);
        await sleep(1_500); // the switch's own work settled before the round trip is timed apart
        perSwitch.push({ clickMs, markdownMs: round(timer('time.markdown.pass') + timer('time.highlight')), roundTripMs: round(await roundTrip(scene.page, to.id)) });
        await scene.page.mouse.move(700, 20);
      }
    });
    const rendererPid = await scene.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId());
    const spans = switchSpans(events, rendererPid, SWITCHES);
    if (perSwitch.length !== SWITCHES) throw new Error(`${perSwitch.length} switches read of ${SWITCHES}`);
    const parts = switchParts(events, spans, rendererPid).map((p, i) => {
      const { markdownMs, roundTripMs } = perSwitch[i]!;
      return { ...p, markdownMs, roundTripMs, scriptRestMs: round(Math.max(0, p.scriptRestMs - markdownMs)) };
    });
    // Design §1's phases: the round trip (timed apart), validation and copy, reduce and derive, markdown, measurement
    // and layout, the composer's remount, query refetches; then paint, the rest of script, other work and the wait
    const PARTS = ['roundTripMs', 'validationMs', 'reduceMs', 'markdownMs', 'layoutMs', 'composerMs', 'queryMs', 'paintMs', 'scriptRestMs', 'otherMs', 'waitMs'] as const;
    const medians = Object.fromEntries([...PARTS, 'totalMs' as const].map((k) => [k, median(parts.map((p) => p[k]))]));
    const largest = PARTS.filter((k) => k !== 'waitMs').sort((a, b) => (medians[b] ?? 0) - (medians[a] ?? 0))[0]!;
    write('switch', { unit: 'ms per switch', switches: parts.length, clickMs: perSwitch.map((p) => p.clickMs), parts, medians, largest });

    // owners: each daemon's heap by owning class, from a snapshot each process writes on request
    const bundles = readdirSync(join(REPO_ROOT, 'out', 'main')).filter((name) => name.endsWith('.js')).map((name) => join(REPO_ROOT, 'out', 'main', name));
    const owners: Record<string, unknown> = {};
    for (const r of ['mawsd', 'engine-host', 'main'] as const) {
      writeFileSync(join(scene.probeDir, `snapshot-request-${r}`), '');
      const found: { path: string | null } = { path: null };
      await expect
        .poll(() => {
          found.path = readdirSync(scene.probeDir).filter((name) => name.startsWith(`${r}-`) && name.endsWith('.heapsnapshot')).map((name) => join(scene.probeDir, name))[0] ?? null;
          return found.path;
        }, { timeout: 180 * SEC, message: `${r}'s heap snapshot` })
        .not.toBeNull();
      owners[r] = await heapSummary(found.path!, { bundles, top: 30 });
    }
    write('owners', { unit: 'KiB', owners });

    // retention: deltas at burst rate into the shown session, the heap against the deltas the stub delivered
    const shownEngine = engineOf.get(shownOne.id)!;
    const burstOf = (all: Map<string, StubCounts[]>) => (all.get(shownEngine) ?? []).flatMap((c) => c.directives).find((d) => d.profile === 'burst' && d.seconds === 300) ?? null;
    await directivesEnded(scene, streamers);
    await scene.direct(shownOne, 'load:burst:300');
    await expect.poll(async () => burstOf(await scene.stubs()) !== null, { timeout: 30 * SEC, message: 'the retention burst started' }).toBe(true);
    const base = await countsOf(scene);
    const delivered = async () => deliveredDeltas(countsMoved(base, await countsOf(scene), [shownEngine]).frames);
    const perDelta: { x: number; y: number }[] = [{ x: 0, y: await scene.reader.heapAfterGc() }];
    const deltaEvery = (1_000 / 49) * SEC; // about a thousand deltas at burst rate
    for (let next = Date.now() + deltaEvery; burstOf(await scene.stubs())?.endedAt === null; next += deltaEvery) {
      await sleep(next - Date.now());
      const x = await delivered();
      perDelta.push({ x, y: await scene.reader.heapAfterGc() });
    }
    perDelta.push({ x: await delivered(), y: await scene.reader.heapAfterGc() }); // the burst's result written: its whole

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

    // prices: each counted form in the checkout, three loops of 20 runs
    const prices = Object.fromEntries(Object.entries(PRICE_FORMS).map(([name, forms]) => [name, priceName(scene.checkout, forms)]));
    write('prices', { unit: 'ms of CPU per run', prices: { ...prices, 'spawn.sminos': { cpuMsPerRun: SMINOS_PRICE_S * 1_000, forms: {} } } });
  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover;
  if (!existsSync(join(o.out, 'prices.json'))) throw new Error('the diagnostics did not finish');
}

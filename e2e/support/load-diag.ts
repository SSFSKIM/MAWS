// The load scene's diagnostics (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1 and §2): replays
// on the built scene, outside every compared window, because attributing a cost perturbs it. Each writes its summary to
// test-results/load/diag/<name>.json, which the conditional milestones' entry checks read:
//
//   cadence     three times, 60 s with the shown session streaming alone, then 60 s with the two unshown ones too: the
//               difference in CPU seconds per minute, per process (M11)
//   timings     the probe's named timers, ms per second, over three replays of `stream` and of `stream.burst` (M4, M5b,
//               M7, M12)
//   appends     three times, a minute of `stream` with the stubs appending to their transcripts and a minute without: the
//               engine host's and mawsd's difference (M12)
//   usage       three times, two idle minutes with main's usage poll and two with it off (the reader's test-only switch):
//               main's difference (M9)
//   switch      twenty tab switches timed apart from a trace of the renderer and the page's timers (M18)
//   owners      each daemon's heap by owner, the retained size by class from a heap snapshot's dominator tree (M13)
//   retention   five minutes of deltas at burst rate into the shown session, then forty sessions opened and closed in
//               tabs, the heap after GC every thousand deltas and every ten sessions: retained bytes per delta and per
//               session as least-squares slopes (M4)
//   prices      each spawned command form run 20 times under /usr/bin/time -l (M9)
//
// Only summaries leave: names of classes, functions, counters and processes with sizes, times and counts, never strings,
// paths or contents (DL-12). Snapshots are deleted as they are read.
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { heapSummary } from '../../test/support/heap-summary';
import { probeDelta, windowMetrics } from '../../test/support/load';
import { PRICE_FORMS, SMINOS_PRICE_S, priceForm } from '../../test/support/load-prices';
import { switchParts, type TraceEvent } from '../../test/support/load-trace';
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
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const round = (v: number, places = 3) => Math.round(v * 10 ** places) / 10 ** places;
const role = (scene: Scene, r: SceneSession['role']) => scene.sessions.find((s) => s.role === r)!;

/** CPU seconds per minute by process between `from` and `to`, from the sampler's readings. */
function cpuOf(scene: Scene, from: number, to: number): Record<string, number> {
  const metrics = windowMetrics(scene.sampler.samples.filter((s) => s.at >= from && s.at <= to));
  return Object.fromEntries(Object.entries(metrics).flatMap(([k, m]) => (k.startsWith('cpu.') && m.value !== null ? [[k.slice(4), m.value]] : [])));
}

/** Three repeats of `a` then `b`, each `seconds` long: by process, the difference b - a in each repeat, its mean and spread. */
async function contrast(scene: Scene, seconds: number, a: () => Promise<unknown>, b: () => Promise<unknown>, after: () => Promise<unknown> = async () => {}) {
  const repeats: { a: Record<string, number>; b: Record<string, number>; diff: Record<string, number> }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const phase = async (start: () => Promise<unknown>) => {
      await start();
      await scene.sampler.now();
      const from = Date.now();
      await sleep(seconds * SEC);
      await scene.sampler.now();
      const read = cpuOf(scene, from, Date.now());
      await after();
      return read;
    };
    const ra = await phase(a);
    const rb = await phase(b);
    repeats.push({ a: ra, b: rb, diff: Object.fromEntries(Object.keys({ ...ra, ...rb }).map((k) => [k, round((rb[k] ?? 0) - (ra[k] ?? 0))])) });
  }
  const keys = new Set(repeats.flatMap((r) => Object.keys(r.diff)));
  const mean = Object.fromEntries([...keys].map((k) => [k, round(repeats.reduce((sum, r) => sum + (r.diff[k] ?? 0), 0) / repeats.length)]));
  const spread = Object.fromEntries([...keys].map((k) => [k, round(Math.max(...repeats.map((r) => r.diff[k] ?? 0)) - Math.min(...repeats.map((r) => r.diff[k] ?? 0)))]));
  return { unit: 's/min', seconds, repeats, mean, spread };
}

/** The streamers' directives, each `seconds` long, sent together; answers when they should have ended. */
async function stream(scene: Scene, roles: SceneSession['role'][], directive: string, seconds: number): Promise<void> {
  for (const r of roles) await scene.direct(role(scene, r), directive.replace('<s>', String(seconds)));
}

/** The probe's timers and the page's, ms per second over a span. */
async function timersOver(scene: Scene, seconds: number, start: () => Promise<void>): Promise<Record<string, number>> {
  const before = (await scene.reader.counters()) ?? {};
  const from = Date.now();
  await start();
  await sleep(seconds * SEC + 2 * SEC);
  const to = Date.now();
  const after = (await scene.reader.counters()) ?? {};
  await sleep(1_500); // a probe period past the end, so each process's line covers it
  const delta = probeDelta(probeLines(scene.probeDir), from, to);
  const span = (to - from) / SEC;
  const out: Record<string, number> = {};
  for (const [name, n] of Object.entries(delta.counters)) if (name.split(':')[1]!.startsWith('time.')) out[name] = round(n / (delta.seconds || span));
  for (const [name, n] of Object.entries(after)) if (name.startsWith('time.')) out[`renderer:${name}`] = round((n - (before[name] ?? 0)) / span);
  return out;
}

const slope = (points: readonly { x: number; y: number }[]): number | null => {
  if (points.length < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return den === 0 ? null : points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / den;
};

/** A Chrome trace of the app window's renderer over `run`. */
async function traced(page: Page, run: () => Promise<void>): Promise<TraceEvent[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Tracing.start', { transferMode: 'ReturnAsStream', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8.execute', 'blink.user_timing', 'toplevel', '__metadata'] } } as never);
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

export async function runDiagnostics(o: { config: LoadConfig; root: string; checkout: string; pages: LoadPages; out: string; driver: string }): Promise<void> {
  const scene = await launchScene({ config: o.config, root: o.root, label: 'diag', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, 'samples.jsonl'), arm: 0, retention: true });
  const write = (name: string, body: unknown) => writeFileSync(join(o.out, `${name}.json`), `${JSON.stringify({ driver: o.driver, ...((body as object) ?? {}) }, null, 2)}\n`);
  let leftover: unknown;
  try {
    await buildLoad(scene, o);
    for (const s of scene.sessions) await engineIdOf(scene.page, s.id);
    await sleep(60 * SEC); // a settle before the first replay

    // cadence: the shown session alone, then with the two unshown ones
    write('cadence', await contrast(
      scene,
      60,
      () => stream(scene, ['shown'], 'load:realistic:<s>', 60),
      () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>', 60),
      () => sleep(3 * SEC),
    ));

    // attributed timings over three replays of `stream` and of `stream.burst`
    const timings: { stream: Record<string, number>[]; burst: Record<string, number>[] } = { stream: [], burst: [] };
    for (let i = 0; i < 3; i += 1) {
      timings.stream.push(await timersOver(scene, 60, () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>', 60)));
      timings.burst.push(await timersOver(scene, 60, () => stream(scene, ['shown'], 'load:burst:<s>', 60)));
    }
    write('timings', { unit: 'ms/s', ...timings });

    // appends: the summary and index chain, with the stubs appending and without
    write('appends', await contrast(
      scene,
      60,
      () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>:noappend', 60),
      () => stream(scene, ['shown', 'background', 'untabbed'], 'load:realistic:<s>', 60),
      () => sleep(3 * SEC),
    ));

    // usage: main's poll off, then on (the reader's test-only switch)
    const poll = (off: boolean) => scene.app.evaluate((_electron, value) => void ((globalThis as { __maws_e2eUsagePollOff?: boolean }).__maws_e2eUsagePollOff = value), off);
    const usage = await contrast(scene, 120, () => poll(true), () => poll(false));
    await poll(false);
    write('usage', usage);

    // switch: twenty switches between the shown session and a resumed one, traced
    const resumed = scene.sessions.find((s) => s.role === 'resumed' && s.tab)!;
    const shownOne = role(scene, 'shown');
    const perSwitch: { clickMs: number; timers: Record<string, number> }[] = [];
    const events = await traced(scene.page, async () => {
      for (let i = 0; i < 20; i += 1) {
        const to = i % 2 === 0 ? resumed : shownOne;
        const before = (await scene.reader.counters()) ?? {};
        const clickMs = await scene.reader.clickToPaint(mainTabById(scene.page, `session:${to.address}`), `[data-region="main"] [data-composer="${to.address}"]`);
        const after = (await scene.reader.counters()) ?? {};
        perSwitch.push({ clickMs, timers: Object.fromEntries(Object.entries(after).filter(([k]) => k.startsWith('time.')).map(([k, n]) => [k, round(n - (before[k] ?? 0))])) });
        await scene.page.mouse.move(700, 20);
        await sleep(1_500);
      }
    });
    const rendererPid = await scene.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId());
    const marks = events.filter((e) => e.pid === rendererPid && (e.name === 'load-switch-from' || e.name === 'load-switch-to')).sort((a, b) => a.ts - b.ts);
    const spans: { from: number; to: number }[] = [];
    for (let i = 0; i + 1 < marks.length; i += 1) if (marks[i]!.name === 'load-switch-from' && marks[i + 1]!.name === 'load-switch-to') spans.push({ from: marks[i]!.ts, to: marks[i + 1]!.ts });
    const parts = switchParts(events, spans, rendererPid).map((p, i) => {
      const t = perSwitch[i]?.timers ?? {};
      const markdownMs = round((t['time.markdown.pass'] ?? 0) + (t['time.highlight'] ?? 0));
      const storesMs = round((t['time.store.notify'] ?? 0) + (t['time.sessions.write'] ?? 0));
      return { ...p, markdownMs, storesMs, scriptRestMs: round(Math.max(0, p.scriptMs - markdownMs - storesMs)) };
    });
    const medians = Object.fromEntries(['totalMs', 'waitMs', 'layoutMs', 'paintMs', 'otherMs', 'markdownMs', 'storesMs', 'scriptRestMs'].map((k) => [k, median(parts.map((p) => (p as unknown as Record<string, number>)[k]!))]));
    const largest = Object.entries(medians).filter(([k]) => k !== 'totalMs').sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? null;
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

    // retention: deltas at burst rate into the shown session, then forty sessions opened and closed in tabs
    const perDelta: { x: number; y: number }[] = [];
    const deltasPerSecond = 49;
    await scene.direct(shownOne, 'load:burst:300');
    const burstFrom = Date.now();
    perDelta.push({ x: 0, y: await scene.reader.heapAfterGc() });
    for (let k = 1; (k * 1_000) / deltasPerSecond <= 300; k += 1) {
      await sleep(burstFrom + ((k * 1_000) / deltasPerSecond) * SEC - Date.now());
      perDelta.push({ x: k * 1_000, y: await scene.reader.heapAfterGc() });
    }
    await sleep(burstFrom + 303 * SEC - Date.now());
    const perSession: { x: number; y: number }[] = [{ x: 0, y: await scene.reader.heapAfterGc() }];
    let opened = 0;
    for (let f = 0; f < RETENTION.folders; f += 1) {
      for (let n = 0; n < RETENTION.perFolder; n += 1) {
        const engine = retentionSession(f, n);
        const id = value(await invoke(scene.page, 'session.list', {})).sessions.find((r) => r.engineSessionId === engine)?.appId;
        if (!id) throw new Error(`retention session ${f}.${n} was not indexed`);
        await expect(async () => {
          await (await sidebarRow(scene.page, { appSessionId: id })).click({ modifiers: ['Meta'], timeout: 2 * SEC });
          await expect(scene.page.locator('[data-region="main"] [data-transcript], [data-region="main"] [data-composer]').first()).toBeVisible({ timeout: 5 * SEC });
        }).toPass({ timeout: 60 * SEC });
        await sleep(500);
        await menu(scene.app, 'tab.close');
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

    // prices: each spawned form 20 times in the checkout
    const prices = Object.fromEntries(Object.entries(PRICE_FORMS).map(([form, argv]) => [form, priceForm(scene.checkout, argv, 20)]));
    write('prices', { unit: 'ms of CPU per run', prices: { ...prices, sminos: { runs: 0, cpuMsPerRun: SMINOS_PRICE_S * 1_000, realMsPerRun: null } } });
  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover;
  if (!existsSync(join(o.out, 'prices.json'))) throw new Error('the diagnostics did not finish');
}

// The load scene's windows and one arm (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): the
// windows played on a built scene with their edges read, and an arm's validity and numbers assembled from them, and
// what the arm does about the machine's other work: its waits for quiet and its retake of a loud stream.burst (DL-65).
// e2e/support/load-scene.ts launches and builds the scene; e2e/load.spec.ts runs one arm, or three for an A/B/A.
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type Page } from '@playwright/test';
import { slugOf } from '../../src/engine-host/fs/paths';
import { LIST_MS, WATCH_GRACE_MS } from '../../src/shared/files/timing';
import { BURST_FENCE_LAST_LINE, PROFILE_FIXTURE, expectedFrames, readProfiles } from '../../test/support/load-profile.mjs';
import {
  armWindows,
  burstCheck,
  countReadings,
  h0Unmatched,
  unheldOwners,
  checksPanelHolds,
  countEdge,
  armMinutes,
  cpuVoid,
  loadVoid,
  longTasksIn,
  outsideCores,
  paintedInTake,
  peakLoad,
  quietCores,
  retakeOf,
  spareMs,
  waitBoundMs,
  waitForQuiet,
  probeCheck,
  probeDelta,
  probeGaps,
  probeRolesOf,
  drainedCounts,
  promptAskCheck,
  samplesIn,
  shownCheck,
  surfacesCheck,
  transcriptCheck,
  windowMetrics,
  windowStreamCheck,
  type Arm,
  type LoadConfig,
  type Metric,
  type PlannedWindow,
  type QuietWait,
  type Sample,
  type SceneSessions,
  type SentDirective,
  type SetAside,
  type StatusSent,
  type StubCounts,
  type Validity,
} from '../../test/support/load';
import { TEST_FIXTURE_DIR } from '../../test/support/fixtures';
import type { LoadPages } from './load-pages';
import { median, p95 } from './load-page';
import { collectionPass } from './load-collect';
import { buildLoad, engineIdOf, launchScene, wayTo, type Scene, type SceneSession } from './load-scene';
import { probeLines, stubStarts } from './load-scratch';
import { backToTabs, openSurface, sideColumn } from './shell';

const SEC = 1_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// ---- the windows -----------------------------------------------------------------------------------------------------

interface WindowRun {
  name: string;
  record: boolean; // false: played only to age the scene for a repeat's later windows
  from: number; // the clock's start: the window's own state set and, in a stream window, every directive observed started
  to: number; // the clock's end
  heapMiB: number | null; // sampled readings: the measured scene's only
  longTasks: { count: number; ms: number } | null; // the tasks that started inside the clock; null: not read, or the page dropped some
  frames: number[];
  switches: number[];
  renderer: Record<string, number> | null; // the page probe's counts over the window
  gauges: Record<string, number> | null; // the page probe's gauges at its end edge (perf-under-load M7: the holds by owner)
  idle: string[]; // the sessions idle throughout it
  streams: { id: string; sent: SentDirective[]; before: StubCounts[]; atEnd: StubCounts[]; closed: StubCounts[] }[]; // each streamer's counts at the two edges, and once its directives closed
}

interface WindowHooks {
  shownReadings: { at: number; shown: string[] }[];
  switchSpans: { from: number; to: number }[];
  streamFrom: { at: number | null };
  transcriptBefore: Map<string, number>;
  burst: { painted: boolean; written: boolean } | null;
  checkHolds: boolean; // whether this arm checks the panel's holds before the collapse (`checksPanelHolds`)
  panelUnheld: string[] | null; // the panel owners holding nothing just before the side column hid; null: not checked
  quiet: Quiet | null; // what the arm does about the machine's other work (DL-65); null: nothing (the counted scene)
}

/** What an arm does about the machine's other work (DL-65): its spare, what it spent of it, and what it did. */
interface Quiet {
  spare(): number;
  spend(ms: number): void;
  waits: QuietWait[];
  setAside: { run: WindowRun; take: number; cores: number }[]; // takes other work made loud, played again
  why: Map<string, string>; // a window whose loud take was not played again: why not
}

/**
 * Waits up to `boundMs` for quiet before `before`, spends what it waited, and keeps the wait when other work was over the
 * limit in it. A wait for the readings to cover their minute (the meter's first minute after `since`) is spent, not kept:
 * it is not other work.
 */
async function waitQuiet(q: Quiet, before: string, read: () => number | null, boundMs: number, take?: number): Promise<void> {
  if (boundMs <= 0) return;
  const at = Date.now();
  const waited = await waitForQuiet(read, { boundMs, sleep });
  q.spend(waited.ms);
  if (waited.loud) q.waits.push({ before, ...(take === undefined ? {} : { take }), at, ms: waited.ms, boundMs, cores: waited.cores, after: waited.after, quiet: waited.quiet });
}

// perf-under-load M7, review round 1 (board 951): before the side column hides, each panel surface the scene built is
// shown in turn and must hold something by the gauges, so `holds.panel` reading 0 after means the holds were given back,
// not never taken. Source control is not in the scene. Files is shown last: the tool in view as the column hides.
const HELD_BEFORE_COLLAPSE: readonly { owner: string; show(page: Page): Promise<void> }[] = [
  { owner: 'viewer', show: (page) => sideColumn(page).locator('[data-side-strip]').getByRole('tab', { name: 'ids.ts', exact: true }).click() },
  { owner: 'review', show: (page) => openSurface(page, 'Review') },
  { owner: 'files', show: (page) => openSurface(page, 'Files') },
];

// The side column hidden, then the hidden steady state waited for: a released watch is kept for the Files store's grace
// and listed every period meanwhile (DL-48). That tail is the walk into the state, not the state, so it stays outside
// the window's clock, in both arms alike.
async function collapsePanel(page: Page): Promise<void> {
  await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).click();
  await sleep(WATCH_GRACE_MS + LIST_MS);
}

const STREAM_WINDOWS = new Set(['stream', 'stream.burst', 'stream.board', 'stream.window-hidden']);

const directivesOf = (counts: Map<string, StubCounts[]>, s: SceneSession) => (counts.get(engineIds.get(s.id)!) ?? []).flatMap((c) => c.directives);

/**
 * Plays `windows` on a built scene. Each window's own state is set before its clock starts. A stream window's streamers
 * (Design §1: the shown, background and untabbed sessions `realistic`; in `stream.burst` the shown session's burst alone)
 * are each sent a directive the window's length, and the clock starts once the stubs say all have started, so no window
 * inherits a turn queued behind another. The stubs' counts are read at the start edge (before the directives are sent),
 * first thing at the end edge, and again once each directive has closed (a round under way finishes, then the result);
 * windowStreamCheck holds the three apart. A take other work made loud is set aside and played again where retakeOf
 * allows (DL-65); `runs` holds the kept takes, and `hooks.quiet` the ones set aside.
 */
export async function playWindows(scene: Scene, windows: readonly PlannedWindow[], hooks: WindowHooks): Promise<WindowRun[]> {
  const { page, app } = scene;
  const runs: WindowRun[] = [];
  const s = (role: SceneSession['role']) => scene.sessions.find((x) => x.role === role)!;
  const win = await app.browserWindow(page);
  let counters = await scene.reader.counters();

  // which session is drawn now: the active tab's while the document is visible
  const sessionOfTab = new Map(scene.sessions.map((x) => [`session:${x.address}`, x.id as string]));
  const watchShown = (until: number) =>
    (async () => {
      while (Date.now() < until) {
        const at = Date.now();
        const read = await page.evaluate(() => ({ tab: document.querySelector('[data-chrome-tabs] [role="tab"][aria-selected="true"]')?.getAttribute('data-tab-id') ?? null, visible: document.visibilityState === 'visible' })).catch(() => null);
        const id = read?.tab ? sessionOfTab.get(read.tab) : undefined;
        hooks.shownReadings.push({ at, shown: read?.visible && id ? [id] : [] });
        await sleep(SEC - (Date.now() - at));
      }
    })();
  // a session switch: timed click to paint in the measured scene, a plain click in the counted one
  const switchTo = async (target: SceneSession): Promise<number | null> => {
    const way = await wayTo(page, target);
    const done = `[data-region="main"] [data-composer="${target.address}"]`;
    if (scene.measured) return scene.reader.clickToPaint(way, done);
    await way.click();
    await expect(page.locator(done)).toBeVisible({ timeout: 10 * SEC });
    return null;
  };

  for (const w of windows) {
    scene.label.window = w.record ? w.name : null;
    // the window's own state, before its clock
    if (w.name === 'floor') await hidePanels(page);
    if (w.name === 'idle.panel-hidden' && !hooks.checkHolds) await collapsePanel(page);
    if (w.name === 'idle.panel-hidden' && hooks.checkHolds) {
      hooks.panelUnheld = [];
      for (const { owner, show } of HELD_BEFORE_COLLAPSE) {
        await show(page);
        const heldBy = Date.now() + 10 * SEC;
        let gauges = await scene.reader.gauges();
        while (gauges !== null && unheldOwners(gauges, [owner]).length > 0 && Date.now() < heldBy) {
          await sleep(250);
          gauges = await scene.reader.gauges();
        }
        hooks.panelUnheld.push(...unheldOwners(gauges, [owner])); // no gauges on the head build is no holds
      }
      await collapsePanel(page);
    }
    if (w.name === 'stream.board') {
      await page.locator('[data-region="sidebar"] [data-fleet-row]').click();
      await page.locator('[data-toolbar] [data-fleet-bar]').getByRole('button', { name: /^Tasks/ }).click();
      await expect(page.locator('[data-region="page"][data-destination="taskBoard"] [data-task-list]')).toBeVisible({ timeout: 30 * SEC });
    }
    if (w.name === 'stream.window-hidden') {
      await win.evaluate((bw) => bw.hide());
      await expect.poll(() => win.evaluate((bw) => bw.isVisible())).toBe(false);
    }

    const streamers = !STREAM_WINDOWS.has(w.name) ? [] : w.name === 'stream.burst' ? [{ x: s('shown'), profile: 'burst' }] : [{ x: s('shown'), profile: 'realistic' }, { x: s('background'), profile: 'realistic' }, { x: s('untabbed'), profile: 'realistic' }];
    const open = (counts: Map<string, StubCounts[]>) => streamers.some(({ x }) => directivesOf(counts, x).some((d) => d.endedAt === null));
    // DL-65: a recorded window of a measured arm waits for quiet before a take where waitBoundMs allows (stream.burst
    // alone), and a take other work made loud is set aside and the window played again where retakeOf allows. The
    // window's own state stays set across its takes; only its clock, directives and edges are played again.
    const q = w.record && scene.sampler !== null ? hooks.quiet : null;
    const quietNow = () => quietCores(scene.sampler!.samples, Date.now());
    let waitMs = q === null ? 0 : waitBoundMs(w.name, q.spare());
    for (let take = 1; ; take++) {
      if (q !== null) await waitQuiet(q, w.name, quietNow, waitMs, take);
      const takeStart = Date.now();
      // the burst check reads this take alone: what the transcript gains and the rows its view mounts from here (DL-65)
      const burstFrom: BurstFrom | null = w.name === 'stream.burst' ? { bytes: transcriptBytes(scene, s('shown')), rows: (await transcriptRows(scene, s('shown'))).mounted } : null;
      const before = await scene.stubs();
      let from = Date.now();
      if (streamers.length > 0) {
        for (const { x } of streamers) if (!hooks.transcriptBefore.has(x.id)) hooks.transcriptBefore.set(x.id, transcriptBytes(scene, x));
        for (const { x, profile } of streamers) await scene.direct(x, `load:${profile}:${w.seconds}`);
        const startedBy = Date.now() + 30 * SEC;
        const started = (now: Map<string, StubCounts[]>) => streamers.map(({ x }) => directivesOf(now, x).filter((d) => !directivesOf(before, x).some((b) => b.startedAt === d.startedAt)).at(0)?.startedAt ?? null);
        for (;;) {
          const at = started(await scene.stubs());
          if (at.every((t) => t !== null)) {
            from = Math.max(...(at as number[]));
            break;
          }
          if (Date.now() > startedBy) throw new Error(`the ${w.name} window's directives did not start: ${streamers.filter((_, i) => at[i] === null).map(({ x }) => x.role).join(', ')}`);
          await sleep(250);
        }
        hooks.streamFrom.at ??= from;
      }
      // the clock's start, and a sample. The long tasks are chosen by their start time at the end edge, so one the first
      // streamed batch causes before this line runs is the window's, and the window's own setup is not its jank.
      await scene.sampler?.now();
      const end = from + w.seconds * SEC;
      const frames: number[] = [];
      const switches: number[] = [];
      const watching = streamers.length > 0 ? watchShown(end) : Promise.resolve();
      if (w.name === 'stream') {
        // 10 s of frames (measured), then a switch to the idle tab and back every 60 s
        if (scene.measured) {
          await sleep(15 * SEC);
          frames.push(...(await scene.reader.frames(10 * SEC)));
        }
        const idleTab = scene.sessions.find((x) => x.tab && x.role === 'idle') ?? scene.sessions.find((x) => x.tab && x.role === 'resumed')!;
        for (let at = from + 30 * SEC; at + 10 * SEC < end; at += 60 * SEC) {
          await sleep(at - Date.now());
          const started = Date.now();
          for (const target of [idleTab, s('shown')]) {
            const ms = await switchTo(target);
            if (ms !== null) switches.push(ms);
          }
          hooks.switchSpans.push({ from: started - 200, to: Date.now() + 200 });
          await page.mouse.move(700, 20);
        }
      }
      if (w.name === 'stream.burst' && scene.measured) frames.push(...(await scene.reader.frames(Math.max(1, w.seconds - 3) * SEC)));
      await sleep(end - Date.now());
      // the window's last sample, then the clock's end, so the sample falls inside the clock (a window reads only those)
      await scene.sampler?.now();
      const to = Date.now();
      // the end edge: the stubs' counts first, then the page's counts; measured, its long tasks and the heap after a forced GC
      const atEnd = await scene.stubs();
      await watching;
      const now = await scene.reader.counters();
      const renderer = now === null ? null : Object.fromEntries(Object.entries(now).map(([k, n]) => [k, n - (counters?.[k] ?? 0)]));
      counters = now;
      const gauges = await scene.reader.gauges();
      const longTasks = scene.measured ? longTasksIn(await scene.reader.longTasks(), from, to) : null;
      const heapMiB = scene.measured ? await scene.reader.heapAfterGc() : null;

      // each directive's close: a reading apart from the edge's
      let closed = atEnd;
      if (streamers.length > 0) {
        const closedBy = Date.now() + 60 * SEC;
        while (open(closed) && Date.now() < closedBy) {
          await sleep(500);
          closed = await scene.stubs();
        }
      }
      if (burstFrom !== null) hooks.burst = await burstSeen(scene, s('shown'), burstFrom);
      const streaming = new Set(streamers.map(({ x }) => x.id as string));
      const run: WindowRun = {
        name: w.name,
        record: w.record,
        from,
        to,
        heapMiB,
        longTasks,
        frames,
        switches,
        renderer,
        gauges,
        idle: scene.sessions.map((x) => x.id as string).filter((id) => !streaming.has(id)),
        streams: streamers.map(({ x, profile }) => {
          const engine = engineIds.get(x.id)!;
          return { id: x.id, sent: [{ profile, seconds: w.seconds }], before: before.get(engine) ?? [], atEnd: atEnd.get(engine) ?? [], closed: closed.get(engine) ?? [] };
        }),
      };
      if (q === null) {
        runs.push(run);
        break;
      }
      // the arm's plan holds one take; retakeOf charges the spare for one more, and the one set aside is spent as it ran
      const cores = outsideCores(samplesIn(scene.sampler!.samples, from, to));
      const decision = retakeOf({ window: w.name, seconds: w.seconds, takes: take, cores, closed: !open(closed), spareMs: q.spare() });
      if (!decision.retake) {
        if (decision.why !== null) q.why.set(w.name, decision.why);
        runs.push(run);
        break;
      }
      q.spend(Date.now() - takeStart);
      q.setAside.push({ run, take, cores: cores! });
      waitMs = decision.waitMs;
    }
    // undo what the window did
    if (w.name === 'idle.panel-hidden') await openSurface(page, 'Browser');
    if (w.name === 'stream.board') await backToTabs(page);
    if (w.name === 'stream.window-hidden') {
      await win.evaluate((bw) => bw.show());
      await expect.poll(() => win.evaluate((bw) => bw.isVisible())).toBe(true);
    }
  }
  scene.label.window = null;
  return runs;
}

/** A take's start, for its burst check (DL-65): the shown session's transcript size and the rows its view had mounted. */
interface BurstFrom {
  bytes: number;
  rows: string[];
}

/** The rows the shown session's own transcript view (the scroller beside its composer) has mounted, and those holding the fence's last line. */
const transcriptRows = (scene: Scene, s: SceneSession) =>
  scene.page.evaluate(
    ([address, line]) => {
      const composer = document.querySelector(`[data-region="main"] [data-composer="${address}"]`);
      for (let el = composer?.parentElement ?? null; el; el = el.parentElement) {
        const scroller = el.querySelector('[data-transcript-scroller]');
        if (!scroller) continue;
        const rows = Array.from(scroller.querySelectorAll('[data-row-id]'));
        const id = (row: Element) => row.getAttribute('data-row-id') ?? '';
        return { mounted: rows.map(id), withLine: rows.filter((row) => (row.textContent ?? '').includes(line)).map(id) };
      }
      return { mounted: [], withLine: [] };
    },
    [s.address, BURST_FENCE_LAST_LINE] as const,
  );

/**
 * The burst's last line where the person would see it and where the engine wrote it, for this take alone (DL-65): in a row
 * of the shown session's own transcript view that was not mounted when the take began (paintedInTake; within 5 s of the
 * burst's close, which follows its last delta), and in what its transcript file gained since the take began. A take set
 * aside before a retake leaves its fence in both, so neither counts for the retake.
 */
async function burstSeen(scene: Scene, s: SceneSession, from: BurstFrom): Promise<{ painted: boolean; written: boolean }> {
  const inView = async () => paintedInTake(await transcriptRows(scene, s), from.rows);
  const by = Date.now() + 5 * SEC;
  let painted = await inView();
  while (!painted && Date.now() < by) {
    await sleep(250);
    painted = await inView();
  }
  const path = transcriptPathOf(scene, s);
  let written = false;
  if (path !== null && existsSync(path)) {
    const size = statSync(path).size;
    const fd = openSync(path, 'r');
    try {
      const tail = Buffer.alloc(Math.max(0, Math.min(size - from.bytes, 4 * 1_048_576)));
      readSync(fd, tail, 0, tail.length, size - tail.length);
      written = tail.toString('utf8').includes(BURST_FENCE_LAST_LINE);
    } finally {
      closeSync(fd);
    }
  }
  return { painted, written };
}

async function hidePanels(page: Page): Promise<void> {
  const hide = sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true });
  if (await hide.count()) await hide.click();
}

/** A session's transcript's size on disk, or 0 before it has one. */
function transcriptBytes(scene: Scene, s: SceneSession): number {
  const path = transcriptPathOf(scene, s);
  return path !== null && existsSync(path) ? statSync(path).size : 0;
}

const engineIds = new Map<string, string>();
function transcriptPathOf(scene: Scene, s: SceneSession): string | null {
  const engine = engineIds.get(s.id);
  return engine === undefined ? null : join(scene.configHome, 'projects', slugOf(scene.checkout), `${engine}.jsonl`);
}

/** The index's recorded size of a session's transcript (its own table, read only). */
function indexedBytes(scene: Scene, s: SceneSession): number | null {
  const db = new DatabaseSync(join(scene.userData, 'index.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT transcript_size AS size FROM sessions WHERE app_id = ?').get(s.id) as { size: number | null } | undefined;
    return row?.size ?? null;
  } finally {
    db.close();
  }
}

// ---- one arm ---------------------------------------------------------------------------------------------------------

export interface ArmInput {
  config: LoadConfig;
  order: number;
  build: Arm['build'];
  product: string;
  tree?: string; // the product's source tree (DL-67)
  driver: string;
  buildRoot?: string;
  probeOff?: string; // set: launch with the probe switched off, for this reason (probeOffReason, DL-54)
  root: string;
  checkout: string;
  pages: LoadPages;
  out: string;
  // an A/B/A arm's waits and retakes for the machine's other work (DL-65, waitsForQuiet): the test's deadline, the arms
  // after this one (each planned at armMinutes), and the machine meter the wait before its launch reads from `since`, past
  // the instrument's own work before the arm; absent, none
  quiet?: { deadline: number; armsAfter: number; meter: readonly Sample[]; since: number };
}

export interface ArmResult {
  arm: Arm;
  host: { at: number; load1: number }[];
  readings: Record<string, Record<string, number | null>>;
  statuses: Record<string, StatusSent[]>; // each window's statuses of the sessions idle throughout it
}

/** One arm: the scene launched and built, its windows played, its validity and numbers assembled, its processes ended. */
export async function runArm(o: ArmInput): Promise<ArmResult> {
  const probeMs = o.config.mode === 'counted' ? 1_000 : 5_000;
  // DL-65: the arm's spare is what the test's deadline leaves past every arm's planned length; it waits for quiet before
  // its launch, which moves no reading, for as long as the spare allows
  const armStart = Date.now();
  let spent = 0;
  const quiet: Quiet | null =
    o.quiet === undefined
      ? null
      : { spare: () => spareMs({ deadline: o.quiet!.deadline, armStart, spentMs: spent, armMs: armMinutes(o.config.windows) * 60 * SEC, armsAfter: o.quiet!.armsAfter }), spend: (ms) => void (spent += ms), waits: [], setAside: [], why: new Map() };
  if (quiet !== null) await waitQuiet(quiet, 'launch', () => quietCores(o.quiet!.meter, Date.now(), o.quiet!.since), waitBoundMs('launch', quiet.spare()));
  const scene = await launchScene({ config: o.config, root: o.root, label: `arm-${o.order}`, ...(o.buildRoot === undefined ? {} : { buildRoot: o.buildRoot }), checkout: o.checkout, pages: o.pages, probeMs, ...(o.probeOff !== undefined && { probe: false }), samples: join(o.out, 'samples.jsonl'), arm: o.order });
  let leftover: unknown;
  let result: ArmResult;
  try {
    const hooks: WindowHooks = { shownReadings: [], switchSpans: [], streamFrom: { at: null }, transcriptBefore: new Map(), burst: null, checkHolds: checksPanelHolds(o.config.mode, o.build), panelUnheld: null, quiet };
    const started = Date.now();
    const runs = await playWindows(scene, o.config.windows.filter((w) => w.name === 'floor'), hooks);
    // DL-65: and before its build, which starts the clock `settle` to `stream` are read on, so no wait inside it moves them
    if (quiet !== null && scene.sampler !== null) await waitQuiet(quiet, 'build', () => quietCores(scene.sampler!.samples, Date.now()), waitBoundMs('build', quiet.spare()));
    await buildLoad(scene, o);
    for (const s of scene.sessions) engineIds.set(s.id, await engineIdOf(scene.page, s.id));
    runs.push(...(await playWindows(scene, o.config.windows.filter((w) => w.name !== 'floor'), hooks)));
    // DL-67: `cool`'s collection pass, right after its end edge, and the sample after it: the rows P-mem and P-heap compare
    const collected = scene.measured && runs.some((r) => r.name === 'cool' && r.record) ? await collectionPass(scene) : null;

    // a probe period past the streams' last frame, then the stubs' last counts, read once the prompt asks they hold are
    // drained (each answered; board 951: an ask that fires during the wait is given its answer, drainedCounts), and the
    // host's last line
    const countsOf = (all: Map<string, StubCounts[]>, x: SceneSession) => all.get(engineIds.get(x.id)!) ?? [];
    const drained = (all: Map<string, StubCounts[]>) => scene.sessions.every((x) => countsOf(all, x).reduce((n, c) => n + c.prompts.asked - c.prompts.answered, 0) === 0);
    await sleep(probeMs * 2 + 2 * SEC);
    const counts = await drainedCounts(() => scene.stubs(), drained, { byMs: 15 * SEC, pauseMs: 500, sleep });
    const lines = probeLines(scene.probeDir);
    const linesAt = Date.now();
    // a single run's build has the probe; an A/B/A's arms are launched without it (DL-54), and a base before it has none
    const probe = o.probeOff === undefined && (o.build === 'head' || lines.length > 0);
    const streaming = ['shown', 'background', 'untabbed'].map((role) => scene.sessions.find((x) => x.role === role)!);
    const sessions: SceneSessions = { shown: streaming[0]!.id, unshown: [streaming[1]!.id, streaming[2]!.id], streaming: streaming.map((x) => x.id), live: scene.sessions.map((x) => x.id) };

    // validity: what the outside can see on any build, and on a build with the probe, the probe's own sources
    const profiles = readProfiles(join(TEST_FIXTURE_DIR, PROFILE_FIXTURE));
    const expected = (d: StubCounts['directives'][number]) => expectedFrames(profiles, d.profile, d.endedAt === null ? d.playedSeconds : d.seconds, { complete: d.endedAt !== null });
    const starts = new Map(stubStarts(scene.startsFile).map((x) => [x.launch, x.at]));
    const liveSeconds = (list: readonly StubCounts[]): number | null => (list.some((c) => !starts.has(c.launch)) ? null : Math.round(list.reduce((sum, c) => sum + Math.max(0, c.at - starts.get(c.launch)!) / SEC, 0)));
    const validity: Validity[] = [surfacesCheck(scene.facts)];
    if (hooks.panelUnheld !== null) validity.push({ check: 'panel holds before the collapse', ok: hooks.panelUnheld.length === 0, detail: hooks.panelUnheld.length === 0 ? 'held' : `${hooks.panelUnheld.join(', ')} held nothing before the side column hid` });
    for (const run of runs.filter((r) => r.streams.length > 0)) validity.push({ ...windowStreamCheck(run, run.streams, expected), check: `streams in ${run.name}` });
    if (hooks.streamFrom.at !== null) {
      const indexedAt = Date.now() + 15 * SEC;
      const facts = () => streaming.map((x) => ({ id: x.id, before: hooks.transcriptBefore.get(x.id) ?? 0, after: transcriptBytes(scene, x), indexed: indexedBytes(scene, x) }));
      while (Date.now() < indexedAt && facts().some((f) => f.indexed === null || f.indexed < f.after)) await sleep(500);
      validity.push(transcriptCheck(facts()));
      const stream = runs.find((r) => r.name === 'stream');
      if (stream) validity.push(shownCheck(hooks.shownReadings, { shown: sessions.shown, unshown: sessions.unshown, from: stream.from, to: stream.to, switches: hooks.switchSpans }));
      if (runs.some((r) => r.name === 'stream.burst')) validity.push(burstCheck(hooks.burst ?? { painted: false, written: false }));
    }
    validity.push(promptAskCheck(scene.sessions.map((x) => ({ id: x.id, counts: countsOf(counts, x), liveSeconds: liveSeconds(countsOf(counts, x)) }))));
    const recorded = runs.filter((r) => r.record);
    // Each window's counts start from the first line every role wrote at or after its clock's start (countEdge), so a
    // command its setup ran (the side column's last listing before it hid) is not counted in it. With no such line the
    // clock's start stands, and probeGaps, judged on the clock, says which role is missing.
    const countFrom = (r: WindowRun) => countEdge(lines, r.from, probeRolesOf(r.name)) ?? r.from;
    const gapsOf = (r: WindowRun) => probeGaps(lines, r.from, r.to, probeRolesOf(r.name), probeMs);
    if (probe) validity.push(probeCheck(recorded.map((r) => ({ name: r.name, gaps: gapsOf(r) })), recorded.every((r) => r.renderer !== null)));

    // the numbers, window by window
    const readings: Record<string, Record<string, number | null>> = {};
    const statuses: Record<string, StatusSent[]> = {};
    const windows: Record<string, { metrics: Record<string, Metric>; load: string | null }> = {};
    for (const run of recorded) {
      const inWindow = scene.sampler ? samplesIn(scene.sampler.samples, run.from, run.to) : [];
      const metrics: Record<string, Metric> = scene.sampler ? { ...windowMetrics(inWindow) } : {};
      if (scene.sampler) {
        // DL-44: the machine's other work, which voids the window, and its 1-minute load, a column only
        metrics['machine.outside'] = { value: outsideCores(inWindow), unit: 'cores' };
        metrics['machine.load1'] = { value: peakLoad(scene.sampler.host, run.from, run.to), unit: 'load' };
      }
      if (run.heapMiB !== null) metrics['heap.renderer'] = { value: Math.round(run.heapMiB * 100) / 100, unit: 'MiB' };
      if (run.name === 'cool' && collected !== null) Object.assign(metrics, collected.metrics);
      if (scene.measured) {
        // null when the page dropped a task that may have been the window's: unknown, never a low count
        metrics['longtasks.count'] = { value: run.longTasks?.count ?? null, unit: 'count' };
        metrics['longtasks.ms'] = { value: run.longTasks === null ? null : Math.round(run.longTasks.ms), unit: 'ms' };
      }
      if (run.frames.length > 0) metrics['frame.p95'] = { value: p95(run.frames), unit: 'ms' };
      if (run.switches.length > 0) metrics['switch.median'] = { value: median(run.switches), unit: 'ms' };
      if (probe) {
        const delta = probeDelta(lines, countFrom(run), run.to);
        const counted = countReadings({ counters: delta.counters, bytes: delta.bytes, statuses: delta.statuses, renderer: run.renderer, gauges: run.gauges, seconds: delta.seconds || (run.to - countFrom(run)) / SEC, sessions, idle: run.idle, gaps: gapsOf(run), roots: 1 });
        Object.assign(metrics, counted.metrics);
        readings[run.name] = counted.readings;
        statuses[run.name] = delta.statuses.filter((status) => run.idle.includes(status.session));
        // perf-under-load M19: the file events mawsd's git watcher missed from the arm's start to this window's end, which
        // decide its git status bound (gitStatusCheck); unknown, never zero, where a role's probe is missing
        readings[run.name]['git.missed.run'] = gapsOf(run).length > 0 ? null : (probeDelta(lines, started - 1, run.to).counters['mawsd:git.missed'] ?? 0);
        // the daemons' heap and loop delay are sampled readings: the measured scene's only
        for (const role of scene.measured ? new Set(lines.map((l) => l.role)) : []) {
          const own = lines.filter((l) => l.role === role && l.at >= run.from && l.at <= run.to);
          if (own.length === 0) continue;
          metrics[`heap.${role}`] = { value: Math.round((own.at(-1)!.mem.heapUsed / 1_048_576) * 100) / 100, unit: 'MiB' };
          metrics[`loop.p99.${role}`] = { value: Math.max(...own.map((l) => l.loop.p99)), unit: 'ms' };
        }
      }
      // DL-65: in an A/B/A, a window still loud says what the arm did about it, the take it set aside or why it played
      // none again; an arm that waits for nothing (a single run) reads as it always did
      const setAside = (quiet?.setAside ?? []).filter((x) => x.run.name === run.name).map((x) => x.cores);
      const load = quiet === null ? cpuVoid(inWindow) : loadVoid(outsideCores(inWindow), { setAside, why: quiet.why.get(run.name) ?? null });
      windows[run.name] = { metrics, load: scene.sampler ? load : null };
    }
    if (probe && hooks.streamFrom.at !== null && readings.stream) {
      // H0 over the run, the host drained: its stream rows by session at its last line, against what each stub wrote
      const received: Record<string, number> = {};
      const end = probeDelta(lines, started - 1, linesAt);
      for (const x of streaming) received[x.id] = end.counters[`engine-host:frames.in.stream_event#${x.id}`] ?? 0;
      const written: Record<string, number> = {};
      for (const x of streaming) written[x.id] = countsOf(counts, x).reduce((sum, c) => sum + Object.entries(c.frames).filter(([kind]) => kind.startsWith('stream_event:')).reduce((t, [, n]) => t + n, 0), 0);
      const drained = probeGaps(lines, hooks.streamFrom.at, linesAt - probeMs, ['engine-host'], probeMs).length === 0; // its lines from the first stream to past the last
      readings.stream = { ...readings.stream, 'h0.unmatched': drained ? h0Unmatched(received, written, sessions.streaming) : null };
    }
    // DL-65: the takes set aside, each with its directives' check, which no verdict reads
    const retakes: SetAside[] = (quiet?.setAside ?? []).map(({ run, take, cores }) => ({ window: run.name, take, from: run.from, to: run.to, cores, ...(run.streams.length > 0 && { streams: { ...windowStreamCheck(run, run.streams, expected), check: `streams in ${run.name}` } }) }));
    const arm: Arm = { build: o.build, product: o.product, ...(o.tree !== undefined && { tree: o.tree }), driver: o.driver, order: o.order, probe, ...(o.probeOff !== undefined && { probeOff: o.probeOff }), validity, windows: armWindows(windows, validity), ...(quiet !== null && quiet.waits.length > 0 && { waits: quiet.waits }), ...(retakes.length > 0 && { retakes }), ...(collected !== null && { collection: collected.pass }) };
    result = { arm, host: scene.sampler?.host ?? [], readings, statuses };
  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover; // the arm ran: a process of its scratch outliving it is the run's failure
  return result;
}

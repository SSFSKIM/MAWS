// The transcript harness end to end (C6), over the real model and row components. `anchoring` is G1, the anchoring
// spike (acceptance item 1): a five-hundred-turn synthetic transcript streams its last turn at sixty delta batches a
// second while the reader, scrolled far up, expands old work; the reader must not be moved, frames must hold, and
// "Jump to latest" must resume follow mode. The others hold what only a drawn page shows: follow mode, folds that keep
// their place, a jump into history, prose and code in a narrow column, find's reveals and the prompt keys. The last
// scenes run in the product app over replayed engines: a mod's surface, the to-human view and following under a zoom.
// Runs only under `pnpm e2e:transcript`, which builds with MAWS_HARNESS=1 first (playwright.config.ts).
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as base, type ConsoleMessage, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { HarnessApi, HarnessMetrics, HarnessQuestion } from '../src/renderer/src/harness/api';
import type { MessageUuid } from '../src/shared/graph/ids';
import { addressed } from './support/address';
import { answerLines } from './support/answer-lines'; // board ticket 815
import { withNativeClipboard } from './support/clipboard';
import { denseLaunchJournal, invoke, launchReady, longLaunchJournal, turnsJournal, value } from './support/c7-replay';
import { closeScene, idle, launchScene, scene, scratchProject, show } from './support/maws-tools'; // UX wave U6b-5b
import { zoomTo } from './support/zoom'; // UX wave U6b-5b
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { openSurface } from './support/shell';
import { FINISHED_TURN_LINE } from './support/turn-line';
import { expectCurrentAt, expectCurrentInView, expectFindAt, findBar, findField, hiddenBefore, pickTranscriptRow, type CurrentMatch, type TranscriptKey } from './support/find'; // UX wave U3b, landing 2 (M11)
import { addSurfaceSeedEchoes, ownerMarkedText, r3Output, r3Question, recordedSurfaceJournal, recordedSurfaceSessionId, transcriptSeed } from '../test/support/r3-surface';

// One launch serves every harness scene: each starts on the harness page loaded again, at the launch's own window size, so
// no module state, style, listener or fixture of the scene before it is left. A failed scene ends the worker, and with it
// the launch.
const test = base.extend<{ harness: MawsLaunch }, { harnessLaunch: MawsLaunch & { contentSize: number[] } }>({
  harnessLaunch: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
    async ({}, use) => {
      const maws = await launchMaws({ env: { MAWS_HARNESS: '1' } });
      try {
        const contentSize = await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.getContentSize());
        await use({ ...maws, contentSize });
      } finally {
        await maws.cleanup();
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  harness: async ({ harnessLaunch }, use) => {
    const { app, page, contentSize } = harnessLaunch;
    const errors: string[] = []; // this scene's own, from its page's load on
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() === 'error') errors.push(message.text());
    };
    const onPageError = (error: Error) => errors.push(`uncaught: ${error.message}`);
    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(width, height), contentSize);
    await page.mouse.move(0, 0); // the pointer outlives the page: not left hovering a row where the last scene clicked
    await page.reload();
    await use({ ...harnessLaunch, consoleErrors: () => [...errors] });
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
  },
});

type HarnessWindow = Window & { __maws_harness: HarnessApi };
const TURN = 120;
const WARMUP_MS = 500;
// The anchoring case's wall-clock and frame budgets (the load, the stream's rate, frame p95 and max) are measured bounds,
// class 2 of the gate-offload spec (§3.1, §8): asserted only under MAWS_TRANSCRIPT_PERF=1, on the quiet Mac under the
// load rule, which the gate never sets. Without it the case keeps its anchoring invariants and reports the numbers.
// The frame budgets are the charter's sixty frames a second, stated against the display the case runs on: it reads the
// display's frame interval at idle, before the stream starts (`idleFrame`: 16.7 ms at 60 Hz), and the stream window
// must deliver the display's frames (a mean interval within 2% of one frame, so none is skipped), with no frame held
// past half a frame at p95 or past three frames at all. An interval between one frame and one and a half is a frame
// that began late and was still shown at its refresh: the Mac mini streams at a full 60 a second with a p95 of 18.3 ms
// and no long task, where a skipped frame would read 33 ms.
const MEASURED = process.env.MAWS_TRANSCRIPT_PERF === '1';
const STREAM_WINDOW_MS = MEASURED ? 10_000 : 3_000; // the budgets are stated over ten seconds; the invariants show in three
const FRAME_MEAN = 1.02;
const FRAME_P95 = 1.5;
const FRAME_MAX = 3;

async function harnessReady(page: Page) {
  await page.waitForFunction(() => (window as unknown as Partial<HarnessWindow>).__maws_harness !== undefined);
}

// The harness window opens on the owner's desktop, where a trackpad or keyboard can reach it mid-run (observed: a
// momentum scroll with no scroll call from the app moved the list during the window). These tests measure what the
// app does, so physical scroll input is blocked for the test and counted in its report. Playwright's own clicks are
// not wheel or key events and pass.
async function blockHumanInput(page: Page) {
  await page.evaluate(() => {
    const counter = window as unknown as { __blockedInput: number };
    counter.__blockedInput = 0;
    const block = (event: Event) => {
      counter.__blockedInput += 1;
      event.preventDefault();
    };
    for (const type of ['wheel', 'keydown', 'touchmove']) window.addEventListener(type, block, { capture: true, passive: false });
  });
}

const metrics = (page: Page): Promise<HarnessMetrics> => page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.metrics());
const load = (page: Page, fixture: string) => page.evaluate((name) => (window as unknown as HarnessWindow).__maws_harness.load(name), fixture);
const play = (page: Page, speed: number) => page.evaluate((value) => (window as unknown as HarnessWindow).__maws_harness.play(value), speed);
// The stream started and running in view: more than a second of its sixty batches a second released
async function playInView(page: Page) {
  const { batches } = await metrics(page);
  await play(page, 1);
  await expect.poll(async () => (await metrics(page)).batches, { message: 'the stream runs', timeout: 20_000 }).toBeGreaterThan(batches + 60);
}
const turnIdOf = (page: Page, n: number) => page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.turnId(turn), n);
const scrollerTop = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('[data-transcript-scroller]')!.scrollTop);
const distanceFromEnd = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  });
// The same distance as the next frame paints it, the largest over `frames` consecutive frames. A batch commits its text
// in the player's tick, and the list follows that growth in its resize observers at the next frame, before paint; a
// read between the two sees the batch's growth not yet followed, a state no frame shows (hosted Macs read 144 to 176 px
// there). Each read here is made in a resize observer created after the list's, so it follows theirs and the follow they
// run; so a frame that paints the end off by more than the bound is caught, and a read between a batch's commit and the
// next frame is not taken.
const paintedDistanceFromEnd = (page: Page, frames = 30) =>
  page.evaluate(async (count) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const painted = () =>
      new Promise<number>((resolve) => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          resolve(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
        });
        observer.observe(scroller);
      });
    let largest = Number.NEGATIVE_INFINITY;
    for (let frame = 0; frame < count; frame++) largest = Math.max(largest, await painted());
    return largest;
  }, frames);
// A list row by its X3 id.
const rowSelector = (rowId: string) => `[data-row-id="${rowId}"]`;

// Waits until the list's height and the watched cells' positions have not changed for `quietMs` (async highlighting,
// diagrams and fonts settle), so the stream window measures the stream and nothing else. Quiet is told by
// frames too: by the clock alone, one frame as long as `quietMs` ends it before a key's scroll has begun.
async function settle(page: Page, quietMs = 1000) {
  await page.evaluate(async (quiet) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const snapshot = () =>
      [scroller.scrollHeight, scroller.scrollTop, ...Array.from(document.querySelectorAll('[data-cell-id][data-expanded]')).map((cell) => cell.getBoundingClientRect().top)].join(',');
    let last = snapshot();
    let since = performance.now();
    let frames = 0;
    const deadline = performance.now() + 15_000;
    while (performance.now() - since < quiet || frames < 8) {
      if (performance.now() > deadline) throw new Error('the list did not settle within 15 s');
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = snapshot();
      frames += 1;
      if (now !== last) {
        last = now;
        since = performance.now();
        frames = 0;
      }
    }
  }, quietMs);
}

// Scrolls to turn 120 and opens its work area.
async function openTurn(page: Page) {
  await page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(turn), TURN);
  await settle(page, 500);
  await page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.expandTurn(turn), TURN);
  await settle(page, 500);
  return turnIdOf(page, TURN);
}

// UX wave U2 (O-29): a run of calls is one folded line until the reader opens it. Opens, in the turn, the first run whose
// body draws at least `calls` calls (folding again each one it opened that draws fewer), lets its motion end, and
// returns its row id; null when the turn has none.
async function openRunOf(page: Page, turnId: string, calls = 2): Promise<string | null> {
  const runs = page.locator(`[data-kind="group"][data-turn-id="${turnId}"]`);
  const count = await runs.count();
  for (let i = 0; i < count; i += 1) {
    const run = runs.nth(i);
    if (Number(await run.locator('.transcript-group').getAttribute('data-cell-count')) < calls) continue;
    const line = run.locator('.transcript-run-line');
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    if ((await run.locator('.transcript-tool-block [data-cell-id]').count()) >= calls) {
      await settle(page, 500);
      return run.evaluate((element) => element.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null);
    }
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'false');
  }
  return null;
}

const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * 0.95) - 1)] ?? 0;
const round = (value: number) => Math.round(value * 10) / 10;

// The display's frame interval with the page idle: the median of one second of requestAnimationFrame intervals, which a
// late frame or two does not move.
const idleFrame = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const intervals: number[] = [];
    const started = await frame();
    for (let last = started; last - started < 1000; ) {
      const now = await frame();
      intervals.push(now - last);
      last = now;
    }
    return intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)] ?? 0;
  });

test('anchoring: 500 turns stream while old work is expanded', async ({ harness }) => {
  test.setTimeout(120_000);
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);

  const loaded = await load(page, 'synthetic/500');
  if (MEASURED) expect(loaded.ms, 'synthetic/500 loads in under three seconds').toBeLessThan(3000);
  const displayFrame = await idleFrame(page);

  // Stream the last turn in view, following, then move away to turn 120.
  await playInView(page);
  expect((await metrics(page)).following, 'following while the stream is in view').toBe(true);
  const turnId = await openTurn(page);

  // One run of turn 120 with at least two calls, opened (UX wave U2: a run is folded until the reader opens it), and two
  // of its call details.
  const groupRowId = await openRunOf(page, turnId);
  expect(groupRowId, `turn ${TURN} shows a run of at least two calls`).not.toBeNull();
  const group = page.locator(rowSelector(groupRowId!));
  const cellButtons = group.locator('.transcript-tool-block [data-cell-id] > button');
  await cellButtons.nth(0).click();
  await cellButtons.nth(1).click();
  await expect(group.locator('[data-cell-id][data-expanded]')).toHaveCount(2);
  await settle(page);
  expect((await metrics(page)).following, 'reading turn 120 breaks follow mode').toBe(false);

  // The stream window: every frame of it sampled.
  const before = await metrics(page);
  const streamed = await page.evaluate(async (durationMs) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const cells = Array.from(document.querySelectorAll('[data-cell-id][data-expanded]'));
    const baseTop = scroller.scrollTop;
    const baseRects = cells.map((cell) => cell.getBoundingClientRect().top);
    let scrollDelta = 0;
    let drift = 0;
    let domRows = 0;
    const started = performance.now();
    while (performance.now() - started < durationMs) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      scrollDelta = Math.max(scrollDelta, Math.abs(scroller.scrollTop - baseTop));
      cells.forEach((cell, i) => (drift = Math.max(drift, Math.abs(cell.getBoundingClientRect().top - baseRects[i]))));
      domRows = Math.max(domRows, scroller.querySelectorAll('[data-index]').length);
    }
    return { scrollDelta, drift, domRows, connected: cells.every((cell) => cell.isConnected) };
  }, STREAM_WINDOW_MS);
  const after = await metrics(page);

  const intervals = after.frameIntervals.slice(before.frameIntervals.length);
  let elapsed = 0;
  const measured = intervals.filter((interval) => (elapsed += interval) > WARMUP_MS);
  const framesP95 = p95(measured);
  const framesMean = measured.reduce((sum, interval) => sum + interval, 0) / measured.length;
  const framesMax = Math.max(...measured);
  const batches = after.batches - before.batches;
  const longTasks = after.longTasks.slice(before.longTasks.length);
  const report = {
    framesMean: round(framesMean), framesP95: round(framesP95), framesMax: round(framesMax), displayFrame: round(displayFrame), frames: measured.length, drift: round(streamed.drift), scrollDelta: streamed.scrollDelta,
    domRows: streamed.domRows, rows: after.rows, batches, loadMs: Math.round(loaded.ms), events: loaded.events, longTasks: longTasks.map((task) => round(task.duration)),
    deriveMs: round(after.deriveMs), lastBatchMs: round(after.lastBatchMs),
    blockedInput: await page.evaluate(() => (window as unknown as { __blockedInput: number }).__blockedInput),
  };
  console.log(`anchoring: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: 'anchoring', description: JSON.stringify(report) });

  expect(batches, 'the stream ran throughout the window').toBeGreaterThan(0);
  expect(streamed.connected, 'the expanded cells stayed mounted').toBe(true);
  expect(streamed.scrollDelta, 'scrollTop did not change').toBe(0);
  expect(streamed.drift, 'the expanded cell drifted at most 1 px').toBeLessThanOrEqual(1);
  expect(streamed.domRows, 'DOM rows').toBeLessThanOrEqual(40);
  if (MEASURED) {
    expect(batches, 'the stream ran at about sixty batches a second throughout the window').toBeGreaterThanOrEqual(540);
    expect(framesMean, 'frame interval mean after the first 500 ms, against one frame of this display: every frame delivered').toBeLessThanOrEqual(displayFrame * FRAME_MEAN);
    expect(framesP95, 'frame interval p95 after the first 500 ms, against one and a half frames of this display').toBeLessThanOrEqual(displayFrame * FRAME_P95);
    expect(framesMax, 'frame interval max after the first 500 ms, against three frames of this display').toBeLessThanOrEqual(displayFrame * FRAME_MAX);
  }

  // Jump to latest lands at the end and follow mode resumes: the next batches keep the end pinned.
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await expect.poll(() => distanceFromEnd(page), { message: 'Jump to latest lands within 80 px of the end' }).toBeLessThanOrEqual(80);
  const pinned = await metrics(page);
  await expect.poll(async () => (await metrics(page)).batches, { message: 'more batches arrive' }).toBeGreaterThan(pinned.batches + 30);
  expect(await paintedDistanceFromEnd(page), 'the end stays pinned as batches arrive').toBeLessThanOrEqual(80);
  expect((await metrics(page)).following, 'follow mode resumed').toBe(true);
  expect(harness.consoleErrors()).toEqual([]);
});

// P4-TF (2026-10-25): a follower sees the end in every frame the streamed answer grows in. The last row's content
// overflows the list's sizer the moment it grows, and the sizer's height commits a frame or two later; the end used to
// wait for that commit, so a reader saw it 20 to 212 px away for two frames at a time. What a frame paints is read in a
// ResizeObserver created after the list's own: the observers of one rendering step are delivered in the order they were
// created, so it reads each step after the list has followed and before the frame paints. A read between frames (a
// rAF, or a test's own page.evaluate) can still land after a commit and before the next step, a state no frame paints:
// those are reported, not asserted.
test('a follower is at the end in every frame the streamed answer grows in', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  await playInView(page);
  expect((await metrics(page)).following, 'following at the end while streaming').toBe(true);
  const before = await metrics(page);
  const seen = await page.evaluate(async (durationMs) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const away = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const painted: number[] = [];
    let grew = 0;
    let height = scroller.scrollHeight;
    const observer = new ResizeObserver(() => {
      if (scroller.scrollHeight > height) grew += 1;
      height = scroller.scrollHeight;
      painted.push(away());
    });
    const watched = new WeakSet<Element>();
    const watch = () => {
      for (const row of Array.from(scroller.querySelectorAll('[data-index]'))) {
        if (watched.has(row)) continue;
        watched.add(row);
        observer.observe(row);
      }
    };
    watch();
    const rows = new MutationObserver(watch);
    rows.observe(scroller, { childList: true, subtree: true });
    // An error the browser raises on the window and not in the console: a ResizeObserver notification the list's
    // following left undelivered (a resize of an ancestor inside its row's delivery)
    const windowErrors: string[] = [];
    const onError = (event: ErrorEvent) => windowErrors.push(event.message);
    window.addEventListener('error', onError);
    const betweenFrames: number[] = [];
    const started = performance.now();
    while (performance.now() - started < durationMs) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      betweenFrames.push(away());
    }
    observer.disconnect();
    rows.disconnect();
    window.removeEventListener('error', onError);
    const over = (values: number[], px: number) => values.filter((value) => value > px).length;
    return {
      windowErrors, steps: painted.length, grew, paintedMax: Math.max(0, ...painted), paintedOver1: over(painted, 1),
      rafFrames: betweenFrames.length, rafMax: Math.max(0, ...betweenFrames), rafOver1: over(betweenFrames, 1), rafOver80: over(betweenFrames, 80),
    };
  }, 5000);
  const after = await metrics(page);
  console.log(`follow frames: ${JSON.stringify({ ...seen, batches: after.batches - before.batches })}`);
  test.info().annotations.push({ type: 'follow frames', description: JSON.stringify(seen) });
  expect(after.batches - before.batches, 'the stream ran throughout').toBeGreaterThan(100);
  expect(seen.grew, 'the streamed answer grew').toBeGreaterThan(20);
  expect(seen.paintedMax, 'no painted frame leaves a follower away from the end').toBeLessThanOrEqual(1);
  expect(seen.windowErrors, 'no error raised on the window while following').toEqual([]);
  expect(after.following, 'still following').toBe(true);
  expect(harness.consoleErrors()).toEqual([]);
});

// P2-C (2026-10-09): the list's own scroll to the end (a row growing under a follower) moves the offset a frame before
// its scroll event arrives; a scroll upward in that interval is measured from where the list put the reader, not from
// before, so it leaves follow mode and the stream leaves the reader where they are.
test('a scroll upward right after the list follows a row growth leaves follow mode', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  await settle(page, 500);
  expect((await metrics(page)).following, 'following at the end').toBe(true);
  const offsets = await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    // A fixed viewport, so no resize is involved; the follower's scroll to the end for this one settles first.
    scroller.style.height = `${scroller.clientHeight}px`;
    for (let k = 0; k < 5; k++) await new Promise((resolve) => requestAnimationFrame(resolve));
    // The first row mounted, above the viewport and outside the turn the stream replays; a style rule keeps it grown
    // across a remount.
    const rows = Array.from(scroller.querySelectorAll<HTMLElement>('[data-index]'));
    const first = rows.reduce((a, b) => (Number(b.dataset.index) < Number(a.dataset.index) ? b : a));
    const before = scroller.scrollTop;
    return new Promise<{ before: number; followed: number; scrolled: number }>((resolve) => {
      // Observed after the list's own observer, so this runs in the same frame, after the list has followed the growth
      // to the end and before that scroll's event.
      const observer = new ResizeObserver(() => {
        observer.disconnect();
        const followed = scroller.scrollTop;
        scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 }));
        scroller.scrollBy(0, -200); // the owner scrolls up
        resolve({ before, followed, scrolled: scroller.scrollTop });
      });
      const grow = document.createElement('style');
      grow.textContent = `[data-row-id="${first.dataset.rowId}"] { padding-bottom: 400px; }`; // the row grows by 400 px
      document.head.append(grow);
      observer.observe(first);
    });
  });
  expect(offsets.followed, 'the list followed the growth to the end').toBeGreaterThan(offsets.before + 200);
  expect(offsets.scrolled, 'the scroll up still lands below where the list was before').toBeGreaterThan(offsets.before);
  const jump = page.getByRole('button', { name: /^Jump to latest/ });
  await expect.poll(async () => (await metrics(page)).following, { message: 'the scroll up leaves follow mode' }).toBe(false);
  await expect(jump).toBeVisible();
  const readingAt = await scrollerTop(page);
  const batches = (await metrics(page)).batches;
  await play(page, 1);
  await expect.poll(async () => (await metrics(page)).batches).toBeGreaterThan(batches + 30);
  expect(await scrollerTop(page), 'the stream does not move the reader').toBe(readingAt);
  expect((await metrics(page)).following, 'still not following').toBe(false);
  await expect(jump).toBeVisible();
  expect(harness.consoleErrors()).toEqual([]);
});

test('collapsing a divider keeps its position', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  const turnId = await openTurn(page);
  const divider = page.locator(rowSelector(`divider:${turnId}`));
  const toggle = divider.locator('button[aria-expanded]').first();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const rowsOpen = (await metrics(page)).rows;
  // Board ticket 789: the line ends its turn, so the open work stands between the turn's start and it, past the
  // viewport's bottom; the reader brings it into view before clicking it (the click would, after its place was read).
  await toggle.scrollIntoViewIfNeeded();
  await settle(page, 500);
  const top = await divider.evaluate((element) => element.getBoundingClientRect().top);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await settle(page, 500);
  expect((await metrics(page)).rows, 'the work-area rows left the list').toBeLessThan(rowsOpen);
  const workRows = page.locator(`[data-turn-id="${turnId}"][data-kind="group"], [data-turn-id="${turnId}"][data-kind="cell"]`);
  expect(await workRows.count(), 'no work-area row of the turn is rendered').toBe(0);
  const after = await divider.evaluate((element) => element.getBoundingClientRect().top);
  expect(Math.abs(after - top), 'the divider did not move').toBeLessThanOrEqual(1);
  expect(harness.consoleErrors()).toEqual([]);
});

// The owner's ruling (UX wave, obs4): an open tool block folds at a click on its blank space, by the real pointer. A drag
// across its output folds nothing; a click beside an open call's output folds that call alone, focus on its line; a click
// on the run's own blank space, beside its line, folds the run, focus on the run's line.
test('an open call folds at a click on its blank space, a drag folds nothing, and the run folds at a click on its own', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'p4/p4-tool-summaries-live');
  // turn 1 is read once it exists: on a slow host its rows can land after the first released batch
  await expect.poll(() => turnIdOf(page, 1).then(() => true, () => false), { message: 'turn 1 released', timeout: 20_000 }).toBe(true);
  const turn = await turnIdOf(page, 1);
  await expect(page.locator(`${rowSelector(`divider:${turn}`)} button.transcript-disclosure`)).toHaveText(FINISHED_TURN_LINE);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(1));
  const run = page.locator(`[data-kind="group"][data-turn-id="${turn}"]`);
  const line = run.locator('.transcript-run-line');
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  const call = run.locator('.transcript-cell').nth(1);
  const callLine = call.locator('.transcript-cell-line');
  await callLine.click();
  await expect(callLine).toHaveAttribute('aria-expanded', 'true');
  const output = call.locator('.transcript-output');
  await expect(output).toBeVisible();
  await settle(page, 300);
  const box = (await output.boundingBox())!;
  // the first line's glyphs, where a drag is on text: the box's middle is the gap between this two-line output's lines,
  // where a drag selects nothing
  const text = await output.evaluate((pre) => {
    const range = document.createRange();
    range.setStart(pre.firstChild!, 0);
    range.setEnd(pre.firstChild!, 4);
    const glyphs = range.getBoundingClientRect();
    return { left: glyphs.left, y: glyphs.top + glyphs.height / 2 };
  });
  // a drag across the output's text selects it and folds nothing
  await page.mouse.move(text.left + 1, text.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 12, text.y, { steps: 5 });
  await page.mouse.up();
  await expect(callLine).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.getSelection()?.isCollapsed), 'the drag selected text').toBe(false);
  // a click while that selection stands is one that ends a selection, which folds nothing by design; the reader's next
  // plain click comes with nothing selected
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  // a click beside the short output's first line, inside its box: blank space of the call, not of the run
  await page.mouse.click(box.x + box.width - 12, text.y);
  await expect(callLine).toHaveAttribute('aria-expanded', 'false');
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await expect(callLine).toBeFocused();
  // beside the run's line (fit to its words) is the run's own blank space
  const head = (await line.boundingBox())!;
  const group = (await run.locator('.transcript-group').boundingBox())!;
  await page.mouse.click(group.x + group.width - 12, head.y + head.height / 2);
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(line).toBeFocused();
  expect(harness.consoleErrors()).toEqual([]);
});

// Loads a fixture and releases all of it; resolves once the rows stopped changing.
async function loadAll(page: Page, fixture: string) {
  await load(page, fixture);
  await play(page, 0);
  await expect.poll(async () => (await metrics(page)).batches, { message: `${fixture} released`, timeout: 20_000 }).toBeGreaterThan(0);
  await settle(page, 300);
}

// ---- UX wave U1b: a question's form in the row of its call (Proof 3, acceptance 6 and 13; the architect's ruling A2) ----
// `synthetic/questions` is the seeded transcript with three question calls put in it (harness/questions.ts): two of a
// terminal session's asynchronous questions (the sminos ask mod's call and its immediate result, the agent going on for a
// hundred turns and more with them open), a hundred turns apart, and, as its last turn, the engine's own AskUserQuestion
// dismissed whole. `raise` makes an asynchronous call a waiting request of the transcript's session as its bridge raises
// one (an `async_input` item and its request view, read by the shared `laneAEntryOf`, in the attention store), and from
// then on the page draws requests through the real card's renderer.
const QUESTIONS = 'synthetic/questions';
const questionsOf = (page: Page): Promise<HarnessQuestion[]> => page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.questions());
const raise = (page: Page, call: string): Promise<string> => page.evaluate((c) => (window as unknown as HarnessWindow).__maws_harness.raise(c), call);
const scrollToTurn = (page: Page, n: number) => page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(turn), n);
// The reader leaves follow mode as a wheel turned upward leaves it (the list releases on that intent).
const leaveFollow = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLElement>('[data-transcript-scroller]')!.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })));
// The first row whose box shows in the scroller, and how far its top stands from the scroller's top (negative: partly
// scrolled past).
const firstShown = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const top = scroller.getBoundingClientRect().top;
    const rows = Array.from(scroller.querySelectorAll<HTMLElement>('[data-row-id]'))
      .map((row) => ({ id: row.dataset.rowId!, box: row.getBoundingClientRect() }))
      .filter(({ box }) => box.height > 0 && box.bottom > top + 0.5)
      .sort((a, b) => a.box.top - b.box.top);
    return rows.length === 0 ? null : { id: rows[0].id, offset: rows[0].box.top - top };
  });
// Where a row stands against the scroller: above it, in it, below it, or not mounted by the virtual list.
const placeOf = (page: Page, rowId: string) =>
  page.evaluate((id) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const row = scroller.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`);
    if (row === null) return 'unmounted';
    const view = scroller.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return box.bottom <= view.top ? 'above' : box.top >= view.bottom ? 'below' : 'in view';
  }, rowId);

// The child's check, "a row that mounts a card far from the end" (Proof 3, acceptance 13): with the reader in the middle
// of a transcript of several hundred rows, an asynchronous question raised for a call whose row stands just above the viewport (mounted
// by the list's overscan, so its form mounts there and the row grows) and one for a call far below leave the reader's
// first visible row where it was, to the pixel. The form scrolled out (the list unmounts its row) and back holds what was
// picked in it: the draft is held by the request, not by the row.
test('an asynchronous question raised above and below a reader mid-transcript moves nothing they see, and its form scrolled away and back keeps its draft', async ({ harness }) => {
  test.setTimeout(90_000);
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, QUESTIONS);
  expect((await metrics(page)).rows, 'several hundred rows').toBeGreaterThan(500);
  const [above, below] = (await questionsOf(page)).filter((question) => !question.dismissed);
  expect(below.turn - above.turn, 'the two calls a hundred turns apart').toBeGreaterThan(50);

  // The reader in the middle: the row of the first call just above the viewport, the second's far below it.
  await leaveFollow(page);
  await scrollToTurn(page, above.turn);
  await settle(page, 500);
  await expect.poll(() => placeOf(page, above.row), { message: 'the first call’s row is mounted' }).not.toBe('unmounted');
  await page.evaluate((id) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const row = scroller.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)!;
    scroller.scrollTop += row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + 24;
  }, above.row);
  await settle(page, 500);
  expect((await metrics(page)).following, 'a reader in the middle').toBe(false);
  expect(await placeOf(page, above.row), 'the first call’s row stands just above the viewport, mounted').toBe('above');
  expect(await placeOf(page, below.row), 'the second call’s row is below the viewport').not.toBe('in view');
  const before = await firstShown(page);
  expect(before, 'a row is shown').not.toBeNull();
  const scrolled = await scrollerTop(page);

  // Both raised: the first's form mounts in its row above the reader, the second's is out of reach below.
  const first = await raise(page, above.call);
  await raise(page, below.call);
  const form = page.locator(`[data-waiting-form="${first}"]`);
  await expect(form, 'the form mounts in the row above the reader').toBeAttached();
  await expect(form.getByRole('group', { name: 'Question waiting' }), 'a terminal session’s asynchronous question').toBeAttached();
  await settle(page, 500);
  const after = await firstShown(page);
  expect(after?.id, 'the same row is the first the reader sees').toBe(before!.id);
  expect(Math.abs(after!.offset - before!.offset), `the reader's first row stays to the pixel (scrollTop ${scrolled} → ${await scrollerTop(page)})`).toBeLessThanOrEqual(1);
  expect(await placeOf(page, above.row), 'the grown row is still above the reader').toBe('above');

  // The reader scrolls back up to the first question.
  await scrollToTurn(page, above.turn);
  await expect(form, 'the form stands in its row').toBeInViewport();

  // A pick in the form, the form scrolled out until the list unmounts its row, and back: the pick is still there.
  const thursday = form.getByRole('radio', { name: /Thursday/ });
  await thursday.click();
  await expect(thursday).toHaveAttribute('aria-checked', 'true');
  await scrollToTurn(page, 1);
  await settle(page, 300);
  await expect(form, 'scrolled far away, the row and its form are unmounted').toHaveCount(0);
  await scrollToTurn(page, above.turn);
  await expect(form).toBeVisible();
  await expect(form.getByRole('radio', { name: /Thursday/ }), 'the draft is held by the request').toHaveAttribute('aria-checked', 'true');
  await expect(form.getByRole('radio', { name: /Tuesday/ })).toHaveAttribute('aria-checked', 'false');
  expect(harness.consoleErrors()).toEqual([]);
});

// The long-transcript window's jumps into history (residue 2 of docs/doperpowers/plans/2026-10-30-long-transcript-window.md):
// a long session opens on its newest window; a jump to text many pages back (an attention item's mark) says it is
// loading and lands on the text once its page is in (given up, failed or missing: source/older.test.tsx).
// The wire is the harness's stand-in for the host (harness/paged.ts); the store, pager and bar are the product's.
test('a jump into a long session\u2019s history loads the pages back to its text and lands there', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  const h = '__maws_harness';
  const opened = await page.evaluate((key) => (window as unknown as Record<string, HarnessApi>)[key]!.loadPaged('synthetic/120', 250), h);
  console.log(`paged open: ${JSON.stringify(opened)}`);
  expect(opened.turns, 'the open draws the newest window only').toBeLessThan(opened.total / 3);
  const rowOfText = (n: number) => page.evaluate(([key, turn]) => (window as unknown as Record<string, HarnessApi>)[key]!.rowOfText(turn), [h, n] as const);
  const bar = page.getByTestId('reach');

  // Landed: the pages back to turn 3 are in, and its text is in view with focus.
  expect(await rowOfText(3), 'turn 3 is not in the newest window').toBeNull();
  await page.evaluate((key) => (window as unknown as Record<string, HarnessApi>)[key]!.reach(3), h);
  await expect(bar).toHaveAttribute('data-phase', 'loading');
  await expect(bar).toBeHidden({ timeout: 30_000 });
  const row = await rowOfText(3);
  expect(row, 'turn 3\u2019s text is loaded').not.toBeNull();
  const text = page.locator(rowSelector(row!)).locator('[data-kind="assistant_text"]').first();
  await expect(text).toBeFocused();
  await settle(page, 300);
  const placed = await text.evaluate((element) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return { inView: rect.top >= scroller.top && rect.top < scroller.bottom, kind: element.closest('[data-kind]')?.getAttribute('data-kind') };
  });
  console.log(`history jump: ${JSON.stringify(placed)}`);
  expect(placed).toEqual({ inView: true, kind: 'assistant_text' });
  expect(harness.consoleErrors()).toEqual([]);
});

// RW10 (docs/doperpowers/specs/2026-12-30-rw10-g4-long-conversations-design.md, P1 to P5): a place the present doesn’t draw
// opens as a far window over it, with the way back, and becomes the present again where the reader comes to it. The host
// is the page’s stand-in (harness/places.ts). Its wheel is the scene’s own, so no input is blocked. Each state is pictured,
// light and dark, in the test’s output folder.
test('an omitted picture says what will be loaded, before the bytes come', async ({ harness }, testInfo) => {
  const { page } = harness;
  await harnessReady(page);
  await page.evaluate(async () => {
    const api = (window as unknown as HarnessWindow).__maws_harness;
    await api.loadPaged('synthetic/120', 50);
    await api.places({ picture: 5 * 1024 ** 2 });
    api.reach(20);
  });
  const load = page.locator('[data-far]').getByRole('button', { name: 'Load picture (5 MB)' });
  await expect(load).toBeVisible();
  await load.scrollIntoViewIfNeeded();
  await settle(page, 300);
  await expect(load).toBeInViewport();
  expect(await load.evaluate(button => button.getBoundingClientRect().left - button.closest('[data-user-content]')!.getBoundingClientRect().left)).toBe(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((to) => void (document.documentElement.dataset.theme = to), theme);
    await page.screenshot({ path: testInfo.outputPath(`x10-picture-${theme}.png`), scale: 'css', animations: 'disabled' });
  }
});

test('a place far back in a conversation opens over the present, says what it is and comes back to it', async ({ harness }, testInfo) => {
  test.setTimeout(240_000);
  const { page } = harness;
  await harnessReady(page);
  const places = (state: Parameters<HarnessApi['places']>[0]) => page.evaluate((given) => (window as unknown as HarnessWindow).__maws_harness.places(given), state);
  const reach = (n: number) => page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.reach(turn), n);
  let pictures = 0;
  const picture = async (name: string) => {
    const n = String((pictures += 1)).padStart(2, '0');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((to) => void (document.documentElement.dataset.theme = to), theme);
      const path = testInfo.outputPath(`far-${n}-${name}-${theme}.png`);
      await page.screenshot({ path, scale: 'css', animations: 'disabled' });
      await testInfo.attach(`${name}, ${theme}`, { path, contentType: 'image/png' });
    }
  };
  const far = page.locator('[data-far]');
  const present = page.locator('[data-present]');
  const back = far.locator('.far-now');
  const bar = page.getByTestId('place');

  const { turns, total } = await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.loadPaged('synthetic/120', 50));
  expect(total - turns, 'the present draws the newest part only').toBeGreaterThan(50);
  await places({});

  // The window: over the present, on the message, which has the focus
  await reach(20);
  await expect(far).toHaveAttribute('data-far', 'window');
  await expect(far.getByRole('heading', { name: 'Earlier in this conversation' })).toBeVisible();
  await expect(far.locator('[data-landed]')).toBeFocused();
  await expect(far.locator('[data-landed]')).toBeInViewport();
  await expect(present).toHaveAttribute('inert', '');
  await expect(back).toHaveText('Back to now');
  await settle(page, 300);
  await picture('window');

  // What is there now, on the way back
  await places({ wrote: { words: 'Something new was said meanwhile.', heard: true } });
  await expect(back).toHaveText('New messages');
  await picture('new-messages');
  await places({ waits: true });
  await expect(back).toHaveText('Waiting for you');
  await picture('waiting');
  await back.click();
  await expect(far).toHaveCount(0);
  await expect(present.getByText('Something new was said meanwhile.')).toBeInViewport();
  await places({ waits: false });

  // Paged both ways, and a machine that stops answering
  await reach(40);
  await expect(far).toBeVisible();
  const scroller = far.locator('[data-transcript-scroller]');
  const heightOf = () => scroller.evaluate((element) => element.scrollHeight);
  const height = await heightOf();
  await scroller.hover();
  await expect.poll(async () => (await page.mouse.wheel(0, -500), await heightOf()), { message: 'what came before is read in' }).toBeGreaterThan(height);
  await places({ up: false });
  await expect.poll(async () => (await page.mouse.wheel(0, -30_000), await far.locator('[data-far-note]').textContent()), { message: 'the window says it waits' }).toBe('This Mac doesn’t answer. This goes on once it answers.');
  await picture('paused');
  await places({ up: true });
  await expect(far.locator('[data-far-note]')).toHaveText('', { timeout: 15_000 });

  // An agent’s transcript, as history over it
  await reach(40);
  await expect(far.locator('[data-landed]')).toBeVisible();
  await settle(page, 300);
  const agent = far.locator('.transcript-subagent .transcript-name-link').first();
  if (!(await agent.isVisible())) await far.locator('.transcript-subagent .transcript-run-line').first().click();
  await agent.click();
  await expect(far).toHaveAttribute('data-far', 'agent');
  await settle(page, 300);
  await picture('agent');
  await far.getByRole('button', { name: 'Back to the conversation' }).click();
  await expect(far).toHaveAttribute('data-far', 'window');
  await back.click();

  // Where it comes to nothing: words, and nothing opened
  for (const [why, words] of [
    ['rewound', 'This message was taken back.'],
    ['replaced', 'This message was replaced by a later one.'],
    ['absent', 'This message isn\u2019t in this conversation any more.'],
    ['not-here', 'This message isn\u2019t in this session\u2019s present conversation.'],
    ['cleaned', 'is no longer kept on'],
    ['unavailable', 'This conversation can\u2019t be opened.'],
  ] as const) {
    await places({ answers: [why] });
    await reach(20);
    await expect(bar).toContainText(words);
    await expect(far).toHaveCount(0);
    await picture(why);
    await bar.getByRole('button', { name: 'Dismiss' }).click();
    await expect(bar).toHaveCount(0);
  }

  // On its way, and called off
  await places({ answers: Array.from({ length: 40 }, () => ({ reading: 0.42 })) });
  await reach(20);
  await expect(bar).toContainText('Finding the message \u00b7 42%');
  await picture('finding');
  await bar.getByRole('button', { name: 'Cancel' }).click();
  await expect(bar).toHaveCount(0);
  await expect(far).toHaveCount(0);
  expect(harness.consoleErrors()).toEqual([]);
});

test('a far window is the present again where the reader comes to it, and says so where it can\u2019t be', async ({ harness }, testInfo) => {
  test.setTimeout(240_000);
  const { page } = harness;
  await harnessReady(page);
  const places = (state: Parameters<HarnessApi['places']>[0]) => page.evaluate((given) => (window as unknown as HarnessWindow).__maws_harness.places(given), state);
  const reach = (n: number) => page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.reach(turn), n);
  const picture = async (name: string) => {
    for (const theme of ['light', 'dark']) {
      await page.evaluate((to) => void (document.documentElement.dataset.theme = to), theme);
      const path = testInfo.outputPath(`seam-${name}-${theme}.png`);
      await page.screenshot({ path, scale: 'css', animations: 'disabled' });
      await testInfo.attach(`${name}, ${theme}`, { path, contentType: 'image/png' });
    }
  };
  const far = page.locator('[data-far]');
  const { turns, total } = await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.loadPaged('synthetic/120', 50));
  const first = total - turns + 1; // the oldest turn the present draws
  await places({});

  // Read on into the present. At each scroll of the window, before anything answers it, where its rows stand; at each
  // frame, which of the two is in view. The step from one to the other moves no row by more than a pixel.
  await reach(first - 2);
  await expect(far.locator('[data-landed]')).toBeInViewport();
  await settle(page, 300);
  await page.evaluate(() => {
    const seen = { last: {} as Record<string, number>, after: null as Record<string, number> | null, both: 0, none: 0 };
    (window as unknown as { __seam: typeof seen }).__seam = seen;
    const tops = (root: Element) => {
      const scroller = root.querySelector('[data-transcript-scroller]')!;
      const view = scroller.getBoundingClientRect();
      return Object.fromEntries(Array.from(scroller.querySelectorAll('[data-row-id]')).map((row) => [row.getAttribute('data-row-id')!, row.getBoundingClientRect()] as const).filter(([, rect]) => rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom).map(([id, rect]) => [id, rect.top]));
    };
    const parts = () => ({ far: document.querySelector('[data-far]'), present: document.querySelector<HTMLElement>('[data-present]')! });
    addEventListener('scroll', () => {
      const { far } = parts();
      if (far !== null) seen.last = tops(far);
    }, true);
    const frame = () => {
      const { far, present } = parts();
      const shown = getComputedStyle(present).visibility === 'visible';
      if (far !== null && shown) seen.both += 1;
      if (far === null && !shown) seen.none += 1;
      if (far === null) return void (seen.after = tops(present));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await far.locator('[data-transcript-scroller]').hover();
  for (let step = 0; step < 200 && (await far.count()) > 0; step += 1) {
    await page.mouse.wheel(0, 90);
    await page.waitForTimeout(100);
  }
  await expect(far, 'the present took its place').toHaveCount(0);
  const seam = await page.evaluate(() => (window as unknown as { __seam: { last: Record<string, number>; after: Record<string, number>; both: number; none: number } }).__seam);
  console.log(`seam: ${JSON.stringify(seam)}`);
  expect({ both: seam.both, none: seam.none }, 'one of the two in every frame').toEqual({ both: 0, none: 0 });
  expect(Object.keys(seam.last).length).toBeGreaterThan(0);
  for (const [id, top] of Object.entries(seam.last)) expect(Math.abs((seam.after[id] ?? Infinity) - top), `${id} stands where it stood`).toBeLessThanOrEqual(1);
  await picture('handed-over');

  // The present doesn’t have what the record ends with: the window ends with a line that leads there
  await places({ wrote: { words: 'Only the record has this.', heard: false } });
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.reach('written'));
  const line = far.getByRole('button', { name: 'The conversation goes on now' });
  await expect(line).toBeVisible();
  await expect(far.getByText('Only the record has this.')).toBeInViewport();
  await picture('goes-on-now');
  await line.click();
  await expect(far).toHaveCount(0);

  // One whose session has ended, over what its tab still shows of it: whose it is, when it ended, and the way back there
  await places({ ended: { at: '2026-11-02T09:00:00.000Z', title: 'Synthetic work, long done' } });
  await reach(20);
  await expect(far).toHaveAttribute('data-far', 'ended');
  await expect(far.getByRole('heading', { name: 'Synthetic work, long done' })).toBeVisible();
  await settle(page, 300);
  await picture('ended');
  await far.locator('.far-now').click();
  await expect(far).toHaveCount(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// Prose on a drawn page. A list item that wraps starts its next line under its text, not under its mark, at every depth and
// for a two-digit number, with the mark inside the column (the items are put in an answer's prose with the classes
// Streamdown gives them). Then, in a narrow transcript, a long unbreakable token (a path, a URL) wraps instead of scrolling
// it sideways (R7 measured 80 px of horizontal overflow at 280 px before the prose wrapped).
test('a wrapped list item hangs its mark beside its text, and a long token in prose wraps in a narrow transcript', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, 'transcript/edit-and-receipt');
  const items = await page.evaluate(async () => {
    const block = document.querySelector('[data-transcript-scroller] .transcript-answer .transcript-prose > *')!;
    const list = (tag: 'ul' | 'ol', depth: number): HTMLElement => {
      const element = document.createElement(tag);
      element.className = `list-inside ${tag === 'ul' ? 'list-disc' : 'list-decimal'} whitespace-normal [li_&]:pl-6`;
      for (let i = 0; i < (tag === 'ol' ? 12 : 1); i++) {
        const item = document.createElement('li');
        item.className = 'py-1 [&>p]:inline';
        item.append('Open the installed app and check that every session is still there. '.repeat(6));
        if (depth > 0) item.append(list('ul', depth - 1));
        element.append(item);
      }
      return element;
    };
    const lists = [list('ul', 1), list('ol', 0)];
    block.append(...lists);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const read = lists.flatMap((element) => Array.from(element.querySelectorAll('li'))).map((item) => {
      const range = document.createRange();
      range.selectNodeContents(item.firstChild!);
      const lefts = Array.from(range.getClientRects()).map((rect) => Math.round(rect.left));
      return { lines: lefts.length, spread: Math.max(...lefts) - Math.min(...lefts), room: Math.round(lefts[0]! - item.parentElement!.getBoundingClientRect().left) };
    });
    for (const element of lists) element.remove();
    return read;
  });
  expect(items).toHaveLength(14);
  for (const item of items) {
    expect(item.lines, 'the item wraps').toBeGreaterThan(1);
    expect(item.spread, 'every line starts where the text does').toBeLessThanOrEqual(1);
    expect(item.room, 'the mark has room inside the column').toBeGreaterThanOrEqual(18);
  }

  const overflow = await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    scroller.closest<HTMLElement>('.transcript')!.style.flex = '0 0 280px'; // the harness lays it out as flex-1
    const token = `/tmp/${'averylongdirectoryname/'.repeat(12)}file.ts`; // no hyphen: nothing to break at
    const paragraphs = ['.transcript-answer p', '.transcript-commentary p'].map((selector) => scroller.querySelector(selector)).filter((p) => p !== null);
    for (const paragraph of paragraphs) paragraph.append(document.createTextNode(` ${token}`));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { width: scroller.clientWidth, paragraphs: paragraphs.length, overflow: scroller.scrollWidth - scroller.clientWidth };
  });
  expect(overflow.width, 'the transcript is narrow').toBeLessThanOrEqual(280);
  expect(overflow.paragraphs, 'the fixture shows answer prose').toBeGreaterThan(0);
  expect(overflow.overflow, 'no horizontal overflow').toBeLessThanOrEqual(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// RW10 P7 and P6: Find goes on past what is loaded, by asking the page's stand-in host for the next match; and a
// conversation no session is in, read in a tab of its own.
function placesOn(page: Page, testInfo: TestInfo, prefix: string) {
  let pictures = 0;
  return {
    places: (state: Parameters<HarnessApi['places']>[0]) => page.evaluate((given) => (window as unknown as HarnessWindow).__maws_harness.places(given), state),
    picture: async (name: string) => {
      const n = String((pictures += 1)).padStart(2, '0');
      for (const theme of ['light', 'dark']) {
        await page.evaluate((to) => void (document.documentElement.dataset.theme = to), theme);
        const path = testInfo.outputPath(`${prefix}-${n}-${name}-${theme}.png`);
        await page.screenshot({ path, scale: 'css', animations: 'disabled' });
        await testInfo.attach(`${name}, ${theme}`, { path, contentType: 'image/png' });
      }
    },
  };
}

test('Find goes on past what is loaded: to a far window, on from its ends, and up to the present', async ({ harness }, testInfo) => {
  test.setTimeout(240_000);
  const { page } = harness;
  await harnessReady(page);
  const { places, picture } = placesOn(page, testInfo, 'beyond');
  const far = page.locator('[data-far]');
  const bar = findBar(page);
  const field = findField(bar);
  const count = bar.locator('.transcript-find-count > span:not(.sr-only)');
  const more = bar.locator('.transcript-find-more');
  const words = 'brass gauge';
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.loadPaged('synthetic/120', 50));
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.transcriptKeys(true));
  await places({ planted: [12, 40, 70, 71].map((turn) => ({ turn, words: `${words} no. ${turn}`, thought: turn === 40 })), finds: { step: 60, delayMs: 100 } });

  // Nothing of it is loaded: the machine is asked, the share it has searched is told, and the match opens over the present
  await harnessKey(page, 'transcript.find');
  await field.fill(words);
  await expect(count).toHaveText('0');
  await bar.getByRole('button', { name: 'Search earlier messages' }).click();
  await expect(more).toContainText(/Searching earlier messages\u2026\s*\d+%/);
  await picture('searching');
  await expect(far).toBeVisible({ timeout: 30_000 });
  await expect(count).toHaveText('2 / 2');
  await expect(bar).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(words);
  const current = (turn: number) => expect(far.getByText(`${words} no. ${turn}`).first()).toBeInViewport();
  await current(71);
  await settle(page, 300);
  await picture('found');

  // On from its first, over a thought the rows don't show, to the one before; and there is none before that
  await field.press('Shift+Enter');
  await expect(count).toHaveText('1 / 2');
  await field.press('Shift+Enter');
  await expect(count).toHaveText('1 / 1', { timeout: 30_000 });
  await current(12);
  await expect(field).toBeFocused();
  await field.press('Shift+Enter');
  await expect(more).toHaveText('Nothing earlier matches', { timeout: 30_000 });
  await picture('none-earlier');

  // The other way, up to the present, which is here again with its own bar at the match
  await places({ wrote: { words: `Back at the ${words}.`, heard: true } });
  await field.press('Enter');
  await expect(count).toHaveText('1 / 2', { timeout: 30_000 });
  await current(70);
  await field.press('Enter');
  await expect(count).toHaveText('2 / 2');
  await field.press('Enter');
  await expect(far).toHaveCount(0, { timeout: 30_000 });
  await expect(count).toHaveText('1 / 1');
  await expect(page.locator('[data-present]').getByText(`Back at the ${words}.`)).toBeInViewport();
  await expect(field).toBeFocused();
  await settle(page, 300);
  await picture('present');

  // A machine that stops answering ends it, and one that can't look is read back to it page by page, until Esc
  await places({ up: false });
  await bar.getByRole('button', { name: 'Search earlier messages' }).click();
  await expect(more).toContainText('isn\u2019t answering');
  expect(await more.locator('.transcript-find-searching').evaluate((element) => element.scrollWidth <= element.clientWidth), 'its sentence is whole').toBe(true);
  await picture('away');
  await places({ up: true, finds: { served: false } });
  await field.fill('gyroscope');
  await expect(count).toHaveText('0');
  await bar.getByRole('button', { name: 'Search earlier messages' }).click();
  await expect(more).toHaveText('Searching earlier messages\u2026');
  await field.press('Escape');
  await expect(bar.getByRole('button', { name: 'Search earlier messages' })).toBeVisible();
  await field.press('Escape');
  await expect(bar).toHaveCount(0);

  // A place in what the present draws: the words it names are marked there, as they are in a far window
  await page.evaluate((said) => (window as unknown as HarnessWindow).__maws_harness.reach('written', said), words);
  await expect(page.locator('[data-present] [data-landed]')).toContainText(words);
  expect(await page.evaluate(() => [...((CSS.highlights as unknown as Map<string, Iterable<Range>>).get('transcript-place') ?? [])].map(String))).toEqual([words]);
  await settle(page, 1500);
  await picture('words-in-the-present');
  expect(harness.consoleErrors()).toEqual([]);
});

test('a conversation no session is in opens to be read in a tab of its own, and says where it can\u2019t be', async ({ harness }, testInfo) => {
  test.setTimeout(240_000);
  const { page } = harness;
  await harnessReady(page);
  const { places, picture } = placesOn(page, testInfo, 'ended');
  const far = page.locator('[data-far]');
  const reading = page.locator('[data-reading]');
  const read = (n: number, of?: 'nobody') => page.evaluate(([turn, whose]) => (window as unknown as HarnessWindow).__maws_harness.readEarlier(turn, whose), [n, of] as const);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.loadPaged('synthetic/120', 50));
  await places({ planted: [{ turn: 8, words: 'brass gauge' }] });

  // The session started over since: said where the person is, with Open, over the present, which is there to go back to
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.reachEarlier(30));
  const said = page.getByTestId('place');
  await expect(said).toContainText('This session has started over since.');
  await expect(far).toHaveCount(0);
  await picture('moved-on');
  await said.getByRole('button', { name: 'Open' }).click();
  await expect(far.getByRole('heading', { name: 'From this session\u2019s earlier conversation' })).toBeVisible();
  await expect(far.locator('[data-landed]')).toBeInViewport();
  await settle(page, 300);
  await picture('earlier');
  await far.locator('.far-now').click();
  await expect(far).toHaveCount(0);

  // From outside any session: where it can't be read, the tab says so and closes
  await read(30, 'nobody');
  await expect(reading).toContainText('This conversation can\u2019t be opened.');
  await picture('unavailable');
  await reading.getByRole('button', { name: 'Close' }).click();
  await expect(reading).toHaveCount(0);
  await places({ served: false });
  await read(30);
  await expect(reading).toContainText('needs a newer MAWS for this.');
  await picture('older');
  await reading.getByRole('button', { name: 'Close' }).click();
  await places({ served: true });
  // Its machine has nothing of it and another one lists it by now: that is said, and gone to only by the person
  await places({ moved: true });
  await read(30);
  await expect(reading).toContainText('This conversation has moved.');
  await expect(reading.getByRole('button', { name: 'Open' })).toBeVisible();
  await picture('moved');
  await reading.getByRole('button', { name: 'Close' }).click();
  await places({ moved: false });

  // Read: its title, when and where it ended, the message; no way back and nothing to write in; and Find goes through it
  await read(30);
  await expect(far).toHaveAttribute('data-far', 'ended');
  await expect(far.getByRole('heading', { name: 'Gauge readings moved to the new store' })).toBeVisible();
  await expect(far.locator('.far-heading')).toContainText(/Ended .* \u00b7 on this Mac/);
  await expect(far.locator('[data-landed]')).toBeInViewport();
  await expect(far.locator('.far-now')).toHaveCount(0);
  await expect(reading.locator('textarea, [contenteditable="true"]')).toHaveCount(0);
  await settle(page, 300);
  await picture('read');
  await harnessKey(page, 'transcript.find');
  const bar = findBar(page);
  await findField(bar).fill('brass gauge');
  await expect(bar.locator('.transcript-find-count > span:not(.sr-only)')).toHaveText('0');
  await bar.getByRole('button', { name: 'Search earlier messages' }).click();
  await expect(bar.locator('.transcript-find-count > span:not(.sr-only)')).toHaveText('1 / 1', { timeout: 30_000 });
  await expect(far).toHaveAttribute('data-far', 'ended');
  await expect(far.getByText('brass gauge').first()).toBeInViewport();
  await settle(page, 300);
  await picture('found');
  expect(harness.consoleErrors()).toEqual([]);
});

// ---- UX wave U3b, landing 1 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, M6) -------------
// What happy-dom cannot hold: the unit tests pin each row's structure, this scene a code block's frame and what the
// clipboard gets from it, on a fixture written for it (test/fixtures/transcript/events/column-blocks; invented content,
// X1 events in the shapes the model's tests write). Each claim names its ruling in the document's Decision Log (R6 to R9).

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
// A pixel claim held to a pixel (a rounding of layout, never a different rule)
const expectNear = (actual: number, expected: number, message: string) => expect(Math.abs(actual - expected), `${message}: ${actual} against ${expected}`).toBeLessThanOrEqual(1);

// The transcript's pane `width` px wide (the harness lays it out as flex-1), settled.
async function paneWidth(page: Page, width: number) {
  await page.evaluate((w) => {
    document.querySelector<HTMLElement>('[data-transcript-scroller]')!.closest<HTMLElement>('.transcript')!.style.flex = `0 0 ${w}px`;
  }, width);
  await settle(page, 300);
}
// The three values of `appearance.transcriptWidth` (settings-tab/transcript-width.ts): the column `--measure` the
// transcript's rows share, set at the document's root.
const TRANSCRIPT_WIDTHS = [768, 960, 1280] as const;
// A window with room for the widest column (1280 px, the pane's scrollbar beside it), the pane on the harness's flex-1.
async function roomForWidths({ app, page }: MawsLaunch) {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(1440, 820)); // 820: the e2e launch's own default height
  await page.waitForFunction(() => window.innerWidth === 1440);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-transcript-scroller]')!.closest<HTMLElement>('.transcript')!.style.flex = '';
  });
  await settle(page, 300);
}
// The transcript width set as the app sets it (applyTranscriptWidth: the default removes the root's `--measure`, the
// others set it), settled, and the text column it gives held: the width less the column's two 16 px pads.
async function transcriptWidth(page: Page, width: (typeof TRANSCRIPT_WIDTHS)[number]) {
  await page.evaluate((w) => {
    if (w === 768) document.documentElement.style.removeProperty('--measure');
    else document.documentElement.style.setProperty('--measure', `${w}px`);
  }, width);
  await settle(page, 300);
  const column = await page.evaluate(() => {
    const row = document.querySelector('[data-transcript-scroller] .transcript-row')!;
    const style = getComputedStyle(row);
    return row.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
  expectNear(column, width - 32, `the transcript width ${width}: its text column`);
}
// A row brought into the list's mounted range and settled, so a measurement in the page finds it.
async function mounted(page: Page, row: Locator) {
  await row.scrollIntoViewIfNeeded();
  await settle(page, 200);
}
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

// The words of the column-blocks fixture's fences (test/fixtures/transcript/events/column-blocks.events.jsonl)
const CHECKSUM_LINE = 'gauge_offset_reading_'.repeat(15).slice(0, 300);
const BENCH_LINES = ['north_bench_reading_', 'south_bench_reading_', 'west_bench_readings_'].map((word) => word.repeat(10));

// Acceptance 4 (O-07; decision 7, R6 to R9): a fenced block is Streamdown's, restyled. At each transcript width (the
// setting's 768, 960 and 1280 px): one frame (its outer box carries the one border and ground, at the table's radius)
// exactly the text column's width; no header band, the code starting where the frame's padding ends; long lines wrap inside it and nothing scrolls sideways; the
// first two source lines keep 32 px at their end on every line they wrap to, the third does not; the copy control is a
// 24 px target on its own ground and covers none of those lines' text; the body keeps its 480 px bound and scrolls down,
// which leaves the control in its place, and the control's row is sticky in the transcript's viewport (R8).
// The control copies the fence's one line as it is, and a selection of a whole block copied by hand has a line end
// between source lines only.
test('a code block wraps its long lines in one frame the column’s width, with no band over it and its copy control clear of the first lines’ text; the control and a selection copy the source’s line ends', async ({ harness }) => {
  const { page, app } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'events/column-blocks');
  const answer = page.locator('[data-kind="assistant_text"] .transcript-answer');
  const fence = (text: string) => answer.locator('[data-streamdown="code-block"]').filter({ hasText: text });
  const [checksum, bench, loader] = [fence(CHECKSUM_LINE.slice(0, 40)), fence(BENCH_LINES[0]!.slice(0, 40)), fence('const step_40')];
  const tableRadius = await answer.locator('[data-streamdown="table-wrapper"]').first().evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
  const measure = (block: Locator) =>
    block.evaluate((frame) => {
      const box = (el: Element) => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      const textRects = (el: Element) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }));
      };
      const row = frame.closest('.transcript-row')!;
      const rowStyle = getComputedStyle(row);
      const style = getComputedStyle(frame);
      const body = frame.querySelector('[data-streamdown="code-block-body"]')!;
      const pre = body.querySelector('pre')!;
      const actions = frame.querySelector('[data-streamdown="code-block-actions"]')!;
      return {
        column: { left: box(row).left + parseFloat(rowStyle.paddingLeft), width: box(row).width - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight) },
        frame: box(frame),
        look: { border: style.borderTopWidth, ground: style.backgroundColor, radius: style.borderTopLeftRadius, bodyBorder: getComputedStyle(body).borderTopWidth, bodyGround: getComputedStyle(body).backgroundColor, preGround: getComputedStyle(pre).backgroundColor },
        header: getComputedStyle(frame.querySelector('[data-streamdown="code-block-header"]')!).display,
        band: box(body).top - (box(frame).top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)),
        sideways: [frame, body, pre].map((el) => el.scrollWidth - el.clientWidth),
        lines: Array.from(pre.querySelector('code')!.children).map((line) => ({ box: box(line), pad: getComputedStyle(line).paddingRight, text: textRects(line) })),
        button: box(frame.querySelector('[data-streamdown="code-block-copy-button"]')!),
        controlGround: getComputedStyle(actions).backgroundColor,
        // the 480 px bound (STREAMDOWN_OPTIONS.codeBlockMaxHeight), on whichever of the body's boxes Streamdown puts it
        bound: [body, ...Array.from(body.querySelectorAll('*'))].filter((el) => getComputedStyle(el).maxHeight === '480px').map((el) => ({ client: el.clientHeight, scroll: el.scrollHeight })),
      };
    });

  await roomForWidths(harness);
  for (const width of TRANSCRIPT_WIDTHS) {
    await transcriptWidth(page, width);
    await mounted(page, checksum);
    const one = await measure(checksum);
    const three = await measure(bench);
    for (const [name, m] of [['the checksum fence', one], ['the bench fence', three]] as const) {
      expectNear(m.frame.width, m.column.width, `${width} px, ${name}: one frame exactly the column’s width`);
      expectNear(m.frame.left, m.column.left, `${width} px, ${name}: at the column’s left edge`);
      expect(m.header, `${width} px, ${name}: no header`).toBe('none');
      expect(Math.abs(m.band), `${width} px, ${name}, R6: no band over the code (${m.band} px)`).toBeLessThanOrEqual(1);
      expect(m.sideways.every((overflow) => overflow <= 0), `${width} px, ${name}: nothing scrolls sideways (${m.sideways.join(', ')})`).toBe(true);
      expect(m.look.border, `${name}, R7: the outer box carries the border`).not.toBe('0px');
      expect(m.look.ground, `${name}, R7: and the ground`).not.toBe(TRANSPARENT);
      expect([m.look.bodyBorder, m.look.bodyGround, m.look.preGround], `${name}, R7: the body and its pre carry neither`).toEqual(['0px', TRANSPARENT, TRANSPARENT]);
      expect(m.look.radius, `${name}, R7: the table’s radius`).toBe(tableRadius);
      expect(m.button.width >= 24 && m.button.height >= 24, `${name}, R9: the copy control is a 24 px target (${m.button.width} × ${m.button.height})`).toBe(true);
      expect(m.controlGround, `${name}, R8: the sticky control has its ground`).not.toBe(TRANSPARENT);
      for (const line of m.lines.slice(0, 2)) expect(line.text.some((rect) => overlaps(rect, m.button)), `${width} px, ${name}: the control covers none of the first lines’ text`).toBe(false);
    }
    expect(new Set(one.lines[0]!.text.map((rect) => Math.round(rect.top))).size, `${width} px: the 300-character line wraps`).toBeGreaterThan(1);
    // R7's room: 32 px at the end of every line source lines 1 and 2 wrap to; line 3 runs to the frame's edge
    const [first, second, third] = three.lines;
    for (const [n, line] of [[1, first!], [2, second!]] as const) {
      expect(line.pad, `${width} px: source line ${n} keeps 32 px at its end`).toBe('32px');
      expect(Math.max(...line.text.map((rect) => rect.right)), `${width} px: no drawn line of source line ${n} reaches into its 32 px`).toBeLessThanOrEqual(line.box.right - 32 + 0.5);
    }
    expect(third!.pad, `${width} px: source line 3 keeps none`).toBe('0px');
    expect(Math.max(...third!.text.map((rect) => rect.right)), `${width} px: source line 3’s drawn lines run past where the room starts`).toBeGreaterThan(third!.box.right - 32);
  }
  // the body's 480 px bound, and the code scrolls down inside it; scrolling the code leaves the control where it is, at the
  // frame's top right (R8)
  await mounted(page, loader);
  const tall = await measure(loader);
  expect(tall.bound, 'the body keeps its 480 px bound').toHaveLength(1);
  const [boxed] = tall.bound;
  expect(boxed!.client <= 480 && boxed!.scroll > boxed!.client, `the forty lines are taller than it (${boxed!.client} of ${boxed!.scroll} px)`).toBe(true);
  const codeScroll = await loader.evaluate((frame) => {
    const body = frame.querySelector<HTMLElement>('[data-streamdown="code-block-body"]')!;
    const viewport = [body, ...Array.from(body.querySelectorAll<HTMLElement>('*'))].find((el) => getComputedStyle(el).maxHeight === '480px')!;
    const control = frame.querySelector('[data-streamdown="code-block-copy-button"]')!;
    const place = () => {
      const [outer, own] = [frame.getBoundingClientRect(), control.getBoundingClientRect()];
      return { top: Math.round(own.top - outer.top), right: Math.round(outer.right - own.right) };
    };
    const before = place();
    const scroller = frame.closest<HTMLElement>('[data-transcript-scroller]');
    const [outer, port] = [frame.getBoundingClientRect(), scroller?.getBoundingClientRect()];
    const stands = { frameTop: Math.round(outer.top - (port?.top ?? 0)), frameHeight: Math.round(outer.height), viewport: scroller?.clientHeight ?? null, scrolled: Math.round(scroller?.scrollTop ?? -1), window: window.innerHeight };
    viewport.scrollTop = 200;
    return { overflow: getComputedStyle(viewport).overflowY, offset: viewport.scrollTop, before, after: place(), stands };
  });
  expect(['auto', 'scroll'], `the code’s viewport scrolls down (${codeScroll.overflow})`).toContain(codeScroll.overflow);
  expect(codeScroll.offset, 'an offset set on the code’s viewport holds').toBeGreaterThan(0);
  expect(codeScroll.after, 'R8: scrolling the code leaves the control in its place').toEqual(codeScroll.before);
  expect(codeScroll.before.top <= 16 && codeScroll.before.right <= 16, `R8: that place is the frame’s top right (${JSON.stringify(codeScroll.before)}; the frame in the list’s viewport: ${JSON.stringify(codeScroll.stands)})`).toBe(true);
  // sticky: with the frame's top scrolled 160 px above the transcript's viewport, the control stays in view inside it.
  // The fence ends the fixture and the list has no trailing space, so in a 900 px window the scroll would stop short:
  // for this step the viewport is capped at 300 px, shorter than the frame, so the list can carry its top that far up (the
  // window cannot be made that short: main gives it a 600 px minimum height, src/main/window.ts).
  await page.evaluate(() => void (document.querySelector<HTMLElement>('[data-transcript-scroller]')!.style.maxHeight = '300px'));
  await settle(page, 300);
  await mounted(page, loader);
  const stuck = await loader.evaluate(async (frame) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const control = frame.querySelector('[data-streamdown="code-block-copy-button"]')!;
    let sticky = false;
    for (let el = control.parentElement; el !== null && el !== frame; el = el.parentElement) sticky = sticky || getComputedStyle(el).position === 'sticky';
    scroller.scrollTop += frame.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 160;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const [view, outer, own] = [scroller.getBoundingClientRect(), frame.getBoundingClientRect(), control.getBoundingClientRect()];
    return { sticky, above: Math.round(view.top - outer.top), fromViewTop: Math.round(own.top - view.top), inside: own.bottom <= outer.bottom, viewport: scroller.clientHeight, frameHeight: Math.round(outer.height) };
  });
  expect(stuck.sticky, 'R8: the control’s row is sticky').toBe(true);
  expect(stuck.above, `the frame’s top is above the viewport (a ${stuck.viewport} px viewport, a ${stuck.frameHeight} px frame)`).toBeGreaterThan(100);
  expect(stuck.fromViewTop, 'R8: the control stays at the viewport’s top, not scrolled away with the frame’s').toBeGreaterThanOrEqual(-1);
  expect(stuck.inside, 'and inside its frame').toBe(true);
  await page.evaluate(() => void (document.querySelector<HTMLElement>('[data-transcript-scroller]')!.style.maxHeight = ''));
  await settle(page, 300);

  // the clipboard: the control takes the fence's one line as it is; a selection copied by hand, a line end between the
  // source lines only (a soft wrap is no character), with at most the one a selection that ends a block carries
  const pasteboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const benchText = BENCH_LINES.join('\n');
  await withNativeClipboard(app, [CHECKSUM_LINE, `${CHECKSUM_LINE}\n`, benchText, `${benchText}\n`], async () => {
    await mounted(page, checksum);
    await checksum.hover();
    await checksum.locator('[data-streamdown="code-block-copy-button"]').click();
    await expect.poll(async () => (await pasteboard()).replace(/\n$/, ''), { message: 'the control copies the one source line' }).toBe(CHECKSUM_LINE);
    await mounted(page, bench);
    await bench.evaluate((frame) => {
      const range = document.createRange();
      range.selectNodeContents(frame.querySelector('pre code')!);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    await app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((contents) => contents.getURL() === url)!.copy(), page.url());
    await expect.poll(async () => (await pasteboard()).replace(/\n$/, ''), { message: 'a selection copied by hand holds exactly the source’s line ends' }).toBe(benchText);
  });
  expect(harness.consoleErrors()).toEqual([]);
});

// ---- UX wave U3b, landing 2 (M11): find and the prompt keys over the harness -------------------------------------------
// docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, acceptance 16, 17, 18, 23 and 24, their halves in
// the transcript (the composer's are in the product's scenes). A scene's keys never reach the macOS menu, so the five
// transcript keys run through `__maws_harness.key`, which runs the app's own handler table (PANE_KEYS) on the harness's
// one transcript, opted into the keys as a session pane's; the find field's Enter, ⇧Enter and Esc and the arrows are real
// presses. `events/find-clips` (test/fixtures/transcript/events/find-clips.events.jsonl, invented) holds one phrase per
// clipping case, each in no other drawn text, so a query's count is known: turn 2 a finished turn's commentary ("amber
// lantern") and a run's call line ("copper flume"), "marker stone" four times over turns 2 and 3, "게이지" twice; turn 3 a
// thirty-line bubble ("violet orchard" on line 26, past its nineteen-line fold); turn 4 a command's output ("cobalt
// ridge" on line 5, below its two-line clamp); turn 5 a message's body ("silver heron"), a notice's detail ("granite
// ledger") and a one-line message a narrow column cuts ("plum meridian" at its end); "pewter" in the bubble, the output
// and the message's body; turn 6 a table twelve columns wide and forty rows tall ("teal compass" in row 2's last column,
// "rust beacon" in row 36); turn 7 a seventy-line code block ("saffron kite" ending a long line 30, "ivory spindle" on
// line 60); turn 8 a forty-line pasted block ("jade turbine" on its line 32); turn 9 a call whose line a narrow column
// cuts ("hazel quarry" at its end); turn 10 eighty paragraphs, then a fence ("obsidian gate") far below its row's top.

const harnessKey = (page: Page, id: TranscriptKey) => page.evaluate((key) => (window as unknown as HarnessWindow).__maws_harness.key(key), id);
// The harness's transcript opted into the five keys, as a session pane's is; a scene that uses them asks first (off by
// default, so the measured scenes read base against landing mount the transcript as base does)
const harnessKeys = (page: Page, on = true) => page.evaluate((value) => (window as unknown as HarnessWindow).__maws_harness.transcriptKeys(value), on);
const FIND_CLIPS = 'events/find-clips';

// The list at its top, settled: a new query's current match is then its first (decision 30)
// (a reader's wheel first: the list leaves its follow of the end only on the reader's intent, P2-C, so a bare write of
// the offset is taken back by the follow), and checked held at 0
async function listToTop(page: Page) {
  await page.locator('[data-transcript-scroller]').evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 }));
    el.scrollTop = 0;
  });
  await settle(page, 300);
  await expect.poll(async () => [await scrollerTop(page), await page.waitForTimeout(200).then(() => scrollerTop(page))], { message: 'the list holds at its first rows' }).toEqual([0, 0]);
}
// ⌘F, as its handler runs it: the bar opens with the caret in its field
async function openFind(page: Page): Promise<Locator> {
  await harnessKey(page, 'transcript.find');
  const bar = findBar(page);
  await expect(bar, 'the find bar opens').toBeVisible();
  await expect(findField(bar), 'the caret is in its field').toBeFocused();
  return bar;
}
// A query whose one match is a clipping case: counted 1 / 1, then brought into view through everything that clips it
// (and, given `at`, the match is in that row and searched scope)
async function findOne(page: Page, bar: Locator, query: string, what: string, at?: { row: string; part?: string }): Promise<CurrentMatch> {
  await findField(bar).fill(query);
  await expectFindAt(bar, 1, 1);
  const message = `${what}: "${query}" lies inside every clipping ancestor and the list's band under the bar`;
  return at === undefined ? expectCurrentInView(page, query, message) : expectCurrentAt(page, query, at, message);
}
const frameOf = (page: Page, kind: string, text: string) => page.locator(`.transcript-row[data-kind="${kind}"]`).filter({ hasText: text });
const blurAll = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test('find: Enter and ⌘G step on, ⇧Enter and ⇧⌘G back, the count follows and wraps, the field keeps the keyboard; Esc gives the focus back; ⌘G on a closed bar steps on from the match it left', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, FIND_CLIPS);
  await listToTop(page);
  await harnessKeys(page);
  const row = frameOf(page, 'user', 'Check the quillwork ledger.');
  await row.focus();
  const bar = await openFind(page);
  const field = findField(bar);
  // the marks' two rules survive the build: a CSS minifier that drops `::highlight` leaves every match unmarked
  const rules = await page.evaluate(() => Array.from(document.styleSheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules).map((rule) => (rule as CSSStyleRule).selectorText ?? '');
    } catch {
      return [];
    }
  }).filter((selector) => selector.includes('::highlight(')));
  expect(rules, 'the page’s style sheets hold both highlights’ rules').toEqual(expect.arrayContaining(['::highlight(transcript-find)', '::highlight(transcript-find-current)']));
  // the bar's dock spans the transcript's width and takes no press where it draws nothing
  const through = await page.evaluate(() => {
    const dock = document.querySelector('.transcript-top')!.getBoundingClientRect();
    const own = document.querySelector('[data-transcript-find]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(dock.left + 40, own.top + own.height / 2);
    return hit !== null && hit.closest('.transcript-top') === null;
  });
  expect(through, 'the dock takes no press beside the bar').toBe(true);
  // four: turn 2's prompt, twice in its answer (its first and second ranges), turn 3's bubble on its line 28, past the fold
  const MARKER = [{ row: 'user:u-find-2' }, { row: 'text:msg-find-4:0', nth: 0 }, { row: 'text:msg-find-4:0', nth: 1 }, { row: 'user:u-find-3' }];
  await field.fill('marker stone');
  await expectFindAt(bar, 1, 4);
  await expectCurrentAt(page, 'marker stone', MARKER[0], 'the new query’s first match, the list at its top');
  const steps: [string, () => Promise<unknown>, number][] = [
    ['Enter', () => field.press('Enter'), 2],
    ['⌘G', () => harnessKey(page, 'transcript.findNext'), 3],
    ['Enter', () => field.press('Enter'), 4],
    ['Enter past the last (wraps)', () => field.press('Enter'), 1],
    ['⇧Enter before the first (wraps)', () => field.press('Shift+Enter'), 4],
    ['⇧⌘G', () => harnessKey(page, 'transcript.findPrevious'), 3],
  ];
  for (const [name, step, at] of steps) {
    await step();
    await expectFindAt(bar, at, 4);
    await expectCurrentAt(page, 'marker stone', MARKER[at - 1], `after ${name}, match ${at}`);
    await expect(field, `after ${name} the field keeps the keyboard`).toBeFocused();
  }

  await field.press('Escape');
  await expect(bar, 'Esc closes the bar').toHaveCount(0);
  await expect(row, 'Esc gives the focus back to the row that had it before ⌘F').toBeFocused();

  await harnessKey(page, 'transcript.findNext');
  await expect(findBar(page), '⌘G with the bar closed opens it').toBeVisible();
  await expect(findField(findBar(page))).toHaveValue('marker stone');
  await expectFindAt(findBar(page), 4, 4); // on from the third, the one the bar was closed on
  await expectCurrentAt(page, 'marker stone', MARKER[3], '⌘G on a closed bar, on from the third');
  await expect(row, '⌘G leaves the keyboard where it was').toBeFocused();
  expect(harness.consoleErrors()).toEqual([]);
});

// Each case's starting state is read before its query: what folds or clips the words (closed, folded, cut, unscrolled),
// and the words out of view (`hiddenBefore`); then find brings them in, and the current match is the one expected, in its
// row and its searched scope.
const toTurn = async (page: Page, n: number) => {
  await page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(turn), n);
  await settle(page, 300);
};
async function expectHidden(page: Page, target: string, what: string, how?: RegExp) {
  const hidden = await hiddenBefore(page, target);
  expect(hidden, `${what}: "${target}" is out of view before find runs`).not.toEqual([]);
  if (how) expect(hidden, `${what}: what hides "${target}" before find runs`).toEqual(expect.arrayContaining([expect.stringMatching(how)]));
}

test('find: a match is brought into view through what folds it: a finished turn, a closed run, a message’s body, a notice’s detail, a bubble past its fold, a command past its clamp, a pasted block', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, FIND_CLIPS);
  await harnessKeys(page);
  await listToTop(page);
  const bar = await openFind(page);
  const turnLine = (turn: number) => page.locator(`[data-row-id="divider:turn:u-find-${turn}"] .transcript-disclosure`);

  // a finished turn's commentary: the turn folded, its commentary not drawn
  await expect(turnLine(2), 'turn 2 is folded').toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('[data-row-id="text:msg-find-3:0"]'), 'its commentary is not drawn').toHaveCount(0);
  await expectHidden(page, 'amber lantern', 'a finished turn’s commentary');
  await findOne(page, bar, 'amber lantern', 'a finished turn’s commentary (the turn opens)', { row: 'text:msg-find-3:0' });
  await expect(turnLine(2), 'find opened the turn').toHaveAttribute('aria-expanded', 'true');

  // a call's line in a closed run, whose own line names two others of its calls: the turn open, as a reader opens it, and
  // its run drawn closed
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(2));
  const run = page.locator('[data-row-id="group:cell:toolu_find_flume"] .transcript-run-line');
  await expect(run, 'the run is drawn closed').toHaveAttribute('aria-expanded', 'false');
  await expectHidden(page, 'copper flume', 'a call’s line in a closed run');
  await findOne(page, bar, 'copper flume', 'a call’s line in a closed run (the run opens)');
  await expect(run, 'the run is open').toHaveAttribute('aria-expanded', 'true');

  // a message's body past its second line and a notice's detail: the message and the notice closed (a peer's messages
  // are the finished turn's work, so the turn is opened first, as a reader opens it; a finished turn opening is the
  // first case's)
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(5));
  await toTurn(page, 5);
  const message = page.locator('[data-row-id="agentmsg:f28"]');
  const notice = page.locator('[data-row-id="notice:f29:0"]');
  await expect(message.locator('.transcript-peer-more'), 'the message is closed').toHaveAttribute('aria-expanded', 'false');
  await expectHidden(page, 'silver heron', 'the third line of a message', /transcript-peer-body downward/);
  await findOne(page, bar, 'silver heron', 'the third line of a message (the message opens)', { row: 'agentmsg:f28', part: 'body' });
  await expect(message.locator('.transcript-peer-more')).toHaveAttribute('aria-expanded', 'true');
  await toTurn(page, 5);
  await expect(notice.locator('.transcript-line-words'), 'the notice’s line is closed').toHaveAttribute('aria-expanded', 'false');
  await expect(notice.locator('[data-find-part="detail"]'), 'its detail is not drawn').toHaveCount(0);
  await expectHidden(page, 'granite ledger', 'a notice’s detail');
  await findOne(page, bar, 'granite ledger', 'a notice’s detail (its line opens)', { row: 'notice:f29:0', part: 'detail' });
  await expect(notice.locator('.transcript-line-words')).toHaveAttribute('aria-expanded', 'true');

  // a bubble past its fold: drawn to its nineteenth line, "Show more" under it
  await toTurn(page, 3);
  const bubble = page.locator('[data-row-id="user:u-find-3"]');
  await expect(bubble.getByRole('button', { name: 'Show more' }), 'the bubble is folded').toBeVisible();
  await expectHidden(page, 'violet orchard', 'a bubble’s line 26');
  await findOne(page, bar, 'violet orchard', 'a bubble past its nineteen-line fold (the bubble opens)', { row: 'user:u-find-3' });
  await expect(bubble.getByRole('button', { name: 'Show less' })).toBeVisible();

  // a command's output past its two-line clamp: clamped, not open
  await toTurn(page, 4);
  const output = page.locator('[data-row-id="local:o-find-4"] .transcript-command-output');
  await expect(output, 'the output is clamped').toHaveAttribute('data-collapsed', '');
  await expect(output).not.toHaveAttribute('data-open', '');
  await expectHidden(page, 'cobalt ridge', 'a command’s output line 5');
  await findOne(page, bar, 'cobalt ridge', 'a command’s output below its two-line clamp (the line opens)', { row: 'local:o-find-4', part: 'output' });
  await expect(output).toHaveAttribute('data-open', '');

  // a pasted block's line 32: its chip closed, the block not drawn
  await toTurn(page, 8);
  const hall = page.locator('[data-row-id="user:u-find-8"]');
  await expect(hall.locator('.transcript-pasted > .transcript-disclosure'), 'the pasted block’s chip is closed').toHaveAttribute('aria-expanded', 'false');
  await expect(hall.locator('.transcript-pasted-text'), 'the pasted block is not drawn').toHaveCount(0);
  await expectHidden(page, 'jade turbine', 'a pasted block’s line 32');
  await findOne(page, bar, 'jade turbine', 'a pasted block’s line 32 (its chip opens, its own scroller moves)', { row: 'user:u-find-8' });
  const pasted = hall.locator('.transcript-pasted-text');
  await expect(pasted).toBeVisible();
  expect(await pasted.evaluate((pre) => pre.scrollTop), 'the pasted block scrolled down to its line').toBeGreaterThan(0);
  expect(harness.consoleErrors()).toEqual([]);
});

test('find: a match is brought into view inside a table’s and a code block’s own scrollers, clear of the code block’s copy control, and in a block not yet rendered far down its row', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, FIND_CLIPS);
  await harnessKeys(page);
  await listToTop(page);
  const bar = await openFind(page);
  const tableScroller = page.locator('[data-row-id="text:msg-find-7:0"] [data-streamdown="table-wrapper"] > :last-child');
  const codeBlock = (text: string) => page.locator('[data-streamdown="code-block"]').filter({ hasText: text });
  const scrolledIn = (block: Locator) => block.evaluate((element) => [element, ...Array.from(element.querySelectorAll('*'))].some((each) => each.scrollTop > 0 || each.scrollLeft > 0));

  // a wide table's far right column: the table unscrolled, the column cut on its right
  await toTurn(page, 6);
  expect(await tableScroller.evaluate((element) => [element.scrollLeft, element.scrollTop]), 'the table is unscrolled').toEqual([0, 0]);
  await expectHidden(page, 'teal compass', 'a wide table’s far right column', /sideways/);
  await findOne(page, bar, 'teal compass', 'a wide table’s far right column (the table’s scroller moves sideways)', { row: 'text:msg-find-7:0' });
  expect(await tableScroller.evaluate((element) => element.scrollLeft), 'the table scrolled sideways').toBeGreaterThan(0);
  // a row below the table's 320 px bound: below the table's own viewport
  await expectHidden(page, 'rust beacon', 'row 36 of the table', /downward/);
  await findOne(page, bar, 'rust beacon', 'a row below the table’s 320 px bound (its scroller moves down)', { row: 'text:msg-find-7:0' });
  expect(await tableScroller.evaluate((element) => element.scrollTop), 'the table scrolled down').toBeGreaterThan(0);

  // line 60 of a code block: the block unscrolled, the line below its 480 px viewport
  await toTurn(page, 7);
  expect(await scrolledIn(codeBlock('ivory spindle')), 'the code block is unscrolled').toBe(false);
  await expectHidden(page, 'ivory spindle', 'line 60 of a code block', /downward/);
  await findOne(page, bar, 'ivory spindle', 'line 60 of a code block below its 480 px viewport (the block’s scroller moves)', { row: 'text:msg-find-8:0' });
  expect(await scrolledIn(codeBlock('ivory spindle')), 'the code block’s own viewport scrolled').toBe(true);
  // the end of line 30, now above the block's viewport, where the sticky copy control can stand
  await expectHidden(page, 'saffron kite', 'the end of the code block’s line 30');
  await findOne(page, bar, 'saffron kite', 'the end of a long wrapped line, where the sticky copy control can stand (R8)', { row: 'text:msg-find-8:0' });

  // a fence eighty paragraphs down its row: its row's top in view, the fence far below the list's band
  await toTurn(page, 10);
  await expectHidden(page, 'obsidian gate', 'a fence eighty paragraphs down');
  await findOne(page, bar, 'obsidian gate', 'a code block eighty paragraphs down its row (content-visibility: auto until reached)', { row: 'text:msg-find-12:0' });
  expect(harness.consoleErrors()).toEqual([]);
});

test('find: in a narrow column, a call’s cut line is drawn whole for its match, and a message cut at its second line is counted once, in its opened body', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, FIND_CLIPS);
  await harnessKeys(page);
  await paneWidth(page, 420);
  await listToTop(page);
  const bar = await openFind(page);

  // a call's line the column cuts: its turn and its run open, as a reader opens them, and its label cut at its end
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(9));
  await toTurn(page, 9);
  const run = page.locator('[data-row-id="group:cell:toolu_find_drift"] .transcript-run-line');
  if ((await run.getAttribute('aria-expanded')) === 'false') await run.click();
  const label = page.locator('[data-row-id="group:cell:toolu_find_drift"] .transcript-cell-label').filter({ hasText: 'hazel quarry' });
  await expect(label, 'the call’s line is drawn').toBeVisible();
  await expect(label, 'the label is drawn cut, not whole').not.toHaveAttribute('data-whole', '');
  await expectHidden(page, 'hazel quarry', 'the end of a call’s line the column cuts', /sideways/);
  await findOne(page, bar, 'hazel quarry', 'the end of a call’s line the column cuts');
  await expect(label, 'the label holding the current match is drawn whole').toHaveAttribute('data-whole', '');
  // With a different scrollbar width the space inside the match can land just beyond the clipping edge.
  await paneWidth(page, 424);
  await expectCurrentInView(page, 'hazel quarry', 'the highlight still fits when its space reaches the line break');
  await paneWidth(page, 420);

  // a message of one line the narrower column draws on more than two: its turn open (a peer's messages are its work), the
  // message closed, its end past the second line
  await paneWidth(page, 320);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(5));
  await toTurn(page, 5);
  const crew = page.locator('[data-row-id="agentmsg:f30"]');
  await expect(crew.locator('.transcript-peer-more'), 'the message is closed').toHaveAttribute('aria-expanded', 'false');
  await expectHidden(page, 'plum meridian', 'the end of a message the column cuts', /transcript-peer-body downward/);
  // 1 / 1: its words are drawn once, closed or open
  await findOne(page, bar, 'plum meridian', 'the end of a message the column cuts', { row: 'agentmsg:f30', part: 'body' });
  await expect(crew.locator('.transcript-peer-more'), 'the message opened').toHaveAttribute('aria-expanded', 'true');
  expect(harness.consoleErrors()).toEqual([]);
});

// ---- the prompt keys (acceptance 23 and 24): over sixty synthetic turns, each prompt's row `user:u<n>`

const PROMPTS = 'synthetic/60';
const promptRow = (page: Page, n: number) => page.locator(`[data-row-id="user:u${n}"] .transcript-row`);
// Where a row's frame stands under the list's top edge, in px
const underTop = (row: Locator) =>
  row.evaluate((frame) => frame.getBoundingClientRect().top - frame.closest('[data-transcript-scroller]')!.getBoundingClientRect().top);
// The first prompt after the first row in view, as the list's offset gives it (decision 24's start with no place kept)
const promptAfterView = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const top = scroller.getBoundingClientRect().top;
    const items = Array.from(scroller.querySelectorAll<HTMLElement>('[data-index]')).sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
    const first = items.findIndex((item) => item.getBoundingClientRect().bottom > top + 0.5);
    return items.slice(first + 1).find((item) => item.querySelector('.transcript-row[data-kind="user"][data-message]') !== null)?.getAttribute('data-row-id') ?? null;
  });
const reducedMotion = (page: Page) => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);

// A prompt the chord brought to the top: 20 px under the list's top, tinted (its bubble's fade), and holding the keyboard
// A prompt chord, as its handler runs it, with the list's offset before it kept for a landing's diagnosis
let chordFrom: number | null = null;
async function chord(page: Page, id: 'transcript.previousPrompt' | 'transcript.nextPrompt') {
  chordFrom = await scrollerTop(page);
  await harnessKey(page, id);
}
// Where a landing stands, for a failure to say whether the list or the scene is off: the prompt's item (the virtual
// row) and its frame under the list's top, the list's offset before the chord and now, and the item's height against
// a user row's first guess (`ESTIMATES.user` in Transcript.tsx)
const landingOf = (page: Page, n: number) =>
  page.evaluate(([turn, before]) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const top = scroller.getBoundingClientRect().top;
    const item = scroller.querySelector<HTMLElement>(`[data-row-id="user:u${turn}"]`);
    const frame = item?.querySelector<HTMLElement>('.transcript-row') ?? null;
    return {
      itemTop: item ? Math.round(item.getBoundingClientRect().top - top) : null,
      frameTop: frame ? Math.round(frame.getBoundingClientRect().top - top) : null,
      itemStyleTop: item?.style.top ?? null,
      scrollTopBefore: before,
      scrollTopNow: scroller.scrollTop,
      itemHeight: item ? Math.round(item.getBoundingClientRect().height) : null,
      estimatedHeight: 96,
    };
  }, [n, chordFrom] as const);
async function expectLanded(page: Page, n: number, message: string) {
  const row = promptRow(page, n);
  if (!(await reducedMotion(page))) {
    // the tint comes off with its 1.2 s fade, so it is read first
    await expect(row, `${message}: its bubble is tinted`).toHaveAttribute('data-tint', '');
    expect(await row.locator('.transcript-user-bubble').evaluate((bubble) => getComputedStyle(bubble).animationName), `${message}: the tint fades`).toBe('transcript-prompt-tint');
  }
  try {
    await expect.poll(async () => Math.abs((await underTop(row)) - 20), { message: `${message}: prompt ${n} lands 20 px under the pane's top (within a pixel)` }).toBeLessThanOrEqual(1);
  } catch (error) {
    const landing = await landingOf(page, n);
    console.log(`prompt landing, ${message}: ${JSON.stringify(landing)}`);
    test.info().annotations.push({ type: `prompt landing, ${message}`, description: JSON.stringify(landing) });
    throw error;
  }
  await expect(row, `${message}: pressed in the transcript, the prompt takes the keyboard`).toBeFocused();
}

// The prompt the keyboard is on (a prompt row's frame focused), by its turn, or null
const promptFocused = (page: Page) =>
  page.evaluate(() => {
    const id = document.activeElement?.closest('[data-row-id^="user:u"]')?.getAttribute('data-row-id');
    return id ? Number(id.replace('user:u', '')) : null;
  });
// The transcript's pane made `height` px tall (its column's own height), so a turn's rows run past its bottom
async function paneHeight(page: Page, height: number) {
  await page.evaluate((h) => {
    const pane = document.querySelector<HTMLElement>('[data-transcript-scroller]')!.closest<HTMLElement>('.transcript')!;
    pane.style.height = `${h}px`;
    pane.style.alignSelf = 'flex-start';
  }, height);
  await settle(page, 300);
}

test('prompt keys: ⌥⌘↑ brings the previous prompt to 20 px under the top and tints it, one prompt at a time; ⌥⌘↓ walks down and past the last to the end; ⌥⌘↑ at the first goes to the top; after a wheel the next press starts from the first row in view', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, PROMPTS);
  await harnessKeys(page);
  await toTurn(page, 30);
  await blurAll(page); // a click on the bare area leaves the focus on the page itself

  await chord(page, 'transcript.previousPrompt');
  await expectLanded(page, 29, '⌥⌘↑ from turn 30 at the top');
  await chord(page, 'transcript.previousPrompt');
  await expectLanded(page, 28, '⌥⌘↑ again');
  await chord(page, 'transcript.previousPrompt');
  await expectLanded(page, 27, '⌥⌘↑ a third time');
  await chord(page, 'transcript.nextPrompt');
  await expectLanded(page, 28, '⌥⌘↓ from the prompt last jumped to');

  // a wheel moves the list: the next press starts from the first row in view, not from the prompt last jumped to
  await page.locator('[data-transcript-scroller]').hover();
  await page.mouse.wheel(0, 1500);
  await settle(page, 300);
  const expected = await promptAfterView(page);
  expect(expected, 'a prompt follows the first row in view').not.toBeNull();
  await chord(page, 'transcript.nextPrompt');
  await expectLanded(page, Number(expected!.replace('user:u', '')), '⌥⌘↓ after a wheel');

  // The two ends, each from the end prompt the chord itself landed on, in a pane short enough that the list's offset there
  // is not yet the end it goes to. The last prompt: walked down to from turn 58 (⌥⌘↓ steps from the first row in view)
  await paneHeight(page, 360);
  await toTurn(page, 58);
  await blurAll(page);
  for (let press = 0; press < 4 && (await promptFocused(page)) !== 60; press += 1) {
    const was = await promptFocused(page);
    await chord(page, 'transcript.nextPrompt');
    await expect.poll(() => promptFocused(page), { message: `⌥⌘↓ from prompt ${was} lands on a later prompt` }).not.toBe(was);
  }
  await expectLanded(page, 60, '⌥⌘↓ onto the last prompt');
  expect(await distanceFromEnd(page), 'the last prompt landed short of the list’s end (its answer runs past the pane)').toBeGreaterThan(40);
  await chord(page, 'transcript.nextPrompt');
  await expect.poll(() => distanceFromEnd(page), { message: '⌥⌘↓ past the last prompt goes to the list’s end' }).toBeLessThanOrEqual(2);

  // the first prompt: from turn 2 at the top, ⌥⌘↑ lands on the first prompt, short of the list's top; then ⌥⌘↑ goes to the top
  await toTurn(page, 2);
  await blurAll(page);
  await chord(page, 'transcript.previousPrompt');
  await expectLanded(page, 1, '⌥⌘↑ from turn 2 onto the first prompt');
  expect(await scrollerTop(page), 'the first prompt landed short of the list’s top (the rows above it are taller than 20 px)').toBeGreaterThan(0);
  await chord(page, 'transcript.previousPrompt');
  await expect.poll(() => scrollerTop(page), { message: '⌥⌘↑ at the first loaded prompt goes to the top of what is loaded' }).toBe(0);
  expect(harness.consoleErrors()).toEqual([]);
});

test('prompt keys: after a chord in the transcript ↓ and ↑ move between messages; after a click on a message each scrolls as before; with nothing focused they do what they did before the keys', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, PROMPTS);
  // with nothing focused, ↓ and then ↑ from turn 30: the list's offset and the focus after each, read once with the keys
  // off (the transcript mounted as before this landing) and once with them on, from the same place and the same history:
  // a click on a message first, then nothing focused, since Chromium sends a scroll key with nothing focused to the
  // scroller last clicked in (the first Mac run read 0 px without that click and a 40 px line with it). Whether any
  // handler took the key (`prevented`) tells the browser's own scroll from the keys' step.
  const unfocused = async () => {
    await toTurn(page, 30);
    const row = promptRow(page, 30);
    await mounted(page, row);
    await row.locator('.transcript-user-bubble').click();
    await blurAll(page);
    const start = await scrollerTop(page);
    const after = async (key: string) => {
      await page.evaluate(() => {
        const seen = window as unknown as { __u3b2Prevented?: boolean };
        seen.__u3b2Prevented = false;
        window.addEventListener('keydown', (event) => { seen.__u3b2Prevented = event.defaultPrevented; }, { once: true });
      });
      await page.keyboard.press(key);
      await settle(page, 300);
      return {
        moved: Math.round((await scrollerTop(page)) - start),
        body: await page.evaluate(() => document.activeElement === document.body),
        prevented: await page.evaluate(() => (window as unknown as { __u3b2Prevented?: boolean }).__u3b2Prevented === true),
      };
    };
    return { down: await after('ArrowDown'), up: await after('ArrowUp') };
  };
  await harnessKeys(page, false);
  const before = await unfocused();
  await harnessKeys(page);
  await toTurn(page, 30);
  await blurAll(page);
  const turn29 = await turnIdOf(page, 29);

  await chord(page, 'transcript.previousPrompt');
  await expectLanded(page, 29, 'the chord');
  await page.keyboard.press('ArrowDown');
  const answer = page.locator(`.transcript-row[data-kind="assistant_text"][data-message][data-turn-id="${turn29}"]`).last();
  await expect(answer, '↓ moves the focus to the next message, the prompt’s answer').toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(promptRow(page, 29), '↑ moves it back to the prompt').toBeFocused();

  // a message focused by the pointer: each arrow is the list's own scroll key, as today
  const clicked = promptRow(page, 28);
  await mounted(page, clicked);
  await clicked.locator('.transcript-user-bubble').click();
  await expect(clicked).toBeFocused();
  const start = await scrollerTop(page);
  await page.keyboard.press('ArrowDown');
  await settle(page, 300);
  await expect(clicked, 'after a click ↓ moves no message').toBeFocused();
  const down = await scrollerTop(page);
  expect(down, 'after a click ↓ scrolls the list down, as before').toBeGreaterThan(start);
  await page.keyboard.press('ArrowUp');
  await settle(page, 300);
  await expect(clicked, 'after a click ↑ moves no message').toBeFocused();
  expect(await scrollerTop(page), 'after a click ↑ scrolls the list up, as before').toBeLessThan(down);

  // nothing focused: the arrows do what they did with the keys off, each one
  const now = await unfocused();
  expect(now.down, `with nothing focused ↓ does what it did before the keys (${JSON.stringify(before)})`).toEqual(before.down);
  expect(now.up, `with nothing focused ↑ does what it did before the keys (${JSON.stringify(before)})`).toEqual(before.up);
  expect(now.down.body && now.up.body, 'with nothing focused the arrows focus no message').toBe(true);
  expect(now.down.prevented || now.up.prevented, 'with nothing focused no handler of the keys takes an arrow').toBe(false);
  expect(harness.consoleErrors()).toEqual([]);
});

// RW10 G7: a sent message's row at every step that a listing of what became of it can say, and one to several sessions,
// closed and opened. Its pictures, light and dark, are in the test's output folder and in the report.
test('a sent message says what became of it at every step, and one to several says it for each', async ({ harness }, testInfo) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, 'fates/steps');
  await expect.poll(() => turnIdOf(page, 3).then(() => true, () => false), { message: 'turn 3 released', timeout: 20_000 }).toBe(true);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll());
  const show = (turn: number) => page.evaluate((n) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(n), turn);
  const shoot = async (name: string) => {
    await page.mouse.move(0, 0);
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => void (document.documentElement.dataset.theme = value), theme);
      await settle(page, 300);
      const path = testInfo.outputPath(`fates-${name}-${theme}.png`);
      await page.screenshot({ path, animations: 'disabled', style: '[data-harness-metrics] { visibility: hidden }' });
      await testInfo.attach(`fates-${name}-${theme}`, { path, contentType: 'image/png' });
    }
  };
  const rows = async (turn: number) => {
    const sent = page.locator(`[data-turn-id="${await turnIdOf(page, turn)}"] .transcript-peer`);
    return sent.evaluateAll((all) => all.map((row) => [row.querySelector('.transcript-peer-who')?.textContent ?? '', row.querySelector('.transcript-peer-state')?.textContent ?? null, row.querySelector('.transcript-peer-error')?.textContent ?? null]));
  };

  await show(1);
  await expect.poll(() => rows(1)).toEqual([
    ['planner', 'written here, on its way to garage', null],
    ['timber', 'on its way to garage', null],
    ['painter', 'waiting on attic', null],
    ['roofer', 'held on attic', null],
    ['gardener', 'handed over', null],
  ]);
  await shoot('on-the-way');
  await show(2);
  await expect.poll(() => rows(2)).toEqual([
    ['surveyor', null, null],
    ['glazier', null, null],
    ['mason', 'not delivered', 'the session ended first; if it is started again, send the message again'],
    ['carpenter', 'not delivered', 'cellar takes nothing from other machines'],
    ['electrician', 'not known', null],
  ]);
  await shoot('arrived-or-not');

  const several = page.locator(`[data-turn-id="${await turnIdOf(page, 3)}"] .transcript-peer`);
  await show(3);
  await expect(several.locator('.transcript-peer-state')).toHaveText('1 not delivered');
  await expect(several.locator('.transcript-peer-parties')).toHaveCount(0);
  await shoot('several-closed');
  await several.locator('.transcript-peer-more').click();
  await show(3);
  await expect(several.locator('.transcript-peer-parties > li')).toHaveText([
    /planner.*answered$/,
    /timber.*on its way to garage/,
    /roofer.*held on attic; it would stop to ask for approval as soon as it starts/,
    /carpenter.*cellar takes nothing from other machines/,
    /painter$/,
  ]);
  await shoot('several-opened');
  expect(harness.consoleErrors()).toEqual([]);
});

// Every kind of work row on a drawn page: a handful of recordings that hold each kind between them, every turn, run and
// call in them opened and the list walked a viewport at a time so every row mounts, no row left empty, no console error.
// What each recording's rows hold is the model's suites' (transcript/model/fixtures.test.ts and journals.test.ts).
const DRAWN_FIXTURES = [
  'pass1/subagent', 'pass1/question-roundtrip', 'pass1/permission-roundtrip', 'pass3/stop-task', 'transcript/agents-and-messages', 'transcript/attachments-and-images',
  'transcript/boundaries', 'transcript/denials', 'transcript/plan-outcomes', 'transcript/long-output', 'events/find-clips', 'events/tool-rows',
];
test('every kind of work row renders with the whole work area expanded', async ({ harness }) => {
  test.setTimeout(120_000);
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  const WORK_KINDS = ['group', 'cell', 'subagent', 'agent_message', 'notice', 'bash', 'plan', 'question', 'boundary', 'error'];
  const seen = new Map<string, number>();
  for (const fixture of DRAWN_FIXTURES) {
    await loadAll(page, fixture);
    await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll({ cells: true }));
    await settle(page, 200);
    const walked = await page.evaluate(async (workKinds) => {
      const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
      const kinds: Record<string, number> = {};
      const empty: string[] = [];
      const rows = new Set<string>();
      // After a scroll, until the mounted rows are the same two frames running: a slow page mounts them late.
      const mounted = async () => {
        const deadline = performance.now() + 10_000;
        const ids = () => Array.from(scroller.querySelectorAll<HTMLElement>('[data-row-id]'), (row) => row.dataset.rowId).join(' ');
        let last = '';
        for (let now = ids(); now !== last || now === ''; now = ids()) {
          if (performance.now() > deadline) throw new Error(`rows still mounting 10 s after a scroll (at ${scroller.scrollTop} px)`);
          last = now;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
      };
      scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); // a reader walks the virtual range
      scroller.scrollTop = 0;
      await mounted();
      for (let guard = 0; guard < 400; guard += 1) {
        for (const row of Array.from(scroller.querySelectorAll<HTMLElement>('[data-row-id]'))) {
          const id = row.dataset.rowId!;
          if (rows.has(id)) continue;
          rows.add(id);
          const kind = row.querySelector<HTMLElement>('[data-kind]')?.dataset.kind ?? '';
          kinds[kind] = (kinds[kind] ?? 0) + 1;
          if (workKinds.includes(kind) && (row.querySelector('[data-kind]')?.childElementCount ?? 0) === 0) empty.push(id);
        }
        if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) break;
        scroller.scrollTop += scroller.clientHeight;
        await mounted();
      }
      return { kinds, empty, rows: rows.size };
    }, WORK_KINDS).catch((error: Error) => {
      throw new Error(`${fixture}: ${error.message}`, { cause: error });
    });
    expect(walked.empty, `${fixture}: every row renders its component`).toEqual([]);
    expect(walked.rows, `${fixture}: rows rendered`).toBeGreaterThan(0);
    for (const [kind, n] of Object.entries(walked.kinds)) seen.set(kind, (seen.get(kind) ?? 0) + n);
    expect(harness.consoleErrors(), `${fixture}: no console errors`).toEqual([]);
  }
  for (const kind of WORK_KINDS) expect(seen.get(kind) ?? 0, `some fixture renders a ${kind} row`).toBeGreaterThan(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// R2 (charter D-9 as amended 2026-10-01; the waves plan's R2 rulings): MAWS attached as the engine's desktop surface,
// from the sites R2 recorded on the installed 2.1.287 (pass3/mods-surface-*) replayed through the replay transport into
// the product app's session tab. The replay answers the surface's renders from the fixture by site and instance; the
// person's presses are held and matched in order. A scratch config home holds one transcript for a scratch directory,
// so C4 indexes a record the sidebar shows; no engine runs. P2-C (2026-10-09): these record P1's drawing of the owner's
// mod, so the owner channel's lane is switched off first (with it on, MAWS draws the marks itself: the report scene below).
type SurfaceSeed = (base: { repo: string; engineId: string }) => Record<string, unknown>[];
async function surfaceReplay(fixture: string | ((root: string) => string), body: (ctx: { page: Page; id: string; pane: ReturnType<Page['locator']>; userData: string }) => Promise<void>, seed?: SurfaceSeed) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-r2-surface-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(repo);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const replayPath = typeof fixture === 'function' ? fixture(root) : `spikes/protocol-probe/fixtures/pass3/${fixture}.jsonl`;
  // Reconnect to the same engine identity as both the seed and recording. A fresh launch would replace the selected
  // indexed session with an empty chat and leave this history attached to a different sidebar row.
  const engineId = seed ? recordedSurfaceSessionId(replayPath.startsWith('/') ? replayPath : join(REPO_ROOT, replayPath)) : randomUUID();
  const first = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'a session with a mod that draws' }, uuid: randomUUID(), timestamp: '2026-10-02T06:00:00.000Z', cwd: repo, sessionId: engineId, version: '2.1.287' };
  const seedRecords = seed?.({ repo, engineId }) ?? [first];
  writeFileSync(join(project, `${engineId}.jsonl`), seedRecords.map((record) => JSON.stringify(record)).join('\n') + '\n');
  if (seed) addSurfaceSeedEchoes(replayPath, seedRecords);
  const maws = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
  try {
    const { page } = maws;
    value(await invoke(page, 'settings.set', { mods: { toHuman: { enabled: false } } })); // P2-C: P1's drawing
    let id = '';
    await expect.poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '')).not.toBe('');
    await (await sidebarRow(page, { appSessionId: id })).click();
    // Do not leave the test pointer parked on the sidebar: its hover card can cover the work disclosure.
    await page.mouse.move(0, 0);
    await expect(page.getByTestId('hover-meta')).toBeHidden();
    const pane = page.locator('[data-region="main"] [data-pane="0"]');
    await expect(pane.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();
    await launchReady(page, id, replayPath, { cwd: repo, ...(seed ? { resume: { sessionId: engineId as never, fork: false } } : {}) });
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).uiSurface).toMatchObject({ clientId: 'maws-main' });
    await body({ page, id, pane, userData: maws.userData });
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
}

test('a mod’s band, mode slot, hint and pane draw in the session (R2, pass3/mods-surface-render-sites)', async () => {
  test.setTimeout(120_000);
  await surfaceReplay('mods-surface-render-sites', async ({ page, id, pane }) => {
    // the band above the composer frame, its Button and Input drawn in MAWS's own controls
    const band = pane.getByRole('region', { name: 'From plugins' });
    await expect(band).toContainText('MODS_PROBE_BAND presses=0 typed= submitted= working=false', { timeout: 20_000 });
    await expect(band.getByRole('button', { name: 'Press' })).toBeVisible();
    await expect(band.getByRole('textbox', { name: 'Reply' })).toHaveAttribute('placeholder', 'Type here');
    const frame = pane.locator('[data-composer-frame]');
    expect(await band.evaluate((el, f) => !!f && (el.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, await frame.elementHandle())).toBe(true); // above the frame
    // the mode slot after the permission mode in the toolbar, and the hint under the frame
    const toolbar = pane.getByRole('toolbar', { name: 'Composer tools' });
    await expect(toolbar.getByLabel('Plugin modes')).toHaveText('MODS_PROBE_MODE modes=0');
    await expect(pane.getByLabel('Plugin hint')).toHaveText('MODS_PROBE_HINT draft=false working=false');
    // the turn as recorded: the mod opens its pane when the turn completes, and the panel shows it as a plugin pane tab
    value(await invoke(page, 'session.send', { appSessionId: id as never, content: 'Reply with exactly MODS_PROBE_OK' }));
    const panel = page.locator('[data-region="panel"]');
    await expect(panel.getByRole('tab', { name: /^Probe pane · / })).toBeVisible({ timeout: 20_000 });
    await expect(panel.locator('[data-plugin-pane="mods-probe-pane"]')).toContainText('MODS_PROBE_PANE picked=one');
    await expect(panel.getByRole('combobox', { name: 'Pick' })).toHaveValue('one');
    await expect(panel.getByRole('link', { name: 'Probe link' })).toHaveAttribute('href', 'https://example.com/mods-probe');
  });
});

test('a press on a mod’s button reaches the mod and its band redraws (R2, pass3/mods-surface-invalidate)', async () => {
  test.setTimeout(120_000);
  await surfaceReplay('mods-surface-invalidate', async ({ pane, id, userData }) => {
    const band = pane.getByRole('region', { name: 'From plugins' });
    await expect(band).toContainText('MODS_PROBE_BAND presses=0', { timeout: 20_000 });
    // the recorded press (seq 24): the replay holds at it until the app writes it; its answer, the mod's log line and the
    // engine's invalidate follow, and the app asks the band again
    await band.getByRole('button', { name: 'Press' }).click();
    await expect(band).toContainText('MODS_PROBE_BAND presses=1', { timeout: 20_000 });
    await expect(pane.locator('.transcript-error[data-scope="plugin"]')).toContainText(['mods-probe: MODS_PROBE_PRESS 1']);
    const dir = join(userData, 'engine-host/journal', id);
    const presses = () => readdirSync(dir).filter((name) => name.endsWith('.jsonl')).flatMap((name) => readFileSync(join(dir, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: { request?: { subtype: string } } })).filter((r) => r.direction === 'out' && r.frame.request?.subtype === 'ui_press').map((r) => r.frame.request);
    // named by MAWS anew at each press, which no recording can hold
    const named = expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    await expect.poll(presses).toEqual([{ subtype: 'ui_press', plugin: 'mods-probe', handle: 1, key: 'press', press_id: named, surface: 'desktop', client_id: 'maws-main' }]);
  });
});

// R3 recorded answers over explicit disk history; no engine process or model turn runs in these tests.
async function unfoldSeedWork(pane: ReturnType<Page['locator']>) {
  const divider = pane.locator('[data-kind="divider"] button[aria-expanded]').first();
  await expect(divider).toBeVisible();
  if (await divider.getAttribute('aria-expanded') === 'false') await divider.click();
}

test('R3 owner to-human draws every span as Markdown, folds the working record, fills the composer and preserves the question receipt', async () => {
  test.setTimeout(120_000);
  await surfaceReplay((root) => recordedSurfaceJournal(root, 'mods-surface-transcript-to-human'), async ({ pane, id, page }) => {
    await unfoldSeedWork(pane);
    const report = pane.locator('[data-plugin-drawn="AssistantMessage"]').filter({ has: page.getByRole('button', { name: 'working record', exact: true }) });
    await expect(report.getByText('to human', { exact: false })).toBeVisible();
    const bodies = report.locator('[data-surface="markdown"]');
    await expect(bodies).toHaveText(['First span.', 'Second span.', 'Which path?']);
    await expect(bodies.first().locator('[data-streamdown="strong"]')).toHaveText('span');
    await expect(report.locator('[data-surface="text"], [data-surface="markdown"]')).toHaveText([
      '● to human', 'First span.', 'essential', 'Second span.', 'need input', 'Which path?',
    ]);
    await expect(report.getByRole('button', { name: /^1: One/ })).toBeVisible();
    await expect(report.getByRole('button', { name: '2: Two', exact: true })).toBeVisible();
    // 7.135.0 draws each span itself: no engine slot in the mod drawing, unchanged native history kept concealed.
    await expect(report.locator('[data-engine-slot]')).toHaveCount(0);
    const native = report.locator('xpath=..').locator('[data-engine-native="AssistantMessage"]');
    await expect(native).toHaveAttribute('aria-hidden', 'true');
    await expect(native).toHaveAttribute('inert', '');
    await expect(native).not.toBeVisible();
    await expect(native).toContainText('Private working notes.');
    await expect(pane.getByText('Private follow-up record.', { exact: true })).not.toBeVisible();
    await expect(pane.getByRole('button', { name: 'working record', exact: true })).toHaveCount(1);
    const receipt = pane.locator('[data-kind="question"] .transcript-question');
    await expect.poll(() => answerLines(receipt.locator('[data-question]'))).toEqual(['Path→One']);
    await expect(receipt.getByRole('button')).toHaveCount(0);
    const usersBefore = await pane.locator('[data-kind="user"]').count();
    await report.getByRole('button', { name: /^1: One/ }).click();
    await expect(pane.locator(`[data-composer="${await addressed(page, id)}"] [contenteditable="true"]`)).toHaveText('Answering "Which path?": One');
    expect(value(await invoke(page, 'session.status', { appSessionId: id as never })).turn).toBeNull();
    expect(await pane.locator('[data-kind="user"]').count()).toBe(usersBefore);
    await report.getByRole('button', { name: 'working record', exact: true }).click();
    await expect(pane.getByText('Private follow-up record.', { exact: true })).toBeVisible();
    const unfolded = pane.locator('[data-engine-native="AssistantMessage"]').filter({ hasText: 'Private working notes.' });
    await expect(unfolded).toBeVisible();
    await expect(unfolded).toContainText('More working notes.');
    const unfoldedDrawing = unfolded.locator('xpath=ancestor::*[@data-plugin-drawn="AssistantMessage"][1]');
    await expect(unfoldedDrawing.locator('[data-engine-slot]')).toHaveCount(1);
    await expect(pane.locator('[data-plugin-drawn="AssistantMessage"] [data-surface="markdown"]')).toHaveCount(0);
    await expect(pane.getByRole('button', { name: 'working record', exact: true })).toHaveCount(0);
    await expect.poll(() => answerLines(receipt.locator('[data-question]'))).toEqual(['Path→One']);
    await expect(receipt.getByRole('button')).toHaveCount(0);
  }, (base) => {
    const t = transcriptSeed(base);
    t.user('owner-user', 'Show the report');
    t.text('owner-multi', ownerMarkedText);
    t.text('owner-record', 'Private follow-up record.');
    t.tool('owner-tool', 'Bash', { command: 'printf R3' }, r3Output);
    t.tool('owner-question', 'AskUserQuestion', { questions: [r3Question] }, { questions: [r3Question], answers: { 'Which path?': 'One' } });
    return t.finish();
  });
});

// UX wave U2b (the architect's ruling of 2026-11-15, digest 4): the pane's rows when a count over them fails, attached to
// the test: as the DOM holds them (the list's mounted window, `OVERSCAN` past the viewport) and as the list holds them
// (read by stepping its scroller from the top to the end, then put back), each with its index, id, kind and turn, and
// whether it is mounted now. The recording's invented content only.
async function attachPaneRows(pane: Locator, name: string): Promise<void> {
  const rows = await pane.locator('[data-transcript-scroller]').first().evaluate(async (scroller) => {
    const read = () => Array.from(scroller.querySelectorAll('[data-index]')).map((item) => {
      const frame = item.querySelector('[data-kind]');
      return { index: Number(item.getAttribute('data-index')), id: item.getAttribute('data-row-id'), kind: frame?.getAttribute('data-kind') ?? null, turn: frame?.getAttribute('data-turn-id') ?? null };
    });
    const mounted = read();
    const back = scroller.scrollTop;
    const list = new Map<number, ReturnType<typeof read>[number]>();
    for (let top = 0, step = 0; step < 200; top += Math.max(40, scroller.clientHeight / 2), step += 1) {
      scroller.scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (const row of read()) list.set(row.index, row);
      if (top >= scroller.scrollHeight - scroller.clientHeight) break;
    }
    scroller.scrollTop = back;
    const shown = new Set(mounted.map((row) => row.index));
    return { mounted, list: [...list.values()].sort((a, b) => a.index - b.index).map((row) => ({ ...row, mounted: shown.has(row.index) })) };
  });
  await test.info().attach(name, { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
}

/** An expectation over the pane's rows that, failing, attaches them first (`attachPaneRows`). */
async function withPaneRows(pane: Locator, name: string, expectation: () => Promise<void>): Promise<void> {
  try {
    await expectation();
  } catch (error) {
    await attachPaneRows(pane, name);
    throw error;
  }
}

// UX wave U2b (A12, A13, A14): the session's lane on and messages in it, the report is the to-human view where MAWS
// draws it. Each stretch of work between the rows the person reads is one `› working record` line (a mixed text's own
// words a stretch of their own, after its messages), a message is the mod's drawing (`● message` over the body), the switch is one line above the composer, and no bar stands above the transcript. A record opens onto the
// plain transcript's rows, its turn's line with no chevron and `‹ fold to report` under them, and folds again; the full
// transcript folds nothing. Text inside a message is never cardified.
test('the to-human view folds work by stretch, draws each message as the mod does, and switches above the composer', async () => {
  test.setTimeout(120_000);
  const fixture = 'test/fixtures/engine/p2c-report-marks.jsonl';
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-p2c-report-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(repo);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const engineId = randomUUID();
  const first = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'a session that reports' }, uuid: randomUUID(), timestamp: '2026-10-09T07:00:00.000Z', cwd: repo, sessionId: engineId, version: '2.1.295' };
  writeFileSync(join(project, `${engineId}.jsonl`), `${JSON.stringify(first)}\n`);
  const maws = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
  try {
    const { page } = maws;
    let id = '';
    await expect.poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '')).not.toBe('');
    await (await sidebarRow(page, { appSessionId: id })).click();
    await page.mouse.move(0, 0);
    const pane = page.locator('[data-region="main"] [data-pane="0"]');
    await expect(pane.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();
    await launchReady(page, id, fixture, { cwd: repo });
    const prompts = readFileSync(join(REPO_ROOT, fixture), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: { type?: string; message?: { content?: string } } }).filter((row) => row.direction === 'out' && row.frame.type === 'user').map((row) => row.frame.message!.content!);
    for (const content of prompts) {
      value(await invoke(page, 'session.send', { appSessionId: id as never, content }));
      await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).turn, { timeout: 20_000 }).toBeNull();
    }
    // Every turn ended: the first turn's call and its text's own words, and the last turn's unmarked answer, each a
    // stretch behind its record line.
    const closedLines = pane.getByRole('button', { name: /^› / });
    await expect(closedLines).toHaveCount(3);
    await expect(pane.getByText('Nothing else for now.', { exact: true })).toHaveCount(0);

    // No bar above the transcript; the switch is one line above the composer, in the band's frame.
    await expect(pane.getByRole('group', { name: 'Session view' })).toHaveCount(0);
    await expect(pane.locator('[data-owner-bar]')).toHaveCount(0);
    const viewSwitch = pane.locator('[data-view-switch]');
    await expect(viewSwitch).toHaveText('to-human view · full transcript ›');
    const frame = pane.locator('[data-composer-frame]');
    expect(await viewSwitch.evaluate((el, f) => !!f && (el.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, await frame.elementHandle())).toBe(true); // above the frame

    // A closed stretch's head is its messages alone, each under its label: the outer mark's words, the insight, the
    // must-read and the question, each a message as the mod reads them; its own words are the record's.
    const report = pane.locator('[data-kind="assistant_text"]').filter({ hasText: "I haven't opened any files" });
    await expect(report.locator('.owner-message-label')).toHaveText(['● message', 'message', 'message', 'message']);
    await expect(report).toContainText("I haven't opened any files");
    await expect(report).toContainText('The README above is unverified.');
    await expect(report).toContainText('Which tone should the README use?');
    await expect(report).toContainText('Concise reference style');
    await expect(report).toContainText('Friendly guide style');
    await expect(report).not.toContainText('Checked the tree first: it is clean.');
    await expect(report.locator('[data-owner-card], .owner-card-label, .owner-insights, button:not(:scope > .transcript-answer-actions button)')).toHaveCount(0);
    // UX wave U3b, statement 13: the turn's answer is this closed stretch's head, an owner prompt after it: Copy under it
    await expect(report.locator(':scope > .transcript-answer-actions').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(1);
    await expect(pane.getByText('To you', { exact: true })).toHaveCount(0);
    await expect(pane.locator('[data-kind="divider"]')).toHaveCount(0); // no turn's line while its records are closed
    const tool = pane.locator('[data-cell-id="cell:toolu_01P2cM5Bash01"]');
    await expect(tool).toHaveCount(0);

    // The first stretch (the call) opens onto its rows, the turn's line with no chevron, `‹ fold to report` under them,
    // focused.
    const closed = pane.locator('[data-row-id="record-fold:closed:toolu_01P2cM5Bash01"]').getByRole('button');
    const opened = pane.locator('[data-row-id="record-fold:open:toolu_01P2cM5Bash01"]').getByRole('button');
    await expect(closed).toHaveAttribute('aria-expanded', 'false');
    await closed.click();
    await expect(opened).toHaveText('‹ fold to report');
    await expect(opened).toHaveAttribute('aria-expanded', 'true');
    await expect(opened).toBeFocused();
    // The list mounts a window of rows past the viewport and, following its end, keeps the end in view as the record's
    // rows go in, so its turn's line (at the turn's end: board ticket 789) can fall outside the window: the record's rows
    // are brought into view.
    await opened.scrollIntoViewIfNeeded();
    const turnLine = pane.locator('[data-kind="divider"]');
    await withPaneRows(pane, 'the pane’s rows with the first record open', () => expect(turnLine).toHaveCount(1));
    // the turn changed no file, ran no test and left nothing failing: its line is its duration alone
    await expect(turnLine.locator('.transcript-turn-line')).toHaveText(/^\d+(?:s|m \d{2}s)$/);
    await expect(pane.locator('.transcript-divider .transcript-disclosure')).toHaveCount(0);
    // The turn's one call is a run of one (board ticket 852; the owner's call of 2026-11-24: it reads its description):
    // the tool summary appears immediately, and the command remains on demand, one press away.
    const detailToggle = pane.locator('[data-row-id="cell:toolu_01P2cM5Bash01"] [data-run-of-one] > .transcript-cell-line');
    await expect(detailToggle).toHaveText('Checked the tree');
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'false');
    const command = tool.locator('.transcript-shell-command');
    await expect(command).toHaveCount(0);
    await detailToggle.click();
    await expect(detailToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(command).toBeVisible();
    await expect(command).toHaveText('$ git status --short');
    await opened.click();
    await expect(closed).toHaveAttribute('aria-expanded', 'false');
    await expect(closed).toBeFocused();
    await expect(tool).toHaveCount(0);
    await expect(pane.locator('[data-kind="divider"]')).toHaveCount(0);
    await expect(report).not.toContainText('Checked the tree first: it is clean.');

    // The text's own words are a stretch of their own, after its messages: opened, the text is drawn whole.
    await closedLines.nth(1).click();
    await expect(report).toContainText('Checked the tree first: it is clean.');
    await expect(report.locator('.transcript-prose')).toHaveCount(1);
    await expect(report.locator('[data-owner-card], .owner-card-label, .owner-insights, button:not(:scope > .transcript-answer-actions button)')).toHaveCount(0);
    // its stretch opened, the head is the turn's last drawn answer block: the same action row under it (statement 13)
    await expect(report.locator(':scope > .transcript-answer-actions').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(1);
    await pane.getByRole('button', { name: '‹ fold to report', exact: true }).click();
    await expect(report).not.toContainText('Checked the tree first: it is clean.');
    await expect(closedLines).toHaveCount(3);

    // The full transcript, from the switch: no record line, every word, still no cards, a turn's line with no chevron.
    await viewSwitch.getByRole('button', { name: 'full transcript ›', exact: true }).click();
    await expect(viewSwitch).toHaveText('to-human view · report only ›');
    await expect(pane.locator('[data-kind="record_fold"]')).toHaveCount(0);
    await expect(pane.getByText('Checked the tree first: it is clean.', { exact: false })).toBeVisible();
    await expect(report.locator('[data-owner-card], .owner-card-label')).toHaveCount(0);
    await expect.poll(() => pane.locator('[data-kind="divider"]').count()).toBeGreaterThan(0);
    await expect(pane.locator('.transcript-divider .transcript-disclosure')).toHaveCount(0);
    await viewSwitch.getByRole('button', { name: 'report only ›', exact: true }).click();
    await expect(viewSwitch).toHaveText('to-human view · full transcript ›');
    await expect(closedLines).toHaveCount(3);
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, §I; the child's probe 4; docs/tech-debt-
// tracker.md's row of 2026-10-27, "At a zoom other than 100% a follower sits at the browser's reachable maximum"). The
// scene's journal: turnsJournal's `fill` human turns, then one human turn per zoom whose reply streams in `holds + 1`
// parts, the engine held before each later part at a `get_context_usage` (reads.jsonl seq 56 and 57) until the scene
// asks one, as SideJournal's holdAtContextUsage holds a reply (e2e/support/side-replay.ts). The streamed frames are
// side-replay's shapes, the whole message bash-context-echoed's assistant (seq 26) and its result seq 30, re-addressed
// to the journal's session; the text is the scene's own.
const followLine = (turn: number, part: number, line: number) => `Turn ${turn}, part ${part}, line ${line}: the reply streams on.`;
function followJournal(dir: string, fill: number, streams: number, holds: number): string {
  type Row = { seq: number; direction: 'in' | 'out' | 'meta'; at: string; frame: Record<string, unknown> };
  const rowsOf = (path: string) => readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row);
  const fixture = (file: string, seq: number) => rowsOf(join(REPO_ROOT, 'spikes/protocol-probe/fixtures', file)).find((row) => row.seq === seq)!.frame;
  const path = turnsJournal(dir, 'u6b5b-follow', fill);
  const rows = rowsOf(path);
  const session = rows.find((row) => row.frame.type === 'system' && row.frame.subtype === 'init')!.frame.session_id as string;
  const assistant = fixture('pass2/bash-context-echoed.jsonl', 26) as { message: Record<string, unknown> };
  const result = fixture('pass2/bash-context-echoed.jsonl', 30);
  const read = { request: (fixture('reads.jsonl', 56).request as Record<string, unknown>), response: (fixture('reads.jsonl', 57).response as { response: unknown }).response };
  let seq = rows.at(-1)!.seq;
  let minted = 0;
  const at = rows.at(-1)!.at;
  const push = (direction: Row['direction'], frame: Record<string, unknown>) => rows.push({ seq: ++seq, direction, at, frame });
  const uuid = (lead: string, n = ++minted) => `${lead}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const stream = (event: Record<string, unknown>) => push('in', { type: 'stream_event', event, session_id: session, parent_tool_use_id: null, uuid: uuid('50000000') });
  for (let k = fill + 1; k <= fill + streams; k++) {
    const user = uuid('00000000', k);
    push('out', { type: 'user', uuid: user, message: { role: 'user', content: `turn ${k}` }, parent_tool_use_id: null, origin: { kind: 'human' } });
    push('in', { type: 'command_lifecycle', command_uuid: user, state: 'started', uuid: uuid('10000000', k), session_id: session });
    const message = { ...assistant.message, id: `msg_e2efollow${k}`, content: [], stop_reason: null };
    stream({ type: 'message_start', message });
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    const chunks: string[] = [];
    for (let part = 0; part <= holds; part++) {
      if (part > 0) {
        const requestId = uuid('40000000');
        push('out', { type: 'control_request', request_id: requestId, request: read.request });
        push('in', { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: read.response } });
      }
      for (const line of [1, 2, 3]) {
        const chunk = `${followLine(k, part, line)}\n\n`;
        chunks.push(chunk);
        stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } });
      }
    }
    const text = chunks.join('').trim();
    push('in', { ...assistant, session_id: session, uuid: uuid('60000000'), user_message_uuid: user, user_message_uuids: [user], message: { ...message, content: [{ type: 'text', text }] } });
    stream({ type: 'content_block_stop', index: 0 });
    push('in', { ...result, session_id: session, result: text, uuid: uuid('20000000', k), user_message_uuid: user, user_message_uuids: [user] });
    push('in', { type: 'command_lifecycle', command_uuid: user, state: 'completed', uuid: uuid('30000000', k), session_id: session });
  }
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

// The child's probe 4: a follower at the end at 110 % and at 80 %, a page key pressed in Files' field in the side column
// (witnessed by the transcript as a key that may scroll, and consumed by the field), and, in that key's own dispatch,
// the transcript's viewport growing (the composer below shrinking back: E11's case), so the browser clamps the offset
// onto the new reachable end. Then the held engine goes on, its next part appended, and the follower is still at the
// end: no "Jump to latest", and the end's gap within the 3 px the list reads as the end. The gap is the product's own
// (`Transcript.tsx`, `leaveIfAway`): min(scrollHeight, the virtualiser's total) - clientHeight - scrollTop, the total
// read as the list commits it, its sizer's height. Each clamp's gap is measured in the key's dispatch, the moment the
// list judges it, and the largest at each zoom is annotated: a clamp more than 1 px short is docs/tech-debt-tracker.md's
// row of 2026-10-27 ("At a zoom other than 100% a follower sits at the browser's reachable maximum"), and a release
// after it turns this scene red. Every read is polled; no time is asserted.
test('zoom: at 110 % and 80 % a streaming transcript keeps following while a key is pressed in a side surface', async () => {
  test.setTimeout(300_000);
  const FILL = 24;
  const HOLDS = 6;
  const FACTORS = [1.1, 0.8] as const;
  await scene({ titles: ['Zoom follow'], label: 'u6b5b-follow' }, async (s) => {
    const { page } = s;
    const id = s.ids[0]!;
    await launchReady(page, id, followJournal(s.scratch.root, FILL, FACTORS.length, HOLDS), { cwd: s.repo });
    await show(s, id);
    const scroller = s.pane.locator('[data-transcript-scroller]');
    const composer = s.pane.locator('section[data-composer]');
    const jump = s.pane.getByRole('button', { name: 'Jump to latest' });
    // `sizer` is the list's inner box, the virtualiser's total: it grows with every row, where the scroller's
    // scrollHeight stays at its clientHeight while the rows still fit; `gap` is the end's gap as the list judges it
    const heights = () =>
      scroller.evaluate((el) => {
        const total = Number.parseFloat((el.firstElementChild as HTMLElement).style.height);
        return { scroll: el.scrollHeight, client: el.clientHeight, gap: Math.min(el.scrollHeight, total) - el.clientHeight - el.scrollTop, sizer: (el.firstElementChild as HTMLElement).offsetHeight };
      });
    let sent = 0;
    const send = async () => value(await invoke(page, 'session.send', { appSessionId: id, content: `turn ${++sent}` }));
    // the list's sizer grown past `before` and settled (two reads in a row the same height)
    const grownFrom = async (before: number, message: string) => {
      let last = before;
      await expect
        .poll(
          async () => {
            const previous = last;
            last = (await heights()).sizer;
            return last > before && last === previous;
          },
          { message },
        )
        .toBe(true);
    };
    const following = async (message: string) => {
      await expect(jump, message).toHaveCount(0);
      await expect.poll(async () => (await heights()).gap, { message }).toBeLessThanOrEqual(3);
    };
    // the transcript filled past its viewport, so following is a scroll the list keeps doing
    while (sent < FILL) {
      const before = (await heights()).sizer;
      await send();
      await idle(s, id);
      await grownFrom(before, `turn ${sent}'s rows grew the list, and it settled`);
    }
    const filled = await heights();
    expect(filled.scroll, `the transcript overflows its viewport: ${JSON.stringify(filled)}`).toBeGreaterThan(filled.client + 400);

    await openSurface(page, 'Files');
    const field = s.panel.locator('[data-files-filter]');
    await expect(field).toBeVisible();
    for (const f of FACTORS) {
      // The last factor's last key retired before the window zooms: the list reads movement as the reader's for
      // `INPUT_SCROLL_SETTLE_MS` (250 ms, Transcript.tsx) after a page key, and a step out can clamp the offset onto a
      // rounded end, so a step inside that window is the row's condition met by the zoom rather than by this scene's own
      // clamp (a loaded guest's renderer runs that timer late). A renderer timer of that length set after the key runs
      // after the list's, and the follow is checked there, so a release made by the settle itself reads apart from the zoom's.
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));
      await following(`at ${f}, before the window zooms, the last key's settle passed and the reader follows`);
      await zoomTo(s.maws.app, page, f);
      const before = (await heights()).sizer;
      await send();
      const turn = sent;
      await expect(s.pane.getByText(followLine(turn, 0, 3)).first()).toBeVisible(); // the reply streams, and the engine holds
      await grownFrom(before, `at ${f}, turn ${turn}'s first part grew the list`);
      await following(`at ${f}, turn ${turn}'s first part followed`);
      let largest = Number.NEGATIVE_INFINITY;
      for (let part = 1; part <= HOLDS; part++) {
        const at = `at ${f}, before part ${part}`;
        // the composer grows by `grow` px (a different growth each time, so the offset drops a different distance), followed
        const grow = 40 + part;
        const open = (await heights()).client;
        await composer.evaluate((el, px) => { el.style.paddingTop = `${px}px`; }, grow);
        await expect.poll(async () => (await heights()).client, { message: `${at}, the composer's growth narrowed the transcript` }).toBeLessThanOrEqual(open - grow + 1);
        await following(`${at}, the composer's growth followed`);
        // the clamp, made in the key's own dispatch, after the transcript's witness (an earlier listener of the same
        // phase); `observed` is a resize observer made after the list's, so its report follows theirs
        await page.evaluate(() => {
          const pane = document.querySelector('[data-region="main"] [data-pane="0"]')!;
          const list = pane.querySelector<HTMLElement>('[data-transcript-scroller]')!;
          const dock = pane.querySelector<HTMLElement>('section[data-composer]')!;
          const w = window as unknown as { u6b5bClamp?: { before: number; after: number; gap: number; observed: boolean } };
          delete w.u6b5bClamp;
          const key = (event: KeyboardEvent) => {
            if (event.key !== 'PageUp') return;
            window.removeEventListener('keydown', key, true);
            const before = list.scrollTop;
            dock.style.paddingTop = '';
            const after = list.scrollTop; // a forced layout: the browser's clamp onto the new reachable end
            const total = Number.parseFloat((list.firstElementChild as HTMLElement).style.height);
            const clamp = { before, after, gap: Math.min(list.scrollHeight, total) - list.clientHeight - after, observed: false };
            w.u6b5bClamp = clamp;
            const observer = new ResizeObserver(() => {
              clamp.observed = true;
              observer.disconnect();
            });
            observer.observe(list);
          };
          window.addEventListener('keydown', key, true);
        });
        await field.press('PageUp');
        const clampOf = () => page.evaluate(() => (window as unknown as { u6b5bClamp?: { before: number; after: number; gap: number; observed: boolean } }).u6b5bClamp ?? null);
        await expect.poll(async () => (await clampOf())?.observed ?? false, { message: `${at}, the key pressed and the list's observers past the clamp` }).toBe(true);
        const clamp = (await clampOf())!;
        expect(clamp.after, `${at}, the viewport's growth clamped the offset: ${JSON.stringify(clamp)}`).toBeLessThan(clamp.before);
        largest = Math.max(largest, clamp.gap);
        // the engine goes on: the next part appended, and the follower at the end
        const held = (await heights()).sizer;
        value(await invoke(page, 'session.getContextUsage', { appSessionId: id, detail: 'summary' }));
        await expect(s.pane.getByText(followLine(turn, part, 3)).first()).toBeVisible();
        await grownFrom(held, `${at}, part ${part} grew the list`);
        await following(`at ${f}, part ${part} followed after a clamp ${clamp.gap.toFixed(2)} px short of the end`);
      }
      test.info().annotations.push({ type: `zoom follow at ${f}: the largest gap a clamp left, as the list judges it`, description: `${largest.toFixed(2)} px (the row of 2026-10-27's condition is more than 1 px)` });
      await idle(s, id);
      await following(`at ${f}, the end of turn ${turn} followed`);
    }
    await zoomTo(s.maws.app, page, 1);
  });
});

// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): the one path no unit test walks, the page's own
// open of a session whose host answers it light, with the content reads held, failed and let through
// where main takes them.
test('a long session opens at its latest work: what is above says it is loading, or that it did not load, and takes its place without moving what is read; a result too large to come shows its beginning until it is opened', async () => {
  test.setTimeout(180_000);
  const TURNS = 14;
  const scratch = scratchProject({ titles: ['Release checks'], label: 'rw5-reader' });
  try {
    const s = await launchScene(scratch);
    try {
      const { page, pane, maws } = s;
      const id = s.ids[0]!;
      const long = longLaunchJournal(scratch.root, 'rw5-long', TURNS, 1_600_000);
      await launchReady(page, id, long.path, { cwd: s.repo });
      for (const [n, content] of long.prompts.entries()) {
        value(await invoke(page, 'session.send', { appSessionId: id, content }));
        if (n < TURNS) await idle(s, id);
      }

      type Mode = 'hold' | 'fail' | 'pass';
      await maws.app.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
        const gate: { mode: Mode; asked: number } = { mode: 'hold', asked: 0 };
        (globalThis as unknown as { __contentReads: typeof gate }).__contentReads = gate;
        for (const name of ['maws:cmd:session.recentContent', 'maws:cmd:session.content']) {
          const read = handlers.get(name);
          if (read === undefined) throw new Error(`main has no handler for ${name}`);
          handlers.set(name, async (...args) => {
            gate.asked += 1;
            while (gate.mode === 'hold') await new Promise((resolve) => setTimeout(resolve, 20));
            if (gate.mode === 'fail') return { ok: false, error: { code: 'internal', message: 'The session’s host did not answer' } };
            return read(...args);
          });
        }
      });
      const content = (mode: Mode) => maws.app.evaluate((_electron, to) => void ((globalThis as unknown as { __contentReads: { mode: string } }).__contentReads.mode = to), mode);
      const asked = () => maws.app.evaluate(() => (globalThis as unknown as { __contentReads: { asked: number } }).__contentReads.asked);

      await show(s, id);
      await expect(pane.getByText('Everything passes.', { exact: false })).toBeVisible();
      // what it holds is less than a pane, and stands where it will be once the rest is above it
      const [scroller, line] = [pane.locator('[data-transcript-scroller]'), pane.getByTestId('earlier-work')];
      await expect(line).toBeVisible();
      await expect.poll(() => scroller.evaluate((el) => el.getBoundingClientRect().bottom - el.firstElementChild!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(1);
      const cell = pane.locator(`[data-row-id="cell:${long.largeCall}"]`);
      const toggle = cell.locator('[data-run-of-one] > .transcript-cell-line');
      const large = cell.getByTestId('large-result');
      await expect(toggle).toBeVisible();
      await toggle.click();
      await expect(large).toHaveAttribute('data-state', 'loading');
      await expect(large).toContainText('The beginning of 1.5 MB');
      const heightOf = async () => { // once it stands: a detail opens over a few frames
        let [last, now] = [-1, await cell.evaluate((el) => el.getBoundingClientRect().height)];
        while (last !== now) {
          await page.waitForTimeout(250);
          [last, now] = [now, await cell.evaluate((el) => el.getBoundingClientRect().height)];
        }
        return now;
      };
      const loadingHeight = await heightOf();
      await content('fail');
      await expect(large).toContainText('Couldn’t load the full result');

      // up to the first row drawn: the page asks for what is above it, and that did not come
      const up = async () => {
        await scroller.hover();
        await page.mouse.wheel(0, -20_000);
      };
      await up();
      await expect(async () => { // a scroll at the top asks again, so it is let settle before the reads are held
        const n = await asked();
        await page.waitForTimeout(300);
        expect(await asked()).toBe(n);
      }).toPass();
      await expect(line).toHaveText(/Earlier work didn’t load/);
      await content('hold');
      const before = await asked();
      await line.getByRole('button', { name: 'Retry' }).click();
      await expect(line).toHaveText('Loading earlier work');
      await expect.poll(asked).toBeGreaterThan(before);
      await expect(pane.getByText(long.prompts[0]!, { exact: true })).toHaveCount(0);

      // it comes, and the words that were under the line have not moved
      const first = await scroller.evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        const row = Array.from(el.querySelectorAll<HTMLElement>('[data-row-id^="text:"]')).find((each) => each.getBoundingClientRect().bottom > top)!;
        return { id: row.dataset.rowId!, top: row.getBoundingClientRect().top };
      });
      await content('pass');
      await expect(line).toHaveCount(0);
      await expect.poll(async () => Math.abs((await pane.locator(`[data-row-id="${first.id}"]`).evaluate((el) => el.getBoundingClientRect().top)) - first.top)).toBeLessThanOrEqual(2);
      await expect(async () => {
        await up();
        await expect(pane.getByText(long.prompts[0]!, { exact: true })).toBeVisible({ timeout: 500 });
      }).toPass();

      await scroller.hover();
      await page.mouse.wheel(0, 200_000); // the row, still open, reads its result again as it comes back into view
      await expect(large).toHaveCount(0);
      await expect(cell).toContainText(long.largeEnd);
      expect(Math.abs((await heightOf()) - loadingHeight), 'the finished card is as high as the one that said it was loading').toBeLessThanOrEqual(2);
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a launch longer than one answer is held
// from a place on. The page's own way through it, with main's pages held where a row's place is compared.
test('a launch longer than one answer opens at its end and is read back a page at a time, the row being read staying where it is; find reads back to an early message; a rewind to before what is held shows what is left', async () => {
  test.setTimeout(240_000);
  const [TURNS, REWIND_TO] = [16, 3];
  const scratch = scratchProject({ titles: ['Read it back', 'Look for it'], label: 'rw10-g13' });
  try {
    const s = await launchScene(scratch);
    try {
      const { page, pane, maws } = s;
      const [back, sought] = [s.ids[0]!, s.ids[1]!];
      const journals = [back, sought].map((_, n) => denseLaunchJournal(scratch.root, `rw10-dense-${n}`, TURNS, 40, REWIND_TO));
      const written = await Promise.all([back, sought].map(async (id, n) => {
        const uuids: MessageUuid[] = [];
        await launchReady(page, id, journals[n]!.path, { cwd: s.repo });
        for (const content of journals[n]!.prompts) {
          uuids.push(value(await invoke(page, 'session.send', { appSessionId: id, content })).messageUuid!);
          await idle(s, id);
        }
        return uuids;
      }));

      await maws.app.evaluate(({ ipcMain }) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
        const gate = { held: false, pages: 0, wholes: 0 };
        (globalThis as unknown as { __pages: typeof gate }).__pages = gate;
        const read = handlers.get('maws:cmd:session.earlier');
        if (read === undefined) throw new Error('main has no handler for session.earlier');
        handlers.set('maws:cmd:session.earlier', async (...args) => {
          gate.pages += 1;
          while (gate.held) await new Promise((resolve) => setTimeout(resolve, 20));
          return read(...args);
        });
        const events = handlers.get('maws:cmd:session.events')!;
        handlers.set('maws:cmd:session.events', (...args) => ((gate.wholes += 1), events(...args)));
      });
      const gate = () => maws.app.evaluate(() => ({ ...(globalThis as unknown as { __pages: { held: boolean; pages: number; wholes: number } }).__pages }));
      const hold = (held: boolean) => maws.app.evaluate((_electron, to) => void ((globalThis as unknown as { __pages: { held: boolean } }).__pages.held = to), held);
      const prompt = (n: number) => pane.locator('.transcript-user').filter({ hasText: `Go through shard ${n} of the archive.` });

      // ---- opened at its end, the launch's beginning not here
      await show(s, back);
      await expect(pane.getByText(`Shard ${TURNS} is sound.`)).toBeVisible();
      expect(await gate(), 'nothing of it was read as a whole').toMatchObject({ wholes: 0 });
      const [scroller, line] = [pane.locator('[data-transcript-scroller]'), pane.getByTestId('earlier-work')];

      // ---- read back; each page asked before the reader is at the top, and landing under them
      // what the reader sees of the first row that begins in view, after each paint but those of their own wheel's scroll
      await scroller.evaluate((el) => {
        const seen = { moved: [] as string[] };
        (window as unknown as { __seen: typeof seen }).__seen = seen;
        let own = 3;
        el.addEventListener('wheel', () => void (own = 3), { passive: true });
        const first = () => {
          const { top, bottom } = el.getBoundingClientRect();
          return Array.from(el.querySelectorAll<HTMLElement>('[data-row-id]')).filter(({ dataset }) => !/^(time|divider|activity):/.test(dataset.rowId!)).find((row) => row.getBoundingClientRect().top >= top - 1 && row.getBoundingClientRect().top < bottom);
        };
        let last: { id: string; top: number } | null = null;
        const painted = () => {
          own -= 1;
          const row = last === null ? null : el.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(last.id)}"]`);
          const by = last === null ? 0 : row == null ? NaN : row.getBoundingClientRect().top - last.top;
          if (own < 0 && !(Math.abs(by) <= 1)) seen.moved.push(`${last!.id} by ${by}`);
          const now = first();
          last = now === undefined ? null : { id: now.dataset.rowId!, top: now.getBoundingClientRect().top };
          requestAnimationFrame(() => setTimeout(painted));
        };
        requestAnimationFrame(() => setTimeout(painted));
      });
      let landed = 0;
      for (let step = 0; step < 200 && (await prompt(1).count()) === 0; step += 1) {
        const comesLate = step % 2 === 0; // else while the list still takes the reader for one who scrolls
        await hold(comesLate);
        const before = (await gate()).pages;
        await scroller.hover();
        await page.mouse.wheel(0, -500);
        await page.waitForTimeout(150);
        const asked = (await gate()).pages > before || (await line.count()) > 0;
        const reading = await scroller.evaluate((el) => {
          const top = el.getBoundingClientRect().top;
          const row = Array.from(el.querySelectorAll<HTMLElement>('[data-row-id^="text:"], [data-row-id^="user:"]')).find((each) => each.getBoundingClientRect().top >= top - 1);
          return row === undefined ? null : { id: row.dataset.rowId!, top: row.getBoundingClientRect().top, height: el.scrollHeight };
        });
        await hold(false);
        if (!asked || reading === null || !comesLate) continue;
        await expect(async () => {
          expect(await scroller.evaluate((el) => el.scrollHeight)).toBeGreaterThan(reading.height);
        }).toPass({ timeout: 10_000 }).catch(() => {}); // the page may hold no more rows, or this step asked for none
        await expect.poll(async () => Math.abs((await pane.locator(`[data-row-id="${reading.id}"]`).evaluate((el) => el.getBoundingClientRect().top)) - reading.top), { message: `the row being read as page ${landed + 1} came` }).toBeLessThanOrEqual(1);
        landed += 1;
      }
      expect(landed, 'pages that came under the reader').toBeGreaterThan(1);
      expect(await page.evaluate(() => (window as unknown as { __seen: { moved: string[] } }).__seen.moved), 'what moved under the reader').toEqual([]);
      await expect(prompt(1)).toHaveCount(1);
      await expect(line).toHaveCount(0);

      // ---- find: what is loaded, then back to the first turn
      await show(s, sought);
      await expect(pane.getByText(`Shard ${TURNS} is sound.`)).toBeVisible();
      // This group launches quiet. Playwright can wheel a background page, but a Find menu pick
      // goes only to the native key window (main/menu.ts), as it would after a click in the app.
      await maws.app.evaluate(({ app, BrowserWindow }) => {
        app.focus({ steal: true });
        BrowserWindow.getAllWindows().find((win) => win.isVisible())?.focus();
      });
      await expect.poll(() => maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow() !== null), { message: 'Find has a native window to act on' }).toBe(true);
      await pickTranscriptRow(maws.app, 'transcript.find');
      const bar = findBar(page);
      await findField(bar).fill(journals[1]!.phrase);
      const earlier = bar.getByRole('button', { name: 'Search earlier messages' });
      await expect(earlier).toBeVisible();
      await earlier.click();
      await expectFindAt(bar, 1, 1);
      await expect(pane.getByText(journals[1]!.phrase, { exact: false }).first()).toBeVisible();
      await page.keyboard.press('Escape');

      // ---- a rewind to before what a fresh window holds: the turns it takes back are gone, the one before it is there
      await page.reload();
      await show(s, sought);
      await expect(pane.getByText(`Shard ${TURNS} is sound.`)).toBeVisible();
      await expect(prompt(REWIND_TO)).toHaveCount(0);
      expect(value(await invoke(page, 'session.rewind', { appSessionId: sought, targetMessageUuid: written[1]![REWIND_TO - 1]!, lastSeenMessageUuid: written[1]!.at(-1)!, files: false }))).toMatchObject({ rewound: true });
      await expect(pane.getByText(`Shard ${TURNS} is sound.`)).toHaveCount(0);
      await expect(pane.getByText(`Shard ${REWIND_TO - 1} is sound.`)).toBeVisible({ timeout: 20_000 });
      value(await invoke(page, 'session.send', { appSessionId: sought, content: 'turn 17' }));
      await expect(pane.locator('.transcript-user').filter({ hasText: 'turn 17' })).toBeVisible();
    } catch (error) {
      await s.maws.cleanup();
      throw error;
    }
    await closeScene(s);
  } finally {
    rmSync(scratch.root, { recursive: true, force: true });
  }
});

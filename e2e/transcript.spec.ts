// The transcript harness end to end (C6), over the real model and row components. `anchoring` is G1, the anchoring
// spike (acceptance item 1): a five-hundred-turn synthetic transcript streams its last turn at sixty delta batches a
// second while the reader, scrolled far up, expands old work; the reader must not be moved, frames must hold, and
// "Jump to latest" must resume follow mode. The others pin follow mode, the divider collapse, the theme switch, the
// denial jump (acceptance item 4), the child transcript (acceptance item 9) and expanded old work over every fixture.
// R1 adds one case in the product app: a mod's pushes (pass3/mods-pushes) replayed through C3's replay transport into a
// session tab, showing its toast, its log lines in the transcript and its status line in the panel summary.
// UX wave U2b adds the to-human view where MAWS draws it: over the harness's synthetic session in that view, the fold by
// stretch, its record lines and a jump into a closed record, and the anchoring bound of 40 mounted rows there (and its
// labelled variant, read under MAWS_TRANSCRIPT_PERF=1 alone); and, in the product app, the report scene redrawn as that
// view, with its switch above the composer.
// Runs only under `pnpm e2e:transcript`, which builds with MAWS_HARNESS=1 first (playwright.config.ts).
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { HarnessApi, HarnessMetrics, HarnessQuestion } from '../src/renderer/src/harness/api';
import { thinkingTier } from '../src/renderer/src/transcript/model/copy'; // decision 17: the tiers' words live in the copy only
import { FOLDS_SHAPE, foldsFileOf } from '../src/shared/owner/folds'; // UX wave U2b (M6): the labelled variant's folds file
import { BIG_ANSWER_CHARS, BIG_TURN_CALLS, bigUnitAt, synthesise } from '../test/support/synth-transcript'; // the harness's `synthetic/<turns>` seed, for the folds file's runs and find's measured scenes
import { splitAtJump, type JumpSplit } from '../test/support/task-split'; // UX wave U3b, landing 2 (acceptance 26)
import { addressed } from './support/address';
import { answerLines } from './support/answer-lines'; // board ticket 815
import { withNativeClipboard } from './support/clipboard';
import { invoke, launchReady, turnsJournal, value } from './support/c7-replay';
import { idle, scene, show } from './support/maws-tools'; // UX wave U6b-5b
import { zoomTo } from './support/zoom'; // UX wave U6b-5b
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { openSurface, unfoldSessionCard } from './support/shell';
import { FINISHED_TURN_LINE } from './support/turn-line';
import { currentMatch, expectCurrentAt, expectCurrentInView, expectFindAt, expectFindCount, findBar, findField, hiddenBefore, markedTexts, type CurrentMatch, type TranscriptKey } from './support/find'; // UX wave U3b, landing 2 (M11)
import { addSurfaceSeedEchoes, ownerMarkedText, r3Output, r3Question, recordedSurfaceJournal, recordedSurfaceSessionId, sittingSeed, transcriptSeed } from '../test/support/r3-surface';

const test = base.extend<{ harness: MawsLaunch }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  harness: async ({}, use) => {
    // precise heap readings for the warm-up's line (Proof 14); the harness alone, every other spec launches as before
    const maws = await launchMaws({ env: { MAWS_HARNESS: '1' }, chromiumSwitches: ['--enable-precise-memory-info'] });
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
});

type HarnessWindow = Window & { __maws_harness: HarnessApi };
const TURN = 120;
const STREAM_WINDOW_MS = 10_000;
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
// diagrams and fonts settle), so the stream window measures the stream and nothing else.
async function settle(page: Page, quietMs = 1000) {
  await page.evaluate(async (quiet) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const snapshot = () =>
      [scroller.scrollHeight, scroller.scrollTop, ...Array.from(document.querySelectorAll('[data-cell-id][data-expanded]')).map((cell) => cell.getBoundingClientRect().top)].join(',');
    let last = snapshot();
    let since = performance.now();
    const deadline = performance.now() + 15_000;
    while (performance.now() - since < quiet) {
      if (performance.now() > deadline) throw new Error('the list did not settle within 15 s');
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = snapshot();
      if (now !== last) {
        last = now;
        since = performance.now();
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

// Opens every folded run drawn in `scope`.
async function openEveryRun(scope: Page | Locator) {
  const folded = scope.locator('.transcript-run-line[aria-expanded="false"]');
  for (let guard = 0; guard < 20 && (await folded.count()) > 0; guard += 1) await folded.first().click();
  await expect(folded).toHaveCount(0);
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
  await play(page, 1);
  await page.waitForTimeout(1500);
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

  // The stream window: sample every frame for ten seconds.
  const before = await metrics(page);
  const window10s = await page.evaluate(async (durationMs) => {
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
    framesMean: round(framesMean), framesP95: round(framesP95), framesMax: round(framesMax), displayFrame: round(displayFrame), frames: measured.length, drift: round(window10s.drift), scrollDelta: window10s.scrollDelta,
    domRows: window10s.domRows, rows: after.rows, batches, loadMs: Math.round(loaded.ms), events: loaded.events, longTasks: longTasks.map((task) => round(task.duration)),
    deriveMs: round(after.deriveMs), lastBatchMs: round(after.lastBatchMs),
    blockedInput: await page.evaluate(() => (window as unknown as { __blockedInput: number }).__blockedInput),
  };
  console.log(`anchoring: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: 'anchoring', description: JSON.stringify(report) });

  expect(batches, 'the stream ran throughout the window').toBeGreaterThan(0);
  expect(window10s.connected, 'the expanded cells stayed mounted').toBe(true);
  expect(window10s.scrollDelta, 'scrollTop did not change').toBe(0);
  expect(window10s.drift, 'the expanded cell drifted at most 1 px').toBeLessThanOrEqual(1);
  expect(window10s.domRows, 'DOM rows').toBeLessThanOrEqual(40);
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

  // Reported, not asserted (knowledge for the spike's verdict): frames while the stream renders in view, and over the
  // whole run from play (the jump to turn 120 and the expansions included).
  await page.waitForTimeout(3000);
  const end = await metrics(page);
  const inView = end.frameIntervals.slice(pinned.frameIntervals.length);
  let sincePlay = 0;
  const run = end.frameIntervals.filter((interval) => (sincePlay += interval) > WARMUP_MS);
  const context = {
    inViewP95: round(p95(inView)), inViewMax: round(Math.max(...inView)), runP95: round(p95(run)), runMax: round(Math.max(...run)),
    longTasks: end.longTasks.map((task) => round(task.duration)), stillPinned: (await paintedDistanceFromEnd(page)) <= 80,
  };
  console.log(`anchoring context: ${JSON.stringify(context)}`);
  test.info().annotations.push({ type: 'anchoring context', description: JSON.stringify(context) });
  expect(harness.consoleErrors()).toEqual([]);
});

// UX wave U2b (A18): the same five hundred turns in the to-human view where MAWS draws it (`synthetic/500/report`: the
// lane on, each turn's final answer a message, the last one streaming), so no turn folds and the list holds every
// turn's rows, the mirror folding each stretch of work to one line. Far up the history, with one record opened, the
// list mounts at most 40 rows while the last turn streams below. A count, never a time: the measured half of the
// anchoring spike stays the lane-off case's above. The frames, the batches and the long tasks of the window are
// reported, not asserted, so the Mac reads this scene and its labelled variant below side by side, base against landing.
// U2b's M6 (the architect's ruling on M7's batch 0): the labelled variant, run only under MAWS_TRANSCRIPT_PERF=1, hands
// the transcript the runs of an invented folds file in the to-human mod's form (shape 2, one run per turn's work from its
// first call to its last, as Step 0's scratch run recorded the mod's file), written to a scratch configuration directory
// under the synthetic session's id, read back whole and parsed by MAWS's `storedRunsOf` in the harness's `foldsFile` (the
// owner service's file read is not exercised here: e2e/to-human.spec.ts reads the file through the product), so each
// record line reads its summary while the rows change; the measured cost of those labels is the reading the Mac takes.
// Base against landing: a base build has no `foldsFile`, so its reading is this unlabelled scene on the base build, and
// the labelled variant is read from this landing on, against the unlabelled scene on the same build and on the base.
async function mirroredStream(harness: MawsLaunch, label: string, folds: string | null): Promise<void> {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500/report');
  const list = page.locator('[data-transcript-scroller]');
  if (folds !== null) {
    const read = await page.evaluate((text) => (window as unknown as HarnessWindow).__maws_harness.foldsFile(text), folds);
    expect(read, 'the folds file reads as the contract’s shape, every run kept').toBe((JSON.parse(folds) as { runs: unknown[] }).runs.length);
  }
  await play(page, 1);
  await page.waitForTimeout(1500);
  // In force: the work between the messages is folded to record lines, and no turn's line offers a fold of its own (its
  // disclosure; the line keeps its summary's trigger, `Turn summary`, as `TurnLine` in `Divider.tsx` draws it).
  await expect(list.locator('[data-row-id^="record-fold:closed:"]').first()).toBeAttached();
  await expect(list.locator('.transcript-divider .transcript-disclosure')).toHaveCount(0);

  // Far up, one stretch opened onto its rows.
  await page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(turn), TURN);
  await settle(page, 500);
  const shown = await list.evaluate((scroller) => {
    const top = scroller.getBoundingClientRect().top;
    const bottom = scroller.getBoundingClientRect().bottom;
    const lines = Array.from(scroller.querySelectorAll<HTMLElement>('[data-row-id^="record-fold:closed:"]'));
    return lines.find((line) => line.getBoundingClientRect().top >= top && line.getBoundingClientRect().bottom <= bottom)?.getAttribute('data-row-id') ?? null;
  });
  expect(shown, 'a closed record line in view far up the history').not.toBeNull();
  const closedWords = await list.locator('[data-row-id^="record-fold:closed:"]').getByRole('button').allTextContents();
  if (folds !== null) expect(closedWords.filter((words) => /^› Checked fixture batch \d+; its cases pass$/.test(words)).length, 'the mounted record lines read their stored summaries').toBeGreaterThan(0);
  else expect(new Set(closedWords), 'with no folds file every line reads working record').toEqual(new Set(['› working record']));
  const stretch = shown!.slice('record-fold:closed:'.length);
  await list.locator(rowSelector(shown!)).getByRole('button').click();
  await expect(list.locator(rowSelector(`record-fold:open:${stretch}`)).getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  await settle(page);

  // The stream window: the most rows mounted in any frame of ten seconds.
  const before = await metrics(page);
  const streamWindow = await page.evaluate(async (durationMs) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    let most = 0;
    const started = performance.now();
    while (performance.now() - started < durationMs) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      most = Math.max(most, scroller.querySelectorAll('[data-index]').length);
    }
    return { domRows: most };
  }, STREAM_WINDOW_MS);
  const after = await metrics(page);
  const intervals = after.frameIntervals.slice(before.frameIntervals.length);
  let elapsed = 0;
  const measured = intervals.filter((interval) => (elapsed += interval) > WARMUP_MS);
  const report = {
    domRows: streamWindow.domRows, rows: after.rows, batches: after.batches - before.batches, framesP95: round(p95(measured)), framesMax: round(measured.length > 0 ? Math.max(...measured) : 0),
    frames: measured.length, lastBatchMs: round(after.lastBatchMs), longTasks: after.longTasks.slice(before.longTasks.length).map((task) => round(task.duration)), labelled: folds !== null,
  };
  console.log(`${label}: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: label, description: JSON.stringify(report) });
  expect(after.batches - before.batches, 'the stream ran during the window').toBeGreaterThan(0);
  await expect.poll(async () => (await metrics(page)).batches, { message: 'the stream still runs at the window’s end' }).toBeGreaterThan(after.batches);
  expect(streamWindow.domRows, 'DOM rows').toBeLessThanOrEqual(40);
  expect(harness.consoleErrors()).toEqual([]);
}

test('the mirrored view mounts at most 40 rows while 500 turns stream', async ({ harness }) => {
  test.setTimeout(120_000);
  await mirroredStream(harness, 'mirrored anchoring', null);
});

// The folds file of the labelled variant: one run for each turn's work of `synthetic/500` (the harness's seed), from its
// first call to its last as the mod's tracker bounds a run, each with an invented summary, written as the mod writes it (a
// temporary beside it, then a rename over it) under the synthetic session's id, and read back whole.
function syntheticFoldsFile(config: string): string {
  const all = synthesise({ turns: 500, seed: 1, streamLast: true });
  const last = all.findLast((event) => event.kind === 'assistant.block.delta');
  const streamed = all.findIndex((event) => event.kind === 'assistant.block.delta' && last?.kind === 'assistant.block.delta' && event.apiMessageId === last.apiMessageId);
  const turnsCalls: string[][] = [];
  for (const event of all.slice(0, streamed)) {
    if (event.agentId !== null) continue;
    if (event.kind === 'turn.started') turnsCalls.push([]);
    else if (event.kind === 'tool.use') turnsCalls.at(-1)?.push(event.toolUseId);
  }
  const runs = turnsCalls.filter((calls) => calls.length > 0).map((calls, i) => [calls[0]!, calls.at(-1)!, `Checked fixture batch ${i + 1}; its cases pass`]);
  const file = foldsFileOf(config, SYNTHETIC_SESSION)!;
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify({ shape: FOLDS_SHAPE, runs }));
  renameSync(temporary, file);
  return readFileSync(file, 'utf8');
}
const SYNTHETIC_SESSION = 'synth-session'; // test/support/synth-transcript.ts's session id

test('the mirrored view whose record lines read a folds file’s summaries mounts at most 40 rows while 500 turns stream (measured, labelled)', async ({ harness }) => {
  test.skip(!MEASURED, 'the labelled variant is a measured reading, taken on the quiet Mac under MAWS_TRANSCRIPT_PERF=1');
  test.setTimeout(180_000);
  const config = realpathSync(mkdtempSync(join(tmpdir(), 'maws-u2b-folds-')));
  try {
    await mirroredStream(harness, 'mirrored anchoring, labelled', syntheticFoldsFile(config));
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
});

// UX wave U2b (A13): the to-human view where MAWS draws it, over the synthetic session in that view
// (`synthetic/20/report`; the harness's unit suite pins that the fifth turn's first text is commentary inside a
// stretch). Each stretch of work is one closed `› working record` line; a press opens it onto the plain transcript's
// rows, with its turn's line (no chevron) and `‹ fold to report` under its last row, and hands focus to that line; a
// press there folds it again. A jump to a row inside a closed record opens that record and lands on the row.
test('the to-human view folds by stretch, opens, folds again, and a jump opens the record that holds its target', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await load(page, 'synthetic/20/report');
  const list = page.locator('[data-transcript-scroller]');
  // The reader goes to the first turn, out of follow mode, so a stretch opening grows below them.
  await list.evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); el.scrollTop = 0; });
  await settle(page, 500);
  const WORK = '[data-kind="group"], [data-kind="cell"], [data-kind="thinking"]';
  const closedLines = list.locator('[data-row-id^="record-fold:closed:"]');
  const openLines = list.locator('[data-row-id^="record-fold:open:"]');

  // Folded: messages in sight, each stretch of work one line, no work mounted, no turn's line (the running turn's is at
  // the end, out of the mounted range) and no turn's fold.
  await expect(closedLines.first().getByRole('button')).toHaveText('› working record');
  await expect(closedLines.first().getByRole('button')).toHaveAttribute('aria-expanded', 'false');
  await expect(openLines).toHaveCount(0);
  await expect(list.locator('.owner-message-ink > .owner-message-label').first()).toHaveText('● message');
  await expect(list.locator(WORK)).toHaveCount(0);
  await expect(list.locator('[data-kind="divider"]')).toHaveCount(0);
  await expect(list.locator('.transcript-divider .transcript-disclosure')).toHaveCount(0);

  // Opened: the stretch's rows as the plain transcript draws them, its turn's line with no chevron, the other line under
  // its last row, focused.
  const first = (await closedLines.first().getAttribute('data-row-id'))!;
  const stretch = first.slice('record-fold:closed:'.length);
  await list.locator(rowSelector(first)).getByRole('button').click();
  const openLine = list.locator(rowSelector(`record-fold:open:${stretch}`)).getByRole('button');
  await expect(openLine).toHaveText('‹ fold to report');
  await expect(openLine).toHaveAttribute('aria-expanded', 'true');
  await expect(openLine).toBeFocused();
  await expect(list.locator(rowSelector(first))).toHaveCount(0);
  await expect.poll(() => list.locator(WORK).count(), { message: 'the stretch’s work is drawn' }).toBeGreaterThan(0);
  await expect.poll(() => list.locator('[data-kind="divider"]').count(), { message: 'its turn’s line is drawn' }).toBeGreaterThan(0);
  await expect(list.locator('.transcript-divider .transcript-disclosure')).toHaveCount(0);

  // Folded again: the closed line back in its place, focused, the work gone.
  await openLine.click();
  const closedLine = list.locator(rowSelector(first)).getByRole('button');
  await expect(closedLine).toHaveAttribute('aria-expanded', 'false');
  await expect(closedLine).toBeFocused();
  await expect(openLines).toHaveCount(0);
  await expect(list.locator(WORK)).toHaveCount(0);
  await expect(list.locator('[data-kind="divider"]')).toHaveCount(0);

  // A jump to the fifth turn's commentary, which a closed record holds: the record opens and the jump lands on the row.
  const h = '__maws_harness';
  const target = await page.evaluate(([key, turn]) => (window as unknown as Record<string, HarnessApi>)[key]!.rowOfText(turn), [h, 5] as const);
  expect(target, 'the fifth turn’s first text is loaded').not.toBeNull();
  await expect(list.locator(rowSelector(target!))).toHaveCount(0);
  await page.evaluate(([key, turn]) => (window as unknown as Record<string, HarnessApi>)[key]!.reach(turn), [h, 5] as const);
  const text = list.locator(rowSelector(target!)).locator('[data-kind="assistant_text"]').first();
  await expect(text).toBeFocused();
  await expect(text.locator('.owner-message-ink')).toHaveCount(0); // commentary, drawn as the plain transcript draws it
  // Its record is the one open: its line follows the target with no closed line between, and the view is still the report.
  await expect(openLines).toHaveCount(1);
  await expect(openLines.getByRole('button')).toHaveText('‹ fold to report');
  await expect(openLines.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
  const order = await list.evaluate((scroller, id) => {
    const row = scroller.querySelector(`[data-row-id="${CSS.escape(id)}"]`);
    const open = scroller.querySelector('[data-row-id^="record-fold:open:"]');
    const after = (el: Element | null) => !!row && !!el && (row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const between = Array.from(scroller.querySelectorAll('[data-row-id^="record-fold:closed:"]')).filter((line) => after(line) && open && (line.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    return { follows: after(open), closedBetween: between.length };
  }, target!);
  expect(order, 'the target’s record is the open one').toEqual({ follows: true, closedBetween: 0 });
  // Still the report: the other stretches stay folded (the full transcript draws no record line). The harness mounts a
  // transcript and no composer, so no view switch stands here; the app's report scene reads the switch.
  await expect.poll(() => closedLines.count(), { message: 'the other stretches stay folded' }).toBeGreaterThan(0);
  expect(harness.consoleErrors()).toEqual([]);
});

test('follow mode breaks on scroll-up and Jump to latest restores it', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  await play(page, 1);
  await page.waitForTimeout(1000);
  expect((await metrics(page)).following, 'following at the end while streaming').toBe(true);
  const jump = page.getByRole('button', { name: /^Jump to latest/ });
  await expect(jump).toHaveCount(0);

  // Scrolling up 200 px during streaming leaves follow mode and shows the control; the stream no longer moves the reader.
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 }));
    scroller.scrollBy(0, -200);
  });
  await expect.poll(async () => (await metrics(page)).following, { message: 'a scroll up leaves follow mode' }).toBe(false);
  await expect(jump).toBeVisible();
  // W2 (B3): Codex's round 32px button, right of the column, never over the prose of a pane with room for it
  const button = (await jump.boundingBox())!;
  const column = (await page.locator('.transcript-row').first().boundingBox())!;
  expect([button.width, button.height]).toEqual([32, 32]);
  await expect(jump).toHaveCSS('border-radius', '50%');
  expect(button.x, 'the button sits right of the column').toBeGreaterThanOrEqual(column.x + column.width);
  const readingAt = await scrollerTop(page);
  await page.waitForTimeout(500);
  expect(await scrollerTop(page), 'the stream does not move a reader').toBe(readingAt);

  await jump.click();
  await expect.poll(() => distanceFromEnd(page), { message: 'Jump to latest lands at the end' }).toBeLessThanOrEqual(80);
  await expect.poll(async () => (await metrics(page)).following, { message: 'follow mode resumes' }).toBe(true);
  await expect(jump).toHaveCount(0);
  const batches = (await metrics(page)).batches;
  await expect.poll(async () => (await metrics(page)).batches).toBeGreaterThan(batches + 30);
  expect(await paintedDistanceFromEnd(page), 'the end stays pinned as batches arrive').toBeLessThanOrEqual(80);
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
  await play(page, 1);
  await page.waitForTimeout(1000);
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

// P2-C (2026-10-09): a viewport that shrinks with no scroll is not a scroll upward, even right after the browser clamped
// the offset upward as the viewport grew (a permission card leaving the composer, then the ask notice growing it): the
// follower stays in follow mode and the end in view, however far past the 80 px threshold the shrink moves it.
test('a viewport that grows and then shrinks with no scroll keeps a follower at the end', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  await settle(page, 500);
  expect((await metrics(page)).following, 'following at the end').toBe(true);
  await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const frames = async (n: number) => {
      for (let k = 0; k < n; k++) await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    const full = scroller.clientHeight;
    scroller.style.height = '120px'; // shrinks: the follower is kept at the end
    await frames(3);
    scroller.style.height = `${full}px`; // grows: the browser clamps the offset upward, at the end
    await frames(2);
    scroller.style.height = '120px'; // shrinks again before that scroll settles, by more rows than the overscan
  });
  await expect.poll(() => distanceFromEnd(page), { message: 'the end is kept in view' }).toBeLessThanOrEqual(1);
  expect((await metrics(page)).following, 'still following').toBe(true);
  await expect(page.getByRole('button', { name: /^Jump to latest/ })).toHaveCount(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// P2-C (2026-10-09): a viewport that shrinks while a scroll is still settling, which the virtualiser need not report,
// does not hide the owner's next scroll upward: it leaves follow mode, shows the control, and the stream leaves the
// reader where they are.
test('a scroll upward after a viewport shrinks mid-scroll leaves follow mode', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'synthetic/500');
  await settle(page, 500);
  expect((await metrics(page)).following, 'following at the end').toBe(true);
  await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const frames = async (n: number) => {
      for (let k = 0; k < n; k++) await new Promise((resolve) => requestAnimationFrame(resolve));
    };
    scroller.scrollBy(0, -1); // a programmatic settling move, not reader intent; still following
    await frames(1);
    scroller.style.height = `${scroller.clientHeight - 80}px`; // shrinks while that scroll settles
    await frames(3);
    scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 }));
    scroller.scrollBy(0, -200); // the owner scrolls up
  });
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

// W8 (T3): a call detail opens and closes as Codex's disclosures do, its height running through the values between closed and
// open (300 ms opening, 150 ms closing) rather than jumping, the row below following it frame by frame and flush with it
// at the end, and its detail unmounted once it has closed.
test('a tool detail moves through its disclosure rather than jumping, and the row below follows it', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await load(page, 'synthetic/500');
  const turnId = await openTurn(page);
  const groupRowId = await openRunOf(page, turnId); // UX wave U2: the run opened first, its calls' rows drawn
  expect(groupRowId, `turn ${TURN} shows a run of at least two calls`).not.toBeNull();
  // Clicks a visible call's summary and samples, every frame for 600 ms, the row's height and the next row's top.
  const sample = () =>
    page.evaluate(async (id) => {
      const row = document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!;
      const next = () => document.querySelector<HTMLElement>(`[data-index="${Number(row.dataset.index) + 1}"]`)!;
      const before = row.getBoundingClientRect().height;
      const heights: number[] = [];
      const gaps: number[] = [];
      const started = performance.now();
      row.querySelector<HTMLElement>('.transcript-tool-block .transcript-cell-line')!.click();
      while (performance.now() - started < 600) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const box = row.getBoundingClientRect();
        heights.push(box.height);
        gaps.push(next().getBoundingClientRect().top - box.bottom);
      }
      return { before, heights, gaps, cells: row.querySelectorAll('.transcript-tool-block .transcript-cell-detail').length };
    }, groupRowId!);
  const between = (values: number[], a: number, b: number) => values.filter((value) => value > Math.min(a, b) + 1 && value < Math.max(a, b) - 1);

  const opened = await sample();
  const open = opened.heights.at(-1)!;
  console.log(`group motion, opening: ${JSON.stringify({ from: opened.before, to: open, heights: opened.heights.map(Math.round), gaps: opened.gaps.map(Math.round) })}`);
  expect(open - opened.before, 'the group opened').toBeGreaterThan(40);
  expect(between(opened.heights, opened.before, open).length, 'heights between closed and open while it opens').toBeGreaterThanOrEqual(2);
  expect(opened.heights.every((height, i) => i === 0 || height >= opened.heights[i - 1] - 1), 'it only grows').toBe(true);
  expect(Math.abs(opened.gaps.at(-1)!), 'the row below sits flush at the end').toBeLessThanOrEqual(1);
  expect(opened.cells).toBe(1);

  const closed = await sample();
  console.log(`group motion, closing: ${JSON.stringify({ from: closed.before, to: closed.heights.at(-1), heights: closed.heights.map(Math.round), gaps: closed.gaps.map(Math.round) })}`);
  expect(closed.before).toBeCloseTo(open, 0);
  expect(closed.heights.at(-1), 'back to its closed height').toBeCloseTo(opened.before, 0);
  expect(between(closed.heights, open, opened.before).length, 'heights between open and closed while it closes').toBeGreaterThanOrEqual(1);
  expect(Math.abs(closed.gaps.at(-1)!), 'the row below sits flush at the end').toBeLessThanOrEqual(1);
  expect(closed.cells, 'its cells unmounted once closed').toBe(0);

  // Under reduced motion the same click jumps: the first frame already has the end height.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const jumped = await sample();
  expect(jumped.heights[0]).toBeCloseTo(open, 0);
  expect(harness.consoleErrors()).toEqual([]);
});

// UX wave U2 (O-29; the U2a document, M4 "The row"): a run of calls is one line, folded while the turn runs and after
// it. While the turn runs the line reads the call running now (or what the run did between calls), each for two seconds at
// least (spec 2026-12-23), and mounts none of its calls; once the turn has closed and is opened, the run's line reads what
// it did, a click opens it onto its calls' rows in order, a call's detail opens as before, and another click folds the run
// and unmounts its calls.
test('a run folds while its turn runs, opens onto its calls’ rows, and folds again', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  const loaded = await load(page, 'p4/p4-tool-summaries-live'); // turn 1 reads three files, one call after another
  // Every event released one at a time, the first turn's runs read after each paints, until the second turn starts; a call
  // that joins the run is read once the line's two seconds on what it read before are up.
  const seen = await page.evaluate(async (events) => {
    const api = (window as unknown as HarnessWindow).__maws_harness;
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const turnOf = (n: number) => { try { return api.turnId(n); } catch { return null; } };
    const steps: { runs: number; mounted: number; lines: string[]; running: string[] }[] = [];
    const callsOf = () => document.querySelector(`[data-kind="group"][data-turn-id="${turnOf(1)}"] .transcript-group`)?.getAttribute('data-cell-count') ?? '0';
    let calls = '0';
    for (let i = 0; i < events && turnOf(2) === null; i += 1) {
      api.step();
      await frame();
      const turn = turnOf(1);
      if (turn === null) continue;
      if (callsOf() !== calls) await new Promise((resolve) => setTimeout(resolve, 2_200));
      calls = callsOf();
      const runs = Array.from(document.querySelectorAll(`[data-kind="group"][data-turn-id="${turn}"] .transcript-group`));
      steps.push({
        runs: runs.length,
        mounted: runs.reduce((n, run) => n + run.querySelectorAll('.transcript-cell').length, 0),
        lines: runs.map((run) => { const line = run.querySelector('.transcript-run-line')!; return `${line.getAttribute('data-line')} ${line.getAttribute('aria-expanded')}`; }),
        running: runs.map((run) => run.querySelector('.transcript-run-line[data-line="running"] .transcript-run-label')?.textContent ?? '').filter((label) => label !== ''),
      });
    }
    return steps;
  }, loaded.events);
  console.log(`a run while its turn runs: ${JSON.stringify(seen)}`);
  expect(seen.some((step) => step.runs === 1), 'the turn draws its run while it runs').toBe(true);
  expect(seen.every((step) => step.runs <= 1), 'one run for the turn’s three calls').toBe(true);
  expect(seen.every((step) => step.mounted === 0), 'a folded run mounts none of its calls').toBe(true);
  const lines = new Set(seen.flatMap((step) => step.lines));
  expect(lines.has('running false'), 'the line reads the call running now').toBe(true);
  expect([...lines].every((line) => line === 'running false' || line === 'caption false'), `folded throughout: ${[...lines].join(', ')}`).toBe(true);
  const running = [...new Set(seen.flatMap((step) => step.running))];
  expect(running.length, 'each call in turn').toBeGreaterThan(1);
  for (const label of running) expect(label).toMatch(/^Reading (first|second|third)\.txt$/);

  // The turn closed: opened, its run reads what it did, folded, until a click opens it onto the three calls in order.
  await play(page, 0);
  const turn = await turnIdOf(page, 1);
  await expect(page.locator(`${rowSelector(`divider:${turn}`)} button.transcript-disclosure`)).toHaveText(FINISHED_TURN_LINE); // the word cut (T1): its duration first, no "Worked for"
  await settle(page, 300);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(1));
  const run = page.locator(`[data-kind="group"][data-turn-id="${turn}"]`);
  await expect(run).toHaveCount(1);
  const line = run.locator('.transcript-run-line');
  await expect(line).toHaveAttribute('data-line', 'caption');
  await expect(line).toHaveText('Read 3 files');
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(run.locator('.transcript-cell')).toHaveCount(0);
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  const calls = run.locator('.transcript-tool-block .transcript-cell-line');
  await expect(calls).toHaveText([/^Read first\.txt/, /^Read second\.txt/, /^Read third\.txt/]);
  await calls.nth(1).click();
  await expect(run.locator('.transcript-cell[data-expanded]')).toHaveCount(1);
  await expect(run.locator('.transcript-cell-detail')).toHaveCount(1);
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await expect(run.locator('.transcript-cell'), 'its calls unmounted once it has folded').toHaveCount(0);
  await expect(line).toHaveText('Read 3 files');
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

// UX wave U2 (O-27; the U2a document, M4 "One component, two identities", decision 12): an opened run draws a thought
// of ten seconds or more at its place, between the blocks of calls it parts or under the last, in the words a thinking
// row reads; a shorter one is not drawn; a thought with no text has nothing to open, and its label starts where a
// line with a chevron starts its label.
test('an opened run draws each thought of ten seconds or more at its place', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'events/run-thoughts');
  const turn = await turnIdOf(page, 1);
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandTurn(1));
  const run = page.locator(`[data-kind="group"][data-turn-id="${turn}"]`);
  await expect(run).toHaveCount(1);
  await run.locator('.transcript-run-line').click();
  await expect(run.locator('.transcript-run-line')).toHaveAttribute('aria-expanded', 'true');
  await settle(page, 500);
  const blocks = await run.evaluate((element) => Array.from(element.querySelectorAll('.transcript-tool-block, .transcript-thinking'), (block) =>
    block.classList.contains('transcript-tool-block')
      ? `calls ${Array.from(block.querySelectorAll('[data-cell-id]'), (cell) => cell.getAttribute('data-cell-id')).join(',')}`
      : `thought ${block.querySelector('.transcript-disclosure')!.textContent!.trim()}${block.querySelector('button.transcript-disclosure') ? ', opens' : ''}`));
  expect(blocks).toEqual([
    'calls cell:toolu_rt_read,cell:toolu_rt_edit', // the 4 s thought between them is not drawn
    'thought Thought for 12s, opens',
    'calls cell:toolu_rt_test',
    'thought Thought for 12s', // no text: nothing to open
    'calls cell:toolu_rt_grep',
    'thought Thought for 12s, opens', // under the last call
  ]);
  await expect(page.getByText('The test reads', { exact: false })).toHaveCount(0);
  // Where each thought's label starts, measured on its text: the one with no text where the others do.
  const starts = await run.evaluate((element) => Array.from(element.querySelectorAll('.transcript-thinking .transcript-disclosure'), (line) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.textContent!.includes('Thought for') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    const range = document.createRange();
    range.selectNodeContents(walker.nextNode()!);
    return Math.round(range.getBoundingClientRect().left * 10) / 10;
  }));
  expect(starts).toHaveLength(3);
  // Each ran 12 s, so each keeps the quarter of the warning colour its live label had reached, still and unswept.
  const kept = await run.locator('.transcript-thought-warm').evaluateAll((labels) => labels.map((label) => [(label as HTMLElement).dataset.warmth, getComputedStyle(label).animationName, getComputedStyle(label).color === getComputedStyle(label.parentElement!).color]));
  expect(kept).toEqual([['0.25', 'none', false], ['0.25', 'none', false], ['0.25', 'none', false]]);
  expect(Math.max(...starts) - Math.min(...starts), `label starts ${starts.join(', ')}`).toBeLessThanOrEqual(0.5);
  // A thought opens onto its text.
  const first = run.locator('.transcript-thinking > button.transcript-disclosure').first();
  await first.click();
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  await expect(run.locator('.transcript-thinking-text').first()).toHaveText('Run the parser tests before touching the callers, so a failure there is the fix and not a caller.');
  expect(harness.consoleErrors()).toEqual([]);
});

// Tool rows (spec 2026-12-23, bindings 2 and 10): a turn's line reads its verb and the files its finished edits changed
// while it runs, and once it has closed its time and those files; what it did is its run's line, in the calls' own words,
// and every part of it the turn summary's. A turn with no work draws no line. No line counts tool calls.
test('a closed turn’s line says what came of it and its run what was done, and a turn with no work has none', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await load(page, 'events/run-thoughts');
  // Through the edit's result: the turn runs, its line reads its verb and the edit's lines.
  for (let i = 0; i < 9; i += 1) await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.step());
  const divider = page.locator('[data-kind="divider"] button.transcript-disclosure').first();
  await expect(divider).toHaveText(/^Working(?: for \d+s)? · 1 file \+2 −1$/);
  await play(page, 0);
  await expect(divider).toHaveText('45s · 1 file +2 −1');
  await expect(divider).toHaveAttribute('aria-expanded', 'false');
  const trigger = page.getByRole('button', { name: 'Turn summary' });
  await trigger.click();
  const summary = page.locator('.transcript-popover');
  await expect(summary).toContainText('Read and edited parser.ts, ran a command, searched code');
  await expect(summary).not.toContainText('tool call');
  await trigger.click(); // the keyboard is held off (blockHumanInput)
  await expect(summary).toHaveCount(0);
  await divider.click();
  const run = page.locator('[data-kind="group"] .transcript-run-line');
  await expect(run.locator('.transcript-run-label')).toHaveText('Edited parser.ts, ran the parser tests');
  await expect(run.locator('.transcript-counts')).toHaveText('+2 −1');
  await expect(run.locator('.transcript-fact')).toHaveText(['4 steps']);
  await expect(page.locator('[data-kind="divider"]'), 'the turn that only answers has no line').toHaveCount(1);
  await expect(page.locator('[data-kind="assistant_text"]').last()).toContainText('No, that was the only failing test.');
  await expect(page.locator('[data-transcript-scroller]')).not.toContainText('tool call');
  expect(harness.consoleErrors()).toEqual([]);
});

test('M2 commentary uses answer typography in both themes and still folds with the work', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, 'transcript/edit-and-receipt');
  const divider = page.locator('[data-kind="divider"] button[aria-expanded]').first();
  const commentary = page.locator('.transcript-commentary');
  await expect(divider).toHaveAttribute('aria-expanded', 'false');
  await expect(commentary).toHaveCount(0);
  await divider.click();
  await expect(commentary).toContainText('Edits applied; running the suite.');
  await page.mouse.move(0, 0); // the disclosure deliberately uses body ink while hovered
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    const styles = await page.evaluate(() => {
      const typography = (selector: string) => {
        const style = getComputedStyle(document.querySelector(selector)!);
        return { color: style.color, font: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight };
      };
      return { commentary: typography('.transcript-commentary p'), answer: typography('.transcript-answer p'), activity: typography('.transcript-disclosure') };
    });
    expect(styles.commentary, `${theme}: intermediate assistant text is message prose`).toEqual(styles.answer);
    expect(styles.activity.color, `${theme}: activity stays muted`).not.toBe(styles.answer.color);
  }
  await divider.click();
  await expect(commentary).toHaveCount(0);
  await expect(page.locator('.transcript-answer')).toContainText('Tests pass');
  expect(harness.consoleErrors()).toEqual([]);
});

test('theme switch re-themes highlighted code without reload', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await load(page, 'transcript/edit-and-receipt');
  await play(page, 0);
  // A highlighted token of the answer's fenced code block: Shiki paints both themes through CSS variables and the
  // `dark:` variant (app.css) picks one by `data-theme`.
  await expect(page.locator('[data-streamdown="code-block"] pre span[style*="--shiki-dark"]').first()).toBeVisible();
  // One whose two themes differ (github-light and github-dark share some colours, comments among them).
  const marked = await page.evaluate(() => {
    const tokens = Array.from(document.querySelectorAll<HTMLElement>('[data-streamdown="code-block"] pre span[style*="--shiki-dark"]'));
    const differing = tokens.find((span) => span.style.getPropertyValue('--shiki-dark').toLowerCase() !== span.style.getPropertyValue('--sdm-c').toLowerCase());
    differing?.setAttribute('data-theme-probe', '');
    return differing !== undefined;
  });
  expect(marked, 'the code block has a token whose light and dark colours differ').toBe(true);
  const token = page.locator('[data-theme-probe]');
  const colour = () => token.evaluate((element) => getComputedStyle(element).color);
  const light = await colour();
  const navigations = await page.evaluate(() => performance.getEntriesByType('navigation').length);
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);

  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await expect.poll(colour, { message: 'the token takes its dark colour' }).not.toBe(light);
  // The dark colour is the one Shiki assigned the token for the dark theme.
  const expected = await token.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = (element as HTMLElement).style.getPropertyValue('--shiki-dark');
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  });
  expect(await colour()).toBe(expected);
  expect(await page.evaluate(() => performance.getEntriesByType('navigation').length), 'no navigation').toBe(navigations);
  expect(await page.evaluate(() => performance.timeOrigin), 'no reload').toBe(timeOrigin);

  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await expect.poll(colour, { message: 'and back' }).toBe(light);
  expect(harness.consoleErrors()).toEqual([]);
});

// The FIXTURES catalogue as the harness offers it (its fixture picker).
const fixtureNames = (page: Page) =>
  page.evaluate(() => Array.from(document.querySelectorAll<HTMLOptionElement>('select[aria-label="Fixture"] option')).map((option) => option.value));

// Loads a fixture and releases all of it; resolves once the rows stopped changing.
async function loadAll(page: Page, fixture: string) {
  await load(page, fixture);
  await play(page, 0);
  await expect.poll(async () => (await metrics(page)).batches, { message: `${fixture} released`, timeout: 20_000 }).toBeGreaterThan(0);
  await settle(page, 300);
}

// W4: an answered question is one compact widget, a line per question reading "header → answer", no options listed,
// and it stays in view with its turn folded (the owner's ruling), where the thinking around it folds away.
test('an answered question reads as one compact receipt that stays in view when its turn folds', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'pass1/question-roundtrip');
  const divider = page.locator('[data-kind="divider"] button[aria-expanded]').first();
  await expect(divider).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('[data-kind="thinking"]')).toHaveCount(0); // the folded work
  const widget = page.locator('[data-kind="question"] .transcript-question');
  await expect(widget).toBeVisible();
  expect(await answerLines(widget.locator('[data-question]'))).toEqual(['Color→Red', 'Fruits→Apple, Pear']);
  await expect(widget).not.toContainText('Blue');
  await expect(widget).not.toContainText('Chosen');
  const box = (await widget.boundingBox())!;
  expect(box.width, 'a compact widget, 480 px at most').toBeLessThanOrEqual(480);
  expect(box.height, 'two lines').toBeLessThan(72);
  expect(harness.consoleErrors()).toEqual([]);
});

// ---- The question sheet's C3 M5: a sheet call's row (§I; the look's frame 3) ----
// `sheet/main-plugin-prompt` is a synthetic session (test/fixtures/sheet/transcripts/): a call that put four questions
// on the sheet, one that revised q7 and one that withdrew q10, then the pin's envelope delivered by the plugin's prompt
// while the session was idle. The harness holds no sheet record, so each line is what the transcript alone shows.
test('a sheet call’s row: its head line, its lines and receipts in columns 19 px in, in view with its turn folded, no bubble for the envelope', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'sheet/main-plugin-prompt');
  const rows = page.locator('[data-kind="sheet"]');
  await expect(rows).toHaveCount(3);
  const heads = rows.locator('.transcript-run-line');
  expect(await heads.allTextContents()).toEqual(['Asked 4 questions', 'Revised q7', 'Withdrew q10']);
  const linesOf = (row: number) =>
    rows.nth(row).locator('[data-sheet-line]').evaluateAll((lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent).filter((text) => text !== '').join(' | ')));
  expect(await linesOf(0)).toEqual(['q7 | Auth method | Revised below', 'q8 | Empty state | → Nothing waiting for you.', 'q9 | Export | → Dismissed', 'q10 | Button | → Withdrawn']);
  expect(await linesOf(1)).toEqual(['q7 | Auth method | → OAuth, Passkeys']);
  await expect(rows.nth(2).locator('button.transcript-run-line'), 'a call that only withdrew is its head alone').toHaveCount(0);
  await expect(rows.getByRole('button', { name: /^Open/ }), 'no record, no Open').toHaveCount(0);
  await expect(page.locator('[data-kind="user"]').filter({ hasText: '[sheet v1]' }), 'the envelope is no one’s bubble').toHaveCount(0);
  // the lines hang 19 px in from the head's text, ids and headers each in one column
  const label = (await rows.nth(0).locator('.transcript-run-label').boundingBox())!;
  const ids = await rows.nth(0).locator('.transcript-sheet-id').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().left));
  const headers = await rows.nth(0).locator('.transcript-sheet-header').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().left));
  expect(Math.abs(ids[0]! - label.x - 19), `the lines 19 px in: ${ids[0]} against ${label.x}`).toBeLessThanOrEqual(1);
  expect(new Set(ids).size, 'the ids in one column').toBe(1);
  expect(new Set(headers).size, 'the headers in one column').toBe(1);
  // the head's chevron folds the lines, which stand open at rest
  await heads.nth(0).click();
  await expect(heads.nth(0)).toHaveAttribute('aria-expanded', 'false');
  await expect(rows.nth(0).locator('[data-sheet-line]')).toHaveCount(0);
  await heads.nth(0).click();
  await expect(rows.nth(0).locator('[data-sheet-line]')).toHaveCount(4);
  expect(harness.consoleErrors()).toEqual([]);
});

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
const lower = (page: Page, id: string) => page.evaluate((i) => (window as unknown as HarnessWindow).__maws_harness.lower(i), id);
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

// A question that waits in a row far above a reader at the end (the agent having gone on past it) leaves the end as it
// was: nothing stands over it (the owner took the "Needs you" pill out on 2026-12-23) and the reader still follows.
// Scrolled to, the question has its form, and the button is the round one; once it no longer waits the row draws its receipt.
test('an asynchronous question waiting far above a reader at the end puts nothing over the end, and its form stands in its row', async ({ harness }) => {
  test.setTimeout(90_000);
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, QUESTIONS);
  expect((await metrics(page)).following, 'the reader at the end').toBe(true);
  const jump = page.locator('.transcript-jump');
  await expect(jump, 'following: no button').toHaveCount(0);
  const [, waiting] = (await questionsOf(page)).filter((question) => !question.dismissed);
  const id = await raise(page, waiting.call);
  await settle(page, 500);
  await expect(jump, 'a request waiting above raises no button').toHaveCount(0);
  expect((await metrics(page)).following, 'and moves no follower').toBe(true);
  expect(await distanceFromEnd(page), 'the reader is still at the end').toBeLessThanOrEqual(80);

  await leaveFollow(page);
  await scrollToTurn(page, waiting.turn);
  const form = page.locator(`[data-waiting-form="${id}"]`);
  await expect(form).toBeInViewport();
  await expect(form.getByRole('group', { name: 'Question waiting' })).toBeVisible();

  await lower(page, id);
  await expect(form, 'no longer waiting, the row draws its receipt').toHaveCount(0);
  await expect(page.locator(`[data-row-id="question:${waiting.call}"] .transcript-question`)).toBeVisible();
  await expect(jump, 'away from the end, the round button').toHaveAccessibleName(/^Jump to latest/);
  expect(harness.consoleErrors()).toEqual([]);
});

// The architect's ruling A2 (M1 builds it, this scene asserts it on a real layout; the unit DOM computes none): a question
// dismissed whole reads Dismissed on each of its lines (the owner's card 2), and a header of fourteen characters beside it
// is shown whole, not cut: a header is cut only when header and answer together exceed the widget's widest width.
test('a dismissed question’s receipt shows each header whole beside Dismissed', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, QUESTIONS);
  const dismissed = (await questionsOf(page)).find((question) => question.dismissed)!;
  const widget = page.locator(`[data-row-id="${dismissed.row}"] .transcript-question`);
  await expect(widget).toBeVisible();
  const lines = widget.locator('[data-question]');
  await expect(lines).toHaveCount(2);
  await expect(lines.locator('.transcript-question-answer')).toHaveText(['Dismissed', 'Dismissed']);
  await expect(lines.locator('[data-question-label]')).toHaveText(['Release window', 'Sign-off']);
  const layout = await lines.first().evaluate((line) => {
    const label = line.querySelector<HTMLElement>('[data-question-label]')!;
    const answer = line.querySelector<HTMLElement>('.transcript-question-answer')!;
    return { cut: label.scrollWidth > label.clientWidth, labelRight: label.getBoundingClientRect().right, answerLeft: answer.getBoundingClientRect().left, answerLines: Math.round(answer.getBoundingClientRect().height / parseFloat(getComputedStyle(answer).lineHeight)) };
  });
  expect(layout.cut, 'the fourteen-character header is not cut beside Dismissed').toBe(false);
  expect(layout.labelRight, 'the header stands before its answer, on its line').toBeLessThan(layout.answerLeft);
  expect(layout.answerLines, 'Dismissed on one line').toBe(1);
  expect(harness.consoleErrors()).toEqual([]);
});

// W8 (T1): a streaming thinking block's label in the CLI's words (tier and time; the word cut's T37 took the effort out) and colour (its warning yellow, --thinking-warm,
// from 20 s), under Codex's shimmer, static under reduced motion. UX wave U2 (O-27; the owner's answer "The label
// only"): the label reads nothing else while the thought runs, and its summary is read by opening the line; a thought
// streaming in a folded run has its line under the run's. With MAWS_W8_SHOTS=1 it also writes the screenshots the wave
// hands back (docs/doperpowers/plans/shots/w8-thinking-*.png), in both themes.
test('a streaming thought reads its label under the shimmer, warm from 20 s, and opens onto its summary', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const cases = [
    // 50 s in at load, a thinking row of its own
    { fixture: 'events/thinking-live', shot: 'deep', thought: '[data-kind="thinking"] .transcript-thinking', tier: thinkingTier(50_000), text: 'Weighing where the anchor should sit: the reader’s row keeps their place, the end keeps the stream in view.', warm: true },
    // 12 s in, the last member of a folded run: its line under the run's
    { fixture: 'events/thinking-live-group', shot: 'still', thought: '[data-kind="group"] .transcript-group > .transcript-thinking', tier: thinkingTier(12_000), text: 'It passes. Now, why the reader stays put: the virtualiser anchors to the end only while following.', warm: false },
  ];
  for (const { fixture, shot, thought, tier, text, warm } of cases) {
    await loadAll(page, fixture);
    const label = page.locator(`${thought} [data-shimmer]`);
    await expect(label).toHaveText(new RegExp(`^${tier} · [^·]+$`)); // the word cut (T37): the tier and the time, no effort
    await expect(label, 'the label reads nothing of the summary').not.toContainText(text.slice(0, 24));
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      const style = await label.evaluate((element) => {
        const computed = getComputedStyle(element);
        // The warning colour as the label mixes it: wholly the theme's --warning, read in the same colour space.
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'color-mix(in oklab, var(--thinking-warm) 100%, var(--fg))';
        element.parentElement!.append(probe);
        const warning = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return {
          animation: `${computed.animationName} ${computed.animationDuration} ${computed.animationTimingFunction} ${computed.animationDelay} ${computed.animationIterationCount}`,
          clip: computed.backgroundClip, fill: computed.webkitTextFillColor, colour: computed.backgroundColor, warning, image: computed.backgroundImage,
        };
      });
      expect(style.animation, `${fixture} ${theme}: Codex's sweep`).toBe('transcript-shimmer 4s steps(48) 0.6s infinite');
      expect(style.clip, 'drawn through the text').toBe('text');
      expect(style.image, 'the highlight band').toContain('linear-gradient');
      if (warm) expect(style.colour, `${fixture} ${theme}: the warning colour past 20 s`).toBe(style.warning);
      else expect(style.colour, `${fixture} ${theme}: not yet the warning colour`).not.toBe(style.warning);
      if (process.env.MAWS_W8_SHOTS === '1') {
        // The sweep held where its band is over the text (0.4 s into a pass that starts at 0.6 s), released after.
        await label.evaluate((element) => {
          const sweep = element.getAnimations()[0];
          sweep.pause();
          sweep.currentTime = 1000;
        });
        const turn = page.locator('[data-kind="user"], [data-kind="divider"], [data-kind="cell"], [data-kind="thinking"], [data-kind="group"]');
        const boxes = (await turn.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect))).filter((box) => box.height > 0);
        const top = Math.min(...boxes.map((box) => box.top)) - 12;
        const bottom = Math.max(...boxes.map((box) => box.bottom)) + 12;
        const left = Math.min(...boxes.map((box) => box.left)) - 12;
        const right = Math.max(...boxes.map((box) => box.right)) + 12;
        await page.screenshot({ path: join(REPO_ROOT, `docs/doperpowers/plans/shots/w8-thinking-${shot}-${theme}.png`), clip: { x: left, y: top, width: right - left, height: bottom - top } });
        await label.evaluate((element) => element.getAnimations()[0].play());
      }
    }
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    // Opening the line reads the summary streamed so far, while the label goes on reading only the label.
    const opener = page.locator(`${thought} > button.transcript-disclosure`);
    await opener.click();
    await expect(opener).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator(`${thought} .transcript-thinking-text`)).toContainText(text);
    await expect(label).toHaveText(new RegExp(`^${tier} · [^·]+$`));
  }
  // Reduced motion: the same words and colour, no sweep.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await page.locator('.transcript-thinking [data-shimmer]').evaluate((element) => [getComputedStyle(element).animationName, getComputedStyle(element).backgroundImage]);
  expect(still).toEqual(['none', 'none']);
  expect(harness.consoleErrors()).toEqual([]);
});

test('the denied count jumps to the standalone denied cell', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'pass1/permission-roundtrip');

  // Three turns of one Bash call each; the second was denied by a permission rule. Its turn is collapsed.
  const turnId = await turnIdOf(page, 2);
  const divider = page.locator(rowSelector(`divider:${turnId}`));
  const toggle = divider.locator('button[aria-expanded]').first();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // UX wave U2 (O-15): the line names what the turn did, never a count of tool calls; a refused call is no work done,
  // so a turn whose one call was refused reads its time and its denied count only
  await expect(toggle).toHaveText(/^\d+(?:s|m \d{2}s|h \d{2}m)$/); // the word cut (T1): its duration alone, no caption
  await expect(toggle).not.toContainText('tool call');
  const count = divider.getByRole('link', { name: '1 denied' });
  const cellId = await count.evaluate((link) => link.getAttribute('href')!.slice(1));
  expect(cellId).toBe('cell:toolu_01WfZTvMV6147Psn1MBSesXw');
  expect(await page.locator(`[data-cell-id="${cellId}"]`).count(), 'the denied cell is not rendered while its turn is collapsed').toBe(0);

  await count.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const cell = page.locator(`[data-cell-id="${cellId}"]`);
  await expect(cell).toBeFocused();
  await settle(page, 300);
  const placed = await cell.evaluate((element) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const row = element.closest<HTMLElement>('[data-row-id]')!;
    const view = scroller.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const max = scroller.scrollHeight - scroller.clientHeight;
    return {
      kind: element.closest('[data-kind]')?.getAttribute('data-kind'),
      inGroup: element.closest('[data-group-cells]') !== null,
      label: element.querySelector('button')?.textContent ?? '',
      offCentre: Math.round(Math.abs(rect.top + rect.height / 2 - (view.top + view.height / 2))),
      clamped: scroller.scrollTop <= 1 || scroller.scrollTop >= max - 1, // a list too short to centre the row stops at an edge
      inView: rect.top >= view.top && rect.bottom <= view.bottom,
      focused: document.activeElement === element,
    };
  });
  console.log(`denial jump: ${JSON.stringify(placed)}`);
  test.info().annotations.push({ type: 'denial jump', description: JSON.stringify(placed) });
  expect(placed.kind, 'the denied cell is a standalone row').toBe('cell');
  expect(placed.inGroup, 'not inside a group').toBe(false);
  expect(placed.label).toMatch(/^Denied: git branch --show-current · /);
  expect(placed.focused, 'focus is on the cell itself').toBe(true);
  expect(placed.inView, 'the denied cell is in view').toBe(true);
  expect(placed.offCentre <= 2 || placed.clamped, `centred (off by ${placed.offCentre} px) unless the list stops at an edge`).toBe(true);

  // The same jump deep in a long transcript, where the list can centre it: synthetic/500 denies a call every 40th turn.
  await loadAll(page, 'synthetic/500');
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(200));
  await settle(page, 300);
  const link = page.locator('[data-kind="divider"] a[href^="#cell:"]').first();
  await expect(link).toBeVisible();
  const deep = await link.evaluate((element) => element.getAttribute('href')!.slice(1));
  await link.click();
  const deepCell = page.locator(`[data-cell-id="${deep}"]`);
  await expect(deepCell).toBeFocused();
  await settle(page, 300);
  const deepPlaced = await deepCell.evaluate((element) => {
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    const view = scroller.getBoundingClientRect();
    const rect = element.closest<HTMLElement>('[data-row-id]')!.getBoundingClientRect();
    return { kind: element.closest('[data-kind]')?.getAttribute('data-kind'), offCentre: Math.round(Math.abs(rect.top + rect.height / 2 - (view.top + view.height / 2))) };
  });
  console.log(`denial jump, synthetic/500: ${JSON.stringify(deepPlaced)}`);
  expect(deepPlaced.kind).toBe('cell');
  expect(deepPlaced.offCentre, 'the denied row is centred').toBeLessThanOrEqual(2);
  expect(harness.consoleErrors()).toEqual([]);
});

// The long-transcript window's jumps into history (residue 2 of docs/doperpowers/plans/2026-10-30-long-transcript-window.md):
// a long session opens on its newest window; a jump to text many pages back (an attention item's mark) says it is
// loading, can be given up, and otherwise lands on the text once its page is in; one in none of the history says so.
// The wire is the harness's stand-in for the host (harness/paged.ts); the store, pager and bar are the product's.
test('a jump into a long session\u2019s history loads the pages back to its text and lands there, or says it is missing', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  const h = '__maws_harness';
  const opened = await page.evaluate((key) => (window as unknown as Record<string, HarnessApi>)[key]!.loadPaged('synthetic/120', 250), h);
  console.log(`paged open: ${JSON.stringify(opened)}`);
  expect(opened.turns, 'the open draws the newest window only').toBeLessThan(opened.total / 3);
  const reach = (n: number | 'missing') => page.evaluate(([key, target]) => (window as unknown as Record<string, HarnessApi>)[key]!.reach(target), [h, n] as const);
  const rowOfText = (n: number) => page.evaluate(([key, turn]) => (window as unknown as Record<string, HarnessApi>)[key]!.rowOfText(turn), [h, n] as const);
  const bar = page.getByTestId('reach');

  // Given up on the way: nothing it walked is taken in, and no jump happens.
  expect(await rowOfText(2)).toBeNull();
  await reach(2);
  await expect(bar).toHaveAttribute('data-phase', 'loading');
  await expect(bar).toContainText('Finding the message'); // the word cut (T114)
  await bar.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toBeHidden();
  expect(await rowOfText(2)).toBeNull();

  // Landed: the pages back to turn 3 are in, and its text is in view with focus.
  await reach(3);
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

  // In none of the history: said at once, until dismissed.
  await reach('missing');
  await expect(bar).toHaveAttribute('data-phase', 'missing');
  await expect(bar).toContainText('That message is no longer in this transcript.');
  await bar.getByRole('button', { name: 'Dismiss' }).click();
  await expect(bar).toBeHidden();
  expect(harness.consoleErrors()).toEqual([]);
});

// A long unbreakable token (a path, a URL) in answer or commentary prose wraps inside a narrow transcript instead of
// scrolling it sideways (R7 measured 80 px of horizontal overflow at 280 px before the prose wrapped).
test('a long token in prose wraps in a narrow transcript', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, 'transcript/edit-and-receipt');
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

// A list item that wraps starts its next line under its text, not under its mark, at every depth and for a two-digit
// number, with the mark inside the column. The items are put in an answer's prose with the classes Streamdown gives them.
test('a wrapped list item hangs its mark beside its text', async ({ harness }) => {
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
    return lists.flatMap((element) => Array.from(element.querySelectorAll('li'))).map((item) => {
      const range = document.createRange();
      range.selectNodeContents(item.firstChild!);
      const lefts = Array.from(range.getClientRects()).map((rect) => Math.round(rect.left));
      return { lines: lefts.length, spread: Math.max(...lefts) - Math.min(...lefts), room: Math.round(lefts[0]! - item.parentElement!.getBoundingClientRect().left) };
    });
  });
  expect(items).toHaveLength(14);
  for (const item of items) {
    expect(item.lines, 'the item wraps').toBeGreaterThan(1);
    expect(item.spread, 'every line starts where the text does').toBeLessThanOrEqual(1);
    expect(item.room, 'the mark has room inside the column').toBeGreaterThanOrEqual(18);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

// ---- UX wave U3b, landing 1 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, M6) -------------
// The rows' pixels, which happy-dom cannot hold: the unit tests pin each row's structure, these scenes its widths,
// heights and overlaps, what hovering moves and what the clipboard gets, on three fixtures written for them
// (test/fixtures/transcript/events/command-lines, column-blocks and message-actions; invented content, X1 events in the
// shapes the model's tests write). Each claim names its ruling in the document's Decision Log (R1 to R23, M2-2, M2-5).

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const boxOf = (locator: Locator): Promise<Box> =>
  locator.evaluate((element) => {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  });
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
// Whether an element scrolls on `axis`: its computed overflow lets it, and an offset set on it reads back.
const scrollsOn = (locator: Locator, axis: 'x' | 'y') =>
  locator.evaluate((element, a) => {
    const overflow = a === 'x' ? getComputedStyle(element).overflowX : getComputedStyle(element).overflowY;
    if (a === 'x') element.scrollLeft = 40;
    else element.scrollTop = 40;
    const offset = a === 'x' ? element.scrollLeft : element.scrollTop;
    if (a === 'x') element.scrollLeft = 0;
    else element.scrollTop = 0;
    return { overflow, offset };
  }, axis);
const expectScrolls = async (locator: Locator, axis: 'x' | 'y', message: string) => {
  const { overflow, offset } = await scrollsOn(locator, axis);
  expect(['auto', 'scroll'], `${message}: its overflow lets it (${overflow})`).toContain(overflow);
  expect(offset, `${message}: an offset set on it holds`).toBeGreaterThan(0);
};
// A row brought into the list's mounted range and settled, so a measurement in the page finds it.
async function mounted(page: Page, row: Locator) {
  await row.scrollIntoViewIfNeeded();
  await settle(page, 200);
}
// What a token computes to on this page (a colour or a font), read through a probe element.
const tokenValue = (page: Page, property: 'color' | 'fontFamily', value: string) =>
  page.evaluate(
    ([name, token]) => {
      const probe = document.createElement('span');
      probe.style[name as 'color'] = token;
      document.querySelector('.transcript')!.append(probe);
      const read = getComputedStyle(probe)[name as 'color'];
      probe.remove();
      return read;
    },
    [property, value] as const,
  );
const TRANSPARENT = 'rgba(0, 0, 0, 0)';

// The word cut (T105, T106): a done browser call's time is its line's tooltip, shown on pointing anywhere along the line
// (`Tip`'s `pointedWithin`: here the glyph at the line's start, outside the phrase) and on keyboard focus of the phrase,
// which it describes at all times; the line's quiet actions are drawn on pointing or focus within the line, and always
// where nothing points (`(hover: none)`). pass3/p1-maws-browser's first snapshot took 60 ms and carries text to show.
test('a browser call’s time shows on pointing along its line and on its phrase’s focus; its quiet actions on pointing, focus, or always without hover', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'pass3/p1-maws-browser');
  const call = page.locator('.transcript-browser-action[data-tool="browser_snapshot"][data-state="done"]').first();
  await mounted(page, call);
  const line = call.locator('.transcript-browser-action-line');
  const phrase = call.locator('[data-browser-heading]');
  const quiet = call.locator('.transcript-browser-action-actions[data-on-hover]');
  // the touch rule (the word cut's M3, board ticket 830): the time a tip shows on pointing also stands on the line where
  // nothing points, drawn by the stylesheet alone (`[data-touch-fact]`, ui/touch-fact.tsx) and hidden from assistive
  // technology, which hears it as the phrase's description
  const touchFact = line.locator('[data-touch-fact]');
  const tooltip = page.getByRole('tooltip');
  await expect(phrase).toHaveAttribute('tabindex', '0');
  await expect(phrase).toHaveAccessibleDescription('60ms');
  await expect(quiet.getByRole('button', { name: 'Show snapshot' })).toBeAttached();
  await expect(touchFact).toHaveText('60ms');
  await expect(touchFact).toHaveAttribute('aria-hidden', 'true');
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches), 'a pointer that can hover').toBe(true);
  await expect(touchFact, 'where the pointer can point, the time is not drawn at rest').toHaveCSS('display', 'none');

  await page.mouse.move(0, 0); // nothing on the line pointed at, nothing focused in it: the quiet actions are not drawn
  await expect(tooltip).toHaveCount(0);
  await expect(quiet).toHaveCSS('opacity', '0');

  const box = (await line.boundingBox())!;
  const glyph = (await call.locator('.transcript-browser-action-line > .transcript-icon').boundingBox())!;
  const phraseBox = (await phrase.boundingBox())!;
  expect(glyph.x + glyph.width, 'the glyph stands before the phrase, outside the tip’s owner').toBeLessThanOrEqual(phraseBox.x);
  await page.mouse.move(glyph.x + glyph.width / 2, box.y + box.height / 2);
  await expect(tooltip).toContainText('60ms');
  await expect(quiet).toHaveCSS('opacity', '1');
  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);
  await expect(quiet).toHaveCSS('opacity', '0');

  await page.keyboard.press('Shift'); // board ticket 815: a tip opens on keyboard focus, so the keyboard is the last input before the focus moves
  await phrase.focus(); // the keyboard reaches the same fact, at once
  await expect(phrase).toBeFocused();
  await expect(tooltip).toContainText('60ms');
  await expect(quiet).toHaveCSS('opacity', '1');
  await phrase.blur();
  await expect(tooltip).toHaveCount(0);
  await expect(quiet).toHaveCSS('opacity', '0');

  // where nothing points: Chromium's touch emulation makes the primary pointer one that cannot hover
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  try {
    const noHover = await page.evaluate(() => matchMedia('(hover: none)').matches);
    if (noHover) {
      await expect(quiet).toHaveCSS('opacity', '1');
      // drawn at all (a flex item of the line, so its computed display is blockified, not `inline`)
      await expect(touchFact, 'where nothing points, the time stands on the line at rest').not.toHaveCSS('display', 'none');
      await expect(touchFact).toBeVisible();
    }
    // unverified, not proof: the always-drawn rule then stands only on pointed-actions.test.ts's and touch-fact.test.tsx's
    // reading of the stylesheet
    else test.info().annotations.push({ type: 'unverified', description: 'not reached: touch emulation left (hover: none) unmatched, so the browser actions’ always-drawn opacity and the time’s touch fact were not exercised in this run' });
  } finally {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp.detach();
  }
});

// Acceptance 1 (O-18; decision 4, R1 to R5, R19, R23): a slash command's output is a dim line led by `⎿` under its
// command, in the line's own type (13 px at 1.5), with 16 px under it. A one-line output sits on the bubble's side as wide
// as its words; one with a line end is a block from the column's left edge after the mark, and opening it moves nothing
// sideways. Closed, the one drawing is cut at the bottom of its second drawn line (39 px for a paragraph, 43 px for a
// heading over a line), under a fade of at most a third of a line that ends at the bound; "Show more" opens the same
// text, each source line on a line of its own. Inside it markdown is drawn at the line's scale; a terminal's grid is
// preformatted, scrolls sideways and never wraps; an error is in `--danger`; a line standing alone names its command in
// the line's own font.
test('a command’s output is a dim line under its command, cut at the bottom of its second drawn line until opened, in the line’s own type', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'events/command-lines');
  const transcript = page.locator('[data-transcript-scroller]');
  await expect(transcript).not.toContainText('Command output');
  await expect(page.locator('[data-kind="local_command"] .transcript-replayed')).toHaveCount(0);
  const row = (text: string) => page.locator('[data-kind="local_command"]').filter({ hasText: text });
  const measure = async (frame: Locator) => {
    await mounted(page, frame);
    return frame.evaluate((element) => {
      const box = (el: Element) => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      const frameStyle = getComputedStyle(element);
      const line = element.querySelector<HTMLElement>('.transcript-command')!;
      const output = line.querySelector<HTMLElement>('.transcript-command-output')!;
      const style = getComputedStyle(output);
      return {
        column: { left: box(element).left + parseFloat(frameStyle.paddingLeft), right: box(element).right - parseFloat(frameStyle.paddingRight) },
        mark: { box: box(line.querySelector('.transcript-command-mark')!), color: getComputedStyle(line.querySelector('.transcript-command-mark')!).color },
        output: box(output),
        fragments: (() => {
          // the first drawn text fragments, from the output's top (what the row's own measure reads)
          const origin = output.getBoundingClientRect().top;
          const range = document.createRange();
          const walker = document.createTreeWalker(output, NodeFilter.SHOW_TEXT);
          const out: { top: number; bottom: number }[] = [];
          for (let node = walker.nextNode(); node !== null && out.length < 4; node = walker.nextNode()) {
            if (!node.textContent?.trim()) continue;
            range.selectNodeContents(node);
            for (const rect of Array.from(range.getClientRects())) if (out.length < 4) out.push({ top: rect.top - origin, bottom: rect.bottom - origin });
          }
          return out;
        })(),
        text: output.textContent,
        type: { size: style.fontSize, lineHeight: parseFloat(style.lineHeight), color: style.color, font: style.fontFamily },
        mask: style.maskImage || style.webkitMaskImage || 'none',
        under: parseFloat(getComputedStyle(line).paddingBottom),
        block: line.hasAttribute('data-block'),
        error: line.hasAttribute('data-error'),
        button: line.querySelector('.transcript-quiet-button')?.textContent ?? null,
      };
    });
  };
  const muted = await tokenValue(page, 'color', 'var(--fg-muted)');
  const faint = await tokenValue(page, 'color', 'var(--fg-faint)');

  // a one-line output (/rename): on the bubble's side, as wide as its words, one line and no bound
  const renamed = await measure(row('Session renamed to: north gauges'));
  const renameBubble = await boxOf(page.locator('[data-kind="user"]').filter({ hasText: '/rename north gauges' }).locator('[data-bubble]'));
  expect(renamed.text).toBe('Session renamed to: north gauges');
  expect(renamed.type, 'R1: the line’s type, muted').toMatchObject({ size: '12.5px', lineHeight: 18.75, color: muted });
  expect(renamed.mark.color, 'the lead mark is faint').toBe(faint);
  expect(renamed.under, '16 px under the line').toBe(16);
  expect(renamed.block, 'R2: one line of text is no block').toBe(false);
  expectNear(renamed.output.right, renameBubble.right, 'R2: on the bubble’s side, its right edge at the bubble’s');
  expect(renamed.output.width, 'R2: as wide as its words').toBeLessThan((renamed.column.right - renamed.column.left) / 2);
  expectNear(renamed.output.height, renamed.type.lineHeight, 'R19: one line, no bound');
  expect(renamed.button, 'no Show more for a line that is not cut').toBeNull();

  // a paragraph of seven lines (/cost): a block from the column's left edge, cut at two lines under the fade
  const cost = row('Total duration (API)');
  const closed = await measure(cost);
  expect(closed.block, 'R2: a text with a line end is a block').toBe(true);
  expectNear(closed.mark.box.left, closed.column.left, 'R2: the mark at the column’s left edge');
  expect(closed.output.left, 'R2: the output starts after the mark').toBeGreaterThan(closed.mark.box.right);
  expectNear(closed.output.height, 2 * closed.type.lineHeight, `R19 and acceptance 1: closed at the bottom of its second drawn line, two lines of its type (its first text fragments: ${JSON.stringify(closed.fragments)})`);
  const fade = /calc\((?:100% - ([\d.]+)px|-([\d.]+)px \+ 100%)\)/.exec(closed.mask); // either order a computed calc() may take
  expect(fade, `R3: the closed line fades out (${closed.mask})`).not.toBeNull();
  expect(Number(fade![1] ?? fade![2]), 'R3: the fade is at most a third of one line, ending at the bound').toBeLessThanOrEqual(closed.type.lineHeight / 3);
  expect(closed.button).toBe('Show more');
  await cost.getByRole('button', { name: 'Show more' }).click();
  const open = await measure(cost);
  expect(open.text, 'one drawing: the open state holds the closed state’s text, in its order').toBe(closed.text);
  expectNear(open.output.height, 7 * open.type.lineHeight, 'R4: each of the seven source lines on a line of its own');
  expect(open.mask, 'open: no fade').toBe('none');
  expect([open.output.left, open.output.width], 'R2: opening moves nothing sideways').toEqual([closed.output.left, closed.output.width]);
  expect(open.button).toBe('Show less');
  await cost.getByRole('button', { name: 'Show less' }).click();
  expectNear((await measure(cost)).output.height, 2 * closed.type.lineHeight, 'closed again');

  // markdown at the line's scale (/context): a heading over a line is cut at 41.5 px; open, the heading is the line's size
  // in bold, the blocks stand 4 px apart and the table's text is the line's size; no heading marker is drawn
  const context = row('Context Usage').filter({ has: page.locator('table') });
  const shut = await measure(context);
  expectNear(shut.output.height, 2 * shut.type.lineHeight + 4, 'R19 and R1: a heading over a line, 4 px apart, comes to 41.5 px');
  await context.getByRole('button', { name: 'Show more' }).click();
  await mounted(page, context);
  const drawn = await context.locator('.transcript-command-output').evaluate((output) => {
    const prose = output.querySelector('.transcript-prose')!;
    // a per-block wrapper (`display: contents`, live mode's) is flattened; static mode draws none, and the `dir` it puts on
    // each p, heading, li and cell marks a block, not a wrapper
    const blocks = Array.from(prose.children).flatMap((child) => (getComputedStyle(child).display === 'contents' ? Array.from(child.children) : [child]));
    const heading = prose.querySelector('h2')!;
    const style = getComputedStyle(heading);
    return {
      heading: { size: style.fontSize, lineHeight: style.lineHeight, weight: style.fontWeight },
      gaps: blocks.slice(1).map((block, i) => Math.round((block.getBoundingClientRect().top - blocks[i]!.getBoundingClientRect().bottom) * 10) / 10),
      cells: Array.from(output.querySelectorAll('th, td')).map((cell) => getComputedStyle(cell).fontSize),
      text: output.textContent ?? '',
    };
  });
  expect(drawn.heading, 'R1: the heading is the line’s size in bold').toEqual({ size: '12.5px', lineHeight: '18.75px', weight: '600' });
  expect(drawn.gaps, 'R1: blocks stand 4 px apart').toEqual(drawn.gaps.map(() => 4));
  expect(new Set(drawn.cells), 'R1: the table’s text is the line’s size').toEqual(new Set(['12.5px']));
  expect(drawn.text, 'drawn, not its source').not.toContain('##');
  expect(drawn.text, 'one drawing: opening shows the closed state’s text').toBe(shut.text);

  // an error: all of it in the error tag, in --danger
  const failed = await measure(row('Error: No messages to compact'));
  expect(failed.error).toBe(true);
  expect(failed.type.color, 'in --danger').toBe(await tokenValue(page, 'color', 'var(--danger)'));

  // a terminal's grid: preformatted in the monospace font, scrolling sideways, never wrapping, cut at two lines
  const grid = row('Context Usage · demo-model').filter({ has: page.locator('pre') });
  const gridShut = await measure(grid);
  expectNear(gridShut.output.height, 2 * gridShut.type.lineHeight, 'R19: a grid is cut at two of its lines');
  await grid.getByRole('button', { name: 'Show more' }).click();
  await mounted(page, grid);
  const pre = await grid.locator('.transcript-command-output > pre').evaluate((element) => ({
    whiteSpace: getComputedStyle(element).whiteSpace,
    font: getComputedStyle(element).fontFamily,
    lineHeight: parseFloat(getComputedStyle(element).lineHeight),
    sideways: element.scrollWidth > element.clientWidth,
    clientHeight: element.clientHeight,
    text: element.textContent,
  }));
  expect(pre.whiteSpace, 'R5: it does not wrap').toBe('pre');
  expect(pre.sideways, 'R5: wider than the column').toBe(true);
  await expectScrolls(grid.locator('.transcript-command-output > pre'), 'x', 'R5: the grid scrolls sideways inside the row');
  expectNear(pre.clientHeight, 4 * pre.lineHeight, 'R5: each of the grid’s four lines on one drawn line');
  expect(pre.font, 'a terminal’s grid is monospace').toBe(await tokenValue(page, 'fontFamily', 'var(--font-mono)'));
  expect(pre.text, 'one drawing').toBe(gridShut.text);

  // a line standing alone (an output before any turn): its command named first, in the line's own font (R23)
  const alone = row('Total cost: $0.0000');
  await mounted(page, alone);
  await expect(alone.locator('.transcript-command-name')).toHaveText(/^\/usage ·\s*$/);
  const fonts = await alone.evaluate((frame) => [frame.querySelector('.transcript-command-name')!, frame.querySelector('.transcript-command-output')!].map((el) => getComputedStyle(el).fontFamily));
  expect(fonts[0], 'R23: the command’s name in the line’s own font').toBe(fonts[1]);
  expect(fonts[0]).not.toBe(pre.font);
  expect(harness.consoleErrors()).toEqual([]);
});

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

// Acceptance 5 (O-08, reversing W2's breakout; decisions 8 and 9, R10, R11, M2-5): at each transcript width (768, 960 and
// 1280 px) a wide table and a code block are exactly the text column's width in an answer, in a commentary block and in
// a message to the person; a wide table's inner scroller scrolls sideways and its frame does not; a narrow table keeps
// the text's left edge. A table is one frame with one ground; its inner scroller keeps the 320 px bound and its cells wrap as before; its
// copy control adds no height, sits 9 px from the frame's outer top and right edges on its own ground, a 24 px target,
// and shows on hover or focus within.
test('a wide table and a code block are the text column’s width in an answer, a commentary and a message to the person; a wide table scrolls inside its one frame', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'events/column-blocks');
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll()); // the commentary is the turn's work
  await settle(page, 300);
  const hosts = {
    answer: page.locator('[data-kind="assistant_text"] .transcript-answer'),
    commentary: page.locator('[data-kind="assistant_text"] .transcript-commentary'),
    message: page.locator('[data-kind="to_human"] .transcript-prose'),
  };
  for (const host of Object.values(hosts)) await expect(host).toHaveCount(1);
  const measure = (host: Locator) =>
    host.evaluate((element) => {
      // the text column: the host's content box, and for the answer the row's (the shared column, less its pads)
      const contentOf = (el: Element) => {
        const style = getComputedStyle(el);
        const { left, width } = el.getBoundingClientRect();
        return { left: left + parseFloat(style.paddingLeft), width: width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
      };
      const text = contentOf(element);
      const column = contentOf(element.closest('.transcript-row')!);
      const blocks = Array.from(element.querySelectorAll<HTMLElement>('[data-streamdown="table-wrapper"], [data-streamdown="code-block"]')).map((block) => {
        const { left, width } = block.getBoundingClientRect();
        const table = block.querySelector('table');
        const scroller = table === null ? null : (block.lastElementChild as HTMLElement);
        return { kind: block.dataset.streamdown!, left, width, frameScrolls: block.scrollWidth > block.clientWidth, wide: table !== null && table.getBoundingClientRect().width > width, scrollerScrolls: scroller !== null && scroller.scrollWidth > scroller.clientWidth };
      });
      return { text, column, blocks };
    });

  await roomForWidths(harness);
  for (const width of TRANSCRIPT_WIDTHS) {
    await transcriptWidth(page, width);
    for (const [name, host] of Object.entries(hosts)) {
      await mounted(page, host);
      const { text, column, blocks } = await measure(host);
      if (name === 'answer') expect([text.left, text.width], `${width} px: the answer’s text is the column`).toEqual([column.left, column.width]);
      expect(blocks.filter((block) => block.kind === 'code-block').length, `${name}: a code block`).toBeGreaterThan(0);
      expect(blocks.filter((block) => block.wide).length, `${name}: a table wider than the column`).toBeGreaterThan(0);
      for (const block of blocks) {
        expectNear(block.width, text.width, `${width} px, ${name}, its ${block.kind}: exactly the text column’s width`);
        expectNear(block.left, text.left, `${width} px, ${name}, its ${block.kind}: at the text’s left edge`);
        expect(block.frameScrolls, `${width} px, ${name}, its ${block.kind}: the frame does not scroll sideways`).toBe(false);
        if (block.wide) expect(block.scrollerScrolls, `${width} px, ${name}: the wide table’s inner scroller scrolls sideways`).toBe(true);
      }
      if (name === 'answer') expect(blocks[0], `${width} px: the narrow table keeps the text’s left edge`).toMatchObject({ kind: 'table-wrapper', wide: false });
    }
  }

  // the answer's wide table: its inner scroller takes a sideways scroll and its frame does not
  const wide = hosts.answer.locator('[data-streamdown="table-wrapper"]').filter({ hasText: 'Readings' });
  await mounted(page, wide);
  const scrolled = await wide.evaluate((frame) => {
    const scroller = frame.lastElementChild as HTMLElement;
    scroller.scrollLeft = 120;
    return { scroller: scroller.scrollLeft, frame: frame.scrollLeft };
  });
  expect(scrolled.scroller, 'the inner scroller moved').toBeGreaterThan(0);
  expect(scrolled.frame, 'the frame did not').toBe(0);
  // one frame, one ground; the cells wrap as before; the copy control adds no height
  const look = await wide.evaluate((frame) => {
    const [controls, scroller] = [frame.firstElementChild as HTMLElement, frame.lastElementChild as HTMLElement];
    const style = getComputedStyle(frame);
    const inner = getComputedStyle(scroller);
    const chrome = ['borderTopWidth', 'borderBottomWidth', 'paddingTop', 'paddingBottom'].reduce((sum, key) => sum + parseFloat(style[key as 'paddingTop']), 0);
    return {
      frame: [style.borderTopWidth !== '0px', style.backgroundColor !== 'rgba(0, 0, 0, 0)'],
      scroller: [inner.borderTopWidth, inner.backgroundColor],
      cells: [...new Set(Array.from(frame.querySelectorAll('td')).map((cell) => getComputedStyle(cell).whiteSpace))],
      controlsPlaced: getComputedStyle(controls).position,
      addedHeight: frame.getBoundingClientRect().height - chrome - scroller.getBoundingClientRect().height,
    };
  });
  expect(look.frame, 'R10: the frame carries a border and the ground').toEqual([true, true]);
  expect(look.scroller, 'R10: the inner scroller neither').toEqual(['0px', TRANSPARENT]);
  expect(look.cells, 'R11: cells wrap as before').not.toContain('nowrap');
  expect(look.controlsPlaced, 'the control’s row is out of the flow').toBe('absolute');
  expect(Math.abs(look.addedHeight), `the copy control adds no height (${look.addedHeight} px)`).toBeLessThanOrEqual(1);
  // the control: hidden at rest, shown on hover and on focus within, 9 px from the outer top and right, a 24 px target
  const controls = wide.locator(':scope > div').first();
  const copy = controls.locator(':scope > div > button').first();
  await page.mouse.move(0, 0);
  await expect(controls).toHaveCSS('opacity', '0');
  await wide.hover();
  await expect(controls).toHaveCSS('opacity', '1');
  const [frameBox, controlsBox, copyBox] = [await boxOf(wide), await boxOf(controls), await boxOf(copy)];
  expectNear(controlsBox.top - frameBox.top, 9, 'M2-5: 9 px from the frame’s outer top');
  expectNear(frameBox.right - controlsBox.right, 9, 'M2-5: 9 px from its outer right');
  expect(copyBox.width >= 24 && copyBox.height >= 24, `R9: a 24 px target (${copyBox.width} × ${copyBox.height})`).toBe(true);
  expect(await controls.evaluate((element) => getComputedStyle(element).backgroundColor), 'R10: on its own ground').not.toBe(TRANSPARENT);
  await page.mouse.move(0, 0);
  await expect(controls).toHaveCSS('opacity', '0');
  await copy.focus();
  await expect(controls, 'shown on focus within').toHaveCSS('opacity', '1');
  // the 320 px bound: a tall table scrolls down inside it
  const tall = hosts.answer.locator('[data-streamdown="table-wrapper"]').filter({ hasText: 'day 24' });
  await mounted(page, tall);
  const bound = await tall.evaluate((frame) => {
    const scroller = frame.lastElementChild as HTMLElement;
    // the 320 px bound (STREAMDOWN_OPTIONS.tableMaxHeight), on the scroller or a box inside it
    return [scroller, ...Array.from(scroller.querySelectorAll('*'))].filter((el) => getComputedStyle(el).maxHeight === '320px').map((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }));
  });
  expect(bound, 'the inner scroller keeps its 320 px bound').toHaveLength(1);
  expect(bound[0]!.scroll > bound[0]!.client && bound[0]!.client <= 320, `the tall table is taller than it (${bound[0]!.client} of ${bound[0]!.scroll} px)`).toBe(true);
  const tallScroll = await tall.evaluate((frame) => {
    const scroller = frame.lastElementChild as HTMLElement;
    const viewport = [scroller, ...Array.from(scroller.querySelectorAll<HTMLElement>('*'))].find((el) => getComputedStyle(el).maxHeight === '320px')!;
    viewport.scrollTop = 120;
    return { overflow: getComputedStyle(viewport).overflowY, offset: viewport.scrollTop };
  });
  expect(['auto', 'scroll'], `the tall table scrolls down inside it (${tallScroll.overflow})`).toContain(tallScroll.overflow);
  expect(tallScroll.offset, 'an offset set on it holds').toBeGreaterThan(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// Acceptance 6 (O-02, amending W2's B2; decision 10, R12 to R14, R20 to R22, M2-2): the owner's time, Copy and Edit sit
// on one line under the bubble, at its side, shown on hover or focus within, in the 16 px the row already has under the
// bubble: the row is the bubble's height plus 16 px at rest, hovered and focused, a short message and one of twenty lines
// alike, at each transcript width (768, 960 and 1280 px). At rest the controls take no width, so a caption has the whole line; shown, they stand left of it in the order
// time, Copy, Edit, and the caption (or "Not sent") stays flush with the bubble's edge without moving. Tab reaches Copy.
// In a pane too narrow for the line the caption alone shrinks. Copy's and Edit's targets overhang the line 7 px up and
// 1 px down and overlap neither each other nor the turn line's button at 360 and 280 px; their focus rings, at offset 0,
// cover no neighbour's words. The nineteen-line fold still works.
test('the owner’s time, Copy and Edit sit on one line under the bubble, shown on hover or focus within, and the row keeps its height', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page); // no blockHumanInput: Tab is pressed
  await loadAll(page, 'events/message-actions');
  const userRow = (text: string) => page.locator('.transcript-row[data-kind="user"]').filter({ hasText: text });
  const short = userRow('Check the north gauge against the bench rig.');
  const steer = userRow("Also note the rig's serial number.");
  const long = userRow("Here are this week's gauge notes:");
  const measure = async (row: Locator) => {
    await mounted(page, row);
    return row.evaluate((frame) => {
      const box = (el: Element) => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        return { left, top, right, bottom, width, height };
      };
      const frameStyle = getComputedStyle(frame);
      const line = frame.querySelector('.transcript-user-line')!;
      const actions = line.querySelector('.transcript-user-line-actions')!;
      const tail = line.querySelector<HTMLElement>('.transcript-user-caption, .transcript-not-sent');
      return {
        row: box(frame),
        column: { left: box(frame).left + parseFloat(frameStyle.paddingLeft), right: box(frame).right - parseFloat(frameStyle.paddingRight) },
        bubble: box(frame.querySelector('[data-bubble]')!),
        line: box(line),
        // whether a drawn part's place runs past either end of the line: its box less the side padding a button overhangs
        // by (its negative margin), so Edit's target ending the line 2 px past it is in place (hidden, the controls are
        // clipped by their box of no width and draw nothing). Not `scrollWidth`: the line packs to its end, so what cannot
        // fit runs out past its start, which scrolling never reaches (a 71 px overflow read none), while that 2 px read one.
        lineSpills: [...(box(actions).width === 0 ? [] : Array.from(actions.children).filter((part) => !part.hasAttribute('hidden') /* Edit's tip's description, board ticket 815: no box */)), ...(tail ? [tail] : [])].some((part) => {
          const { left, right } = part.getBoundingClientRect();
          const style = getComputedStyle(part);
          const [inLeft, inRight] = [Math.max(0, -parseFloat(style.marginLeft)), Math.max(0, -parseFloat(style.marginRight))];
          return left + inLeft < box(line).left - 0.5 || right - inRight > box(line).right + 0.5;
        }),
        actions: box(actions),
        shown: getComputedStyle(actions).opacity,
        parts: [...Array.from(actions.children).filter((part) => !part.hasAttribute('hidden') /* Edit's tip's description, board ticket 815 */), ...(tail ? [tail] : [])].map((part) => ({ text: part.textContent ?? '', box: box(part) })),
        tail: tail && { box: box(tail), whole: tail.scrollWidth <= tail.clientWidth, title: tail.title, last: line.lastElementChild === tail },
      };
    });
  };
  const atRest = async () => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  };
  const checkRow = async (row: Locator, name: string, words: string[], caption: string | null) => {
    await atRest();
    const rest = await measure(row);
    expect(rest.shown, `${name}: at rest the controls are hidden`).toBe('0');
    expect(rest.actions.width, `${name}, R20: at rest they take no width`).toBe(0);
    // hidden, the time and the controls keep their widths: none of their boxes may lie past the end of the box that clips
    // them, where a narrow pane or a phone's screen ends (the desk's phone scenes count a control whose box is past the
    // screen). A button overhangs its place by its 2 px of side padding, as it does when shown.
    for (const part of rest.parts.slice(0, 1 + words.length)) expect(part.box.right, `${name}: at rest “${part.text}” ends at the line’s end`).toBeLessThanOrEqual(rest.actions.right + 2.5);
    expect(rest.row.height - rest.bubble.height, `${name}: the row is the bubble’s height plus 16 px`).toBe(16);
    await row.hover();
    await expect(row.locator('.transcript-user-line-actions'), `${name}: shown on hover`).toHaveCSS('opacity', '1');
    const hovered = await measure(row);
    expect(hovered.row.height, `${name}: hovering adds no height`).toBe(rest.row.height);
    expect(hovered.parts.map((part) => part.text), `${name}, R12: time, Copy, Edit, then the caption`).toEqual([expect.stringMatching(/\d/), ...words, ...(caption === null ? [] : [caption])]);
    const lefts = hovered.parts.map((part) => part.box.left);
    expect(lefts, `${name}, R12: in that order on the line`).toEqual([...lefts].sort((a, b) => a - b));
    expect(hovered.line.top, `${name}: under the bubble`).toBeGreaterThanOrEqual(hovered.bubble.bottom - 0.5);
    expect(hovered.line.bottom, `${name}: inside the row`).toBeLessThanOrEqual(hovered.row.bottom + 0.5);
    if (caption === null) expectNear(hovered.actions.right, hovered.bubble.right, `${name}: the controls end at the bubble’s edge`);
    else {
      expectNear(hovered.tail!.box.right, hovered.bubble.right, `${name}, R12: the caption flush with the bubble’s edge`);
      expect(hovered.tail!.box, `${name}, R20: the caption does not move when the controls appear`).toEqual(rest.tail!.box);
    }
    await atRest();
    // focusing Copy scrolls a control partly out of view into it, which moves the whole row: the parts are compared in
    // the row's own box, and the scroll the focus made is told
    const scrolled = () => row.evaluate((frame) => frame.closest('[data-transcript-scroller]')!.scrollTop);
    const scrollBefore = await scrolled();
    await row.getByRole('button', { name: 'Copy' }).focus();
    const scrollAfter = await scrolled();
    await expect(row.locator('.transcript-user-line-actions'), `${name}: shown on focus within`).toHaveCSS('opacity', '1');
    const focused = await measure(row);
    expect(focused.row.height, `${name}: focus adds no height`).toBe(rest.row.height);
    const inRow = (drawn: typeof focused) => drawn.parts.map(({ box }) => ({ left: box.left - drawn.row.left, top: box.top - drawn.row.top, width: box.width, height: box.height }));
    expect(inRow(focused), `${name}: on keyboard focus the controls and the caption stand where they do on hover, in the row (the list scrolled from ${scrollBefore} to ${scrollAfter} on focus)`).toEqual(inRow(hovered));
  };
  // at each transcript width
  await roomForWidths(harness);
  for (const width of TRANSCRIPT_WIDTHS) {
    await transcriptWidth(page, width);
    await checkRow(short, `${width} px, a one-line message`, ['Copy', 'Edit'], null);
    await checkRow(steer, `${width} px, a steer`, ['Copy', 'Edit'], null); // the word cut (T42): a steer the engine took has no caption
    await checkRow(long, `${width} px, a message of twenty lines`, ['Copy', 'Edit'], null);
  }
  await transcriptWidth(page, 768);

  // the nineteen-line fold still works under the line
  await mounted(page, long);
  await expect(long.locator('[data-bubble]')).toHaveAttribute('data-collapsed', '');
  await long.getByRole('button', { name: 'Show more' }).click();
  await expect(long.locator('[data-bubble]')).toHaveAttribute('data-open', '');
  const opened = await measure(long);
  expect(opened.row.height - opened.bubble.height, 'opened, still the bubble’s height plus 16 px').toBe(16);
  await long.getByRole('button', { name: 'Show less' }).click();

  // Tab reaches Copy from the message's row and shows the controls (R20); the rings sit at offset 0 and cover no words (R22)
  await atRest();
  await mounted(page, short);
  await short.focus();
  await page.keyboard.press('Tab');
  const copy = short.getByRole('button', { name: 'Copy' });
  await expect(copy, 'R20: Tab lands on Copy').toBeFocused();
  await expect(short.locator('.transcript-user-line-actions')).toHaveCSS('opacity', '1');
  const turnId = await short.getAttribute('data-turn-id');
  const turnLine = page.locator(`.transcript-row[data-kind="divider"][data-turn-id="${turnId}"]`);
  for (const control of [copy, short.getByRole('button', { name: 'Edit' })]) {
    if (!(await control.evaluate((element) => element === document.activeElement))) await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    const ring = await control.evaluate((element) => {
      const style = getComputedStyle(element);
      const width = parseFloat(style.outlineWidth) + Math.max(0, parseFloat(style.outlineOffset));
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { offset: style.outlineOffset, box: { left: left - width, top: top - width, right: right + width, bottom: bottom + width, width: right - left + 2 * width, height: bottom - top + 2 * width } };
    });
    expect(ring.offset, 'R22: the ring at offset 0').toBe('0px');
    const words = await page.evaluate(
      ([turn]) => {
        const rects = (el: Element | null) => {
          if (!el) return [];
          const range = document.createRange();
          range.selectNodeContents(el);
          return Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }));
        };
        const user = Array.from(document.querySelectorAll(`.transcript-row[data-kind="user"][data-turn-id="${turn}"]`)).find((row) => row.textContent?.includes('Check the north gauge'));
        return [...rects(user?.querySelector('[data-user-content]') ?? null), ...rects(document.querySelector(`.transcript-row[data-kind="divider"][data-turn-id="${turn}"] button`))];
      },
      [turnId] as const,
    );
    expect(words.length, 'the bubble’s and the turn line’s words were read').toBeGreaterThan(0);
    expect(words.filter((rect) => overlaps(rect, ring.box)), 'R22: the ring covers no neighbour’s words').toEqual([]);
  }

  // R21 (amended 2026-11-17): Copy's and Edit's targets overhang the line 7 px up and 1 px down, 1 px clear of the turn
  // line's button, more than the virtual list's rounding of a row's height can take; at 360 and 280 px neither overlaps
  // the other or the turn line's button. R20 at 280 px: the taken steer has no caption (a waiting steer's, below).
  for (const width of [360, 280]) {
    await paneWidth(page, width);
    await atRest();
    if (width === 280) {
      const rest = await measure(steer);
      expect(rest.tail, '280 px: at rest the steer has no caption to cut (the word cut, T42)').toBeNull();
    }
    await mounted(page, short);
    await short.getByRole('button', { name: 'Copy' }).focus();
    await expect(short.locator('.transcript-user-line-actions')).toHaveCSS('opacity', '1');
    const line = await boxOf(short.locator('.transcript-user-line'));
    const [copyBox, editBox, turnButton] = [await boxOf(short.getByRole('button', { name: 'Copy' })), await boxOf(short.getByRole('button', { name: 'Edit' })), await boxOf(turnLine.locator('button').first())];
    for (const [name, target] of [['Copy', copyBox], ['Edit', editBox]] as const) {
      expectNear(line.top - target.top, 7, `${width} px, R21: ${name}’s target overhangs 7 px up`);
      expectNear(target.bottom - line.bottom, 1, `${width} px, R21: and 1 px down`);
      expect(target.height, `${width} px, R9 and R21: ${name} is a 24 px target`).toBeGreaterThanOrEqual(24);
      expect(overlaps(target, turnButton), `${width} px, R21: ${name}’s target clear of the turn line’s button (${JSON.stringify({ target, turnButton, line })})`).toBe(false);
    }
    expect(overlaps(copyBox, editBox), `${width} px, R21: Copy’s and Edit’s targets do not overlap`).toBe(false);
  }

  // R14: where the line cannot fit, the controls keep their width and nothing wraps or spills past the column. The word
  // cut (T42) took the taken steer's caption, "Sent during this turn": its line is now its time and its controls alone,
  // at 200 px as at any width. The caption that shrinks is a waiting steer's, below.
  await paneWidth(page, 1280);
  await mounted(page, steer);
  await steer.getByRole('button', { name: 'Copy' }).focus();
  const wideControls = (await measure(steer)).actions.width;
  await paneWidth(page, 200);
  await mounted(page, steer);
  await steer.getByRole('button', { name: 'Copy' }).focus();
  const narrow = await measure(steer);
  expect(narrow.tail, '200 px: the steer has no caption (the word cut, T42)').toBeNull();
  expectNear(narrow.actions.width, wideControls, '200 px, R14: the controls keep their width');
  expect(narrow.line.height, 'nothing wraps').toBe(16);
  expect(narrow.lineSpills, 'nothing spills').toBe(false);
  expect(narrow.line.left >= narrow.column.left - 0.5 && narrow.line.right <= narrow.column.right + 0.5, 'the line stays inside the column').toBe(true);

  // M2-2: a dropped prompt's "Not sent" stands last on the line, always shown, flush with the bubble's edge
  await paneWidth(page, 1280);
  await loadAll(page, 'transcript/idle-drop');
  await atRest();
  const dropped = await measure(userRow('Summarise the last release notes.'));
  expect(dropped.tail, 'M2-2: “Not sent” last on the line').toMatchObject({ last: true, whole: true });
  expect(dropped.parts.at(-1)!.text).toBe('Not sent');
  expectNear(dropped.tail!.box.right, dropped.bubble.right, 'M2-2: flush with the bubble’s edge');
  await expect(page.locator('.transcript-not-sent')).toBeVisible();

  // R12, R14 and R20 on a caption the word cut kept: a steer still waiting for the engine reads "Sends at the next step"
  // (PENDING_CAPTION.next) until the engine takes it, and has Copy and no Edit. pass3/steer-next is released one event at
  // a time until that steer is drawn, so it stays waiting while it is measured.
  const WAITING_CAPTION = 'Sends at the next step';
  await load(page, 'pass3/steer-next');
  const released = await page.evaluate(async () => {
    const api = (window as unknown as HarnessWindow).__maws_harness;
    const painted = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (let k = 0; k < 2000; k++) {
      if (document.querySelector('section.transcript-user[data-pending="next"]') !== null) return k;
      api.step();
      await painted();
    }
    return -1;
  });
  expect(released, 'pass3/steer-next: its steer drawn waiting for the engine').toBeGreaterThan(0);
  const waiting = page.locator('.transcript-row[data-kind="user"]').filter({ has: page.locator('section.transcript-user[data-pending="next"]') });
  await expect(waiting).toContainText('Reply NEXT_OK');
  await checkRow(waiting, '1280 px, a steer waiting for the engine', ['Copy'], WAITING_CAPTION);
  await atRest();
  const waitingRest = await measure(waiting);
  expect(waitingRest.tail, 'the waiting steer’s caption last on the line, whole, its sentence as its title').toMatchObject({ whole: true, last: true, title: WAITING_CAPTION });
  await paneWidth(page, 280);
  await atRest();
  expect((await measure(waiting)).tail, '280 px, R20: at rest the caption has the whole line and is whole').toMatchObject({ whole: true, title: WAITING_CAPTION });
  await paneWidth(page, 1280);
  await mounted(page, waiting);
  await waiting.getByRole('button', { name: 'Copy' }).focus();
  const waitingControls = (await measure(waiting)).actions.width;
  await paneWidth(page, 200);
  await mounted(page, waiting);
  await waiting.getByRole('button', { name: 'Copy' }).focus();
  const cut = await measure(waiting);
  expect(cut.tail, '200 px, R14: the caption alone shrinks, cut, last on the line, its sentence as its title').toMatchObject({ whole: false, last: true, title: WAITING_CAPTION });
  expectNear(cut.actions.width, waitingControls, '200 px, R14: the controls keep their width');
  expect(cut.line.height, '200 px: nothing wraps').toBe(16);
  expect(cut.lineSpills, '200 px: nothing spills').toBe(false);
  expect(cut.line.left >= cut.column.left - 0.5 && cut.line.right <= cut.column.right + 0.5, '200 px: the line stays inside the column').toBe(true);
  expect(harness.consoleErrors()).toEqual([]);
});

// Acceptance 7 (l2-transcript-07; decisions 12 to 15, R15): the last answer before the owner's next prompt, and the list's
// last answer, carry Copy, "Fork from here" and the answer's time, always laid out and shown on hover: hovering moves
// nothing. The row is 20 px tall, stands 12 px up in the answer's padding with 8 px under it. Copy takes every block of
// the answer, whatever the drawn list holds; Fork forks from before the next prompt (or the whole conversation under the
// last answer). The harness names each act in a toast.
test('the last answer before the owner’s next prompt offers Copy, Fork from here and its time on hover, moving nothing; Copy takes both blocks of the answer', async ({ harness }) => {
  const { page, app } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'events/message-actions');
  const answer = (text: string) => page.locator('.transcript-row[data-kind="assistant_text"]').filter({ hasText: text });
  const firstBlock = answer('The north gauge reads 0.42 mm high');
  const secondBlock = answer('I logged the offset in the checklist');
  const last = answer('All twenty gauges read within their windows');
  const next = page.locator('.transcript-row[data-kind="user"]').filter({ hasText: 'Here are this week' });
  await mounted(page, secondBlock);
  await expect(firstBlock.locator('.transcript-answer-actions'), 'the answer’s first block carries none').toHaveCount(0);
  const actions = secondBlock.locator('.transcript-answer-actions');
  await expect(actions.locator(':scope > *')).toHaveText(['Copy', 'Fork from here', /\d/]);
  await expect(actions.getByRole('button', { name: 'Fork from here' }), 'the word cut (N119): no sentence on how a fork works').not.toHaveAttribute('title');
  await expect(actions.getByRole('button', { name: 'Fork from here' })).toBeEnabled();

  await page.mouse.move(0, 0);
  await expect(actions).toHaveCSS('opacity', '0');
  const before = [await boxOf(secondBlock), await boxOf(next), await boxOf(actions)];
  await secondBlock.hover();
  await expect(actions, 'shown on hover').toHaveCSS('opacity', '1');
  expect([await boxOf(secondBlock), await boxOf(next), await boxOf(actions)], 'hovering moves nothing').toEqual(before);
  const placed = await secondBlock.evaluate((frame) => {
    const row = frame.getBoundingClientRect();
    const text = frame.querySelector('.transcript-answer')!.getBoundingClientRect();
    const bar = frame.querySelector('.transcript-answer-actions')!.getBoundingClientRect();
    return { height: bar.height, up: text.bottom - bar.top, under: row.bottom - parseFloat(getComputedStyle(frame).paddingBottom) - bar.bottom };
  });
  expect(placed, 'R15: 20 px tall, 12 px up in the answer’s padding, 8 px under it: 16 px more than an answer without it').toEqual({ height: 20, up: 12, under: 8 });

  // Fork: from before the next prompt here, from the whole conversation under the last answer
  await actions.getByRole('button', { name: 'Fork from here' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'forkFrom u-msg-2' }), 'Fork from here forks from before the next prompt').toBeVisible();
  await mounted(page, last);
  await last.hover();
  await last.getByRole('button', { name: 'Fork from here' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'forkFrom the whole conversation' }), 'under the last answer, the whole conversation').toBeVisible();

  // Copy: both blocks of the answer, as markdown
  const both = ['The north gauge reads 0.42 mm high, and the bench rig agrees within 0.01 mm.', "I logged the offset in the checklist with the rig's serial number:\n\n- north: 0.42 mm, rig R7\n- south: 0.03 mm, rig R3"].join('\n\n');
  await withNativeClipboard(app, [both], async () => {
    await mounted(page, secondBlock);
    await secondBlock.hover();
    await actions.getByRole('button', { name: 'Copy' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { message: 'Copy takes both blocks of the answer' }).toBe(both);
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
// Turn 1 holds "quillwork" on five grounds, for the highlights' paint scene.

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
// The count's total, whichever match is current
async function expectFindTotal(bar: Locator, total: number) {
  await expect(bar.getByRole('status').locator('[aria-hidden="true"]')).toHaveText(new RegExp(`^\\d+ / ${total}$`));
  await expect(bar.getByRole('status').locator('.sr-only')).toHaveText(new RegExp(`^\\d+ of ${total} results$`));
}
const frameOf = (page: Page, kind: string, text: string) => page.locator(`.transcript-row[data-kind="${kind}"]`).filter({ hasText: text });
const blurAll = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test('find: ⌘F opens the bar with the caret in its field from the transcript; two letters count and mark nothing, a third counts and marks; no match reads 0; one Hangul character searches', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page); // no blockHumanInput: keys are pressed
  await loadAll(page, FIND_CLIPS);
  await harnessKeys(page);
  await listToTop(page);

  // From the page itself (a click on the transcript's bare area leaves the focus on the body: M7's key check)
  await blurAll(page);
  let bar = await openFind(page);
  await findField(bar).press('Escape');
  await expect(bar).toHaveCount(0);
  // And from a row that holds the focus
  const prompt = frameOf(page, 'user', 'Check the quillwork ledger.');
  await prompt.focus();
  bar = await openFind(page);
  const field = findField(bar);

  await field.press('p');
  await field.press('e');
  await page.waitForTimeout(600); // past the 250 ms quiet: still nothing
  await expectFindCount(bar, '', '');
  expect(await markedTexts(page, 'transcript-find'), 'two Latin letters mark nothing').toEqual([]);
  expect(await markedTexts(page, 'transcript-find-current')).toEqual([]);
  await field.press('w');
  await expectFindAt(bar, 1, 3); // "pewter" in the bubble, the command's output and the message's body
  await expect.poll(() => markedTexts(page, 'transcript-find-current'), { message: 'the current match is marked' }).toEqual(['pew']);
  await expect(field, 'typing keeps the keyboard in the field').toBeFocused();

  await field.fill('xylophone');
  await expectFindAt(bar, 0, 0);
  await expect.poll(() => markedTexts(page, 'transcript-find'), { message: 'no match marks nothing' }).toEqual([]);

  await field.fill('게'); // one Hangul character is a query (decision 27's minimum)
  await expectFindTotal(bar, 2);
  await expect.poll(() => markedTexts(page, 'transcript-find-current')).toEqual(['게']);
  expect(harness.consoleErrors()).toEqual([]);
});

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

test('find: stepping on closes what the step before opened, leaves open what the reader toggled meanwhile, and Esc leaves the last open', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await loadAll(page, FIND_CLIPS);
  await harnessKeys(page);
  await listToTop(page);
  const bar = await openFind(page);
  const field = findField(bar);
  const bubble = frameOf(page, 'user', 'violet orchard');
  const output = frameOf(page, 'local_command', 'Notes for this session').locator('.transcript-command-output');
  const message = frameOf(page, 'agent_message', 'Survey note from the field team').locator('.transcript-peer-more');
  await expect(bubble.getByRole('button', { name: 'Show more' }), 'the bubble starts folded').toBeVisible();

  await field.fill('pewter'); // in the bubble (line 24), the command's output (line 6), the message's body
  await expectFindAt(bar, 1, 3);
  await expectCurrentAt(page, 'pewter', { row: 'user:u-find-3' }, 'the first, past the bubble’s fold');
  await expect(bubble.getByRole('button', { name: 'Show less' }), 'find opened the bubble').toBeVisible();
  await expect(output, 'the output starts clamped').not.toHaveAttribute('data-open', '');
  await expect(page.locator('[data-row-id="agentmsg:f28"] .transcript-peer[data-open]'), 'the message starts closed (its finished turn folds it)').toHaveCount(0);
  // the reader folds the bubble and opens it again: it is theirs now
  await bubble.getByRole('button', { name: 'Show less' }).click();
  await bubble.getByRole('button', { name: 'Show more' }).click();
  await field.focus();

  await field.press('Enter');
  await expectFindAt(bar, 2, 3);
  await expectCurrentAt(page, 'pewter', { row: 'local:o-find-4', part: 'output' }, 'the second, below the command’s clamp');
  await expect(output, 'find opened the command’s output').toHaveAttribute('data-open', '');
  await expect(bubble.getByRole('button', { name: 'Show less' }), 'the bubble the reader toggled stays open').toBeVisible();

  await field.press('Enter');
  await expectFindAt(bar, 3, 3);
  await expectCurrentAt(page, 'pewter', { row: 'agentmsg:f28', part: 'body' }, 'the third, in the message’s body');
  await expect(message, 'find opened the message').toHaveAttribute('aria-expanded', 'true');
  await expect(output, 'the step on closed the output find had opened').not.toHaveAttribute('data-open', '');

  await field.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(message, 'after Esc the last one stays open').toHaveAttribute('aria-expanded', 'true');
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

// The streaming caret sits after the last word of the answer, inside its paragraph, not on a line of its own below it.
test('the streaming caret follows the last word of a one-paragraph answer', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await load(page, 'events/streaming-block');
  // Up to the answer's first delta (s5): the text block is live.
  for (let i = 0; i < 6; i += 1) await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.step());
  const prose = page.locator('[data-kind="assistant_text"] .transcript-prose');
  await expect(prose).toHaveCount(1);
  await expect(prose).toHaveAttribute('style', /--streamdown-caret/);
  const caret = await prose.evaluate((element) => {
    const block = element.lastElementChild!; // the block's wrapper
    const paragraph = block.lastElementChild!;
    return { wrapper: getComputedStyle(block, '::after').content, tag: paragraph.tagName, paragraph: getComputedStyle(paragraph, '::after').content };
  });
  expect(caret).toEqual({ wrapper: 'none', tag: 'P', paragraph: '" ▋"' });
  // A live answer whose last block is a code block or a table, where Streamdown sets no caret, shows ours at its foot.
  const blockCaret = await prose.evaluate((element) =>
    ['code-block', 'table-wrapper'].map((kind) => {
      const wrapper = element.appendChild(document.createElement('div'));
      wrapper.dir = 'ltr';
      wrapper.style.display = 'contents';
      const block = wrapper.appendChild(document.createElement('div'));
      block.dataset.streamdown = kind;
      const content = getComputedStyle(block, '::after').content;
      wrapper.remove();
      return content;
    }),
  );
  expect(blockCaret).toEqual(['"▋"', '"▋"']);
  // Complete, the caret is gone.
  for (let i = 0; i < 4; i += 1) await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.step());
  await expect(prose).not.toHaveAttribute('style', /--streamdown-caret/);
  expect(await prose.evaluate((element) => getComputedStyle(element.querySelector('p')!, '::after').content)).toBe('none');
  expect(harness.consoleErrors()).toEqual([]);
});

// Acceptance item 9: the drill-in is this same Transcript with `variant: 'child'` over the child's own events (C8's
// panel does this through the public surface; the harness stands in for it).
test('child transcript renders the subagent\u2019s events only', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await loadAll(page, 'pass1/subagent');
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll({ cells: true }));
  await settle(page, 300);

  // The parent: one subagent row for both agents, none of the children's own rows (their Read calls and answers).
  const parent = page.locator('.transcript').first();
  const subagent = parent.locator('[data-kind="subagent"]');
  await expect(subagent).toHaveCount(1);
  const CHILD_READS = ['cell:toolu_01WHcNPsuUXRb5uAumPGpTyF', 'cell:toolu_01Vadxauaer5nCja9in7PkB8'];
  for (const id of CHILD_READS) await expect(parent.locator(`[data-cell-id="${id}"]`)).toHaveCount(0);

  // Both have ended, so their list is closed under its line; opened, an agent's name is what opens it.
  await expect(subagent.locator('.transcript-run-label')).toHaveText('Started 2 agents');
  await subagent.locator('.transcript-run-line').click();
  // Opening the first agent is C8's call (a toast here); "Show child" mounts the child transcript beside the parent.
  await subagent.getByRole('button', { name: 'Read and report one.txt content', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'openSubagent ad286defbc77bc090' })).toBeVisible();
  await page.getByRole('button', { name: 'Show child · Read and report one.txt content' }).click();
  const child = page.locator('[data-harness-child]');
  await expect(child.locator('.transcript')).toHaveCount(1);
  // the answer's words: the row also holds its action row (UX wave U3b: Copy and the time; a child draws no Fork)
  await expect(child.locator('[data-kind="assistant_text"]')).toHaveCount(1);
  await expect(child.locator('[data-kind="assistant_text"] :is(.transcript-answer, .transcript-commentary)')).toHaveText(['ONE']);
  // The parent reported the child finished, so the child's turn is closed: its divider has settled (not "Working for …")
  // and, like any closed turn, its work area opens from the divider.
  const childDivider = child.locator('[data-kind="divider"] button[aria-expanded]').first();
  await expect(childDivider).toHaveText(FINISHED_TURN_LINE);
  await expect(childDivider).toHaveAttribute('aria-expanded', 'false');
  await childDivider.click();
  // board ticket 852: the child's one call is a run of one, its one line in its run's words (a Read has no description),
  // folded until one press opens it straight onto the call's detail
  const childRun = child.locator(`[data-cell-id="${CHILD_READS[0]}"][data-run-of-one] > .transcript-cell-line`);
  await expect(childRun).toHaveText(/^Read /);
  await expect(child.locator(`[data-cell-id="${CHILD_READS[0]}"] .transcript-cell-detail`)).toHaveCount(0);
  await childRun.click();
  await expect(child.locator(`[data-cell-id="${CHILD_READS[0]}"] .transcript-cell-detail`)).toHaveCount(1);
  // Only that agent's events: not the other agent's Read, not the parent's prompt, sentence or answers.
  await expect(child.locator(`[data-cell-id="${CHILD_READS[1]}"]`)).toHaveCount(0);
  await expect(child.locator('[data-kind="user"], [data-kind="subagent"]')).toHaveCount(0);
  // The parent is unchanged by the drill-in.
  await expect(subagent).toHaveCount(1);
  for (const id of CHILD_READS) await expect(parent.locator(`[data-cell-id="${id}"]`)).toHaveCount(0);
  expect(harness.consoleErrors()).toEqual([]);
});

// Expand-old-work over the fixtures: every turn, group and cell of every journal and event fixture opened, the list
// walked a viewport at a time so every row mounts, no row of those kinds left empty, no console error. A loaded machine
// (inside `pnpm verify`) slows the walk several times over, so the case has time per fixture rather than one budget for
// the whole walk, and every wait inside a fixture is on its settled state and bounded (a hang fails naming it).
const PER_FIXTURE_MS = 20_000;
test('every fixture renders its whole work area expanded', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  const fixtures = (await fixtureNames(page)).filter((name) => !name.startsWith('synthetic/'));
  expect(fixtures.length).toBeGreaterThan(40);
  test.setTimeout(60_000 + fixtures.length * PER_FIXTURE_MS);
  const WORK_KINDS = ['group', 'cell', 'subagent', 'agent_message', 'notice', 'bash', 'plan', 'question', 'boundary', 'error']; // UX wave U3: `notice` (pass3/stop-task draws one)
  const seen = new Map<string, number>();
  for (const fixture of fixtures) {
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
  const report = { fixtures: fixtures.length, kinds: Object.fromEntries([...seen].sort()) };
  console.log(`expanded fixtures: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: 'expanded fixtures', description: JSON.stringify(report) });
  for (const kind of WORK_KINDS) expect(seen.get(kind) ?? 0, `some fixture renders a ${kind} row`).toBeGreaterThan(0);
  expect(seen.get('receipt') ?? 0, 'no fixture restores the removed files-changed card').toBe(0);
});

// R1 (charter D-9 as amended 2026-10-01): a mod's toast, log lines and status line, from the pushes R0 recorded on the
// installed 2.1.287 (a session.start log, status and toast before the initialize answer; a turn.complete log and status
// after the turn's result), replayed through the replay transport into the product app's session tab. A scratch config
// home holds one transcript for a scratch directory, so C4 indexes a record the sidebar shows; no engine runs.
test('a mod’s toast, log lines and status line show in the session (R1, pass3/mods-pushes)', async () => {
  test.setTimeout(120_000);
  const fixture = 'spikes/protocol-probe/fixtures/pass3/mods-pushes.jsonl';
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-r1-mods-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(repo);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const engineId = randomUUID();
  const first = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'a session with a mod' }, uuid: randomUUID(), timestamp: '2026-10-01T10:00:00.000Z', cwd: repo, sessionId: engineId, version: '2.1.287' };
  writeFileSync(join(project, `${engineId}.jsonl`), `${JSON.stringify(first)}\n`);
  const maws = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
  try {
    const { page } = maws;
    // Every toast text the page shows, whenever it shows (the toast leaves after its 4 s)
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __toasts: string[] }).__toasts = seen;
      new MutationObserver(() => {
        for (const toast of Array.from(document.querySelectorAll('[role="region"][aria-label^="Notifications"] li'))) {
          const text = toast.textContent ?? '';
          if (!seen.includes(text)) seen.push(text);
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    let id = '';
    await expect.poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '')).not.toBe('');
    await (await sidebarRow(page, { appSessionId: id })).click();
    const pane = page.locator('[data-region="main"] [data-pane="0"]');
    await expect(pane.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();

    // The index seed may hydrate before launch. Make that history deterministic rather than letting a
    // lazy transcript's timing decide whether the startup log is the first row in the whole transcript.
    await expect(pane.locator('[data-kind="user"]').filter({ hasText: 'a session with a mod' })).toBeVisible();
    await launchReady(page, id, fixture, { cwd: repo }); // the fixture answers initialize after the session.start pushes (seq 4-7)
    await expect.poll(() => page.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts), { timeout: 20_000 }).toContainEqual(expect.stringContaining('mods-probe: MODS_PROBE_TOAST start'));
    value(await invoke(page, 'session.send', { appSessionId: id as never, content: 'Reply with exactly MODS_PROBE_OK' })); // as recorded (seq 9); the replay holds at it
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).turn, { timeout: 20_000 }).toBeNull();

    // the log lines, dim notices under the plugin's name, at their arrival positions: before the turn and after it
    const notices = pane.locator('.transcript-error[data-scope="plugin"]');
    await expect(notices).toHaveText(['mods-probe: MODS_PROBE_LOG start surface=null interactive=false', 'mods-probe: MODS_PROBE_LOG turn']);
    const order = await pane.locator('[data-row-id]').evaluateAll((rows) => rows.map((row) => ({ kind: row.querySelector('[data-kind]')?.getAttribute('data-kind'), text: row.textContent ?? '' })).filter((row) => row.kind !== 'time'));
    const start = order.findIndex((row) => row.text.includes('mods-probe: MODS_PROBE_LOG start'));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(order.slice(start, start + 2).map((row) => row.kind)).toEqual(['error', 'user']);
    expect(order[start + 1].text).toContain('Reply with exactly MODS_PROBE_OK');
    expect(order.at(-1)?.text).toContain('mods-probe: MODS_PROBE_LOG turn');
    // The latest pinned plugin status line stands at the end of the Environment card.
    const plugins = await unfoldSessionCard(page, 'Environment');
    await expect(plugins).toContainText('mods-probe · MODS_PROBE_STATUS turn');
    await expect(plugins).not.toContainText('MODS_PROBE_STATUS start');
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// R2 (charter D-9 as amended 2026-10-01; the waves plan's R2 rulings): MAWS attached as the engine's desktop surface,
// from the sites R2 recorded on the installed 2.1.287 (pass3/mods-surface-*) replayed through the replay transport into
// the product app's session tab. The replay answers the surface's renders from the fixture by site and instance; the
// person's presses are held and matched in order. A scratch config home holds one transcript for a scratch directory,
// so C4 indexes a record the sidebar shows; no engine runs. P2-C (2026-10-09): these record P1's drawing of the owner's
// mod, so the owner channel's lane is switched off first (with it on, MAWS draws the marks itself: the M5 case below).
type SurfaceSeed = (base: { repo: string; engineId: string }) => Record<string, unknown>[];
async function surfaceReplay(fixture: string | ((root: string) => string), body: (ctx: { page: Page; id: string; pane: ReturnType<Page['locator']>; userData: string }) => Promise<void>, seed?: SurfaceSeed, beforeLaunch?: (pane: ReturnType<Page['locator']>) => Promise<void>, attached = true) {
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
    await beforeLaunch?.(pane);
    if (attached) {
      await launchReady(page, id, replayPath, { cwd: repo, ...(seed ? { resume: { sessionId: engineId as never, fork: false } } : {}) });
      await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).uiSurface).toMatchObject({ clientId: 'maws-main' });
    }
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

const MOD_CYAN = 'oklch(0.56 0.15 200)'; // a mod's `cyan` in the light theme: `--author-5` (engine-surface/color.ts)

// R3 recorded answers over explicit disk history; no engine process or model turn runs in these tests.
async function unfoldSeedWork(pane: ReturnType<Page['locator']>) {
  const divider = pane.locator('[data-kind="divider"] button[aria-expanded]').first();
  await expect(divider).toBeVisible();
  if (await divider.getAttribute('aria-expanded') === 'false') await divider.click();
}
const r3DomCases = [
  { site: 'user-message', component: 'UserMessage', outcome: 'replacement' },
  { site: 'assistant-message', component: 'AssistantMessage', outcome: 'engine-slot-rewrite' },
  { site: 'command-output', component: 'CommandOutput', outcome: 'rewrite-alone' },
  { site: 'tool-use', component: 'ToolUse', outcome: 'inkless' },
  { site: 'tool-result', component: 'ToolResult', outcome: 'rewrite-alone' },
  { site: 'tool-group', component: 'ToolGroup', outcome: 'engine-slot-rewrite' },
  { site: 'ask-user-question', component: 'AskUserQuestion', outcome: 'invalid-rewrite' },
] as const;
for (const { site, component, outcome } of r3DomCases) {
  test(`R3 recorded ${component} ${outcome} reaches the transcript DOM`, async () => {
    test.setTimeout(120_000);
    const instanceId = component === 'ToolUse' || component === 'ToolResult' ? 'tool-r3' : component === 'ToolGroup' ? 'group:tool-r3' : `r3:${component}:${outcome}`;
    const seed: SurfaceSeed = (base) => {
      const t = transcriptSeed(base);
      t.user(component === 'UserMessage' ? instanceId : 'seed-user', component === 'CommandOutput' ? '/help' : 'R3 user');
      if (component === 'AssistantMessage') t.text(instanceId, 'R3 assistant');
      if (component === 'CommandOutput') t.user(instanceId, '<local-command-stdout>R3 command</local-command-stdout>');
      if (component === 'ToolUse' || component === 'ToolGroup' || component === 'ToolResult') t.tool('tool-r3', 'Bash', { command: 'printf R3' }, r3Output);
      if (component === 'AskUserQuestion') t.tool(instanceId, 'AskUserQuestion', { questions: [r3Question] }, { questions: [r3Question], answers: { 'Which path?': 'One' } });
      return t.finish(component !== 'ToolUse' && component !== 'ToolGroup');
    };
    await surfaceReplay((root) => recordedSurfaceJournal(root, `mods-surface-transcript-${site}`, { component, outcome, instanceId }), async ({ pane }) => {
      if (component.startsWith('Tool')) await unfoldSeedWork(pane);
      if (component === 'UserMessage') {
        await expect(pane.getByText('R3 replacement UserMessage', { exact: true })).toBeVisible();
        await expect(pane.locator('[data-engine-native="UserMessage"]').getByText('R3 user', { exact: true })).not.toBeVisible();
      } else if (component === 'AssistantMessage') {
        await expect(pane.getByText('R3 slot', { exact: true })).toBeVisible();
        await expect(pane.locator('[data-engine-native="AssistantMessage"]').getByText('R3 rewritten text', { exact: true })).toBeVisible();
        await expect(pane.getByText('R3 assistant', { exact: true })).not.toBeVisible();
      } else if (component === 'CommandOutput') {
        await expect(pane.locator('[data-kind="local_command"]')).toContainText('R3 rewritten text');
        await expect(pane.getByText('R3 command', { exact: true })).not.toBeVisible();
      } else if (component === 'ToolUse') {
        const group = pane.locator('[data-kind="group"]').first();
        // UX wave U2 (O-29): a folded run mounts no call and asks no ToolUse site; opening it asks the call's
        await expect(group.locator('[data-surface-row="ToolUse"]')).toHaveCount(0);
        await group.locator('.transcript-run-line').click();
        await expect(group.locator('[data-surface-row="ToolUse"]')).toHaveCount(1);
        await expect(group.locator('.transcript-cell-line')).not.toBeVisible();
        await expect(group.locator('[data-cell-count]')).toHaveAttribute('data-cell-count', '1');
      } else if (component === 'ToolGroup') {
        const group = pane.locator('[data-kind="group"]').first();
        // UX wave U2b (§E): the run's row is a full ToolGroup site, one site for the run. The mod's answer keeps the
        // engine's slot beside its own words, so its drawing stands and MAWS's run is drawn inside that slot, not beside it
        await expect(group.locator('[data-surface-row="ToolGroup"]')).toHaveCount(1);
        const drawing = group.locator('[data-plugin-drawn="ToolGroup"]');
        await expect(drawing.getByText('R3 slot', { exact: true })).toBeVisible();
        const slotted = drawing.locator('[data-engine-slot] [data-engine-native="ToolGroup"]');
        await expect(slotted.locator('.transcript-run-line')).toHaveCount(1);
        await expect(group.locator('.transcript-run-line')).toHaveCount(1); // drawn once, in the slot
        // the mod's rewrite says isExpanded, which opens the run (Rows.tsx, SurfaceGroupRow) onto its call's row
        await expect(slotted.locator('.transcript-run-line')).toHaveAttribute('aria-expanded', 'true');
        await expect(slotted.locator('.transcript-cell-line')).toBeVisible();
        // the call's row in MAWS's words: UX wave U2 (M3) reads a shell call with no description by its short command,
        // and `printf` is no command that rule knows, so `Ran a command` where the tool's name stood
        await expect(slotted.locator('.transcript-cell-line')).toHaveText('Ran a command');
      } else if (component === 'ToolResult') {
        // X3 renders a completed one-tool run as a standalone cell, drawn as a run of one (board ticket 852): its line
        // (`printf` has no description, so the run's words) opens straight onto the call's detail, which mounts ToolResult.
        const run = pane.locator('[data-kind="cell"] [data-run-of-one] > .transcript-cell-line');
        await expect(run).toHaveText('Ran a command');
        await run.click();
        const cell = pane.locator('[data-kind="cell"] .transcript-cell[data-run-of-one]');
        await expect(cell.locator('[data-surface-row="ToolResult"]')).toHaveCount(1);
        await expect(cell.locator('[data-engine-native="ToolResult"]')).toContainText('R3 rewritten output');
      } else {
        const receipt = pane.locator('[data-kind="question"] .transcript-question');
        await expect(receipt).toBeVisible();
        await expect.poll(() => answerLines(receipt.locator('[data-question]'))).toEqual(['Path→One']);
        await expect(receipt.locator('[data-question-label]')).toHaveAccessibleDescription('Which path?'); // board ticket 815: the header's tip
        await expect(receipt.getByRole('button')).toHaveCount(0);
      }
    }, seed);
  });
}

test('R3 recorded unhooked UserMessage leaves the original prompt visible', async () => {
  test.setTimeout(120_000);
  await surfaceReplay((root) => recordedSurfaceJournal(root, 'mods-surface-transcript-unhooked', { component: 'UserMessage', outcome: 'unhooked', instanceId: 'unhooked:UserMessage' }), async ({ pane }) => {
    await expect(pane.locator('[data-kind="user"]').getByText('R3 user', { exact: true })).toBeVisible();
    await expect(pane.locator('[data-plugin-drawn="UserMessage"]')).toHaveCount(0);
  }, (base) => { const t = transcriptSeed(base); t.user('unhooked:UserMessage', 'R3 user'); return t.finish(); });
});

// Opt-in replay evidence, like the earlier per-wave shot switches. The app and all session state remain scratch.
async function captureR3bEvidence(page: Page, name: string) {
  if (process.env.MAWS_R3B_SHOTS !== '1') return;
  const dir = '/tmp/maws-r3b-evidence';
  mkdirSync(dir, { recursive: true });
  try {
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(dir, `${name}-${theme}.png`), animations: 'disabled' });
    }
  } finally {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  }
}

test('R3 owner to-human draws every span as Markdown, folds the working record, fills the composer and preserves the question receipt', async () => {
  test.setTimeout(120_000);
  await surfaceReplay((root) => recordedSurfaceJournal(root, 'mods-surface-transcript-to-human'), async ({ pane, id, page }) => {
    await unfoldSeedWork(pane);
    const report = pane.locator('[data-plugin-drawn="AssistantMessage"]').filter({ has: page.getByRole('button', { name: 'working record', exact: true }) });
    await expect(report.getByText('to human', { exact: false })).toBeVisible();
    const label = report.locator('[data-surface="text"]').filter({ hasText: 'to human' }).first();
    await expect(label).toHaveCSS('font-weight', '600');
    await expect(label).toHaveCSS('color', MOD_CYAN);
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
    await captureR3bEvidence(page, 'to-human-folded');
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
    await captureR3bEvidence(page, 'to-human-unfolded');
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


test('detached owner recording keeps one authored Markdown flow without cards or injected choices', async () => {
  await surfaceReplay((root) => recordedSurfaceJournal(root, 'mods-surface-transcript-to-human'), async ({ page, pane, id }) => {
    const report = pane.locator('[data-kind="assistant_text"]').filter({ hasText: 'First span.' });
    await expect(report).toBeVisible();
    await expect(report.locator('.transcript-prose')).toHaveCount(1);
    await expect(report).toContainText('Private working notes.');
    await expect(report).toContainText('First span.');
    await expect(report).toContainText('Second span.');
    await expect(report).toContainText('Which path?');
    await expect(report).toContainText('One');
    await expect(report).toContainText('Two');
    await expect(report).toContainText('More working notes.');
    await expect(report.locator('[data-streamdown="strong"]')).toHaveText('span');
    await expect(report.locator('[data-owner-card], [data-owner-report], button')).toHaveCount(0);
    await expect(report).not.toContainText('<to-human>');
    await expect(report).not.toContainText('<choice');
    await expect(report).not.toContainText('Resume this session to answer.');
    await expect(pane.getByText('Private follow-up record.', { exact: true })).not.toBeVisible();
    // This indexed session was never started: there is no engine host session, not a detached ready process.
    expect(await invoke(page, 'session.status', { appSessionId: id as never })).toEqual({
      ok: false, error: { code: 'internal', message: `unknown session ${id}` },
    });
    const dir = '/tmp/maws-r4-evidence'; mkdirSync(dir, { recursive: true });
    try {
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(dir, `to-human-detached-${theme}.png`), animations: 'disabled' });
      }
    } finally { await page.evaluate(() => (document.documentElement.dataset.theme = 'light')); }
    const divider = pane.locator('.transcript-divider button[aria-expanded]').first();
    await expect(divider).toHaveAttribute('aria-expanded', 'false');
    await divider.click();
    await expect(report).toContainText('Private working notes.');
    await expect(report).toContainText('More working notes.');
    await expect(pane.getByText('Private follow-up record.', { exact: true })).toBeVisible();
    await divider.click();
    await expect(report.getByText('First span.', { exact: false })).toBeVisible();
    await expect(report).toContainText('Private working notes.');
  }, (base) => {
    const t = transcriptSeed(base); t.user('owner-user', 'Show the report');
    t.text('owner-multi', ownerMarkedText); t.text('owner-record', 'Private follow-up record.');
    t.tool('owner-tool', 'Bash', { command: 'printf R3' }, r3Output);
    t.tool('owner-question', 'AskUserQuestion', { questions: [r3Question] }, { questions: [r3Question], answers: { 'Which path?': 'One' } });
    return t.finish();
  }, undefined, false);
});

test('M1 marked commentary is visible at full contrast before and after folding work', async () => {
  await surfaceReplay((root) => recordedSurfaceJournal(root, 'mods-surface-transcript-to-human'), async ({ pane }) => {
    const body = pane.locator('[data-plugin-drawn="AssistantMessage"] [data-surface="markdown"]').filter({ hasText: 'First span.' });
    await expect(body).toBeVisible();
    const foreground = await body.evaluate((el) => { const probe = document.createElement('span'); probe.style.color = 'var(--fg)'; el.appendChild(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    await expect(body).toHaveCSS('color', foreground);
    await expect(body.locator('.transcript-commentary')).toHaveCount(0);
    const divider = pane.locator('.transcript-divider button[aria-expanded]').first();
    await expect(divider).toHaveAttribute('aria-expanded', 'false');
    await divider.click();
    await expect(divider).toHaveAttribute('aria-expanded', 'true');
    await divider.click();
    await expect(divider).toHaveAttribute('aria-expanded', 'false');
    await expect(body).toBeVisible();
  }, (base) => {
    const t = transcriptSeed(base); t.user('owner-user', 'Show the report');
    t.text('owner-multi', ownerMarkedText);
    t.tool('owner-tool', 'Bash', { command: 'printf R3' }, r3Output);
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
// words a stretch of their own, after its messages), a message is the mod's drawing (`● message` bold in the accent over
// the body), the switch is one line above the composer, and no bar stands above the transcript. A record opens onto the
// plain transcript's rows, its turn's line with no chevron and `‹ fold to report` under them, and folds again; the full
// transcript folds nothing. Text inside a message is never cardified or moved to a margin, and keeps its authored flow.
test('the to-human view folds work by stretch, draws each message as the mod does, and switches above the composer, while marked text retains its authored flow and geometry', async () => {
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
    const closedLines = pane.getByRole('button', { name: '› working record', exact: true });
    await expect(closedLines).toHaveCount(3);
    await expect(pane.getByText('Nothing else for now.', { exact: true })).toHaveCount(0);

    // No bar above the transcript; the switch is one line above the composer, in the band's frame.
    await expect(pane.getByRole('group', { name: 'Session view' })).toHaveCount(0);
    await expect(pane.locator('[data-owner-bar]')).toHaveCount(0);
    const viewSwitch = pane.locator('[data-view-switch]');
    await expect(viewSwitch).toHaveText('to-human view · full transcript ›');
    const frame = pane.locator('[data-composer-frame]');
    expect(await viewSwitch.evaluate((el, f) => !!f && (el.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, await frame.elementHandle())).toBe(true); // above the frame
    const switchBox = (await viewSwitch.boundingBox())!;
    const frameBox = (await frame.boundingBox())!;
    expect(switchBox.y + switchBox.height, 'the switch’s bottom at or above the frame’s top (a pixel for rounding)').toBeLessThanOrEqual(frameBox.y + 1);
    // UX wave U2b (M7, the rulings on the drawing): the button's hit area is at least 24 px tall, by padding with an equal
    // negative margin, so the line keeps its height and the caption and the button's words stand where they stood: on
    // one line, at the caption's height, inside the line's box
    const button = viewSwitch.getByRole('button', { name: 'full transcript ›', exact: true });
    expect((await button.boundingBox())!.height, 'the switch’s button is at least 24 px tall').toBeGreaterThanOrEqual(24);
    const placed = await viewSwitch.evaluate((el) => {
      const boxOf = (node: Element) => { const range = document.createRange(); range.selectNodeContents(node); const r = range.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      const caption = el.querySelector('.owner-view-switch > span')!;
      const line = el.querySelector('.owner-view-switch')!.getBoundingClientRect();
      const item = caption.getBoundingClientRect();
      return { line: line.height, item: item.height, caption: boxOf(caption), words: boxOf(el.querySelector('.owner-view-switch > button')!) };
    });
    expect(Math.abs(placed.words.top - placed.caption.top), 'the button’s words on the caption’s line').toBeLessThanOrEqual(1);
    expect(Math.abs(placed.words.bottom - placed.caption.bottom), 'the button’s words the caption’s height').toBeLessThanOrEqual(1);
    expect(placed.line - placed.item, 'the line no taller than its caption (the padding is taken back)').toBeLessThanOrEqual(1);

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
    const label = report.locator('.owner-message-label').first();
    await expect(label).toHaveCSS('font-weight', '600');
    const accent = await label.evaluate((el) => { const probe = document.createElement('span'); probe.style.color = 'var(--accent)'; el.appendChild(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    await expect(label).toHaveCSS('color', accent);
    const body = report.locator('.owner-message-ink p').first();
    const foreground = await body.evaluate((el) => { const probe = document.createElement('span'); probe.style.color = 'var(--fg)'; el.appendChild(probe); const color = getComputedStyle(probe).color; probe.remove(); return color; });
    await expect(body).toHaveCSS('color', foreground);
    await expect(pane.locator('[data-kind="divider"]')).toHaveCount(0); // no turn's line while its records are closed
    const tool = pane.locator('[data-cell-id="cell:toolu_01P2cM5Bash01"]');
    await expect(tool).toHaveCount(0);
    await captureReportShot(page, 'report-level0');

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
    await captureReportShot(page, 'report-level2');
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

    // A long insight remains in the same document flow, including when the column narrows.
    await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1600, 1000));
    const notes = pane.locator('[data-kind="assistant_text"]').filter({ hasText: 'Keep the README short.' });
    await notes.scrollIntoViewIfNeeded();
    await notes.evaluate((el) => {
      const scroller = el.closest('[data-transcript-scroller]') as HTMLElement;
      document.documentElement.style.setProperty('--measure', `${Math.max(240, scroller.clientWidth - 2 * 272)}px`);
    });
    await expect(notes.locator('.transcript-prose')).toHaveCount(1);
    await expect(notes.locator('.transcript-prose p')).toHaveCount(8);
    await expect(notes.locator('.owner-insights, aside')).toHaveCount(0);
    await expect.poll(() => notes.evaluate((el) => {
      const paragraphs = Array.from(el.querySelectorAll('.transcript-prose p')).map((node) => node.getBoundingClientRect());
      const own = el.closest('[data-index]')!.getBoundingClientRect();
      return paragraphs.every((box, index) => box.bottom <= own.bottom + 0.5 && (index === 0 || box.top >= paragraphs[index - 1].bottom - 0.5));
    })).toBe(true);
    await captureReportShot(page, 'report-authored-flow');
    await page.evaluate(() => document.documentElement.style.removeProperty('--measure'));
    expect(maws.consoleErrors()).toEqual([]);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// Light and dark shots of the report for M5's review, outside the repository, only under MAWS_P2C_M5_SHOTS=1 (as the
// other `MAWS_*_SHOTS` evidence is), so an ordinary run neither overwrites a review's shots nor shares a fixed path
// with another worktree's run.
async function captureReportShot(page: Page, name: string) {
  if (process.env.MAWS_P2C_M5_SHOTS !== '1') return;
  const dir = '/tmp/maws-p2c-m5-evidence';
  mkdirSync(dir, { recursive: true });
  try {
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(dir, `${name}-${theme}.png`), animations: 'disabled' });
    }
  } finally {
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  }
}

const sittingReplays = [
  { fixture: 'mods-surface-sitting', headers: false },
  { fixture: 'mods-surface-sitting-2-1-287', headers: false },
  { fixture: 'mods-surface-sitting-headers', headers: true },
] as const;
for (const { fixture, headers } of sittingReplays) test(`M3 owner sitting preserves ${headers ? 'display headers' : 'tags'} on disk and over replay (${fixture})`, async () => {
  test.setTimeout(120_000);
  await surfaceReplay((root) => recordedSurfaceJournal(root, fixture), async ({ page, pane, id, userData }) => {
    // Scroll the actual session through the virtual range, so both turns mount and ask.
    const scroller = pane.locator('[data-transcript-scroller]');
    if (await scroller.count()) await scroller.evaluate((el) => { el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); el.scrollTop = 0; });
    const drawings = pane.locator('[data-plugin-drawn="AssistantMessage"]');
    const commentary = drawings.filter({ hasText: "I'm going through both spec branches" });
    await expect(commentary.locator('[data-surface="markdown"]')).toHaveText("I'm going through both spec branches to see where each one stands.");
    const greeting = drawings.filter({ hasText: "Hi. I'm in" });
    await expect(greeting.locator('[data-surface="markdown"]')).toHaveCount(1);
    await expect(greeting.locator('[data-surface="markdown"]')).toContainText('Executing that spec is one option.');
    const report = drawings.filter({ hasText: 'This repo has two infrastructure initiatives' });
    await expect(report.locator('[data-surface="markdown"]')).toHaveCount(2);
    await expect(report.locator('[data-surface="markdown"]').first()).toContainText("I haven't checked what it's working on.");
    await expect(report.locator('[data-surface="markdown"]').last()).toHaveText('What next?');
    await expect(report.locator('[data-surface="text"]')).toHaveText(['● to human', 'need input']);
    await expect(report.getByRole('button', { name: /^1: Resume E2/ })).toBeVisible();
    await expect(report.getByRole('button', { name: /^2: Pick up #163/ })).toBeVisible();
    await expect(report.getByRole('button', { name: /^3: Housekeeping/ })).toBeVisible();
    await expect(drawings.locator('[data-engine-slot]')).toHaveCount(0);
    const concealed = pane.locator('[data-engine-native="AssistantMessage"]');
    await expect(concealed).toHaveCount(3);
    for (const native of await concealed.all()) {
      await expect(native).toHaveAttribute('aria-hidden', 'true');
      await expect(native).toHaveAttribute('inert', '');
      await expect(native).not.toBeVisible();
    }
    const labels = pane.locator('[data-surface="text"]').filter({ hasText: 'to human' });
    await expect(labels.first()).toHaveCSS('font-weight', '600');
    await expect(labels.first()).toContainText('●');
    await expect(labels.first()).toHaveCSS('color', MOD_CYAN);
    const dir = join(userData, 'engine-host/journal', id);
    const asks = () => readdirSync(dir).filter((name) => name.endsWith('.jsonl')).flatMap((name) => readFileSync(join(dir, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { direction: string; frame: { request?: { subtype: string; component: string; instance_id: string; props: { text: string; isFirstOfReply: boolean } } } })).filter((r) => r.direction === 'out' && r.frame.request?.subtype === 'ui_render' && r.frame.request.component === 'AssistantMessage').map((r) => r.frame.request!);
    await expect.poll(() => new Set(asks().map((a) => a.instance_id)).size).toBe(3);
    const texts = asks();
    expect(new Set(texts.map((a) => a.props.text.length))).toEqual(new Set(headers ? [258, 89, 2864] : [256, 87, 2920]));
    const expectedTexts = new Map(sittingSeed({ repo: '/scratch', engineId: id }, false, headers).filter((r) => r.type === 'assistant').flatMap((r) => (r.message as { content: { type: string; text?: string }[] }).content.filter((b) => b.type === 'text').map((b) => [r.uuid, b.text] as const)));
    for (const ask of texts) expect(ask.props.text).toBe(expectedTexts.get(ask.instance_id));
    expect(texts.every((a) => a.props.isFirstOfReply)).toBe(true);
    expect(texts.map((a) => a.instance_id).filter((uuid) => uuid.startsWith('244de4a2') || uuid.startsWith('cd3271fb')).every((uuid) => !uuid.includes(':text:'))).toBe(true);
    await expect(pane.getByRole('button', { name: 'working record', exact: true })).toHaveCount(0);
    expect(value(await invoke(page, 'session.status', { appSessionId: id as never })).turn).toBeNull();
    await captureR3bEvidence(page, fixture);
  }, (base) => sittingSeed(base, true, headers), async (pane) => {
    await unfoldSeedWork(pane);
    // hi plus the two status messages, counted over the whole list: the rows are virtual, and the status turn's rows
    // (E7: its ListAgents call is a listing row of its own) can leave the first answer outside the mounted window
    await expect.poll(() => pane.locator('[data-transcript-scroller]').evaluate(async (scroller) => {
      const seen = new Set<string>();
      scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); // a reader walks the virtual range
      scroller.scrollTop = 0;
      for (let guard = 0; guard < 100; guard += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        for (const row of Array.from(scroller.querySelectorAll<HTMLElement>('[data-kind="assistant_text"]'))) seen.add(row.id);
        if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) break;
        scroller.scrollTop += Math.max(1, scroller.clientHeight / 2);
      }
      return seen.size;
    })).toBe(3);
  });
});

// The owner's Code-mode comparison: the existing real-world mixed-tool fixture at the review viewport.
test('Code-mode transcript rows keep labels, counts and inline diffs without a files-changed card', async ({ harness }, testInfo) => {
  const { page } = harness;
  await page.setViewportSize({ width: 1280, height: 820 });
  await harnessReady(page);
  const frame = async (target: Locator) => {
    await page.evaluate(() => document.fonts.ready);
    await target.scrollIntoViewIfNeeded();
    await target.evaluate((el) => {
      const scroller = el.closest<HTMLElement>('[data-transcript-scroller]')!;
      scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); // stop following the answer
      scroller.scrollBy({ top: el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16, behavior: 'instant' });
    });
    await settle(page, 200);
    await expect(target).toBeInViewport({ ratio: 1 });
  };
  await loadAll(page, 'transcript/edit-and-receipt');
  await page.locator('[data-kind="divider"] button[aria-expanded]').first().click();
  await openEveryRun(page); // UX wave U2 (O-29): each run opened onto its calls' rows
  await expect(page.locator('[data-kind="receipt"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Read app.ts', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Ran the unit tests\s*5 passed$/ })).toBeVisible(); // its test run's count, read from its output
  const edit = page.getByRole('button', { name: /^Edited.*app.ts.*\+1.*−1/ });
  await expect(edit.locator('.transcript-file-target')).toHaveText('app.ts');
  await expect(edit).toHaveAccessibleDescription('/tmp/maws-synth-edit-and-receipt/src/app.ts'); // board ticket 815: a cell line's path is its tip
  await expect(edit.locator('.transcript-counts')).toHaveText(/^[+]1\s*−1$/);
  const colours = await page.evaluate(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    try {
      probe.style.color = 'var(--fg)';
      const primary = getComputedStyle(probe).color;
      probe.style.color = 'var(--fg-muted)';
      return { primary, muted: getComputedStyle(probe).color };
    } finally {
      probe.remove();
    }
  });
  expect(colours.primary).not.toBe(colours.muted);
  await expect(edit.locator('.transcript-file-target')).toHaveCSS('color', colours.primary);
  await expect(edit.locator('.transcript-file-verb')).toHaveCSS('color', colours.muted);
  const group = page.locator('[data-kind="group"]').filter({ has: edit });
  await frame(group);
  await expect(group.locator('.transcript-run-line')).toBeInViewport({ ratio: 1 });
  await expect(group.locator('.transcript-tool-block .transcript-cell-line')).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath('transcript-rows-1280x820.png'), animations: 'disabled' });
  await testInfo.attach('Transcript tool rows', { path: testInfo.outputPath('transcript-rows-1280x820.png'), contentType: 'image/png' });
  await edit.click();
  await expect(group.getByRole('button', { name: '/tmp/maws-synth-edit-and-receipt/src/app.ts', exact: true })).toHaveAttribute('title', '/tmp/maws-synth-edit-and-receipt/src/app.ts');
  await expect(group.locator('.transcript-diff-line[data-diff="add"]').first()).toBeVisible();
  await frame(group);
  await expect(group.locator('.transcript-run-line')).toBeInViewport({ ratio: 1 });
  await expect(group.locator('.transcript-diff-line').first()).toBeInViewport({ ratio: 1 });
  await expect(group.locator('.transcript-diff-line').last()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('transcript-inline-diff-1280x820.png'), animations: 'disabled' });
  await testInfo.attach('Inline edit diff', { path: testInfo.outputPath('transcript-inline-diff-1280x820.png'), contentType: 'image/png' });
  await loadAll(page, 'p4/p4-tool-summaries-thinking-edits');
  const divider = page.locator('[data-kind="divider"] button[aria-expanded]').first();
  if (await divider.getAttribute('aria-expanded') === 'false') await divider.click();
  await openEveryRun(page);
  const create = page.getByRole('button', { name: /^Created.*notes\.txt.*\+1$/ });
  await expect(create.locator('.transcript-file-target')).toHaveText('notes.txt');
  await expect(create.locator('.transcript-counts')).toHaveText('+1');
  await expect(create.locator('.transcript-del')).toHaveCount(0);
  await create.click();
  await expect(page.locator('.transcript-diff-line[data-diff="add"]')).toContainText('Ready for review.');
  const createdGroup = page.locator('[data-kind="group"]').filter({ has: create });
  await frame(divider); // keep the read, commentary and grouped changes together in their authored order
  await expect(createdGroup.locator('.transcript-run-line')).toBeInViewport({ ratio: 1 });
  await expect(createdGroup.locator('.transcript-diff-line[data-diff="add"]')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('transcript-create-diff-1280x820.png'), animations: 'disabled' });
  await testInfo.attach('Recorded create diff', { path: testInfo.outputPath('transcript-create-diff-1280x820.png'), contentType: 'image/png' });
});

// The tool rows (docs/doperpowers/specs/2026-12-23-tool-rows-design.md) as mockups/tool-rows.html draws them, over an
// invented fixture that tells its story (test/fixtures/transcript/events/tool-rows; project "acme", its results in the
// formats the engine, gh, the task board and the sminos plugin print): the lines that matter, and the whole transcript in
// pictures, its runs closed and with every row opened, in both themes, at the usual width and a narrow one. The harness
// knows no session, so no name is drawn as a button and no standing beside one.
// Every row's text from the list's top to its end, brought in a viewport at a time; `each` is called at each stop.
async function walkRows(page: Page, each?: () => Promise<void>): Promise<string[]> {
  const scroller = page.locator('[data-transcript-scroller]').first();
  await scroller.evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -200 })); // a reader, so the list follows nothing
    el.scrollTop = 0;
  });
  const texts = new Map<string, string>();
  for (let guard = 0; guard < 100; guard += 1) {
    await settle(page, 200);
    await each?.();
    for (const [id, text] of await scroller.locator('[data-row-id]').evaluateAll((rows) => rows.map((row) => [row.getAttribute('data-row-id')!, (row as HTMLElement).innerText.replace(/\s+/g, ' ').trim()] as const))) texts.set(id, text);
    const more = await scroller.evaluate((el) => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) return false;
      el.scrollTop += el.clientHeight - 60;
      return true;
    });
    if (!more) return [...texts.values()];
  }
  throw new Error('the list did not end within 100 viewports');
}

test('the tool rows, as the picture has them', async ({ harness }, testInfo) => {
  test.setTimeout(300_000);
  const { app, page } = harness;
  await harnessReady(page);
  await blockHumanInput(page);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((win) => !win.isDestroyed())!.setContentSize(1280, 1000));
  await page.waitForFunction(() => window.innerWidth === 1280);
  const pane = page.locator('.transcript').first();
  const pictures = async (state: 'closed' | 'open') => {
    for (const [name, width] of [['usual', 860], ['narrow', 420]] as const) {
      await paneWidth(page, width);
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((to) => (document.documentElement.dataset.theme = to), theme);
        let part = 0;
        await walkRows(page, async () => {
          part += 1;
          await testInfo.attach(`tool-rows-${state}-${name}-${theme}-${part}`, { body: await pane.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
        });
      }
    }
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
    await paneWidth(page, 860);
  };

  // Both turns opened, every run, call, list and message in them closed.
  await loadAll(page, 'events/tool-rows');
  await paneWidth(page, 860);
  for (const n of [1, 2]) await page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.expandTurn(turn), n);
  const closed = await walkRows(page);
  const line = (words: RegExp) => expect(closed.filter((text) => words.test(text)), `one line reads ${words}`).toHaveLength(1);
  line(/^Edited 3 files, checked the types ?\+33 ?−7 ?412 passed ?8 steps$/); // the check that failed was repaired: the run says nothing of it
  line(/^Looked up 5 sessions in acme ?2 working · 1 needs you$/);
  line(/^Sent to planner and builder ?The import dropped rows whose date is empty/); // its words, without the names it opens with
  line(/^Started 3 agents ?1 still working ?.*Research date handling/); // open while one works, each agent with what it said
  line(/^Message from planner ?4 min later ?(?:Reply ?)?Yes, same helper, same bug\./);
  line(/^Opened pull request #214 Keep rows with an empty date/);
  line(/^Sign the release build The signing certificate “Acme Inc\.” expired on 2026-12-20 ?1m 04s$/);
  line(/^Put a task on your board: Renew the signing certificate/);
  line(/^14m 20s · 3 files \+33 ?−7 · 412 tests passed ?·? ?#214 ?·? ?signing the release build failed/);
  line(/^Started suite-runner on studio ?Run the whole test suite/);
  line(/^Sent to planner and nightly-build ?1 not delivered/);
  for (const text of closed) {
    expect(text, 'a message is its words, never its tool').not.toMatch(/Used (?:MessageAgent|AgentRegistry|SpawnThread|ListEnv)/);
    expect(text, 'no closed line shows data').not.toContain('{"');
  }
  await pictures('closed');

  // The turn's last line says in red what still fails, with why as its description, and leads to the call, its reason red.
  const danger = await tokenValue(page, 'color', 'var(--danger)');
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(2));
  const failure = page.locator('.transcript-divider-failure').filter({ hasText: 'signing the release build failed' });
  await mounted(page, failure);
  await expect(failure).toHaveCSS('color', danger);
  await expect(failure).toHaveAccessibleDescription('The signing certificate “Acme Inc.” expired on 2026-12-20');
  await failure.click();
  const signed = page.locator('[data-cell-id="cell:toolu_tr_sign"]');
  await expect(signed).toBeInViewport();
  await expect(signed.locator('.transcript-reason')).toHaveText('The signing certificate “Acme Inc.” expired on 2026-12-20');
  await expect(signed.locator('.transcript-reason')).toHaveCSS('color', danger);

  // Every row opened: the runs, their calls and the lists by the harness, a long message and the agents by their own press.
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll({ cells: true }));
  const shut = page.locator('.transcript-peer-more[aria-expanded="false"], .transcript-subagent > .transcript-run-line[aria-expanded="false"]');
  const opened = await walkRows(page, async () => {
    for (let guard = 0; guard < 20 && (await shut.count()) > 0; guard += 1) await shut.first().click();
    await settle(page, 200);
  });
  expect(opened.filter((text) => /a file survives an export and an import unchanged/.test(text)), 'the message whole').toHaveLength(1);
  expect(opened.filter((text) => /Expected 2 arguments, but got 1/.test(text)), 'the repaired check, in its run').toHaveLength(1);
  await pictures('open');
  expect(harness.consoleErrors()).toEqual([]);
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

// ---- UX wave U3b, landing 2 (M11): the find bar's own look, and find's measured cost ----------------------------------
// docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 29, 31 and 32, acceptance 26, Proof 10,
// 11 and 14. Each scene here opts the harness's transcript into the transcript keys, as a session pane's is, and `key` runs a
// key's row on it as the app's handler would (a scene's keys never reach the menu). The bar's box, its field's one width,
// its place under the pager's line, the room it keeps over the list's first row and the two highlights' paint are read
// once here on a Mac. The five measured scenes (`-g "find, measured"`) read the page's longest task over a window from
// before its trigger to a completion the page acknowledges (the count drawn as ready, a row drawn whole, a batch applied),
// against the budgets of decision 29, asserted only under MAWS_TRANSCRIPT_PERF=1; without it they assert the counts.
// Each reports its reads, and each reports its whole first pass, from before the key to the count, as telemetry.

const deriveTurn = (page: Page, n: number) => page.evaluate((turn) => (window as unknown as HarnessWindow).__maws_harness.deriveTurn(turn), n);
const findBarIn = (page: Page) => page.locator('[data-transcript-find]');
const findFieldIn = (page: Page) => findBarIn(page).getByRole('textbox', { name: 'Find in session…' });
// The count as drawn: its numbers, or "Searching…" and '' where the drawn and the spoken text are one
const drawnCount = (page: Page) => page.evaluate(() => {
  const status = document.querySelector('[data-transcript-find] [role="status"]');
  return (status?.querySelector('[aria-hidden="true"]') ?? status)?.textContent ?? null;
});

// Occurrences of `phrase` (case folded) in the session's top-level text blocks as the harness releases them at load: the
// synthetic session's last answer streams after the load, and a block still streaming is not counted.
function releasedTextCount(options: Parameters<typeof synthesise>[0], phrase: string): number {
  const texts = synthesise(options).flatMap((event) => (event.kind === 'assistant.block.complete' && event.agentId === null && event.block.type === 'text' ? [String((event.block as { text?: unknown }).text).toLowerCase()] : []));
  return texts.slice(0, -1).reduce((sum, text) => sum + text.split(phrase.toLowerCase()).length - 1, 0);
}

// The page's tasks over a window that starts before its trigger and ends at an acknowledged completion: a message channel
// pings itself, and each gap between two pings bounds the task (and rendering step) that ran between them. The window
// starts at the watch's start, which a scene calls before it acts, and ends at an edge the page itself marks:
// - `ready`: the bar's phase reads `ready` with a number drawn in its count, after it read anything else since the start;
// - `count`: the count drawn with the given total;
// - `drawn`: the given row has drawn the given number of tables, its markdown whole;
// - `landed`: after `ready`, the page says find's jump is done: its reveal raised `transcript-find-landed` on the list's
//   scroller (`FIND_LANDED` in `view/find/reveal.ts`). That comes once the match is placed, placed again after any fold
//   the reveal opened has finished opening, and has held still for three frames in a row (or was still moving after twelve frames:
//   `steady` false). Its detail says how many times the reveal placed the match (`placements`), which the read reports.
//   The jump runs in a task of its own after the count (2a4209168), so a window that ends at the count would leave it
//   out: a window whose query finds a match, and so jumps, ends here;
// - `jump`: the first list command after `ready` (`transcript-list-commanded`, heard in its capture phase): the jump's
//   task, in which find's store update draws the list and the list scrolls to the match. The read then says what the
//   jump went to (`jumpTarget`): the current match's row, what find's jump is given for it (the cell whose line holds
//   the match, else the row), its turn, and whether the row was mounted when the jump began;
// - `mounted`: set by the scene itself, in the same renderer call as what it times, right after that resolves;
// - `now`: the read's own call.
// A gap is read when it overlaps the window, and the gap the end falls in is read whole, closed by the ping after it. An
// unrelated task inside the window only makes a reading higher (conservative for a budget); an end the watch never saw
// fails the read. Every gap of a frame or more is reported in `over` with its start, in ms from the window's start, so a
// report shows which phase a long task sat in. Given `split`, the read also splits the window at find's jump (`phases`,
// by `splitAtJump` in test/support/task-split.ts, where the rule is stated and tested): a gap that holds the `jump` edge,
// or starts after it, is the jump's; a gap that ends before it is find's; the window is `mixed` when one gap holds both
// the count (`ready`) and the jump. `phases.gaps` lists each gap of a frame or more with its side.
type WatchEdge = 'ready' | 'count' | 'drawn' | 'landed' | 'jump' | 'mounted' | 'now';
interface TaskRead {
  longestMs: number;
  samples: number;
  over: { at: number; ms: number }[];
  windowMs: number;
  edges: Partial<Record<WatchEdge | 'start', number>>;
  landed?: { placements: number; steady: boolean };
  phases?: JumpSplit;
  jumpTarget?: JumpTarget;
}
interface JumpTarget { row: string; target: string; turn: string | null; scope: string; nth: number; mounted: boolean; inset: number }
interface WatchFor { total?: number; row?: { selector: string; tables: number }; command?: true }

async function startTaskWatch(page: Page, watchFor: WatchFor = {}): Promise<void> {
  await page.evaluate(({ total, row, command }) => {
    type Watch = { gaps: number[]; last: number; edges: Record<string, number>; closing: Record<string, [number, number]>; pending: string[]; left: boolean; landed?: { placements: number; steady: boolean }; mountedAtJump?: string[]; insetAtJump?: number; stop(): void };
    const w = window as unknown as { __findWatch?: Watch };
    w.__findWatch?.stop();
    const channel = new MessageChannel();
    let running = true;
    const phaseNow = () => document.querySelector('[data-transcript-find]')?.getAttribute('data-phase') ?? 'closed';
    const drawnCount = () => {
      const status = document.querySelector('[data-transcript-find] [role="status"]');
      return (status?.querySelector('[aria-hidden="true"]') ?? status)?.textContent ?? '';
    };
    const started = performance.now();
    const watch: Watch = {
      gaps: [], last: started, edges: { start: started }, closing: {}, pending: [], left: phaseNow() !== 'ready',
      stop: () => {
        running = false;
        observer.disconnect();
        document.removeEventListener('transcript-find-landed', landed, true);
        document.removeEventListener('transcript-list-commanded', commanded, true);
      },
    };
    const mark = (edge: string, at: number) => {
      if (watch.edges[edge] !== undefined) return;
      watch.edges[edge] = at;
      watch.pending.push(edge);
    };
    channel.port1.onmessage = () => {
      const now = performance.now();
      const gap = now - watch.last;
      if (gap >= 1) watch.gaps.push(watch.last, gap);
      if (watch.pending.length > 0) {
        for (const edge of watch.pending) watch.closing[edge] = [watch.last, gap];
        watch.pending = [];
      }
      watch.last = now;
      if (running) channel.port2.postMessage(0);
    };
    const observer = new MutationObserver(() => {
      const now = performance.now();
      const phase = phaseNow();
      if (phase !== 'ready') watch.left = true;
      else if (watch.left && /^(\d+ \/ \d+|0)$/.test(drawnCount())) mark('ready', now);
      if (total !== null && new RegExp(`^\\d+ / ${total}$`).test(drawnCount())) mark('count', now);
      if (row !== null) {
        const element = document.querySelector(row.selector);
        if (element !== null && element.getElementsByTagName('table').length >= row.tables) mark('drawn', now);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-phase'] });
    // `landed`: the reveal's own word that the jump is done; the event does not bubble, so it is heard in its capture phase
    function landed(event: Event) {
      if (watch.edges.ready === undefined || watch.edges.landed !== undefined) return;
      watch.landed = (event as CustomEvent<{ placements: number; steady: boolean }>).detail;
      mark('landed', performance.now());
    }
    document.addEventListener('transcript-find-landed', landed, true);
    // `jump`: the first list command after the count, in the jump's own task
    function commanded() {
      if ((watch.edges.ready === undefined && !command) || watch.edges.jump !== undefined) return;
      mark('jump', performance.now());
      watch.mountedAtJump = Array.from(document.querySelectorAll('[data-transcript-scroller] [data-row-id]'), (element) => element.getAttribute('data-row-id')!);
      // the list's top inset the open bar sets (FindBar: from the list's top to the bar's bottom), 0 with no bar
      const bar = document.querySelector('[data-transcript-find]');
      const scroller = document.querySelector('[data-transcript-scroller]');
      watch.insetAtJump = bar === null || scroller === null ? 0 : Math.max(0, bar.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top);
    }
    document.addEventListener('transcript-list-commanded', commanded, true);
    channel.port2.postMessage(0);
    w.__findWatch = watch;
  }, { total: watchFor.total ?? null, row: watchFor.row ?? null, command: watchFor.command ?? false });
}

// The watch has heard find's jump finish (`landed`), polled since the jump runs after the count; then, read once, the
// current match is the query's words, in view: inside every clip above it and the list's band. Asserted with the
// measurement switch off too: a jump that never finishes, or that finishes with the match out of view, fails the scene.
async function expectFindLanded(page: Page, query: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __findWatch?: { edges: Record<string, number> } }).__findWatch?.edges.landed !== undefined), { message: 'find’s reveal says the jump is done', timeout: 10_000 }).toBe(true);
  const match = await currentMatch(page);
  expect(match?.text.toLowerCase(), 'the current match is the query’s words').toBe(query.toLowerCase());
  expect(match?.outside, 'the current match is in view once the jump is done').toEqual([]);
}

async function stopTaskWatch(page: Page, until: WatchEdge, split?: 'count' | 'command'): Promise<TaskRead> {
  const { read, gaps, closing } = await page.evaluate(async ([untilEdge, splitAt]) => {
    type Watch = { gaps: number[]; last: number; edges: Record<string, number>; closing: Record<string, [number, number]>; pending: string[]; landed?: { placements: number; steady: boolean }; mountedAtJump?: string[]; insetAtJump?: number; stop(): void };
    const w = window as unknown as { __findWatch?: Watch };
    const watch = w.__findWatch;
    if (!watch) throw new Error('no task watch runs');
    if (untilEdge === 'now') {
      watch.edges.now = performance.now();
      watch.pending.push('now');
    }
    const fromAt = watch.edges.start;
    const untilAt = watch.edges[untilEdge];
    const needed = splitAt === 'count' ? ['ready', 'jump'] : splitAt === 'command' ? ['jump'] : [];
    const missing = [untilEdge, ...needed].filter((edge) => watch.edges[edge] === undefined);
    if (missing.length > 0) {
      watch.stop();
      delete w.__findWatch;
      throw new Error(`the watch saw no ${missing.join(' or ')}: ${JSON.stringify(watch.edges)}`);
    }
    // the ping that closes the gap the window's end falls in (and, for a split, the gaps of the count and the jump,
    // which come before it)
    const deadline = performance.now() + 2_000;
    while (watch.closing[untilEdge] === undefined || needed.some((edge) => watch.closing[edge] === undefined)) {
      if (performance.now() > deadline) throw new Error(`no ping closed the window's end in 2 s: ${JSON.stringify(watch.edges)}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    watch.stop();
    delete w.__findWatch;
    const rounded = (value: number) => Math.round(value * 10) / 10;
    // the window's gaps: each that overlaps it, and the gap its end falls in, whole
    const read: [number, number][] = [watch.closing[untilEdge]];
    for (let i = 0; i < watch.gaps.length; i += 2) if (watch.gaps[i] < untilAt && watch.gaps[i] + watch.gaps[i + 1] > fromAt) read.push([watch.gaps[i], watch.gaps[i + 1]]);
    const unique = [...new Map(read).entries()].sort(([a], [b]) => a - b);
    const gap = ([start, length]: [number, number]) => ({ at: start - fromAt, ms: length });
    // what the jump went to: the current match's row, the cell whose line holds it (else the row), and its turn
    // its searched part (`scope`) and its place among that part's matches (`nth`), as find counts them
    let jumpTarget: { row: string; target: string; turn: string | null; scope: string; nth: number; mounted: boolean; inset: number } | null = null;
    const highlights = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
    const current = [...(highlights?.get('transcript-find-current') ?? [])][0];
    const start = current === undefined ? null : current.startContainer instanceof Element ? current.startContainer : current.startContainer.parentElement;
    const row = start?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null;
    const part = start?.closest('[data-find-part]') ?? null;
    if (watch.mountedAtJump !== undefined && start && row !== null && part !== null) {
      const own = ['transcript-find', 'transcript-find-current'].flatMap((name) => [...(highlights?.get(name) ?? [])]).filter((range) => part.contains(range.startContainer));
      own.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
      jumpTarget = { row, target: start.closest('[data-cell-id]')?.getAttribute('data-cell-id') ?? row, turn: start.closest('[data-turn-id]')?.getAttribute('data-turn-id') ?? null, scope: part.getAttribute('data-find-part')!, nth: own.indexOf(current!), mounted: watch.mountedAtJump.includes(row), inset: watch.insetAtJump ?? 0 };
    }
    return {
      read: {
        longestMs: rounded(Math.max(0, ...unique.map(([, length]) => length))),
        samples: unique.length,
        over: unique.filter(([, length]) => length >= 16).map(([start, length]) => ({ at: rounded(start - fromAt), ms: rounded(length) })),
        windowMs: rounded(untilAt - fromAt),
        edges: Object.fromEntries(Object.entries(watch.edges).map(([edge, at]) => [edge, rounded(at - fromAt)])),
        ...(watch.landed !== undefined && { landed: watch.landed }),
        ...(jumpTarget !== null && { jumpTarget }),
      },
      gaps: unique.map(gap),
      closing: splitAt === null ? null : { ...(splitAt === 'count' && { ready: gap(watch.closing.ready) }), jump: gap(watch.closing.jump) },
    };
  }, [until, split ?? null] as const);
  return closing === null ? read : { ...read, phases: splitAtJump(gaps, closing) };
}

// The bar's first open with its query, the whole first pass, from before the key to the jump: the key opens the bar and
// its pass starts, the query is typed and Enter searches it at once (no 250 ms of quiet), and the window ends once the
// phase reads ready with the count drawn and the jump to its first match has landed (with no match, at the count). A
// window with a jump is split at it (`phases`): find's own budget runs to the jump's first list command.
async function firstPass(page: Page, query: string, total: number): Promise<TaskRead> {
  await startTaskWatch(page);
  await harnessKey(page, 'transcript.find');
  await expect(findFieldIn(page)).toBeFocused();
  await findFieldIn(page).fill(query);
  await findFieldIn(page).press('Enter');
  await expect.poll(() => drawnCount(page), { message: `the count reaches ${total} for “${query}”`, timeout: 60_000 }).toMatch(total === 0 ? /^0$/ : new RegExp(`^\\d+ / ${total}$`));
  if (total === 0) return stopTaskWatch(page, 'ready');
  await expectFindLanded(page, query);
  return stopTaskWatch(page, 'landed', 'count');
}

function reportMeasured(name: string, report: Record<string, unknown>): void {
  console.log(`${name}: ${JSON.stringify(report)}`);
  test.info().annotations.push({ type: name, description: JSON.stringify(report) });
}

const FRAME_BUDGET_MS = 16; // decision 29: one frame
const LONG_TASK_BUDGET_MS = 50; // decision 29: the line a browser calls a long task
const FRAME_PHRASE = 'The frame budget, per interval'; // synthesise's every fifteenth answer, in no other text (no sentence holds a comma)
const BATCH_PHRASE = 'How a batch reaches the list'; // its every twenty-fifth, the streamed 500th's included
const SYNTH_500 = { turns: 500, seed: 1, streamLast: true } as const;
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// A page as a measured try starts on: the harness page loaded again (no module state kept from a try before it: no
// highlighter built, no find chunk loaded), the fixture loaded, the transcript keys on, the list settled at its end
async function freshPage(page: Page, fixture: string): Promise<void> {
  await page.reload();
  await harnessReady(page);
  await load(page, fixture);
  await harnessKeys(page);
  await settle(page);
  await highlightWarm(page);
}

// The code highlighter's idle warm-up after launch (the ruling of 2026-12-04), awaited before a scene measures, so find's
// jump and its reference both run on a warm highlighter, as a reader past the app's first seconds does; its report
const highlightWarm = (page: Page) => page.evaluate(async () => {
  const report = await Promise.race([(window as unknown as HarnessWindow).__maws_harness.highlightWarm(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000))]);
  if (report === null) throw new Error(`the code highlighter's warm-up did not finish in 30 s (the page is ${document.visibilityState})`);
  return report;
});

// The jump of a scene's warm-up try, the first jump since the app launched, reported and not asserted: its longest task
// and the gaps on its side. Proof 14's runs 11 and 12 at 668b360c1 showed that jump alone paying a cost the jumps after it,
// and the reference's, never pay (acceptance 26)
const coldFirstJump = (read: TaskRead) => ({ longestMs: read.phases!.jump, gaps: read.phases!.gaps.filter(({ side }) => side === 'jump'), read });

// A measured try taken again while its count and its jump fell in one gap (`phases.mixed`), which the split cannot give
// to either side; three tries at most, and the scene fails, saying so, if all three were mixed
async function splitTries<T>(take: () => Promise<T>, read: (taken: T) => TaskRead): Promise<{ taken: T; tries: number }> {
  const reads: TaskRead[] = [];
  let taken = await take();
  reads.push(read(taken));
  while (read(taken).phases!.mixed && reads.length < 3) {
    taken = await take();
    reads.push(read(taken));
  }
  expect(read(taken).phases!.mixed, `every try's count and jump shared one gap, so the window cannot be split at the jump: ${JSON.stringify(reads)}`).toBe(false);
  return { taken, tries: reads.length };
}

// The jump's reference: the same jump with find closed, made and ended as find's is (acceptance 26). Each sample starts
// a fresh page (`freshPage`), gives the list the top inset the open bar gave find's jump (`topInset`; find itself is
// not opened), brings the list to where the scene's jump started (`place`), outside the timed window, and checks the
// jump's row is mounted there or not as it was when find's jump began. Then the harness makes find's jump
// without find (`revealFound`): the store's `jumpTo` to the same target, then find's own reveal of the same occurrence of
// the query, through the list's handle, ending on three still frames by the reveal's rule. The read starts at the gap
// that holds the jump's first list command, that gap whole, as find's jump side does (`splitAtJump`). A sample whose
// reveal ran out its twelve frames without holding still is replaced, three times at most; the median of three settled
// samples, by the jump side's longest task.
async function jumpReference(page: Page, fixture: string, query: string, jump: JumpTarget, place: () => Promise<void>): Promise<{ samples: { read: TaskRead; placements: number; steady: boolean; tops: number[] }[]; ms: number }> {
  const samples: { read: TaskRead; placements: number; steady: boolean; tops: number[] }[] = [];
  const settled = () => samples.filter(({ steady }) => steady);
  while (settled().length < 3 && samples.length < 6) {
    await freshPage(page, fixture);
    await page.evaluate((px) => (window as unknown as HarnessWindow).__maws_harness.topInset(px), jump.inset);
    await place();
    await settle(page, 300);
    await expect(page.locator(`[data-transcript-scroller] [data-row-id="${jump.row}"]`), `the jump's row is ${jump.mounted ? '' : 'not '}mounted before the reference, as before find's jump`).toHaveCount(jump.mounted ? 1 : 0);
    await startTaskWatch(page, { command: true });
    const revealed = await page.evaluate(async (found) => {
      const result = await (window as unknown as HarnessWindow).__maws_harness.revealFound(found);
      const watch = (window as unknown as { __findWatch?: { edges: Record<string, number>; pending: string[] } }).__findWatch!;
      watch.edges.mounted = performance.now();
      watch.pending.push('mounted');
      return result;
    }, { target: jump.target, turn: jump.turn, row: jump.row, scope: jump.scope, nth: jump.nth, query });
    expect(revealed, `the reference's row ${jump.row} was mounted with the match (${jump.scope}, ${jump.nth})`).not.toBeNull();
    samples.push({ read: await stopTaskWatch(page, 'mounted', 'command'), placements: revealed!.placements, steady: revealed!.steady, tops: revealed!.tops.slice(-6) });
    await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.topInset(0));
  }
  expect(settled().length, `three reference samples held still: ${JSON.stringify(samples.map(({ steady, placements, tops }) => ({ steady, placements, lastTops: tops })))}`).toBe(3);
  return { samples, ms: median(settled().map(({ read }) => read.phases!.jump)) };
}

// The jump's side of a split window (from its first list command to its landing) against the same jump with find
// closed and a frame. A reference with no task as long as the jump's fails it: what the jump did beyond the list's own
// work is find's.
function expectJump(read: TaskRead, referenceMs: number): void {
  expect(read.phases!.jump, 'the jump’s longest task, against the same jump’s with find closed and a frame').toBeLessThanOrEqual(referenceMs + FRAME_BUDGET_MS);
}
const FIND_SIDE = 'find’s own longest task, from before the key to the jump’s first list command';

test('find, measured: the first open of the bar on 500 turns, its first pass within one long task', async ({ harness }) => {
  test.setTimeout(360_000);
  const { page } = harness;
  await harnessReady(page);
  const total = releasedTextCount(SYNTH_500, FRAME_PHRASE);
  expect(total, 'the synthetic session holds the phrase in every fifteenth answer').toBe(33);
  const take = async () => {
    await freshPage(page, 'synthetic/500');
    return firstPass(page, FRAME_PHRASE, total);
  };
  const warm = await take(); // the warm-up: the first jump since launch
  const { taken: pass, tries } = await splitTries(take, (read) => read);
  reportMeasured('shiki warm-up', await highlightWarm(page)); // the measured try's page's warm-up, unasserted
  expect(pass.jumpTarget, 'the watch read where the jump went').toBeDefined();
  const jump = await jumpReference(page, 'synthetic/500', FRAME_PHRASE, pass.jumpTarget!, async () => {});
  reportMeasured('find, first open (500 turns)', { firstPass: pass, tries, budgetMs: LONG_TASK_BUDGET_MS, jump: { ...jump, budgetMs: round(jump.ms + FRAME_BUDGET_MS) }, 'cold first jump since launch': coldFirstJump(warm), total });
  if (MEASURED) {
    expect(warm.phases!.find, `${FIND_SIDE}, on the warm-up try`).toBeLessThanOrEqual(LONG_TASK_BUDGET_MS);
    expect(pass.phases!.find, FIND_SIDE).toBeLessThanOrEqual(LONG_TASK_BUDGET_MS);
    expectJump(pass, jump.ms);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

test('find, measured: a keystroke’s scan on 500 turns, over the words the first pass kept', async ({ harness }) => {
  test.setTimeout(420_000);
  const { page } = harness;
  await harnessReady(page);
  const total = releasedTextCount(SYNTH_500, BATCH_PHRASE);
  expect(total, 'the synthetic session holds the phrase in every twenty-fifth answer but the streamed one').toBe(19);
  // One try, on a fresh page: the first pass and its jump, then the keystroke's window, from before the change of the
  // query, through the field's quiet and the scan, to its count, then on to the jump to the new query's first match,
  // which a new query makes. Its frame is find's scan, up to the count (`phases.toCount`); the jump is held to its
  // reference, as every scene's is.
  const take = async () => {
    await freshPage(page, 'synthetic/500');
    const pass = await firstPass(page, FRAME_PHRASE, releasedTextCount(SYNTH_500, FRAME_PHRASE));
    await settle(page, 500); // the jump to the first match, done
    const startRow = (await currentMatch(page))?.row ?? null; // where the keystroke starts from: the first query's match
    expect(startRow, 'the first query’s match is drawn').not.toBeNull();
    await startTaskWatch(page);
    await findFieldIn(page).fill(BATCH_PHRASE);
    await expect.poll(() => drawnCount(page), { message: `the count reaches ${total}`, timeout: 30_000 }).toMatch(new RegExp(`^\\d+ / ${total}$`));
    await expectFindLanded(page, BATCH_PHRASE);
    const scan = await stopTaskWatch(page, 'landed', 'count');
    await expect(findFieldIn(page)).toBeFocused();
    return { pass, scan, startRow: startRow! };
  };
  const warm = await take(); // the warm-up: its first pass's jump is the first since launch
  const { taken, tries } = await splitTries(take, ({ scan }) => scan);
  const { pass, scan, startRow } = taken;
  expect(scan.jumpTarget, 'the watch read where the jump went').toBeDefined();
  const jump = await jumpReference(page, 'synthetic/500', BATCH_PHRASE, scan.jumpTarget!, () => page.evaluate((id) => (window as unknown as HarnessWindow).__maws_harness.scrollToRow(id, 'center'), startRow));
  reportMeasured('find, keystroke scan (500 turns)', { scan, tries, firstPass: pass, budgetMs: FRAME_BUDGET_MS, jump: { ...jump, budgetMs: round(jump.ms + FRAME_BUDGET_MS) }, warmScan: warm.scan, 'cold first jump since launch': coldFirstJump(warm.pass), total });
  if (MEASURED) {
    expect(warm.scan.phases!.toCount, 'the longest task from before the keystroke to its count, on the warm-up try').toBeLessThanOrEqual(FRAME_BUDGET_MS);
    expect(scan.phases!.toCount, 'the longest task from before the keystroke to its count').toBeLessThanOrEqual(FRAME_BUDGET_MS);
    expectJump(scan, jump.ms);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

test('find, measured: one very large turn (2,000 calls) costs find no more than that turn’s own derivation and a frame', async ({ harness }) => {
  test.setTimeout(360_000);
  const { page } = harness;
  await harnessReady(page);
  const fixture = 'synthetic/60/big-turn';
  await freshPage(page, fixture);
  const at = bigUnitAt(60);
  // the turn's own derivation as the store makes it (with its work open, the unit find's pass derives), read as the pass
  // is: the longest task of a window from before the call to its return; the median of three, each timed directly too
  const derivations: { read: TaskRead; ms: number }[] = [];
  for (let n = 0; n < 3; n += 1) {
    await startTaskWatch(page);
    const ms = await deriveTurn(page, at);
    derivations.push({ read: await stopTaskWatch(page, 'now'), ms: round(ms) });
    await settle(page, 300);
  }
  const deriveMs = median(derivations.map(({ read }) => read.longestMs));
  const total = BIG_TURN_CALLS / 10; // "Sweep gauge <k>", every tenth call's line
  const take = async () => {
    await freshPage(page, fixture);
    return firstPass(page, 'Sweep gauge', total);
  };
  const warm = await take(); // the warm-up: the first jump since launch
  const { taken: pass, tries } = await splitTries(take, (read) => read);
  expect(pass.jumpTarget, 'the watch read where the jump went').toBeDefined();
  const jump = await jumpReference(page, fixture, 'Sweep gauge', pass.jumpTarget!, async () => {});
  reportMeasured('find, one very large turn', { firstPass: pass, tries, deriveMs, derivations, budgetMs: round(deriveMs + FRAME_BUDGET_MS), jump: { ...jump, budgetMs: round(jump.ms + FRAME_BUDGET_MS) }, 'cold first jump since launch': coldFirstJump(warm), total });
  if (MEASURED) {
    expect(warm.phases!.find, `${FIND_SIDE}, on the warm-up try, against the big turn’s own derivation and a frame`).toBeLessThanOrEqual(deriveMs + FRAME_BUDGET_MS);
    expect(pass.phases!.find, `${FIND_SIDE}, against the big turn’s own derivation and a frame`).toBeLessThanOrEqual(deriveMs + FRAME_BUDGET_MS);
    expectJump(pass, jump.ms);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

test('find, measured: one very large answer (200,000 characters) costs find no more than that row’s first mount and a frame', async ({ harness }) => {
  test.setTimeout(420_000);
  const { page } = harness;
  await harnessReady(page);
  const fixture = 'synthetic/60/big-answer';
  const at = bigUnitAt(60);
  const options = { ...SYNTH_500, turns: 60, bigAnswer: { turn: at, chars: BIG_ANSWER_CHARS } };
  // the big answer's own row, by its id, and the tables it draws when whole (one per section)
  const answer = synthesise(options).find((event) => event.kind === 'assistant.block.complete' && event.agentId === null && event.block.type === 'text' && String((event.block as { text?: unknown }).text).includes('North gauge reading 10.'));
  expect(answer?.kind, 'the fixture holds the big answer').toBe('assistant.block.complete');
  const text = String(((answer as { block: { text?: unknown } }).block).text);
  const tables = text.match(/^\| Row \| Height \| Stable \|$/gm)!.length;
  const row = `[data-row-id="text:${(answer as { apiMessageId: string }).apiMessageId}:0"]`;
  const lastMarker = text.match(/North gauge reading \d+\./g)!.at(-1)!;
  const total = releasedTextCount(options, 'North gauge');
  expect(total, 'the big answer holds a marker every tenth section').toBeGreaterThanOrEqual(30);
  // its turn brought into view, the answer drawn whole: where the scene's first pass, and its reference, start
  const toTheAnswer = async () => {
    await page.evaluate((n) => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(n), at);
    await expect(page.locator(row)).toContainText(lastMarker, { timeout: 30_000 });
  };
  // One try: its first mount, as the list makes it when its turn is brought into view, from before the scroll to the
  // row drawn whole; then the first pass
  const take = async () => {
    await freshPage(page, fixture);
    await expect(page.locator(row)).toHaveCount(0);
    await startTaskWatch(page, { row: { selector: row, tables } });
    await toTheAnswer();
    const drawn = await stopTaskWatch(page, 'drawn');
    await settle(page, 500);
    return { mount: drawn, pass: await firstPass(page, 'North gauge', total) };
  };
  const warm = await take(); // the warm-up: the first jump since launch
  const { taken: { mount, pass }, tries } = await splitTries(take, ({ pass: read }) => read);
  expect(pass.jumpTarget, 'the watch read where the jump went').toBeDefined();
  const jump = await jumpReference(page, fixture, 'North gauge', pass.jumpTarget!, async () => {
    await toTheAnswer();
    await settle(page, 500);
  });
  reportMeasured('find, one very large answer', { firstPass: pass, tries, mount, budgetMs: round(mount.longestMs + FRAME_BUDGET_MS), jump: { ...jump, budgetMs: round(jump.ms + FRAME_BUDGET_MS) }, warmMount: warm.mount, 'cold first jump since launch': coldFirstJump(warm.pass), total });
  if (MEASURED) {
    expect(warm.pass.phases!.find, `${FIND_SIDE}, on the warm-up try, against that try’s first mount of the big answer and a frame`).toBeLessThanOrEqual(warm.mount.longestMs + FRAME_BUDGET_MS);
    expect(pass.phases!.find, `${FIND_SIDE}, against the big answer’s first mount and a frame`).toBeLessThanOrEqual(mount.longestMs + FRAME_BUDGET_MS);
    expectJump(pass, jump.ms);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

// One batch, the streamed answer's completion, whose text holds the query, read with the bar open. Each run loads the
// session afresh, pays the first pass (reported) and leaves the view where its jump left it, far above the streamed
// answer, so the list does not draw it; then everything before the completion is released as one batch, and the
// completion alone. The window runs from before the release to the count taking the completed answer (find's recount,
// 250 ms on). Its budget is the completed part's own drawing by find, off screen (`drawnWordsOf`, timed alone after the
// window), plus a frame (the owner's ruling of 2026-12-03). The median of three runs for each.
test('find, measured: an update while the bar is open costs at most the completed part’s own drawing and a frame', async ({ harness }) => {
  test.setTimeout(240_000);
  const { page } = harness;
  await harnessReady(page);
  const events = synthesise(SYNTH_500);
  const complete = events.findLast((event) => event.kind === 'assistant.block.complete')!;
  expect(String((complete as { block?: { text?: unknown } }).block?.text), 'the streamed answer holds the query').toContain(BATCH_PHRASE);
  const { apiMessageId, blockIndex } = complete as { apiMessageId: string; blockIndex: number };
  const completedRow = `text:${apiMessageId}:${blockIndex}`;
  const total = releasedTextCount(SYNTH_500, BATCH_PHRASE);
  const run = async () => {
    await load(page, 'synthetic/500');
    await harnessKeys(page);
    await settle(page);
    await highlightWarm(page);
    await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.scrollToTurn(250));
    await settle(page, 500);
    const pass = await firstPass(page, BATCH_PHRASE, total);
    await settle(page, 500);
    await page.evaluate((seq) => (window as unknown as HarnessWindow).__maws_harness.seek(seq), complete.seq!);
    await settle(page, 1_000);
    const batches = (await metrics(page)).batches;
    // every list command from here to well after the count, past the window's end: a jump would run in a task after it
    await page.evaluate(() => {
      const w = window as unknown as { __listCommands?: number };
      w.__listCommands = 0;
      document.addEventListener('transcript-list-commanded', () => void (w.__listCommands = (w.__listCommands ?? 0) + 1), true);
    });
    await startTaskWatch(page, { total: total + 1 });
    await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.step()); // applied in the store when it returns
    await expect.poll(() => drawnCount(page), { message: 'the count takes the completed answer' }).toMatch(new RegExp(`^\\d+ / ${total + 1}$`));
    const update = await stopTaskWatch(page, 'count');
    // the recount keeps the current match on its words (`keepCurrent`), so find makes no jump and the window rightly
    // ends at the count: no list command comes, in the window or in the half second after it
    await settle(page, 500);
    expect(await page.evaluate(() => (window as unknown as { __listCommands?: number }).__listCommands), 'no jump after the update’s count').toBe(0);
    expect((await metrics(page)).batches, 'the step released one batch').toBe(batches + 1);
    await expect(page.locator(`[data-transcript-scroller] [data-row-id="${completedRow}"]`), 'the completed answer is not mounted: find drew it off screen').toHaveCount(0);
    const drawingMs = round(await page.evaluate((id) => (window as unknown as HarnessWindow).__maws_harness.drawnWords(id), completedRow));
    return { pass, update, drawingMs };
  };
  const runs = [await run(), await run(), await run()];
  const updateMs = median(runs.map(({ update }) => update.longestMs));
  const drawingMs = median(runs.map((taken) => taken.drawingMs));
  reportMeasured('find, update while open (500 turns, the streamed answer’s completion)', { updates: runs.map(({ update }) => update), updateMs, drawings: runs.map((taken) => taken.drawingMs), drawingMs, firstPasses: runs.map(({ pass }) => pass), budgetMs: round(drawingMs + FRAME_BUDGET_MS), total });
  if (MEASURED) expect(updateMs, 'the completion’s longest task with the bar open, against the completed part’s own drawing and a frame').toBeLessThanOrEqual(drawingMs + FRAME_BUDGET_MS);
  expect(harness.consoleErrors()).toEqual([]);
});

// The bar's box (card 1's place A as built: 320 by 44, 8 px from the transcript's top and right), its field one width in
// every state of the count, and, with older pages unread, "Search earlier messages" a row of its own under it; then, with a
// jump into history in flight, the pager's line across the top and the bar under it, its Stop still taking a press, and
// the dock taking none where it draws nothing.
test('find: the bar is 320 by 44 at the transcript’s top right, its field one width in every state, and it stands under the pager’s line', async ({ harness }) => {
  test.setTimeout(120_000);
  const { page } = harness;
  await harnessReady(page);
  await load(page, 'synthetic/500');
  await harnessKeys(page);
  await settle(page);
  // every width the field has while the count changes, with the count's text at each change
  await page.evaluate(() => {
    const seen: { count: string; field: number }[] = [];
    (window as unknown as { __fieldWidths: typeof seen }).__fieldWidths = seen;
    new MutationObserver(() => {
      const bar = document.querySelector('[data-transcript-find]');
      const field = bar?.querySelector('input');
      if (!field) return;
      const status = bar!.querySelector('[role="status"]');
      const count = (status?.querySelector('[aria-hidden="true"]') ?? status)?.textContent ?? '';
      if (seen.at(-1)?.count !== count) seen.push({ count, field: Math.round(field.getBoundingClientRect().width * 10) / 10 });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await harnessKey(page, 'transcript.find');
  const bar = findBarIn(page);
  await expect(findFieldIn(page)).toBeFocused();
  const box = await bar.evaluate((element) => {
    const root = element.closest('.transcript')!.getBoundingClientRect();
    const own = element.getBoundingClientRect();
    return { width: own.width, height: own.height, fromTop: own.top - root.top, fromRight: root.right - own.right };
  });
  console.log(`find bar box: ${JSON.stringify(box)}`);
  expectNear(box.width, 320, 'the bar’s width');
  expectNear(box.height, 44, 'the bar’s height');
  expectNear(box.fromTop, 8, 'the bar’s distance from the transcript’s top');
  expectNear(box.fromRight, 8, 'the bar’s distance from the transcript’s right');
  // the session's first query, searched at once (Enter) while the first pass, begun at the open, still runs: "Searching…"
  // is drawn until it ends
  await findFieldIn(page).fill(FRAME_PHRASE);
  await findFieldIn(page).press('Enter');
  // the first pass over 500 turns: about 1.6 s on the Mac mini, 4.5 s on a hosted Mac (run 47289063862), past poll's 5 s default
  await expect.poll(() => drawnCount(page), { timeout: 20_000 }).toMatch(/^\d+ \/ 33$/);
  // a one-digit and a two-digit current: stepped until both were drawn (the list at its end starts on the last match)
  const digits = new Set<number>();
  for (let n = 0; n < 34 && digits.size < 2; n += 1) {
    digits.add((await drawnCount(page))!.split(' ')[0].length);
    if (digits.size < 2) await findFieldIn(page).press('Enter');
  }
  expect([...digits].sort(), 'a one-digit and a two-digit current were drawn').toEqual([1, 2]);
  await findFieldIn(page).fill('zqxjv'); // no match: 0
  await expect.poll(() => drawnCount(page)).toBe('0');
  await findFieldIn(page).fill('ab'); // below the minimum: nothing shown
  await expect.poll(() => drawnCount(page)).toBe('');
  const widths = await page.evaluate(() => (window as unknown as { __fieldWidths: { count: string; field: number }[] }).__fieldWidths);
  console.log(`find field widths: ${JSON.stringify(widths)}`);
  expect(widths.map((seen) => seen.count), 'the states read: none, searching, a count, a two-digit count, no result').toEqual(expect.arrayContaining(['', 'Searching…', expect.stringMatching(/^\d \/ 33$/), expect.stringMatching(/^\d\d \/ 33$/), '0']));
  expect(new Set(widths.map((seen) => seen.field)).size, `the field keeps one width in every state of the count (${JSON.stringify(widths)})`).toBe(1);
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);

  // older pages not loaded: "Search earlier messages" under the field's row; a jump into history in flight: the pager's
  // line across the top and the bar under it
  const opened = await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.loadPaged('synthetic/120', 3_000));
  expect(opened.turns, 'the open draws the newest window only').toBeLessThan(opened.total);
  await harnessKey(page, 'transcript.find');
  await findFieldIn(page).fill(FRAME_PHRASE.slice(0, 12));
  const earlier = bar.getByRole('button', { name: 'Search earlier messages' });
  await expect(earlier).toBeVisible({ timeout: 15_000 });
  const withEarlier = await boxOf(bar);
  expectNear(withEarlier.height, 44 + 28 + 8, 'the bar with its row for earlier messages (28 px and 8 under it)');
  void page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.reach(2));
  const line = page.getByTestId('reach');
  await expect(line).toHaveAttribute('data-phase', 'loading');
  const lineBox = await boxOf(line);
  const barBox = await boxOf(bar);
  expect(barBox.top, `the bar stands under the pager’s line (${lineBox.bottom})`).toBeGreaterThanOrEqual(lineBox.bottom - 0.5);
  const stop = line.getByRole('button', { name: 'Stop' });
  const pressed = await stop.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  expect(pressed, 'the pager line’s Stop takes a press with the bar open').toBe(true);
  const through = await page.evaluate(() => {
    const dock = document.querySelector('.transcript-top')!.getBoundingClientRect();
    const bar = document.querySelector('[data-transcript-find]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(dock.left + 40, bar.top + bar.height / 2);
    return hit !== null && hit.closest('.transcript-top') === null;
  });
  expect(through, 'the dock takes no press beside the bar').toBe(true);
  await stop.click();
  await expect(line).toBeHidden();
  expect(harness.consoleErrors()).toEqual([]);
});

// The architect's check of M10's room under the bar (Proof 10): on a list at its first rows, the bar's open keeps room
// before the first row, so the first row's match is brought out from under the bar, whole.
test('find: on a list at its first rows the first row’s match comes out whole below the bar', async ({ harness }) => {
  const { page } = harness;
  await harnessReady(page);
  await load(page, 'synthetic/500');
  await harnessKeys(page);
  await settle(page);
  // the first prompt's first sentence: its own words, in the list's first rows
  const prompt = synthesise(SYNTH_500).find((event) => event.kind === 'user.message');
  const query = prompt?.kind === 'user.message' && typeof prompt.content === 'string' ? prompt.content.split('\n')[0].slice(0, 40) : '';
  expect(query.length, 'the first prompt has words to find').toBeGreaterThan(10);
  await listToTop(page);
  const firstRow = await page.locator('[data-transcript-scroller] [data-row-id]').first().getAttribute('data-row-id');
  await harnessKey(page, 'transcript.find');
  await findFieldIn(page).fill(query);
  // the first pass over 500 turns: about 1.6 s on the Mac mini, 4.5 s on a hosted Mac (run 47289063862), past poll's 5 s default
  await expect.poll(() => drawnCount(page), { timeout: 20_000 }).toMatch(/^1 \/ \d+$/);
  const match = await expectCurrentInView(page, query, 'the first row’s match is whole below the bar');
  const barBottom = (await boxOf(findBarIn(page))).bottom;
  expect(match.rect.top, 'the match is below the bar, not under it').toBeGreaterThanOrEqual(barBottom - 0.5);
  const holder = await page.evaluate(() => {
    const range = [...((CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('transcript-find-current') ?? [])][0];
    return range?.startContainer.parentElement?.closest('[data-row-id]')?.getAttribute('data-row-id') ?? null;
  });
  const rowIds = await page.locator('[data-transcript-scroller] [data-row-id]').evaluateAll((rows) => rows.slice(0, 3).map((row) => row.getAttribute('data-row-id')));
  expect(rowIds, `the match is in one of the list's first rows (from ${firstRow})`).toContain(holder);
  expect(harness.consoleErrors()).toEqual([]);
});

// Decision 31 and M10's lightningcss warning: both `::highlight` rules survive the build, and each paints its token on
// every ground a mark lands on (an owner's bubble, a call's line, prose, inline code, a code block), light and dark. The
// current mark's ground is `--find-current`; a plain mark's is `--find-mark` laid over the ground it lands on. Read from a
// picture of the window: a mark is paint, which no style read shows.
test('find: both highlights survive the build and paint their tokens on every ground, light and dark', async ({ harness }) => {
  test.setTimeout(120_000);
  const { page } = harness;
  const css = readdirSync(join(REPO_ROOT, 'out/renderer/assets')).filter((name) => name.endsWith('.css')).map((name) => readFileSync(join(REPO_ROOT, 'out/renderer/assets', name), 'utf8')).join('\n');
  expect(css, 'the built CSS holds the plain mark’s rule').toMatch(/::highlight\(transcript-find\)\s*\{[^}]*background-color:\s*var\(--find-mark\)/);
  expect(css, 'the built CSS holds the current mark’s rule').toMatch(/::highlight\(transcript-find-current\)\s*\{[^}]*background-color:\s*var\(--find-current\)/);
  await harnessReady(page);
  const live = await page.evaluate(() => Array.from(document.styleSheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules).map((rule) => (rule as CSSStyleRule).selectorText ?? '');
    } catch {
      return [];
    }
  }).filter((selector) => selector.includes('::highlight(')));
  expect(live, 'the page’s style sheets hold both rules').toEqual(expect.arrayContaining(['::highlight(transcript-find)', '::highlight(transcript-find-current)']));

  await loadAll(page, 'events/find-clips');
  await harnessKeys(page);
  // every row of the fixture open, so each ground is drawn while another holds the current match
  await page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness.expandAll());
  await settle(page, 500);
  const QUERY = 'quillwork';
  // The share of a rectangle's pixels within 12 of `rgb` on every channel, from a picture of the window at CSS pixels
  const shareOf = async (rect: { left: number; top: number; width: number; height: number }, rgb: number[]) => {
    const shot = await page.screenshot({ clip: { x: rect.left, y: rect.top, width: Math.max(1, rect.width), height: Math.max(1, rect.height) }, scale: 'css' });
    return page.evaluate(async ([base64, colour]) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let near = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - colour[0]) <= 12 && Math.abs(data[i + 1] - colour[1]) <= 12 && Math.abs(data[i + 2] - colour[2]) <= 12) near += 1;
      return near / (data.length / 4);
    }, [shot.toString('base64'), rgb] as const);
  };
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await settle(page, 300);
    await harnessKey(page, 'transcript.find');
    await findFieldIn(page).fill(QUERY);
    await expect.poll(() => drawnCount(page)).toMatch(/^\d \/ 5$/);
    const painted: { ground: string; mark: string; share: number }[] = [];
    for (let step = 0; step < 5; step += 1) {
      await expectCurrentInView(page, QUERY, `${theme}: the current match is in view`);
      // each registered range on screen, with the colour its mark should paint: the token, laid over the ground for a plain one
      const marks = await page.evaluate(() => {
        // a computed colour's channels, 0 to 255, and its alpha: `rgb()`/`rgba()`, or `color(srgb …)` (a `color-mix()`'s)
        const parse = (value: string) => {
          const numbers = (value.match(/[\d.]+/g) ?? []).map(Number);
          return value.startsWith('color(') ? [...numbers.slice(0, 3).map((channel) => channel * 255), ...numbers.slice(3)] : numbers;
        };
        const probe = document.createElement('span');
        document.body.append(probe);
        const resolve = (token: string) => {
          probe.style.backgroundColor = `var(${token})`;
          return parse(getComputedStyle(probe).backgroundColor);
        };
        const tokens = { current: resolve('--find-current'), plain: resolve('--find-mark') };
        probe.remove();
        const scroller = document.querySelector('[data-transcript-scroller]')!.getBoundingClientRect();
        // what a mark lands on: every background from the mark's element up to the first opaque one, laid over each other
        // (a bubble's and inline code's grounds are translucent), over the page's own where none is opaque
        const groundOf = (element: Element | null): number[] => {
          const layers: number[][] = [];
          let base: number[] | null = null;
          for (let at = element; at !== null && base === null; at = at.parentElement) {
            const colour = parse(getComputedStyle(at).backgroundColor);
            if (colour.length < 3 || (colour[3] ?? 1) <= 0) continue;
            if ((colour[3] ?? 1) >= 1) base = colour.slice(0, 3);
            else layers.push(colour);
          }
          let ground = base ?? [255, 255, 255];
          for (const layer of layers.reverse()) ground = ground.map((value, i) => layer[i] * layer[3] + value * (1 - layer[3]));
          return ground;
        };
        const nameOf = (element: Element | null) => (element?.closest('[data-streamdown="code-block"]') ? 'a code block' : element?.closest('code') ? 'inline code' : element?.closest('.transcript-cell-label') ? 'a call’s line' : element?.closest('[data-kind="user"]') ? 'the owner’s bubble' : 'prose');
        const highlights = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights;
        return (['transcript-find-current', 'transcript-find'] as const).flatMap((name) => [...(highlights.get(name) ?? [])].flatMap((range) => {
          const rect = range.getBoundingClientRect();
          if (rect.width === 0 || rect.top < scroller.top || rect.bottom > scroller.bottom) return [];
          const element = range.startContainer.parentElement;
          const ground = groundOf(element);
          const [r, g, b, a = 1] = name === 'transcript-find' ? tokens.plain : [...tokens.current, 1];
          const colour = [r, g, b].map((value, i) => Math.round(value * a + ground[i] * (1 - a)));
          return [{ mark: name === 'transcript-find' ? 'plain' : 'current', ground: nameOf(element), colour, rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }];
        }));
      });
      for (const mark of marks) painted.push({ ground: mark.ground, mark: mark.mark, share: Math.round((await shareOf(mark.rect, mark.colour)) * 100) / 100 });
      await findFieldIn(page).press('Enter');
    }
    console.log(`find paint, ${theme}: ${JSON.stringify(painted)}`);
    // each ground holds the current mark at one step and a plain mark at the others
    for (const ground of ['the owner’s bubble', 'a call’s line', 'prose', 'inline code', 'a code block']) {
      for (const mark of ['current', 'plain'] as const) {
        const seen = painted.filter((each) => each.ground === ground && each.mark === mark);
        expect(seen.length, `${theme}: the ${mark} mark was seen on ${ground}`).toBeGreaterThan(0);
        for (const each of seen) expect(each.share, `${theme}: the ${mark} mark paints ${mark === 'current' ? '--find-current' : '--find-mark over its ground'} on ${ground}`).toBeGreaterThanOrEqual(0.25);
      }
    }
    await page.keyboard.press('Escape');
    await expect(findBarIn(page)).toHaveCount(0);
  }
  expect(harness.consoleErrors()).toEqual([]);
});

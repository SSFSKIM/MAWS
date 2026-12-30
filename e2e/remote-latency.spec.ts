// The remote bench (P5 O7 M7, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M7's "The measured group" and
// Interfaces §S; acceptance 3): the local bench's measures (e2e/local-latency.spec.ts) taken through the remote pane, on
// each carrier, against the same run's local numbers. One machine, one clock: the stub engine on profile B and A's
// renderer both read this Mac's `performance.timeOrigin + performance.now()`, the renderer's checked against the runner's
// per launch as the local bench checks it.
//
//   1. local: A's scratch profile alone, the latency stub (test/support/latency-engine-stub.mjs) as its local engine.
//   2. the scene (e2e/support/remote-scene.ts): profile B a private `mawsd` enrolled in a local org with the stub as its
//      engine, its lane B session started over its machine.sock (one turn, its history) and listed through the harness's
//      fake sminos; then A launched twice over one profile, as e2e:remote is: directly (B's address mapped to a pipe in
//      front of its listener) and through the hub (mapped to a closed port).
//
// Each case: the session's row clicked and the time from the press to the first marker of its history in the pane (open
// to first row); then 3 turns of 300 deltas, the first discarded (delta to frame); 220 `session.getContextUsage` invokes,
// the first 20 discarded (round trip). Each carrier also: the link's own round trip, 100 pings through main's bench seam
// (src/main/machines/remote/bench-seam.ts); and a forced drop: A's ways to B (the hub pipe, the direct pipe) cut, B's
// session writing a turn while A can't see it, then the case's own way restored with the network probe a returning network
// brings (the other way only once the turn arrived), and the time from the restore to the first event after the gap in
// A's renderer (resume). Engine start is `session.start` to the process's `ready` on the machine that runs it.
//
// Everything goes to test-results/remote-latency.json (§S); the run is valid by each case's samples, markers and clock
// and by Rule B on the load sampled every 30 s (test/support/remote-latency.ts), and each carrier is held to acceptance
// 3's bounds against the local numbers. A measured group (gate.yml's MEASURED_E2E): `pnpm e2e:remote-latency` sets
// MAWS_REMOTE_LATENCY_PERF=1; it spends nothing (no network beyond 127.0.0.1) and touches no keychain.
//
// The second test is P5 O15 M2b's wake case (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §I; O15's
// acceptance 6), on a scene of its own: B runs two sessions on the stub, A opens both side by side, and per carrier both
// of A's ways go silent (the pipes stalled: their connections dead, a new connect refused), each session writes 21 turns
// A can't see, so its cursor falls out of B's ring, a wake of an hour is injected through main's seam, and after 1 to 3
// s A's way back is restored, on the relay's launch with the direct pipe answering TCP and hanging above it. Main's own
// log (`<profile>/logs/main.log`), B's `mawsd.log` and `host.log` and the pipes' records say what came back and when;
// test-results/remote-wake.json holds it, one line per carrier is printed, and the measured group holds every
// subscription to 1 s from the restore and the feed to 2 s from the hub's (test/support/remote-wake.ts). Per carrier
// the inject waits until B is past its resume window, the state an hour asleep leaves it in (Decision Log 37): B's
// channel closed by its own silence check, its interest's window over and a margin, counted from the stall. Then the
// quiet admission (e2e/support/quiet.ts) settles the machine, the pipes still stalled, and the 1-minute load read at
// the instants that bracket the timed windows voids the run at 5 or more; Rule B is the first test's rule and, for this
// case, context only (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, Decision Log 33). In both modes a
// session's whole launch read on B between the restore and that session's `subbed` fails the case (Decision Log 39): A's
// tabs hold their panes' sessions through the stall, so what the stream tells alone brings what the panes missed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import type { MachineRef } from '../src/shared/machine/ref';
import { BENCH, summarize, type ClockCheck } from '../test/support/local-latency';
import { FIXTURE_ENGINE_VERSION } from '../test/support/engine-pin';
import { LATENCY_STUB, markerOf, writeLatencyEngine } from '../test/support/latency-engine';
import { parseLogText, readLogLines } from '../test/support/main-log';
import { boundsOf, budgetMisses, CARRIERS, invalidReasons, loadVerdict, remoteLine, rttStats, type Bounds, type Carrier, type Exchange, type RemoteMeasures } from '../test/support/remote-latency';
import { boundMissMessage, INJECT_AFTER_STALL_MS, lastPageIn, linkPending, ruleBContext, markersNotOnce, placeOfEvent, readWake, subscriptionMismatches, wakeSubscriptions, subscriptionsIn, unavailableSummary, VOID_LOAD, WAKE_CASE, wakeSummary, wakeTimingSummary, wakeVerdict, type LoadInstant, type LoadRead, type WakeRecord } from '../test/support/remote-wake';
import { frameProof } from '../test/support/rw/paint';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { QUIET_BUDGET_MS, quietWait, type QuietAdmission } from './support/quiet';
import { cleanupAll, lastTurn, linkOf, localCase, main, measureTurns, now, openToFirstRow, pings, probe, prompt, raw, roundTrips, statsOf, trust, TURN_MS, writtenOf, type CaseResult } from './support/remote-latency-page';
import { chooseMachine, newChatInNoProject, placeItem, projectChip, shownTerminal, terminalRows, typeInTerminal } from './support/remote-page';
import { B_NAME, startRemoteScene, type RemoteScene } from './support/remote-scene';
import { mainTabById, openSurface, surface } from './support/shell';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';

// `pnpm e2e:remote-latency-check` (MAWS_REMOTE_LATENCY_CHECK=1) runs the same scene as a functional check, anywhere an e2e
// group runs (GitHub's hosted Macs): every case measured and every ping answered, its numbers recorded and never held to
// a bound, since only the measured group's machine is the one the bounds are read on.
const CHECK = process.env.MAWS_REMOTE_LATENCY_CHECK === '1';
test.skip(process.env.MAWS_REMOTE_LATENCY_PERF !== '1' && !CHECK, 'the remote bench runs under pnpm e2e:remote-latency (MAWS_REMOTE_LATENCY_PERF=1)');
test.describe.configure({ timeout: 20 * 60_000 });

const PROJECT = 'e2e-remote-latency'; // sminos's project id for B's checkout

// A's renderer's event batches of one session, each with its arrival by the renderer's clock, kept from now on.
async function keepArrivals(page: Page, machine: MachineRef, app: string): Promise<void> {
  await page.evaluate(([on, id]) => {
    const kept: number[] = [];
    (window as unknown as { __arrivals: number[] }).__arrivals = kept;
    window.maws.on('session.eventBatch', (batch, from) => {
      if (from === on && (batch as { appSessionId?: string }).appSessionId === id) kept.push(performance.timeOrigin + performance.now());
    });
    // RW5: a launch, and what came of it while the link was down, is told in one rather than event by event
    window.maws.on('session.opened', (told, from) => {
      const { appSessionId, opening } = told as { appSessionId?: string; opening?: unknown };
      if (from === on && appSessionId === id && opening != null) kept.push(performance.timeOrigin + performance.now());
    });
  }, [machine, app] as const);
}
const arrivals = (page: Page) => page.evaluate(() => (window as unknown as { __arrivals: number[] }).__arrivals);

// `session.start` to the process's `ready`, polled every 10 ms on the machine that runs it (B's, for the record only: no
// bound reads it).
async function startTimed(start: () => Promise<unknown>, ready: () => Promise<boolean>): Promise<number> {
  const at = now();
  await start();
  for (;;) {
    if (await ready()) return now() - at;
    if (now() - at > TURN_MS) throw new Error('the session did not come ready within 60 s');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('remote latency: delta to frame, round trip, open, resume and the link’s round trip of a lane B session on another machine, per carrier, against the same run’s local numbers (acceptance 3)', async () => {
  // Rule B's samples every 30 s from the start; the reading at the end, a shorter interval, is kept apart from them
  const loads = [loadavg()[0]];
  const sampler = setInterval(() => loads.push(loadavg()[0]), 30_000);
  let terminalLoad: number | undefined;
  const carrierReasons: string[] = [];
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rl-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-rla-'));
  const checkout = join(root, 'b-checkout');
  mkdirSync(checkout);
  const bSamples = join(root, 'b-samples.jsonl');
  const bBin = writeLatencyEngine(join(root, 'b-engine'), bSamples);
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  const cases: Record<'local' | Carrier, CaseResult | null> = { local: null, direct: null, relay: null };
  const remote: Partial<Record<Carrier, RemoteMeasures>> = {};
  const exchanges: Record<Carrier, Exchange[]> = { direct: [], relay: [] };
  let bEngineStartMs: number | undefined;
  try {
    const local = await localCase(root);
    cases.local = local;

    // 2. The scene, B's engine the stub; B's session started and its first turn over, then listed.
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, directPipe: true, b: { env: { MAWS_E2E_ENGINE_BIN: bBin }, prepare: trust(checkout) } });
    const { b } = scene;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    type Status = { process: string; turn: unknown; engineSessionId: string | null };
    const bStatus = () => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
    bEngineStartMs = await startTimed(
      async () => expect((await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: prompt(1), display: prompt(1) }, options: {} })).status).not.toBe('needs_trust'),
      async () => (await bStatus())?.process === 'ready',
    );
    await expect.poll(() => writtenOf(bSamples).length, { timeout: TURN_MS, message: `B's first turn written\n${b.log().slice(-3000)}` }).toBe(BENCH.markersPerTurn);
    let engine: string | null = null;
    await expect.poll(async () => {
      const s = await bStatus();
      engine = s?.engineSessionId ?? null;
      return s?.process === 'ready' && s.turn === null;
    }, { timeout: TURN_MS, message: "B's first turn over" }).toBe(true);
    await scene.sminos.list({ engine: engine!, app, owners: [scene.member], project: PROJECT, title: 'B’s bench session', cwd: checkout });
    const address = addressOf(b.ref, app);
    const bClosed = async () => {
      const s = await bStatus();
      return s?.process === 'ready' && s.turn === null;
    };

    for (const carrier of CARRIERS) {
      // each launch opens B's row from a fresh layout: a restored tab would show the history before the click
      rmSync(join(aUserData, 'layout.json'), { force: true });
      a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(carrier === 'direct'), MAWS_MACHINE_NAME: 'A' } });
      const page = a.page;
      await expect.poll(async () => {
        const m = await linkOf(page, b.ref);
        return m === undefined ? null : `${m.state}/${m.carrier ?? ''}`;
      }, { timeout: 60_000, message: `A's link to B comes up over ${carrier}` }).toBe(`up/${carrier}`);
      await expect.poll(async () => (await raw<{ rows: { machine: string; session: string }[] }>(page, 'org.rows', undefined)).rows.some((r) => r.machine === b.ref && r.session === app), { timeout: 60_000, message: "B's session is a row of A's" }).toBe(true);
      await showProjectList(page);
      const machineRow = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
      await expect(async () => {
        if ((await machineRow.getAttribute('aria-expanded')) !== 'true') await machineRow.locator('[data-project-line]').click();
        await expect(machineRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      const row = sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${address}"]`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      const openToFirstRowMs = await openToFirstRow(page, row);
      const composer = main(page).getByRole('textbox', { name: 'Message' });
      await expect(composer).toBeVisible({ timeout: 30_000 });
      await page.mouse.move(700, 20);
      const { run, delays } = await measureTurns(page, () => writtenOf(bSamples), {
        send: async (turn) => {
          await composer.click();
          await page.keyboard.type(prompt(turn));
          await page.keyboard.press('Enter');
          await page.mouse.move(700, 20);
        },
        closed: bClosed,
      });
      const trips = await roundTrips(page, app, b.ref);
      exchanges[carrier] = await pings(a.app, b.ref);
      const after = await linkOf(page, b.ref);
      if (after?.state !== 'up' || after.carrier !== carrier) carrierReasons.push(`${carrier}: the link was ${after?.state ?? 'gone'}/${after?.carrier ?? 'none'} after the case's measures, not up/${carrier}`);

      // The forced drop: both of A's ways to B cut, B's session writes a turn A can't see; then only the case's own way
      // restored, with the probe a returning network brings, so the recovery can come back over that carrier alone.
      await keepArrivals(page, b.ref, app);
      scene.aHub.cut();
      scene.aDirect!.cut();
      await expect.poll(async () => (await linkOf(page, b.ref))?.state, { timeout: 30_000, message: 'A’s link to B down once its ways are cut' }).toBe('down');
      const gapTurn = lastTurn(writtenOf(bSamples)) + 1;
      await b.request('session.send', { appSessionId: app, content: prompt(gapTurn) });
      await expect.poll(() => writtenOf(bSamples).filter((w) => w.turn === gapTurn).length, { timeout: TURN_MS }).toBe(BENCH.markersPerTurn);
      await expect.poll(bClosed, { timeout: TURN_MS }).toBe(true);
      const before = (await arrivals(page)).length;
      (carrier === 'direct' ? scene.aDirect! : scene.aHub).restore();
      const restoredAt = now();
      await probe(a.app, b.ref);
      let first: number | null = null;
      await expect.poll(async () => (first = (await arrivals(page)).slice(before)[0] ?? null), { timeout: 60_000, message: 'the first event after the gap in A' }).not.toBeNull();
      const recovered = await linkOf(page, b.ref);
      // the event came over the case's carrier, or its resume is no number of that carrier's
      const resumeMs = recovered?.carrier === carrier ? first! - restoredAt : null;
      if (resumeMs === null) carrierReasons.push(`${carrier}: the first event after the gap came with the link ${recovered?.state ?? 'gone'}/${recovered?.carrier ?? 'none'}, so its resume is not ${carrier}'s`);
      await expect.poll(async () => (await main(page).evaluate((region) => region.textContent ?? '')).includes(markerOf(gapTurn, BENCH.markersPerTurn).trim()), { timeout: 30_000, message: 'the gap’s turn in A’s pane' }).toBe(true);
      (carrier === 'direct' ? scene.aHub : scene.aDirect!).restore();

      const deltaToFrame = statsOf(delays);
      cases[carrier] = { measures: null, run, roundTripsMs: trips };
      if (deltaToFrame !== null && exchanges[carrier].length > 0) {
        const measures: RemoteMeasures = { deltaToFrame, roundTrip: summarize(trips, BENCH.roundTripWarmup), openToFirstRowMs, resumeMs, engineStartMs: bEngineStartMs, rtt: rttStats(exchanges[carrier]) };
        remote[carrier] = measures;
        cases[carrier]!.measures = measures;
      }
      await a.cleanup();
      a = null;
    }
  } finally {
    clearInterval(sampler);
    terminalLoad = loadavg()[0];
    await cleanupAll([() => a?.cleanup(), () => scene?.stop(), () => rmSync(aUserData, { recursive: true, force: true }), () => rmSync(root, { recursive: true, force: true })]);
  }

  const reasons = invalidReasons({ cases: { local: cases.local?.run ?? null, direct: cases.direct?.run ?? null, relay: cases.relay?.run ?? null }, pings: { direct: exchanges.direct.length, relay: exchanges.relay.length }, loads, terminalLoad: terminalLoad ?? null, notes: carrierReasons });
  const localMeasures = cases.local?.measures ?? null;
  const bounds: Partial<Record<Carrier, Bounds>> = {};
  const misses: string[] = [];
  for (const carrier of CARRIERS) {
    const measured = remote[carrier];
    if (localMeasures === null || measured === undefined) continue;
    bounds[carrier] = boundsOf(localMeasures, measured.rtt);
    misses.push(...budgetMisses(carrier, measured, bounds[carrier]!));
  }
  const load = loadVerdict(loads, terminalLoad ?? null);
  const lines = [...(localMeasures === null ? [] : [remoteLine('local', localMeasures)]), ...CARRIERS.flatMap((c) => (remote[c] === undefined ? [] : [remoteLine(c, remote[c]!)]))];
  const info = test.info();
  mkdirSync(info.project.outputDir, { recursive: true });
  const clockOf = (c: CaseResult | null): ClockCheck | null => c?.run?.clock ?? null;
  writeFileSync(join(info.project.outputDir, 'remote-latency.json'), `${JSON.stringify({
    lines, valid: reasons.length === 0, sha: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null,
    local: localMeasures, direct: remote.direct ?? null, relay: remote.relay ?? null, bounds, invalidReasons: reasons, budgetMisses: misses,
    load: { samples: loads, terminal: terminalLoad ?? null, peak: load.peak, pair: load.pair },
    bEngineStartMs: bEngineStartMs ?? null,
    clocks: { local: clockOf(cases.local), direct: clockOf(cases.direct), relay: clockOf(cases.relay) },
    roundTripsMs: { local: cases.local?.roundTripsMs ?? [], direct: cases.direct?.roundTripsMs ?? [], relay: cases.relay?.roundTripsMs ?? [] },
    pings: exchanges,
  }, null, 2)}\n`);
  for (const line of lines) {
    console.log(line);
    info.annotations.push({ type: 'remote-latency', description: line });
  }
  if (CHECK) {
    // the functional check: every case went through and every ping was answered; the rest is the measured group's
    expect(reasons.filter((r) => / not measured$| pings answered$/.test(r)), 'every case measured and every ping answered').toEqual([]);
    for (const line of [...reasons, ...misses]) console.log(`[remote-latency] (check, not held) ${line}`);
    return;
  }
  expect(reasons, 'the run is valid').toEqual([]);
  expect(misses, 'every carrier within acceptance 3’s bounds of the same run’s local numbers').toEqual([]);
});

// ---- The wake case (P5 O15 M2b §I) ----

const MAIN_LOG = (userData: string) => join(userData, 'logs', 'main.log');

// The latency stub as B's engine for the wake case's two sessions, one samples file per engine session
// (`<dir>/<its --session-id or --resume>.jsonl`), so each session numbers its own turns (the stub numbers on from its
// samples file's last) and its markers are its own.
function writeSessionLatencyEngine(path: string, dir: string): string {
  const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
  const script = [
    '#!/bin/sh',
    'sid=none',
    'prev=',
    'for arg in "$@"; do',
    '  case "$prev" in --session-id|--resume) sid=$arg ;; esac',
    '  prev=$arg',
    'done',
    `MAWS_LATENCY_STUB_VERSION=${quote(FIXTURE_ENGINE_VERSION)} exec ${quote(process.execPath)} ${quote(LATENCY_STUB)} ${quote(dir)}/"$sid.jsonl" "$@"`,
    '',
  ];
  writeFileSync(path, script.join('\n'), { mode: 0o755 });
  return path;
}

type BSession = { app: string; engine: string; address: string; samples: string };
type Daemon = RemoteScene['b'];
type BStatus = { process: string; turn: unknown; engineSessionId: string | null };
const bStatusOf = (b: Daemon, app: string) => b.request<BStatus>('session.status', { appSessionId: app }).catch(() => null);
const bTurnOver = async (b: Daemon, app: string) => {
  const s = await bStatusOf(b, app);
  return s?.process === 'ready' && s.turn === null;
};

// One of B's sessions, its first turn over and its 300 deltas written, then listed through sminos.
async function startBSession(scene: RemoteScene, projectId: string, checkout: string, samplesDir: string, title: string): Promise<BSession> {
  const { b } = scene;
  const app = (await b.request<{ appSessionId: string }>('session.create', { projectId, location: null })).appSessionId;
  await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
  const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: prompt(1), display: prompt(1) }, options: {} });
  expect(started.status, `B's session ${title} starts without the trust question`).not.toBe('needs_trust');
  const engineOf = async () => (await bStatusOf(b, app))?.engineSessionId ?? null;
  await expect.poll(engineOf, { timeout: TURN_MS, message: `B's session ${title} names its engine session` }).not.toBeNull();
  const engine = (await engineOf())!;
  const samples = join(samplesDir, `${engine}.jsonl`);
  await expect.poll(() => writtenOf(samples).length, { timeout: TURN_MS, message: `B's session ${title}: its first turn's deltas in ${samples}\n${b.log().slice(-3000)}` }).toBe(BENCH.markersPerTurn);
  await expect.poll(() => bTurnOver(b, app), { timeout: TURN_MS, message: `B's session ${title}: its first turn over` }).toBe(true);
  await scene.sminos.list({ engine, app, owners: [scene.member], project: PROJECT, title, cwd: checkout });
  return { app, engine, address: addressOf(b.ref, app), samples };
}

// `count` turns of one of B's sessions, one after another, each written whole and over before the next.
async function writeTurns(b: Daemon, s: BSession, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const turn = lastTurn(writtenOf(s.samples)) + 1;
    await b.request('session.send', { appSessionId: s.app, content: prompt(turn) });
    await expect.poll(() => writtenOf(s.samples).filter((w) => w.turn === turn).length, { timeout: TURN_MS, intervals: [100], message: `B's session ${s.app}: turn ${turn}'s deltas written` }).toBe(BENCH.markersPerTurn);
    await expect.poll(() => bTurnOver(b, s.app), { timeout: TURN_MS, intervals: [100], message: `B's session ${s.app}: turn ${turn} over` }).toBe(true);
  }
}

const paneOf = (page: Page, index: number) => main(page).locator(`[data-pane="${index}"]`);
const paneText = (page: Page, index: number, timeout?: number) => paneOf(page, index).evaluate((el) => el.textContent ?? '', undefined, timeout === undefined ? {} : { timeout });
const turnMarkers = (turn: number) => Array.from({ length: BENCH.markersPerTurn }, (_, k) => markerOf(turn, k + 1).trim());

// B's first session in A's left pane and its second in the right, as a person puts two of another machine's sessions side
// by side (session tabs, 2026-12-22): a click goes to the first's own space, a ⌘-click opens the second there as a tab
// beside its chat, and the split moves the tab in front, the second, to a pane of its own (requests.spec.ts's way: the
// menu's pane.split).
async function openSideBySide(launch: MawsLaunch, ref: MachineRef, sessions: readonly BSession[]): Promise<void> {
  const { page } = launch;
  await showProjectList(page);
  const machineRow = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${ref}"]`);
  await expect(async () => {
    if ((await machineRow.getAttribute('aria-expanded')) !== 'true') await machineRow.locator('[data-project-line]').click();
    await expect(machineRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const rowOf = (s: BSession) => sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${s.address}"]`);
  const tabOf = (s: BSession) => mainTabById(page, `session:${s.address}`);
  const composerIn = (pane: number, s: BSession) => paneOf(page, pane).locator(`[data-composer="${s.address}"]`);
  // the rows' tabs, for a failure: whether the second went to a space of its own, or never opened
  const strips = async () => (await page.locator('[role="tablist"]').evaluateAll((lists) => lists.map((l) => `${l.getAttribute('aria-label')}: ${Array.from(l.querySelectorAll('[role="tab"]'), (t) => t.getAttribute('data-tab-id')).join(', ') || 'none'}`))).join('; ');
  const left = sessions[0]!;
  const right = sessions[1]!;
  for (const s of sessions) await expect(rowOf(s), `B's session ${s.app} is a row of A's sidebar`).toBeVisible({ timeout: 30_000 });
  await rowOf(left).click();
  await expect(composerIn(0, left), `B's session ${left.app} open in A's pane`).toBeVisible({ timeout: 30_000 });
  await rowOf(right).click({ modifiers: ['Meta'] });
  await expect(composerIn(0, right), `B's session ${right.app} open in A's pane`).toBeVisible({ timeout: 30_000 });
  await expect(tabOf(left), `B's session ${left.app}'s chat stays beside ${right.app}'s tab (the strips: ${await strips()})`).toBeVisible();
  await launch.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('pane.split')?.click());
  await expect(composerIn(1, right), `B's session ${right.app} in A's right pane after the split`).toBeVisible({ timeout: 30_000 });
  await expect(composerIn(0, left), `B's session ${left.app} still in A's left pane`).toBeVisible({ timeout: 30_000 });
}

// The last event of B's session, read on B once its turn is over: with nothing writing, it is the last event the launch's
// stream can deliver, so a stream delivered to its end holds its place as its cursor. Read from the status's last row
// back a little (a row may yield no event), paged to the end.
const HEAD_ROWS = 50;
async function bHead(b: Daemon, s: BSession): Promise<{ id: string; place: string }> {
  const status = await b.request<{ launchId: string; lastEventSeq: number }>('session.status', { appSessionId: s.app });
  let afterSeq = Math.max(0, status.lastEventSeq - HEAD_ROWS);
  let last: string | null = null;
  for (let pages = 0; pages < 20; pages += 1) {
    const read = await b.request<{ events: { id: string }[]; lastSeq: number; complete: boolean }>('session.events', { appSessionId: s.app, afterSeq, limit: null });
    last = read.events.map((e) => e.id).filter((id) => placeOfEvent(s.app, id) !== null).at(-1) ?? last;
    if (read.complete || read.lastSeq <= afterSeq) break;
    afterSeq = read.lastSeq;
  }
  const place = last === null ? null : placeOfEvent(s.app, last);
  if (last === null || place === null || !place.startsWith(`${status.launchId}:`)) throw new Error(`B's session ${s.app}: no last event of launch ${status.launchId} after row ${Math.max(0, status.lastEventSeq - HEAD_ROWS)} (last read: ${last ?? 'none'})`);
  return { id: last, place };
}

// A's renderer's last event of a launch of each of B's sessions (an id `<app>:<launch>:<seq>:<i>`, the only events a
// stream's cursor moves on), by its bare app id, kept from now on.
async function keepLastEvents(page: Page, machine: MachineRef): Promise<void> {
  await page.evaluate((on) => {
    const last: Record<string, string> = {};
    (window as unknown as { __lastEvent: Record<string, string> }).__lastEvent = last;
    window.maws.on('session.eventBatch', (batch, from) => {
      const { appSessionId, events } = batch as { appSessionId?: string; events?: { id?: unknown }[] };
      if (from !== on || typeof appSessionId !== 'string') return;
      for (const { id } of events ?? []) if (typeof id === 'string' && id.startsWith(`${appSessionId}:`) && /:\d+:\d+$/.test(id)) last[appSessionId] = id;
    });
    // RW5: a launch told in one says where it ends
    window.maws.on('session.opened', (told, from) => {
      const { appSessionId, opening } = told as { appSessionId?: string; opening?: { launchId: string; lastSeq: number; lastIdx?: number } | null };
      if (from === on && typeof appSessionId === 'string' && opening != null) last[appSessionId] = `${appSessionId}:${opening.launchId}:${opening.lastSeq}:${opening.lastIdx}`;
    });
  }, machine);
}
const lastEventOf = (page: Page, app: string) => page.evaluate((id) => (window as unknown as { __lastEvent?: Record<string, string> }).__lastEvent?.[id] ?? null, app);

type Bounded<T> = { done: boolean; last: T | null; error: string | null };
/**
 * Reads until `done` holds or `timeoutMs` has passed. Each read is itself cut at the time left (and given it, as `leftMs`,
 * for a read that takes a timeout of its own), and one that fails or is cut counts as not done, so whatever is missing
 * is a recorded miss, never the test's whole timeout. `last` is the last read that answered.
 */
async function within<T>(read: (leftMs: number) => T | Promise<T>, done: (value: T) => boolean, timeoutMs: number): Promise<Bounded<T>> {
  const end = Date.now() + timeoutMs;
  let last: T | null = null;
  let error: string | null = null;
  for (;;) {
    const left = end - Date.now();
    if (left <= 0) return { done: false, last, error };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await new Promise<T>((answer, fail) => {
        timer = setTimeout(() => fail(new Error(`no answer within ${left} ms`)), left);
        Promise.resolve()
          .then(() => read(left))
          .then(answer, fail);
      });
      last = value;
      error = null;
      if (done(value)) return { done: true, last, error };
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(0, end - Date.now()))));
  }
}

const READ_WITHIN_MS = 30_000; // each wait for what the logs and the panes should show after the restore

// The wake case's timeout, from its waits (Decision Log 37). Per carrier: the launch to the subscriptions answered and both panes
// shown, about 2 min; from the stall to the inject's earliest, INJECT_AFTER_STALL_MS (158 s; B's writes, 45 to 65 s, run
// inside it); the settle, at most QUIET_BUDGET_MS (180 s); the drawn wait, at most 3 s; the reads after the restore,
// five bounded waits of READ_WITHIN_MS (the link, the feed's last page, the two panes, the final reading: 150 s); the
// cleanup, about 10 s: 621 s in all. Two carriers, 1,242 s; the scene and B's two sessions before them, about 2 min;
// a margin of 5 min: 1,662 s, under 28 minutes, inside the group's 60 beside the first test's 20.
const WAKE_LAUNCH_MS = 2 * 60_000;
const WAKE_CLEANUP_MS = 10_000;
const WAKE_PER_CARRIER_MS = WAKE_LAUNCH_MS + INJECT_AFTER_STALL_MS + QUIET_BUDGET_MS + WAKE_CASE.restoreAfterMs.max + 5 * READ_WITHIN_MS + WAKE_CLEANUP_MS;
const WAKE_TIMEOUT_MS = 2 * 60_000 + CARRIERS.length * WAKE_PER_CARRIER_MS + 5 * 60_000;

test('a wake after a silent cut: every subscription answered within 1 s of the restore, one upgrade, nothing lost or repeated, per carrier', async () => {
  test.setTimeout(WAKE_TIMEOUT_MS);
  // Rule B's samples every 30 s from the start, printed as context: this case voids on its window reads alone
  const loads = [loadavg()[0]];
  const sampler = setInterval(() => loads.push(loadavg()[0]), 30_000);
  let terminalLoad: number | undefined;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rw-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-rwa-'));
  const checkout = join(root, 'b-checkout');
  mkdirSync(checkout);
  const samplesDir = join(root, 'b-samples');
  mkdirSync(samplesDir);
  const bBin = writeSessionLatencyEngine(join(root, 'b-engine'), samplesDir);
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  type CarrierRecord = WakeRecord & { linkBeforeWake: string; resumeWaitMs: number; settle: QuietAdmission; settleMs: number; loads: LoadRead[]; turns: { app: string; lastSeen: number; lastWritten: number }[] };
  const records: Partial<Record<Carrier, CarrierRecord>> = {};
  // each carrier's 1-minute load at the instants that bracket its timed windows (Decision Log 33 (c)), kept for a launch
  // whose evidence was unavailable too
  const windowLoads: Partial<Record<Carrier, LoadRead[]>> = {};
  const unavailable: Partial<Record<Carrier, string>> = {}; // a launch whose every final read of its evidence failed, and why
  const failures: string[] = [];
  try {
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, directPipe: true, b: { env: { MAWS_E2E_ENGINE_BIN: bBin }, prepare: trust(checkout) } });
    const { b } = scene;
    const direct = scene.aDirect!;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const sessions: BSession[] = [];
    for (const title of ['B’s first wake session', 'B’s second wake session']) sessions.push(await startBSession(scene, project.id, checkout, samplesDir, title));
    const expected = wakeSubscriptions(sessions.map((s) => s.app));
    const mainLog = () => readLogLines(MAIN_LOG(aUserData));
    const hostLog = join(b.userData, 'supervisor', 'host.log');

    for (const carrier of CARRIERS) {
      // both launches map B's address to the direct pipe: open for the direct launch, on hold for the relay's, so its
      // own direct race times out and the link comes up over the relay
      scene.aHub.restore();
      if (carrier === 'direct') direct.restore();
      else direct.hold();
      rmSync(join(aUserData, 'layout.json'), { force: true });
      a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(true), MAWS_MACHINE_NAME: 'A' } });
      const { page, launchedAt } = a;
      await keepLastEvents(page, b.ref); // before any tab of B's: no stream of B's runs yet

      // 1. Up over the carrier, both sessions open side by side and their histories shown to their last turns, and the
      //    all subscriptions answered since the launch
      await expect.poll(async () => {
        const m = await linkOf(page, b.ref);
        return m === undefined ? null : `${m.state}/${m.carrier ?? ''}`;
      }, { timeout: 60_000, message: `A's link to B comes up over ${carrier}` }).toBe(`up/${carrier}`);
      await expect.poll(async () => {
        const rows = (await raw<{ rows: { machine: string; session: string }[] }>(page, 'org.rows', undefined)).rows;
        return sessions.filter((s) => !rows.some((r) => r.machine === b.ref && r.session === s.app)).map((s) => s.app);
      }, { timeout: 60_000, message: "B's sessions are rows of A's (received: those that are not)" }).toEqual([]);
      await openSideBySide(a, b.ref, sessions);
      const seen = sessions.map((s) => lastTurn(writtenOf(s.samples)));
      for (const [i, s] of sessions.entries()) {
        const last = markerOf(seen[i]!, BENCH.markersPerTurn).trim();
        await expect.poll(async () => (await paneText(page, i)).includes(last), { timeout: 60_000, message: `A's pane ${i} shows B's session ${s.app} to its last turn (${last})` }).toBe(true);
      }
      await expect.poll(() => subscriptionMismatches(expected, subscriptionsIn(mainLog(), b.ref, launchedAt)), { timeout: READ_WITHIN_MS, message: `main.log's subbed lines since the launch give the link's expected subscriptions (received: what they lack)` }).toEqual([]);
      const ids = [...subscriptionsIn(mainLog(), b.ref, launchedAt).values()].map((held) => held.id);
      // The cursor each stream holds at the stall, established from B's side: both sessions are idle, so B's last event
      // is the last the stream can deliver, and A's renderer showing that very event received is A's sink holding it
      // (the link's cursor is the last event it delivered to the sink, src/main/machines/remote/subs.ts)
      const held: Record<string, string> = {};
      for (const s of sessions) {
        const head = await bHead(b, s);
        await expect.poll(async () => placeOfEvent(s.app, (await lastEventOf(page, s.app)) ?? ''), { timeout: READ_WITHIN_MS, message: `A's renderer received B's session ${s.app}'s last event, ${head.id}, before the stall` }).toBe(head.place);
        held[s.app] = head.place;
      }

      // 2. Both ways silent; each session writes its turns unseen, past the ring's first trim
      const stalledAt = Date.now();
      scene.aHub.stall();
      direct.stall();
      await Promise.all(sessions.map((s) => writeTurns(b, s, WAKE_CASE.turns)));
      // B past its resume window at the inject, the state an hour asleep leaves it in (Decision Log 37): B's endpoint
      // closes the stalled channel by its own silence check (the pipe keeps both sockets open, so A's close never reaches
      // it) and writes no line there, so the close is counted from the stall, then its interest's window and a margin
      const resumeWaitStarted = Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, stalledAt + INJECT_AFTER_STALL_MS - resumeWaitStarted)));
      const resumeWaitMs = Date.now() - resumeWaitStarted;
      // the pipes still stalled: the machine settled once (Decision Log 33 (b)), so the timed windows start at a settled
      // load whatever the scene's own setup cost; the link is down by now whatever the wait
      const settle = await quietWait();
      console.log(`[remote-wake] ${carrier}: the settle before the inject: ${settle.summary}`);
      const before = await linkOf(page, b.ref); // the link as the wake finds it
      const reads: LoadRead[] = [];
      windowLoads[carrier] = reads;
      const readLoad = (at: LoadInstant) => void reads.push({ at, load: +loadavg()[0]!.toFixed(2) });

      // 3. The hour asleep, through main's seam
      readLoad('inject');
      const injectedAt = Date.now();
      await a.app.evaluate((_electron, sleptMs) => {
        const seam = (globalThis as { __maws_wake?: { inject(ms: number): void } }).__maws_wake;
        if (seam === undefined) throw new Error('no wake seam in main (MAWS_E2E=1, unpackaged)');
        seam.inject(sleptMs);
      }, WAKE_CASE.sleptMs);

      // 4. After a drawn wait, the way back, at an instant the app is not told
      const { min, max } = WAKE_CASE.restoreAfterMs;
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, injectedAt + min + Math.round(Math.random() * (max - min)) - Date.now())));
      const restoredAt = Date.now();
      if (carrier === 'direct') direct.restore();
      else {
        scene.aHub.restore();
        direct.hold();
      }

      // 5. and 6. What main's log, B's logs, the pipes and the panes show; the hub restored, on the direct launch, once
      //    the link's lines are in, still inside the window
      await within(() => linkPending(mainLog(), b.ref, carrier, ids, restoredAt), (pending) => pending.length === 0, READ_WITHIN_MS);
      readLoad('last subbed');
      let hubRestoredAt = restoredAt;
      if (carrier === 'direct') {
        readLoad("hub's restore");
        hubRestoredAt = Date.now();
        scene.aHub.restore();
      }
      await within(() => lastPageIn(mainLog(), hubRestoredAt), (inside) => inside, READ_WITHIN_MS);
      readLoad('last page');
      const panes: string[] = [];
      for (const [i, s] of sessions.entries()) {
        const turn = lastTurn(writtenOf(s.samples));
        const markers = turnMarkers(turn);
        const pane = await within((left) => paneText(page, i, left), (text) => markers.every((marker) => text.includes(marker)), READ_WITHIN_MS);
        const off = pane.last === null ? null : markersNotOnce(pane.last, markers);
        if (off === null) panes.push(`${carrier}: A's pane ${i} (B's session ${s.app}) could not be read within ${READ_WITHIN_MS} ms: ${pane.error ?? 'no answer'}`);
        else if (off.length > 0) panes.push(`${carrier}: A's pane ${i} shows ${off.length} of the ${markers.length} markers of B's session ${s.app}'s turn ${turn} other than once: ${off.slice(0, 5).map((m) => `${m.marker} ×${m.count}`).join(', ')}${off.length > 5 ? ', …' : ''}`);
      }
      // the last read is the launch's record: its counts run to here
      const inputOf = () => ({
        carrier, ref: b.ref, expected, held, main: mainLog(), endpoint: parseLogText(b.log()), host: readLogLines(hostLog), launchedAt, stalledAt, injectedAt, restoredAt, hubRestoredAt,
        requests: { hub: scene!.aHub.requests(), direct: direct.requests() },
      });
      const final = await within(() => readWake(inputOf()), (wake) => wake.failures.length === 0, READ_WITHIN_MS);
      // the evidence the verdict takes is fixed here: a line that came after a bounded wait above gave up is still
      // inside a pair of reads
      readLoad('final');
      if (final.last === null) {
        unavailable[carrier] = final.error ?? 'no answer';
        failures.push(`${carrier}: main.log, B's logs or the pipes could not be read: ${unavailable[carrier]}`, ...panes);
        await a.cleanup();
        a = null;
        continue;
      }
      const { record, failures: read } = final.last;
      records[carrier] = { ...record, linkBeforeWake: before === undefined ? 'gone' : `${before.state}/${before.carrier ?? 'none'}`, resumeWaitMs, settle, settleMs: settle.waitedMs, loads: reads, turns: sessions.map((s, i) => ({ app: s.app, lastSeen: seen[i]!, lastWritten: lastTurn(writtenOf(s.samples)) })) };
      failures.push(...read, ...panes);
      await a.cleanup();
      a = null;
    }
  } finally {
    clearInterval(sampler);
    terminalLoad = loadavg()[0];
    await cleanupAll([() => a?.cleanup(), () => scene?.stop(), () => rmSync(aUserData, { recursive: true, force: true }), () => rmSync(root, { recursive: true, force: true })]);
  }

  // The void rule as built (Decision Log 33 (c)): each carrier's 1-minute load read at the inject, after the last subbed,
  // at the hub's restore where it comes later (the direct launch), after the feed's last page is in and after the final
  // reading, so no timed window and no line the verdict takes lies outside a pair of reads; a read of 5 or more voids the run, as the artifacts case voids a window. The
  // load at the case's start and end and Rule B's 30 s samples are printed as context and void nothing here.
  const verdict = wakeVerdict(CARRIERS.flatMap((c) => (records[c] === undefined ? [] : [records[c]!])), windowLoads, failures);
  const ruleB = ruleBContext(loads, terminalLoad ?? null);
  const startLoad = loads[0]!;
  const endLoad = terminalLoad ?? null;
  const loadText = (value: number | null) => (value === null ? 'not read' : value.toFixed(2));
  const readsText = (reads: readonly LoadRead[] | undefined) => (reads === undefined || reads.length === 0 ? 'none read' : reads.map((r) => `${r.load.toFixed(2)} (${r.at})`).join(', '));
  const lines = [
    `[remote-wake] the machine's 1-minute load (context): ${loadText(startLoad)} at the case's start, ${loadText(endLoad)} at its end; Rule B ${ruleB.length === 0 ? 'met' : `not met: ${ruleB.join('; ')}`}`,
    ...CARRIERS.flatMap((c) => (windowLoads[c] === undefined ? [] : [`[remote-wake] ${c}: the 1-minute load at its windows ${readsText(windowLoads[c])}`])),
    ...CARRIERS.flatMap((c) => (records[c] === undefined ? [] : [wakeTimingSummary(records[c]!, { resumeWaitMs: records[c]!.resumeWaitMs, settleMs: records[c]!.settleMs })])),
    ...CARRIERS.flatMap((c) => (records[c] !== undefined ? [wakeSummary(records[c]!)] : unavailable[c] !== undefined ? [unavailableSummary(c, unavailable[c]!)] : [])),
    `[remote-wake] void: ${verdict.void}, outside: ${verdict.outside}, pass: ${verdict.pass}`,
  ];
  const load = loadVerdict(loads, terminalLoad ?? null);
  const info = test.info();
  mkdirSync(info.project.outputDir, { recursive: true });
  writeFileSync(join(info.project.outputDir, 'remote-wake.json'), `${JSON.stringify({
    lines, mode: CHECK ? 'check' : 'perf', void: verdict.void, outside: verdict.outside, pass: verdict.pass, sha: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null,
    bounds: { linkWithinMs: WAKE_CASE.linkWithinMs, feedWithinMs: WAKE_CASE.feedWithinMs, voidLoad: VOID_LOAD },
    voidReasons: verdict.voidReasons, failures, boundMisses: verdict.boundMisses, outsideMisses: verdict.outsideMisses, outsideConditions: verdict.outsideConditions,
    load: { start: startLoad, end: endLoad, samples: loads, peak: load.peak, pair: load.pair, ruleB },
    direct: records.direct ?? null, relay: records.relay ?? null, unavailable,
  }, null, 2)}\n`);
  for (const line of lines) {
    console.log(line);
    info.annotations.push({ type: 'remote-wake', description: line });
  }
  if (CHECK) {
    // the functional check: every line and count there; the times recorded, never held
    expect(failures, 'every line and count the wake case reads, per carrier').toEqual([]);
    for (const line of [...verdict.voidReasons, ...verdict.boundMisses, ...verdict.outsideMisses]) console.log(`[remote-wake] (check, not held) ${line}`);
    return;
  }
  expect(verdict.void, `the wake case is void by load, not a bound miss: ${verdict.voidReasons.join('; ')}; rerun the group in a quiet window (no verdict)`).toBe(false);
  expect(failures, 'every line and count the wake case reads, per carrier').toEqual([]);
  expect(verdict.boundMisses, boundMissMessage(CARRIERS.flatMap((c) => (records[c] === undefined ? [] : [records[c]!])))).toEqual([]);
  expect(verdict.outsideMisses, `outside §F's conditions, neither a breach nor a pass of the bounds: a carrier whose wake met one of the conditions missed a bound (${verdict.outsideConditions.join('; ')}); no verdict`).toEqual([]);
});

// ---- While something large moves (RW7, contract X6) ----

const UNDER_BULK_MORE_MS = CHECK ? 400 : 100; // the bar is 100 ms; a hosted Mac's own swings are left out of the check
const BIG_FILE_BYTES = 3 * 1024 * 1024;

test('while a diff comes and an upload goes over a slow hub route, an act and a read take at most 100 ms more at the 95th percentile, and both still move (RW7)', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rb-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-rba-'));
  const checkout = join(root, 'b-checkout');
  const samples = join(root, 'samples');
  for (const dir of [checkout, samples]) mkdirSync(dir);
  execFileSync('git', ['init', '-q'], { cwd: checkout });
  writeFileSync(join(checkout, 'big.txt'), `${'x'.repeat(79)}\n`.repeat(BIG_FILE_BYTES / 80));
  const route = new NativeRoute('macos/relay/impaired'); // 10 Mbit/s and 100 ms more, each way
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { env: { MAWS_E2E_ENGINE_BIN: writeSessionLatencyEngine(join(root, 'b-engine'), samples) }, prepare: trust(checkout) } });
    const { b } = scene;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const { app } = await startBSession(scene, project.id, checkout, samples, 'B’s busy session');
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } });
    const { page } = a;
    await expect.poll(async () => (await linkOf(page, b.ref))?.state, { timeout: 60_000, message: 'A’s link to B comes up' }).toBe('up');
    await expect.poll(async () => (await raw<{ rows: { session: string }[] }>(page, 'org.rows', undefined)).rows.some((r) => r.session === app), { timeout: 60_000, message: 'B’s session is a row of A’s' }).toBe(true);

    // 20 of each, one after another, as the page asks them: a draft kept on B (an act) and a read of the session. The 95th percentile of each
    const pressed = () => page.evaluate(async ([ref, id]) => {
      const took: Record<string, number[]> = {};
      for (let i = 0; i < 20; i += 1) {
        for (const [name, input] of [['session.drafts.set', { appSessionId: id, draft: { doc: null, attachments: [], updatedAt: new Date().toISOString() } }], ['session.status', { appSessionId: id }]] as const) {
          const at = performance.now();
          const answer = await window.maws.invoke(name, input as never, ref);
          if (!answer.ok) throw new Error(`${name}: ${answer.error.code}`);
          (took[name] ??= []).push(performance.now() - at);
        }
      }
      return Object.values(took).map((of) => of.sort((x, y) => x - y)[Math.ceil(of.length * 0.95) - 1]);
    }, [b.ref, app] as const);
    const quiet = await pressed();
    await page.evaluate(([ref, id, directory, bytes]) => {
      const bulk = { diffs: 0, uploads: 0, over: false, failed: [] as string[] };
      (window as unknown as { __bulk: typeof bulk }).__bulk = bulk;
      const again = async (count: 'diffs' | 'uploads', ask: () => Promise<{ ok: boolean; value?: { status?: string }; error?: { code: string } }>) => {
        while (!bulk.over) {
          const answer = await ask();
          if (answer.ok && answer.value?.status !== 'refused') bulk[count] += 1;
          else {
            bulk.failed.push(`${count}: ${answer.error?.code ?? 'refused'}`);
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      };
      void again('diffs', () => window.maws.invoke('git.diff', { directory, scope: 'untracked', path: 'big.txt' } as never, { machine: ref, session: id } as never) as never);
      void again('uploads', () => window.maws.invoke('files.upload', { appSessionId: id, files: [{ name: 'big.bin', bytes }] } as never, ref) as never);
    }, [b.ref, app, checkout, Buffer.alloc(BIG_FILE_BYTES, 7).toString('base64')] as const);
    await page.waitForTimeout(3_000);
    const loaded = await pressed();
    const bulk = () => page.evaluate(() => (window as unknown as { __bulk: { diffs: number; uploads: number; failed: string[] } }).__bulk);
    await expect.poll(async () => Math.min((await bulk()).diffs, (await bulk()).uploads), { timeout: 60_000, message: 'a diff and an upload finished' }).toBeGreaterThan(0);
    expect((await bulk()).failed, 'nothing large failed').toEqual([]);
    await page.evaluate(() => void ((window as unknown as { __bulk: { over: boolean } }).__bulk.over = true));
    const line = `under bulk over a slow hub route, at the 95th percentile: an act ${loaded[0].toFixed(0)} ms (${quiet[0].toFixed(0)} quiet), a read ${loaded[1].toFixed(0)} ms (${quiet[1].toFixed(0)} quiet)`;
    console.log(line);
    test.info().annotations.push({ type: 'remote-latency', description: line });
    expect(Math.max(...loaded.map((ms, i) => ms - quiet[i])), line).toBeLessThanOrEqual(UNDER_BULK_MORE_MS);
  } finally {
    await cleanupAll([() => a?.cleanup(), () => scene?.stop(), () => rmSync(aUserData, { recursive: true, force: true }), () => rmSync(root, { recursive: true, force: true })]);
  }
});

test('over a slow hub route a key in a terminal of a folder with no chat comes back as one in a session’s terminal there, and at most 100 ms later at the 95th percentile beside a page that pours through B’s port, or a diff (RW9 F5)', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rb-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-rba-'));
  const checkout = join(root, 'b-checkout');
  const samples = join(root, 'samples');
  for (const dir of [checkout, samples]) mkdirSync(dir);
  execFileSync('git', ['init', '-q'], { cwd: checkout });
  writeFileSync(join(checkout, 'big.txt'), `${'x'.repeat(79)}\n`.repeat(BIG_FILE_BYTES / 80));
  const server = createServer((_request, response) => response.end(Buffer.alloc(BIG_FILE_BYTES, 7))); // B's loopback is this Mac's
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const route = new NativeRoute('macos/relay/impaired');
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { env: { MAWS_E2E_ENGINE_BIN: writeSessionLatencyEngine(join(root, 'b-engine'), samples) }, prepare: trust(checkout) } });
    const { b } = scene;
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const { app } = await startBSession(scene, project.id, checkout, samples, 'B’s session with a terminal');
    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(false), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
    const { page } = a;
    await expect.poll(async () => (await linkOf(page, b.ref))?.state, { timeout: 60_000, message: 'A’s link to B comes up' }).toBe('up');
    await expect.poll(async () => (await raw<{ rows: { session: string }[] }>(page, 'org.rows', undefined)).rows.some((r) => r.session === app), { timeout: 60_000, message: 'B’s session is a row of A’s' }).toBe(true);

    const { localPort } = await raw<{ localPort: number }>(page, 'remote.forward.open', { machine: b.ref, port });
    const pour = () => a!.app.evaluate(async (_electron, [url, size]) => {
      const response = await fetch(url);
      if (!response.ok || (await response.arrayBuffer()).byteLength !== size) throw new Error('incomplete forwarded page');
    }, [`http://127.0.0.1:${localPort}/`, BIG_FILE_BYTES] as const);
    const diff = () => page.evaluate(async ([ref, id, directory, size]) => {
      const result = await window.maws.invoke('git.diff', { directory, scope: 'untracked', path: 'big.txt' }, { machine: ref, session: id } as never);
      if (!result.ok) throw new Error(`git.diff: ${result.error.code}`);
      if (result.value.patch.length < size || result.value.files[0]?.path !== 'big.txt') throw new Error('incomplete big.txt diff');
    }, [b.ref, app, checkout, BIG_FILE_BYTES] as const);

    // Run each terminal's three cells in view. A raw spawn/attach alone has no xterm to draw the echo.
    const measure = async (session: string | null) => {
      await openSurface(page, 'Terminal');
      const terminal = await shownTerminal(page);
      const screen = surface(page, 'terminal').locator(`[data-terminal-id="${terminal}"] .xterm-screen`);
      await expect.poll(async () => (await terminalRows(page, terminal)).some((row) => row.trim() !== ''), { timeout: 60_000, message: 'the remote shell draws its prompt' }).toBe(true);
      // Nothing writes after READY: except the tty's own echo. Hide the cursor so its motion cannot pass the pixel check.
      await typeInTerminal(page, terminal, "stty echo && printf '\\033[2J\\033[H\\033[?25lREADY:' && cat > /dev/null");
      let expected = 'READY:';
      await expect.poll(async () => (await terminalRows(page, terminal)).join('').endsWith(expected), { timeout: 30_000, message: 'the tty is echoing' }).toBe(true);
      expect(await screen.evaluate(frameProof), 'the terminal is in view').toBe(true);
      type Pty = { ptyId: string; appSessionId: string | null; cwd: string; alive: boolean; cols: number; rows: number };
      const shells = (await b.request<{ ptys: Pty[] }>('pty.all')).ptys.filter((pty) => pty.alive && pty.appSessionId === session && pty.cwd === checkout);
      expect(shells, 'the one matching shell on B').toHaveLength(1);
      const { ptyId, cols, rows } = shells[0]!;

      // Observe the real input path. The renderer bridge is frozen, so tap its unmodified handler in main, as in plugins-live.
      const writes = await a!.app.evaluateHandle(({ ipcMain }, [ref, id]) => {
        type Handler = (event: unknown, input: { ptyId: string; data: string }, machine: string) => Promise<{ ok: boolean; error?: { code: string } }>;
        const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
        const channel = 'maws:cmd:pty.write';
        const write = handlers.get(channel);
        if (!write) throw new Error('missing pty.write handler');
        const answers: Promise<string>[] = [];
        handlers.set(channel, (event, input, machine) => {
          const answer = write(event, input, machine);
          if (machine === ref && input.ptyId === id) answers.push(answer.then((result) => result.ok ? input.data : `refused: ${result.error?.code}`));
          return answer;
        });
        return { take: () => Promise.all(answers.splice(0)), close: () => void handlers.set(channel, write) };
      }, [b.ref, ptyId] as const);

      const keys = async () => {
        const took: number[] = [];
        await screen.locator('textarea').focus();
        let previous = await screen.screenshot();
        for (let i = 0; i < 48; i++) {
          const key = String.fromCharCode(97 + (i % 26));
          expected += key;
          // Both timestamps are in the renderer. xterm's buffer is ahead of its drawing; watch the draw itself,
          // not a future frame of an unchanged element. Neither the IPC answer nor the screenshot stops the clock.
          const echo = await screen.evaluateHandle((el, [ref, id, tid, key, text, cols, rows]) => {
            const { __maws_terminals } = window as unknown as { __maws_terminals: { lines(id: string): string[] | null } };
            let start: number | null = null;
            let echoed = false;
            let elapsed: number | null = null;
            const press = (event: KeyboardEvent) => {
              if (event.key === key && event.target === el.querySelector('textarea')) start = performance.now();
            };
            document.addEventListener('keydown', press, true);
            const off = window.maws.on('pty.data', (event, from) => {
              if (start !== null && from === ref && event.ptyId === id && event.data.includes(key.charCodeAt(0))) echoed = true;
            });
            const gl = Array.from(el.querySelectorAll('canvas'), (canvas) => canvas.getContext('webgl2')).find((context) => context !== null);
            const dom = el.querySelector('.xterm-rows');
            const drawn = () => {
              if (!echoed || start === null || elapsed !== null || !__maws_terminals.lines(tid)?.join('').endsWith(text)) return;
              const box = el.getBoundingClientRect();
              if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) return;
              if (gl) {
                // xterm's WebGL buffer is discarded on presentation. Read the newly occupied cell in the
                // draw's microtask, after the glyph pass and before compositing. The keys are all single-cell ASCII.
                const w = Math.round(gl.drawingBufferWidth / cols);
                const h = Math.round(gl.drawingBufferHeight / rows);
                const n = text.length - 1;
                const pixels = new Uint8Array(w * h * 4);
                gl.readPixels(n % cols * w, gl.drawingBufferHeight - (Math.floor(n / cols) + 1) * h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                if (!pixels.some((v, i) => Math.abs(v - pixels[i % 4]!) > 32)) return;
              } else if (!dom?.textContent?.replace(/\s/g, '').endsWith(text)) return;
              elapsed = performance.now() - start;
            };
            const draw = gl?.drawElementsInstanced;
            if (gl && draw) gl.drawElementsInstanced = (...args) => {
              draw.apply(gl, args);
              if (echoed) queueMicrotask(drawn);
            };
            const changes = new MutationObserver(drawn);
            if (dom) changes.observe(dom, { childList: true, subtree: true });
            return {
              async time() {
                const until = performance.now() + 30_000;
                while (elapsed === null) {
                  if (performance.now() > until) throw new Error(`missing ${start === null ? 'keydown' : !echoed ? 'PTY echo' : gl ? 'WebGL draw' : 'DOM draw'} for key ${key}`);
                  await new Promise((done) => setTimeout(done, 10));
                }
                return elapsed;
              },
              close() {
                document.removeEventListener('keydown', press, true);
                off();
                changes.disconnect();
                if (gl && draw) gl.drawElementsInstanced = draw;
              },
            };
          }, [b.ref, ptyId, terminal, key, expected, cols, rows] as const);
          try {
            await page.keyboard.press(key);
            took.push(await echo.evaluate((probe) => probe.time()));
            expect(await writes.evaluate((tap) => tap.take()), 'one successful write of the pressed key').toEqual([key]);
          } finally {
            await echo.evaluate((probe) => probe.close());
            await echo.dispose();
          }
          // Check the presented pixels off the clock as well, including on xterm's DOM fallback.
          const drawn = await screen.screenshot();
          expect(drawn.equals(previous), `key ${i + 1} changed the screen`).toBe(false);
          previous = drawn;
          await page.waitForTimeout(20);
        }
        took.sort((x, y) => x - y);
        return [took[24]!, took[45]!] as const;
      };

      // Count whole transfers during the keys, not just at warm-up or after the sample. Drain the last before changing load.
      const loaded = async (name: string, move: () => Promise<void>) => {
        let over = false;
        let done = 0;
        const pumping = (async () => {
          while (!over) {
            await move();
            done++;
          }
        })().catch((error: unknown) => error);
        try {
          await page.waitForTimeout(3_000);
          const before = done;
          const times = await keys();
          expect(done - before, `${name} completed while typing`).toBeGreaterThan(0);
          if (name === 'port') expect(done, 'the page poured more than once').toBeGreaterThan(1);
          return times;
        } finally {
          over = true;
          expect(await pumping, `${name} transfers succeeded`).toBeUndefined();
        }
      };
      try {
        return { quiet: await keys(), port: await loaded('port', pour), diff: await loaded('diff', diff) };
      } finally {
        await writes.evaluate((tap) => tap.close());
        await writes.dispose();
      }
    };

    await newChatInNoProject(page);
    await chooseMachine(page, B_NAME);
    await projectChip(page, null).click();
    await placeItem(page, 'b-checkout').first().click({ timeout: 30_000 });
    await expect(main(page).locator('[data-place-line="here"]')).toBeVisible({ timeout: 30_000 });
    const folder = await measure(null);

    await showProjectList(page);
    const machine = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
    if ((await machine.getAttribute('aria-expanded')) !== 'true') await machine.locator('[data-project-line]').click();
    await openFolds(page, machine);
    const address = addressOf(b.ref, app);
    await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${address}"]`).click({ timeout: 30_000 });
    await expect(main(page).locator(`[data-composer="${address}"]`)).toBeVisible({ timeout: 30_000 });
    const session = await measure(app);

    const words = (['quiet', 'port', 'diff'] as const).map((cell) => `${cell}: folder ${folder[cell].map((ms) => ms.toFixed(0)).join(' / ')}, session ${session[cell].map((ms) => ms.toFixed(0)).join(' / ')}`);
    const line = `keydown to xterm drawing the echo over a slow hub route, median / 95th percentile ms: ${words.join('; ')}`;
    console.log(line);
    test.info().annotations.push({ type: 'remote-latency', description: line });
    for (const [name, times] of Object.entries({ folder, session })) {
      for (const cell of ['port', 'diff'] as const) expect(times[cell][1] - times.quiet[1], `${name} ${cell}: ${line}`).toBeLessThanOrEqual(UNDER_BULK_MORE_MS);
    }
  } finally {
    await cleanupAll([() => a?.cleanup(), () => scene?.stop(), () => server.close(), () => rmSync(aUserData, { recursive: true, force: true }), () => rmSync(root, { recursive: true, force: true })]);
  }
});

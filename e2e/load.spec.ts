// The load scene (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1; Interfaces §B): the owner's
// supervising load built on the stub engine, in two forms from this one file, and the diagnostics.
//
//   e2e:load-counts   the counted scene: `settle` and a minute of each window it counts; asserts every validity check,
//                     LOAD_COUNT_BUDGET and the git status pass (test/support/load.ts), never a time. A macOS lane only, never Linux: there
//                     the watch tree prunes and a hidden window is not macOS's, so its git and hidden-window counts
//                     would be another product's. After them, one more launch with the transcript index's shadow
//                     check on (e2e/support/load-shadow.ts, its spec's acceptance 13; at Stage 2 with a session read from
//                     disk among its tabs, shown and paged): asserts no difference was counted,
//                     that some reads were compared (shadow.json) and that the older page after the wake and the one
//                     after the eviction rebuild each matched, and that its eviction switch back (IX-24's seam) was a
//                     rebuild caused by eviction that read through, its readThroughMs and bytesRead printed.
//   e2e:load          the measured scene once (about 28 minutes), recording the sampled metrics; asserts validity only.
//   e2e:load-stress   the same at 20 sessions and 10 tabs (Landing 3).
//   e2e:load-ab       base, tested, base over the whole measured scene, the base the peer build (MAWS_E2E_PEER_ROOT,
//                     built from the commit `--peer-exact` names, which may be the tested commit itself for an A/B/A of a
//                     build against itself, DL-67), the tested arm this checkout, or the pinned product's
//                     own build when MAWS_LOAD_HEAD_PRODUCT names one, every arm without the probe, so the comparison
//                     stands on outside readings (probeOffReason, DL-54); -idle and -stream record `settle` and the idle or the stream windows,
//                     to repeat a flagged window, playing the windows before them unrecorded so the scene has aged as it
//                     had in the whole scene.
//   e2e:load-diag     the diagnostics, replays outside every compared window (e2e/support/load-diag.ts); with
//                     MAWS_LOAD_DIAG_ONLY=terminals also in its script, only what unshown terminal tabs cost, in launches
//                     of its own (e2e/support/load-terminals.ts, MAWS #1049; about 20 minutes), which the whole set never
//                     takes.
//
// Output (test-results/load/): samples.jsonl, summary.json (the contract of Interfaces §B), counts.json (the counted
// readings by window, for the commit that records a ceiling, and the statuses each window's idle sessions were sent, with
// what moved in each), kept/ (the counted launches' probe lines, load-keep.ts), diag/*.json. `node scripts/load-compare.mjs
// test-results/load/summary.json` prints the table; this spec prints it too. Heap snapshots and CPU profiles are reduced
// to summaries in this process and deleted before anything is uploaded (DL-12).
//
// A measured group (MEASURED_E2E) but e2e:load-counts. Every group but e2e:load-diag runs in the foreground at 1728×1080:
// a covered window throttles and reports no frames. The stub engine spends nothing and touches no keychain.
//
// The machine's other work (DL-65): an A/B/A's arm waits for quiet before it launches and before its build, and retakes a
// loud stream.burst once, within the 20 minutes its timeout carries; a single run has no such spare, and a window there
// that other work voids is run again, as before. summary.json records each wait in which other work was over the limit,
// and each take set aside.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { lines } from '../scripts/load-compare.mjs';
import { LOAD_BASELINE, baselineSpreads, budgetCheck, gitPassCheck, gitStatusCheck, loadConfig, probeOffReason, productRefusal, statusLine, testMinutes, waitsForQuiet, type Arm, type LoadSummary, type StatusSent } from '../test/support/load';
import { runDiagnostics } from './support/load-diag';
import { runArm } from './support/load-arm';
import { keepSceneLines } from './support/load-keep';
import { shadowLaunch, type ShadowReading } from './support/load-shadow';
import { runTerminals } from './support/load-terminals';
import { gitIn, headCommit, headTree, makeCheckout, prepareProduct, removeCheckout, removeProduct, resetCheckout } from './support/load-scratch';
import { startLoadPages } from './support/load-pages';
import { startMachineMeter } from './support/load-sampler';

// One mode, validated once: loadConfig refuses two mode switches, so each switch below is the config's mode, and how a
// run executes and how it is judged both follow it. The switches are read in this form because the gate's plan test
// finds a measured spec's gate by it (.github/scripts/gate-plan.test.mjs).
const config = loadConfig(process.env);
const counted = process.env.MAWS_LOAD_COUNTS === '1';
const measured = process.env.MAWS_LOAD_PERF === '1';
const diag = process.env.MAWS_LOAD_DIAG === '1';
if ((counted ? 'counted' : measured ? 'measured' : diag ? 'diag' : null) !== config.mode) throw new Error(`the load switches and the config disagree (${String(config.mode)})`);
// Each arm's windows and 8 minutes of setup, and 10 more; an A/B/A's 20 more, pinned or not: a pinned product's own build,
// or the waits and retakes for the machine's other work (testMinutes, DL-65); the counted scene's 15 more for the
// transcript index's shadow launch after its windows (the load built again, a read through, a release)
const shadowMinutes = counted ? 15 : 0;
test.describe.configure({ timeout: (diag ? (config.diagOnly === 'terminals' ? 45 : 90) : testMinutes(config) + shadowMinutes) * 60_000 });

test('the load scene: every arm proves its workload, then its numbers', async () => {
  test.skip(!counted && !measured, 'the load scene runs under pnpm e2e:load-counts (MAWS_LOAD_COUNTS=1) or a measured group (MAWS_LOAD_PERF=1)');
  if (config.ab && config.peerRoot === null) throw new Error('an A/B/A needs the peer build (MAWS_E2E_PEER_ROOT): run it through scripts/ci-gate.sh with --peer-exact <base>');

  const out = join(test.info().project.outputDir, 'load');
  mkdirSync(out, { recursive: true });
  // DL-65: an A/B/A's arms wait for quiet within what the deadline leaves; the meter reads the machine before a launch. A
  // single run starts none, and its arm takes the path it always took (waitsForQuiet).
  const deadline = Date.now() + test.info().timeout;
  const meter = waitsForQuiet(config) ? startMachineMeter() : null;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-load-')));
  const checkout = makeCheckout(root);
  const pages = await startLoadPages();
  const driver = headCommit();
  // A pinned product (Landing 1's retrospective comparison, Design §1): the tested arm runs that commit's own build,
  // apart from the driver, so the product is exactly the pinned one whatever the driver's own src/ holds.
  const pinned = config.ab ? config.headProduct : null;
  const productRoot = pinned === null ? null : join(root, 'product');
  const arms: Arm[] = [];
  const host: LoadSummary['host'] = [];
  const counts: Record<string, Record<string, number | null>>[] = [];
  const statuses: Record<string, StatusSent[]>[] = [];
  let shadow: ShadowReading | null = null;
  try {
    if (pinned !== null) {
      const refusal = (await prepareProduct(pinned, productRoot!)) ?? productRefusal(pinned, gitIn(productRoot!));
      if (refusal !== null) throw new Error(refusal);
    }
    const base = () => ({ build: 'base' as const, root: config.peerRoot!, product: headCommit(config.peerRoot!), tree: headTree(config.peerRoot!) });
    const head = { build: 'head' as const, ...(productRoot === null ? {} : { root: productRoot }), product: pinned ?? driver, tree: productRoot === null ? headTree() : headTree(productRoot) };
    const builds: { build: Arm['build']; root?: string; product: string; tree: string }[] = config.ab ? [base(), head, base()] : [head];
    for (const [order, b] of builds.entries()) {
      if (order > 0) resetCheckout(checkout);
      // an A/B/A runs no arm with the probe; a single run keeps it (DL-54)
      const probeOff = probeOffReason(config);
      // the wait before the launch reads the machine from here on: the last arm's close, the reset and a pinned build are
      // the instrument's own work, not other work (DL-65)
      const quiet = meter === null ? {} : { quiet: { deadline, armsAfter: builds.length - 1 - order, meter: meter.samples, since: Date.now() } };
      const result = await runArm({ config, order, build: b.build, product: b.product, tree: b.tree, driver, buildRoot: b.root, ...(probeOff === null ? {} : { probeOff }), root, checkout, pages, out, ...quiet });
      arms.push(result.arm);
      host.push(...result.host);
      counts.push(result.readings);
      statuses.push(result.statuses);
    }
    // the transcript index's shadow (its spec, Design §9): a launch of its own after the counted windows, so nothing
    // counted above ran with the check's second answer
    if (counted) {
      resetCheckout(checkout);
      shadow = await shadowLaunch({ config, root, checkout, pages, samples: join(out, 'samples-shadow.jsonl') });
      const { eventFollow, ...reading } = shadow;
      writeFileSync(join(out, 'shadow.json'), `${JSON.stringify({ driver, ...reading }, null, 2)}\n`);
      // IX-31's step on this path, in a file of its own (load-diag's followRelease.json carries the measured one)
      writeFileSync(join(out, 'eventFollow.json'), `${JSON.stringify({ driver, ...eventFollow }, null, 2)}\n`);
    }
  } finally {
    meter?.stop();
    await pages.close();
    removeCheckout(checkout);
    if (productRoot !== null) removeProduct(productRoot);
    if (counted) keepSceneLines(root, out); // a miss, or a launch that ended early, is read from its probe lines
    rmSync(root, { recursive: true, force: true });
  }

  const spreads = baselineSpreads(LOAD_BASELINE);
  const summary: LoadSummary = {
    variant: { sessions: config.sessions, tabs: config.tabs, profile: 1, build: 'harness' },
    arms,
    host,
    baseline: 'pending' in LOAD_BASELINE ? null : { commit: LOAD_BASELINE.commit, spreads },
  };
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(out, 'counts.json'), `${JSON.stringify({ driver, readings: counts, statuses }, null, 2)}\n`);
  for (const line of lines(summary)) console.log(line);

  for (const arm of arms) expect(arm.validity.filter((v) => !v.ok), `arm ${arm.order} (${arm.build}) ran the workload`).toEqual([]);
  if (counted) {
    // acceptance 13 first, so a counted bound's miss never hides it: the index answered every compared read as the log
    // did, and the comparison was not an empty one
    console.log(`load-counts: shadow ${JSON.stringify(shadow)}`);
    expect.soft(shadow!.counters.shadowDiff, 'the shadow launch counted no difference between the index and the log').toBe(0);
    expect.soft(shadow!.counters.shadowChecks, 'the shadow launch compared reads').toBeGreaterThan(0);
    // the comparison crossed a dormancy and a wake: the first release kept the index, the switch back woke it without a
    // rebuild, and a page was compared after the wake
    expect.soft(shadow!.release.dormant, 'the shadow launch\'s first release kept the index dormant').toBe(true);
    expect.soft(['hit', 'caught-up'], 'the shadow launch\'s first switch back woke the dormant index').toContain(shadow!.back.how);
    expect.soft(shadow!.olderPages.after, 'the shadow launch read an older page after the wake').toBeGreaterThan(0);
    // and that page itself was compared and matched (the panel's gap-sweep#5): the launch's counts alone could be met by
    // earlier reads while this one was skipped
    expect.soft(shadow!.afterWakeShadow[0], 'the older page read after the wake was compared in shadow and matched').toBe('match');
    // the eviction seam's first run in the real app (IX-24), before a measured one: its timing is for the record only
    const evicted = shadow!.evicted;
    console.log(`load-counts: shadow eviction: readThroughMs ${evicted.back?.ms ?? 'none'}, bytesRead ${evicted.back?.bytesRead ?? 'none'} (recorded, not bounded: hosted timing is no figure)`);
    expect.soft(evicted.dormant, 'the shadow launch\'s second release kept the index dormant, for the eviction seam to drop').toBe(true);
    expect.soft(evicted.back === null ? null : `${evicted.back.how} (${evicted.back.cause ?? 'no cause'})`, 'the switch back after the eviction seam was a rebuild caused by eviction').toBe('rebuild (eviction)');
    expect.soft(evicted.olderPages, 'the rebuilt follow read through and answered an older page').toBeGreaterThan(0);
    expect.soft(evicted.shadow[0], 'the older page read after the eviction rebuild was compared in shadow and matched').toBe('match');
    // Stage 2 (M4): a session read from disk, whose follow sends events from an index, shown and paged: its newest window
    // and its first older page compared and matched (its sends are compared too, in the launch's counts above)
    const disk = shadow!.disk;
    expect.soft(disk.firstReads.at(-1), 'the session read from disk: its complete newest window was compared in shadow and matched').toBe('match');
    expect.soft(disk.olderPages, 'the session read from disk answered an older page').toBeGreaterThan(0);
    expect.soft(disk.shadow[0], 'the session read from disk: its first older page was compared in shadow and matched').toBe('match');
    // IX-31's step, proven here before load-diag's measured run depends on it: a session read from disk in a folder of its
    // own, its tab opened and timed in the page to its following, then closed (timing recorded, not bounded)
    const eventFollow = shadow!.eventFollow;
    console.log(`load-counts: shadow eventFollow ${JSON.stringify(eventFollow)}`);
    expect.soft('error' in eventFollow ? eventFollow.error : null, "IX-31's step opened the disk session and recorded its event follow's first read").toBeNull();
    if (!('error' in eventFollow)) expect.soft(eventFollow.median.clickToFollowingMs, "IX-31's open was timed in the page, from its click to its following").not.toBeNull();
    for (const status of statuses[0]!.idle ?? []) console.log(`load-counts: a status in idle: ${statusLine(status)}`);
    const check = budgetCheck(counts[0]!);
    for (const line of [...check.pending, ...check.reached, ...check.reported]) console.log(`load-counts: ${line}`);
    expect(check.misses, 'the counted bounds').toEqual([]);
    expect(gitPassCheck(counts[0]!), 'git runs only as whole status passes').toEqual([]);
    // perf-under-load M19 (DL-53): git status at most once a minute per shown root, or #908's once per 5 s once mawsd
    // logged a missed file event; each window says which bound it was held to and why
    const status = gitStatusCheck(counts[0]!);
    for (const line of status.report) console.log(`load-counts: ${line}`);
    expect(status.misses, 'git status follows what is shown and whether a file event was missed').toEqual([]);
  }
});

test('the load diagnostics: replays outside every compared window', async () => {
  test.skip(!diag, 'the diagnostics run under pnpm e2e:load-diag (MAWS_LOAD_DIAG=1)');
  const out = join(test.info().project.outputDir, 'load', 'diag');
  mkdirSync(out, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-load-diag-')));
  const checkout = makeCheckout(root);
  const pages = await startLoadPages();
  try {
    await (config.diagOnly === 'terminals' ? runTerminals : runDiagnostics)({ config, root, checkout, pages, out, driver: headCommit() });
  } finally {
    await pages.close();
    removeCheckout(checkout);
    keepSceneLines(root, out); // each launch's probe lines and daemon logs, before the root goes (load-keep.ts)
    rmSync(root, { recursive: true, force: true });
  }
});

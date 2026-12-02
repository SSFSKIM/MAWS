// The load scene (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1; Interfaces §B): the owner's
// supervising load built on the stub engine, in two forms from this one file, and the diagnostics.
//
//   e2e:load-counts   the counted scene: `settle` and a minute of each window it counts; asserts every validity check
//                     and LOAD_COUNT_BUDGET (test/support/load.ts), never a time. A macOS lane only, never Linux: there
//                     the watch tree prunes and a hidden window is not macOS's, so its git and hidden-window counts
//                     would be another product's.
//   e2e:load          the measured scene once (about 28 minutes), recording the sampled metrics; asserts validity only.
//   e2e:load-stress   the same at 20 sessions and 10 tabs (Landing 3).
//   e2e:load-ab       base, tested, base over the whole measured scene, the base the peer build (MAWS_E2E_PEER_ROOT,
//                     built from the commit `--peer-exact` names); -idle and -stream over `settle` and the idle or the
//                     stream windows, to repeat a flagged window.
//   e2e:load-diag     the diagnostics, replays outside every compared window (e2e/support/load-diag.ts).
//
// Output (test-results/load/): samples.jsonl, summary.json (the contract of Interfaces §B), counts.json (the counted
// readings by window, for the commit that records a ceiling), diag/*.json. `node scripts/load-compare.mjs
// test-results/load/summary.json` prints the table; this spec prints it too. Heap snapshots and CPU profiles are reduced
// to summaries in this process and deleted before anything is uploaded (DL-12).
//
// A measured group (MEASURED_E2E) but e2e:load-counts. Every group but e2e:load-diag runs in the foreground at 1728×1080:
// a covered window throttles and reports no frames. The stub engine spends nothing and touches no keychain.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { lines } from '../scripts/load-compare.mjs';
import { LOAD_BASELINE, baselineSpreads, budgetCheck, productRefusal, type Arm, type LoadSummary } from '../test/support/load';
import { runDiagnostics } from './support/load-diag';
import { runArm } from './support/load-scene';
import { gitHere, headCommit, loadConfig, makeCheckout, removeCheckout, resetCheckout } from './support/load-scratch';
import { startLoadPages } from './support/load-pages';
import { execFileSync } from 'node:child_process';

const config = loadConfig();
const counted = process.env.MAWS_LOAD_COUNTS === '1';
const measured = process.env.MAWS_LOAD_PERF === '1';
const diag = process.env.MAWS_LOAD_DIAG === '1';
const armMinutes = config.windows.reduce((sum, w) => sum + w.seconds, 0) / 60 + 8; // the windows and the load's setup
test.describe.configure({ timeout: (diag ? 90 : armMinutes * (config.ab ? 3 : 1) + 10) * 60_000 });

test('the load scene: every arm proves its workload, then its numbers', async () => {
  test.skip(!counted && !measured, 'the load scene runs under pnpm e2e:load-counts (MAWS_LOAD_COUNTS=1) or a measured group (MAWS_LOAD_PERF=1)');
  if (config.ab && config.peerRoot === null) throw new Error('an A/B/A needs the peer build (MAWS_E2E_PEER_ROOT): run it through scripts/ci-gate.sh with --peer-exact <base>');
  const refusal = config.ab ? productRefusal(config.headProduct ?? undefined, gitHere) : null;
  if (refusal !== null) throw new Error(refusal);

  const out = join(test.info().project.outputDir, 'load');
  mkdirSync(out, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-load-')));
  const checkout = makeCheckout(root);
  const pages = await startLoadPages();
  const driver = headCommit();
  const builds: { build: Arm['build']; root?: string; product: string }[] = config.ab
    ? [
        { build: 'base', root: config.peerRoot!, product: execFileSync('git', ['-C', config.peerRoot!, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() },
        { build: 'head', product: config.headProduct ?? driver },
        { build: 'base', root: config.peerRoot!, product: execFileSync('git', ['-C', config.peerRoot!, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() },
      ]
    : [{ build: 'head', product: config.headProduct ?? driver }];
  const arms: Arm[] = [];
  const host: LoadSummary['host'] = [];
  const counts: Record<string, Record<string, number | null>>[] = [];
  try {
    for (const [order, b] of builds.entries()) {
      if (order > 0) resetCheckout(checkout);
      const result = await runArm({ config, order, build: b.build, product: b.product, driver, buildRoot: b.root, root, checkout, pages, out });
      arms.push(result.arm);
      host.push(...result.host);
      counts.push(result.readings);
    }
  } finally {
    await pages.close();
    removeCheckout(checkout);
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
  writeFileSync(join(out, 'counts.json'), `${JSON.stringify({ driver, readings: counts }, null, 2)}\n`);
  for (const line of lines(summary)) console.log(line);

  for (const arm of arms) expect(arm.validity.filter((v) => !v.ok), `arm ${arm.order} (${arm.build}) ran the workload`).toEqual([]);
  if (counted) {
    const check = budgetCheck(counts[0]!);
    for (const line of [...check.pending, ...check.reached]) console.log(`load-counts: ${line}`);
    expect(check.misses, 'the counted bounds').toEqual([]);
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
    await runDiagnostics({ config, root, checkout, pages, out, driver: headCommit() });
  } finally {
    await pages.close();
    removeCheckout(checkout);
    rmSync(root, { recursive: true, force: true });
  }
});

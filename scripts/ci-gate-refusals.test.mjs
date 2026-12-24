// node --test scripts/ci-gate-refusals.test.mjs (from anywhere; no install needed). ci-gate.sh's summary of a run the mini
// refused jobs of, scripts/ci-gate-refusals.sh, run in bash as ci-gate.sh runs it, on a run's job list and failed log.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = '512107c14abcdef0512107c14abcdef0512107c1';

// The summary line for a run's jobs ("conclusion<TAB>name", sorted by name as ci-gate.sh sorts them) and failed log,
// under ci-gate.sh's flags.
function refusals(jobs, log, { gates = 'all', runner = 'macos', class1a = 'pool', lane = '', default_beside = '', label = 'f1-landing', relaunch_peer } = {}) {
  return execFileSync('bash', ['-c', 'set -uo pipefail; source "$0"; refusals "$1" "$2"', join(root, 'scripts/ci-gate-refusals.sh'), jobs.join('\n'), log.join('\n')], {
    encoding: 'utf8',
    env: { ...process.env, sha, gates, runner, class1a, live: '', lane, default_beside, label, ...(relaunch_peer !== undefined && { relaunch_peer }) },
  });
}

// ci-kit's job-started refusal, as a failed job's log carries it (run 39012865379), and an ordinary red.
const refusal = (job) => `${job}\tSet up runner\t2026-10-17T07:59:12.2418710Z ci-kit: a system dialog (UserNotificationCenter: source unknown) holds focus on the mini — dismiss it there and rerun`;
const red = (job) => `${job}\tRun .github/scripts/gate-run.sh\t2026-10-17T08:10:02.1000000Z   1 failed`;
const run = [
  'failure\te2e:default',
  'failure\te2e:desk-web',
  'failure\te2e:library',
  'success\te2e:side',
  'failure\te2e:tools',
  'skipped\tpackaged',
  'success\tplan',
  'success\tprobes',
  'success\tstatic',
  'success\tunit',
  'success\tunit:darwin',
];

test("a relaunch that takes default names the run's other e2e groups in --default-beside", () => {
  const log = [refusal('e2e:default'), refusal('e2e:desk-web'), red('e2e:library'), refusal('e2e:tools')];
  assert.equal(
    refusals(run, log),
    'ci-gate: refused by the mini (3): e2e:default e2e:desk-web e2e:tools; green (5): e2e:side probes static unit unit:darwin; red (1): e2e:library; ' +
      `relaunch the refused and the red (less any red baseline, Decision Log 58(c)): scripts/ci-gate.sh ${sha} --runner macos --class1a pool ` +
      '--gates e2e:default,e2e:desk-web,e2e:library,e2e:tools --default-beside desk-web,library,side,tools --label f1-landing --evidence\n',
  );
});

// On the pool unit runs as shards, `unit <k>/<n>` (gate-plan.mjs's UNIT_SHARDS), jobs of the one gate `unit`.
const shardedRun = ['failure\te2e:library', 'success\te2e:side', 'success\tplan', 'success\tprobes', 'success\tstatic', 'success\tunit 1/4', 'failure\tunit 2/4', 'success\tunit 3/4', 'failure\tunit 4/4', 'success\tunit:darwin'];

test('a red unit shard relaunches as the gate unit, once however many shards were red', () => {
  assert.equal(
    refusals(shardedRun, [refusal('e2e:library'), red('unit 2/4'), red('unit 4/4')]),
    'ci-gate: refused by the mini (1): e2e:library; green (6): e2e:side probes static unit 1/4 unit 3/4 unit:darwin; red (2): unit 2/4 unit 4/4; ' +
      `relaunch the refused and the red (less any red baseline, Decision Log 58(c)): scripts/ci-gate.sh ${sha} --runner macos --class1a pool ` +
      '--gates e2e:library,unit --label f1-landing --evidence\n',
  );
});

test('a refused plan relaunches the whole run with its own flags, --gates included; a run nothing was refused in says nothing', () => {
  const planRefused = ['skipped\te2e-build', 'skipped\te2e:${{ matrix.group }}', 'skipped\te2e:${{ matrix.group }}', 'skipped\tpackaged', 'failure\tplan', 'skipped\tprobes', 'skipped\tstatic', 'skipped\tunit', 'skipped\tunit:darwin'];
  assert.equal(
    refusals(planRefused, [refusal('plan')], { gates: 'e2e:default,e2e:side', default_beside: 'library,tools' }),
    `ci-gate: the mini refused the plan job, so nothing ran; relaunch the run: scripts/ci-gate.sh ${sha} --runner macos --class1a pool --gates e2e:default,e2e:side --default-beside library,tools --label f1-landing --evidence\n`,
  );
  // A whole-set run relaunches as one: ci-gate.sh refuses a call that names no gates.
  assert.equal(refusals(planRefused, [refusal('plan')], { gates: 'all', runner: '', class1a: '' }), `ci-gate: the mini refused the plan job, so nothing ran; relaunch the run: scripts/ci-gate.sh ${sha} --gates all --label f1-landing --evidence\n`);
  assert.equal(refusals(run, [red('e2e:library')]), '');
});

// A failed build skips the whole guest matrix: GitHub exposes its expression, not the groups the plan selected.
test('a failed e2e build relaunches the requested set, including unnamed skipped guest groups', () => {
  const gates = 'e2e:default,e2e:widgets,e2e:library';
  const jobs = [
    'failure\te2e-build (harness)',
    'success\te2e-build (plain)',
    'skipped\te2e:${{ matrix.group }}',
    'failure\te2e:library',
    'success\tplan',
  ];
  const line = refusals(jobs, [red('e2e-build (harness)'), refusal('e2e:library')], { gates, lane: 'vm', default_beside: 'side,tools' });
  assert.match(line, /e2e-build.*guest groups.*relaunch the run:/);
  assert.equal(
    line.slice(line.indexOf('scripts/ci-gate.sh')),
    `scripts/ci-gate.sh ${sha} --runner macos --class1a pool --lane vm --gates ${gates} --default-beside library,side,tools --label f1-landing --evidence\n`,
  );
});

// The PEER_E2E groups' peer (ci-gate-peer.mjs): a relaunch checks the pair the run checked, its peer's full sha as
// resolved, or none when the run had none, never the merge base of the moment.
test("a run's peer goes into its relaunch as resolved, a sha or none, for its refused groups and a refused plan alike", () => {
  const peer = '0123456789abcdef0123456789abcdef01234567';
  const crossRun = ['failure\te2e:cross-build', 'success\tplan', 'success\tstatic', 'success\tunit'];
  assert.equal(
    refusals(crossRun, [refusal('e2e:cross-build')], { relaunch_peer: peer }),
    'ci-gate: refused by the mini (1): e2e:cross-build; green (2): static unit; red (0): none; ' +
      `relaunch the refused and the red (less any red baseline, Decision Log 58(c)): scripts/ci-gate.sh ${sha} --runner macos --class1a pool --peer ${peer} ` +
      '--gates e2e:cross-build --label f1-landing --evidence\n',
  );
  const planRefused = ['failure\tplan', 'skipped\te2e:cross-build'];
  assert.match(refusals(planRefused, [refusal('plan')], { relaunch_peer: 'none', gates: 'static,unit,probes' }), / --class1a pool --peer none --gates static,unit,probes --label /);
  assert.doesNotMatch(refusals(crossRun, [refusal('e2e:cross-build')]), /--peer/);
});

test('overflow placement stays visible but relaunch gates and default-beside use bare group names', () => {
  for (const target of ['EC2', 'mini']) {
    const out = refusals(['failure\te2e:default', `failure\te2e:tools (${target} overflow)`, `success\te2e:side (${target} overflow)`], [refusal('e2e:default'), red(`e2e:tools (${target} overflow)`)]);
    assert.ok(out.includes(`red (1): e2e:tools (${target} overflow)`));
    assert.match(out, / --gates e2e:default,e2e:tools --default-beside tools,side --label /);
  }
});

// A mini copy is relaunched as its plain group, never the copy job's own name: a guest copy job's groups on the guest
// alone (--lane vm) under a label of their own; a host copy in the main relaunch, under the run's lane, whose plan copies
// it to the home label again (no flag reaches that label); a guest copy whose original the main relaunch takes is left
// to it too.
test('refused or red mini copies relaunch as their plain groups: guest copies in the guest, host copies with the main relaunch', () => {
  const jobs = ['success\te2e:c12', 'failure\te2e: mini copy (to-human, c12)', 'failure\te2e:lane-a (mini copy)', 'success\te2e:lane-a', 'failure\te2e:side', 'success\te2e:to-human', 'success\tplan'];
  const out = refusals(jobs, [refusal('e2e: mini copy (to-human, c12)'), red('e2e:lane-a (mini copy)'), red('e2e:side')], { gates: 'e2e:c12,e2e:to-human,e2e:lane-a,e2e:side', class1a: '', lane: 'hosted', relaunch_peer: 'none' });
  assert.equal(out,
    'ci-gate: refused by the mini (1): e2e: mini copy (to-human, c12); green (3): e2e:c12 e2e:lane-a e2e:to-human; red (2): e2e:lane-a (mini copy) e2e:side; ' +
      `relaunch the refused and the red (less any red baseline, Decision Log 58(c)): scripts/ci-gate.sh ${sha} --runner macos --lane hosted --peer none --gates e2e:lane-a,e2e:side --label f1-landing --evidence\n` +
      `ci-gate: relaunch the mini copies in the guest: scripts/ci-gate.sh ${sha} --runner macos --lane vm --peer none --gates e2e:to-human,e2e:c12 --label f1-landing-mini --evidence\n`);
  // Copies alone: no main relaunch; a copy whose original is red too goes with the original.
  const alone = refusals(['failure\te2e: mini copy (to-human, c12)', 'failure\te2e:c12', 'success\te2e:to-human'], [refusal('e2e: mini copy (to-human, c12)'), red('e2e:c12')], { gates: 'e2e:c12,e2e:to-human', class1a: '' });
  assert.match(alone, /--gates e2e:c12 --label f1-landing --evidence\nci-gate: relaunch the mini copies in the guest: .* --lane vm --gates e2e:to-human --label f1-landing-mini --evidence\n$/);
  const onlyCopies = refusals(['failure\te2e: mini copy (to-human)', 'success\te2e:to-human'], [refusal('e2e: mini copy (to-human)')], { gates: 'e2e:to-human', class1a: '' });
  assert.match(onlyCopies, /; the refused and the red are mini copies alone\nci-gate: relaunch the mini copies in the guest: scripts\/ci-gate\.sh \S+ --runner macos --lane vm --gates e2e:to-human --label f1-landing-mini --evidence\n$/);
});

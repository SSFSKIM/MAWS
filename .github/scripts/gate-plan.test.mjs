import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { READ_AS_DATA, SOURCE_READERS, affected } from './gate-affected.mjs';
import { FINAL_LABELS, peerCheckOf, planOf } from './gate-plan.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const scenarios = [
  { name: 'pushes retain failure-only uploads by default', env: {}, evidence: 'false' },
  { name: 'the Evidence: yes trailer enables success uploads', env: { HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit\nEvidence: yes' }, evidence: 'true' },
  { name: 'a non-opt-in trailer leaves success uploads disabled', env: { HEAD_MESSAGE: 'Evidence: no' }, evidence: 'false' },
  { name: 'manual dispatch enables success uploads with its evidence input', env: { EVENT: 'workflow_dispatch', INPUT_EVIDENCE: 'true' }, evidence: 'true' },
  { name: 'manual dispatch false overrides a pushed evidence trailer', env: { EVENT: 'workflow_dispatch', INPUT_EVIDENCE: 'false', HEAD_MESSAGE: 'Evidence: yes' }, evidence: 'false' },
  { name: 'manual dispatch without an evidence input stays off despite a trailer', env: { EVENT: 'workflow_dispatch', HEAD_MESSAGE: 'Evidence: yes' }, evidence: 'false' },
];

// One run of the plan: its outputs and its summary.
function plan(scenarioEnv) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-gate-plan-'));
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  try {
    const stdout = execFileSync(process.execPath, [join(root, '.github/scripts/gate-plan.mjs')], {
      cwd: root,
      env: {
        ...process.env,
        EVENT: 'push',
        HEAD_MESSAGE: '',
        INPUT_GATES: '',
        INPUT_RUNNER: '',
        INPUT_CLASS1A: '',
        INPUT_EVIDENCE: '',
        INPUT_LIVE: '',
        INPUT_LANE: '',
        INPUT_HOSTED_ROUTE: '',
        HOSTED_MAC_ROUTE: '',
        HOSTED_MAC_JOBS: '',
        GATE_RUNNER: '',
        GATE_E2E_RUNNER: '',
        CLASS1_E2E: '',
        LINUX_E2E: '',
        POOL_E2E: '',
        LIBREOFFICE_E2E: '',
        POPPLER_E2E: '',
        LIVE_E2E: '',
        LIVE_GUARD_E2E: '',
        MEASURED_E2E: '',
        MAC_SHARED_E2E: '',
        MAC_VM_E2E: '',
        HOSTED_MAC_E2E: '',
        MAC_SECRET_E2E: '',
        MAC_HOME_E2E: '',
        LAUNCHD_E2E: '',
        MAC_EC2: '',
        MAC_MINI_OVERFLOW: '',
        MAC_MINI_LANES: '',
        E2E_MINUTES: '',
        // The run's ref: a test chooses its own, never the ref the tests themselves run on.
        GITHUB_REF: '',
        GITHUB_REF_NAME: '',
        ...scenarioEnv,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
      },
      stdio: 'pipe',
    });
    const raw = readFileSync(output, 'utf8');
    const outputs = Object.fromEntries(raw.trim().split('\n').map((line) => {
      const separator = line.indexOf('=');
      return [line.slice(0, separator), line.slice(separator + 1)];
    }));
    return { outputs, raw, summary: readFileSync(summary, 'utf8'), stdout: String(stdout) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// gate.yml as GitHub reads its YAML anchors: a job's `env:` or `steps:` anchored (`    steps: &name`) is the node a later
// job's alias (`    steps: *name`) repeats, so e2e-vm runs the e2e job's steps. The text with each alias replaced by its
// anchor's lines and the anchors dropped, which the regexes and the walk below read as they read any job; an alias
// with no anchor before it throws, and any other anchor or alias stays in the text, which the walk cannot read.
const expandAliases = (workflow) => {
  const lines = workflow.split('\n');
  const anchors = new Map();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const [, key, kind, name] = /^( {4}[\w-]+:) ([&*])([\w-]+)$/.exec(lines[i]) ?? [];
    if (kind === '&') {
      let end = i + 1;
      while (end < lines.length && /^(?: {6,}.*|\s*)$/.test(lines[end])) end++;
      while (end > i + 1 && /^\s*$/.test(lines[end - 1])) end--;
      anchors.set(name, lines.slice(i + 1, end));
      out.push(key);
    } else if (kind === '*') {
      if (!anchors.has(name)) throw new Error(`gate.yml: the alias *${name} has no anchor before it`);
      out.push(key, ...anchors.get(name));
    } else out.push(lines[i]);
  }
  return out.join('\n');
};
const rawWorkflow = () => readFileSync(join(root, '.github/workflows/gate.yml'), 'utf8');
const readWorkflow = () => expandAliases(rawWorkflow());
// One job's lines under its `  <job>:` line.
const jobBody = (workflow, job) => new RegExp(`\\n {2}${job}:\\n((?: {4}.*\\n|\\n)*?)(?= {2}\\S|$)`).exec(workflow)[1];

for (const scenario of scenarios) {
  test(scenario.name, () => {
    const { outputs, summary } = plan(scenario.env);
    assert.equal(outputs.evidence, scenario.evidence);
    assert.equal(/evidence/i.test(summary), scenario.evidence === 'true');
  });
}

// The paragraph a run that selects static ends with: the docs job runs beside it (gate-plan.mjs; a docs-only diff swaps it instead).
const BESIDE = '\nDocs runs beside static; every other selected gate is unchanged.\n';
const BESIDE_STDOUT = 'docs runs beside static\n';
// A summary or stdout as a run without the docs job would write it, for the tests that pin what a run says otherwise.
const unbeside = (text) => text.endsWith(BESIDE) ? text.slice(0, -BESIDE.length) : text.endsWith(BESIDE_STDOUT) ? text.slice(0, -BESIDE_STDOUT.length) : text;

test('the docs job runs beside static on a run that selects static, and a run without static gets none', () => {
  for (const message of ['ci-gate: test\n\nGates: static', 'ci-gate: test\n\nGates: static,unit,probes', 'ci-gate: test']) {
    const { outputs, summary, stdout } = plan({ ...ownLists(), HEAD_MESSAGE: message });
    assert.equal(outputs.static, 'true', message);
    assert.equal(outputs.docs, 'true', message);
    assert.ok(summary.endsWith(BESIDE), summary);
    assert.ok(stdout.endsWith(BESIDE_STDOUT), stdout);
  }
  for (const message of ['ci-gate: test\n\nGates: e2e:lane-a\nRunner: macos', 'ci-gate: test\n\nGates: unit,probes', 'ci-gate: test\n\nGates: e2e:daemon-idle-render\nRunner: macos']) {
    const { outputs, summary, stdout } = plan({ ...ownLists(), HEAD_MESSAGE: message });
    assert.equal(outputs.docs, undefined, message);
    assert.doesNotMatch(summary + stdout, /docs/i, message);
  }
});

test("the DefaultBeside: trailer's groups reach the e2e jobs, less default, e2e: prefixes and repeats; a dispatch has none", () => {
  const relaunch = 'ci-gate: test\n\nGates: e2e:default,e2e:side\nRunner: macos\nDefaultBeside: default,side, library e2e:tools,library';
  const { outputs, summary } = plan({ HEAD_MESSAGE: relaunch });
  assert.equal(outputs.default_beside, '["side","library","tools"]');
  assert.deepEqual(JSON.parse(outputs.e2e).map((entry) => entry.group), ['default', 'side']);
  assert.match(summary, /Default beside: side, library, tools\./);
  assert.equal(plan({}).outputs.default_beside, '[]');
  assert.equal(plan({ EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:default', INPUT_RUNNER: 'macos', HEAD_MESSAGE: relaunch }).outputs.default_beside, '[]');
});

const lists = { CLASS1_E2E: 'library desk-web', LINUX_E2E: 'library desk-web', POOL_E2E: 'desk-web' };
const runners = (outputs) => Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, JSON.parse(entry.runner)]));
const box = ['self-hosted', 'ci-kit-pool', 'cpus-4'];
const hosted = 'ubuntu-24.04';
const mac = ['self-hosted', 'macOS', 'ARM64'];
const homeMac = [...mac, 'ci-kit-mac-home'];

test("a Linux lane's POOL_E2E groups run on the pool when class 1a does; the rest keep the lane's runner", () => {
  const linuxRun = (trailers) => `ci-gate: test\n\nGates: e2e:library,e2e:desk-web\nRunner: linux${trailers}`;

  const variable = plan({ ...lists, GATE_RUNNER: 'pool', HEAD_MESSAGE: linuxRun('') });
  assert.deepEqual(runners(variable.outputs), { library: hosted, 'desk-web': box });
  // No class-1a job asked for, yet the pool serves desk-web.
  assert.equal(variable.outputs.pool, 'true');
  assert.match(variable.summary, /E2e lane: linux \(on the pool: desk-web\)\./);

  assert.deepEqual(runners(plan({ ...lists, HEAD_MESSAGE: linuxRun('\nClass1a: pool') }).outputs), { library: hosted, 'desk-web': box });
  const off = plan({ ...lists, GATE_RUNNER: 'pool', HEAD_MESSAGE: linuxRun('\nClass1a: linux') });
  assert.deepEqual(runners(off.outputs), { library: hosted, 'desk-web': hosted });
  assert.equal(off.outputs.pool, 'false');
  assert.deepEqual(runners(plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:desk-web', INPUT_RUNNER: 'linux', INPUT_CLASS1A: 'pool' }).outputs), { 'desk-web': box });
});

// Decision Log 72: run 39116987843 planned class 1a pool on a macOS lane, and desk-web's suite drove the mini's system
// Chrome into TCC prompts that held the runner.
test('a macOS lane never takes a POOL_E2E group: the pool when class 1a is pool, else the hosted Linux runner; the Electron groups stay on the Mac', () => {
  const macRun = (trailers) => `ci-gate: test\n\nGates: static,unit,e2e:library,e2e:desk-web\nRunner: macos${trailers}`;

  const pooled = plan({ ...lists, HEAD_MESSAGE: macRun('\nClass1a: pool') });
  assert.deepEqual(runners(pooled.outputs), { library: mac, 'desk-web': box });
  assert.equal(pooled.outputs.static_runner, JSON.stringify(['self-hosted', 'ci-kit-pool', 'cpus-16']));
  assert.equal(pooled.outputs.pool, 'true');
  assert.match(pooled.summary, /E2e lane: macos \(on the pool: desk-web\)\./);
  // The repository's variables as they stand (GATE_RUNNER=pool, GATE_E2E_RUNNER=macos), the default set included.
  const today = { ...lists, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  assert.deepEqual(runners(plan({ ...today, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:desk-web' }).outputs), { 'desk-web': box });
  assert.deepEqual(runners(plan({ ...today, HEAD_MESSAGE: 'ci-gate: test' }).outputs), { library: mac, 'desk-web': box });

  for (const class1a of ['linux', 'macos']) {
    const hostedRun = plan({ ...today, HEAD_MESSAGE: macRun(`\nClass1a: ${class1a}`) });
    assert.deepEqual(runners(hostedRun.outputs), { library: mac, 'desk-web': hosted }, class1a);
    assert.equal(hostedRun.outputs.static_runner, JSON.stringify(class1a === 'linux' ? hosted : mac), class1a);
    assert.equal(hostedRun.outputs.pool, 'false', class1a);
    assert.match(hostedRun.summary, /E2e lane: macos \(on the hosted Linux runner: desk-web\)\./, class1a);
  }
  // No variable at all: class 1a on hosted Linux, desk-web beside it.
  assert.deepEqual(runners(plan({ ...lists, HEAD_MESSAGE: macRun('') }).outputs), { library: mac, 'desk-web': hosted });
  assert.deepEqual(runners(plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library,e2e:desk-web', INPUT_RUNNER: 'macos', INPUT_CLASS1A: 'macos' }).outputs), { library: mac, 'desk-web': hosted });
});

// The plan's refusal: its exit status and its stderr line.
function refusal(scenarioEnv) {
  try {
    plan(scenarioEnv);
  } catch (error) {
    return { status: error.status, stderr: String(error.stderr) };
  }
  assert.fail('the plan did not refuse');
}

// Decision Log 75: a live run spends on purpose, so it takes the live groups alone.
const live = { LIVE_E2E: 'library-live presentations-live', CLASS1_E2E: 'default library', GATE_E2E_RUNNER: 'macos' };
const livePush = (gates, trailers = '\nLive: yes') => `ci-gate: test\n\nGates: ${gates}${trailers}`;

test('the Live: yes trailer, or the live input on a dispatch, turns live on for a set of live groups', () => {
  const on = plan({ ...live, HEAD_MESSAGE: livePush('e2e:library-live,e2e:presentations-live') });
  assert.equal(on.outputs.live, 'true');
  assert.deepEqual(JSON.parse(on.outputs.e2e).map((entry) => entry.group), ['library-live', 'presentations-live']);
  assert.match(on.summary, /Live: yes \(every live group's run flag at 1\)\./);

  const off = plan({ ...live, HEAD_MESSAGE: livePush('static,e2e:default', '') });
  assert.equal(off.outputs.live, 'false');
  assert.doesNotMatch(off.summary, /Live/);
  assert.equal(plan({ ...live, HEAD_MESSAGE: livePush('static,e2e:default', '\nLive: no') }).outputs.live, 'false');

  const dispatch = { ...live, EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos' };
  assert.equal(plan({ ...dispatch, INPUT_GATES: 'e2e:library-live', INPUT_LIVE: 'true' }).outputs.live, 'true');
  assert.equal(plan({ ...dispatch, INPUT_GATES: 'e2e:library', INPUT_LIVE: 'false', HEAD_MESSAGE: 'Live: yes' }).outputs.live, 'false');
  assert.equal(plan({ ...dispatch, INPUT_GATES: 'e2e:library', HEAD_MESSAGE: 'Live: yes' }).outputs.live, 'false');
});

test('a live run refuses any gate that is not a live group: e2e:default, a fake group, class 1a, the default set', () => {
  const cases = [
    [livePush('e2e:library-live,e2e:default'), /not e2e:default:/],
    [livePush('e2e:library,e2e:presentations-live'), /not e2e:library:/],
    [livePush('static,unit,probes,e2e:library-live'), /not static, unit, probes:/],
    ['ci-gate: test\n\nLive: yes', /not the default set:/],
  ];
  for (const [message, named] of cases) {
    const { status, stderr } = refusal({ ...live, HEAD_MESSAGE: message });
    assert.equal(status, 1, message);
    assert.match(stderr, /^gate-plan: a live run takes only the live e2e groups \(e2e:library-live, e2e:presentations-live\), /, message);
    assert.match(stderr, named, message);
    assert.match(stderr, /ask with Gates: naming those alone \(ci-gate\.sh --live --gates e2e:<group>,…\)/, message);
  }
  const dispatched = refusal({ ...live, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library-live,e2e:default', INPUT_RUNNER: 'macos', INPUT_LIVE: 'true' });
  assert.equal(dispatched.status, 1);
  assert.match(dispatched.stderr, /not e2e:default:/);
});

// The Task Board's B2 M5: its live run is one of gate.yml's live groups, so a live run naming it alone is admitted, on
// the home Mac; it is a DRY_E2E group too, so a run that is not live takes it, on the home Mac as well (its dry run checks
// the mini's relay), and any other live group stays refused there.
test('a live run takes e2e:board-live alone, as gate.yml lists it; a run that is not live takes it as DRY_E2E, and no other live group', () => {
  const own = ownLists();
  assert.ok(own.LIVE_E2E.split(/\s+/).includes('board-live'));
  assert.equal(own.DRY_E2E, 'board-live board-app-live');
  const admitted = plan({ ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: livePush('e2e:board-live', '\nRunner: macos\nLive: yes') }).outputs;
  assert.equal(admitted.live, 'true');
  // LIVE_GUARD_E2E's heavy case beside it, as in every live run
  assert.deepEqual(placement(admitted), { 'board-live': [homeMac, 80], 'tool-time-heavy-live': [homeMac, 55] });
  const dispatched = plan({ ...own, GATE_RUNNER: 'pool', EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:board-live', INPUT_RUNNER: 'macos', INPUT_LIVE: 'true' }).outputs;
  assert.equal(dispatched.live, 'true');
  // not live: the run flags stay off, no heavy case joins, and the group keeps the home Mac
  const dry = plan({ ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: livePush('e2e:board-live', '\nRunner: macos') }).outputs;
  assert.equal(dry.live, 'false');
  assert.deepEqual(placement(dry), { 'board-live': [homeMac, 80] });
  const { status, stderr } = refusal({ ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: livePush('e2e:board-live,e2e:ask-interrupt-live', '\nRunner: macos') });
  assert.equal(status, 1);
  assert.equal(stderr, 'gate-plan: e2e:ask-interrupt-live run only in a live run, a paid one: ask with Live: yes (ci-gate.sh --live)\n');
});

// design-live and dashboard-live set MAWS_LIVE=1 in their own scripts, so outside a live run they would spend.
test('a run that is not live refuses a live group, whether a trailer or a dispatch asks for it', () => {
  for (const scenario of [
    { HEAD_MESSAGE: livePush('static,e2e:library-live,e2e:presentations-live', '') },
    { HEAD_MESSAGE: livePush('static,e2e:library-live,e2e:presentations-live', '\nLive: no') },
    { EVENT: 'workflow_dispatch', INPUT_GATES: 'static,e2e:library-live,e2e:presentations-live', INPUT_RUNNER: 'macos', HEAD_MESSAGE: 'Live: yes' },
  ]) {
    const { status, stderr } = refusal({ ...live, ...scenario });
    assert.equal(status, 1, JSON.stringify(scenario));
    assert.equal(stderr, 'gate-plan: e2e:library-live, e2e:presentations-live run only in a live run, a paid one: ask with Live: yes (ci-gate.sh --live)\n');
  }
});

// P4-A2 (X34): the tool-time guard's heavy-case fixture joins every live run, whichever live groups it names, and no
// other run.
test('a live run takes the LIVE_GUARD_E2E groups beside the live groups it names', () => {
  const guarded = { ...live, LIVE_E2E: `${live.LIVE_E2E} tool-time-heavy-live`, LIVE_GUARD_E2E: 'tool-time-heavy-live' };
  const groups = (outputs) => JSON.parse(outputs.e2e).map((entry) => entry.group);
  assert.deepEqual(groups(plan({ ...guarded, HEAD_MESSAGE: livePush('e2e:library-live') }).outputs), ['library-live', 'tool-time-heavy-live']);
  assert.deepEqual(groups(plan({ ...guarded, EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos', INPUT_GATES: 'e2e:presentations-live', INPUT_LIVE: 'true' }).outputs), ['presentations-live', 'tool-time-heavy-live']);
  assert.deepEqual(groups(plan({ ...guarded, HEAD_MESSAGE: livePush('e2e:tool-time-heavy-live') }).outputs), ['tool-time-heavy-live']);
  assert.deepEqual(groups(plan({ ...guarded, HEAD_MESSAGE: livePush('e2e:library', '\nRunner: macos') }).outputs), ['library']);
});

// The flags the e2e job sets under live are the ones the LIVE_E2E groups' specs skip without; a group whose spec gates
// on another flag would build and skip under --live, as five of them did before it. A group may run one vitest file of
// the `live` project instead (P4-A2's tool-time-heavy-live), skipping its suite on the flag.
test("every LIVE_E2E group's spec skips on a flag the e2e job sets under live", () => {
  const workflow = readWorkflow();
  const groups = /^ {2}LIVE_E2E: (.*)$/m.exec(workflow)[1].split(/\s+/).filter(Boolean);
  // The e2e job's env, which e2e-vm aliases: each flag once in either job.
  const exportedBy = (job) => [...jobBody(workflow, job).matchAll(/^ {6}(MAWS_\w+): \$\{\{ needs\.plan\.outputs\.live == 'true' && '1' \|\| '' \}\}$/gm)].map((match) => match[1]).sort();
  const exported = exportedBy('e2e');
  assert.deepEqual(exported, ['MAWS_C8B_LIVE', 'MAWS_E1_LIVE', 'MAWS_E8_LIVE', 'MAWS_LIBRARY_LIVE', 'MAWS_LIVE', 'MAWS_LIVE_DOCUMENT', 'MAWS_P1_LIVE', 'MAWS_P2A_LIVE']);
  assert.deepEqual(exportedBy('e2e-vm'), exported);
  const guards = /^ {2}LIVE_GUARD_E2E: (.*)$/m.exec(workflow)[1].split(/\s+/).filter(Boolean);
  assert.deepEqual(guards.filter((group) => !groups.includes(group)), [], 'every LIVE_GUARD_E2E group is a LIVE_E2E group');
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const group of groups) {
    const script = scripts[`e2e:${group}`];
    assert.ok(script, `e2e:${group} has a package script`);
    // A root script that is a workspace package's own (`pnpm --filter <package> <script>`, board-live's) is read in that
    // package, its spec's path under the package's directory; a driver there is a *.rig.ts, which no suite collects.
    const filtered = /^pnpm --filter ([\w-]+) ([\w:-]+)$/.exec(script);
    const dir = filtered ? join('apps', filtered[1]) : '.';
    const words = filtered ? JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).scripts[filtered[2]] : script;
    assert.ok(words, `${script} names a script of its package`);
    const specs = words.split(/\s+/).filter((word) => /^(e2e\/.*\.(spec|rig)\.ts|test\/live\/.*\.live\.test\.ts)$/.test(word));
    assert.equal(specs.length, 1, `e2e:${group} runs one spec`);
    const flags = [...readFileSync(join(root, dir, specs[0]), 'utf8').matchAll(/(?:test\.skip|describe\.skipIf)\(process\.env\.(MAWS_\w+) !== '1'/g)].map((match) => match[1]);
    assert.equal(flags.length, 1, `${specs[0]} skips on one flag`);
    assert.ok(exported.includes(flags[0]), `${specs[0]} skips without ${flags[0]}, which the e2e job does not set under live`);
  }
});

// A DRY_E2E group's config refuses a run with neither MAWS_LIVE nor its dry flag, so a run that is not live (which the plan
// admits it to) needs the e2e job to set that flag for the group's own job, or the run fails having run nothing.
test("every DRY_E2E group's job gets its dry flag on a run that is not live", () => {
  const workflow = readWorkflow();
  const dry = /^ {2}DRY_E2E: (.*)$/m.exec(workflow)[1].split(/\s+/).filter(Boolean).sort();
  const flagged = (job) => [...jobBody(workflow, job).matchAll(/^ {6}\w+_DRY: \$\{\{ needs\.plan\.outputs\.live != 'true' && matrix\.group == '([\w-]+)' && '1' \|\| '' \}\}$/gm)].map((match) => match[1]).sort();
  assert.deepEqual(flagged('e2e'), dry);
  assert.deepEqual(flagged('e2e-vm'), dry);
});

// A measured group's job waits first for ci-kit's measured-job guard on a Mac, and, when its script builds out/, again
// after that build, before its command; it gets both guards' 15-minute bounds on top of the usual 30 (Decision Log 75's
// posture go, automated); on the exclusive Mac instance, both get the 10 minutes its start may wait for the shared
// instances to stop on top (ci-kit's mac-lane concurrency spec, M2).
test('a MEASURED_E2E group is marked measured in its matrix entry, and gate.yml guards it by that mark and times it by the entry', () => {
  const { outputs } = plan({ MEASURED_E2E: 'artifacts-perf document-scale', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:artifacts-perf,e2e:library\nRunner: macos' });
  assert.deepEqual(Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, [entry.measured, entry.timeout]])), { 'artifacts-perf': [true, 70], library: [false, 40] });
  // The variant its script builds, which the e2e job builds before the second guard; an unmeasured group carries none.
  assert.deepEqual(Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, entry.prebuild])), { 'artifacts-perf': 'plain', library: undefined });

  const workflow = readWorkflow();
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const group of /^ {2}MEASURED_E2E: (.*)$/m.exec(workflow)[1].split(/\s+/).filter(Boolean)) assert.ok(scripts[`e2e:${group}`], `e2e:${group} has a package script`);
  const job = /\n {2}e2e:\n((?: {4}.*\n|\n)*?)(?= {2}\S|$)/.exec(workflow)[1];
  assert.match(job, /\n {4}timeout-minutes: \$\{\{ matrix\.timeout \}\}\n/);
  // The guard is the job's first step, before the checkout, and only for a measured group on a Mac.
  assert.match(job, /\n {4}steps:\n(?: {6}#.*\n)* {6}- if: matrix\.measured && runner\.os == 'macOS'\n {8}uses: SSFSKIM\/ci-kit\/mac\/settle@v1\n {6}- id: checkout\n {8}uses: actions\/checkout@v7\n/);
  // The second guard: after the build of the entry's variant, on this disk's cache as the command's own build finds it,
  // and just before the command; it claims nothing, the first guard's claim holding the guest off until the job ends.
  assert.match(job, /\n {6}- if: matrix\.prebuild && runner\.os == 'macOS'\n {8}env:\n {10}PREBUILD: \$\{\{ matrix\.prebuild \}\}\n {8}run: \|\n {10}export MAWS_E2E_BUILD_CACHE=\$HOME\/Library\/Caches\/maws-e2e-build\/\$RUNNER_NAME MAWS_E2E_BUILD_KEY=\$GITHUB_SHA\n {10}\.github\/scripts\/gate-run\.sh '[^']*' scripts\/e2e-build\.sh "\$PREBUILD"\n {6}- if: matrix\.prebuild && runner\.os == 'macOS'\n {8}uses: SSFSKIM\/ci-kit\/mac\/settle@v1\n {8}with:\n {10}vm: any\n {6}- id: e2e\n(?: {8}#.*\n)* {8}timeout-minutes: \$\{\{ matrix\.test_timeout \|\| matrix\.timeout \}\}\n {8}env:\n {10}SCRIPT: \$\{\{ matrix\.script \}\}\n/);
});

// E2E_MINUTES: a group's own minutes replace its class's, the wait of its runner's start still added on top; a group not
// on the list keeps its class's. A malformed entry refuses the plan whatever the run, as the other lists' checks do.
test("an E2E_MINUTES group takes its own minutes before the wait is added, every other group its class's; a malformed entry refuses the plan", () => {
  const lists = { MEASURED_E2E: 'daemon-idle-render daemon-idle-enrolled', E2E_MINUTES: 'daemon-idle-render=90 library=50' };
  const { outputs } = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:daemon-idle-render,e2e:daemon-idle-enrolled,e2e:library,e2e:side\nRunner: macos' });
  assert.deepEqual(placement(outputs), { 'daemon-idle-render': [homeMac, 100], 'daemon-idle-enrolled': [homeMac, 70], library: [mac, 60], side: [mac, 40] });
  assert.deepEqual(placement(plan({ ...lists, LINUX_E2E: 'library', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library\nRunner: linux' }).outputs), { library: ['ubuntu-24.04', 50] }); // off the Mac, no wait on top
  // The cap itself is accepted, the wait still added on top: 300 + the home Mac's 10.
  assert.deepEqual(placement(plan({ MEASURED_E2E: 'daemon-idle-render', E2E_MINUTES: 'daemon-idle-render=300', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:daemon-idle-render\nRunner: macos' }).outputs), { 'daemon-idle-render': [homeMac, 310] });
  for (const [listed, said] of [
    ['daemon-idle-render', 'E2E_MINUTES: daemon-idle-render is not <group>=<minutes>, a positive whole number of minutes'],
    ['daemon-idle-render=0', 'E2E_MINUTES: daemon-idle-render=0 is not <group>=<minutes>, a positive whole number of minutes'],
    ['daemon-idle-render=1.5', 'E2E_MINUTES: daemon-idle-render=1.5 is not <group>=<minutes>, a positive whole number of minutes'],
    ['daemon-idle-render=-90', 'E2E_MINUTES: daemon-idle-render=-90 is not <group>=<minutes>, a positive whole number of minutes'],
    ['daemon-idle-render=90m', 'E2E_MINUTES: daemon-idle-render=90m is not <group>=<minutes>, a positive whole number of minutes'],
    ['=90', 'E2E_MINUTES: =90 is not <group>=<minutes>, a positive whole number of minutes'],
    [`daemon-idle-render=${'9'.repeat(309)}`, `E2E_MINUTES: daemon-idle-render=${'9'.repeat(309)} is not <group>=<minutes>, a positive whole number of minutes, at most 300`], // Infinity, which JSON writes as null
    ['daemon-idle-render=301', 'E2E_MINUTES: daemon-idle-render=301 is not <group>=<minutes>, a positive whole number of minutes, at most 300'],
    ['no-such-group=90', 'E2E_MINUTES names no-such-group, which has no e2e:no-such-group script'],
  ]) {
    for (const message of ['ci-gate: test\n\nGates: e2e:daemon-idle-render\nRunner: macos', 'ci-gate: test\n\nGates: static\nClass1a: pool']) {
      const { status, stderr } = refusal({ ...lists, E2E_MINUTES: listed, HEAD_MESSAGE: message });
      assert.equal(status, 1, listed);
      assert.equal(stderr, `gate-plan: ${said}\n`, listed);
    }
  }
});

// ci-kit's mac-lane concurrency spec (M2): a Mac job asks for today's labels, which only ci-kit's exclusive instance
// carries, so it runs alone, unless MAC_SHARED_E2E names it; then it asks for the shared instances' one label, which no
// `self-hosted` job reaches. Each start may wait in ci-kit's hook, and the timeout carries that wait: an exclusive job's
// 10 minutes for the shared instances to stop, a shared job's 60 while an exclusive job holds the desktop.
const sharedMac = ['ci-kit-mac-shared'];
// A list of gate.yml's env as the runner reads it: one line, a folded `>-` block, or '' (empty).
const workflowList = (workflow, name) => {
  const [, value, folded] = new RegExp(`^ {2}${name}: (.*)\\n((?: {4}\\S.*\\n)*)`, 'm').exec(workflow);
  return (value === '>-' ? folded.trim().split(/\s+/).join(' ') : value).replace(/^''$/, '');
};
// The measured groups whose scripts build no out/, so their jobs pass one settle guard (45 minutes plus the wait), not two
// around a prebuild (60): P4-A2's live tool-time run and P5 O2's bare Electron runtime floor.
const UNBUILT_MEASURED = new Set(['tool-time-heavy-live', 'daemon-idle-floor']);
const placement = (outputs) => Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, [JSON.parse(entry.runner), entry.timeout]]));

// V4 waves 1, 2, 2b, 2c, 2d, 3 and 4: only the proven-VM groups leave today's exclusive labels (composer and layout, outside the
// class-1 set, only when a run names them); no group shares the host desktop.
test("gate.yml's proven-VM groups run on Solo Mac, or the named VM lane alone; every other Mac job keeps today's labels and waits", () => {
  const workflow = readWorkflow();
  const names = ['CLASS1_E2E', 'LINUX_E2E', 'POOL_E2E', 'LIBREOFFICE_E2E', 'POPPLER_E2E', 'LIVE_E2E', 'LIVE_GUARD_E2E', 'MEASURED_E2E', 'MAC_SHARED_E2E', 'MAC_VM_E2E', 'HOSTED_MAC_E2E', 'MAC_SECRET_E2E', 'MAC_HOME_E2E', 'LAUNCHD_E2E', 'DRY_E2E', 'E2E_MINUTES'];
  // The mini's own placement, as with no group on HOSTED_MAC_E2E; the list's waiters are pinned by their own test below.
  const own = { ...Object.fromEntries(names.map((name) => [name, workflowList(workflow, name)])), HOSTED_MAC_E2E: '' };
  assert.equal(own.MAC_SHARED_E2E, '');
  assert.equal(own.MAC_VM_E2E, 'document-app widgets to-human transcript panel c7 code scm library document settings tools dashboard side presentations deliverables browser browser-comment browser-import agents c12 available design-systems browser-chrome composer layout delivery connectors-oauth artifacts browser-cua connectors connectors-direct default');
  const proven = ['document-app', 'widgets', 'to-human', 'transcript', 'panel', 'c7', 'code', 'scm', 'library', 'document', 'settings', 'tools', 'dashboard', 'side', 'presentations',
    'deliverables', 'browser', 'browser-comment', 'browser-import', 'agents', 'c12', 'available', 'design-systems', 'browser-chrome', 'composer', 'layout', 'delivery', 'connectors-oauth', 'artifacts', 'browser-cua', 'connectors', 'connectors-direct', 'default'];
  // default's own 45 minutes (E2E_MINUTES), the solo wait and the uplink's margin on top; 30 and the margin on the guest's own label.
  const solo = (group) => (group === 'default' ? 90 : 75);
  const guestOnly = (group) => (group === 'default' ? 80 : 65);
  // The repository's variables as they stand, and the default set: class 1a on the pool, unit:darwin and every class-1
  // group on the Mac but desk-web.
  const { outputs, summary } = plan({ ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: 'ci-gate: test' });
  const offMac = own.POOL_E2E.split(/\s+/);
  const home = own.MAC_HOME_E2E.split(/\s+/);
  assert.deepEqual(home, ['discover', 'board-live', 'board-app-live']);
  const groups = Object.entries(placement(outputs));
  assert.ok(groups.length > 30, `the class-1 set (${groups.length} groups)`);
  for (const [group, where] of groups) assert.deepEqual(where, offMac.includes(group) ? [box, 30] : home.includes(group) ? [homeMac, 40] : group === 'daemon-unit' ? [ec2Mac, 40] : proven.includes(group) ? [soloMac, solo(group)] : [mac, 40], group);
  assert.equal(outputs.unit_darwin, 'true');
  assert.equal(outputs.unit_darwin_runner, JSON.stringify(mac));
  assert.deepEqual(JSON.parse(outputs.timeouts), { static: 30, unit: 30, probes: 30, unit_darwin: 40 });
  assert.doesNotMatch(summary, /Shared Mac|MAC_SHARED_E2E|MAC_VM_E2E|Lane/);
  assert.match(summary, /\. Solo Mac \(the exclusive instance or the guest, whichever is free\): e2e:default, e2e:artifacts, e2e:library, e2e:side, e2e:tools, e2e:to-human, e2e:deliverables, e2e:panel, e2e:browser, e2e:browser-comment, e2e:browser-import, e2e:settings, e2e:transcript, e2e:code, e2e:agents, e2e:widgets, e2e:c7, e2e:scm, e2e:c12, e2e:available, e2e:document, e2e:document-app, e2e:presentations, e2e:design-systems, e2e:browser-cua, e2e:browser-chrome, e2e:dashboard, e2e:connectors, e2e:connectors-direct, e2e:connectors-oauth, e2e:delivery\. Out\/ built on the pool \(e2e-build\) for the guest-eligible jobs: harness, plain\.\n\nDocs runs beside static; every other selected gate is unchanged\.\n$/);
  for (const [lane, guest] of [['vm', vmMac], ['vm-trial', vmTrialMac]]) {
    const laned = plan({ ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: `ci-gate: test\n\nLane: ${lane}` });
    const expected = Object.fromEntries(groups.map(([group, where]) => [group, proven.includes(group) ? [guest, guestOnly(group)] : where]));
    assert.deepEqual(placement(laned.outputs), expected, lane);
    assert.equal(laned.outputs.unit_darwin_runner, JSON.stringify(mac), lane);
    assert.deepEqual(JSON.parse(laned.outputs.timeouts), JSON.parse(outputs.timeouts), lane);
    for (const job of ['static', 'unit', 'probes']) assert.equal(laned.outputs[`${job}_runner`], outputs[`${job}_runner`], `${lane} ${job}`);
    assert.doesNotMatch(laned.summary, /Shared Mac|Solo Mac/);
    assert.match(laned.summary, new RegExp(`\\. Lane: ${lane}, on \\[${guest[0]}\\] alone: e2e:default, e2e:artifacts, e2e:library, e2e:side, e2e:tools, e2e:to-human, e2e:deliverables, e2e:panel, e2e:browser, e2e:browser-comment, e2e:browser-import, e2e:settings, e2e:transcript, e2e:code, e2e:agents, e2e:widgets, e2e:c7, e2e:scm, e2e:c12, e2e:available, e2e:document, e2e:document-app, e2e:presentations, e2e:design-systems, e2e:browser-cua, e2e:browser-chrome, e2e:dashboard, e2e:connectors, e2e:connectors-direct, e2e:connectors-oauth, e2e:delivery\\. Lane: ${lane} moves only the MAC_VM_E2E groups, so off the mini: e2e:daemon-unit \\(EC2\\)\\. Out/ built on the pool \\(e2e-build\\) for the guest-eligible jobs: harness, plain\\.\\n\\nDocs runs beside static; every other selected gate is unchanged\\.\\n$`), lane);
  }
  // composer and layout, outside the class-1 set, take the guest's labels when a run names them.
  const named = { ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  assert.deepEqual(placement(plan({ ...named, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:composer,e2e:layout' }).outputs), { composer: [soloMac, 75], layout: [soloMac, 75] });
  assert.deepEqual(placement(plan({ ...named, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:composer,e2e:layout\nLane: vm' }).outputs), { composer: [vmMac, 65], layout: [vmMac, 65] });
  // The measured groups, which only a run naming them takes; class 1a on the Mac carries the wait too.
  const measured = plan({ ...own, HEAD_MESSAGE: `ci-gate: test\n\nGates: ${own.MEASURED_E2E.split(/\s+/).filter((group) => !own.LIVE_E2E.includes(group)).map((group) => `e2e:${group}`).join(',')}\nRunner: macos\nClass1a: macos` }).outputs;
  // daemon-idle-render's three windows take its own 90 minutes (E2E_MINUTES, P5 O17 M7), and the load scene's groups their
  // own (perf-under-load M1), the home Mac's wait on top.
  assert.equal(own.E2E_MINUTES, 'daemon-idle-render=90 p1-live=45 default=45 board-live=70 board-app-live=80 load=75 load-stress=85 load-ab=170 load-ab-idle=110 load-ab-stream=140 load-diag=110 load-counts=60 transcript=30');
  const ownMinutes = { 'daemon-idle-render': 100, load: 85, 'load-stress': 95, 'load-ab': 180, 'load-ab-idle': 120, 'load-ab-stream': 150, 'load-diag': 120 };
  for (const [group, where] of Object.entries(placement(measured))) assert.deepEqual(where, [homeMac, ownMinutes[group] ?? (UNBUILT_MEASURED.has(group) ? 55 : 70)], group);
  assert.deepEqual(JSON.parse(measured.timeouts), { static: 40, unit: 40, probes: 40, unit_darwin: 40 });
  // A live run of every live group: all on the home Mac; p1-live, every sitting in one invocation, its own 45 minutes.
  const live = plan({ ...own, HEAD_MESSAGE: `ci-gate: test\n\nGates: ${own.LIVE_E2E.split(/\s+/).map((group) => `e2e:${group}`).join(',')}\nRunner: macos\nLive: yes` }).outputs;
  assert.equal(live.live, 'true');
  // board-live (the Task Board's B2 M5) its own 70; board-app-live (B3 M5) its own 80.
  for (const [group, where] of Object.entries(placement(live))) assert.deepEqual(where, [homeMac, group === 'p1-live' ? 55 : group === 'board-live' ? 80 : group === 'board-app-live' ? 90 : UNBUILT_MEASURED.has(group) ? 55 : 40], group);
});

test('only measured, MAC_HOME_E2E and live e2e jobs ask for the home Mac; other placements keep their labels', () => {
  // discover is on MAC_HOME_E2E and MAC_VM_E2E here: home outranks the guest, under a Lane: too.
  const ordinary = plan({
    MEASURED_E2E: 'artifacts-perf', MAC_SHARED_E2E: 'library', MAC_VM_E2E: 'side discover', MAC_HOME_E2E: 'discover',
    HEAD_MESSAGE: 'Gates: unit:darwin,packaged,e2e:default,e2e:design,e2e:library,e2e:side,e2e:artifacts-perf,e2e:discover\nRunner: macos',
  });
  assert.deepEqual(placement(ordinary.outputs), {
    default: [mac, 40], design: [mac, 40], library: [sharedMac, 90], side: [soloMac, 75], 'artifacts-perf': [homeMac, 70], discover: [homeMac, 40],
  });
  assert.equal(ordinary.outputs.unit_darwin_runner, JSON.stringify(mac));
  assert.equal(ordinary.outputs.packaged, 'true'); // gate.yml's fixed default labels are checked below.
  for (const text of [ordinary.summary, ordinary.stdout]) assert.match(text, /Home Mac: e2e:artifacts-perf, e2e:discover\./);
  const vmLane = plan({ MAC_VM_E2E: 'side discover', MAC_HOME_E2E: 'discover', HEAD_MESSAGE: 'Gates: e2e:side,e2e:discover\nRunner: macos\nLane: vm' });
  assert.deepEqual(placement(vmLane.outputs).discover, [homeMac, 40]);
  for (const lane of ['', 'vm', 'vm-trial']) {
    for (const event of [
      { HEAD_MESSAGE: `Gates: e2e:library-live\nLive: yes\nLane: ${lane}` },
      { EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library-live', INPUT_LIVE: 'true', INPUT_LANE: lane },
    ]) {
      const run = plan({
        ...live, LIVE_E2E: 'library-live tool-time-heavy-live', LIVE_GUARD_E2E: 'tool-time-heavy-live',
        MEASURED_E2E: 'tool-time-heavy-live', MAC_SHARED_E2E: 'library-live tool-time-heavy-live',
        MAC_VM_E2E: 'library-live tool-time-heavy-live', ...event,
      });
      assert.deepEqual(placement(run.outputs), { 'library-live': [homeMac, 40], 'tool-time-heavy-live': [homeMac, 55] });
      assert.equal(run.outputs.e2e_host, run.outputs.e2e);
      assert.equal(run.outputs.e2e_vm, '[]');
      assert.equal(run.outputs.e2e_build, '[]');
      for (const text of [run.summary, run.stdout]) assert.match(text, /Home Mac: e2e:library-live, e2e:tool-time-heavy-live\./);
    }
  }
});

test('MAC_SHARED_E2E sends its groups and unit:darwin to the shared instances, the shared wait on their timeout; the run\'s other Mac jobs stay exclusive', () => {
  const asked = 'ci-gate: test\n\nGates: unit:darwin,e2e:library,e2e:browser\nRunner: macos';
  const { outputs, summary } = plan({ MAC_SHARED_E2E: 'browser unit:darwin', HEAD_MESSAGE: asked });
  assert.deepEqual(placement(outputs), { library: [mac, 40], browser: [sharedMac, 90] });
  assert.equal(outputs.unit_darwin_runner, JSON.stringify(sharedMac));
  assert.deepEqual(JSON.parse(outputs.timeouts), { static: 30, unit: 30, probes: 30, unit_darwin: 90 });
  assert.match(summary, /\. Shared Mac instances: unit:darwin, e2e:browser\.\n$/);
  // The list is the workflow's, whatever started the run.
  assert.deepEqual(placement(plan({ MAC_SHARED_E2E: 'browser', EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:browser', INPUT_RUNNER: 'macos' }).outputs), { browser: [sharedMac, 90] });
  // Off the Mac a listed group keeps its runner: the Linux lane's, the pool's for a POOL_E2E group.
  const linuxRun = plan({ ...lists, MAC_SHARED_E2E: 'library desk-web', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library,e2e:desk-web\nRunner: linux\nClass1a: pool' });
  assert.deepEqual(placement(linuxRun.outputs), { library: [hosted, 30], 'desk-web': [box, 30] });
  assert.doesNotMatch(linuxRun.summary, /Shared Mac/);
});

// The spec's "What it must not be": a measured group's bounds were calibrated alone, and a foreground group's cases test
// the app in front, so neither shares the desktop, even on a scratch commit that lists it for a trial.
test('a MEASURED_E2E or foreground group on MAC_SHARED_E2E stays on the exclusive instance, and the summary says so', () => {
  const { outputs, summary } = plan({
    MEASURED_E2E: 'artifacts-perf',
    MAC_SHARED_E2E: 'artifacts-perf widgets default library',
    HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:artifacts-perf,e2e:widgets,e2e:default,e2e:library\nRunner: macos',
  });
  assert.deepEqual(placement(outputs), { 'artifacts-perf': [homeMac, 70], widgets: [mac, 40], default: [mac, 40], library: [sharedMac, 90] });
  assert.match(summary, /\. Shared Mac instances: e2e:library\. On MAC_SHARED_E2E but measured or foreground, so alone: e2e:artifacts-perf, e2e:widgets, e2e:default\.\n$/);
});

// A name joins MAC_SHARED_E2E on trial evidence (the spec's M4): it must be a job the plan can place there.
test('every MAC_SHARED_E2E name is unit:darwin or a class-1 Mac group, neither measured nor foreground', () => {
  const workflow = readWorkflow();
  const list = (name) => workflowList(workflow, name).split(/\s+/).filter(Boolean);
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const name of list('MAC_SHARED_E2E')) {
    if (name === 'unit:darwin') continue;
    assert.ok(name !== 'default' && !list('POOL_E2E').includes(name) && !list('LIVE_E2E').includes(name), `${name} is an e2e group that runs on the Mac`);
    assert.ok(!list('MEASURED_E2E').includes(name), `${name} is not measured`);
    assert.doesNotMatch(scripts[name === 'default' ? 'e2e' : `e2e:${name}`] ?? '', /MAWS_E2E_FOREGROUND=1/, `${name} is not foreground`);
  }
});

// ci-kit's VM lane (the same spec, "The VM lane", its V3): a group on MAC_VM_E2E asks for [ci-kit-mac-solo], which the
// exclusive instance and ci-kit's macOS guest both carry, so it runs on whichever desktop is free. On the exclusive
// instance its start waits the exclusive bound as any exclusive job's does; in the guest it waits nowhere. A `Lane: vm`
// trailer (ci-gate.sh --lane vm) sends the run's MAC_VM_E2E groups to the guest alone, [ci-kit-mac-vm], and `Lane: vm-trial`
// to the trial slot's label, which only a candidate image's trial clone carries.
const soloMac = ['ci-kit-mac-solo'];
const vmMac = ['ci-kit-mac-vm'];
const vmTrialMac = ['ci-kit-mac-vm-trial'];

test("MAC_VM_E2E sends its groups and unit:darwin to [ci-kit-mac-solo], the exclusive wait on their timeout; the run's other Mac jobs keep today's labels", () => {
  const asked = 'ci-gate: test\n\nGates: unit:darwin,e2e:library,e2e:document-app,e2e:widgets\nRunner: macos';
  const { outputs, summary } = plan({ MAC_VM_E2E: 'document-app widgets unit:darwin', HEAD_MESSAGE: asked });
  assert.deepEqual(placement(outputs), { library: [mac, 40], 'document-app': [soloMac, 75], widgets: [soloMac, 75] });
  assert.equal(outputs.unit_darwin_runner, JSON.stringify(soloMac));
  assert.deepEqual(JSON.parse(outputs.timeouts), { static: 30, unit: 30, probes: 30, unit_darwin: 40 });
  assert.match(summary, /\. Solo Mac \(the exclusive instance or the guest, whichever is free\): unit:darwin, e2e:document-app, e2e:widgets\. Out\/ built on the hosted Linux runner \(e2e-build\) for the guest-eligible jobs: harness, plain\.\n$/);
  // The list is the workflow's, whatever started the run.
  assert.deepEqual(placement(plan({ MAC_VM_E2E: 'widgets', EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:widgets', INPUT_RUNNER: 'macos' }).outputs), { widgets: [soloMac, 75] });
  // Off the Mac a listed group keeps its runner: the Linux lane's, the pool's for a POOL_E2E group.
  const linuxRun = plan({ ...lists, MAC_VM_E2E: 'library desk-web', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library,e2e:desk-web\nRunner: linux\nClass1a: pool' });
  assert.deepEqual(placement(linuxRun.outputs), { library: [hosted, 30], 'desk-web': [box, 30] });
  assert.doesNotMatch(linuxRun.summary, /Solo Mac|MAC_VM_E2E/);
});

test('guest e2e jobs allow uplink time without extending the test step or non-guest jobs', () => {
  for (const [lane, runner, testTimeout] of [['', soloMac, 40], ['vm', vmMac, 30], ['vm-trial', vmTrialMac, 30]]) {
    for (const route of ['mirror', 'direct']) {
      const { outputs } = plan({
        MAC_VM_E2E: 'library', HOSTED_MAC_E2E: 'document', HOSTED_MAC_ROUTE: route,
        HEAD_MESSAGE: `Gates: e2e:library,e2e:side,e2e:document\nRunner: macos\nLane: ${lane}`,
      });
      const [guest, host, hosted] = JSON.parse(outputs.e2e);
      assert.deepEqual([guest.group, JSON.parse(guest.runner), guest.test_timeout], ['library', runner, testTimeout]);
      assert.equal(guest.timeout, guest.test_timeout + 35);
      assert.deepEqual([host.group, JSON.parse(host.runner), host.timeout], ['side', mac, 40]);
      assert.deepEqual([hosted.group, JSON.parse(hosted.runner), hosted.timeout], ['document', route === 'direct' ? 'macos-26' : waiter, route === 'direct' ? 45 : 100]);
      for (const entry of [host, hosted]) assert.equal(Object.hasOwn(entry, 'test_timeout'), false, `${lane} ${route} ${entry.group}`);
    }
  }
  const { outputs } = plan({ MAC_VM_E2E: 'library', E2E_MINUTES: 'library=50', HEAD_MESSAGE: 'Gates: e2e:library\nRunner: macos' });
  assert.deepEqual(JSON.parse(outputs.e2e).map(({ timeout, test_timeout }) => [timeout, test_timeout]), [[95, 60]]);
  for (const job of ['e2e', 'e2e-vm']) {
    const body = jobBody(readWorkflow(), job);
    assert.match(body, /\n {4}timeout-minutes: \$\{\{ matrix\.timeout \}\}\n/);
    assert.match(body, /\n {6}- id: e2e\n(?: {8}#.*\n)* {8}timeout-minutes: \$\{\{ matrix\.test_timeout \|\| matrix\.timeout \}\}\n {8}env:\n/);
  }
});

// The guest runs at 1.3-1.7x the host's time on other hardware, and the measured bounds are the host's; a shared job
// leaves the exclusive instance alone, the scarcer of the two; a `Lane:` asks for the guest on purpose.
test('a MEASURED_E2E group on MAC_VM_E2E keeps the home Mac under any Lane:; a group on both lists runs shared unless a Lane: names the guest', () => {
  const lists = { MEASURED_E2E: 'artifacts-perf', MAC_SHARED_E2E: 'library widgets', MAC_VM_E2E: 'artifacts-perf library widgets document-app' };
  const gates = 'Gates: e2e:artifacts-perf,e2e:library,e2e:widgets,e2e:document-app,e2e:side\nRunner: macos';
  const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}` });
  // widgets is foreground, so never shared: on MAC_VM_E2E it is solo.
  assert.deepEqual(placement(outputs), { 'artifacts-perf': [homeMac, 70], library: [sharedMac, 90], widgets: [soloMac, 75], 'document-app': [soloMac, 75], side: [mac, 40] });
  assert.match(summary, / Shared Mac instances: e2e:library\. On MAC_SHARED_E2E but measured or foreground, so alone: e2e:widgets\. Solo Mac \(the exclusive instance or the guest, whichever is free\): e2e:widgets, e2e:document-app\. On MAC_VM_E2E but measured, so on the exclusive instance: e2e:artifacts-perf\. Out\/ built on the hosted Linux runner \(e2e-build\) for the guest-eligible jobs: harness, plain\.\n$/);
  for (const [lane, guest] of [['vm', vmMac], ['vm-trial', vmTrialMac]]) {
    for (const scenario of [{ HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: ${lane.toUpperCase()}` }, { EVENT: 'workflow_dispatch', INPUT_GATES: gates.split('\n')[0].slice(7), INPUT_RUNNER: 'macos', INPUT_LANE: lane, HEAD_MESSAGE: 'Lane: vm-trial' }]) {
      const laned = plan({ ...lists, ...scenario });
      assert.deepEqual(placement(laned.outputs), { 'artifacts-perf': [homeMac, 70], library: [guest, 65], widgets: [guest, 65], 'document-app': [guest, 65], side: [mac, 40] }, `${lane} ${JSON.stringify(scenario)}`);
      assert.match(laned.summary, new RegExp(` Lane: ${lane}, on \\[${guest[0]}\\] alone: e2e:library, e2e:widgets, e2e:document-app\\. On MAC_VM_E2E but measured, so on the exclusive instance: e2e:artifacts-perf\\. Out/ built on the hosted Linux runner \\(e2e-build\\) for the guest-eligible jobs: harness, plain\\.\\n$`), lane);
    }
  }
  // unit:darwin on both lists: shared, and in the guest under a Lane:.
  assert.equal(plan({ MAC_SHARED_E2E: 'unit:darwin', MAC_VM_E2E: 'unit:darwin', HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin' }).outputs.unit_darwin_runner, JSON.stringify(sharedMac));
  const guestUnit = plan({ MAC_SHARED_E2E: 'unit:darwin', MAC_VM_E2E: 'unit:darwin', HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nLane: vm' }).outputs;
  assert.equal(guestUnit.unit_darwin_runner, JSON.stringify(vmMac));
  assert.equal(JSON.parse(guestUnit.timeouts).unit_darwin, 30);
});

test('a Lane: the plan does not know is refused, whether a trailer or a dispatch names it; none is the default routing', () => {
  for (const scenario of [{ HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library\nRunner: macos\nLane: host' }, { EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library', INPUT_RUNNER: 'macos', INPUT_LANE: 'guest' }]) {
    const { status, stderr } = refusal({ MAC_VM_E2E: 'library', ...scenario });
    assert.equal(status, 1, JSON.stringify(scenario));
    assert.match(stderr, /^gate-plan: no such lane: (host|guest) \(vm, vm-trial, hosted or no-hosted, through ci-gate\.sh --lane; none for the default routing\)\n$/);
  }
  // A dispatch reads its input alone, as it does for every other trailer.
  assert.deepEqual(placement(plan({ MAC_VM_E2E: 'library', EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library', INPUT_RUNNER: 'macos', HEAD_MESSAGE: 'Lane: vm' }).outputs), { library: [soloMac, 75] });
});

// A name joins MAC_VM_E2E on trial evidence (the spec's V4): it must be a job the plan can place on a Mac, a class-1 group
// or one a run names (composer, layout).
test('every MAC_VM_E2E name is unit:darwin or an e2e group that runs on the Mac, not measured and built through e2e-build', () => {
  const workflow = readWorkflow();
  const list = (name) => workflowList(workflow, name).split(/\s+/).filter(Boolean);
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const name of list('MAC_VM_E2E')) {
    if (name === 'unit:darwin') continue;
    assert.ok(!list('POOL_E2E').includes(name) && !list('LIVE_E2E').includes(name), `${name} is an e2e group that runs on the Mac`);
    assert.ok(!list('MEASURED_E2E').includes(name), `${name} is not measured`);
    // default's script builds nothing: its job runs `pnpm build` on the host and restores the plain out/ in the guest.
    if (name === 'default') assert.doesNotMatch(scripts.e2e, /e2e-build|electron-vite/, 'default builds in its job, not its script');
    else assert.match(scripts[`e2e:${name}`], /^scripts\/e2e-build\.sh (harness|plain) && /, `${name} restores an e2e-build variant in the guest`);
  }
});

// The same spec's Decision Log, "out/ is built on the pool": the guest's 4 GB cannot run `electron-vite build`, so a job on
// the guest's labels (solo, vm or vm-trial) restores the out/ the pool's e2e-build job made at the tested sha, its variant
// read from its script's leading `scripts/e2e-build.sh <variant> &&`. `e2e` stays every e2e job of the run, which
// ci-gate-alerts.mjs and default's derivation read; `e2e_host` and `e2e_vm` split it between the e2e and e2e-vm jobs.
const matrix = (output) => JSON.parse(output).map((entry) => [entry.group, entry.variant, JSON.parse(entry.runner)]);

test("a job on the guest's labels is guest-eligible: e2e_vm with its variant, e2e_host the rest, e2e both; e2e_build its variants, on class 1a's Linux box", () => {
  const gates = 'Gates: unit:darwin,e2e:library,e2e:document-app,e2e:widgets,e2e:c12\nRunner: macos\nClass1a: linux';
  for (const [lane, guest] of [['', soloMac], ['\nLane: vm', vmMac], ['\nLane: vm-trial', vmTrialMac]]) {
    const { outputs, summary } = plan({ MAC_VM_E2E: 'document-app widgets c12 unit:darwin', HEAD_MESSAGE: `ci-gate: test\n\n${gates}${lane}` });
    assert.deepEqual(matrix(outputs.e2e_vm), [['document-app', 'plain', guest], ['widgets', 'harness', guest], ['c12', 'plain', guest]], lane);
    assert.deepEqual(matrix(outputs.e2e_host), [['library', undefined, mac]], lane);
    const all = JSON.parse(outputs.e2e);
    assert.deepEqual(all.filter((entry) => entry.variant === undefined), JSON.parse(outputs.e2e_host), lane);
    assert.deepEqual(all.filter((entry) => entry.variant !== undefined), JSON.parse(outputs.e2e_vm), lane);
    assert.deepEqual(JSON.parse(outputs.e2e_build), ['harness', 'plain'], lane);
    // Class 1a is on hosted Linux, so e2e-build is too, and no job of the run takes the pool.
    assert.equal(outputs.e2e_build_runner, JSON.stringify(hosted), lane);
    assert.equal(outputs.pool, 'false', lane);
    // unit:darwin builds no out/: it keeps the label the lists give it, and needs no e2e-build.
    assert.equal(outputs.unit_darwin_runner, JSON.stringify(guest), lane);
    assert.match(summary, / Out\/ built on the hosted Linux runner \(e2e-build\) for the guest-eligible jobs: harness, plain\.\n$/, lane);
  }
  // Class 1a on the pool (the repository's GATE_RUNNER, or the trailer) builds out/ on the pool's cpus-4 box, which is up for it.
  for (const pooled of [{ HEAD_MESSAGE: `ci-gate: test\n\n${gates.replace('Class1a: linux', 'Class1a: pool')}` }, { GATE_RUNNER: 'pool', HEAD_MESSAGE: `ci-gate: test\n\n${gates.replace('\nClass1a: linux', '')}` }]) {
    const { outputs, summary } = plan({ MAC_VM_E2E: 'document-app widgets c12 unit:darwin', ...pooled });
    assert.deepEqual(JSON.parse(outputs.e2e_build_runner), box);
    assert.equal(outputs.pool, 'true');
    assert.match(summary, / Out\/ built on the pool \(e2e-build\) for the guest-eligible jobs: harness, plain\.\n$/);
  }
  // Class 1a on macos builds out/ on hosted Linux too.
  assert.equal(plan({ MAC_VM_E2E: 'widgets', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:widgets\nRunner: macos\nClass1a: macos' }).outputs.e2e_build_runner, JSON.stringify(hosted));
  const one = plan({ MAC_VM_E2E: 'widgets', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:widgets,unit:darwin\nRunner: macos\nClass1a: linux' }).outputs;
  assert.deepEqual(JSON.parse(one.e2e_build), ['harness']);
  // unit:darwin alone on the guest's labels builds nothing.
  const unitOnly = plan({ MAC_VM_E2E: 'unit:darwin', HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nRunner: macos\nClass1a: linux' }).outputs;
  assert.deepEqual([unitOnly.unit_darwin_runner, unitOnly.e2e_vm, unitOnly.e2e_build, unitOnly.pool], [JSON.stringify(soloMac), '[]', '[]', 'false']);
});

// default alone runs the bare set, every spec: more than a guest job holds once the uplink's transfers are counted
// (run 43435030658, cut at ci-kit's 50-minute guest bound). Beside another e2e group, or one a DefaultBeside names, it
// runs its own specs and may take the guest.
test('a bare default (no other e2e group, no DefaultBeside) stays on the exclusive instance; beside others it is guest-eligible', () => {
  const lists = { MAC_VM_E2E: 'default widgets' };
  const entry = (outputs) => JSON.parse(outputs.e2e).find((job) => job.group === 'default');
  // Under Lane: vm too when no class 1 group is there to run beside: its own specs would be every spec.
  for (const lane of ['', '\nLane: vm']) {
    const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:default\nRunner: macos${lane}` });
    assert.deepEqual([JSON.parse(entry(outputs).runner), entry(outputs).build, entry(outputs).variant], [mac, true, undefined], lane);
    assert.deepEqual([outputs.e2e_vm, outputs.e2e_build, outputs.default_beside], ['[]', '[]', '[]'], lane);
    assert.match(summary, / On MAC_VM_E2E but the bare set \(no other e2e group, no DefaultBeside\), so on the exclusive instance: e2e:default\./, lane);
  }
  const withClass1 = plan({ ...lists, CLASS1_E2E: 'default widgets', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:default\nRunner: macos' }).outputs;
  assert.deepEqual([JSON.parse(entry(withClass1).runner), withClass1.e2e_build, withClass1.default_beside], [mac, '[]', '[]']);
  const beside = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:default\nRunner: macos\nDefaultBeside: widgets' }).outputs;
  assert.deepEqual([JSON.parse(entry(beside).runner), entry(beside).variant], [soloMac, 'plain']);
  const withOther = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:default,e2e:widgets\nRunner: macos' }).outputs;
  assert.deepEqual([JSON.parse(entry(withOther).runner), entry(withOther).variant], [soloMac, 'plain']);
  // A dispatch carries no DefaultBeside: default alone there is the bare set too.
  const dispatched = plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:default', INPUT_RUNNER: 'macos', HEAD_MESSAGE: 'DefaultBeside: widgets' }).outputs;
  assert.deepEqual(JSON.parse(entry(dispatched).runner), mac);
});

// Ticket 1184: a session that knows the host is held asks for the guest with Lane: vm, and a push planned while the
// mini's published verdict holds the host lane (and not the VM lane) would otherwise wait out the hold. The bare set
// does not fit a guest job, so there default runs its own specs, as inside the whole class 1 set (CLASS1_E2E as its
// DefaultBeside), restoring e2e-build's plain out/.
const bareNow = Date.parse('2026-12-19T18:32:00Z');
const bareScripts = { e2e: 'MAWS_E2E_FOREGROUND=1 playwright test', 'e2e:widgets': 'scripts/e2e-build.sh harness && playwright test', 'e2e:side': 'scripts/e2e-build.sh plain && playwright test', 'e2e:desk-web': 'pnpm --filter desk-web e2e' };
const barePlan = ({ trailers = '', lanes, now = bareNow, ...extra } = {}) =>
  planOf({ CLASS1_E2E: 'default widgets side desk-web', MAC_VM_E2E: 'default widgets side', POOL_E2E: 'desk-web', E2E_MINUTES: 'default=45', ...(lanes !== undefined && { MAC_MINI_LANES: JSON.stringify(lanes) }), ...extra, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:default\nRunner: macos${trailers}` }, bareScripts, now);
const bareEntry = (outputs) => JSON.parse(outputs.e2e).find((job) => job.group === 'default');
const bareShape = (outputs) => [JSON.parse(bareEntry(outputs).runner), bareEntry(outputs).build, bareEntry(outputs).variant, JSON.parse(outputs.e2e_build), JSON.parse(outputs.default_beside)];
const verdict = (host, vm, extra = {}) => ({ v: 1, at: '2026-12-19T18:31:18Z', host, vm, why: 'quiet window', windows: [], ...extra });

test('ticket 1184: a bare default under Lane: vm takes the guest alone, its own specs beside the class 1 set, with e2e-build plain', () => {
  for (const [lane, runner] of [['vm', vmMac], ['vm-trial', vmTrialMac]]) {
    const { outputs, summary, stdout } = barePlan({ trailers: `\nLane: ${lane}` });
    assert.deepEqual(bareShape(outputs), [runner, false, 'plain', ['plain'], ['widgets', 'side', 'desk-web']], lane);
    assert.deepEqual(matrix(outputs.e2e_vm), [['default', 'plain', runner]], lane);
    assert.deepEqual([outputs.e2e_host, bareEntry(outputs).timeout, bareEntry(outputs).test_timeout], ['[]', 80, 45], lane);
    assert.match(summary, new RegExp(` Lane: ${lane}, on \\[${runner}\\] alone: e2e:default\\.`), lane);
    assert.match(summary, new RegExp(` The bare set does not fit a guest job, so under Lane: ${lane} e2e:default runs its own specs, as beside the class 1 set \\(CLASS1_E2E\\)\\.`), lane);
    assert.doesNotMatch(summary, /but the bare set/, lane);
    assert.match(stdout, /^default beside: widgets side desk-web$/m, lane);
  }
  // A dispatch's lane input does the same.
  const dispatched = planOf({ CLASS1_E2E: 'default widgets', MAC_VM_E2E: 'default widgets', EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:default', INPUT_RUNNER: 'macos', INPUT_LANE: 'vm' }, bareScripts, bareNow).outputs;
  assert.deepEqual(bareShape(dispatched), [vmMac, false, 'plain', ['plain'], ['widgets']]);
});

test('ticket 1184: a bare default with no lane is guest-eligible only while the mini holds the host lane and not the VM lane', () => {
  const moved = [soloMac, false, 'plain', ['plain'], ['widgets', 'side', 'desk-web']];
  const kept = [mac, true, undefined, [], []];
  // The verdict, fresh: the host held and the VM free is the one case that moves.
  const held = barePlan({ lanes: verdict('held', 'free') });
  assert.deepEqual(bareShape(held.outputs), moved);
  assert.equal(bareEntry(held.outputs).timeout, 90);
  assert.match(held.summary, / The bare set does not fit a guest job, so with the host lane held e2e:default runs its own specs, as beside the class 1 set \(CLASS1_E2E\)\./);
  assert.match(held.summary, / Solo Mac \(the exclusive instance or the guest, whichever is free\): e2e:default\./);
  for (const [why, lanes] of [['both free', verdict('free', 'free')], ['both held', verdict('held', 'held')], ['VM alone held', verdict('free', 'held')], ['no value', undefined], ['stale', verdict('held', 'free', { at: '2026-12-19T18:26:59Z' })], ['ahead of the clock', verdict('held', 'free', { at: '2026-12-19T18:33:00Z' })], ['another version', verdict('held', 'free', { v: 2 })], ['no VM verdict', verdict('held', null)], ['an unknown VM verdict', verdict('held', 'busy')], ['an unknown host verdict', verdict('HELD', 'free')]]) {
    const { outputs, summary } = barePlan({ lanes });
    assert.deepEqual(bareShape(outputs), kept, why);
    assert.match(summary, / On MAC_VM_E2E but the bare set \(no other e2e group, no DefaultBeside\), so on the exclusive instance: e2e:default\./, why);
  }
  // An explicit Lane: other than the guest's is the run's own choice of where its groups go, and keeps the bare set.
  for (const trailers of ['\nLane: hosted', '\nLane: no-hosted']) assert.deepEqual(bareShape(barePlan({ lanes: verdict('held', 'free'), trailers }).outputs), kept, trailers);
  // A window in force is an absolute time, so it counts whatever the value's age; one not yet started does not.
  const window = (from, lanes) => ({ from, until: '2026-12-19T22:55Z', lanes, why: 'quiet window' });
  const stale = { at: '2026-12-19T17:00:00Z' };
  assert.deepEqual(bareShape(barePlan({ lanes: verdict('free', 'free', { ...stale, windows: [window('2026-12-19T18:01Z', ['host'])] }) }).outputs), moved);
  assert.deepEqual(bareShape(barePlan({ lanes: verdict('free', 'free', { ...stale, windows: [window('2026-12-19T18:01Z', ['host', 'vm'])] }) }).outputs), kept);
  assert.deepEqual(bareShape(barePlan({ lanes: verdict('free', 'free', { ...stale, windows: [window('2026-12-19T19:00Z', ['host'])] }) }).outputs), kept);
  assert.deepEqual(bareShape(barePlan({ lanes: verdict('held', 'held', { windows: [window('2026-12-19T18:01Z', ['host'])] }) }).outputs), kept);
  // A run that cannot take the guest keeps the bare set where it was: default measured or home, a Linux lane.
  assert.deepEqual(JSON.parse(barePlan({ lanes: verdict('held', 'free'), MEASURED_E2E: 'default' }).outputs.default_beside), []);
  assert.deepEqual(JSON.parse(barePlan({ lanes: verdict('held', 'free'), MAC_HOME_E2E: 'default' }).outputs.default_beside), []);
  const linux = planOf({ CLASS1_E2E: 'default widgets', MAC_VM_E2E: 'default widgets', LINUX_E2E: 'default', MAC_MINI_LANES: JSON.stringify(verdict('held', 'free')), HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:default\nRunner: linux' }, bareScripts, bareNow).outputs;
  assert.deepEqual([JSON.parse(bareEntry(linux).runner), linux.e2e_build, linux.default_beside], ['ubuntu-24.04', '[]', '[]']);
  // Beside a DefaultBeside, default is guest-eligible already and its derivation's inputs are its own.
  assert.deepEqual(bareShape(barePlan({ lanes: verdict('held', 'free'), trailers: '\nDefaultBeside: side' }).outputs), [soloMac, false, 'plain', ['plain'], ['side']]);
});

// A group like desk-web-hub builds and runs in another package: it restores no e2e-build variant.
test("a MAC_VM_E2E group not built through scripts/e2e-build.sh stays off the guest's labels, whatever the Lane:, and the summary says so", () => {
  const gates = 'Gates: e2e:desk-web-hub,e2e:widgets\nRunner: macos';
  const { outputs, summary } = plan({ MAC_VM_E2E: 'desk-web-hub widgets', HEAD_MESSAGE: `ci-gate: test\n\n${gates}` });
  assert.deepEqual(placement(outputs), { 'desk-web-hub': [mac, 40], widgets: [soloMac, 75] });
  assert.deepEqual(matrix(outputs.e2e_vm), [['widgets', 'harness', soloMac]]);
  assert.deepEqual(JSON.parse(outputs.e2e_host).map((entry) => entry.group), ['desk-web-hub']);
  assert.match(summary, /\. Solo Mac \(the exclusive instance or the guest, whichever is free\): e2e:widgets\. On MAC_VM_E2E but not built through scripts\/e2e-build\.sh, so off the guest: e2e:desk-web-hub\. Out\/ built on the hosted Linux runner \(e2e-build\) for the guest-eligible jobs: harness\.\n$/);
  const laned = plan({ MAC_VM_E2E: 'desk-web-hub widgets', MAC_SHARED_E2E: 'desk-web-hub', HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: vm` });
  // On both lists, it runs shared, as a group off MAC_VM_E2E would.
  assert.deepEqual(placement(laned.outputs), { 'desk-web-hub': [sharedMac, 90], widgets: [vmMac, 65] });
  assert.match(laned.summary, / On MAC_VM_E2E but not built through scripts\/e2e-build\.sh, so off the guest: e2e:desk-web-hub\./);
  // Nothing guest-eligible, nothing built.
  const none = plan({ MAC_VM_E2E: 'desk-web-hub', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:desk-web-hub\nRunner: macos\nLane: vm' }).outputs;
  assert.deepEqual([none.e2e_host, none.e2e_vm, none.e2e_build, none.pool], [none.e2e, '[]', '[]', 'false']);
});

// default's out/ is the plain variant: on the host its job runs the whole `pnpm build` (desk-web and desk-hub with it,
// which none of its specs reads), and on the guest's labels it restores e2e-build's plain out/ and builds nothing. Its
// own specs are derived from the run's group names alone (e2e-default-specs.mjs, which its test pins on this tree for
// both placements), so the plan hands the derivation the same groups and DefaultBeside wherever default goes.
test("default on MAC_VM_E2E is guest-eligible on the plain variant, builds only on the host, and its derivation's inputs are the same either way", () => {
  const gates = 'Gates: e2e:default,e2e:widgets,e2e:artifacts-perf\nRunner: macos\nDefaultBeside: library';
  const lists = { MEASURED_E2E: 'artifacts-perf', MAC_VM_E2E: 'widgets artifacts-perf' };
  const host = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}` }).outputs;
  const solo = plan({ ...lists, MAC_VM_E2E: 'widgets artifacts-perf default', HEAD_MESSAGE: `ci-gate: test\n\n${gates}` }).outputs;
  const vm = plan({ ...lists, MAC_VM_E2E: 'widgets artifacts-perf default', HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: vm` }).outputs;
  const entry = (outputs) => JSON.parse(outputs.e2e).find((job) => job.group === 'default');
  assert.deepEqual([entry(host).build, entry(host).variant, JSON.parse(entry(host).runner)], [true, undefined, mac]);
  assert.deepEqual([entry(solo).build, entry(solo).variant, JSON.parse(entry(solo).runner)], [false, 'plain', soloMac]);
  assert.deepEqual([entry(vm).build, entry(vm).variant, JSON.parse(entry(vm).runner)], [false, 'plain', vmMac]);
  assert.deepEqual(matrix(host.e2e_vm), [['widgets', 'harness', soloMac]]);
  assert.deepEqual(matrix(solo.e2e_vm), [['default', 'plain', soloMac], ['widgets', 'harness', soloMac]]);
  assert.deepEqual([JSON.parse(host.e2e_build), JSON.parse(solo.e2e_build)], [['harness'], ['harness', 'plain']]);
  // The measured group keeps the home Mac in all three.
  for (const outputs of [host, solo, vm]) assert.deepEqual(JSON.parse(JSON.parse(outputs.e2e).find((job) => job.group === 'artifacts-perf').runner), homeMac);
  // What e2e-default-specs.mjs reads: the e2e matrix's group names and default_beside.
  const read = (outputs) => [JSON.parse(outputs.e2e).map((job) => job.group), outputs.default_beside];
  assert.deepEqual(read(solo), read(host));
  assert.deepEqual(read(vm), read(host));
});

// The workflow's proven-VM groups build only the variants this run needs, even when a solo job lands on the host.
test("gate.yml's proven-VM groups split into e2e_vm with just their build variants; Linux and class 1a alone build nothing", () => {
  const workflow = readWorkflow();
  const names = ['CLASS1_E2E', 'LINUX_E2E', 'POOL_E2E', 'LIBREOFFICE_E2E', 'POPPLER_E2E', 'LIVE_E2E', 'LIVE_GUARD_E2E', 'MEASURED_E2E', 'MAC_SHARED_E2E', 'MAC_VM_E2E', 'HOSTED_MAC_E2E', 'MAC_SECRET_E2E', 'MAC_HOME_E2E', 'LAUNCHD_E2E', 'DRY_E2E', 'E2E_MINUTES'];
  // The mini's own placement, as with no group on HOSTED_MAC_E2E; the list's waiters are pinned by their own test below.
  const own = { ...Object.fromEntries(names.map((name) => [name, workflowList(workflow, name)])), HOSTED_MAC_E2E: '' };
  assert.equal(own.MAC_VM_E2E, 'document-app widgets to-human transcript panel c7 code scm library document settings tools dashboard side presentations deliverables browser browser-comment browser-import agents c12 available design-systems browser-chrome composer layout delivery connectors-oauth artifacts browser-cua connectors connectors-direct default');
  const variants = {
    'document-app': 'plain', widgets: 'harness', 'to-human': 'harness', transcript: 'harness', panel: 'harness',
    c7: 'harness', code: 'harness', scm: 'plain', library: 'plain', document: 'harness',
    settings: 'harness', tools: 'harness', dashboard: 'plain', side: 'harness', presentations: 'plain',
    deliverables: 'harness', browser: 'harness', 'browser-comment': 'harness', 'browser-import': 'harness',
    agents: 'harness', c12: 'plain', available: 'harness', 'design-systems': 'plain', 'browser-chrome': 'harness',
    composer: 'harness', layout: 'plain', delivery: 'plain', 'connectors-oauth': 'plain', artifacts: 'plain',
    'browser-cua': 'harness', connectors: 'plain', 'connectors-direct': 'plain', default: 'plain',
  };
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const [group, variant] of Object.entries(variants)) if (group !== 'default') assert.ok(scripts[`e2e:${group}`].startsWith(`scripts/e2e-build.sh ${variant} && `), group);
  const today = { ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  const linuxGroups = own.LINUX_E2E.split(/\s+/);
  const linuxGates = `Gates: static,unit,probes,${linuxGroups.map((group) => `e2e:${group}`).join(',')}\nRunner: linux`;
  const defaultHost = own.CLASS1_E2E.split(/\s+/).filter((group) => !(group in variants) && (group === 'default' ? 'e2e' : `e2e:${group}`) in scripts).map((group) => [group, undefined, own.POOL_E2E.split(/\s+/).includes(group) ? box : own.MAC_HOME_E2E.split(/\s+/).includes(group) ? homeMac : group === 'daemon-unit' ? ec2Mac : mac]);
  const defaultGuests = ['default', 'artifacts', 'library', 'side', 'tools', 'to-human', 'deliverables', 'panel', 'browser', 'browser-comment', 'browser-import', 'settings', 'transcript', 'code',
    'agents', 'widgets', 'c7', 'scm', 'c12', 'available', 'document', 'document-app', 'presentations', 'design-systems', 'browser-cua', 'browser-chrome', 'dashboard', 'connectors', 'connectors-direct', 'connectors-oauth', 'delivery'];
  const runs = [
    ['the default macOS set', 'ci-gate: test', defaultHost, defaultGuests, ['harness', 'plain'], 'true'],
    ['a Linux run', `ci-gate: test\n\n${linuxGates}`, linuxGroups.map((group) => [group, undefined, own.POOL_E2E.split(/\s+/).includes(group) ? box : hosted]), [], [], 'true'],
    ['a Linux run off the pool', `ci-gate: test\n\n${linuxGates}\nClass1a: linux`, linuxGroups.map((group) => [group, undefined, hosted]), [], [], 'false'],
    ['class 1a alone', 'ci-gate: test\n\nGates: static,unit,probes', [], [], [], 'true'],
    ['class 1a off the pool', 'ci-gate: test\n\nGates: static,unit,probes\nClass1a: linux', [], [], [], 'false'],
    ['both variants without class 1a', 'ci-gate: test\n\nGates: e2e:terminal,e2e:document-app,e2e:widgets\nRunner: macos\nClass1a: linux', [['terminal', undefined, mac]], ['document-app', 'widgets'], ['harness', 'plain'], 'false'],
    ['plain alone', 'ci-gate: test\n\nGates: e2e:document-app\nRunner: macos\nClass1a: linux', [], ['document-app'], ['plain'], 'false'],
    ['two groups sharing harness', 'ci-gate: test\n\nGates: e2e:widgets,e2e:to-human\nRunner: macos\nClass1a: linux', [], ['widgets', 'to-human'], ['harness'], 'false'],
    ['no listed group', 'ci-gate: test\n\nGates: e2e:terminal\nRunner: macos\nClass1a: linux', [['terminal', undefined, mac]], [], [], 'false'],
  ];
  for (const [name, message, host, guests, builds, pool] of runs) {
    for (const [lane, guest] of [['', soloMac], ['vm', vmMac], ['vm-trial', vmTrialMac]]) {
      const context = `${name}, lane=${lane || 'default'}`;
      const { outputs } = plan({ ...today, HEAD_MESSAGE: `${message}${lane ? `\n\nLane: ${lane}` : ''}` });
      assert.deepEqual(matrix(outputs.e2e_host), host, context);
      assert.deepEqual(matrix(outputs.e2e_vm), guests.map((group) => [group, variants[group], guest]), context);
      const all = JSON.parse(outputs.e2e);
      assert.deepEqual(all.filter((entry) => !guests.includes(entry.group)), JSON.parse(outputs.e2e_host), context);
      assert.deepEqual(all.filter((entry) => guests.includes(entry.group)), JSON.parse(outputs.e2e_vm), context);
      assert.ok(JSON.parse(outputs.e2e_host).every((entry) => !('variant' in entry)), context);
      assert.deepEqual(JSON.parse(outputs.e2e_build), builds, context);
      // e2e-build follows class 1a: the pool's box under the repository's GATE_RUNNER, hosted Linux under Class1a: linux.
      assert.deepEqual(JSON.parse(outputs.e2e_build_runner), message.includes('Class1a: linux') ? hosted : box, context);
      assert.equal(outputs.pool, pool, context);
    }
  }
});

test("gate.yml builds out/ on the pool for the guest-eligible jobs, and runs them in e2e-vm with the e2e job's env and steps, restoring under REQUIRE", () => {
  const raw = rawWorkflow();
  const workflow = readWorkflow();
  for (const output of ['e2e_host', 'e2e_vm', 'e2e_build', 'e2e_build_runner']) assert.match(workflow, new RegExp(`\\n {6}${output}: \\$\\{\\{ steps\\.plan\\.outputs\\.${output} \\}\\}\\n`), output);
  // e2e-build: each variant at this sha, stored by the script itself, uploaded as e2e-build-<sha>-<variant> holding
  // <sha>/<variant>/{out,digest}.
  const build = jobBody(workflow, 'e2e-build');
  assert.match(build, /^ {4}needs: plan\n {4}if: needs\.plan\.outputs\.e2e_build != '\[\]'\n {4}runs-on: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_build_runner\) \}\}\n/);
  assert.match(build, /\n {8}variant: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_build\) \}\}\n/);
  assert.match(build, /\n {10}export MAWS_E2E_BUILD_CACHE=\$RUNNER_TEMP\/maws-e2e-build MAWS_E2E_BUILD_KEY=\$GITHUB_SHA\n {10}\S.* scripts\/e2e-build\.sh "\$VARIANT"\n/);
  assert.doesNotMatch(build, /MAWS_E2E_BUILD_REQUIRE/);
  assert.match(build, /\n {6}- uses: actions\/upload-artifact@v7\n {8}with:\n {10}name: e2e-build-\$\{\{ github\.sha \}\}-\$\{\{ matrix\.variant \}\}\n {10}path: \$\{\{ runner\.temp \}\}\/maws-e2e-build\/\n/);
  // e2e takes e2e_host; e2e-vm takes e2e_vm once e2e-build is done, under the same name, runner and timeout.
  const host = jobBody(workflow, 'e2e');
  const vm = jobBody(workflow, 'e2e-vm');
  assert.match(host, /^ {4}needs: plan\n {4}if: needs\.plan\.outputs\.e2e_host != '\[\]'\n/);
  assert.match(host, /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_host\) \}\}\n/);
  assert.match(vm, /^ {4}needs: \[plan, e2e-build\]\n {4}if: needs\.plan\.outputs\.e2e_vm != '\[\]'\n/);
  assert.match(vm, /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_vm\) \}\}\n/);
  for (const line of ['    runs-on: ${{ fromJSON(matrix.runner) }}', '    timeout-minutes: ${{ matrix.timeout }}']) {
    assert.ok(host.includes(`\n${line}\n`) && vm.includes(`\n${line}\n`), line);
  }
  const renderName = (body) => /^ +name: (.+)$/m.exec(body)[1].replace(/\$\{\{ (.*?) \}\}/g, (_, expression) => Function('matrix', `return (${expression})`)({ group: 'document' }));
  assert.equal(renderName(host), 'e2e:document');
  assert.equal(renderName(vm), 'e2e:document');
  // The env and the steps are the e2e job's by alias, so every invariant above on the e2e job's holds for e2e-vm's.
  assert.match(jobBody(raw, 'e2e'), /\n {4}env: &e2e-env\n[^]*\n {4}steps: &e2e-steps\n/);
  assert.match(jobBody(raw, 'e2e-vm'), /\n {4}env: \*e2e-env\n {4}steps: \*e2e-steps\n?$/);
  const tail = (body) => body.slice(body.indexOf('\n    env:\n')).replace(/^ {4}#.*\n/gm, '').trimEnd();
  assert.equal(tail(vm), tail(host));
  // In those steps an entry with a variant downloads its build and restores it under REQUIRE; one without builds as before.
  assert.match(host, /\n {6}- if: matrix\.variant\n {8}uses: actions\/download-artifact@v8\n {8}with:\n {10}name: e2e-build-\$\{\{ github\.sha \}\}-\$\{\{ matrix\.variant \}\}\n {10}path: \$\{\{ runner\.temp \}\}\/maws-e2e-build\n/);
  assert.match(host, /\n {10}VARIANT: \$\{\{ matrix\.variant \}\}\n/);
  assert.match(host, /\n {10}if \[\[ -n \$VARIANT \]\]; then\n {12}export MAWS_E2E_BUILD_CACHE=\$RUNNER_TEMP\/maws-e2e-build MAWS_E2E_BUILD_KEY=\$GITHUB_SHA MAWS_E2E_BUILD_REQUIRE=1\n {10}elif \[\[ -n \$CACHED \]\]; then export MAWS_E2E_BUILD_CACHE=\$RUNNER_TEMP\/maws-e2e-build MAWS_E2E_BUILD_KEY=\$GITHUB_SHA\n {10}elif \[\[ \$RUNNER_OS == macOS \]\]; then export MAWS_E2E_BUILD_CACHE=\$HOME\/Library\/Caches\/maws-e2e-build\/\$RUNNER_NAME /);
  // An alias with no anchor throws: the regexes and the walk never read a job whose steps they cannot see.
  assert.throws(() => expandAliases(raw.replace('    steps: &e2e-steps\n', '    steps:\n')), /the alias \*e2e-steps has no anchor before it/);
});

// ci-kit's hosted-Mac spec (its docs/doperpowers/specs/2026-10-26-maws-hosted-mac-design.md, Placement): on a macOS lane
// an eligible group on HOSTED_MAC_E2E, or every eligible group of a run under `Lane: hosted`, is a waiter on the pool's
// smallest box, which runs the group on one of GitHub's hosted Macs through SSFSKIM/maws-app and ends with its verdict.
// Eligible: not `default`, not measured, not live, not on MAC_SECRET_E2E, not on POOL_E2E.
const waiter = ['self-hosted', 'ci-kit-pool', 'cpus-2'];
const hostedNote = (groups) => ` Hosted Mac (SSFSKIM/maws-app, each through a waiter on the pool): ${groups.map((group) => `e2e:${group}`).join(', ')}.`;
// The variant a direct entry carries as `cached`: its package script's leading build, as the plan reads it.
const cachedOf = (group) => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const variant = /^scripts\/e2e-build\.sh (harness|plain) && /.exec((scripts[`e2e:${group}`] ?? '').trim())?.[1];
  return variant ? { cached: variant } : {};
};
const ownLists = () => {
  const workflow = readWorkflow();
  const names = ['CLASS1_E2E', 'LINUX_E2E', 'POOL_E2E', 'LIBREOFFICE_E2E', 'POPPLER_E2E', 'LIVE_E2E', 'LIVE_GUARD_E2E', 'MEASURED_E2E', 'MAC_SHARED_E2E', 'MAC_VM_E2E', 'HOSTED_MAC_E2E', 'MAC_SECRET_E2E', 'MAC_HOME_E2E', 'LAUNCHD_E2E', 'DRY_E2E', 'E2E_MINUTES'];
  return Object.fromEntries(names.map((name) => [name, workflowList(workflow, name)]));
};

test('setup skips only unneeded LibreOffice and Poppler on GitHub-hosted Macs, including the real hosted plan', () => {
  const action = readFileSync(join(root, '.github/actions/setup/action.yml'), 'utf8');
  const setupStep = action.slice(action.indexOf('- uses: SSFSKIM/ci-kit/setup@v1')).split(/\n {4}- /)[0];
  const expression = /\n {8}skip: \$\{\{ (.+) \}\}/.exec(setupStep)?.[1] ?? "''";
  // These expression operators have the same behavior in JavaScript and Actions for the string inputs here.
  const evaluate = Function('runner', 'inputs', 'format', 'steps', `return (${expression});`);
  const format = (template, ...args) => template.replace(/\{(\d+)\}/g, (_, index) => args[Number(index)]);
  // The render-free skip step (setup-skip.test.mjs) runs on hosted Linux alone; here it never did.
  const skip = (runner, inputs) => evaluate(runner, inputs, format, { skip: { outputs: {} } }).trim().split(/\s+/).filter(Boolean);
  for (const os of ['macOS', 'Linux']) {
    for (const environment of ['github-hosted', 'self-hosted']) {
      for (const libreoffice of ['true', 'false', '']) {
        for (const poppler of ['true', 'false', '']) {
          const hostedMac = os === 'macOS' && environment === 'github-hosted';
          const omitted = [hostedMac && libreoffice !== 'true' && 'cask:libreoffice', hostedMac && poppler !== 'true' && 'brew:poppler'].filter(Boolean);
          assert.deepEqual(skip({ os, environment }, { libreoffice, poppler }), omitted, `${os}/${environment}/${libreoffice}/${poppler}`);
        }
      }
    }
  }
  // Non-group callers (packaged and macOS unit) omit this input; a fresh self-hosted Mac must still install the cask.
  assert.deepEqual(skip({ os: 'macOS', environment: 'self-hosted' }, {}), []);
  const { outputs } = plan({ ...ownLists(), GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: 'ci-gate: test\n\nLane: hosted' });
  const hosted = JSON.parse(outputs.e2e_hosted);
  assert.deepEqual(hosted.filter((entry) => entry.libreoffice).map((entry) => entry.group).sort(), ['document', 'presentations']);
  assert.equal(hosted.find((entry) => entry.group === 'document-app').libreoffice, false);
  assert.deepEqual(hosted.filter((entry) => entry.poppler).map((entry) => entry.group).sort(), ['dashboard', 'design', 'presentations']);
  for (const entry of hosted) {
    const omitted = [!['document', 'presentations'].includes(entry.group) && 'cask:libreoffice', !['dashboard', 'design', 'presentations'].includes(entry.group) && 'brew:poppler'].filter(Boolean);
    assert.deepEqual(skip({ os: 'macOS', environment: 'github-hosted' }, { libreoffice: String(entry.libreoffice), poppler: String(entry.poppler) }), omitted, entry.group);
  }
});

test('a HOSTED_MAC_E2E group is a waiter on a macOS lane, on the pool with the hosted timeout, and keeps its runner on a Linux lane', () => {
  const lists = { HOSTED_MAC_E2E: 'library document-app', LINUX_E2E: 'library', MAC_VM_E2E: 'document-app' };
  const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library,e2e:document-app,e2e:side\nRunner: macos\nClass1a: linux' });
  assert.deepEqual(placement(outputs), { library: [waiter, 100], 'document-app': [waiter, 100], side: [mac, 40] });
  assert.deepEqual(JSON.parse(outputs.e2e).filter((entry) => entry.hosted).map((entry) => entry.group), ['library', 'document-app']);
  assert.ok(summary.endsWith(`${hostedNote(['library', 'document-app'])}\n`), summary);
  // The list is the workflow's, whatever started the run.
  assert.deepEqual(placement(plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library', INPUT_RUNNER: 'macos' }).outputs), { library: [waiter, 100] });
  // A Linux lane never places a group hosted, with no Lane: or with Lane: hosted.
  for (const trailer of ['', '\nLane: hosted']) {
    const linux = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:library\nRunner: linux${trailer}` });
    assert.deepEqual(placement(linux.outputs), { library: [hosted, 30] }, trailer);
    assert.equal(linux.outputs.e2e_hosted, '[]', trailer);
    assert.doesNotMatch(linux.summary, /Hosted Mac/, trailer);
  }
});

test("Lane: hosted hosts every eligible group of the run, gate.yml's whole default set (--gates all) among them; the rest stay where they would be", () => {
  const own = ownLists();
  assert.equal(own.MAC_SECRET_E2E, 'connectors-oauth discover');
  const today = { ...own, GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  const before = plan({ ...today, HEAD_MESSAGE: 'ci-gate: test' });
  const laned = plan({ ...today, HEAD_MESSAGE: 'ci-gate: test\n\nLane: hosted' });
  const kept = { default: 'default', 'desk-web': 'pool', 'connectors-oauth': 'secret', discover: 'secret, home', 'sheet-page': 'pool', 'fleet-web': 'pool' };
  const was = placement(before.outputs);
  const groups = Object.keys(was);
  assert.ok(groups.length > 30, `the class-1 set (${groups.length} groups)`);
  assert.deepEqual(placement(laned.outputs), Object.fromEntries(groups.map((group) => [group, group in kept ? was[group] : [waiter, 100]])));
  // unit:darwin and class 1a are where they were.
  for (const key of ['unit_darwin', 'unit_darwin_runner', 'static_runner', 'unit_runner', 'probes_runner', 'timeouts']) assert.equal(laned.outputs[key], before.outputs[key], key);
  // e2e-build makes only the variant of the guest-eligible jobs left, default and connectors-oauth on MAC_VM_E2E.
  assert.deepEqual(matrix(laned.outputs.e2e_vm), [['default', 'plain', soloMac], ['connectors-oauth', 'plain', soloMac]]);
  assert.deepEqual(JSON.parse(laned.outputs.e2e_build), ['plain']);
  const hostedGroups = groups.filter((group) => !(group in kept));
  assert.deepEqual(JSON.parse(laned.outputs.e2e_hosted).map((entry) => entry.group), hostedGroups);
  assert.ok(laned.summary.endsWith(`${hostedNote(hostedGroups)} Lane: hosted, but never on a hosted Mac, so where it would be: e2e:default (default), e2e:desk-web (pool), e2e:connectors-oauth (secret), e2e:discover (secret, home), e2e:sheet-page (pool), e2e:fleet-web (pool).\n${BESIDE}`), laned.summary);
});

test("gate.yml's HOSTED_MAC_E2E groups are waiters on the default macOS set; every other group is where an empty list puts it", () => {
  const today = { ...ownLists(), GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos', HEAD_MESSAGE: 'ci-gate: test' };
  const listed = today.HOSTED_MAC_E2E.split(/\s+/).filter(Boolean);
  const was = placement(plan({ ...today, HOSTED_MAC_E2E: '' }).outputs);
  const { outputs, summary } = plan(today);
  assert.deepEqual(placement(outputs), Object.fromEntries(Object.entries(was).map(([group, where]) => [group, listed.includes(group) ? [waiter, 100] : where])));
  assert.deepEqual(JSON.parse(outputs.e2e_hosted).map((entry) => entry.group).sort(), [...listed].sort());
  if (listed.length) assert.match(summary, / Hosted Mac \(SSFSKIM\/maws-app, each through a waiter on the pool\): /);
});

test('under Lane: hosted, default, a measured, a live, a secret and a POOL_E2E group stay where they are, each named with why; a live run hosts none', () => {
  const lists = { MEASURED_E2E: 'artifacts-perf tool-time-heavy-live', LIVE_E2E: 'library-live tool-time-heavy-live', LIVE_GUARD_E2E: 'tool-time-heavy-live', MAC_SECRET_E2E: 'connectors-oauth', POOL_E2E: 'desk-web', MAC_VM_E2E: 'connectors-oauth' };
  const gates = 'Gates: e2e:default,e2e:artifacts-perf,e2e:connectors-oauth,e2e:desk-web,e2e:library\nRunner: macos\nClass1a: pool';
  const without = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}` }).outputs;
  const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: hosted` });
  assert.deepEqual(placement(outputs), { ...placement(without), 'artifacts-perf': [homeMac, 70], library: [waiter, 100] });
  assert.ok(summary.endsWith(`${hostedNote(['library'])} Lane: hosted, but never on a hosted Mac, so where it would be: e2e:default (default), e2e:artifacts-perf (measured), e2e:connectors-oauth (secret), e2e:desk-web (pool).\n`), summary);
  const live = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library-live\nRunner: macos\nLive: yes\nLane: hosted' });
  assert.deepEqual(placement(live.outputs), { 'library-live': [homeMac, 40], 'tool-time-heavy-live': [homeMac, 55] });
  assert.equal(live.outputs.e2e_hosted, '[]');
  assert.ok(live.summary.endsWith(' Lane: hosted, but never on a hosted Mac, so where it would be: e2e:library-live (live), e2e:tool-time-heavy-live (measured, live).\n'), live.summary);
  // A run with no e2e group says the lane hosted nothing.
  assert.ok(plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: static\nRunner: macos\nLane: hosted' }).summary.endsWith(` Lane: hosted, but no e2e group of this run is hosted.\n${BESIDE}`));
});

test('HOSTED_MAC_E2E naming a group that never goes to a hosted Mac is refused, naming the group and why, whatever the run', () => {
  const lists = { MEASURED_E2E: 'artifacts-perf tool-time-heavy-live', LIVE_E2E: 'library-live tool-time-heavy-live', LIVE_GUARD_E2E: 'tool-time-heavy-live', MAC_SECRET_E2E: 'connectors-oauth discover', MAC_HOME_E2E: 'discover', POOL_E2E: 'desk-web' };
  for (const [listed, named] of [['default', 'default (default)'], ['library artifacts-perf', 'artifacts-perf (measured)'], ['library-live', 'library-live (live)'], ['tool-time-heavy-live', 'tool-time-heavy-live (measured, live)'], ['connectors-oauth', 'connectors-oauth (secret)'], ['discover', 'discover (secret, home)'], ['desk-web side default', 'desk-web (pool), default (default)']]) {
    for (const message of ['ci-gate: test\n\nGates: e2e:library\nRunner: macos', 'ci-gate: test\n\nGates: static\nClass1a: pool']) {
      const { status, stderr } = refusal({ ...lists, HOSTED_MAC_E2E: listed, HEAD_MESSAGE: message });
      assert.equal(status, 1, listed);
      assert.equal(stderr, `gate-plan: HOSTED_MAC_E2E names what never goes to a hosted Mac: ${named}\n`);
    }
  }
});

test('a run on a reserved final ref hosts no group, under Lane: hosted or a listed group, and says why; an ordinary ref still hosts', () => {
  const lists = { HOSTED_MAC_E2E: 'connectors library', MAC_VM_E2E: 'connectors' };
  const gates = 'Gates: e2e:connectors,e2e:library\nRunner: macos\nClass1a: linux';
  const off = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: no-hosted` }).outputs;
  assert.equal(off.e2e_hosted, '[]');
  for (const label of FINAL_LABELS) {
    for (const ref of [{ GITHUB_REF: `refs/heads/ci/${label}-0123abcd` }, { GITHUB_REF_NAME: `ci/${label}-0123abcd` }]) {
      for (const trailer of ['', '\nLane: hosted']) {
        const { outputs, summary } = plan({ ...lists, ...ref, HEAD_MESSAGE: `ci-gate: test\n\n${gates}${trailer}` });
        const what = `${JSON.stringify(ref)}${trailer}`;
        assert.deepEqual(outputs, off, what);
        assert.ok(summary.endsWith(` On the reserved final ref ci/${label}-0123abcd, so no group of this run is hosted: a group's final bundle is written only on the runner that ran it.\n`), summary);
        assert.doesNotMatch(summary, /Hosted Mac \(|Lane: hosted, but/, what);
      }
    }
  }
  // An ordinary ref hosts as before, a label that only starts like a reserved one among them.
  for (const ordinary of ['refs/heads/ci/gate-0123abcd', 'refs/heads/ci/hosted-final-rule-0123abcd', 'refs/heads/ci/h-finalize-0123abcd', 'refs/heads/h-final-0123abcd']) {
    const { outputs, summary } = plan({ ...lists, GITHUB_REF: ordinary, GITHUB_REF_NAME: ordinary.replace(/^refs\/heads\//, ''), HEAD_MESSAGE: `ci-gate: test\n\n${gates}` });
    assert.deepEqual(JSON.parse(outputs.e2e_hosted).map((entry) => entry.group), ['connectors', 'library'], ordinary);
    assert.doesNotMatch(summary, /reserved final ref/, ordinary);
  }
  // A final run with nothing to host says nothing of it.
  assert.doesNotMatch(plan({ GITHUB_REF: 'refs/heads/ci/h-final-0123abcd', HEAD_MESSAGE: `ci-gate: test\n\n${gates}` }).summary, /reserved final ref/);
});

test("the plan's reserved final labels are the final-bundle reporters' own: each reporter's labels and each MAWS_E2E_FINAL_BUNDLE label", () => {
  const support = join(root, 'e2e/support');
  const reporters = readdirSync(support).filter((file) => file.endsWith('-final-reporter.ts'));
  assert.ok(reporters.length >= 2, reporters.join(', '));
  const declared = reporters.flatMap((file) => {
    const list = /\blabels: \[([^\]]*)\]/.exec(readFileSync(join(support, file), 'utf8'));
    assert.ok(list, `${file} names its labels`);
    return [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  });
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const bundled = Object.values(scripts).flatMap((script) => [...script.matchAll(/\bMAWS_E2E_FINAL_BUNDLE=([A-Za-z0-9._-]+):/g)].map((match) => match[1]));
  assert.ok(bundled.length > 0);
  assert.deepEqual([...FINAL_LABELS].sort(), [...new Set([...declared, ...bundled])].sort());
});

test('Lane: no-hosted hosts none and places the rest exactly as a run before the hosted Macs', () => {
  const today = { ...ownLists(), GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
  const before = plan({ ...today, HOSTED_MAC_E2E: '', HEAD_MESSAGE: 'ci-gate: test' });
  const listed = plan({ ...today, HOSTED_MAC_E2E: 'library document-app transcript', HEAD_MESSAGE: 'ci-gate: test' });
  assert.equal(JSON.parse(listed.outputs.e2e_hosted).length, 3);
  for (const scenario of [{ HEAD_MESSAGE: 'ci-gate: test\n\nLane: no-hosted' }, { HEAD_MESSAGE: 'ci-gate: test\n\nLane: NO-HOSTED' }, { EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos', INPUT_LANE: 'no-hosted' }]) {
    const { outputs, summary } = plan({ ...today, HOSTED_MAC_E2E: 'library document-app transcript', ...scenario });
    assert.deepEqual(outputs, before.outputs, JSON.stringify(scenario));
    assert.equal(summary, `${unbeside(before.summary).replace(/\n$/, ' Lane: no-hosted, so no group of this run is hosted.\n')}${BESIDE}`, JSON.stringify(scenario));
  }
});

test('under Lane: vm or vm-trial a group on both HOSTED_MAC_E2E and MAC_VM_E2E goes to the guest; one only on HOSTED_MAC_E2E stays hosted', () => {
  const lists = { HOSTED_MAC_E2E: 'document-app library', MAC_VM_E2E: 'document-app widgets' };
  const gates = 'Gates: e2e:document-app,e2e:library,e2e:widgets\nRunner: macos\nClass1a: linux';
  assert.deepEqual(placement(plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}` }).outputs), { 'document-app': [waiter, 100], library: [waiter, 100], widgets: [soloMac, 75] });
  for (const [lane, guest] of [['vm', vmMac], ['vm-trial', vmTrialMac]]) {
    const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: ${lane}` });
    assert.deepEqual(placement(outputs), { 'document-app': [guest, 65], library: [waiter, 100], widgets: [guest, 65] }, lane);
    assert.deepEqual(matrix(outputs.e2e_vm), [['document-app', 'plain', guest], ['widgets', 'harness', guest]], lane);
    assert.ok(summary.endsWith(`${hostedNote(['library'])}\n`), summary);
  }
});

test('a hosted entry is in e2e and e2e_hosted, never in e2e_host, e2e_vm or e2e_build; the pool is up for a run whose only pool job is a waiter', () => {
  const lists = { MAC_VM_E2E: 'document-app widgets', LIBREOFFICE_E2E: 'document-app' };
  const { outputs } = plan({ ...lists, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:document-app,e2e:widgets\nRunner: macos\nClass1a: linux\nLane: hosted' });
  assert.deepEqual(JSON.parse(outputs.e2e), [
    { group: 'document-app', script: 'e2e:document-app', slug: 'document-app', build: false, libreoffice: true, poppler: false, measured: false, hosted: true, runner: JSON.stringify(waiter), timeout: 100 },
    { group: 'widgets', script: 'e2e:widgets', slug: 'widgets', build: false, libreoffice: false, poppler: false, measured: false, hosted: true, runner: JSON.stringify(waiter), timeout: 100 },
  ]);
  assert.equal(outputs.e2e_hosted, outputs.e2e);
  assert.deepEqual([outputs.e2e_host, outputs.e2e_vm, outputs.e2e_build], ['[]', '[]', '[]']);
  assert.equal(outputs.pool, 'true');
  assert.equal(plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:side\nRunner: macos\nClass1a: linux' }).outputs.pool, 'false');
  assert.equal(plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:side\nRunner: macos\nClass1a: linux\nLane: hosted' }).outputs.pool, 'true');
});

test("gate.yml runs each hosted entry as the e2e-hosted job, named e2e:<group>: the waiter with the deploy key, then its cleanup whatever happened", () => {
  const workflow = readWorkflow();
  assert.match(workflow, /\n {6}e2e_hosted: \$\{\{ steps\.plan\.outputs\.e2e_hosted \}\}\n/);
  const job = jobBody(workflow, 'e2e-hosted');
  assert.match(job, /^ {4}needs: plan\n {4}if: needs\.plan\.outputs\.e2e_hosted != '\[\]'\n {4}name: e2e:\$\{\{ matrix\.group \}\}\n {4}runs-on: \$\{\{ fromJSON\(matrix\.runner\) \}\}\n {4}timeout-minutes: \$\{\{ matrix\.timeout \}\}\n/);
  assert.match(job, /\n {6}fail-fast: false\n {6}matrix:\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.e2e_hosted\) \}\}\n/);
  const steps = job.slice(job.indexOf('    steps:\n')).replace(/^ *#.*\n/gm, '').trimEnd();
  assert.equal(steps, [
    '    steps:',
    '      - uses: actions/checkout@v7',
    '      - name: the hosted run',
    '        env:',
    '          ENTRY: ${{ toJSON(matrix) }}',
    '          EVIDENCE: ${{ needs.plan.outputs.evidence }}',
    '          MAWS_APP_DEPLOY_KEY: ${{ secrets.MAWS_APP_DEPLOY_KEY }}',
    '          GITHUB_TOKEN: ${{ github.token }}',
    '        run: .github/scripts/hosted-mac.sh',
    '      - name: cleanup',
    '        if: always()',
    '        run: .github/scripts/hosted-mac.sh --cleanup',
  ].join('\n'));
  // The secret reaches no other job.
  assert.equal(workflow.match(/secrets\.MAWS_APP_DEPLOY_KEY/g).length, 1);
  assert.match(workflow, /\n {6}lane:\n {8}description: .*\bhosted\b.*\bno-hosted\b/);
});

// ci-kit's exclusive hook, on a Mac with the VM lane, lets a job run beside a guest only when the workflow it runs under
// carries `# ci-kit-vm-contract: <n>` at the n ci-kit knows (1); any other job holds the guest off until it ends. The
// line promises that the guest can be kept off every job whose results it could change: every group with a timing bound
// is on MEASURED_E2E, and every MEASURED_E2E job on a Mac runs ci-kit's settle first, which holds the guest off for it.
// This test is that promise: the number moves only when what it pins does, and ci-kit then learns the new number.
const VM_CONTRACT = 1;
// A group's measurement switch, which turns its timing-bound cases on (each such spec skips without it, or asserts its
// bounds only under it): MAWS_<name>_PERF or MAWS_<name>_SCALE set to 1 in its package script.
const switches = (script = '') => [...script.matchAll(/(?:^|\s)(MAWS_\w+_(?:PERF|SCALE))=1(?=\s)/g)].map((match) => match[1]);

test("gate.yml carries ci-kit's VM contract line, and keeps its promise: every timing-bound group on MEASURED_E2E, each settling first on a Mac, on the exclusive instance whatever the lists and the Lane: say", () => {
  const workflow = readWorkflow();
  assert.deepEqual(workflow.match(/^.*ci-kit-vm-contract.*$/gm), [`# ci-kit-vm-contract: ${VM_CONTRACT}`]);
  const list = (name) => workflowList(workflow, name).split(/\s+/).filter(Boolean);
  const measured = list('MEASURED_E2E');
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  // Every group that turns a measurement switch on is measured; and the switch is how the list's groups are known, but
  // for tool-time-heavy-live, the tool-time guard's vitest fixture, whose per-call bounds run under MAWS_LIVE, and
  // load-diag (perf-under-load M1), the load scene's diagnostics under MAWS_LOAD_DIAG, which assert no time and are
  // measured for the posture their heap and profile readings need.
  const unswitched = ['tool-time-heavy-live', 'load-diag'];
  const switched = Object.entries(scripts).filter(([name, script]) => /^e2e(:|$)/.test(name) && switches(script).length > 0).map(([name]) => name.slice(4));
  assert.ok(switched.length >= 6, `the switched groups (${switched.join(', ')})`);
  for (const group of switched) assert.ok(measured.includes(group), `e2e:${group} turns on ${switches(scripts[`e2e:${group}`]).join(', ')}, so it is on MEASURED_E2E`);
  for (const group of measured) {
    assert.ok(scripts[`e2e:${group}`], `e2e:${group} has a package script`);
    assert.ok(switches(scripts[`e2e:${group}`]).length > 0 || unswitched.includes(group), `e2e:${group} turns a measurement switch on`);
  }
  // Each spec a switch gates runs its bounds under it alone, so no other group runs them (`default` collects it): it
  // skips without the switch, or reads the switch into a const its bounds sit behind, as presentations-drag's class-1
  // trial in e2e:presentations does. The const form is only as strong as the walk below, which finds a raw bound in
  // both of its forms (a number against a time, and a verdict on a bound) and fails any that sits off the switch: drop
  // the `if (MEASURED)` from a bound and the walk, not this test, catches it.
  for (const group of switched) {
    for (const spec of scripts[`e2e:${group}`].split(/\s+/).filter((word) => /^e2e\/.*\.spec\.ts$/.test(word))) {
      const text = readFileSync(join(root, spec), 'utf8');
      const gated = [...text.matchAll(/test\.skip\(process\.env\.(MAWS_\w+) !== '1'/g), ...text.matchAll(/^const \w+ = process\.env\.(MAWS_\w+) === '1'/gm)].map((match) => match[1]);
      assert.ok(gated.some((flag) => switches(scripts[`e2e:${group}`]).includes(flag)), `${spec} skips without e2e:${group}'s switch, or reads it for its bounds`);
    }
  }

  // Settle is the e2e job's first step for a measured group on a Mac, and the plan marks every MEASURED_E2E group so.
  const job = /\n {2}e2e:\n((?: {4}.*\n|\n)*?)(?= {2}\S|$)/.exec(workflow)[1];
  assert.match(job, /\n {4}steps:\n(?: {6}#.*\n)* {6}- if: matrix\.measured && runner\.os == 'macOS'\n {8}uses: SSFSKIM\/ci-kit\/mac\/settle@v1\n {6}- /);
  const live = list('LIVE_E2E');
  const runs = [
    `Gates: ${measured.filter((group) => !live.includes(group)).map((group) => `e2e:${group}`).join(',')}`,
    `Gates: ${measured.filter((group) => live.includes(group)).map((group) => `e2e:${group}`).join(',')}\nLive: yes`,
  ];
  for (const lane of ['', '\nLane: vm', '\nLane: vm-trial']) {
    for (const run of runs) {
      const { outputs } = plan({ MEASURED_E2E: measured.join(' '), LIVE_E2E: live.join(' '), MAC_SHARED_E2E: measured.join(' '), MAC_VM_E2E: measured.join(' '), HEAD_MESSAGE: `ci-gate: test\n\n${run}\nRunner: macos${lane}` });
      const entries = JSON.parse(outputs.e2e);
      assert.ok(entries.length > 0, run);
      // None of them is e2e-vm's, whose steps are the e2e job's, settle first, by alias.
      assert.equal(outputs.e2e_host, outputs.e2e, `${run}${lane}`);
      for (const entry of entries) assert.deepEqual([entry.group, entry.measured, JSON.parse(entry.runner), entry.timeout], [entry.group, true, homeMac, UNBUILT_MEASURED.has(entry.group) ? 55 : 70], `${run}${lane}`);
    }
  }
});

// The contract's other half: outside a measured job no raw time bound can break beside a busy guest. A spec's upper bound
// on a time is asserted in one of two forms: by number (`expect(<a time>).toBeLessThan(<a number>)`, the time read from
// its own text or, for a bare name, from its declaration), or by verdict (`expect(summary.bound.verdict).not.toBe('failed')`,
// or a list of rows built from `r.verdict`: a helper has judged the time against its bound, and the spec asserts the
// judgement). Either holds only behind a measurement switch (a skip, or an `if (<const>)` whose const reads a MAWS_*_PERF or
// MAWS_*_SCALE switch), so it runs in a measured job alone; through the load-aware budget (e2e/support/latency.ts,
// which a guest or ci-kit's VM lane holds to its loaded ceiling); or as one of the bounds below, each on a timer of the
// product's own with seconds of margin, or in a spec no gate job runs, which a neighbour's load cannot reach. A new raw
// bound fails here until it takes one of those forms, or joins this list with its reason. A time window that only halts
// or skips a case is no bound: presentations-ime-live's L4 retries a press-to-first-key window of 100 ms and halts the
// case when no try lands in it, in a spec that skips without MAWS_IME_LIVE=1, which no gate job sets.
const LIVENESS_BOUNDS = {
  'e2e/browser-cua.spec.ts': {
    'expect(Date.now() - refusedAt).toBeLessThan(2_000);': 'the refusal of an acting command while a person holds the tab is immediate; 2 s against the command\'s own 3 s timeout tells it from a timeout',
    "expect(servedAt - lostAt, 'served within cua’s 5 s retry, and the read’s slack').toBeLessThan(5_000 + 3_000);": 'the connector\'s own 5 s retry timer (cua\'s CLIENT_RETRY_MS, P5 O17 M8 scene 2) after the handover closed its connection, then one accept on the app\'s socket, from the loss to the next hello, each timed when observed: a timer, against 3 s of margin; a slower reach is cua waiting another cycle, the finding',
  },
  'e2e/c12-quit.spec.ts': {
    "expect(exitAt - started, 'no stop-all: the quit is the report and the exit').toBeLessThan(PROBE_BOUND_MS + 8_000);": 'the daemon shape\'s quit (P5 O3-D): the same probe and quit path as the embedded bound below, with nothing to stop',
    'expect(reportMs).toBeLessThan(PROBE_BOUND_MS);': 'the quit probe\'s own 2 s bound (C12 acceptance 8), a timer of the product\'s',
    'expect(exitAt - started).toBeLessThan(PROBE_BOUND_MS + 8_000); // the report, then the existing quit path (the hosts stop)': 'that probe and the existing quit path, with 8 s of margin',
  },
  'e2e/cross-build.spec.ts': {
    "expect(refusalToReleaseMs, '§L ordering: the yielded spine released within the yield’s own bound of the refusal').toBeLessThanOrEqual(REFUSAL_TO_RELEASE_MS);": 'the yield of an idle spine (P5 O3-D M6): the hello\'s synchronous check and the stores\' close, measured at 10 ms (run 41036338153), against 5 s; a release that waits on work in flight (the product\'s 60 s settle) is itself the finding',
  },
  'e2e/connectors-direct.spec.ts': {
    'expect(closedMs).toBeLessThan(5_000);': 'the transport\'s close of its process group: a signal, against 5 s',
    'expect(goneMs).toBeLessThan(10_000);': 'the transport\'s own 5 s idle bound, read between 5 s and 10 s',
    'expect(goneMs).toBeLessThan(5_000);': 'the lifeline\'s end when its host is killed: a signal, against 5 s',
    "expect(elapsedMs, 'from the connector client’s kill until every member is gone').toBeLessThan(5_000);": 'the detached host\'s client-gone cleanup after its connector client\'s kill (main on the embedded shape, the profile\'s mawsd on the daemon shape, P5 O4 D10): signals, against 5 s',
  },
  'e2e/document-provisional.spec.ts': {
    "expect(Date.now() - composingAt, 'the batch landed inside the hold’s cap').toBeLessThan(4_500);": 'the hold\'s own cap, a timer of the product\'s',
  },
  'e2e/machines.spec.ts': {
    "expect(Date.parse(down.since) - exitedAt, 'B down within 2 s of its exit').toBeLessThanOrEqual(2_000);": 'the link\'s close when the far daemon stops (its clients closed before it exits): a signal, against acceptance 6\'s 2 s (P5 O6; P5 O3-D M6, B a daemon alone)',
    "expect(liveAt - servingAt, 'B’s rows live within 5 s of its services answering').toBeLessThanOrEqual(5_000);": 'the socket link\'s own 1 s retry, then one snapshot from the far daemon\'s loaded spine, against acceptance 6\'s 5 s (P5 O6; P5 O3-D M6, B a daemon alone)',
  },
  'e2e/engine-replay.spec.ts': {
    'expect(ms).toBeLessThan(10_000);': 'the host\'s own 8 s deadline, read before the router\'s 10 s',
  },
  'e2e/presentations-provisional.spec.ts': {
    "expect(Date.now() - downAt, 'the commit reached the tab inside the hold’s cap').toBeLessThan(4_500);": 'the gesture hold\'s own 5 s cap (P4-B2 D17), a timer of the product\'s',
  },
  'e2e/sessions.spec.ts': {
    'expect(failedAfterMs).toBeLessThan(110_000);': 'two of the product\'s first-output bounds (58 s or more), read before the long class\'s 120 s',
  },
  'e2e/supervisor.spec.ts': {
    "expect(Date.now() - started, 'within the host’s launch and the boot').toBeLessThan(DISCOVERY_WAKE_BOUND_MS);": 'a parked engine host woken by a command that waits on the session service\'s boot (P5, case (n)): the host\'s launch and the boot, against the 8 s a discovery read keeps for the same callers (the tightest caller deadline, 10 s, less the answer\'s way back)',
  },
  'e2e/smoke.spec.ts': {
    "expect(Date.now() - launchedAt, 'the window shows its regions within ten seconds').toBeLessThan(10_000);": 'a launch\'s liveness: the regions visible within 10 s',
  },
  'e2e/dashboard-live-data.spec.ts': {
    "expect(Date.parse(scheduled.at) - Date.parse(last.at), 'the scheduled call within the schedule (and a margin)').toBeLessThanOrEqual(35_000);": 'the product\'s own 30 s schedule; and no gate job runs it (MAWS_DASHBOARD_LIVE_DATA, outside every list)',
    "expect(elapsed, 'answered within the operation’s deadline').toBeLessThan(CONNECTOR_OPERATION_DEADLINE_MS);": 'a cold spine\'s refresh against the product\'s own 180 s operation deadline (P5 O4 acceptance 3), a timer of the product\'s, which the call\'s own 200 s timeout outlasts; and no gate job runs it (MAWS_DASHBOARD_LIVE_DATA)',
  },
};
const TIME_WORD = /Date\.now\(\)|Date\.parse\(|performance\.now\(\)|\b\w*(?:Ms|MS|_MS)\b|\bms\b|\btimings?\b|\btimes\b|\belapsed\w*|\blatency\b|\bduration\b|\b[a-z]\w*At\b/;
// A number: digits, or a constant in capitals (a property of one too), joined by arithmetic.
const NUMBER = /^(?:[\d_]+(?:\.\d+)?|[A-Z][A-Z0-9_]*(?:\.\w+)*)(?:\s*[-+*/]\s*(?:[\d_]+(?:\.\d+)?|[A-Z][A-Z0-9_]*(?:\.\w+)*))*$/;
// The text of a call's first argument from the index after its opening parenthesis: up to its top-level comma or close.
const firstArgument = (text, from) => {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) {
      if (depth === 0) return text.slice(from, i);
      depth--;
    } else if (text[i] === ',' && depth === 0) return text.slice(from, i);
  }
  return text.slice(from);
};
// A verdict read in an expect's subject: the bound's judgement, which a helper made from a time and the bound.
const VERDICT_READ = /\.verdict\b/;
const EXPECT_OPEN = /\bexpect(?:\.soft|\.poll)?\(/g;
const indentOf = (line) => /^ */.exec(line)[0].length;
// The lines (0-based) a measurement switch covers in one file: a skip on it covers its block (the whole file at the top
// level); an `if (<const>)` on a const that reads it covers its statement or its block.
const switchedLines = (lines) => {
  const covered = new Set();
  const guards = new Set(lines.map((line) => /^\s*const (\w+) = process\.env\.MAWS_\w+_(?:PERF|SCALE) === '1'/.exec(line)?.[1]).filter(Boolean));
  lines.forEach((line, i) => {
    const k = indentOf(line);
    if (/(?:test|describe)\.skip(?:If)?\(process\.env\.MAWS_\w+_(?:PERF|SCALE) !== '1'/.test(line)) {
      let start = i;
      let end = i;
      if (k > 0) {
        while (start > 0 && (indentOf(lines[start]) >= k || !lines[start].trim())) start--;
        while (end < lines.length - 1 && (indentOf(lines[end + 1]) >= k || !lines[end + 1].trim())) end++;
      } else [start, end] = [0, lines.length - 1];
      for (let j = start; j <= end; j++) covered.add(j);
    }
    const guard = /^\s*if \((\w+)\)\s*(\{)?\s*(.*)$/.exec(line);
    if (guard && guards.has(guard[1])) {
      covered.add(i);
      if (guard[2]) for (let j = i + 1; j < lines.length && !(indentOf(lines[j]) === k && lines[j].trim().startsWith('}')); j++) covered.add(j);
    }
  });
  return covered;
};
// Every raw upper bound on a time in a file, outside its switched lines: the statement's text, trimmed. A bound by verdict
// is the line of the expect whose subject reads one; a bound by number is the line of its matcher.
const rawTimeBounds = (text) => {
  const lines = text.split('\n');
  const switched = switchedLines(lines);
  const found = [];
  lines.forEach((line, i) => {
    if (switched.has(i)) return;
    const rest = lines.slice(i).join('\n');
    if ([...line.matchAll(EXPECT_OPEN)].some((open) => VERDICT_READ.test(firstArgument(rest, open.index + open[0].length)))) {
      found.push(line.trim());
      return;
    }
    const bound = /\.toBeLessThan(?:OrEqual)?\(/.exec(line);
    if (!bound) return;
    let k = i;
    while (k > 0 && !/\bexpect\b/.test(lines[k])) k--;
    const statement = lines.slice(k, i + 1).join('\n');
    const open = /\bexpect(?:\.soft|\.poll)?\(/.exec(statement);
    if (!open) return;
    if (!NUMBER.test(firstArgument(line, bound.index + bound[0].length).trim())) return; // an order between two times
    const subject = firstArgument(statement, open.index + open[0].length).trim();
    const declaration = /^[A-Za-z_$][\w$]*$/.test(subject) ? (lines.slice(0, i).reverse().find((before) => new RegExp(`\\b(?:const|let)\\s+${subject}\\s*=`).test(before)) ?? '') : '';
    if (TIME_WORD.test(subject) || TIME_WORD.test(declaration)) found.push(line.trim());
  });
  return found;
};

test("outside a measured job no raw time bound runs: each is behind a measurement switch, through the load-aware budget, or a listed liveness bound", () => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const workflow = readWorkflow();
  const measured = workflowList(workflow, 'MEASURED_E2E').split(/\s+/);
  // Every e2e file (the bare `pnpm e2e` collects every spec), and the vitest files a group outside MEASURED_E2E runs.
  const files = execFileSync('git', ['ls-files', 'e2e/*.ts', 'e2e/**/*.ts'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  for (const [name, script] of Object.entries(scripts)) {
    if (/^e2e:/.test(name) && !measured.includes(name.slice(4))) files.push(...script.split(/\s+/).filter((word) => /^test\/.*\.test\.ts$/.test(word)));
  }
  const found = {};
  for (const file of [...new Set(files)].sort()) {
    const bounds = rawTimeBounds(readFileSync(join(root, file), 'utf8'));
    if (bounds.length > 0) found[file] = bounds;
  }
  const listed = Object.fromEntries(Object.entries(LIVENESS_BOUNDS).map(([file, bounds]) => [file, Object.keys(bounds)]).sort(([a], [b]) => a.localeCompare(b)));
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([file, bounds]) => [file, [...new Set(bounds)]])), listed);
});

test('the time-bound walk finds what it must: a raw bound by its subject or the subject\'s declaration, not one behind a switch, an order, or a distance; and a bound by verdict, unless behind a switch', () => {
  const spec = [
    "test('open', async () => {",
    '  const open = timings.drawnAt - timings.openedAt;',
    '  expect(open).toBeLessThanOrEqual(1_000);',
    '  expect(drag.inputToFrameMs.p95).toBeLessThanOrEqual(16);',
    '  expect(Date.now() - startedAt).toBeLessThan(BOUND_MS + 500);',
    '  expect(firstPresence.at).toBeLessThanOrEqual(call.answeredAt);',
    '  expect(box.x + box.width).toBeLessThanOrEqual(1920);',
    "  expect(summary.bound.verdict, 'the drag within its bound').not.toBe('failed');",
    "  expect(rows.filter((r) => r.verdict !== 'met').map((r) => r.row)).toEqual([]);",
    "  expect(judged).toMatchObject({ verdict: 'met' });",
    '  if (MEASURED) expect(summary.bound.verdict).not.toBe(\'failed\');',
    '  if (MEASURED) expect(loaded.ms).toBeLessThan(3000);',
    '  if (MEASURED) {',
    '    expect(framesP95Ms).toBeLessThanOrEqual(17);',
    '  }',
    '});',
    "test('perf', async () => {",
    "  test.skip(process.env.MAWS_ARTIFACTS_PERF !== '1', 'measured only');",
    '  expect(firstSyncMs).toBeLessThan(PERF_BOUNDS.firstSyncMs);',
    '});',
    '  expect(',
    '    elapsedMs,',
    "    'over two lines',",
    '  ).toBeLessThan(5_000);',
  ];
  const guarded = ["const MEASURED = process.env.MAWS_TRANSCRIPT_PERF === '1';", ...spec].join('\n');
  assert.deepEqual(rawTimeBounds(guarded), [
    'expect(open).toBeLessThanOrEqual(1_000);',
    'expect(drag.inputToFrameMs.p95).toBeLessThanOrEqual(16);',
    'expect(Date.now() - startedAt).toBeLessThan(BOUND_MS + 500);',
    "expect(summary.bound.verdict, 'the drag within its bound').not.toBe('failed');",
    "expect(rows.filter((r) => r.verdict !== 'met').map((r) => r.row)).toEqual([]);",
    ').toBeLessThan(5_000);',
  ]);
  // A guard on a const that reads no measurement switch covers nothing.
  assert.deepEqual(rawTimeBounds(["const MEASURED = process.env.MAWS_LIVE === '1';", ...spec].join('\n')).length, 9);
});

test("gate.yml times every job that can take the exclusive Mac instance by the plan, and runs unit:darwin where the plan says", () => {
  const workflow = readWorkflow();
  const body = (job) => new RegExp(`\\n {2}${job}:\\n((?: {4}.*\\n|\\n)*?)(?= {2}\\S|$)`).exec(workflow)[1];
  for (const [job, key] of [['static-local', 'static'], ['unit', 'unit'], ['probes', 'probes'], ['unit-darwin', 'unit_darwin']]) {
    assert.match(body(job), new RegExp(`\\n {4}timeout-minutes: \\$\\{\\{ fromJSON\\(needs\\.plan\\.outputs\\.timeouts\\)\\.${key} \\}\\}\\n`), job);
  }
  assert.match(body('unit-darwin'), /\n {4}runs-on: \$\{\{ fromJSON\(needs\.plan\.outputs\.unit_darwin_runner\) \}\}\n/);
  const packaged = body('packaged');
  const evaluate = (key, outputs) => {
    const expression = new RegExp(`^ {4}${key}: \\$\\{\\{ (.*) \\}\\}$`, 'm').exec(packaged)[1];
    return Function('needs', 'fromJSON', `return (${expression});`)({ plan: { outputs } }, JSON.parse);
  };
  for (const route of ['mirror', 'direct']) {
    const outputs = plan({ HEAD_MESSAGE: 'Gates: packaged\nRunner: macos', HOSTED_MAC_ROUTE: route, HOSTED_MAC_JOBS: 'packaged' }).outputs;
    assert.deepEqual(evaluate('runs-on', outputs), route === 'direct' ? 'macos-26' : ['self-hosted', 'macOS', 'ARM64']);
    // A self-hosted route runs the whole suite as one job (gate-offload Decision Log 165).
    assert.equal(evaluate('timeout-minutes', outputs), route === 'direct' ? 45 : 80);
  }
  assert.match(body('plan'), /\n {4}timeout-minutes: \$\{\{ vars\.GATE_RUNNER == 'macos' && 40 \|\| 30 \}\}\n/);
  assert.match(workflow, /\n {6}unit_darwin_runner: \$\{\{ steps\.plan\.outputs\.unit_darwin_runner \}\}\n {6}timeouts: \$\{\{ steps\.plan\.outputs\.timeouts \}\}\n/);
  // H1 of the spec's audit: each runner instance restores and stores its builds in a directory of its own.
  assert.match(body('e2e'), /export MAWS_E2E_BUILD_CACHE=\$HOME\/Library\/Caches\/maws-e2e-build\/\$RUNNER_NAME /);
});

// ci-kit's job-started hook refuses a job by failing its start, which does not abort it: a later step whose condition
// can hold after a failure still runs, beside whatever the hook would not admit it beside. ci-kit's contract (its
// mac-lane concurrency spec): such a step of a Mac job leaves the desktop alone. Here that means an artifact upload, or a
// step that waits on the outcome of a step only an admitted job runs. The walk reads the workflow's text as gate.yml
// writes it, and fails closed: a job, a step, a condition or a runs-on it cannot read counts against the workflow.
let macPlans;
// The plans a runs-on is read from, run once: every gate on a Mac, exclusive, shared, solo and in the guest, and the e2e
// group hosted, by the list and by the lane.
const everyMacPlan = () => {
  const message = 'ci-gate: test\n\nGates: static,unit,unit:darwin,probes,e2e:library\nRunner: macos\nClass1a: macos';
  macPlans ??= [{}, { MAC_SHARED_E2E: 'library unit:darwin' }, { MAC_VM_E2E: 'library unit:darwin' }, { MAC_VM_E2E: 'library unit:darwin', lane: 'vm' }, { MAC_VM_E2E: 'library unit:darwin', lane: 'vm-trial' }, { HOSTED_MAC_E2E: 'library' }, { lane: 'hosted' }].map(({ lane, ...listed }) =>
    plan({ CLASS1_E2E: 'library', ...listed, HEAD_MESSAGE: `${message}${lane ? `\nLane: ${lane}` : ''}` }).outputs,
  );
  return macPlans;
};
// The label sets a runs-on can resolve to: a literal list or label, or fromJSON over a plan output or the runner of the
// job's own matrix entries (`body`, the job's lines, names the plan output its matrix includes). null for any other form
// (an expression over a variable, a block sequence, a matrix the walk cannot find or that no plan fills), which counts as
// a Mac.
const labelSets = (spec, body = '') => {
  if (/^\[[^\]$]*\]$/.test(spec)) return [spec.slice(1, -1).split(',').map((label) => label.trim().replace(/^(['"])(.*)\1$/, '$2'))];
  if (/^[\w.-]+$/.test(spec)) return [[spec]];
  const [, output, matrix] = /^\$\{\{\s*fromJSON\((?:needs\.plan\.outputs\.(\w+)|(matrix\.runner))\)\s*\}\}$/.exec(spec) ?? [];
  if (output) return everyMacPlan().map((outputs) => [JSON.parse(outputs[output])].flat());
  if (matrix) {
    const include = /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.(\w+)\) \}\}\n/.exec(body)?.[1];
    const sets = include ? everyMacPlan().flatMap((outputs) => JSON.parse(outputs[include] ?? '[]').map((entry) => [JSON.parse(entry.runner)].flat())) : [];
    return sets.length > 0 ? sets : null;
  }
  return null;
};
// A runner takes a job when it carries every label the job asks for, case aside; the Mac's instances are known by the
// labels the plan asks for: today's three for the exclusive one, theirs for the shared ones, and the VM lane's (solo, the
// guest, its trial slot).
const onMac = (labels) => [mac, sharedMac, soloMac, vmMac, vmTrialMac].some((carried) => labels.every((label) => carried.some((own) => own.toLowerCase() === label.toLowerCase())));
// A step's keys, each with the lines of its value: the rest of the key's line, then the lines indented under it. null
// when a line at the keys' indent is no plain `key:` (a flow mapping, a merge key, a quoted key) or a key repeats.
const stepKeys = (step) => {
  const keys = new Map();
  let key = null;
  for (const line of step.replace(/^ {6}- /, ' '.repeat(8)).split('\n')) {
    if (/^\s*$/.test(line)) continue;
    if (key && /^ {9}/.test(line)) keys.get(key).push(line.trim());
    else if (/^ {0,8}#/.test(line)) key = null;
    else {
      [, key] = /^ {8}([\w-]+):(?: |$)/.exec(line) ?? [];
      if (!key || keys.has(key)) return null;
      keys.set(key, [line.slice(line.indexOf(':') + 1).trim()]);
    }
  }
  return keys;
};
// A value as YAML reads it, line breaks as spaces: a block scalar's lines under its indicator, a plain one's all.
const scalar = ([first, ...rest]) => (/^[|>][1-9+-]*$/.test(first) ? rest : [first, ...rest]).filter(Boolean).join(' ');
// A step's condition, its `${{ }}` dropped: '' when it has none, null when the walk cannot read it (a quoted, tagged or
// interpolated value, or an unreadable step).
const condition = (keys) => {
  if (!keys?.has('if')) return keys ? '' : null;
  const value = scalar(keys.get('if'));
  const text = value.replace(/^\$\{\{(.*)\}\}$/, '$1').trim();
  return /^[!&*'"[{%@`]/.test(value) || /\$\{\{|\}\}/.test(text) || !text ? null : text;
};
// Any status check drops GitHub's implicit `success() &&`, so the step can run after a failed start: success() too
// (`!success()`), which a step that means `success() && x` can leave out.
const afterFailure = (cond) => cond === null || /\b(?:success|failure|always|cancelled)\s*\(/i.test(cond);
// An expression's operands of `op` (&& or ||) outside its parentheses and string literals; null when those do not
// balance.
const operands = (text, op) => {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "'") quoted = !quoted;
    else if (quoted) continue;
    else if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth === 0 && text.startsWith(op, i)) {
      parts.push(text.slice(start, i).trim());
      start = i + op.length;
    }
    if (depth < 0) return null;
  }
  return depth === 0 && !quoted ? [...parts, text.slice(start).trim()] : null;
};
// An expression wholly in parentheses, the opening one closing at its very end, without them.
const unwrap = (text) => (/^\(.*\)$/.test(text) && operands(text.slice(1, -1), '||') ? unwrap(text.slice(1, -1).trim()) : text);
// A guard: an admitted-only step's outcome compared with success or failure, or a parenthesized || of such alone.
const guard = (conjunct, admitted) =>
  operands(unwrap(conjunct), '||')?.every((comparison) => admitted.includes(/^steps\.([\w-]+)\.outcome\s*==\s*'(?:success|failure)'$/.exec(unwrap(comparison))?.[1])) === true;
// Every top-level || alternative of the condition has a top-level && conjunct that is a guard (&& binds tighter).
const waits = (cond, admitted) => operands(unwrap(cond), '||')?.every((alternative) => operands(unwrap(alternative), '&&')?.some((conjunct) => guard(conjunct, admitted))) === true;

// The workflow's Mac jobs, and each of their steps that can run after a refused start yet is no upload and waits on no
// admitted step.
const refusedStartWalk = (text) => {
  const workflow = expandAliases(text);
  const macJobs = [];
  const unsafe = [];
  const jobs = /^jobs:\n((?:[ #].*\n|\n)*)/m.exec(workflow)[1];
  const jobPattern = /^ {2}([\w-]+):\n((?: {4}.*\n| *#.*\n|\n)*)/gm;
  // A line no job takes in starts a job the walk cannot read.
  const unread = jobs.replace(jobPattern, '').split('\n').find((line) => !/^\s*(?:#|$)/.test(line));
  if (unread) unsafe.push({ job: null, step: unread.trim(), condition: null });
  for (const [, job, body] of jobs.matchAll(jobPattern)) {
    if (labelSets(/^ {4}runs-on:(.*)$/m.exec(body)?.[1].trim() ?? '', body)?.some(onMac) === false) continue;
    macJobs.push(job);
    const [head, ...chunks] = body.slice(body.indexOf('    steps:\n')).split(/\n(?= {6}- )/);
    if (!/^ {4}steps:(?:\n *(?:#.*)?)*$/.test(head)) unsafe.push({ job, step: 'steps:', condition: null });
    const steps = chunks.map((chunk) => ({ chunk, keys: stepKeys(chunk) }));
    // The steps that run only after a start that succeeded: their outcome is success or failure only in an admitted job.
    const admitted = steps.filter(({ keys }) => !afterFailure(condition(keys))).map(({ keys }) => scalar(keys.get('id') ?? [''])).filter(Boolean);
    for (const { chunk, keys } of steps) {
      const cond = condition(keys);
      if (!afterFailure(cond) || scalar(keys?.get('uses') ?? ['']).startsWith('actions/upload-artifact@') || (cond !== null && waits(cond, admitted))) continue;
      unsafe.push({ job, step: keys ? scalar(keys.get('run') ?? keys.get('uses') ?? ['']) : chunk.trim().split('\n')[0], condition: cond });
    }
  }
  return { macJobs: macJobs.sort(), unsafe };
};
const gateMacJobs = ['e2e', 'e2e-copy', 'e2e-vm', 'packaged', 'plan', 'probes', 'static-local', 'unit', 'unit-darwin'];

test('a step of a Mac job that can run after its start was refused is an upload, or waits on a step only an admitted job runs', () => {
  assert.deepEqual(refusedStartWalk(readWorkflow()), { macJobs: gateMacJobs, unsafe: [] });
});

// Each mutation rewrites a few of today's lines, matched once, into a form the walk must not pass.
test('the walk fails closed: a rewrite that lets a step run after a refused start comes back unsafe, and a runs-on it cannot read counts as a Mac', () => {
  const workflow = rawWorkflow();
  // static's wait steps (gate-bg.sh), each `- name:` first, then its condition.
  const waitStep = (check, name) => [`      - name: ${name}\n`, "        if: ${{ !cancelled() && steps.checkout.outcome == 'success' }}\n", `        run: .github/scripts/gate-bg.sh wait ${check}\n`];
  const [lintName, lintIf, lint] = waitStep('lint', 'pnpm lint');
  const [typecheckName, typecheckIf, typecheck] = waitStep('typecheck', 'pnpm typecheck');
  const fuses = "        run: .github/scripts/gate-run.sh 'RunAsNode|verify:fuses' pnpm verify:fuses\n";
  const mutations = [
    // The guard dropped: a bare !cancelled() runs the step after a refused start.
    [typecheckName + typecheckIf + typecheck, typecheckName + '        if: ${{ !cancelled() }}\n' + typecheck, ['static-local: typecheck']],
    // A folded condition is the lines under its indicator.
    [lintName + lintIf + lint, lintName + '        if: >-\n          ${{ always() }}\n' + lint, ['static-local: lint']],
    // success() is a status check too: the implicit `success() &&` is gone.
    [lintName + lintIf + lint, lintName + '        if: ${{ !success() }}\n' + lint, ['static-local: lint']],
    // && binds tighter than ||: the outcome guards one alternative, and failure() alone runs the step.
    [lintName + lintIf + lint, lintName + "        if: ${{ failure() || needs.plan.outputs.evidence == 'true' && steps.checkout.outcome == 'success' }}\n" + lint, ['static-local: lint']],
    // A step a refused start skips has the outcome skipped.
    [
      "      - if: ${{ !cancelled() && steps.build.outcome == 'success' }}\n" + fuses,
      "      - if: ${{ !cancelled() && (steps.build.outcome == 'success' || steps.build.outcome == 'skipped') }}\n" + fuses,
      ['packaged: verify:fuses'],
    ],
    // e2e-vm aliases the e2e job's steps: a rewrite of one is a rewrite of both.
    ['      - if: matrix.build\n', '      - if: always() && matrix.build\n', ['e2e: build', 'e2e-vm: build']],
    ['      - if: matrix.variant\n', '      - if: always() && matrix.variant\n', ['e2e: actions/download-artifact@v8', 'e2e-vm: actions/download-artifact@v8']],
    // A checkout that can run after a refused start guards nothing.
    // P5 O16: the session host's Go tests have their own wait step, session-host-go (their start shares the run the walk
    // names by its last line, check-session-host.sh's).
    ['    steps:\n      - id: checkout\n', '    steps:\n      - id: checkout\n        if: always()\n', ['static-local: actions/checkout@v7', 'static-local: actions/setup-go@v7', 'static-local: scripts/check-session-host.sh', 'static-local: typecheck', 'static-local: lint', 'static-local: build', 'static-local: gate-scripts', 'static-local: session-host', 'static-local: session-host-go']],
    // An expression over a variable can name the Mac.
    ['    runs-on: ${{ fromJSON(needs.plan.outputs.packaged_runner || \'["self-hosted","macOS","ARM64"]\') }}\n', "    runs-on: ${{ vars.PACKAGED_RUNNER || 'ubuntu-24.04' }}\n", []],
  ];
  for (const [before, after, expected] of mutations) {
    const parts = workflow.split(before);
    assert.equal(parts.length, 2, before);
    const { macJobs, unsafe } = refusedStartWalk(parts.join(after));
    assert.deepEqual(macJobs, gateMacJobs, after);
    assert.deepEqual(unsafe.map(({ job, step }) => `${job}: ${step.split(' ').at(-1)}`), expected, after);
  }
});

// e2e-hosted's entries ask for the pool, so it is no Mac job, and its cleanup runs whatever happened. Read by another
// output's entries, or by one the walk cannot find, it is a Mac job, and that cleanup is unsafe.
test("the walk reads each matrix job's runner from its own entries: e2e-hosted is no Mac job until its matrix names Mac entries", () => {
  const workflow = rawWorkflow();
  const include = '        include: ${{ fromJSON(needs.plan.outputs.e2e_hosted) }}\n';
  assert.equal(workflow.split(include).length, 2);
  for (const output of ['e2e_host', 'e2e_nowhere']) {
    const { macJobs, unsafe } = refusedStartWalk(workflow.replace(include, include.replace('e2e_hosted', output)));
    assert.deepEqual(macJobs, [...gateMacJobs, 'e2e-hosted'].sort(), output);
    assert.deepEqual(unsafe.map(({ job, step }) => `${job}: ${step}`), ['e2e-hosted: .github/scripts/hosted-mac.sh --cleanup'], output);
  }
});

// Selection for iteration runs (ci-kit's test-history spec, M4; gate-affected.mjs): a push whose commit says
// `Selection: affected` lists its change, and the plan narrows unit and unit:darwin to vitest's related mode over it, or
// says why it runs the full suite.
const selected = (lines, count = lines.length) => `ci-gate: 0123abcd affected\n\nNonce: 1-2\nGates: unit\nClass1a: pool\nSelection: affected\nAffected-Count: ${count}${lines.map((line) => `\nAffected: ${line}`).join('')}`;
const decide = (lines, count) => affected(selected(lines, count));

test('a run without the Selection: trailer writes the outputs and the summary it always wrote, byte for byte', () => {
  const pushed = plan({ HEAD_MESSAGE: 'ci-gate: 0123abcd\n\nNonce: 1-2\nGates: static,unit,probes\nClass1a: pool' });
  const outputs = [
    'static=true', 'unit=true', 'unit_darwin=false', 'probes=true', 'e2e=[]',
    `static_runner=${JSON.stringify(['self-hosted', 'ci-kit-pool', 'cpus-16'])}`, `unit_runner=${JSON.stringify(['self-hosted', 'ci-kit-pool', 'cpus-8'])}`, `probes_runner=${JSON.stringify(['self-hosted', 'ci-kit-pool', 'cpus-2'])}`, 'pool=true',
    'packaged=false', 'evidence=false', 'live=false', 'default_beside=[]',
    `unit_shards=${JSON.stringify([{ shard: '1/4', slug: '-1of4' }, { shard: '2/4', slug: '-2of4' }, { shard: '3/4', slug: '-3of4' }, { shard: '4/4', slug: '-4of4' }])}`,
    `unit_darwin_runner=${JSON.stringify(['self-hosted', 'macOS', 'ARM64'])}`, 'timeouts={"static":30,"unit":30,"probes":30,"unit_darwin":40}',
    // The VM lane's (ci-kit's mac-lane concurrency spec, "out/ is built on the pool"): no e2e job, so none on the guest.
    'e2e_host=[]', 'e2e_vm=[]', 'e2e_build=[]', `e2e_build_runner=${JSON.stringify(['self-hosted', 'ci-kit-pool', 'cpus-4'])}`,
    // The hosted Macs' (ci-kit's hosted-Mac spec, Placement): no e2e job, so none hosted.
    'e2e_hosted=[]', 'peer_wait=[]',
    // The mini copies' guest jobs (no MiniCopy: trailer, so none).
    'e2e_copy=[]',
    'packaged_shards=[{"shard":"","slug":"","checks":true}]',
    // The docs job, beside static (a docs-only git diff, which this run has none of, would swap it for static).
    'docs=true',
  ];
  assert.equal(pushed.raw, `${outputs.join('\n')}\n`);
  assert.equal(pushed.summary, '### Gates\n\n- `static`\n- `unit`\n- `probes`\n\nFrom: the `Gates:` trailer. Class 1a: pool. E2e lane: linux.\n' + BESIDE);
  // A dispatch never reads the trailer, whatever the pushed commit says.
  const dispatched = plan({ EVENT: 'workflow_dispatch', INPUT_GATES: 'unit', HEAD_MESSAGE: selected(['M\tsrc/shared/a.ts']) });
  assert.equal(dispatched.outputs.selection, undefined);
  assert.equal(dispatched.outputs.related, undefined);
  assert.doesNotMatch(dispatched.summary, /Selection/);
});

test('a source-only change runs vitest related over its paths, and the summary gives their count', () => {
  const { outputs, summary } = plan({ HEAD_MESSAGE: selected(['M\tapps/desk-web/src/views/org/OrgView.tsx', 'A\tapps/desk-web/src/views/org/badge.ts']) });
  assert.equal(outputs.selection, 'affected');
  assert.deepEqual(JSON.parse(outputs.related), ['apps/desk-web/src/views/org/OrgView.tsx', 'apps/desk-web/src/views/org/badge.ts']);
  assert.match(summary, /\nSelection: affected — 2 paths, unit runs vitest related\n$/);
  // The gate set is what the trailers ask, as without selection.
  assert.equal(outputs.unit, 'true');
  assert.equal(outputs.static, 'false');
});

test('every fallback runs the full suite and names the path that sent it there', () => {
  const cases = [
    ['M\tpnpm-lock.yaml', /^the lockfile or a package.json \(pnpm-lock.yaml\)$/],
    ['M\tpackage.json', /^the lockfile or a package.json \(package.json\)$/],
    ['M\tapps/desk-web/package.json', /^the lockfile or a package.json/],
    ['M\tvitest.config.ts', /^a vitest or vite config \(vitest.config.ts\)$/],
    ['M\tapps/desk-hub/vitest.config.ts', /^a vitest or vite config/],
    ['M\tapps/desk-web/vite.config.ts', /^a vitest or vite config/],
    ['M\telectron.vite.config.ts', /^a vitest or vite config/],
    ['M\ttest/support/compiled-suites.ts', /^test support \(test\/support\/compiled-suites.ts\)$/],
    ['M\ttest/support/artifacts-dom-setup.ts', /^test support/],
    ['A\tapps/desk-hub/test/support/bundle.ts', /^test support/],
    ['M\ttest/live/support/live.ts', /^test support/],
    ['M\t.github/workflows/gate.yml', /^a gate file \(\.github\/workflows\/gate.yml\)$/],
    ['M\tscripts/darwin-unit-files.sh', /^a gate file/],
    ['M\tdocs/doperpowers/evidence/p1-e8/g0-cli-probe.txt', /^read through fs, a glob or a query import \(docs\/doperpowers\/evidence\/p1-e8\/g0-cli-probe.txt\)$/],
    ['A\tdocs/doperpowers/evidence/p1-e8/note.ts', /^read through fs, a glob or a query import/],
    ['R100\tdocs/doperpowers/plans/a.md\tdocs/doperpowers/evidence/p1-e8/a.md', /^read through fs, a glob or a query import \(docs\/doperpowers\/evidence\/p1-e8\/a.md\)$/],
    ['R100\tdocs/a.ts\tsrc/shared/a.ts', /^a renamed non-test file \(docs\/a.ts → src\/shared\/a.ts\)$/],
    ['R100\tsrc/shared/a.ts\tdocs/a.ts', /^a renamed non-test file/],
    ['M\te2e/library.spec.ts', /^outside the source and test trees/],
    ['M\tspikes/protocol-probe/fixtures/pass3/x.jsonl', /^outside the source and test trees/],
    ['M\tapps/desk-hub/wrangler.jsonc', /^outside the source and test trees/],
    ['M\tapps/desk-hub/fake-machine/machine.ts', /^outside the source and test trees/],
    ['D\tsrc/shared/sessions/models.ts', /^a deleted non-test file \(src\/shared\/sessions\/models.ts\)$/],
    ['R100\tsrc/shared/a.ts\tsrc/shared/b.ts', /^a renamed non-test file \(src\/shared\/a.ts → src\/shared\/b.ts\)$/],
    ['R090\tsrc/shared/a.ts\tsrc/shared/a.test.ts', /^a renamed non-test file/],
    ['M\tsrc/renderer/src/styles/tokens.css', /^read through fs, a glob or a query import \(src\/renderer\/src\/styles\/tokens.css\)$/],
    ['M\tsrc/artifacts/types/document/SKILL.md', /^read through fs, a glob or a query import/],
    ['A\ttest/fixtures/settings/new.json', /^read through fs, a glob or a query import/],
    ['A\ttest/snapshots/transcript/helper.ts', /^read through fs, a glob or a query import \(test\/snapshots\/transcript\/helper.ts\)$/],
    ['C080\tsrc/shared/a.ts\tsrc/shared/c.ts', /^a change git calls C080 \(src\/shared\/c.ts\)$/],
  ];
  for (const [line, reason] of cases) {
    const decision = decide(['M\tsrc/shared/sessions/model-label.ts', line]);
    assert.equal(decision.related, undefined, line);
    assert.equal(decision.paths, 2, line);
    assert.match(decision.reason, reason, line);
  }
  const { outputs, summary } = plan({ HEAD_MESSAGE: selected(['M\tsrc/shared/a.ts', 'M\tpackage.json']) });
  assert.equal(outputs.selection, 'affected');
  assert.equal(outputs.related, '');
  assert.match(summary, /\nSelection: affected — full suite: the lockfile or a package.json \(package.json\)\n$/);
});

test("a test file's rename or delete keeps the selection, the renamed file related and the deleted one not", () => {
  assert.deepEqual(decide(['R100\tsrc/shared/a.test.ts\tsrc/shared/b.test.ts', 'D\tsrc/shared/c.test.ts', 'M\tsrc/shared/d.ts', 'D\tsrc/renderer/src/x.test.tsx']), {
    paths: 4,
    related: [
      'src/shared/b.test.ts', 'src/shared/d.ts',
      // the readers of src/renderer (the deleted suite) and of src/shared, in SOURCE_READERS' order
      'test/support/tokens-guard.test.ts', 'test/support/compiled-suites.test.ts', 'test/support/read-only-guard.test.ts', 'test/artifacts/one-schema.test.ts', 'src/engine-host/bundle-guard.test.ts', 'src/preload/bundle.test.ts',
      'src/preload/bridge.test.ts', 'src/engine-host/documents/sigkill.test.ts', 'src/engine-host/documents/retention-crash.test.ts',
    ],
  });
  // A test file under a support directory is a suite, not support.
  assert.deepEqual(decide(['M\ttest/support/tokens-guard.test.ts']).related, ['test/support/tokens-guard.test.ts']);
  // A deleted suite leaves nothing to run where no suite reads its tree; a type test is a test file too.
  assert.deepEqual(decide(['D\tapps/desk-web/src/views/org/OrgView.test.tsx']), { paths: 1, related: [] });
  assert.equal(decide(['D\tsrc/shared/sessions/intent.test-d.ts']).related.includes('src/shared/sessions/intent.test-d.ts'), false);
});

test("a change above ci-gate's bound, or a list that does not add up, runs the full suite", () => {
  assert.deepEqual(decide([], 250), { paths: 250, reason: 'too many paths (250)' });
  const { outputs, summary } = plan({ HEAD_MESSAGE: selected([], 250) });
  assert.equal(outputs.related, '');
  assert.match(summary, /\nSelection: affected — full suite: too many paths \(250\)\n$/);
  assert.deepEqual(decide(['M\tsrc/shared/a.ts'], 2), { paths: 2, reason: 'the path list is incomplete (1 of 2 read)' });
  assert.deepEqual(decide(['M src/shared/a.ts']), { paths: 1, reason: 'the path list is incomplete (1 of 1 read)' });
  assert.deepEqual(decide(['R100\tsrc/shared/a.test.ts']), { paths: 1, reason: 'the path list is incomplete (1 of 1 read)' });
  assert.deepEqual(affected('ci-gate: 0123abcd affected\n\nSelection: affected'), { paths: null, reason: 'no Affected-Count: trailer' });
  // A change of no paths (the tested commit is the merge base) runs no suite.
  assert.deepEqual(decide([]), { paths: 0, related: [] });
  assert.match(plan({ HEAD_MESSAGE: selected([]) }).summary, /\nSelection: affected — 0 paths, unit runs vitest related\n$/);
});

test('a change under a tree a suite reads without importing adds that suite to the related list', () => {
  assert.deepEqual(decide(['M\tsrc/engine-host/fs/watcher.ts']).related, [
    'src/engine-host/fs/watcher.ts', 'test/support/read-only-guard.test.ts', 'test/artifacts/one-schema.test.ts', 'src/engine-host/bundle-guard.test.ts', 'src/preload/bundle.test.ts',
    'src/engine-host/documents/sigkill.test.ts', 'src/engine-host/documents/retention-crash.test.ts',
  ]);
  assert.deepEqual(decide(['M\tapps/desk-hub/src/objects/machine.ts']).related, [
    'apps/desk-hub/src/objects/machine.ts', 'apps/desk-hub/test/support/local.ts', 'apps/desk-hub/test/support/hub.ts', 'test/endpoint/local-hub.ts',
    'apps/fleet-web/test/support/site.ts',
  ]);
  assert.ok(decide(['M\tsrc/artifacts/design/editor/BoardList.tsx']).related.includes('test/react-compiler.test.ts'));
  assert.ok(!decide(['M\tsrc/artifacts/design/editor/Board.tsx']).related.includes('test/react-compiler.test.ts'));
  assert.deepEqual(decide(['M\tapps/desk-web/src/sw/handlers.ts']).related, ['apps/desk-web/src/sw/handlers.ts', 'apps/desk-web/src/sw/sw-imports.test.ts']);
});

// The lists name files and directories of this tree: a reader moved or renamed must move here with it.
test('every source reader, reader tree and data directory the selection names exists', () => {
  for (const { trees, suites } of SOURCE_READERS) for (const path of [...trees, ...suites]) assert.ok(existsSync(join(root, path)), path);
  for (const dir of READ_AS_DATA) assert.ok(existsSync(join(root, dir)), dir);
});

test('a Selection: trailer other than affected is refused', () => {
  const { status, stderr } = refusal({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit\nSelection: all' });
  assert.equal(status, 1);
  assert.equal(stderr, 'gate-plan: no such selection: all (affected, through ci-gate.sh --affected)\n');
});

// The plan's two outputs reach both unit jobs' test steps, which run unit-related.mjs only when given a list.
test("gate.yml passes the plan's selection to the unit and unit:darwin test steps", () => {
  const workflow = readWorkflow();
  assert.match(workflow, /\n {6}selection: \$\{\{ steps\.plan\.outputs\.selection \}\}\n {6}related: \$\{\{ steps\.plan\.outputs\.related \}\}\n/);
  for (const job of ['unit', 'unit-darwin']) {
    const body = new RegExp(`\\n {2}${job}:\\n((?: {4}.*\\n|\\n)*?)(?= {2}\\S|$)`).exec(workflow)[1];
    assert.match(body, /\n {10}UNIT_RELATED: \$\{\{ needs\.plan\.outputs\.related \}\}\n/, job);
    assert.match(body, /\n {10}if \[\[ -n \$UNIT_RELATED \]\]; then\n {12}.*node \.github\/scripts\/unit-related\.mjs /, job);
  }
});

// No suite reads docs/ but evidence/p1-e8 (gate-affected.mjs, UNREAD): a docs path counts for nothing, so a docs-only
// change runs no suite, and docs beside source select as the source alone would.
test("a path under docs/ but evidence/p1-e8 counts for nothing: docs alone run no suite, docs beside source don't widen it", () => {
  // The rest of evidence too: r3-labelled-set writes p4-b4 and reads none of it.
  const docs = [
    'M\tdocs/charter.md', 'A\tdocs/doperpowers/plans/2026-10-21-x.md', 'D\tdocs/doperpowers/ledgers/old.md', 'R100\tdocs/a.md\tdocs/doperpowers/b.md', 'M\tdocs/tech-debt-tracker.md',
    'M\tdocs/doperpowers/evidence/p4-b4/r3-misses.json', 'A\tdocs/doperpowers/evidence/p4-x/shot.png',
  ];
  assert.deepEqual(decide(docs), { paths: 7, related: [] });
  const { outputs, summary } = plan({ HEAD_MESSAGE: selected(docs) });
  assert.equal(outputs.related, '[]');
  assert.match(summary, /\nSelection: affected — 7 paths, unit runs vitest related\n$/);
  assert.deepEqual(decide([...docs, 'M\tapps/desk-web/src/views/org/OrgView.tsx']), { paths: 8, related: ['apps/desk-web/src/views/org/OrgView.tsx'] });
  assert.deepEqual(decide(['M\tdocs/charter.md', 'M\tsrc/shared/sessions/model-label.ts']), { ...decide(['M\tsrc/shared/sessions/model-label.ts']), paths: 2 });
  // The evidence cli.test.ts reads is data: a path under p1-e8 runs the full suite, beside docs or alone.
  const evidence = plan({ HEAD_MESSAGE: selected([...docs, 'M\tdocs/doperpowers/evidence/p1-e8/g0-cli-probe.txt']) });
  assert.equal(evidence.outputs.related, '');
  assert.match(evidence.summary, /\nSelection: affected — full suite: read through fs, a glob or a query import \(docs\/doperpowers\/evidence\/p1-e8\/g0-cli-probe.txt\)\n$/);
});

// The pool runs the whole unit suite as UNIT_SHARDS jobs, each with its --shard and its JUnit artifact's suffix, which
// ci-kit's collector reads as one `unit` report; vitest's related mode, and a runner off the pool, keep the one job.
test('on the pool and hosted Linux the whole unit suite runs in shards; related mode and macOS keep one unit job', () => {
  const shards = (env) => JSON.parse(plan(env).outputs.unit_shards);
  const sharded = shards({ HEAD_MESSAGE: 'ci-gate: 0123abcd\n\nGates: static,unit,probes\nClass1a: pool' });
  const n = sharded.length;
  assert.ok(n > 1);
  assert.deepEqual(sharded, Array.from({ length: n }, (_, i) => ({ shard: `${i + 1}/${n}`, slug: `-${i + 1}of${n}` })));
  const one = [{ shard: '', slug: '' }];
  assert.deepEqual(shards({ HEAD_MESSAGE: 'ci-gate: 0123abcd\n\nGates: unit\nClass1a: linux' }), sharded, 'linux');
  assert.deepEqual(shards({ HEAD_MESSAGE: 'ci-gate: 0123abcd\n\nGates: unit\nClass1a: macos' }), one, 'macos');
  assert.deepEqual(shards({ HEAD_MESSAGE: selected(['M\tsrc/shared/a.ts']) }), one);
  // A selected run that falls back to the whole suite runs it in shards, as any whole-suite run on the pool does.
  assert.deepEqual(shards({ HEAD_MESSAGE: selected(['M\tpnpm-lock.yaml']) }), sharded);
});

test("gate.yml runs the unit job over the plan's shards: its name, its --shard (beside the module cache) and its artifact's name", () => {
  const workflow = readWorkflow();
  assert.match(workflow, /\n {6}unit_shards: \$\{\{ steps\.plan\.outputs\.unit_shards \}\}\n/);
  const body = /\n {2}unit:\n((?: {4}.*\n|\n)*?)(?= {2}\S|$)/.exec(workflow)[1];
  assert.match(body, /^ {4}name: \$\{\{ matrix\.shard && format\('unit \{0\}', matrix\.shard\) \|\| 'unit' \}\}\n/);
  assert.match(body, /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.unit_shards\) \}\}\n/);
  assert.match(body, /\n {10}SHARD: \$\{\{ matrix\.shard \}\}\n/);
  assert.match(body, /pnpm test --maxWorkers="\$cores" --fsModuleCache \$\{SHARD:\+--shard="\$SHARD"\}\n/);
  assert.match(body, /\n {10}name: test-results-unit\$\{\{ matrix\.slug \}\}-\$\{\{ github\.run_attempt \}\}\n/);
});

// The peer groups (PEER_E2E; the two-build check, e2e/cross-build.spec.ts): the trailers scripts/ci-gate.sh writes for a
// tree and its peer, and the e2e:cross-build entry the plan makes of them.
const PEER = '0123456789abcdef0123456789abcdef01234567';
const peerTrailers = (peerWire, wire) => `Peer: ${PEER}\nPeer-Wire: ${peerWire}\nWire: ${wire}`;
const peerEntry = { group: 'cross-build', script: 'e2e:cross-build', slug: 'cross-build', build: false, libreoffice: false, poppler: false, measured: false, runner: JSON.stringify(mac), timeout: 25, peer: PEER };

test("a tree a minor from its peer takes the peer groups into any run that tests code, on the Mac's exclusive instance with the peer, whatever the lane", () => {
  const lists = { PEER_E2E: 'cross-build', LINUX_E2E: 'library', MAC_VM_E2E: 'cross-build side' };
  for (const [asked, others] of [
    ['Gates: static,unit,probes\nClass1a: pool', []], // class 1a alone, on a Linux lane
    ['Gates: unit', []],
    ['Gates: static,unit:darwin\nRunner: macos', []],
    ['Gates: e2e:library', ['library']], // a Linux lane's group
    ['Gates: e2e:side\nRunner: macos', ['side']],
    ['Gates: e2e:side\nRunner: macos\nLane: vm', ['side']], // the guest's lane: never the peer's
    ['Runner: macos', null], // the default set
  ]) {
    for (const [peerWire, wire] of [['3.0', '3.1'], ['3.2', '3.1']]) {
      const { outputs, summary, stdout } = plan({ ...lists, CLASS1_E2E: 'side', HEAD_MESSAGE: `ci-gate: test\n\n${asked}\n${peerTrailers(peerWire, wire)}` });
      const e2e = JSON.parse(outputs.e2e);
      if (others) assert.deepEqual(e2e.map((entry) => entry.group), [...others, 'cross-build'], asked);
      assert.deepEqual(e2e.find((entry) => entry.group === 'cross-build'), peerEntry, asked);
      assert.ok(JSON.parse(outputs.e2e_host).some((entry) => entry.group === 'cross-build'), asked);
      const line = `Peer: 01234567, wire ${peerWire}; this tree's ${wire}, a minor apart, so e2e:cross-build joined.`;
      assert.ok(unbeside(summary).trimEnd().endsWith(` ${line}`), summary);
      assert.ok(unbeside(stdout).endsWith(`${line}\n`), stdout);
    }
  }
});

test('the peer groups stay out of a run whose tree and peer share a minor, are a major apart, or has no peer, and of a live or affected run', () => {
  const lists = { PEER_E2E: 'cross-build', LIVE_E2E: 'library-live' };
  for (const message of [
    `Gates: static,unit,probes\n${peerTrailers('3.1', '3.1')}`,
    `Gates: static,unit,probes\n${peerTrailers('3.2', '4.0')}`,
    'Gates: static,unit,probes\nPeer-Wire: 3.0\nWire: 3.1',
    `Gates: static,unit,probes\nPeer: ${PEER}\nWire: 3.1`,
    `Gates: e2e:library-live\nRunner: macos\nLive: yes\n${peerTrailers('3.0', '3.1')}`,
    `Gates: unit\nClass1a: pool\nSelection: affected\nAffected-Count: 0\n${peerTrailers('3.0', '3.1')}`,
  ]) {
    const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${message}` });
    assert.ok(!JSON.parse(outputs.e2e).some((entry) => entry.group === 'cross-build'), message);
    assert.doesNotMatch(summary, /joined/, message);
  }
  // a dispatch has no trailers to read
  assert.equal(plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'static,unit,probes', HEAD_MESSAGE: peerTrailers('3.0', '3.1') }).outputs.e2e, '[]');
  // the same minor still names the peer in the summary
  assert.match(plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: static\n${peerTrailers('3.1', '3.1')}` }).summary, / Peer: 01234567, wire 3\.1; this tree's 3\.1\.\n(?:\nDocs runs beside static[^\n]*\n)?$/);
});

test('a static or probes check of a tree a minor from its peer stays quick: the peer groups join only a run with unit or an e2e group', () => {
  const lists = { PEER_E2E: 'cross-build' };
  for (const gates of ['static', 'probes', 'static,probes', 'packaged']) {
    const { outputs, summary, stdout } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: ${gates}\nClass1a: pool\n${peerTrailers('3.0', '3.1')}` });
    assert.equal(outputs.e2e, '[]', gates);
    const line = "Peer: 01234567, wire 3.0; this tree's 3.1, a minor apart, but the peer groups join only a run with unit or an e2e group.";
    assert.ok(unbeside(summary).trimEnd().endsWith(` ${line}`), summary);
    assert.ok(unbeside(stdout).endsWith(`${line}\n`), stdout);
  }
});

test('a peer group asked for takes the peer at any wire, and without a Peer: trailer has none; a malformed peer or wire is refused', () => {
  const lists = { PEER_E2E: 'cross-build' };
  const asked = (trailers) => JSON.parse(plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:cross-build${trailers}` }).outputs.e2e);
  assert.deepEqual(asked(`\n${peerTrailers('3.1', '3.1')}`), [peerEntry]);
  const unpaired = { ...peerEntry };
  delete unpaired.peer;
  assert.deepEqual(asked(''), [unpaired]);
  assert.deepEqual(JSON.parse(plan({ ...lists, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:cross-build' }).outputs.e2e), [unpaired]);
  for (const [trailers, stderr] of [
    ['Peer: abc123', "no such peer: abc123 (a commit's full sha, as ci-gate.sh writes it)"],
    [`Peer: ${PEER}; rm -rf /`, `no such peer: ${PEER}; rm -rf / (a commit's full sha, as ci-gate.sh writes it)`],
    [`Peer: ${PEER}\nPeer-Wire: 3`, 'no such wire: Peer-Wire: 3 (major.minor, as ci-gate.sh writes it)'],
    [`Peer: ${PEER}\nWire: three.one`, 'no such wire: Wire: three.one (major.minor, as ci-gate.sh writes it)'],
  ]) {
    const refused = refusal({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: static\n${trailers}` });
    assert.equal(refused.status, 1, trailers);
    assert.equal(refused.stderr, `gate-plan: ${stderr}\n`);
  }
});

test('a peer group never goes to a hosted Mac: Lane: hosted names it with its reason, and HOSTED_MAC_E2E naming it is refused', () => {
  const lists = { PEER_E2E: 'cross-build', HOSTED_MAC_E2E: 'library' };
  const { outputs, summary } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:library\nRunner: macos\nLane: hosted\n${peerTrailers('3.0', '3.1')}` });
  assert.deepEqual(placement(outputs), { library: [waiter, 100], 'cross-build': [mac, 25] });
  assert.match(summary, / Lane: hosted, but never on a hosted Mac, so where it would be: e2e:cross-build \(peer\)\./);
  const refused = refusal({ ...lists, HOSTED_MAC_E2E: 'library cross-build', HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:library\nRunner: macos' });
  assert.equal(refused.stderr, 'gate-plan: HOSTED_MAC_E2E names what never goes to a hosted Mac: cross-build (peer)\n');
});

// The named-peer groups (PEER_NAMED_E2E; perf-under-load M1's A/B/A of the load scene against a base build, up to two
// hours of the measured instance): each takes the peer only when a run names it, built as its script builds this tree,
// and keeps a measured group's placement; the plan never adds one.
const namedPeer = { PEER_E2E: 'cross-build', PEER_NAMED_E2E: 'load-ab load-ab-idle load-ab-stream', MEASURED_E2E: 'load-ab load-ab-idle load-ab-stream', E2E_MINUTES: 'load-ab=130 load-ab-idle=60 load-ab-stream=70' };
const loadAbEntry = (group, timeout, extra = {}) => ({ group, script: `e2e:${group}`, slug: group, build: false, libreoffice: false, poppler: false, measured: true, prebuild: 'harness', runner: JSON.stringify(homeMac), timeout, ...extra });

test('a named-peer group named in Gates takes the peer and its own build variant, on the measured instance whatever the lane or route', () => {
  for (const [group, timeout] of [['load-ab', 140], ['load-ab-idle', 70], ['load-ab-stream', 80]]) {
    for (const [peerWire, wire] of [['3.1', '3.1'], ['3.0', '3.1']]) {
      for (const [route, lane] of [['', ''], ['', '\nLane: vm'], ['', '\nLane: hosted'], ['direct', ''], ['direct', '\nLane: hosted']]) {
        const context = `${group} ${peerWire}/${wire} ${route}${lane}`;
        const { outputs } = plan({ ...namedPeer, HOSTED_MAC_ROUTE: route, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:${group}\nRunner: macos${lane}\n${peerTrailers(peerWire, wire)}` });
        // a minor apart, e2e:cross-build joins beside it, as beside any e2e group
        const e2e = JSON.parse(outputs.e2e);
        assert.deepEqual(e2e.map((entry) => entry.group), peerWire === wire ? [group] : [group, 'cross-build'], context);
        assert.deepEqual(e2e[0], loadAbEntry(group, timeout, { peer: PEER, peer_variant: 'harness' }), context);
        assert.deepEqual(JSON.parse(outputs.e2e_host)[0], e2e[0], context);
        assert.equal(outputs.e2e_hosted, '[]', context);
        assert.equal(outputs.e2e_build, '[]', context);
      }
    }
  }
  // asked for without a Peer: trailer, or dispatched, it has no peer and so no variant: its spec has no base to compare
  assert.deepEqual(JSON.parse(plan({ ...namedPeer, HEAD_MESSAGE: 'ci-gate: test\n\nGates: e2e:load-ab\nRunner: macos' }).outputs.e2e), [loadAbEntry('load-ab', 140)]);
  assert.deepEqual(JSON.parse(plan({ ...namedPeer, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:load-ab', INPUT_RUNNER: 'macos' }).outputs.e2e), [loadAbEntry('load-ab', 140)]);
  // beside e2e:cross-build, whose entry is the PEER_E2E group's as ever
  const both = JSON.parse(plan({ ...namedPeer, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:load-ab,e2e:cross-build\nRunner: macos\n${peerTrailers('3.0', '3.1')}` }).outputs.e2e);
  assert.deepEqual(both, [loadAbEntry('load-ab', 140, { peer: PEER, peer_variant: 'harness' }), peerEntry]);
});

test('the plan never adds a named-peer group: a run a minor from its peer that does not name one takes the PEER_E2E groups alone', () => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const asked of ['Gates: unit\n', 'Gates: static,unit,probes\nClass1a: pool\n', 'Gates: e2e:side\n', '']) {
    const message = `ci-gate: test\n\n${asked}Runner: macos\n${peerTrailers('3.0', '3.1')}`;
    const { outputs, summary } = plan({ ...namedPeer, CLASS1_E2E: 'side', HEAD_MESSAGE: message });
    const groups = JSON.parse(outputs.e2e).map((entry) => entry.group);
    assert.ok(groups.includes('cross-build'), message);
    assert.ok(!groups.some((group) => namedPeer.PEER_NAMED_E2E.split(' ').includes(group)), message);
    assert.match(summary, /, a minor apart, so e2e:cross-build joined\./, message);
    // and an older run's held check, which follows the plan's own additions, holds none of them
    assert.deepEqual(peerCheckOf({ ...namedPeer, HEAD_MESSAGE: message }, scripts).groups, ['cross-build'], message);
  }
});

test("gate.yml lists e2e:cross-build as its peer group, and its e2e job builds the peer, hands the spec its root and stops both builds' supervisors", () => {
  const workflow = readWorkflow();
  assert.equal(workflowList(workflow, 'PEER_E2E'), 'cross-build');
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
  assert.match(scripts['e2e:cross-build'], /^scripts\/e2e-build\.sh plain && MAWS_CROSS_BUILD_E2E=1 .*playwright test e2e\/cross-build\.spec\.ts$/);
  for (const list of ['CLASS1_E2E', 'MAC_VM_E2E', 'MAC_SHARED_E2E', 'HOSTED_MAC_E2E']) assert.ok(!workflowList(workflow, list).split(/\s+/).includes('cross-build'), list);
  for (const job of ['e2e', 'e2e-vm']) {
    const body = jobBody(workflow, job);
    // built plain, as its own e2e groups build it, unless the entry names its variant (a PEER_NAMED_E2E group's)
    assert.match(body, /\n {6}- id: peer\n {8}if: matrix\.peer\n {8}env:\n {10}PEER: \$\{\{ matrix\.peer \}\}\n {10}PEER_VARIANT: \$\{\{ matrix\.peer_variant \|\| 'plain' \}\}\n {8}run: \.github\/scripts\/gate-run\.sh '[^']*' \.github\/scripts\/gate-peer\.sh prepare "\$PEER" "\$RUNNER_TEMP\/maws-peer" "\$PEER_VARIANT"\n/, job);
    assert.match(body, /\n {10}MAWS_E2E_PEER_ROOT: \$\{\{ matrix\.peer && format\('\{0\}\/maws-peer', runner\.temp\) \|\| '' \}\}\n/, job);
    assert.match(body, /\n {6}- if: always\(\) && matrix\.peer && steps\.checkout\.outcome == 'success'\n {8}run: \.github\/scripts\/gate-peer\.sh stop "\$RUNNER_TEMP\/maws-peer"\n/, job);
    // in that order: the peer before the run, the stop after it
    assert.ok(body.indexOf('gate-peer.sh prepare') < body.indexOf('MAWS_E2E_PEER_ROOT: ') && body.indexOf('MAWS_E2E_PEER_ROOT: ') < body.indexOf('gate-peer.sh stop'), job);
  }
});

// perf-under-load M1's groups as gate.yml places them: the A/B/A groups named-peer and measured, the other measured
// scenes beside them, each with its own minutes; the counted scene a macOS lane's ordinary job, never Linux, and not
// hosted before a green trial there.
test("gate.yml's named-peer groups are the load scene's A/B/A, measured on their own minutes, never a PEER_E2E, class-1, Linux, guest or hosted group", () => {
  const workflow = readWorkflow();
  const list = (name) => workflowList(workflow, name).split(/\s+/).filter(Boolean);
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.deepEqual(list('PEER_NAMED_E2E'), ['load-ab', 'load-ab-idle', 'load-ab-stream']);
  for (const group of list('PEER_NAMED_E2E')) {
    assert.ok(scripts[`e2e:${group}`].startsWith('scripts/e2e-build.sh harness && '), group);
    for (const other of ['PEER_E2E', 'CLASS1_E2E', 'LINUX_E2E', 'POOL_E2E', 'MAC_SHARED_E2E', 'MAC_VM_E2E', 'HOSTED_MAC_E2E', 'LAUNCHD_E2E']) assert.ok(!list(other).includes(group), `${group} on ${other}`);
  }
  for (const group of ['load', 'load-stress', 'load-ab', 'load-ab-idle', 'load-ab-stream', 'load-diag']) assert.ok(list('MEASURED_E2E').includes(group), group);
  for (const other of ['MEASURED_E2E', 'CLASS1_E2E', 'LINUX_E2E', 'HOSTED_MAC_E2E']) assert.ok(!list(other).includes('load-counts'), `load-counts on ${other}`);
  const minutes = Object.fromEntries(list('E2E_MINUTES').map((entry) => entry.split('=')).filter(([group]) => group.startsWith('load')));
  assert.deepEqual(minutes, { load: '75', 'load-stress': '85', 'load-ab': '170', 'load-ab-idle': '110', 'load-ab-stream': '140', 'load-diag': '110', 'load-counts': '60' });
  // the plan on the workflow's own lists, the home Mac's wait on top of each measured group's minutes
  const own = { ...ownLists(), PEER_E2E: workflowList(workflow, 'PEER_E2E'), PEER_NAMED_E2E: workflowList(workflow, 'PEER_NAMED_E2E') };
  const { outputs } = plan({ ...own, HEAD_MESSAGE: `ci-gate: test\n\nGates: e2e:load,e2e:load-stress,e2e:load-ab,e2e:load-ab-idle,e2e:load-ab-stream,e2e:load-diag,e2e:load-counts\nRunner: macos\n${peerTrailers('3.1', '3.1')}` });
  assert.deepEqual(placement(outputs), {
    load: [homeMac, 85], 'load-stress': [homeMac, 95], 'load-ab': [homeMac, 180], 'load-ab-idle': [homeMac, 120], 'load-ab-stream': [homeMac, 150], 'load-diag': [homeMac, 120], 'load-counts': [mac, 70],
  });
  const peered = JSON.parse(outputs.e2e).filter((entry) => Object.hasOwn(entry, 'peer')).map((entry) => [entry.group, entry.peer, entry.peer_variant]);
  assert.deepEqual(peered, [['load-ab', PEER, 'harness'], ['load-ab-idle', PEER, 'harness'], ['load-ab-stream', PEER, 'harness']]);
});

test('a held peer check omits only the automatic join and names its run in the summary and stdout', () => {
  const inputs = { PEER_E2E: 'cross-build', HEAD_MESSAGE: `Gates: unit\n${peerTrailers('3.0', '3.1')}` };
  assert.deepEqual(JSON.parse(plan({ ...inputs, PEER_HELD_BY: '' }).outputs.e2e), [peerEntry]);
  const { outputs, summary, stdout } = plan({ ...inputs, PEER_HELD_BY: '40631062270 queued' });
  assert.equal(outputs.unit, 'true');
  assert.equal(outputs.e2e, '[]');
  const line = "Peer: 01234567, wire 3.0; this tree's 3.1, a minor apart; e2e:cross-build is checked in run 40631062270 (queued), so not here.";
  assert.ok(summary.includes(line));
  assert.ok(stdout.includes(line));
});

test('a held peer check never suppresses an explicit peer group in Gates or dispatch inputs', () => {
  for (const extra of [{ HEAD_MESSAGE: `Gates: e2e:cross-build\n${peerTrailers('3.0', '3.1')}` }, { EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:cross-build' }]) {
    const { outputs, summary } = plan({ PEER_E2E: 'cross-build', PEER_HELD_BY: '90 succeeded', ...extra });
    assert.equal(JSON.parse(outputs.e2e)[0].group, 'cross-build');
    assert.ok(!summary.includes('so not here'));
  }
});

test('a deferred peer group gets a bounded hosted waiter, while explicit requests keep their real job', () => {
  const base = { PEER_E2E: 'cross-build', PEER_HELD_BY: '90 queued', HEAD_MESSAGE: `Gates: unit\n${peerTrailers('3.0', '3.1')}` };
  const deferred = plan(base);
  assert.equal(deferred.outputs.e2e, '[]');
  assert.deepEqual(JSON.parse(deferred.outputs.peer_wait), [{ group: 'cross-build', run: '90', timeout: 180, wait: 175 }]);
  assert.match(deferred.summary, /verdict.*awaited.*hosted Linux/i);
  for (const extra of [{ PEER_HELD_BY: '' }, { HEAD_MESSAGE: `Gates: e2e:cross-build\n${peerTrailers('3.0', '3.1')}` }]) {
    const result = plan({ ...base, ...extra });
    assert.equal(result.outputs.peer_wait, '[]');
    assert.equal(JSON.parse(result.outputs.e2e)[0].group, 'cross-build');
  }
});

test('the deferred peer matrix is wired to a hosted verdict job with action-read permission and its group name', () => {
  const workflow = readWorkflow();
  assert.match(jobBody(workflow, 'plan'), /peer_wait: \$\{\{ steps\.plan\.outputs\.peer_wait \}\}/);
  const body = jobBody(workflow, 'e2e-peer-wait');
  assert.match(body, /needs: plan/);
  assert.match(body, /if: needs\.plan\.outputs\.peer_wait != '\[\]'/);
  assert.match(body, /include: \$\{\{ fromJSON\(needs\.plan\.outputs\.peer_wait\) \}\}/);
  assert.match(body, /name: e2e:\$\{\{ matrix\.group \}\}/);
  assert.match(body, /runs-on: ubuntu-24\.04/);
  assert.match(body, /timeout-minutes: \$\{\{ matrix\.timeout \}\}/);
  assert.match(body, /actions: read/);
  assert.match(body, /contents: read/);
  assert.match(body, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(body, /PEER_RUN: \$\{\{ matrix\.run \}\}/);
  assert.match(body, /PEER_GROUP: \$\{\{ matrix\.group \}\}/);
  assert.match(body, /PEER_WAIT_MINUTES: \$\{\{ matrix\.wait \}\}/);
  assert.match(body, /run: .*node \.github\/scripts\/gate-peer-wait\.mjs/);
});

// Captured from peer-check-once f85cc954b before direct routing: exact outputs, stdout and summary on all five lanes.
// P5 O15 M1: re-captured with f85cc954b's planner over this package.json, the lists less the two groups O15 deleted.
test('mirror keeps the pre-direct planner byte-identical with the captured admission lists', async () => {
  const { createHash } = await import('node:crypto');
  const { planOf } = await import('./gate-plan.mjs');
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const fixtures = JSON.parse(readFileSync(join(root, '.github/scripts/gate-plan-mirror.fixture.json'), 'utf8'));
  for (const { env, sha256 } of fixtures) {
    for (const route of ['', 'mirror']) {
      const { outputs: current, summary, stdout } = planOf({ ...env, HOSTED_MAC_ROUTE: route }, scripts);
      // Added after this capture: mirror's single unsharded job, the mini copies' jobs (none without a trailer), and the
      // guest uplink margin with its separate test timeout. Remove only these additions; all older outputs remain
      // byte-identical.
      const { packaged_shards, e2e_copy, ...outputs } = current;
      assert.equal(e2e_copy, '[]');
      assert.deepEqual(JSON.parse(packaged_shards), [{ shard: '', slug: '', checks: true }]);
      for (const key of ['e2e', 'e2e_vm']) {
        outputs[key] = JSON.stringify(JSON.parse(outputs[key]).map((entry) => {
          if (!Object.hasOwn(entry, 'test_timeout')) return entry;
          const { test_timeout, ...before } = entry;
          assert.equal(before.timeout, test_timeout + 35);
          return { ...before, timeout: before.timeout - 35 };
        }));
      }
      // Added after this capture too: a Lane:'s sentence naming the groups it leaves off the mini.
      const unlaned = (text) => text.replace(/ ?Lane: vm(?:-trial)? moves only the MAC_VM_E2E groups, so off the mini: [^.]*\./, '');
      // And the docs job beside static, which came after it.
      delete outputs.docs;
      assert.equal(createHash('sha256').update(JSON.stringify({ outputs, summary: unlaned(unbeside(summary)), stdout: unlaned(unbeside(stdout)) })).digest('hex'), sha256, `${env.HEAD_MESSAGE}, ${route}`);
    }
  }
});

test('direct runs the same admitted groups through e2e on macos-26 without a waiter or pool build', () => {
  const env = { ...ownLists(), HEAD_MESSAGE: 'Gates: e2e:document,e2e:panel,e2e:c7,e2e:terminal,e2e:transcript\nRunner: macos' };
  const mirror = plan(env).outputs;
  const direct = plan({ ...env, HOSTED_MAC_ROUTE: 'direct' }).outputs;
  assert.equal(direct.e2e_host, direct.e2e);
  assert.deepEqual([direct.e2e_hosted, direct.e2e_vm, direct.e2e_build, direct.pool], ['[]', '[]', '[]', 'false']);
  assert.deepEqual(JSON.parse(direct.e2e), JSON.parse(mirror.e2e).map((entry) => ({ ...entry, runner: '"macos-26"', timeout: 45, retry: true, ...cachedOf(entry.group) })));
});

// A direct Mac starts empty, so the run shares each out/ variant through the Actions cache: keyed by the commit and the
// variant, restored first, else built and saved, at one path on every hosted Mac; the command's build then restores it.
test('a direct entry whose script builds out/ carries that variant as cached, which gate.yml restores or builds and saves', () => {
  const env = { HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'document library', HEAD_MESSAGE: 'Gates: e2e:document,e2e:library,e2e:c12\nRunner: macos' };
  const cached = (outputs) => Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, entry.cached]));
  assert.deepEqual(cached(plan(env).outputs), { document: 'harness', library: 'plain', c12: undefined });
  assert.deepEqual(cached(plan({ ...env, HOSTED_MAC_ROUTE: 'mirror' }).outputs), { document: undefined, library: undefined, c12: undefined });
  const host = jobBody(rawWorkflow(), 'e2e');
  const at = '          path: ${{ runner.temp }}/maws-e2e-build/${{ github.sha }}/${{ matrix.cached }}\n          key: e2e-build-${{ runner.os }}-${{ github.sha }}-${{ matrix.cached }}\n';
  const missed = "      - if: matrix.cached && steps.build-cache.outputs.cache-hit != 'true'\n";
  const steps = [
    `      - id: build-cache\n        if: matrix.cached\n        uses: actions/cache/restore@v6\n        with:\n${at}`,
    `${missed}        env:\n          CACHED: \${{ matrix.cached }}\n        run: |\n          export MAWS_E2E_BUILD_CACHE=$RUNNER_TEMP/maws-e2e-build MAWS_E2E_BUILD_KEY=$GITHUB_SHA\n`,
    `${missed}        continue-on-error: true\n        uses: actions/cache/save@v6\n        with:\n${at}`,
  ];
  const places = steps.map((step) => host.indexOf(step));
  assert.ok(places.every((place, i) => place > 0 && (i === 0 || place > places[i - 1])), JSON.stringify(places));
  assert.ok(places[2] < host.search(/\n {6}- id: e2e\n(?: {8}#.*\n)* {8}timeout-minutes: \$\{\{ matrix\.test_timeout \|\| matrix\.timeout \}\}\n {8}env:\n {10}SCRIPT: \$\{\{ matrix\.script \}\}\n/));
  assert.match(host, /\n {10}CACHED: \$\{\{ matrix\.cached \}\}\n {10}MAWS_E2E_PEER_ROOT:/);
});

test('the last Hosted-Route trailer overrides the variable; dispatch uses its input rather than a push trailer', () => {
  const base = { HOSTED_MAC_E2E: 'document', HEAD_MESSAGE: 'Gates: e2e:document\nRunner: macos' };
  const runner = (env) => JSON.parse(plan(env).outputs.e2e)[0].runner;
  assert.equal(runner({ ...base, HOSTED_MAC_ROUTE: 'mirror', HEAD_MESSAGE: `${base.HEAD_MESSAGE}\nHosted-Route: mirror\nHosted-Route: direct` }), '"macos-26"');
  assert.equal(runner({ ...base, HOSTED_MAC_ROUTE: 'direct', HEAD_MESSAGE: `${base.HEAD_MESSAGE}\nHosted-Route: mirror` }), JSON.stringify(waiter));
  const dispatch = { ...base, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:document', INPUT_RUNNER: 'macos', HEAD_MESSAGE: 'Hosted-Route: mirror', HOSTED_MAC_ROUTE: 'direct' };
  assert.equal(runner(dispatch), '"macos-26"');
  assert.equal(runner({ ...dispatch, INPUT_HOSTED_ROUTE: 'mirror' }), JSON.stringify(waiter));
  for (const env of [{ HOSTED_MAC_ROUTE: 'typo' }, { HEAD_MESSAGE: `${base.HEAD_MESSAGE}\nHosted-Route: typo` }, { EVENT: 'workflow_dispatch', INPUT_HOSTED_ROUTE: 'typo' }]) {
    assert.throws(() => plan({ ...base, ...env }), /no such hosted route/);
  }
});

test('only direct can host a peer group; the peer and package script reach the ordinary e2e steps', () => {
  const peer = 'a12811cd99085a8a3a17a1fb15b773e5639e8eea';
  const env = { PEER_E2E: 'cross-build', HEAD_MESSAGE: `Gates: e2e:cross-build\nRunner: macos\nLane: hosted\nPeer: ${peer}` };
  const mirror = plan(env).outputs;
  const direct = plan({ ...env, HOSTED_MAC_ROUTE: 'direct' }).outputs;
  const entry = JSON.parse(direct.e2e)[0];
  assert.equal(entry.runner, '"macos-26"');
  assert.equal(entry.timeout, 30);
  assert.equal(entry.peer, peer);
  assert.equal(entry.script, 'e2e:cross-build');
  assert.equal(direct.e2e_host, direct.e2e);
  assert.equal(direct.pool, 'false');
  assert.equal(JSON.parse(mirror.e2e)[0].runner, JSON.stringify(['self-hosted', 'macOS', 'ARM64']));
  assert.throws(() => plan({ ...env, HOSTED_MAC_E2E: 'cross-build' }), /cross-build \(peer\)/);
  assert.equal(plan({ ...env, HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'cross-build' }).outputs.e2e_host, direct.e2e_host);
});

// HOSTED_MAC_E2E cannot name a peer group (mirror refuses it), so under direct the auto-joined check of every run a minor
// from its peer, class 1a's included, goes to a hosted Mac unlisted, on either lane; no-hosted, mirror, a live run and a
// final ref keep it on the Mac's exclusive instance.
test('under direct a peer group is hosted without a list entry, on either lane, unless no-hosted, mirror, live or a final ref', () => {
  const env = { PEER_E2E: 'cross-build', HOSTED_MAC_ROUTE: 'direct', HEAD_MESSAGE: `ci-gate: test\n\nGates: static,unit,probes\nClass1a: pool\nRunner: macos\n${peerTrailers('3.3', '3.4')}` };
  const entryOf = (scenario) => JSON.parse(plan(scenario).outputs.e2e).find((entry) => entry.group === 'cross-build');
  const hostedEntry = { ...peerEntry, hosted: true, retry: true, cached: 'plain', runner: '"macos-26"', timeout: 30 };
  assert.deepEqual(entryOf(env), hostedEntry);
  assert.deepEqual(entryOf({ ...env, HEAD_MESSAGE: env.HEAD_MESSAGE.replace('Runner: macos', 'Runner: linux') }), hostedEntry);
  for (const scenario of [
    { ...env, HEAD_MESSAGE: `${env.HEAD_MESSAGE}\nLane: no-hosted` },
    { ...env, HOSTED_MAC_ROUTE: 'mirror' },
    { ...env, GITHUB_REF: 'refs/heads/ci/e1-final-test' },
  ]) assert.deepEqual(entryOf(scenario), peerEntry, JSON.stringify(scenario));
});

test('direct preserves never-hosted, no-hosted, Linux, live and final-ref exclusions', () => {
  const lists = { ...ownLists(), PEER_E2E: 'cross-build', HOSTED_MAC_ROUTE: 'direct' };
  const groups = ['default', 'connectors-oauth', 'discover', 'document-scale', 'desk-web'];
  const { outputs } = plan({ ...lists, HEAD_MESSAGE: `Gates: ${groups.map((g) => `e2e:${g}`).join(',')}\nRunner: macos\nLane: hosted` });
  assert.ok(JSON.parse(outputs.e2e).every((entry) => !entry.hosted));
  for (const group of groups) assert.throws(() => plan({ ...lists, HOSTED_MAC_E2E: group }), /HOSTED_MAC_E2E names/);
  for (const group of ['design-live', 'tool-time-heavy-live']) assert.throws(() => plan({ ...lists, HOSTED_MAC_E2E: group }), /HOSTED_MAC_E2E names/);
  const live = plan({ ...lists, HEAD_MESSAGE: 'Gates: e2e:design-live\nRunner: macos\nLane: hosted\nLive: yes' }).outputs;
  assert.ok(JSON.parse(live.e2e).every((entry) => !entry.hosted));
  const cases = [
    { HEAD_MESSAGE: 'Gates: e2e:document\nRunner: macos\nLane: no-hosted' },
    { HEAD_MESSAGE: 'Gates: e2e:library\nRunner: linux\nLane: hosted' },
    ...FINAL_LABELS.map((label) => ({ HEAD_MESSAGE: 'Gates: e2e:document,e2e:cross-build\nRunner: macos\nLane: hosted', GITHUB_REF: `refs/heads/ci/${label}-test` })),
  ];
  for (const env of cases) assert.ok(JSON.parse(plan({ ...lists, ...env }).outputs.e2e).every((entry) => !entry.hosted), JSON.stringify(env));
});

test('unsigned packaged needs explicit admission regardless of Lane, and stays self-hosted under mirror or final refs', () => {
  const unlisted = { HEAD_MESSAGE: 'Gates: packaged\nRunner: macos', HOSTED_MAC_ROUTE: 'direct' };
  assert.equal(plan(unlisted).outputs.packaged_runner, undefined);
  assert.equal(plan({ ...unlisted, HEAD_MESSAGE: `${unlisted.HEAD_MESSAGE}\nLane: hosted` }).outputs.packaged_runner, undefined);
  const base = { ...unlisted, HOSTED_MAC_JOBS: workflowList(readWorkflow(), 'HOSTED_MAC_JOBS') };
  assert.equal(plan({ ...base, HEAD_MESSAGE: `${base.HEAD_MESSAGE}\nLane: no-hosted` }).outputs.packaged_runner, '"macos-26"');
  const output = plan(base).outputs;
  assert.equal(output.packaged_runner, '"macos-26"');
  assert.equal(JSON.parse(output.timeouts).packaged, 45);
  assert.equal(output.pool, 'false');
  for (const env of [
    { HOSTED_MAC_ROUTE: 'mirror' },
    { HEAD_MESSAGE: 'Gates: packaged\nRunner: linux' },
    ...FINAL_LABELS.map((label) => ({ GITHUB_REF_NAME: `ci/${label}-test` })),
  ]) assert.equal(plan({ ...base, ...env }).outputs.packaged_runner, undefined);
});

test('unit:darwin takes a direct hosted Mac only when HOSTED_MAC_JOBS admits it, whatever the Lane', () => {
  const unlisted = { HEAD_MESSAGE: 'Gates: unit:darwin\nRunner: macos', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_JOBS: 'packaged' };
  assert.equal(plan(unlisted).outputs.unit_darwin_runner, '["self-hosted","macOS","ARM64"]');
  assert.equal(plan({ ...unlisted, HEAD_MESSAGE: `${unlisted.HEAD_MESSAGE}\nLane: hosted` }).outputs.unit_darwin_runner, '["self-hosted","macOS","ARM64"]');
  const base = { ...unlisted, HOSTED_MAC_JOBS: 'packaged unit:darwin' };
  const { outputs, summary } = plan(base);
  assert.equal(outputs.unit_darwin_runner, '"macos-26"');
  assert.equal(JSON.parse(outputs.timeouts).unit_darwin, 45);
  assert.equal(outputs.pool, 'false');
  assert.match(summary, / Hosted Mac \(direct, macos-26\): unit:darwin\./);
  for (const lane of ['no-hosted', 'vm']) assert.equal(plan({ ...base, HEAD_MESSAGE: `${base.HEAD_MESSAGE}\nLane: ${lane}` }).outputs.unit_darwin_runner, '"macos-26"', lane);
  for (const env of [
    { HOSTED_MAC_ROUTE: 'mirror' },
    ...FINAL_LABELS.map((label) => ({ GITHUB_REF_NAME: `ci/${label}-test` })),
  ]) assert.notEqual(plan({ ...base, ...env }).outputs.unit_darwin_runner, '"macos-26"', JSON.stringify(env));
  // Unlisted, the summary names no hosted unit:darwin.
  assert.doesNotMatch(plan(unlisted).summary, /unit:darwin\./);
});

test('packaged shards only on direct hosted Macs; every self-hosted route builds once', () => {
  const base = { HEAD_MESSAGE: 'Gates: packaged\nRunner: macos', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_JOBS: 'packaged' };
  assert.deepEqual(JSON.parse(plan(base).outputs.packaged_shards), [
    { shard: '1/4', slug: '-1of4', checks: true },
    { shard: '2/4', slug: '-2of4', checks: false },
    { shard: '3/4', slug: '-3of4', checks: false },
    { shard: '4/4', slug: '-4of4', checks: false },
  ]);
  for (const override of [
    { HOSTED_MAC_ROUTE: 'mirror' },
    { HOSTED_MAC_JOBS: '' },
    { HEAD_MESSAGE: 'Gates: packaged\nRunner: linux' },
    ...FINAL_LABELS.map((label) => ({ GITHUB_REF_NAME: `ci/${label}-test` })),
  ]) assert.deepEqual(JSON.parse(plan({ ...base, ...override }).outputs.packaged_shards), [{ shard: '', slug: '', checks: true }], JSON.stringify(override));
});

// render-host.spec.ts:144 went red only under the packaged binary and landed unseen (architect 882): no default run built it.
test('the default set holds packaged wherever it would take a hosted Mac, and leaves it explicit everywhere else', () => {
  const base = { HEAD_MESSAGE: 'Runner: macos', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_JOBS: workflowList(readWorkflow(), 'HOSTED_MAC_JOBS') };
  const { outputs, summary } = plan(base);
  assert.equal(outputs.packaged, 'true');
  assert.equal(outputs.packaged_runner, '"macos-26"');
  assert.deepEqual(JSON.parse(outputs.packaged_shards).map((entry) => entry.shard), ['1/4', '2/4', '3/4', '4/4']);
  assert.match(summary, /^- `packaged`$/m);
  assert.match(summary, /From: the default \(class 1a, with unit:darwin and class 1 e2e on a macOS lane, and packaged where it takes a hosted Mac\)\./);
  assert.match(summary, / Hosted Mac \(direct, macos-26\): packaged 1\/4, packaged 2\/4, packaged 3\/4, packaged 4\/4\./);
  assert.equal(plan({ ...base, EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos', HEAD_MESSAGE: '' }).outputs.packaged, 'true');
  // Lane moves e2e groups only, so neither hosted lane takes packaged out.
  for (const lane of ['hosted', 'no-hosted']) assert.equal(plan({ ...base, HEAD_MESSAGE: `Runner: macos\nLane: ${lane}` }).outputs.packaged, 'true', lane);
  // Where it would build on the mini, or nowhere, the default set leaves it out; a narrowed set is its caller's.
  for (const override of [
    { HOSTED_MAC_ROUTE: 'mirror' },
    { HOSTED_MAC_ROUTE: '' },
    { HOSTED_MAC_JOBS: '' },
    { HEAD_MESSAGE: 'Runner: linux' },
    { HEAD_MESSAGE: 'Gates: static,unit,probes,unit:darwin\nRunner: macos' },
    ...FINAL_LABELS.map((label) => ({ GITHUB_REF_NAME: `ci/${label}-test` })),
  ]) {
    const { outputs: narrowed, summary: said } = plan({ ...base, ...override });
    assert.equal(narrowed.packaged, 'false', JSON.stringify(override));
    assert.doesNotMatch(said, /packaged/, JSON.stringify(override));
  }
});

test('packaged workflow gives each shard its own bare command and report, and runs small checks once', () => {
  const workflow = readWorkflow();
  assert.match(workflow, /packaged_shards: \$\{\{ steps\.plan\.outputs\.packaged_shards \}\}/);
  const job = jobBody(workflow, 'packaged');
  assert.match(job, /include: \$\{\{ fromJSON\(needs\.plan\.outputs\.packaged_shards\) \}\}/);
  assert.match(job, /fail-fast: false/);
  const name = /^ {4}name: \$\{\{ (.*?) \}\}$/m.exec(job)[1];
  const artifact = /^ {10}name: (e2e-packaged.*)$/m.exec(job)[1];
  const steps = job.split(/\n {6}- /);
  // A hosted shard lists the suite and writes its files' patterns from packaged-shard.mjs; the unsharded job lists nothing.
  const lister = steps.find((step) => step.startsWith('id: shard'));
  assert.match(lister, /SHARD: \$\{\{ matrix\.shard \}\}/);
  assert.match(lister, /pnpm e2e:packaged --list --reporter=json/);
  assert.match(lister, /node \.github\/scripts\/packaged-shard\.mjs "\$SHARD" "\$PLAYWRIGHT_JSON_OUTPUT_FILE" > "\$RUNNER_TEMP\/packaged-files"/);
  const condition = (step) => /^ *if: \$\{\{ (.*?) \}\}$/m.exec(step)[1];
  const listed = (matrix) => Function('matrix', 'steps', 'cancelled', `return (${condition(lister)})`)(matrix, { build: { outcome: 'success' } }, () => false);
  const bare = steps.find((step) => step.includes('pnpm e2e:packaged ${files[@]+'));
  assert.match(bare, /SHARD: \$\{\{ matrix\.shard \}\}/);
  const bareRuns = (matrix, listOutcome) => Function('matrix', 'steps', 'cancelled', `return (${condition(bare)})`)(matrix, { build: { outcome: 'success' }, shard: { outcome: listOutcome } }, () => false);
  const bareScript = /\n {8}run: \|\n((?: {10}.*\n?)+)/.exec(bare)[1].replace(/^ {10}/gm, '');
  // The step as the job runs it, macOS's own bash included, with gate-run.sh printing the command one argument a line.
  const dir = mkdtempSync(join(tmpdir(), 'packaged-bare-'));
  mkdirSync(join(dir, '.github/scripts'), { recursive: true });
  writeFileSync(join(dir, '.github/scripts/gate-run.sh'), '#!/usr/bin/env bash\nshift\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const files = ['^/w/MAWS/e2e/a\\.spec\\.ts$', '^/w/MAWS/e2e/duo smoke \\(\\*\\)\\.spec\\.ts$'];
  writeFileSync(join(dir, 'packaged-files'), `${files.join('\n')}\n`);
  try {
    for (const [matrix, expectedName, expectedArtifact, expectedArgs] of [
      [{ shard: '1/4', slug: '-1of4', checks: true }, 'packaged 1/4', 'e2e-packaged-1of4', ['pnpm', 'e2e:packaged', ...files]],
      [{ shard: '4/4', slug: '-4of4', checks: false }, 'packaged 4/4', 'e2e-packaged-4of4', ['pnpm', 'e2e:packaged', ...files]],
      [{ shard: '', slug: '', checks: true }, 'packaged', 'e2e-packaged', ['pnpm', 'e2e:packaged']],
    ]) {
      assert.equal(Function('matrix', 'format', `return (${name})`)(matrix, (template, value) => template.replace('{0}', value)), expectedName);
      assert.equal(artifact.replace(/\$\{\{ matrix\.slug \}\}/, matrix.slug), expectedArtifact);
      assert.equal(listed(matrix), matrix.shard !== '');
      // The unsharded job runs the whole suite with its list step skipped; a shard whose list failed runs nothing.
      assert.equal(bareRuns(matrix, matrix.shard === '' ? 'skipped' : 'success'), true);
      if (matrix.shard !== '') assert.equal(bareRuns(matrix, 'failure'), false);
      for (const shell of ['/bin/bash', 'bash']) {
        const printed = execFileSync(shell, ['-e', '-c', bareScript], { cwd: dir, env: { ...process.env, SHARD: matrix.shard, RUNNER_TEMP: dir }, encoding: 'utf8' });
        assert.deepEqual(printed.split('\n').slice(0, -1), expectedArgs, shell);
      }
      for (const script of ['supervisor-daemon:packaged', 'voice:packaged']) {
        const step = job.split(/\n {6}- /).find((chunk) => chunk.includes(`pnpm e2e:${script}`));
        const condition = /^if: \$\{\{ (.*?) \}\}/.exec(step)[1];
        const enabled = (built, cancelled) => Function('matrix', 'steps', 'cancelled', `return (${condition})`)(matrix, { build: { outcome: built } }, () => cancelled);
        assert.equal(enabled('success', false), matrix.checks, script);
        assert.equal(enabled('failure', false), false, script);
        assert.equal(enabled('success', true), false, script);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('direct hosting preserves peer deduplication while explicit admission still runs', () => {
  const env = { PEER_E2E: 'cross-build', HOSTED_MAC_ROUTE: 'direct', PEER_HELD_BY: '90 succeeded', HEAD_MESSAGE: `Gates: unit\nRunner: macos\nLane: hosted\n${peerTrailers('3.0', '3.1')}` };
  for (const route of ['direct', 'mirror']) {
    const deferred = plan({ ...env, HOSTED_MAC_ROUTE: route }).outputs;
    assert.equal(deferred.e2e, '[]');
    assert.deepEqual(JSON.parse(deferred.peer_wait), [{ group: 'cross-build', run: '90', timeout: 180, wait: 175 }]);
    assert.equal(deferred.pool, 'false');
    assert.deepEqual([deferred.e2e_host, deferred.e2e_hosted, deferred.e2e_vm, deferred.e2e_build], ['[]', '[]', '[]', '[]']);
  }
  assert.match(jobBody(readWorkflow(), 'e2e-peer-wait'), /^ {4}runs-on: ubuntu-24\.04$/m);
  const { outputs } = plan({ ...env, HEAD_MESSAGE: env.HEAD_MESSAGE.replace('Gates: unit', 'Gates: e2e:cross-build') });
  assert.equal(JSON.parse(outputs.e2e)[0].runner, '"macos-26"');
  assert.equal(outputs.peer_wait, '[]');
});

test('hosted packaged keeps the full document-tool setup for its bare Playwright collection', () => {
  const job = jobBody(readWorkflow(), 'packaged');
  const setup = job.split('      - uses: ./.github/actions/setup\n')[1].split(/\n {6}- /)[0];
  const inputs = Object.fromEntries([...setup.matchAll(/^ {10}(libreoffice|poppler): '([^']+)'$/gm)].map(([, key, value]) => [key, value]));
  assert.deepEqual(inputs, { libreoffice: 'true', poppler: 'true' });
});

test('route changes only placement of hosted entries across the current lists and VM precedence', () => {
  for (const lane of ['', 'hosted', 'no-hosted', 'vm', 'vm-trial']) {
    const env = { ...ownLists(), GATE_RUNNER: 'pool', HEAD_MESSAGE: `Runner: macos${lane ? `\nLane: ${lane}` : ''}` };
    const mirror = plan(env).outputs;
    const direct = plan({ ...env, HOSTED_MAC_ROUTE: 'direct' }).outputs;
    assert.deepEqual(JSON.parse(direct.e2e), JSON.parse(mirror.e2e).map((entry) => entry.hosted ? { ...entry, runner: '"macos-26"', timeout: 45, retry: true, ...cachedOf(entry.group) } : entry), lane);
    assert.equal(direct.e2e_vm, mirror.e2e_vm, lane);
    assert.equal(direct.e2e_build, mirror.e2e_build, lane);
  }
});

const overflowSample = (overrides = {}) => JSON.stringify({ v: 1, at: new Date().toISOString(), hostedQueued: 20, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [], ...overrides });
const overflowPlan = (sample = overflowSample(), extra = {}) => plan({
  HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'document settings tools library',
  HEAD_MESSAGE: `Runner: macos\nGates: e2e:document,e2e:settings,e2e:tools,e2e:library\nMac-Backlog: ${sample}`,
  ...extra,
});
test('a full hosted queue overflows only to the EC2 labels, with exclusive wait and the same retry policy', () => {
  const { outputs, summary } = overflowPlan();
  const entries = JSON.parse(outputs.e2e_host);
  assert.equal(entries.length, 4);
  for (const entry of entries) {
    assert.deepEqual(JSON.parse(entry.runner), ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-ec2']);
    assert.equal(entry.overflow, 'ec2');
    assert.equal(entry.hosted, undefined);
    assert.equal(entry.cached, undefined);
    assert.equal(entry.variant, undefined);
    assert.equal(entry.timeout, 40);
    assert.equal(entry.retry, true);
  }
  assert.match(summary, /EC2 overflow.*e2e:document.*e2e:settings/);
  assert.deepEqual([outputs.e2e_hosted, outputs.e2e_vm, outputs.e2e_build], ['[]', '[]', '[]']);
});
test('weighted expected start charges each placement to its own queue in gate order', () => {
  for (const [hostedQueued, expected] of [
    [1, [true, false, false, true]], // idle EC2 takes the first job, then waits for hosted to fall behind again
    [4, [true, true, false, true]],
    [5, [true, true, true, false]], // three EC2 starts fit before one hosted round
    [10, [true, true, true, true]],
  ]) {
    const { outputs } = overflowPlan(overflowSample({ hostedQueued }));
    assert.deepEqual(JSON.parse(outputs.e2e).map((e) => e.overflow || false), expected.map((value) => value ? 'ec2' : false), `hosted queued: ${hostedQueued}`);
  }
});
test('busy EC2 with one queued stays hosted behind five busy hosted slots and one queued', () => {
  const { outputs } = overflowPlan(overflowSample({ hostedQueued: 1, ec2: 'busy', ec2Queued: 1 }));
  assert.ok(JSON.parse(outputs.e2e).every((e) => e.hosted && !e.overflow));
});
test('ties stay hosted, but an earlier weighted EC2 start overflows', () => {
  for (const [hostedQueued, ec2Queued, expected] of [[0, 0, false], [23, 10, false], [24, 10, true]]) {
    const { outputs } = overflowPlan(overflowSample({ hostedQueued, ec2Queued }));
    assert.equal(JSON.parse(outputs.e2e)[0].overflow || false, expected ? 'ec2' : false);
  }
});
// API contract: the plan check's annotations expose this count without downloading its logs.
const shadowCount = (result) => {
  const notices = [...result.stdout.matchAll(/^::notice title=EC2 overflow shadow::old_rule_count=(\d+)$/gm)];
  assert.equal(notices.length, 1, 'one machine-readable shadow count per plan');
  return Number(notices[0][1]);
};
test('the old-rule shadow charges its own placements, not the weighted rule\'s queues', () => {
  // Old placements, in order: HHHH, HEHH, EHHH, EEHH, EEEE.
  for (const [hostedQueued, count] of [[1, 0], [4, 1], [5, 1], [10, 2], [20, 4]]) {
    assert.equal(shadowCount(overflowPlan(overflowSample({ hostedQueued }))), count, `hosted queued: ${hostedQueued}`);
  }
  // Busy + queued counts as two EC2 jobs ahead: at three full hosted rounds only the first can overflow.
  assert.equal(shadowCount(overflowPlan(overflowSample({ hostedQueued: 15, ec2: 'busy', ec2Queued: 1 }))), 1);
  // Hosted-only groups still charge the shadow's hosted queue: HHHHHE, not HHHHHH.
  assert.equal(shadowCount(overflowPlan(overflowSample({ hostedQueued: 0 }), {
    HOSTED_MAC_E2E: 'document settings tools library side panel', HOSTED_MAC_ONLY_E2E: 'document settings tools library side',
    HEAD_MESSAGE: `Runner: macos\nGates: e2e:document,e2e:settings,e2e:tools,e2e:library,e2e:side,e2e:panel\nMac-Backlog: ${overflowSample({ hostedQueued: 0 })}`,
  })), 1);
});
test('empty hosted backlog, busy EC2 queue and offline EC2 preserve hosted placement', () => {
  for (const sample of [
    { hostedQueued: 0, hostedRunning: 0 }, { ec2: 'busy', ec2Queued: 10 }, { ec2: 'offline' },
  ]) {
    const result = overflowPlan(overflowSample(sample));
    assert.ok(JSON.parse(result.outputs.e2e).every((e) => e.runner === '"macos-26"' && e.retry && !e.overflow));
    assert.equal(shadowCount(result), 0);
  }
});
test('absent, invalid, failed, future and stale backlog samples fail open byte for byte', () => {
  const original = overflowPlan('').outputs;
  for (const sample of ['', 'failed', '{}', overflowSample({ at: 'yesterday' }),
    overflowSample({ at: new Date(Date.now() - 301_000).toISOString() }),
    overflowSample({ at: new Date(Date.now() + 60_000).toISOString() }),
    overflowSample({ hostedQueued: -1 }), overflowSample({ ec2Queued: null }), overflowSample({ v: 2 }),
  ]) {
    const result = overflowPlan(sample);
    assert.deepEqual(result.outputs, original, sample);
    assert.equal(shadowCount(result), 0, sample);
  }
});
test('hosted-only groups stay hosted and still count toward that queue', () => {
  const result = overflowPlan(overflowSample(), { HOSTED_MAC_ONLY_E2E: 'document settings' });
  const entries = JSON.parse(result.outputs.e2e);
  assert.deepEqual(entries.map((e) => e.overflow || false), [false, false, 'ec2', 'ec2']);
  assert.equal(shadowCount(result), 2);
});
test('overflow never moves home, measured, live, unlisted, hosted-lane, no-hosted, final, mirror or dispatched groups', () => {
  const message = `Runner: macos\nGates: e2e:discover,e2e:artifacts-perf,e2e:default,e2e:document\nMac-Backlog: ${overflowSample()}`;
  const { outputs } = overflowPlan(overflowSample(), { HOSTED_MAC_E2E: 'document', MAC_HOME_E2E: 'discover', MEASURED_E2E: 'artifacts-perf', HEAD_MESSAGE: message });
  const entries = JSON.parse(outputs.e2e);
  assert.deepEqual(entries.map((e) => e.overflow || false), [false, false, false, 'ec2']);
  assert.ok(entries.slice(0, 2).every((e) => JSON.parse(e.runner).includes('ci-kit-mac-home')));
  for (const extra of [
    { HOSTED_MAC_ROUTE: 'mirror' }, { HOSTED_MAC_E2E: '' },
    { HOSTED_MAC_E2E: '', MAC_SECRET_E2E: 'document settings tools library' },
    { HOSTED_MAC_E2E: '', POOL_E2E: 'document settings tools library' },
    { HEAD_MESSAGE: `Runner: linux\nGates: e2e:document\nMac-Backlog: ${overflowSample()}`, LINUX_E2E: 'document' },
    { HEAD_MESSAGE: `${message}\nLane: vm`, MAC_VM_E2E: 'document' },
    { HEAD_MESSAGE: `${message}\nLane: vm-trial`, MAC_VM_E2E: 'document' },
    { GITHUB_REF: 'refs/heads/ci/h-final-test' },
    { HEAD_MESSAGE: `${message}\nLane: no-hosted` },
    { HEAD_MESSAGE: `${message}\nLane: hosted` },
    { EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos', INPUT_GATES: 'e2e:document' },
    { HEAD_MESSAGE: `Runner: macos\nGates: e2e:design-live\nLive: yes\nMac-Backlog: ${overflowSample()}`, LIVE_E2E: 'design-live' },
  ]) {
    const result = overflowPlan(overflowSample(), extra);
    assert.ok(JSON.parse(result.outputs.e2e).every((e) => !e.overflow));
    assert.equal(shadowCount(result), 0);
  }
});

test('e2e uploads green flaky reports and every measured JSON set, but never a prior checkout’s evidence', () => {
  const workflow = readWorkflow();
  for (const job of ['e2e', 'e2e-vm']) {
    const body = jobBody(workflow, job);
    const uploads = body.split(/\n(?= {6}- )/).filter((chunk) => chunk.includes('uses: actions/upload-artifact@'));
    const report = uploads.find((chunk) => /name: e2e-/.test(chunk));
    const measured = uploads.find((chunk) => /name: measured-e2e-/.test(chunk));
    assert.ok(report, `${job} has a full report upload`);
    assert.ok(measured, `${job} has a measured samples and host-log upload`);
    const run = body.split(/\n(?= {6}- )/).find((chunk) => chunk.includes('pnpm "$SCRIPT"'));
    const id = /- id: (\S+)/.exec(run)?.[1];
    assert.ok(id, 'the actual test command has a step id for its flaky output');
    const condition = (chunk) => /(?:- )?if: (.+)/.exec(chunk)[1];
    const enabled = (chunk, checkout, failure, evidence, flaky, measured) => Boolean(Function('steps', 'needs', 'matrix', 'failure', 'always', `return (${condition(chunk)})`)(
      { checkout: { outcome: checkout }, [id]: { outputs: { flaky } } },
      { plan: { outputs: { evidence } } }, { measured }, () => failure, () => true,
    ));
    for (const checkout of ['success', 'failure', 'skipped']) {
      for (const failure of [false, true]) for (const evidence of ['false', 'true']) {
        for (const flaky of ['', 'true']) for (const isMeasured of [false, true]) {
          assert.equal(enabled(report, checkout, failure, evidence, flaky, isMeasured), checkout === 'success' && (failure || evidence === 'true' || flaky === 'true'));
          assert.equal(enabled(measured, checkout, failure, evidence, flaky, isMeasured), checkout === 'success' && isMeasured);
        }
      }
    }
    // Status functions opt these out of Actions' implicit success() guard: cancelled measured runs keep partial samples.
    assert.match(condition(report), /failure\(\)/);
    assert.match(condition(measured), /always\(\)/);
    assert.match(report, /name: e2e-\$\{\{ matrix.slug \}\}/);
    assert.match(measured, /name: measured-e2e-\$\{\{ matrix.slug \}\}/);
    const paths = /path: \|\n((?: {12}[^\n]+\n)+)/.exec(measured)?.[1].trim().split(/\s+/) ?? [/path: (.+)/.exec(measured)[1]];
    const uploaded = (file) => paths.some((pattern) => matchesGlob(file, pattern));
    for (const file of ['test-results/daemon-idle.json', 'test-results/artifacts-perf.jsonl', 'test-results/attempt/engine-host-abc.utility.log', 'test-results/attempt/engine-host-abc.log', 'test-results/attempt/engine-host-abc.previous.log', 'test-results/tool-time-heavy-live/timings.json']) assert.equal(uploaded(file), true, file);
    for (const file of ['test-results/attempt/main-process-abc.stderr.log', 'test-results/attempt/screenshot.png', 'test-results/attempt/profile/host.log', 'playwright-report/index.html']) assert.equal(uploaded(file), false, file);
    for (const upload of [report, measured]) assert.match(upload, /retention-days: 7\n/);
  }
});

test('the workflow names both overflow targets and retains retries on host and guest jobs', () => {
  const workflow = readWorkflow();
  const steps = jobBody(workflow, 'e2e');
  const retry = /MAWS_E2E_RETRY: \$\{\{ (.+) \}\}/.exec(steps)[1];
  const notice = /- name: Publish flaky tests\n +if: (.+)/.exec(steps)[1];
  for (const job of ['e2e', 'e2e-vm']) for (const overflow of [false, 'ec2', 'mini']) {
    const runner = { os: 'macOS', environment: overflow ? 'self-hosted' : 'github-hosted' };
    const matrix = { group: 'document', retry: true, overflow };
    const github = { job };
    assert.equal(Function('matrix', 'runner', 'github', `return (${retry})`)(matrix, runner, github), '1');
    assert.equal(Function('matrix', 'runner', 'github', 'steps', 'always', `return (${notice})`)(matrix, runner, github, { checkout: { outcome: 'success' } }, () => true), true);
    const name = /^ +name: (.+)$/m.exec(jobBody(workflow, job))[1];
    const rendered = name.replace(/\$\{\{ (.*?) \}\}/g, (_, expression) => Function('matrix', `return (${expression})`)(matrix));
    assert.equal(rendered, `e2e:document${overflow ? ` (${overflow === 'ec2' ? 'EC2' : 'mini'} overflow)` : ''}`);
    assert.equal(Function('matrix', 'runner', 'github', `return (${retry})`)({ ...matrix, retry: false }, runner, github), '');
  }
});

test('the hosted quota defaults to five, but fifty keeps the same backlog hosted', () => {
  const sample = overflowSample();
  const placements = (extra) => JSON.parse(overflowPlan(sample, extra).outputs.e2e).map((e) => e.runner);
  assert.deepEqual(placements({ HOSTED_MAC_CAP: '' }), placements({ HOSTED_MAC_CAP: '5' }));
  assert.ok(placements({ HOSTED_MAC_CAP: '' }).some((runner) => runner.includes('ci-kit-mac-ec2')));
  assert.deepEqual(placements({ HOSTED_MAC_CAP: '50' }), Array(4).fill('"macos-26"'));
});

test('a configured hosted quota must be a positive whole number', () => {
  for (const HOSTED_MAC_CAP of ['0', '-1', '1.5', 'no', 'Infinity', '1e2', '9007199254740992']) {
    assert.throws(() => overflowPlan(undefined, { HOSTED_MAC_CAP }), /HOSTED_MAC_CAP/, HOSTED_MAC_CAP);
  }
});


// Unit daemons share the account's launchd domain, not just the job's checkout.
const launchdLists = { LAUNCHD_E2E: 'cross-build daemon-unit', PEER_E2E: 'cross-build', HOSTED_MAC_E2E: 'daemon-unit' };
const ec2Mac = [...mac, 'ci-kit-mac-ec2'];
const launchdPlan = (extra = {}) => {
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  return planOf({ ...launchdLists, HEAD_MESSAGE: 'Gates: e2e:cross-build,e2e:daemon-unit,e2e:library\nRunner: macos', ...extra }, scripts, Date.now());
};

test('LAUNCHD_E2E never reaches the home account across routes, lanes and final refs', () => {
  for (const route of ['mirror', 'direct']) for (const lane of ['', 'hosted', 'no-hosted', 'vm', 'vm-trial']) {
    for (const runner of ['macos', 'linux']) for (const final of ['', ...FINAL_LABELS]) {
      const groups = runner === 'linux' ? ['cross-build'] : ['cross-build', 'daemon-unit'];
      const context = `${route} ${lane || 'none'} ${runner} ${final || 'ordinary'}`;
      const { outputs } = launchdPlan({
        HOSTED_MAC_ROUTE: route, GITHUB_REF: final && `refs/heads/ci/${final}-test`,
        HEAD_MESSAGE: `Gates: ${groups.map((group) => `e2e:${group}`).join(',')}\nRunner: ${runner}\nLane: ${lane}`,
      });
      for (const entry of JSON.parse(outputs.e2e)) {
        const hosted = !final && lane !== 'no-hosted' && (entry.group === 'daemon-unit' || route === 'direct');
        assert.deepEqual(JSON.parse(entry.runner), hosted ? route === 'direct' ? 'macos-26' : waiter : ec2Mac, `${context} ${entry.group}`);
        assert.equal(entry.launchd, true, context);
      }
    }
  }
});

test('LAUNCHD_E2E uses only the guest for effective VM groups, never solo, and never the guest for peers or unbuilt groups', () => {
  for (const route of ['mirror', 'direct']) for (const lane of ['', 'hosted', 'no-hosted', 'vm', 'vm-trial']) {
    const { outputs } = launchdPlan({
      HOSTED_MAC_ROUTE: route, MAC_VM_E2E: 'cross-build daemon-unit',
      GITHUB_REF: 'refs/heads/ci/e1-final-test',
      HEAD_MESSAGE: `Gates: e2e:cross-build,e2e:daemon-unit,e2e:library\nRunner: macos\nLane: ${lane}`,
    });
    assert.deepEqual(runners(outputs), { 'cross-build': ec2Mac, 'daemon-unit': lane === 'vm-trial' ? vmTrialMac : vmMac, library: mac });
    assert.deepEqual(JSON.parse(outputs.e2e_vm).map((entry) => [entry.group, entry.variant, entry.launchd, entry.timeout, entry.test_timeout]), [['daemon-unit', 'plain', true, 65, 30]]);
    assert.deepEqual(JSON.parse(outputs.e2e_build), ['plain']);
    for (const key of ['e2e', 'e2e_host', 'e2e_vm']) for (const entry of JSON.parse(outputs[key])) assert.equal(entry.launchd === true, entry.group !== 'library', key);
  }
  // Listing alone is not enough: only a script built by e2e-build is guest-eligible.
  const { outputs } = planOf({ LAUNCHD_E2E: 'unit-daemon', MAC_VM_E2E: 'unit-daemon', HEAD_MESSAGE: 'Gates: e2e:unit-daemon\nRunner: macos' }, { 'e2e:unit-daemon': 'node test.mjs' });
  assert.deepEqual(runners(outputs), { 'unit-daemon': ec2Mac });
});

test('LAUNCHD_E2E refuses conflicting home-account lists even when the run does not select them', () => {
  for (const list of ['MEASURED_E2E', 'MAC_HOME_E2E', 'MAC_SHARED_E2E']) for (const group of ['cross-build', 'daemon-unit']) {
    const { status, stderr } = refusal({ ...launchdLists, [list]: group, HEAD_MESSAGE: 'Gates: static' });
    assert.equal(status, 1);
    assert.match(stderr, /LAUNCHD_E2E/);
    assert.ok(stderr.includes(group) && stderr.includes(list), stderr);
  }
});

test('LAUNCHD_E2E refuses a live run including an automatically added live guard', () => {
  for (const group of ['cross-build', 'daemon-unit']) for (const guard of [false, true]) {
    const { status, stderr } = refusal({
      ...launchdLists, LIVE_E2E: `library-live ${group}`, LIVE_GUARD_E2E: guard ? group : '',
      HEAD_MESSAGE: `Gates: e2e:${guard ? 'library-live' : group}\nRunner: macos\nLive: yes`,
    });
    assert.equal(status, 1);
    assert.match(stderr, /LAUNCHD_E2E.*live/);
    assert.ok(stderr.includes(group), stderr);
  }
});

test('MAC_EC2 off refuses listed groups destined for EC2, not hosted or guest placements or unrelated runs', () => {
  for (const group of ['cross-build', 'daemon-unit']) {
    assert.throws(() => launchdPlan({ MAC_EC2: 'off', HEAD_MESSAGE: `Gates: e2e:${group}\nRunner: macos\nLane: no-hosted` }), (error) => /LAUNCHD_E2E/.test(error.message) && /MAC_EC2/.test(error.message) && error.message.includes(group));
  }
  for (const extra of [
    { HOSTED_MAC_ROUTE: 'direct' },
    { PEER_E2E: '', HOSTED_MAC_E2E: 'cross-build daemon-unit' },
    { HEAD_MESSAGE: 'Gates: e2e:daemon-unit\nRunner: macos\nLane: no-hosted', MAC_VM_E2E: 'daemon-unit' },
    { HEAD_MESSAGE: 'Gates: static' },
  ]) assert.doesNotThrow(() => launchdPlan({ MAC_EC2: 'off', ...extra }));
});

test('listed hosted and overflow entries retain their placement and carry the sweep flag only for listed groups', () => {
  for (const [sample, overflow] of [[overflowSample({ hostedQueued: 0, hostedRunning: 0 }), false], [overflowSample(), true]]) {
    const env = { HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'daemon-unit library', HEAD_MESSAGE: `Gates: e2e:cross-build,e2e:daemon-unit,e2e:library\nRunner: macos\nMac-Backlog: ${sample}` };
    const { outputs } = launchdPlan(env);
    for (const key of ['e2e', 'e2e_host']) for (const entry of JSON.parse(outputs[key])) {
      assert.equal(entry.launchd === true, entry.group !== 'library');
      assert.equal(entry.overflow === 'ec2', overflow);
      assert.deepEqual(JSON.parse(entry.runner), overflow ? ec2Mac : 'macos-26');
      assert.equal(entry.retry, true);
    }
  }
  const mirror = launchdPlan({ HEAD_MESSAGE: 'Gates: e2e:daemon-unit\nRunner: macos' }).outputs;
  assert.equal(JSON.parse(mirror.e2e_hosted)[0].launchd, true);
});

test('gate.yml wires the launchd rule and sweeps every flagged job before stopping its peer', () => {
  const workflow = readWorkflow();
  assert.equal(workflowList(workflow, 'LAUNCHD_E2E'), launchdLists.LAUNCHD_E2E);
  const planner = jobBody(workflow, 'plan');
  for (const chunk of planner.split(/\n(?= {6}- )/).filter((step) => /run: node \.github\/scripts\/gate-(?:plan|peer-held)\.mjs/.test(step))) {
    assert.match(chunk, /MAC_EC2: \$\{\{ vars\.MAC_EC2 \}\}/);
  }
  for (const job of ['e2e', 'e2e-vm']) {
    const body = jobBody(workflow, job);
    const sweep = body.split(/\n(?= {6}- )/).find((step) => step.includes('run: .github/scripts/launchd-sweep.sh'));
    const condition = /(?:- )?if: (.+)/.exec(sweep)[1];
    for (const launchd of [true, false, undefined]) for (const checkout of ['success', 'failure', 'skipped']) {
      const enabled = Function('matrix', 'steps', 'always', `return Boolean(${condition})`)({ group: 'some-new-group', launchd }, { checkout: { outcome: checkout } }, () => true);
      assert.equal(enabled, launchd === true && checkout === 'success', job);
    }
    assert.match(condition, /always\(\)/);
    assert.ok(body.indexOf('launchd-sweep.sh') < body.indexOf('gate-peer.sh stop'), job);
  }
});


test('MAC_EC2 off keeps every optional overflow hosted, including LAUNCHD_E2E, without changing the shadow count', () => {
  const result = launchdPlan({
    MAC_EC2: 'off', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'daemon-unit library',
    HEAD_MESSAGE: `Gates: e2e:cross-build,e2e:daemon-unit,e2e:library\nRunner: macos\nMac-Backlog: ${overflowSample()}`,
  });
  const entries = JSON.parse(result.outputs.e2e_host);
  assert.equal(entries.length, 3);
  for (const entry of entries) {
    assert.equal(entry.runner, '"macos-26"', entry.group);
    assert.equal(entry.hosted, true, entry.group);
    assert.equal(entry.overflow, undefined, entry.group);
    assert.equal(entry.retry, true, entry.group);
    assert.equal(entry.launchd === true, entry.group !== 'library');
  }
  assert.equal(result.overflowShadowCount, 3);
});

const miniSample = (overrides = {}) => overflowSample({ v: 2, lanesAt: new Date().toISOString(), mini: 'idle', miniQueued: 0, miniRunning: 0, miniHost: 'free', miniVm: 'free', ...overrides });
test('mini wins equal self-hosted starts, and each chosen target charges only its own queue', () => {
  const result = overflowPlan(miniSample({ hostedQueued: 4 }));
  assert.deepEqual(JSON.parse(result.outputs.e2e).map((entry) => entry.overflow || false), ['mini', 'ec2', 'mini', 'ec2']);
  assert.match(result.summary, /mini overflow.*e2e:document.*e2e:tools/);
  assert.match(result.summary, /mini idle, 0 queued \+ 0 running/);
  assert.equal(shadowCount(result), 1);
});
test('released EC2 leaves mini overflow enabled with normal host placement and hosted retry', () => {
  const entries = JSON.parse(overflowPlan(miniSample(), { MAC_EC2: 'off' }).outputs.e2e);
  assert.equal(entries.length, 4);
  for (const entry of entries) {
    assert.equal(entry.overflow, 'mini');
    assert.deepEqual(JSON.parse(entry.runner), ['self-hosted', 'macOS', 'ARM64']);
    assert.equal(entry.timeout, 40);
    assert.equal(entry.retry, true);
    assert.equal(entry.hosted, undefined);
  }
});
test('mini running, queued and assigned jobs delay its start, and ties stay hosted', () => {
  for (const [patch, expected] of [[{ hostedQueued: 0 }, false], [{ hostedQueued: 23, miniRunning: 1, miniQueued: 9 }, false], [{ hostedQueued: 24, miniRunning: 1, miniQueued: 9 }, 'mini'], [{ miniRunning: 9 }, false], [{ miniQueued: 9 }, false]]) {
    const entries = JSON.parse(overflowPlan(miniSample(patch), { MAC_EC2: 'off' }).outputs.e2e);
    assert.equal(entries[0].overflow || false, expected, JSON.stringify(patch));
  }
  assert.equal(JSON.parse(overflowPlan(miniSample({ miniRunning: 1 })).outputs.e2e)[0].overflow, 'ec2');
});
test('mini off, offline, legacy samples and hosted-only groups cannot overflow to mini', () => {
  for (const [sample, extra] of [[miniSample(), { MAC_MINI_OVERFLOW: 'off' }], [miniSample({ mini: 'offline' }), {}], [overflowSample(), {}], [miniSample(), { HOSTED_MAC_ONLY_E2E: 'document settings tools library' }]]) {
    assert.ok(JSON.parse(overflowPlan(sample, { MAC_EC2: 'off', ...extra }).outputs.e2e).every((entry) => entry.hosted && !entry.overflow));
  }
});
test('mini overflow uses guest placement, build variant and uplink timeout for MAC_VM_E2E', () => {
  const outputs = overflowPlan(miniSample(), { MAC_EC2: 'off', MAC_VM_E2E: 'document' }).outputs;
  const [entry] = JSON.parse(outputs.e2e_vm);
  assert.equal(entry.group, 'document');
  assert.equal(entry.overflow, 'mini');
  assert.deepEqual(JSON.parse(entry.runner), ['ci-kit-mac-solo']);
  assert.equal(entry.variant, 'harness');
  assert.equal(entry.retry, true);
  assert.equal(entry.test_timeout, 40);
  assert.equal(entry.timeout, 75);
  assert.deepEqual(JSON.parse(outputs.e2e_build), ['harness']);
});
test('mini overflow preserves lane, final, dispatch and eligibility exclusions', () => {
  const sample = miniSample();
  const message = `Runner: macos\nGates: e2e:document\nMac-Backlog: ${sample}`;
  for (const extra of [{ HEAD_MESSAGE: `${message}\nLane: hosted` }, { HEAD_MESSAGE: `${message}\nLane: no-hosted` }, { GITHUB_REF: 'refs/heads/ci/h-final-test' }, { EVENT: 'workflow_dispatch', INPUT_RUNNER: 'macos', INPUT_GATES: 'e2e:document' }, { HOSTED_MAC_ROUTE: 'mirror' }, { HOSTED_MAC_E2E: '', MAC_HOME_E2E: 'document' }, { HOSTED_MAC_E2E: '', MEASURED_E2E: 'document' }]) {
    assert.ok(JSON.parse(overflowPlan(sample, { HEAD_MESSAGE: message, MAC_EC2: 'off', ...extra }).outputs.e2e).every((entry) => !entry.overflow));
  }
});
test('a launchd group requiring EC2 cannot be mislabeled as mini overflow', () => {
  const result = overflowPlan(miniSample(), { MAC_EC2: 'off', LAUNCHD_E2E: 'document' });
  assert.equal(JSON.parse(result.outputs.e2e)[0].hosted, true);
});

test('mini overflow requires the published availability of every lane its labels can reach', () => {
  for (const [extra, patch, expected] of [
    [{}, { miniHost: 'held' }, false], [{}, { miniVm: 'held' }, 'mini'],
    [{ MAC_VM_E2E: 'document' }, { miniHost: 'held' }, false], [{ MAC_VM_E2E: 'document' }, { miniVm: 'held' }, false],
    [{ MAC_VM_E2E: 'document', LAUNCHD_E2E: 'document' }, { miniHost: 'held' }, 'mini'],
    [{ MAC_VM_E2E: 'document', LAUNCHD_E2E: 'document' }, { miniVm: 'held' }, false],
  ]) {
    const result = overflowPlan(miniSample(patch), { MAC_EC2: 'off', ...extra });
    assert.equal(JSON.parse(result.outputs.e2e)[0].overflow || false, expected, JSON.stringify([extra, patch]));
  }
});

test('planning expires the original lane publication independently of the fresh backlog sample', () => {
  const sampledAt = Date.parse('2026-11-08T12:00:00Z');
  const scripts = { 'e2e:document': 'scripts/e2e-build.sh harness && pnpm exec playwright test' };
  const snapshot = JSON.parse(miniSample({ at: new Date(sampledAt).toISOString(), lanesAt: new Date(sampledAt - 299_000).toISOString() }));
  const env = { EVENT: 'push', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'document', MAC_EC2: 'off' };
  const planned = (sample, now, extra = {}) => planOf({ ...env, ...extra, HEAD_MESSAGE: `Runner: macos\nGates: e2e:document\nMac-Backlog: ${JSON.stringify(sample)}` }, scripts, now);
  assert.equal(JSON.parse(planned(snapshot, sampledAt + 1000).outputs.e2e)[0].overflow, 'mini');
  const expired = planned(snapshot, sampledAt + 2000);
  assert.equal(JSON.parse(expired.outputs.e2e)[0].hosted, true);
  assert.match(expired.summary, /host held, vm held/);
  assert.equal(JSON.parse(planned(snapshot, sampledAt + 2000, { MAC_EC2: '' }).outputs.e2e)[0].overflow, 'ec2');
  assert.equal(JSON.parse(planned({ ...snapshot, lanesAt: new Date(sampledAt + 1).toISOString() }, sampledAt).outputs.e2e)[0].hosted, true);
});

// Mini copies (gate-plan.mjs, `MiniCopy:`): a group this run puts off the mini runs once more on it, in the guest when
// it is guest-eligible, else on the mini's home host; none for a group already there, never on a Mac, or LAUNCHD_E2E
// outside the guest.
const copyScripts = {
  e2e: 'playwright test',
  ...Object.fromEntries(['to-human', 'c12', 'side', 'widgets', 'code'].map((group, i) => [`e2e:${group}`, `scripts/e2e-build.sh ${i % 2 ? 'plain' : 'harness'} && playwright test e2e/${group}.spec.ts`])),
  'e2e:lane-a': 'scripts/e2e-build.sh plain && playwright test e2e/lane-a.spec.ts',
  'e2e:daemon-unit': 'node scripts/x.mjs && playwright test e2e/daemon-unit.spec.ts',
  'e2e:panel': 'scripts/e2e-build.sh harness && playwright test e2e/panel.spec.ts',
  'e2e:desk-web': 'pnpm --filter desk-web e2e',
};
const copyLists = {
  HOSTED_MAC_E2E: 'to-human c12 side widgets code lane-a daemon-unit', MAC_VM_E2E: 'to-human c12 side widgets code panel',
  LAUNCHD_E2E: 'daemon-unit', POOL_E2E: 'desk-web', LINUX_E2E: 'desk-web',
};
const copyPlan = (gates, copies, extra = {}) => planOf({
  ...copyLists, ...extra, EVENT: extra.EVENT ?? 'push',
  HEAD_MESSAGE: `ci-gate: test\n\nGates: ${gates.map((group) => `e2e:${group}`).join(',')}\nRunner: macos${extra.trailers ?? ''}${copies.map((line) => `\nMiniCopy: ${line}`).join('')}`,
}, copyScripts, Date.now());
const entries = (outputs, key) => JSON.parse(outputs[key] ?? '[]');

test('a mini copy runs where the original is off the mini: guest-eligible in the guest, else on the home host, never a LAUNCHD_E2E group outside the guest', () => {
  const { outputs, summary, stdout } = copyPlan(['to-human', 'lane-a', 'daemon-unit', 'panel', 'desk-web'], [
    'to-human e2e/to-human.spec.ts', 'lane-a e2e/support/lane.ts, e2e/lane-a.spec.ts', 'daemon-unit e2e/support/lane.ts',
    'panel e2e/panel.spec.ts', 'desk-web e2e/support/lane.ts', 'c12 e2e/c12.spec.ts',
  ]);
  // lane-a: a host copy beside its hosted original, on the mini's home label (today's three alone match the EC2 Mac
  // too), with that runner's timeout and a slug of its own; no retry.
  const host = entries(outputs, 'e2e_host').filter((entry) => entry.copy);
  assert.deepEqual(host.map(({ group, slug, runner, timeout, retry }) => ({ group, slug, runner: JSON.parse(runner), timeout, retry })), [{ group: 'lane-a', slug: 'lane-a-mini', runner: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home'], timeout: 40, retry: undefined }]);
  // to-human: one guest job, the copy's variant built on the pool for it, and never an e2e_vm entry of its own.
  assert.deepEqual(entries(outputs, 'e2e_copy').map(({ groups, runner, variants, copies }) => ({ groups, runner: JSON.parse(runner), variants, slugs: copies.map((step) => step.slug) })), [{ groups: 'to-human', runner: ['ci-kit-mac-vm'], variants: ['harness'], slugs: ['to-human-mini'] }]);
  assert.ok(entries(outputs, 'e2e_vm').every((entry) => !entry.copy));
  assert.ok(entries(outputs, 'e2e_build').includes('harness'));
  // Every copy is in `e2e` too, beside its original, for the alert check and the pool hint.
  assert.deepEqual(entries(outputs, 'e2e').filter((entry) => entry.copy).map((entry) => [entry.group, JSON.parse(entry.runner)]), [['to-human', ['ci-kit-mac-vm']], ['lane-a', ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home']]]);
  assert.match(stdout, /^Mini copy: e2e:to-human in the guest, \[ci-kit-mac-vm\], as e2e: mini copy \(to-human\) \(e2e\/to-human\.spec\.ts\)\.$/m);
  assert.match(stdout, /^Mini copy: e2e:lane-a on the home host, \[self-hosted, macOS, ARM64, ci-kit-mac-home\] \(e2e\/support\/lane\.ts, e2e\/lane-a\.spec\.ts\)\.$/m);
  assert.match(stdout, /^Mini copy kept off: e2e:daemon-unit, LAUNCHD_E2E and not guest-eligible, so never in the home account \(e2e\/support\/lane\.ts\)\.$/m);
  assert.match(stdout, /^Mini copy kept off: e2e:panel, already on the mini \(e2e\/panel\.spec\.ts\)\.$/m);
  assert.match(stdout, /^Mini copy kept off: e2e:desk-web, never on a Mac /m);
  // A group the run did not ask for is never copied, nor named.
  assert.doesNotMatch(stdout, /c12/);
  assert.match(summary, /\nMini copy: e2e:lane-a on the home host, \[self-hosted, macOS, ARM64, ci-kit-mac-home\] \(e2e\/support\/lane\.ts, e2e\/lane-a\.spec\.ts\)\.\n/);
});

test("guest copies share as few jobs as their bounds fit under ci-kit's VM job bound, each group in a slot gate.yml has", () => {
  const groups = ['to-human', 'c12', 'side', 'widgets', 'code'];
  const { outputs } = copyPlan(groups, groups.map((group) => `${group} e2e/${group}.spec.ts`));
  const jobs = entries(outputs, 'e2e_copy');
  assert.deepEqual(jobs.map(({ groups: names, timeout, variants }) => [names, timeout, variants]), [['to-human, c12, side', 80, ['harness', 'plain']], ['widgets, code', 65, ['harness', 'plain']]]);
  assert.deepEqual(jobs[0].copies.map((step) => step.minutes), [15, 15, 15]);
  // A group's own minutes bound its step, and a job that would pass 90 minutes takes a job of its own.
  const own = entries(copyPlan(groups, groups.map((group) => `${group} e2e/${group}.spec.ts`), { E2E_MINUTES: 'c12=40' }).outputs, 'e2e_copy');
  assert.deepEqual(own.map(({ groups: names, timeout }) => [names, timeout]), [['to-human, c12', 90], ['side, widgets, code', 80]]);
  const alone = entries(copyPlan(groups, groups.map((group) => `${group} e2e/${group}.spec.ts`), { E2E_MINUTES: 'c12=50' }).outputs, 'e2e_copy');
  assert.deepEqual(alone.map(({ groups: names, timeout }) => [names, timeout]), [['to-human, side, widgets', 80], ['c12', 85], ['code', 50]]);
  // The job's slots are gate.yml's: one step and one upload per group, and the verdict reading each slot's outcome.
  const job = jobBody(readWorkflow(), 'e2e-copy');
  const slots = [...job.matchAll(/\n {6}- id: copy(\d+)\n {8}if: matrix\.copies\[(\d+)\]\n/g)].map(([, id, index]) => [Number(id), Number(index)]);
  assert.deepEqual(slots, [[1, 0], [2, 1], [3, 2]]);
  assert.ok(Math.max(...[...jobs, ...own, ...alone].map((entry) => entry.copies.length)) <= slots.length);
  for (const [id, index] of slots) {
    assert.match(job, new RegExp(`\\n {8}timeout-minutes: \\$\\{\\{ matrix\\.copies\\[${index}\\]\\.minutes \\|\\| 15 \\}\\}\\n {8}env:\\n {10}MAWS_E2E_GROUP: \\$\\{\\{ matrix\\.copies\\[${index}\\]\\.group \\}\\}\\n`));
    assert.match(job, new RegExp(`steps\\.copy${id}\\.outcome == 'failure'[^\\n]*\\n {8}uses: actions/upload-artifact@v7\\n {8}with:\\n {10}name: e2e-\\$\\{\\{ matrix\\.copies\\[${index}\\]\\.slug \\}\\}\\n`));
  }
  assert.match(job, new RegExp(`\\n {10}OUTCOMES: ${slots.map(([id]) => `\\$\\{\\{ steps\\.copy${id}\\.outcome \\}\\}`).join(' ')}\\n`));
  assert.match(job, /\n {4}name: 'e2e: mini copy \(\$\{\{ matrix\.groups \}\}\)'\n/);
  assert.match(jobBody(readWorkflow(), 'e2e'), /\n {4}name: e2e:\$\{\{ matrix\.group \}\}\$\{\{ matrix\.copy && ' \(mini copy\)' \|\| /);
});

test('a host copy stays on the home host under a Lane: and on the direct route, and a Lane: names the groups it leaves off the mini', () => {
  for (const extra of [{ trailers: '\nLane: vm' }, { trailers: '\nLane: vm-trial' }, { HOSTED_MAC_ROUTE: 'direct' }, { HOSTED_MAC_ROUTE: 'direct', trailers: '\nLane: vm' }]) {
    const { outputs, stdout } = copyPlan(['to-human', 'lane-a'], ['to-human e2e/to-human.spec.ts', 'lane-a e2e/lane-a.spec.ts'], extra);
    const copy = entries(outputs, 'e2e_host').find((entry) => entry.copy);
    assert.deepEqual([copy.group, JSON.parse(copy.runner)], ['lane-a', ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home']], JSON.stringify(extra));
    const lane = /Lane: (vm(?:-trial)?)/.exec(extra.trailers ?? '')?.[1];
    if (lane) {
      // The lane put to-human in the guest itself, so it needs no copy; lane-a stayed hosted, and the summary says so.
      assert.match(stdout, /^Mini copy kept off: e2e:to-human, already on the mini /m);
      assert.match(stdout, new RegExp(`Lane: ${lane} moves only the MAC_VM_E2E groups, so off the mini: e2e:lane-a \\(a hosted Mac\\)\\.`));
    } else assert.doesNotMatch(stdout, /moves only the MAC_VM_E2E groups/);
  }
  // An EC2 placement is named as EC2.
  const ec2 = copyPlan(['daemon-unit', 'to-human'], [], { HOSTED_MAC_E2E: 'to-human', trailers: '\nLane: vm' });
  assert.match(ec2.stdout, /Lane: vm moves only the MAC_VM_E2E groups, so off the mini: e2e:daemon-unit \(EC2\)\./);
});

test('an EC2 overflow is copied as a hosted original is; a mini overflow is already on the mini', () => {
  const sample = (overrides) => JSON.stringify({ v: 2, at: new Date().toISOString(), lanesAt: new Date().toISOString(), hostedQueued: 20, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [], mini: 'idle', miniQueued: 0, miniRunning: 0, miniHost: 'free', miniVm: 'free', ...overrides });
  for (const [overrides, expected] of [[{ mini: 'offline' }, 'guest'], [{}, 'already']]) {
    const { outputs, stdout } = copyPlan(['to-human'], ['to-human e2e/to-human.spec.ts'], { HOSTED_MAC_ROUTE: 'direct', trailers: `\nMac-Backlog: ${sample(overrides)}` });
    const original = entries(outputs, 'e2e')[0];
    assert.equal(original.overflow, expected === 'guest' ? 'ec2' : 'mini');
    assert.equal(entries(outputs, 'e2e_copy').length, expected === 'guest' ? 1 : 0);
    if (expected === 'already') assert.match(stdout, /^Mini copy kept off: e2e:to-human, already on the mini /m);
  }
});

test('MiniCopy: none (<reason>) copies nothing and says why; a dispatch and a reserved final ref copy nothing', () => {
  const optedOut = copyPlan(['to-human', 'lane-a'], ['none (the copies stand on 0123abcd)', 'to-human e2e/to-human.spec.ts']);
  assert.ok(entries(optedOut.outputs, 'e2e').every((entry) => !entry.copy));
  assert.equal(optedOut.outputs.e2e_copy, '[]');
  assert.match(optedOut.summary, /\nMini copies: none \(the copies stand on 0123abcd\)\.\n/);
  assert.doesNotMatch(optedOut.stdout, /Mini copy:/);
  // A dispatch reads no trailer.
  const dispatched = copyPlan(['to-human'], ['to-human e2e/to-human.spec.ts'], { EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:to-human', INPUT_RUNNER: 'macos' });
  assert.ok(entries(dispatched.outputs, 'e2e').every((entry) => !entry.copy));
  assert.doesNotMatch(dispatched.stdout, /Mini cop/);
  // A reserved final ref hosts nothing, so every candidate is already on the mini.
  const final = copyPlan(['lane-a'], ['lane-a e2e/lane-a.spec.ts'], { GITHUB_REF: 'refs/heads/ci/h-final-0123abcd' });
  assert.ok(entries(final.outputs, 'e2e').every((entry) => !entry.copy && !entry.hosted));
  assert.match(final.stdout, /^Mini copy kept off: e2e:lane-a, already on the mini /m);
});

test("a guest copy whose own bound would pass a guest job's 90 minutes takes the home host, or no copy when it is LAUNCHD_E2E", () => {
  const { outputs, stdout } = copyPlan(['to-human', 'c12'], ['to-human e2e/to-human.spec.ts', 'c12 e2e/c12.spec.ts'], { E2E_MINUTES: 'to-human=70 c12=55' });
  // 35 + 55 = 90 fits; 35 + 70 does not.
  assert.deepEqual(entries(outputs, 'e2e_copy').map(({ groups, timeout }) => [groups, timeout]), [['c12', 90]]);
  const host = entries(outputs, 'e2e_host').find((entry) => entry.copy);
  assert.deepEqual([host.group, JSON.parse(host.runner), host.timeout, host.variant], ['to-human', ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home'], 80, undefined]);
  assert.match(stdout, /^Mini copy: e2e:to-human on the home host, \[self-hosted, macOS, ARM64, ci-kit-mac-home\] \(its 70 minutes pass a guest job's 90\) \(e2e\/to-human\.spec\.ts\)\.$/m);
  assert.ok(Math.max(...entries(outputs, 'e2e_copy').map((job) => job.timeout)) <= 90);
  const daemon = copyPlan(['to-human'], ['to-human e2e/to-human.spec.ts'], { E2E_MINUTES: 'to-human=70', LAUNCHD_E2E: 'daemon-unit to-human' });
  assert.ok(entries(daemon.outputs, 'e2e').every((entry) => !entry.copy));
  assert.match(daemon.stdout, /^Mini copy kept off: e2e:to-human, its 70 minutes pass a guest job's 90, and LAUNCHD_E2E never runs in the home account /m);
});

// The mini's scheduled holds (MAC_MINI_LANES `windows`): one line, in the summary, the step's stdout and `mini_window`,
// when a window in force or starting within three hours holds a lane a job of this run takes; never a move.
const windowNow = Date.parse('2026-11-08T22:50:00Z');
const quiet = { from: '2026-11-08T23:00Z', until: '2026-11-08T23:50Z', lanes: ['host', 'vm'], why: 'quiet window 23:00Z 23:50Z semis' };
const vmPause = { ...quiet, lanes: ['vm'], why: 'VM paused' };
const lanesValue = (windows, extra = {}) => JSON.stringify({ v: 1, at: '2026-11-08T21:00:00Z', host: 'free', vm: 'free', why: '', windows, ...extra });
const windowScripts = { e2e: 'playwright test', 'e2e:guest': 'scripts/e2e-build.sh plain && playwright test', 'e2e:host': 'playwright test', 'e2e:desk-web': 'pnpm --filter desk-web e2e' };
const windowPlan = (lanes, { gates = 'e2e:guest,e2e:host,unit:darwin', now = windowNow, trailers = '', ...extra } = {}) =>
  planOf({ MAC_VM_E2E: 'guest', POOL_E2E: 'desk-web', LINUX_E2E: 'desk-web', MAC_MINI_LANES: lanes, ...extra, HEAD_MESSAGE: `ci-gate: test\n\nGates: ${gates}\nRunner: macos${trailers}` }, windowScripts, now);
const withoutWindow = (outputs) => Object.fromEntries(Object.entries(outputs).filter(([key]) => key !== 'mini_window'));

test('a hold in force or starting within three hours is said once; one ended or further off says nothing', () => {
  const upcoming = windowPlan(lanesValue([quiet]));
  const line = "Mac mini: the host and VM lanes are held 23:00Z-23:50Z (quiet window 23:00Z 23:50Z semis), so this run's jobs there not started by 23:00Z wait until 23:50Z: unit:darwin, e2e:guest, e2e:host.";
  assert.equal(upcoming.outputs.mini_window, line);
  assert.equal(upcoming.summary.split(line).length, 2);
  assert.equal(upcoming.stdout.split(line).length, 2);
  const active = windowPlan(lanesValue([quiet]), { now: Date.parse('2026-11-08T23:00:00Z') });
  assert.equal(active.outputs.mini_window, "Mac mini: the host and VM lanes are held until 23:50Z (quiet window 23:00Z 23:50Z semis), so this run's jobs there wait until then: unit:darwin, e2e:guest, e2e:host.");
  // Three hours ahead is inside, a minute more is not; the end is exclusive.
  assert.match(windowPlan(lanesValue([quiet]), { now: Date.parse('2026-11-08T20:00:00Z') }).outputs.mini_window, /held 23:00Z-23:50Z/);
  for (const now of ['2026-11-08T19:59:00Z', '2026-11-08T23:50:00Z', '2026-11-09T01:00:00Z']) {
    const quietPlan = windowPlan(lanesValue([quiet]), { now: Date.parse(now) });
    assert.equal(quietPlan.outputs.mini_window, undefined, now);
    assert.doesNotMatch(quietPlan.summary + quietPlan.stdout, /Mac mini:/, now);
  }
  // Absolute times: a window across midnight needs nothing of its own.
  const wrap = windowPlan(lanesValue([{ ...quiet, from: '2026-11-08T23:30Z', until: '2026-11-09T00:20Z' }]));
  assert.match(wrap.outputs.mini_window, /held 23:30Z-00:20Z .* not started by 23:30Z wait until 00:20Z: /);
  // A window too far off to say as a clock time says its date.
  const long = windowPlan(lanesValue([{ ...quiet, until: '2026-11-10T09:00Z' }]), { now: Date.parse('2026-11-08T23:10:00Z') });
  assert.match(long.outputs.mini_window, /held until 2026-11-10T09:00Z \(/);
});

test('a VM pause names only the jobs that can take the guest, and is silent for a run whose Mac jobs take the host alone', () => {
  // e2e:guest is on [ci-kit-mac-solo], which ci-kit admits only while both lanes are free; under Lane: vm, the guest alone.
  for (const trailers of ['', '\nLane: vm']) {
    assert.equal(windowPlan(lanesValue([vmPause]), { trailers }).outputs.mini_window,
      "Mac mini: the VM lane is held 23:00Z-23:50Z (VM paused), so this run's jobs there not started by 23:00Z wait until 23:50Z: e2e:guest.", trailers);
  }
  assert.equal(windowPlan(lanesValue([vmPause]), { gates: 'e2e:host,unit:darwin' }).outputs.mini_window, undefined);
  // An earlier hold that touches no job of the run gives way to the next one that does.
  assert.match(windowPlan(lanesValue([{ ...vmPause, until: '2026-11-08T23:10Z' }, quiet]), { gates: 'e2e:host' }).outputs.mini_window, /^Mac mini: the host and VM lanes are held 23:00Z-23:50Z .*: e2e:host\.$/);
  // Class 1a, unit:darwin and packaged on the mini's labels count; a reason left empty says none.
  assert.equal(windowPlan(lanesValue([{ ...quiet, why: '' }]), { gates: 'static,unit,probes,packaged', GATE_RUNNER: 'macos' }).outputs.mini_window,
    "Mac mini: the host and VM lanes are held 23:00Z-23:50Z, so this run's jobs there not started by 23:00Z wait until 23:50Z: static, unit, probes, packaged.");
});

test('a run with no job on the mini says nothing of its holds', () => {
  for (const extra of [
    { gates: 'static,unit,probes,e2e:desk-web' },
    { gates: 'e2e:guest,e2e:host', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'guest host' },
    { gates: 'e2e:host', LAUNCHD_E2E: 'host' },
  ]) assert.equal(windowPlan(lanesValue([quiet]), extra).outputs.mini_window, undefined, JSON.stringify(extra));
});

test('an absent, unreadable or malformed value, or a malformed window, says nothing and changes no other output', () => {
  const original = windowPlan('').outputs;
  assert.equal(original.mini_window, undefined);
  assert.deepEqual(withoutWindow(windowPlan(lanesValue([quiet])).outputs), original);
  for (const value of [
    'not json', 'null', '[]', lanesValue([quiet], { v: 2 }), lanesValue(quiet), lanesValue([null]),
    lanesValue([{ ...quiet, from: '2026-11-08T23:00:00Z' }]), lanesValue([{ ...quiet, until: '2026-11-08 23:50Z' }]),
    lanesValue([{ ...quiet, from: '2026-11-08T24:00Z' }]), lanesValue([{ ...quiet, until: quiet.from }]),
    lanesValue([{ ...quiet, lanes: [] }]), lanesValue([{ ...quiet, lanes: ['host', 'gpu'] }]), lanesValue([{ ...quiet, lanes: 'host vm' }]),
    lanesValue([{ ...quiet, why: 7 }]),
  ]) {
    const result = windowPlan(value);
    assert.deepEqual(result.outputs, original, value);
    assert.doesNotMatch(result.summary + result.stdout, /Mac mini:/, value);
  }
  // A malformed entry leaves the well-formed ones beside it; a stale publication's windows still count.
  assert.match(windowPlan(lanesValue([{ ...quiet, lanes: ['gpu'] }, quiet], { at: '2026-11-01T00:00:00Z' })).outputs.mini_window, /^Mac mini: /);
  // planOf without a clock (an old caller) says nothing.
  assert.equal(planOf({ MAC_MINI_LANES: lanesValue([quiet]), HEAD_MESSAGE: 'Gates: unit:darwin\nRunner: macos' }, windowScripts).outputs.mini_window, undefined);
});

test('the workflow entry point writes the hold to its output on one line and escapes it in the summary', () => {
  const minute = Math.floor(Date.now() / 60_000) * 60_000;
  const stamp = (time) => `${new Date(time).toISOString().slice(0, 16)}Z`;
  const window = { from: stamp(minute + 3_600_000), until: stamp(minute + 7_200_000), lanes: ['host', 'vm'], why: 'quiet <night> & day\nGates: all' };
  const { outputs, raw, summary, stdout } = plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nRunner: macos', MAC_MINI_LANES: lanesValue([window]) });
  assert.match(outputs.mini_window, /^Mac mini: the host and VM lanes are held \S+ \(quiet <night> & day Gates: all\), so this run's jobs there not started by \S+ wait until \S+: unit:darwin\.$/);
  assert.equal(raw.split('\n').filter((line) => line.startsWith('mini_window=')).length, 1);
  assert.doesNotMatch(raw, /^Gates: all/m);
  assert.match(summary, /\(quiet &lt;night&gt; &amp; day Gates: all\)/);
  assert.match(stdout, /^Mac mini: .*\(quiet <night> & day Gates: all\)/m);
  assert.equal(plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nRunner: macos' }).raw, plan({ HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nRunner: macos', MAC_MINI_LANES: lanesValue([]) }).raw);
  // The plan step reads the variable at plan time.
  assert.match(jobBody(readWorkflow(), 'plan'), /^ {10}MAC_MINI_LANES: \$\{\{ vars\.MAC_MINI_LANES \}\}$/m);
});

test("the Change: trailer (ci-gate's name for the work, read by ci-kit's ledger) changes no plan", () => {
  const scripts = { e2e: 'x', 'e2e:library': 'x' };
  for (const message of ['ci-gate: test\n\nNonce: 1-2', 'ci-gate: test\n\nNonce: 1-2\nGates: static,unit,probes\nClass1a: pool', 'ci-gate: test\n\nNonce: 1-2\nGates: e2e:library\nRunner: macos\nLane: hosted']) {
    const without = planOf({ CLASS1_E2E: 'library', HEAD_MESSAGE: message }, scripts, 0);
    for (const change of ['ux-wave/U6b-4c', 'land-798', 'gates-e2e', 'Live-yes']) {
      assert.deepEqual(planOf({ CLASS1_E2E: 'library', HEAD_MESSAGE: `${message}\nChange: ${change}` }, scripts, 0), without);
    }
  }
});

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { READ_AS_DATA, SOURCE_READERS, affected } from './gate-affected.mjs';
import { FINAL_LABELS, planOf } from './gate-plan.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// One run of the plan, in this process: its outputs, its summary and its stdout. The entry point has a case of its own.
const plan = (env) => planOf({ EVENT: 'push', ...env }, scripts, Date.now());
// The message a refused plan fails with.
function refusal(env) {
  try {
    plan(env);
  } catch (error) {
    return error.message;
  }
  assert.fail('the plan did not refuse');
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

const lists = { CLASS1_E2E: 'library desk-web', LINUX_E2E: 'library desk-web', POOL_E2E: 'desk-web' };
const runners = (outputs) => Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, JSON.parse(entry.runner)]));
const box = ['self-hosted', 'ci-kit-pool', 'cpus-4'];
const hosted = 'ubuntu-24.04';
const mac = ['self-hosted', 'macOS', 'ARM64'];
const homeMac = [...mac, 'ci-kit-mac-home'];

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
    const said = refusal({ ...live, HEAD_MESSAGE: message });
    assert.match(said, /^a live run takes only the live e2e groups /, message);
    assert.match(said, named, message);
  }
  assert.match(refusal({ ...live, EVENT: 'workflow_dispatch', INPUT_GATES: 'e2e:library-live,e2e:default', INPUT_RUNNER: 'macos', INPUT_LIVE: 'true' }), /not e2e:default:/);
});

// design-live and dashboard-live set MAWS_LIVE=1 in their own scripts, so outside a live run they would spend.
test('a run that is not live refuses a live group, whether a trailer or a dispatch asks for it', () => {
  for (const scenario of [
    { HEAD_MESSAGE: livePush('static,e2e:library-live,e2e:presentations-live', '') },
    { HEAD_MESSAGE: livePush('static,e2e:library-live,e2e:presentations-live', '\nLive: no') },
    { EVENT: 'workflow_dispatch', INPUT_GATES: 'static,e2e:library-live,e2e:presentations-live', INPUT_RUNNER: 'macos', HEAD_MESSAGE: 'Live: yes' },
  ]) {
    assert.match(refusal({ ...live, ...scenario }), /^e2e:library-live, e2e:presentations-live run only in a live run/, JSON.stringify(scenario));
  }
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
const placement = (outputs) => Object.fromEntries(JSON.parse(outputs.e2e).map((entry) => [entry.group, [JSON.parse(entry.runner), entry.timeout]]));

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

// ci-kit's VM lane (the same spec, "The VM lane", its V3): a group on MAC_VM_E2E asks for [ci-kit-mac-solo], which the
// exclusive instance and ci-kit's macOS guest both carry, so it runs on whichever desktop is free. On the exclusive
// instance its start waits the exclusive bound as any exclusive job's does; in the guest it waits nowhere. A `Lane: vm`
// trailer (ci-gate.sh --lane vm) sends the run's MAC_VM_E2E groups to the guest alone, [ci-kit-mac-vm], and `Lane: vm-trial`
// to the trial slot's label, which only a candidate image's trial clone carries.
const soloMac = ['ci-kit-mac-solo'];
const vmMac = ['ci-kit-mac-vm'];
const vmTrialMac = ['ci-kit-mac-vm-trial'];

// The guest runs at 1.3-1.7x the host's time on other hardware, and the measured bounds are the host's; a shared job
// leaves the exclusive instance alone, the scarcer of the two; a `Lane:` asks for the guest on purpose.
test('a MEASURED_E2E group on MAC_VM_E2E keeps the home Mac under any Lane:; a group on both lists runs shared unless a Lane: names the guest', () => {
  const lists = { MEASURED_E2E: 'artifacts-perf', MAC_SHARED_E2E: 'library widgets', MAC_VM_E2E: 'artifacts-perf library widgets document-app' };
  const gates = 'Gates: e2e:artifacts-perf,e2e:library,e2e:widgets,e2e:document-app,e2e:side\nRunner: macos';
  const { outputs } = plan({ ...lists, HEAD_MESSAGE: `ci-gate: test\n\n${gates}` });
  // widgets is foreground, so never shared: on MAC_VM_E2E it is solo.
  assert.deepEqual(placement(outputs), { 'artifacts-perf': [homeMac, 70], library: [sharedMac, 90], widgets: [soloMac, 75], 'document-app': [soloMac, 75], side: [mac, 40] });
  for (const [lane, guest] of [['vm', vmMac], ['vm-trial', vmTrialMac]]) {
    for (const scenario of [{ HEAD_MESSAGE: `ci-gate: test\n\n${gates}\nLane: ${lane.toUpperCase()}` }, { EVENT: 'workflow_dispatch', INPUT_GATES: gates.split('\n')[0].slice(7), INPUT_RUNNER: 'macos', INPUT_LANE: lane, HEAD_MESSAGE: 'Lane: vm-trial' }]) {
      const laned = plan({ ...lists, ...scenario });
      assert.deepEqual(placement(laned.outputs), { 'artifacts-perf': [homeMac, 70], library: [guest, 65], widgets: [guest, 65], 'document-app': [guest, 65], side: [mac, 40] }, `${lane} ${JSON.stringify(scenario)}`);
    }
  }
  // unit:darwin on both lists: shared, and in the guest under a Lane:.
  assert.equal(plan({ MAC_SHARED_E2E: 'unit:darwin', MAC_VM_E2E: 'unit:darwin', HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin' }).outputs.unit_darwin_runner, JSON.stringify(sharedMac));
  const guestUnit = plan({ MAC_SHARED_E2E: 'unit:darwin', MAC_VM_E2E: 'unit:darwin', HEAD_MESSAGE: 'ci-gate: test\n\nGates: unit:darwin\nLane: vm' }).outputs;
  assert.equal(guestUnit.unit_darwin_runner, JSON.stringify(vmMac));
  assert.equal(JSON.parse(guestUnit.timeouts).unit_darwin, 30);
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

// ci-kit's hosted-Mac spec (its docs/doperpowers/specs/2026-10-26-maws-hosted-mac-design.md, Placement): on a macOS lane
// an eligible group on HOSTED_MAC_E2E, or every eligible group of a run under `Lane: hosted`, is a waiter on the pool's
// smallest box, which runs the group on one of GitHub's hosted Macs through SSFSKIM/maws-app and ends with its verdict.
// Eligible: not `default`, not measured, not live, not on MAC_SECRET_E2E, not on POOL_E2E.
const waiter = ['self-hosted', 'ci-kit-pool', 'cpus-2'];
const hostedNote = (groups) => ` Hosted Mac (SSFSKIM/maws-app, each through a waiter on the pool): ${groups.map((group) => `e2e:${group}`).join(', ')}.`;
const ownLists = () => {
  const workflow = readWorkflow();
  const names = ['CLASS1_E2E', 'LINUX_E2E', 'POOL_E2E', 'LIBREOFFICE_E2E', 'POPPLER_E2E', 'LIVE_E2E', 'LIVE_GUARD_E2E', 'MEASURED_E2E', 'MAC_SHARED_E2E', 'MAC_VM_E2E', 'HOSTED_MAC_E2E', 'MAC_SECRET_E2E', 'MAC_HOME_E2E', 'LAUNCHD_E2E', 'DRY_E2E', 'E2E_MINUTES'];
  return Object.fromEntries(names.map((name) => [name, workflowList(workflow, name)]));
};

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
});

test('HOSTED_MAC_E2E naming a group that never goes to a hosted Mac is refused, naming the group and why, whatever the run', () => {
  const lists = { MEASURED_E2E: 'artifacts-perf tool-time-heavy-live', LIVE_E2E: 'library-live tool-time-heavy-live', LIVE_GUARD_E2E: 'tool-time-heavy-live', MAC_SECRET_E2E: 'connectors-oauth discover', MAC_HOME_E2E: 'discover', POOL_E2E: 'desk-web' };
  for (const [listed, named] of [['default', 'default (default)'], ['library artifacts-perf', 'artifacts-perf (measured)'], ['library-live', 'library-live (live)'], ['tool-time-heavy-live', 'tool-time-heavy-live (measured, live)'], ['connectors-oauth', 'connectors-oauth (secret)'], ['discover', 'discover (secret, home)'], ['desk-web side default', 'desk-web (pool), default (default)']]) {
    for (const message of ['ci-gate: test\n\nGates: e2e:library\nRunner: macos', 'ci-gate: test\n\nGates: static\nClass1a: pool']) {
      assert.equal(refusal({ ...lists, HOSTED_MAC_E2E: listed, HEAD_MESSAGE: message }), `HOSTED_MAC_E2E names what never goes to a hosted Mac: ${named}`);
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
  const bundled = Object.values(scripts).flatMap((script) => [...script.matchAll(/\bMAWS_E2E_FINAL_BUNDLE=([A-Za-z0-9._-]+):/g)].map((match) => match[1]));
  assert.ok(bundled.length > 0);
  assert.deepEqual([...FINAL_LABELS].sort(), [...new Set([...declared, ...bundled])].sort());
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

test("gate.yml carries ci-kit's VM contract line, and keeps its promise: every timing-bound group is on MEASURED_E2E, whose jobs settle first on a Mac", () => {
  const workflow = readWorkflow();
  assert.deepEqual(workflow.match(/^.*ci-kit-vm-contract.*$/gm), [`# ci-kit-vm-contract: ${VM_CONTRACT}`]);
  const list = (name) => workflowList(workflow, name).split(/\s+/).filter(Boolean);
  const measured = list('MEASURED_E2E');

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
  // Settle is the e2e job's first step for a measured group on a Mac.
  assert.match(jobBody(workflow, 'e2e'), /\n {4}steps:\n(?: {6}#.*\n)* {6}- if: matrix\.measured && runner\.os == 'macOS'\n {8}uses: SSFSKIM\/ci-kit\/mac\/settle@v1\n {6}- /);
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

// Selection for iteration runs (ci-kit's test-history spec, M4; gate-affected.mjs): a push whose commit says
// `Selection: affected` lists its change, and the plan narrows unit and unit:darwin to vitest's related mode over it, or
// says why it runs the full suite.
const selected = (lines, count = lines.length) => `ci-gate: 0123abcd affected\n\nNonce: 1-2\nGates: unit\nClass1a: pool\nSelection: affected\nAffected-Count: ${count}${lines.map((line) => `\nAffected: ${line}`).join('')}`;
const decide = (lines, count) => affected(selected(lines, count));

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
    ['M\tapps/desk-web/package.json', /^the lockfile or a package.json/],
    ['M\tapps/desk-hub/vitest.config.ts', /^a vitest or vite config/],
    ['M\ttest/support/compiled-suites.ts', /^test support/],
    ['M\tscripts/darwin-unit-files.sh', /^a gate file/],
    ['R100\tdocs/doperpowers/plans/a.md\tdocs/doperpowers/evidence/p1-e8/a.md', /^read through fs, a glob or a query import/],
    ['R100\tdocs/a.ts\tsrc/shared/a.ts', /^a renamed non-test file/],
    ['M\te2e/library.spec.ts', /^outside the source and test trees/],
    ['D\tsrc/shared/sessions/models.ts', /^a deleted non-test file/],
    ['M\tsrc/renderer/src/styles/tokens.css', /^read through fs, a glob or a query import/],
    ['C080\tsrc/shared/a.ts\tsrc/shared/c.ts', /^a change git calls C080/],
  ];
  for (const [line, reason] of cases) {
    const decision = decide(['M\tsrc/shared/sessions/model-label.ts', line]);
    assert.equal(decision.related, undefined, line);
    assert.match(decision.reason, reason, line);
  }
  const { outputs, summary } = plan({ HEAD_MESSAGE: selected(['M\tsrc/shared/a.ts', 'M\tpackage.json']) });
  assert.equal(outputs.selection, 'affected');
  assert.equal(outputs.related, '');
  assert.match(summary, /\nSelection: affected — full suite: the lockfile or a package.json \(package.json\)\n$/);
});

test("a change above ci-gate's bound, or a list that does not add up, runs the full suite", () => {
  assert.match(decide([], 250).reason, /^too many paths/);
  for (const incomplete of [decide(['M\tsrc/shared/a.ts'], 2), decide(['M src/shared/a.ts']), decide(['R100\tsrc/shared/a.test.ts'])]) assert.match(incomplete.reason, /^the path list is incomplete/);
  assert.equal(affected('ci-gate: 0123abcd affected\n\nSelection: affected').reason, 'no Affected-Count: trailer');
});

test('a change under a tree a suite reads without importing adds that suite to the related list', () => {
  assert.ok(decide(['M\tapps/desk-hub/src/objects/machine.ts']).related.includes('test/endpoint/local-hub.ts'));
  assert.ok(!decide(['M\tsrc/shared/a.ts']).related.includes('test/endpoint/local-hub.ts'));
});

// The lists name files and directories of this tree: a reader moved or renamed must move here with it.
test('every source reader, reader tree and data directory the selection names exists', () => {
  for (const { trees, suites } of SOURCE_READERS) for (const path of [...trees, ...suites]) assert.ok(existsSync(join(root, path)), path);
  for (const dir of READ_AS_DATA) assert.ok(existsSync(join(root, dir)), dir);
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
      const { outputs } = plan({ ...lists, CLASS1_E2E: 'side', HEAD_MESSAGE: `ci-gate: test\n\n${asked}\n${peerTrailers(peerWire, wire)}` });
      const e2e = JSON.parse(outputs.e2e);
      if (others) assert.deepEqual(e2e.map((entry) => entry.group), [...others, 'cross-build'], asked);
      assert.deepEqual(e2e.find((entry) => entry.group === 'cross-build'), peerEntry, asked);
      assert.ok(JSON.parse(outputs.e2e_host).some((entry) => entry.group === 'cross-build'), asked);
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
});

test("a malformed Peer:, which reaches the job's git fetch, or wire is refused", () => {
  for (const [trailers, said] of [
    ['Peer: abc123', /^no such peer: abc123 /],
    [`Peer: ${PEER}; rm -rf /`, /^no such peer: /],
    [`Peer: ${PEER}\nPeer-Wire: 3`, /^no such wire: Peer-Wire: 3 /],
  ]) assert.match(refusal({ PEER_E2E: 'cross-build', HEAD_MESSAGE: `ci-gate: test\n\nGates: static\n${trailers}` }), said, trailers);
});

test('a deferred peer group gets a bounded hosted waiter, while explicit requests keep their real job', () => {
  const base = { PEER_E2E: 'cross-build', PEER_HELD_BY: '90 queued', HEAD_MESSAGE: `Gates: unit\n${peerTrailers('3.0', '3.1')}` };
  const deferred = plan(base);
  assert.equal(deferred.outputs.e2e, '[]');
  assert.deepEqual(JSON.parse(deferred.outputs.peer_wait), [{ group: 'cross-build', run: '90', timeout: 180, wait: 175 }]);
  for (const extra of [{ PEER_HELD_BY: '' }, { HEAD_MESSAGE: `Gates: e2e:cross-build\n${peerTrailers('3.0', '3.1')}` }]) {
    const result = plan({ ...base, ...extra });
    assert.equal(result.outputs.peer_wait, '[]');
    assert.equal(JSON.parse(result.outputs.e2e)[0].group, 'cross-build');
  }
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

// render-host.spec.ts:144 went red only under the packaged binary and landed unseen (architect 882): no default run built it.
test('the default set holds packaged wherever it would take a hosted Mac, and leaves it explicit everywhere else', () => {
  const base = { HEAD_MESSAGE: 'Runner: macos', HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_JOBS: workflowList(readWorkflow(), 'HOSTED_MAC_JOBS') };
  const { outputs } = plan(base);
  assert.equal(outputs.packaged, 'true');
  assert.equal(outputs.packaged_runner, '"macos-26"');
  assert.deepEqual(JSON.parse(outputs.packaged_shards).map((entry) => entry.shard), ['1/4', '2/4', '3/4', '4/4']);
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
    assert.equal(plan({ ...base, ...override }).outputs.packaged, 'false', JSON.stringify(override));
  }
});

const overflowSample = (overrides = {}) => JSON.stringify({ v: 1, at: new Date().toISOString(), hostedQueued: 20, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [], ...overrides });
const overflowPlan = (sample = overflowSample(), extra = {}) => plan({
  HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_E2E: 'document settings tools library',
  HEAD_MESSAGE: `Runner: macos\nGates: e2e:document,e2e:settings,e2e:tools,e2e:library\nMac-Backlog: ${sample}`,
  ...extra,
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
test('absent, invalid, failed, future and stale backlog samples fail open byte for byte', () => {
  const original = overflowPlan('').outputs;
  for (const sample of ['', 'failed', '{}', overflowSample({ at: 'yesterday' }),
    overflowSample({ at: new Date(Date.now() - 301_000).toISOString() }),
    overflowSample({ at: new Date(Date.now() + 60_000).toISOString() }),
    overflowSample({ hostedQueued: -1 }), overflowSample({ ec2Queued: null }), overflowSample({ v: 2 }),
  ]) {
    assert.deepEqual(overflowPlan(sample).outputs, original, sample);
  }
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
    assert.ok(JSON.parse(overflowPlan(overflowSample(), extra).outputs.e2e).every((e) => !e.overflow), JSON.stringify(extra));
  }
});

// Unit daemons share the account's launchd domain, not just the job's checkout.
const launchdLists = { LAUNCHD_E2E: 'cross-build daemon-unit', PEER_E2E: 'cross-build', HOSTED_MAC_E2E: 'daemon-unit' };
const ec2Mac = [...mac, 'ci-kit-mac-ec2'];
const launchdPlan = (extra = {}) => plan({ ...launchdLists, HEAD_MESSAGE: 'Gates: e2e:cross-build,e2e:daemon-unit,e2e:library\nRunner: macos', ...extra });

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

test('LAUNCHD_E2E refuses conflicting home-account lists even when the run does not select them', () => {
  for (const list of ['MEASURED_E2E', 'MAC_HOME_E2E', 'MAC_SHARED_E2E']) for (const group of ['cross-build', 'daemon-unit']) {
    const said = refusal({ ...launchdLists, [list]: group, HEAD_MESSAGE: 'Gates: static' });
    assert.match(said, /LAUNCHD_E2E/);
    assert.ok(said.includes(group) && said.includes(list), said);
  }
});

test('LAUNCHD_E2E refuses a live run including an automatically added live guard', () => {
  for (const group of ['cross-build', 'daemon-unit']) for (const guard of [false, true]) {
    const said = refusal({
      ...launchdLists, LIVE_E2E: `library-live ${group}`, LIVE_GUARD_E2E: guard ? group : '',
      HEAD_MESSAGE: `Gates: e2e:${guard ? 'library-live' : group}\nRunner: macos\nLive: yes`,
    });
    assert.match(said, /LAUNCHD_E2E.*live/);
    assert.ok(said.includes(group), said);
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

const miniSample = (overrides = {}) => overflowSample({ v: 2, lanesAt: new Date().toISOString(), mini: 'idle', miniQueued: 0, miniRunning: 0, miniHost: 'free', miniVm: 'free', ...overrides });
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

// The mini's scheduled holds, which it publishes in MAC_MINI_LANES: an advisory line, `mini_window`, and never a move.
const heldWindow = (now) => {
  const stamp = (time) => `${new Date(time).toISOString().slice(0, 16)}Z`;
  return { from: stamp(now + 3_600_000), until: stamp(now + 7_200_000), lanes: ['host', 'vm'], why: 'quiet window' };
};
const lanesValue = (windows) => JSON.stringify({ v: 1, at: '2026-11-08T21:00:00Z', host: 'free', vm: 'free', why: '', windows });

test('an absent, unreadable or malformed value, or a malformed window, says nothing and changes no other output', () => {
  const quiet = heldWindow(Date.now());
  const planned = (lanes) => plan({ MAC_MINI_LANES: lanes, HEAD_MESSAGE: 'Gates: unit:darwin\nRunner: macos' }).outputs;
  assert.match(planned(lanesValue([quiet])).mini_window, /^Mac mini: /);
  for (const value of ['not json', 'null', '[]', lanesValue(quiet), lanesValue([null]), lanesValue([{ ...quiet, until: quiet.from }]), lanesValue([{ ...quiet, lanes: 'host vm' }]), lanesValue([{ ...quiet, why: 7 }])]) {
    assert.deepEqual(planned(value), planned(''), value);
  }
});

test('the workflow entry point writes each output on one line, a published reason that holds a newline included, and a refused plan exits 1 having written none', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-gate-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  const run = (message, windows = []) => {
    writeFileSync(output, '');
    const { status, stderr } = spawnSync(process.execPath, [join(root, '.github/scripts/gate-plan.mjs')], {
      cwd: root, encoding: 'utf8',
      env: { PATH: process.env.PATH, EVENT: 'push', HEAD_MESSAGE: message, MAC_MINI_LANES: lanesValue(windows), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(dir, 'summary') },
    });
    return { status, stderr, written: readFileSync(output, 'utf8') };
  };
  const planned = run('Gates: unit:darwin\nRunner: macos', [{ ...heldWindow(Date.now()), why: 'quiet night\nstatic=true' }]);
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.written, /^unit_darwin=true$/m);
  assert.match(planned.written, /^mini_window=Mac mini: .*\(quiet night static=true\)/m);
  assert.doesNotMatch(planned.written, /^static=true$/m);
  const refused = run('Gates: nonsense');
  assert.deepEqual([refused.status, refused.written], [1, '']);
  assert.match(refused.stderr, /^gate-plan: no such gate: nonsense/);
});

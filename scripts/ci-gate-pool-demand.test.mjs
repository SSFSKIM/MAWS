// The advisory hint must count the jobs gate.yml actually schedules, not a past run's shape. No install needed;
// gate.yml's static job collects this file with scripts/*.test.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { plannerVariables, workflowEnv } from './ci-gate-alerts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'scripts/ci-gate-pool-demand.mjs');
const workflow = readFileSync(join(root, '.github/workflows/gate.yml'), 'utf8');
const packageJson = readFileSync(join(root, 'package.json'), 'utf8');
const variables = { GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => [[`GIT_${role}_NAME`, 'pool-demand test'], [`GIT_${role}_EMAIL`, 'pool-demand@test.invalid']]));
const message = (trailers) => `ci-gate: test\n\n${trailers}`;
const legacyPlanner = "console.log('unsupported workflow output'); process.exit(0);\n";

function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-pool-demand-'));
  const tree = join(dir, 'tree');
  const git = (...args) => execFileSync('git', ['-C', tree, ...args], { encoding: 'utf8', env: { ...process.env, ...identity }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), text);
  };
  try {
    mkdirSync(tree);
    git('init', '--quiet', '-b', 'demand');
    put('package.json', packageJson);
    put('.github/workflows/gate.yml', workflow);
    cpSync(join(root, '.github/scripts'), join(tree, '.github/scripts'), { recursive: true });
    put('src/shared/pool-demand.ts', 'export const value = 1;\n');
    git('add', '.');
    git('commit', '--quiet', '-m', 'tested inputs');
    return run({ dir, tree, git, put, sha: git('rev-parse', 'HEAD') });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function demand(tree, sha, trailers, vars = variables, script = cli) {
  return spawnSync(process.execPath, [script, '--git-dir', tree, '--sha', sha], {
    cwd: tmpdir(), // neither package.json nor gate.yml may come from the caller's cwd
    encoding: 'utf8',
    env: { ...process.env, ...vars, HEAD_MESSAGE: message(trailers) },
  });
}

function workflowPlan(dir, trailers, vars = variables) {
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  execFileSync(process.execPath, [join(root, '.github/scripts/gate-plan.mjs')], {
    cwd: root,
    env: { PATH: process.env.PATH, ...workflowEnv(workflow), ...vars, EVENT: 'push', HEAD_MESSAGE: message(trailers), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
    stdio: 'pipe',
  });
  return Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map((line) => {
    const at = line.indexOf('=');
    return [line.slice(0, at), line.slice(at + 1)];
  }));
}

// Interpret only the workflow's job-level if, matrix and runs-on expressions. Unknown syntax fails rather than silently
// losing a job. This is intentionally independent of the CLI's counting: a changed workflow graph must change the hint.
function scheduledPoolDemand(outputs) {
  const jobs = [...workflow.slice(workflow.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):\n((?: {4}.*\n|\n)*)/gm)];
  const boxes = [];
  for (const [, name, body] of jobs) {
    if (name === 'plan') {
      assert.match(body, /^ {4}runs-on: \$\{\{ vars\.GATE_RUNNER == 'macos' && fromJSON\('\["self-hosted","macOS","ARM64"\]'\) \|\| vars\.GATE_LIGHT_RUNNER \|\| 'ubuntu-slim' \}\}$/m);
      continue; // never a pool job
    }
    const runner = /^ {4}runs-on: (.*)$/m.exec(body)?.[1];
    if (/^ubuntu-[\w.-]+$/.test(runner)) continue; // literal hosted jobs cannot ask for a pool box
    const condition = /^ {4}if: (.*)$/m.exec(body)?.[1];
    const [, key, operator, value, runnerKey, runnerOperator, runnerValue] = /^needs\.plan\.outputs\.(\w+) (==|!=) '([^']*)'(?: && fromJSON\(needs\.plan\.outputs\.(\w+)\) (==|!=) '([^']*)')?$/.exec(condition) ?? [];
    assert.ok(key, `${name}: unsupported condition ${condition}`);
    assert.ok(Object.hasOwn(outputs, key), `${name}: missing output ${key}`);
    if (operator === '==' ? outputs[key] !== value : outputs[key] === value) continue;
    if (runnerKey) {
      const matches = JSON.parse(outputs[runnerKey]) === runnerValue;
      if (runnerOperator === '==' ? !matches : matches) continue;
    }
    const matrix = /^ {8}(include|variant): \$\{\{ fromJSON\(needs\.plan\.outputs\.(\w+)\) \}\}$/m.exec(body);
    const rows = matrix ? JSON.parse(outputs[matrix[2]]).map((entry) => matrix[1] === 'include' ? entry : { variant: entry }) : [{}];
    for (const row of rows) {
      const outputRunner = /^\$\{\{ fromJSON\(needs\.plan\.outputs\.(\w+)\) \}\}$/.exec(runner);
      const labels = outputRunner ? JSON.parse(outputs[outputRunner[1]]) : runner === '${{ fromJSON(matrix.runner) }}' ? JSON.parse(row.runner) : runner;
      if (!Array.isArray(labels) || !labels.includes('ci-kit-pool')) continue;
      const cpu = labels.find((label) => /^cpus-\d+$/.test(label));
      assert.ok(cpu, `${name}: pool job lacks a size`);
      boxes.push(Number(cpu.slice(5)));
    }
  }
  const counts = new Map();
  for (const cpu of boxes) counts.set(cpu, (counts.get(cpu) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => b - a).map(([cpu, count]) => `${cpu}x${count}`).join(' ') || 'none';
}

// Read the list independently of the planner and workflowEnv, as gate-plan.test.mjs does (inline, folded, or empty).
const workflowList = (name) => {
  const [, value, folded] = new RegExp(`^ {2}${name}: (.*)\\n((?: {4}\\S.*\\n)*)`, 'm').exec(workflow);
  return (value === '>-' ? folded : value).replace(/^''$/, '').trim().split(/\s+/).filter(Boolean);
};
// Only the waiter count follows admissions. Keep static, unit shards, the POOL_E2E groups (desk-web, sheet-page,
// fleet-web) and guest build variants pinned; the extra cpus-2 box is probes, not a waiter.
const wholeMacPoolDemand = `16x1 8x4 4x5 2x${1 + workflowList('HOSTED_MAC_E2E').length}`;
// Pin the default set's exclusions rather than reproducing the planner's eligibility predicate: default selects
// the rest of the run, desk-web, sheet-page and fleet-web run on the pool, connectors-oauth needs secrets, discover
// needs secrets and home.
const hostedLaneExcluded = new Set(['default', 'desk-web', 'sheet-page', 'fleet-web', 'connectors-oauth', 'discover']);
const hostedLaneWaiters = workflowList('CLASS1_E2E').filter((group) => !hostedLaneExcluded.has(group)).length;

const scenarios = [
  ['class 1a on the pool counts every unit shard', 'Gates: static,unit,probes\nClass1a: pool', '16x1 8x4 2x1'],
  ['the whole macOS matrix counts pool e2e, each guest build variant and a waiter per HOSTED_MAC_E2E group, not Mac jobs', 'Runner: macos', wholeMacPoolDemand],
  ['a Mac-only run asks for no pool boxes', 'Gates: static,unit,unit:darwin,probes,packaged\nClass1a: macos\nRunner: macos', 'none'],
  ['affected selection counts the single related-unit job', 'Gates: static,unit,probes\nSelection: affected\nAffected-Count: 1\nAffected: M\tsrc/shared/pool-demand.ts', '16x1 8x1 2x1'],
  ['an affected fallback still counts all unit shards', 'Gates: unit\nSelection: affected\nAffected-Count: 1\nAffected: M\tpackage.json', '8x4'],
  // A guest mini copy (gate-plan.mjs) restores the out/ e2e-build makes, beside its hosted original's waiter.
  ['a guest mini copy adds its e2e-build box beside the hosted waiter', 'Gates: e2e:to-human\nRunner: macos\nMiniCopy: to-human e2e/to-human.spec.ts', '4x1 2x1'],
  ['the VM lane needs one e2e-build box per variant, not one per guest group', 'Gates: e2e:document-app,e2e:widgets,e2e:to-human\nClass1a: pool\nRunner: macos\nLane: vm', '4x2'],
  ['off the pool, e2e-build takes hosted Linux and no box', 'Gates: e2e:document-app,e2e:widgets,e2e:to-human\nClass1a: linux\nRunner: macos\nLane: vm', 'none'],
  ['hosted jobs and a hosted POOL_E2E group ask for no boxes', 'Gates: static,unit,probes,e2e:desk-web\nClass1a: linux\nRunner: linux', 'none'],
  // ci-kit's hosted-Mac spec: a hosted group's job is a waiter on one cpus-2 box, the code's own count of e2e entries.
  ['each group on a hosted Mac is one cpus-2 waiter box', 'Gates: e2e:document-app,e2e:transcript\nClass1a: linux\nRunner: macos\nLane: hosted', '2x2'],
  ['the whole macOS matrix under Lane: hosted: a waiter per eligible group, beside the pool jobs it had', 'Runner: macos\nLane: hosted', `16x1 8x4 4x4 2x${1 + hostedLaneWaiters}`],
];
for (const [name, trailers, expected] of scenarios) {
  test(name, () => fixture(({ tree, sha, dir }) => {
    const result = demand(tree, sha, trailers);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${expected}\n`);
    assert.equal(result.stdout.trim(), scheduledPoolDemand(workflowPlan(dir, trailers)));
  }));
}

// Node canonicalizes import.meta.url but leaves argv[1] as spelled, so a symlinked checkout path must still run the CLI.
test('the CLI prints its demand when invoked through a symlinked directory', () => fixture(({ dir, tree, sha }) => {
  const linked = join(dir, 'linked-scripts');
  symlinkSync(join(root, 'scripts'), linked);
  const result = demand(tree, sha, 'Gates: static,unit,probes', variables, join(linked, 'ci-gate-pool-demand.mjs'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '16x1 8x4 2x1\n');
}));

test('the CLI reads scripts and env lists at the pushed sha, ignoring dirty files and ambient workflow inputs', () => fixture(({ tree, sha, put, git }) => {
  const changedScripts = JSON.parse(packageJson);
  changedScripts.scripts['e2e:document-app'] = 'scripts/e2e-build.sh harness && playwright test';
  put('package.json', JSON.stringify(changedScripts));
  put('.github/workflows/gate.yml', workflow.replace(/^ {2}MAC_VM_E2E: (?:>-\n(?: {4}.*\n)+|.*\n)/m, '  MAC_VM_E2E: document-app widgets\n'));
  git('add', '.');
  git('commit', '--quiet', '-m', 'target has one build variant');
  const target = git('rev-parse', 'HEAD');
  put('package.json', packageJson);
  put('.github/workflows/gate.yml', workflow);
  const trailers = 'Gates: e2e:document-app,e2e:widgets\nRunner: macos\nLane: vm';
  assert.equal(demand(tree, target, trailers, { ...variables, MAC_VM_E2E: '', EVENT: 'workflow_dispatch', INPUT_GATES: 'static' }).stdout, '4x1\n');
  assert.equal(demand(tree, sha, trailers).stdout, '4x2\n');
}));

test('the CLI uses the target exported planner for its shard count, not the launcher or dirty tree', () => fixture(({ tree, sha, put, git }) => {
  const planner = readFileSync(join(tree, '.github/scripts/gate-plan.mjs'), 'utf8');
  put('.github/scripts/gate-plan.mjs', planner.replace('const UNIT_SHARDS = 4;', 'const UNIT_SHARDS = 1;'));
  git('add', '.');
  git('commit', '--quiet', '-m', 'target runs one unsharded unit job');
  const target = git('rev-parse', 'HEAD');
  put('.github/scripts/gate-plan.mjs', planner);
  const result = demand(tree, target, 'Gates: unit');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '8x1\n');
  assert.equal(demand(tree, sha, 'Gates: unit').stdout, '8x4\n');
}));

test('the CLI loads planner dependencies from the target commit', () => fixture(({ tree, sha, put, git }) => {
  const dependency = readFileSync(join(tree, '.github/scripts/gate-affected.mjs'), 'utf8');
  put('.github/scripts/gate-affected.mjs', "export const affected = () => ({ paths: 1, reason: 'target requires the full suite' });\n");
  git('add', '.');
  git('commit', '--quiet', '-m', 'target selection falls back to all shards');
  const target = git('rev-parse', 'HEAD');
  put('.github/scripts/gate-affected.mjs', dependency);
  const trailers = 'Gates: unit\nSelection: affected\nAffected-Count: 1\nAffected: M\tsrc/shared/pool-demand.ts';
  const result = demand(tree, target, trailers);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '8x4\n');
  assert.equal(demand(tree, sha, trailers).stdout, '8x1\n');
}));

test('the CLI refuses a missing or unsupported planner without leaking its output', () => fixture(({ tree, put, git }) => {
  for (const source of [null, 'export const notAPlanner = true;\n', legacyPlanner]) {
    if (source === null) rmSync(join(tree, '.github/scripts/gate-plan.mjs'));
    else put('.github/scripts/gate-plan.mjs', source);
    if (source === legacyPlanner) {
      const standalone = spawnSync(process.execPath, [join(tree, '.github/scripts/gate-plan.mjs')], { cwd: tree, encoding: 'utf8' });
      assert.equal(standalone.status, 0, standalone.stderr);
      assert.equal(standalone.stdout, 'unsupported workflow output\n');
    }
    git('add', '.');
    git('commit', '--quiet', '-m', 'unsupported target planner');
    const result = demand(tree, git('rev-parse', 'HEAD'), 'Gates: unit');
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  }
}));

test('the CLI refuses an unreadable tree or invalid plan without emitting a hint', () => fixture(({ tree, sha }) => {
  for (const [target, trailers] of [['no-such-sha', 'Gates: unit'], [sha, 'Gates: no-such-gate']]) {
    const result = demand(tree, target, trailers);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  }
}));

// A real local origin captures the pushed empty commit; gh and sleep alone are fake. No Actions run is created, so
// ci-gate ends at "no run" (exit 1) after the push, and --keep leaves the message available for inspection.
function pushedGate(args, { failure = '', affected = false, lanes = '' } = {}) {
  return fixture(({ dir, tree, git, put }) => {
    const origin = join(dir, 'origin.git');
    execFileSync('git', ['init', '--quiet', '--bare', origin]);
    git('remote', 'add', 'origin', origin);
    git('push', '--quiet', 'origin', 'HEAD:master');
    if (affected) {
      put('src/shared/pool-demand.ts', 'export const value = 2;\n');
      git('add', '.');
      git('commit', '--quiet', '-m', 'source change');
    }
    if (failure === 'workflow') put('.github/workflows/gate.yml', 'env:\n  MAC_VM_E2E: [cannot, read]\n');
    if (failure === 'missing-planner') rmSync(join(tree, '.github/scripts/gate-plan.mjs'));
    if (failure === 'unsupported-planner') put('.github/scripts/gate-plan.mjs', legacyPlanner);
    if (['workflow', 'missing-planner', 'unsupported-planner'].includes(failure)) {
      git('add', '.');
      git('commit', '--quiet', '-m', 'target cannot provide a pool hint');
    }
    // Dirty caller files must not affect the hint, even for --gates all.
    put('package.json', '{}');
    put('.github/workflows/gate.yml', 'env:\n  MAC_VM_E2E: not-the-tree\n');
    writeFileSync(join(dir, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> '${join(dir, 'gh-calls')}'
case "$*" in
  'variable get GATE_RUNNER -R SSFSKIM/MAWS') ${failure === 'variable' ? 'exit 1' : 'echo pool'} ;;
  'variable get GATE_E2E_RUNNER -R SSFSKIM/MAWS') echo macos ;;
  'variable list -R SSFSKIM/MAWS '*MAC_MINI_LANES*) ${lanes === 'failed' ? 'exit 1' : `printf '%s\\n' '${lanes}'`} ;;
  'variable list -R SSFSKIM/MAWS '*) ;;
  *' run list '*) ;;
  *) echo "unexpected gh call: $*" >&2; exit 1 ;;
esac
`);
    writeFileSync(join(dir, 'sleep'), '#!/bin/sh\n');
    chmodSync(join(dir, 'gh'), 0o755);
    chmodSync(join(dir, 'sleep'), 0o755);
    const result = spawnSync('bash', [join(root, 'scripts/ci-gate.sh'), tree, ...args, '--keep'], {
      cwd: tmpdir(), encoding: 'utf8', env: { ...process.env, ...identity, PATH: `${dir}:${process.env.PATH}`, MAWS_GATE_IGNORE_ALERTS: '1', MAWS_GATE_RUNNER: '' },
    });
    const ref = / as (ci\/\S+)/.exec(result.stdout)?.[1];
    const pushed = git('--git-dir', origin, 'log', '-1', '--format=%B', `refs/heads/${ref}`);
    const transcript = /^ci-gate: transcript in (.+)$/m.exec(result.stdout)?.[1];
    if (transcript) rmSync(dirname(transcript), { recursive: true, force: true });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /ci-gate: no run of/);
    return { message: pushed, calls: readFileSync(join(dir, 'gh-calls'), 'utf8'), stdout: result.stdout };
  });
}

test('ci-gate pushes exactly one Pool-Demand line from the same trailers and push-time variables', () => {
  for (const [args, expected, affected] of [
    [['--gates', 'static,unit,probes'], '16x1 8x4 2x1', false],
    [['--gates', 'all', '--runner', 'macos'], wholeMacPoolDemand, false],
    [['--gates', 'unit', '--class1a', 'macos'], 'none', false],
    [['--gates', 'e2e:document,e2e:panel', '--runner', 'macos', '--hosted-route', 'direct'], 'none', false],
    [['--gates', 'e2e:document,e2e:panel', '--runner', 'macos', '--hosted-route', 'mirror'], '2x2', false],
    [['--gates', 'static,unit,probes', '--affected'], '16x1 8x1 2x1', true],
  ]) {
    const result = pushedGate(args, { affected });
    assert.deepEqual(result.message.match(/^Pool-Demand: .*$/gm), [`Pool-Demand: ${expected}`]);
    assert.match(result.calls, /^variable get GATE_RUNNER -R SSFSKIM\/MAWS$/m);
    assert.match(result.calls, /^variable get GATE_E2E_RUNNER -R SSFSKIM\/MAWS$/m);
  }
});

test('failed variable reads or a failed CLI omit the advisory hint but still push', () => {
  for (const failure of ['variable', 'workflow', 'missing-planner', 'unsupported-planner']) {
    const result = pushedGate(['--gates', 'static,unit,probes'], { failure });
    assert.doesNotMatch(result.message, /^Pool-Demand:/m);
    assert.match(result.message, /^Gates: static,unit,probes$/m);
  }
});

test('direct groups consume no pool waiter, from the variable or the override; mirror override restores demand', () => fixture(({ tree, sha }) => {
  const trailers = 'Gates: e2e:document,e2e:panel\nRunner: macos\nLane: hosted';
  assert.equal(demand(tree, sha, trailers, { ...variables, HOSTED_MAC_ROUTE: 'direct' }).stdout, 'none\n');
  assert.equal(demand(tree, sha, `${trailers}\nHosted-Route: direct`).stdout, 'none\n');
  assert.equal(demand(tree, sha, `${trailers}\nHosted-Route: mirror`, { ...variables, HOSTED_MAC_ROUTE: 'direct' }).stdout, '2x2\n');
}));


test('targetOutputs passes the configured hosted quota to the committed planner', () => fixture(({ tree, sha }) => {
  const sample = { v: 1, at: new Date().toISOString(), hostedQueued: 30, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [] };
  const outputs = (cap) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import { targetOutputs } from ${JSON.stringify(new URL('./ci-gate-pool-demand.mjs', import.meta.url).href)};
    console.log(JSON.stringify(targetOutputs(process.argv[1], process.argv[2])));
  `, tree, sha], { encoding: 'utf8', env: { ...process.env, ...variables, HOSTED_MAC_ROUTE: 'direct', HOSTED_MAC_CAP: cap,
    HEAD_MESSAGE: `Gates: e2e:tools\nMac-Backlog: ${JSON.stringify(sample)}` } }));
  assert.equal(JSON.parse(outputs('5').e2e)[0].overflow, 'ec2');
  assert.equal(JSON.parse(outputs('50').e2e)[0].runner, '"macos-26"');
}));

// The mini's scheduled holds reach the launcher: MAC_MINI_LANES, read at push time, goes to the target's planner, whose
// `mini_window` the CLI says on stderr as a `ci-gate:` line, the hint unchanged. A failed read only leaves the line out.
const soonLanes = () => {
  const minute = Math.floor(Date.now() / 60_000) * 60_000;
  const stamp = (time) => `${new Date(time).toISOString().slice(0, 16)}Z`;
  return JSON.stringify({ v: 1, at: new Date(minute).toISOString().slice(0, 19) + 'Z', host: 'free', vm: 'free', why: '', windows: [{ from: stamp(minute + 3_600_000), until: stamp(minute + 7_200_000), lanes: ['host', 'vm'], why: 'quiet window' }] });
};
const holdLine = /^ci-gate: Mac mini: the host and VM lanes are held \S+ \(quiet window\), so this run's jobs there not started by \S+ wait until \S+: unit:darwin\.$/m;

test('the CLI says a coming hold of the mini on stderr and leaves the hint as it was', () => fixture(({ tree, sha }) => {
  assert.ok(plannerVariables.includes('MAC_MINI_LANES'));
  const trailers = 'Gates: static,unit,unit:darwin\nRunner: macos';
  const held = demand(tree, sha, trailers, { ...variables, MAC_MINI_LANES: soonLanes() });
  assert.equal(held.status, 0, held.stderr);
  assert.match(held.stderr, holdLine);
  const quiet = demand(tree, sha, trailers);
  assert.equal(quiet.stderr, '');
  assert.equal(held.stdout, quiet.stdout);
  assert.equal(held.stdout, '16x1 8x4\n');
}));

test('ci-gate prints the hold into its transcript from the push-time variable, and a failed read still pushes the hint', () => {
  const said = pushedGate(['--gates', 'unit:darwin', '--runner', 'macos'], { lanes: soonLanes() });
  assert.match(said.stdout, holdLine);
  assert.match(said.calls, /^variable list -R SSFSKIM\/MAWS .*MAC_MINI_LANES/m);
  for (const lanes of ['', 'failed']) {
    const result = pushedGate(['--gates', 'unit:darwin', '--runner', 'macos'], { lanes });
    assert.doesNotMatch(result.stdout, /Mac mini:/, lanes);
    assert.deepEqual(result.message.match(/^Pool-Demand: .*$/gm), said.message.match(/^Pool-Demand: .*$/gm), lanes);
  }
});

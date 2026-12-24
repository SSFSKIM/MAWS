// node --test scripts/ci-gate-alerts.test.mjs (from anywhere; no install needed). The parsing, the decision and the
// failed reads run against a fake `gh`; the resolution of which runs need a Mac is checked against
// .github/scripts/gate-plan.mjs itself, run over small synthetic trees.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test, { after } from 'node:test';
import { URL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { check, decide, guestRun, parseAlert } = await import(join(root, 'scripts/ci-gate-alerts.mjs'));

test('an alert title parses into machine, dialog, time and source; other alert kinds do not', () => {
  assert.deepEqual(parseAlert('ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)'), { machine: 'mini', dialog: 'SecurityAgent', since: '2026-10-17T20:06Z', source: 'source unknown' });
  assert.deepEqual(parseAlert('ci-kit alert: mac-2: UserNotificationCenter since 2026-10-18T01:00Z'), { machine: 'mac-2', dialog: 'UserNotificationCenter', since: '2026-10-18T01:00Z', source: undefined });
  assert.deepEqual(parseAlert('ci-kit alert: mini: UserNotificationCenter since 2026-10-17T07:57Z (SkyComputerUseService (TCC), CursorUIViewService)').source, 'SkyComputerUseService (TCC), CursorUIViewService');
  for (const title of [
    'ci-kit alert: pool hours on 2026-10-16 above 8',
    'ci-kit alert: pool server 170673580 deleted, heartbeat stale',
    'ci-kit alert: system dialog on the mini (UserNotificationCenter: source unknown)',
    'ci-kit alert: Mini: SecurityAgent since 2026-10-17T20:06Z',
    'Re: ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z',
  ]) {
    assert.equal(parseAlert(title), null, title);
  }
});

const alert = (number, title) => ({ ...parseAlert(title), number });
const mini = alert(12, 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)');
const jobs = ['unit:darwin', 'the class-1 e2e groups'];

const online = (...names) => names.map((name) => ({ name, status: 'online' }));

// A machine's runners (ci-kit's mac-lane concurrency spec): its exclusive instance, ci-kit-mac-<machine>; its shared
// instances, ci-kit-mac-<machine>-<n>, on the same desktop, which a dialog there holds as it holds the exclusive one; and
// its guest, ci-kit-mac-<machine>-vm (labels ci-kit-mac-solo and ci-kit-mac-vm; the trial slot, -vm-trial, carries
// ci-kit-mac-vm-trial alone), a desktop of its own, so a machine of its own, which opens no alert and is no free Mac for a
// run with a host job.
test("a shared instance is its machine's, held by its alert; the guest is a machine of its own", () => {
  assert.equal(decide({ jobs, alerts: [mini], runners: online('ci-kit-mac-mini', 'ci-kit-mac-mini-2', 'ci-kit-mac-mini-3') }).stop, true);
  assert.deepEqual(decide({ jobs, alerts: [mini], runners: online('ci-kit-mac-mini-2', 'ci-kit-mac-studio-2') }).lines, ['ci-gate: ci-kit alert open on mini; going ahead on studio']);
  for (const [guest, machine] of [['ci-kit-mac-mini-vm', 'mini-vm'], ['ci-kit-mac-mini-vm2', 'mini-vm2']]) {
    assert.deepEqual(decide({ jobs, guest: 'vm', alerts: [mini], runners: online('ci-kit-mac-mini', guest) }), { stop: false, lines: [`ci-gate: ci-kit alert open on mini; going ahead on ${machine}`] }, guest);
  }
  // Two instances of one free machine name it once.
  assert.deepEqual(decide({ jobs, alerts: [mini], runners: online('ci-kit-mac-studio', 'ci-kit-mac-studio-2') }).lines, ['ci-gate: ci-kit alert open on mini; going ahead on studio']);
});

// The runners as the runners API lists them (2026-10-26): the mini's exclusive instance alone carries ci-kit-mac-home, the
// label of the measured and live jobs; the EC2 Mac carries the exclusive labels without it.
const HOST = ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac'];
const HOME = [...HOST, 'ci-kit-mac-solo', 'ci-kit-mac-home'];
const labelled = (name, labels, status = 'online') => ({ name, status, labels });
const ec2 = labelled('ci-kit-mac-ec2', HOST);

// The guest decision runs the tested commit's own gate-plan.mjs: each tree here is a git repository holding this checkout's
// plan scripts, a package.json and a gate.yml of its own, committed, as `git archive` takes them.
const trees = [];
after(() => {
  for (const dir of trees) rmSync(dir, { recursive: true, force: true });
});
// A group the guest can take restores out/ from the pool's e2e-build job, so it builds through scripts/e2e-build.sh (the
// plan keeps any other off the guest's labels).
const built = (variant, rest) => `scripts/e2e-build.sh ${variant} && ${rest}`;
const packageJson = JSON.stringify({
  scripts: {
    e2e: 'x',
    'e2e:side': built('harness', 'playwright test side'),
    'e2e:tools': built('plain', 'playwright test tools'),
    'e2e:library': built('plain', 'playwright test library'),
    'e2e:perf': built('plain', 'playwright test perf'),
  },
});
function tree(workflow, scripts = packageJson) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-ci-gate-alerts-tree-'));
  trees.push(dir);
  cpSync(join(root, '.github/scripts'), join(dir, '.github/scripts'), { recursive: true });
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  writeFileSync(join(dir, '.github/workflows/gate.yml'), workflow);
  writeFileSync(join(dir, 'package.json'), scripts);
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'tree');
  return { gitDir: dir, sha: git('rev-parse', 'HEAD').trim() };
}
const envOf = (body) => `name: gate\n\nenv:\n${body}\njobs:\n  plan:\n    runs-on: ubuntu-slim\n`;
// Today's repository variables: class 1a on the pool, the e2e lane on the Mac.
const today = { GATE_RUNNER: 'pool', GATE_E2E_RUNNER: 'macos' };
const listed = tree(envOf('  CLASS1_E2E: side tools\n  MEASURED_E2E: perf\n  MAC_SHARED_E2E: ""\n  MAC_VM_E2E: side tools unit:darwin\n'));

test('anything that keeps the plan from running leaves the run needing a host', () => {
  const ask = (target, extra = {}) => guestRun({ gates: 'e2e:side', variables: today, ...target, ...extra });
  assert.equal(ask(listed), 'vm');
  assert.equal(ask({}), null); // no tree
  assert.equal(ask({ gitDir: listed.gitDir, sha: '0'.repeat(40) }), null);
  assert.equal(ask(listed, { gates: 'e2e:nope' }), null); // the plan refuses the gate
  assert.equal(ask(listed, { gates: 'static,e2e:side', class1a: 'macos' }), null); // class 1a on a Mac: static on the host
  assert.equal(ask(listed, { variables: { GATE_RUNNER: 'macos' } }), null); // the plan job on the host
  assert.equal(ask(listed, { gates: 'e2e:side,packaged' }), null);
  assert.equal(ask(tree(envOf('  CLASS1_E2E: side\n  MAC_VM_E2E: [side]\n'))), null); // an env it cannot read
  assert.equal(ask(tree('name: gate\n')), null); // no list: every group on the host's labels
  assert.equal(ask(tree(envOf('  MAC_VM_E2E: side\n'), '{')), null); // a package.json the plan cannot read
});

// ci-kit's hosted-Mac spec (Placement): a hosted group's job is a waiter on the pool, so the tested commit's plan puts it on
// no Mac. A run whose every Mac job would be such a group has no Mac job, and a mini alert does not hold it.
test('check: a hosted-only run goes ahead past a mini alert; a run with one hosted and one host group stops, naming the host one', () => {
  const issues = [{ number: 12, title: 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)' }];
  const runners = [{ name: 'ci-kit-mac-mini', status: 'online' }];
  const hosted = tree(envOf('  CLASS1_E2E: side tools library\n  MAC_VM_E2E: side\n  HOSTED_MAC_E2E: tools\n'));
  const run = (gates, extra = {}) => check({ gates, runner: 'macos', class1a: '', ...hosted, gh: fakeGh({ issues, runners }).gh, ...extra });
  // No Mac job, so no alert or runner is read.
  for (const [gates, extra] of [['e2e:tools', {}], ['e2e:side,e2e:library', { lane: 'hosted' }]]) {
    const { gh, calls } = fakeGh({ issues, runners });
    assert.deepEqual(check({ gates, runner: 'macos', class1a: '', ...hosted, gh, ...extra }), { stop: false, lines: [] }, gates);
    assert.deepEqual(calls, ['repos/SSFSKIM/MAWS/actions/variables?per_page=30'], gates);
  }
  const mixed = run('e2e:tools,e2e:library');
  assert.equal(mixed.stop, true);
  assert.match(mixed.lines[0], /^ci-gate: not pushing: this run puts jobs on a Mac \(e2e:library\) and no online Mac runner is free/);
  assert.equal(mixed.lines[1], '  mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)');
  assert.equal(run('e2e:tools', { lane: 'no-hosted' }).stop, true);
});

// The Mac jobs are the tested commit's plan's, not this checkout's reading of the lists: a target whose POOL_E2E differs
// from the caller's (offMac) is held by the alert when its own plan puts the group on the Mac, and goes ahead when its
// own plan keeps it off.
test("check reads the run's Mac jobs from the tested commit's plan, whatever the caller's POOL_E2E says", () => {
  const issues = [{ number: 12, title: 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)' }];
  const runners = [{ name: 'ci-kit-mac-mini', status: 'online' }];
  const run = (target, offMac) => check({ gates: 'e2e:side', runner: 'macos', class1a: '', ...target, offMac, gh: fakeGh({ issues, runners }).gh });
  const onTheMac = tree(envOf("  CLASS1_E2E: side\n  POOL_E2E: ''\n"));
  const result = run(onTheMac, ['side']);
  assert.equal(result.stop, true);
  assert.match(result.lines[0], /^ci-gate: not pushing: this run puts jobs on a Mac \(e2e:side\) /);
  const offTheMac = tree(envOf('  CLASS1_E2E: side\n  LINUX_E2E: side\n  POOL_E2E: side\n'));
  assert.deepEqual(run(offTheMac, []), { stop: false, lines: [] });
  // Only a plan that cannot be run falls back to the caller's lists.
  assert.deepEqual(run({}, ['side']), { stop: false, lines: [] });
  assert.equal(run({}, []).stop, true);
});

// The reads, the tree and the decision together, for the runs the architect's ruling names.
test('check: a run with host jobs is refused at the host alert, an all-VM run goes ahead on the guest, a mix is refused', () => {
  const issues = [{ number: 12, title: 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)' }];
  const runners = [labelled('ci-kit-mac-mini', HOME), labelled('ci-kit-mac-mini-vm', ['ci-kit-mac-solo', 'ci-kit-mac-vm'])];
  const workflow = tree(envOf('  CLASS1_E2E: side tools\n  MEASURED_E2E: perf\n  MAC_VM_E2E: side tools perf\n'));
  const run = (gates, extra = {}, rows = { issues, runners }) => check({ gates, runner: '', class1a: '', ...workflow, gh: fakeGh(rows).gh, ...extra });
  for (const gates of ['unit:darwin', 'e2e:library', 'e2e:perf', 'e2e:side,e2e:library', 'e2e:side,unit:darwin', 'e2e:side,packaged', 'e2e:side,e2e:perf']) {
    const result = run(gates);
    assert.equal(result.stop, true, gates);
    assert.equal(result.lines[1], '  mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)', gates);
  }
  assert.deepEqual(run('e2e:side,e2e:tools'), { stop: false, lines: ['ci-gate: ci-kit alert open on mini; going ahead on mini-vm'] });
  assert.deepEqual(run('e2e:side', { lane: 'vm' }), { stop: false, lines: ['ci-gate: ci-kit alert open on mini; going ahead on mini-vm'] });
  assert.equal(run('e2e:side', { lane: 'vm-trial' }).stop, true); // the trial slot is not online
  assert.equal(run('e2e:side,e2e:tools', { gitDir: undefined, sha: undefined }).stop, true); // no tree to ask
  // A temp directory that cannot be made is the guest decision failing, not a failed GitHub read: still refused.
  const tmp = process.env.TMPDIR;
  process.env.TMPDIR = join(root, 'no-such-directory');
  try {
    const result = run('e2e:side,e2e:tools');
    assert.equal(result.stop, true);
    assert.equal(result.lines[1], '  mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)');
  } finally {
    if (tmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmp;
  }
  // No alert: both kinds of run go ahead, as before.
  assert.deepEqual(run('e2e:library', {}, { runners }), { stop: false, lines: [] });
  assert.deepEqual(run('e2e:side,e2e:tools', {}, { runners }), { stop: false, lines: [] });
});

// The reads, the tree and the decision together for the home Mac: a measured or live job waits for the mini's own runner
// when the mini is alerted, though the EC2 Mac is online and free; an ordinary Mac job goes ahead on the EC2 Mac.
test('check: measured and live jobs are refused at the mini alert though the EC2 Mac is free; other Mac jobs go ahead on it', () => {
  const miniAlert = [{ number: 12, title: 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)' }];
  const ec2Alert = [{ number: 14, title: 'ci-kit alert: ec2: UserNotificationCenter since 2026-10-26T01:00Z' }];
  const runners = [labelled('ci-kit-mac-mini', HOME, 'offline'), ec2];
  const workflow = tree(envOf('  CLASS1_E2E: side tools\n  MEASURED_E2E: perf\n  LIVE_E2E: library\n  MAC_VM_E2E: side tools perf library\n'));
  const run = (gates, extra = {}, rows = {}) => check({ gates, runner: '', class1a: '', ...workflow, gh: fakeGh({ issues: miniAlert, runners, ...rows }).gh, ...extra });
  const refused = [
    'ci-gate: not pushing: this run puts jobs on the home Mac (e2e:perf), which only a runner labelled ci-kit-mac-home takes, and no such runner is online on a machine free of an open ci-kit alert:',
    '  mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)',
    'ci-gate: ec2 is online and free of alerts, but carries no ci-kit-mac-home, so it does not take these jobs',
    'ci-gate: rerun once the alert closes: https://github.com/SSFSKIM/ci-kit-sandbox/issues/12',
  ];
  for (const lane of ['', 'vm']) assert.deepEqual(run('e2e:perf,e2e:side', { lane }), { stop: true, lines: refused }, lane);
  assert.deepEqual(run('e2e:perf', {}, { variables: [['GATE_RUNNER', 'macos'], ['GATE_E2E_RUNNER', 'macos']] }), { stop: true, lines: refused });
  const live = run('e2e:library', { live: 'yes' });
  assert.equal(live.stop, true);
  assert.equal(live.lines[0], refused[0].replace('(e2e:perf)', '(e2e:library)'));
  // Not the home Mac's: an exclusive-instance job, packaged, a guest job under a Lane: (no guest online, the host takes it).
  for (const [gates, extra] of [['e2e:side', {}], ['packaged,unit:darwin', {}], ['e2e:side,e2e:tools', { lane: 'vm' }]]) {
    assert.deepEqual(run(gates, extra), { stop: false, lines: ['ci-gate: ci-kit alert open on mini; going ahead on ec2'] }, gates);
  }
  // The mini free of alerts and online: the home jobs go ahead on it.
  assert.deepEqual(run('e2e:perf', {}, { issues: ec2Alert, runners: [labelled('ci-kit-mac-mini', HOME), ec2] }), { stop: false, lines: ['ci-gate: ci-kit alert open on ec2; going ahead on mini'] });
  assert.deepEqual(run('e2e:library', { live: 'yes' }, { issues: ec2Alert, runners: [labelled('ci-kit-mac-mini', HOME), ec2] }), { stop: false, lines: ['ci-gate: ci-kit alert open on ec2; going ahead on mini'] });
  // No alert open: measured and live runs go ahead with the mini offline, reading no runners; their jobs queue for it.
  for (const [gates, extra] of [['e2e:perf', {}], ['e2e:library', { live: 'yes' }]]) {
    const quiet = fakeGh({ issues: [], runners });
    assert.deepEqual(check({ gates, runner: '', class1a: '', ...workflow, gh: quiet.gh, ...extra }), { stop: false, lines: [] }, gates);
    assert.equal(quiet.calls.some((path) => path.includes('/runners')), false, gates);
  }
});

// A fake gh: each read answers with the lines of its --jq, or throws as execFileSync does on a failed gh.
function fakeGh({ variables = [['GATE_RUNNER', 'pool'], ['GATE_E2E_RUNNER', 'macos']], issues = [], runners = [], fail }) {
  const calls = [];
  const gh = (args) => {
    const path = args[2];
    calls.push(path);
    if (path.includes('/runners')) assert.equal(args[4], '.runners[] | {name, status, labels: [.labels[].name]}'); // the shape the runners API answers to (checked live 2026-10-26)
    if (fail && path.includes(fail)) throw Object.assign(new Error('Command failed: gh api'), { stderr: 'gh: Not Found (HTTP 404)\n' });
    const rows = path.includes('/variables') ? variables : path.includes('/issues') ? issues : runners;
    return rows.map((row) => `${JSON.stringify(row)}\n`).join('');
  };
  return { gh, calls };
}

test('a failed read warns and goes ahead', () => {
  const issues = [{ number: 12, title: 'ci-kit alert: mini: SecurityAgent since 2026-10-17T20:06Z (source unknown)' }];
  for (const [fail, what] of [
    ['/variables', "the repository's variables"],
    ['/issues', 'the open ci-kit alerts (SSFSKIM/ci-kit-sandbox)'],
    ['/runners', "SSFSKIM/MAWS's runners"],
  ]) {
    const { gh } = fakeGh({ issues, fail });
    assert.deepEqual(check({ gates: '', runner: '', class1a: '', gh }), {
      stop: false,
      lines: [`ci-gate: warning: could not read ${what} (gh: Not Found (HTTP 404)); going ahead without the ci-kit alert check (the runner's job-started check still refuses jobs under a dialog)`],
    });
  }
  const garbled = check({ gates: '', runner: '', class1a: '', gh: () => 'not json\n' });
  assert.equal(garbled.stop, false);
  assert.match(garbled.lines[0], /^ci-gate: warning: could not read the repository's variables \(.*JSON.*\); going ahead/);
});

test('EC2 overflow cannot pass an EC2 alert just because the mini is free', () => {
  const runners = [
    { name: 'ci-kit-mac-ec2', status: 'online', labels: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-ec2'] },
    { name: 'ci-kit-mac-mini', status: 'online', labels: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home'] },
  ];
  const ec2 = ['e2e:document'];
  const blocked = decide({ jobs: ec2, ec2, runners, alerts: [{ ...parseAlert('ci-kit alert: ec2: SecurityAgent since 2026-10-29T02:00Z'), number: 99 }] });
  assert.equal(blocked.stop, true);
  assert.match(blocked.lines.join('\n'), /ci-kit-mac-ec2/);
  assert.equal(decide({ jobs: ec2, ec2, runners, alerts: [] }).stop, false);
  assert.equal(decide({ jobs: ec2, ec2, runners, alerts: [{ ...parseAlert('ci-kit alert: mini: SecurityAgent since 2026-10-29T02:00Z'), number: 99 }] }).stop, false);
});

test('the configured hosted quota keeps a hosted-only run clear of an open EC2 alert', () => {
  const candidate = tree(envOf('  HOSTED_MAC_E2E: tools\n  HOSTED_MAC_ONLY_E2E: ""\n'));
  const sample = { v: 1, at: new Date().toISOString(), hostedQueued: 30, hostedRunning: 5, ec2: 'idle', ec2Queued: 0, partial: [] };
  const ask = (cap) => {
    const { gh } = fakeGh({
      variables: [...Object.entries(today), ['HOSTED_MAC_ROUTE', 'direct'], ['HOSTED_MAC_CAP', cap]],
      issues: [{ number: 99, title: 'ci-kit alert: ec2: SecurityAgent since 2026-10-29T02:00Z' }],
      runners: [{ name: 'ci-kit-mac-ec2', status: 'online', labels: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-ec2'] }],
    });
    return check({ ...candidate, gh, gates: 'e2e:tools', runner: 'macos', trailers: `Mac-Backlog: ${JSON.stringify(sample)}` });
  };
  assert.equal(ask('5').stop, true);
  assert.deepEqual(ask('50'), { stop: false, lines: [] });
});

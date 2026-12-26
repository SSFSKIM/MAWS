// node --test .github/scripts/e2e-default-specs.test.mjs (from the checkout's root, after pnpm install). The tree cases
// run the derivation, or read the scripts, on this tree's package.json; the rest derive over a stand-in listing.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = join(root, '.github/scripts/e2e-default-specs.mjs');
const { defaultSpecs, readScript } = await import(script);
const { name: rootName, scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const workflow = readFileSync(join(root, '.github/workflows/gate.yml'), 'utf8');
const class1 = /^ {2}CLASS1_E2E: >-\n((?: {4}.*\n)+)/m.exec(workflow)[1].replace(/\s+/g, ' ').trim();

// The plan job's outputs for a push on the macOS lane, CLASS1_E2E read from the workflow: the e2e matrix and the
// DefaultBeside groups, for a commit carrying `trailers` (none: the default set).
function plan(trailers = '') {
  const dir = mkdtempSync(join(tmpdir(), 'maws-default-specs-'));
  try {
    const output = join(dir, 'output');
    execFileSync(process.execPath, [join(root, '.github/scripts/gate-plan.mjs')], {
      cwd: root,
      env: { ...process.env, EVENT: 'push', HEAD_MESSAGE: trailers && `ci-gate: test\n\n${trailers}`, GATE_RUNNER: '', GATE_E2E_RUNNER: 'macos', CLASS1_E2E: class1, LINUX_E2E: '', LIBREOFFICE_E2E: '', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(dir, 'summary') },
    });
    const outputs = readFileSync(output, 'utf8');
    return { e2e: /^e2e=(.*)$/m.exec(outputs)[1], defaultBeside: /^default_beside=(.*)$/m.exec(outputs)[1] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const macosPlan = () => plan().e2e;

// default's derivation step on a plan's outputs, as gate.yml runs it: the specs it prints and the summary it writes.
async function deriveStep({ e2e, defaultBeside }) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-default-specs-'));
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [script], { cwd: root, encoding: 'utf8', env: { ...process.env, E2E_PLAN: e2e, DEFAULT_BESIDE: defaultBeside, GITHUB_STEP_SUMMARY: join(dir, 'summary') } });
    return { specs: stdout.trim().split('\n').filter(Boolean), summary: readFileSync(join(dir, 'summary'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A hand-written relaunch of default and two groups, with no DefaultBeside, through the step itself.
test("this tree: default beside two groups runs the bare set's specs but theirs, read from the job's output", async () => {
  const part = await deriveStep(plan('Gates: e2e:default,e2e:side,e2e:library\nRunner: macos'));
  assert.match(part.summary, /^#### e2e:default: its own \d+ of the bare set's \d+ specs, beside 2 other e2e groups \(/);
  assert.ok(part.specs.includes('e2e/artifacts-store.spec.ts'), 'e2e:artifacts, absent from the relaunch, leaves its spec to default');
  assert.ok(!part.specs.includes('e2e/side.spec.ts') && !part.specs.includes('e2e/library.spec.ts'));
});

test('this tree: a DefaultBeside name with no script makes default the bare set, with the warning', () => {
  const run = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', env: { ...process.env, E2E_PLAN: '[{"group":"default"},{"group":"side"}]', DEFAULT_BESIDE: '["library","nope"]', GITHUB_STEP_SUMMARY: '' } });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, /^::warning title=e2e:default runs the bare set::no package\.json script e2e:nope \(named by DefaultBeside\)$/m);
});

test("every class-1 group's script on this tree has a shape the derivation reads", () => {
  for (const { group } of JSON.parse(macosPlan())) {
    assert.notEqual(readScript(scripts[group === 'default' ? 'e2e' : `e2e:${group}`], rootName), null, group);
  }
  assert.deepEqual(readScript(scripts['e2e:desk-web'], rootName), { elsewhere: 'desk-web' });
  assert.deepEqual(readScript(scripts['e2e:dashboard'], rootName), { env: { MAWS_HARNESS: '0' }, args: ['--config', 'playwright.dashboard.config.ts'] });
});

test('shapes it cannot read', () => {
  for (const shape of [
    'scripts/e2e-build.sh harness && MAWS_HARNESS=1 playwright test e2e/a.spec.ts --grep packaged:',
    'MAWS_E2E_EXECUTABLE=${MAWS_E2E_EXECUTABLE:-dist/MAWS} playwright test e2e/a.spec.ts',
    'cd apps/x && playwright test',
    'scripts/e2e-build.sh harness && playwright test e2e/a.spec.ts && playwright test e2e/b.spec.ts',
    "playwright test 'e2e/a.spec.ts'",
    'vitest run',
    `pnpm --filter ${rootName} e2e`,
    'playwright test --config',
  ]) {
    assert.equal(readScript(shape, rootName), null, shape);
  }
});

// A stand-in for Playwright's listing: each selection's specs by their argument or config, two tests each.
const listing = (collects) => async ({ env, args }) => new Map(collects({ env, args }).map((file) => [file, new Set([`${file} one`, `${file} two`])]));
const bareSet = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts'];
const stub = listing(({ args }) => (args.length === 0 ? bareSet : bareSet.filter((file) => args.includes(file))));
const fixture = { e2e: 'playwright test', 'e2e:a': 'scripts/e2e-build.sh plain && playwright test e2e/a.spec.ts', 'e2e:b': 'scripts/e2e-build.sh harness && MAWS_HARNESS=1 playwright test e2e/b.spec.ts', 'e2e:web': 'pnpm --filter web e2e' };

test('beside other groups, default runs the specs none of them collects; a spec no group claims stays', async () => {
  assert.deepEqual((await defaultSpecs({ scripts: fixture, rootName, groups: ['a', 'web'], list: stub })).specs, ['e2e/b.spec.ts', 'e2e/c.spec.ts']);
  assert.deepEqual((await defaultSpecs({ scripts: fixture, rootName, groups: ['a', 'b'], list: stub })).specs, ['e2e/c.spec.ts']);
});

test('every doubt falls back to the bare set, as a doubt', async () => {
  const unreadable = { ...fixture, 'e2e:b': 'scripts/e2e-build.sh harness && playwright test e2e/b.spec.ts --grep fast' };
  assert.match((await defaultSpecs({ scripts: unreadable, rootName, groups: ['a', 'b'], list: stub })).bare, /cannot read e2e:b's script shape/);
  assert.match((await defaultSpecs({ scripts: { ...fixture, e2e: 'playwright test e2e/a.spec.ts' }, rootName, groups: ['b'], list: stub })).bare, /cannot read the e2e script's shape/);
  const failing = async (selection) => {
    if (selection.args.includes('e2e/b.spec.ts')) throw new Error('playwright test --list e2e/b.spec.ts failed: boom');
    return stub(selection);
  };
  assert.match((await defaultSpecs({ scripts: fixture, rootName, groups: ['a', 'b'], list: failing })).bare, /failed: boom/);
  assert.match((await defaultSpecs({ scripts: { ...fixture, 'e2e:c': 'playwright test e2e/c.spec.ts' }, rootName, groups: ['a', 'b', 'c'], list: stub })).bare, /collect every spec/);
  // The narrowed run must collect exactly the own specs: here a filter that also catches a claimed spec.
  const loose = listing(({ args }) => (args.length === 1 ? bareSet.filter((file) => args.includes(file)) : bareSet));
  assert.match((await defaultSpecs({ scripts: fixture, rootName, groups: ['a'], list: loose })).bare, /does not collect exactly them/);
});

test('a spec its group lists only part of stays in default', async () => {
  const partial = async ({ env, args }) => {
    const specs = await stub({ env, args });
    if (env.MAWS_HARNESS === '1') specs.set('e2e/b.spec.ts', new Set(['e2e/b.spec.ts one']));
    return specs;
  };
  const result = await defaultSpecs({ scripts: fixture, rootName, groups: ['a', 'b'], list: partial });
  assert.deepEqual(result.specs, ['e2e/b.spec.ts', 'e2e/c.spec.ts']);
  assert.ok(result.notes.some((note) => /e2e\/b\.spec\.ts stays: the groups that collect it list 1 of its 2 tests/.test(note)));
});

test("DefaultBeside's groups count exactly as the run's own; default alone with them narrows too", async () => {
  const inRun = await defaultSpecs({ scripts: fixture, rootName, groups: ['a', 'b'], list: stub });
  assert.deepEqual(inRun.specs, ['e2e/c.spec.ts']);
  for (const [groups, beside] of [
    [['a'], ['b']],
    [['a'], ['a', 'b', 'web']],
    [[], ['b', 'default', 'a']],
  ]) {
    const result = await defaultSpecs({ scripts: fixture, rootName, groups, beside, list: stub });
    assert.deepEqual([result.specs, result.total], [inRun.specs, inRun.total], `${groups} beside ${beside}`);
  }
  assert.ok((await defaultSpecs({ scripts: fixture, rootName, groups: ['a'], beside: ['b'], list: stub })).notes.includes('e2e:b (named by DefaultBeside) collects e2e/b.spec.ts'));
  assert.match((await defaultSpecs({ scripts: fixture, rootName, groups: ['default'], beside: ['default'], list: stub })).bare, /no other e2e group/);
});

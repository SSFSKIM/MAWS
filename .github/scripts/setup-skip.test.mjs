// node --test .github/scripts/setup-skip.test.mjs (from the checkout's root, after pnpm install: js-yaml reads the files
// as YAML does). The setup composite's render-free skip, from ci-kit.yml's list to ci-kit setup's skip input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { declaredApt } from './setup-skip.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const config = readFileSync(join(root, '.github/ci-kit.yml'), 'utf8');

test('the declared apt list reads as YAML reads it, and a list written another way fails the job', () => {
  assert.deepEqual(declaredApt(config), yaml.load(config).setup.apt);
  for (const apt of ['apt:\n    - zsh\n', 'apt: [zsh, # the shell suites\n    xvfb]\n', 'apt: []\n', 'apt: ["zsh"]\n']) {
    assert.throws(() => declaredApt(`version: 1\nsetup:\n  ${apt}`), /setup\.apt is not one flow sequence/, apt);
  }
});

test('a GitHub-hosted Linux job that renders nothing skips every declared apt package but its own; other jobs keep their skips', () => {
  const action = yaml.load(readFileSync(join(root, '.github/actions/setup/action.yml'), 'utf8'));
  const step = action.runs.steps.find(({ id }) => id === 'skip');
  const kit = action.runs.steps.find(({ uses }) => uses === 'SSFSKIM/ci-kit/setup@v1');
  const defaults = Object.fromEntries(Object.entries(action.inputs).map(([name, { default: value }]) => [name, value]));
  // These expression operators behave in JavaScript as in Actions for the strings here.
  const evaluate = (text, context) => Function(...Object.keys(context), `return (${text.replace(/^\$\{\{ (.*) \}\}$/, '$1')});`)(...Object.values(context));
  const format = (template, ...args) => template.replace(/\{(\d+)\}/g, (_, index) => args[Number(index)]);
  const dir = mkdtempSync(join(tmpdir(), 'maws-setup-skip-'));
  const skip = (runner, given) => {
    const inputs = { ...defaults, ...given };
    const outputs = {};
    if (evaluate(step.if, { runner, inputs })) {
      const output = join(dir, 'output');
      const env = { ...process.env, KEEP: evaluate(step.env.KEEP, { inputs }), GITHUB_OUTPUT: output };
      const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], { cwd: root, env, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      outputs.apt = /^apt=(.*)$/m.exec(readFileSync(output, 'utf8'))[1];
      rmSync(output);
    }
    return evaluate(kit.with.skip, { runner, inputs, format, steps: { skip: { outputs } } }).trim().split(/\s+/).filter(Boolean);
  };
  try {
    const hostedLinux = { os: 'Linux', environment: 'github-hosted' };
    const all = declaredApt(config).map((name) => `apt:${name}`);
    assert.deepEqual(skip(hostedLinux, { renders: 'false' }), all);
    assert.deepEqual(skip(hostedLinux, { renders: 'false', apt: 'zsh' }), all.filter((name) => name !== 'apt:zsh'));
    for (const name of ['apt:fonts-noto-cjk', 'apt:libgtk-4-1', 'apt:gstreamer1.0-libav']) assert.ok(all.includes(name), name);
    assert.deepEqual(skip(hostedLinux, {}), []);
    // A self-hosted runner's image carries the declaration, and its presence check stays whole.
    assert.deepEqual(skip({ os: 'Linux', environment: 'self-hosted' }, { renders: 'false', apt: 'zsh' }), []);
    assert.deepEqual(skip({ os: 'macOS', environment: 'github-hosted' }, { renders: 'false' }), ['cask:libreoffice', 'brew:poppler']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

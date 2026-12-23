// node --test .github/scripts/packaged-shard.test.mjs: the hosted packaged shards' split by the tests that will run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';
import { runnableByFile, shardFiles } from './packaged-shard.mjs';

const script = fileURLToPath(new URL('./packaged-shard.mjs', import.meta.url));
const spec = (file, ...statuses) => ({ file, tests: statuses.map((expectedStatus) => ({ expectedStatus })) });
// As `playwright test --list --reporter=json` nests them: a file's suite, its describes, their specs.
const list = {
  config: { rootDir: '/w/MAWS/e2e' },
  suites: [
    { file: 'a-live.spec.ts', specs: [spec('a-live.spec.ts', 'skipped'), spec('a-live.spec.ts', 'skipped')] },
    { file: 'big.spec.ts', specs: [spec('big.spec.ts', 'passed')], suites: [{ specs: [spec('big.spec.ts', 'passed'), spec('big.spec.ts', 'passed'), spec('big.spec.ts', 'skipped')] }] },
    { file: 'mid.spec.ts', specs: [spec('mid.spec.ts', 'passed'), spec('mid.spec.ts', 'passed')] },
    { file: 'one.spec.ts', specs: [spec('one.spec.ts', 'passed')] },
    { file: 'two.spec.ts', specs: [spec('two.spec.ts', 'passed')] },
  ],
};

test('every runnable file lands in exactly one shard, heaviest first to the lightest, and a skipped-only file in none', () => {
  const counts = runnableByFile(list);
  const shards = [1, 2, 3].map((index) => shardFiles(counts, index, 3));
  assert.deepEqual(shards, [['big.spec.ts'], ['mid.spec.ts'], ['one.spec.ts', 'two.spec.ts']]);
  assert.deepEqual(shardFiles(counts, 1, 1), ['big.spec.ts', 'mid.spec.ts', 'one.spec.ts', 'two.spec.ts']);
  // The split depends on the counts alone, not on the list's order, so each shard's job computes the same one.
  const reversed = new Map([...counts].reverse());
  assert.deepEqual([1, 2, 3].map((index) => shardFiles(reversed, index, 3)), shards);
});

test('the command prints the shard as arguments, and refuses an empty shard or a bad one rather than run everything', () => {
  const dir = mkdtempSync(join(tmpdir(), 'packaged-shard-'));
  try {
    const path = join(dir, 'list.json');
    writeFileSync(path, JSON.stringify(list));
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    const first = run('1/3', path);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout, '^/w/MAWS/e2e/big\\.spec\\.ts$\n');
    const all = run('1/1', path);
    assert.equal(all.stdout.split('\n').filter(Boolean).length, 4);
    assert.match(first.stderr, /shard 1\/3 runs 1 files, 3 tests: big\.spec\.ts/);
    const empty = run('5/5', path);
    assert.equal(empty.status, 1);
    assert.equal(empty.stdout, '');
    assert.match(empty.stderr, /no spec file to run/);
    for (const bad of [['0/3', path], ['4/3', path], ['1/3'], ['x', path]]) assert.equal(run(...bad).status, 2, bad.join(' '));
    writeFileSync(path, JSON.stringify({ ...list, config: {} }));
    const rootless = run('1/3', path);
    assert.equal(rootless.status, 1);
    assert.match(rootless.stderr, /no absolute config\.rootDir/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

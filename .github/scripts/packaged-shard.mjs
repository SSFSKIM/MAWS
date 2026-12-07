// The spec files one hosted packaged shard runs (gate.yml's packaged job, gate-offload Decision Log 164), balanced by
// the tests that will run rather than by Playwright's --shard, which cuts the file list by its count of every test,
// skipped ones included. Under the packaged binary about 60 files skip at load (live, measured and opt-in specs, 321 of
// 797 tests on 2026-12-07) and sit early in the file order, so --shard=1/3 ran 60 tests and 2/3 ran 185 (run
// 47798580847: 15.4 against 31.3 min). Here each file weighs its tests not skipped at load, files with none are left
// out, and the files go heaviest first to the lightest shard (ties to the lower shard, then by path), so every shard
// computes the same split from the same list. A skip taken while a test runs (testInfo.skip in a beforeEach) is not in
// the list, so such a file weighs more than it costs.
// Usage: packaged-shard.mjs <k>/<n> <list.json>, the list as `playwright test --list --reporter=json` writes it under
// the packaged job's environment. Prints the shard's files as path patterns, one per line, each one argument of
// `pnpm e2e:packaged`. A shard left with no file fails: no arguments would run the whole suite.
import process from 'node:process';
import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Each spec file's count of tests the list does not expect skipped, in the list's order.
export function runnableByFile(list) {
  const counts = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const runnable = spec.tests.filter((test) => test.expectedStatus !== 'skipped').length;
      counts.set(spec.file, (counts.get(spec.file) ?? 0) + runnable);
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of list.suites ?? []) walk(suite);
  return counts;
}

export function shardFiles(counts, index, total) {
  const shards = Array.from({ length: total }, () => ({ tests: 0, files: [] }));
  const files = [...counts].filter(([, tests]) => tests > 0).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
  for (const [file, tests] of files) {
    const lightest = shards.reduce((best, shard) => (shard.tests < best.tests ? shard : best));
    lightest.tests += tests;
    lightest.files.push(file);
  }
  return shards[index - 1].files.sort();
}

// The CLI reads each argument as a case-insensitive pattern searched in the file's absolute path, and the list names each
// file from its root directory; that absolute path, escaped and anchored at both ends, names its file and no other
// (not remote-latency.spec.ts, nor a nested dir/remote.spec.ts).
export const filePattern = (rootDir, file) => `^${posix.join(rootDir, file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [shard, path] = process.argv.slice(2);
  const match = /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(shard ?? '');
  if (!match || Number(match[1]) > Number(match[2]) || !path) {
    process.stderr.write('usage: packaged-shard.mjs <k>/<n> <list.json>\n');
    process.exit(2);
  }
  const list = JSON.parse(readFileSync(path, 'utf8'));
  const rootDir = list.config?.rootDir;
  if (typeof rootDir !== 'string' || !rootDir.startsWith('/')) {
    process.stderr.write(`packaged-shard: the list names no absolute config.rootDir (${rootDir}); its files cannot be named exactly\n`);
    process.exit(1);
  }
  const counts = runnableByFile(list);
  const files = shardFiles(counts, Number(match[1]), Number(match[2]));
  if (files.length === 0) {
    process.stderr.write(`packaged-shard: shard ${shard} has no spec file to run (${counts.size} files listed); it would run the whole suite\n`);
    process.exit(1);
  }
  process.stderr.write(`packaged-shard: shard ${shard} runs ${files.length} files, ${files.reduce((sum, file) => sum + counts.get(file), 0)} tests: ${files.join(' ')}\n`);
  process.stdout.write(`${files.map((file) => filePattern(rootDir, file)).join('\n')}\n`);
}

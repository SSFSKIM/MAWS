import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverGroups, importGraph } from './ci-gate-e2e-coverage.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ts = createRequire(import.meta.url)('typescript');
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'maws-e2e-coverage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), typeof text === 'string' ? text : JSON.stringify(text)); };
  put('package.json', { scripts: { e2e: 'playwright test', 'e2e:one': 'playwright test e2e/one.spec.ts' } });
  put('playwright.config.ts', "export default { testDir: 'e2e' }");
  put('tsconfig.json', { compilerOptions: { paths: { '@shared/*': ['./src/shared/*'] } } });
  return { dir, put };
}

test('walker follows runtime relative imports, aliases, dynamic literals and runnerImport; skips type-only edges', (t) => {
  const { dir, put } = fixture(t);
  put('e2e/one.spec.ts', `import './support'; import { value, type T } from '@shared/value';
    import('./dynamic.js'); runnerImport(resolve(import.meta.dirname, '../test/local.ts'));
    import type { T } from '../src/type'; import { type U } from '../src/inline-type';
    export type { T } from '../src/export-type'; export { type U } from '../src/export-inline-type';
    const comment = "import('../src/not-an-import')"; // import('../src/not-an-import')
  `);
  put('e2e/support.ts', "export * from '../src/relative';");
  put('src/relative.ts', "import '../e2e/support';");
  put('src/shared/value.ts', 'export const value = 1;');
  put('e2e/dynamic.ts', 'export const dynamic = 1;');
  put('test/local.ts', "export { endpoint } from '../src/endpoint';");
  put('src/endpoint/index.ts', 'export const endpoint = 1;');
  for (const name of ['type', 'inline-type', 'export-type', 'export-inline-type', 'not-an-import']) put(`src/${name}.ts`, 'export type T = string;');
  const graph = importGraph(dir, ts);
  assert.deepEqual([...graph.reachable(['e2e/one.spec.ts'])].sort(), ['e2e/dynamic.ts', 'e2e/one.spec.ts', 'e2e/support.ts', 'src/endpoint/index.ts', 'src/relative.ts', 'src/shared/value.ts', 'test/local.ts']);
});

test('workspace exports, subpaths and main resolve to repository sources without node_modules', (t) => {
  const { dir, put } = fixture(t);
  put('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  put('e2e/one.spec.ts', "import 'protocol'; import 'hub/fake'; import '@local/legacy'; import 'protocol/private';");
  put('packages/protocol/package.json', { name: 'protocol', exports: { '.': { types: './types.d.ts', import: './src/index.ts' } } });
  put('packages/protocol/src/index.ts', "export * from './pairing';"); put('packages/protocol/src/pairing.ts', '');
  put('packages/protocol/types.d.ts', ''); put('packages/protocol/private.ts', '');
  put('packages/hub/package.json', { name: 'hub', exports: { './*': './src/*.ts' } }); put('packages/hub/src/fake.ts', '');
  put('packages/legacy/package.json', { name: '@local/legacy', main: './src/index.js' }); put('packages/legacy/src/index.ts', '');
  const reached = [...importGraph(dir, ts).reachable(['e2e/one.spec.ts'])].sort();
  assert.deepEqual(reached, ['e2e/one.spec.ts', 'packages/hub/src/fake.ts', 'packages/legacy/src/index.ts', 'packages/protocol/src/index.ts', 'packages/protocol/src/pairing.ts']);
});

test('discovery derives default from other groups and workspace configs without executing them', (t) => {
  const { dir, put } = fixture(t);
  put('package.json', { scripts: { e2e: 'playwright test', 'e2e:one': 'playwright test e2e/one.spec.ts', 'e2e:web': 'pnpm --filter web e2e', 'e2e:unknown': 'custom-runner' } });
  put('e2e/one.spec.ts', ''); put('e2e/own.spec.ts', '');
  put('apps/web/package.json', { name: 'web', scripts: { e2e: 'pnpm build && playwright test --config playwright.hub.config.ts' } });
  put('apps/web/playwright.hub.config.ts', "throw new Error('never execute'); export default defineConfig({testDir: 'e2e-hub', testMatch: '**/cards.spec.ts'});");
  put('apps/web/e2e-hub/cards.spec.ts', ''); put('apps/web/e2e-hub/other.spec.ts', '');
  const { groups, notes } = discoverGroups(dir, ts);
  assert.deepEqual(Object.fromEntries(groups), { 'e2e:one': ['e2e/one.spec.ts'], 'e2e:web': ['apps/web/e2e-hub/cards.spec.ts'], 'e2e:default': ['e2e/own.spec.ts'] });
  assert.equal(notes.length, 1); assert.match(notes[0], /e2e:unknown/);
});

test('config selection applies testMatch, testIgnore and script environment without executing config code', (t) => {
  const { dir, put } = fixture(t);
  put('package.json', { scripts: { e2e: 'playwright test', 'e2e:harness': 'MAWS_HARNESS=1 playwright test' } });
  put('playwright.config.ts', `export default defineConfig({ testDir: 'e2e',
    testMatch: /\\.spec\\.ts$/, testIgnore: process.env.MAWS_HARNESS === '1' ? [] : ['harness.spec.ts'] });`);
  put('e2e/harness.spec.ts', ''); put('e2e/normal.spec.ts', ''); put('e2e/support.ts', '');
  const { groups, notes } = discoverGroups(dir, ts);
  assert.deepEqual(notes, []);
  assert.deepEqual(groups.get('e2e:harness'), ['e2e/harness.spec.ts', 'e2e/normal.spec.ts']);
  assert.deepEqual(groups.get('e2e:default'), []);
});

test('CLI uses the committed merge-base diff, not dirty files, and returns advisory trailers', (t) => {
  const { dir, put } = fixture(t);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-b', 'master'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.com');
  put('e2e/one.spec.ts', "import '../src/endpoint'; import 'workspace-protocol';"); put('src/endpoint.ts', 'export const endpoint = 1;');
  put('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  put('packages/protocol/package.json', { name: 'workspace-protocol', exports: './src/index.ts' });
  put('packages/protocol/src/index.ts', 'export const protocol = 1;');
  git('add', '.'); git('commit', '-m', 'base'); git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  put('src/endpoint.ts', 'export const endpoint = 2;'); put('packages/protocol/src/index.ts', 'export const protocol = 2;');
  git('add', '.'); git('commit', '-m', 'endpoint and protocol');
  put('e2e/one.spec.ts', '');
  const result = spawnSync(process.execPath, [join(root, 'scripts/ci-gate-e2e-coverage.mjs'), '--git-dir', dir, '--sha', 'HEAD', '--gates', 'static'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /missing e2e:one.*src\/endpoint.ts/);
  assert.match(result.stdout, /^E2E-Coverage: missing e2e:one/m);
  assert.match(result.stderr, /missing e2e:one.*packages\/protocol\/src\/index.ts/);
});

// node --test scripts/mawsd-pack.test.mjs (from anywhere; no install needed; needs tar). scripts/mawsd-pack.mjs, `pnpm
// mawsd:pack` (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M8 "The pack"): its assembly against a fixture tree
// shaped as the checkout (out/main and a hoisted node_modules), the externals' production closure present and nothing
// else; and the Linux runtime, whose download is faked: refused on a wrong sha256 before it is unpacked, and on a right
// one unpacked and put through the smoke checks (the fixture's `node` is a shell script answering them).
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { URL } from 'node:url';
import process from 'node:process';
import { closure, contentId, fetchTo, pack } from './mawsd-pack.mjs';

let dir;
let root;

const write = (path, text, mode) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, mode === undefined ? undefined : { mode });
};
const pkg = (path, manifest) => write(join(root, path, 'package.json'), JSON.stringify(manifest));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-pack-'));
  root = join(dir, 'checkout');
  pkg('.', { name: 'maws', version: '1.2.3', dependencies: { zod: '^4', '@modelcontextprotocol/sdk': '1', 'node-pty': '1', react: '19' }, devDependencies: { vitest: '4' } });
  write(join(root, 'out/main/mawsd.js'), 'require("zod");\n');
  write(join(root, 'out/main/index.js'), '// main\n');
  write(join(root, 'out/main/chunks/a.js'), '// a chunk\n');
  write(join(root, 'out/preload/index.js'), '// not mawsd’s\n');
  write(join(root, 'out/sheet-page/index.html'), '<!doctype html><title>Sheet</title>\n'); // the question sheet's C4: the page's bundle
  write(join(root, 'out/sheet-page/assets/index-a1.js'), '// the page\n');
  pkg('node_modules/zod', { name: 'zod', version: '4.6.5' });
  write(join(root, 'node_modules/zod/index.js'), 'module.exports = {};\n');
  // the SDK: a dependency hoisted, one nested under it (another version), an optional peer missing, a required peer present
  pkg('node_modules/@modelcontextprotocol/sdk', { name: '@modelcontextprotocol/sdk', dependencies: { ajv: '^8', 'content-type': '^1' }, peerDependencies: { zod: '^4', '@cfworker/json-schema': '^4' }, peerDependenciesMeta: { '@cfworker/json-schema': { optional: true } } });
  pkg('node_modules/ajv', { name: 'ajv', version: '8.0.0', dependencies: { 'fast-deep-equal': '^3' } });
  pkg('node_modules/ajv/node_modules/fast-deep-equal', { name: 'fast-deep-equal', version: '3.0.0' });
  pkg('node_modules/fast-deep-equal', { name: 'fast-deep-equal', version: '2.0.0' }); // another version, which ajv does not resolve
  pkg('node_modules/content-type', { name: 'content-type', optionalDependencies: { 'not-installed': '1' } });
  pkg('node_modules/node-pty', { name: 'node-pty', dependencies: { 'node-addon-api': '^7' } });
  write(join(root, 'node_modules/node-pty/build/Release/pty.node'), 'addon');
  pkg('node_modules/node-addon-api', { name: 'node-addon-api' });
  pkg('node_modules/react', { name: 'react' }); // the app's, not mawsd's
  pkg('node_modules/vitest', { name: 'vitest' });
  write(join(root, 'packaging/mawsd/electron.json'), JSON.stringify({ version: '44.4.5', sha256: { 'linux-x64': '0'.repeat(64) } })); // P5 O5 M6
  write(join(root, 'node_modules/.bin/vitest'), '#!/bin/sh\n');
  // P5 O16: each prebuild a script answering `--version` as the binary does, with the version the engine host expects
  write(join(root, 'src/engine-host/holder/protocol.ts'), "export const SESSION_HOST_PROTOCOL = 1;\nexport const SESSION_HOST_VERSION = '1.0.0'; // a comment\n");
  write(join(root, 'native/session-host/prebuilds/darwin-arm64/maws-session-host'), hostScript('darwin host'), 0o644);
  write(join(root, 'native/session-host/prebuilds/linux-x64/maws-session-host'), hostScript('linux host'), 0o644);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const quiet = { log: () => {} };
function hostScript(which, version = 'maws-session-host 1.0.0 protocol 1') {
  return `#!/bin/sh\n# ${which}\n[ "$1" = --version ] && echo '${version}'\n`;
}
const listing = (at) => readdirSync(at, { recursive: true }).map(String).sort();
const packs = (out) => readdirSync(out).filter((name) => name !== '.downloads');

test('the closure is the externals and their production dependencies, resolved as Node resolves them', () => {
  assert.deepEqual(closure(root, ['zod', '@modelcontextprotocol/sdk', 'node-pty']), [
    'node_modules/@modelcontextprotocol/sdk',
    'node_modules/ajv',
    'node_modules/ajv/node_modules/fast-deep-equal',
    'node_modules/content-type',
    'node_modules/node-addon-api',
    'node_modules/node-pty',
    'node_modules/zod',
  ]);
});

test('a production dependency that is not installed refuses the closure', () => {
  rmSync(join(root, 'node_modules/node-addon-api'), { recursive: true });
  assert.throws(() => closure(root, ['node-pty']), /node-pty needs node-addon-api, which is not installed/);
});

test('the pack holds out/main, the closure and a package.json naming its release; on macOS no runtime', async () => {
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet });
  assert.match(at, /\/dist\/1\.2\.3-a1b2c3d4-[0-9a-f]{8}$/);
  assert.equal(readFileSync(join(at, 'out/main/mawsd.js'), 'utf8'), 'require("zod");\n');
  assert.ok(existsSync(join(at, 'out/main/chunks/a.js')));
  assert.ok(!existsSync(join(at, 'out/preload')));
  // the question sheet's C4 (T23): the page's bundle where mawsd looks for it, one directory above its own entry
  assert.equal(readFileSync(join(at, 'out/main', '..', 'sheet-page', 'index.html'), 'utf8'), '<!doctype html><title>Sheet</title>\n');
  assert.equal(readFileSync(join(at, 'out/sheet-page/assets/index-a1.js'), 'utf8'), '// the page\n');
  assert.ok(existsSync(join(at, 'node_modules/node-pty/build/Release/pty.node')));
  assert.equal(JSON.parse(readFileSync(join(at, 'node_modules/ajv/node_modules/fast-deep-equal/package.json'), 'utf8')).version, '3.0.0');
  assert.equal(readFileSync(join(at, 'bin/maws-session-host'), 'utf8'), hostScript('darwin host')); // P5 O16 M1
  assert.equal(statSync(join(at, 'bin/maws-session-host')).mode & 0o777, 0o755);
  for (const absent of ['node_modules/react', 'node_modules/vitest', 'node_modules/.bin', 'node_modules/fast-deep-equal', 'runtime']) assert.ok(!existsSync(join(at, absent)), absent);
  assert.equal(readFileSync(join(at, 'packaging/mawsd/electron.json'), 'utf8'), readFileSync(join(root, 'packaging/mawsd/electron.json'), 'utf8')); // P5 O5 M6: the render runtime's pin
  assert.deepEqual(JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')), {
    name: 'maws-mawsd',
    version: '1.2.3',
    private: true,
    main: 'out/main/mawsd.js',
    mawsd: { release: basename(at), commit: 'a1b2c3d4', platform: 'darwin', arch: 'arm64', node: null, sha: null, committedAt: null, order: null }, // a tree with no git has no identity
  });
});

// board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, Interfaces 3): the pack carries the
// build's identity, which `mawsd install --if-newer` compares; it is not content, so it names no other release
const IDENTITY = { sha: `a1b2c3d4${'e'.repeat(32)}`, committedAt: '2026-12-01T05:14:09.000Z', order: 12345 };

test('the package.json carries the build’s identity, and the identity changes no release name', async () => {
  const options = { root, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet };
  const at = await pack({ ...options, out: join(dir, 'one'), identity: IDENTITY });
  assert.match(basename(at), /^1\.2\.3-a1b2c3d4-[0-9a-f]{8}$/);
  assert.deepEqual(JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).mawsd, { release: basename(at), commit: 'a1b2c3d4', platform: 'darwin', arch: 'arm64', node: null, ...IDENTITY });
  const unordered = await pack({ ...options, out: join(dir, 'two'), identity: { ...IDENTITY, order: null } });
  assert.equal(basename(unordered), basename(at));
  assert.equal(JSON.parse(readFileSync(join(unordered, 'package.json'), 'utf8')).mawsd.order, null);
});

test('by default the identity is the checkout’s own, as the app’s build reads it (scripts/build-identity.mjs)', async () => {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=master', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q');
  git('add', 'package.json');
  git('commit', '-q', '-m', 'one');
  git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  const head = git('rev-parse', 'HEAD');
  const short = git('rev-parse', '--short=8', 'HEAD'); // git's own abbreviation, as the app's build stamp reads it
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'darwin', arch: 'arm64', build: false, ...quiet });
  const { mawsd } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'));
  assert.deepEqual({ sha: mawsd.sha, order: mawsd.order, commit: mawsd.commit }, { sha: head, order: 1, commit: short });
  assert.match(mawsd.committedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
});

test('the release is named by its content: the same tree packs to the same name, a rebuild of one commit that changed anything to another', async () => {
  const options = { root, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet };
  const first = basename(await pack({ ...options, out: join(dir, 'one') }));
  assert.equal(basename(await pack({ ...options, out: join(dir, 'two') })), first);
  write(join(root, 'out/main/chunks/a.js'), '// a chunk, rebuilt\n');
  const rebuilt = basename(await pack({ ...options, out: join(dir, 'three') }));
  assert.match(rebuilt, /^1\.2\.3-a1b2c3d4-[0-9a-f]{8}$/);
  assert.notEqual(rebuilt, first);
});

// The question sheet's C4 (T23): a pack is strict about the page, with one stated exception
test('a tree with no page is refused, naming out/sheet-page/index.html, and no pack is left', async () => {
  rmSync(join(root, 'out/sheet-page'), { recursive: true });
  const out = join(dir, 'dist');
  await assert.rejects(pack({ root, out, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet }), /out\/sheet-page\/index\.html is not built.*--no-page/);
  assert.deepEqual(existsSync(out) ? readdirSync(out) : [], []);
});

test('under page: false (--no-page) the tree is packed without the page, whether or not one is there', async () => {
  const options = { root, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, page: false, ...quiet };
  const left = await pack({ ...options, out: join(dir, 'left') }); // a bundle an earlier build left is not packed
  assert.ok(existsSync(join(left, 'out/main/mawsd.js')));
  assert.ok(!existsSync(join(left, 'out/sheet-page')));
  rmSync(join(root, 'out/sheet-page'), { recursive: true });
  const none = await pack({ ...options, out: join(dir, 'none') });
  assert.ok(!existsSync(join(none, 'out/sheet-page')));
  assert.equal(basename(none), basename(left));
});

test('the release’s name moves when a file of the page does', async () => {
  const options = { root, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet };
  const first = basename(await pack({ ...options, out: join(dir, 'one') }));
  write(join(root, 'out/sheet-page/assets/index-a1.js'), '// the page, rebuilt\n');
  assert.notEqual(basename(await pack({ ...options, out: join(dir, 'two') })), first);
});

test('--no-page is a flag of the command', () => {
  const ran = spawnSync(process.execPath, [new URL('./mawsd-pack.mjs', import.meta.url).pathname, '--no-build', '--no-page', '--frobnicate'], { encoding: 'utf8' });
  assert.equal(ran.status, 1);
  assert.match(ran.stderr, /does not take --frobnicate; usage: mawsd-pack\.mjs \[--out <dir>\] \[--no-build\] \[--no-page\] \[--render\]/);
});

test('the content id covers each entry’s path, kind and bytes', () => {
  const tree = join(dir, 'tree');
  write(join(tree, 'a/b.js'), 'x');
  const before = contentId(tree);
  assert.match(before, /^[0-9a-f]{8}$/);
  assert.equal(contentId(tree), before);
  rmSync(join(tree, 'a'), { recursive: true });
  write(join(tree, 'a/c.js'), 'x');
  assert.notEqual(contentId(tree), before, 'a renamed file');
  rmSync(join(tree, 'a'), { recursive: true });
  write(join(tree, 'a/b.js'), 'x', 0o755);
  assert.notEqual(contentId(tree), before, 'a file made executable');
});

test('a new pack replaces the one before it in the output directory', async () => {
  const out = join(dir, 'dist');
  await pack({ root, out, platform: 'darwin', arch: 'arm64', commit: 'aaaaaaaa', build: false, ...quiet });
  await pack({ root, out, platform: 'darwin', arch: 'arm64', commit: 'bbbbbbbb', build: false, ...quiet });
  assert.equal(readdirSync(out).length, 1);
  assert.match(readdirSync(out)[0], /^1\.2\.3-bbbbbbbb-[0-9a-f]{8}$/);
});

// ---- the Linux runtime ------------------------------------------------------------------------------------------------

// A Node release archive (`node-v<version>-linux-<arch>/bin/node`) whose node is a script answering the smoke checks.
function fixtureArchive(version, node) {
  const top = `node-v${version}-linux-x64`;
  const src = join(dir, 'archive-src');
  write(join(src, top, 'bin/node'), node, 0o755);
  write(join(src, top, 'include/node/node.h'), '');
  write(join(src, top, 'lib/node_modules/npm/package.json'), '{}');
  write(join(src, top, 'LICENSE'), 'MIT');
  const archive = join(dir, `${top}.tar.gz`);
  const made = spawnSync('tar', ['-czf', archive, '-C', src, top]);
  assert.equal(made.status, 0, String(made.stderr));
  return archive;
}
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
function manifest(version, sha) {
  const path = join(dir, 'node.json');
  writeFileSync(path, JSON.stringify({ version, sha256: { 'linux-x64': sha, 'linux-arm64': '0'.repeat(64) } }));
  return path;
}
const GOOD_NODE = `#!/bin/sh
case "$*" in
  *process.versions.node*) echo 24.21.0 ;;
  *.ts) echo 1 ;;
esac
exit 0
`;

test('the runtime is refused on a wrong sha256, before it is unpacked, and no pack is left', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const fetched = [];
  const download = async (url, to) => {
    fetched.push(url);
    cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  await assert.rejects(
    pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', 'f'.repeat(64)), download, ...quiet }),
    new RegExp(`node-v24.21.0-linux-x64.tar.gz has sha256 ${sha256(archive)}, not the pinned ${'f'.repeat(64)}`),
  );
  assert.deepEqual(fetched, ['https://nodejs.org/dist/v24.21.0/node-v24.21.0-linux-x64.tar.gz']);
  assert.deepEqual(packs(out), []);
  assert.ok(!existsSync(join(out, '.downloads', 'node-v24.21.0-linux-x64.tar.gz')), 'the refused archive is not kept');
});

test('a runtime matching its sha256 is unpacked as runtime/bin/node and passes the smoke checks; a cached archive is reused', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  let downloads = 0;
  const download = async (_url, to) => {
    downloads += 1;
    cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  const options = { root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download, ...quiet };
  const at = await pack(options);
  assert.deepEqual(listing(join(at, 'runtime')), ['LICENSE', 'bin', 'bin/node']); // npm, the headers and the docs left out
  assert.equal(readFileSync(join(at, 'bin/maws-session-host'), 'utf8'), hostScript('linux host')); // P5 O16 M1
  assert.equal(JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).mawsd.node, '24.21.0');
  await pack(options);
  assert.equal(downloads, 1);
});

test('a runtime failing a smoke check refuses the pack, naming the check', async () => {
  const archive = fixtureArchive('24.21.0', '#!/bin/sh\ncase "$*" in *process.versions.node*) echo 24.21.0 ;; *node:sqlite*) echo "No such built-in module: node:sqlite" >&2; exit 1 ;; *.ts) echo 1 ;; esac\nexit 0\n');
  const download = async (_url, to) => cpSync(archive, to);
  const out = join(dir, 'dist');
  await assert.rejects(pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download, ...quiet }), /smoke check node:sqlite failed .*No such built-in module/);
  assert.deepEqual(packs(out), []);
});

test('a runtime of another version than the pin refuses the pack', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE.replace('echo 24.21.0', 'echo 24.20.0'));
  const download = async (_url, to) => cpSync(archive, to);
  await assert.rejects(pack({ root, out: join(dir, 'dist'), platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download, ...quiet }), /the runtime is Node 24.20.0, not the pinned 24.21.0/);
});

test('an architecture with no pinned runtime refuses the pack', async () => {
  await assert.rejects(pack({ root, out: join(dir, 'dist'), platform: 'linux', arch: 'ppc64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', '0'.repeat(64)), download: async () => {}, ...quiet }), /no pinned Node runtime for linux-ppc64/);
});

test('the pinned runtime is Electron 44.4.5’s Node, 24.21.0, with a sha256 per Linux architecture', () => {
  const pinned = JSON.parse(readFileSync(new URL('../packaging/mawsd/node.json', import.meta.url), 'utf8'));
  assert.equal(pinned.version, '24.21.0');
  assert.deepEqual(Object.keys(pinned.sha256).sort(), ['linux-arm64', 'linux-x64']);
  for (const sum of Object.values(pinned.sha256)) assert.match(sum, /^[0-9a-f]{64}$/);
});

test('a Linux pack without a session host prebuild for its architecture is refused, and no pack is left (P5 O16 M1)', async () => {
  rmSync(join(root, 'native/session-host/prebuilds/linux-x64'), { recursive: true });
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const out = join(dir, 'dist');
  await assert.rejects(
    pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet }),
    /no session host prebuild for linux-x64/,
  );
  assert.deepEqual(packs(out), []);
});

test('the session host is put through a smoke check: `--version` must print the version the engine host expects (P5 O16 M4)', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const options = { root, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet };
  write(join(root, 'native/session-host/prebuilds/linux-x64/maws-session-host'), hostScript('linux host', 'maws-session-host 0.9.0 protocol 1'));
  const out = join(dir, 'dist');
  await assert.rejects(pack({ ...options, out }), /smoke check session host printed "maws-session-host 0\.9\.0 protocol 1", not "maws-session-host 1\.0\.0 protocol 1"/);
  assert.deepEqual(packs(out), []);
  write(join(root, 'native/session-host/prebuilds/linux-x64/maws-session-host'), '#!/bin/sh\nexit 3\n');
  await assert.rejects(pack({ ...options, out }), /smoke check session host failed \(3\)/);
  assert.deepEqual(packs(out), []);
});

// ---- the render runtime beside the pack (P5 O5 M6, --render) ------------------------------------------------------------

test('--render leaves the pinned Electron zip, checked, beside the pack and never in it; a cached zip is reused', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const zip = Buffer.from('electron-v44.4.5-linux-x64.zip, standing in');
  write(join(root, 'packaging/mawsd/electron.json'), JSON.stringify({ version: '44.4.5', sha256: { 'linux-x64': createHash('sha256').update(zip).digest('hex') } }));
  const fetched = [];
  const download = async (url, to) => {
    fetched.push(url);
    if (url.endsWith('.zip')) writeFileSync(to, zip);
    else cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  const options = { root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), render: true, download, ...quiet };
  const at = await pack(options);
  assert.deepEqual(packs(out).sort(), [basename(at), 'electron-v44.4.5-linux-x64.zip'].sort());
  assert.deepEqual(readFileSync(join(out, 'electron-v44.4.5-linux-x64.zip')), zip);
  assert.ok(!listing(at).some((path) => path.endsWith('.zip')), 'the release carries no zip');
  assert.equal(basename(await pack({ ...options, render: false })), basename(at), 'the zip beside it changes nothing of the release');
  await pack(options);
  assert.deepEqual(fetched.filter((url) => url.endsWith('.zip')), ['https://github.com/electron/electron/releases/download/v44.4.5/electron-v44.4.5-linux-x64.zip']);
});

test('--render refuses a zip that is not the pin’s, leaving no pack, and refuses off Linux', async () => {
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const download = async (url, to) => (url.endsWith('.zip') ? writeFileSync(to, 'tampered') : cpSync(archive, to));
  const out = join(dir, 'dist');
  await assert.rejects(pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), render: true, download, ...quiet }), /electron-v44\.4\.5-linux-x64\.zip has sha256 [0-9a-f]{64}, not the pinned 0{64}/);
  assert.deepEqual(packs(out), []);
  await assert.rejects(pack({ root, out, platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, render: true, ...quiet }), /--render packs the Linux render runtime/);
});

// The production downloader, not the injected pack-test downloader: GitHub web
// failures must use the release API while Node's unrelated download stays as-is.
test('the pack downloader uses the API release asset when GitHub web fails', async (t) => {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  t.after(() => { process.env.PATH = previous; });
  write(join(bin, 'curl'), `#!/bin/bash
set -eu
out=; prev=; for arg in "$@"; do if [[ $prev == -o ]]; then out=$arg; fi; prev=$arg; done
case "\${!#}" in
  https://github.com/electron/electron/releases/download/v44.4.5/electron-v44.4.5-linux-x64.zip) exit 22 ;;
  https://api.github.com/repos/electron/electron/releases/tags/v44.4.5) printf '%s' '{"assets":[{"id":42,"name":"electron-v44.4.5-linux-x64.zip"}]}' >"$out" ;;
  https://api.github.com/repos/electron/electron/releases/assets/42) printf 'pack zip bytes' >"$out" ;;
  *) exit 77 ;;
esac
`, 0o755);
  const dest = join(dir, 'render.zip');
  await fetchTo('https://github.com/electron/electron/releases/download/v44.4.5/electron-v44.4.5-linux-x64.zip', dest);
  assert.equal(readFileSync(dest, 'utf8'), 'pack zip bytes');
});

// board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A23): node-pty in the pack is what loads
// at run time. Its lib/utils.js loads the addon from build/Release, then prebuilds/<platform>-<arch>, and on macOS its
// lib/unixTerminal.js runs spawn-helper beside it; everything else in the package (the sources, winpty and conpty, the
// build's intermediates and every other platform's prebuild, 59 MB of 64) is uploaded over SSH for nothing.
function nodePtyAsInstalled({ built }) {
  const at = (path) => join(root, 'node_modules/node-pty', path);
  rmSync(at('build'), { recursive: true, force: true });
  for (const file of ['LICENSE', 'README.md', 'binding.gyp', 'lib/index.js', 'lib/utils.js', 'lib/unixTerminal.js', 'lib/windowsTerminal.js', 'lib/index.js.map', 'lib/terminal.test.js', 'lib/shared/conout.js', 'src/unix/pty.cc', 'deps/winpty/src/agent/Agent.cc', 'third_party/conpty/1.23/win10-x64/conpty.dll', 'scripts/prebuild.js', 'typings/node-pty.d.ts']) write(at(file), file);
  for (const target of ['darwin-arm64', 'darwin-x64']) {
    write(at(`prebuilds/${target}/pty.node`), `${target} addon`);
    write(at(`prebuilds/${target}/spawn-helper`), `${target} helper`, 0o755);
  }
  for (const target of ['win32-x64', 'win32-arm64']) {
    write(at(`prebuilds/${target}/pty.node`), `${target} addon`);
    write(at(`prebuilds/${target}/conpty.dll`), `${target} conpty`);
  }
  if (built) {
    write(at('build/Release/pty.node'), 'linux addon');
    write(at('build/Release/obj.target/pty/src/unix/pty.o'), 'object');
    write(at('build/Release/.deps/Release/pty.node.d'), 'deps');
    write(at('build/Makefile'), 'all:');
    write(at('build/config.gypi'), '{}');
  }
}
const KEPT_LIB = ['lib', 'lib/index.js', 'lib/shared', 'lib/shared/conout.js', 'lib/unixTerminal.js', 'lib/utils.js', 'lib/windowsTerminal.js'];

test('a Linux pack’s node-pty is its own build’s addon and the code that loads it: no darwin or win32 prebuild, no source, no intermediate', async () => {
  nodePtyAsInstalled({ built: true });
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet });
  const pty = join(at, 'node_modules/node-pty');
  assert.deepEqual(listing(pty), ['LICENSE', 'build', 'build/Release', 'build/Release/pty.node', ...KEPT_LIB, 'package.json'].sort());
  assert.equal(readFileSync(join(pty, 'build/Release/pty.node'), 'utf8'), 'linux addon');
  assert.ok(!existsSync(join(pty, 'prebuilds')));
});

test('a Mac pack from node-pty’s prebuild keeps that prebuild alone, its spawn-helper executable', async () => {
  nodePtyAsInstalled({ built: false });
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet });
  const pty = join(at, 'node_modules/node-pty');
  assert.deepEqual(listing(pty), ['LICENSE', ...KEPT_LIB, 'package.json', 'prebuilds', 'prebuilds/darwin-arm64', 'prebuilds/darwin-arm64/pty.node', 'prebuilds/darwin-arm64/spawn-helper'].sort());
  assert.equal(statSync(join(pty, 'prebuilds/darwin-arm64/spawn-helper')).mode & 0o111, 0o111);
});

test('a node-pty with no addon the pack’s platform loads refuses the pack, and no pack is left', async () => {
  nodePtyAsInstalled({ built: false });
  const archive = fixtureArchive('24.21.0', GOOD_NODE);
  const out = join(dir, 'dist');
  await assert.rejects(
    pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.21.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet }),
    /node-pty has no addon for linux-x64/,
  );
  assert.deepEqual(packs(out), []);
});

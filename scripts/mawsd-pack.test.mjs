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
import { pack } from './mawsd-pack.mjs';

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
  write(join(root, 'mods/maws-tell/index.js'), '// the built-in mod\n');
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
  write(join(root, 'packaging/mawsd/electron.json'), JSON.stringify({ version: '44.13.3', sha256: { 'linux-x64': '0'.repeat(64) } })); // P5 O5 M6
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

test('the pack holds out/main, the externals’ closure (node-pty’s: zod and the MCP SDK are bundled) and a package.json naming its release; on macOS no runtime', async () => {
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'darwin', arch: 'arm64', commit: 'a1b2c3d4', build: false, ...quiet });
  assert.match(at, /\/dist\/1\.2\.3-a1b2c3d4-[0-9a-f]{8}$/);
  assert.equal(readFileSync(join(at, 'out/main/mawsd.js'), 'utf8'), 'require("zod");\n');
  assert.ok(existsSync(join(at, 'out/main/chunks/a.js')));
  assert.ok(!existsSync(join(at, 'out/preload')));
  // the question sheet's C4 (T23): the page's bundle where mawsd looks for it, one directory above its own entry
  assert.equal(readFileSync(join(at, 'out/main', '..', 'sheet-page', 'index.html'), 'utf8'), '<!doctype html><title>Sheet</title>\n');
  assert.equal(readFileSync(join(at, 'out/sheet-page/assets/index-a1.js'), 'utf8'), '// the page\n');
  assert.equal(readFileSync(join(at, 'mods/maws-tell/index.js'), 'utf8'), '// the built-in mod\n');
  assert.ok(existsSync(join(at, 'node_modules/node-pty/build/Release/pty.node')));
  assert.ok(existsSync(join(at, 'node_modules/node-addon-api/package.json')));
  assert.equal(readFileSync(join(at, 'bin/maws-session-host'), 'utf8'), hostScript('darwin host')); // P5 O16 M1
  assert.equal(statSync(join(at, 'bin/maws-session-host')).mode & 0o777, 0o755);
  for (const absent of ['node_modules/react', 'node_modules/vitest', 'node_modules/.bin', 'node_modules/zod', 'node_modules/@modelcontextprotocol', 'node_modules/ajv', 'runtime']) assert.ok(!existsSync(join(at, absent)), absent);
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
// build's identity, which `mawsd install --if-newer` compares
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
  *process.versions.node*) echo 24.24.0 ;;
  *.ts) echo 1 ;;
esac
exit 0
`;

test('the runtime is refused on a wrong sha256, before it is unpacked, and no pack is left', async () => {
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  const fetched = [];
  const download = async (url, to) => {
    fetched.push(url);
    cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  await assert.rejects(
    pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', 'f'.repeat(64)), download, ...quiet }),
    new RegExp(`node-v24.24.0-linux-x64.tar.gz has sha256 ${sha256(archive)}, not the pinned ${'f'.repeat(64)}`),
  );
  assert.deepEqual(fetched, ['https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.gz']);
  assert.deepEqual(packs(out), []);
  assert.ok(!existsSync(join(out, '.downloads', 'node-v24.24.0-linux-x64.tar.gz')), 'the refused archive is not kept');
});

test('a runtime matching its sha256 is unpacked as runtime/bin/node and passes the smoke checks; a cached archive is reused', async () => {
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  let downloads = 0;
  const download = async (_url, to) => {
    downloads += 1;
    cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  const options = { root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), download, ...quiet };
  const at = await pack(options);
  assert.deepEqual(listing(join(at, 'runtime')), ['LICENSE', 'bin', 'bin/node']); // npm, the headers and the docs left out
  assert.equal(readFileSync(join(at, 'bin/maws-session-host'), 'utf8'), hostScript('linux host')); // P5 O16 M1
  assert.equal(JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).mawsd.node, '24.24.0');
  await pack(options);
  assert.equal(downloads, 1);
});

test('a runtime failing a smoke check refuses the pack, naming the check', async () => {
  const archive = fixtureArchive('24.24.0', '#!/bin/sh\ncase "$*" in *process.versions.node*) echo 24.24.0 ;; *node:sqlite*) echo "No such built-in module: node:sqlite" >&2; exit 1 ;; *.ts) echo 1 ;; esac\nexit 0\n');
  const download = async (_url, to) => cpSync(archive, to);
  const out = join(dir, 'dist');
  await assert.rejects(pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), download, ...quiet }), /smoke check node:sqlite failed .*No such built-in module/);
  assert.deepEqual(packs(out), []);
});

test('a Linux pack without a session host prebuild for its architecture is refused, and no pack is left (P5 O16 M1)', async () => {
  rmSync(join(root, 'native/session-host/prebuilds/linux-x64'), { recursive: true });
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  const out = join(dir, 'dist');
  await assert.rejects(
    pack({ root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet }),
    /no session host prebuild for linux-x64/,
  );
  assert.deepEqual(packs(out), []);
});

test('the session host is put through a smoke check: `--version` must print the version the engine host expects (P5 O16 M4)', async () => {
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  const options = { root, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet };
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
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  const zip = Buffer.from('electron-v44.13.3-linux-x64.zip, standing in');
  write(join(root, 'packaging/mawsd/electron.json'), JSON.stringify({ version: '44.13.3', sha256: { 'linux-x64': createHash('sha256').update(zip).digest('hex') } }));
  const fetched = [];
  const download = async (url, to) => {
    fetched.push(url);
    if (url.endsWith('.zip')) writeFileSync(to, zip);
    else cpSync(archive, to);
  };
  const out = join(dir, 'dist');
  const options = { root, out, platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), render: true, download, ...quiet };
  const at = await pack(options);
  assert.deepEqual(packs(out).sort(), [basename(at), 'electron-v44.13.3-linux-x64.zip'].sort());
  assert.deepEqual(readFileSync(join(out, 'electron-v44.13.3-linux-x64.zip')), zip);
  assert.ok(!listing(at).some((path) => path.endsWith('.zip')), 'the release carries no zip');
  assert.equal(basename(await pack({ ...options, render: false })), basename(at), 'the zip beside it changes nothing of the release');
  await pack(options);
  assert.deepEqual(fetched.filter((url) => url.endsWith('.zip')), ['https://github.com/electron/electron/releases/download/v44.13.3/electron-v44.13.3-linux-x64.zip']);
});

// board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A23): node-pty in a Linux pack is what
// loads there, the addon CI built in build/Release and the code that loads it; everything else in the package (the
// sources, winpty and conpty, the build's intermediates and every prebuild, 59 MB of 64) is uploaded over SSH for
// nothing. A Mac pack keeps it whole.
function nodePtyAsInstalled() {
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
  write(at('build/Release/pty.node'), 'linux addon');
  write(at('build/Release/obj.target/pty/src/unix/pty.o'), 'object');
  write(at('build/Release/.deps/Release/pty.node.d'), 'deps');
  write(at('build/Makefile'), 'all:');
  write(at('build/config.gypi'), '{}');
}
const KEPT_LIB = ['lib', 'lib/index.js', 'lib/shared', 'lib/shared/conout.js', 'lib/unixTerminal.js', 'lib/utils.js', 'lib/windowsTerminal.js'];

test('a Linux pack’s node-pty is its own build’s addon and the code that loads it: no darwin or win32 prebuild, no source, no intermediate', async () => {
  nodePtyAsInstalled();
  const archive = fixtureArchive('24.24.0', GOOD_NODE);
  const at = await pack({ root, out: join(dir, 'dist'), platform: 'linux', arch: 'x64', commit: 'a1b2c3d4', build: false, manifest: manifest('24.24.0', sha256(archive)), download: async (_url, to) => cpSync(archive, to), ...quiet });
  const pty = join(at, 'node_modules/node-pty');
  assert.deepEqual(listing(pty), ['LICENSE', 'build', 'build/Release', 'build/Release/pty.node', ...KEPT_LIB, 'package.json'].sort());
  assert.equal(readFileSync(join(pty, 'build/Release/pty.node'), 'utf8'), 'linux addon');
  assert.ok(!existsSync(join(pty, 'prebuilds')));
});

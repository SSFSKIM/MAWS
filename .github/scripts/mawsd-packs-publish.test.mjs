// node --test .github/scripts/mawsd-packs-publish.test.mjs. The publication of a commit's packs
// (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A24, A26 and M2; board ticket 934), over a fake release
// API: the manifest goes up last, a whole set is never replaced, and a set an earlier run left half uploaded is replaced.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { composeManifest, describe, githubApi, glibcFloor, publish, readBuild } from './mawsd-packs-publish.mjs';
import { assetNames } from './mawsd-packs-verify.mjs';

const { Response } = globalThis;

const SHA = 'c'.repeat(40);
const IDENTITY = { sha: SHA, committedAt: '2026-12-01T05:14:09.000Z', order: 4242 };
const names = assetNames(SHA);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// One repository's releases as the API keeps them. `failUpload(name)` makes that upload throw after leaving the
// half-written asset GitHub leaves (state `starter`).
function fakeReleases({ failUpload = () => false, raceCreate = false } = {}) {
  const releases = [];
  const calls = [];
  let next = 1;
  const api = {
    async getReleaseByTag(tag) {
      calls.push(['get', tag]);
      return releases.find((release) => release.tag === tag) ?? null;
    },
    async createRelease(tag, sha) {
      calls.push(['create', tag, sha]);
      if (raceCreate) {
        // another run made the day's release a moment before this one
        raceCreate = false;
        releases.push({ id: next++, tag, assets: [] });
        return null;
      }
      const release = { id: next++, tag, assets: [] };
      releases.push(release);
      return release;
    },
    async listAssets(release) {
      calls.push(['list', release.id]);
      return releases.find((r) => r.id === release.id).assets.map(({ id, name, state }) => ({ id, name, state }));
    },
    async deleteAsset(release, asset) {
      calls.push(['delete', asset.name]);
      const held = releases.find((r) => r.id === release.id);
      held.assets = held.assets.filter((a) => a.id !== asset.id);
    },
    async uploadAsset(release, name, bytes) {
      calls.push(['upload', name]);
      const held = releases.find((r) => r.id === release.id);
      if (failUpload(name)) {
        held.assets.push({ id: next++, name, state: 'starter', bytes: Buffer.alloc(0) });
        throw new Error(`upload of ${name} failed`);
      }
      held.assets.push({ id: next++, name, state: 'uploaded', bytes: Buffer.from(bytes) });
    },
  };
  return { api, releases, calls };
}

const fragments = () => ({
  'linux-x64': { file: names.x64, sha256: sha256('x64 bytes'), bytes: 9, unpackedBytes: 100, release: '0.0.0-cccccccc-11111111', glibc: '2.28' },
  'linux-arm64': { file: names.arm64, sha256: sha256('arm64 bytes'), bytes: 11, unpackedBytes: 120, release: '0.0.0-cccccccc-22222222', glibc: '2.17' },
});
const manifest = () => composeManifest(IDENTITY, { 'linux-x64': { identity: IDENTITY, pack: fragments()['linux-x64'] }, 'linux-arm64': { identity: IDENTITY, pack: fragments()['linux-arm64'] } });
const bytesOf = { [names.x64]: Buffer.from('x64 bytes'), [names.arm64]: Buffer.from('arm64 bytes') };
const run = (api, m = manifest()) => publish({ api, manifest: m, archive: (name) => bytesOf[name], log: () => {} });

test('the manifest is Interfaces 1: the build identity, then the two packs', () => {
  assert.deepEqual(manifest(), { version: 1, commit: SHA, committedAt: IDENTITY.committedAt, order: 4242, packs: fragments() });
});

test('a pack built from another identity than the checkout is refused', () => {
  const other = { ...IDENTITY, order: null };
  assert.throws(() => composeManifest(IDENTITY, { 'linux-x64': { identity: other, pack: fragments()['linux-x64'] }, 'linux-arm64': { identity: IDENTITY, pack: fragments()['linux-arm64'] } }), /linux-x64 was packed from .*"order":null/);
  assert.throws(() => composeManifest(IDENTITY, { 'linux-x64': { identity: IDENTITY, pack: fragments()['linux-x64'] } }), /no linux-arm64 pack/);
  assert.throws(() => composeManifest(null, {}), /no build identity/);
});

test('a first publication makes the day’s release and uploads both archives, then the manifest last', async () => {
  const { api, releases, calls } = fakeReleases();
  assert.deepEqual(await run(api), { tag: 'mawsd-packs-2026-12-01', published: true });
  assert.deepEqual(calls.filter(([kind]) => kind !== 'get' && kind !== 'list'), [['create', 'mawsd-packs-2026-12-01', SHA], ['upload', names.x64], ['upload', names.arm64], ['upload', names.manifest]]);
  const [release] = releases;
  assert.deepEqual(release.assets.map((a) => [a.name, a.state]), [[names.x64, 'uploaded'], [names.arm64, 'uploaded'], [names.manifest, 'uploaded']]);
  assert.deepEqual(JSON.parse(release.assets[2].bytes.toString()), manifest());
});

test('a rerun that finds the manifest uploads nothing and deletes nothing', async () => {
  const { api, releases, calls } = fakeReleases();
  await run(api);
  const before = releases[0].assets.map((a) => [a.id, a.name]);
  calls.length = 0;
  assert.deepEqual(await run(api, { ...manifest(), packs: { ...manifest().packs, 'linux-x64': { ...manifest().packs['linux-x64'], sha256: sha256('a rebuild') } } }), { tag: 'mawsd-packs-2026-12-01', published: false });
  assert.deepEqual(calls.filter(([kind]) => kind === 'upload' || kind === 'delete' || kind === 'create'), []);
  assert.deepEqual(releases[0].assets.map((a) => [a.id, a.name]), before);
});

test('a failure between the two archives leaves no manifest, and the rerun replaces what it left and ends whole', async () => {
  let failArm64 = true;
  const { api, releases, calls } = fakeReleases({ failUpload: (name) => failArm64 && name === names.arm64 });
  await assert.rejects(run(api), /upload of mawsd-c{40}-linux-arm64\.tar\.gz failed/);
  assert.deepEqual(releases[0].assets.map((a) => [a.name, a.state]), [[names.x64, 'uploaded'], [names.arm64, 'starter']]);
  const leftIds = releases[0].assets.map((a) => a.id);

  failArm64 = false;
  calls.length = 0;
  assert.deepEqual(await run(api), { tag: 'mawsd-packs-2026-12-01', published: true });
  assert.deepEqual(calls.filter(([kind]) => kind === 'upload' || kind === 'delete'), [['delete', names.x64], ['delete', names.arm64], ['upload', names.x64], ['upload', names.arm64], ['upload', names.manifest]]);
  const assets = releases[0].assets;
  assert.deepEqual(assets.map((a) => [a.name, a.state]), [[names.x64, 'uploaded'], [names.arm64, 'uploaded'], [names.manifest, 'uploaded']]);
  assert.ok(assets.every((a) => !leftIds.includes(a.id)));
});

test('a manifest that stopped half way does not count as one', async () => {
  let failManifest = true;
  const { api, releases, calls } = fakeReleases({ failUpload: (name) => failManifest && name === names.manifest });
  await assert.rejects(run(api), /upload of mawsd-c{40}\.json failed/);
  failManifest = false;
  calls.length = 0;
  assert.deepEqual(await run(api), { tag: 'mawsd-packs-2026-12-01', published: true });
  assert.deepEqual(calls.filter(([kind]) => kind === 'delete').map(([, name]) => name), [names.x64, names.arm64, names.manifest]);
  assert.deepEqual(releases[0].assets.map((a) => [a.name, a.state]), [[names.x64, 'uploaded'], [names.arm64, 'uploaded'], [names.manifest, 'uploaded']]);
});

test('other commits’ assets on the day’s release are left alone', async () => {
  const { api, releases } = fakeReleases();
  await run(api);
  const other = `mawsd-${'d'.repeat(40)}-linux-x64.tar.gz`;
  releases[0].assets.unshift({ id: 999, name: other, state: 'starter', bytes: Buffer.alloc(0) });
  releases[0].assets = releases[0].assets.filter((a) => a.name !== names.manifest);
  await run(api);
  assert.ok(releases[0].assets.some((a) => a.id === 999));
});

test('a run that loses the race to make the day’s release uploads to the one that won', async () => {
  const { api, releases, calls } = fakeReleases({ raceCreate: true });
  assert.deepEqual(await run(api), { tag: 'mawsd-packs-2026-12-01', published: true });
  assert.equal(releases.length, 1);
  assert.deepEqual(calls.slice(0, 3), [['get', 'mawsd-packs-2026-12-01'], ['create', 'mawsd-packs-2026-12-01', SHA], ['get', 'mawsd-packs-2026-12-01']]);
  assert.equal(releases[0].assets.length, 3);
});

test('the floor is the highest GLIBC_ version any binary asks for', () => {
  const node = '0000 DF *UND* 0000 (GLIBC_2.17) pthread_create\n0000 DF *UND* 0000 (GLIBC_2.28) fcntl64\n0000 DF *UND* 0000 GLIBC_2.2.5 memcpy\n0000 DF *UND* 0000 (GLIBC_PRIVATE) _dl_x\n';
  const pty = '0000 DF *UND* 0000 (GLIBC_2.25) getrandom\n0000 DF *UND* 0000 (GLIBC_2.3.4) __x\n';
  assert.equal(glibcFloor([node, pty]), '2.28');
  assert.equal(glibcFloor(['(GLIBC_2.9)', '(GLIBC_2.10)']), '2.10');
  assert.equal(glibcFloor(['(GLIBC_2.17)', '']), '2.17');
  assert.throws(() => glibcFloor(['', 'nothing versioned']), /no binary asks for a GLIBC_ version/);
});

// A pack directory the way scripts/mawsd-pack.mjs leaves one, small: a dynamic ELF stand-in for the runtime, a static
// one, a script and the package.json naming the release and the identity.
function packDir(t, { identity = IDENTITY, arch = 'x64' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mawsd-packs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const release = `0.0.0-cccccccc-3333${arch === 'x64' ? '4444' : '5555'}`;
  const pack = join(root, 'dist', release);
  const elf = (type) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.alloc(8), Buffer.from([type, 0]), Buffer.alloc(46)]);
  mkdirSync(join(pack, 'runtime', 'bin'), { recursive: true });
  mkdirSync(join(pack, 'bin'));
  mkdirSync(join(pack, 'node_modules', 'node-pty', 'build', 'Release'), { recursive: true });
  writeFileSync(join(pack, 'runtime', 'bin', 'node'), elf(2));
  chmodSync(join(pack, 'runtime', 'bin', 'node'), 0o755);
  writeFileSync(join(pack, 'node_modules', 'node-pty', 'build', 'Release', 'pty.node'), elf(3));
  writeFileSync(join(pack, 'node_modules', 'node-pty', 'build', 'Release', 'pty.o'), elf(1)); // relocatable: not loaded, not read
  writeFileSync(join(pack, 'bin', 'maws-session-host'), elf(2));
  writeFileSync(join(pack, 'main.js'), 'console.log(1)\n');
  const pkg = { mawsd: { release, commit: 'cccccccc', platform: 'linux', arch, node: '24.21.0', sha: identity?.sha ?? null, committedAt: identity?.committedAt ?? null, order: identity?.order ?? null } };
  writeFileSync(join(pack, 'package.json'), JSON.stringify(pkg));
  return { root, pack, release };
}

const OBJDUMP = { 'runtime/bin/node': '(GLIBC_2.17) a\n(GLIBC_2.28) b\n', 'node_modules/node-pty/build/Release/pty.node': '(GLIBC_2.25) c\n', 'bin/maws-session-host': 'no dynamic symbols\n' };

test('describe archives the pack as one top-level directory and writes its fragment', (t) => {
  const { root, pack, release } = packDir(t);
  const out = join(root, 'out');
  const read = [];
  const objdump = (path) => {
    const rel = path.slice(pack.length + 1);
    read.push(rel);
    return OBJDUMP[rel];
  };
  const fragment = describe({ pack, out, objdump });
  assert.deepEqual(read.sort(), Object.keys(OBJDUMP).sort());
  const archive = join(out, names.x64);
  const bytes = readFileSync(archive);
  assert.deepEqual(fragment, {
    target: 'linux-x64',
    identity: IDENTITY,
    pack: { file: names.x64, sha256: sha256(bytes), bytes: bytes.length, unpackedBytes: fragment.pack.unpackedBytes, release, glibc: '2.28' },
  });
  assert.deepEqual(JSON.parse(readFileSync(join(out, `${names.x64}.json`), 'utf8')), fragment);
  const listed = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.ok(listed.length > 0 && listed.every((entry) => entry === `${release}/` || entry.startsWith(`${release}/`)), listed.join(' '));
  // every regular file's bytes: 3 dynamic stand-ins of 64, one relocatable of 64, main.js and package.json
  assert.equal(fragment.pack.unpackedBytes, 4 * 64 + 15 + readFileSync(join(pack, 'package.json')).length);
});

test('describe refuses a pack with no identity, and one that is not Linux', (t) => {
  const { pack, root } = packDir(t, { identity: null });
  assert.throws(() => describe({ pack, out: join(root, 'out'), objdump: () => '(GLIBC_2.28)' }), /no build identity/);
  const other = packDir(t);
  const pkg = JSON.parse(readFileSync(join(other.pack, 'package.json'), 'utf8'));
  pkg.mawsd.platform = 'darwin';
  writeFileSync(join(other.pack, 'package.json'), JSON.stringify(pkg));
  assert.throws(() => describe({ pack: other.pack, out: join(other.root, 'out'), objdump: () => '(GLIBC_2.28)' }), /not a Linux pack/);
});

test('readBuild checks each archive against its fragment, and composes the manifest', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mawsd-packs-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [target, name, bytes] of [['linux-x64', names.x64, bytesOf[names.x64]], ['linux-arm64', names.arm64, bytesOf[names.arm64]]]) {
    writeFileSync(join(dir, name), bytes);
    writeFileSync(join(dir, `${name}.json`), JSON.stringify({ target, identity: IDENTITY, pack: fragments()[target] }));
  }
  const build = readBuild(dir, IDENTITY);
  assert.deepEqual(build.manifest, manifest());
  assert.deepEqual(build.archive(names.arm64), bytesOf[names.arm64]);
  writeFileSync(join(dir, names.x64), 'x64 byteZ');
  assert.throws(() => readBuild(dir, IDENTITY), /mawsd-c{40}-linux-x64\.tar\.gz has sha256 [0-9a-f]{64}, its fragment says [0-9a-f]{64}/);
});

test('the API client: a lost race to create is null, assets are read page by page, an upload names its asset', async () => {
  const seen = [];
  const pages = { 1: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `a${i}`, state: 'uploaded' })), 2: [{ id: 100, name: 'last', state: 'starter' }] };
  const fetch = async (url, init = {}) => {
    seen.push([init.method ?? 'GET', url, init.headers?.authorization]);
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/repos/o/r/releases/tags/missing') return new Response('{"message":"Not Found"}', { status: 404 });
    if (pathname === '/repos/o/r/releases' && init.method === 'POST') return new Response(JSON.stringify({ message: 'Validation Failed', errors: [{ resource: 'Release', code: 'already_exists', field: 'tag_name' }] }), { status: 422 });
    if (url.startsWith('https://uploads.github.com/')) return new Response('{}', { status: 201 });
    if (pathname === '/repos/o/r/releases/7/assets') return new Response(JSON.stringify(pages[searchParams.get('page')]), { status: 200 });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response('{}', { status: 500 });
  };
  const api = githubApi({ repo: 'o/r', token: 'tok', fetch });
  assert.equal(await api.getReleaseByTag('missing'), null);
  assert.equal(await api.createRelease('mawsd-packs-2026-12-01', SHA), null);
  assert.equal((await api.listAssets({ id: 7 })).length, 101);
  await api.deleteAsset({ id: 7 }, { id: 3 });
  await api.uploadAsset({ id: 7 }, 'mawsd-x.json', Buffer.from('{}'));
  assert.deepEqual(seen.at(-1), ['POST', 'https://uploads.github.com/repos/o/r/releases/7/assets?name=mawsd-x.json', 'Bearer tok']);
  assert.deepEqual(seen.at(-2), ['DELETE', 'https://api.github.com/repos/o/r/releases/assets/3', 'Bearer tok']);
  assert.ok(seen.every(([, , auth]) => auth === 'Bearer tok'));
});

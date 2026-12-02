// node --test .github/scripts/mawsd-packs-verify.test.mjs. The verify script reads a commit's published packs as the app
// will (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A24 and Interfaces 1; board ticket 934): the
// manifest at the URL the commit and its time compute, then both archives, each held to the manifest's size and sha256.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { BASE, assetNames, tagFor, verify } from './mawsd-packs-verify.mjs';

const { Response } = globalThis;

const SHA = 'a'.repeat(40);
const COMMITTED_AT = '2026-12-01T23:59:59.000Z';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A day's release as the download host serves it: every URL under `base` that `files` names, anything else 404.
function published({ base = BASE, change = (manifest) => manifest } = {}) {
  const x64 = Buffer.from('the x64 archive');
  const arm64 = Buffer.from('the arm64 archive, longer');
  const names = assetNames(SHA);
  const pack = (file, bytes, release) => ({ file, sha256: sha256(bytes), bytes: bytes.length, unpackedBytes: 1000, release, glibc: '2.28' });
  const manifest = change({
    version: 1,
    commit: SHA,
    committedAt: COMMITTED_AT,
    order: 12345,
    packs: {
      'linux-x64': pack(names.x64, x64, '0.0.0-aaaaaaaa-0123abcd'),
      'linux-arm64': pack(names.arm64, arm64, '0.0.0-aaaaaaaa-4567cdef'),
    },
  });
  const files = new Map([
    [`${base}/${tagFor(COMMITTED_AT)}/${names.manifest}`, Buffer.from(JSON.stringify(manifest))],
    [`${base}/${tagFor(COMMITTED_AT)}/${names.x64}`, x64],
    [`${base}/${tagFor(COMMITTED_AT)}/${names.arm64}`, arm64],
  ]);
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const body = files.get(url);
    return body ? new Response(body, { status: 200 }) : new Response('Not Found', { status: 404 });
  };
  return { fetch, asked, files, names };
}

const run = (fetch, extra = {}) => verify({ sha: SHA, committedAt: COMMITTED_AT, fetch, sleep: async () => {}, ...extra });

test('the names and the tag: the full commit, and the UTC day of its committer time', () => {
  assert.deepEqual(assetNames(SHA), { x64: `mawsd-${SHA}-linux-x64.tar.gz`, arm64: `mawsd-${SHA}-linux-arm64.tar.gz`, manifest: `mawsd-${SHA}.json` });
  assert.equal(tagFor(COMMITTED_AT), 'mawsd-packs-2026-12-01');
  assert.equal(tagFor('2026-12-02T00:00:00.000Z'), 'mawsd-packs-2026-12-02');
  assert.equal(BASE, 'https://github.com/SSFSKIM/MAWS/releases/download');
  assert.throws(() => assetNames('aaaaaaaa'), /40/);
});

test('a whole set verifies, and says so in one line', async () => {
  const { fetch, asked, names } = published();
  const { line } = await run(fetch);
  assert.equal(line, `verified ${SHA} linux-x64 15 linux-arm64 25 glibc 2.28`);
  assert.deepEqual(asked, [`${BASE}/mawsd-packs-2026-12-01/${names.manifest}`, `${BASE}/mawsd-packs-2026-12-01/${names.x64}`, `${BASE}/mawsd-packs-2026-12-01/${names.arm64}`]);
});

test('the line names the higher of the two floors', async () => {
  const { fetch } = published({ change: (m) => ({ ...m, packs: { ...m.packs, 'linux-arm64': { ...m.packs['linux-arm64'], glibc: '2.31' } } }) });
  assert.match((await run(fetch)).line, / glibc 2\.31$/);
});

test('a manifest that names another commit fails', async () => {
  const { fetch } = published({ change: (m) => ({ ...m, commit: 'b'.repeat(40) }) });
  await assert.rejects(run(fetch), /names commit b{40}, not a{40}/);
});

test('an archive of another size fails', async () => {
  const { fetch } = published({ change: (m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], bytes: 16 } } }) });
  await assert.rejects(run(fetch), /linux-x64: .* is 15 bytes, the manifest says 16/);
});

test('an archive whose bytes hash otherwise fails', async () => {
  const { fetch, files, names } = published();
  files.set(`${BASE}/mawsd-packs-2026-12-01/${names.arm64}`, Buffer.from('the arm64 archive, LONGER'));
  await assert.rejects(run(fetch), /linux-arm64: .* has sha256 [0-9a-f]{64}, the manifest says [0-9a-f]{64}/);
});

test('a manifest the app could not read fails before any archive is fetched', async () => {
  const broken = [
    [(m) => ({ ...m, version: 2 }), /version/],
    [(m) => ({ ...m, committedAt: '2026-12-01T00:00:00.000Z' }), /committedAt/],
    [(m) => ({ ...m, order: 0 }), /order/],
    [(m) => ({ ...m, order: '12' }), /order/],
    [(m) => ({ ...m, packs: { 'linux-x64': m.packs['linux-x64'] } }), /linux-arm64/],
    [(m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], file: 'other.tar.gz' } } }), /file/],
    [(m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], glibc: '2' } } }), /glibc/],
    [(m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], sha256: 'XYZ' } } }), /sha256/],
    [(m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], unpackedBytes: -1 } } }), /unpackedBytes/],
    [(m) => ({ ...m, packs: { ...m.packs, 'linux-x64': { ...m.packs['linux-x64'], release: '' } } }), /release/],
  ];
  for (const [change, error] of broken) {
    const { fetch, asked } = published({ change });
    await assert.rejects(run(fetch), error);
    assert.equal(asked.length, 1);
  }
});

test('a manifest that is not there fails, after a bounded retry over more than a minute', async () => {
  let calls = 0;
  const slept = [];
  const fetch = async () => {
    calls += 1;
    return new Response('Not Found', { status: 404 });
  };
  await assert.rejects(verify({ sha: SHA, committedAt: COMMITTED_AT, fetch, sleep: async (ms) => slept.push(ms) }), /mawsd-a{40}\.json: 404/);
  assert.equal(calls, 6);
  assert.ok(slept.reduce((a, b) => a + b, 0) >= 60_000, String(slept));
});

// GitHub answers a release download URL asked before its asset existed with 404 for a while after the upload (run
// 46708176528: 404 at 8, 13 and 18 s after the manifest's upload): the retry outlasts it.
test('a manifest that answers 404 for a while after its upload is read once it answers', async () => {
  const { fetch: served } = published();
  let misses = 4;
  const fetch = async (url) => (url.endsWith('.json') && misses-- > 0 ? new Response('Not Found', { status: 404 }) : served(url));
  assert.match((await run(fetch)).line, /^verified /);
});

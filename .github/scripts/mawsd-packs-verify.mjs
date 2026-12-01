#!/usr/bin/env node
// Reads a commit's published mawsd packs back as the app will (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A24, A25 and Interfaces 1): the manifest at the URL the
// full commit and the UTC day of its committer time compute, with no API call and no token; the manifest must name
// that commit and its time, and each archive is fetched and held to the manifest's size and sha256. The packs workflow
// (.github/workflows/mawsd-packs.yml) runs it as its last step, and the spec's Concrete Steps run it by hand.
//
//   node .github/scripts/mawsd-packs-verify.mjs <full sha> [<committedAt>]
//
// With no committedAt, the commit's committer time is read from the git checkout the command runs in. Prints one line,
// `verified <sha> linux-x64 <bytes> linux-arm64 <bytes> glibc <the higher floor>`, or the reason on stderr and exit 1.
// Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const REPO = 'SSFSKIM/MAWS';
export const BASE = `https://github.com/${REPO}/releases/download`;
export const TARGETS = ['linux-x64', 'linux-arm64'];

const FULL_SHA = /^[0-9a-f]{40}$/;

/** The three assets of a commit, named by its full hash (A24). */
export function assetNames(sha) {
  if (!FULL_SHA.test(sha)) throw new Error(`a pack is named by the full 40-hex commit, not ${JSON.stringify(sha)}`);
  return { x64: `mawsd-${sha}-linux-x64.tar.gz`, arm64: `mawsd-${sha}-linux-arm64.tar.gz`, manifest: `mawsd-${sha}.json` };
}

/** The release a commit's packs are on: one per UTC day of its committer time. */
export function tagFor(committedAt) {
  const day = new Date(committedAt);
  if (Number.isNaN(day.getTime())) throw new Error(`no committer time in ${JSON.stringify(committedAt)}`);
  return `mawsd-packs-${day.toISOString().slice(0, 10)}`;
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const versionParts = (version) => version.split('.').map(Number);
const higher = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  return x[0] !== y[0] ? (x[0] > y[0] ? a : b) : x[1] >= y[1] ? a : b;
};

// What the app reads of a manifest, checked before any archive is fetched: a field it could not use fails here.
function checkManifest(manifest, { sha, committedAt }) {
  const fail = (what) => {
    throw new Error(`the manifest for ${sha}: ${what}`);
  };
  if (!manifest || typeof manifest !== 'object') fail('is not a JSON object');
  if (manifest.version !== 1) fail(`version ${JSON.stringify(manifest.version)}, not 1`);
  if (manifest.commit !== sha) fail(`names commit ${manifest.commit}, not ${sha}`);
  if (manifest.committedAt !== committedAt) fail(`committedAt ${JSON.stringify(manifest.committedAt)}, not the commit's ${committedAt}`);
  if (!(manifest.order === null || (Number.isSafeInteger(manifest.order) && manifest.order > 0))) fail(`order ${JSON.stringify(manifest.order)} is neither null nor a positive integer`);
  const names = assetNames(sha);
  const files = { 'linux-x64': names.x64, 'linux-arm64': names.arm64 };
  const packs = manifest.packs ?? {};
  for (const target of TARGETS) {
    const pack = packs[target];
    if (!pack || typeof pack !== 'object') fail(`has no ${target} pack`);
    if (pack.file !== files[target]) fail(`${target}'s file is ${JSON.stringify(pack.file)}, not ${files[target]}`);
    if (typeof pack.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(pack.sha256)) fail(`${target}'s sha256 is not 64 hex`);
    if (!isCount(pack.bytes) || pack.bytes === 0) fail(`${target}'s bytes is not a positive count`);
    if (!isCount(pack.unpackedBytes) || pack.unpackedBytes === 0) fail(`${target}'s unpackedBytes is not a positive count`);
    if (typeof pack.release !== 'string' || !/^[^/\s]+$/.test(pack.release)) fail(`${target}'s release is not a directory name`);
    if (typeof pack.glibc !== 'string' || !/^\d+\.\d+$/.test(pack.glibc)) fail(`${target}'s glibc ${JSON.stringify(pack.glibc)} is not <major>.<minor>`);
  }
  if (Object.keys(packs).length !== TARGETS.length) fail(`has packs ${Object.keys(packs).join(', ')}, not ${TARGETS.join(', ')}`);
  return manifest;
}

// One asset's bytes. GitHub keeps answering 404 at a release download URL for a while after its asset appears when the
// URL was asked before (run 46708176528: still 404 18 s after the upload), so a failed fetch is tried again, six times
// in all, 15 seconds apart.
async function download(url, { fetch, sleep, attempts = 6 }) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      last = new Error(`${url}: ${response.status} ${response.statusText}`.trim());
    } catch (error) {
      last = new Error(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (attempt < attempts) await sleep(15_000);
  }
  throw last;
}

/** Fetches and checks a commit's set; answers the one line it prints, and the manifest. */
export async function verify({ sha, committedAt, base = BASE, fetch = globalThis.fetch, sleep = delay }) {
  const names = assetNames(sha);
  const at = `${base}/${tagFor(committedAt)}`;
  const text = (await download(`${at}/${names.manifest}`, { fetch, sleep })).toString('utf8');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${at}/${names.manifest} is not JSON`);
  }
  const manifest = checkManifest(parsed, { sha, committedAt });
  for (const target of TARGETS) {
    const pack = manifest.packs[target];
    const url = `${at}/${pack.file}`;
    const bytes = await download(url, { fetch, sleep });
    if (bytes.length !== pack.bytes) throw new Error(`${target}: ${url} is ${bytes.length} bytes, the manifest says ${pack.bytes}`);
    const sum = createHash('sha256').update(bytes).digest('hex');
    if (sum !== pack.sha256) throw new Error(`${target}: ${url} has sha256 ${sum}, the manifest says ${pack.sha256}`);
  }
  const floor = higher(manifest.packs['linux-x64'].glibc, manifest.packs['linux-arm64'].glibc);
  return { line: `verified ${sha} linux-x64 ${manifest.packs['linux-x64'].bytes} linux-arm64 ${manifest.packs['linux-arm64'].bytes} glibc ${floor}`, manifest };
}

/** A commit's committer time as the build identity writes it (scripts/build-identity.mjs): UTC ISO, milliseconds. */
export function committedAtOf(sha, cwd = process.cwd()) {
  const shown = spawnSync('git', ['show', '-s', '--format=%ct', `${sha}^{commit}`], { cwd, encoding: 'utf8' });
  if (shown.status !== 0) throw new Error(`cannot read ${sha}'s committer time here: ${shown.stderr.trim()}`);
  return new Date(Number(shown.stdout.trim()) * 1000).toISOString();
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const [sha, given] = process.argv.slice(2);
  Promise.resolve()
    .then(() => {
      if (!sha || process.argv.length > 4) throw new Error('usage: mawsd-packs-verify.mjs <full sha> [<committedAt>]');
      return verify({ sha, committedAt: given ?? committedAtOf(sha) });
    })
    .then(
      ({ line }) => process.stdout.write(`${line}\n`),
      (error) => {
        process.stderr.write(`mawsd-packs-verify: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exit(1);
      },
    );
}

#!/usr/bin/env node
// The publication of a commit's mawsd packs (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// A23 to A26, M2 and Interfaces 1), in two steps of .github/workflows/mawsd-packs.yml:
//
//   node .github/scripts/mawsd-packs-publish.mjs describe <pack dir> <out dir>
//       In a build job, after `pnpm mawsd:pack`: archives the pack as one top-level directory named by its release,
//       `<out>/mawsd-<sha>-linux-<arch>.tar.gz`, and writes beside it `<archive>.json`, the fragment: the pack's build
//       identity and its manifest entry. The floor, `glibc`, is the highest GLIBC_x.y any loadable ELF file of the pack
//       asks for (`objdump -T`): the pinned Node, node-pty's addon, and anything else it carries.
//   node .github/scripts/mawsd-packs-publish.mjs publish <dir>
//       In the publish job, over both build jobs' outputs: holds each archive to its fragment, both fragments to the
//       identity of the checkout the job runs in (scripts/build-identity.mjs), composes the manifest, and publishes the
//       three assets on the day's prerelease, `mawsd-packs-<UTC day of the committer time>`, made here if it is not there.
//
// A set, once whole, is never replaced (A24): a manifest found means the set is published, and nothing is uploaded or
// deleted (the workflow's last step, mawsd-packs-verify.mjs, then holds the published set to that manifest). Archives,
// or a manifest that stopped half way, with no whole manifest are an upload no manifest ever vouched for: they are
// deleted and the set is uploaded again, the manifest last. Publication is serialized per commit by the workflow's
// concurrency group; a run that loses the race to make the day's release uploads to the one that won.
// Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildIdentity } from '../../scripts/build-identity.mjs';
import { REPO, TARGETS, assetNames, tagFor } from './mawsd-packs-verify.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => a?.sha === b?.sha && a?.committedAt === b?.committedAt && a?.order === b?.order;
const identityOf = (value) => ({ sha: value.sha, committedAt: value.committedAt, order: value.order });

/** The highest GLIBC_<major>.<minor> named in `objdump -T` outputs; GLIBC_PRIVATE and patch levels aside. */
export function glibcFloor(texts) {
  let best = null;
  for (const text of texts) {
    for (const [, major, minor] of text.matchAll(/\bGLIBC_(\d+)\.(\d+)(?:\.\d+)?\b/g)) {
      const version = [Number(major), Number(minor)];
      if (best === null || version[0] > best[0] || (version[0] === best[0] && version[1] > best[1])) best = version;
    }
  }
  if (best === null) throw new Error('no binary asks for a GLIBC_ version: the floor cannot be read');
  return `${best[0]}.${best[1]}`;
}

// An ELF file a loader maps: an executable or a shared object (e_type 2 or 3), not a relocatable object left by a build.
function loadableElf(path) {
  const header = Buffer.alloc(18);
  const fd = openSync(path, 'r');
  try {
    if (readSync(fd, header, 0, 18, 0) < 18) return false;
  } finally {
    closeSync(fd);
  }
  if (header.readUInt32BE(0) !== 0x7f454c46) return false;
  const type = header[5] === 2 ? header.readUInt16BE(16) : header.readUInt16LE(16);
  return type === 2 || type === 3;
}

function objdumpT(path) {
  const ran = spawnSync('objdump', ['-T', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (ran.error) throw ran.error;
  if (ran.status === 0) return ran.stdout;
  if (/not a dynamic object/.test(ran.stderr)) return ''; // a static binary, which asks the system for nothing
  throw new Error(`objdump -T ${path} failed (${ran.status}): ${ran.stderr.trim()}`);
}

// Every regular file under `dir`, with its size; links are carried as links and counted as nothing.
function files(dir) {
  const found = [];
  const walk = (at) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) found.push({ path, size: stat.size });
    }
  };
  walk(dir);
  return found;
}

/** Archives one pack and writes its fragment; answers the fragment. */
export function describe({ pack, out, objdump = objdumpT, tar = 'tar' }) {
  const { mawsd } = JSON.parse(readFileSync(join(pack, 'package.json'), 'utf8'));
  if (mawsd?.platform !== 'linux') throw new Error(`${pack} is not a Linux pack (platform ${JSON.stringify(mawsd?.platform)})`);
  if (!TARGETS.includes(`linux-${mawsd.arch}`)) throw new Error(`${pack} is for ${mawsd.arch}, which has no pack`);
  if (typeof mawsd.sha !== 'string' || typeof mawsd.committedAt !== 'string') throw new Error(`${pack} carries no build identity: it was packed outside a git checkout's top`);
  if (basename(pack) !== mawsd.release) throw new Error(`${pack} is not named by its release, ${mawsd.release}`);
  const all = files(pack);
  const glibc = glibcFloor(all.filter(({ path }) => loadableElf(path)).map(({ path }) => objdump(path)));
  const names = assetNames(mawsd.sha);
  const file = mawsd.arch === 'x64' ? names.x64 : names.arm64;
  mkdirSync(out, { recursive: true });
  const archive = join(out, file);
  const packed = spawnSync(tar, ['-czf', archive, '-C', dirname(pack), basename(pack)], { encoding: 'utf8' });
  if (packed.error) throw packed.error;
  if (packed.status !== 0) throw new Error(`tar of ${pack} failed (${packed.status}): ${packed.stderr.trim()}`);
  const bytes = readFileSync(archive);
  const fragment = {
    target: `linux-${mawsd.arch}`,
    identity: identityOf(mawsd),
    pack: { file, sha256: sha256(bytes), bytes: bytes.length, unpackedBytes: all.reduce((sum, { size }) => sum + size, 0), release: mawsd.release, glibc },
  };
  writeFileSync(`${archive}.json`, `${JSON.stringify(fragment, null, 2)}\n`);
  return fragment;
}

// The highest floor a pack may have: glibc 2.31 keeps Ubuntu 20.04 and Debian 11 (Acceptance 15).
export const MAX_FLOOR = '2.31';
const newer = (a, b) => {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
  return x[0] !== y[0] ? x[0] > y[0] : x[1] > y[1];
};

/** The manifest of Interfaces 1, from the checkout's identity and each target's fragment, which must carry the same. */
export function composeManifest(identity, byTarget) {
  if (!identity) throw new Error('the checkout has no build identity');
  const packs = {};
  for (const target of TARGETS) {
    const fragment = byTarget[target];
    if (!fragment) throw new Error(`no ${target} pack`);
    if (!same(fragment.identity, identity)) throw new Error(`${target} was packed from ${JSON.stringify(fragment.identity)}, the checkout is ${JSON.stringify(identityOf(identity))}`);
    if (newer(fragment.pack.glibc, MAX_FLOOR)) throw new Error(`${target} needs glibc ${fragment.pack.glibc}, above the floor of ${MAX_FLOOR} the packs must keep (Acceptance 15: Ubuntu 20.04, Debian 11)`);
    packs[target] = fragment.pack;
  }
  return { version: 1, commit: identity.sha, committedAt: identity.committedAt, order: identity.order, packs };
}

/** Both build jobs' outputs in `dir`: each archive held to its fragment, then the manifest. */
export function readBuild(dir, identity) {
  if (!identity) throw new Error('the checkout has no build identity');
  const names = assetNames(identity.sha);
  const byTarget = {};
  for (const [target, file] of [['linux-x64', names.x64], ['linux-arm64', names.arm64]]) {
    const fragmentPath = join(dir, `${file}.json`);
    if (!existsSync(fragmentPath)) throw new Error(`no ${target} pack: ${fragmentPath} is missing`);
    const fragment = JSON.parse(readFileSync(fragmentPath, 'utf8'));
    if (fragment.target !== target || fragment.pack?.file !== file) throw new Error(`${fragmentPath} describes ${fragment.target} ${fragment.pack?.file}`);
    const bytes = readFileSync(join(dir, file));
    if (bytes.length !== fragment.pack.bytes) throw new Error(`${file} is ${bytes.length} bytes, its fragment says ${fragment.pack.bytes}`);
    const sum = sha256(bytes);
    if (sum !== fragment.pack.sha256) throw new Error(`${file} has sha256 ${sum}, its fragment says ${fragment.pack.sha256}`);
    byTarget[target] = fragment;
  }
  return { manifest: composeManifest(identity, byTarget), archive: (name) => readFileSync(join(dir, name)) };
}

// The day's release: found, or made; when another run made it first, found again (a new release can take a moment to
// answer by its tag).
async function dayRelease(api, tag, sha, sleep) {
  const found = await api.getReleaseByTag(tag);
  if (found) return found;
  const made = await api.createRelease(tag, sha);
  if (made) return made;
  for (let attempt = 0; attempt < 6; attempt++) {
    const won = await api.getReleaseByTag(tag);
    if (won) return won;
    await sleep(2_000);
  }
  throw new Error(`${tag} exists, by GitHub's answer to its creation, and cannot be read`);
}

/** Publishes the set A24's way; answers the tag and whether anything was uploaded. */
export async function publish({ api, manifest, archive, log = (line) => process.stderr.write(`${line}\n`), sleep = delay }) {
  const names = assetNames(manifest.commit);
  const tag = tagFor(manifest.committedAt);
  const release = await dayRelease(api, tag, manifest.commit, sleep);
  const whole = (assets) => assets.some((asset) => asset.name === names.manifest && asset.state === 'uploaded');
  const stop = () => {
    log(`mawsd-packs: ${tag} already holds ${names.manifest}: the set is published, and nothing is uploaded or deleted`);
    return { tag, published: false };
  };
  const ours = [names.x64, names.arm64, names.manifest];
  // Whether the manifest is absent is decided by an inventory one response of the API gave whole: a listing of several
  // pages is several snapshots, and another commit's publisher deleting an asset on an earlier page moves the manifest
  // behind the cursor, so a set that is whole can show its archives and no manifest. A deletion needs a release of one
  // page (fewer than 100 assets, no next link), and a second such listing just before it; a day holds about 20 commits
  // of three assets. Where the release spans more pages, nothing is deleted and the run fails. The manifest's download
  // URL only vetoes: GitHub keeps a 404 there for a while after the asset appears (run 46708176528), so its 404 never
  // authorizes a deletion. It is asked only when there is something to delete, since the verify step and the app read
  // that URL next. Nothing to delete needs no proof: GitHub refuses an upload over a name the release holds, so a set
  // the listing missed fails the run and is not replaced.
  const severalPages = (stale) =>
    new Error(`${tag} spans more than one page of assets, and its listing shows ${stale.map((a) => `${a.name} (${a.state})`).join(', ')} with no whole ${names.manifest}: a listing of several pages can miss the manifest, so nothing is deleted. To clear it by hand: list the release through the API, never its download URL, which can answer a stale 404 (gh release view ${tag} --json assets --jq '.assets[].name' | grep -F ${names.manifest}). If ${names.manifest} is listed, the set is published: change nothing. If it is not, delete each of those assets (gh release delete-asset ${tag} <name> --yes) and rerun this run.`);
  let { assets, onePage } = await api.listAssets(release);
  if (whole(assets)) return stop();
  let stale = assets.filter((a) => ours.includes(a.name));
  if (stale.length > 0) {
    if (!onePage) throw severalPages(stale);
    if (await api.published(tag, names.manifest)) return stop();
    ({ assets, onePage } = await api.listAssets(release));
    if (whole(assets)) return stop();
    stale = assets.filter((a) => ours.includes(a.name));
    if (!onePage) throw severalPages(stale);
  }
  for (const asset of stale) {
    log(`mawsd-packs: deleting ${asset.name} (${asset.state}), which no manifest vouches for`);
    await api.deleteAsset(release, asset);
  }
  for (const name of [names.x64, names.arm64]) {
    log(`mawsd-packs: uploading ${name}`);
    await api.uploadAsset(release, name, archive(name));
  }
  log(`mawsd-packs: uploading ${names.manifest}, last`);
  await api.uploadAsset(release, names.manifest, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  return { tag, published: true };
}

/** The release routes `publish` uses, over GitHub's REST API with the workflow's token, and the token-free download URL. */
export function githubApi({ repo, token, fetch = globalThis.fetch, api = 'https://api.github.com', uploads = 'https://uploads.github.com', download = `https://github.com/${repo}/releases/download` }) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'maws-mawsd-packs' };
  const call = async (method, url, { body, type, ok = [200] } = {}) => {
    const response = await fetch(url, { method, headers: type ? { ...headers, 'content-type': type } : headers, body });
    const text = await response.text();
    if (!ok.includes(response.status)) throw Object.assign(new Error(`${method} ${url}: ${response.status} ${text.slice(0, 500)}`), { status: response.status, text });
    return { status: response.status, json: text ? JSON.parse(text) : null, link: response.headers.get('link') };
  };
  return {
    async getReleaseByTag(tag) {
      const { status, json } = await call('GET', `${api}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { ok: [200, 404] });
      return status === 404 ? null : json;
    },
    async createRelease(tag, sha) {
      const body = JSON.stringify({
        tag_name: tag,
        target_commitish: sha,
        name: tag,
        body: 'mawsd packs for Linux, built by .github/workflows/mawsd-packs.yml: for each commit, mawsd-<sha>-linux-x64.tar.gz, mawsd-<sha>-linux-arm64.tar.gz and their manifest, mawsd-<sha>.json, uploaded last.',
        prerelease: true,
        make_latest: 'false',
      });
      try {
        return (await call('POST', `${api}/repos/${repo}/releases`, { body, type: 'application/json', ok: [201] })).json;
      } catch (error) {
        if (error.status === 422 && /already_exists/.test(error.text)) return null;
        throw error;
      }
    },
    // every asset, and whether the first response held them all: fewer than 100 and no next link
    async listAssets(release) {
      const all = [];
      let onePage = true;
      for (let page = 1; ; page++) {
        const { json, link } = await call('GET', `${api}/repos/${repo}/releases/${release.id}/assets?per_page=100&page=${page}`);
        all.push(...json.map(({ id, name, state }) => ({ id, name, state })));
        const more = json.length >= 100 || /rel="next"/.test(link ?? '');
        if (more) onePage = false;
        if (!more) return { assets: all, onePage };
      }
    },
    async deleteAsset(_release, asset) {
      await call('DELETE', `${api}/repos/${repo}/releases/assets/${asset.id}`, { ok: [204, 404] });
    },
    // whether a whole asset answers at its token-free download URL, as the app fetches it: a redirect to the file or
    // the file is there, 404 is absent, and any other answer is no answer
    async published(tag, name) {
      const url = `${download}/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
      const response = await fetch(url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': headers['user-agent'] } });
      await response.body?.cancel();
      if (response.status === 404) return false;
      if (response.status === 200 || (response.status >= 301 && response.status <= 308)) return true;
      throw new Error(`GET ${url}: ${response.status}, neither the asset nor its absence`);
    },
    async uploadAsset(release, name, bytes) {
      await call('POST', `${uploads}/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { body: bytes, type: name.endsWith('.json') ? 'application/json' : 'application/gzip', ok: [201] });
    },
  };
}

async function main(argv) {
  const [verb, ...args] = argv;
  if (verb === 'describe' && args.length === 2) {
    const fragment = describe({ pack: resolve(args[0]), out: resolve(args[1]) });
    process.stdout.write(`${JSON.stringify(fragment)}\n`);
    return;
  }
  if (verb === 'publish' && args.length === 1) {
    const identity = buildIdentity(ROOT);
    if (process.env.GITHUB_SHA && identity?.sha !== process.env.GITHUB_SHA) throw new Error(`the checkout is ${identity?.sha ?? 'not a git work tree'}, the run's commit ${process.env.GITHUB_SHA}`);
    const token = process.env.GITHUB_TOKEN;
    if (!token) throw new Error('GITHUB_TOKEN is not set');
    const { manifest, archive } = readBuild(resolve(args[0]), identity);
    const { tag, published } = await publish({ api: githubApi({ repo: REPO, token }), manifest, archive });
    process.stdout.write(`${published ? 'published' : 'already published'} ${tag} ${manifest.commit} order ${manifest.order}\n`);
    return;
  }
  throw new Error('usage: mawsd-packs-publish.mjs describe <pack dir> <out dir> | publish <dir>');
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`mawsd-packs-publish: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}

// This build's mawsd pack (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A23 to A25 and A27 step 1, Interfaces 1 and 5; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The app fetches the pack whose commit is its own: the release of the commit's UTC day, the assets named by its full
// hash, one HTTPS GET each with no API call and no token. The manifest must name the app's commit (and its day, and the
// assets of that commit) or it is `damaged`; the archive is held to the manifest's size and sha256 when it is
// downloaded and again at every use of the cache, and one that fails is fetched again. The checksum guards the download
// and the cache against a damaged or cut-short file; it is not a second root of trust (A25).
//
// A fresh commit's manifest URL can answer 404 for about a minute after it is published (M2's discovery: GitHub serves a
// stale 404 to a URL asked before its asset existed), so a failed ask is tried again on a schedule before the answer is
// `no-pack` (a 404 to the end) or `download` (anything else). The cache is `<cacheDir>/<full commit>/`; the packs of
// other commits are removed whenever this one is used. Each download writes a partial file of its own, hashed as it is
// written, and only bytes that hold are renamed into place, so two attempts never share a file and the cache never holds
// a part. A stop through the caller's signal ends a download at once and leaves no part. A failure of the cache's own
// files is a `download` failure, never a raw error of the file system. The base URL, the fetch, the build identity, the cache, the sleep
// and the schedule are injected: the product passes PACKS_BASE and `__MAWS_SOURCE__`, a test and the live test their own.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as z from 'zod';
import { machineFailure, type InstallProgress, type Manifest, type ManifestPack, type PackArch } from './types';

/** Where the packs are published (A24). */
export const PACKS_BASE = 'https://github.com/SSFSKIM/MAWS/releases/download';

const RETRY_DELAYS_MS = [5_000, 15_000, 20_000, 20_000]; // five asks over a minute, the stale 404's span

export interface PackSourceDeps {
  base: string;
  fetch: typeof globalThis.fetch;
  build: { sha: string; order: number | null; committedAt: string } | null; // `__MAWS_SOURCE__`: null for a tree with no git
  cacheDir: string; // `<userData>/mawsd-packs`
  sleep?: (ms: number) => Promise<void>;
  retryDelaysMs?: readonly number[];
}

export type FetchedPack = { archive: string; pack: ManifestPack };

export interface PackSource {
  /** The manifest of this build's commit (its floor and sizes are the check's); rejects no-pack, download, damaged. */
  manifest(options?: { signal?: AbortSignal }): Promise<Manifest>;
  /**
   * The archive for a processor, in the cache and checked; rejects no-pack, download, damaged. A stop through `signal`
   * rejects `download` ("the download was stopped") and leaves no partial file.
   */
  fetch(arch: PackArch, onProgress?: (progress: InstallProgress) => void, options?: { signal?: AbortSignal }): Promise<FetchedPack>;
}

const SHA256 = /^[0-9a-f]{64}$/;
const COUNT = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const PackSchema = z.strictObject({
  file: z.string(),
  sha256: z.string().regex(SHA256),
  bytes: COUNT,
  unpackedBytes: COUNT,
  release: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/), // one path segment, as mawsd's release names are
  glibc: z.string().regex(/^\d+\.\d+$/),
});
const ManifestSchema = z.object({
  version: z.literal(1),
  commit: z.string(),
  committedAt: z.string(),
  order: COUNT.nullable(),
  packs: z.strictObject({ 'linux-x64': PackSchema, 'linux-arm64': PackSchema }),
});

export const assetNames = (sha: string) => ({
  manifest: `mawsd-${sha}.json`,
  'linux-x64': `mawsd-${sha}-linux-x64.tar.gz`,
  'linux-arm64': `mawsd-${sha}-linux-arm64.tar.gz`,
});

/** The release a commit's packs are on: one per UTC day of its committer time (A24). */
export const tagFor = (committedAt: string): string => `mawsd-packs-${new Date(committedAt).toISOString().slice(0, 10)}`;

const message = (error: unknown) => (error instanceof Error ? (error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message) : String(error));

export function packSource(deps: PackSourceDeps): PackSource {
  const delays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const stopped = (signal: AbortSignal | undefined) => {
    if (signal?.aborted) throw machineFailure('download', {}, 'the download was stopped');
  };
  // A wait on the schedule that a stop ends at once.
  const pause = (ms: number, signal: AbortSignal | undefined) =>
    new Promise<void>((resolve) => {
      if (signal === undefined) return void sleep(ms).then(resolve);
      const done = () => {
        signal.removeEventListener('abort', done);
        resolve();
      };
      signal.addEventListener('abort', done, { once: true });
      void sleep(ms).then(done);
    });
  // A file operation of the cache; its failure is the download's, never a raw error of the file system.
  async function io<T>(what: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw machineFailure('download', {}, `${what}: ${message(error)}`);
    }
  }
  // Each attempt writes a file of its own, so two never share one; the caller renames it into place once it holds.
  const partialOf = (path: string) => `${path}.${randomBytes(6).toString('hex')}.part`;

  // Asks `url` until it answers 200 or the schedule runs out; the answer, or the reason it never came.
  async function ask(url: string, signal: AbortSignal | undefined): Promise<Response> {
    let last: { notFound: boolean; why: string };
    for (let attempt = 0; ; attempt++) {
      stopped(signal);
      try {
        const response = await deps.fetch(url, { redirect: 'follow', ...(signal && { signal }) });
        if (response.ok) return response;
        await response.body?.cancel();
        last = { notFound: response.status === 404, why: `${url}: ${response.status} ${response.statusText}`.trim() };
      } catch (error) {
        stopped(signal);
        last = { notFound: false, why: `${url}: ${message(error)}` };
      }
      if (attempt >= delays.length) break;
      await pause(delays[attempt]!, signal);
    }
    throw machineFailure(last.notFound ? 'no-pack' : 'download', {}, last.why);
  }

  function build() {
    if (deps.build === null) throw machineFailure('no-pack', {}, 'this build of MAWS names no commit');
    return deps.build;
  }

  // The manifest held to this build: its commit, its day, its own assets' names.
  function admit(text: string, sha: string, committedAt: string): Manifest | string {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return 'the manifest is not JSON';
    }
    const parsed = ManifestSchema.safeParse(json);
    if (!parsed.success) return `the manifest does not read: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`;
    const manifest = parsed.data as Manifest;
    if (manifest.commit !== sha) return `the manifest names commit ${manifest.commit}, not this build's ${sha}`;
    if (manifest.committedAt !== committedAt) return `the manifest names the time ${manifest.committedAt}, not this build's ${committedAt}`;
    const names = assetNames(sha);
    for (const target of ['linux-x64', 'linux-arm64'] as const) if (manifest.packs[target].file !== names[target]) return `the manifest's ${target} file is ${manifest.packs[target].file}, not ${names[target]}`;
    return manifest;
  }

  // The packs of other commits, removed as far as they can be; what stays is only space.
  async function sweep(keep: string): Promise<void> {
    const names = await readdir(deps.cacheDir).catch(() => [] as string[]);
    await Promise.all(names.filter((name) => name !== keep).map((name) => rm(join(deps.cacheDir, name), { recursive: true, force: true }).catch(() => undefined)));
  }

  async function manifest(options: { signal?: AbortSignal } = {}): Promise<Manifest> {
    const { signal } = options;
    stopped(signal);
    const { sha, committedAt } = build();
    const dir = join(deps.cacheDir, sha);
    const cached = join(dir, assetNames(sha).manifest);
    await sweep(sha);
    const held = await readFile(cached, 'utf8').then((text) => admit(text, sha, committedAt), () => null);
    if (held !== null && typeof held !== 'string') {
      stopped(signal); // a cache hit is still a step the caller may have stopped
      return held;
    }
    const response = await ask(`${deps.base}/${tagFor(committedAt)}/${assetNames(sha).manifest}`, signal);
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      stopped(signal);
      throw machineFailure('download', {}, message(error));
    }
    const admitted = admit(text, sha, committedAt);
    if (typeof admitted === 'string') throw machineFailure('damaged', {}, admitted);
    const partial = partialOf(cached);
    await io('the cache could not keep the manifest', async () => {
      await mkdir(dir, { recursive: true });
      await writeFile(partial, text, { mode: 0o600 });
      await rename(partial, cached);
    }).catch(async (error: unknown) => {
      await rm(partial, { force: true }).catch(() => undefined);
      throw error;
    });
    return admitted;
  }

  // Whether the file at `path` is the pack the manifest names: its size, then its sha256. A file that cannot be read
  // is not held; a stop through `signal` ends the hash, and rejects as the download's stop does.
  async function holds(path: string, pack: ManifestPack, signal: AbortSignal | undefined): Promise<boolean> {
    try {
      if ((await stat(path)).size !== pack.bytes) return false;
      const hash = createHash('sha256');
      await pipeline(createReadStream(path), hash, signal ? { signal } : {});
      return hash.digest('hex') === pack.sha256;
    } catch {
      stopped(signal);
      return false;
    }
  }

  async function fetch(arch: PackArch, onProgress?: (progress: InstallProgress) => void, options: { signal?: AbortSignal } = {}): Promise<FetchedPack> {
    const { signal } = options;
    const held = await manifest({ signal });
    const { sha, committedAt } = build();
    const pack = held.packs[`linux-${arch}`];
    const archive = join(deps.cacheDir, sha, pack.file);
    if (await holds(archive, pack, signal)) {
      stopped(signal);
      return { archive, pack };
    }
    const response = await ask(`${deps.base}/${tagFor(committedAt)}/${pack.file}`, signal);
    const partial = partialOf(archive);
    const hash = createHash('sha256');
    let done = 0;
    onProgress?.({ phase: 'download', done, total: pack.bytes });
    try {
      if (response.body === null) throw new Error('the response has no body');
      await pipeline(
        response.body,
        async function* (source: AsyncIterable<Uint8Array>) {
          for await (const chunk of source) {
            done += chunk.byteLength;
            hash.update(chunk);
            onProgress?.({ phase: 'download', done, total: pack.bytes });
            yield chunk;
          }
        },
        createWriteStream(partial, { mode: 0o600 }),
        signal ? { signal } : {},
      );
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined);
      stopped(signal);
      throw machineFailure('download', {}, message(error));
    }
    const sum = hash.digest('hex');
    if (done !== pack.bytes || sum !== pack.sha256) {
      await rm(partial, { force: true }).catch(() => undefined);
      throw machineFailure('damaged', {}, `${pack.file} is ${done} bytes with sha256 ${sum}; the manifest names ${pack.bytes} bytes with sha256 ${pack.sha256}`);
    }
    await io('the cache could not keep the pack', () => rename(partial, archive)).catch(async (error: unknown) => {
      await rm(partial, { force: true }).catch(() => undefined);
      throw error;
    });
    return { archive, pack };
  }

  return { manifest, fetch };
}

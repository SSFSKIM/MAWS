// This build's pack (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, A23 to A25 and
// A27 step 1, Interfaces 1 and 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7): the URL the full commit and its UTC day compute, the stale 404 retried, the manifest held to the app's
// commit, the archive held to the manifest at every use, and the cache of other commits removed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PACKS_BASE, packSource, type PackSourceDeps } from './packs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98';
const BUILD = { sha: SHA, order: 812, committedAt: '2026-12-01T23:59:59.000Z' };
const BASE = 'https://packs.test/download';
const AT = `${BASE}/mawsd-packs-2026-12-01`;

const X64 = Buffer.from('the linux-x64 pack, gzipped');
const ARM64 = Buffer.from('the linux-arm64 pack');
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const pack = (bytes: Buffer, arch: string) => ({ file: `mawsd-${SHA}-linux-${arch}.tar.gz`, sha256: sha256(bytes), bytes: bytes.length, unpackedBytes: bytes.length * 3, release: `0.0.0-01234567-${arch}0`, glibc: '2.28' });
const MANIFEST = { version: 1, commit: SHA, committedAt: BUILD.committedAt, order: 812, packs: { 'linux-x64': pack(X64, 'x64'), 'linux-arm64': pack(ARM64, 'arm64') } };

type Reply = { status: number; body?: Buffer | string } | Error;

describe('packSource', () => {
  let cacheDir = '';
  let asked: string[] = [];
  let slept: number[] = [];
  let replies: Map<string, Reply[]>;

  beforeEach(() => {
    cacheDir = join(mkdtempSync(join(tmpdir(), 'maws-packs-')), 'mawsd-packs');
    asked = [];
    slept = [];
    replies = new Map([
      [`${AT}/mawsd-${SHA}.json`, [{ status: 200, body: JSON.stringify(MANIFEST) }]],
      [`${AT}/mawsd-${SHA}-linux-x64.tar.gz`, [{ status: 200, body: X64 }]],
      [`${AT}/mawsd-${SHA}-linux-arm64.tar.gz`, [{ status: 200, body: ARM64 }]],
    ]);
  });
  afterEach(() => rmSync(join(cacheDir, '..'), { recursive: true, force: true }));

  // Each URL answers its replies in turn, the last one for good; a URL with none is a 404.
  const fetch = (async (url: string | URL | Request) => {
    const key = String(url);
    asked.push(key);
    const queue = replies.get(key) ?? [{ status: 404 }];
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply instanceof Error) throw reply;
    return new Response(reply.status === 200 ? new Uint8Array(Buffer.from(reply.body ?? '')) : 'Not Found', { status: reply.status });
  }) as typeof globalThis.fetch;
  const source = (over: Partial<PackSourceDeps> = {}) =>
    packSource({ base: BASE, fetch, build: BUILD, cacheDir, sleep: async (ms) => void slept.push(ms), retryDelaysMs: [5, 15, 20], ...over });

  it('computes the release of the commit’s UTC day and the names of its full commit, with no API call (A24)', async () => {
    const got = await source().fetch('x64');
    expect(asked).toEqual([`${AT}/mawsd-${SHA}.json`, `${AT}/mawsd-${SHA}-linux-x64.tar.gz`]);
    expect(got.pack).toEqual(MANIFEST.packs['linux-x64']);
    expect(readFileSync(got.archive)).toEqual(X64);
    expect(got.archive).toBe(join(cacheDir, SHA, `mawsd-${SHA}-linux-x64.tar.gz`));
    expect(PACKS_BASE).toBe('https://github.com/SSFSKIM/MAWS/releases/download');
  });

  it('answers no-pack for a build that names no commit, and asks nothing', async () => {
    await expect(source({ build: null }).manifest()).rejects.toMatchObject({ reason: 'no-pack' });
    expect(asked).toEqual([]);
  });

  it('retries a manifest that answers 404, as a fresh commit’s can for a minute, before it answers no-pack', async () => {
    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 404 }, { status: 404 }, { status: 200, body: JSON.stringify(MANIFEST) }]);
    expect((await source().manifest()).commit).toBe(SHA);
    expect(slept).toEqual([5, 15]);

    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 404 }]);
    rmSync(cacheDir, { recursive: true, force: true });
    slept = [];
    await expect(source().manifest()).rejects.toMatchObject({ reason: 'no-pack' });
    expect(slept).toEqual([5, 15, 20]); // four asks in all
  });

  it('answers download when the network fails throughout, or the server errs', async () => {
    replies.set(`${AT}/mawsd-${SHA}.json`, [new TypeError('fetch failed')]);
    await expect(source().manifest()).rejects.toMatchObject({ reason: 'download', technical: expect.stringContaining('fetch failed') });
    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 503 }]);
    await expect(source().manifest()).rejects.toMatchObject({ reason: 'download', technical: expect.stringContaining('503') });
    replies.set(`${AT}/mawsd-${SHA}.json`, [new TypeError('fetch failed'), { status: 200, body: JSON.stringify(MANIFEST) }]);
    expect((await source().manifest()).commit).toBe(SHA);
  });

  it.each([
    ['names another commit', { ...MANIFEST, commit: OTHER }],
    ['names another day', { ...MANIFEST, committedAt: '2026-11-30T10:00:00.000Z' }],
    ['is another version', { ...MANIFEST, version: 2 }],
    ['names a file of another commit', { ...MANIFEST, packs: { ...MANIFEST.packs, 'linux-x64': { ...MANIFEST.packs['linux-x64'], file: `mawsd-${OTHER}-linux-x64.tar.gz` } } }],
    ['has a short hash', { ...MANIFEST, packs: { ...MANIFEST.packs, 'linux-x64': { ...MANIFEST.packs['linux-x64'], sha256: 'abc' } } }],
    ['lacks a pack', { ...MANIFEST, packs: { 'linux-x64': MANIFEST.packs['linux-x64'] } }],
    ['names a release that is a path', { ...MANIFEST, packs: { ...MANIFEST.packs, 'linux-x64': { ...MANIFEST.packs['linux-x64'], release: '../x' } } }],
  ])('refuses a manifest that %s as damaged, and keeps nothing of it', async (_case, manifest) => {
    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 200, body: JSON.stringify(manifest) }]);
    await expect(source().fetch('x64')).rejects.toMatchObject({ reason: 'damaged' });
    expect(existsSync(join(cacheDir, SHA, `mawsd-${SHA}.json`))).toBe(false);
  });

  it('refuses a manifest that is not JSON as damaged', async () => {
    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 200, body: '<html>' }]);
    await expect(source().manifest()).rejects.toMatchObject({ reason: 'damaged' });
  });

  it('refuses an archive whose size or sha256 differs from the manifest as damaged, and keeps nothing of it', async () => {
    replies.set(`${AT}/mawsd-${SHA}-linux-x64.tar.gz`, [{ status: 200, body: Buffer.from('the linux-x64 pack, gzipPED') }]);
    await expect(source().fetch('x64')).rejects.toMatchObject({ reason: 'damaged' });
    replies.set(`${AT}/mawsd-${SHA}-linux-x64.tar.gz`, [{ status: 200, body: Buffer.from('cut short') }]);
    await expect(source().fetch('x64')).rejects.toMatchObject({ reason: 'damaged' });
    expect(readdirSync(join(cacheDir, SHA))).toEqual([`mawsd-${SHA}.json`]);
  });

  it('reports the download’s progress against the manifest’s size', async () => {
    const seen: Array<{ done: number; total: number | null }> = [];
    await source().fetch('arm64', (progress) => seen.push({ done: progress.done, total: progress.total }));
    expect(seen.at(-1)).toEqual({ done: ARM64.length, total: ARM64.length });
    expect(seen.every(({ done }, i) => i === 0 || done >= seen[i - 1]!.done)).toBe(true);
  });

  it('serves the cache without the network, checking the archive at every use, and fetches a damaged one again', async () => {
    const first = await source().fetch('x64');
    asked = [];
    expect((await source().fetch('x64')).archive).toBe(first.archive);
    expect(asked).toEqual([]); // the manifest and the archive both from the cache

    writeFileSync(first.archive, 'flipped bits on this Mac');
    expect(readFileSync((await source().fetch('x64')).archive)).toEqual(X64);
    expect(asked).toEqual([`${AT}/mawsd-${SHA}-linux-x64.tar.gz`]);

    writeFileSync(join(cacheDir, SHA, `mawsd-${SHA}.json`), JSON.stringify({ ...MANIFEST, commit: OTHER }));
    asked = [];
    expect((await source().manifest()).commit).toBe(SHA); // a cached manifest that does not hold is fetched again
    expect(asked).toEqual([`${AT}/mawsd-${SHA}.json`]);
  });

  it('removes the packs of other commits', async () => {
    mkdirSync(join(cacheDir, OTHER), { recursive: true });
    writeFileSync(join(cacheDir, OTHER, `mawsd-${OTHER}-linux-x64.tar.gz`), 'old');
    writeFileSync(join(cacheDir, 'stray'), 'x');
    await source().fetch('x64');
    expect(readdirSync(cacheDir)).toEqual([SHA]);
  });

  it('lets two attempts download at once, each into its own part, and keeps one whole archive', async () => {
    const [a, b] = await Promise.all([source().fetch('x64'), source().fetch('x64')]);
    expect(a.archive).toBe(b.archive);
    expect(readFileSync(a.archive)).toEqual(X64);
    expect(readdirSync(join(cacheDir, SHA)).sort()).toEqual([`mawsd-${SHA}-linux-x64.tar.gz`, `mawsd-${SHA}.json`]);
  });

  it('stops a download at the caller’s signal, as `download`, and leaves no part', async () => {
    const stop = new AbortController();
    let pull = 0;
    const slow = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith('.json')) return fetch(url, init);
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (++pull === 2) stop.abort();
          controller.enqueue(new Uint8Array(4));
        },
      });
      return new Response(body, { status: 200 });
    }) as typeof globalThis.fetch;
    await expect(source({ fetch: slow }).fetch('x64', undefined, { signal: stop.signal })).rejects.toMatchObject({ reason: 'download', technical: 'the download was stopped' });
    expect(readdirSync(join(cacheDir, SHA))).toEqual([`mawsd-${SHA}.json`]);
    // and a stop during the schedule's wait ends the wait
    const stopped = new AbortController();
    replies.set(`${AT}/mawsd-${SHA}.json`, [{ status: 404 }]);
    rmSync(cacheDir, { recursive: true, force: true });
    const waiting = source({ sleep: () => new Promise(() => undefined) }).manifest({ signal: stopped.signal });
    stopped.abort();
    await expect(waiting).rejects.toMatchObject({ reason: 'download', technical: 'the download was stopped' });
  });

  it('stops at the caller’s signal before serving the cache, too', async () => {
    await source().fetch('x64'); // a warm cache: the manifest and the archive
    asked = [];
    const stop = new AbortController();
    stop.abort();
    await expect(source().manifest({ signal: stop.signal })).rejects.toMatchObject({ reason: 'download', technical: 'the download was stopped' });
    await expect(source().fetch('x64', undefined, { signal: stop.signal })).rejects.toMatchObject({ reason: 'download', technical: 'the download was stopped' });
    expect(asked).toEqual([]);
  });

  it('answers download, not an error of the file system, when the cache cannot be written', async () => {
    const root = join(cacheDir, '..', 'a-file');
    writeFileSync(root, 'not a directory');
    await expect(source({ cacheDir: join(root, 'mawsd-packs') }).fetch('x64')).rejects.toMatchObject({ reason: 'download', technical: expect.stringContaining('the cache could not keep the manifest') });
  });
});

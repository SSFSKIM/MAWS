// The stored index's store (docs/doperpowers/specs/2026-12-19-stored-index-design.md, M2; Acceptance 4): files, modes,
// the exclusion confirmed before any write (SB-20), the format and its fail-closed read (SB-12, SB-19), the producer fence
// on one queue (SB-17), the lifetime rules (SB-14, SB-15), the cap, the floor and a bounded stop (SB-13, SI-3).
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atomicWriteChunks } from '@shared/fs/atomic-write';
import { buildDirName, IndexStore, IndexStoreEraseError, indexStoreDir, storeFileName, type IndexStoreOptions, type StoreHeaderInput, type StoreKey, type StoreReport } from './index-store';

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-index-store-'));
  dir = indexStoreDir(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const PATH = '/projects/demo/7f3c-session.jsonl';
const key = (over: Partial<StoreKey> = {}): StoreKey => ({ path: PATH, sessionId: '7f3c-session', agentId: null, parentToolUseId: null, role: 'history', ...over });
const header = (over: Partial<StoreHeaderInput> = {}): StoreHeaderInput => ({
  appSessionId: 'app-A',
  stat: { dev: 16777230, ino: 4242, size: 9000, birthtimeNs: '1734567890123456789', mtimeNs: '1734567899000000001', ctimeNs: '1734567899000000002' },
  end: 9000,
  digest: { fn: 'sha1', segments: [{ start: 0, end: 9000, hash: 'ab12' }] },
  counts: { rows: 12, occurrences: 30 },
  ...over,
});
const sections = (fill = 7) => [
  { name: 'keys', bytes: Buffer.alloc(40, fill) },
  { name: 'index', bytes: Buffer.from('the index section') },
  { name: 'empty', bytes: Buffer.alloc(0) },
];

type Made = { store: IndexStore; reports: StoreReport[] };
function make(over: Partial<IndexStoreOptions> = {}): Made {
  const reports: StoreReport[] = [];
  const store = new IndexStore({ dir, buildId: 'build-1', platform: 'linux', freeBytes: async () => 100 * 2 ** 30, report: (r) => void reports.push(r), ...over });
  return { store, reports };
}
async function opened(over: Partial<IndexStoreOptions> = {}): Promise<Made> {
  const made = make(over);
  await made.store.open();
  return made;
}
const own = (build = 'build-1') => join(dir, build);
const files = (build = 'build-1') => (existsSync(own(build)) ? readdirSync(own(build)).sort() : []);
const checkpoints = (build = 'build-1') => files(build).filter((name) => name.endsWith('.idx'));
const temps = (build = 'build-1') => files(build).filter((name) => name.endsWith('.tmp'));
async function putOne(store: IndexStore, k = key(), h = header(), s = sections()) {
  return store.put(k, h, s, store.generation(k, h.appSessionId));
}
// A writer that waits on `gate` before writing, so a test can act while a write is under way
function gated() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  let started!: () => void;
  const underway = new Promise<void>((resolve) => (started = resolve));
  const write: typeof atomicWriteChunks = async (file, chunks, commit) => {
    started();
    await gate;
    return atomicWriteChunks(file, chunks, commit);
  };
  return { write, release: () => open(), underway };
}

describe('files and the directory (SB-11, SB-3a)', () => {
  it('keeps 0700 directories, engine-host/index and its build’s under it, with 0600 files named by a digest of the key, and reads back what it was given', async () => {
    mkdirSync(own(), { recursive: true, mode: 0o755 });
    chmodSync(dir, 0o755);
    chmodSync(own(), 0o755);
    const { store, reports } = await opened();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(own()).mode & 0o777).toBe(0o700);
    expect(await putOne(store)).toMatchObject({ kind: 'written' });
    const [name] = checkpoints();
    expect(name).toBe(storeFileName(key()));
    expect(name).toMatch(/^[0-9a-f]{32}\.idx$/);
    expect(statSync(join(own(), name!)).mode & 0o777).toBe(0o600);
    expect(temps()).toEqual([]);

    const hint = store.lookup(key());
    expect(hint).toMatchObject({ buildId: 'build-1', key: key(), appSessionId: 'app-A', end: 9000 });
    const snapshot = await store.read(key());
    expect(snapshot!.header).toMatchObject({ ...header(), key: key(), buildId: 'build-1' });
    expect(snapshot!.header.sections.map((s) => s.name)).toEqual(['keys', 'index', 'empty']);
    expect(snapshot!.sections.map((s) => s.name)).toEqual(['keys', 'index', 'empty']);
    expect(snapshot!.sections.map((s) => Buffer.from(s.bytes))).toEqual(sections().map((s) => s.bytes));
    const written = reports.find((r) => r.kind === 'written');
    expect(written).toMatchObject({ kind: 'written', bytes: statSync(join(own(), name!)).size });
    expect(store.totalBytes).toBe(statSync(join(own(), name!)).size);
  });

  it('writes only the bytes a section holds, never the rest of a larger allocation', async () => {
    const { store } = await opened();
    const backing = Buffer.alloc(4096, 0x5a);
    backing.fill(1, 0, 16);
    await putOne(store, key(), header(), [{ name: 'arena', bytes: backing.subarray(0, 16) }]);
    const raw = readFileSync(join(own(), checkpoints()[0]!));
    expect(raw.includes(Buffer.alloc(8, 0x5a))).toBe(false);
    expect((await store.read(key()))!.sections[0]!.bytes.length).toBe(16);
  });
});

describe('the exclusion, confirmed at each open before any write (SB-20)', () => {
  it('reads the mark back and sets it if absent before any file is written, at every open', async () => {
    const calls: string[] = [];
    let marked = false;
    const exclusion = {
      isExcluded: async (path: string) => {
        expect(path).toBe(dir); // the root's mark keeps out every build's directory under it
        calls.push(`read ${files().length}`);
        return marked;
      },
      exclude: async () => {
        calls.push(`set ${files().length}`);
        marked = true;
        return true;
      },
    };
    const first = await opened({ platform: 'darwin', exclusion });
    expect(calls).toEqual(['read 0', 'set 0', 'read 0']);
    expect(await putOne(first.store)).toMatchObject({ kind: 'written' });
    calls.length = 0;
    await opened({ platform: 'darwin', exclusion });
    expect(calls).toEqual(['read 1']);
  });

  it('when confirming fails, writes nothing for its life, reports it once, and still reads and deletes', async () => {
    const good = await opened();
    await putOne(good.store);
    const before = files();
    const failing = { isExcluded: async () => false, exclude: async () => Promise.reject(new Error('could not be saved')) };
    const { store, reports } = await opened({ platform: 'darwin', exclusion: failing });
    expect(reports.filter((r) => r.kind === 'exclusion-failed')).toHaveLength(1);
    expect(await putOne(store, key({ role: 'events' }))).toEqual({ kind: 'refused', reason: 'unconfirmed' });
    expect(files()).toEqual(before);
    expect(await store.read(key())).not.toBeNull();
    await store.remove(key(), 'check');
    expect(checkpoints()).toEqual([]);
    expect(reports.filter((r) => r.kind === 'exclusion-failed')).toHaveLength(1);
  });
});

describe('the build identity (SB-6)', () => {
  it('with none, does not read a populated store (no catalog, no sweep) but still erases on a purge', async () => {
    const writer = await opened();
    await putOne(writer.store);
    writeFileSync(join(own(), `${'2'.repeat(32)}.idx`), 'garbage');
    const before = files();
    const { store } = await opened({ buildId: null });
    await store.sweep(async () => null);
    expect(files()).toEqual(before); // a catalog or a sweep would have deleted the unreadable file and the gone one
    expect(store.totalBytes).toBe(0);
    await store.purgeAppSession('app-A', []);
    expect(files()).toEqual([]);
  });
});

describe('a read is one verified snapshot (SB-12, SB-19)', () => {
  const corrupt: [string, (raw: Buffer) => Buffer][] = [
    ['a flipped section byte (checksum)', (raw) => { const copy = Buffer.from(raw); copy[raw.length - 40] ^= 0xff; return copy; }],
    ['a torn tail', (raw) => raw.subarray(0, raw.length - 10)],
  ];
  it.each(corrupt)('fails closed on %s: a miss, and the file deleted', async (_what, damage) => {
    const { store, reports } = await opened();
    await putOne(store);
    const file = join(own(), checkpoints()[0]!);
    writeFileSync(file, damage(readFileSync(file)));
    expect(await store.read(key())).toBeNull();
    await store.settled();
    expect(checkpoints()).toEqual([]);
    expect(reports).toContainEqual(expect.objectContaining({ kind: 'deleted', cause: 'unreadable' }));
    expect(store.lookup(key())).toBeNull();
  });

  // A file whose checksum holds but whose header lies: rewritten with `change` applied to its header and sealed again
  const reseal = (raw: Buffer, change: (header: Record<string, unknown>) => void) => {
    const length = raw.readUInt32LE(12);
    const parsed = JSON.parse(raw.subarray(16, 16 + length).toString('utf8')) as Record<string, unknown>;
    change(parsed);
    const json = Buffer.from(JSON.stringify(parsed));
    const prefix = Buffer.from(raw.subarray(0, 16));
    prefix.writeUInt32LE(json.length, 12);
    const body = Buffer.concat([prefix, json, raw.subarray(16 + length, raw.length - 32)]);
    return Buffer.concat([body, createHash('sha256').update(body).digest()]);
  };
  it('fails closed on another key than its name, checksum and all', async () => {
    const { store, reports } = await opened();
    await putOne(store);
    const file = join(own(), checkpoints()[0]!);
    writeFileSync(file, reseal(readFileSync(file), (h) => void ((h.key as StoreKey).sessionId = 'other')));
    expect(await store.read(key())).toBeNull();
    await store.settled();
    expect(checkpoints()).toEqual([]);
    expect(reports).toContainEqual(expect.objectContaining({ kind: 'deleted', cause: 'unreadable' }));
  });

  it('answers a miss, and deletes the file, when the owner is not the loading follow’s app session (SB-17)', async () => {
    const { store, reports } = await opened();
    await putOne(store);
    expect(await store.read(key(), { owner: 'app-B' })).toBeNull();
    await store.settled();
    expect(checkpoints()).toEqual([]);
    expect(reports).toContainEqual({ kind: 'miss', reason: 'owner' });
    expect(reports).toContainEqual(expect.objectContaining({ kind: 'deleted', cause: 'owner' }));
  });
});

describe('writes on one queue (SB-13)', () => {
  it('lets a newer checkpoint for a key replace a pending one, and does not rewrite an equal E', async () => {
    const { write, release, underway } = gated();
    const { store } = await opened({ write });
    const first = putOne(store, key({ role: 'events' }));
    await underway; // the queue is busy with this write
    const older = putOne(store, key(), header({ end: 9000 }));
    const newer = putOne(store, key(), header({ end: 9900 }));
    release();
    expect(await first).toMatchObject({ kind: 'written' });
    expect(await older).toEqual({ kind: 'refused', reason: 'superseded' });
    expect(await newer).toMatchObject({ kind: 'written' });
    expect(store.lookup(key())!.end).toBe(9900);
    expect(await putOne(store, key(), header({ end: 9900 }))).toEqual({ kind: 'refused', reason: 'unchanged' });
  });

  it('writes nothing while the volume has less free than the floor', async () => {
    const { store } = await opened({ freeBytes: async () => 2 ** 30 });
    expect(await putOne(store)).toEqual({ kind: 'refused', reason: 'floor' });
    expect(files()).toEqual([]);
  });

  it('pushes out the least recently used, where use is a load or a write, and the order survives a restart', async () => {
    let clock = 1_000_000;
    const now = () => (clock += 1000);
    const one = await opened({ now });
    const size = (await putOne(one.store, key({ sessionId: 's1' }))).kind === 'written' ? one.store.totalBytes : 0;
    await putOne(one.store, key({ sessionId: 's2' }));
    await putOne(one.store, key({ sessionId: 's3' }));
    expect(await one.store.read(key({ sessionId: 's1' }))).not.toBeNull(); // s1 used after s2 and s3
    await one.store.stop();
    // a restart: recency comes back from the files themselves
    const { store, reports } = await opened({ now, capBytes: size * 3 + 10 });
    await putOne(store, key({ sessionId: 's4' }));
    expect(store.lookup(key({ sessionId: 's2' }))).toBeNull();
    for (const s of ['s1', 's3', 's4']) expect(store.lookup(key({ sessionId: s })), s).not.toBeNull();
    expect(checkpoints()).toHaveLength(3);
    expect(reports.filter((r) => r.kind === 'deleted')).toEqual([expect.objectContaining({ cause: 'cap' })]);
  });
});

describe('the producer fence (SB-17)', () => {
  it('refuses a put under a generation a forget moved, before the write is queued', async () => {
    const { store, reports } = await opened();
    const generation = store.generation(key(), 'app-A');
    await store.purgeAppSession('app-A', []);
    expect(await store.put(key(), header(), sections(), generation)).toEqual({ kind: 'refused', reason: 'fence' });
    expect(files()).toEqual([]);
    expect(reports).toContainEqual({ kind: 'refused', reason: 'fence' });
  });

  it('refuses at the rename a write already under way when the transcript leaves the listing, leaving no temp file', async () => {
    const { write, release, underway } = gated();
    const { store } = await opened({ write });
    const put = putOne(store);
    await underway;
    const purge = store.purgeTranscript(PATH);
    release();
    expect(await put).toEqual({ kind: 'refused', reason: 'fence' });
    await purge;
    expect(files()).toEqual([]);
  });

  it('removes a write that passed its check before the purge, since the purge runs after it on the queue', async () => {
    let purge: Promise<void> | undefined;
    // the forget lands between the write's check and its rename
    const write: typeof atomicWriteChunks = async (file, chunks, commit) => {
      const passed = commit?.() ?? true;
      purge = store.purgeAppSession('app-A', []);
      return passed ? atomicWriteChunks(file, chunks) : null;
    };
    const { store, reports } = await opened({ write });
    expect(await putOne(store)).toMatchObject({ kind: 'written' });
    await purge;
    expect(files()).toEqual([]);
    expect(reports).toContainEqual(expect.objectContaining({ kind: 'deleted', cause: 'forgotten' }));
  });

  it('purges a forgotten app session by the owner in the header and by its transcripts, and leaves others', async () => {
    const { store } = await opened();
    await putOne(store, key({ path: '/p/a.jsonl', sessionId: 'a' }), header({ appSessionId: 'app-A' }));
    await putOne(store, key({ path: '/p/b.jsonl', sessionId: 'b' }), header({ appSessionId: 'app-Z' })); // bound to A now
    await putOne(store, key({ path: '/p/c.jsonl', sessionId: 'c' }), header({ appSessionId: 'app-C' }));
    await store.purgeAppSession('app-A', ['/p/b.jsonl']);
    expect(checkpoints()).toEqual([storeFileName(key({ path: '/p/c.jsonl', sessionId: 'c' }))]);
  });

  it('a rebind deletes every role of the transcript and fences reads that began before it', async () => {
    const { store, reports } = await opened();
    await putOne(store, key());
    await putOne(store, key({ role: 'events' }));
    const late = store.generation(key(), 'app-A');
    store.checkOwnerWith((_, owner) => owner === 'app-B');
    await store.rebound(new Map([[key().sessionId, 'app-B']]));
    expect(checkpoints()).toEqual([]);
    expect(reports.filter((r) => r.kind === 'deleted' && r.cause === 'rebound')).toHaveLength(2);
    expect(await store.put(key(), header(), sections(), late)).toEqual({ kind: 'refused', reason: 'fence' });
    // the new owner's read, begun after the rebind, writes
    expect(await store.put(key(), header({ appSessionId: 'app-B' }), sections(), store.generation(key(), 'app-B'))).toMatchObject({ kind: 'written' });
  });
});

describe('erasures stay inside checked store directories (SB-11)', () => {
  it.each(['root', 'build'])('refuses a linked %s', async (which) => {
    const outside = join(root, 'outside');
    const target = which === 'build' ? outside : join(outside, 'build-1');
    mkdirSync(target, { recursive: true });
    const file = join(target, storeFileName(key()));
    writeFileSync(file, 'outside');
    writeFileSync(join(target, 'left.tmp'), 'outside');
    const link = which === 'build' ? own() : dir;
    mkdirSync(join(link, '..'), { recursive: true });
    symlinkSync(outside, link);
    const { store } = await opened();
    const removal = await store.remove(key(), 'check').catch((error: unknown) => error);
    const purge = await store.purgeAppSession('app-A', []).catch((error: unknown) => error);
    expect(readdirSync(target).sort()).toEqual([storeFileName(key()), 'left.tmp'].sort());
    expect(removal).toBeInstanceOf(IndexStoreEraseError);
    expect(purge).toBeInstanceOf(IndexStoreEraseError);
  });
});

describe('the sweep (SB-14a)', () => {
  it('removes checkpoints whose transcript is gone or replaced, unreadable or stale files, and orphan temp files', async () => {
    const { store, reports } = await opened();
    const identity = { dev: 16777230, ino: 4242, birthtimeNs: '1734567890123456789' };
    await putOne(store, key({ path: '/p/kept.jsonl' }));
    await putOne(store, key({ path: '/p/gone.jsonl' }));
    await putOne(store, key({ path: '/p/replaced.jsonl' }));
    // a file an older build wrote (made in a directory of its own, since opening it here would sweep this build's)
    const elsewhere = indexStoreDir(join(root, 'old'));
    const old = new IndexStore({ dir: elsewhere, buildId: 'build-0', platform: 'linux', freeBytes: async () => 100 * 2 ** 30 });
    await old.open();
    await putOne(old, key({ path: '/p/stale.jsonl' }));
    copyFileSync(join(elsewhere, 'build-0', storeFileName(key({ path: '/p/stale.jsonl' }))), join(own(), storeFileName(key({ path: '/p/stale.jsonl' }))));
    writeFileSync(join(own(), `${'1'.repeat(32)}.idx`), 'garbage');
    writeFileSync(join(own(), '.0a1b2c3d.tmp'), 'half a write');
    const probe = async (path: string) => (path === '/p/gone.jsonl' ? null : path === '/p/replaced.jsonl' ? { ...identity, ino: 999 } : identity);
    await store.sweep(probe);
    expect(checkpoints()).toEqual([storeFileName(key({ path: '/p/kept.jsonl' }))]);
    expect(temps()).toEqual([]);
    const causes = reports.flatMap((r) => (r.kind === 'deleted' ? [r.cause] : [])).sort();
    expect(causes).toEqual(['gone', 'replaced', 'stale', 'unreadable']);
    expect(reports).toContainEqual({ kind: 'temp-removed' });
    expect(store.totalBytes).toBe(statSync(join(own(), checkpoints()[0]!)).size);
  });
});

describe('stop (SB-13)', () => {
  it('ends within its bound with a write under way, which then lands nothing and leaves no temp file', async () => {
    const { write, release, underway } = gated();
    const { store } = await opened({ write, stopBoundMs: 100 });
    const put = putOne(store);
    await underway;
    const pending = putOne(store, key({ role: 'events' }));
    const started = Date.now();
    await store.stop();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(await pending).toEqual({ kind: 'refused', reason: 'stopped' });
    release();
    expect(await put).toEqual({ kind: 'refused', reason: 'fence' });
    expect(files()).toEqual([]);
    expect(await putOne(store)).toEqual({ kind: 'refused', reason: 'stopped' });
  });
});

describe('one directory per build (SB-11a)', () => {
  it('keeps each build apart: a host neither loads nor deletes another build’s files at open', async () => {
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store);
    const { store } = await opened({ buildId: 'build-1' });
    expect(store.lookup(key())).toBeNull();
    expect(await store.read(key())).toBeNull();
    expect(checkpoints('build-0')).toHaveLength(1);
    expect(await old.store.read(key())).not.toBeNull(); // the draining host still loads its own
    expect(await putOne(store)).toMatchObject({ kind: 'written' });
    expect(checkpoints('build-0')).toHaveLength(1);
    expect(checkpoints('build-1')).toHaveLength(1);
  });

  it('names a build’s directory by its identity when that is a safe name, and by a digest of it otherwise', async () => {
    expect(buildDirName('3f9a1c0d2e4b5a69')).toBe('3f9a1c0d2e4b5a69');
    const unsafe = '../../escape';
    expect(buildDirName(unsafe)).toMatch(/^~[0-9a-f]{32}$/);
    const { store } = await opened({ buildId: unsafe });
    await putOne(store);
    expect(readdirSync(dir)).toEqual([buildDirName(unsafe)]);
    expect(checkpoints(buildDirName(unsafe))).toHaveLength(1);
  });

  it('sweeps another build’s directory only once its newest file is older than the handover window', async () => {
    let clock = Date.now();
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store);
    const { store, reports } = await opened({ now: () => clock });
    await store.sweep(async () => ({ dev: 16777230, ino: 4242, birthtimeNs: '1734567890123456789' }));
    expect(checkpoints('build-0')).toHaveLength(1);
    clock += 11 * 60_000;
    await store.sweep(async () => ({ dev: 16777230, ino: 4242, birthtimeNs: '1734567890123456789' }));
    expect(existsSync(own('build-0'))).toBe(false);
    expect(reports).toContainEqual(expect.objectContaining({ kind: 'deleted', cause: 'stale' }));
  });

  it('counts every build’s files against the cap, evicting only its own', async () => {
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store, key({ sessionId: 'theirs' }));
    const one = old.store.totalBytes;
    const { store } = await opened({ capBytes: one * 2 + 10 });
    expect(store.totalBytes).toBe(one);
    await putOne(store, key({ sessionId: 's1' }));
    await putOne(store, key({ sessionId: 's2' }));
    expect(checkpoints('build-0')).toHaveLength(1);
    expect(checkpoints()).toEqual([storeFileName(key({ sessionId: 's2' }))]);
  });

  it('purges a forgotten session under every build', async () => {
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store);
    const { store } = await opened();
    await putOne(store);
    await store.purgeAppSession('app-A', []);
    expect(checkpoints('build-0')).toEqual([]);
    expect(checkpoints('build-1')).toEqual([]);
  });
});

describe('a purge leaves no fragment (SB-15, SB-17)', () => {
  it('removes temp files and unreadable files under every build, and a known checkpoint whose file it can no longer read', async () => {
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store, key({ sessionId: 'other' }), header({ appSessionId: 'app-Z' }));
    const { store } = await opened();
    await putOne(store);
    writeFileSync(join(own(), storeFileName(key())), 'torn'); // the catalog knows it is app-A's
    writeFileSync(join(own(), '.a1.tmp'), 'half');
    writeFileSync(join(own('build-0'), '.b2.tmp'), 'half');
    writeFileSync(join(own('build-0'), `${'3'.repeat(32)}.idx`), 'garbage');
    await store.purgeAppSession('app-A', []);
    expect(files()).toEqual([]);
    expect(files('build-0')).toEqual([storeFileName(key({ sessionId: 'other' }))]);
  });

  it('tries every file, then rejects when one could not be erased, naming no path', async () => {
    const old = await opened({ buildId: 'build-0' });
    await putOne(old.store);
    const { store } = await opened();
    await putOne(store);
    chmodSync(own(), 0o500);
    try {
      const failed = await store.purgeAppSession('app-A', []).then(() => null, (error: unknown) => error);
      expect(failed).toBeInstanceOf(IndexStoreEraseError);
      expect((failed as IndexStoreEraseError).failures).toBe(1);
      expect((failed as Error).message).not.toContain(root);
      expect(checkpoints('build-0')).toEqual([]); // the other build's was still erased
    } finally {
      chmodSync(own(), 0o700);
    }
    expect(checkpoints()).toHaveLength(1);
    await store.purgeAppSession('app-A', []);
    expect(checkpoints()).toEqual([]);
  });

  it('retries an incomplete forget at the next open even while both transcripts still exist', async () => {
    const { store } = await opened();
    await putOne(store);
    await putOne(store, key({ path: '/bound' }), header({ appSessionId: 'app-Z' }));
    const keep = key({ path: '/other' });
    await putOne(store, keep, header({ appSessionId: 'app-Z' }));
    chmodSync(own(), 0o500);
    try {
      await expect(store.purgeAppSession('app-A', ['/bound'])).rejects.toBeInstanceOf(IndexStoreEraseError);
    } finally {
      chmodSync(own(), 0o700);
    }
    await opened();
    expect(checkpoints()).toEqual([storeFileName(keep)]);
    expect(readdirSync(dir)).toEqual(['build-1']); // the retry record is gone too
  });

  it('a file that vanished is a miss, not an error', async () => {
    const { store, reports } = await opened();
    await putOne(store);
    rmSync(join(own(), storeFileName(key())));
    expect(await store.read(key())).toBeNull();
    await store.settled();
    expect(store.lookup(key())).toBeNull();
    expect(reports).toContainEqual({ kind: 'miss', reason: 'vanished' });
    await expect(store.purgeTranscript(PATH)).resolves.toBeUndefined();
    await expect(store.remove(key(), 'check')).resolves.toBeUndefined();
  });
});

describe('queued work and the catalog change only on the queue (SB-17)', () => {
  it('a read that finds the file replaced drops its entry, so the replacement’s E is not refused as unchanged', async () => {
    const { store } = await opened();
    await putOne(store);
    const other = await opened();
    await other.store.put(key(), header({ end: 9500 }), sections(9), other.store.generation(key(), 'app-A'));
    expect(await store.read(key())).toBeNull();
    await store.settled();
    expect(store.lookup(key())).toBeNull();
    expect(await store.put(key(), header({ end: 9500 }), sections(9), store.generation(key(), 'app-A'))).toMatchObject({ kind: 'written' });
    expect(await store.read(key())).not.toBeNull();
  });
});

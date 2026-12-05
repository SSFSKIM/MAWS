// The board's service's copies of files (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §32, Y19, Y20), with their files' writes and the command's fetches scripted: the held copies keep their bound while
// they fill, not only once full; an upload holds its place from its begin until its file is closed; and a write that
// takes fewer bytes than it was handed, or fails, never leaves a gap that is read or staged as whole.
import { mkdtempSync, rmSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHeldCopies, createUploads, HELD_MAX_HANDLES, namelessFile, UPLOADS_MAX, writeAll, type Fetched, type OpenCopy } from './files';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-copies-'));
  dirs.push(dir);
  return dir;
};
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngOf = (bytes: number, fill = 1): Buffer => Buffer.concat([PNG_HEAD, Buffer.alloc(bytes - PNG_HEAD.length, fill)]);

// A promise and the hand that settles it
function gate() {
  let open!: () => void;
  let fail!: (error: Error) => void;
  const shut = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { shut, open, fail };
}

// Real nameless files whose `write` is the test's: `write(real, ...args)` decides what each write does
function scriptedOpen(write: (real: FileHandle, bytes: Uint8Array, offset: number, length: number, position: number) => Promise<{ bytesWritten: number }>): { open: OpenCopy; closed: () => number } {
  let closed = 0;
  const open: OpenCopy = async (dir) => {
    const real = await namelessFile(dir);
    return new Proxy(real, {
      get(target, key) {
        if (key === 'write') return (bytes: Uint8Array, offset: number, length: number, position: number) => write(target, bytes, offset, length, position);
        if (key === 'close') return () => target.close().finally(() => void (closed += 1));
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  };
  return { open, closed: () => closed };
}
const realWrite = (real: FileHandle, bytes: Uint8Array, offset: number, length: number, position: number) => real.write(bytes, offset, length, position);

describe('a write of a copy’s bytes', () => {
  it('asks again for the bytes a write did not take, and fails where one takes none', async () => {
    const written = Buffer.alloc(20);
    const short = { write: async (bytes: Uint8Array, offset: number, length: number, position: number) => {
      const taken = Math.min(length, 3);
      written.set(bytes.subarray(offset, offset + taken), position);
      return { bytesWritten: taken, buffer: bytes };
    } };
    await writeAll(short as unknown as FileHandle, Buffer.from('0123456789'), 5);
    expect(written.subarray(5, 15).toString()).toBe('0123456789');
    const none = { write: async (bytes: Uint8Array) => ({ bytesWritten: 0, buffer: bytes }) };
    await expect(writeAll(none as unknown as FileHandle, Buffer.from('x'), 0)).rejects.toThrow();
  });
});

describe('the held copies', () => {
  // A fetch of 200 bytes of a PNG for any id, each held open `ms`; it counts the fetches under way and checks the bound
  function fetcher(copies: () => { usage(): number } | undefined, max: number, ms = 5) {
    let running = 0;
    let most = 0;
    const asked: string[] = [];
    const fetch = async (id: string, into: FileHandle): Promise<Fetched> => {
      asked.push(id);
      running += 1;
      most = Math.max(most, running);
      expect(copies()!.usage()).toBeLessThanOrEqual(max);
      await sleep(ms);
      await writeAll(into, pngOf(200), 0);
      running -= 1;
      return { ok: true, bytes: 200 };
    };
    return { fetch, most: () => most, asked };
  }

  it('runs at most the bound over a fill’s room of fetches at once, misses past them waiting their turn, and never holds more than the bound', async () => {
    const box: { copies?: ReturnType<typeof createHeldCopies> } = {};
    const at = fetcher(() => box.copies, 1000);
    const copies = (box.copies = createHeldCopies({ dir: tempDir(), idleMs: 60_000, fetch: at.fetch, maxBytes: 1000, reserve: 250 }));
    const pages = await Promise.all(Array.from({ length: 20 }, (_, i) => copies.page(`id${i}`, 0, 8)));
    expect(pages.every((page) => page.ok && Buffer.from(page.content, 'base64').equals(PNG_HEAD))).toBe(true);
    expect(at.most()).toBe(4); // 1000 / 250, and no more
    expect(copies.usage()).toBeLessThanOrEqual(1000);
    copies.stop();
  });

  it('makes room for a fill by dropping the least lately read copies first', async () => {
    const box: { copies?: ReturnType<typeof createHeldCopies> } = {};
    const at = fetcher(() => box.copies, 1000, 0);
    const copies = (box.copies = createHeldCopies({ dir: tempDir(), idleMs: 60_000, fetch: at.fetch, maxBytes: 1000, reserve: 250 }));
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) await copies.page(id, 0, 8); // each fill sets 250 aside: a and b go
    expect(copies.usage()).toBe(800);
    await copies.page('c', 0, 8);
    await copies.page('a', 0, 8);
    expect(at.asked).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'a']); // c still held; a fetched again, d dropped for it
    copies.stop();
  });

  it('answers a miss that waited for room past its bound `failed`, its fetch never run, and runs one let in within it', async () => {
    const run = (waitMs: number, firstMs: number) => {
      const asked: string[] = [];
      const copies = createHeldCopies({
        dir: tempDir(),
        idleMs: 60_000,
        maxBytes: 250,
        reserve: 250, // one fill at a time
        waitMs,
        fetch: async (id, into) => {
          asked.push(id);
          if (id === 'first') await sleep(firstMs);
          await writeAll(into, pngOf(100), 0);
          return { ok: true, bytes: 100 };
        },
      });
      return { copies, asked };
    };
    const late = run(50, 300);
    const lateFirst = late.copies.page('first', 0, 8);
    expect(await late.copies.page('second', 0, 8)).toEqual({ ok: false, why: 'failed' }); // answered at 50 ms, the first still filling
    await lateFirst;
    await sleep(20);
    expect(late.asked).toEqual(['first']); // nothing was run for the read that gave up
    late.copies.stop();

    const inTime = run(500, 50);
    const inTimeFirst = inTime.copies.page('first', 0, 8);
    expect(await inTime.copies.page('second', 0, 8)).toMatchObject({ ok: true, kind: 'image/png' });
    await inTimeFirst;
    expect(inTime.asked).toEqual(['first', 'second']);
    inTime.copies.stop();
  });

  // The B7a review: many small files must not exhaust the daemon's descriptors while the bytes sit far under their bound
  it('holds at most its count of open copies, retained and filling, however few bytes they hold: the least lately read idle one closed for a new fill', async () => {
    expect(HELD_MAX_HANDLES).toBe(64);
    let open = 0;
    let most = 0;
    const counted: OpenCopy = async (dir) => {
      const handle = await namelessFile(dir);
      open += 1;
      most = Math.max(most, open);
      const close = handle.close.bind(handle);
      handle.close = async () => {
        open -= 1;
        return close();
      };
      return handle;
    };
    const asked: string[] = [];
    const copies = createHeldCopies({
      dir: tempDir(),
      idleMs: 60_000,
      maxBytes: 1_000_000, // the bytes are never the bound here
      reserve: 250,
      maxHandles: 3,
      open: counted,
      fetch: async (id, into) => {
        asked.push(id);
        await writeAll(into, pngOf(200), 0);
        return { ok: true, bytes: 200 };
      },
    });
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(await copies.page(id, 0, 8)).toMatchObject({ ok: true });
    await sleep(20); // the closes settle
    expect(most).toBeLessThanOrEqual(3);
    expect(open).toBeLessThanOrEqual(3);
    await copies.page('a', 0, 8);
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'e', 'a']); // a was closed for room, and fetched again
    copies.stop();
  });

  it('answers a miss `failed` past its wait when every open copy is being filled, the count reached, as the byte bound does', async () => {
    const asked: string[] = [];
    const copies = createHeldCopies({
      dir: tempDir(),
      idleMs: 60_000,
      maxBytes: 1_000_000,
      reserve: 250,
      maxHandles: 1,
      waitMs: 50,
      fetch: async (id, into) => {
        asked.push(id);
        if (id === 'first') await sleep(300);
        await writeAll(into, pngOf(100), 0);
        return { ok: true, bytes: 100 };
      },
    });
    const first = copies.page('first', 0, 8);
    expect(await copies.page('second', 0, 8)).toEqual({ ok: false, why: 'failed' });
    await first;
    expect(asked).toEqual(['first']);
    copies.stop();
  });

  it('answers the misses still waiting `failed` when stopped, and fills nothing after', async () => {
    const held = gate();
    let fetches = 0;
    const copies = createHeldCopies({
      dir: tempDir(),
      idleMs: 60_000,
      maxBytes: 500,
      reserve: 250,
      fetch: async (_id, into) => {
        fetches += 1;
        await held.shut;
        await writeAll(into, pngOf(100), 0);
        return { ok: true, bytes: 100 };
      },
    });
    const pages = ['a', 'b', 'c', 'd'].map((id) => copies.page(id, 0, 8));
    await sleep(20);
    expect(fetches).toBe(2);
    copies.stop();
    held.open();
    expect(await Promise.all(pages)).toEqual(Array.from({ length: 4 }, () => ({ ok: false, why: 'failed' })));
    expect(fetches).toBe(2);
  });
});

describe('the uploads', () => {
  it('holds a place from its begin until its file is closed: a drop with a write under way frees it only once the write settles and the file is closed', async () => {
    const write = gate();
    const scripted = scriptedOpen(async (real, ...args) => {
      await write.shut;
      return realWrite(real, ...args);
    });
    const uploads = createUploads({ dir: tempDir(), idleMs: 60_000, open: scripted.open });
    const begun = await Promise.all(Array.from({ length: UPLOADS_MAX }, () => uploads.begin()));
    const first = (begun[0] as { upload: string }).upload;
    const appended = uploads.append(first, Buffer.from('bytes'));
    uploads.drop(first);
    await sleep(20);
    expect(await uploads.begin()).toMatchObject({ ok: false, why: 'busy' });
    write.open();
    await appended;
    await sleep(20);
    expect(scripted.closed()).toBe(1);
    expect(await uploads.begin()).toMatchObject({ ok: true });
    uploads.stop();
  });

  it('frees an idle upload’s place only once its file is closed', async () => {
    const write = gate();
    const scripted = scriptedOpen(async (real, ...args) => {
      await write.shut;
      return realWrite(real, ...args);
    });
    const uploads = createUploads({ dir: tempDir(), idleMs: 40, open: scripted.open });
    const begun = await Promise.all(Array.from({ length: UPLOADS_MAX }, () => uploads.begin()));
    for (const answer of begun.slice(1)) void uploads.append((answer as { upload: string }).upload, Buffer.from('x')); // kept busy, then let go
    void uploads.append((begun[0] as { upload: string }).upload, Buffer.from('bytes'));
    await sleep(100); // every upload idle and dropped, its write still under way
    expect(scripted.closed()).toBe(0);
    expect(await uploads.begin()).toMatchObject({ ok: false, why: 'busy' });
    write.open();
    await sleep(20);
    expect(scripted.closed()).toBe(UPLOADS_MAX);
    expect(await uploads.begin()).toMatchObject({ ok: true });
    uploads.stop();
  });

  it('writes a piece whole where each write takes only some of it', async () => {
    const scripted = scriptedOpen((real, bytes, offset, length, position) => realWrite(real, bytes, offset, Math.min(length, 5), position));
    const uploads = createUploads({ dir: tempDir(), idleMs: 60_000, open: scripted.open });
    const begun = (await uploads.begin()) as { upload: string };
    const piece = Buffer.from(Array.from({ length: 100 }, (_, i) => i));
    expect(await uploads.append(begun.upload, piece)).toEqual({ ok: true });
    expect(await uploads.append(begun.upload, Buffer.from('tail'))).toEqual({ ok: true });
    const taken = (await uploads.take(begun.upload))!;
    expect([taken.bytes, taken.failed]).toEqual([104, false]);
    const read = Buffer.alloc(104);
    await taken.handle.read(read, 0, 104, 0);
    expect(read.equals(Buffer.concat([piece, Buffer.from('tail')]))).toBe(true);
    await taken.close();
  });

  it('takes an upload whose piece’s write fails under the take as failed, and frees its place at its close', async () => {
    const write = gate();
    const scripted = scriptedOpen(async () => {
      await write.shut;
      return { bytesWritten: 0 };
    });
    const uploads = createUploads({ dir: tempDir(), idleMs: 60_000, open: scripted.open });
    const begun = (await uploads.begin()) as { upload: string };
    const appended = uploads.append(begun.upload, Buffer.from('bytes'));
    const taking = uploads.take(begun.upload); // the commit's take, before the write has failed
    write.fail(new Error('the disk is full'));
    const taken = (await taking)!;
    expect(taken.failed).toBe(true);
    expect(await appended).toMatchObject({ ok: false, why: 'failed' });
    await taken.close();
    expect(scripted.closed()).toBe(1);
    const more = await Promise.all(Array.from({ length: UPLOADS_MAX }, () => uploads.begin()));
    expect(more.every((answer) => answer.ok)).toBe(true);
    uploads.stop();
  });
});

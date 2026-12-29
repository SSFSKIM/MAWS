// How a save changes a file (RW9 F3): in place, and whole or not at all.
//
// In place, since the file is more than its bytes: a new file renamed over it would lose its owner, its extended
// attributes and its hard links, turn a link's target into a file of its own, and leave a program that has it open
// looking at the old one. What renaming gives is that nobody ever finds half a file. Here a journal gives that: before
// the file is touched, its old bytes and its new ones are on the disk in MAWS's own folder. A write that fails puts the
// old bytes back; one cut off by the end of this process or of the machine is finished when the host starts again
// (`recover`), and only where the file is provably what that write left. Until then the half file stands.
//
// Another program's write between the compare and ours is looked for as late as it can be: the file is read once more and
// written in one turn of this thread, with nothing awaited in between. What is left is the time from the end of that read
// to the start of the write, and no system call closes it (a lock would bind only a program that takes it).
import { createHash, randomUUID } from 'node:crypto';
import fs, { type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { open, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

const NAME = /^[0-9a-f-]{36}\.save$/;
/** Pages are written whole, so what a cut write left is, block by block, the old bytes or the new ones. */
const BLOCK = 512;
/** How long a start, or a read that comes before it, waits for a disk that doesn't answer. */
const RECOVER_WAIT_MS = 5_000;
/** An entry whose file someone else has written since is of no use, and holds a file's bytes. */
const LEFT_MS = 7 * 24 * 60 * 60 * 1000;
/** `open` without a link on the way or a file made; the numbers of the platform. */
const FLAGS = fs.constants.O_RDWR | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW;

type Head = { path: string; dev: string; ino: string; was: number; now: number; sum: string };
export type Saved = { status: 'ok' } | { status: 'changed' } | { status: 'displaced' };
export interface InPlace {
  /**
   * `bytes` in place of `was`, the whole content read through `handle`. `changed`: the file no longer held `was`, and
   * nothing was written. `displaced`: the path stopped leading to the file while it was written (`here`), and it holds
   * what it held.
   */
  write(file: { handle: FileHandle; stat: BigIntStats; real: string }, was: Buffer, bytes: Buffer, here: () => Promise<boolean>): Promise<Saved>;
  /** Settles when what a cut write left has been mended, or a disk has kept it waiting too long. */
  recovered(): Promise<void>;
}

const sumOf = (was: Buffer, now: Buffer) => createHash('sha256').update(was).update(now).digest('hex');

/** The whole of `fd`, or null when it isn't `size` bytes. */
function readAll(fd: number, size: number): Buffer | null {
  if (fs.fstatSync(fd).size !== size) return null;
  const buffer = Buffer.allocUnsafe(size + 1); // one more, so a file that grew meanwhile is told
  let read = 0;
  for (let got = -1; got !== 0 && read < buffer.length; read += got) got = fs.readSync(fd, buffer, read, buffer.length - read, read);
  return read === size ? buffer.subarray(0, size) : null;
}

/** Every byte, then the length: a reader never finds the file empty, and one that is cut off here is found by its blocks. */
function put(fd: number, bytes: Buffer, over: number): void {
  for (let written = 0; written < bytes.length; ) written += fs.writeSync(fd, bytes, written, bytes.length - written, written);
  if (over > bytes.length) fs.ftruncateSync(fd, bytes.length);
}

/**
 * Whether `found` is what a write of `now` over `was` can leave: each block as it was, or as it was to be. Past the old
 * end nothing was, which reads as zeros; past the new end the old bytes stand until the length is set.
 */
export function tornFrom(found: Buffer, was: Buffer, now: Buffer): boolean {
  if (found.length < Math.min(was.length, now.length) || found.length > Math.max(was.length, now.length)) return false;
  for (let from = 0; from < found.length; from += BLOCK) {
    const block = found.subarray(from, from + BLOCK);
    const old = Buffer.alloc(block.length);
    was.subarray(from).copy(old);
    if (block.equals(old)) continue;
    now.subarray(from).copy(old);
    if (!block.equals(old)) return false;
  }
  return true;
}

/** `dir`: where the journal is kept; absent, a cut write isn't mended (a suite's). `log` is told no path. */
export function createInPlace({ dir, log = () => {}, at = async () => {} }: { dir?: string; log?: (line: string) => void; at?: (point: 'before-write' | 'after-write', path: string) => Promise<void> }): InPlace {
  async function begin(head: Head, was: Buffer, now: Buffer): Promise<() => Promise<void>> {
    if (dir === undefined) return async () => {};
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, `${randomUUID()}.save`);
    const entry = await open(path, 'wx', 0o600);
    try {
      await entry.writeFile(Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), was, now]));
      await entry.sync();
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    } finally {
      await entry.close();
    }
    const folder = await open(dir, 'r');
    await folder.sync().catch(() => {}).finally(() => folder.close()); // its name, on the disk too
    return () => rm(path, { force: true });
  }

  async function recover(): Promise<void> {
    if (dir === undefined) return;
    const names = (await readdir(dir).catch(() => [])).filter((name) => NAME.test(name));
    for (const name of names) {
      const path = join(dir, name);
      const settled = await mend(path).catch((error: unknown) => {
        log(`a save cut off earlier could not be looked at: ${(error as NodeJS.ErrnoException).code ?? 'error'}`);
        return false;
      });
      const old = await fs.promises.stat(path).then(({ mtimeMs }) => Date.now() - mtimeMs > LEFT_MS, () => false);
      if (settled || old) await rm(path, { force: true });
    }
  }

  /** Whether the entry is done with. */
  async function mend(path: string): Promise<boolean> {
    const entry = await readFile(path);
    const line = entry.indexOf(0x0a);
    let head: Head;
    try {
      head = JSON.parse(entry.subarray(0, line).toString('utf8')) as Head;
    } catch {
      return true; // cut while it was written: the file wasn't touched yet
    }
    const [was, now] = [entry.subarray(line + 1, line + 1 + head.was), entry.subarray(line + 1 + head.was)];
    if (now.length !== head.now || sumOf(was, now) !== head.sum) return true;
    const handle = await open(head.path, FLAGS).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'ELOOP') return null;
      throw error;
    });
    if (handle === null) return true; // gone, or something else by now
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || String(stat.dev) !== head.dev || String(stat.ino) !== head.ino) return true;
      const found = readAll(handle.fd, Number(stat.size));
      if (found === null) return false;
      if (found.equals(now) || found.equals(was)) return true;
      if (!tornFrom(found, was, now)) {
        log('a file whose save was cut off has been written by another program since; it is left as it is');
        return false;
      }
      put(handle.fd, now, found.length);
      await handle.sync();
      log('a save cut off earlier was finished');
      return true;
    } finally {
      await handle.close();
    }
  }

  let mended: Promise<void> | undefined;
  const recovered = () => (mended ??= Promise.race([recover().catch(() => {}), new Promise<void>((done) => setTimeout(done, RECOVER_WAIT_MS).unref())]));

  return {
    recovered,
    async write({ handle, stat, real }, was, bytes, here) {
      const done = await begin({ path: real, dev: String(stat.dev), ino: String(stat.ino), was: was.length, now: bytes.length, sum: sumOf(was, bytes) }, was, bytes);
      let undone = true; // whether the file holds what it held, or what it was to hold: then the journal is done with
      const restore = async () => {
        undone = false;
        put(handle.fd, was, fs.fstatSync(handle.fd).size);
        await handle.sync();
        undone = true;
      };
      try {
        await at('before-write', real);
        if (!(await here())) return { status: 'displaced' };
        const now = fs.lstatSync(real, { bigint: true, throwIfNoEntry: false });
        if (now === undefined || now.dev !== stat.dev || now.ino !== stat.ino) return { status: 'displaced' };
        if (readAll(handle.fd, was.length)?.equals(was) !== true) return { status: 'changed' };
        try {
          put(handle.fd, bytes, was.length);
          await handle.sync();
        } catch (error) {
          await restore();
          throw error;
        }
        await at('after-write', real);
        if (await here()) return { status: 'ok' };
        // Moved away, or renamed over: ours is in a file the path doesn't name, which may be another program's copy
        if (readAll(handle.fd, bytes.length)?.equals(bytes) === true) await restore();
        return { status: 'displaced' };
      } finally {
        if (undone) await done().catch(() => {});
      }
    },
  };
}

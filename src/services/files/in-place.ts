// How a save changes a file (RW9 F3): in place, and whole or not at all.
//
// In place, since the file is more than its bytes: a new file renamed over it would lose its owner, its extended
// attributes and its hard links, turn a link's target into a file of its own, and leave a program that has it open
// looking at the old one. What renaming gives is that nobody ever finds half a file. Here a journal gives that: before
// the file is touched, its old bytes and its new ones are on the disk in MAWS's own folder, for this user alone. A write
// that fails puts the old bytes back; one cut off by the end of this process or of the machine is finished when the host
// starts again, before anyone is shown the file, and only where the file is exactly what that write can leave. What it
// came to is told to who asks about the save (`ended`), so that is what stands on the disk. Until that start the half
// file stands. A file another program has written since is left alone, and what was kept of it is removed.
//
// Another program's write between the compare and ours is looked for as late as it can be: the file is read once more and
// written in one turn of this thread, with nothing awaited in between. What is left is the time from the end of that read
// to the start of the write, and no system call closes it (a lock would bind only a program that takes it).
import { createHash, randomUUID } from 'node:crypto';
import fs, { type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** An entry: `.save` is to be finished with the new bytes, `.back` with the old ones. */
const NAME = /^[0-9a-f-]{36}\.(save|back)$/;
/** Pages are written whole, so what a cut write left is, block by block, the old bytes or the new ones. */
const BLOCK = 512;
/** A cut write's file was last changed as it was written, right after its entry (`touch`): by more than this, someone else wrote it. */
const WRITTEN_WITHIN_MS = 5_000;
/** Said in place of the text of a file that holds half of a save. */
export const HALF_SAVED = 'A save of this file was cut off partway, and the file can’t be put right yet. It is tried again each time the file is opened.';
/** An entry whose file can't be looked at (its disk is away) is kept so long, and no longer: it holds a file's bytes. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** `open` without a link at the end or a file made. */
const FLAGS = fs.constants.O_RDWR | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW;

type Head = { path: string; dev: string; ino: string; was: number; now: number; sum: string; op?: string };
/** `torn`: its file is known to hold half of it, and couldn't be mended yet. */
type Entry = { path: string; real: string; kept: number; torn?: true };
export type Saved = { status: 'ok' } | { status: 'changed' } | { status: 'displaced' };
/** What a save cut off earlier came to: the file holds its text, or what it held before. */
export type Ending = { op: string; saved: boolean; hash: string };
export interface InPlace {
  /**
   * `bytes` in place of `was`, the whole content read through `handle`. `changed`: the file no longer held `was`, and
   * nothing was written. `displaced`: the path stopped leading to the file while it was written (`here`), and it holds
   * what it held.
   */
  write(file: { handle: FileHandle; stat: BigIntStats; real: string }, was: Buffer, bytes: Buffer, here: () => Promise<boolean>, op?: string): Promise<Saved>;
  /** Before the file at `real` is opened: settles once what a cut write left in it is mended. Rejects while the file is known to be half written and can't be. */
  ready(real: string): Promise<void>;
  dispose(): void;
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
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
 * Whether `found` is what a write of `now` over `was` can leave: each block as it was, or as it was to be, or the one in
 * which it stopped, new up to there. Past the old end nothing was, which reads as zeros; past the new end the old bytes
 * stand until the length is set. `back`: also what putting `was` back over that can leave, where any byte is either's.
 */
export function tornFrom(found: Buffer, was: Buffer, now: Buffer, back = false): boolean {
  if (found.length < Math.min(was.length, now.length) || found.length > Math.max(was.length, now.length)) return false;
  for (let from = 0; from < found.length; from += BLOCK) {
    const block = found.subarray(from, from + BLOCK);
    const old = Buffer.alloc(block.length);
    was.subarray(from).copy(old);
    if (block.equals(old)) continue;
    const fresh = Buffer.from(old);
    now.subarray(from).copy(fresh);
    if (back && block.every((byte, i) => byte === old[i] || byte === fresh[i])) continue;
    let same = 0;
    while (same < block.length && block[same] === fresh[same]) same += 1;
    if (!block.subarray(same).equals(old.subarray(same))) return false;
  }
  return true;
}

export interface InPlaceOptions {
  /** Where the journal is kept: read by no session's tools, indexed and backed up by nothing. Absent, a cut write isn't mended (a suite's). */
  dir?: string;
  /** Told no path. */
  log?(line: string): void;
  ended?(ending: Ending): void;
  at?(point: 'before-write' | 'after-write', path: string): Promise<void>;
}

export function createInPlace({ dir, log = () => {}, ended = () => {}, at = async () => {} }: InPlaceOptions): InPlace {
  const held = new Map<string, Entry[]>(); // by the file's path: what is still to be mended
  const mending = new Map<string, Promise<void>>();
  const timers = new Set<NodeJS.Timeout>();

  async function begin(head: Head, was: Buffer, now: Buffer): Promise<Entry | null> {
    if (dir === undefined) return null;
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
    return { path, real: head.path, kept: Date.now() };
  }

  /** The entry is dated just before its file is written, by a save or by what puts one right: a wait since it was made, or a start cut off too, is no one else's write. */
  function touch(entry: Entry): void {
    const now = new Date();
    fs.utimesSync(entry.path, now, now);
  }

  /** The entries the last run left, each file's mended side by side. */
  async function recover(): Promise<void> {
    if (dir === undefined) return;
    const names = (await readdir(dir).catch(() => [])).filter((name) => NAME.test(name));
    for (const name of names) {
      const path = join(dir, name);
      const [entry, stat] = await Promise.all([readEntry(path), fs.promises.stat(path).catch(() => null)]);
      if (entry === null || stat === null) await rm(path, { force: true }); // cut while it was written: its file wasn't touched yet
      else hold({ path, real: entry.head.path, kept: stat.mtimeMs });
    }
    for (const real of held.keys()) void mendAll(real);
  }

  function hold(entry: Entry): void {
    held.set(entry.real, [...(held.get(entry.real) ?? []), entry]);
    const timer = setTimeout(() => {
      timers.delete(timer);
      void drop(entry);
    }, Math.max(0, entry.kept + KEPT_MS - Date.now()));
    timer.unref();
    timers.add(timer);
  }

  async function drop(entry: Entry): Promise<void> {
    const left = (held.get(entry.real) ?? []).filter((one) => one !== entry);
    if (left.length > 0) held.set(entry.real, left);
    else held.delete(entry.real);
    await rm(entry.path, { force: true });
  }

  function mendAll(real: string): Promise<void> {
    const under = mending.get(real);
    if (under !== undefined) return under;
    const run = (async () => {
      for (const entry of held.get(real) ?? []) {
        const done = await mend(entry).catch((error: unknown) => {
          log(`a save cut off earlier can’t be looked at yet: ${(error as NodeJS.ErrnoException).code ?? 'error'}`);
          return false;
        });
        if (done) await drop(entry).catch(() => {});
      }
    })().finally(() => mending.delete(real));
    mending.set(real, run);
    return run;
  }

  /** Whether the entry is done with. */
  async function mend(entry: Entry): Promise<boolean> {
    const { path, kept } = entry;
    const read = await readEntry(path);
    if (read === null) return true;
    const { head, was, now } = read;
    const handle = await open(head.path, FLAGS).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ELOOP') return null; // something else by now
      throw error; // not there: moved, or its disk is
    });
    if (handle === null) return true;
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || String(stat.dev) !== head.dev || String(stat.ino) !== head.ino) return true;
      const size = Number(stat.size);
      // another program's by its length alone, however long it has become since: not read
      const found = size < Math.min(head.was, head.now) || size > Math.max(head.was, head.now) ? undefined : readAll(handle.fd, size);
      if (found === null) return false; // it is being written
      const goal = path.endsWith('.back') ? was : now;
      const told = (saved: boolean) => head.op !== undefined && ended({ op: head.op, saved, hash: hashOf(saved ? now : was) });
      // told as failed, a save that is all there is still to go back
      if (found !== undefined && (found.equals(goal) || found.equals(was))) {
        told(goal === now && found.equals(now));
      } else if (found !== undefined && (entry.torn === true || Math.abs(Number(stat.mtimeMs) - kept) < WRITTEN_WITHIN_MS) && tornFrom(found, was, now, goal === was)) {
        entry.torn = true; // until the rest is on the disk
        touch(entry);
        put(handle.fd, goal, found.length);
        await handle.sync();
        told(goal === now);
        log('a save cut off earlier was finished');
      } else log('a file whose save was cut off has been written by another program since: it is left as it is');
      return true;
    } finally {
      await handle.close();
    }
  }

  const listed = recover().catch(() => {});

  return {
    async ready(real) {
      await listed;
      if (!held.has(real)) return;
      await mendAll(real);
      if (held.get(real)?.some((entry) => entry.torn)) throw new Error(HALF_SAVED);
    },
    dispose() {
      for (const timer of timers) clearTimeout(timer);
    },
    async write({ handle, stat, real }, was, bytes, here, op) {
      const entry = await begin({ path: real, dev: String(stat.dev), ino: String(stat.ino), was: was.length, now: bytes.length, sum: sumOf(was, bytes), ...(op !== undefined && { op }) }, was, bytes);
      let whole = true; // whether the file holds what it held or what it was to hold: then the entry is done with
      const restore = async () => {
        whole = false;
        if (entry !== null) {
          // the save is told as failed from here on, so a start that finds this goes back too
          const back = entry.path.replace(/save$/, 'back');
          await rename(entry.path, back);
          entry.path = back;
        }
        if (entry !== null) touch(entry);
        // looked at again, with nothing awaited before the bytes go: what another program wrote meanwhile is not undone
        const { size } = fs.fstatSync(handle.fd);
        const found = size > Math.max(was.length, bytes.length) ? null : readAll(handle.fd, size);
        if (found !== null && tornFrom(found, was, bytes)) {
          if (entry !== null) entry.torn = true;
          put(handle.fd, was, size);
          await handle.sync();
        }
        whole = true;
      };
      try {
        await at('before-write', real);
        if (!(await here())) return { status: 'displaced' };
        if (entry !== null) touch(entry);
        const now = fs.lstatSync(real, { bigint: true, throwIfNoEntry: false });
        if (now === undefined || now.dev !== stat.dev || now.ino !== stat.ino) return { status: 'displaced' };
        if (readAll(handle.fd, was.length)?.equals(was) !== true) return { status: 'changed' };
        try {
          put(handle.fd, bytes, was.length);
          await handle.sync();
        } catch (error) {
          await restore().catch(() => {});
          throw error;
        }
        await at('after-write', real);
        if (await here()) return { status: 'ok' };
        // Moved away, or renamed over: ours is in a file the path doesn't name, which may be another program's copy
        if (readAll(handle.fd, bytes.length)?.equals(bytes) === true) await restore();
        return { status: 'displaced' };
      } finally {
        if (entry !== null && whole) await rm(entry.path, { force: true }).catch(() => {});
        else if (entry !== null) hold(entry); // tried again when the file is next asked for
      }
    },
  };
}

async function readEntry(path: string): Promise<{ head: Head; was: Buffer; now: Buffer } | null> {
  const entry = await readFile(path);
  const line = entry.indexOf(0x0a);
  try {
    const head = JSON.parse(entry.subarray(0, line).toString('utf8')) as Head;
    const [was, now] = [entry.subarray(line + 1, line + 1 + head.was), entry.subarray(line + 1 + head.was)];
    return now.length === head.now && sumOf(was, now) === head.sum ? { head, was, now } : null;
  } catch {
    return null;
  }
}

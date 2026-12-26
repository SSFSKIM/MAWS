// The board's service's own copies of files (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §32, Y19 and Y20). Two tables, each of nameless files: created in the daemon's own directory, owner-only, and their
// names removed at once, as main's frame copies are (src/main/file-frames/index.ts), so nothing else can open them and
// they go when they are closed. An upload's bytes go to `sminos task stage`, run by the service.
//
// Since 2026-12-25 a file is first opened where sminos keeps it (`stored`), at the place its published set names
// (`tasks/files/<id>.<extension>`, never changed once written), and held as that open file: no copy, no command. Until
// then every picture and video waited for a run of `sminos task file`, whose start alone took four to twelve seconds on
// the owner's loaded Mac, and a large video never came. The command is still asked for a file not found there.
//
// - Held copies (Y19): a file's bytes as the command printed them, its kind read from those bytes (never from a record or
//   a name), pages answered from the copy. The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-
//   linked-files.md §51, N18, N19): a linked copy is held in the same table, since `sminos task file` prints either by its
//   id; its kind is one of the nine (@shared/attached-files/linked), text judged from the whole of its bytes, and a copy
//   past its kind's bound is held by neither. Which kinds a caller is answered is the caller's: a file's read takes the
//   seven alone. One run of the command a file while it is held; a copy idle `idleMs` (two
//   minutes) is dropped. The bound is kept while copies fill, not only once they are full: a fill sets aside the most a
//   file may hold (VIDEO_MAX) before its file is opened, so the copies held and the room set aside are at most
//   HELD_MAX_BYTES together (at most HELD_MAX_BYTES / VIDEO_MAX fills at once), and a miss with no room waits. The open
//   files are bounded beside the bytes: the copies held and filling are at most HELD_MAX_HANDLES. Room is made by
//   dropping the least lately read copy no page is being read from.
// - Uploads (Y20): bytes a surface hands piece by piece before they are staged. An upload holds one of UPLOADS_MAX places
//   from its begin until its file is closed, after its commit or its drop; one idle `idleMs` (ten minutes) is dropped;
//   one past VIDEO_MAX is refused and dropped. A piece whose write failed marks its upload failed, and its commit then
//   starts nothing.
import { randomBytes } from 'node:crypto';
import { mkdir, open, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, kindOfBytes, VIDEO_MAX } from '@shared/attached-files/kinds';
import { LINKED_MAX, linkedBoundOf, textJudge, type LinkedKind } from '@shared/attached-files/linked';
import type { BoardLinkedRead, BoardStageRefusal } from '@shared/task-board/model';
import { BOARD_TIMING } from './timing';

/**
 * How long a held copy and an open upload are kept with nothing asked of them, and how long a file read may wait for room
 * to fill before it is given up, well inside the wire's bound for `taskBoard.file` (COMMAND_BUDGETS_MS).
 */
export const FILE_TIMING = { heldIdleMs: 2 * 60_000, uploadIdleMs: 10 * 60_000, fillWaitMs: BOARD_TIMING.fileMs } as const;

/** The daemon's directory, under its profile, that holds a nameless file's name for the instant it is made. */
export const TASK_BOARD_COPIES = 'task-board-copies';
/** The most bytes the held copies take together. */
export const HELD_MAX_BYTES = 256 * 1024 * 1024;
/**
 * The most copies held and filling at once, each an open file of the daemon's: many small files would otherwise keep a
 * descriptor each for two minutes while their bytes sit far under HELD_MAX_BYTES. 64 is a card's 12 frames several
 * times over, beside the far larger number the daemon may open for everything else.
 */
export const HELD_MAX_HANDLES = 64;
/** The most uploads open at once. */
export const UPLOADS_MAX = 4;

/** A file created exclusively, owner-only, in `dir`, and its name removed at once. */
export async function namelessFile(dir: string): Promise<FileHandle> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const named = join(dir, randomBytes(16).toString('hex'));
  const handle = await open(named, 'wx+', 0o600);
  try {
    await unlink(named);
  } catch (error) {
    await handle.close();
    throw error;
  }
  return handle;
}

const closing = (handle: FileHandle): void => void handle.close().catch(() => {});

/** Opens a file for a copy or an upload: namelessFile, or the tests' stand-in for one. */
export type OpenCopy = (dir: string) => Promise<FileHandle>;

/** `bytes` written whole at `at`: a write may take fewer bytes than it was handed, so it is asked again for the rest. */
export async function writeAll(handle: Pick<FileHandle, 'write'>, bytes: Uint8Array, at: number): Promise<void> {
  for (let done = 0; done < bytes.length; ) {
    const { bytesWritten } = await handle.write(bytes, done, bytes.length - done, at + done);
    if (bytesWritten <= 0) throw new Error('a write took no bytes');
    done += bytesWritten;
  }
}

// `into` filled from `at` as far as the file goes; answers how many bytes were read
async function readFull(handle: Pick<FileHandle, 'read'>, into: Buffer, at: number): Promise<number> {
  let done = 0;
  while (done < into.length) {
    const { bytesRead } = await handle.read(into, done, into.length - done, at + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done;
}

/** What filling a copy came to: the bytes written, or why there are none. */
export type Fetched = { ok: true; bytes: number } | { ok: false; why: 'gone' | 'failed' };

export interface HeldCopies {
  /** A page of the file or linked copy `id`, run for once while it is held: `length` bytes from `offset` (fewer at its end). */
  page(id: string, offset: number, length: number): Promise<BoardLinkedRead>;
  /** The bytes the copies hold and the room set aside for the fills under way, which never passes the bound. */
  usage(): number;
  stop(): void;
}

type Held = { handle: FileHandle; kind: LinkedKind; bytes: number; copied: boolean; used: number; reading: number; idle?: NodeJS.Timeout };

/**
 * The kind of the `bytes` bytes a copy's file holds, read from them as a linked copy's is (§48's `linked_kind`): one of
 * the seven by the first bytes; else, within LINKED_MAX, text where the whole is UTF-8 with no NUL, read a page at a time;
 * else other. Null where they pass their kind's bound.
 */
async function kindOfCopy(handle: Pick<FileHandle, 'read'>, bytes: number): Promise<LinkedKind | null> {
  const head = Buffer.alloc(Math.min(ATTACHED_HEAD_BYTES, bytes));
  await readFull(handle, head, 0);
  const signed = kindOfBytes(head);
  if (signed !== null) return bytes > linkedBoundOf(signed) ? null : signed;
  if (bytes > LINKED_MAX) return null;
  const judge = textJudge();
  const page = Buffer.alloc(Math.min(ATTACHED_PAGE_BYTES, bytes));
  for (let at = 0; at < bytes; ) {
    const read = await readFull(handle, page, at);
    if (read === 0) throw new Error('the copy ended before its size');
    judge.push(page.subarray(0, read));
    at += read;
  }
  return judge.done() ? 'text/plain' : 'application/octet-stream';
}

export function createHeldCopies(deps: {
  dir: string;
  idleMs: number;
  waitMs?: number; // how long a fill may wait for room before it is answered `failed`, nothing started: FILE_TIMING.fillWaitMs
  /** Writes the file's bytes into `into`, at most `reserve` of them. */
  fetch(id: string, into: FileHandle): Promise<Fetched>;
  /** The file opened where sminos keeps it; null where it is not found there. */
  stored?(id: string): Promise<FileHandle | null>;
  now?: () => number;
  open?: OpenCopy;
  maxBytes?: number; // the tests' seam: HELD_MAX_BYTES
  maxHandles?: number; // the tests' seam: HELD_MAX_HANDLES
  reserve?: number; // the tests' seam: what one fill sets aside, VIDEO_MAX
}): HeldCopies {
  const now = deps.now ?? Date.now;
  const openCopy = deps.open ?? namelessFile;
  const maxBytes = deps.maxBytes ?? HELD_MAX_BYTES;
  const maxHandles = deps.maxHandles ?? HELD_MAX_HANDLES;
  const reserve = deps.reserve ?? VIDEO_MAX;
  const failed: BoardLinkedRead = { ok: false, why: 'failed' };
  const held = new Map<string, Held>();
  const fetching = new Map<string, Promise<Held | BoardLinkedRead>>();
  let filling = 0; // fills under way, each with `reserve` bytes set aside
  const waitMs = deps.waitMs ?? FILE_TIMING.fillWaitMs;
  const waiting: { start(started: boolean): void; expiry: NodeJS.Timeout }[] = []; // fills waiting for room, oldest first
  let stopped = false;

  const heldBytes = (): number => [...held.values()].reduce((sum, copy) => sum + (copy.copied ? copy.bytes : 0), 0);
  const usage = (): number => heldBytes() + filling * reserve;
  // room for one more fill: its bytes set aside, and one more open file, within both bounds
  const room = (): boolean => heldBytes() + (filling + 1) * reserve <= maxBytes && held.size + filling + 1 <= maxHandles;
  const drop = (id: string): void => {
    const copy = held.get(id);
    if (copy === undefined) return;
    held.delete(id);
    clearTimeout(copy.idle);
    closing(copy.handle);
  };
  const touch = (id: string, copy: Held): void => {
    copy.used = now();
    clearTimeout(copy.idle);
    copy.idle = setTimeout(() => (copy.reading > 0 ? touch(id, copy) : drop(id)), deps.idleMs);
    copy.idle.unref();
  };
  // Starts the waiting fills there is room for, room made by dropping the least lately read copies no page is being read
  // from. A copy being read is never closed under its read; a fill that finds no room waits until a read or a fill ends
  const pump = (): void => {
    while (waiting.length > 0 && !stopped) {
      for (const [id, copy] of [...held.entries()].sort(([, a], [, b]) => a.used - b.used)) {
        if (room()) break;
        if (copy.reading === 0) drop(id);
      }
      if (!room()) return;
      filling += 1;
      const next = waiting.shift()!;
      clearTimeout(next.expiry);
      next.start(true);
    }
  };
  const unpin = (copy: Held): void => {
    copy.reading -= 1;
    pump();
  };

  // Held for the reads that asked for it: each pins it as it resumes, and this pin goes once they all have
  const keep = (id: string, file: Pick<Held, 'handle' | 'kind' | 'bytes' | 'copied'>): Held => {
    const kept: Held = { ...file, used: now(), reading: 1 };
    held.set(id, kept);
    touch(id, kept);
    setImmediate(() => unpin(kept));
    return kept;
  };

  // The file as sminos keeps it, or null where the command is to be asked for it. It takes one open file and no bytes
  async function inPlace(id: string): Promise<Held | BoardLinkedRead | null> {
    const handle = (await deps.stored?.(id).catch(() => null)) ?? null;
    if (handle === null) return null;
    let kept = false;
    try {
      const { size } = await handle.stat();
      const kind = await kindOfCopy(handle, size);
      if (kind === null) return { ok: false, why: 'gone' }; // past its kind's bound
      if (stopped) return failed;
      for (const [other, copy] of [...held.entries()].sort(([, a], [, b]) => a.used - b.used)) {
        if (held.size + filling < maxHandles) break;
        if (copy.reading === 0) drop(other);
      }
      if (held.size + filling >= maxHandles) return failed; // each open one is being read from this moment
      kept = true;
      return keep(id, { handle, kind, bytes: size, copied: false });
    } catch {
      return null;
    } finally {
      if (!kept) closing(handle);
    }
  }

  async function fill(id: string): Promise<Held | BoardLinkedRead> {
    const placed = await inPlace(id);
    if (placed !== null) return placed;
    // A fill that waits past `waitMs` is answered `failed` and starts nothing: its caller has stopped waiting for it
    const started = new Promise<boolean>((resolve) => {
      const waiter = {
        start: resolve,
        expiry: setTimeout(() => {
          waiting.splice(waiting.indexOf(waiter), 1);
          resolve(false);
        }, waitMs),
      };
      waiter.expiry.unref();
      waiting.push(waiter);
    });
    pump();
    if (!(await started)) return failed;
    let handle: FileHandle | undefined;
    let kept: Held | undefined;
    try {
      if (stopped) return failed;
      handle = await openCopy(deps.dir);
      const fetched = await deps.fetch(id, handle);
      if (!fetched.ok) return fetched;
      if (fetched.bytes > reserve) return { ok: false, why: 'gone' }; // more than any kind's bound
      const kind = await kindOfCopy(handle, fetched.bytes);
      if (kind === null) return { ok: false, why: 'gone' }; // past its kind's bound
      if (stopped) return failed;
      return (kept = keep(id, { handle, kind, bytes: fetched.bytes, copied: true })); // its reserve becomes its bytes, never more
    } catch {
      return failed;
    } finally {
      if (kept === undefined && handle !== undefined) await handle.close().catch(() => {}); // its bytes gone before its room is
      filling -= 1;
      pump();
    }
  }

  return {
    async page(id, offset, length) {
      if (stopped) return failed;
      let copy = held.get(id);
      if (copy === undefined) {
        let filled = fetching.get(id);
        if (filled === undefined) {
          filled = fill(id).finally(() => fetching.delete(id));
          fetching.set(id, filled);
        }
        const answer = await filled;
        if ('ok' in answer) return answer;
        copy = answer;
      }
      copy.reading += 1;
      touch(id, copy);
      try {
        const from = Math.min(offset, copy.bytes);
        const page = Buffer.alloc(Math.min(length, ATTACHED_PAGE_BYTES, copy.bytes - from));
        const read = await readFull(copy.handle, page, from);
        return { ok: true, kind: copy.kind, bytes: copy.bytes, content: page.subarray(0, read).toString('base64') };
      } catch {
        if (held.get(id) === copy) drop(id); // closed under the read by a stop, or its file failed: asked again, it is run for again
        return failed;
      } finally {
        unpin(copy);
      }
    },
    usage,
    stop() {
      stopped = true;
      for (const next of waiting.splice(0)) {
        clearTimeout(next.expiry);
        next.start(false);
      }
      for (const id of [...held.keys()]) drop(id);
    },
  };
}

/**
 * An upload taken for its commit: its file, written whole unless a piece's write failed (`failed`), and how many bytes
 * it holds. Its place is held until `close`, which the caller runs once the command is done with the file.
 */
export type Taken = { handle: FileHandle; bytes: number; failed: boolean; close(): Promise<void> };

export interface Uploads {
  begin(): Promise<{ ok: true; upload: string } | BoardStageRefusal>;
  /** One piece after the last; past VIDEO_MAX the upload is refused and dropped; a write that failed drops it too. */
  append(upload: string, piece: Uint8Array): Promise<{ ok: true } | BoardStageRefusal>;
  /** The upload out of the table, once its pieces' writes are settled; null where none is open. */
  take(upload: string): Promise<Taken | null>;
  drop(upload: string): void;
  stop(): void;
}

type Open = { handle: FileHandle; bytes: number; writing: Promise<void>; failed: boolean; idle: NodeJS.Timeout };

// Each a sentence a card can show, holding no path.
export const UPLOAD_WORDS = {
  busy: 'Too many files are being attached at once; try again.',
  gone: 'The file being attached is no longer held; attach it again.',
  tooLarge: 'The file is larger than the board takes.',
  failed: 'The file could not be attached; try again.',
} as const;

export function createUploads(deps: { dir: string; idleMs: number; open?: OpenCopy }): Uploads {
  const openCopy = deps.open ?? namelessFile;
  const table = new Map<string, Open>();
  let places = 0; // uploads begun whose file is not yet closed
  let stopped = false;

  const free = async (handle: FileHandle): Promise<void> => {
    await handle.close().catch(() => {});
    places -= 1;
  };
  const drop = (upload: string): void => {
    const at = table.get(upload);
    if (at === undefined) return;
    table.delete(upload);
    clearTimeout(at.idle);
    void at.writing.then(() => free(at.handle)); // the place is free once the file is closed, its writes settled first
  };
  const idle = (upload: string): NodeJS.Timeout => {
    const timer = setTimeout(() => drop(upload), deps.idleMs);
    timer.unref();
    return timer;
  };
  const refusal = (why: 'busy' | 'gone' | 'failed', message: string): BoardStageRefusal => ({ ok: false, why, message });

  return {
    async begin() {
      if (stopped) return refusal('failed', UPLOAD_WORDS.failed);
      if (places >= UPLOADS_MAX) return refusal('busy', UPLOAD_WORDS.busy);
      places += 1; // held from here, while its file is made
      let handle: FileHandle;
      try {
        handle = await openCopy(deps.dir);
      } catch {
        places -= 1;
        return refusal('failed', UPLOAD_WORDS.failed);
      }
      if (stopped) {
        await free(handle);
        return refusal('failed', UPLOAD_WORDS.failed);
      }
      const upload = randomBytes(16).toString('base64url');
      table.set(upload, { handle, bytes: 0, writing: Promise.resolve(), failed: false, idle: idle(upload) });
      return { ok: true, upload };
    },

    async append(upload, piece) {
      const at = table.get(upload);
      if (at === undefined) return refusal('gone', UPLOAD_WORDS.gone);
      if (at.failed) {
        drop(upload);
        return refusal('failed', UPLOAD_WORDS.failed);
      }
      if (at.bytes + piece.length > VIDEO_MAX) {
        drop(upload);
        return { ok: false, why: 'too-large', message: UPLOAD_WORDS.tooLarge };
      }
      clearTimeout(at.idle);
      at.idle = idle(upload);
      const offset = at.bytes;
      at.bytes += piece.length;
      const written = at.writing.then(() => {
        if (at.failed) throw new Error('an earlier piece failed');
        return writeAll(at.handle, piece, offset);
      });
      at.writing = written.catch(() => {
        at.failed = true; // set before anything awaiting `writing` goes on, a commit's take among them
      });
      try {
        await written;
        return { ok: true };
      } catch {
        drop(upload);
        return refusal('failed', UPLOAD_WORDS.failed);
      }
    },

    async take(upload) {
      const at = table.get(upload);
      if (at === undefined) return null;
      table.delete(upload);
      clearTimeout(at.idle);
      await at.writing;
      return { handle: at.handle, bytes: at.bytes, failed: at.failed, close: () => free(at.handle) };
    },

    drop,

    stop() {
      stopped = true;
      for (const upload of [...table.keys()]) drop(upload);
    },
  };
}

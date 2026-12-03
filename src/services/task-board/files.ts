// The board's service's own copies of files (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md
// §32, Y19 and Y20). Two tables, each of nameless files: created in the daemon's own directory, owner-only, and their
// names removed at once, as main's frame copies are (src/main/file-frames/index.ts), so nothing else can open them and
// they go when they are closed. Nothing here reads or writes under the sminos home: a file's bytes come from
// `sminos task file`, and an upload's go to `sminos task stage`, both run by the service.
//
// - Held copies (Y19): a file's bytes as the command printed them, its kind read from those bytes (never from a record or
//   a name), pages answered from the copy. One run of the command a file while it is held; a copy idle `idleMs` (two
//   minutes) is dropped, and the copies held are at most HELD_MAX_BYTES together, the least lately read dropped first.
// - Uploads (Y20): bytes a surface hands piece by piece before they are staged. At most UPLOADS_MAX open; one idle
//   `idleMs` (ten minutes) is dropped; one past VIDEO_MAX is refused and dropped.
import { randomBytes } from 'node:crypto';
import { mkdir, open, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, boundOf, kindOfBytes, VIDEO_MAX, type AttachedKind } from '@shared/attached-files/kinds';
import type { BoardFileRead, BoardStageRefusal } from '@shared/task-board/model';

/** How long a held copy and an open upload are kept with nothing asked of them. */
export const FILE_TIMING = { heldIdleMs: 2 * 60_000, uploadIdleMs: 10 * 60_000 } as const;

/** The daemon's directory, under its profile, that holds a nameless file's name for the instant it is made. */
export const TASK_BOARD_COPIES = 'task-board-copies';
/** The most bytes the held copies take together. */
export const HELD_MAX_BYTES = 256 * 1024 * 1024;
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

/** What filling a copy came to: the bytes written, or why there are none. */
export type Fetched = { ok: true; bytes: number } | { ok: false; why: 'gone' | 'failed' };

export interface HeldCopies {
  /** A page of the file `id`, run for once while it is held: `length` bytes from `offset` (fewer at its end). */
  page(id: string, offset: number, length: number): Promise<BoardFileRead>;
  stop(): void;
}

type Held = { handle: FileHandle; kind: AttachedKind; bytes: number; used: number; idle?: NodeJS.Timeout };

export function createHeldCopies(deps: { dir: string; idleMs: number; fetch(id: string, into: FileHandle): Promise<Fetched>; now?: () => number }): HeldCopies {
  const now = deps.now ?? Date.now;
  const held = new Map<string, Held>();
  const fetching = new Map<string, Promise<Held | BoardFileRead>>();
  let stopped = false;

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
    copy.idle = setTimeout(() => drop(id), deps.idleMs);
    copy.idle.unref();
  };
  // Room for `bytes` more: the least lately read dropped first
  const makeRoom = (bytes: number): void => {
    let total = [...held.values()].reduce((sum, copy) => sum + copy.bytes, 0);
    for (const [id, copy] of [...held.entries()].sort(([, a], [, b]) => a.used - b.used)) {
      if (total + bytes <= HELD_MAX_BYTES) break;
      total -= copy.bytes;
      drop(id);
    }
  };

  async function fill(id: string): Promise<Held | BoardFileRead> {
    let handle: FileHandle;
    try {
      handle = await namelessFile(deps.dir);
    } catch {
      return { ok: false, why: 'failed' };
    }
    let kept = false;
    try {
      const fetched = await deps.fetch(id, handle);
      if (!fetched.ok) return fetched;
      const head = Buffer.alloc(Math.min(ATTACHED_HEAD_BYTES, fetched.bytes));
      await handle.read(head, 0, head.length, 0);
      const kind = kindOfBytes(head);
      if (kind === null || fetched.bytes > boundOf(kind)) return { ok: false, why: 'gone' }; // bytes of no kind, or past their bound
      if (stopped) return { ok: false, why: 'failed' };
      makeRoom(fetched.bytes);
      const copy: Held = { handle, kind, bytes: fetched.bytes, used: now() };
      held.set(id, copy);
      touch(id, copy);
      kept = true;
      return copy;
    } catch {
      return { ok: false, why: 'failed' };
    } finally {
      if (!kept) closing(handle);
    }
  }

  return {
    async page(id, offset, length) {
      if (stopped) return { ok: false, why: 'failed' };
      let copy = held.get(id);
      if (copy === undefined) {
        let filling = fetching.get(id);
        if (filling === undefined) {
          filling = fill(id).finally(() => fetching.delete(id));
          fetching.set(id, filling);
        }
        const filled = await filling;
        if ('ok' in filled) return filled;
        copy = filled;
      }
      touch(id, copy);
      const from = Math.min(offset, copy.bytes);
      const page = Buffer.alloc(Math.min(length, ATTACHED_PAGE_BYTES, copy.bytes - from));
      try {
        const { bytesRead } = await copy.handle.read(page, 0, page.length, from);
        return { ok: true, kind: copy.kind, bytes: copy.bytes, content: page.subarray(0, bytesRead).toString('base64') };
      } catch {
        drop(id); // closed under the read by an idle drop or a stop: asked again, it is run for again
        return { ok: false, why: 'failed' };
      }
    },
    stop() {
      stopped = true;
      for (const id of [...held.keys()]) drop(id);
    },
  };
}

/** An upload taken for its commit: its file, written whole, and how many bytes it holds. */
export type Taken = { handle: FileHandle; bytes: number };

export interface Uploads {
  begin(): Promise<{ ok: true; upload: string } | BoardStageRefusal>;
  /** One piece after the last; past VIDEO_MAX the upload is refused and dropped. */
  append(upload: string, piece: Uint8Array): Promise<{ ok: true } | BoardStageRefusal>;
  /** The upload out of the table, once its pieces are written; null where none is open. The caller closes its file. */
  take(upload: string): Promise<Taken | null>;
  drop(upload: string): void;
  stop(): void;
}

type Open = { handle: FileHandle; bytes: number; writing: Promise<unknown>; idle: NodeJS.Timeout };

// Each a sentence a card can show, holding no path.
export const UPLOAD_WORDS = {
  busy: 'Too many files are being attached at once; try again.',
  gone: 'The file being attached is no longer held; attach it again.',
  tooLarge: 'The file is larger than the board takes.',
  failed: 'The file could not be attached; try again.',
} as const;

export function createUploads(deps: { dir: string; idleMs: number }): Uploads {
  const open = new Map<string, Open>();
  let making = 0; // uploads begun whose file is still being made
  let stopped = false;

  const drop = (upload: string): void => {
    const at = open.get(upload);
    if (at === undefined) return;
    open.delete(upload);
    clearTimeout(at.idle);
    void at.writing.finally(() => closing(at.handle));
  };
  const idle = (upload: string): NodeJS.Timeout => {
    const timer = setTimeout(() => drop(upload), deps.idleMs);
    timer.unref();
    return timer;
  };

  return {
    async begin() {
      if (stopped) return { ok: false, why: 'failed', message: UPLOAD_WORDS.failed };
      if (open.size + making >= UPLOADS_MAX) return { ok: false, why: 'busy', message: UPLOAD_WORDS.busy };
      making += 1; // its place held while its file is made
      let handle: FileHandle;
      try {
        handle = await namelessFile(deps.dir);
      } catch {
        return { ok: false, why: 'failed', message: UPLOAD_WORDS.failed };
      } finally {
        making -= 1;
      }
      if (stopped) {
        closing(handle);
        return { ok: false, why: 'failed', message: UPLOAD_WORDS.failed };
      }
      const upload = randomBytes(16).toString('base64url');
      open.set(upload, { handle, bytes: 0, writing: Promise.resolve(), idle: idle(upload) });
      return { ok: true, upload };
    },

    async append(upload, piece) {
      const at = open.get(upload);
      if (at === undefined) return { ok: false, why: 'gone', message: UPLOAD_WORDS.gone };
      if (at.bytes + piece.length > VIDEO_MAX) {
        drop(upload);
        return { ok: false, why: 'too-large', message: UPLOAD_WORDS.tooLarge };
      }
      clearTimeout(at.idle);
      at.idle = idle(upload);
      const offset = at.bytes;
      at.bytes += piece.length;
      const written = at.writing.then(() => at.handle.write(piece, 0, piece.length, offset));
      at.writing = written.catch(() => {});
      try {
        await written;
        return { ok: true };
      } catch {
        drop(upload);
        return { ok: false, why: 'failed', message: UPLOAD_WORDS.failed };
      }
    },

    async take(upload) {
      const at = open.get(upload);
      if (at === undefined) return null;
      open.delete(upload);
      clearTimeout(at.idle);
      await at.writing;
      return { handle: at.handle, bytes: at.bytes };
    },

    drop,

    stop() {
      stopped = true;
      for (const upload of [...open.keys()]) drop(upload);
    },
  };
}

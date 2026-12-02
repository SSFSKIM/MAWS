// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1 and §2; M1's decisions): the exact reads of
// a transcript that its summary's two windows cannot answer. `fs.continuation` reads back from the end to the last
// counting `continued-in` row, `fs.conversationPast` forward from an offset, and the registry's `/background` rule reads
// back from the end to the first line that decides whether the transcript ends with the row. Each line is read whole,
// whatever its size, and judged by its top-level keys alone (`topLevel`), so a `uuid` inside a tool's input is no
// conversation row. Read-only: flag 'r' only.
import { constants } from 'node:fs';
import { open, realpath, type FileHandle } from 'node:fs/promises';
import { basename, sep } from 'node:path';
import type { SessionId } from '@shared/graph/ids';
import { Discovery } from './discovery';
import { isMissing } from './sidecars';
import type { StorePaths } from './paths';
import { continuationLine, isConversationLine } from './summarize';

const CHUNK_BYTES = 1024 * 1024;

// A transcript the store does not hold: a link whose target lies outside its `projects/`, or not a regular file.
export class NotInStore extends Error {}

// A session's transcript, for the exact reads and the registry's `/background` rule alike: where `listed` says it lies,
// else (or when that path is gone) where a look under `projects/` finds it; null only when that look, which rejects on a
// folder it cannot list (board 940, M2's review: null is absence), finds it nowhere. Refused (NotInStore) when its
// realpath lies outside the store's `projects/` (a link is judged by its target). The reads themselves refuse what is
// not a regular file, without waiting on it.
export async function storeTranscript(paths: StorePaths, sessionId: SessionId, listed?: string): Promise<string | null> {
  if (listed !== undefined) {
    try {
      return await inStore(paths, sessionId, listed);
    } catch (error) {
      if (!isMissing(error)) throw error; // moved or gone since it was listed: looked for afresh
    }
  }
  const path = (await new Discovery(paths).find(new Set([sessionId]), { strict: true })).get(sessionId);
  return path === undefined ? null : inStore(paths, sessionId, path);
}

async function inStore(paths: StorePaths, sessionId: SessionId, path: string): Promise<string> {
  const [real, root] = await Promise.all([realpath(path), realpath(paths.projects)]);
  if (!real.startsWith(root + sep)) throw new NotInStore(`transcript outside the engine store: ${sessionId}`);
  return path;
}

// The transcript's last counting `continued-in` row (its own id, naming another), with the offset just past its line
// (the seam); null when it has none.
export async function readContinuation(path: string, chunk = CHUNK_BYTES): Promise<{ successor: SessionId; at: number } | null> {
  const ownId = basename(path, '.jsonl');
  return withFile(path, async (file, size) => {
    for await (const { bytes, end } of linesBackward(file, size, chunk)) {
      const successor = continuationLine(bytes, ownId);
      if (successor !== null) return { successor, at: end < size ? end + 1 : end };
    }
    return null;
  });
}

// The successor of a transcript that ends with its counting `continued-in` row: the row, with no conversation row after
// it (bookkeeping rows, which carry no `uuid`, may follow). Null when a conversation row comes after the last such row,
// or there is none.
export async function readEndingContinuation(path: string, chunk = CHUNK_BYTES): Promise<SessionId | null> {
  const ownId = basename(path, '.jsonl');
  return withFile(path, async (file, size) => {
    for await (const { bytes } of linesBackward(file, size, chunk)) {
      const successor = continuationLine(bytes, ownId);
      if (successor !== null) return successor;
      if (isConversationLine(bytes)) return null;
    }
    return null;
  });
}

// Whether a line with a top-level `uuid` begins at or after `offset`, and the size read to: the end of the last whole
// line read, on either answer, so a torn last line, which may be a conversation row whose `uuid` is not written yet, is
// read again from its start (§3, "A negative covers whole lines only"). The size never falls below `offset`: with no
// whole line read past it (an offset inside a last line not yet ended, say), it is `offset` itself; the index only asks
// from a whole line's end. A file shorter than `offset` is not the file the offset was taken in, and is refused.
export async function readConversationPast(path: string, offset: number, chunk = CHUNK_BYTES): Promise<{ rows: boolean; size: number }> {
  return withFile(path, async (file, size) => {
    if (size < offset) throw new Error(`${path} is shorter (${size} bytes) than the offset ${offset}`);
    let read = offset;
    let skip = offset > 0 && (await readRange(file, offset - 1, 1))[0] !== 0x0a; // the offset is inside a line, which began before it
    for await (const { bytes, end, whole } of linesForward(file, offset, size, chunk)) {
      if (skip) {
        skip = false;
        if (whole) read = end + 1;
        continue;
      }
      if (whole) read = end + 1;
      if (isConversationLine(bytes)) return { rows: true, size: read };
    }
    return { rows: false, size: read };
  });
}

// Opened without blocking, so a FIFO or a device under the transcript's name cannot stall the reader (or the registry's
// serialized refresh behind it), and refused unless it is a regular file.
async function withFile<T>(path: string, read: (file: FileHandle, size: number) => Promise<T>): Promise<T> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new NotInStore(`not a regular file: ${path}`);
    const { size } = info;
    return await read(file, size);
  } finally {
    await file.close();
  }
}

interface Line {
  bytes: Buffer; // without its '\n'
  end: number; // the offset of its '\n', or the file's size for a last line without one
  whole: boolean; // ended by a '\n'
}

// The lines of the first `size` bytes, from the last, each whole.
async function* linesBackward(file: FileHandle, size: number, chunk: number): AsyncGenerator<Line> {
  let pending: Buffer[] = []; // the later parts of the line that ends at `end`, in order
  let end = size;
  for (let position = size; position > 0; ) {
    const length = Math.min(chunk, position);
    position -= length;
    const bytes = await readWhole(file, position, length);
    let cut = bytes.length;
    while (cut > 0) {
      const newline = bytes.lastIndexOf(0x0a, cut - 1);
      if (newline === -1) break;
      const part = bytes.subarray(newline + 1, cut);
      if (end < size || part.length > 0 || pending.length > 0) yield { bytes: pending.length > 0 ? Buffer.concat([part, ...pending]) : part, end, whole: end < size };
      pending = [];
      end = position + newline;
      cut = newline;
    }
    if (cut > 0) pending.unshift(bytes.subarray(0, cut));
  }
  if (pending.length > 0) yield { bytes: Buffer.concat(pending), end, whole: end < size };
}

// The lines from `offset` (a line's start, or inside one) up to `size`, each whole; the last may be torn (`whole` false).
async function* linesForward(file: FileHandle, offset: number, size: number, chunk: number): AsyncGenerator<Line> {
  let pending: Buffer[] = [];
  for (let position = offset; position < size; ) {
    const length = Math.min(chunk, size - position);
    const bytes = await readWhole(file, position, length);
    let from = 0;
    for (let newline = bytes.indexOf(0x0a); newline !== -1; newline = bytes.indexOf(0x0a, from)) {
      const part = bytes.subarray(from, newline);
      yield { bytes: pending.length > 0 ? Buffer.concat([...pending, part]) : part, end: position + newline, whole: true };
      pending = [];
      from = newline + 1;
    }
    if (from < bytes.length) pending.push(bytes.subarray(from));
    position += length;
  }
  if (pending.length > 0) yield { bytes: Buffer.concat(pending), end: size, whole: false };
}

async function readWhole(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = await readRange(file, position, length);
  if (buffer.length < length) throw new Error('the transcript shrank while it was read');
  return buffer;
}

async function readRange(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await file.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

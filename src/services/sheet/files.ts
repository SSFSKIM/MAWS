// A record's bodies and uploads (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §C, "Confinement",
// "Bodies", "Uploads"): the only files of a record MAWS reads beyond `state.json` and the inbox, and the only one it
// writes. Every path is the record's own: the record's directory and the one entered (`refs/`, `uploads/`, `texts/`, `videos/`, `closed/`)
// are checked with `lstat` to be real directories, and a body opened without following a link and checked to be a
// regular file, as the door refuses a linked `uploads/` and a file that is not regular. A name is the caller's only
// after the schemas held it to a pattern with no separator. An image goes to a window only as one of the four raster
// types, its bytes that type's signature: bytes an agent chose are never handed to a window as markup (§8.2's fourth
// rule).
//
// The question sheet's C9, Track V (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E3, E14): a video's bytes,
// under `videos/` of the record (the set's version 6), are read a page at a time (`readVideo`), never whole and never as a
// body: its type is read from its first bytes by the kinds' table B7 made neutral, and its bounds are that table's.
//
// The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M4, "The named upload"): a
// picture pasted into an answer on the hosted page is saved under a name its press already signed,
// `uploads/store-<sha256>.<ext>` (`stageUpload`), so the one name is the one file however often it is staged.
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { ATTACHED_PAGE_BYTES, IMAGE_MAX, ATTACHED_HEAD_BYTES, VIDEO_MAX, kindOfBytes } from '@shared/attached-files/kinds';
import { SHEET_PICTURE_BYTES } from '@shared/ipc/schema/sheet';
import type { SheetBody, SheetFileRead, SheetImageType, SheetVideo } from '@shared/sheet/model';
import { keptOnDisk } from './reader';

export const GONE: SheetBody = { kind: 'gone' };
export const UPLOAD_MAX_BYTES = SHEET_PICTURE_BYTES; // the composer's own bound after downscaleImage (R/composer/editor/attachments.ts)
const BODY_MAX_BYTES = 16 * 1024 * 1024; // past the engine's Read and the upload bound alike: no window is sent more

const EXTENSION: Record<SheetImageType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const BY_EXTENSION: Record<string, SheetImageType> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** The raster type an upload's name says (`uploads/<stem>.<ext>`), or null. */
export const imageTypeOfName = (name: string): SheetImageType | null => BY_EXTENSION[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? null;

const starts = (bytes: Uint8Array, at: number, sig: readonly number[]): boolean => sig.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/** The raster type the bytes' signature is, or null. */
export function imageTypeOf(bytes: Uint8Array): SheetImageType | null {
  if (starts(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(bytes, 0, ascii('GIF87a')) || starts(bytes, 0, ascii('GIF89a'))) return 'image/gif';
  if (starts(bytes, 0, ascii('RIFF')) && starts(bytes, 8, ascii('WEBP'))) return 'image/webp';
  return null;
}

const kindOf = async (path: string): Promise<'directory' | 'file' | 'other' | null> => {
  try {
    const st = await lstat(path);
    return st.isDirectory() ? 'directory' : st.isFile() ? 'file' : 'other';
  } catch {
    return null;
  }
};

/** Whether `record` is a record: a real directory holding a regular `state.json`. */
export const isRecord = async (record: string): Promise<boolean> => (await kindOf(record)) === 'directory' && (await kindOf(join(record, 'state.json'))) === 'file';

/**
 * Whether the record's `inbox.jsonl` may be appended to: absent (the door makes it) or a regular file; never a link, a
 * special file, or one `lstat` cannot look at, as the reader refuses to read one. Checked by MAWS before the door runs, whatever the writer checks.
 */
export const isInboxConfined = async (record: string): Promise<boolean> => {
  try {
    return (await lstat(join(record, 'inbox.jsonl'))).isFile();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'; // only an inbox that is not there is absent
  }
};

/**
 * A file of the record, `<record>/<dir>/<name>`, opened as itself: the record and the directory real directories, the
 * file opened without following a link; null for anything else. Whether it is a regular file is the caller's to check.
 */
async function openIn(record: string, dir: 'refs' | 'uploads' | 'texts' | 'videos' | 'closed', name: string): Promise<FileHandle | null> {
  if ((await kindOf(record)) !== 'directory' || (await kindOf(join(record, dir))) !== 'directory') return null;
  try {
    return await open(join(record, dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
}

/**
 * A body of the record, `<record>/<dir>/<name>`: as text, or as the image type `as` names when its bytes are that
 * type's; `gone` for anything missing, linked, special, too large or of another type.
 */
export async function readBody(record: string, dir: 'refs' | 'uploads' | 'texts', name: string, as: 'text' | string): Promise<SheetBody> {
  if (as !== 'text' && !(as in EXTENSION)) return GONE;
  const handle = await openIn(record, dir, name);
  if (handle === null) return GONE;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > BODY_MAX_BYTES) return GONE;
    const bytes = await handle.readFile();
    if (as === 'text') return { kind: 'text', text: new TextDecoder().decode(bytes) };
    return imageTypeOf(bytes) === as ? { kind: 'image', mediaType: as as SheetImageType, data: bytes.toString('base64') } : GONE;
  } catch {
    return GONE;
  } finally {
    await handle.close();
  }
}

/**
 * A closed question's own file, `<record>/closed/<id>.json` (the question sheet's C11), parsed; null for one that is
 * missing, linked, special, too large, not UTF-8 or not JSON. `id` is a question's id, which the caller has checked.
 */
export async function readClosedFile(record: string, id: string): Promise<unknown> {
  const handle = await openIn(record, 'closed', `${id}.json`);
  if (handle === null) return null;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > BODY_MAX_BYTES) return null;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await handle.readFile()));
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

/** A page of a captured image. Its hash is the version; the window checks it before drawing. */
export async function picturePage(record: string, hash: string, offset: number) {
  const handle = await openIn(record, 'refs', hash);
  if (handle === null) return null;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > IMAGE_MAX || offset >= st.size) return null;
    const head = Buffer.alloc(Math.min(ATTACHED_HEAD_BYTES, st.size));
    if ((await handle.read(head, 0, head.length, 0)).bytesRead !== head.length) return null;
    const mediaType = imageTypeOf(head);
    if (!mediaType) return null;
    const page = Buffer.alloc(Math.min(ATTACHED_PAGE_BYTES, st.size - offset));
    if ((await handle.read(page, 0, page.length, offset)).bytesRead !== page.length) return null;
    return { ok: true as const, bytes: st.size, offset, mediaType, data: page.toString('base64') };
  } finally {
    await handle.close();
  }
}

export const FILE_GONE: SheetFileRead = { ok: false, why: 'gone' };
export const FILE_FAILED: SheetFileRead = { ok: false, why: 'failed' };

/**
 * A page of a video of the record (the question sheet's C9, Track V, E3), `<record>/videos/<sha256>` as the model names
 * it: at most `length` bytes from `offset`, with the video's type and whole length. `gone` where the file is missing,
 * linked or not regular, where its length is not the model's `bytes` or is past VIDEO_MAX, where its first bytes are not
 * the model's `mediaType` by `kindOfBytes`, or where `offset` is at or past its end; `failed` where a read fails. One
 * page is held in memory, and the length and the type are checked at every page: the record's writers replace a video by
 * a rename and remove it only once no open question names it, so a read of several pages sees one file or `gone`.
 */
export async function readVideo(record: string, video: Pick<SheetVideo, 'sha256' | 'mediaType' | 'bytes'>, offset: number, length: number): Promise<SheetFileRead> {
  const handle = await openIn(record, 'videos', video.sha256);
  if (handle === null) return FILE_GONE;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size !== video.bytes || st.size > VIDEO_MAX || offset >= st.size) return FILE_GONE;
    const head = Buffer.alloc(Math.min(ATTACHED_HEAD_BYTES, st.size));
    if ((await handle.read(head, 0, head.length, 0)).bytesRead !== head.length || kindOfBytes(head) !== video.mediaType) return FILE_GONE;
    const page = Buffer.alloc(Math.min(length, st.size - offset));
    if ((await handle.read(page, 0, page.length, offset)).bytesRead !== page.length) return FILE_GONE; // shorter than it was
    return { ok: true, kind: video.mediaType, bytes: st.size, content: page.toString('base64') };
  } catch {
    return FILE_FAILED;
  } finally {
    await handle.close();
  }
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const REFUSED = {
  encoding: 'The image is not base64.',
  size: 'The image is larger than 5 MiB.',
  type: 'The image’s bytes are not of the type it names.',
  record: 'This session has no question sheet on this Mac.',
  uploads: 'The sheet’s uploads/ is not a directory of the record.',
  write: 'The image could not be saved.',
} as const;

/**
 * Writes an image into `<record>/uploads/` exclusively, at mode 0600, under a name of MAWS's own, and answers its
 * `uploads/<name>` as a line names it. Refused, writing nothing, for bytes that are not the type `mediaType` names (the
 * one check the app and C4's page hold at this boundary), past `UPLOAD_MAX_BYTES`, with no record, or where `uploads/`
 * is not a real directory; an absent `uploads/` is made at mode 0700.
 */
export async function writeUpload(record: string, mediaType: SheetImageType, data: string): Promise<{ ok: true; path: string } | { ok: false; why: string }> {
  if (!(mediaType in EXTENSION)) return { ok: false, why: REFUSED.type };
  if (data.length > Math.ceil(UPLOAD_MAX_BYTES / 3) * 4) return { ok: false, why: REFUSED.size };
  if (data.length % 4 !== 0 || !BASE64.test(data)) return { ok: false, why: REFUSED.encoding };
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > UPLOAD_MAX_BYTES) return { ok: false, why: REFUSED.size };
  if (imageTypeOf(bytes) !== mediaType) return { ok: false, why: REFUSED.type };
  if (!(await isRecord(record))) return { ok: false, why: REFUSED.record };
  const uploads = join(record, 'uploads');
  let kind = await kindOf(uploads);
  if (kind === null) {
    await mkdir(uploads, { mode: 0o700 }).catch(() => {}); // made meanwhile: looked at again below
    kind = await kindOf(uploads);
  }
  if (kind !== 'directory') return { ok: false, why: REFUSED.uploads };
  const name = `maws-${randomBytes(16).toString('hex')}.${EXTENSION[mediaType]}`;
  let handle;
  try {
    handle = await open(join(uploads, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch {
    return { ok: false, why: REFUSED.write };
  }
  try {
    await handle.writeFile(bytes);
  } catch {
    await handle.close();
    await unlink(join(uploads, name)).catch(() => {});
    return { ok: false, why: REFUSED.write };
  }
  await handle.close();
  return { ok: true, path: `uploads/${name}` };
}

// A native put names only a regular image already in this record. The door checks the name again under its lock.
export async function hasUpload(record: string, path: string): Promise<boolean> {
  const name = path.slice('uploads/'.length);
  const handle = await openIn(record, 'uploads', name);
  if (!handle) return false;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size === 0 || st.size > UPLOAD_MAX_BYTES) return false;
    const bytes = await handle.readFile();
    const hash = STAGED_NAME.exec(path)?.[1];
    return imageTypeOf(bytes) === imageTypeOfName(name) && (!hash || sha256Of(bytes) === hash);
  } finally {
    await handle.close();
  }
}

/** The name a press's picture is staged under (`pressUploadName` in src/shared/sheet/store.ts), its hash and extension. */
const STAGED_NAME = /^uploads\/store-([0-9a-f]{64})\.(png|jpg|gif|webp)$/;

/** The bytes of a regular file opened as itself, at most `max` of them; null for anything else, or past `max`. */
async function regularBytes(path: string, max: number): Promise<Buffer | 'large' | null> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) return null;
    if (st.size > max) return 'large';
    const bytes = await handle.readFile();
    return bytes.length > max ? 'large' : bytes;
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * M4's named upload: `from` (a file the store's engine fetched and hashed) saved as `<record>/<name>`, where `name` is
 * `uploads/store-<sha256>.<ext>`. `refused` (nothing written) for a name of another form, bytes that are not the image
 * type its extension names, or past `UPLOAD_MAX_BYTES`; `no-record` where `record` is no record; `failed` for anything
 * that may come right (a fetched file that is gone or is not the name's bytes, an `uploads/` that is no real
 * directory, a write the disk refused). A file already under the name is kept only where its own SHA-256 is the
 * name's: the door checks only that the name is a regular file of the record. Anything else there, a link among it, is
 * replaced by a rename of a file written whole under a temporary name, so nothing is written through a link and a
 * death leaves no short file under the name. `moved` (nothing put in place, the temporary file removed): the record's
 * state on the disk, read before the write and again before the rename, does not name `judged` as its keeper and
 * generation, the pair the caller judged the write on.
 */
export async function stageUpload(record: string, name: string, from: string | Buffer, judged: { keeper: string; keeperGen: number }): Promise<'staged' | 'no-record' | 'refused' | 'failed' | 'moved'> {
  const named = STAGED_NAME.exec(name);
  if (named === null) return 'refused';
  const [, sha256, extension] = named as unknown as [string, string, string];
  if (!(await isRecord(record))) return 'no-record';
  if (!(await keeps(record, judged))) return 'moved';
  const bytes = typeof from === 'string' ? await regularBytes(from, UPLOAD_MAX_BYTES) : from;
  if (bytes === 'large' || (bytes && bytes.length > UPLOAD_MAX_BYTES)) return 'refused';
  if (bytes === null) return 'failed';
  if (imageTypeOf(bytes) !== BY_EXTENSION[extension]) return 'refused';
  if (sha256Of(bytes) !== sha256) return 'failed';
  const uploads = join(record, 'uploads');
  let kind = await kindOf(uploads);
  if (kind === null) {
    await mkdir(uploads, { mode: 0o700 }).catch(() => {}); // made meanwhile: looked at again below
    kind = await kindOf(uploads);
  }
  if (kind !== 'directory') return 'failed';
  const target = join(record, name);
  const held = await regularBytes(target, UPLOAD_MAX_BYTES);
  if (held instanceof Buffer && sha256Of(held) === sha256) return 'staged';
  const temporary = join(uploads, `.store-${randomBytes(8).toString('hex')}.partial`);
  let handle;
  try {
    handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch {
    return 'failed';
  }
  try {
    await handle.writeFile(bytes);
    await handle.close();
    handle = null;
    // the record's own state, read at the write: moved since the judgment, nothing is put in place
    if (!(await keeps(record, judged))) {
      await unlink(temporary).catch(() => {});
      return 'moved';
    }
    await rename(temporary, target);
    return 'staged';
  } catch {
    await handle?.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    return 'failed';
  }
}

/**
 * Whether the record's `state.json` on the disk names `judged` as its keeper and generation now, as the reader reads a
 * state (`keptOnDisk`): false where it names another pair, or none, or is gone.
 */
async function keeps(record: string, judged: { keeper: string; keeperGen: number }): Promise<boolean> {
  const kept = await keptOnDisk(record).catch(() => null);
  return kept !== null && kept.keeper === judged.keeper && kept.keeperGen === judged.keeperGen;
}

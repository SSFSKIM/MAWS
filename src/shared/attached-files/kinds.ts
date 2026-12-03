// The kinds of file a surface draws as an attached picture or video (the Task Board's B7, docs/doperpowers/plans/
// 2026-12-02-task-board-b7-files-html.md §29 and §32): four image types and three video types, each told by its first
// bytes and never by a name or a type a caller states, each with the extension its stored copy is named with and the
// most bytes it may hold. Neutral: it imports nothing of the board or of the question sheet, which both read files by it.

export const ATTACHED_KINDS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/quicktime', 'video/mp4', 'video/webm'] as const;
export type AttachedKind = (typeof ATTACHED_KINDS)[number];

/** How many first bytes `kindOfBytes` reads. */
export const ATTACHED_HEAD_BYTES = 64;
/** The most bytes an image may hold. */
export const IMAGE_MAX = 16 * 1024 * 1024;
/** The most bytes a video may hold. */
export const VIDEO_MAX = 64 * 1024 * 1024;
/** The most bytes one read of a file, or one piece of an upload, carries. */
export const ATTACHED_PAGE_BYTES = 1024 * 1024;

/** A file as a task, a comment or an act holds it: its id (the SHA-256 of its bytes), its name, its kind and its size. */
export interface AttachedFile {
  id: string;
  name: string;
  kind: AttachedKind;
  bytes: number;
}

const EXTENSIONS: Record<AttachedKind, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/quicktime': 'mov',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

// An `ftyp` brand that names an image (HEIF, AVIF), which is none of the kinds
const IMAGE_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

const startsWith = (head: Uint8Array, bytes: readonly number[]): boolean => head.length >= bytes.length && bytes.every((byte, i) => head[i] === byte);
const latin1 = (head: Uint8Array, at: number, length: number): string => String.fromCharCode(...head.subarray(at, at + length));

/** The kind a file's first bytes say it is (§29's table, over the first ATTACHED_HEAD_BYTES), or null for none. */
export function kindOfBytes(head: Uint8Array): AttachedKind | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  const six = latin1(head, 0, 6);
  if (six === 'GIF87a' || six === 'GIF89a') return 'image/gif';
  if (latin1(head, 0, 4) === 'RIFF' && latin1(head, 8, 4) === 'WEBP') return 'image/webp';
  if (head.length >= 12 && latin1(head, 4, 4) === 'ftyp') {
    const brand = latin1(head, 8, 4);
    if (brand === 'qt  ') return 'video/quicktime';
    return IMAGE_BRANDS.has(brand) ? null : 'video/mp4';
  }
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3]) && latin1(head, 0, ATTACHED_HEAD_BYTES).includes('webm')) return 'video/webm';
  return null;
}

/** The extension a stored copy of the kind is named with. */
export const extensionOf = (kind: AttachedKind): string => EXTENSIONS[kind];

/** Whether the kind is a video's. */
export const isVideo = (kind: AttachedKind): boolean => kind.startsWith('video/');

/** The most bytes a file of the kind may hold. */
export const boundOf = (kind: AttachedKind): number => (isVideo(kind) ? VIDEO_MAX : IMAGE_MAX);

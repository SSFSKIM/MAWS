// DX6 `media`'s types, each with its stored extension.
export const MEDIA_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' } as const;
export type MediaType = keyof typeof MEDIA_TYPES;
export const FILES_MAX = 4; // the bridge's MEDIA_FILES_MAX
const MiB = 1024 * 1024;
// The composer's own bounds (C3's, the API's per-file limits): the bridge sets none, reading the files by path.
export const BYTES_MAX: Record<MediaType, number> = { 'image/png': 5 * MiB, 'image/jpeg': 5 * MiB, 'image/gif': 5 * MiB, 'image/webp': 5 * MiB, 'application/pdf': 32 * MiB };
export interface DecodedFile {
  name: string; // for display only
  mediaType: MediaType;
  ext: string;
  bytes: Buffer;
}

export function typeOf(bytes: Buffer): MediaType | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  const head = bytes.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (bytes.length >= 12 && head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  return null;
}

// Standard base64, strictly: no other character, padded as encoded.
function decode(data: string): Buffer | null {
  if (data === '' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  const bytes = Buffer.from(data, 'base64');
  return bytes.length > 0 && bytes.toString('base64') === data ? bytes : null;
}

const sizeOf = (bytes: number) => (bytes >= MiB ? `${Math.ceil(bytes / MiB)} MB` : `${Math.ceil(bytes / 1024)} KB`);

// The upload's files decoded, or why not: one to four, each one of the five types with bytes that are that type, within
// its bound. Checked before anything is written.
export function checkUpload(files: readonly { name: string; mediaType: string; data: string }[]): { ok: true; files: DecodedFile[] } | { ok: false; reason: string } {
  if (files.length < 1 || files.length > FILES_MAX) return { ok: false, reason: `a message takes 1 to ${FILES_MAX} images or PDFs` };
  const out: DecodedFile[] = [];
  for (const file of files) {
    if (!Object.hasOwn(MEDIA_TYPES, file.mediaType)) return { ok: false, reason: `${file.name} is not a PNG, JPEG, GIF or WebP image or a PDF` };
    const mediaType = file.mediaType as MediaType;
    const bytes = decode(file.data);
    if (bytes === null) return { ok: false, reason: `${file.name} did not arrive as base64 bytes` };
    if (typeOf(bytes) !== mediaType) return { ok: false, reason: `${file.name}'s bytes are not ${mediaType}` };
    if (bytes.length > BYTES_MAX[mediaType]) return { ok: false, reason: `${file.name} is ${sizeOf(bytes.length)}; ${mediaType === 'application/pdf' ? 'a PDF' : 'an image'} can be at most ${BYTES_MAX[mediaType] / MiB} MB` };
    out.push({ name: file.name, mediaType, ext: MEDIA_TYPES[mediaType], bytes });
  }
  return { ok: true, files: out };
}

export const MEDIA_TOTAL = 36 * MiB; // the composer allows 48 MiB as base64

// `layout.pickFiles`, the composer's "+" menu (C7 execution document, Interfaces "X2 additions"; §4.1: the renderer
// loads nothing by path, so picked files reach it through main). The client port's pick (OX4); an image up to 20 MiB or a PDF
// up to 32 MiB comes back with its bytes (base64) for an attachment (PNG, JPEG, GIF and WebP only), anything else by path alone (the renderer mentions
// it). `kind: 'directory'` answers the chosen directory's path and never reads what is in it. E11: `pathsOnly` answers
// every file by path alone. Uploads to another machine take the bytes of regular files up to the upload limit.
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { ClientPort, PickRequest } from '@shared/client/port';
import type { ClientRef } from '@shared/ipc/client';
import { UPLOAD_FILE_MAX_BYTES } from '@shared/ipc/schema/files';
import type { PickedFile, PickFilesInput } from '@shared/ipc/schema/layout';

export const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const PDF_MAX_BYTES = 32 * 1024 * 1024;

const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.bmp': 'image/bmp', '.tiff': 'image/tiff', '.tif': 'image/tiff',
  '.pdf': 'application/pdf',
};
// The image types an attachment can carry: the Messages API's four, which the composer's canvas downscale also decodes;
// HEIC, BMP and TIFF keep their media type but are answered by path alone.
const ATTACHABLE_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const IMAGE_EXTENSIONS = Object.keys(MEDIA_TYPES).filter((ext) => ATTACHABLE_IMAGES.has(MEDIA_TYPES[ext]!)).map((ext) => ext.slice(1));

export async function pickFiles(input: PickFilesInput, client: ClientRef | null, deps: { port: Pick<ClientPort, 'pick'>; imageMaxBytes?: number }): Promise<{ files: PickedFile[] }> {
  // E1: `multiple` holds for directories too (the Question sheet's `multiple` folder question)
  const request: PickRequest = { kind: input.kind === 'directory' ? 'directory' : 'file', multiple: input.multiple };
  if (input.kind === 'photos') request.filters = [{ name: 'Images', extensions: IMAGE_EXTENSIONS }];
  if (input.directory !== null) request.defaultPath = input.directory;
  const answer = await deps.port.pick(client, request);
  if (!('paths' in answer)) return { files: [] }; // cancelled, or no client to ask
  const files: PickedFile[] = [];
  for (const path of answer.paths) {
    if (input.kind === 'directory') {
      files.push({ path, name: basename(path), bytes: 0, mediaType: 'inode/directory', data: null });
      continue;
    }
    let bytes: number;
    try {
      const info = await stat(path);
      if (info.isDirectory()) {
        files.push({ path, name: basename(path), bytes: 0, mediaType: 'inode/directory', data: null });
        continue;
      }
      if (!info.isFile()) continue;
      bytes = info.size;
    } catch {
      continue; // gone between the dialog and the read
    }
    const mediaType = MEDIA_TYPES[extname(path).toLowerCase()] ?? null;
    const cap = input.pathsOnly === true ? -1 : input.upload ? UPLOAD_FILE_MAX_BYTES : mediaType === 'application/pdf' ? PDF_MAX_BYTES : mediaType !== null && ATTACHABLE_IMAGES.has(mediaType) ? (deps.imageMaxBytes ?? IMAGE_MAX_BYTES) : -1;
    const data = bytes <= cap ? (await readFile(path)).toString('base64') : null;
    files.push({ path, name: basename(path), bytes, mediaType, data });
  }
  return { files };
}

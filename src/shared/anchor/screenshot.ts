// A comment's screenshot as the image block the agent receives (E3 execution document, Design §9): the one path main
// opens for an anchored comment. It is realpath-resolved (so a symlink is judged by where it points), must lie under an
// allowed root (`<userData>/`, where E2's and E4's captures live, or the parent session's own directories, by E5's
// containment check), be a regular file of at most 5 MiB (the API's per-image bound), and is typed by its magic bytes,
// never by its name. Every refusal names its reason, which the composer's sheet shows. UX wave U5a
// (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, decision 2): moved here from src/services/side/, its
// checks unchanged, so the app's main process builds a send's content (`side.comment.content`) with the same reader the
// machine's side does; nothing under src/main/ imports src/services/ (eslint.config.js, P5 O3-C rule B).
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import type { ContentBlock } from '@shared/graph/events';
import { MAX_SEND_IMAGE_BYTES } from '@shared/engine/session-state-store';
import { within } from '../machine/home-folders';
import { InvalidSideInput } from './invalid';

export class ScreenshotRefused extends InvalidSideInput {
  // `at`: where the comment whose screenshot this is sits in the command's input, before its `screenshot` (UX wave U5a:
  // a later comment of several; empty for the one comment of today's inputs)
  constructor(
    readonly reason: string,
    at: readonly (string | number)[] = [],
  ) {
    super([...at, 'screenshot'], `screenshot: ${reason}`);
    this.name = 'ScreenshotRefused';
  }
}

export async function readScreenshotBlock(path: string, roots: readonly string[]): Promise<ContentBlock> {
  const { mediaType, data } = await readScreenshot(path, roots);
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

export async function readScreenshot(path: string, roots: readonly string[]): Promise<{ mediaType: NonNullable<ReturnType<typeof imageTypeOf>>; data: string }> {
  const real = await realpath(path).catch(() => null);
  if (real === null) throw new ScreenshotRefused('not found');
  const allowed = await Promise.all(roots.map((root) => realpath(root).catch(() => null)));
  if (!allowed.some((root) => root !== null && within(real, root))) throw new ScreenshotRefused('not under an allowed root');
  // O_NONBLOCK: a FIFO (or a device) under a root opens at once rather than holding a libuv thread until a writer
  // comes; the regular-file check below refuses it, and a regular file reads the same either way
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (handle === null) throw new ScreenshotRefused('not found');
  try {
    const stat = await handle.stat();
    // the checked path still names the opened file: nothing swapped a component of it between the check and the open
    const now = await lstat(real).catch(() => null);
    if (now === null || now.dev !== stat.dev || now.ino !== stat.ino || (await realpath(path).catch(() => null)) !== real) throw new ScreenshotRefused('changed while it was read');
    if (!stat.isFile()) throw new ScreenshotRefused('not a regular file');
    if (stat.size > MAX_SEND_IMAGE_BYTES) throw new ScreenshotRefused('larger than 5 MiB');
    const bytes = await handle.readFile();
    if (bytes.length > MAX_SEND_IMAGE_BYTES) throw new ScreenshotRefused('larger than 5 MiB'); // grew since the stat
    const mediaType = imageTypeOf(bytes);
    if (mediaType === null) throw new ScreenshotRefused('not a PNG, JPEG, GIF or WebP');
    return { mediaType, data: bytes.toString('base64') };
  } finally {
    await handle.close();
  }
}

// E11 F2b (Q4, owner-decided): the comment composer's thumbnail of the screenshot it will send (`side.screenshot.preview`),
// read through the same checks as the send, as a data URL (the renderer's CSP admits `data:` images; the renderer
// cannot read a file under `userData` itself).
export async function screenshotPreview(path: string, roots: readonly string[]): Promise<string> {
  const { mediaType, data } = await readScreenshot(path, roots);
  return `data:${mediaType};base64,${data}`;
}

const startsWith = (bytes: Buffer, prefix: readonly number[], at = 0) => prefix.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

function imageTypeOf(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}

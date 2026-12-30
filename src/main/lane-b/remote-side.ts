// RW10 G10, P4: a side thread opened on another machine (`side.thread.open`), and the picture of a comment's screenshot
// while it is written. A screenshot is a file of this Mac (the in-app browser's crop, under `<userData>`), so what goes is
// the picture itself, in the one act that opens the thread, and no path does: as a file sent ahead (`files.upload`) it
// would be left in that session's folder, and would ask for `manage` where opening the thread doesn't. The act is one
// operation, asked about until its end is known (`answered`, ./remote.ts), and goes at once or not at all: a thread the
// person stopped waiting for is not started later.
import { InvalidSideInput } from '@shared/anchor/invalid';
import { readScreenshot, screenshotPreview } from '@shared/anchor/screenshot';
import { ipcError } from '@shared/ipc/errors';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { REMOTE_INLINE_MAX_BYTES } from '@shared/ipc/schema/remote';

type OpenInput = CommandInput<'side.thread.open'>;
type Comment = Omit<Extract<OpenInput['from'], { kind: 'comment' }>, 'kind' | 'more'>;
type Refused = Extract<CommandResult<CommandName>, { ok: false }>;

export const PICTURES_TOO_LARGE = 'The screenshots are too large to go to another machine together. Remove one, then send again.';

/** The input as it goes to the machine: every screenshot its bytes, and no path. Null `pictures` is a build without them. */
export async function threadForThere(input: OpenInput, pictures: string | null): Promise<{ ok: true; input: OpenInput } | Refused> {
  if (input.from.kind !== 'comment') return { ok: true, input };
  const { more, ...first } = input.from;
  try {
    const from = { ...first, ...(await withPicture(first, pictures, ['from'])), ...(more && { more: await Promise.all(more.map((comment, at) => withPicture(comment, pictures, ['from', 'more', at]))) }) };
    const there = { ...input, from };
    if (Buffer.byteLength(JSON.stringify(there)) > REMOTE_INLINE_MAX_BYTES) return { ok: false, error: ipcError('invalid_input', PICTURES_TOO_LARGE) };
    return { ok: true, input: there };
  } catch (error) {
    return refused(error);
  }
}

async function withPicture(comment: Comment, pictures: string | null, at: (string | number)[]): Promise<Comment> {
  const { screenshot: _path, ...anchor } = comment.anchor;
  const { screenshot, picture: _given, ...rest } = comment; // a window sends none
  if (screenshot === null) return { ...rest, anchor, screenshot: null };
  try {
    return { ...rest, anchor, screenshot: null, picture: await readScreenshot(screenshot.path, pictures === null ? [] : [pictures]) };
  } catch (error) {
    throw error instanceof InvalidSideInput ? new InvalidSideInput([...at, ...error.path], error.message) : error;
  }
}

/** `side.screenshot.preview` of a comment in another machine's chat: this Mac's own picture, whether or not that machine is there. */
export async function previewHere({ screenshot }: CommandInput<'side.screenshot.preview'>, pictures: string | null): Promise<CommandResult<CommandName>> {
  try {
    return { ok: true, value: { dataUrl: await screenshotPreview(screenshot.path, pictures === null ? [] : [pictures]) } };
  } catch (error) {
    return refused(error);
  }
}

function refused(error: unknown): Refused {
  if (!(error instanceof InvalidSideInput)) throw error;
  return { ok: false, error: ipcError('invalid_input', error.message, [{ path: error.path, message: error.message }]) };
}

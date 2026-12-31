// A file one of the owner's messages links, fetched from its Mac at the moment the owner opens it on the hosted page
// (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 4). The page presses `file` (./press.ts), which
// names the message and the link as the message holds it; the Mac answers with a receipt, and where it sends the file,
// with a record of a kind of its own that lapses an hour later. Both are a wire format between builds.
//
// The kind is its own, and not `inbox`: a head never waits behind a video on its way up, and a Mac whose build does not
// know the act lists no such kind, by which the page knows to leave that Mac's links as plain names.
//
// Pure: no Node builtin and no DOM.
import * as z from 'zod';
import { LINKED_KINDS } from '../attached-files/linked';

export const MESSAGE_FILE_KIND = 'message-file';
/** Moved when a build makes other records of the same files. */
export const MESSAGE_FILE_PROJECTION = 1;
/** How old a press may be when the Mac reads the file: a file that changed long after the tap must not go up. */
export const FILE_PRESS_MS = 2 * 60_000;
/** How long a file's record stands after it was sent: the hub drops the bytes a day after the last record that names them. */
export const FILE_KEPT_MS = 3_600_000;

/** What the file was as it was read; its bytes are the envelope's one file, none for an empty one. */
export const MessageFileBodySchema = z.object({
  v: z.literal(1),
  name: z.string().min(1),
  kind: z.enum(LINKED_KINDS), // by its bytes, as the local page tells it
  bytes: z.number().int().nonnegative(),
  changedAt: z.iso.datetime(),
});
export type MessageFileBody = z.infer<typeof MessageFileBodySchema>;

/** Why no file was sent. `gone`: no such file, or no such link of that message's; `large`: past what the store takes. */
export const FILE_TROUBLES = ['gone', 'folder', 'failed', 'large'] as const;
export type FileTold = (typeof FILE_TROUBLES)[number];

const Head = { v: z.literal(1), key: z.string(), act: z.literal('file') };
/** A `file` press's receipt: the record the file goes in, or why there is none. */
export const FileReceiptSchema = z.union([z.object({ ...Head, record: z.string().min(1) }), z.object({ ...Head, why: z.enum(FILE_TROUBLES) })]);
export type FileReceipt = z.infer<typeof FileReceiptSchema>;

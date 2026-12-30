// X10. Only the commit can address the bridge. All parts name the same files, conversation, launch
// and enrollment, with one digest of the raw bytes; no path on this machine is accepted.
import { z } from 'zod';
import { REMOTE_UPLOAD_PART_BYTES, SavePartSchema } from '@shared/ipc/schema/files';
import { BYTES_MAX, FILES_MAX, MEDIA_TOTAL, MEDIA_TYPES, typeOf } from '@shared/transfer/media';
import { IncomingParts } from '@shared/transfer/incoming';

const size = z.number().int().positive().max(MEDIA_TOTAL);
const file = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  mediaType: z.enum(Object.keys(MEDIA_TYPES) as [keyof typeof MEDIA_TYPES, ...Array<keyof typeof MEDIA_TYPES>]),
  bytes: size,
}).refine((f) => f.bytes <= BYTES_MAX[f.mediaType]);
const schema = z.strictObject({
  session: z.string().min(1),
  files: z.array(file).min(1).max(FILES_MAX),
  part: SavePartSchema.extend({ bytes: size, offset: z.number().int().nonnegative().max(MEDIA_TOTAL) }),
}).refine(({ files, part }) => files.reduce((sum, f) => sum + f.bytes, 0) === part.bytes && part.offset < part.bytes);

type Input = z.infer<typeof schema>;
type Sender = { member: string; device: string };
export function takesMedia(last: boolean): (args: unknown) => boolean {
  return (args) => {
    const result = schema.safeParse(args);
    if (!result.success) return false;
    const { part } = result.data;
    return (part.offset + REMOTE_UPLOAD_PART_BYTES >= part.bytes) === last;
  };
}

export class TerminalMedia {
  readonly #parts = new IncomingParts(MEDIA_TOTAL);

  // Called only after the offer's check. The endpoint replaces part.id with one scoped to this admission.
  prefix(who: Sender, { session, files, part }: Input) {
    const next = this.#parts.accept(who, { session, files }, part);
    if (Buffer.isBuffer(next)) throw new Error('expected another part');
    return next;
  }

  finish(who: Sender, { session, files, part }: Input) {
    const body = this.#parts.accept(who, { session, files }, part);
    if (!Buffer.isBuffer(body)) throw new Error('unfinished transfer');
    let at = 0;
    const attachments = files.map(({ name, mediaType, bytes }) => {
      const b = body.subarray(at, at + bytes);
      at += bytes;
      if (typeOf(b) !== mediaType) throw new Error('unexpected file type');
      return { name, mediaType, data: b.toString('base64') };
    });
    return { session, delivery: 'queued-turn', attachments };
  }
}
export type MediaPart = Input;

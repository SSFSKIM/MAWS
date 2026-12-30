// One of ssh's questions, as a dialog asks it: of the run that adds a machine (../ipc/schema/ssh) and of the ones that keep
// it running (./update). `id` names it to the answer, which is never logged.
import * as z from 'zod';

const OriginSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('host'), host: z.string(), destination: z.boolean() }),
  z.strictObject({ kind: z.literal('this-mac') }),
  z.strictObject({ kind: z.literal('unknown') }),
]);
const id = z.number().int().positive();
export const SshPromptSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('host-key'), origin: OriginSchema, keyType: z.string().nullable(), fingerprint: z.string().nullable(), kept: z.boolean().nullable(), text: z.string(), id }),
  z.strictObject({ kind: z.literal('passphrase'), origin: z.strictObject({ kind: z.literal('this-mac') }), key: z.string(), again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('password'), origin: OriginSchema, again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('challenge'), origin: OriginSchema, text: z.string(), again: z.boolean(), id }),
  z.strictObject({ kind: z.literal('confirm'), text: z.string(), id }),
  z.strictObject({ kind: z.literal('notice'), text: z.string(), id }),
]);
export type SshPromptShown = z.infer<typeof SshPromptSchema>;

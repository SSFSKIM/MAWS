// What sminos publishes of the messages a session sent to sessions on other machines (RW10's X11; doperpowers'
// `sminos/types/fates/`, whose schema this is): the shape as it crosses, and its reading. A step and a reason stay the
// words sminos wrote, since an older MAWS may stand between: whoever shows one reads it through `readFate`. Pure.
import * as z from 'zod';

export const FateRecipientSchema = z.strictObject({
  n: z.number().int().nonnegative(), // its place in the message's own list
  session: z.string().min(1), // the engine's session id
  alias: z.string(),
  agent: z.string().optional(), // the subagent of it that the message was for
  machine: z.string().optional(), // only beside what that machine said
  step: z.string(),
  why: z.string().optional(),
  at: z.string().optional(),
});
export const FateMessageSchema = z.strictObject({
  id: z.string().min(1),
  project: z.string().min(1), // the project or channel whose log holds it
  ref: z.string().min(1), // what the tool that sent it answered with; one may name several messages
  at: z.string(),
  to: z.array(FateRecipientSchema).min(1),
});
/** One session's, the oldest first. `session`: the engine session whose messages they are, null where it has none yet. */
export const MessageFatesSchema = z.strictObject({ session: z.string().nullable(), messages: z.array(FateMessageSchema) });
export type FateRecipient = z.infer<typeof FateRecipientSchema>;
export type FateMessage = z.infer<typeof FateMessageSchema>;
export type MessageFates = z.infer<typeof MessageFatesSchema>;

export const NO_FATES: MessageFates = { session: null, messages: [] };

// A key a later sminos adds is dropped, and a recipient or a message of another shape left out by itself.
const recipientOf = (value: unknown): FateRecipient[] => {
  const read = FateRecipientSchema.strip().safeParse(value);
  return read.success ? [read.data] : [];
};
const messageOf = (value: unknown): FateMessage[] => {
  const read = FateMessageSchema.extend({ to: z.array(z.unknown()) }).strip().safeParse(value);
  const to = read.success ? read.data.to.flatMap(recipientOf) : [];
  return read.success && to.length > 0 ? [{ ...read.data, to }] : [];
};

/** The messages of `session`'s listing; null for anything that is not its listing (another version, another session's). */
export function parseFates(text: string, session: string): FateMessage[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const listing = z.object({ v: z.literal(1), session: z.literal(session), messages: z.array(z.unknown()) }).safeParse(value);
  return listing.success ? listing.data.messages.flatMap(messageOf) : null;
}

// What a line of a list says of files (RW10 G11, P4; ./list.ts), and both texts of an instruction for the person who is
// about to have one replace the other. It is what the app's own window has: names of files, and those two texts.
import * as z from 'zod';
import { MachineRefSchema } from '../machine/ref';

/** Of a skill or an instruction, beside its line. A file that looks like it holds a key is one of the line's options, `chosen`, by its path. */
export const ListedFileSchema = z.strictObject({
  files: z.number(), // all of this Mac's, or of the one that is there where it is removed
  bytes: z.number(),
  goes: z.number(), // the files that go with the line itself
  /** Its options without one of which nothing of it goes, by name; null: it goes anyhow. */
  must: z.array(z.string()).nullable(),
  programs: z.array(z.string()), // of what goes
  differ: z.number(), // files that are there otherwise
  newer: z.strictObject({ files: z.number(), at: z.number() }).nullable(), // of those, the ones that are newer there, and when the last of them was changed
  stay: z.array(z.string()), // files only the other machine has in it
  both: z.boolean(), // a text that takes the place of another one: it can be ticked once both were asked for
  kind: z.enum(['skill', 'memory', 'rule', 'agent', 'command', 'style']),
});
export type ListedFile = z.infer<typeof ListedFileSchema>;

export const BothInputSchema = z.strictObject({ machine: MachineRefSchema, question: z.string(), at: z.number().int().nonnegative() });
/** `look`: one of them isn't what was shown any more. `key`: the other machine's holds one, so it isn't sent here. */
export const BothAnswerSchema = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('both'), here: z.string(), there: z.string() }),
  z.strictObject({ is: z.literal('none'), why: z.enum(['look', 'here', 'key', 'key-here', 'too-large', 'unread', 'offline', 'gone']) }),
]);
export type BothAnswer = z.infer<typeof BothAnswerSchema>;

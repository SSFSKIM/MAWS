// The presses of this app that ask another machine for a restart of one of its parts, as main keeps them
// (src/main/machines/presses.ts), the window draws them and ./condition words them. What crosses to the machine is
// ./restart's.
import * as z from 'zod';
import { StopsSchema, type RestartPart, type Stops, type StopsItem } from './restart';

export const RESTART_PRESSES = ['restart-chats', 'restart-terminals', 'end-older-terminals'] as const;
export type RestartPress = (typeof RESTART_PRESSES)[number];
export const isRestart = (press: string | null): press is RestartPress => (RESTART_PRESSES as readonly (string | null)[]).includes(press);
/** Ending the terminals of an older service is the same act on the machine: it asks that service to exit. */
export const partOf = (press: RestartPress): RestartPart => (press === 'restart-chats' ? 'chats' : 'terminals');

/**
 * What became of a press that left this Mac: `sent`, nobody said yet; `taken`, the machine took it, and does it now or at a
 * quiet moment; `forgotten`, its MAWS was restarted while the press waited there; `lost`, nobody can say any more whether it
 * did anything; `undone`, it did nothing, or was given up while it waited; `again`, the part was restarted for it and has stopped since.
 */
export const PRESS_STANDS = ['sent', 'taken', 'forgotten', 'lost', 'undone', 'again'] as const;
/** Why the machine couldn't do it yet, where it says so: until it can, the press would do nothing. */
export const NOT_YET = ['no-room', 'no-write', 'older'] as const;
export const PressedSchema = z.strictObject({ press: z.enum(RESTART_PRESSES), at: z.string(), stands: z.enum(PRESS_STANDS), why: z.enum(NOT_YET).optional() });
export type Pressed = z.infer<typeof PressedSchema>;

/** What an answer for the terminals' part says of terminals that run on in an older service, where that part is well; null: it doesn't say. */
export const olderIn = ({ can, stops, known }: Stops): boolean | null => (stops.length > 0 ? can === 'yes' : known.stops ? false : null);

/** What stops or goes on, as the window is told it: each by the id the machine itself has for it, which is no address here. */
const NamedSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('session'), session: z.string() }),
  z.strictObject({ kind: z.literal('terminal'), terminal: z.string(), session: z.string().optional(), chat: z.string().optional(), cwd: z.string() }),
  z.strictObject({ kind: z.literal('page'), session: z.string() }),
]);
export type Named = z.infer<typeof NamedSchema>;
export const namedOf = (item: StopsItem): Named => {
  if (item.kind !== 'terminal') return item;
  const { ptyId, ...rest } = item;
  return { ...rest, terminal: ptyId };
};

/** What a press would stop, as main asked it. `question`: what the restart names, held by main; null: there is nothing to press. */
export const StopsAnswerSchema = z.discriminatedUnion('answered', [
  z.strictObject({ answered: z.literal(true), question: z.string().nullable(), can: StopsSchema.shape.can, quiet: StopsSchema.shape.quiet, stops: z.array(NamedSchema), goesOn: z.array(NamedSchema), known: StopsSchema.shape.known }),
  z.strictObject({ answered: z.literal(false), why: z.string() }),
]);
export type StopsAnswer = z.infer<typeof StopsAnswerSchema>;
export type StopsAsked = Extract<StopsAnswer, { answered: true }>;
/** `sent`: it left, and what came of it is told with the machine's state. `refused`: nothing was done. */
export const RestartAnswerSchema = z.discriminatedUnion('is', [z.strictObject({ is: z.enum(['taken', 'sent']) }), z.strictObject({ is: z.literal('refused'), why: z.string() })]);
export type RestartAnswer = z.infer<typeof RestartAnswerSchema>;

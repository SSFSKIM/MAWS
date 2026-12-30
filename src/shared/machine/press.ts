// The presses of this app that ask another machine for a restart of one of its parts, as main keeps them
// (src/main/machines/presses.ts), the window draws them and ./condition words them. What crosses to the machine is
// ./restart's.
import * as z from 'zod';
import { StopsSchema, type RestartPart } from './restart';

export const RESTART_PRESSES = ['restart-chats', 'restart-terminals', 'end-older-terminals'] as const;
export type RestartPress = (typeof RESTART_PRESSES)[number];
export const isRestart = (press: string | null): press is RestartPress => (RESTART_PRESSES as readonly (string | null)[]).includes(press);
/** Ending the terminals of an older service is the same act on the machine: it asks that service to exit. */
export const partOf = (press: RestartPress): RestartPart => (press === 'restart-chats' ? 'chats' : 'terminals');

/**
 * What became of a press that left this Mac: `sent`, nobody said yet; `taken`, the machine took it, and does it now or at a
 * quiet moment; `forgotten`, its MAWS started anew while the press waited there; `lost`, nobody can say any more whether it
 * did anything; `undone`, it did nothing; `again`, the part was restarted for it and has stopped since.
 */
export const PRESS_STANDS = ['sent', 'taken', 'forgotten', 'lost', 'undone', 'again'] as const;
export const PressedSchema = z.strictObject({ press: z.enum(RESTART_PRESSES), at: z.string(), stands: z.enum(PRESS_STANDS) });
export type Pressed = z.infer<typeof PressedSchema>;

/** What a press would stop, as main asked it. `question`: what the restart names, held by main; null: there is nothing to press. */
export const StopsAnswerSchema = z.discriminatedUnion('answered', [
  z.strictObject({ answered: z.literal(true), question: z.string().nullable(), can: StopsSchema.shape.can, stops: StopsSchema.shape.stops, goesOn: StopsSchema.shape.goesOn, known: StopsSchema.shape.known }),
  z.strictObject({ answered: z.literal(false), why: z.string() }),
]);
export type StopsAnswer = z.infer<typeof StopsAnswerSchema>;
export type StopsAsked = Extract<StopsAnswer, { answered: true }>;
/** `sent`: it left, and what came of it is told with the machine's state. `refused`: nothing was done. */
export const RestartAnswerSchema = z.discriminatedUnion('is', [z.strictObject({ is: z.enum(['taken', 'sent']) }), z.strictObject({ is: z.literal('refused'), why: z.string() })]);
export type RestartAnswer = z.infer<typeof RestartAnswerSchema>;

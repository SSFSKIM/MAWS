// A press on another machine's parts (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): what it would
// stop, asked of the machine first, and the restart itself. The endpoint answers both (src/endpoint/machine-restart.ts);
// main asks, and keeps what was asked until it is known what came of it (src/main/machines/presses.ts).
//
// Neither answer says a count, a time, a reason or that something is left out: a manager who can't see somebody's work must
// not learn from here that there is any. The window adds, always, that other people's work there may be interrupted.
import * as z from 'zod';

/** The endpoint answers `MACHINE_STOPS_CALL` and takes `MACHINE_RESTART_ACT`; asked of nobody who didn't list it. */
export const MACHINE_RESTART_CAPABILITY = 'rl2.machine-restart';
export const MACHINE_STOPS_CALL = 'machine.stops';
/** `machine-admin`, with its step-up, under the endpoint's own ledger. */
export const MACHINE_RESTART_ACT = 'machine.restart';

export const RESTART_PARTS = ['chats', 'terminals'] as const;
export type RestartPart = (typeof RESTART_PARTS)[number];
export const STOPS_OF = [...RESTART_PARTS, 'update'] as const;
export type StopsOf = (typeof STOPS_OF)[number];

/** The asker's own words for chats that aren't started yet and hold terminals there (`pty.spawnIn`), so that those are told too. */
const chats = z.array(z.string().min(1).max(128)).max(64).optional();
export const StopsInputSchema = z.strictObject({ of: z.enum(STOPS_OF), chats });
export type StopsInput = z.infer<typeof StopsInputSchema>;

/** A session by the id the machine lists it under; a terminal by its own, with who holds it; a page an agent has open, by its session. */
const ItemSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('session'), session: z.string() }),
  z.strictObject({ kind: z.literal('terminal'), ptyId: z.string(), session: z.string().optional(), chat: z.string().optional(), cwd: z.string() }),
  z.strictObject({ kind: z.literal('page'), session: z.string() }),
]);
export type StopsItem = z.infer<typeof ItemSchema>;
const word = z.string().min(1).max(64);

/**
 * `can`: `yes`, with the word `start` a restart brings back; `nothing`, there is none to press (the part is well, rests, or
 * holds only what this reader isn't told of: one answer for all three); or why the machine can't: `no-room` (its free space
 * is too small), `no-write` (what is asked couldn't be written down), `older` (a part from before it could be handed over).
 * An update has no word. `known` false: it couldn't all be told; what is listed is true all the same.
 */
export const StopsSchema = z.object({
  can: z.enum(['yes', 'nothing', 'no-room', 'no-write', 'older']),
  start: word.optional(),
  asked: z.literal(true).optional(), // a press on that part is out and hasn't happened yet; with a fault only
  quiet: z.literal(true).optional(), // it happens at the next quiet moment: a side question that waits and a sign-in under way may end
  stops: z.array(ItemSchema),
  goesOn: z.array(ItemSchema),
  known: z.object({ stops: z.boolean(), goesOn: z.boolean() }),
});
export type Stops = z.infer<typeof StopsSchema>;

export const RestartArgsSchema = z.strictObject({ part: z.enum(RESTART_PARTS), start: word, chats });
export type RestartArgs = z.infer<typeof RestartArgsSchema>;
/** Why nothing was done, the code of a failed act. `changed`: what was shown isn't what is there. `busy`: one is out on that part already. */
export const RESTART_REFUSALS = ['changed', 'busy', 'setup-running', 'no-room', 'no-write', 'older'] as const;
export type RestartRefusal = (typeof RESTART_REFUSALS)[number];
/** Taken: the same whether it acts at once or waits for a quiet moment. */
export const RestartResultSchema = z.object({ taken: z.literal(true) });

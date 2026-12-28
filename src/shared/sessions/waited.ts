// A message that waited on another Mac for this machine (RW6; docs/doperpowers/specs/2026-12-27-rw6-operations-design.md,
// "Messages that wait"; as built, 2026-12-28-rw6-wait-report.md): what `session.send.waited` carries, and what may be said
// to it. Nothing goes into a conversation that moved on since the person wrote, and whoever finds that something doesn't
// hold does nothing and says which of these it was.
import * as z from 'zod';
import { SessionStatedSchema } from './stated';

/** An endpoint lists it that takes `session.send.waited`. */
export const WAITED_SENDS_CAPABILITY = 'rl2.waited-sends';

/** The longest a message waits, from the person's choice. */
export const WAITS_MS = 24 * 60 * 60 * 1000;
/** How much further ahead `until` may read on this machine's clock than a choice made this moment would. */
export const WAITS_SKEW_MS = 5 * 60 * 1000;

/** What it was written under: `point`, where the conversation stood in the view it was written in, neither half null; `standing`, the standing's mark; `until`, in ms, the end of its day. */
export const WaitedSchema = z.strictObject({
  text: z.string().min(1),
  point: z.strictObject({ name: z.string().min(1), mark: z.string().min(1) }),
  standing: z.string().min(1),
  until: z.number().int(),
});
export type Waited = z.infer<typeof WaitedSchema>;

/**
 * - `moved`: the conversation isn't where it was, or that can't be shown; something runs, waits or is held there;
 *   another process has the session; it is archived;
 * - `stopped`: someone stopped the session, or it ended by a fault;
 * - `start`: it was at rest and couldn't be started;
 * - `late`: `until` has passed;
 * - `standing`: it is no longer the sender's alone under the same mark;
 * - `again`: nothing of that was found, and it wasn't decided either: the same operation made anew may go.
 */
export const WAITED_WHY = ['moved', 'stopped', 'start', 'late', 'standing', 'again'] as const;
export type WaitedWhy = (typeof WAITED_WHY)[number];

/** `sent`: it entered the conversation, as the row `messageUuid`. `not-sent`: the engine was given nothing, and won't be. */
export const WaitedOutcomeSchema = z.union([z.strictObject({ outcome: z.literal('sent'), messageUuid: z.string().min(1) }), z.strictObject({ outcome: z.literal('not-sent'), why: z.enum(WAITED_WHY) })]);
export type WaitedOutcome = z.infer<typeof WaitedOutcomeSchema>;

/** How long the endpoint's look at the rights and the standing holds for the engine host's step: past it, `again`. */
export const WAITED_LOOK_MS = 3_000;

/**
 * What a machine states of sessions now, asked for by a Mac that keeps something of them and may have none of them open
 * (`endpoint.stated`, of an endpoint that lists `rl2.waited-sends`): each as its `checkout` feed would say it, in the order
 * asked; null where it can't be told now. One the asker may not view is not theirs: `{yours: false}`. `id`: an app
 * session's own (`B`), or a terminal's as the endpoint names it (`A`).
 */
export const STATED_CALL = 'endpoint.stated';
export const StatedCallSchema = z.strictObject({ sessions: z.array(z.strictObject({ lane: z.enum(['A', 'B']), id: z.string().min(1) })).min(1).max(50) });
export const StatedAnswerSchema = z.object({ stated: z.array(SessionStatedSchema.nullable()) });

const WAITED_MAX_BYTES = 1024 * 1024;
/** Whether `text` is a plain message: nothing a composer or the engine reads as a command, shell input or a memory. */
export const plainWaitedText = (text: string): boolean => /^\s*[^\s/!#]/.test(text) && new TextEncoder().encode(text).length <= WAITED_MAX_BYTES;

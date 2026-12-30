// A press that starts another machine's session (RW10 G2; docs/doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-
// design.md, "A press belongs to what it was made on"; as built, 2026-12-30-rw10-pressed-acts-report.md). A person's Send
// wakes one from any state but stopped by a person, as one operation: `session.send.waking`, which wakes and hands the words
// over under one id. A setting or a command this Mac would start the engine for wakes only the conversation it was pressed
// on, shown at rest (`session.acquire`'s `pressed`). What belongs to a launch (a request, a task, a waiting message) wakes
// nothing. An app from before this says nothing of its press; the machine then starts a session only where no act on
// something that ended can be behind the request (src/services/sessions/waking.ts).
//
// The tab and Peers read one answer. A terminal session's is its own sminos's to give (G8); until then its press is refused
// `no-wake`. The words are RW10's X11's: `undelivered`, and why.
import * as z from 'zod';
import { ConversationPointSchema } from './conversation';

/** An endpoint lists it that takes `session.send.waking`, and `pressed` on `session.acquire`. */
export const PRESSED_WAKES_CAPABILITY = 'rl2.pressed-wakes';
export const WAKING_SEND = 'session.send.waking';
/** The sends a machine starts the session for before any ledger of its claims them: from its receipt on, one asked about is in progress. */
export const WAKES_FIRST: ReadonlySet<string> = new Set(['session.send.waited', WAKING_SEND]);

/**
 * Why a press didn't start the session, or its words didn't go. Nothing of them is kept anywhere:
 * - `stopped`: a person stopped it; it starts for a press that says so (`resume`);
 * - `moved`: another conversation is there now, or this one went on since;
 * - `archived`; `elsewhere`, a terminal or a job has it; `cwd`, its folder is gone; `trust`, the folder asks to be trusted there;
 *   `relay`, its model's relay doesn't answer; `failed`, it was tried (`said`: the machine's own sentence);
 * - `busy`: nothing was decided and nothing was done;
 * - `older`: the app that asked is from before `pressed`, and what it asked for can't be told from an act on what has ended;
 * - `no-wake`: that session is not this app's to start.
 */
export const WAKING_WHY = ['stopped', 'moved', 'archived', 'elsewhere', 'cwd', 'trust', 'relay', 'failed', 'busy', 'older', 'no-wake'] as const;
export type WakingWhy = (typeof WAKING_WHY)[number];

/** `why` is read as any word: a newer machine's code this build doesn't know is drawn as the step alone. */
export const UndeliveredSchema = z.object({ step: z.literal('undelivered'), why: z.string(), said: z.string().optional() });
export type Undelivered = { step: 'undelivered'; why: WakingWhy; said?: string };
export const isUndelivered = (value: unknown): value is z.infer<typeof UndeliveredSchema> => typeof value === 'object' && value !== null && (value as { step?: unknown }).step === 'undelivered';

/** What a setting or a command was pressed on: the conversation, and where it stood where the machine had said so. */
export const PressedOnSchema = z.strictObject({ conversation: z.string().min(1), point: ConversationPointSchema.optional() });
export type PressedOn = z.infer<typeof PressedOnSchema>;

/** The person's sentence for `why`, after "Not sent: " and its like. `machine`, the session's. */
export function wakingWords(why: string, machine: string, said?: string): string {
  switch (why) {
    case 'stopped':
      return `the session was stopped on ${machine}`;
    case 'moved':
      return `the conversation on ${machine} is another one now`;
    case 'archived':
      return `the session is archived on ${machine}`;
    case 'elsewhere':
      return `a terminal or a background job on ${machine} has the session`;
    case 'cwd':
      return `the session’s folder is gone on ${machine}`;
    case 'trust':
      return `${machine} asks whether to trust the session’s folder. Open the session there`;
    case 'relay':
      return `${machine} can’t reach the session’s model`;
    case 'busy':
      return `${machine} is busy; try again in a moment`;
    case 'older':
      return `MAWS on this Mac is older than on ${machine}, and can’t start this session there. Update MAWS here`;
    case 'no-wake':
      return `this session was started in a terminal, and can’t be started from here yet. Start it on ${machine}`;
    case 'failed':
      return said === undefined ? `${machine} couldn’t start the session` : `${machine} couldn’t start the session: ${said}`;
    default:
      return `${machine} didn’t take it`;
  }
}

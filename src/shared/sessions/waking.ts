// A press that starts another machine's session (RW10 G2; docs/doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-
// design.md, "A press belongs to what it was made on"; as built, 2026-12-30-rw10-pressed-acts-report.md). A person's Send
// wakes one from any state but stopped by a person, as one operation: `session.send.waking`, which wakes and hands the words
// over under one id. A setting or a command this Mac would start the engine for wakes only the conversation it was pressed
// on, shown at rest (`session.acquire`'s `pressed`). What belongs to a launch (a request, a task, a waiting message) wakes
// nothing. An app from before this says nothing of its press; the machine then starts a session only where no act on
// something that ended can be behind the request (src/services/sessions/waking.ts).
//
// The tab and Peers read one answer. A stopped terminal's is its own sminos's to give (G8), under the engine session
// alone. The words are RW10's X11's (./fate.ts): `undelivered`, and why.
import * as z from 'zod';
import type { AcquireOutcome } from './setup';
import { ConversationPointSchema } from './conversation';
import { fateWords, type FateWhy } from './fate';

/** An endpoint lists it that takes `session.send.waking`, and `pressed` on `session.acquire`. */
export const PRESSED_WAKES_CAPABILITY = 'rl2.pressed-wakes';
export const WAKING_SEND = 'session.send.waking';
export const TERMINAL_WAKES_CAPABILITY = 'rl2.terminal-wakes';
export const TERMINAL_WAKING_SEND = 'sminos.send.waking';
/** The sends a machine starts the session for before any ledger of its claims them: from its receipt on, one asked about is in progress. */
export const WAKES_FIRST: ReadonlySet<string> = new Set(['session.send.waited', WAKING_SEND]);

/**
 * Why a press didn't start the session, or its words didn't go. Nothing of them is kept anywhere:
 * - `stopped`: a person stopped it; it starts for a press that says so (`resume`);
 * - `moved`: another conversation is there now, or this one went on since;
 * - `archived`; `elsewhere`, a terminal or a job has it; `cwd`, its folder is gone; `trust`, the folder asks to be trusted there;
 *   `relay`, its model's relay doesn't answer; `start-failed`, it was tried (`said`: the machine's own sentence);
 * - `busy`: nothing was decided and nothing was done;
 * - `older`: the app that asked is from before `pressed`, and what it asked for can't be told from an act on what has ended;
 * - `no-wake`: that session is not this app's to start;
 * - a terminal: `ended-unexplained` asks like `stopped`. Its settings, history, protected folder or mode may prevent a start.
 */
export const WAKING_WHY = ['stopped', 'ended-unexplained', 'config', 'transcript', 'protected', 'mode', 'moved', 'archived', 'elsewhere', 'cwd', 'trust', 'relay', 'start-failed', 'busy', 'older', 'no-wake'] as const satisfies readonly FateWhy[];
export type WakingWhy = (typeof WAKING_WHY)[number];
export const isWakingWhy = (value: unknown): value is WakingWhy => (WAKING_WHY as readonly unknown[]).includes(value);

/** `why` is read as any word: a newer machine's code this build doesn't know is drawn as the step alone. */
export const UndeliveredSchema = z.object({ step: z.literal('undelivered'), why: z.string(), said: z.string().optional() });
export type Undelivered = { step: 'undelivered'; why: WakingWhy; said?: string };
export const isUndelivered = (value: unknown): value is z.infer<typeof UndeliveredSchema> => typeof value === 'object' && value !== null && (value as { step?: unknown }).step === 'undelivered';

/** What a setting or a command was pressed on: the conversation, and where it stood where the machine had said so. */
export const PressedOnSchema = z.strictObject({ conversation: z.string().min(1), point: ConversationPointSchema.optional(), host: z.string().min(1).max(64).optional() });
export type PressedOn = z.infer<typeof PressedOnSchema>;

/** The person's sentence for `why`, after "Not sent: " and its like: X11's (./fate.ts). `machine`, the session's. */
export const wakingWords = (why: string, machine: string, said?: string): string =>
  (!isWakingWhy(why) ? null : fateWords({ step: 'undelivered', why }, machine, said).why) ?? `${machine} didn’t take it`;

const WHY_OF: Readonly<Record<Exclude<AcquireOutcome['status'], 'ready'>, WakingWhy>> = {
  needs_trust: 'trust', relay_unreachable: 'relay', held: 'elsewhere', archived: 'archived', missing_directory: 'cwd', refused: 'start-failed', invalid: 'start-failed', failed: 'start-failed',
};
/** Why an acquisition that ended with `status` left the session as it was. */
export const undeliveredWhy = (status: unknown): WakingWhy => (typeof status === 'string' && Object.hasOwn(WHY_OF, status) ? WHY_OF[status as keyof typeof WHY_OF] : 'start-failed');

/** What wasn't done, of the acts that belong to a launch or to a conversation at rest. */
const NOT: Readonly<Record<string, string>> = {
  'session.addDirectory': 'Not added',
  'session.bash': 'Not run', 'session.memoryAppend': 'Not saved',
  'connectors.signInDynamicServer': 'Not signed in',
  'session.acquire': 'Not started', 'session.send': 'Not sent', 'session.steer': 'Not sent', 'session.stopTask': 'Not stopped',
  'maws.ask.answer': 'Not answered', 'maws.pane.answer': 'Not answered', 'session.sideQuestion': 'Not asked', 'side.question.clear': 'Not cleared',
  'session.rewind': 'Not rewound', 'session.rewindFiles': 'Files not restored', 'session.reloadPlugins': 'Not reloaded', 'session.reloadSkills': 'Not reloaded', 'session.tellAgent': 'Not sent', 'session.mcpReconnect': 'Not reconnected',
  'session.steer.cancel': 'Not taken back', 'session.steer.sendNow': 'Not sent now', 'session.generateTitle': 'No title made', 'session.forget': 'Not removed',
};
/** A press on what an earlier launch of the session showed. */
export const STARTED_AGAIN = (machine: string): string => `the session on ${machine} has started again since`;
/** The same, where only the launch's end is known. */
export const ENDED_SINCE = (machine: string): string => `the session on ${machine} has ended since, or started again`;
/** A rewind's, or an edit's: the window doesn't show where the conversation stands now. */
export const WENT_ON = (machine: string): string => `the conversation on ${machine} went on since`;
/** The sentence of a press that ended with nothing done. */
export const notPressedWords = (command: string, why: string): string => `${NOT[command] ?? 'Not changed'}: ${why}`;

export const REWIND_ACTS: ReadonlySet<string> = new Set(['session.rewind', 'session.rewindFiles']);
/**
 * The settings and commands this Mac too would start the engine for. One starts it on another machine only where it was
 * pressed on that conversation shown at rest, which the machine checks (`session.acquire`'s `pressed`).
 */
export const WAKES_AT_REST: ReadonlySet<string> = new Set([
  'session.setModel', 'session.setEffort', 'session.setThinking', 'session.setPermissionMode', 'session.sideQuestion',
  'session.mcpToggle', 'session.mcpReconnect', 'session.reloadPlugins', 'session.reloadSkills', 'session.applyFlagSettings', 'session.bash', 'session.memoryAppend', 'session.addDirectory', ...REWIND_ACTS,
]);
/** Those that belong to the launch they were pressed on: with it gone they start nothing, and touch no successor. */
export const LAUNCH_ACTS: ReadonlySet<string> = new Set([
  'mods.setSessionOverride',
  'session.queue.edit', 'session.queue.promote', 'session.queue.setPaused', 'session.queue.hold', 'session.queue.remove',
  'session.steer.cancel', 'session.steer.sendNow', 'session.stopTask', 'maws.ask.answer', 'maws.pane.answer', 'side.question.clear',
  'session.forget', 'session.setKeep', 'session.generateTitle', 'session.tellAgent', 'connectors.signInDynamicServer',
]);
/**
 * Those that start a session of their own, and nothing of the one they are made from: each is one operation, on a machine the
 * person owns signed with no prompt (src/main/device/step-up.ts).
 */
export const OWN_STARTS: ReadonlySet<string> = new Set(['session.spawn', 'session.fork', 'side.thread.open']);
/**
 * The acts a window says what it showed for. A Stop and an answer carry their own, and a person's message is its record's
 * (`intent.send`); a send by itself is a control's (Compact, a relay to an agent), and belongs to its launch.
 */
export const PRESSED_ON_ACTS: ReadonlySet<string> = new Set([
  'session.acquire', 'session.send', 'session.steer', ...WAKES_AT_REST, ...LAUNCH_ACTS,
  'laneA.command', 'laneA.model', 'laneA.btw', 'laneA.compact', 'laneA.stopAgent', 'laneA.tell', // a terminal's, for its own launch (src/main/lane-a/remote.ts)
]);

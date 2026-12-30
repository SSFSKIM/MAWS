// X2 `session.*` (charter §12 C1 *IPC registry composition*). Each child adds its entries as one delimited block and
// spreads it into the exported registries; C3's block is the engine host's per-session surface.
import * as z from 'zod';
import { SURFACE_VALUE_MAX } from '../../engine/surface';
// C3 start: the engine host's `session.*` commands and events (C3 execution document, Interfaces "X2 — commands and
// events"). Owner engine-host; every input names the session `appSessionId`. Each command is one of the three deadline
// shapes (immediate, bounded under 8 s, operation), named per command in src/engine-host/ipc.ts.
import { AttentionItemSchema } from '../../graph/attention';
import { AutoModeRefusalCodeSchema, PermissionModeSchema } from '../../graph/enums';
import { SessionEventSchema } from '../../graph/events';
import { OPENING_MAX_BYTES } from '../../graph/light-event'; // RW5
import { PlaceSchema } from '../../graph/history-place';
import { HistorySoughtSchema } from '../../graph/history-window';
import { AgentIdSchema, AppSessionIdSchema, EventIdSchema, MessageUuidSchema, RequestIdSchema, TaskIdSchema } from '../../graph/ids';
import { RequestAnswerSchema } from '../../engine/answers';
import { EffortSchema, LaunchSpecSchema } from '../../engine/launch-spec';
import { RouteSchema } from '../../engine/route'; // P5 O7 M9
import { OperationEventSchema, OperationOutcomeSchema, OperationReceiptSchema, SESSION_OPERATIONS_MAX } from '../../engine/operations';
import { RelayHealthSchema } from '../../engine/relay-health';
import { RewindFilesOutcomeSchema, RewindOutcomeSchema } from '../../engine/rewind-outcome';
import { PendingSteerSchema, QueueEntrySchema, QueuePauseReasonSchema, QueueStateSchema, SendContentSchema } from '../../engine/session-state-store'; // C7: QueuePauseReasonSchema; W1: PendingSteerSchema
import { EngineSessionStatusSchema } from '../../engine/status';
import {
  ExportConversationResponseSchema,
  GetBinaryVersionResponseSchema,
  GetContextUsageResponseSchema,
  GetHooksListingResponseSchema,
  GetMemoryDialogResponseSchema,
  GetSandboxDialogResponseSchema,
  GetSessionCostResponseSchema,
  GetSettingsResponseSchema,
  GetSkillsDialogResponseSchema,
  GetStatusResponseSchema,
  GetUsageResponseSchema,
  GetWorkspaceDiffResponseSchema,
  ListModelsResponseSchema,
  ListPermissionRulesResponseSchema,
  McpAuthenticateResponseSchema, // P4-AGG M4
  McpStatusResponseSchema,
  SetCwdResponseSchema,
} from '../../wire/control';
// C3 end
// C4 start: the record side, projects, drafts and replay (C4 execution document, Interfaces "X2 additions")
// (AppSessionIdSchema and MessageUuidSchema come with C3's imports above.)
import { ProjectIdSchema, SessionIdSchema } from '@shared/graph/ids';
import { OrgKeySchema } from '@shared/machine/org-key'; // P5 O6 M5
import { ForeignHolderSchema, ReaderStateSchema, SessionRecordSchema } from '@shared/graph/session';
// C4 end
// C7 start: the composer's prompt history shapes (C7 execution document, Interfaces "X2 additions")
import { HistoryEntrySchema, PastedContentSchema } from '../../composer/history-entry';
// C7 end
// C10 start (AppSessionIdSchema, MessageUuidSchema, EffortSchema come with C3's imports above; ProjectIdSchema and
// SessionRecordSchema with C4's)
import { RemovalPreviewSchema } from '../../sessions/worktree';
import { SessionHolderSchema } from '@shared/graph/session';
import { FirstMessageSchema, ForkTargetSchema, LocationSchema, SetupIntentPatchSchema, SetupIntentSchema, TrustDecisionSchema } from '../../sessions/intent';
import { AcquireOutcomeSchema, SetupEventSchema, SetupResourcesSchema, StartOutcomeSchema } from '../../sessions/setup'; // P2-A: AcquireOutcomeSchema
import { TrustStateSchema } from '../../sessions/trust';
// C10 end
import { LaunchContextSchema, SetupOpenedSchema, type CommandSpec } from './common';
import { FolderAskerSchema } from './folder'; // RW9 F6
import { SendUploadsSchema } from './files'; // P5 O7 M8: a send's uploads
import { PtyIdSchema } from './pty'; // P5 O6 M1: takeOverPane's ptyId, branded for the address codec (loose, so its JSON Schema is the plain string's)
// P2-C start (2026-10-09)
import { PromptHistoryEventSchema } from '../../graph/events';
import { SessionCapabilitiesSchema } from './session-capabilities'; // P5 O5 M5
import { MessageFatesSchema } from '../../sessions/fates'; // RW10 G7
// P2-C end
import { ObservedFactsAnswerSchema } from '../../engine/observed-facts'; // P2-A
import { TELL_TEXT_MAX } from '../../maws/tell'; // the direct tell
import { WaitedOutcomeSchema, WaitedSchema } from '../../sessions/waited'; // RW6
import { PressedOnSchema, UndeliveredSchema } from '../../sessions/waking'; // RW10 G2
// R2 start
import {
  ClientAddressSchema, ClientModuleSchema, PaneRosterSchema, PlacedRowSchema, RenderAnswerSchema, ScrollSiteSchema, SURFACE_SITES, SurfaceAnswerSchema, SurfaceElementSchema,
  SurfaceNotificationSchema, SurfaceReplySchema, SurfaceViewportSchema, TextRunSchema,
} from '../../engine/surface';
// R2 end

// C3 start
const input = <S extends z.ZodRawShape>(shape: S) => z.strictObject({ appSessionId: AppSessionIdSchema, ...shape });
/**
 * RW1's delayed controls: the launch and the open turn a Stop was pressed on, as the window showed them (`turnId` null:
 * no turn was open, a message written whose turn had not started, so the Stop is bound to the launch alone). A Stop that
 * reaches a later launch or a later turn is refused rather than run, and never resumes a process to stop it.
 * RW8: `message`, with no turn open, a message on its way to another machine that the window showed: main stops the turn
 * that opens for it, if one does soon (src/main/lane-b/remote.ts, `turnOfMessage`). It never leaves main.
 */
export const PresentedStopSchema = z.strictObject({ launchId: z.string(), turnId: EventIdSchema.nullable(), message: MessageUuidSchema.optional() });
export type PresentedStop = z.infer<typeof PresentedStopSchema>;
/**
 * RW1: the RL2 capability of an endpoint that takes a Stop bound to an identified
 * turn (`presented` with a turnId) and hands it only to an engine host that checks it; a device sends a bound Stop only
 * where its peer listed it, carried as the act's `requires` so a later channel's older peer refuses it, never unbound.
 */
export const TURN_BOUND_STOP_CAPABILITY = 'rl2.turn-bound-stop';
/** RW1: the refusal of a bound Stop whose launch or turn no longer stands, the engine host's (issues.refusal) and main's. */
export const STALE_STOP = 'stale-stop';
const host = <I extends z.ZodType, O extends z.ZodType>(i: I, o: O) => ({ input: i, output: o, owner: 'engine-host' as const });
const read = <O extends z.ZodType>(o: O) => host(input({}), o); // a structured read answers the typed response of the same name

// W13: `binary_version` is retired with the pin; a missing binary and one that prints no version are `binary_missing`.
export const LAUNCH_REFUSALS = ['already_live', 'binary_missing', 'replay_disabled', 'settings_conflict'] as const;
export const LaunchResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('launching'), session: EngineSessionStatusSchema }), // readiness arrives as session.status
  z.strictObject({ status: z.literal('relay_unreachable'), health: RelayHealthSchema }),
  z.strictObject({ status: z.literal('refused'), reason: z.enum(LAUNCH_REFUSALS), message: z.string() }),
]);
export type LaunchResult = z.infer<typeof LaunchResultSchema>;

// O10 M8: `historyUnavailable` (present only as true) says part of the range asked for is gone: the ring had dropped it
// and the journal could not be read back, so the answer is the ring's alone. `complete` can't say so, a page's limit
// setting it false too, and seqs skip, so a reader can't tell a gap from the events alone.
// `earlier` (present only when older history remains) is the cursor a disk-backed answer gives for the page before its
// first event, asked as `before` (docs/doperpowers/plans/2026-10-30-long-transcript-window.md). `sought` answers a
// disk read's `seek`: where the page stands to the message a jump looks for (HistorySoughtSchema). `cronHistory`, on a
// disk-backed newest window with older history, is the cron calls before it that a whole-history read counts, with their
// results and their turns' starts (history-window.ts `cronHistoryOf`), so the Scheduled section lists every job.
// `olderMessage` (present only as true, beside `earlier`) says the history before the answer holds a message the agent
// sent the person with a message tool, so the to-human view is in force over a window that holds none.
// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, acceptance 12): `omitted` (present only with a
// `maxBytes` read) is what a page left out because it alone passes the budget: one transcript event (`seq` null), or one
// row of a live launch (its `seq`, its `events`). Such a page carries no events, and its cursor moves past what it left
// out (`earlier` for a window, `lastSeq` for a live page), so the next page goes on beyond it.
export const EVENTS_MIN_BYTES = 4096; // the least `maxBytes`: an answer's envelope and cursor always fit
export const OmittedItemSchema = z.strictObject({ conversation: SessionIdSchema, event: EventIdSchema, kind: z.enum(['user.message', 'assistant.block.complete', 'tool.use', 'tool.result', 'subagent.started']), at: z.string() });
export type OmittedItem = z.infer<typeof OmittedItemSchema>;
export const EventsOmittedSchema = z.strictObject({ events: z.number().int().positive(), bytes: z.number().int().positive(), seq: z.number().int().nullable(), items: z.array(OmittedItemSchema).max(32).optional() });
// 2026-11-24, tail-first (minor 63): `provisional`, a newest window the engine host read from the transcript's end while
// its read from the start runs, answered only to a read that asked for one; that read's `fs.followState` `following`
// says the window it then answers is there.
export const EventsSnapshotSchema = z.strictObject({ events: z.array(SessionEventSchema), lastSeq: z.number().int(), complete: z.boolean(), historyUnavailable: z.literal(true).optional(), earlier: EventIdSchema.optional(), sought: HistorySoughtSchema.optional(), cronHistory: z.array(SessionEventSchema).optional(), omitted: EventsOmittedSchema.optional(), provisional: z.literal(true).optional(), olderMessage: z.literal(true).optional() });
export type EventsSnapshot = z.infer<typeof EventsSnapshotSchema>;

// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): a launch as an opening carries it. `events` is every
// event of the launch, in order; `light` names those whose long texts were cut, by their place in it, each with its cuts
// (`shared/graph/light-event.ts`). The marks travel beside the events, so an event here has the shape it has everywhere.
// `lightThrough` is where the content to ask for ends; `earlier` and `olderMessage` are `session.events`'. The live events
// go on after `lastSeq` and `lastIdx`, a row and a place in it (-1: before the first; every host that lists `engine.opening` says it). One asked for `after` a place in
// the launch the reader stood in says so, and carries the events since by the same rule, with neither of the two: the
// reader has them. `OPENING_MAX_BYTES` of events is the most one carries, which a launch of some hundred MB would pass:
// it opens by `session.events`, as on a host that knows no opening.
// `text`: a whole launch as one text, in place of `events` and `light` (then empty), so that who passes it on reads none of
// it; its reader spells it out (`spelled`, src/shared/graph/light-event.ts) before the events are checked.
export const LaunchPlaceSchema = z.strictObject({ seq: z.number().int().nonnegative(), idx: z.number().int().min(-1) });
// RW10 G13: a count is the number of things of that sort, not the number left out.
// 'omitted' alone counts events skipped because even their scalar ids alone exceed the bound. Absence
// before 'from' is never evidence against a thing, even when all the open things fit.
const count = z.number().int().nonnegative();
const ShortSchema = z.strictObject({ turns: count, waits: count, work: count, now: count, jobs: count, blocked: count, teammates: count, last: count, names: count, omitted: count }).partial();
export type OpeningShort = z.infer<typeof ShortSchema>;
const outcomes = z.strictObject({ running: count, completed: count, failed: count, stopped: count, exited: count, unknown: count });
/** Replaced whole, never added to by a reader. Tasks excludes agents. */
export const LaunchTallySchema = z.strictObject({
  launchId: z.string().min(1), agents: outcomes, tasks: outcomes, reviews: z.strictObject({ evaluated: count, flagged: count }), blocked: count, prompts: count,
});
export type LaunchTally = z.infer<typeof LaunchTallySchema>;

/**
 * A first:true ask alone gets kind and build. 'after' continues exactly at after; 'whole' and
 * 'first' replace everything, even on a reconnect. In a 'first', events strictly before from
 * are witnesses: fold them, don't draw them. short names incomplete sorts. For either replacement,
 * olderMessage is yes when present, no when absent and olderMessageKnown, else still unknown:
 * read session.earlier before {seq:0,idx:-1} after paint for the transcript's answer. The opening
 * never waits for that read. An old ask still has neither kind nor build and uses RW5's cursor.
 */
export const OpeningSchema = z.strictObject({
  kind: z.enum(['whole', 'after', 'first']).optional(), build: z.string().min(1).optional(), from: LaunchPlaceSchema.optional(), short: ShortSchema.optional(), olderMessageKnown: z.boolean().optional(),
  launchId: z.string().min(1), events: z.array(SessionEventSchema), light: z.array(z.strictObject({ at: z.number().int().nonnegative(), cuts: z.array(z.tuple([z.string(), z.number().int().positive()])).min(1) })), text: z.string().max(OPENING_MAX_BYTES).optional(),
  lastSeq: z.number().int(), lastIdx: z.number().int().min(-1).optional(), after: LaunchPlaceSchema.optional(), lightThrough: z.number().int().nullable(), earlier: EventIdSchema.optional(), olderMessage: z.literal(true).optional(),
});
export type OpeningAnswer = z.infer<typeof OpeningSchema>;
/**
 * [from, before), plus witnesses strictly before from. Content travels in place of light
 * events. At beginning there are no more launch events; earlier and olderMessage are then
 * the transcript's. olderMessageKnown=false at the seam means it is still being read: retry
 * that seam alone, using the RW4 reading cursor meanwhile. Asking before {seq:0,idx:-1} reads just that seam. rows are the app's
 * own events for the same times, added by the services front or main.
 */
export const EarlierPageSchema = OpeningSchema.pick({ events: true, light: true, lightThrough: true, earlier: true, olderMessage: true }).extend({
  from: LaunchPlaceSchema, beginning: z.boolean(), short: ShortSchema, olderMessageKnown: z.boolean().optional(), rows: z.array(SessionEventSchema).optional(),
});
export type EarlierPage = z.infer<typeof EarlierPageSchema>;
export const CONTENT_MAX_BYTES = 16 * 1024 * 1024; // the most one content read may ask for: an event past it is not carried whole
export const ContentPageSchema = EventsSnapshotSchema.pick({ events: true, lastSeq: true, complete: true, historyUnavailable: true, omitted: true });
export type ContentPage = z.infer<typeof ContentPageSchema>;

// C7's `session.catalog` (coordinator, C7's asks): the engine's command catalogue as the wire carries it.
export const CatalogSchema = z.strictObject({
  commands: z.array(z.unknown()), agents: z.array(z.unknown()), skills: z.array(z.unknown()), terminalSlashCommands: z.array(z.unknown()), revision: z.number().int(),
});

const EngineRefused = z.strictObject({ ok: z.literal(false), message: z.string() }); // P4-AGG M4: the engine's error, in its words
const MemoryTargetSchema = z.strictObject({ kind: z.enum(['user', 'project', 'path']), path: z.string().nullable() });
const MessageUuidOutput = z.strictObject({ messageUuid: MessageUuidSchema });
const SendOutputSchema = z.strictObject({ messageUuid: MessageUuidSchema.nullable(), disposition: z.enum(['sent', 'queued']), queueId: z.string() });
// Peers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §8, §9): whether a send or a steer may resume a session
// with no live launch, judged where the resume is decided (main's remote lane B adapter; this Mac's host resumes nothing
// on a send, so it reads nothing of it, and it never crosses to another machine). Waiting for a launch already on its way
// is no resume. 'never': the Peers panel's send to a thread, refused `not-running` instead; 'standing': a thread Peers
// showed, resumed only once a read of sminos made then says it stopped or runs, refused with its standing otherwise.
const ResumeSchema = z.enum(['never', 'standing']);
export type Resume = z.infer<typeof ResumeSchema>;
/** The words of a resume `ResumeSchema` refused, which the window shows as they are. */
export const RESUME_REFUSED = { notRunning: 'The session is not running', ended: 'Ended', unknown: 'Could not check it with sminos' } as const;

// Ticket 851, M2: a prestart's key (what decides its launch beyond the spec, the spine's) and its owner (a spine root)
export const PrestartKeySchema = z.string().max(4096);
export const PrestartOwnerSchema = z.string().min(1).max(256);
// The xhigh panel (scalpel-2, finding 4): the spine's name for one `session.prestart` it sent, which a withdraw can name
// when the host's reply (its generation) never came back
export const PrestartRequestSchema = z.string().min(1).max(64);

// A remote Delete belongs to the conversation and launch the machine showed before confirmation.
const DeleteShownSchema = z.strictObject({ conversation: z.string().min(1), launch: z.string().min(1).nullable() });
export type DeleteShown = z.infer<typeof DeleteShownSchema>;

const c3Commands = {
  // lifecycle and state
  // P2-E1 start (2026-10-09): `artifactScope`, a side thread's ancestors nearest first (D10), a sibling of the spec so the
  // host never stores it (the stored spec's strict reader in an older build would move the state file aside)
  // Ticket 851, M2: `adopt`, a prestart's hidden row taken when its spec (but for `sessionId`), key and engine binary are
  // the ones asked (D4); otherwise a fresh launch. The answer's shape is a launch's, its status naming the engine session
  'session.launch': host(z.strictObject({ spec: LaunchSpecSchema, artifactScope: z.array(AppSessionIdSchema).max(16).optional(), adopt: z.strictObject({ key: PrestartKeySchema }).optional() }), LaunchResultSchema),
  // P2-E1 end
  'session.status': host(input({}), EngineSessionStatusSchema),
  // A session with no live stream here answers from its transcript, one bounded window at a time: `limit` null the
  // newest window and its `earlier` cursor, `limit` N the first N events, `before` the page before that cursor (from
  // the transcript, a live session's too), `agentId` that agent's events and its parent's reports on it. A live stream
  // answers from `afterSeq` as before, `agentId` filtering it alike (2026-10-30, the long-transcript window). `seek` on a
  // read from the transcript names a message a jump into history looks for; the answer's `sought` says where it is.
  // P5 O7 M4 (acceptance 12): `maxBytes` bounds the answer's UTF-8 JSON: a window's whole turns end where the next would
  // pass it (a turn alone past it is cut, never kept whole), a live page's whole rows likewise, and `earlier` or `lastSeq`
  // reaches what it left out, so a reader behind a bounded channel pages every window within it.
  // 2026-11-24, tail-first (minor 63): `provisional`, a newest window read from the transcript's end will do while the
  // engine host reads it from the start (a disk-backed session's newest, unbounded window; ignored otherwise)
  'session.events': host(input({ afterSeq: z.number().int().nullable(), limit: z.number().int().positive().nullable(), before: EventIdSchema.optional(), agentId: AgentIdSchema.optional(), seek: MessageUuidSchema.optional(), maxBytes: z.number().int().min(EVENTS_MIN_BYTES).optional(), provisional: z.literal(true).optional(), results: z.literal(true).optional() }), EventsSnapshotSchema),
  // RW5: a live launch's opening; null where there is none to give (no live stream here, or a light form that is not
  // whole, or past `OPENING_MAX_BYTES`), and `session.events` answers as ever. `after`, where the asker stands in the
  // launch it names: it is answered with what came since, or, that launch over, with the one here. `session.content`, the whole events of that launch after `after` up to
  // `through`, paged within `maxBytes` as `session.events` is (an `omitted` row alone passes them); null once the launch
  // the reader opened is not the one here. Asked only of a host that lists `engine.opening`. `session.recentContent`, the
  // newest of what an opening leaves light, up to `maxBytes` of it: asked with the opening, before its places are known, so
  // that a short first screen fills with no further exchange. Null where there is none; an older host doesn't know it.
  'session.opening': host(input({ first: z.literal(true).optional(), build: z.string().min(1).optional(), after: LaunchPlaceSchema.extend({ launchId: z.string().min(1) }).optional() }), z.strictObject({ opening: OpeningSchema.nullable() })),
  // Only a retry of a seam still being read reuses the previous look. The
  // first look of each opening must notice a newly written transcript.
  'session.earlier': host(input({ retry: z.literal(true).optional(), launchId: z.string().min(1), build: z.string().min(1), before: LaunchPlaceSchema, maxBytes: z.number().int().min(EVENTS_MIN_BYTES).max(CONTENT_MAX_BYTES) }), z.strictObject({ page: EarlierPageSchema.nullable() })),
  'session.tally': host(input({}), z.strictObject({ tally: LaunchTallySchema.nullable() })),
  'session.content': host(input({ build: z.string().min(1).optional(), launchId: z.string().min(1), after: z.number().int().nonnegative().nullable(), through: z.number().int().positive(), maxBytes: z.number().int().min(EVENTS_MIN_BYTES).max(CONTENT_MAX_BYTES) }), z.strictObject({ page: ContentPageSchema.nullable() })),
  'session.recentContent': host(input({ maxBytes: z.number().int().min(EVENTS_MIN_BYTES).max(CONTENT_MAX_BYTES) }), z.strictObject({ recent: z.strictObject({ launchId: z.string().min(1), page: ContentPageSchema }).nullable() })),
  // W7: `ifIdle` stops only while the process could end without losing work (`canYield`, decided in the host in the same
  // step as the stop); otherwise nothing happens and the answer says `skipped`. `unlessWorking`, a
  // person's archive: stops only a process that waits for the next prompt, decided and answered alike; a message waiting
  // in its queue holds it too, and a host of a build before it refuses the input rather than judge by less
  'session.stop': host(input({ reason: z.enum(['stop', 'archive']), ifIdle: z.boolean().optional(), unlessWorking: z.literal(true).optional(), shown: DeleteShownSchema.optional() }), z.strictObject({ exited: z.boolean(), code: z.number().int().nullable(), signal: z.string().nullable(), skipped: z.literal(true).optional() })),
  'session.pendingRequest': host(input({ requestId: RequestIdSchema }), z.strictObject({ event: SessionEventSchema.nullable() })),
  'session.catalog': host(input({}), CatalogSchema),
  // the composer: sends, the app queue, steer, interrupt, answers, `!` and `#`
  // P5 O7 M8 ("The attachment"): `uploads`, files of the session's upload root a remote device sent up, which the
  // machine's endpoint reads into `content` as document blocks before the act reaches the engine host (behind the
  // endpoint capability `rl2.upload-blocks`); the engine host takes a send only once they are read, and refuses one
  // that still carries them. Peers: `resume` (`ResumeSchema`)
  'session.send': host(input({ content: SendContentSchema, uploads: SendUploadsSchema.optional(), resume: ResumeSchema.optional() }), SendOutputSchema),
  // priority on 2.1.283: 'now' (the default; "Send now") preempts the running turn; 'next' (Enter while a turn runs, W1) folds into it at its next tool boundary (pass3/steer-next)
  'session.steer': host(input({ content: SendContentSchema, priority: z.enum(['now', 'next']).optional(), resume: ResumeSchema.optional() }), MessageUuidOutput),
  // W1: "Hold until the turn ends" on a pending `next` steer: withdrawn from the engine (`cancel_async_message`) into the app queue's end; refused once the engine started it (pass3/steer-next-cancelled)
  'session.queue.hold': host(input({ messageUuid: MessageUuidSchema }), QueueEntrySchema),
  'session.queue.list': host(input({}), QueueStateSchema),
  'session.queue.edit': host(input({ queueId: z.string(), content: SendContentSchema }), QueueEntrySchema),
  'session.queue.remove': host(input({ queueId: z.string() }), z.void()),
  // steers a queued entry out of the app queue with steer's priority ('now' when absent; C7's composer picks 'next' to fold it in)
  'session.queue.promote': host(input({ queueId: z.string(), priority: z.enum(['now', 'next']).optional() }), MessageUuidOutput),
  'session.queue.setPaused': host(input({ paused: z.boolean() }), z.void()),
  // W1: `holdEngineQueued` (the plain stop: ⌘., the Stop button, a route switch) first holds every waiting `next` steer in the app queue, so nothing runs after the interrupt
  // RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"): `presented`,
  // what the window showed when Stop was pressed (PresentedStopSchema), which the engine host holds the Stop to until it
  // writes the interrupt. Every window's Stop carries it (RW6); one without it, a route switch's, stops whatever runs
  'session.interrupt': host(input({ cancelEngineQueued: z.boolean(), holdEngineQueued: z.boolean().optional(), presented: PresentedStopSchema.optional() }), z.strictObject({ stillQueued: z.array(z.string()), cancelled: z.array(z.string()) })),
  // RL2's request-bound answer (REQUEST_BOUND_ANSWER_CAPABILITY): `presentedEventId`, the
  // `*.requested` event the answer's window showed, which every window's answer carries (RW6). The engine host delivers it
  // only while the request pending under the id is that event's; one sent over a link also only while the event is the
  // request's latest at its `host.op` claim (ops.ts). An answer without it is the unbound answer it was before
  'session.answer': host(input({ requestId: RequestIdSchema, answer: RequestAnswerSchema, presentedEventId: EventIdSchema.optional() }), z.strictObject({ outcome: z.enum(['delivered', 'not_pending', 'write_failed']) })),
  'session.bash': host(input({ command: z.string().min(1), cwd: z.string().min(1).optional() }), z.strictObject({ commandUuid: MessageUuidSchema })),
  'session.memoryAppend': host(input({ text: z.string().min(1).max(65_536) /* 64 KiB: the synchronous commit stays bounded (M5 re-review) */, target: MemoryTargetSchema }), z.strictObject({ path: z.string(), created: z.boolean() })),
  // mutations
  'session.setPermissionMode': host(input({ mode: PermissionModeSchema }), z.strictObject({ effective: PermissionModeSchema, refusal: AutoModeRefusalCodeSchema.nullable(), error: z.string().nullable() })),
  'session.setModel': host(input({ model: z.string().nullable() }), z.strictObject({ ok: z.boolean(), error: z.string().nullable(), code: z.string().nullable() })),
  'session.setEffort': host(input({ effort: EffortSchema.nullable() }), z.void()),
  'session.setThinking': host(input({ maxThinkingTokens: z.number().int().nonnegative().nullable(), display: z.enum(['summarized', 'omitted', 'highlights']).nullable() }), z.void()),
  'session.applyDirectory': host(input({
    directory: z.string().min(1),
    context: z.strictObject({ launchId: z.string().min(1), engineSessionId: z.string().min(1).nullable() }).nullable(),
  }), z.void()),
  'session.applyFlagSettings': host(input({ settings: z.record(z.string(), z.unknown()) }), z.void()),
  'session.stopTask': host(input({ taskId: TaskIdSchema }), z.void()),
  'session.rewind': host(input({ targetMessageUuid: MessageUuidSchema, lastSeenMessageUuid: MessageUuidSchema, files: z.boolean() }), RewindOutcomeSchema),
  // RW10 G2: `point`, where the conversation stood as it was pressed on another machine: nothing is restored once it went on
  'session.rewindFiles': host(input({ userMessageUuid: MessageUuidSchema, dryRun: z.boolean(), point: z.strictObject({ name: z.string().min(1), mark: z.string().min(1) }).optional() }), RewindFilesOutcomeSchema),
  'session.setCwd': host(input({ path: z.string(), trust: z.strictObject({ accepted: z.literal(true), directory: z.string() }).nullable() }), SetCwdResponseSchema),
  'session.renameSession': host(input({ title: z.string() }), z.void()),
  // operations: a receipt at the flushed write, completion through session.operation
  'session.generateTitle': host(input({ description: z.string(), persist: z.boolean() }), OperationReceiptSchema),
  'session.reloadPlugins': host(input({}), OperationReceiptSchema),
  'session.mcpReconnect': host(input({ serverName: z.string(), pressed: LaunchContextSchema.optional() }), OperationReceiptSchema),
  'session.mcpToggle': host(input({ serverName: z.string(), enabled: z.boolean() }), OperationReceiptSchema),
  'session.sideQuestion': host(input({ question: z.string(), retryOf: z.string().optional() }), OperationReceiptSchema), // E11: retryOf, the failed log entry a Retry asks again
  // structured reads
  'session.getUsage': read(GetUsageResponseSchema),
  'session.getContextUsage': host(input({ detail: z.enum(['summary', 'full']) }), GetContextUsageResponseSchema),
  'session.getSettings': read(GetSettingsResponseSchema),
  'session.listPermissionRules': read(ListPermissionRulesResponseSchema),
  'session.getHooksListing': read(GetHooksListingResponseSchema),
  'session.getMemoryDialog': read(GetMemoryDialogResponseSchema),
  'session.getSkillsDialog': read(GetSkillsDialogResponseSchema),
  'session.getSandboxDialog': read(GetSandboxDialogResponseSchema),
  'session.getWorkspaceDiff': read(GetWorkspaceDiffResponseSchema),
  'session.exportConversation': read(ExportConversationResponseSchema),
  'session.getStatus': read(GetStatusResponseSchema),
  'session.mcpStatus': read(McpStatusResponseSchema),
  // P4-AGG M4 (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, Design "Signing in"): the engine's own MCP
  // sign-in, main's alone (never bridged: the authorization URL stays in main, which opens it). Bounded: the engine
  // answers `mcp_authenticate` once its client is registered (134 to 234 ms against the fixture, spikes/p4-aggregator/
  // findings-m4.txt 8), `mcp_oauth_callback_url` once the code is exchanged. An engine refusal is the error's message.
  'session.mcpAuthenticate': host(input({ serverName: z.string(), redirectUri: z.string().nullable(), pressed: LaunchContextSchema.optional() }), z.union([z.strictObject({ ok: z.literal(true), answer: McpAuthenticateResponseSchema }), EngineRefused])),
  'session.mcpOAuthCallback': host(input({ serverName: z.string(), callbackUrl: z.string(), pressed: LaunchContextSchema.optional() }), z.union([z.strictObject({ ok: z.literal(true) }), EngineRefused])),
  'session.listModels': read(ListModelsResponseSchema),
  'session.getSessionCost': read(GetSessionCostResponseSchema),
  'session.getBinaryVersion': read(GetBinaryVersionResponseSchema),
} as const;

const c3Events = {
  'session.eventBatch': z.strictObject({ appSessionId: AppSessionIdSchema, events: z.array(SessionEventSchema).max(500) }), // batched per session every 16 ms; C4 emits the same for backfill and replay
  'session.status': z.strictObject({ appSessionId: AppSessionIdSchema, status: EngineSessionStatusSchema }),
  'session.queue': z.strictObject({
    appSessionId: AppSessionIdSchema, entries: z.array(QueueEntrySchema), paused: z.boolean(), pauseReason: QueuePauseReasonSchema.nullable().optional(), // C7: pauseReason
    steers: z.array(PendingSteerSchema).optional(), withdrawn: z.array(MessageUuidSchema).optional(), // W1
  }),
  'session.tally': z.strictObject({ appSessionId: AppSessionIdSchema, tally: LaunchTallySchema }),
  'session.brokerItems': z.strictObject({ appSessionId: AppSessionIdSchema, items: z.array(AttentionItemSchema) }), // internal: main's attention service
  'session.operation': OperationEventSchema,
  'session.forgotten': z.strictObject({ appSessionId: AppSessionIdSchema }), // internal (M5 review): archived or forgotten, live or exited; main's attention service retires the session
} as const;

export const C3_SESSION_COMMANDS = Object.keys(c3Commands) as (keyof typeof c3Commands)[];
// C3 end

// C4 start ------------------------------------------------------------------------------------------------------------
// The record side of the index in main (C4 execution document, Interfaces "X2 additions", `session.ts`): records,
// projects and drafts, owner main. Every command naming an app session id with no index row fails with `internal`
// `unknown app session: <id>`, except `session.get`, which answers null (an unstarted tab has an id and no row yet).
// Replay (M5): `session.replay.start` and `.fixtures` in main, `.launch` and `.control` in the engine host, which runs
// the replay (`.control` for an id the host knows nothing of is a no-op), and its `session.replay.progress`.

// C5's project shape (C5 execution document, "Main modules"), defined here and imported by C5: the `projects` row
// projected, `order` being its sort order. W11 (I5, additive): `hidden` is true for a project removed from the sidebar
// (`session.projects.remove`), absent otherwise; the list and its change event carry hidden projects so the renderer
// can keep them and their sessions out of the sidebar and offer them under "Hidden projects…".
// P5 O6 M5 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "`ProjectRecord.org`"; OX3, additive): the org
// project its machine derived for the directory, by sminos's rule (src/main/index/org-project.ts); absent until the
// machine has derived it, when the renderer draws the project as a row of its own.
export const ProjectOrgSchema = z.strictObject({
  key: OrgKeySchema, // the persisted identity: smns:…, remote:…, repo:…, folder:…
  name: z.string(),
  source: z.enum(['smns', 'remote', 'repository', 'folder']),
  smnsId: z.string().nullable(), // sminos's project id where one exists, for joins (O8)
});
export type ProjectOrg = z.infer<typeof ProjectOrgSchema>;
export const ProjectRecordSchema = z.strictObject({
  id: ProjectIdSchema,
  name: z.string(),
  directory: z.string(),
  order: z.number().int(),
  createdAt: z.string(),
  hidden: z.boolean().optional(),
  discovered: z.boolean().optional(), // UX1: discovered, not explicitly added to the sidebar
  org: ProjectOrgSchema.optional(), // P5 O6 M5
  // The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §F; additive), each with the
  // projects record's meaning (§A) and absent where it does not apply: `stated`, the row's own stored statement decides its
  // project (`org.smnsId`); `state`, its folder is not there or is another folder; `nameRev`, the counter of its last
  // rename; `remote`, its repository's observed remote key, whatever decided; `hub`, false when a `.smns` that names no hub
  // of this org decides its project.
  stated: z.enum(['minted', 'linked']).optional(),
  state: z.enum(['missing', 'replaced']).optional(),
  nameRev: z.number().int().positive().optional(),
  remote: z.string().optional(),
  hub: z.literal(false).optional(),
});
export type ProjectRecord = z.infer<typeof ProjectRecordSchema>;
// How design §8's rule decided a directory's project (Interfaces §F.3): a link, a minted id, a `.smns`, the repository's
// remote, or none of them (the machine's own project).
export const PROJECT_DECIDED_BY = ['link', 'minted', 'smns', 'remote', 'machine'] as const;
export type ProjectDecidedBy = (typeof PROJECT_DECIDED_BY)[number];
// A project act's refusals (Interfaces §G): `invalid_input`, its message starting `<code>: ` (`statements-unavailable: <reason>: `).
// `channel-id`: a link to a sminos declared channel's id (docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md, §D).
export const PROJECT_REFUSALS = [
  'not-a-directory', 'not-declared', 'statements-unavailable', 'unknown-project', 'not-a-hub-project', 'too-many-locations',
  'has-statement', 'into-and-own', 'changed', 'unresolved', 'channel-id',
] as const;
export type ProjectRefusal = (typeof PROJECT_REFUSALS)[number];
/** The RL2 capability an endpoint lists when it serves the project acts of Interfaces §G (src/endpoint/capabilities.ts, from M9). */
export const PROJECT_ACTS_CAPABILITY = 'rl2.project-acts';

// Every field optional, at least one present. `title` sets the MAWS-side override of the Title rule (`null` clears it);
// `generated` is never set by MAWS. "Mark all read" is `unread: false` plus `lastSeen`.
export const SessionPatchSchema = z
  .strictObject({
    title: z.strictObject({ text: z.string(), source: z.enum(['user', 'tool']) }).nullable().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    unread: z.boolean().optional(),
    lastSeen: z.strictObject({ messageUuid: MessageUuidSchema.nullable(), at: z.string() }).optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), { message: 'a patch sets at least one field' });
export type SessionPatch = z.infer<typeof SessionPatchSchema>;

// P5 O8 M6a (Interfaces §P; Decision Log, "M6a Task 1's fork"): a reader's update, the reader fields of SessionPatch alone
// (`title` and `archived` stay `session.update`'s, the owners'), at least one present; mapped as SessionPatch's are.
export const ReaderPatchSchema = z
  .strictObject({
    pinned: z.boolean().optional(),
    unread: z.boolean().optional(),
    lastSeen: z.strictObject({ messageUuid: MessageUuidSchema.nullable(), at: z.string() }).optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), { message: 'a patch sets at least one field' });
export type ReaderPatch = z.infer<typeof ReaderPatchSchema>;

// A composer draft: C7's Tiptap document, opaque here, and its attachments.
export const DraftSchema = z.strictObject({
  doc: z.unknown(),
  attachments: z.array(z.strictObject({ path: z.string(), kind: z.string() })),
  updatedAt: z.string(),
});
export type Draft = z.infer<typeof DraftSchema>;
// P5 O8 M6a (M6a's branch review, F1): `session.drafts.set`'s `replaces` names the draft a save replaces, by the `updatedAt`
// its writer gave it (null: none kept), and a save whose replaced draft is no longer the kept one is refused with these
// words. A device names it (RW6: this Mac's window too, whose row an owner's other device writes): main answers a draft
// act still out at the pending bound `timeout`, the act may land later, and acts are decided concurrently, so an older
// save could otherwise land over a newer one. Each `updatedAt` is
// compared for identity only, never ordered, so two devices' clocks never meet. A save naming none writes as before.
export const STALE_DRAFT_WORDS = 'session.drafts.set: the draft it replaces is no longer the one kept';
// UX wave U4a (decision 13; Interfaces D): a take-back's stage is saved and settled through two more values of `replaces`,
// so the command's schema does not change. The claim writes only where no draft with a document is kept (never written,
// or cleared); a settle form is the one save a stage kept at that revision lets through, and while a stage is kept every
// other save is refused (the fence). A store of an earlier build reads both as revisions it does not hold: stale.
export const DRAFT_CLAIM = 'claim:no-document';
export const settles = (updatedAt: string): string => `settle:${updatedAt}`;
export const DRAFT_KEPT_WORDS = 'session.drafts.set: a draft with a document is kept';
export const STAGED_DRAFT_WORDS = 'session.drafts.set: a message being taken back is kept';
/** `attrs.takeBack` of a stage's document: the message's name in the queue, which kind of name it is, and its row's time. */
export interface TakeBackMark { ref: string; kind: 'steer' | 'entry'; since: string }

// A replay fixture the index lists (M5 seeds and plays them).
export const ReplayFixtureSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['journal', 'transcript']),
  path: z.string(),
  sessionId: z.string().nullable(),
  addedAt: z.string(),
  lastPlayedAt: z.string().nullable(),
});
export type ReplayFixture = z.infer<typeof ReplayFixtureSchema>;

// Replay (M5; X8): a probe journal or a transcript JSONL, by absolute path, at 0.25× to 50× or everything at once.
export const ReplaySourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('journal'), path: z.string().refine((path) => path.startsWith('/'), 'an absolute path') }),
  z.strictObject({ kind: z.literal('transcript'), path: z.string().refine((path) => path.startsWith('/'), 'an absolute path') }),
]);
export type ReplaySource = z.infer<typeof ReplaySourceSchema>;
export const SpeedSchema = z.union([z.number().min(0.25).max(50), z.literal('instant')]);
export type Speed = z.infer<typeof SpeedSchema>;
export const REPLAY_STATES = ['running', 'paused', 'done', 'stopped', 'error'] as const;
export const ReplayProgressSchema = z.strictObject({
  appSessionId: AppSessionIdSchema,
  state: z.enum(REPLAY_STATES),
  index: z.number().int(), // rows (journal) or chain records (transcript) played so far
  total: z.number().int(),
  at: z.string().nullable(), // the recorded time of the last row played
  speed: SpeedSchema,
  message: z.string().nullable(),
});
export type ReplayProgress = z.infer<typeof ReplayProgressSchema>;

export const SESSION_CHANGE_CAUSES = ['discovered', 'facts', 'holder', 'update', 'live', 'replay'] as const;
export type SessionChangeCause = (typeof SESSION_CHANGE_CAUSES)[number];

const appSession = z.strictObject({ appSessionId: AppSessionIdSchema });
/** The most hits `session.search` answers (title matches first). */
export const SESSION_SEARCH_LIMIT = 50;
export const SEARCH_ENDED_CAPABILITY = 'rl2.search-ended';
export const SEARCH_PLACES_CAPABILITY = 'rl2.search-places';
/**
 * P5 O7 M6: the most sessions `session.search`'s `sessions` may name. The endpoint names the sessions a remote member
 * views, so the limit is spent on them rather than on sessions the answer's cut would drop.
 */
export const SESSION_SEARCH_SESSIONS_MAX = 10_000;
const c4Commands = {
  // RW10 X8 (docs/protocol/whose-session.md): `terminal`, asked of another machine: its terminal sessions too, each hit's
  // `appSessionId` the id its session is listed by and `lane: 'A'` on a terminal's. `sessionId` never leaves the machine, and `within` is never taken from another (src/endpoint/calls.ts).
  'session.search': {
    input: z.strictObject({
      query: z.string().max(1000), sessions: z.array(AppSessionIdSchema).max(SESSION_SEARCH_SESSIONS_MAX).optional(), terminal: z.literal(true).optional(),
      within: z.array(z.strictObject({ app: z.string().max(512), session: z.string().max(512).nullable() })).max(20 * SESSION_SEARCH_SESSIONS_MAX).optional(),
      // G5: ask for a place with each text hit. For a pre-upgrade index, repeat the search with that hit's opaque key to locate it.
      ended: z.literal(true).optional(), places: z.literal(true).optional(), locate: z.string().max(64).optional(),
    }),
    output: z.strictObject({
      hits: z.array(z.strictObject({
        appSessionId: AppSessionIdSchema, snippet: z.string().nullable(), lane: z.literal('A').optional(), sessionId: SessionIdSchema.nullable().optional(),
        ended: z.literal(true).optional(), lastAt: z.string().max(64).optional(), title: z.string().max(512).optional(), place: PlaceSchema.optional(), locate: z.string().max(64).optional(),
      })),
      indexing: z.boolean(), incomplete: z.boolean(), ended: z.enum(['filling', 'partial', 'complete']).optional(),
    }),
    owner: 'machine',
  },
  'session.list': {
    input: z.strictObject({ includeArchived: z.boolean().optional() }),
    output: z.strictObject({ sessions: z.array(SessionRecordSchema), revision: z.number().int() }),
    owner: 'machine',
  },
  'session.get': { input: appSession, output: SessionRecordSchema.nullable(), owner: 'machine' },
  // the record the index keeps of the session whose engine session is `session` now, or null; what a device asks another
  // machine for a session a terminal holds there (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md)
  'session.terminalRecord': { input: z.strictObject({ session: SessionIdSchema }), output: SessionRecordSchema.nullable(), owner: 'machine' },
  // pin, archive, mark read, C10's rename with provenance
  'session.update': { input: z.strictObject({ appSessionId: AppSessionIdSchema, patch: SessionPatchSchema }), output: SessionRecordSchema, owner: 'machine' },
  // P5 O8 M6a: the reader's own pinned, lastSeen and unread (the context's reader, the owners' when none), never the record
  'session.reader.update': { input: z.strictObject({ appSessionId: AppSessionIdSchema, patch: ReaderPatchSchema }), output: ReaderStateSchema, owner: 'machine' },
  // P5 O3-D (D13): `rows`, every project row the index holds (hidden ones, and those with no present session), for the
  // spine's view in another process (main's mirror, Interfaces §F)
  'session.projects.list': { input: z.void(), output: z.strictObject({ projects: z.array(ProjectRecordSchema), revision: z.number().int(), rows: z.array(ProjectRecordSchema).optional() }), owner: 'machine' },
  // realpathed; an existing directory is required; origin 'user'
  'session.projects.add': { input: z.strictObject({ directory: z.string() }), output: ProjectRecordSchema, owner: 'machine' },
  'session.projects.update': {
    input: z.strictObject({ id: ProjectIdSchema, patch: z.strictObject({ name: z.string().optional(), order: z.number().int().optional() }) }),
    output: ProjectRecordSchema,
    owner: 'machine',
  },
  // hides; rediscovery does not resurrect it
  // The project registry (Interfaces §G): `expect`, the path and project the row must still have, else `changed`
  'session.projects.remove': {
    // `opened` (M9's re-review, Fix 2): as link's, the opens its rule's reads of the row's folder go by
    input: z.strictObject({ id: ProjectIdSchema, expect: z.strictObject({ path: z.string(), project: z.string().nullable() }).optional(), opened: SetupOpenedSchema.optional() }),
    output: z.void(),
    owner: 'machine',
  },
  // The project registry (Interfaces §G): design §8's rule for a directory, changing nothing; a declared row's link set or
  // cleared; a declared row pointed at its folder's new path (its own path: "Use this folder")
  'session.projects.resolve': {
    // `opened` (M9's review 1, F1), as addFolder's: the endpoint's for another machine's owner, the asking member's opens
    input: z.strictObject({ directory: z.string(), opened: SetupOpenedSchema.optional() }),
    output: z.strictObject({ project: z.string().nullable(), by: z.enum(PROJECT_DECIDED_BY), at: z.string().nullable(), label: ProjectOrgSchema }),
    owner: 'machine',
  },
  'session.projects.link': {
    // `opened` (M9's review 1, Fix 1c; re-review, Fix 2): the endpoint's for another machine's owner, the opens its reads of
    // the row's folder go by. `expect` (panel 1, A2): the path the row must still have, else `changed`, as remove's
    input: z.strictObject({ id: ProjectIdSchema, into: z.string().min(1).nullable(), expect: z.strictObject({ path: z.string() }).optional(), opened: SetupOpenedSchema.optional() }),
    output: z.strictObject({ project: ProjectRecordSchema, restated: z.boolean() }),
    owner: 'machine',
  },
  'session.projects.relocate': {
    input: z.strictObject({ id: ProjectIdSchema, directory: z.string(), opened: SetupOpenedSchema.optional() }),
    output: z.strictObject({ project: ProjectRecordSchema, merged: z.boolean(), restated: z.boolean() }),
    owner: 'machine',
  },
  'session.drafts.get': { input: appSession, output: DraftSchema.nullable(), owner: 'machine' },
  'session.drafts.set': { input: z.strictObject({ appSessionId: AppSessionIdSchema, draft: DraftSchema.nullable(), replaces: z.string().nullable().optional() /* P5 O8 M6a: STALE_DRAFT_WORDS */ }), output: z.void(), owner: 'machine' },
  // RW10 G9: name the engine session even on a cold open, before the client knows the record. A write always names its base.
  'session.terminalDraft.get': { input: z.strictObject({ session: SessionIdSchema }), output: DraftSchema.nullable(), owner: 'machine' },
  'session.terminalDraft.set': { input: z.strictObject({ session: SessionIdSchema, draft: DraftSchema.nullable(), replaces: z.string().nullable() }), output: z.strictObject({ cleared: z.string() }).optional(), owner: 'machine' },
  // Main allocates the ids and the `kind: 'replay'` record, then dispatches session.replay.launch; a failed launch
  // removes the record again and fails with the launch's error (a `timeout` also cancels the launch on the host).
  'session.replay.start': {
    input: z.strictObject({ source: ReplaySourceSchema, speed: SpeedSchema }),
    output: z.strictObject({ appSessionId: AppSessionIdSchema, sessionId: SessionIdSchema, totalRows: z.number().int(), spanMs: z.number() }),
    owner: 'machine',
  },
  // The host-side start: loads and validates the source and binds the ids before any event; fails `internal` otherwise.
  'session.replay.launch': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, sessionId: SessionIdSchema, source: ReplaySourceSchema, speed: SpeedSchema }),
    output: z.strictObject({ totalRows: z.number().int(), spanMs: z.number() }),
    owner: 'engine-host',
  },
  // Also main's cancel of a launch in flight; an id the host knows nothing of is a no-op.
  'session.replay.control': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, action: z.enum(['pause', 'resume', 'stop']).optional(), speed: SpeedSchema.optional() }),
    output: z.void(),
    owner: 'engine-host',
  },
  'session.replay.fixtures': { input: z.void(), output: z.strictObject({ fixtures: z.array(ReplayFixtureSchema) }), owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// `revision` is one index-wide counter bumped on every session or project change; a consumer keeps the higher of
// snapshot and event (C5's rule).
const c4Events = {
  'session.changed': z.strictObject({ record: SessionRecordSchema, cause: z.enum(SESSION_CHANGE_CAUSES), revision: z.number().int() }),
  'session.removed': z.strictObject({ appSessionId: AppSessionIdSchema, revision: z.number().int() }),
  // the whole list, for C5's project tree (wave-2 ledger, d.6)
  'session.projects.changed': z.strictObject({ projects: z.array(ProjectRecordSchema), revision: z.number().int(), rows: z.array(ProjectRecordSchema).optional() }), // P5 O3-D: `rows`, as session.projects.list's
  // every 25 rows and on every state or speed change of a replay run
  'session.replay.progress': ReplayProgressSchema,
} as const satisfies Record<`session.${string}`, z.ZodType>;
// C4 end --------------------------------------------------------------------------------------------------------------

// C5 start: the read side the shell adds (C5 execution document, Interfaces "X2 — session.*, read side"): the digest
// of live facts and the visibility report C4's unread rule needs. Owner main.
export const SESSION_PHASES = ['starting', 'working', 'waiting', 'idle', 'exited', 'failed', 'foreign'] as const;
// working: a turn is running · waiting: the turn is blocked on a pending request · idle: process live, no turn
// exited: no live process (resumable from disk) · failed: the last turn or the process ended in error and nothing ran since
// foreign: holder is a terminal or background job (D-12) · starting: process launching, no turn yet
export type SessionPhase = (typeof SESSION_PHASES)[number];
// P2-A start (2026-10-09; X16, the P2 interface ledger §1): what an action can do with the session now, derived in main
// from the record, the engine host's process status and main's acquisition memory (src/main/sessions/availability.ts).
// Apart from the process status: an exited session is `resumable`, not an error. Declared here, before the digest that
// carries it.
export const AVAILABILITY = ['usable', 'starting', 'resumable', 'foreign_held', 'archived', 'missing_directory', 'needs_trust', 'failed'] as const;
export type Availability = (typeof AVAILABILITY)[number];
// P2-A end
export const SessionDigestSchema = z.strictObject({
  appSessionId: AppSessionIdSchema,
  phase: z.enum(SESSION_PHASES),
  activity: z.string().nullable(),            // while working: "Running bun test", "Editing src/app.ts", "Thinking", "Compacting"; else null
  lastAssistantLine: z.string().nullable(),   // first line of the latest completed assistant text block, ≤ 160 chars
  turnStartedAt: z.string().nullable(), lastTurnEndedAt: z.string().nullable(),
  context: z.strictObject({ percent: z.number(), totalTokens: z.number().int(), maxTokens: z.number().int(), autoCompactThreshold: z.number().int().nullable() }).nullable(),
  cost: z.strictObject({ totalUsd: z.number(), sinceSeenUsd: z.number() }).nullable(),
  childAgents: z.strictObject({ active: z.number().int(), done: z.number().int() }),
  pendingRequests: z.number().int(),
  revision: z.number().int(),                 // per session, monotonic; a consumer keeps the higher of snapshot and event
  // C12 start: the memory budget's released mark (charter §4.4; D1): the session's last exit was a release, and it has
  // not launched, been archived, or been taken by a terminal or background job since. Absent means not released. Main's
  // in-memory state of this app run (D-16), never persisted; the phase reads `idle` while it is set.
  // E10: `reason` tells the budget's release from the supervisor's idle release (no app connected), whose `limitKiB` is
  // null: the renderer words the two apart.
  released: z.strictObject({ at: z.string(), reason: z.enum(['budget', 'idle']), limitKiB: z.number().int().nullable() }).optional(),
  // C12 end
  // Work that goes on in the background, whether or not a turn runs: commands, monitors and agents, the agents that wait
  // on such work of their own (`waiting`, how many are known) among them. Of a session MAWS runs, the engine's own task
  // list; of one a terminal holds, driven through its bridge, the engine's record of the process, which says no number.
  // Absent for none, and from a service before wire minor 95.
  background: z.strictObject({ waiting: z.number().int() }).optional(),
  // RW10 G3: the engine sessions its last line, activity and context are of, each once: a record moves on to the next one
  // before what is said here does, and who may view only that one is not to be told of the last. Absent for none known.
  from: z.array(SessionIdSchema).optional(),
  availability: z.enum(AVAILABILITY), // P2-A (2026-10-09; X16): main's read model derives it at every commit
});
export type SessionDigest = z.infer<typeof SessionDigestSchema>;

const c5Commands = {
  'session.digests':    { input: z.void(), output: z.strictObject({ digests: z.array(SessionDigestSchema) }), owner: 'machine' },   // snapshot for a page that missed the events
  'session.setVisible': { input: z.strictObject({ appSessionId: AppSessionIdSchema, visible: z.boolean() }), output: z.void(), owner: 'machine' },
  // The launch mode main decided at app ready (select-source.ts), so the page can register the scenario's session
  // creator in mode `scenario` (the owner's design 2026-09-28: the stub stands in for C10's `session.create`).
  'session.launchMode': { input: z.void(), output: z.strictObject({ mode: z.enum(['index', 'scenario']) }), owner: 'machine' },
  // Debt wave 5 (additive X2, flagged to the architect): the events main synthesised for the session and keeps in its
  // read model (`isAppSynthesised`, as C10's route notice), oldest first, which no `session.events` snapshot carries.
  'session.appEvents': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ events: z.array(SessionEventSchema) }), owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const c5Events = {
  'session.digest': SessionDigestSchema,
} as const satisfies Record<`session.${string}`, z.ZodType>;
// C5 end --------------------------------------------------------------------------------------------------------------

// C7 start: the composer's additions (C7 execution document, Interfaces "X2 additions"). `session.catalogChanged` is the
// engine host's publication of C3's per-launch catalogue (the same `CatalogSchema` `session.catalog` answers), emitted
// whole whenever its revision moves; `revision` restarts with every launch, so a consumer keys it by `launchId`.
// `session.history.*` is main's: MAWS's own `<userData>/prompt-history.jsonl` and, read-only, the terminal's history.
const c7Commands = {
  'session.history.list': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, limit: z.number().int().positive().max(500) }),
    output: z.strictObject({ entries: z.array(HistoryEntrySchema) }),
    owner: 'machine',
  },
  'session.history.append': {
    // project: the directory an unstarted session will run in (its setup intent's location); main files the row under it
    // only when the session has no record yet, so the first prompt of a new session is recalled there once it starts
    input: z.strictObject({ appSessionId: AppSessionIdSchema, display: z.string().min(1).max(65_536) /* a prompt as typed; the bodies ride in pastedContents */, pastedContents: z.record(z.string(), PastedContentSchema), conversation: z.string().min(1).optional(), project: z.string().nullable().optional() }),
    output: z.void(),
    owner: 'machine',
  },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const c7Events = {
  'session.catalogChanged': z.strictObject({ appSessionId: AppSessionIdSchema, launchId: z.string(), catalog: CatalogSchema }),
} as const satisfies Record<`session.${string}`, z.ZodType>;
// C7 end --------------------------------------------------------------------------------------------------------------
// C10 start -----------------------------------------------------------------------------------------------------------
// Sessions, worktrees and trust (C10 execution document, "X2 additions"): the trust check (main: the trust reader over
// the engine's global config, read only), `session.forget` (the engine host: the state file and the journal, then
// `session.forgotten`; refused `already_live` while a process is reserved), and main's session service: the setup
// intent of an unstarted session, start (a setup, or a record's resume), fork, archive, delete and rename. A command
// answers synchronously only what is fast; a setup's phases stream as `session.setup` after `starting`.

// What `session.archive` answers: archived, refused for a foreign holder, or (`onlyIfIdle`, the cleanup dialog's step)
// skipped for a session live at the recheck, nothing stopped. `unlessWorking`, the person's own act on one session: a
// process that only waits is ended with it, and one with work under way, or whose work cannot be read, is skipped alike.
// W7: `session.takeOver`'s answer. `released`: the holder exited (or already had); the resume is the renderer's next
// `session.start`. `refused`: nothing more was done, for the reason in words.
export const TakeOverOutcomeSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('released') }),
  z.strictObject({ status: z.literal('resumed'), warning: z.string().nullable() }),
  z.strictObject({ status: z.literal('refused'), reason: z.enum(['unknown_session', 'self', 'changed', 'no_job_id', 'other_app', 'signal_failed', 'stop_failed', 'timeout', 'pause_failed', 'resume_failed']), message: z.string() }),
]);
export type TakeOverOutcome = z.infer<typeof TakeOverOutcomeSchema>;

export const ArchiveOutcomeSchema = z.union([
  z.strictObject({ archived: z.literal(true) }),
  z.strictObject({ status: z.literal('held'), holder: SessionHolderSchema }),
  z.strictObject({ status: z.literal('skipped_live'), holder: SessionHolderSchema }),
  z.strictObject({ status: z.literal('skipped_ineligible') }),
]);
export type ArchiveOutcome = z.infer<typeof ArchiveOutcomeSchema>;

// What `session.delete` answers: the conversation moved to the Trash whole, or a refusal with nothing moved, or a stop
// the host could not confirm (nothing moved), or an interrupted delete. On interruption, failed.path is
// empty if all files moved but retiring the session failed. A retry re-enumerates what is left.
export const DeleteOutcomeSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('deleted'), trashed: z.array(z.string()) }),
  z.strictObject({ status: z.literal('held'), holder: SessionHolderSchema }),
  z.strictObject({ status: z.literal('live') }),
  z.strictObject({ status: z.literal('stop_unconfirmed'), detail: z.string() }),
  z.strictObject({ status: z.literal('partial'), trashed: z.array(z.string()), failed: z.strictObject({ path: z.string(), error: z.string() }) }),
]);
export type DeleteOutcome = z.infer<typeof DeleteOutcomeSchema>;

// `model` and `effort` are a resume's overrides for that launch (C11's route switch); an intent's chips own them.
export const StartOptionsSchema = z.strictObject({
  gateway: z.enum(['gateway', 'direct']).optional(),
  route: RouteSchema.optional(), // P5 O7 M9: read before `gateway` (src/shared/engine/route.ts)
  trust: TrustDecisionSchema.optional(),
  model: z.string().nullable().optional(),
  effort: EffortSchema.nullable().optional(),
  // P3-H (P3 Decision Log 88): a start that must run no model turn (a connector's owner Start). Main refuses it, changing
  // nothing, while a first message is in the request or retained for the session (an intent's, or a resume's behind a
  // card); absent, a start keeps and sends a retained message as it always has.
  requireEmptyMessage: z.literal(true).optional(),
  // P5 O7 M9 (M9 "The relay check and the features"): the relay sheet's "Start anyway" on the machine route, whose relay
  // check is advisory: a start past it, the machine's own settings left to decide; read by nothing else
  startAnyway: z.literal(true).optional(),
  // Board 951 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, DL-18): `session.acquire`'s from a
  // keystroke in a released session, ahead of Send and invisible until it: the attempt records nothing in the acquisition
  // memory (nor clears what an earlier attempt recorded, unless it reaches ready), an acquisition without it never joins
  // it, and the renderer counts it as no launch; read by nothing else
  speculative: z.literal(true).optional(),
});
export type StartOptions = z.infer<typeof StartOptionsSchema>;
// Board 951: `speculative` goes only to a reader that knows it, since a tolerant one would drop it (and the acquisition
// would be visible) and a strict one refuse the request: this Mac's daemon by its welcome's minor, another machine by its
// RL2 handshake's capability (src/main/machines/speculative-acquire-peer.ts); the keystroke asks nothing of any other.
// The minor is M14's own: no shipped build has it, and M14 takes the next free minor when it merges master.
export const SPECULATIVE_ACQUIRE_MINOR = 79;
export const SPECULATIVE_ACQUIRE_CAPABILITY = 'rl2.speculative-acquire';
/**
 * RL2's request-bound answer: the capability of an endpoint that
 * takes `session.answer`'s `presentedEventId` and hands it only to an engine host that checks it at its claim
 * (`engine.requestBoundAnswer`), refusing it `unavailable`, unrun, where its engine host does not. A request id and its
 * input can recur (a relaunch asking the same call again), so the digest alone can bind an answer to a request its sender
 * never saw; the event id is the session's own. A device sends a bound answer only where its peer listed this, and never
 * sends it unbound in its place.
 */
export const REQUEST_BOUND_ANSWER_CAPABILITY = 'rl2.request-bound-answer';

// What a delete meant to move and what it has moved, in move order (the transcript last).
export const DeletionManifestSchema = z.strictObject({
  appSessionId: AppSessionIdSchema,
  engineSessionId: SessionIdSchema.nullable(),
  paths: z.array(z.string()),
  trashed: z.array(z.string()),
  createdAt: z.string(),
});
export type DeletionManifestView = z.infer<typeof DeletionManifestSchema>;

const appSessionC10 = z.strictObject({ appSessionId: AppSessionIdSchema });
const c10Commands = {
  'session.trust.check': { input: z.strictObject({ directory: z.string() }), output: TrustStateSchema, owner: 'machine' },
  'session.forget': { input: appSessionC10, output: z.void(), owner: 'engine-host' },
  // the unstarted session: an app id and a persisted intent, nothing launched
  'session.create': {
    input: z.strictObject({ projectId: ProjectIdSchema.nullable(), location: LocationSchema.nullable() }),
    output: z.strictObject({ appSessionId: AppSessionIdSchema, intent: SetupIntentSchema }),
    owner: 'machine',
  },
  'session.intent.get': { input: appSessionC10, output: SetupIntentSchema.nullable(), owner: 'machine' },
  'session.intent.list': { input: z.void(), output: z.strictObject({ intents: z.array(SetupIntentSchema) }), owner: 'machine' },
  // refused `invalid_input` naming the field; `internal` `starting` while a start is in flight, `retained_worktree` for a
  // location patch while a failed attempt's checkout is retained
  'session.intent.patch': { input: z.strictObject({ appSessionId: AppSessionIdSchema, patch: SetupIntentPatchSchema }), output: SetupIntentSchema, owner: 'machine' },
  // the hand-back: `message` cleared, `draft` untouched; for a record's id, the message a resume retained behind its card
  // is dropped and the answer is null
  'session.intent.release': { input: appSessionC10, output: SetupIntentSchema.nullable(), owner: 'machine' },
  'session.intent.discard': {
    input: appSessionC10,
    output: z.strictObject({ leftover: z.strictObject({ worktree: z.strictObject({ path: z.string(), branch: z.string().nullable() }) }).nullable() }),
    owner: 'machine',
  },
  // the failure card's resolutions of a checkout a failed attempt created and kept: "Discard changes and remove" (the
  // acknowledged discard, then the branch step) or "Keep the worktree" (the location becomes that existing worktree)
  'session.intent.resolveWorktree': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, resolution: z.enum(['discard', 'keep']) }),
    output: z.strictObject({ intent: SetupIntentSchema, worktree: SetupResourcesSchema.shape.worktree.unwrap() }),
    owner: 'machine',
  },
  // an intent: its setup; a record: a resume
  'session.start': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, message: FirstMessageSchema.nullable(), options: StartOptionsSchema }),
    output: StartOutcomeSchema,
    owner: 'machine',
  },
  // the outcome's appSessionId is the fork's once it is allocated
  'session.fork': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, target: ForkTargetSchema, message: FirstMessageSchema.nullable(), rewindTo: MessageUuidSchema.nullable() }),
    output: StartOutcomeSchema,
    owner: 'machine',
  },
  'session.archiveOlder': { input: z.strictObject({ projectId: ProjectIdSchema.nullable(), days: z.union([z.literal(7), z.literal(14), z.literal(30)]) }), output: z.strictObject({ archived: z.number().int(), skipped: z.number().int() }), owner: 'machine' },
  'session.archive': { input: z.strictObject({ appSessionId: AppSessionIdSchema, onlyIfIdle: z.boolean().optional(), unlessWorking: z.literal(true).optional() }), output: ArchiveOutcomeSchema, owner: 'machine' },
  // W7 (D-12 as amended 2026-10-01): "Take over here": ends the holder the owner confirmed (`claude stop` for a `--bg`
  // job, SIGTERM to an interactive holder's verified pid) and waits for the registry to clear; on `released` the
  // renderer resumes the record with `session.start`
  'session.takeOverPane': { input: z.strictObject({ pid: z.number().int().positive() }), output: z.strictObject({ ptyId: PtyIdSchema, label: z.string() }).nullable(), owner: 'machine' },
  'session.takeOver': { input: z.strictObject({ appSessionId: AppSessionIdSchema, holder: ForeignHolderSchema, paneId: PtyIdSchema.nullable().optional() }), output: TakeOverOutcomeSchema, owner: 'machine' }, // P5 O6 M2: the pane `session.takeOverPane` answered, a PtyId (lowered like any)
  'session.worktree.preview': { input: appSessionC10, output: RemovalPreviewSchema, owner: 'machine' },
  'session.worktree.remove': { input: appSessionC10.extend({ shown: RemovalPreviewSchema, discard: z.boolean() }), output: z.strictObject({ removed: z.literal(true) }), owner: 'machine' },
  'session.delete': { input: z.strictObject({ appSessionId: AppSessionIdSchema, stopIfLive: z.boolean(), shown: DeleteShownSchema.optional() }), output: DeleteOutcomeSchema, owner: 'machine' },
  // Only the endpoint supplies opened, after it checked the folder.
  'session.addDirectory': {
    input: input({ directory: z.string().min(1).max(4096), opened: SetupOpenedSchema.optional() }),
    output: z.strictObject({ saved: z.boolean() }),
    owner: 'machine',
  },
  // validators never transform: the service trims; a title that is only whitespace is refused here
  'session.rename': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, title: z.string().max(200).refine((title) => title.trim().length > 0, 'a title is not empty') }),
    output: z.strictObject({ record: SessionRecordSchema, via: z.enum(['engine', 'override']) }),
    owner: 'machine',
  },
  'session.revealPath': { input: z.strictObject({ path: z.string() }), output: z.void(), owner: 'machine' },
  // (M4a) a delete interrupted half-way, found at start, offered in the session's tab: "Finish deleting" is
  // `session.delete` again; "Keep" drops the manifest and leaves every file that did not move where it is
  'session.deletions.list': { input: z.void(), output: z.strictObject({ manifests: z.array(DeletionManifestSchema) }), owner: 'machine' },
  'session.deletions.keep': { input: appSessionC10, output: z.void(), owner: 'machine' },
  // what `session.delete` would move, for its sheet (the transcript, null when already gone; its subagent transcripts;
  // its recordings; every path); nothing moves
  'session.deletions.preview': {
    input: appSessionC10,
    output: z.strictObject({ transcript: z.string().nullable(), subagents: z.number().int(), recordings: z.number().int(), paths: z.number().int(), store: z.string(), shown: DeleteShownSchema.optional() }), // store: the config home the engine reads, `~`-abbreviated under the home directory
    owner: 'machine',
  },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const c10Events = {
  'session.setup': SetupEventSchema,
  'session.intent.changed': z.strictObject({ appSessionId: AppSessionIdSchema, intent: SetupIntentSchema.nullable() }), // null when discarded or bound
} as const satisfies Record<`session.${string}`, z.ZodType>;
// C10 end -------------------------------------------------------------------------------------------------------------
// New chat start (2026-10-01; charter §5.1 and §5.4) ------------------------------------------------------------------
// "Open folder…" in a New chat's project picker: the picked folder (`layout.pickFiles`, kind directory) becomes a
// project by the membership rule (a worktree folds under its main checkout's project, created or made the user's and
// visible as `session.projects.add` does), answered with where a session there starts. Owner main.
const newChatCommands = {
  'session.projects.addFolder': {
    // `opened` (P5 O7 M9's review): the endpoint's, under `machine.op` only, never a client's: the asking member's opens
    // The project registry (Interfaces §G): `into` declares and links in one act, `own` makes a project of its own inside
    // another's folder; the answer's `by` and `at`, design §8's rule after the add, and `restated`, sminos's acknowledgement
    input: z.strictObject({ directory: z.string(), opened: SetupOpenedSchema.optional(), into: z.string().min(1).optional(), own: z.literal(true).optional() }),
    output: z.strictObject({ project: ProjectRecordSchema, location: LocationSchema, by: z.enum(PROJECT_DECIDED_BY).optional(), at: z.string().nullable().optional(), restated: z.boolean().optional() }),
    owner: 'machine',
  },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// New chat end ----------------------------------------------------------------------------------------------------------

// R2 start (charter D-9 as amended 2026-10-01; the waves plan's R2 rulings) ---------------------------------------------
// The renderer's asks of the engine's remote surface, owner engine-host, each a control round trip on the session's
// attached client (`ui_*` with `surface: "desktop"` and the host's client id) under the bounded 8 s budget, except
// `session.ui.answer`, which writes the renderer's answer to one of the engine's requests (`plugin.ask`) at once. An
// element is named by the `plugin` and `handle` its latest drawing carried (`press`), and by its `key`, site and instance
// so a field redrawn under typing is re-resolved; `site`, in place of `component`, names one the closed set does not
// (the mod client repair's U2, as `pressId`: the engine names it back on what that press's handler asks of the surface).
// A session not attached (no `ui_surface_v1`) answers `internal`.
const ElementRefSchema = z.strictObject({ plugin: z.string(), handle: z.number().int() });
const KeyedSchema = z.array(z.strictObject({ plugin: z.string(), key: z.string(), top: z.number().int().nonnegative(), bottom: z.number().int().nonnegative() })).max(512);
const PromptKeySchema = z.strictObject({ key: z.string().min(1).max(32), ctrl: z.literal(true).optional(), shift: z.literal(true).optional(), meta: z.literal(true).optional() });
const SiteSchema = z.string().min(1).max(64);
const r2Commands = {
  'session.ui.render': host(
    input({ component: z.enum(SURFACE_SITES), instanceId: z.string().min(1).max(256), props: z.record(z.string(), z.unknown()), viewport: SurfaceViewportSchema.optional(), contentRows: z.number().int().nonnegative().optional(), keyed: KeyedSchema.optional() }),
    RenderAnswerSchema,
  ),
  'session.ui.press': host(input({ ...ElementRefSchema.shape, key: z.string().optional(), href: z.string().max(2048).optional(), pressId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional() }), z.strictObject({ handled: z.boolean(), element: z.string().nullable() })),
  'session.ui.input': host(
    input({ ...ElementRefSchema.shape, kind: z.enum(['change', 'submit']), value: z.string().max(SURFACE_VALUE_MAX), key: z.string().optional(), component: z.enum(SURFACE_SITES).optional(), site: SiteSchema.optional(), instanceId: z.string().optional() }),
    z.strictObject({ handled: z.boolean(), element: z.string().nullable(), value: z.string().nullable() }),
  ),
  'session.ui.select': host(
    input({ ...ElementRefSchema.shape, value: z.string().max(SURFACE_VALUE_MAX), key: z.string().optional(), component: z.enum(SURFACE_SITES).optional(), site: SiteSchema.optional(), instanceId: z.string().optional() }),
    z.strictObject({ handled: z.boolean(), element: z.string().nullable(), value: z.string().nullable() }),
  ),
  'session.ui.focus': host(
    input({ component: ScrollSiteSchema, instanceId: z.string().max(256), isHeld: z.boolean(), element: SurfaceElementSchema.nullable(), by: z.enum(['person', 'auto']) }),
    z.strictObject({ moved: z.boolean(), element: SurfaceElementSchema.nullable(), deny: z.string().nullable() }),
  ),
  'session.ui.scroll': host(
    input({ component: ScrollSiteSchema, instanceId: z.string().max(256), offset: z.number().int().nonnegative(), by: z.number().int(), bodyRows: z.number().int().nonnegative(), contentRows: z.number().int().nonnegative(), keyed: KeyedSchema.optional() }),
    z.strictObject({ moved: z.boolean(), offset: z.number().int().nullable(), deny: z.string().nullable(), followEnd: z.boolean() }),
  ),
  'session.ui.panes': host(input({}), PaneRosterSchema),
  'session.ui.paneShow': host(input({ id: z.string() }), z.strictObject({ shownId: z.string().nullable() })),
  'session.ui.paneFocus': host(input({ id: z.string().nullable() }), z.strictObject({ focusedId: z.string().nullable() })),
  'session.ui.close': host(input({ id: z.string() }), z.strictObject({ closed: z.boolean() })),
  'session.ui.promptEdit': host(
    input({ text: z.string().max(1_000_000), cursor: z.number().int().nonnegative(), key: PromptKeySchema.optional(), by: z.enum(['person', 'app']) }),
    z.void(),
  ),
  'session.ui.answer': host(input({ requestId: RequestIdSchema, answer: SurfaceAnswerSchema }), z.strictObject({ outcome: z.enum(['delivered', 'not_pending']) })),
  // The UX wave, U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, Interfaces §E, "The command"):
  // `session.ui.render` for a site the closed set above does not name (an added member there is a wire major). Its
  // `component` is open on the wire and checked by the engine host against its own list where the ask runs
  // (`RENDER_SITE_ONLY`); an engine host of an earlier build answers `unknown_command`, or refuses the component
  // (`placesRefused`).
  'session.ui.renderSite': host(
    input({ component: SiteSchema, instanceId: z.string().min(1).max(256), props: z.record(z.string(), z.unknown()), viewport: SurfaceViewportSchema.optional(), contentRows: z.number().int().nonnegative().optional(), keyed: KeyedSchema.optional() }),
    RenderAnswerSchema,
  ),
  // The mod client repair's U2 (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md). `held`: the session's
  // placed rows and the notifications nobody has raised, for a window or an app that came after their events.
  // `claimNotification`: true for the one caller that is to raise it, at once or when it is due. `reply`: the answer to a
  // request `session.ui.asked` carried, within the same few seconds as `session.ui.answer`.
  'session.ui.held': host(input({}), z.strictObject({ placed: z.array(PlacedRowSchema), notifications: z.array(SurfaceNotificationSchema) })),
  'session.ui.claimNotification': host(input({ id: z.string() }), z.strictObject({ claimed: z.boolean() })),
  'session.ui.reply': host(input({ requestId: RequestIdSchema, answer: SurfaceReplySchema }), z.strictObject({ outcome: z.enum(['delivered', 'not_pending']) })),
  // One settled edit of the message box, answered with the box to show: the text given or a mod's rewrite, and its paint.
  // `superseded`: a newer edit came first, so this answer is to be dropped; `unheard`: no mod listens, so nothing need be
  // sent until an invalidate. In place of `session.ui.promptEdit`, whose hosts keep the text in their journals.
  'session.ui.draftEdit': host(
    input({ text: z.string().max(1_000_000), cursor: z.number().int().nonnegative(), key: PromptKeySchema.optional(), by: z.enum(['person', 'app']) }),
    z.strictObject({ text: z.string(), cursor: z.number(), runs: z.array(TextRunSchema), superseded: z.boolean(), unheard: z.boolean() }),
  ),
  // A `Client`'s code, and what happens in its frame: a press, a typed text or a pick on the element keyed `element`,
  // answered with the argument its handler in the frame runs with (null: none does); a message, answered with the next
  // props when a mod gave some; a fault (`load`, `render`, `run`; `reason` one line). A message under component `Theme`
  // is a click on the scene, `data` `{type: 'click', x, y}`.
  'session.ui.clientModule': host(input({ plugin: z.string().max(256) }), ClientModuleSchema),
  'session.ui.clientPress': host(
    input({ ...ClientAddressSchema.shape, element: z.string().max(256), event: z.strictObject({ type: z.string().max(16), kind: z.string().max(16).optional(), value: z.string().max(SURFACE_VALUE_MAX).optional() }) }),
    z.strictObject({ handled: z.boolean(), reached: z.record(z.string(), z.unknown()).nullable() }),
  ),
  'session.ui.clientMessage': host(input({ ...ClientAddressSchema.shape, data: z.unknown().optional() }), z.strictObject({ handled: z.boolean(), props: z.unknown().optional() })),
  'session.ui.clientFault': host(input({ ...ClientAddressSchema.shape, phase: z.string().max(16), reason: z.string().max(200) }), z.strictObject({ handled: z.boolean() })),
} as const;
const r2Events = {
  // the mod client repair's U2, each sent once: a window that comes later reads `session.ui.held`
  'session.ui.placed': z.strictObject({ appSessionId: AppSessionIdSchema, rows: z.array(PlacedRowSchema) }), // the whole roster; empty once the conversation is cleared
  'session.ui.notified': z.strictObject({ appSessionId: AppSessionIdSchema, notification: SurfaceNotificationSchema }),
  'session.ui.notifyCancelled': z.strictObject({ appSessionId: AppSessionIdSchema, plugin: z.string(), source: z.string(), key: z.string().nullable() }), // a null key: every one of that source
  // `$.ui.selection` (`selection`) and `$.ui.view` (`view`: the agent whose task is `agentId`, null the main conversation),
  // answered by `session.ui.reply`; `answersPress`, the `pressId` of the press it came from: only that window acts on it
  'session.ui.asked': z.strictObject({ appSessionId: AppSessionIdSchema, requestId: RequestIdSchema, at: z.string(), ask: z.string(), plugin: z.string().nullable(), agentId: z.string().nullable(), answersPress: z.string().nullable() }),
} as const;
export const R2_SESSION_COMMANDS = Object.keys(r2Commands) as (keyof typeof r2Commands)[];
// R2 end ----------------------------------------------------------------------------------------------------------------

// E8 start (E8 execution document, Interfaces; D-11) ------------------------------------------------------------------
// `reload_skills` beside C3's `session.reloadPlugins`: an operation (a receipt, completion through session.operation with
// the skills the engine now offers), owner engine-host.
const e8Commands = {
  'session.reloadSkills': host(input({}), OperationReceiptSchema),
} as const;
export const E8_SESSION_COMMANDS = Object.keys(e8Commands) as (keyof typeof e8Commands)[];
// E8 end ----------------------------------------------------------------------------------------------------------------

// P2-C start (2026-10-09; the P2-C document, Interfaces X2 and Design §6) ------------------------------------------------
// Owner engine-host. `session.steer.cancel` withdraws a pending `next` steer from the engine and drops it, never
// re-queueing it (`already_started` when it is not a pending steer: the engine took it, or it is unknown); refused while
// a hold or another cancel withdraws it. `session.promptHistory` reads the session's retained journals through the
// normaliser in launch order and answers only `queue.transition` and `command.lifecycle` events at or after `since` (an
// ISO-8601 instant on the host's clock, the clock the rows carry); `complete` is false when the oldest retained launch
// began after `since`, or a launch could not be read to its end.
const p2cCommands = {
  'session.steer.cancel': host(input({ messageUuid: MessageUuidSchema }), z.strictObject({ outcome: z.enum(['cancelled', 'already_started']) })),
  'session.promptHistory': host(input({ since: z.iso.datetime() }), z.strictObject({ events: z.array(PromptHistoryEventSchema), complete: z.boolean() })),
} as const;
// P2-C end --------------------------------------------------------------------------------------------------------------
// P5 O10 M8 start (docs/doperpowers/plans/2026-10-27-p5-o10-endpoint.md, Interfaces §H) -----------------------------------
// The broker's items as a read: the list `session.brokerItems` last published (the broker's, then the blocking asks'),
// which a client otherwise sees only in the connect burst. The endpoint's subscriptions read it at every subscription and
// resume (M8). Owner engine-host; immediate.
const o10Commands = {
  'session.pendingItems': host(input({}), z.strictObject({ items: z.array(AttentionItemSchema) })),
} as const;
export const O10_SESSION_COMMANDS = Object.keys(o10Commands) as (keyof typeof o10Commands)[];
// P5 O10 M8 end ---------------------------------------------------------------------------------------------------------
// P2-A start (2026-10-09; X16): why an acquisition was asked for, logged by main (`[sessions] acquire <id> (<reason>)`).
export const ACQUIRE_REASONS = ['send', 'chip', 'read', 'side', 'peer', 'resubmit', 'resume'] as const;
export type AcquireReason = (typeof ACQUIRE_REASONS)[number];
// P2-A end
// P2-A start (2026-10-09; X17, the P2 interface ledger §1) --------------------------------------------------------------
// What the engine last reported for a session (model, effort, mode, output style, plugins, context, engine version),
// each fact with when and in which launch; null for a session MAWS never ran. Owner main, beside `session.digests`:
// it relays the host's `engine.observedFacts` and answers null when the host cannot (src/main/sessions/observed.ts).
const p2aCommands = {
  'session.observedFacts': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: ObservedFactsAnswerSchema.nullable(), owner: 'machine' },
  // P2-A (2026-10-09; X16): the one acquisition entry. Answers at once for a ready session, joins a launch already in
  // flight, or runs the guarded resume, and answers when the engine is ready or the attempt failed (service.ts
  // `acquire`). `reason` is logged; nothing branches on it. `options`: a card's trust decision or route.
  'session.acquire': {
    // RW10 G2: `pressed`, from another machine: the conversation the person pressed on, shown at rest
    input: z.strictObject({ appSessionId: AppSessionIdSchema, reason: z.enum(ACQUIRE_REASONS), options: StartOptionsSchema.optional(), pressed: PressedOnSchema.optional() }),
    output: AcquireOutcomeSchema,
    owner: 'machine',
  },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// P2-A end --------------------------------------------------------------------------------------------------------------
// P2-D start (2026-10-09; the P2 spec docs/doperpowers/plans/2026-10-08-p2-daily-driver.md, child P2-D, G4; the P2
// interface ledger §1) ---------------------------------------------------------------------------------------------------
// The resume chooser's preview: the last turns of a session's transcript, read by main from the engine's JSONL tail
// (src/main/sessions/recent-turns.ts), the same way for a live, an exited and a terminal-only session. Immediate: one
// bounded file read, no host call, no engine launched, no read-state, unread or index change, no follow. Oldest first;
// `prompt` null when the turn opened without a human prompt or before the window; `answer` the turn's last assistant
// text through the owner-aware preview; `earlier` when turns precede the first returned; `source: 'none'` when the
// session has no transcript to read.
export const RECENT_TURNS_LIMIT_MAX = 20;
export const RECENT_TURN_PROMPT_MAX = 2_000;
export const RECENT_TURN_ANSWER_MAX = 4_000;
const RecentTurnTextSchema = (max: number) => z.strictObject({ text: z.string().max(max), at: z.string() });
export const RecentTurnSchema = z.strictObject({
  prompt: RecentTurnTextSchema(RECENT_TURN_PROMPT_MAX).nullable(),
  answer: RecentTurnTextSchema(RECENT_TURN_ANSWER_MAX).nullable(),
  toolCalls: z.number().int().nonnegative(),
});
export type RecentTurn = z.infer<typeof RecentTurnSchema>;
export const RecentTurnsSchema = z.strictObject({ turns: z.array(RecentTurnSchema).max(RECENT_TURNS_LIMIT_MAX), earlier: z.boolean(), source: z.enum(['transcript', 'none']) });
export type RecentTurns = z.infer<typeof RecentTurnsSchema>;
const p2dCommands = {
  'session.recentTurns': { input: z.strictObject({ appSessionId: AppSessionIdSchema, limit: z.number().int().min(1).max(RECENT_TURNS_LIMIT_MAX) }), output: RecentTurnsSchema, owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
export const P2D_SESSION_COMMANDS = Object.keys(p2dCommands) as (keyof typeof p2dCommands)[];
// P2-D end --------------------------------------------------------------------------------------------------------------

// P5 O2 M2 start (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "Keep"): the owner's Keep running mark, owner
// engine-host, persisted in the session's state file so it holds across launches; it exempts the session from the idle
// release only (never from the memory budget). Answers the mark now held.
const p5o2Commands = {
  'session.setKeep': host(input({ keep: z.boolean() }), z.strictObject({ kept: z.boolean() })),
} as const;
// P5 O2 M2 end ----------------------------------------------------------------------------------------------------------

// P5 O3-D (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §C, §F, §I): a client's session streams on
// `mawsd`'s services front, and the visible set for main's mirror of the spine's view. Main-only (`internal`): main and a
// second local client send them over `machine.sock`, never a window.
// A position in a session's stream (RL3's): the launch, and the last delivered event's `seq` and `idx` in it.
// A build names an opening's places. Null: an older host opened it without a build;
// absent: a plain follow with no window opening to replace, as on a pre-G13 front.
export const StreamCursorSchema = z.strictObject({ launchId: z.string().min(1), build: z.string().min(1).nullable().optional(), seq: z.number().int(), idx: z.number().int() });
export type StreamCursor = z.infer<typeof StreamCursorSchema>;
const o3dCommands = {
  // The client's whole set, replacing its last, each from its cursor (null: from the snapshot); `live: true` also streams
  // every other live session from now, opening at the first status or batch that names one not yet followed.
  'session.follow': {
    input: z.strictObject({ sessions: z.array(z.strictObject({ appSessionId: AppSessionIdSchema, cursor: StreamCursorSchema.nullable() })), live: z.boolean() }),
    output: z.strictObject({ streams: z.array(z.strictObject({ appSessionId: AppSessionIdSchema, mode: z.enum(['live', 'replay', 'missing']), launchId: z.string().nullable() })) }),
    owner: 'machine',
  },
  // RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "One opening instead of three reads"): the
  // session's launch, asked for by a window that opens it and told as `session.opened` in the order of the session's
  // events; `opened` says that it was. Otherwise there is none to tell, and `session.events` answers as ever. The
  // services front answers for this Mac's sessions, main for another machine's, from what it holds of its stream.
  'session.open': { input: z.strictObject({ appSessionId: AppSessionIdSchema, first: z.literal(true).optional() }), output: z.strictObject({ opened: z.boolean() }), owner: 'machine' },
  // The sessions some client shows (session.setVisible's union), the mirror's snapshot of `visibleSessions`
  'session.visible': { input: z.void(), output: z.strictObject({ sessions: z.array(AppSessionIdSchema) }), owner: 'machine' },
  // M5b fix round 6: the engine statuses the spine's read model holds, for the mirror of a launch in mode `scenario`,
  // whose statuses are the spine's own (D11) and reach no stream; in mode `index` main reads them from its streams (D19)
  'session.engineStatuses': { input: z.void(), output: z.strictObject({ statuses: z.array(EngineSessionStatusSchema) }), owner: 'machine' },
  // RW6 (X4): where an app session's conversation stands as its transcript shows it (src/services/sessions/point.ts)
  'session.point': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ name: z.string().nullable(), mark: z.string().nullable() }), owner: 'machine' },
  // RW10 G3 (docs/protocol/session-summaries.md): the records, as the reader reads them, and the digests of the sessions
  // named by the engine session a record names now or by the app's own id; one the index has no record of is left out. It
  // is made from what the services hold, and wakes no engine host (src/mawsd/discovery-wake.ts).
  'session.summaries': {
    input: z.strictObject({ engines: z.array(z.string()).max(10_000).optional(), sessions: z.array(AppSessionIdSchema).max(10_000).optional() }),
    output: z.strictObject({ sessions: z.array(z.strictObject({ record: SessionRecordSchema, digest: SessionDigestSchema.nullable() })) }),
    owner: 'machine',
  },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const o3dEvents = {
  'session.visibleChanged': z.strictObject({ appSessionId: AppSessionIdSchema, visible: z.boolean() }), // one session's change of the union
  // RW5: a launch as it stands at this place among the session's events: every event it tells came before, every later one
  // comes after. `rows`, the app's own (`session.appEvents`). A null opening: the stream lost its place or began another
  // launch, so who draws the session asks again (`session.open`). `lastKnown`: another machine's launch as it stood when
  // the session was last let go here, told before that machine answered; what came since follows as for any other, or a
  // null opening where it can't.
  'session.opened': z.strictObject({ appSessionId: AppSessionIdSchema, opening: OpeningSchema.nullable(), rows: z.array(SessionEventSchema), lastKnown: z.literal(true).optional() }),
} as const satisfies Record<`session.${string}`, z.ZodType>;
// P5 O5 M5 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §I): what the session's agent can do on its
// machine, per tool name (./session-capabilities.ts): answered by `mawsd`'s front cold, by main's embedded root in process
const o5Commands = {
  'session.capabilities': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: SessionCapabilitiesSchema, owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const o5Events = {
  'session.capabilitiesChanged': z.strictObject({ appSessionId: AppSessionIdSchema, capabilities: SessionCapabilitiesSchema }), // one session's, at each flip
} as const satisfies Record<`session.${string}`, z.ZodType>;

// RW10 G7 (X11; docs/doperpowers/specs/2026-12-30-rw10-g7-message-fate-design.md, "In MAWS"): what became of the messages
// the session sent to sessions on other machines, as its own machine knows it, for the session's owner alone. Read for
// the engine session the machine keeps under this id. Its changes are told while someone follows it: a page until it
// lets go or ends (`on`; again changes nothing), another machine's app by its `checkout` feed.
const fatesCommands = {
  'session.fates': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: MessageFatesSchema, owner: 'machine' },
  'session.fates.follow': { input: z.strictObject({ appSessionId: AppSessionIdSchema, on: z.boolean() }), output: z.void(), owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const fatesEvents = {
  'session.fatesChanged': z.strictObject({ appSessionId: AppSessionIdSchema }),
} as const satisfies Record<`session.${string}`, z.ZodType>;

// P5 O7 M4 start (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §O; O10's "lane B spawn"): a lane
// B session started on this machine at another's request, composed by the spine from what the renderer does for a New
// chat (`session.create`, `.intent.patch`, `.start`) on the machine's own settings. Its input is exactly DX6's spawn fields,
// so the endpoint's `spawnRefusal` judges it as it judges `sminos.spawn`, with the mode required (an absent one reads as
// the ceiling there and as the user's default here, which can be looser). `checkout` is a project's directory on this
// machine; `worktree`, a new worktree of that name on a new branch of that name from HEAD. Answered once the start is
// `launching` (the record exists); a checkout this machine has not trusted is refused `untrusted` with nothing created.
// 2026-11-06 (the New chat's machine first): `checkout: '~'` (HOME_CHECKOUT) is the machine's home with no project, as a
// local New chat's "Don't work in a project": admitted for a current machine owner alone (the endpoint's spawn guard, as
// it admits their `trust`), an unknown checkout for anyone else and for `sminos.spawn`. A registered checkout is an absolute
// path, so it is never this; the field's shape is DX6's as before, and an older endpoint answers it `unknown-checkout`.
export const HOME_CHECKOUT = '~';
/** The RL2 capability an endpoint lists when it takes HOME_CHECKOUT (src/endpoint/capabilities.ts). */
export const SPAWN_HOME_CAPABILITY = 'rl2.spawn-home';
export const SessionSpawnInputSchema = z.strictObject({
  checkout: z.string().min(1),
  worktree: z.string().min(1).optional(),
  brief: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  effort: z.string().min(1).optional(),
  permission_mode: z.string().min(1),
  // P5 O7 M9 (Interfaces §U): the asker accepted the checkout's trust card, so the machine runs the attested bootstrap the
  // local start runs; the endpoint admits it for a machine owner only (src/endpoint/policy.ts' `spawnRefusal`)
  trust: z.literal('accepted').optional(),
  // RW9 F6 (docs/protocol/folder-binding.md, "A chat's start"), only to an endpoint that lists `rl2.folders.start`.
  // `folder`: the word the host gave for the folder at `checkout` (`folder.entry`). The chat starts in that folder or not
  // at all, whether or not a project is registered there, and nothing is registered; a member owner's alone.
  folder: z.string().min(1).max(128).optional(),
  // `ready`: answered once the engine is, or with the start taken back; absent, at `launching`.
  until: z.literal('ready').optional(),
  by: FolderAskerSchema.optional(), // the endpoint's, beside `folder`; never a caller's (policy.ts)
});
export type SessionSpawnInput = z.infer<typeof SessionSpawnInputSchema>;
export const SPAWN_REFUSALS = ['untrusted', 'unknown-checkout', 'worktree-exists'] as const; // the reasons a caller words; any other is a sentence
export const SessionSpawnOutputSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), appSessionId: AppSessionIdSchema }),
  z.strictObject({ status: z.literal('refused'), reason: z.string(), folder: z.literal(true).optional() /* RW9 F6: `reason` is a FolderReason */ }),
]);
export type SessionSpawnOutput = z.infer<typeof SessionSpawnOutputSchema>;
const o7Commands = {
  'session.spawn': { input: SessionSpawnInputSchema, output: SessionSpawnOutputSchema, owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// P5 O7 M4 end
// P5 O7 M8 start (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §U, "The operation outcomes") -------------------
// What the engine host says of each of these operations of the session: its completion while kept (at most 64 a session,
// for 10 minutes), `pending` while it runs, else `unknown`; for a waiter whose completion may have been lost on the way (a
// remote device's channel dropped between the receipt and the completion). Owner engine-host; immediate.
const o7m8Commands = {
  'session.operations': host(input({ opIds: z.array(z.string().max(256)).max(SESSION_OPERATIONS_MAX) }), z.strictObject({ outcomes: z.array(OperationOutcomeSchema) })),
} as const;
export const O7M8_SESSION_COMMANDS = Object.keys(o7m8Commands) as (keyof typeof o7m8Commands)[];
// P5 O7 M8 end ----------------------------------------------------------------------------------------------------------
// UX wave U4a start (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, Interfaces A) -----------------------------
// Owner engine-host. `session.steer.sendNow` sends now a message that waits at the next step (a pending `next` steer of the
// session's own) through the engine's send-now request, which moves a running call to the background rather than
// killing it; the engine delivers with it every message waiting at the next step (decision 32). `nothing_waiting` when
// it is not a pending steer, and without asking; refused while a hold, a Stop or a cancel withdraws it. One round trip,
// bounded as `session.steer.cancel` is.
const u4aCommands = {
  'session.steer.sendNow': host(input({ messageUuid: MessageUuidSchema }), z.strictObject({ outcome: z.enum(['delivering', 'stopped', 'nothing_waiting']) })),
} as const;
export const U4A_SESSION_COMMANDS = Object.keys(u4aCommands) as (keyof typeof u4aCommands)[];
// UX wave U4a end -------------------------------------------------------------------------------------------------------
// RW6 start (docs/doperpowers/specs/2026-12-28-rw6-wait-report.md) ------------------------------------------------------
// Owner engine-host. A message that waited on another Mac goes in, or nothing is done and `why` says what didn't hold
// (src/shared/sessions/waited.ts). The endpoint alone hands it over, inside `host.op`, once it has compared `standing`; `by`,
// its word, is how long that comparison holds (ms, this machine's clock), and without it nothing goes.
const rw6Commands = {
  'session.send.waited': host(input({ ...WaitedSchema.shape, by: z.number().int().optional() }), WaitedOutcomeSchema),
  // RW10 G2 (src/shared/sessions/waking.ts): a person's Send to an app session with no process, on another machine. The
  // endpoint wakes it and hands the words to the engine host as `session.send` (`steer`, a steer's priority: as `session.steer`), under this operation's id. `conversation`,
  // the engine session it was pressed in; `resume`, they said to start one that was stopped.
  'session.send.waking': host(
    input({ conversation: z.string().min(1), content: SendContentSchema, uploads: SendUploadsSchema.optional(), resume: z.literal(true).optional(), steer: z.enum(['now', 'next']).optional() }),
    z.union([UndeliveredSchema, SendOutputSchema, MessageUuidOutput]),
  ),
} as const;
export const RW6_SESSION_COMMANDS = Object.keys(rw6Commands) as (keyof typeof rw6Commands)[];
// RW6 end ---------------------------------------------------------------------------------------------------------------
// The direct tell start (the charter's Decision Log, 2026-11-24; src/shared/maws/tell.ts) ---------------------------------
// Owner engine-host. `session.tellAgent` sends the person's text to one of the session's agents through the built-in mod
// `maws-tell` (a checked mcp_call of its tool): `delivered` when it reached the agent's queue (a finished agent is resumed
// with it), else the engine's reason. Fails as the engine answered where the call itself is refused (plan mode, the mod
// not loaded). One round trip, bounded.
const tellCommands = {
  'session.tellAgent': host(
    input({ agentId: AgentIdSchema, text: z.string().min(1).max(TELL_TEXT_MAX) }),
    z.discriminatedUnion('delivered', [z.strictObject({ delivered: z.literal(true) }), z.strictObject({ delivered: z.literal(false), reason: z.string() })]),
  ),
} as const;
export const TELL_SESSION_COMMANDS = Object.keys(tellCommands) as (keyof typeof tellCommands)[];
// The direct tell end ----------------------------------------------------------------------------------------------------
// Ticket 851, M2 start (docs/doperpowers/plans/2026-11-24-prestart-engine.md, Interfaces; D1, D8, R4-7) -------------------
// The spine's prestarts, main-only (the spine root's, through its engine-host link), owner engine-host, immediate.
// `session.prestart` admits a hidden launch of `spec` for the spine root `owner` (`key`: what decides the launch beyond
// the spec, compared at adopt); `running` when the same launch is already admitted or hidden, `refused` with the reason
// (generation 0) when it cannot be. `withdraw` ends that generation while it is hidden; `release` ends every prestart of
// the owner and admits none for it again.
// The xhigh panel (scalpel-2, finding 4): `request`, the spine's name for the request, kept with the admission (a
// `running` answer moves it to the newer request); a withdraw names the request, the generation, or both, and ends the
// prestart only when every name it gives matches, so an admission whose reply timed out is still withdrawn.
const prestartCommands = {
  'session.prestart': { input: z.strictObject({ spec: LaunchSpecSchema, key: PrestartKeySchema, owner: PrestartOwnerSchema, request: PrestartRequestSchema.optional() }), output: z.strictObject({ status: z.enum(['started', 'running', 'refused']), generation: z.number().int().nonnegative(), reason: z.string().optional() }), owner: 'engine-host' },
  'session.prestart.withdraw': host(input({ generation: z.number().int().positive().optional(), request: PrestartRequestSchema.optional() }), z.void()),
  'session.prestart.release': { input: z.strictObject({ owner: PrestartOwnerSchema }), output: z.void(), owner: 'engine-host' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
export const PRESTART_SESSION_COMMANDS = Object.keys(prestartCommands) as (keyof typeof prestartCommands)[];
// Ticket 851, M2 end ----------------------------------------------------------------------------------------------------
// Ticket 851, M3 start (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D10, R4-4) ----------------------------------
// The window's asks of the spine, owner machine. `session.intent.prestart` asks the spine to prestart an unstarted New
// chat's engine with the launch spec Send would build now, under a token the window mints for the request (M3's review,
// Decision Log 13: the window knows it before any answer, so a move withdraws it even when the answer is late or never
// comes): `started` or `running` with that token, `skipped` (token null) with the reason when the intent is not eligible
// or the host serves no prestart. `withdraw` ends the prestart serving the token's request, unless that token is no
// longer current or a Send has started; else nothing.
export const PrestartTokenSchema = z.string().min(1).max(64);
const intentPrestartCommands = {
  'session.intent.prestart': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, token: PrestartTokenSchema }),
    output: z.strictObject({ status: z.enum(['started', 'running', 'skipped']), token: PrestartTokenSchema.nullable(), reason: z.string().max(1024).optional() }),
    owner: 'machine',
  },
  'session.intent.prestart.withdraw': { input: z.strictObject({ appSessionId: AppSessionIdSchema, token: PrestartTokenSchema }), output: z.void(), owner: 'machine' },
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// Ticket 851, M3 end ----------------------------------------------------------------------------------------------------

export const commands = {
  ...c3Commands, // C3
  ...c4Commands, // C4
  ...c5Commands, // C5
  ...c7Commands, // C7
  ...c10Commands, // C10
  ...newChatCommands, // New chat
  ...r2Commands, // R2
  ...e8Commands, // E8
  ...p2cCommands, // P2-C (2026-10-09)
  ...p2aCommands, // P2-A
  ...p2dCommands, // P2-D
  ...p5o2Commands, // P5 O2 M2
  ...o10Commands, // P5 O10 M8
  ...o3dCommands, // P5 O3-D
  ...o5Commands, // P5 O5 M5
  ...fatesCommands, // RW10 G7
  ...o7Commands, // P5 O7 M4
  ...o7m8Commands, // P5 O7 M8
  ...u4aCommands, // UX wave U4a
  ...rw6Commands, // RW6
  ...tellCommands, // the direct tell
  ...prestartCommands, // ticket 851, M2
  ...intentPrestartCommands, // ticket 851, M3
} as const satisfies Record<`session.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  ...c3Events, // C3
  ...c4Events, // C4
  ...c5Events, // C5
  ...c7Events, // C7
  ...c10Events, // C10
  ...o3dEvents, // P5 O3-D
  ...o5Events, // P5 O5 M5
  ...fatesEvents, // RW10 G7
  ...r2Events, // R2
} as const satisfies Record<`session.${string}`, z.ZodType>;

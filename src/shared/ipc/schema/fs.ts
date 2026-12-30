// X2 `fs.*` (C4 execution document, Interfaces "X2 additions"): the engine host's filesystem state service over the
// engine's own store. Owner `engine-host` for every command. M2 fills the discovery and holder surface (`fs.state`,
// `fs.scan`, `fs.bind`, `fs.holders`; `fs.sessionChanged`, `fs.sessionRemoved`, `fs.holderChanged`, `fs.scanProgress`); M3 adds
// following, subagents, workflows, tasks and spills; M4 adds `fs.unbind`. C8 adds its file-tree commands later under names not listed here.
// Every command that takes an `appSessionId` fails with `internal` `unknown app session: <id>` when main has not bound it,
// except `fs.unbind`, for which an unbound id is a no-op.
import * as z from 'zod';
import { SessionEventSchema } from '@shared/graph/events';
import { HistorySoughtSchema } from '@shared/graph/history-window';
import { ForeignHolderSchema } from '@shared/graph/session';
import { AgentIdSchema, AppSessionIdSchema, EventIdSchema, MessageUuidSchema, SessionIdSchema } from '@shared/graph/ids';
import {
  HolderSchema,
  JobStateSchema,
  LiveSessionRecordSchema,
  PersistedTaskSchema,
  SubagentMetaSchema,
  TranscriptSummarySchema,
  WorkflowJournalRowSchema,
  WorkflowSnapshotSchema,
} from '@shared/wire/store';
import { HeldStateSchema } from '@shared/triage/facts';
import type { CommandSpec } from './common';

// Ticket 1176: the wire minor from which an engine host reads `fs.unfollow`'s keep
export const UNFOLLOW_KEEP_MINOR = 86;

export const FsScanResultSchema = z.strictObject({
  projects: z.number().int(),
  sessions: z.number().int(),
  changed: z.number().int(), // transcripts not skipped by `known`, each emitted as fs.sessionChanged
  durationMs: z.number(),
});
export type FsScanResult = z.infer<typeof FsScanResultSchema>;

// The snapshot `fs.state` answers (C1's reload-survival rule: a page that arrives late reads the truth, not events).
export const FsStateSchema = z.strictObject({
  configHome: z.string(),
  watching: z.boolean(), // the projects/ and sessions/ watches are open
  projects: z.number().int(), // slug directories under projects/ holding at least one listed transcript
  sessions: z.number().int(), // listed transcripts
  bound: z.number().int(), // sessions with an appSessionId from main
  followed: z.array(z.strictObject({ appSessionId: AppSessionIdSchema, agentId: AgentIdSchema.nullable() })),
  holders: z.array(z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema.nullable(), holder: HolderSchema, held: HeldStateSchema.optional() })),
  lastScanAt: z.string().nullable(),
  lastScan: FsScanResultSchema.nullable(), // the last pass that summarised (main's fs.scan, or the host's fallback); null before one
});
export type FsState = z.infer<typeof FsStateSchema>;

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3 and §4): what a binding carries beyond the
// pair, on `fs.bind` and on a scan's `known` entry alike. `runsAs`: the record's engine session where it is not the
// described transcript's (`sessionId`), between a continuation and the successor's first write. `earlier`: the chain's
// superseded ids, whose directories hold sidecars the successor's does not.
const bindingChain = { runsAs: SessionIdSchema.optional(), earlier: z.array(SessionIdSchema).optional() };

export const FsScanKnownSchema = z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema, size: z.number(), mtimeMs: z.number(), ...bindingChain });
export type FsScanKnown = z.infer<typeof FsScanKnownSchema>;


export const FsBindingSchema = z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema, ...bindingChain });

// C10's exclusive-writer guards: the registry as it is at the moment of the call, not the index's asynchronous projection.
// Board 940: a custody row (a background job's holder with no pid) is listed under the session it holds, and answers a
// query about the session of the record that gives it too (the parked old session), so a guard about that session meets it.
// Board 940: how the exact reads (`fs.continuation`, `fs.conversationPast`) begin a refusal for a session whose transcript
// the store does not hold.
export const TRANSCRIPT_MISSING = 'no transcript in the store for';
export const isTranscriptMissing = (message: string): boolean => message.startsWith(TRANSCRIPT_MISSING);

export const FsHoldersQuerySchema = z.strictObject({ sessionIds: z.array(SessionIdSchema).nullable(), directories: z.array(z.string()).nullable() });
export type FsHoldersQuery = z.infer<typeof FsHoldersQuerySchema>;
export const FsHoldersAnswerSchema = z.strictObject({
  refreshedAt: z.string(),
  // W7: `entrypoint`, the record's (`cli` for a terminal; another app's own name), when it names one
  holders: z.array(z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema.nullable(), holder: HolderSchema, cwd: z.string().nullable(), entrypoint: z.string().optional() })),
});
export type FsHoldersAnswer = z.infer<typeof FsHoldersAnswerSchema>;

// One sidecar transcript under `<sessionId>/subagents/` (`runId` set for `subagents/workflows/<runId>/agent-*.jsonl`).
// `meta` is null until `agent-<id>.meta.json` has been read whole.
export const SubagentEntrySchema = z.strictObject({
  agentId: AgentIdSchema,
  meta: SubagentMetaSchema.nullable(),
  transcriptPath: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
  runId: z.string().nullable(),
});
export type SubagentEntry = z.infer<typeof SubagentEntrySchema>;

// One workflow run: `workflows/<runId>.json` (null until it has been read whole) and the rows of
// `subagents/workflows/<runId>/journal.jsonl` (empty when there is none yet).
export const WorkflowRunSchema = z.strictObject({ runId: z.string(), snapshot: WorkflowSnapshotSchema.nullable(), journal: z.array(WorkflowJournalRowSchema) });
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const GapSchema = z.strictObject({ parentUuid: z.string(), childUuid: z.string() });

export const FsReadSpillInputSchema = z.strictObject({
  path: z.string(),
  offset: z.number().int().nonnegative().optional(),
  length: z.number().int().positive().max(8 * 1024 * 1024).optional(),
});
export type FsReadSpillInput = z.infer<typeof FsReadSpillInputSchema>;
// `bytes` is the file's size; `length` the bytes this page consumed, so the next page starts at `offset + length` (a page
// ends on a UTF-8 character boundary unless it reaches the file's end; C8b's ask).
export const FsReadSpillOutputSchema = z.strictObject({
  content: z.string(),
  bytes: z.number().int(),
  offset: z.number().int(),
  length: z.number().int(),
  truncated: z.boolean(),
});
export type FsReadSpillOutput = z.infer<typeof FsReadSpillOutputSchema>;

export const FOLLOW_STATES = ['backfilling', 'following', 'reloading', 'stopped', 'error'] as const;

// Where a search-text pass ended, and what it needs to resume there: the byte offset after the last line it consumed,
// the file's inode, a digest of the file's head and of the bytes just before the offset, and whether it has produced a
// block yet (the next block's separator). The index stores it with the text and offers it back on the next pass; the
// host resumes only when the file still agrees with it, and otherwise reads from byte 0 (`from` 0 in the answer).
// The start in this page of a message's text, its public id (null where absent) and the assistant block when known.
const SearchSpanSchema = z.union([z.tuple([z.number().int().nonnegative(), z.string().nullable()]), z.tuple([z.number().int().nonnegative(), z.string(), z.number().int().nonnegative()])]);
export type SearchSpan = z.infer<typeof SearchSpanSchema>;
export const SearchCheckpointSchema = z.strictObject({ offset: z.number().int().nonnegative(), ino: z.string(), head: z.string(), started: z.boolean() });
export type SearchCheckpoint = z.infer<typeof SearchCheckpointSchema>;

export const commands = {
  'fs.sessionText': {
    input: z.strictObject({ sessionId: SessionIdSchema, cursor: z.string().optional(), resume: SearchCheckpointSchema.optional() }),
    // `from`: the byte offset the pass started at (0 for a full pass); `checkpoint`: on the last page, where it ended
    output: z.strictObject({ text: z.string().max(128 * 1024), cursor: z.string().nullable(), size: z.number(), mtimeMs: z.number(), from: z.number().int().nonnegative().optional(), checkpoint: SearchCheckpointSchema.optional(), spans: z.array(SearchSpanSchema).optional() }),
    owner: 'engine-host',
  },
  'fs.state': { input: z.void(), output: FsStateSchema, owner: 'engine-host' },
  'fs.scan': { input: z.strictObject({ known: z.array(FsScanKnownSchema).optional() }), output: FsScanResultSchema, owner: 'engine-host' },
  // main → host, after the index allocates or binds an app id
  'fs.bind': { input: z.strictObject({ bindings: z.array(FsBindingSchema) }), output: z.void(), owner: 'engine-host' },
  // main → host, from the index's `unbindEngineId` (C10's ask, M4): drops the pair and stops any follower on it; an
  // unknown app session id is a no-op
  'fs.unbind': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.void(), owner: 'engine-host' },
  // Refreshes the registry (the poll's liveness rule), then answers every live holder whose sessionId is listed or whose
  // cwd (NFC-normalised realpath) is one of `directories`; both null answers every live holder. C10's ask.
  'fs.holders': { input: FsHoldersQuerySchema, output: FsHoldersAnswerSchema, owner: 'engine-host' },
  // Stops the follower (and, with agentId null, the session's agent followers); following starts through
  // `session.events` and `fs.agentEvents`. Ticket 1176: `keep: 'history'`, with agentId null, keeps the session's history
  // follow (the live session's seam and older pages); only the index's unfollow at a launch's first status sends it
  // (UNFOLLOW_KEEP_MINOR), and an engine host ignores it with an agent named
  'fs.unfollow': { input: z.strictObject({ appSessionId: AppSessionIdSchema, agentId: AgentIdSchema.nullable(), keep: z.literal('history').optional() }), output: z.void(), owner: 'engine-host' },
  'fs.subagents': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ agents: z.array(SubagentEntrySchema) }), owner: 'engine-host' },
  // C6's name: the child's transcript as X1 events; starts following it, and later events arrive on
  // `session.eventBatch` with `agentId` set. `complete` is true once its backfill has finished. One bounded window at a
  // time, as `session.events` from disk: the newest, or the page `before` a cursor; `earlier` the cursor of the page
  // before this one, present only while older history remains (2026-10-30, the long-transcript window); `seek` and
  // `sought` as `session.events`'.
  'fs.agentEvents': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema, agentId: AgentIdSchema, before: EventIdSchema.optional(), seek: MessageUuidSchema.optional() }),
    output: z.strictObject({ events: z.array(SessionEventSchema), complete: z.boolean(), earlier: EventIdSchema.optional(), sought: HistorySoughtSchema.optional() }),
    owner: 'engine-host',
  },
  'fs.workflows': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ runs: z.array(WorkflowRunSchema) }), owner: 'engine-host' },
  // P5 O7 M8: `appSessionId`, the session whose list `listId` is, which a remote call always names (the endpoint's
  // `task-list` rule admits only that session's own list); the host reads by `listId` alone
  'fs.tasks': { input: z.strictObject({ listId: z.string(), appSessionId: AppSessionIdSchema.optional() }), output: z.strictObject({ tasks: z.array(PersistedTaskSchema) }), owner: 'engine-host' },
  // C6's name and fields (`bytes` is the file's total size); `offset` is additive. Only a path whose realpath lies under
  // `<configHome>/projects/`, `tasks/` or `jobs/`, or under the engine's task-output root `<CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>`, is read.
  'fs.readSpill': { input: FsReadSpillInputSchema, output: FsReadSpillOutputSchema, owner: 'engine-host' },
  // Board 940 (§1), the index's two exact reads of a transcript, wherever in the file the answer lies; each rejects when
  // the transcript cannot be found or read, which its caller takes as no answer, but for one the store holds no file
  // for, which rejects with a message that begins TRANSCRIPT_MISSING: absence, which a failed read never is (M2's
  // review). `fs.continuation`: the transcript's last `continued-in` row naming another session under its own id, its
  // successor and the offset just past it (the seam), or null. `fs.conversationPast`: whether a row with a `uuid` begins
  // at or after `offset`, and the size read to: the end of the last whole line read, on either answer, and never below
  // `offset` (`offset` itself when no whole line was read).
  'fs.continuation': { input: z.strictObject({ sessionId: SessionIdSchema }), output: z.strictObject({ successor: SessionIdSchema, at: z.number().int().nonnegative() }).nullable(), owner: 'engine-host' },
  'fs.conversationPast': {
    input: z.strictObject({ sessionId: SessionIdSchema, offset: z.number().int().nonnegative() }),
    output: z.strictObject({ rows: z.boolean(), size: z.number().int().nonnegative() }),
    owner: 'engine-host',
  },
} as const satisfies Record<`fs.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // discovered, or head/tail facts changed; appSessionId once bound
  'fs.sessionChanged': z.strictObject({ summary: TranscriptSummarySchema, appSessionId: AppSessionIdSchema.nullable() }),
  // the .jsonl vanished (retention sweep, quarantine rename)
  'fs.sessionRemoved': z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema.nullable() }),
  'fs.holderChanged': z.strictObject({
    sessionId: SessionIdSchema,
    appSessionId: AppSessionIdSchema.nullable(),
    holder: HolderSchema,
    registry: LiveSessionRecordSchema.nullable(),
    job: JobStateSchema.nullable(),
  }),
  'fs.scanProgress': z.strictObject({ scanned: z.number().int(), total: z.number().int() }),
  'fs.followState': z.strictObject({
    appSessionId: AppSessionIdSchema,
    agentId: AgentIdSchema.nullable(),
    state: z.enum(FOLLOW_STATES),
    chainLength: z.number().int(),
    leafUuid: MessageUuidSchema.nullable(),
    gap: GapSchema.nullable(),
    skippedLines: z.number().int(),
    message: z.string().nullable(),
  }),
  'fs.subagentsChanged': z.strictObject({ appSessionId: AppSessionIdSchema, agents: z.array(SubagentEntrySchema) }),
  'fs.workflowChanged': z.strictObject({ appSessionId: AppSessionIdSchema, runId: z.string() }),
  'fs.tasksChanged': z.strictObject({ listId: z.string() }),
  // W7: the first record a foreign process wrote into a session MAWS's own process also holds (a contest), once per
  // contest; main yields MAWS's process (charter §4.3 as amended 2026-10-01)
  'fs.foreignWrite': z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema.nullable(), holder: ForeignHolderSchema }),
  // Board 940 (§2): the registry's word that `sessionId` continues in `successor`, the background host's session, sent
  // when the pair is first held (after the successor's fs.holderChanged, before the old session's), and for every held
  // pair at the registry's first read after a start. `jobId`: the background job's.
  'fs.continued': z.strictObject({ sessionId: SessionIdSchema, successor: SessionIdSchema, jobId: z.string().nullable() }),
  // The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Held elsewhere"): how a session
  // that a terminal or a background job holds stands, sent after its `fs.holderChanged` and at each change while it is held
  'fs.heldChanged': z.strictObject({ sessionId: SessionIdSchema, appSessionId: AppSessionIdSchema.nullable(), held: HeldStateSchema }),
} as const satisfies Record<`fs.${string}`, z.ZodType>;

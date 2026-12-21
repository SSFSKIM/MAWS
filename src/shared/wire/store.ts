// Store record shapes (C4 execution document, Interfaces "Store record shapes"): what the engine writes under the
// config home beside the transcripts, and what discovery learns from a transcript's head and tail. The engine's own
// files are loose objects (unknown fields retained, SPEC 35.27.1, 20.15.5, 20.2.4, pass-2 item 3); the summary is
// MAWS's own record and strict. C1's `TranscriptRecord`, `LastPromptAnchor` and `AgentMeta` stay in `./transcript`.
import * as z from 'zod';
import { PersonFactsSchema } from '../triage/facts';
import { MessageUuidSchema, SessionIdSchema } from '@shared/graph/ids';
import { SessionHolderSchema, type SessionRecord } from '@shared/graph/session';

// <configHome>/sessions/<pid>.json (SPEC 35.27.1). `pid` is taken from the file name by the reader.
export const LiveSessionRecordSchema = z.looseObject({
  pid: z.number().int(),
  sessionId: z.string().optional(),
  cwd: z.string().optional(),
  startedAt: z.number().optional(),
  procStart: z.string().optional(),
  version: z.string().optional(),
  // Open strings: a value the engine adds later must not drop the record, and with it a holder (M2 review). Known kinds:
  // 'interactive' | 'bg' | 'daemon' | 'daemon-worker' (the Holder rule maps them); known statuses: 'busy' | 'shell' |
  // 'idle' | 'waiting'.
  kind: z.string().optional(),
  entrypoint: z.string().optional(),
  jobId: z.string().optional(),
  name: z.string().optional(),
  status: z.string().optional(),
  waitingFor: z.string().optional(),
  updatedAt: z.number().optional(),
  statusUpdatedAt: z.number().optional(), // when `status` last changed
  spare: z.literal(true).optional(),
  parkedJobId: z.string().optional(),
});
export type LiveSessionRecord = z.infer<typeof LiveSessionRecordSchema>;

// <configHome>/jobs/<8hex>/state.json (SPEC 20.15.5); only the fields C4 reads are named.
export const JobStateSchema = z.looseObject({
  state: z.string(),
  detail: z.string().optional(),
  sessionId: z.string(),
  linkScanPath: z.string().optional(),
  template: z.string().optional(),
  cwd: z.string().optional(),
  name: z.string().optional(),
  cliVersion: z.string().optional(),
  updatedAt: z.number().optional(),
  tempo: z.string().optional(), // 'active' | 'idle' | 'blocked' (waits for the person, `needs` saying for what)
  needs: z.string().optional(),
});
export type JobState = z.infer<typeof JobStateSchema>;

// <configHome>/tasks/<listId>/<id>.json (SPEC 20.2.4)
export const PersistedTaskSchema = z.looseObject({
  id: z.string(),
  subject: z.string(),
  description: z.string(),
  activeForm: z.string().optional(),
  owner: z.string().optional(),
  status: z.enum(['pending', 'in_progress', 'completed']),
  blocks: z.array(z.string()),
  blockedBy: z.array(z.string()),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type PersistedTask = z.infer<typeof PersistedTaskSchema>;

// <projectDir>/<sessionId>/workflows/<runId>.json (pass-2 item 3; fixture pass2/workflow-disk/wf_*.json)
export const WorkflowSnapshotSchema = z.looseObject({
  runId: z.string(),
  workflowName: z.string().optional(),
  status: z.string().optional(),
  taskId: z.string().optional(),
  scriptPath: z.string().optional(),
  summary: z.string().optional(),
  agentCount: z.number().optional(),
  durationMs: z.number().optional(),
  startTime: z.number().optional(),
  workflowProgress: z.array(z.unknown()).optional(),
  result: z.unknown().optional(),
});
export type WorkflowSnapshot = z.infer<typeof WorkflowSnapshotSchema>;

// <projectDir>/<sessionId>/subagents/workflows/<runId>/journal.jsonl rows: launched, started, result, keyed by agent.
export const WorkflowJournalRowSchema = z.looseObject({
  type: z.string(),
  key: z.string().optional(),
  agentId: z.string().optional(),
  label: z.string().optional(),
  phase: z.string().optional(),
  result: z.unknown().optional(),
});
export type WorkflowJournalRow = z.infer<typeof WorkflowJournalRowSchema>;

// <projectDir>/<sessionId>/subagents/[<subdir>/]agent-<agentId>.meta.json (SPEC 35.11.1): `agentType` is the one field
// the engine requires. C1's `AgentMeta` also requires `toolUseId` and `description`, which an `Agent` tool call's meta
// carries and a workflow agent's does not (pass-2 `workflow-disk/agent-*.meta.json`), so the listing parses this looser
// shape and the backfill's lookup takes only the metas that are also an `AgentMeta`.
export const SubagentMetaSchema = z.looseObject({
  agentType: z.string(),
  description: z.string().optional(),
  toolUseId: z.string().optional(),
  spawnDepth: z.number().optional(),
  requestShape: z.string().optional(),
  requestNonInteractive: z.boolean().optional(),
  model: z.string().optional(),
  workflowPhase: z.string().optional(),
  parentAgentId: z.string().optional(), // a nested agent's parent (SPEC 18 §18.25.2), beside spawnDepth 2+
  name: z.string().optional(), // the name `Agent` was called with; what `SendMessage` addresses
  stoppedByUser: z.boolean().optional(), // the sidecar's one status fact (SPEC 18 §18.26.2)
});
export type SubagentMeta = z.infer<typeof SubagentMetaSchema>;

// MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9): what the tail window says needs
// the person, read from the rows a process other than MAWS's own wrote (a terminal's, a background job's). MAWS's own
// engine delivers its turns live; a session in a tab that no follow reads reaches the app through this alone (the index
// tells it on for a session in interest only). Each fact names the row a follow's events would name for it
// (engine-host/fs/backfill.ts), so the two routes raise one item.
export const TRANSCRIPT_MARKS_MAX = 64;
export const TranscriptAttentionSchema = z.strictObject({
  // the newest prompt of the person's those rows hold: a turn of the person's began then, which ends what came before it
  // as a prompt read back from disk does
  promptAt: z.string().nullable(),
  // the window's newest turn end, when those rows wrote it, it failed, and no prompt followed it: its `turn_duration`
  // row (the follow's `turn.ended` id) and time, and the engine's error message as its preview line
  turnError: z.strictObject({ uuid: MessageUuidSchema, at: z.string(), apiError: z.string().nullable() }).nullable(),
  // the questions and essentials of those rows' finished main-loop text blocks, oldest first, the newest
  // TRANSCRIPT_MARKS_MAX: each anchored as a follow's block is, at its row's time
  marks: z
    .array(z.strictObject({ kind: z.enum(['need-input', 'essential']), messageUuid: MessageUuidSchema, blockIndex: z.number().int().nonnegative(), span: z.number().int().nonnegative(), head: z.string(), at: z.string() }))
    .max(TRANSCRIPT_MARKS_MAX),
});
export type TranscriptAttention = z.infer<typeof TranscriptAttentionSchema>;

// What discovery learns about a transcript from its first and last 64 KiB, without parsing the whole file
// (SPEC 35.14.2 for which window each fact comes from).
export const TranscriptSummarySchema = z.strictObject({
  sessionId: SessionIdSchema,
  transcriptPath: z.string(),
  slug: z.string(),
  directory: z.string().nullable(), // first `cwd` in the head; null when the head has none
  relocatedCwd: z.string().nullable(), // last `relocated` record in the tail; overrides `directory` for project membership (SPEC 35.23)
  // UX wave U8c-2 (§A): the `cwd` of the newest main-loop row the tail window holds (a sidechain row's skipped), where the
  // agent is; null when the tail holds no row with a folder; absent from a producer of a build before it, since the
  // summary is sent between builds (`fs.sessionChanged`) and kept as JSON in the index
  newestCwd: z.string().nullable().optional(),
  size: z.number(),
  mtimeMs: z.number(),
  firstRecordAt: z.string().nullable(), // ISO timestamps of the first and last uuid-bearing record seen
  lastRecordAt: z.string().nullable(),
  customTitle: z.string().nullable(), // last `custom-title` / `ai-title` in the tail, else `custom-title.json` (folded in by M2), else head
  aiTitle: z.string().nullable(),
  firstPrompt: z.string().nullable(), // the first user text in the head, else the earliest `last-prompt.lastPrompt` the windows hold (debt wave 4)
  lastAssistantText: z.string().nullable(), // the last assistant text block in the tail as its preview line (E11 F2b, `@shared/owner/preview`), at most 200 characters
  gitBranch: z.string().nullable(),
  engineVersion: z.string().nullable(),
  entrypoint: z.string().nullable(),
  sessionKind: z.enum(['bg', 'daemon', 'daemon-worker']).nullable(),
  hasMessages: z.boolean(), // a `"parentUuid":` marker was seen in head or tail (the engine's own `bookkeepingOnly` negation)
  leafUuid: MessageUuidSchema.nullable(), // last uuid-bearing non-progress record in the tail
  // E3 (A-16's disk signal; E3 execution document, Interfaces "TranscriptSummary"): the first head record with
  // `parentUuid: null`, which a `--fork-session` copy repeats from its parent; board 940: past a head that holds none, the
  // first such row the scan past the head finds (a fork's head can be all copied snapshot rows); null when neither finds one
  rootUuid: MessageUuidSchema.nullable(),
  birthtimeMs: z.number(), // `stat().birthtimeMs`: orders a fork family, whose copied records keep the parent's timestamps
  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1): the last `continued-in` row in the tail
  // window that names another session under the file's own id: the successor, the byte offset just past the row (the
  // seam), and whether a row with a `uuid` begins after it in the window. All three present or all absent; absent when the
  // window ends in an incomplete line past the row (§3, "A negative covers whole lines only"), and from a producer of a
  // build before it.
  continuedIn: SessionIdSchema.optional(),
  continuedAt: z.number().int().nonnegative().optional(),
  continuedThenWrote: z.boolean().optional(),
  // MAWS #1047: what the window says needs the person (above); absent when it says nothing, and from a producer of a
  // build before it, which a reader takes as nothing said
  attention: TranscriptAttentionSchema.optional(),
  // the attention sidebar's facts, read as far back as they need; absent from a producer of a build before them
  person: PersonFactsSchema.optional(),
});
export type TranscriptSummary = z.infer<typeof TranscriptSummarySchema>;

export const HolderSchema = SessionHolderSchema;
export type Holder = SessionRecord['holder'];

// EngineSession (charter §4.1, §4.2, §4.4, §4.6; C3 execution document, Interfaces, M3 and M4): the object that wires
// one engine process — transport, control client, normaliser, permission broker, the app queue and `!` mode — runs the
// initialize handshake, the gateway verification read, grant re-application on a resume and queue recovery, and ends
// the process through the termination ladder (session-ladder.ts). Its one invariant: every row is journaled before it is normalised, and
// the normaliser is the only source of events. Every stdout frame, every frame we write (through `record`, which the
// one OutboundWriter per process also uses), every stderr line, and the `meta` rows the host writes (spawn,
// initialize, status check, init_failed, reconnect, queue, notices, the normaliser's own warnings, exit) pass through
// `record`, which journals the row and then normalises it; nothing here builds an event. What the frames say about the
// process lives in SessionStatusTracker (session-status.ts); the queue in MessageQueue (queue.ts); the plan outcome
// "clear context and implement" in ClearAndImplementSequence (session-clear.ts); the `maws` tool server, its bridges and
// the asks in SessionMaws (session-maws.ts).
import { randomUUID } from 'node:crypto';
import { plainWaitedText, WAITS_MS, WAITS_SKEW_MS, WAITED_LOOK_MS, type Waited, type WaitedOutcome } from '@shared/sessions/waited';
import { readFileSync, realpathSync, statSync } from 'node:fs'; // P5 O16 M3; perf-under-load M0: statSync
import { dirname, join } from 'node:path'; // P5 O16 M3
import { serialize } from 'node:v8'; // P5 O15 M2b (§L)
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, MessageUuid, RequestId } from '@shared/graph/ids';
import { HostCommandError } from '@shared/host/runtime'; // RW1: a stale Stop's refusal
import { STALE_STOP, type PresentedStop } from '@shared/ipc/schema/session'; // RW1
import { liveEventIdOf } from '@shared/graph/event-id'; // RL2's request-bound answer
import { HANDOVER_REINIT_FAILED, type AutoModeRefusalCode, type ExitCause, type PermissionMode } from '@shared/graph/enums';
import type { RequestAnswer } from '@shared/engine/answers';
import type { Effort, LaunchSpec } from '@shared/engine/launch-spec';
import type { CronRecord, QueueEntry, QueueState, SendContent, SessionStateStore } from '@shared/engine/session-state-store';
import type { RelayHealth } from '@shared/engine/relay-health';
import type { EngineSessionStatus } from '@shared/engine/status';
import { legacyRouteOf, type ObservedRoute } from '@shared/engine/route'; // P5 O7 M9
import { RENDER_SITE_ONLY, type SurfaceAnswer, type SurfaceReply } from '@shared/engine/surface'; // R2
import { HookCallbackRequestSchema, ReloadPluginsResponseSchema, type GetStatusResponse, type InterruptResponse, type McpStatusResponse, type ReloadPluginsResponse } from '@shared/wire/control';
import type { ControlRequestFrame } from '@shared/wire/frames';
import type { JournalDirection, JournalRow } from '@shared/wire/journal';
import { BashMode } from './bash-mode';
import { PermissionBroker } from './broker';
import { JOIN_GRACE_MS, pluginJoinOf, type PluginJoinQuestion } from './plugin-join'; // board ticket 1120
import { appInitialize } from '@shared/engine/initialize';
import { cancelAsyncMessage, endSession, getContextUsage, getStatus, initialize, interrupt, mcpStatus, REQUEST_TIMEOUT_MS, requestClassOf, setMaxThinkingTokens, setPermissionMode } from './controls';
import { EMPTY_GRANTS, reapply, recordFromResponse, type GrantSnapshot } from './grants';
import { ENGINE_COMPAT_NOTICE_KEY, ENGINE_MOD_FLOOR_NOTICE_KEY, ENGINE_SHEET_FLOOR_NOTICE_KEY, EngineCompatWatch, ModFloorWatch, sheetFloorNotice } from './engine-compat'; // W13; board ticket 1115: the mod floor; 1114: the sheet's
import { HostHookRegistry, isStopCallbackId, registerStopHook } from './host-hooks';
import type { BrowserEntry, LaunchKind } from './work-state'; // P5 O2 M2; P5 O17 M7: the browser entry
import { DurableCronSource, type ReadTextFile } from './durable-crons'; // P5 O2 M2
import { REAP_TERM_MS, type ReapView } from './holder/reap'; // O16 M5
import { expectedArgv, type Binding, type StdioServers } from './holder/descendants'; // O16 M5, D52; D69
import { launchSminosHome, QUESTION_SHEET_ENV, RELAY_URL, sheetBelowFloor, spawnMeta, type LaunchPlan } from './launch'; // the question sheet's C5, M4: QUESTION_SHEET_ENV; board ticket 1114: sheetBelowFloor
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421; the question sheet's C7: MawsToolSet
import { HostMap } from './holder/checkpoint'; // P5 O16 M2
import { numbersReadBack, type JournalPosition } from './journal'; // P5 O15 M2b (§L; Decision Log 30)
import { positionedRows, OutstandingSet, type Outstanding } from './holder/restore'; // P5 O16 M3
import { UnsettledFold } from './prompt-history'; // P5 O16 M3
import { resolveStorePaths, slugOf } from './fs/paths'; // P5 O16 M3: the reseed's transcript
import { relayedOfRow } from '@shared/owner/relayed';
import { cancelledCallOf, readMcpMessage, toolCallOf } from '@shared/maws/rpc'; // P5 O16 M3: the barrier and the disposal
import { Normalizer, type NormalizerWarning, type QuietTurnEnd } from './normalizer';
import { JournalClosed, OutboundWriter, type WriteOptions } from './outbound-writer';
import { MessageQueue, type SteerPriority, type StopPhase } from './queue';
// C12 start
import { hardReasons } from './budget';
// C12 end
import { ControlClient, ControlError, ControlTimeout } from './rpc';
import { ClearAndImplementSequence } from './session-clear';
import { LADDER_MS, TerminationLadder, type ExitReason, type ExitSummary, type StopResult } from './session-ladder';
import { isPermissionMode, SessionStatusTracker, type Catalog, type McpAsk, type TrackedStatus } from './session-status';
import { SESSION_START_HOOK_MS, sessionStartHookMs } from './session-start-hooks';
import { MemorySessionStateStore } from './store/memory-session-state-store';
import { SessionSurface, type SurfacePush } from './surface'; // R2
import { WithheldText } from './withheld'; // the mod client repair's U2
// E1 start (E11: the wiring in session-maws.ts)
import type { MawsArtifactCapturedResult, MawsArtifactExportAnswer, MawsDownloadRecorded, MawsPaneAnswerResult } from '@shared/ipc/schema/maws';
import type { PendingAsk } from '@shared/maws/ask';
import type { AskAnswer } from '@shared/maws/tools';
import { SessionMaws, type MawsListeners } from './session-maws';
// E1 end
// E3 start
import type { SideQuestionRequest } from '@shared/wire/control';
import { SideQuestionLog } from './side-questions';
// E3 end
import { NotWritten, type EngineTransport, type TransportItem, type TransportProblem } from './transport';
// P2-A start (2026-10-09; X17)
import type { ObservedFactsAnswer } from '@shared/engine/observed-facts';
import type { ObservedFactsRecorder, ObservedFactsService } from './observed-facts';
import type { ArtifactStore } from './documents/store'; // P3-A (M6)
import type { DatasetRefreshRequests } from './connectors/dataset-requests'; // E3
// P2-A end
import { connectorLaunchContext, type ConnectorLaunchContext } from './connectors/provenance'; // P3-HD
import type { ConnectorLocalKey } from './connectors/local-key'; // P3-HD
import { CHECKPOINT_ROWS, isRequested, type Checkpoint } from './session-stream'; // P5 O16 M3c fix wave 1; P5 O15 M2b (§L): the checkpoints
import type { Stage, StagedJournal, StagingStore } from './prestart'; // ticket 851, M2
import type { Promotion } from './transport'; // ticket 851, M2
import type { ConversationPoint } from '@shared/sessions/conversation'; // RW10 G2
import { ConversationKeeper } from './conversation-point'; // RW6
import { realClock, SheetRingFold, SheetRinger, type RingerClock, type SheetOwed } from './sheet-ring'; // the question sheet's C5, M4
import { personContent, SHEET_RING, SHEET_RING_DROP } from '@shared/maws/sheet-ring'; // the question sheet's C5, M4
import { lineEntry, probing, timed } from '@shared/perf/load-probe'; // perf-under-load M0
import { countInboundFrame, countStatusOut, sizeBucketMiB } from './load-counts'; // perf-under-load M0

export type { Catalog } from './session-status';
export { LADDER_MS, type ExitReason, type ExitSummary, type StopResult } from './session-ladder';
// How long stdout's end waits for a write still in flight before failing it and ending the process (M3 re-review 3).
export const EOF_WRITE_WAIT_MS = 3_000;
// C3 corrective (2026-09-30 ledger): how long a starting engine may say nothing at all (no stdout frame, no stderr line)
// before the launch is failed. A healthy start writes within half a second; the C12 pre-run's stalled resumes wrote
// nothing for 120 s, dying of SIGTERM's default action, so before the engine had even installed its signal handler.
// An engine that has written anything keeps the long class's initialize deadline, since SessionStart hooks, which the
// engine runs before it reads `initialize`, may legitimately take minutes and announce themselves with `hook_started`.
export const FIRST_OUTPUT_MS = 30_000;
// Debt wave 5: 2.1.283 runs SessionStart hooks before it reads `initialize`, so each hook frame it streams first restarts
// `initialize`'s deadline: the long class from the frame, plus the hooks' bound while a hook it reported started has not
// reported back (debt wave 6: the largest SessionStart `timeout` the launch's settings configure, at least 600 s).
export { SESSION_START_HOOK_MS } from './session-start-hooks';
const STDERR_TAIL_LINES = 20;
const UNREAD_WAIT_MS = 1_000; // how long a bound Stop waits for output received and not yet read (RW6)

// What the session journals through: JournalWriter satisfies it; tests use an in-memory journal.
export interface SessionJournal {
  row(direction: JournalDirection, frame: unknown): JournalRow;
  readonly path: string;
  close(): Promise<void>;
  // P5 O16 M2: what a hosted launch's host map needs (holder/checkpoint.ts): the last row's seq and the file rows go to now
  readonly lastSeq?: number;
  readonly currentPath?: string;
  // P5 O15 M2b (§L): where the last row ends, for the stream's checkpoints; absent or null, the live path takes none
  readonly position?: JournalPosition | null;
}

export interface EngineSessionOptions {
  spec: LaunchSpec;
  plan: LaunchPlan;
  spawn: (plan: LaunchPlan) => EngineTransport; // spawnEngine, or a replay transport under test and MAWS_ENGINE_REPLAY
  journal: SessionJournal;
  store?: SessionStateStore; // the queue, the grant snapshot and the last launch spec (FileSessionStateStore in production; in memory by default)
  grants?: GrantSnapshot; // the snapshot to re-apply on a resume; loaded from the store when absent
  onGrants?: (snapshot: GrantSnapshot) => void; // every change, after it was handed to the store
  reconnect?: boolean; // journal session.reconnect rows; default: a non-fork resume
  relayHealth?: RelayHealth; // the check that let a gateway launch spawn (M5): journaled after the spawn row
  appVersion?: string;
  log?: (message: string) => void;
  // C12 start: the stateful MCP servers of the budget policy, read at every status (the status's keepAlive); and the
  // trigger this launch's reconnect rows carry, `process_exit` for the first launch after a release
  statefulMcpServers?: () => ReadonlySet<string>;
  reconnectTrigger?: 'user' | 'process_exit' | 'host_restart'; // P5 O16 M3: host_restart, an adoption's
  // C12 end
  // P5 O2 M2: what the work state starts from (work-state.ts): the launcher's `resumed_after_release` for the first launch
  // after a release; absent, `fresh` without a resume and `resumed` with one
  launchKind?: LaunchKind;
  scheduledTasksFile?: ReadTextFile; // P5 O2 M2: the durable crons' file read (durable-crons.ts); the disk by default
  sessionStartHookMs?: (plan: LaunchPlan) => Promise<number>; // debt wave 6: the hooks' bound; read from the settings by default
  // E10: whether an app is attached to the engine host (P5 O3-D M3: the runtime's AppPresence); `show_pane` and
  // `artifact_screenshot` fail at once with `appNotOpen` while it is false. Absent, always attached.
  appAttached?: () => boolean;
  // P5 O5 M4 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §F): `artifact_screenshot`'s and
  // `artifact_export`'s gate, a client that answers render requests (the attachment's `answersRenders`: an attached app,
  // or a post-O5 `mawsd` whose render seam answers them). Absent, `appAttached`.
  rendersAnswered?: () => boolean;
  // P2-C (2026-10-09): the steers earlier launches left unstated when the host died with them (the launcher's read of
  // the session's journals), abandoned as rows at the queue's recovery. Absent, none.
  unsettledPrompts?: () => Promise<MessageUuid[]>;
  // P2-A (X17): the host's observed facts; this launch's recorder is fed every row the session journals and writes the
  // facts beside the state file. Absent (the conformance suites, unit tests), nothing is recorded.
  observedFacts?: ObservedFactsService;
  // P2-E1 (D10): a side thread's ancestors, nearest first, whose artifacts its artifact tools also resolve (main's
  // `artifactScopeOf`, sent beside the spec by `session.launch`; never stored). Absent or empty for any other session.
  artifactScope?: readonly AppSessionId[];
  // P3-A (M6): the engine host's artifact store, which the artifact tools write through (null when it failed to open);
  // its turn version is written at each of the session's turn ends. Absent, the artifact tools answer `unavailable`.
  artifacts?: () => ArtifactStore | null;
  // E3 (docs/doperpowers/plans/2026-10-16-p3-e3-live-datasets.md R3): the host's registry an agent's dataset refresh
  // asks main through. Absent, `artifact_dataset`'s refresh answers `unavailable`.
  datasetRefresh?: Pick<DatasetRefreshRequests, 'ask'>;
  // P3-HD: the local-scope `projects` key the launcher captured before this launch spawned (connectors/local-key.ts);
  // host-private, for route D's observations only. Absent (a replay, a test), local scope stays engine-only.
  connectorLocalKey?: ConnectorLocalKey;
  // P5 O16 M2: the session host this launch runs under (started before the row was reserved, D51), named in the spawn
  // row; and what to do with it when the session ends without ever spawning (stopped first): release it
  holder?: { pid: number; holderId: string; binary: string };
  unspawned?: () => void;
  // P5 O16 M3 (Interfaces §D; D24, D26, D37): a process an earlier engine host launched, which `spawn` hands back as the
  // session host's transport already attached at `fence` and reading from the checkpoint's frontier (adoptHosted).
  // Nothing is spawned; the journal is the launch's own, resumed; whether an interrupt was owed and the observer seen
  // come from the state file.
  adopted?: AdoptedLaunch;
  reinitializeMs?: number; // P5 O16 M3a fix wave 1: the adopted re-initialize's wait before it logs and waits on (tests)
  checkpointRows?: number; // P5 O15 M2b (§L): the rows between the stream's checkpoints, CHECKPOINT_ROWS (tests)
  // Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D2, R4-2, R4-3): a prestart, hidden until its
  // adopt reveals it. `journal` and `store` are the ones above, staged (prestart.ts); the host map's lines join the
  // stage. While hidden the surface is not attached (its requests are refused here, nothing reaches a window) and the
  // observed facts are held.
  prestart?: { stage: Stage; journal: StagedJournal; store: StagingStore };
  // The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V): the engine host's
  // table of what each session's sheet shows owed and the Stops' holds, which this launch's ringer reads and which its
  // Stops and its person's messages change; absent, the session never rings. `ringerClock`, the ringer's clock (tests).
  sheet?: SheetOwed;
  pointFile?: string; // RW6 (X4): where the conversation's point is kept; absent, the status states none
  ringerClock?: RingerClock;
}

// P5 O16 M3a fix wave 1 (D58): how long an adopted engine's re-initialize is waited for before the wait is logged and
// renewed. Never a failure: the engine answers control requests between the steps of its turn, so an engine the
// handover found mid-turn can sit on the answer for as long as one step runs (a Bash call up to its 600 s ceiling)
// under the load of the handover itself, well above a fresh initialize's 120 s long class. Expiry with the process alive
// only logs and keeps waiting; a definite failure (an error answer, the output closed, the process gone) ends it.
export const ADOPTED_REINITIALIZE_MS = 600_000;
// P5 O16 M3b: told once, at the first renewal, so a session the handover found deep in a step says why it waits
export const REINITIALIZE_SLOW = 'The engine has not answered since the update; it is still running and may be in a long step. Stop ends it.';

// P5 O16 M3a fix wave 1: why an adoption did not become a served session. `abandoned`: it failed before its first
// write (the fold or the queue's restore), so its session host and engine were left running for the next start.
export class AdoptionFailed extends Error {
  constructor(message: string, readonly abandoned: boolean) {
    super(message);
    this.name = 'AdoptionFailed';
  }
}

// O16 D69: a `mcp_status` entry's stdio config, when it carries one (`{type: 'stdio', command, args}` on both engines the
// veto probe read, spikes/protocol-probe/fixtures/p5/p5-o16-veto-mcp[-installed].jsonl)
function stdioConfigOf(server: object): { type?: unknown; command?: unknown; args?: unknown } | undefined {
  const config = (server as { config?: unknown }).config;
  return typeof config === 'object' && config !== null ? config : undefined;
}

// U12a (docs/doperpowers/plans/2026-11-12-ux-wave-U12a-browser-computer-use-delivery.md, M1): whether the launch gives the
// engine MAWS's in-app browser as a backend, a non-empty `CUA_BROWSER_BACKENDS` in the settings environment (the launch
// mapping's `extraSettingsOf`). The `maws` server's instructions and `show_pane`'s note follow it; the handshake begins
// before the engine's first frame, so nothing later than the spec decides it.
function hasInAppBrowser(spec: LaunchSpec): boolean {
  const env = spec.extraSettings?.env;
  if (typeof env !== 'object' || env === null) return false;
  const backends = (env as Record<string, unknown>).CUA_BROWSER_BACKENDS;
  return typeof backends === 'string' && backends !== '';
}

export interface AdoptedLaunch {
  fence: number;
  frontier: number;
  owedInterrupt: boolean;
  observerSeen: boolean;
  infrastructure?: readonly Binding[]; // O16 D69: what the previous manager's descendant veto bound for this launch
  envKeys?: readonly string[]; // the question sheet's C5, M4: the spawn row's environment names (F31: a sheet launch's)
}

// C12: the budget and the sum a release was made at (X6 `exit.release`, X1 `process.exited.budget`)
export interface BudgetRelease { limitKiB: number; totalKiB: number }

export interface SendResult { messageUuid: MessageUuid | null; disposition: 'sent' | 'queued'; queueId: string; entry: QueueEntry }

interface SessionListeners {
  events: (events: SessionEvent[]) => void;
  status: (status: EngineSessionStatus) => void;
  brokerItems: (items: AttentionItem[]) => void;
  queue: (queue: QueueState) => void;
  exited: (summary: ExitSummary) => void;
  catalog: (catalog: Catalog) => void; // C7: the whole catalogue, whenever its revision moved
  models: (models: unknown[]) => void; // C10: the initialize response's model list, for the catalogue cache
  delivery: () => void; // P5 O16 M3c fix wave 2 (D63): the calls in flight through delivery, or the first one's tool, changed
  folded: (events: SessionEvent[]) => void; // RW5: an adopted launch's events up to its adoption, as the fold reads them: for the light form alone, told to no reader
  checkpoint: (checkpoint: Checkpoint) => void; // P5 O15 M2b (§L): the live normaliser's state at a boundary row, and where that row ends
  surface: (push: SurfacePush) => void; // the mod client repair's U2: the engine's pushes to its surface no X1 event carries
}
// E1, E2: paneShow, artifactCapture; P3-A M7: artifactExport (session-maws.ts)
type Listeners = SessionListeners & MawsListeners;

type ProcessState = EngineSessionStatus['process'];
type Frame = Record<string, unknown> & { type?: unknown; subtype?: unknown };

export class EngineSession {
  readonly exited: Promise<ExitSummary>;
  readonly queue: MessageQueue;
  private resolveExited!: (summary: ExitSummary) => void;
  private readonly spec: LaunchSpec;
  private readonly plan: LaunchPlan;
  // board ticket 421: the launch's set of MAWS's tools, from its spec, an adoption's from its spawn row (launcher.ts); the
  // question sheet's C7: what the status says the launch is served
  private readonly toolSet: MawsToolSet;
  private readonly journal: SessionJournal;
  private readonly store: SessionStateStore;
  private readonly hooks = new HostHookRegistry();
  private readonly normalizer: Normalizer;
  private readonly broker: PermissionBroker;
  private readonly tracker: SessionStatusTracker;
  private resumeProbe: { startedAt: number; sizeMiB: number | null } | null = null; // perf-under-load M0: a resume's start, while the probe is on
  private readonly bashMode: BashMode;
  private readonly ladder: TerminationLadder;
  private readonly clearAndImplement: ClearAndImplementSequence;
  private readonly compat = new EngineCompatWatch(); // W13: one notice per session process
  private readonly modFloor = new ModFloorWatch(); // board ticket 1115: one notice per session process
  readonly surface: SessionSurface; // R2: the remote surface MAWS attaches as
  private readonly withheld = new WithheldText(); // the mod client repair's U2: what a person typed never reaches the journal
  private readonly maws: SessionMaws; // E1: the `maws` tool server, its bridges and the asks (session-maws.ts)
  private readonly observed: ObservedFactsRecorder | null; // P2-A (X17)
  readonly sideQuestions = new SideQuestionLog(); // E3: this process's `/btw` exchanges (host memory, X13)
  // board ticket 1120: the plugin ids (`name@marketplace`) this process's latest successful, not-held reload_plugins
  // answer listed, the one fact the engine's join question is answered from; null before the first such answer
  private loadedPlugins: ReadonlySet<string> | null = null;
  private readonly reconnect: boolean;
  private readonly log: (message: string) => void;
  private readonly listeners: { [K in keyof Listeners]: Set<Listeners[K]> } = { events: new Set(), status: new Set(), brokerItems: new Set(), queue: new Set(), exited: new Set(), catalog: new Set() /* C7 */, models: new Set() /* C10 */, delivery: new Set() /* P5 O16 M3c fix wave 2 */, folded: new Set() /* RW5 */, checkpoint: new Set() /* P5 O15 M2b */, surface: new Set() /* the mod client repair's U2 */, paneShow: new Set() /* E1 */, artifactCapture: new Set() /* E2 */, artifactExport: new Set() /* P3-A M7 */ };
  private readonly pendingWarnings: NormalizerWarning[] = [];
  private liveCheckpoints = true; // P5 O15 M2b (Decision Log 30): false from the first engine line whose numbers the journal writes otherwise
  private readonly stderrTail: string[] = [];
  private readonly storeWrites = new Set<Promise<void>>();
  private readonly launchedAt = new Date().toISOString();

  private transport: EngineTransport | null = null;
  private hostMap: HostMap | null = null; // P5 O16 M2: a hosted launch's map of host sequences to journal rows
  // P5 O16 M2 (D12): the newest interrupt's number, and its request id once it timed out (its late answer clears the mark)
  private readonly owedInterrupt: { generation: number; lateRequestId: string | null } = { generation: 0, lateRequestId: null };
  private client: ControlClient | null = null;
  private writer: OutboundWriter | null = null;
  private readonly held: TransportItem[] = []; // inbound frames read while an out write was in flight (M3 re-review)
  private starting: Promise<void> | null = null;
  private processState: ProcessState = 'starting';
  private exitInfo: EngineSessionStatus['exit'] = null;
  private stopReason: 'stop' | 'archive' | 'quit' | 'budget' | 'idle' | null = null; // C12: 'budget'; E10: 'idle'
  // C12 start: the release a budget stop carries until the exit; the last use (the launch until the first command)
  private release: BudgetRelease | null = null;
  private lastUsedAt: string;
  // C12 end
  private handshakeDone = false;
  private silence: ReturnType<typeof setTimeout> | null = null; // C3 corrective: the first-output bound, until anything is read
  // debt wave 5: the initialize request once written, and the SessionStart hooks reported started and not yet back
  private initializeId: RequestId | null = null;
  private hooksBeforeAnswer: Set<string> | null = null; // null until the first hook frame
  private hookBoundMs = SESSION_START_HOOK_MS; // debt wave 6: the launch's configured bound once read
  private initFailed = false;
  private waited: { uuid: MessageUuid; finish(known: boolean): void } | null = null;
  private lostHost = false; // host_lost ends with a synthetic SIGKILL, not an observed fault
  private exitCause: ExitCause | null = null; // P5 O16 M3b (D58a): the adopted re-initialize's failure, carried by the end
  // P5 O16 M3c fix wave 1: the originating request events the adoption's fold read, by request id (it tells none), so a
  // restored broker item's request is still known to `session.pendingRequest` (lane B's digest check, its presentation)
  private readonly restored = new Map<string, SessionEvent>();
  // RL2's request-bound answer: the journal row of each inbound frame read live, by the frame itself, so a
  // request dispatched later (held through the handshake) is accepted with its own row
  private readonly rowOf = new WeakMap<object, number>();
  private journalClosed = false;
  private lastEventSeq = 0;
  private lastStatusSignature = '';
  private lastDelivery = '0:'; // P5 O16 M3c fix wave 2: the calls in flight through delivery and the first one's tool, as last told
  private grants: GrantSnapshot;
  private requestedModel: string | null; // the launch spec's, until `session.setModel` (M5)
  private requestedEffort: Effort | null; // the launch spec's, until `session.setEffort` (M5)
  private publishedCatalogRevision = 0; // C7: the tracker's catalogue revision last published (0: nothing yet)
  // C10 start: the initialize response's `workspace_trust_recorded` (status.trust.recorded), and whether the snapshot
  // was inherited from `spec.inheritGrantsFrom` (then it is re-applied like a resume's)
  private trustRecorded: boolean | null = null;
  // Ticket 851, M2: hidden while a prestart; the capabilities its initialize answered, for an attach at its reveal; the
  // initialize response's model list, which the host keeps for a hidden row and publishes at its commit
  private hidden: boolean;
  private initCapabilities: readonly string[] | undefined = undefined;
  private initModels: unknown[] | null = null;
  private settleSpawn: () => void = () => {};
  private settleState: () => void = () => {};
  private readonly stateLoaded = new Promise<void>((resolve) => (this.settleState = resolve)); // M2's review, finding 1: loadState's writes submitted
  private readonly spawnSettled = new Promise<void>((resolve) => (this.settleSpawn = resolve)); // the transport set, or the exit
  private inheritedGrants = false;
  // C10 end
  private kept = false; // P5 O2 M2: the owner's Keep running mark, from the store at the launch and `session.setKeep`
  private readonly durableCrons: DurableCronSource; // P5 O2 M2: the durable crons and the engine session ids they match
  // O16 M5 start: the reap's view and inputs (holder/reap.ts): its state and the gate's observer, the work under the
  // engine as last read, an idle reap the engine ignored (until the next Stop), the stdio MCP servers' command lines
  // (`mcp_status`, read once for the launch), and whether this launch's observer was saved as seen
  private reapView: ReapView | null = null;
  private descendants: number | null = 0;
  private reapIgnored = false;
  // P5 O16 M3b fix waves 2 and 3: an idle reap between its end_session and its verdict (settled at the verdict), and a
  // handover's freeze waiting for that verdict
  private reapVerdict: Promise<void> | null = null;
  private freezeDue = false;
  private mcpServerCommands: string[][] | null = null;
  private mcpRead: Promise<StdioServers | null> | null = null;
  private observerSaved = false;
  // O16 M5 end
  // P5 O16 M3 start: an adoption's state. The barrier: the outstanding set from the fold until the replay has caught up
  // (null otherwise; while it is set no inbound request is dispatched but the `maws` server's protocol service); the
  // fold running (nothing is told); `host_attach` written; the queue adopted; the turn ends whose release waits for the
  // re-initialize; the last conversation message the journal holds (where a gap's reseed starts reading)
  private outstanding: OutstandingSet | null = null;
  private folding = false;
  private attachRecorded = false;
  private queueAdopted = false;
  private readonly deferredTurnEnds: Extract<SessionEvent, { kind: 'turn.ended' }>[] = [];
  private releaseDeferred: boolean; // an adopted process's queue releases nothing until its re-initialize is done
  private lastMessageUuid: string | null = null;
  private thinkingDisplayRequestId: RequestId | null = null; // the startup display preference's request, whose late answer warns nobody
  // fix wave 1: the dispatch gate from the catch-up until the re-initialize is answered (the requests it holds, in order;
  // null when open); the re-initialize's renewing wait; the adoption's outcome
  private handshakeHeld: ControlRequestFrame[] | null = null;
  private reinitializeWait: ReturnType<typeof setTimeout> | null = null;
  // P5 O16 M3b (D9, D34): the handover's freeze (nothing more consumed from the transport), the drain's waiters, the
  // engine's exit while frozen (the successor reads it), and the detach under way
  private frozen = false;
  private readonly drainWaiters: (() => void)[] = [];
  private exitedWhileFrozen = false;
  private detaching: Promise<void> | null = null;
  private leftHandover = false; // fix wave 1: taken back from the handover by a deliberate stop; never detached
  readonly adoption: Promise<void>;
  private settleAdoption: (error: AdoptionFailed | null) => void = () => {};
  // P5 O16 M3 end
  // The question sheet's C5, M4 (§V): this process's ringer (null without the host's table), and row 2's evidence: the
  // launch's environment named MAWS_QUESTION_SHEET (its spawn row's, an adoption's from the row it adopted), and the
  // newest `mcp_status` answer showed sminos's tool (null: no answer yet), with whether a read of it is in flight. An
  // answer that shows no such tool is final only when it was asked after an init frame (or a reload) reported the
  // servers: sminos's hooks module registers its tool server after `initialize` resolves, so a read before the first
  // turn may come before it (M6's live run) and leaves the evidence unknown, to be asked again on row 7's schedule
  private readonly ringer: SheetRinger | null;
  private readonly point: ConversationKeeper | null; // RW6 (X4): where the conversation stands, kept across processes
  private readonly launchedWithSheet: boolean;
  private sheetToolShown: boolean | null = null;
  // The branch review, finding 2: a plugin reload makes the evidence unknown again; an `mcp_status` answer asked before
  // the newest reload (its ask's token at or below this) is no evidence
  private sheetEvidenceFloor = 0;
  private mcpReading = false;
  // M4 fix wave 1: Stops that took the sheet's hold and whose `interrupt()` has not returned: a plain Stop from its
  // acceptance, before the owed interrupt's save and the queue's own count, a turn-bound one from its handoff (RW6). The
  // queue carries a Stop on to the interrupted turn's end (`stopOwns()`, `awaitsStoppedTurn`)
  private stopsAccepted = 0;
  // RW6 (turn-bound Stop): output was lost (a host gap, live or in the fold) since the last turn the engine
  // was seen to start, so the turn this session shows, or its showing none, may be stale; no bound Stop stands meanwhile
  private turnUnsure = false;

  constructor(private readonly opts: EngineSessionOptions) {
    this.spec = opts.spec;
    this.plan = opts.plan;
    this.toolSet = opts.spec.mawsTools ?? FULL_MAWS_TOOL_SET;
    this.journal = opts.journal;
    this.store = opts.store ?? new MemorySessionStateStore();
    this.grants = opts.grants ?? EMPTY_GRANTS;
    this.requestedModel = opts.spec.model;
    this.requestedEffort = opts.spec.effort;
    this.reconnect = opts.reconnect ?? (opts.spec.resume !== null && !opts.spec.resume.fork);
    this.log = opts.log ?? ((message) => console.warn(`[engine-host ${opts.spec.appSessionId}] ${message}`));
    this.exited = new Promise((resolve) => (this.resolveExited = resolve));
    this.lastUsedAt = this.launchedAt; // C12
    this.observerSaved = opts.adopted?.observerSeen ?? false; // P5 O16 M3 (D53): already in the state file
    this.releaseDeferred = opts.adopted !== undefined; // P5 O16 M3
    this.hidden = opts.prestart !== undefined; // ticket 851, M2
    // fix wave 1: settled once, at ready or at the failure; a launch that adopts nothing has nothing to wait for
    this.adoption = opts.adopted === undefined ? Promise.resolve() : new Promise<void>((resolve, reject) => {
      let settled = false;
      this.settleAdoption = (error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
    });
    this.adoption.catch(() => {}); // the launcher observes it; never an unhandled rejection here
    // P5 O2 M2: the durable crons, in the scheduled-tasks file of the spawn directory or the engine's current one
    this.durableCrons = new DurableCronSource({
      engineSessionId: opts.plan.sessionId, dirs: () => [this.plan.cwd, this.tracker.engineCwd ?? this.spec.cwd], read: opts.scheduledTasksFile, log: this.log,
      loadLineage: () => this.store.loadEngineSessionIds(this.spec.appSessionId),
      saveLineage: (ids) => this.storeWrite(this.store.saveEngineSessionIds(this.spec.appSessionId, ids), 'engine session ids'),
    });
    this.tracker = new SessionStatusTracker(opts.spec, () => this.touch(), { // P5 O2 M2: the work state's start and sources
      launchKind: opts.launchKind, durableCrons: () => this.durableCrons.read(), log: this.log,
      onCronRecord: (record) => { // P5 Decision Log 49: tracked and logged here, its outcome the tracker's to retry on
        const write = this.store.saveCronRecord(this.spec.appSessionId, record);
        this.storeWrite(write, 'cron record');
        return write;
      },
    });
    // P5 O2 M2: the Stop callback, every launch's (host-hooks.ts): its `session_crons` into the work state, answered at once
    registerStopHook(this.hooks, (input) => {
      this.tracker.stopped(input);
      if (this.reapIgnored) { // O16 M5: the engine ran a turn to its end after ignoring an idle reap: its exit is its own again
        this.reapIgnored = false;
        if (this.stopReason === 'idle') this.stopReason = null;
      }
      this.touch();
      return {};
    });
    this.surface = new SessionSurface({ log: this.log, touch: () => this.touch(), push: (push) => this.emit('surface', push) }); // R2
    // E1: served from construction on, since the engine's MCP handshake begins before initialize is answered (E0a Q1)
    this.maws = new SessionMaws({
      appSessionId: opts.spec.appSessionId, appVersion: opts.appVersion, appAttached: opts.appAttached, rendersAnswered: opts.rendersAnswered /* P5 O5 M4 */, artifactScope: opts.artifactScope /* P2-E1 */, artifacts: opts.artifacts /* P3-A */, datasetRefresh: opts.datasetRefresh /* E3 */,
      inAppBrowser: hasInAppBrowser(opts.spec), // U12a
      toolSet: this.toolSet, // board ticket 421
      emit: (name, payload) => this.emit(name, payload),
      respond: (requestId, response, writeOpts) => this.respond(requestId, response, writeOpts),
      cwd: () => this.tracker.engineCwd ?? this.spec.cwd,
      sessionId: () => this.normalizer.state.sessionId,
      fromSubagent: (toolUseId) => this.normalizer.fromSubagent(toolUseId), // P2-C3: the call's frame was journaled first
      publishAttention: () => this.emit('brokerItems', this.brokerItems()),
      steer: (content, steerOpts) => this.queue.steer(content, steerOpts),
      meta: (frame) => void this.record('meta', frame),
      journalFailed: (error) => error instanceof JournalWriteFailed,
      markUsed: () => this.markUsed(),
      touch: () => this.touch(),
      log: this.log,
    });
    this.normalizer = new Normalizer({ appSessionId: opts.spec.appSessionId, launchId: opts.plan.launchId, sessionId: opts.plan.sessionId, warn: (w) => this.pendingWarnings.push(w) });
    // P2-A (X17): its base (what earlier launches observed) loads now, before this launch's first write
    this.observed = opts.observedFacts?.recorder({ appSessionId: opts.spec.appSessionId, launchId: opts.plan.launchId, engineSessionId: () => this.normalizer.state.sessionId ?? this.plan.sessionId }) ?? null;
    if (this.hidden) this.observed?.hold(true); // ticket 851, M2: nothing on disk until the reveal
    this.broker = new PermissionBroker({
      appSessionId: opts.spec.appSessionId,
      client: { respond: (requestId, response, opts) => (this.client ? this.client.respond(requestId, response, opts) : Promise.reject(new Error('no engine process'))) },
      meta: (frame) => this.record('meta', frame),
      onAttention: (items) => {
        this.emit('brokerItems', [...items, ...this.maws.attention()]); // E1 M4b: with the blocking asks'
        this.touch();
      },
      onGrant: (updates) => {
        const next = recordFromResponse(this.grants, updates);
        if (next === this.grants) return;
        this.grants = next;
        this.storeWrite(this.store.saveGrants(this.spec.appSessionId, next), 'grants');
        this.opts.onGrants?.(next);
        this.touch();
      },
      sessionId: () => this.normalizer.state.sessionId,
      isExiting: () => this.processState === 'exiting' || this.processState === 'exited',
    });
    this.ladder = new TerminationLadder({
      exited: this.exited,
      hasExited: () => this.processState === 'exited',
      markExiting: () => this.setProcess('exiting'),
      endSession: () => {
        if (!this.handshakeDone || !this.client) return false;
        this.surface.detach(this.client); // R2: off the roster first, on the same pipe
        // C12: `budget` is MAWS's own reason and never goes to the engine; a release ends the process as a stop does
        endSession(this.client, { reason: this.stopReason === 'budget' || this.stopReason === 'idle' /* E10 */ || this.stopReason === null ? 'stop' : this.stopReason }).catch(() => {}); // the exit is the answer that matters
        return true;
      },
      stopResult: () => this.stopResult(),
    });
    this.clearAndImplement = new ClearAndImplementSequence({
      client: () => this.client,
      isReady: () => this.processState === 'ready',
      prePlanMode: () => this.tracker.prePlanMode,
      write: (frame) => {
        const writer = this.writer;
        if (!writer) throw new Error('no engine process');
        return writer.write(frame);
      },
      notice: (key, text) => this.notice(key, text),
      touch: () => this.touch(),
      released: () => {
        void this.queue.onSequenceEnded().catch((error: unknown) => this.log(`queue release after sequence failed: ${messageOf(error)}`));
      },
      dropped: () => {
        void this.queue.onSequenceDropped().catch((error: unknown) => this.log(`queue settle after a dropped sequence failed: ${messageOf(error)}`)); // ticket 790
      },
      log: this.log,
    });
    const writeFrame = (frame: Parameters<OutboundWriter['write']>[0], writeOpts?: WriteOptions) => (this.writer ? this.writer.write(frame, writeOpts) : Promise.reject(new Error('no engine process')));
    this.queue = new MessageQueue({
      appSessionId: opts.spec.appSessionId,
      store: this.store,
      write: writeFrame,
      prepare: (content) => this.maws.withLinkedReads(content), // P4-A3: a submission goes with the reads of the artifacts it links
      meta: (frame) => this.record('meta', frame),
      // a host sequence that writes its own prompts (clear and implement) holds the queue like an open turn, and so does a
      // prompt written but not yet started (a `now` steer preempts the running turn and runs next: M6 live 3.7)
      turnOpen: () => this.processState !== 'exited' && (this.waited !== null || this.normalizer.state.currentTurn !== null || this.normalizer.state.unstartedPrompts.size > 0 || this.clearAndImplement.holding),
      canWrite: () => this.processState === 'ready',
      cancel: async (messageUuid) => (await cancelAsyncMessage(this.readyClient(), { message_uuid: messageUuid })).cancelled === true, // W1
      sendNow: async (messageUuid) => (await interrupt(this.readyClient(), { send_now: true, message_uuid: messageUuid })).send_now, // UX wave U4a (decision 3)
      unsettled: opts.unsettledPrompts, // P2-C
      onPauseChange: (paused) => this.clearAndImplement.setPaused(paused),
      holdsSequence: () => this.clearAndImplement.holding, // ticket 790
      // ticket 790: the turn a Stop interrupts; the question sheet's C5, M5 (§Y): or the run of a ring the engine started
      // whose turn opens only at its echo
      mainTurnOpen: () => this.processState !== 'exited' && (this.normalizer.state.currentTurn !== null || this.normalizer.state.sheet.open?.started === true),
      // the question sheet's C5, M4 (§V): the ring's uuid before its write; a person's words written end the Stop's hold;
      // a frame the engine ended without a turn, settled by the queue, is a moment the ringer considers again
      registered: (messageUuid) => this.ringer?.registered(messageUuid),
      personWrote: () => this.opts.sheet?.personWrote(this.spec.appSessionId),
      settled: () => this.considerRing(),
      onChange: (queue) => {
        this.emit('queue', queue);
        this.touch();
      },
      log: this.log,
    });
    this.bashMode = new BashMode({
      cwd: () => this.tracker.engineCwd ?? this.spec.cwd,
      write: writeFrame,
      notice: (key, text) => this.notice(key, text),
      canWrite: () => this.processState === 'ready',
      log: this.log,
    });
    // The question sheet's C5, M4 (§V): one ringer for this process, attached to the host's table before it may ring
    this.launchedWithSheet = opts.adopted ? (opts.adopted.envKeys ?? []).includes(QUESTION_SHEET_ENV) : QUESTION_SHEET_ENV in opts.plan.env;
    this.point = opts.pointFile === undefined ? null : new ConversationKeeper({
      file: opts.pointFile, launchId: opts.plan.launchId, adopted: opts.adopted !== undefined, resumed: opts.spec.resume !== null,
      transcript: (session) => this.transcriptPath(session), changed: () => this.touch(), log: this.log,
    });
    const sheet = opts.sheet;
    this.ringer = sheet === undefined ? null : new SheetRinger({
      of: () => sheet.of(this.spec.appSessionId),
      sheetLaunch: () => (!this.launchedWithSheet ? 'no' : this.sheetToolShown === null ? 'unknown' : this.sheetToolShown ? 'yes' : 'no'),
      askEvidence: () => void this.readMcpServers(),
      ready: () => this.processState === 'ready' && !this.hidden && !this.frozen,
      busy: () => this.queue.ringWaits(), // the branch review, finding 1: the one question the ringer asks of the queue
      stopOwns: () => this.stopOwns(),
      write: async () => {
        await this.queue.steer(SHEET_RING, { priority: 'next', host: true, preface: (messageUuid) => [{ event: 'sheet_ring', messageUuid }] });
      },
      clock: opts.ringerClock ?? realClock,
      log: this.log,
    });
    if (sheet !== undefined && this.ringer !== null) void sheet.attach(this.spec.appSessionId, this.ringer).catch((error: unknown) => this.log(`the sheet's ringer was not attached: ${messageOf(error)}`));
  }

  // The question sheet's C5, M4 (§V): a Stop owns the session from its acceptance in `interrupt()` until the turn it
  // interrupted ends (the queue's part, from its own count on, a turn-bound Stop's steps before its handoff included)
  private stopOwns(): boolean {
    return this.stopsAccepted > 0 || this.queue.stopOwns();
  }

  // A main-lane end's part in the sheet's hold, read before the queue is given that end: an aborted one that no message
  // preempted and no Stop's hold accounts for takes the hold, as a Stop does. A turn-bound Stop not yet at its handoff has
  // taken none and may still be refused (RW6), so an abort then is not its.
  private holdAtAbort(aborted: boolean, endedForMessage: boolean): void {
    if (aborted && !endedForMessage && this.stopsAccepted === 0 && !this.queue.awaitsStoppedTurn) this.opts.sheet?.stopAccepted(this.spec.appSessionId);
  }

  // The question sheet's C5, M4 (§V): a moment the tables of "When MAWS rings" name; the ringer reads its predicate
  private considerRing(): void {
    this.ringer?.consider();
  }

  // F31, M2's P8: `mcp_status` names a server `sminos` of source `plugin` whose tools include AskUserQuestion where the
  // plugin took the sheet; system/init's list of tools is evidence of nothing (P7)
  private static showsSheetTool(answer: McpStatusResponse): boolean {
    return answer.mcpServers.some((server) => server.name === 'sminos' && server.source === 'plugin' && Array.isArray(server.tools) && (server.tools as unknown[]).some((tool) => typeof tool === 'object' && tool !== null && (tool as { name?: unknown }).name === 'AskUserQuestion'));
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Public surface

  on<K extends keyof Listeners>(name: K, listener: Listeners[K]): () => void {
    this.listeners[name].add(listener);
    return () => this.listeners[name].delete(listener);
  }

  // Spawn → initialize → get_status (gateway verification) → grant re-application on a resume → queue recovery →
  // ready. Idempotent; never rejects: a failure is journaled (`init_failed`) and ends the process through the ladder.
  start(): Promise<void> {
    this.starting ??= this.run().catch((error: unknown) => this.log(`start failed: ${messageOf(error)}`));
    return this.starting;
  }

  /** Reservation makes the row visible before loadState and the journal fold. A
   * launch read needs that fold, not the later engine handshake (adoption). */
  get restoringHistory(): Promise<void> | null {
    return this.opts.adopted && this.processState === 'starting' ? this.starting : null;
  }

  /** RW10 G2: whether the engine named this task since it was launched. */
  hasTask(taskId: string): boolean {
    return this.tracker.tasksSeen.has(taskId);
  }

  /** RW10 G2: whether the conversation still stands, at rest, where a press on another machine saw it. */
  async standsAt(point: ConversationPoint): Promise<boolean> {
    await this.point?.catchUp();
    this.noteConversation();
    return this.point?.stands(point) === true;
  }

  // One line straight to the engine. Until it names the row we hold the queue, but never put the words in it:
  // a later launch must have nothing it could submit in our place.
  async sendWaited(input: Waited & { by?: number }): Promise<WaitedOutcome> {
    if (!plainWaitedText(input.text) || input.by === undefined) throw new HostCommandError({ code: 'invalid_input', message: 'Only a plain message checked by the endpoint can wait.' });
    await this.point?.catchUp();
    const writer = this.writer;
    if (this.processState !== 'ready' || !writer || this.frozen || this.stopReason !== null || this.unread() || this.transport?.writable?.() === false)
      return { outcome: 'not-sent', why: 'again' };
    this.noteConversation();
    if (this.queue.isPaused || !this.point?.stands(input.point)) return { outcome: 'not-sent', why: 'moved' };
    const { until, by } = input;
    const expired = () => {
      const now = Date.now();
      if (until <= now || until > now + WAITS_MS + WAITS_SKEW_MS) return 'late';
      return by <= now || by > now + WAITED_LOOK_MS ? 'again' : null;
    };
    const why = expired();
    if (why) return { outcome: 'not-sent', why };

    const uuid = randomUUID() as MessageUuid;
    return new Promise<WaitedOutcome>((resolve, reject) => {
      const unknown = () => reject(new HostCommandError({ code: 'internal', message: 'The engine did not confirm the message.' }));
      const timer = setTimeout(unknown, 60_000);
      this.waited = { uuid, finish: (known) => {
        clearTimeout(timer);
        this.waited = null;
        if (known) resolve({ outcome: 'sent', messageUuid: uuid });
        else unknown();
      } };
      const refused = (why: 'late' | 'again') => {
        clearTimeout(timer);
        this.waited = null;
        this.touch();
        void this.queue.onSequenceEnded().catch((failure: unknown) => this.log(`queue release failed: ${messageOf(failure)}`));
        resolve({ outcome: 'not-sent', why });
      };
      const content = personContent(input.text);
      this.noteConversation(); // marking open syncs a file: either deadline can pass in that write
      const lapsed = expired();
      if (lapsed) return refused(lapsed);
      void writer.write({ type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null, origin: { kind: 'human' } },
        { immediate: true, flushed: () => this.opts.sheet?.personWrote(this.spec.appSessionId) }).catch((error: unknown) => {
          if (error instanceof NotWritten && this.waited?.uuid === uuid) refused('again');
          else unknown();
        });
      this.markUsed();
      this.touch();
    });
  }

  // An ordinary send is a queue entry: submitted now when the session is not busy, queued otherwise (M4).
  async send(content: SendContent): Promise<SendResult> {
    if (this.processState !== 'ready') throw new Error(`session ${this.spec.appSessionId} is not ready (${this.processState})`);
    this.markUsed(); // C12
    const { entry, disposition } = await this.queue.send(content);
    return { messageUuid: entry.messageUuid, disposition, queueId: entry.queueId, entry };
  }

  // C12: a steer is use, and the prompt it writes is busy until the engine starts it
  // The question sheet's C5, M4 (§V): the person's own words, so the ring's mark is taken out of a text that holds the
  // ring's text, and once written they end the sheet's Stop's hold
  async steer(content: SendContent, opts: { priority?: SteerPriority } = {}): Promise<{ messageUuid: MessageUuid }> {
    this.markUsed();
    try {
      return await this.queue.steer(personContent(content), { ...opts, person: true });
    } finally {
      this.touch();
    }
  }

  // Pauses the app queue first ("queue paused because you interrupted"), so the turn.ended the interrupt causes
  // releases nothing, then interrupts the engine; `cancelEngineQueued` maps to the engine queue's `cancel_queued`.
  // W1: `holdEngineQueued` is the plain stop's: between the pause and the interrupt, every waiting `next` steer is held
  // in the app queue (MessageQueue.holdAll), so nothing runs after the stop; without it (Esc, Send now) the engine
  // starts a waiting steer as its own turn once the running one ends.
  // The question sheet's C5, M4 (§V): the Stop is accepted here, once the process is ready and before anything is saved,
  // paused, withdrawn or written: the sheet's hold takes what is owed now, in this synchronous stretch. The ringer
  // considers again once the Stop's withdrawal is over, whether the interrupt was answered or failed.
  // RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"):
  // a Stop `presented` with the launch and turn its window showed is refused
  // (`stale-stop`) unless both still stand, before it is accepted, and at each of the queue's steps (`interruptBound`).
  // RW6: its sheet hold is taken only at its handoff, so a bound Stop refused before its write holds nothing.
  // `overLink`: it came as a `host.op`, so its press may be old and it takes neither of a local window's allowances below.
  async interrupt(opts: { cancelEngineQueued: boolean; holdEngineQueued?: boolean; presented?: PresentedStop; overLink?: boolean }): Promise<{ stillQueued: string[]; cancelled: string[] }> {
    const client = this.readyClient();
    const presented = opts.presented;
    this.checkPresented(presented, opts.overLink === true);
    let holds = 0;
    const takeHold = () => {
      this.opts.sheet?.stopAccepted(this.spec.appSessionId);
      this.stopsAccepted += 1;
      holds += 1;
      this.touch(); // RW6
    };
    if (presented === undefined) takeHold();
    try {
      return await (presented === undefined ? this.interruptAccepted(client, opts) : this.interruptBound(client, opts, presented, takeHold));
    } finally {
      this.stopsAccepted -= holds;
      this.considerRing();
      this.touch(); // RW6: a Stop over is part of what the conversation's rest is
    }
  }

  // RW1: the open turn's id as the status names it (the turn.started event's), or null when none is open
  private openTurnId(): EventId | null {
    return this.normalizer.state.currentTurn !== null ? this.tracker.turnEventId : null;
  }

  // RW1: throws unless the launch and the turn a Stop was pressed on are this launch and the turn open now, exactly: a
  // null turnId says no turn was open, so it stands only while none is, never as "whatever turn runs now". RW6: after a
  // gap in the engine's output (`turnUnsure`) the turn this session last saw may have ended unseen, so none stands
  // for a Stop over a link; this Mac's own window's still stops, or nothing could until the next turn started
  private checkPresented(presented: PresentedStop | undefined, overLink: boolean): void {
    if (presented === undefined) return;
    if (overLink && this.turnUnsure) throw staleStop('output was lost since that turn was shown, so it may have ended');
    if (presented.launchId === this.plan.launchId) {
      if (presented.turnId === this.openTurnId()) return;
      if (presented.turnId === null) throw staleStop('that turn started just as you pressed Stop; press it again');
    }
    throw staleStop('the turn you stopped had already ended');
  }

  // RW6 (turn-bound Stop; RW1's delayed controls): the unbound Stop's path without its two hazards to a
  // binding. No owed interrupt (D12) is saved or touched: an adopter sends the owed one unbound, at whatever turn then
  // runs, and the generation and late request id stay an unbound Stop's. A Stop lost to a crash between its write and its
  // answer is the op ledger's `in-progress`, an outcome unknown, never retried. The queue asks the binding at each of its
  // steps (`stands`), and at the last (`write`) the handoff too: nothing the engine said waits unprocessed, behind a write
  // in flight or in the transport's stream, and the write cannot fail before it reaches the transport, so the sheet's
  // hold, taken in that same synchronous stretch, is a written Stop's. The write is the transport's next, never resent after a reconnect
  // (OutboundWriter.immediate). Left: output the engine wrote that this process has not read whole yet, which no check here
  // can see; the interrupt request itself names no turn, so it stops whatever turn the engine runs when it lands.
  // A Stop from this Mac's own window was pressed milliseconds ago, so it is let through where one over a link is refused:
  // pressed on messages written and not started, it takes the turn that opens for one of them as its own; and past
  // its wait for unread output (a stream too fast ever to be caught up with), it goes by everything read so far.
  private async interruptBound(client: ControlClient, opts: { cancelEngineQueued: boolean; holdEngineQueued?: boolean; overLink?: boolean }, pressed: PresentedStop, takeHold: () => void): Promise<{ stillQueued: string[]; cancelled: string[] }> {
    this.markUsed(); // C12
    const overLink = opts.overLink === true;
    let presented = pressed;
    const written = overLink || pressed.turnId !== null ? [] : this.queue.state.entries.flatMap((e) => (e.state !== 'queued' && e.messageUuid !== null ? [e.messageUuid] : []));
    const check = () => {
      const turnId = this.openTurnId();
      if (presented.turnId === null && turnId !== null && this.normalizer.state.currentTurn?.userMessageUuids.some((uuid) => written.includes(uuid)) === true) presented = { ...presented, turnId };
      this.checkPresented(presented, overLink);
    };
    const stands = (phase: StopPhase) => {
      check();
      if (phase === 'write') this.checkHandoff(client, overLink);
    };
    // RW6: a write in flight or a burst of output is over in milliseconds, and what it says settles whether the turn stands
    const settled = async () => {
      for (const until = Date.now() + UNREAD_WAIT_MS; this.unread() && Date.now() < until; ) {
        check();
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    const paused = this.queue.state.paused;
    try {
      const response = await this.queue.stop({ hold: opts.holdEngineQueued === true, stands, settled }, () => {
        takeHold(); // the question sheet's C5, M4: at the handoff
        return interrupt(client, { reason: 'user-cancel', cancel_queued: opts.cancelEngineQueued }, { onIssued: (requestId) => this.writer?.immediate(requestId) });
      });
      return { stillQueued: [...response.still_queued], cancelled: [...(response.cancelled ?? [])] };
    } catch (error) {
      // refused after it had held waiting steers back: they stay in the paused queue, so the refusal says so
      if (paused || !this.queue.state.paused || !(error instanceof HostCommandError)) throw error;
      if ((error.ipcError.issues as { refusal?: unknown } | undefined)?.refusal !== STALE_STOP) throw error;
      throw staleStop(`${error.ipcError.message}; the messages that were waiting are held in the queue`);
    }
  }

  // Output received and not processed yet, behind a write in flight or in the transport's stream
  private unread(): boolean {
    return this.writer?.busy === true || this.held.length > 0 || this.transport?.frames.drained === false;
  }

  // RW6: the write's own preconditions, read in the stretch that writes it: this process ready and serving (not frozen for
  // a handover, which refuses the write), its writer idle with no frame read and held behind a write, every frame the
  // transport handed on processed (one read of the pipe can hold a withdrawal's answer, which this Stop went on from, and
  // the turn's end after it), since the engine may have ended the turn in either, and its transport able to hand the write
  // on now (a session host's connection attached), so the interrupt neither waits behind another write nor fails before it
  // is handed on. Output unread refuses only a Stop that came over a link (`interruptBound`)
  private checkHandoff(client: ControlClient, overLink: boolean): void {
    const writer = this.writer;
    if (this.processState !== 'ready' || this.client !== client || this.frozen || writer === null) throw staleStop('the session was not ready to take it');
    if (overLink && this.unread()) throw staleStop('the engine had output not yet read, so that turn may have ended');
    if (this.transport?.writable?.() === false) throw staleStop('the session host\'s connection was being re-established, so that turn may have ended'); // its replay unread
  }

  private async interruptAccepted(client: ControlClient, opts: { cancelEngineQueued: boolean; holdEngineQueued?: boolean }): Promise<{ stillQueued: string[]; cancelled: string[] }> {
    this.markUsed(); // C12
    // P5 O16 M2 (D12): under a session host the interrupt is owed from before its write until its answer (or a failed
    // write), so an adopter after a crash in between sends it first. The mark is on disk before anything moves, or the
    // command fails with nothing written (fail closed). The newest interrupt owns it: a request left unanswered keeps it
    // until that request's own late answer, and an older request's answer never clears a newer one's.
    const owed = this.transport?.holder !== undefined;
    const generation = ++this.owedInterrupt.generation;
    if (owed) {
      this.owedInterrupt.lateRequestId = null;
      await this.store.saveOwedInterrupt(this.spec.appSessionId, true);
    }
    const settleOwed = () => {
      if (owed && generation === this.owedInterrupt.generation) this.storeWrite(this.store.saveOwedInterrupt(this.spec.appSessionId, false), 'owed interrupt');
    };
    let response: InterruptResponse;
    try {
      response = await this.queue.stop({ hold: opts.holdEngineQueued === true }, () => interrupt(client, { reason: 'user-cancel', cancel_queued: opts.cancelEngineQueued })); // ticket 790
    } catch (error) {
      if (!(error instanceof ControlTimeout)) settleOwed();
      else if (owed && generation === this.owedInterrupt.generation) this.owedInterrupt.lateRequestId = error.requestId;
      throw error;
    }
    settleOwed();
    return { stillQueued: [...response.still_queued], cancelled: [...(response.cancelled ?? [])] };
  }

  // UX wave U4a (the U4a document, Interfaces A): Send now on a message that waits at the next step, the engine's own
  // request. Unlike `interrupt` it pauses nothing, holds nothing and owes nothing: a send-now that is lost leaves the
  // message waiting, which is the safe side, so no mark survives a crash for it (D12's is a Stop's).
  async sendNow(messageUuid: MessageUuid): Promise<{ outcome: 'delivering' | 'stopped' | 'nothing_waiting' }> {
    this.markUsed();
    try {
      return await this.queue.sendNow(messageUuid);
    } finally {
      this.touch();
    }
  }

  // `!`: answered at the `bash_command` write; the echo and its receipt follow as events.
  // C12: a `!` command is use, and busy until its output is replayed or the process exits
  async bash(command: string, expectedCwd?: string): Promise<{ commandUuid: MessageUuid }> {
    this.markUsed();
    try {
      return await this.bashMode.run(command, expectedCwd);
    } finally {
      this.touch();
    }
  }

  // RL2's request-bound answer, and this Mac's own cards' (RW6): `presentedEventId`, the request event the answer was given
  // on; written only while what is pending under the id is what that event showed (PermissionBroker.shows), checked again
  // by the broker at the write. Another request pending under it is refused `request-changed`, for the person to read.
  async answer(requestId: RequestId, answer: RequestAnswer, opts: { presentedEventId?: string } = {}): Promise<'delivered' | 'not_pending' | 'write_failed'> {
    this.markUsed(); // C12
    let origin: { origin?: number } = {};
    if (opts.presentedEventId !== undefined) {
      if (this.broker.item(requestId)?.attention.state !== 'pending') return 'not_pending';
      const row = this.eventRow(opts.presentedEventId);
      if (row === null || !this.broker.shows(requestId, row)) throw new HostCommandError({ code: 'internal', message: 'Not answered: the request changed. Review the current request.', issues: { refusal: 'request-changed' } });
      origin = { origin: row };
    }
    const item = this.broker.item(requestId);
    if (answer.kind !== 'plan' || answer.outcome !== 'clear_and_implement' || item?.kind !== 'plan' || item.attention.state !== 'pending') return this.broker.answer(requestId, answer, origin);
    return this.clearAndImplement.stage((item.request.request.input as { plan?: unknown } | undefined)?.plan, () => this.broker.answer(requestId, answer, origin));
  }

  // RL2's request-bound answer: whether `eventId` names the request event of the broker's
  // item for `requestId`, the one whose frame it accepted (this launch's, at its journal row), while that item is pending
  // and the engine is known to hold it (PermissionBroker.boundOrigin). `host.op`'s claim requires it besides the stream's
  // pending event being that same event.
  answersBound(requestId: RequestId, eventId: string): boolean {
    return this.boundSeq(requestId, eventId) !== null;
  }

  private boundSeq(requestId: RequestId, eventId: string): number | null {
    const origin = this.broker.boundOrigin(requestId);
    return origin !== null && origin === this.eventRow(eventId) ? origin : null;
  }

  // The journal row this launch's live event `eventId` came from; null for any other event
  private eventRow(eventId: string): number | null {
    const at = liveEventIdOf(eventId);
    return at !== null && at.launchId === this.plan.launchId && eventId.startsWith(`${this.spec.appSessionId}:`) ? at.seq : null;
  }

  // R2: the renderer's answer to one of the engine's requests to the surface (`session.ui.answer`).
  answerSurface(requestId: RequestId, answer: SurfaceAnswer): Promise<'delivered' | 'not_pending'> {
    return this.surface.answer(requestId, answer, this.respond);
  }
  replySurface(requestId: RequestId, reply: SurfaceReply): Promise<'delivered' | 'not_pending'> {
    return this.surface.reply(requestId, reply, this.respond);
  }

  private readonly respond = (requestId: RequestId, response: unknown, opts?: WriteOptions): Promise<void> => (this.client ? this.client.respond(requestId, response, opts) : Promise.reject(new Error('no engine process')));

  // E1, E2, E4c: the `maws` commands' answers and reads (session-maws.ts says what each does)
  answerPane(requestId: RequestId, result: MawsPaneAnswerResult): 'delivered' | 'not_pending' {
    return this.maws.answerPane(requestId, result);
  }

  answerCapture(requestId: RequestId, result: MawsArtifactCapturedResult): 'delivered' | 'not_pending' {
    return this.maws.answerCapture(requestId, result);
  }

  answerExport(requestId: RequestId, answer: MawsArtifactExportAnswer): 'delivered' | 'not_pending' {
    return this.maws.answerExport(requestId, answer); // P3-A M7
  }

  // E13: an agent's finished download through cua, as a File artifact once per path (P3-L M6b)
  recordDownload(download: MawsDownloadRecorded): Promise<'recorded' | 'duplicate'> {
    return this.maws.recordDownload(download);
  }

  asks(): PendingAsk[] {
    return this.maws.asks();
  }

  answerAsk(askId: string, answers: AskAnswer[]): Promise<'delivered' | 'not_pending' | 'write_failed'> {
    return this.maws.answerAsk(askId, answers);
  }

  // E3 start: a side question (`session.sideQuestion`), sent through the caller's operation table with the log's
  // history and entered in the log under the operation id its request was written under; the table's completion
  // settles it (ipc.ts). E11: a retry names the failed entry it replaces.
  async sideQuestion(question: string, start: (request: SideQuestionRequest) => Promise<{ opId: string }>, retryOf?: string): Promise<{ opId: string }> {
    const ask = this.sideQuestions.ask(question, new Date().toISOString(), retryOf);
    const receipt = await start(ask.history === undefined ? { question } : { question, history: ask.history });
    ask.bind(receipt.opId);
    return receipt;
  }
  // E3 end

  // Ends the process through the termination ladder; `graceMs` (the end_session wait) is capped at 3 s. Before the
  // process is spawned there is nothing to ladder: the reason is recorded, `run()` sees it and ends the session with no
  // process (a stop before `start()` ends it at once), and the answer is that exit (whole-branch review).
  // C12: the stop precedence. A release (`budget`, the process table's act, with the budget and sum it was made at)
  // never replaces a recorded reason; an explicit stop, archive or quit replaces a recorded release, so an archive or
  // quit during a release's ladder exits as itself; explicit reasons keep the first among themselves. The one ladder
  // already running keeps its end_session.
  // E10: `idle`, the supervisor's idle-row release, is a release like the budget's (MAWS's own reason, `stop` on the
  // wire, never replacing a recorded reason, replaced by an explicit one) with no budget detail.
  // RW10 G2: `yields`, for another process that writes the session: no person stopped it.
  stop(reason?: 'stop' | 'archive' | 'quit' | 'idle', opts?: { graceMs?: number; yields?: boolean }): Promise<StopResult>;
  stop(reason: 'budget', opts: { graceMs?: number; release: BudgetRelease }): Promise<StopResult>;
  stop(reason: 'stop' | 'archive' | 'quit' | 'budget' | 'idle' = 'stop', opts: { graceMs?: number; release?: BudgetRelease; yields?: boolean } = {}): Promise<StopResult> {
    if (this.processState === 'exited') return this.exited.then(() => this.stopResult()); // its store writes settled too
    // P5 O16 M3b fix wave 1: a deliberate stop (a user's, an archive, a stop-all or quit) of a row frozen for the handover
    // takes it back from the handover and runs the ladder, so its engine ends as asked; a release (idle, budget) waits
    // for the successor. A row already detached is the successor's: nothing here can reach its process.
    if (this.frozen) {
      if (reason === 'idle' || reason === 'budget' || !this.thaw(`stop (${reason})`)) {
        this.log(`stop (${reason}) asked during the handover: left to the successor`);
        return Promise.resolve(this.stopResult());
      }
    }
    // fix wave 3: a row whose freeze waits for its idle reap's verdict is the handover's as a frozen one is
    if (this.freezeDue) {
      if (reason === 'idle' || reason === 'budget') {
        this.log(`stop (${reason}) asked during the handover: left to the successor`);
        return Promise.resolve(this.stopResult());
      }
      this.freezeDue = false;
      this.leftHandover = true;
      this.log(`taken back from the handover: stop (${reason})`);
    }
    if (reason === 'budget' || reason === 'idle') {
      if (this.stopReason === null) {
        this.stopReason = reason;
        this.release = reason === 'budget' ? (opts.release ?? null) : null;
      }
    } else if (this.stopReason === null || this.stopReason === 'budget' || this.stopReason === 'idle') {
      this.stopReason = reason;
      if (reason === 'stop' && opts.yields !== true) this.point?.stopped('stopped');
      this.release = null;
    }
    if (!this.transport) {
      if (this.starting === null) this.handleExit({ code: null, signal: null });
      return this.exited.then(() => this.stopResult());
    }
    return this.terminate(true, Math.min(opts.graceMs ?? LADDER_MS.endSession, LADDER_MS.endSession));
  }

  // O16 M5 start (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M5 and Interfaces §F; D15): the reap's signal, once
  // the reap (holder/reap.ts) found the session verified empty and its fence armed or no observer ever seen. `idle` is a
  // path of its own, never the ladder (memoised, it marks the process exiting and closes stdin before SIGTERM, which an
  // engine that ignored the signal could not survive): end_session with the ladder's grace, then one SIGTERM, then
  // REAP_TERM_MS for the exit; stdin is never closed, no SIGKILL follows, the process state is left alone. An exit within
  // it is an `idle` release through the exit path; past it the session goes on (`ignored`) with its work unknown
  // (`reap_term_ignored`) and its stop reason `idle`, so a later exit is still the release, until the next Stop clears
  // both. An explicit stop meanwhile takes over through the ladder. `budget` runs `stop('budget')`'s ladder (charter §4.4).
  // D70: `mayTerm`, the reap's (holder/reap.ts), gates the SIGTERM at its instant: a fenced row's confirmed live lease
  // (the reap re-arming for one when it holds none), then no turn under way by the host's own status; when it says no,
  // the session goes on (`withheld`) with its stop reason `idle` until the next Stop, as after an ignored SIGTERM (the
  // end_session stands), and nothing unknown of its own.
  // The journal's `reap {phase}` rows: `end_session`, `term`, `term_ignored`, `term_withheld`.
  async reap(reason: 'idle' | 'budget', opts: { release?: BudgetRelease; mayTerm?: () => Promise<boolean> } = {}): Promise<'exited' | 'ignored' | 'withheld'> {
    if (reason === 'budget') {
      await this.stop('budget', { release: opts.release ?? { limitKiB: 0, totalKiB: 0 } });
      return this.processState === 'exited' ? 'exited' : 'ignored';
    }
    const transport = this.transport;
    const client = this.client;
    if (this.processState === 'exited') return 'exited';
    if (transport === null || client === null || this.processState !== 'ready') return 'ignored';
    if (this.stopReason === null) this.stopReason = 'idle';
    const taken = async (): Promise<'exited' | null> => {
      if (this.processState === 'exiting') await this.exited; // an explicit stop took over through the ladder
      return this.processState === 'exited' ? 'exited' : null;
    };
    let verdict!: () => void;
    this.reapVerdict = new Promise<void>((resolve) => (verdict = resolve));
    try {
      this.reapRow('end_session');
      endSession(client, { reason: 'stop' }).catch(() => {}); // the exit is the answer that matters
      if (await this.exitWithin(LADDER_MS.endSession) || await taken()) return 'exited';
      if (opts.mayTerm && !(await opts.mayTerm())) {
        if (await taken()) return 'exited';
        this.reapRow('term_withheld');
        this.reapIgnored = true; // the end_session stands: an exit before the next Stop is still the idle release
        this.touch();
        return 'withheld';
      }
      if (this.processState !== 'ready' && await taken()) return 'exited'; // an exit or an explicit stop while it confirmed
      this.reapRow('term');
      transport.kill('SIGTERM');
      if (await this.exitWithin(REAP_TERM_MS) || await taken()) return 'exited';
      this.reapRow('term_ignored');
      this.reapIgnored = true;
      this.tracker.termIgnored();
      this.touch();
      return 'ignored';
    } finally {
      // fix wave 3: a handover asked meanwhile froze nothing; the engine the reap left running is frozen now
      this.reapVerdict = null;
      if (this.freezeDue) {
        this.freezeDue = false;
        this.freeze();
      }
      verdict();
    }
  }

  private reapRow(phase: 'end_session' | 'term' | 'term_ignored' | 'term_withheld'): void {
    try {
      this.record('meta', { event: 'reap', phase });
    } catch (error) {
      this.log(`reap ${phase} not journaled: ${messageOf(error)}`);
    }
  }

  private exitWithin(ms: number): Promise<boolean> {
    if (this.processState === 'exited') return Promise.resolve(true);
    return Promise.race([
      this.exited.then(() => true),
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), ms);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  }

  // The reap's state and the gate's observer, which the status carries; an observer seen and then silent or gone is
  // unknown work (`observer_unhealthy`). The table's first, at the reservation, is not told (`touch` false): the launch's
  // answer goes out before its first status.
  noteReap(view: ReapView, touch = true): void {
    this.reapView = { ...view };
    this.tracker.observer(view.observer === 'unhealthy');
    if (touch) this.touch();
  }

  // The work under the engine as the table's last tree read counted it.
  noteDescendants(read: number | 'unreadable'): void {
    const descendants = read === 'unreadable' ? null : read;
    if (descendants === this.descendants) return; // perf-under-load M10: a read that moved nothing builds no status
    this.descendants = descendants;
    this.tracker.descendantsRead(read !== 'unreadable');
    this.touch();
  }

  // P5 O17 M7 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E): the session's headless-tab hold as
  // `mawsd`'s browser work tells it (browser-work.ts), published as other work changes are. `publish` false at the row's
  // reservation, whose first status follows its start (as noteReap's first).
  setBrowserHold(entry: BrowserEntry | null, publish = true): void {
    if (this.tracker.browserHold(entry) && publish) this.touch();
  }

  // P5 O17 M7 fix 3: the entry with its `unknown`'s cause, which browser-work.ts reads to know who may clear it
  browserEntry(): BrowserEntry | null {
    return this.tracker.browserEntry();
  }

  // Every engine session id the process has carried (the gate keys an observer's hello against them).
  engineSessionIds(): ReadonlySet<string> {
    return this.durableCrons.ids();
  }

  // The launch's stdio MCP servers as their processes' argv (holder/descendants.ts `expectedArgv`: `[command, ...args]`, or
  // a `#!` script's interpreter line before it), the registration the descendant veto reads; null until read.
  mcpCommands(): string[][] | null {
    return this.mcpServerCommands;
  }

  // Asks `mcp_status` (M0's question 4: `get_settings` carries none) for the launch's stdio servers: their command lines,
  // kept for the veto's argv route, and how many are connected and pending, the count rule's input (D69). Asked by the
  // table when the tree shows children of the engine the row cannot name; concurrent asks share one answer; null when
  // the engine cannot be asked or the ask failed.
  stdioServers(): Promise<StdioServers | null> {
    const client = this.client;
    if (client === null || this.processState !== 'ready') return Promise.resolve(null);
    const asked = this.mcpRead === null ? this.mcpAsked() : null; // ticket 619: its answer is the status's servers too
    this.mcpRead ??= mcpStatus(client, {}).then(
      (answer) => {
        if (asked !== null) this.noteMcpStatus(answer, asked);
        const stdio = answer.mcpServers.filter((server) => (stdioConfigOf(server)?.type ?? (server as { transport?: unknown }).transport) === 'stdio');
        const commands = stdio.flatMap((server) => {
          const config = stdioConfigOf(server);
          if (config?.type !== 'stdio' || typeof config.command !== 'string') return [];
          // P5 O16 M3a fix wave 1: a rebuilt environment's PATH is not the engine's, so a bare command resolved through
          // it could match the wrong process; it is left to the count rule and the restored bindings instead (D69)
          if (this.plan.environmentRebuilt === true && !config.command.includes('/')) return [];
          const argv = [config.command, ...(Array.isArray(config.args) ? config.args.filter((a): a is string => typeof a === 'string') : [])];
          return [expectedArgv(argv, { path: this.plan.env.PATH, cwd: this.plan.cwd })]; // D52: as the kernel runs it, through the launch's PATH
        });
        if (JSON.stringify(commands) !== JSON.stringify(this.mcpServerCommands)) this.mcpServerCommands = commands;
        return { connected: stdio.filter((server) => server.status === 'connected').length, pending: stdio.filter((server) => server.status === 'pending').length };
      },
      (error: unknown) => {
        this.log(`mcp_status for the descendant veto failed: ${messageOf(error)}`);
        return null;
      },
    ).finally(() => {
      this.mcpRead = null;
    });
    return this.mcpRead;
  }

  // D69: what the previous manager's veto bound for this launch (an adopted process's), and the bindings now, kept in the
  // state file for an adopter whenever they change.
  get restoredInfrastructure(): readonly Binding[] {
    return this.opts.adopted?.infrastructure ?? [];
  }

  // D69: when the launch's first turn started (null before any), and where the engine loaded sminos (its system/init's
  // plugins), what the veto's count rule and bridge rule are bounded by
  get firstTurnAt(): string | null {
    return this.tracker.firstTurnAt;
  }

  // null until the engine has reported its plugins (a system/init or a reload); then the paths it loaded sminos from,
  // none when it loaded none
  sminosRoots(): string[] | null {
    if (this.tracker.pluginsObservedAt === null) return null;
    return this.tracker.plugins.filter((p) => p.name === 'sminos' && p.path.startsWith('/')).map((p) => p.path);
  }

  // MAWS #974: the sminos home this launch's engine registered in, as its argument list names it (launch.ts
  // `launchSminosHome`): null where it names none and the launch is this host's own (the engine then took the home MAWS's
  // rule gives), 'unknown' for an adopted launch whose arguments name none (its environment is not known here; MAWS
  // #1131: the process table proves it by its engine's sminos bridge record, adopted-home.ts)
  sminosHome(): string | null | 'unknown' {
    const home = launchSminosHome(this.plan.args);
    return home ?? (this.plan.environmentRebuilt === true ? 'unknown' : null);
  }

  saveInfrastructure(bindings: readonly Binding[]): void {
    this.storeWrite(this.store.saveInfrastructure(this.spec.appSessionId, { launch: this.plan.launchId, processes: bindings.map((b) => ({ ...b })) }), 'infrastructure');
  }

  // The gate saw this process's observer bridge: kept in the state file, once per launch, so an adopter restores it (D37).
  observerSeen(): void {
    if (this.observerSaved) return;
    this.observerSaved = true;
    this.storeWrite(this.store.saveObserverSeen(this.spec.appSessionId, this.plan.launchId), 'observer seen');
  }

  // P5 O16 M3 (D37, D53): an adopted process whose observer the state file says was seen: the gate starts it unhealthy
  get observerSeenBefore(): boolean {
    return this.opts.adopted?.observerSeen === true;
  }
  // O16 M5 end

  // True once the termination ladder had to send SIGKILL (engine.shutdown's `forced` count).
  get forcedKill(): boolean {
    return this.ladder.killed;
  }

  // The process's state alone (`status().process`, without building the whole status).
  get lifecycle(): ProcessState {
    return this.processState;
  }

  // C12: the host has work in flight (the status's `busy`): the queue's own predicate, a `!` command not yet answered,
  // or a held clear-and-implement. An exited process holds nothing.
  get busy(): boolean {
    return this.processState !== 'exited' && (this.queue.busy || this.bashMode.hasPending || this.clearAndImplement.holding);
  }

  // C12 start: the human used the session (the X2 handlers call it for a mode, model, effort or thinking change and a
  // `#` note; send, steer, interrupt, `!` and answers mark it here), which orders the budget's releases; and the budget
  // policy's stateful servers changed, which may change keepAlive
  markUsed(): void {
    this.lastUsedAt = new Date().toISOString();
    this.touch();
  }

  policyChanged(): void {
    this.touch();
  }
  // C12 end

  // What the human asked for through X2 once the engine accepted (or, for a mode, refused) it (M5): the status reports
  // it as requested; the resolved model and the effective mode still come from the frames.
  noteRequested(patch: { permissionMode?: { mode: PermissionMode; refusal: AutoModeRefusalCode | null; effective: string | null }; model?: string | null; effort?: Effort | null }): void {
    if (patch.permissionMode) this.tracker.requestMode(patch.permissionMode.mode, patch.permissionMode.refusal, patch.permissionMode.effective);
    if (patch.model !== undefined) {
      this.requestedModel = patch.model;
      if (this.processState === 'ready') void this.sampleContext(); // another model's window: the last sample is not this one's
    }
    if (patch.effort !== undefined) this.requestedEffort = patch.effort;
    this.touch();
  }

  // set_cwd can succeed without another system/init (pass2/trust-no-attestation).
  noteCwd(cwd: string): void {
    this.tracker.engineCwd = cwd;
    this.touch();
  }

  // Ticket 619: an mcp_status answer (this session's own read and a page's alike) is its servers now, published when they
  // changed, unless a newer report came since it was asked (`mcpAsked()` then).
  mcpAsked(): McpAsk {
    return this.tracker.askMcp();
  }

  noteMcpStatus(answer: McpStatusResponse, asked: McpAsk): void {
    if (this.tracker.applyMcpStatus(answer, asked)) this.touch();
    // the question sheet's C5, M4: row 2's evidence; a "no" read before any init frame reported the servers is none yet
    const shown = EngineSession.showsSheetTool(answer);
    if (asked.seq > this.sheetEvidenceFloor) this.sheetToolShown = shown || asked.reports > 0 ? shown : null;
    this.considerRing();
  }

  // E8 (D-13): a successful reload_plugins answer, published as the status and the catalogue an init frame would publish.
  noteReload(answer: ReloadPluginsResponse): void {
    this.tracker.applyReload(answer);
    this.publishCatalog();
    this.touch();
    // the question sheet's C5 (the branch review, finding 2): the reload may have added or removed sminos's tool, so row
    // 2's evidence is unknown until an `mcp_status` asked after it answers; it is asked now
    this.sheetEvidenceFloor = this.mcpAsked().seq;
    this.sheetToolShown = null;
    void this.readMcpServers();
    // the narrow confirmation (item 4): a final "no" stopped the ringer's timer; it considers again, so the unknown
    // evidence is asked for on row 7's schedule should that read fail
    this.considerRing();
  }

  // Board ticket 1120 (the E8 document's Decision Log, 2026-12-06): from 2.1.337 the engine asks, through its own
  // question, whether to turn on a plugin another process installed while the session was open, MAWS's plugin sheet
  // included, though MAWS's reload after the install loaded it. The person's act on the sheet, or their own Reload
  // plugins, already chose to load it, so MAWS answers "Turn it on" when every plugin the question names is in this
  // process's latest successful, not-held reload_plugins answer: at intake, listed nowhere; else held, listed nowhere,
  // for JOIN_GRACE_MS (the sheet's CLI may still run, or MAWS's reload not have answered) and answered by such an answer
  // within it, or drawn at its end; and a later such answer still answers it once drawn. "Not now" is never written for
  // the person (the engine reads it as plugins to refresh). Only the reload answers count: they are MAWS's acts, and a
  // system/init lists what loaded at its turn's start (the version an update clause replaces, and never a plugin the
  // engine asks about, which is missing from its own load). The answers are read here, from the wire, in the order the
  // engine wrote them, never from `noteReload`: the person's Reload plugins applies its answer at its operation's
  // deferred completion and the sheet's at once, so the two can reach `noteReload` out of order (the branch review's P1).
  private observeReloadAnswer(frame: Frame): void {
    if (frame.type !== 'control_response') return;
    const envelope = (frame.response ?? {}) as { subtype?: unknown; request_id?: unknown; response?: unknown };
    if (envelope.subtype !== 'success' || typeof envelope.request_id !== 'string' || this.client?.pendingSubtype(envelope.request_id) !== 'reload_plugins') return;
    const answer = ReloadPluginsResponseSchema.safeParse(envelope.response ?? {});
    if (answer.success) this.noteLoaded(answer.data);
  }

  private noteLoaded(answer: ReloadPluginsResponse): void {
    if (answer.held === true) return; // nothing was reloaded: the earlier answer still says what is loaded
    this.loadedPlugins = new Set(answer.plugins.flatMap((plugin) => (typeof plugin.source === 'string' ? [plugin.source] : [])));
    for (const item of this.broker.pending()) {
      const join = pluginJoinOf(item.request.request);
      if (join !== null && this.isLoaded(join)) void this.answerJoin(item.request.request_id as RequestId, join);
    }
  }

  private isLoaded(join: PluginJoinQuestion): boolean {
    const loaded = this.loadedPlugins;
    return loaded !== null && join.plugins.every((id) => loaded.has(id));
  }

  // Through the broker's answer path, journaled with its reason just before it; never the person's use of the session.
  // None is started once the row is frozen for a handover (its unanswered requests are the successor's) or exiting.
  private async answerJoin(requestId: RequestId, join: PluginJoinQuestion): Promise<void> {
    if (this.frozen || this.processState === 'exiting' || this.processState === 'exited') return;
    try {
      const written = await this.broker.answer(requestId, { kind: 'question', answers: { [join.question]: join.answer } }, { preface: [{ event: 'plugin_join_answered', requestId, plugins: join.plugins }] });
      if (written === 'write_failed') this.log(`the plugin join question ${requestId} could not be answered`);
    } catch (error) {
      this.log(`the plugin join question ${requestId} was not answered: ${messageOf(error)}`);
    }
  }

  // The process's control client (null before spawn), for the per-subtype calls later milestones build on (M4's
  // rewind, M5's reads); every request it writes goes through the session's journal and inbound gate.
  get control(): ControlClient | null {
    return this.client;
  }

  // The engine process's pid, for the process table's memory sampler.
  get pid(): number | null {
    return this.transport?.pid ?? null;
  }

  // perf-under-load M10: the status moves only when the sample is news (session-status.ts `memoryMoved`)
  recordMemory(sample: EngineSessionStatus['memory']): void {
    if (this.processState === 'exited') return;
    if (this.tracker.recordMemory(sample)) this.touch();
  }

  // perf-under-load M10: the latest sample, published or not, which the budget's evaluation reads
  memorySample(): EngineSessionStatus['memory'] {
    return { ...this.tracker.sampledMemory };
  }

  // E11: whether the broker retired this request id (its tombstone), so the stream keeps no event for its re-delivery.
  requestRetired(requestId: string): boolean {
    return this.broker.retiredReason(requestId as RequestId) !== null;
  }

  // P2-A (X17): what `engine.observedFacts` answers while this row is in the table, live or exited: the facts earlier
  // launches observed merged with this launch's. Null without a recorder.
  observedFacts(): Promise<ObservedFactsAnswer | null> {
    return this.observed ? this.observed.answer() : Promise.resolve(null);
  }

  // The session's attention list: the broker's items, then the blocking asks' (E1 M4b).
  // P5 O16 M3c fix wave 1: the originating event of a request the adoption's fold read, else null
  restoredRequest(requestId: string): SessionEvent | null {
    return this.restored.get(requestId) ?? null;
  }

  brokerItems(): AttentionItem[] {
    return [...this.broker.snapshot(), ...this.maws.attention()];
  }

  // The command catalogue C7's `session.catalog` answers from (coordinator, C7's asks).
  catalog(): Catalog {
    return this.tracker.catalog();
  }

  // P3-HD start: the launch facts route D's observations are tied to (connectors/provenance.ts): this launch's id, its
  // spawn cwd, the environment its plan handed the engine, the flag settings MAWS passed it and the local-scope key
  // captured before it spawned. Host-only: never part of `status()`, a journal row or an IPC answer.
  // P5 O16 M3a fix wave 1 (D58): an adopted launch's environment was rebuilt, never the one the engine runs with, so it
  // attests nothing: its launch identity is unknown (null)
  connectorLaunchContext(): ConnectorLaunchContext | null {
    if (this.plan.environmentRebuilt === true) return null;
    this.launchContext ??= connectorLaunchContext({ appSessionId: this.spec.appSessionId, launchId: this.plan.launchId, cwd: this.plan.cwd, environment: this.plan.env, flagSettings: this.plan.flagSettings, localKey: this.opts.connectorLocalKey });
    return this.launchContext;
  }
  private launchContext: ConnectorLaunchContext | undefined;
  // P3-HD end

  status(): EngineSessionStatus {
    const turn = this.normalizer.state.currentTurn;
    const tracked = this.tracker.snapshot();
    const turnId = this.tracker.turnEventId;
    const env = this.plan.env;
    const engineSessionId = this.normalizer.state.sessionId ?? this.plan.sessionId;
    const status: EngineSessionStatus = {
      appSessionId: this.spec.appSessionId, engineSessionId, pid: this.transport?.pid ?? null, launchId: this.plan.launchId, launchedAt: this.launchedAt,
      taskListId: env.CLAUDE_CODE_TASK_LIST_ID ?? engineSessionId ?? null, // C8's ask: the list the engine's task tools read (SPEC 20)
      cwd: this.tracker.engineCwd ?? this.spec.cwd, pendingPlan: this.clearAndImplement.pendingPlan,
      process: this.processState, exit: this.exitInfo, engineState: tracked.engineState, activity: tracked.activity,
      // every open turn was opened by a turn.started the tracker saw, so its id is that event's
      turn: turn && turnId ? { id: turnId, origin: turn.origin, startedAt: turn.startedAt, acceptedAt: turn.acceptedAt, userMessageUuids: [...turn.userMessageUuids] } : null,
      model: { requested: this.requestedModel, resolved: tracked.resolvedModel }, effort: this.requestedEffort,
      permissionMode: tracked.permissionMode, prePlanMode: tracked.prePlanMode,
      gateway: this.gatewayStatus(tracked.gateway),
      subagentModel: env.CLAUDE_CODE_SUBAGENT_MODEL ?? null,
      modelOverrides: Object.fromEntries(Object.entries(env).filter(([key]) => /^ANTHROPIC_DEFAULT_[A-Z0-9_]+_MODEL$/.test(key))),
      engineVersion: tracked.engineVersion ?? this.plan.engineVersion, fileCheckpointing: env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING === '1',
      bin: this.plan.bin, // W13: the spawn row's
      fastMode: tracked.fastMode, plugins: tracked.plugins, pluginErrors: tracked.pluginErrors, pluginWarnings: tracked.pluginWarnings, pluginsObservedAt: tracked.pluginsObservedAt, // P2-A
      backgroundTasks: tracked.backgroundTasks, grants: [...this.grants.allow], mcpServers: tracked.mcpServers, heldPeerMessages: tracked.heldPeerMessages, ...(tracked.tell && { tell: true as const }) /* the direct tell */,
      pendingRequests: this.broker.live + (this.client?.pending ?? 0) + this.maws.pending /* E1 */, queue: { length: this.queue.queuedCount, paused: this.queue.isPaused },
      keepAlive: [], busy: this.busy, lastUsedAt: this.lastUsedAt, // C12: keepAlive from the hard reasons below
      memory: tracked.memory,
      journalPath: this.journal.path, hostHooks: this.hooks.ids(), lastEventSeq: this.lastEventSeq,
      trust: { attested: this.spec.trust !== null, recorded: this.trustRecorded }, // C10
      work: { ...tracked.work, descendants: this.transport?.pid == null ? 0 : this.descendants }, kept: this.kept, // P5 O2 M2; O16 M5: descendants
      ...(this.surface.attached && { uiSurface: { clientId: this.surface.clientId, places: [...RENDER_SITE_ONLY], textWithheld: true as const } }), // R2; the mod client repair's U2
      ...(tracked.published && { published: tracked.published }), // P5 E312
      ...(tracked.created && { created: tracked.created }),
      ...(this.reapView && { reap: { ...this.reapView } }), // O16 M5
      holder: this.holderStatus(), // P5 O16 M2
      mawsTools: { ...this.toolSet }, // the question sheet's C7: the set the `maws` server lists by
      ...(this.point && this.handshakeDone && { conversation: this.point.point }), // RW6 (X4)
    };
    // C12: what an exit would lose, by the budget policy's rules (an exited process holds nothing)
    if (status.process !== 'exited') status.keepAlive = hardReasons(status, this.opts.statefulMcpServers?.() ?? NO_SERVERS);
    return status;
  }

  // P5 O16 M2 (Interfaces §D): the session host this process runs under, null on a direct or replay launch; `pid` is the
  // host's, the status's own `pid` the engine's
  private holderStatus(): EngineSessionStatus['holder'] {
    const holder = this.transport?.holder ?? (this.opts.holder ? { pid: this.opts.holder.pid, holderId: this.opts.holder.holderId } : null);
    return holder ? { pid: holder.pid, holderId: holder.holderId, adopted: this.opts.adopted !== undefined /* P5 O16 M3 */ } : null;
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // The one path rows take: journal, then normalise, then deliver

  private record(direction: JournalDirection, frame: unknown): JournalRow {
    if (this.journalClosed) throw new JournalClosed(`${direction} row`);
    let row: JournalRow;
    try {
      row = this.journal.row(direction, this.withheld.row(direction, frame)); // the mod client repair's U2: from here on, the events included, only what the row holds
    } catch (error) {
      throw new JournalWriteFailed(error);
    }
    this.observed?.row(row); // P2-A (X17): the facts are read from the rows as journaled, as recovery reads them
    this.outstanding?.observe(row); // P5 O16 M3: the barrier's set sees every row until the replay has caught up
    this.noteMessage(row); // P5 O16 M3
    const events = this.normalizer.push(row);
    if (row.seq % (this.opts.checkpointRows ?? CHECKPOINT_ROWS) === 0) this.checkpoint(row.seq); // P5 O15 M2b (§L): before any row the warnings add
    this.durableCrons.note(this.normalizer.state.sessionId); // P5 O2 M2: every id the process carries joins the lineage
    for (const w of this.pendingWarnings.splice(0)) this.record('meta', { event: w.event, rowSeq: w.seq, detail: w.detail }); // journaled and normalised like any row; they yield no events
    if (direction === 'in') this.noteRingDrop(frame); // the question sheet's C5, M4: before its events are reacted to
    const quiet = this.normalizer.takeQuietEnds(); // the question sheet's C5, M5's fix wave 1
    if (events.length > 0) {
      this.lastEventSeq = row.seq;
      this.emit('events', events);
      this.react(events);
      if (events.some((event) => event.kind === 'boundary.rewind')) this.point?.rewound();
      // W13: the engine's own output that MAWS did not understand, from a version newer than tested, says so once,
      // after what raised it (the running version is init's, else the probe's at spawn)
      const compat = direction === 'in' ? this.compat.observe(events, this.tracker.engineVersion ?? this.plan.engineVersion) : null;
      if (compat !== null) this.notice(ENGINE_COMPAT_NOTICE_KEY, compat);
      // board ticket 1115: an engine too old for the built-in mod says so once, after the init that names it
      const floor = direction === 'in' ? this.modFloor.observe(events) : null;
      if (floor !== null) this.notice(ENGINE_MOD_FLOOR_NOTICE_KEY, floor);
    }
    for (const end of quiet) this.quietTurnEnded(end);
    return row;
  }

  // The question sheet's C5, M4 (§V): the tool's drop of the ring, the warning whose `prompt_submit_outcome` is
  // `dropped_by_hook` with the tool's own reason, read while a ring is started and not ended. The tool gives that reason
  // to a ring and nothing else, so no order of frames is matched and no result is waited for (W5, W12).
  private noteRingDrop(frame: unknown): void {
    const f = frame as Frame & { prompt_submit_outcome?: { kind?: unknown; reason?: unknown } };
    if (this.ringer === null || f?.type !== 'system' || f.subtype !== 'informational') return;
    if (f.prompt_submit_outcome?.kind !== 'dropped_by_hook' || f.prompt_submit_outcome.reason !== SHEET_RING_DROP) return;
    const ring = this.ringer.startedRing;
    if (ring === null) return;
    this.ringer.dropped();
    this.queue.ringSettled(ring);
  }

  // P5 O15 M2b (§L): the stream's checkpoint at a boundary row, in the turn that normalised it: the live normaliser's
  // state copied whole, and the writer's (or adoption reader's) position just past that row. After a journal gap or
  // a number the journal writes otherwise, a scan from the start need not reproduce this state (Decision Log 30).
  private checkpoint(through: number, position?: JournalPosition): void {
    const at = !this.liveCheckpoints || this.listeners.checkpoint.size === 0 ? null : position ?? this.journal.position;
    if (at) this.emit('checkpoint', { through, ...at, state: serialize(this.normalizer.state) });
  }

  private async run(): Promise<void> {
    // P5 O16 M3: an adopted process's transport is the session host's, attached and reading already; it is the
    // session's from the start, so a stop meanwhile runs the ladder against it
    const adopted = this.opts.adopted;
    if (adopted) this.transport = this.opts.spawn(this.plan);
    if (!adopted && this.spec.resume !== null && probing()) this.resumeProbe = { startedAt: Date.now(), sizeMiB: sizeBucketMiB(this.transcriptBytes(this.spec.resume.sessionId)) };
    try {
      await this.loadState();
    } finally {
      this.settleState(); // M2's review, finding 1
    }
    // The launch's first status (`starting`) goes out before its first row (a resume's `reconnect`, the spawn row, a
    // spawn failure's exit), so a consumer folding events only under a live status never sees a launch's events
    // against no status or the previous launch's `exited` (C5's second re-check). Emitted after the state load's await,
    // where the first status went before, so the launch command's answer still goes out ahead of it.
    this.touch();
    if (adopted) return this.adopt(adopted);
    if (this.stopReason !== null || this.processState === 'exited') {
      this.handleExit({ code: null, signal: null }); // stopped while the state loaded: never spawn (idempotent)
      return;
    }
    // M2's review, finding 11: the hidden period opens here and closes at the reveal's row, so a rebuild from the journal
    // drops what the live one dropped (normalizer.ts)
    if (this.hidden) this.record('meta', { event: 'prestart', phase: 'hidden' });
    if (this.reconnect) this.record('meta', { event: 'reconnect', phase: 'attempting', ...this.attempt, trigger: this.reconnectTrigger, reason: this.spec.retry?.reason ?? null });
    if (this.spec.retry) this.notice('launch:retry', `${this.spec.retry.reason} Trying once more (attempt ${this.spec.retry.attempt} of ${this.spec.retry.maxAttempts}).`); // C3 corrective
    this.record('meta', spawnMeta(this.plan, { appVersion: this.opts.appVersion ?? 'unknown', holder: this.opts.holder }));
    // board ticket 1114: a sheet launch made without the sheet, its engine below the floor, says so once, at its spawn (an
    // adoption spawns nothing, so the old manager's notice stands alone)
    if (sheetBelowFloor(this.spec, this.plan.engineVersion)) this.notice(ENGINE_SHEET_FLOOR_NOTICE_KEY, sheetFloorNotice(this.plan.engineVersion));
    void (this.opts.sessionStartHookMs ?? sessionStartHookMs)(this.plan).then(
      (ms) => {
        this.hookBoundMs = ms;
        if (this.hooksBeforeAnswer !== null && this.hooksBeforeAnswer.size > 0) this.extendInitialize(); // read after a hook started
      },
      (error: unknown) => this.log(`could not read the SessionStart hooks' timeouts: ${messageOf(error)}`),
    );
    if (this.opts.relayHealth) this.record('meta', { event: 'relay_health', ...this.opts.relayHealth });
    let transport: EngineTransport;
    try {
      transport = this.opts.spawn(this.plan);
    } catch (error) {
      this.record('meta', { event: 'transport_error', message: messageOf(error), code: 'spawn_error' });
      this.handleExit({ code: null, signal: null });
      return;
    }
    this.transport = transport;
    this.settleSpawn(); // ticket 851, M2
    const client = this.connect(transport);
    this.silence = setTimeout(() => {
      this.silence = null;
      try {
        this.initializeFailed(new ControlError('initialize', `${this.plan.launchId}-1` as RequestId, `the engine wrote nothing in the ${FIRST_OUTPUT_MS / 1000} s after it started; initialize was not answered`, 'no_output'));
      } catch (error) {
        // a timer has no caller to take the throw: the journal refused the init_failed row, and the ladder still runs
        this.log(`init_failed not journaled: ${messageOf(error)}; ending the process`);
        void this.terminate(false);
      }
    }, FIRST_OUTPUT_MS);
    await this.handshake(client);
  }

  // The process's writer, control client and read loops, and the exit they end in; `initializing` from here.
  // P5 O16 M3 (D26): an adopted writer's `fence`, which names its requests apart from the old manager's.
  private connect(transport: EngineTransport, fence?: number): ControlClient {
    if (transport.holder !== undefined) this.hostMap = new HostMap(this.opts.prestart?.stage ?? null); // P5 O16 M2; ticket 851: staged while a prestart
    // One writer for every out frame of this process (requests, answers, user frames); the read loop holds inbound
    // frames while any of its writes is in flight and journals them after the write's own row.
    const writer = new OutboundWriter(transport, { row: (direction, frame) => this.record(direction, frame) });
    this.writer = writer;
    writer.onIdle(() => {
      this.drainHeld();
      this.touch(); // outstanding controls protect liveness even when their out rows produce no graph event
    });
    writer.onJournalFailure((error) => {
      // the journal no longer records what was sent: end the process as for a transport error
      this.log(`journal write failed: ${error.message}; ending the process`);
      void this.terminate(false);
    });
    const client = new ControlClient(transport, { row: (direction, frame) => this.record(direction, frame) }, this.plan.launchId, { warn: this.log, writer, fence });
    this.client = client;
    client.onInbound((req) => this.inbound(req));
    client.onInboundCancel((requestId) => {
      this.maws.cancel(requestId); // E1: the engine withdrew a tool call
      // fix wave 1: a request the handshake's gate holds, withdrawn before it was dispatched, is never dispatched
      if (this.handshakeHeld !== null) this.handshakeHeld = this.handshakeHeld.filter((req) => req.request_id !== requestId);
    });
    // Host-issued reads and the startup display preference showed no error to anyone; only a human's late mutation
    // gets a notice that it may have applied after the reported failure.
    client.onLateResponse((late) => {
      if (requestClassOf(late.subtype) === 'read' || late.requestId === this.thinkingDisplayRequestId) return;
      this.record('meta', { event: 'notice', level: 'warning', key: `late_response:${late.subtype}:${late.requestId}`, text: `${late.subtype} answered after its deadline; it may have applied after the error you saw.` });
    });
    const reading = this.readLoop(transport);
    const draining = this.stderrLoop(transport);
    void Promise.all([reading, draining])
      .then(() => transport.exited)
      .then((exit) => this.handleExit(exit))
      .catch((error: unknown) => this.log(`exit not handled: ${messageOf(error)}`));
    if (this.processState === 'starting') this.setProcess('initializing'); // a stop during an adoption's fold is exiting already
    this.touch();
    return client;
  }

  // initialize → get_status (gateway verification) → grant re-application on a resume → queue recovery → ready.
  // P5 O16 M3: an adopted process's is a resume's handshake on a live process: the app's hooks again (the engine retired
  // the old callbacks, D48), no auto fallback, no grant re-application (the engine kept them) and no queue recovery
  // (the queue was adopted); then the turn ends the replay saw release the queue as they would have.
  private async handshake(client: ControlClient): Promise<void> {
    const adopted = this.opts.adopted !== undefined;
    const request = appInitialize(this.spec.trust ?? undefined);
    const hooks = this.hooks.forInitialize();
    if (hooks) request.hooks = hooks;
    let init;
    try {
      const reinitializeMs = this.opts.reinitializeMs ?? ADOPTED_REINITIALIZE_MS;
      init = await initialize(client, request, {
        // fix wave 2: an adopted re-initialize is known from its issue, before its write is queued: its answer can be
        // read and drained before the write resolves (D49's registration), and its non-destructive wait covers the
        // whole pending exchange, the write's backpressure included (D58)
        onIssued: (requestId) => {
          if (!adopted) return;
          this.initializeId = requestId;
          this.broker.awaitRedelivery(requestId); // D49: what its answer lists the engine still holds
          this.awaitReinitialize(client, requestId, reinitializeMs);
        },
        onWritten: (requestId) => {
          this.initializeId = requestId;
          this.extendInitialize(); // hook frames read while the write was in flight
        },
        ...(adopted && { timeoutMs: 2 * reinitializeMs }), // renewed by awaitReinitialize before it can expire
      });
    } catch (error) {
      this.initializeFailed(error);
      return;
    } finally {
      if (this.reinitializeWait !== null) clearTimeout(this.reinitializeWait);
      this.reinitializeWait = null;
    }
    if (this.processState !== 'initializing' || this.frozen) return; // fix wave 1: a freeze ends the handshake here
    this.handshakeDone = true;
    this.record('meta', { event: 'initialize', current_permission_mode: init.current_permission_mode, session_state: init.session_state ?? null, hooks_applied: init.hooks_applied ?? null, workspace_trust_recorded: init.workspace_trust_recorded ?? null });
    if (this.reconnect) this.record('meta', { event: 'reconnect', phase: 'reconnected', ...this.attempt, trigger: this.reconnectTrigger, reason: null });
    this.tracker.initialize(init);
    this.publishCatalog(); // C7
    // C10 start: trust into the status; the model list to the catalogue cache
    this.trustRecorded = init.workspace_trust_recorded ?? null;
    if (Array.isArray(init.models)) {
      this.initModels = init.models; // ticket 851, M2
      this.emit('models', init.models);
    }
    // C10 end
    // R2: as the desktop surface, when the engine speaks ui_surface_v1; ticket 851 (D2): never while hidden, the reveal
    // attaches it
    if (this.hidden) this.initCapabilities = init.capabilities;
    else await this.surface.attach(client, init.capabilities);
    if (this.frozen) return; // P5 O16 M3b fix wave 1

    // Visibility only: null preserves the engine's thinking budget (2.1.309 probe). Queue it before the gateway read,
    // but never hold readiness or a prompt for its acknowledgement.
    void setMaxThinkingTokens(client, { max_thinking_tokens: null, thinking_display: 'summarized' }, {
      onWritten: (requestId) => { this.thinkingDisplayRequestId = requestId; },
    }).catch((error: unknown) => this.log(`Reasoning summaries could not be enabled: ${messageOf(error)}`));
    await this.verifyGateway();
    if (this.frozen) return; // P5 O16 M3b fix wave 1: frozen meanwhile (a second handover): the successor's handshake
    if (!adopted) await this.fallBackFromAuto(client, init); // W3
    if (!adopted && (this.spec.resume !== null || this.inheritedGrants /* C10 */) && this.grants.allow.length > 0 && this.processState === 'initializing') {
      try {
        await reapply(client, this.grants);
      } catch (error) {
        this.notice('grants:reapply_failed', `Session grants could not be re-applied after the resume: ${messageOf(error)}`);
      }
    }
    if (this.processState !== 'initializing' || this.frozen) return; // fix wave 1: a freeze ends the handshake here
    if (!adopted) {
      try {
        await this.queue.recover();
      } catch (error) {
        // a queue that cannot be loaded or saved is an initialization failure, never a live process stuck initializing (M4 review)
        this.initializeFailed(new Error(`the session's queue could not be recovered: ${messageOf(error)}`));
        return;
      }
      if (this.processState !== 'initializing' || this.frozen) return; // fix wave 1: a freeze ends the handshake here
    }
    if (this.frozen) return; // P5 O16 M3b fix wave 1: never ready, nothing held dispatched, once frozen
    this.setProcess('ready');
    if (this.resumeProbe !== null) lineEntry('resumes', { ms: Date.now() - this.resumeProbe.startedAt, sizeMiB: this.resumeProbe.sizeMiB }); // perf-under-load M0
    this.resumeProbe = null;
    void this.sampleContext(); // `ctx` from the start, a resume's whole context included, not only after the first turn
    if (!adopted) void this.readMcpServers(); // ticket 619: the servers before the first turn's system/init (not at an adopted ready: a tracker row)
    if (adopted) {
      // fix wave 1: the gate opens; what it held is dispatched in order, as if it had arrived now
      const held = this.handshakeHeld ?? [];
      this.handshakeHeld = null;
      for (const req of held) this.inbound(req);
      this.settleAdoption(null);
      await this.releaseAfterAdoption();
    }
  }

  // fix wave 2 (D42): a `notifications/cancelled` naming the JSON-RPC id of a `tools/call` the same server was sent, held
  // by the handshake's gate: the engine's MCP client dropped it, so it is never dispatched (an ask never raised, an
  // effectful call never run), as the fold's outstanding set drops one.
  private withdrawHeldCall(req: ControlRequestFrame): void {
    if (this.handshakeHeld === null || req.request.subtype !== 'mcp_message') return;
    const rpcId = cancelledCallOf(readMcpMessage(req.request));
    if (rpcId === null) return;
    const server = (req.request as { server_name?: unknown }).server_name;
    this.handshakeHeld = this.handshakeHeld.filter((held) => {
      const sent = held.request as { subtype: string; server_name?: unknown; message?: { id?: unknown; method?: unknown } };
      return !(sent.subtype === 'mcp_message' && sent.server_name === server && sent.message?.method === 'tools/call' && sent.message.id === rpcId);
    });
  }

  // fix wave 1 (D58): the adopted re-initialize's wait. At each `ms` with the request still unanswered and the process
  // alive, the wait is logged and its deadline renewed: a slow engine is never a failed one.
  private awaitReinitialize(client: ControlClient, requestId: RequestId, ms: number): void {
    const started = Date.now();
    let told = false;
    const renew = () => {
      this.reinitializeWait = setTimeout(() => {
        this.reinitializeWait = null;
        if (this.handshakeDone || this.processState !== 'initializing') return;
        this.log(`re-initialize after the handover unanswered after ${Math.round((Date.now() - started) / 1000)} s; the engine is alive, still waiting`);
        if (!told) this.notice('holder:reinitialize-slow', REINITIALIZE_SLOW); // P5 O16 M3b: once
        told = true;
        client.extendDeadline(requestId, 2 * ms, 'the last renewal of the adopted re-initialize');
        renew();
      }, ms);
      this.reinitializeWait.unref?.();
    };
    renew();
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // P5 O16 M3b: the handover (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3 and Interfaces §D; D9, D34, D41)

  // A process under a session host, which a handover detaches; the direct and replay transports have none.
  get hosted(): boolean {
    return this.transport?.holder !== undefined;
  }

  // The `maws` calls the drain waits for: every tool's but `ask`, each until its answer's write settled.
  inFlightThroughDelivery(): number {
    return this.maws.inFlightThroughDelivery();
  }

  // P5 O16 M3c fix wave 2 (D63): the tool of the first of those calls, null when none is
  deliveringTool(): string | null {
    return this.maws.deliveringTool();
  }

  // The freeze, one synchronous step: nothing more is consumed from the transport (no record read from here is journaled,
  // acknowledged or dispatched; the host keeps it in its ring and the successor replays it live), what was read and not
  // yet processed is dropped, the first-output and re-initialize clocks stop, and the writer writes nothing but answers
  // (a call's result, a hook's or a human's answer already on its way), so the engine's requests in flight still settle.
  freeze(): void {
    if (this.frozen || this.leftHandover || this.processState === 'exited') return;
    // P5 O16 M3b fix wave 3: an idle reap under way keeps its own path to its verdict (never upgraded to a ladder); the
    // freeze follows it, if the engine is still there (the drain and the detach wait for it)
    if (this.reapVerdict !== null) {
      if (!this.freezeDue) this.log('the handover freezes this row once its idle reap has its verdict');
      this.freezeDue = true;
      return;
    }
    this.frozen = true;
    this.waited?.finish(false);
    this.point?.leave(); // RW6: the successor keeps it from here
    this.held.length = 0;
    this.broker.seal(); // board ticket 1120: no quiet item is listed from this host; the successor's fold lists them
    // fix wave 1: the adopted handshake's gate is dropped with it: a held request was journaled, so the successor's fold
    // finds it outstanding and disposes of it by its table; nothing here dispatches it
    if (this.handshakeHeld !== null) this.handshakeHeld = [];
    this.heard();
    if (this.reinitializeWait !== null) clearTimeout(this.reinitializeWait);
    this.reinitializeWait = null;
    this.writer?.restrict((frame) => frame.type === 'control_response', 'the engine host is handing the session over');
    void this.transport?.exited.then(() => {
      this.exitedWhileFrozen = true;
      this.checkDrained();
    });
    this.log(`frozen for the handover, ${this.inFlightThroughDelivery()} calls in flight`);
  }

  // Resolves at the first moment the frozen row holds no call in flight (checked at each retirement), or once its engine
  // has exited (nothing more can be answered).
  drained(): Promise<void> {
    if (this.freezeDue) return (this.reapVerdict ?? Promise.resolve()).then(() => this.drained()); // fix wave 3
    if (!this.frozen && (this.leftHandover || this.processState === 'exited')) return Promise.resolve(); // nothing held for the successor
    if (this.isDrained()) return Promise.resolve();
    return new Promise((resolve) => this.drainWaiters.push(resolve));
  }

  private isDrained(): boolean {
    return this.exitedWhileFrozen || this.inFlightThroughDelivery() === 0;
  }

  private checkDrained(): void {
    if (this.frozen && this.isDrained()) for (const resolve of this.drainWaiters.splice(0)) resolve();
  }

  // Fix wave 1: a row frozen and not yet detached, taken back from the handover for a deliberate stop. It leaves the drain
  // (its waiters resolve: it holds nothing for the successor), the writer writes again, what the engine said while it
  // was frozen is not read back (the row is ending), and an exit it already made is handled now. False when it cannot
  // be taken back: not frozen, or its detach has begun.
  private thaw(why: string): boolean {
    if (!this.frozen || this.detaching !== null) return false;
    this.frozen = false;
    this.leftHandover = true;
    this.writer?.restrict(null);
    this.log(`taken back from the handover: ${why}`);
    for (const resolve of this.drainWaiters.splice(0)) resolve();
    const transport = this.transport;
    if (this.exitedWhileFrozen && transport) void transport.exited.then((exit) => this.handleExit(exit));
    return true;
  }

  // Fix wave 1: whether the row left the handover for a stop (the drain does not detach it; the exit order stops it).
  get takenBack(): boolean {
    return this.leftHandover;
  }

  // Fix wave 1: a stop or release whose ladder is under way: a handover freezes nothing that is ending. Fix wave 2: the
  // termination itself, not the reason it keeps: an idle reap both of whose signals were ignored keeps `idle` for a later
  // exit while its engine runs on, ready, so it is frozen and detached like any other row. Fix wave 3: an idle reap under
  // way is not ending either (its freeze waits for its verdict, `freeze`); a budget reap runs the ladder, so it is.
  get ending(): boolean {
    return this.processState === 'exiting';
  }

  // ---- ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D4, R4-1 to R4-5, R4-9) ----------------
  // A prestart until its reveal; whether an initialize failure was seen (R4-9: never adopted); the initialize response's
  // model list (R4-3: the host publishes it once, at the commit).
  get prestartHidden(): boolean {
    return this.hidden;
  }

  get initializeFailedSeen(): boolean {
    return this.initFailed;
  }

  get initializeModels(): unknown[] | null {
    return this.initModels;
  }

  // The engine this process was spawned as (its plan's), which an adopt compares with the configured one (D4)
  get spawnedBinary(): { bin: string; engineVersion: string } {
    return { bin: this.plan.bin, engineVersion: this.plan.engineVersion };
  }

  // R4-1's step 2, the row still hidden: the stage written whole (R4-2), then the held store writes. Throws when a write
  // fails; the caller then ends the prestart and launches afresh.
  // M2's review, finding 1: after the state load has submitted its writes (the stored spec among them), and with every
  // write under way settled, so the state file is durable before the promotion.
  async commitStage(): Promise<void> {
    const prestart = this.opts.prestart;
    if (!prestart) return;
    await this.stateLoaded;
    prestart.journal.commit();
    await prestart.store.commit(this.spec.appSessionId);
    await prestart.store.flushed();
    while (this.storeWrites.size > 0) await Promise.allSettled([...this.storeWrites]);
  }

  // M2's review, finding 2: a staged commit that will not be promoted: no write lands from now on, and the state it wrote
  // is restored (or removed) before the caller launches afresh
  async discardStage(): Promise<void> {
    await this.opts.prestart?.store.discard(this.spec.appSessionId);
  }

  // The promotion was acknowledged: the state's backup goes
  settleStage(): void {
    this.opts.prestart?.store.settle(this.spec.appSessionId);
  }

  // R4-1's step 3: the session host's acknowledged promotion (never rejects); a direct spawn has no roster to promote.
  async promote(withinMs?: number): Promise<Promotion> {
    await this.spawnSettled;
    const transport = this.transport;
    if (transport === null || this.processState === 'exited') return { ok: false, message: 'the prestart’s engine is not running' };
    return transport.promote ? transport.promote(withinMs === undefined ? {} : { withinMs }) : { ok: true };
  }

  // R4-1's step 4 and R4-5: no longer hidden; the observed facts written from now on; the surface attached, not awaited,
  // when the handshake has passed its attach (one still under way attaches as any launch's does).
  reveal(): void {
    if (!this.hidden) return;
    this.hidden = false;
    try {
      this.record('meta', { event: 'prestart', phase: 'revealed' }); // M2's review, finding 11
    } catch (error) {
      this.log(`the prestart's reveal not journaled: ${messageOf(error)}`);
    }
    if (this.observed) {
      this.observed.hold(false);
      this.storeWrite(this.observed.flush(false), 'observed facts');
    }
    const client = this.client;
    if (this.handshakeDone && client !== null && this.processState !== 'exited' && this.processState !== 'exiting') {
      void this.surface.attach(client, this.initCapabilities);
    }
  }

  // The row let go for the successor: the writer's in-flight writes awaited (bounded by EOF_WRITE_WAIT_MS), the
  // `host_detach` row, the journal and the map closed, then the final ack and the connection ended without `release`, so
  // the session host and its engine run on. A row frozen before its adoption connected writes no row (the journal is
  // still the old manager's). The process has not exited: no exit row, no `exited`.
  detach(reason: 'handover' | 'exit'): Promise<void> {
    if (this.leftHandover) return Promise.resolve(); // fix wave 1: taken back for a stop; the exit order stops it
    if (this.freezeDue) return (this.reapVerdict ?? Promise.resolve()).then(() => this.detach(reason)); // fix wave 3
    this.freeze();
    if (!this.frozen) return Promise.resolve(); // exited already
    this.detaching ??= this.detachNow(reason);
    return this.detaching;
  }

  private async detachNow(reason: 'handover' | 'exit'): Promise<void> {
    const writer = this.writer;
    if (writer?.busy) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settled = await Promise.race([writer.whenIdle().then(() => true), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), EOF_WRITE_WAIT_MS)))]);
      clearTimeout(timer);
      if (!settled) {
        this.log(`a write did not settle within ${EOF_WRITE_WAIT_MS / 1000} s of the detach; the successor reads what the host applied`);
        writer.failPending('the engine host detached before the write settled');
      }
    }
    const holder = this.transport?.holder;
    if (writer !== null) {
      try {
        this.record('meta', { event: 'host_detach', reason, holderId: holder?.holderId ?? null, fence: holder?.fence ?? null });
      } catch (error) {
        this.log(`host_detach not journaled: ${messageOf(error)}`);
      }
    }
    this.journalClosed = true;
    this.hostMap?.close();
    this.tracker.dispose();
    this.endRinger(); // the question sheet's C5, M4: the successor's ringer follows the ring from its journal
    this.transport?.detach?.({ ack: true });
    await this.journal.close().catch((error: unknown) => this.log(`journal not closed: ${messageOf(error)}`));
    this.log(`detached (${reason}): its session host and engine run on for the successor`);
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // P5 O16 M3: adoption (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3 and Interfaces §D; D24, D26, D32, D49)

  // The restore fold, the queue's adoption, the restored attention published once, then the reconnect row and the read
  // loops: the ring's replay is journaled and normalised as any record is, its requests held by the barrier until the
  // replay has caught up (`caughtUp`).
  private async adopt(adopted: AdoptedLaunch): Promise<void> {
    const transport = this.transport!;
    // fix wave 1: partial reader state is never trusted; a fold or a queue restore that fails is a failed adoption
    let evidence: { written: ReadonlySet<string>; unended: MessageUuid[]; ended: ReadonlySet<string>; interrupted: boolean; hostSteers: MessageUuid[]; ringerRings: { uuid: MessageUuid; started: boolean }[] };
    try {
      evidence = this.fold();
    } catch (error) {
      this.abandonAdoption(`the journal could not be folded: ${messageOf(error)}`);
      return;
    }
    for (const ring of evidence.ringerRings) this.ringer?.restore(ring.uuid, ring.started); // the question sheet's C5, M4: the unstarted ring is this ringer's; M5, a started one too
    try {
      await this.queue.adopt(evidence);
      this.queueAdopted = true;
    } catch (error) {
      this.abandonAdoption(`the queue could not be restored: ${messageOf(error)}`);
      return;
    }
    if (this.frozen) return; // P5 O16 M3b: handed over before it connected; the next successor adopts it
    this.sideQuestions.adopted(new Date().toISOString());
    this.emit('brokerItems', this.brokerItems()); // the fold told nothing: the restored list, once
    this.publishCatalog();
    // ticket 851's panel (scalpel-1#5): a launch adopted is a promoted one (a marked one is discarded, never adopted), so a
    // prestart's hidden period its predecessor left open (it died between the promotion and its reveal's row) closes here,
    // for the live normaliser and every rebuild alike
    if (this.normalizer.state.prestartHidden === true) this.record('meta', { event: 'prestart', phase: 'revealed' });
    this.record('meta', { event: 'reconnect', phase: 'attempting', ...this.attempt, trigger: this.reconnectTrigger, reason: null });
    this.connect(transport, adopted.fence);
    if (this.stopReason !== null) void this.terminate(true); // stopped while the journal was folded
  }

  // Every row of the launch's journal, every file in order, fed to the session's readers with nothing told, written or
  // dispatched (D24): the normaliser's state (its events dropped), the status tracker and the work state's evidence (the
  // turn edges, the Stops, the cron tools and the task snapshots in journal order, D32), the broker, `!` mode, the
  // side-question log, the observed facts and the engine session ids. The outstanding set becomes the barrier. Answers
  // the queue's evidence: the user frames written, the steers no row ended, and the submissions a main-lane turn end
  // names (fix wave 1). A gap an earlier adoption journaled leaves the work unknown until a later Stop (fix wave 1).
  private fold(): { written: ReadonlySet<string>; unended: MessageUuid[]; ended: ReadonlySet<string>; interrupted: boolean; hostSteers: MessageUuid[]; ringerRings: { uuid: MessageUuid; started: boolean }[] } {
    const outstanding = new OutstandingSet();
    const unsettled = new UnsettledFold();
    const written = new Set<string>();
    const ended = new Set<string>();
    const rings = new SheetRingFold(); // the question sheet's C5, M4
    this.folding = true;
    this.tracker.restoring = true;
    try {
      let expected = 1;
      for (const { row, position } of positionedRows(dirname(this.journal.path), this.plan.launchId)) {
        if (row.seq !== expected++) this.liveCheckpoints = false;
        outstanding.observe(row);
        unsettled.push(row);
        rings.push(row);
        this.observed?.row(row);
        this.noteMessage(row);
        const events = this.normalizer.push(row);
        if (row.seq % (this.opts.checkpointRows ?? CHECKPOINT_ROWS) === 0) this.checkpoint(row.seq, position);
        for (const end of this.normalizer.takeQuietEnds()) for (const uuid of end.userMessageUuids) ended.add(uuid); // the question sheet's C5, M5: a ring's end that published no turn
        this.compat.restore(events); // the engine notices the old manager posted are this process's
        this.modFloor.restore(events);
        this.pendingWarnings.length = 0; // journaled, once, by the old manager
        this.durableCrons.note(this.normalizer.state.sessionId);
        if (events.length > 0) this.lastEventSeq = row.seq;
        if (events.length > 0) this.emit('folded', events); // RW5
        const frame = (row.frame ?? {}) as Frame;
        if (row.direction === 'in') {
          this.tracker.observe(frame, typeof frame.timestamp === 'string' ? frame.timestamp : row.at);
          this.observeStop(frame);
        } else if (row.direction === 'out' && frame.type === 'user' && typeof frame.uuid === 'string') written.add(frame.uuid);
        else if (row.direction === 'meta' && frame.event === 'host_attach' && frame.replayed === 'gap') {
          this.tracker.gap();
          this.turnUnsure = true; // RW6
        }
        for (const event of events) {
          if (isRequested(event)) this.restored.set((event as { requestId: string }).requestId, event); // P5 O16 M3c fix wave 1
          if (event.parentToolUseId !== null) continue;
          if (event.kind === 'turn.started') {
            this.tracker.turnStarted(event.id, event.at);
            if (event.reseeded !== true) this.turnUnsure = false; // RW6: a turn the engine started after the gap
          } else if (event.kind === 'turn.ended' && !event.isEchoReceipt) {
            this.tracker.turnEnded();
            for (const uuid of event.userMessageUuids) ended.add(uuid);
          }
        }
        this.broker.restore(row);
        this.bashMode.restore(row);
        this.sideQuestions.restore(row);
      }
    } finally {
      this.folding = false;
      this.tracker.restoring = false;
    }
    this.outstanding = outstanding;
    // ticket 790: a plain interrupt was written while the turn still open ran (the normaliser's stop asked, cleared at a
    // main-lane end), so the old manager's Stop reached that turn
    // The question sheet's C5, M5's fix wave 1: or the run of a ring the engine started, whose turn opens at its echo
    const interrupted = (this.normalizer.state.currentTurn !== null || this.normalizer.state.sheet.open?.started === true) && this.normalizer.state.sendNow.stopAsked;
    // the rings still the host's: unstarted, and (M5) started with no last lifecycle, which the queue still awaits; the
    // ringer follows those of them no result has ended
    const unstarted = rings.unstarted(ended);
    const ringerRings = [...unstarted.map((uuid) => ({ uuid, started: false })), ...rings.started(ended).map((uuid) => ({ uuid, started: true }))];
    return { written, unended: unsettled.unsettled(), ended, interrupted, hostSteers: [...unstarted, ...rings.started(new Set())], ringerRings };
  }

  // fix wave 1: an adoption that failed before its first write: logged with its cause, never served, and its session host
  // and engine left running (the transport detached, nothing killed or released), so the next start adopts them again.
  // The journal stays the old manager's: no row of this engine host's is written.
  private abandonAdoption(cause: string): void {
    this.log(`the adoption failed: ${cause}; its session host and engine are left running`);
    this.transport?.detach?.();
    this.tracker.dispose();
    this.journalClosed = true;
    void this.journal.close().catch((error: unknown) => this.log(`journal not closed: ${messageOf(error)}`));
    const summary: ExitSummary = { code: null, signal: null, reason: 'unknown', lostAttentionCount: 0 };
    this.exitInfo = { code: null, signal: null, reason: 'unknown', at: new Date().toISOString(), release: null };
    this.setProcess('exited');
    this.settleAdoption(new AdoptionFailed(`the adoption failed: ${cause}`, true));
    this.resolveExited(summary);
    this.emit('exited', summary);
  }

  // A Stop the engine asked of the old manager's callback, or of one the barrier holds: the work state's evidence, applied
  // where it stands in the journal; its answer was the old manager's, or is the disposal's `{}`.
  private observeStop(frame: Frame): void {
    if (frame.type !== 'control_request') return;
    const parsed = HookCallbackRequestSchema.safeParse((frame as { request?: unknown }).request);
    if (parsed.success && isStopCallbackId(parsed.data.callback_id)) this.tracker.stopped(parsed.data.input);
  }

  // The barrier's exception: the `maws` server's protocol service (its `initialize`, `tools/list`, notifications, another
  // server's name), which has no effect and which the engine's MCP handshake may wait on.
  private static protocolService(req: ControlRequestFrame): boolean {
    if (req.request.subtype !== 'mcp_message') return false;
    const message = readMcpMessage(req.request);
    return !(message.kind === 'request' && message.method === 'tools/call');
  }

  // The ring's replay has caught up: `host_attach` (an exact replay's; a gap's was written at the gap), the barrier lifts
  // and every request left outstanding is disposed of by Interfaces §D's table; then the owed interrupt, then the
  // handshake. From here the session dispatches live.
  private async caughtUp(): Promise<void> {
    const outstanding = this.outstanding;
    if (outstanding === null) return;
    this.outstanding = null;
    const adopted = this.opts.adopted!;
    if (!this.attachRecorded) {
      this.attachRecorded = true;
      this.record('meta', { event: 'host_attach', holderId: this.transport?.holder?.holderId ?? null, fence: adopted.fence, frontier: adopted.frontier, replayed: 'exact', firstSeq: null });
    }
    const left = outstanding.result();
    this.handshakeHeld = []; // fix wave 1: the gate stays closed through the owed interrupt and the re-initialize
    this.dispose(left);
    if (left.outbound.length > 0) this.log(`${left.outbound.length} request(s) of the previous engine host were never answered; a late answer to one is dropped`);
    const client = this.client;
    if (this.processState !== 'initializing' || client === null) return;
    if (adopted.owedInterrupt) await this.sendOwedInterrupt(client);
    await this.handshake(client);
  }

  private dispose(left: Outstanding): void {
    const client = this.client!;
    for (const { request: req, seq } of left.inbound) {
      const requestId = req.request_id as RequestId;
      switch (req.request.subtype) {
        case 'mcp_message': {
          const message = readMcpMessage(req.request);
          // an ask is raised again under its request id, so the human's answer settles the engine's own call (read as the
          // earlier host admitted it: board ticket 420); any other tool call may have acted, so it is answered with the
          // orphan text and never run again
          const call = message.kind === 'request' && message.method === 'tools/call';
          if (call && toolCallOf(message.params).name !== 'ask') this.maws.orphaned(req);
          else if (call) this.maws.reraiseAsk(req);
          else this.maws.accept(req);
          break;
        }
        case 'hook_callback': // an earlier callback's (the re-initialize registers its own): no opinion
          client.respond(requestId, {}).catch((error: unknown) => this.log(`hook_callback ${requestId} not answered: ${messageOf(error)}`));
          break;
        case 'can_use_tool':
        case 'elicitation':
        case 'request_user_dialog':
          this.broker.accept(req, { origin: seq, unconfirmed: true }); // pending already when the fold restored it; the engine's redelivery is the same id (D49). RL2's request-bound answer: its row; the re-initialize says whether the engine holds it
          break;
        case 'ui_copy':
        case 'ui_prompt_read':
        case 'ui_prompt_fill':
        case 'ui_prompt_suggest':
        case 'ui_read_selection': // the mod client repair's U2, with `ui_view`
        case 'ui_view':
          break; // the handshake's surface attach re-attaches the surface, as after a system/init
        default:
          client.respondError(requestId, `MAWS does not handle ${req.request.subtype}`).catch((error: unknown) => this.log(`error answer not written: ${messageOf(error)}`));
      }
    }
    for (const { request } of left.asyncAsks) this.maws.restoreAsyncAsk(request, new Date().toISOString());
    if (left.inbound.length > 0 || left.asyncAsks.length > 0) this.emit('brokerItems', this.brokerItems());
  }

  // D12: the interrupt the old manager owed, before anything else of this writer's; its answer settles the mark, a
  // timeout keeps it until the late answer (settleOwedInterrupt).
  private async sendOwedInterrupt(client: ControlClient): Promise<void> {
    const generation = ++this.owedInterrupt.generation;
    try {
      await interrupt(client, { reason: 'user-cancel', cancel_queued: false });
    } catch (error) {
      this.log(`the owed interrupt failed: ${messageOf(error)}`);
      if (error instanceof ControlTimeout && generation === this.owedInterrupt.generation) {
        this.owedInterrupt.lateRequestId = error.requestId;
        return;
      }
    }
    if (generation === this.owedInterrupt.generation) this.storeWrite(this.store.saveOwedInterrupt(this.spec.appSessionId, false), 'owed interrupt');
  }

  // Ready: the turn ends the replay saw, then the head as after any sequence.
  private async releaseAfterAdoption(): Promise<void> {
    this.releaseDeferred = false;
    for (const event of this.deferredTurnEnds.splice(0)) {
      if (this.frozen) return; // P5 O16 M3b fix wave 1
      await this.queue.onTurnEnded(event).catch((error: unknown) => this.log(`queue release failed: ${messageOf(error)}`));
    }
    if (this.frozen) return;
    await this.queue.onSequenceEnded().catch((error: unknown) => this.log(`queue release after adoption failed: ${messageOf(error)}`));
    this.considerRing(); // the question sheet's C5, M4: the queue the adoption deferred has had its turn ends
  }

  // The last conversation message the journal holds (an engine `user` or `assistant` frame of the main lane, or a `user`
  // frame written to it, or the last record a reseed restored, fix wave 1): where a gap's reseed reads the transcript from.
  private noteMessage(row: JournalRow): void {
    const f = row.frame as Frame & { uuid?: unknown; parent_tool_use_id?: unknown; event?: unknown; rows?: unknown };
    if (row.direction === 'meta' && f?.event === 'transcript_reseed' && Array.isArray(f.rows)) {
      const lastRow = (f.rows as { uuid?: unknown }[]).at(-1);
      if (typeof lastRow?.uuid === 'string') this.lastMessageUuid = lastRow.uuid;
      return;
    }
    if (typeof f?.uuid !== 'string' || (f.type !== 'user' && f.type !== 'assistant')) return;
    if (row.direction === 'out' || (row.direction === 'in' && (f.parent_tool_use_id === null || f.parent_tool_use_id === undefined))) {
      this.lastMessageUuid = f.uuid;
      this.point?.message(f.uuid);
    }
  }

  // perf-under-load M0: the size of the transcript a resume continues, where the reseed below reads one; null unread
  private transcriptBytes(engineSessionId: string): number | null {
    try {
      return statSync(this.transcriptPath(engineSessionId)).size;
    } catch {
      return null;
    }
  }

  // Holder design §3.3 (D23): output lost from the session host's ring is the conversation's, restored from the engine's
  // own transcript: its main-lane `user` and `assistant` records, and the rows a plugin keeps of a subagent's message to
  // the person (`@shared/owner/relayed`), after the last message the journal holds, journaled as
  // one `transcript_reseed` row the normaliser maps as the disk reader does. True when the transcript was read from that
  // message (the rows may be none); false when it could not be (no message, no file, the message not in it).
  private reseed(): boolean {
    const after = this.lastMessageUuid;
    if (after === null) return false;
    const cwd = this.tracker.engineCwd ?? this.plan.cwd;
    const engineSessionId = this.normalizer.state.sessionId ?? this.plan.sessionId;
    let text: string;
    try {
      let real = cwd;
      try {
        real = realpathSync(cwd);
      } catch {
        // the directory is gone: its name is the slug's
      }
      text = readFileSync(join(resolveStorePaths(this.plan.env).projects, slugOf(real), `${engineSessionId}.jsonl`), 'utf8');
    } catch (error) {
      this.log(`the gap's transcript could not be read: ${messageOf(error)}`);
      return false;
    }
    const records: Record<string, unknown>[] = [];
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const record = JSON.parse(line) as unknown;
        if (record !== null && typeof record === 'object') records.push(record as Record<string, unknown>);
      } catch {
        // a torn last line: the engine is writing it
      }
    }
    const from = records.findIndex((r) => r.uuid === after);
    if (from === -1) {
      this.log(`the gap's transcript does not hold message ${after}; nothing is reseeded`);
      return false;
    }
    const rows = records.slice(from + 1).filter((r) => (r.type === 'user' || r.type === 'assistant' || relayedOfRow(r) !== null) && r.isSidechain !== true && typeof r.uuid === 'string');
    if (rows.length > 0) this.record('meta', { event: 'transcript_reseed', rows }); // its row moves lastMessageUuid (noteMessage)
    return true;
  }
  // P5 O16 M3 end

  // W3 (charter D-18 and §5.1 as amended 2026-10-01): a spec that asked for auto and an initialize that answered another
  // mode is the engine refusing auto at launch, which it does without a code (pass2/auto-haiku seq 4). Before the
  // session is ready the host sets the spec's fallback with `set_permission_mode` (pass3/w3-auto-fallback seq 7-9: it
  // takes acceptEdits after the refusal) and keeps auto requested with the refusal in words: a model the catalogue does
  // not mark `supportsAutoMode: true` is `auto_mode_model`, anything else `auto_mode_unavailable`. A fallback the engine
  // refuses leaves the engine's mode and says so in a notice; the composer says the rest from the status.
  private async fallBackFromAuto(client: ControlClient, init: { current_permission_mode: string; models?: unknown[] }): Promise<void> {
    const fallback = this.spec.permissionFallback ?? null;
    if (this.spec.permissionMode !== 'auto' || fallback === null || fallback === 'auto' || init.current_permission_mode === 'auto' || this.processState !== 'initializing') return;
    const asked = this.spec.model ?? 'default';
    const row = (init.models ?? []).find((m): m is { value: string; resolvedModel?: unknown; supportsAutoMode?: unknown } => typeof m === 'object' && m !== null && ((m as { value?: unknown }).value === asked || (m as { resolvedModel?: unknown }).resolvedModel === asked));
    const refusal: AutoModeRefusalCode = row !== undefined && row.supportsAutoMode !== true ? 'auto_mode_model' : 'auto_mode_unavailable';
    try {
      const effective = init.current_permission_mode === fallback ? fallback : (await setPermissionMode(client, { mode: fallback })).mode;
      this.tracker.fallBack(isPermissionMode(effective) ? effective : fallback, refusal);
    } catch (error) {
      this.tracker.fallBack(isPermissionMode(init.current_permission_mode) ? init.current_permission_mode : 'default', refusal);
      this.notice('permission:fallback_failed', `Auto mode isn't available for this session, and ${fallback} could not be set: ${messageOf(error)}`);
    }
  }

  // P5 O2 M2: the owner's Keep running mark (`session.setKeep`, which persists it first); it exempts the idle release only
  setKept(kept: boolean): void {
    this.kept = kept;
    this.touch();
  }

  // The grant snapshot (unless the caller passed one), the keep mark, the engine session ids and the launch spec, from
  // and to the SessionStateStore.
  private async loadState(): Promise<void> {
    try {
      this.kept = await this.store.loadKeep(this.spec.appSessionId); // P5 O2 M2
    } catch (error) {
      this.log(`keep mark not loaded: ${messageOf(error)}`);
    }
    await this.durableCrons.load(); // P5 O2 M2: the lineage, then a resume's cron record and read of the durable crons
    let cronRecord: CronRecord | null = null;
    try {
      cronRecord = await this.store.loadCronRecord(this.spec.appSessionId); // P5 Decision Log 49
    } catch (error) {
      this.log(`cron record not loaded: ${messageOf(error)}`);
    }
    this.tracker.launched(cronRecord);
    if (this.opts.grants === undefined) {
      try {
        this.grants = await this.store.loadGrants(this.spec.appSessionId);
      } catch (error) {
        this.log(`grants not loaded: ${messageOf(error)}`);
      }
    }
    // C10 start: a fork's empty snapshot is seeded from the conversation it copies and saved as its own, so the human
    // does not answer twice and a later resume of the fork re-applies it by the fork's own id
    if (this.spec.inheritGrantsFrom !== null && this.grants.allow.length === 0) {
      try {
        const inherited = await this.store.loadGrants(this.spec.inheritGrantsFrom);
        if (inherited.allow.length > 0) {
          this.grants = inherited;
          this.inheritedGrants = true;
          this.storeWrite(this.store.saveGrants(this.spec.appSessionId, inherited), 'grants');
        }
      } catch (error) {
        this.log(`grants of ${this.spec.inheritGrantsFrom} not inherited: ${messageOf(error)}`);
      }
    }
    // C10 end
    this.storeWrite(this.store.saveLaunchSpec(this.spec.appSessionId, this.spec), 'launch spec');
  }

  // Causal order (M3 re-review): a frame read while one of our writes is in flight may be the engine's reply to it,
  // and the write's own row is journaled only when the write settles; such frames wait in `held` (in memory: stdout is
  // never paused, so the child can always write) and are processed, in arrival order, right after that row.
  private async readLoop(transport: EngineTransport): Promise<void> {
    let processExited = false;
    void transport.exited.then(() => { processExited = true; });
    for await (const item of transport.frames) {
      if (this.frozen) continue; // P5 O16 M3b: left in the host's ring for the successor
      this.heard();
      if (this.writer?.busy || this.held.length > 0) this.held.push(item);
      else this.processItem(item);
    }
    // Stdout EOF and a write's callback are independent (M3 re-review 2): wait for outstanding writes to settle
    // before releasing what they hold. Once the process has exited, or after EOF_WRITE_WAIT_MS with the process still
    // alive (a wedged child), settle the rest as write_failed, so no response row precedes its request row, no out
    // row can follow the exit row, and a wedged child is ended through the ladder instead of holding the session open.
    if (this.frozen) return; // P5 O16 M3b: the stream ended at the detach; the engine runs on for the successor
    // board ticket 1120 (the confirming review): stdout ended, so nothing more is asked or answered through this process;
    // a hidden join question stays hidden, even when the writes below fail before the exit is handled
    this.broker.seal();
    const writer = this.writer;
    if (writer?.busy) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        writer.whenIdle().then(() => 'idle' as const),
        transport.exited.then(() => 'exited' as const),
        new Promise<'wedged'>((resolve) => (timer = setTimeout(() => resolve('wedged'), EOF_WRITE_WAIT_MS))),
      ]);
      clearTimeout(timer);
      if (outcome === 'exited') writer.failPending('the process exited before the write settled');
      if (outcome === 'wedged') {
        writer.failPending(`stdout ended and the write did not settle within ${EOF_WRITE_WAIT_MS / 1000} s`);
        void this.terminate(false);
      }
    }
    this.drainHeld(true);
    // EOF also wins when an aborted write releases the gate: no more frames can
    // report its stalled_write problem, and a live child still needs the ladder.
    await Promise.resolve(); // an exit can close stdout and settle exited in the same turn
    // fix wave 1 (D58): an adopted engine's output closed with its re-initialize unanswered is a definite failure
    if (!processExited && this.opts.adopted && this.initializeId !== null && !this.handshakeDone && this.processState === 'initializing') this.reinitializeFailed('the engine\'s output closed before it answered', 'closed');
    if (!processExited) void this.terminate(false);
  }

  private drainHeld(force = false): void {
    if (this.frozen) return; // P5 O16 M3b: dropped at the freeze
    while (this.held.length > 0 && (force || !this.writer?.busy)) this.processItem(this.held.shift()!);
  }

  // A frame the journal could not take is never acted on (no request reaches the broker, no response settles a
  // request): the journal no longer records what the engine said, so the process ends as for a failed out row.
  private processItem(item: TransportItem): void {
    try {
      if (item.error) {
        this.transportProblem(item.error, item.hseq);
        return;
      }
      countInboundFrame(this.spec.appSessionId, item.frame, item.raw); // perf-under-load M0: H0
      // P5 O15 M2b (Decision Log 30): a line whose numbers the journal writes otherwise ends the launch's live checkpoints
      // before its row is normalised, so none holds what the journal does not
      const offLine = this.liveCheckpoints && !numbersReadBack(item.raw);
      if (offLine) this.liveCheckpoints = false;
      const row = this.recordHosted('in', item.frame, item.hseq);
      if (offLine) this.log(`live checkpoints off for launch ${this.plan.launchId} at seq ${row.seq}: an engine line holds a number the journal writes otherwise`);
      const frame = item.frame as Frame;
      if (!this.handshakeDone) this.hookBeforeAnswer(frame);
      const ran = this.tracker.resolvedModel;
      this.tracker.observe(frame, typeof frame.timestamp === 'string' ? frame.timestamp : row.at);
      if (ran !== null && this.tracker.resolvedModel !== ran && this.processState === 'ready') void this.sampleContext(); // a fallback's, or a command's: no request of MAWS's named it
      if (frame.type === 'system') this.publishCatalog(); // C7: only system/init and system/commands_changed move the catalogue
      // R2: an init that advertises the surface after an initialize answer that did not
      if (this.handshakeDone && this.client && frame.type === 'system' && frame.subtype === 'init' && Array.isArray(frame.capabilities)) {
        if (this.hidden) this.initCapabilities = frame.capabilities as string[]; // ticket 851: the reveal's attach
        else void this.surface.attach(this.client, frame.capabilities as string[]);
      }
      this.settleOwedInterrupt(frame); // P5 O16 M2
      if (this.outstanding !== null) this.observeStop(frame); // P5 O16 M3: the barrier holds the Stop's dispatch, not its evidence
      if (typeof item.frame === 'object' && item.frame !== null) this.rowOf.set(item.frame, row.seq); // RL2's request-bound answer
      this.broker.observe(item.frame, row.seq);
      this.bashMode.observe(item.frame);
      this.observeReloadAnswer(frame); // board ticket 1120: before `observe` settles the request it answers
      this.client?.observe(item.frame);
      if (!this.hidden) this.surface.observe(frame); // the mod client repair's U2
      this.touch();
    } catch (error) {
      if (error instanceof JournalWriteFailed) this.inboundJournalFailed(error);
      else this.log(`frame not processed: ${messageOf(error)}`);
    }
  }

  // The out path's rule (OutboundWriter.settle) for an inbound row: `transport_error { journal_failed }` if the journal
  // can still take it, then the ladder without end_session (whole-branch review).
  // P5 O16 M2 (D12): a timed-out interrupt's answer, however late, settles the durable mark it holds. Matched here
  // rather than through RPC's late table, which forgets a request after LATE_TABLE_MS while the mark lasts until the
  // answer (or a newer interrupt takes it over).
  private settleOwedInterrupt(frame: Frame): void {
    const requestId = this.owedInterrupt.lateRequestId;
    if (requestId === null || frame.type !== 'control_response') return;
    if ((frame.response as { request_id?: unknown } | undefined)?.request_id !== requestId) return;
    this.owedInterrupt.lateRequestId = null;
    this.storeWrite(this.store.saveOwedInterrupt(this.spec.appSessionId, false), 'owed interrupt');
  }

  private inboundJournalFailed(error: JournalWriteFailed): void {
    try {
      this.record('meta', { event: 'transport_error', code: 'journal_failed', message: `journal write failed: ${error.message}` });
    } catch {
      /* the journal cannot take that row either; the log line and the ladder still report it */
    }
    this.log(`journal write failed on an inbound frame: ${error.message}; ending the process`);
    void this.terminate(false);
  }

  private async stderrLoop(transport: EngineTransport): Promise<void> {
    for await (const { text: line, hseq } of transport.stderr) {
      if (this.frozen) continue; // P5 O16 M3b: left in the host's ring for the successor
      this.heard();
      this.stderrTail.push(line);
      if (this.stderrTail.length > STDERR_TAIL_LINES) this.stderrTail.shift();
      try {
        this.recordHosted('stderr', { text: line }, hseq);
      } catch (error) {
        // P5 O16 M2 (D39): under the host map a hosted stderr row that failed is a journal failure like an `in` row's,
        // since a silent miss would let the map certify the wrong row; the direct transport's stays lenient
        if (hseq !== undefined && this.hostMap !== null && error instanceof JournalWriteFailed) this.inboundJournalFailed(error);
        else this.log(`stderr line not journaled: ${messageOf(error)}`);
      }
    }
  }

  private transportProblem(problem: TransportProblem, hseq?: number): void {
    switch (problem.kind) {
      case 'parse_error':
        this.recordHosted('meta', { event: 'parse_error', message: problem.message, length: problem.length, typeGuess: problem.typeGuess }, hseq);
        return;
      case 'replay_mismatch':
        this.record('meta', { event: 'replay_mismatch', message: problem.message, ...(problem.replay ?? {}) });
        return;
      case 'replay_unrecorded_read': // not a problem: the replay answered a read its fixture never recorded (no event)
        this.record('meta', { event: 'replay_unrecorded_read', message: problem.message, ...(problem.read ?? {}) });
        if (problem.read) this.client?.answeredByStandIn(problem.read.requestId); // E11: its empty answer warns nothing
        return;
      case 'stalled_write':
        this.record('meta', { event: 'transport_error', message: problem.message, code: 'stalled_write' });
        void this.terminate(false); // stdin was aborted; let the engine flush before forced cleanup
        return;
      case 'line_budget':
        this.record('meta', { event: 'transport_error', message: problem.message, code: 'line_budget', length: problem.length });
        void this.terminate(false); // the transport already killed the process; the ladder marks it exiting
        return;
      case 'spawn_error':
        this.record('meta', { event: 'transport_error', message: problem.message, code: 'spawn_error' });
        return;
      // P5 O16 M2: the session host died with the process's pipes; the transport has ended the stream and the process
      case 'host_lost':
        this.lostHost = true;
        this.record('meta', { event: 'transport_error', message: problem.message, code: 'host_lost' });
        return;
      // D45: a reconnect to a live host, or an adoption (M3), found output gone from its ring: the gap is journaled, the
      // conversation reseeded from the engine's transcript (M3, D23) with a notice, the map says the lost sequences are
      // accounted for, and the frontier passes them; the work state is unknown until the next Stop (D32)
      case 'host_gap': {
        const gap = problem.gap!;
        this.attachRecorded = true;
        this.record('meta', { event: 'host_attach', holderId: gap.holderId, fence: gap.fence, frontier: gap.frontier, replayed: 'gap', firstSeq: gap.firstSeq });
        const restored = this.reseed();
        const when = this.outstanding !== null ? 'the engine host was restarting' : 'the engine host reconnected to the session host';
        this.notice('holder:gap', restored ? `Some output was lost while ${when}; the conversation was restored from the transcript.` : `Some output was lost while ${when}; the conversation may be missing part of it.`);
        this.tracker.gap();
        this.turnUnsure = true; // RW6: after the reseed, whose events are no fresh turn
        try {
          this.hostMap?.lost(gap.firstSeq - 1, this.journalFile());
        } catch (error) {
          throw new JournalWriteFailed(error); // D39: the map's failure is the journal's (processItem ends the process)
        }
        for (let seq = gap.lostFrom; seq < gap.firstSeq; seq += 1) this.transport?.journaled?.(seq);
        return;
      }
      // P5 O16 M3: an adoption's replay of the ring is over (no problem: the barrier lifts)
      case 'host_caught_up':
        void this.caughtUp().catch((error: unknown) => this.log(`the adoption's handshake failed: ${messageOf(error)}`));
        return;
    }
  }

  // P5 O16 M2 (Interfaces §C; D23, D39): a row of a hosted record. Its map line `<hseq> <the row's seq>` is appended
  // before the row, so an ack never covers a record whose line and row are not both on disk; a row whose append failed
  // is retracted (its seq belongs to whatever row lands next); once written, the transport is told, which advances the
  // acknowledged frontier. A retraction that cannot be written closes the journal first, so no later row reuses the seq.
  private recordHosted(direction: JournalDirection, frame: unknown, hseq: number | undefined): JournalRow {
    const map = this.hostMap;
    if (hseq === undefined || map === null) return this.record(direction, frame);
    if (this.journalClosed) throw new JournalClosed(`${direction} row`);
    try {
      map.line(hseq, (this.journal.lastSeq ?? 0) + 1, this.journalFile());
    } catch (error) {
      throw new JournalWriteFailed(error);
    }
    let row: JournalRow;
    try {
      row = this.record(direction, frame);
    } catch (error) {
      if (error instanceof JournalWriteFailed) {
        try {
          map.retract(hseq, this.journalFile());
        } catch (retraction) {
          this.journalClosed = true;
          this.log(`the host map's retraction of record ${hseq} failed (${messageOf(retraction)}); the journal is closed`);
        }
      } else if (!(error instanceof JournalClosed)) this.transport?.journaled?.(hseq); // the row is on disk; what failed came after it
      throw error;
    }
    this.transport?.journaled?.(hseq);
    return row;
  }

  private journalFile(): string {
    return this.journal.currentPath ?? this.journal.path;
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Inbound requests

  private inbound(req: ControlRequestFrame): void {
    // P5 O16 M3 (D24): an adoption's barrier holds every request (the outstanding set disposes of it at the catch-up) but
    // the `maws` server's protocol service
    if (this.outstanding !== null) {
      if (EngineSession.protocolService(req)) this.maws.accept(req);
      return;
    }
    // fix wave 1: from the catch-up until the re-initialize is answered, the rest wait in order (responses correlate);
    // fix wave 2: the protocol service's `notifications/cancelled` withdraws a call the gate holds (D42's correlation)
    if (this.handshakeHeld !== null) {
      if (!EngineSession.protocolService(req)) {
        this.handshakeHeld.push(req);
        return;
      }
      this.withdrawHeldCall(req);
    }
    switch (req.request.subtype) {
      case 'hook_callback':
        void this.runHook(req);
        return;
      case 'can_use_tool': {
        // board ticket 1120: the engine's join question is answered here when its plugins are loaded, before any list
        // names it, and otherwise held from every list for its grace
        const join = pluginJoinOf(req.request);
        const loaded = join !== null && this.isLoaded(join);
        const origin = this.rowOf.get(req); // RL2's request-bound answer: the row the frame arrived in
        this.broker.accept(req, { ...(join === null ? {} : loaded ? { quiet: true } : { holdMs: JOIN_GRACE_MS }), ...(origin === undefined ? {} : { origin }) });
        if (loaded) void this.answerJoin(req.request_id as RequestId, join);
        return;
      }
      case 'elicitation':
      case 'request_user_dialog': {
        const origin = this.rowOf.get(req); // RL2's request-bound answer
        this.broker.accept(req, origin === undefined ? {} : { origin });
        return;
      }
      // R2: the engine's requests to the attached surface, for the renderer to answer
      case 'ui_copy':
      case 'ui_prompt_read':
      case 'ui_prompt_fill':
      case 'ui_prompt_suggest':
      case 'ui_read_selection': // the mod client repair's U2, with `ui_view`
      case 'ui_view':
        // ticket 851 (D2): a hidden row's are answered here at once, as no window took them; nothing is forwarded
        if (this.hidden) this.surface.refuse(req, this.respond);
        else this.surface.accept(req, this.respond);
        return;
      // E1 start: the `maws` server's JSON-RPC traffic (the server answers another server's name itself)
      case 'mcp_message':
        this.maws.accept(req);
        return;
      // E1 end
      default:
        this.log(`inbound ${req.request.subtype} request ${req.request_id} is not handled; answering an error`);
        this.client?.respondError(req.request_id as RequestId, `MAWS does not handle ${req.request.subtype}`).catch((error: unknown) => this.log(`error answer not written: ${messageOf(error)}`));
    }
  }

  private async runHook(req: ControlRequestFrame): Promise<void> {
    const client = this.client!;
    const requestId = req.request_id as RequestId;
    try {
      const parsed = HookCallbackRequestSchema.safeParse(req.request);
      const hook = parsed.success ? this.hooks.get(parsed.data.callback_id) : undefined;
      if (!parsed.success || !hook) {
        this.log(`hook_callback for unknown callback ${String(req.request.callback_id)}; answering {} (no opinion)`);
        await client.respond(requestId, {});
        return;
      }
      let response: unknown;
      try {
        response = await hook(parsed.data.input, { requestId, toolUseId: parsed.data.tool_use_id ?? parsed.data.input.tool_use_id ?? null });
      } catch (error) {
        await client.respondError(requestId, `host hook failed: ${messageOf(error)}`);
        return;
      }
      await client.respond(requestId, response ?? {});
    } catch (error) {
      this.log(`hook_callback ${requestId} not answered: ${messageOf(error)}`);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // What the events mean for the host's next step

  // The question sheet's C5, M5's fix wave 1 (§Y): a ring's end that published no turn, read by the host as react reads a
  // main-lane `turn.ended`, for what is its own: an aborted end no Stop of the host's accounts for takes the hold; the
  // ringer's end; the queue's count and a Stop's phase. Its head, then the ringer, are considered at the ring's last
  // lifecycle (the queue's settling), while the ring keeps the session busy until then (M5's fix wave 2).
  private quietTurnEnded(end: QuietTurnEnd): void {
    const aborted = end.terminalReason === 'aborted_streaming' || end.terminalReason === 'aborted_tools';
    this.holdAtAbort(aborted, end.endedForMessage);
    this.ringer?.turnEnded(end.userMessageUuids, end.numTurns, aborted);
    void this.queue.onQuietTurnEnded().catch((error: unknown) => this.log(`queue's turn end not saved: ${messageOf(error)}`));
  }

  private react(events: SessionEvent[]): void {
    this.maws.observe(events); // P4-A2 (X35): every lane's, an artifact call shown as its input streams
    for (const event of events) {
      if (event.parentToolUseId !== null) continue;
      if (event.kind === 'boundary.reset') {
        this.surface.conversationReset(); // the mod client repair's U2
      } else if (event.kind === 'turn.started') {
        this.tracker.turnStarted(event.id, event.at);
        if (event.reseeded !== true) this.turnUnsure = false; // RW6: a turn the engine started after the gap
      } else if (event.kind === 'turn.ended' && !event.isEchoReceipt) {
        if (this.waited && event.userMessageUuids.includes(this.waited.uuid)) this.waited.finish(true);
        this.tracker.turnEnded(); // P5 O2 M2: the work state's turn edge
        this.lastUsedAt = new Date().toISOString(); // C12: a turn's end is use, on the host's clock like every other (the status goes out with the frame's touch)
        // The question sheet's C5, M4 (§V): an end aborted that no Stop of the host's accounts for (read before the queue
        // is given the event) and no message preempted takes the hold, as a Stop does; then the ring's end, if it is the
        // ring's turn; the ringer considers again once the queue has had the end
        const aborted = event.terminalReason === 'aborted_streaming' || event.terminalReason === 'aborted_tools';
        this.holdAtAbort(aborted, event.endedForMessage === true);
        this.ringer?.turnEnded(event.userMessageUuids, event.numTurns, aborted);
        // the queue first: while a host sequence (clear and implement) still holds the session, it releases nothing
        // P5 O16 M3: an adopted process's turn ends before its re-initialize wait for it (nothing can be written yet)
        if (this.releaseDeferred) this.deferredTurnEnds.push(event);
        else void this.queue.onTurnEnded(event).catch((error: unknown) => this.log(`queue release failed: ${messageOf(error)}`)).then(() => this.considerRing());
        if ((event.origin === 'human' || event.origin === null) && this.processState === 'ready') void this.verifyGateway();
        if (this.processState === 'ready') void this.sampleContext();
        this.clearAndImplement.turnEnded(!event.isError && event.result === 'success');
        this.maws.turnEnded(); // P3-A (M6): the turn's artifact edits become `turn` versions
      } else if (event.kind === 'command.lifecycle') {
        // A queued line can still be cancelled before it starts (queue-and-interrupt, 150 and 191).
        if (this.waited?.uuid === event.commandUuid && event.state !== 'queued') {
          const admitted = event.state === 'started' || event.state === 'completed';
          this.waited.finish(admitted);
          if (event.state !== 'started') void this.queue.onSequenceEnded().catch((error: unknown) => this.log(`queue release failed: ${messageOf(error)}`));
        }
        this.queue.onLifecycle(event);
        this.ringer?.lifecycle(event.commandUuid, event.state); // the question sheet's C5, M4: the ring's start and its ends
        this.clearAndImplement.commandLifecycle(event.commandUuid, event.state);
      }
    }
  }

  // The status's gateway: `mode` is the plan's legacy route, and on the machine route (P5 O7 M9) the legacy route the
  // engine was observed on once get_status verified it, with `route: 'machine'` from the reservation onward.
  private gatewayStatus(tracked: TrackedStatus['gateway']): EngineSessionStatus['gateway'] {
    if (this.plan.route !== 'machine') return { mode: this.plan.gateway, ...tracked };
    const mode = tracked.verified === 'routed' ? 'gateway' : tracked.verified === 'direct' ? 'direct' : this.plan.gateway;
    return { mode, ...tracked, route: 'machine' };
  }

  // "Verified routed by get_status" (Interfaces, Process table): the Session section's `Anthropic base URL` row and
  // the Environment section's `Auto mode server` row; read at startup and after each human turn's result.
  private async verifyGateway(): Promise<void> {
    const client = this.client;
    if (!client) return;
    let status: GetStatusResponse;
    try {
      status = await getStatus(client, {});
    } catch (error) {
      if (!this.frozen) this.log(`get_status failed: ${messageOf(error)}`);
      return;
    }
    if (this.processState === 'exited' || this.frozen) return; // P5 O16 M3b fix wave 1: nothing recorded once frozen
    const rows = (title: string) => status.sections.find((s) => s.title === title)?.rows ?? [];
    const baseUrl = rows('Session').find((r) => r.label === 'Anthropic base URL')?.value ?? null;
    const server = rows('Environment').find((r) => r.label === 'Auto mode server')?.value;
    // the row follows the current mode (it reads Disabled in `default`: M6 live 3.9), so it names the lane only in auto
    const autoModeServer = this.tracker.effectiveMode !== 'auto' ? this.tracker.gateway.autoModeServer : server === 'Enabled' ? 'enabled' : server === 'Disabled' ? 'disabled' : 'unknown';
    if (this.plan.route === 'machine') {
      // P5 O7 M9 (M9 "What the machine reports"): the machine route expects nothing, so nothing is a mismatch; what the
      // engine reports is named, and `verified` carries the legacy route (`routed` exactly when it is ClaudeUsage's relay)
      const verified = legacyRouteOf(baseUrl, RELAY_URL) === 'gateway' ? 'routed' : 'direct';
      const observed = observedRoute(baseUrl, rows('Session'));
      this.tracker.gateway = { ...this.tracker.gateway, baseUrl, autoModeServer, verified, route: 'machine', observed };
      this.record('meta', { event: 'status_check', baseUrl, autoModeServer, verified, observed });
      this.touch();
      return;
    }
    const expected = this.plan.env.ANTHROPIC_BASE_URL ?? RELAY_URL;
    const verified = this.plan.gateway === 'gateway' ? (baseUrl === expected ? 'routed' : 'mismatch') : baseUrl === null ? 'direct' : 'mismatch';
    const wasMismatch = this.tracker.gateway.verified === 'mismatch';
    this.tracker.gateway = { ...this.tracker.gateway, baseUrl, autoModeServer, verified };
    this.record('meta', { event: 'status_check', baseUrl, autoModeServer, verified });
    if (verified === 'mismatch' && !wasMismatch) {
      this.notice('gateway:mismatch', this.plan.gateway === 'gateway' ? `This session is not routed through ClaudeUsage: get_status reports ${baseUrl ?? 'no custom base URL'}.` : `This direct session reports a custom base URL (${baseUrl}).`);
    }
    this.touch();
  }

  // The status line's `ctx` once ready, after every turn (debt wave 3) and when the model changes: the engine's context
  // read, whose answer the normaliser turns into `context.sample` from its journal row; a failed read samples nothing and
  // the last sample stands. E11: a read a replay never recorded is logged by nothing but its journal row.
  // Ticket 619: the servers once the session is ready, before any system/init (which the engine sends with the first
  // turn): mcp_status asked once at ready. A server still pending then is said by the next init frame, reload or read
  // (a page's, the dialog's), which the status keeps too.
  // The question sheet's C5, M4: also the ringer's ask for row 2's evidence, while none is in (one read at a time).
  private async readMcpServers(): Promise<void> {
    const client = this.client;
    if (client === null || this.processState !== 'ready' || this.mcpReading) return;
    const asked = this.mcpAsked();
    this.mcpReading = true;
    try {
      this.noteMcpStatus(await mcpStatus(client, {}), asked);
    } catch (error) {
      if (!(error instanceof ControlError && error.code === 'replay_unrecorded')) this.log(`mcp_status for the session's servers failed: ${messageOf(error)}`);
    } finally {
      this.mcpReading = false;
    }
  }

  private async sampleContext(): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await getContextUsage(client, { detail: 'summary' });
    } catch (error) {
      if (!(error instanceof ControlError && error.code === 'replay_unrecorded')) this.log(`get_context_usage failed: ${messageOf(error)}`);
    }
  }

  // C3 corrective: the reconnect rows' attempt, main's retry of a silent resume (`spec.retry`) or the one attempt
  private get attempt(): { attempt: number; maxAttempts: number } {
    return { attempt: this.spec.retry?.attempt ?? 1, maxAttempts: this.spec.retry?.maxAttempts ?? 1 };
  }

  // C12: `process_exit` for the first launch of an id after its release (the process table's released ids), else `user`
  private get reconnectTrigger(): 'user' | 'process_exit' | 'host_restart' {
    return this.opts.reconnectTrigger ?? 'user';
  }

  private readyClient(): ControlClient {
    if (this.processState !== 'ready' || !this.client) throw new Error(`session ${this.spec.appSessionId} is not ready (${this.processState})`);
    return this.client;
  }

  private notice(key: string, text: string): void {
    this.record('meta', { event: 'notice', level: 'warning', key, text });
  }

  // ---------------------------------------------------------------------------------------------------------------------
  // Failure, the ladder and exit

  // Debt wave 5: a hook frame before the initialize answer (SessionStart hooks, which 2.1.283 runs before it reads
  // initialize) restarts the answer's deadline, so the hooks' own time never counts against the long class.
  private hookBeforeAnswer(frame: Frame): void {
    if (this.processState !== 'initializing' || frame.type !== 'system') return;
    if (frame.subtype !== 'hook_started' && frame.subtype !== 'hook_progress' && frame.subtype !== 'hook_response') return;
    this.hooksBeforeAnswer ??= new Set();
    if (typeof frame.hook_id === 'string') {
      if (frame.subtype === 'hook_response') this.hooksBeforeAnswer.delete(frame.hook_id);
      else this.hooksBeforeAnswer.add(frame.hook_id);
    }
    this.extendInitialize();
  }

  private extendInitialize(): void {
    if (this.hooksBeforeAnswer === null || this.initializeId === null || this.opts.adopted) return; // fix wave 1: an adopted one's wait is awaitReinitialize's
    const running = this.hooksBeforeAnswer.size > 0 ? this.hookBoundMs : 0;
    this.client?.extendDeadline(this.initializeId, running + REQUEST_TIMEOUT_MS.long, 'the last SessionStart hook frame');
  }

  // The engine wrote something: the first-output bound is met (C3 corrective).
  private heard(): void {
    if (this.silence === null) return;
    clearTimeout(this.silence);
    this.silence = null;
  }

  // A failed initialize (error response, ControlTimeout, transport error before the response): `init_failed` with the
  // stderr seen so far, then the ladder without its end_session rung; `exited { crash }` only at the real exit.
  // P5 O16 M3a fix wave 1 (D58): an adopted engine's failed re-initialize ends it the same way, its cause named.
  private initializeFailed(error: unknown): void {
    if (this.processState !== 'initializing') return; // exited before the response (handled at the exit) or stopped
    if (this.frozen) return; // P5 O16 M3b fix wave 1: frozen (the transport detached or the answer left unread): the successor's
    const code = error instanceof ControlError ? error.code : null;
    if (this.opts.adopted) this.reinitializeFailed(messageOf(error), code);
    else this.writeInitFailed(messageOf(error), code);
    void this.terminate(false);
  }

  // P5 O16 M3b (D58a): the end's own cause rides its rows (init_failed, the failed reconnect, the exit), so the
  // normaliser tells it once, at the exit, and the session service resumes it
  private reinitializeFailed(cause: string, code: string | null): void {
    const message = `re-initialize after the handover failed: ${cause}`;
    this.log(message);
    this.exitCause = { kind: HANDOVER_REINIT_FAILED, detail: message };
    this.writeInitFailed(message, code);
    this.settleAdoption(new AdoptionFailed(message, false));
  }

  private writeInitFailed(message: string, code: string | null): void {
    this.initFailed = true;
    const detail = this.stderrTail.length > 0 ? `${message}\n${this.stderrTail.join('\n')}` : message;
    const cause = this.exitCause ? { cause: this.exitCause } : {}; // P5 O16 M3b (D58a)
    this.record('meta', { event: 'init_failed', message: detail, code, ...cause });
    if (this.reconnect) this.record('meta', { event: 'reconnect', phase: 'failed', ...this.attempt, trigger: this.reconnectTrigger, reason: detail, ...cause });
  }

  // The process's one ladder (session-ladder.ts); with no process yet it answers the stop result at once.
  private terminate(endSessionFirst: boolean, graceMs?: number): Promise<StopResult> {
    if (this.frozen) return Promise.resolve(this.stopResult()); // P5 O16 M3b: the successor's process now
    return this.ladder.terminate(this.transport, endSessionFirst, graceMs);
  }

  private stopResult(): StopResult {
    return { exited: this.processState === 'exited', code: this.exitInfo?.code ?? null, signal: this.exitInfo?.signal ?? null };
  }

  // The OS reported the exit (after stdout and stderr drained): the broker counts its losses, the queue retires what the
  // process took with it (its notices journaled first), the exit row is journaled with them, and only then is the
  // process `exited` and the reservation free.
  private handleExit(exit: { code: number | null; signal: NodeJS.Signals | null }): void {
    if (this.processState === 'exited') return;
    if (this.frozen) return; // P5 O16 M3b: an exit after the freeze is the successor's to read and journal
    this.heard(); // C3 corrective: the bound ends with the process
    // A machine shutting down can signal the engine before either host. Only a fault we witnessed rules out a wake.
    if (this.stopReason === null && !this.lostHost && (exit.signal !== null ? !['SIGHUP', 'SIGINT', 'SIGTERM'].includes(exit.signal)
      : exit.code !== null && ![0, 129, 130, 143].includes(exit.code))) this.point?.stopped('fault');
    if (this.point !== null) this.storeWrite(this.point.end(), 'where the conversation stands'); // RW6: as the process left it, before the exit row closes its turn
    this.waited?.finish(false);
    // P5 O16 M3: an adopted process answered its first initialize long ago; an exit before the re-initialize is no init failure
    if (!this.handshakeDone && !this.initFailed && this.stopReason === null && !this.opts.adopted) this.writeInitFailed('the process exited before answering initialize', 'exited');
    // fix wave 1 (D58): an adopted engine gone with its re-initialize unanswered is that re-initialize's failure
    if (this.opts.adopted && this.initializeId !== null && !this.handshakeDone && !this.initFailed && this.stopReason === null) this.reinitializeFailed('the process exited before it answered', 'exited');
    const reason: ExitReason = this.stopReason ?? (this.initFailed ? 'crash' : exit.code === 0 && exit.signal === null ? 'unknown' : 'crash');
    const { lost: lostApprovals } = this.broker.processExited();
    // E1 M5 fix: a blocking ask still published is attention lost like a pending AskUserQuestion (the architect's ruling
    // 1), counted before the tool server aborts it; `lostAskCount` names the asks among them (absent when none). E1: every
    // tool call, pane and capture settles, and the async asks are cancelled before the exit row.
    const lostAsks = this.maws.processExited();
    const lost = lostApprovals + lostAsks;
    this.sideQuestions.processExited(new Date().toISOString()); // E3: no answer comes once the process is gone
    this.client?.close('the process exited');
    this.clearAndImplement.processExited();
    this.bashMode.processExited();
    this.surface.processExited(); // R2
    this.tracker.dispose();
    // A process that never became ready never loaded the queue: nothing of this launch is in it to retire.
    const queueSettled = this.handshakeDone || this.queueAdopted /* P5 O16 M3 */ ? this.queue.onProcessExited(reason) : Promise.resolve();
    queueSettled.catch((error: unknown) => this.log(`queue not settled at exit: ${messageOf(error)}`));
    const release = reason === 'budget' ? this.release : null; // C12
    try {
      this.record('meta', { event: 'exit', code: exit.code, signal: exit.signal, reason, lostAttentionCount: lost, ...(lostAsks > 0 ? { lostAskCount: lostAsks } : {}), peakTreeRssKiB: this.tracker.peakTreeRssKiB, budget: release /* C12 */, ...(this.exitCause && { cause: this.exitCause }) /* P5 O16 M3b */ });
    } catch (error) {
      this.log(`exit not journaled: ${messageOf(error)}`);
    }
    this.exitInfo = { code: exit.code, signal: exit.signal, reason, at: new Date().toISOString(), release, ...(this.exitCause && { cause: this.exitCause }) /* P5 O16 M3b */ };
    this.settleAdoption(new AdoptionFailed(`the adopted process exited (${reason}) before it was ready`, false)); // fix wave 1: no-op once ready
    if (this.observed && !this.hidden) this.storeWrite(this.observed.flush(true), 'observed facts'); // P2-A: issued before the exited status; ticket 851: never a prestart's
    this.settleSpawn(); // ticket 851, M2
    this.setProcess('exited');
    this.journalClosed = true;
    this.hostMap?.close(); // P5 O16 M2
    if (this.transport === null) this.opts.unspawned?.(); // P5 O16 M2: a session host that never launched is released
    void this.journal.close().catch((error: unknown) => this.log(`journal not closed: ${messageOf(error)}`));
    const summary: ExitSummary = { code: exit.code, signal: exit.signal, reason, lostAttentionCount: lost };
    // `exited` (and so `stop()`) settles once the exit's store writes have landed, so an archive's `forget` is the last
    // write and nothing recreates the state file after it (fix-wave follow-up)
    void (async () => {
      await queueSettled.catch(() => {});
      await this.queue.settled();
      while (this.storeWrites.size > 0) await Promise.allSettled([...this.storeWrites]);
      this.resolveExited(summary);
      this.emit('exited', summary);
    })();
  }

  // A store write the exit waits for (grants, the launch spec); a failure is logged, never thrown.
  private storeWrite(write: Promise<void>, what: string): void {
    const tracked = write.catch((error: unknown) => this.log(`${what} not saved: ${messageOf(error)}`));
    this.storeWrites.add(tracked);
    void tracked.then(() => this.storeWrites.delete(tracked));
  }

  // ---------------------------------------------------------------------------------------------------------------------

  private setProcess(state: ProcessState): void {
    if (this.processState === state || this.processState === 'exited') return;
    this.processState = state;
    if (state === 'exiting' || state === 'exited') this.broker.seal(); // board ticket 1120: no hold outlives the shutdown's start
    if (state === 'exited') this.endRinger(); // the question sheet's C5, M4: the ringer ends with the process
    this.touch();
    if (state === 'ready') this.considerRing(); // the question sheet's C5, M4: the process became ready
  }

  // The question sheet's C5, M4: the process exited or was let go for a successor: nothing more is written, and the
  // host's table tells this ringer nothing more
  private endRinger(): void {
    if (this.ringer === null) return;
    this.ringer.end();
    this.opts.sheet?.detach(this.spec.appSessionId, this.ringer);
  }

  // C7 start: the catalogue's publication (C7 execution document, Interfaces "Catalogue protocol"): after the tracker took
  // the initialize response or a system frame, the whole catalogue goes out once per revision it moved to; an identical
  // frame moves nothing (the tracker's rule), so nothing is published for it. The journal is never re-parsed.
  private publishCatalog(): void {
    const catalog = timed('catalogue.clone', () => this.tracker.catalog()); // perf-under-load M0
    if (catalog.revision === this.publishedCatalogRevision) return;
    this.publishedCatalogRevision = catalog.revision;
    this.emit('catalog', catalog);
  }
  // C7 end

  // RW6 (X4): nothing runs here and nothing waits to enter the conversation, as this host knows it
  private noteConversation(): void {
    if (this.point === null || this.hidden || !this.handshakeDone) return;
    const { engineState, activity } = this.tracker;
    // The journal fold restores unanswered controls too. A rewind changes the branch only at its answer.
    const rest = this.maws.pending === 0 && ![...this.normalizer.state.outbound.values()].some((request) => request.subtype === 'rewind_conversation')
      && !this.queue.ringWaits() && !this.bashMode.hasPending && !this.clearAndImplement.holding && !this.turnUnsure && !this.stopOwns() && this.broker.live === 0
      && this.tracker.heldPeerMessages.length === 0 && activity === null && engineState !== 'running' && engineState !== 'requires_action';
    this.point.note(this.normalizer.state.sessionId ?? this.plan.sessionId, rest);
  }

  // The engine writes its transcript under the directory it started in
  private transcriptPath(engineSessionId: string): string {
    const real = (cwd: string): string => {
      try {
        return realpathSync(cwd);
      } catch {
        return cwd; // the directory is gone: its name is the slug's
      }
    };
    return join(resolveStorePaths(this.plan.env).projects, slugOf(real(this.plan.cwd)), `${engineSessionId}.jsonl`);
  }

  // Emits `status` when anything but the event counter changed.
  private touch(): void {
    this.checkDrained(); // P5 O16 M3b: a call's retirement reaches the drain through here
    // P5 O16 M3c fix wave 2 (D63): told apart from the status, which counts a call only until its tool returns
    const delivery = `${this.inFlightThroughDelivery()}:${this.deliveringTool() ?? ''}`;
    if (delivery !== this.lastDelivery) {
      this.lastDelivery = delivery;
      this.emit('delivery', undefined);
    }
    if (this.folding) return; // P5 O16 M3: the fold tells nothing; the adoption's first status follows it
    if (this.processState === 'ready' || this.processState === 'exiting') this.noteConversation(); // RW6: before the status that shows it
    let status!: EngineSessionStatus;
    const signature = timed('status.sign', () => JSON.stringify({ ...(status = this.status()), lastEventSeq: 0 })); // perf-under-load M0
    if (signature === this.lastStatusSignature) return;
    if (probing()) countStatusOut(this.spec.appSessionId, this.lastStatusSignature, signature); // perf-under-load M0
    this.lastStatusSignature = signature;
    this.emit('status', status);
  }

  private emit<K extends keyof Listeners>(name: K, payload: Parameters<Listeners[K]>[0]): void {
    for (const listener of this.listeners[name]) {
      try {
        (listener as (p: typeof payload) => void)(payload);
      } catch (error) {
        this.log(`${name} listener failed: ${messageOf(error)}`);
      }
    }
  }
}

// The session's journal refused a row while live (disk full, …); the message is the journal's own.
class JournalWriteFailed extends Error {
  constructor(cause: unknown) {
    super(messageOf(cause), { cause });
    this.name = 'JournalWriteFailed';
  }
}

const NO_SERVERS: ReadonlySet<string> = new Set(); // C12

// RW1/RW6: a bound Stop's refusal, no interrupt written; main words it as unconfirmed, never as a turn that
// ended, since some refusals here are only a turn this host cannot vouch for, and its message is never shown
function staleStop(message: string): HostCommandError {
  return new HostCommandError({ code: 'internal', message, issues: { refusal: STALE_STOP } });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// P5 O7 M9 (M9 "What the machine reports"; Interfaces §U): what a machine-route session's get_status reports, named:
// ClaudeUsage when the base URL is this machine's relay, the Anthropic login (its `Login` and `Organization` rows) when
// there is none, else the host the base URL names.
function observedRoute(baseUrl: string | null, session: readonly { label?: string; value: string }[]): ObservedRoute {
  if (baseUrl === RELAY_URL) return { kind: 'claudeusage', baseUrl };
  if (baseUrl !== null) return { kind: 'host', baseUrl };
  const login = session.find((row) => row.label === 'Login')?.value;
  const organization = session.find((row) => row.label === 'Organization')?.value;
  return { kind: 'login', baseUrl: null, ...(login !== undefined && { login }), ...(organization !== undefined && { organization }) };
}

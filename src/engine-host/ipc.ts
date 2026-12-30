// The engine host's X2 surface (C3 execution document, Interfaces "X2 — commands and events", M5): one handler per
// `session.*` and `engine.*` command the engine host owns, each in one of the three deadline shapes of "Deadlines and
// operations" (DEADLINE_SHAPES), so nothing the renderer awaits can outlive the bridge's 10 s router timeout:
// immediate (answered from host state or at a flushed write), bounded (control round trips under one 8 s budget; a
// ControlTimeout answers the typed `timeout` HostCommandError), and operations (a receipt now, `session.operation`
// later, through the OperationTable). Each live launch's events, statuses, queue and broker items leave through its
// SessionStream. A command naming an `appSessionId` with no session answers the typed `internal` error.
import { realpath, stat } from 'node:fs/promises';
import { workspaceDirectoriesOf } from '@shared/sessions/directories';
import { randomUUID } from 'node:crypto';
import type { AgentId, AppSessionId, EventId, MessageUuid, RequestId } from '@shared/graph/ids';
import { AUTO_MODE_REFUSAL_CODES, type AutoModeRefusalCode } from '@shared/graph/enums';
import { assertSafeAppSessionId } from '@shared/engine/app-session-id';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { canYield } from '@shared/engine/status'; // W7
import { SendContentSchema, type QueueState, type QueueEntry, type SessionStateStore } from '@shared/engine/session-state-store';
import type { RelayHealth } from '@shared/engine/relay-health';
import { HostCommandError, type HostEmit, type HostOn } from '@shared/host/runtime';
import { OpLedger } from '@shared/host/op-ledger'; // P5 O10 M7
import type { HandlerContext } from '@shared/ipc/client'; // P5 O10 M7
import { captureShellEnvironment, shellEnvironment, SHELL_CAPTURE_GRACE_MS, SHELL_CAPTURE_TIMEOUT_MS } from '@shared/host/shell-env';
import type { CommandInput, CommandName, CommandOutput } from '@shared/ipc/schema';
import type { C3_ENGINE_COMMANDS } from '@shared/ipc/schema/engine';
import type { SessionEvent } from '@shared/graph/events'; // UX wave, ticket 777
import { utf8Length } from '@shared/graph/history-window'; // UX wave, ticket 777
import type { C3_SESSION_COMMANDS, R2_SESSION_COMMANDS, EventsSnapshot } from '@shared/ipc/schema/session';
import type { PresentedStop } from '@shared/ipc/schema/session'; // RW1
import { notAskedMessage, RENDER_SITE_ONLY, SURFACE_CLIENT_ID, type ClientAddress } from '@shared/engine/surface'; // R2
import { binaryInfoOf, createBinaryProbe, PROBE_BOUND_MS, type BinaryCheck } from './binary-info';
import { withEffectiveWindows } from './context-window';
import { TESTED_ENGINE_VERSION } from './engine-compat'; // W13
import * as controls from './controls';
import { tellAgent } from './tell'; // the direct tell
import { createAdopter, createLauncher, type LauncherDeps } from './launcher';
import type { RosterEntry } from './holder/roster'; // P5 O16 M3
import type { Gate } from './holder/gate'; // O16 M5
import { stopUnresolved, UNRESOLVED_STOP } from './holder/stop-held'; // P5 O16 wave 1 verification
import { registerOps } from './ops'; // P5 O10 M7
import { pendingCounts } from './pending-counts'; // P5 O10
import { SUPERVISOR_FILES } from './supervisor-files'; // P5 O10 M7
import { LaunchSpecConflict, mergeFlagSettings, RELAY_URL, type LaunchPlan } from './launch';
// C11 start
import { setBinaryConfig } from './launch';
// C11 end
import { memoryAppend, MemoryAppendBudgetSpent } from './memory-append';
import { OperationTable } from './operations';
import { ProcessTable } from './process-table';
import { SheetOwed } from './sheet-ring'; // the question sheet's C5, M4
import { QueueEntryError } from './queue';
import { cachedRelay as cachedRelayHealth, checkRelay as checkRelayHealth, RELAY_HEALTH_TIMEOUT_MS } from './relay-health';
import { rewind, rewindFiles } from './rewind';
import { ControlError, ControlTimeout, type ControlClient } from './rpc';
import type { EngineSession } from './session';
import { SessionStream } from './session-stream';
import { count } from '@shared/perf/counters';
import { IndexStoreEraseError } from './store/index-store';
import { FileSessionStateStore } from './store/file-session-state-store';
import { queueTransaction } from './store/queue-transaction';
import { MAX_LINE_CHARS, spawnEngine, type EngineTransport } from './transport';
import { renderAnswerOf, rosterOf, textRunsOf } from './surface-wire'; // R2
// C4 start
import { agentSlice, SEAM_READING, UNKNOWN_CURSOR, type HistoryPage, type HistoryRequest } from './fs/follow'; // perf-under-load M12's review: SEAM_READING, UNKNOWN_CURSOR
import { messageHeld } from './fs/history-answer';
// C4 end
// E1 start
import type { commands as MawsCommands } from '@shared/ipc/schema/maws';
import { AskAnswerMismatch } from './tool-server/ask';
// E1 end
// E3 start
import type { commands as SideCommands } from '@shared/ipc/schema/side';
import type { commands as HostCommands } from '@shared/ipc/schema/host'; // E11
// E3 end
// C10 start
import { isGatewayModel, type ModelCatalogue } from '@shared/sessions/models';
import { catalogueKey, effectiveBaseUrl, ModelsCache, modelsKey, type SettingsFiles } from './models-cache';
import { legacyRouteOf } from '@shared/engine/route'; // P5 O7 M9
// C10 end
// E8 start
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ReloadPluginsResponse } from '@shared/wire/control';
import { availableOf, installedOf, listing, marketplacesOf, optionsOf, nameCheckOutcome /* UX wave U11g */ } from './plugins/cli-result';
import { PluginsRunner, SHUTDOWN_KILL_GRACE_MS, type Timers } from './plugins/runner';
import { optionsLine, READ_LINES } from '@shared/plugins/cli';
// E8 end
// P2-C start (2026-10-09)
import { journalDir } from './launcher';
import { promptHistory } from './prompt-history';
// P2-C end
// P2-B start (2026-10-09)
import { pluginRowsOf } from './plugins/cli-result';
import { LastListings, manifestsFor, marketplaceManifestFor } from './plugins/listings';
import { directoryProvenance } from './plugins/directory-provenance';
// P2-B end
// P2-A start (2026-10-09; X17)
import { ObservedFactsService } from './observed-facts';
import { FileObservedFactsStore, type ObservedFactsStore } from './store/observed-facts-store';
import type { ArtifactStore } from './documents/store'; // P3-A (M6)
import type { DatasetRefreshRequests } from './connectors/dataset-requests'; // E3
// P2-A end
import { rendererMcpStatus } from './mcp-status'; // P3-H
import { PrestartHost } from './prestart-host'; // ticket 851, M2
import { releaseGate, type ReleaseTarget } from './release-gate'; // MAWS #974
import { locateReleaseCli, releaseHome } from '../services/sheet/release'; // MAWS #974; MAWS #1131: releaseHome
import { adoptedSminosHome, type AdoptedEngine } from './adopted-home'; // MAWS #1131
import { startReleaseEnder } from '../services/sessions/release-end'; // MAWS #974: an archive's end of a late mark
import { claudeConfigDir } from '@shared/engine/config-dir'; // MAWS #974
import type { Stage } from './prestart'; // ticket 851, M2
import { FIRST_ANSWER_BYTES, marksApart, OPENING_MAX_BYTES } from '@shared/graph/light-event'; // RW5
import { eventUtf8Bytes } from '@shared/graph/history-window'; // ticket 851, M2: the kept events count toward the stage
import { readCustomizationInventory, registerCustomizationInventory } from './customization/inventory'; // UX2-K; UX wave U11g: the name check's read
import { registerApply } from './customization/apply'; // RW10 G11
import { registerLook, type LookDeps } from './customization/look'; // RW10 G11

export type DeadlineShape = 'immediate' | 'bounded' | 'operation';
type C3Command = (typeof C3_SESSION_COMMANDS)[number] | (typeof C3_ENGINE_COMMANDS)[number];

// Interfaces "Deadlines and operations", command by command.
export const DEADLINE_SHAPES: Record<C3Command, DeadlineShape> = {
  'engine.binaryInfo': 'immediate', 'engine.relayHealth': 'immediate', 'engine.sessions': 'immediate', 'engine.shutdown': 'bounded',
  'session.launch': 'immediate', 'session.status': 'immediate', 'session.events': 'immediate', 'session.opening': 'immediate', 'session.earlier': 'immediate', 'session.tally': 'immediate', 'session.content': 'immediate', 'session.recentContent': 'immediate' /* RW5 */, 'session.stop': 'bounded', 'session.pendingRequest': 'immediate', 'session.catalog': 'immediate',
  'session.send': 'immediate', 'session.steer': 'immediate', 'session.queue.list': 'immediate', 'session.queue.edit': 'immediate', 'session.queue.remove': 'immediate',
  'session.queue.promote': 'immediate', 'session.queue.hold': 'bounded' /* W1 */, 'session.queue.setPaused': 'immediate', 'session.interrupt': 'bounded', 'session.answer': 'immediate', 'session.bash': 'immediate',
  'session.memoryAppend': 'bounded', 'session.setPermissionMode': 'bounded', 'session.setModel': 'bounded', 'session.setEffort': 'bounded', 'session.setThinking': 'bounded',
  'session.applyDirectory': 'bounded', 'session.applyFlagSettings': 'bounded', 'session.stopTask': 'bounded', 'session.rewind': 'bounded', 'session.rewindFiles': 'bounded', 'session.setCwd': 'bounded',
  'session.renameSession': 'bounded',
  'session.generateTitle': 'operation', 'session.reloadPlugins': 'operation', 'session.mcpReconnect': 'operation', 'session.mcpToggle': 'operation', 'session.sideQuestion': 'operation',
  'session.getUsage': 'bounded', 'session.getContextUsage': 'bounded', 'session.getSettings': 'bounded', 'session.listPermissionRules': 'bounded', 'session.getHooksListing': 'bounded',
  'session.getMemoryDialog': 'bounded', 'session.getSkillsDialog': 'bounded', 'session.getSandboxDialog': 'bounded', 'session.getWorkspaceDiff': 'bounded',
  'session.exportConversation': 'bounded', 'session.getStatus': 'bounded', 'session.mcpStatus': 'bounded', 'session.listModels': 'bounded', 'session.getSessionCost': 'bounded',
  'session.getBinaryVersion': 'bounded',
  'session.mcpAuthenticate': 'bounded', 'session.mcpOAuthCallback': 'bounded', // P4-AGG M4
};

// C10 start: C10's engine-host commands (C10 execution document, X2 additions); each handler names its deadline shape
type C10Command = 'engine.models' | 'session.forget';
// C10 end
// R2: the remote surface's commands, bounded except `session.ui.answer` (immediate)
type R2Command = (typeof R2_SESSION_COMMANDS)[number];
export const R2_DEADLINE_SHAPES: Record<R2Command, DeadlineShape> = {
  'session.ui.render': 'bounded', 'session.ui.press': 'bounded', 'session.ui.input': 'bounded', 'session.ui.select': 'bounded', 'session.ui.focus': 'bounded',
  'session.ui.scroll': 'bounded', 'session.ui.panes': 'bounded', 'session.ui.paneShow': 'bounded', 'session.ui.paneFocus': 'bounded', 'session.ui.close': 'bounded',
  'session.ui.promptEdit': 'bounded', 'session.ui.answer': 'immediate',
  'session.ui.renderSite': 'bounded', // UX wave U2b: as session.ui.render
  // the mod client repair's U2: the first three touch the host's own memory, or one flushed write
  'session.ui.held': 'immediate', 'session.ui.claimNotification': 'immediate', 'session.ui.reply': 'immediate',
  'session.ui.draftEdit': 'bounded', 'session.ui.clientModule': 'bounded', 'session.ui.clientPress': 'bounded', 'session.ui.clientMessage': 'bounded', 'session.ui.clientFault': 'bounded',
};
// The UX wave, U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, Interfaces §E): the sites
// `session.ui.renderSite` asks, which the wire's closed set of `session.ui.render` does not name. The host checks a
// component against this list where the ask runs; anything else is refused before it reaches the engine.
export const RENDER_SITE_COMPONENTS: readonly string[] = RENDER_SITE_ONLY;

// E1: the `maws` tool server's commands (P1 ledger §5), answered from the host's table or at the answer's flushed write
type MawsCommand = keyof typeof MawsCommands;
// E3: the side-question log's commands (P1 ledger §5), each answered from the host's log at once
type SideHostCommand = { [N in keyof typeof SideCommands]: (typeof SideCommands)[N]['owner'] extends 'engine-host' ? N : never }[keyof typeof SideCommands];
// E11: the supervisor's own commands (E10; registered by Supervision.register): three answer at once, `host.stopAll` is
// engine.shutdown's body (the ladder's cap and the plugin runner's kill), bounded as engine.shutdown is
type HostHostCommand = { [N in keyof typeof HostCommands]: (typeof HostCommands)[N]['owner'] extends 'engine-host' ? N : never }[keyof typeof HostCommands];
// P5 O10 M7: `host.op` runs a session command as its own deadline allows (session.interrupt's is bounded), and
// `host.opQuery` reads the ledger at once; both registered by registerEngineIpc (ops.ts), not Supervision. P5 O3-D:
// `host.attachment` sets the app's presence at once (declared at M1, served from M3)
export const HOST_DEADLINE_SHAPES: Record<HostHostCommand, DeadlineShape> = { 'host.supervisorStatus': 'immediate', 'host.configure': 'immediate', 'host.stopAll': 'bounded', 'host.exitWhenIdle': 'immediate', 'host.interest': 'immediate' /* P5 O2 M2 */, 'host.op': 'bounded', 'host.artifactOp': 'bounded' /* P5 O7 M5a */, 'host.opQuery': 'immediate', 'host.attachment': 'immediate' /* P5 O3-D */, 'host.handover': 'bounded' /* P5 O16 M3b: its graceMs */, 'host.browserWork': 'immediate' /* P5 O17 */ };

// The longest wait before a live launch spawns: its three checks run in parallel, each under its own bound (W13: the
// binary probe's covers a PATH lookup that waits for the capture before `--version`).
export const PRE_SPAWN_BOUND_MS = Math.max(SHELL_CAPTURE_TIMEOUT_MS + SHELL_CAPTURE_GRACE_MS, PROBE_BOUND_MS, RELAY_HEALTH_TIMEOUT_MS);
const BOUNDED_BUDGET_S = 8;

export interface EngineIpcDeps {
  buildId?: string; // the entry file's build, absent in scripted hosts
  userData: string;
  replayEnabled: boolean; // MAWS_ENGINE_REPLAY === '1'
  replayRowMs?: number; // E10: MAWS_E2E_REPLAY_ROW_MS under MAWS_E2E=1, the pace of a replay's `in` rows (default 0, at once)
  replayTranscripts?: string | null; // P3-F L242: the scratch store's projects a replay seeds transcripts into (./replay-transcript.ts)
  cwd?: string; // resolves relative replay paths and the prelude; default process.cwd()
  store?: SessionStateStore; // default FileSessionStateStore(userData), the P0 store
  table?: ProcessTable;
  sheetOwed?: SheetOwed; // the question sheet's C5, M4: default, one over `store` (tests share one between two hosts)
  ringSize?: number;
  batchMs?: number;
  appVersion?: string;
  binaryProbe?: () => Promise<BinaryCheck>;
  checkRelay?: (force: boolean) => Promise<RelayHealth>;
  cachedRelay?: () => RelayHealth | null; // ticket 851 (the xhigh panel): the relay's last check while fresh, never a probe
  captureEnv?: () => Promise<Record<string, string>>;
  systemRoot?: string; // P5 O7 M9: the managed settings' root for the machine route's resolution (tests' seam; absent, `/`)
  spawn?: (plan: LaunchPlan) => EngineTransport;
  log?: (message: string) => void;
  // C4 start: the history of an app session with no stream in this host, from its transcript on disk (C4's
  // FsService.eventsSnapshot, which starts following it); absent, such a session is unknown here as before. A window
  // of it (follow.ts `snapshot`); `quiet`: the session's live process writes the transcript, read for older pages only.
  diskEvents?: (appSessionId: AppSessionId, request: HistoryRequest, quiet: boolean) => Promise<HistoryPage>;
  // UX wave, ticket 777: the cursor before a launch's seam in the session's transcript (FsService.historySeam), given the
  // launch's message uuids in order; null when the transcript holds nothing before it; perf-under-load M12's review:
  // SEAM_READING while the transcript is still being read. Absent, a live answer has none.
  diskSeam?: (appSessionId: AppSessionId, journal: () => Promise<readonly MessageUuid[] | null>, page?: 'first' | 'older') => Promise<EventId | null>; // page: perf-under-load M12's probe
  // perf-under-load M12's confirming review: the transcript the session is bound to now (FsService.transcriptOf), which a
  // still-reading cursor names. Absent, no transcript is named, and a rebind is not seen.
  diskTranscript?: (appSessionId: AppSessionId) => string | null;
  // Whether the transcript's history before a cursor of `diskEvents` or `diskSeam` holds a message to the person
  // (FsService.messageBefore): the answer's `olderMessage`. Absent, no answer says so.
  diskMessageBefore?: (appSessionId: AppSessionId, cursor: EventId) => boolean;
  // C4 end
  // W7: whether a foreign process holds the app session's engine session now, or held it at or after `since` (C4's
  // registry); absent, never
  heldElsewhere?: (appSessionId: AppSessionId, since: string | null) => boolean;
  pluginsTimers?: Timers; // E8: the plugin runner's timers (its settle, its CLI ceiling); default the real ones
  onConnect?: (hook: () => void) => void; // E10: the runtime's connect hooks, where the connect burst registers
  hasClient?: () => boolean; // E10: the runtime's, whether a client is connected and ready (the stream's refused batch)
  appAttached?: () => boolean; // P5 O3-D M3: the app's presence (the runtime's AppPresence), the bridges' gate; absent, always
  rendersAnswered?: () => boolean; // P5 O5 M4: the capture and export bridges' gate (attachment.ts's answersRenders); absent, appAttached
  observedStore?: ObservedFactsStore; // P2-A (X17): default the file beside each state file under userData
  afterShutdown?: () => void; // P3-A: runs at the end of engine.shutdown's body (closes the artifact store)
  // P3-HD M2: started with the sessions' stop and awaited with it, so route D's owned MCP processes are gone (within their
  // pool's own bound, beside the sessions' ladder rather than after it) before engine.shutdown answers
  duringShutdown?: () => Promise<void>;
  purgeAppSession?: (id: AppSessionId) => Promise<void>; // SB-15: transcript checkpoints, by owner and binding
  artifacts?: () => ArtifactStore | null; // P3-A (M6): the artifact store each session's tools write through
  // P5 O7 M5a: host.artifactOp's lookup, the host's artifact writes wherever it registered them (ops.ts' keepArtifactWrites);
  // absent, it finds none and refuses every write `unavailable`
  artifactWrite?: (name: string) => ((input: unknown, ctx: HandlerContext) => Promise<unknown>) | undefined;
  datasetRefresh?: DatasetRefreshRequests; // E3: the host's registry of agents' dataset refreshes (absent: none is ever pending)
  gate?: Gate; // O16 M5: the engine host's gate, the table's rows' observers (absent: none is ever seen)
  holder?: LauncherDeps['holder']; // P5 O16 M2: the session hosts of the detached and daemon shapes (index.ts); absent, the direct spawn
}

export interface EngineIpc {
  table: ProcessTable;
  plugins: PluginsRunner; // E8
  setup: ReturnType<typeof registerApply>;
  // E10: engine.shutdown's body (every live row's ladder, and the plugin runner stopped), shared with the detached
  // entry's exit order and host.stopAll; closes the table's and the runner's admission for good
  // P5 O16 M3b: `detach` detaches the rows under a session host instead (the detached exit order's, but a stop-all's)
  shutdown(graceMs: number, mode?: 'stop' | 'detach'): Promise<{ stopped: number; forced: number }>;
  adopt(entry: RosterEntry): Promise<AppSessionId | null>; // P5 O16 M3: the launcher's adoption of a running session host; null: released, it held no engine
}

const unknownSession = (id: string) => new HostCommandError({ code: 'internal', message: `unknown session ${id}` });

// P5 O16 M4 ("Stream redelivery"): the longest a stream's read of a session held for adoption waits for its row
// (ProcessTable.adoptionSettled). The hold becomes the row after the adopter's spec read, its environment capture and
// the session host's attach (launcher.ts `createAdopter`), never after the re-initialize. The capture is the host's
// one login-shell capture (@shared/host/shell-env), which may take SHELL_CAPTURE_TIMEOUT_MS + SHELL_CAPTURE_GRACE_MS
// (5.25 s) before its fallback; the adoption cannot do without it (the launch's values were never recorded, only their
// keys, so the plan is rebuilt from this host's capture), nor reserve before it (the row's session is built from that
// plan and the attached transport). So the bound covers that capture with 2.75 s for the rest, and stays 2 s under the
// forwarded request's deadline (REQUEST_TIMEOUT_MS, 10 s, @shared/host/host-supervisor) for the rest of a stream's
// opening, its parts and first page. A reserve later than the bound (a slow capture and a slow attach together) gets
// the answer it got before the wait (`unknown session`), which is safe: it is the answer every reader already handles,
// and holding the read longer would only turn it into the caller's own timeout, which says less.
export const ADOPTION_READ_WAIT_MS = 8_000;

// A bounded handler: the host's own deadline reaches the renderer as `timeout`, never as the router's; so does a
// `#` append refused because its budget ran out before the write (M5 review).
async function bounded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ControlTimeout) throw new HostCommandError({ code: 'timeout', message: `${error.subtype} unanswered after ${BOUNDED_BUDGET_S} s` });
    if (error instanceof MemoryAppendBudgetSpent) throw new HostCommandError({ code: 'timeout', message: error.message });
    throw error;
  }
}

const isRefusal = (code: string | null): code is AutoModeRefusalCode => code !== null && (AUTO_MODE_REFUSAL_CODES as readonly string[]).includes(code);

export function registerEngineIpc(hostOn: HostOn, emit: HostEmit, deps: EngineIpcDeps): EngineIpc {
  // P5 O10 M7: every handler registered here is kept, so `host.op` runs a remote action through the host's own table
  const own = new Map<string, (input: unknown, ctx: HandlerContext) => Promise<unknown>>();
  const on: HostOn = (name, handler) => {
    own.set(name, handler as (input: unknown, ctx: HandlerContext) => Promise<unknown>);
    hostOn(name, handler);
  };
  const log = deps.log ?? ((message: string) => console.warn(`[engine-host] ${message}`));
  // MAWS #974: a release asks sminos first (release-gate.ts), the command found afresh at each ask wherever the row's
  // engine could have loaded sminos, under the login shell's environment and the home that engine registered in; and an archive that met a mark in flight ends
  // it once the mark lands (process-table.ts `retired`), on the spine's ladder (sessions/release-end.ts), kept in memory
  const locateFor = async ({ roots, cwd, home }: { roots: readonly string[] | null; cwd: string | null; home: string | null }) => {
    const shell = await (deps.captureEnv ?? (() => captureShellEnvironment()))();
    return locateReleaseCli({ env: process.env, shell, configHome: claudeConfigDir(shell, shell.HOME || homedir()), roots, cwd, home });
  };
  const releaseAsk = releaseGate({ locate: (target) => locateFor({ roots: target.sminosRoots, cwd: target.cwd, home: target.home }) });
  // MAWS #1131: an adopted engine whose launch names no sminos home is proven to be in the home MAWS uses, the one an
  // ask that names no home resolves to (locateReleaseCli), by its engine's sminos bridge record there (adopted-home.ts)
  const adoptedHome = async (engine: AdoptedEngine) => adoptedSminosHome(engine, releaseHome(process.env, await (deps.captureEnv ?? (() => captureShellEnvironment()))()));
  const lateEnds = startReleaseEnder({ locate: (target) => locateFor({ roots: target.roots ?? null, cwd: target.cwd, home: target.home ?? null }), log: (line) => log(line) });
  const releaseEnd = (target: ReleaseTarget) => {
    if (target.engineSessionId !== null) lateEnds.end({ session: target.engineSessionId, cwd: target.cwd, roots: target.sminosRoots, home: target.home });
  };
  const table = deps.table ?? new ProcessTable({ gate: deps.gate, releaseAsk, releaseEnd, adoptedHome }); // O16 M5: the gate; MAWS #974: sminos's; MAWS #1131
  const store = deps.store ?? new FileSessionStateStore(deps.userData);
  // the question sheet's C5, M4 (§V): the table of what each session's sheet shows owed, and the Stops' holds, one for
  // the engine host beside the process table; each launch's and adoption's ringer reads it
  const sheetOwed = deps.sheetOwed ?? new SheetOwed({ store, log: (line) => log(line) });
  const streams = new Map<AppSessionId, SessionStream>();
  const specs = new Map<AppSessionId, LaunchSpec>();
  const operations = new OperationTable((event) => {
    // E8 (D-13): a successful reload_plugins answer is the session's plugins now, published before its completion
    if (event.command === 'session.reloadPlugins' && event.outcome.ok && event.outcome.value !== null) table.get(event.appSessionId)?.noteReload(event.outcome.value as ReloadPluginsResponse);
    // E3: a side question's completion settles its log entry before it goes out, so a window that lists on the event reads it
    if (event.command === 'session.sideQuestion') table.get(event.appSessionId)?.sideQuestions.settle(event.opId, event.outcome, new Date().toISOString());
    emit('session.operation', event);
  });
  const relayCheck = deps.checkRelay ?? ((force: boolean) => checkRelayHealth(RELAY_URL, undefined, { force }));
  const relayCached = deps.cachedRelay ?? (() => cachedRelayHealth(RELAY_URL)); // ticket 851 (the xhigh panel, scalpel-3 finding 5)
  const captureEnv = deps.captureEnv ?? (() => captureShellEnvironment());
  const binaryProbe = deps.binaryProbe ?? createBinaryProbe({ captureEnv, ...(deps.captureEnv === undefined && { shellAnswered: () => shellEnvironment().answered() }) }); // W13: the installed binary, per call
  // E8 start: the engine's plugin CLI, run by the binary a launch would run under the captured environment; after a
  // successful mutation it reloads every ready session, applying each answer to that session's status (D-4, D-13)
  const plugins = new PluginsRunner({
    binary: binaryProbe,
    captureEnv,
    timers: deps.pluginsTimers,
    emit: (event) => emit('plugins.operation', event),
    changed: () => emit('plugins.changed', {}),
    reloadTargets: () =>
      [...specs].flatMap(([id, spec]) => {
        const session = table.get(id);
        const client = session?.control;
        if (!session || session.lifecycle !== 'ready' || !client) return [];
        const reload = async () => {
          const answer = await controls.reloadPlugins(client, {});
          session.noteReload(answer);
          return answer;
        };
        return [{ id, directory: spec.cwd, reload }];
      }),
  });
  // E8 end
  // P2-B start (2026-10-09): the host's own last plugin and marketplace listings per cwd (P2-B §5.5's admission)
  const listings = new LastListings();
  const listPlugins = async (cwd: string, until?: AbortSignal) => listing(await plugins.read(READ_LINES.installed, cwd, until), pluginRowsOf);
  const listMarketplaces = async (cwd: string, until?: AbortSignal) => listing(await plugins.read(READ_LINES.marketplaces, cwd, until), marketplacesOf);
  // P2-B end
  // C10 start: the model catalogue, updated from every initialize response and every list_models answer, each under
  // its launch's key (binary version and route: debt wave 3; and the model environment its settings set: debt wave 5)
  const models = new ModelsCache(deps.userData, { warn: log });
  const modelsLoaded = models.load();
  const modelKeys = new Map<AppSessionId, Promise<string>>();
  const modelWrites = new Set<Promise<void>>(); // lists on their way to the file, which `shutdown` waits out
  const keepModels = (key: Promise<string>, list: readonly unknown[]) => {
    const write = Promise.all([key, modelsLoaded]).then(([resolved]) => models.update(resolved, list)).finally(() => modelWrites.delete(write));
    modelWrites.add(write);
  };
  const updateModels = (id: AppSessionId, list: readonly unknown[]) => {
    const key = modelKeys.get(id);
    if (key !== undefined) keepModels(key, list);
  };
  // C10 end
  // P2-A (X17): the observed facts, written by each launch's recorder and recovered from the journal on a read
  const observed = new ObservedFactsService({ store: deps.observedStore ?? new FileObservedFactsStore(deps.userData), journalRoot: join(deps.userData, 'engine-host', 'journal'), log });

  // Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-3): a prestart's hidden row has no stream,
  // spec or model key here until its adopt reveals it: its events are kept (within its stage's ceiling; a toast and a
  // surface ask dropped, D2), the latest model list kept, and every other per-row emission read from the session at the
  // reveal (`publishHidden`), which opens its stream and publishes that snapshot once.
  interface HiddenWire { plan: LaunchPlan; spec: LaunchSpec; stage: Stage; kept: SessionEvent[]; models: unknown[] | null; stream: SessionStream | null }
  const hiddenWires = new Map<EngineSession, HiddenWire>();
  // perf-under-load M12's still-reading cursors, by session (`session.events` below): what the first page held until the
  // seam is placed, then the seam, so the cursor names the same page whenever it is asked
  type Reading = { launchId: string; transcript: string | null; held: readonly MessageUuid[]; complete: boolean };
  const readings = new Map<AppSessionId, Map<string, Reading>>();
  // Those whose seam is placed: as the seam's own cursor, good for its transcript, through a stop or a relaunch
  type Placed = { transcript: string | null; seam: EventId | null };
  const placedSeams = new Map<AppSessionId, Map<string, Placed>>();
  const openStream = (session: EngineSession, plan: LaunchPlan, spec: LaunchSpec, historyThrough?: number): SessionStream => {
    specs.set(spec.appSessionId, spec);
    streams.get(spec.appSessionId)?.dispose(); // the previous launch's stream: its events are that launch's
    readings.delete(spec.appSessionId); // and its still-reading cursors (board 951, Landing 3's confirming review)
    const stream = new SessionStream({
      appSessionId: spec.appSessionId, launchId: plan.launchId, sessionId: plan.sessionId, journalPath: session.status().journalPath,
      emit, ringSize: deps.ringSize, batchMs: deps.batchMs, log, hasClient: deps.hasClient, // E10: the burst's tail_gap; a refused batch told from a client gone
      retired: (requestId) => session.requestRetired(requestId), // E11
      historyThrough, // P5 O16 M3c
      restored: (requestId) => session.restoredRequest(requestId), // P5 O16 M3c fix wave 1
    });
    streams.set(spec.appSessionId, stream);
    modelKeys.set(spec.appSessionId, catalogueKey(plan.engineVersion, plan.gateway, { env: plan.env, cwd: plan.cwd, flagEnv: plan.flagSettings.env })); // C10; never rejects
    return stream;
  };
  const wireHidden = (session: EngineSession, plan: LaunchPlan, spec: LaunchSpec, stage: Stage) => {
    const id = spec.appSessionId;
    const wire: HiddenWire = { plan, spec, stage, kept: [], models: null, stream: null };
    hiddenWires.set(session, wire);
    session.on('events', (events) => {
      if (wire.stream) return wire.stream.events(events);
      if (!stage.keeping) return; // M2's review, finding 9: past the ceiling nothing more is kept (the prestart ends); the panel's scalpel-2#7: nor once dropped
      for (const event of events) {
        if (event.kind === 'plugin.toast' || event.kind === 'plugin.ask') continue; // D2: dropped, never shown late
        wire.kept.push(event);
        stage.add(eventUtf8Bytes(event));
      }
    });
    session.on('status', (status) => wire.stream?.status(status));
    session.on('queue', (queue) => wire.stream?.queue(queue));
    session.on('brokerItems', (items) => wire.stream?.brokerItems(items));
    session.on('catalog', (catalog) => wire.stream?.catalog(catalog));
    session.on('surface', (push) => wire.stream?.surface(push)); // the mod client repair's U2: a hidden row makes none
    // the owner's observation set 4: the catalogue takes a prestart's list at its initialize, not at its reveal, so a New
    // chat's picker lists, before Send, what the engine it will run on lists (the list is no session's own state)
    const prestartKey = catalogueKey(plan.engineVersion, plan.gateway, { env: plan.env, cwd: plan.cwd, flagEnv: plan.flagSettings.env });
    session.on('models', (list) => {
      if (wire.stream) return updateModels(id, list);
      wire.models = list;
      keepModels(prestartKey, list);
    });
    session.on('paneShow', (request) => void (wire.stream && emit('maws.pane.show', request)));
    session.on('artifactCapture', (request) => void (wire.stream && emit('maws.artifact.capture', request)));
    session.on('artifactExport', (request) => void (wire.stream && emit('maws.artifact.export', request)));
  };
  // R4-3's step 4: the revealed row's stream, then its kept events, current status, queue, broker items, catalogue and
  // model list, each once
  const publishHidden = (session: EngineSession) => {
    const wire = hiddenWires.get(session);
    if (!wire) return;
    hiddenWires.delete(session);
    const id = wire.spec.appSessionId;
    const stream = openStream(session, wire.plan, wire.spec);
    session.on('checkpoint', (checkpoint) => stream.checkpoint(checkpoint)); // P5 O15 M2b (§L)
    wire.stream = stream;
    if (wire.kept.length > 0) stream.events(wire.kept);
    wire.kept = [];
    stream.status(session.status());
    if (session.queue.recovered) stream.queue(session.queue.state);
    stream.brokerItems(session.brokerItems());
    const catalog = session.catalog();
    if (catalog.revision > 0) stream.catalog(catalog);
    const models = wire.models ?? session.initializeModels;
    if (models !== null) updateModels(id, models);
  };

  const launcherDeps: LauncherDeps = {
    userData: deps.userData,
    replayEnabled: deps.replayEnabled,
    replayRowMs: deps.replayRowMs, // E10
    replayTranscripts: deps.replayTranscripts, // P3-F L242
    cwd: deps.cwd ?? process.cwd(),
    table,
    store,
    sheet: sheetOwed, // the question sheet's C5, M4
    binaryProbe,
    checkRelay: relayCheck,
    cachedRelay: relayCached, // ticket 851: a hidden launch's relay read
    captureEnv,
    spawn: deps.spawn ?? ((plan) => spawnEngine(plan, { maxLineChars: MAX_LINE_CHARS })),
    appVersion: deps.appVersion ?? 'unknown',
    log,
    appAttached: deps.appAttached, // E10: each session's bridges fail fast with no app (P5 O3-D M3: its presence)
    rendersAnswered: deps.rendersAnswered, // P5 O5 M4: the capture and export bridges, a client that renders
    observedFacts: observed, // P2-A
    artifacts: deps.artifacts, // P3-A (M6)
    datasetRefresh: deps.datasetRefresh, // E3
    holder: deps.holder, // P5 O16 M2
    wire: (session, plan, spec, historyThrough, stage) => {
      if (stage) return wireHidden(session, plan, spec, stage); // ticket 851, M2
      const stream = openStream(session, plan, spec, historyThrough);
      session.on('events', (events) => stream.events(events));
      session.on('folded', (events) => stream.folded(events)); // RW5
      session.on('status', (status) => stream.status(status));
      session.on('queue', (queue) => stream.queue(queue));
      session.on('brokerItems', (items) => stream.brokerItems(items));
      session.on('catalog', (catalog) => stream.catalog(catalog)); // C7: session.catalogChanged
      session.on('checkpoint', (checkpoint) => stream.checkpoint(checkpoint)); // P5 O15 M2b (§L)
      session.on('surface', (push) => stream.surface(push)); // the mod client repair's U2
      session.on('models', (list) => updateModels(spec.appSessionId, list)); // C10
      session.on('paneShow', (request) => emit('maws.pane.show', request)); // E1: relayed to every window
      session.on('artifactCapture', (request) => emit('maws.artifact.capture', request)); // E2: the capture requests main answers
      session.on('artifactExport', (request) => emit('maws.artifact.export', request)); // P3-A M7: main's export service answers
    },
  };
  const launch = createLauncher(launcherDeps);
  const adopt = createAdopter(launcherDeps); // P5 O16 M3: the same wiring for an adopted row
  // Ticket 851, M2: the host's prestarts (prestart-host.ts), over the same launcher
  const prestarts = new PrestartHost({
    table, launch, emit, log, binaryProbe, publish: publishHidden, drop: (session) => void hiddenWires.delete(session),
    journalDir: (id) => journalDir(deps.userData, id), endHost: deps.holder?.endPrestart,
  });

  // Registration with the input's appSessionId narrowed to the branded id the host's maps use.
  const handle = <N extends C3Command & CommandName>(name: N, handler: (input: CommandInput<N>) => Promise<CommandOutput<N>>) => on(name, handler);
  const sessionOf = (id: string): EngineSession => table.get(id as AppSessionId) ?? throwing(unknownSession(id));
  // M2's review, finding 3: an id whose row is hidden (a prestart, or one being adopted) has no disk either: every
  // fallback to the store, the journal, the observed facts or the transcript answers as for an unknown session, and
  // writes nothing
  const notHidden = (id: string): void => {
    if (table.isHidden?.(id as AppSessionId) === true) throw unknownSession(id);
  };
  const streamOf = (id: string): SessionStream => streams.get(id as AppSessionId) ?? throwing(unknownSession(id));
  // P5 O16 M4: a stream's reads of a session held for adoption are answered once its row is reserved or its adoption
  // ended (ADOPTION_READ_WAIT_MS above); any other session's as before, with nothing to wait for
  const adopted = async (id: string): Promise<void> => {
    const settling = table.adoptionSettled(id as AppSessionId, ADOPTION_READ_WAIT_MS);
    if (settling !== null) await settling;
  };
  // A reserved session already answers status, but the successor may not have
  // folded the journal yet. A null opening/page means *gone* to its readers.
  const restored = async (app: string): Promise<void> => {
    const until = Date.now() + ADOPTION_READ_WAIT_MS;
    await adopted(app);
    const id = app as AppSessionId;
    const timeout = () => new HostCommandError({ code: 'timeout', message: 'The session is still restoring its history' });
    if (table.isAdopting(id)) throw timeout();
    const restoring = table.get(id)?.restoringHistory;
    if (!restoring) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([restoring, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(timeout()), Math.max(0, until - Date.now()))))]);
    } finally {
      clearTimeout(timer);
    }
  };
  const ready = (id: string, pressed?: CommandInput<'session.mcpAuthenticate'>['pressed']): { session: EngineSession; client: ControlClient } => {
    const session = sessionOf(id);
    if (pressed) {
      const status = session.status();
      if (status.launchId !== pressed.launchId || status.engineSessionId !== pressed.engineSessionId) {
        throw new HostCommandError({ code: 'internal', message: 'The session changed before sign-in finished.', issues: { refusal: 'context' } });
      }
    }
    if (session.lifecycle !== 'ready' || !session.control) throw new Error(`session ${id} is not ready (${session.lifecycle})`);
    return { session, client: session.control };
  };
  const read = <S extends controls.OutboundSubtype>(subtype: S) => (input: { appSessionId: string }) =>
    bounded(() => ready(input.appSessionId).client.request(subtype, {} as controls.OutboundRequest<S>));

  // -- engine.* ------------------------------------------------------------------------------------------------------
  handle('engine.binaryInfo', async () => binaryInfoOf(await binaryProbe())); // W13: resolved and probed per call, the version cached by file
  handle('engine.relayHealth', async ({ force }) => relayCheck(force));
  handle('engine.sessions', async () => table.list().map((session) => session.status()));
  // E8: a plugin CLI outlives nothing it should not (X13): answered only once every CLI's process group is gone, its
  // SIGKILL sooner than a cancel's so the stop fits main's quit bound
  // P5 O16 M3b: `detach`, a detached host's exit order but a stop-all's: the hosted rows are detached, the rest stopped
  // P5 O16 M3c: and the host.op runs in flight keep their results on this host before it exits (registerOps below,
  // bound late); the caller's bound (socket-host's SHUTDOWN_BOUND_MS) leaves a run that outlasts it open
  const ops: { settled?: () => Promise<void> } = {};
  const shutdown = async (graceMs: number, mode: 'stop' | 'detach' = 'stop') => {
    await prestarts.settled(); // M2's review, finding 8: a promotion out is answered before any row is stopped
    const [result] = await Promise.all([table.shutdown({ graceMs, mode }), plugins.stop(SHUTDOWN_KILL_GRACE_MS), deps.duringShutdown?.() /* P3-HD M2 */, ops.settled?.()]);
    await Promise.allSettled([...modelWrites]); // a list an engine answered just before the stop is kept
    deps.afterShutdown?.(); // P3-A: the artifact store, once the sessions writing to it are gone
    return result;
  };
  handle('engine.shutdown', async ({ graceMs }) => shutdown(graceMs));
  // C12 start: the memory budget (C12 execution document, Interfaces "X2 additions"). Both immediate: the policy is
  // evaluated at once against the previous sample (a release it makes is a stop the table starts, not awaited here),
  // and the state is the table's own; the event goes out whenever the state changes and at every release.
  on('engine.policy.set', async (policy) => table.configure(policy));
  on('engine.budget', async () => table.budgetState());
  table.onBudget((state) => emit('engine.budget', state));
  // An exited row dropped beyond the cap takes its stream and spec with it, as an archive's release does, but nothing
  // is forgotten: no session.forgotten, the state file and the journal stay, and session.events answers from disk.
  table.onDropped((id) => {
    streams.get(id)?.dispose();
    streams.delete(id);
    readings.delete(id); // board 951, Landing 3's xhigh review: its still-reading cursors with it
    specs.delete(id);
    modelKeys.delete(id); // C10
  });
  // C12 end
  // C11 start: the binary configuration main sends from settings.engine (C11 execution document, M1). The next launch
  // and engine.binaryInfo read it; a process already spawned keeps the path its plan carries. C3's setter refuses a
  // relative path (the validator already has), which reaches the renderer as invalid_input. W13: the path only; null
  // is the installed Claude Code.
  on('engine.configure', async ({ binaryPath }) => {
    try {
      setBinaryConfig({ binaryPath });
    } catch (error) {
      throw new HostCommandError({ code: 'invalid_input', message: error instanceof Error ? error.message : String(error) });
    }
    return binaryInfoOf(await binaryProbe());
  });
  // C11 end

  // -- lifecycle and state -------------------------------------------------------------------------------------------
  // P2-E1: artifactScope; ticket 851, M2: `adopt`, a prestart's hidden row taken when it is the same launch, and every
  // launch of an id a prestart holds or is admitting under the id's serialization (prestart-host.ts)
  handle('session.launch', async ({ spec, artifactScope, adopt: adoption }) => prestarts.launch(spec as LaunchSpec, artifactScope as AppSessionId[] | undefined, adoption));
  // Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D1, D8, R4-6, R4-7): the spine's prestarts.
  // Immediate: the admission is registered in the handler and the launch runs behind the answer.
  on('session.prestart', async ({ spec, key, owner, request }, ctx) => prestarts.prestart({ spec: spec as LaunchSpec, key, owner, request }, ctx.client));
  on('session.prestart.withdraw', async ({ appSessionId, generation, request }) => prestarts.withdraw(appSessionId as AppSessionId, { generation, request }));
  on('session.prestart.release', async ({ owner }) => prestarts.release(owner));
  on('engine.prestarts', async () => ({ hidden: prestarts.hidden() }));
  // The question sheet's C5, M4 (§V): the spine's teller tells the whole table, replacing the last; answered once every
  // named session's hold is in memory, with the sessions whose owed keys are all held. Immediate: memory, and at most a
  // read of each state file not read yet.
  on('engine.sheetOwed', async ({ sessions }) => sheetOwed.tell(sessions.map((row) => ({ ...row, appSessionId: row.appSessionId as AppSessionId }))));
  on('engine.relayHealth.cached', async () => relayCached()); // the xhigh panel (scalpel-3, finding 5): never a probe
  handle('session.status', async ({ appSessionId }) => (await adopted(appSessionId), sessionOf(appSessionId).status()));
  // UX wave, ticket 777: the stream is one launch's, and the session's history from before it is in the transcript. An
  // answer that starts at the launch's first row carries the cursor whose pages are the transcript's rows before the
  // seam, where the launch's messages begin in it (Follow.seamCursor), so a window pages up from the launch into them
  // as it pages any transcript; none of the launch's own messages is on them. The launch's messages are the page's and
  // those the stream took after it, read once the transcript has been. A page the journal could not give back in full
  // does not start there, nor can a page cut short that names no message of the launch place the seam; and a bounded
  // answer carries the cursor only within its bound. A failed read of the transcript costs only the cursor.
  // A scheduled turn's prompt is named by its started command before its message streams (the engine's
  // `command_lifecycle`, which the transcript's prompt row carries the uuid of).
  const uuidsOf = (events: readonly SessionEvent[]): MessageUuid[] => events.flatMap((event) => messageHeld(event) ?? []);
  // the page's messages and those the ring holds once the transcript is read, never the journal past the ring; a page
  // cut short that names none places the seam only while the ring holds the launch whole
  const journalOf = (stream: SessionStream, held: readonly MessageUuid[], complete: boolean) => async (): Promise<readonly MessageUuid[] | null> => {
    const now = stream.held;
    if (held.length === 0 && !complete && !now.whole) return null;
    return [...held, ...uuidsOf(now.events)];
  };
  // perf-under-load M12's reviews: a live first page whose transcript is still being read (a long one, read again after
  // its follow was let go) carries a cursor of its own, `history-seam-reading:<run>:<n>`, the host's run named so that a
  // host started again never reads another run's. Its record names the session, the launch and the transcript that
  // issued it, and keeps what the first page held, so the seam is placed later from that and the ring, as the first page
  // would have placed it, never by replaying the launch. The page before it is "still reading" (no events, not complete,
  // the same cursor; the window's pager asks again) until the read is through, then the pages before the seam. A
  // relaunch, a transcript rebind, another process taking the session after an exit, or the session's stop, before the
  // read or during it, loses the cursor ("unknown history cursor"), and the window starts over from its newest page; so
  // does a ring that let go of the launch's start when the first page named no message, whose first message only the
  // ring held. Once placed (the seam read, or none before it), a cursor keeps the seam alone, so a jump that
  // took none of its page (a message in none of the history, a cancelled walk; older.ts `seek`) pages from the same
  // cursor again, also after a stop or a relaunch: it is the seam's own cursor by another name, good while the transcript
  // is the session's. Records not placed go at the session's stop and with its stream (a new launch's, a drop, an archive,
  // a forget); at most READINGS_PER_SESSION per session, the oldest let go; a launch's with the session's next.
  // A stream kept after its process exited still issues one (board 951, Landing 3's xhigh review): its newest page is that
  // stream's while no other process holds the session, the case of every session Landing 4 releases.
  const READING = 'history-seam-reading:';
  const FIRST_SEAM_WAIT_MS = 50; // a transcript already followed, or a short one, answers with its own cursor by then
  const READINGS_PER_SESSION = 8;
  const PLACED_PER_SESSION = 32;
  const run = randomUUID();
  let readingsIssued = 0;
  const issueReading = (id: AppSessionId, record: Reading): EventId => {
    const mine = readings.get(id) ?? new Map<string, Reading>();
    for (const [cursor, other] of mine) if (other.launchId !== record.launchId) mine.delete(cursor);
    for (const cursor of [...mine.keys()].slice(0, Math.max(0, mine.size - READINGS_PER_SESSION + 1))) mine.delete(cursor);
    const cursor = `${READING}${run}:${++readingsIssued}`;
    readings.set(id, mine.set(cursor, record));
    return cursor as EventId;
  };
  const forgetReading = (id: AppSessionId, cursor: string) => {
    const mine = readings.get(id);
    if (mine?.delete(cursor) && mine.size === 0) readings.delete(id);
  };
  // the stream the session's newest page is read from (`session.events` below), still the launch that issued `launchId`
  // and bound to `transcript`
  const issuing = (id: AppSessionId, launchId: string, transcript: string | null): SessionStream | null => {
    const stream = streams.get(id);
    if (!stream || stream.launchId !== launchId || (deps.diskTranscript?.(id) ?? null) !== transcript) return null;
    const row = table.get(id);
    if (row === undefined || (row.lifecycle === 'exited' && deps.heldElsewhere?.(id, row.status().exit?.at ?? null))) return null;
    return stream;
  };
  const place = (id: AppSessionId, cursor: EventId, { transcript }: Reading, seam: EventId | null): Placed => {
    forgetReading(id, cursor); // its uuids let go
    const mine = placedSeams.get(id) ?? new Map<string, Placed>();
    for (const old of [...mine.keys()].slice(0, Math.max(0, mine.size - PLACED_PER_SESSION + 1))) mine.delete(old);
    const placed = { transcript, seam };
    placedSeams.set(id, mine.set(cursor, placed));
    return placed;
  };
  const placedAt = (id: AppSessionId, cursor: EventId): Placed | null => {
    const placed = placedSeams.get(id)?.get(cursor);
    return placed !== undefined && placed.transcript === (deps.diskTranscript?.(id) ?? null) ? placed : null;
  };
  const beforeReading = async (id: AppSessionId, cursor: EventId, request: HistoryRequest): Promise<EventsSnapshot> => {
    const lost = () => new HostCommandError({ code: 'invalid_input', message: `${UNKNOWN_CURSOR}: ${cursor}` });
    let placed = placedAt(id, cursor);
    if (placed === null) {
      const record = readings.get(id)?.get(cursor);
      const still = () => (record !== undefined && readings.get(id)?.has(cursor) ? issuing(id, record.launchId, record.transcript) : null);
      const stream = still();
      if (!record || !stream || !deps.diskSeam) throw lost();
      // with no message held, the launch's first is the ring's first only while the ring holds the launch whole
      let rolled = false;
      const journal = journalOf(stream, record.held, record.complete);
      const known = () => (record.held.length === 0 && !stream.held.whole ? ((rolled = true), Promise.resolve(null)) : journal());
      const seam = await deps.diskSeam(id, known, 'older');
      placed = placedAt(id, cursor); // by the first page's own read meanwhile (`withEarlier`)
      if (placed === null) {
        if (still() === null || rolled) {
          forgetReading(id, cursor);
          throw lost();
        }
        if (seam === SEAM_READING) return { events: [], lastSeq: 0, complete: false, earlier: cursor };
        placed = place(id, cursor, record, seam);
      }
    }
    if (placed.seam === null) return { events: [], lastSeq: 0, complete: true };
    if (!deps.diskEvents) throw lost();
    const page = await deps.diskEvents(id, { ...request, before: placed.seam }, true);
    if (placedAt(id, cursor) === null) throw lost();
    return { ...page, lastSeq: 0 };
  };
  // `stream` and `transcript`: what the page was read from and against, taken before its read (the confirming review)
  const withEarlier = async (id: AppSessionId, page: EventsSnapshot, maxBytes: number | null, stream: SessionStream, transcript: string | null, held: readonly MessageUuid[] = uuidsOf(page.events)): Promise<EventsSnapshot> => {
    if (!deps.diskSeam || page.historyUnavailable === true) return page;
    // RW4: the page is in hand, so it waits FIRST_SEAM_WAIT_MS for its seam, not for a long transcript to be read. The read
    // goes on past it and places the cursor the page left with, unless an older page's ask has.
    const placing = deps.diskSeam(id, journalOf(stream, held, page.complete), 'first');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<EventId>((resolve) => (timer = setTimeout(() => resolve(SEAM_READING), FIRST_SEAM_WAIT_MS)));
    const seam = await Promise.race([placing, late]).finally(() => clearTimeout(timer));
    // a relaunch or a rebind during the reads: the seam is no longer this page's, and the page carries none
    if (seam === null || streams.get(id) !== stream || (deps.diskTranscript?.(id) ?? null) !== transcript) return page;
    let earlier = seam;
    if (seam === SEAM_READING) {
      const record = { launchId: stream.launchId, transcript, held, complete: page.complete };
      const cursor = (earlier = issueReading(id, record));
      // A failure after the deadline leaves the reading cursor unplaced: beforeReading can retry it.
      void placing.then((read) => {
        if (held.length === 0 && !stream.held.whole) return; // as `beforeReading`: the launch's first message rolled out
        if (read !== null && read !== SEAM_READING && readings.get(id)?.get(cursor) === record && issuing(id, record.launchId, transcript) !== null) place(id, cursor, record, read);
      }, () => {});
    }
    const answer = { ...page, earlier };
    return maxBytes === null || utf8Length(JSON.stringify(answer)) <= maxBytes ? answer : page;
  };
  // An answer that names older history says whether that history holds a message to the person, so a window that shows
  // none still knows. Left off a bounded answer it would put past its bound.
  const withOlderMessage = (id: AppSessionId, page: EventsSnapshot, maxBytes: number | null): EventsSnapshot => {
    if (page.earlier === undefined || deps.diskMessageBefore?.(id, page.earlier) !== true) return page;
    const answer: EventsSnapshot = { ...page, olderMessage: true };
    return maxBytes === null || utf8Length(JSON.stringify(answer)) <= maxBytes ? answer : page;
  };
  handle('session.events', async (input) => {
    const page = await eventsOf(input);
    return withOlderMessage(input.appSessionId as AppSessionId, page, input.maxBytes ?? null);
  });
  const eventsOf = async ({ appSessionId, afterSeq, limit, before, agentId, seek, maxBytes, provisional, results }: CommandInput<'session.events'>): Promise<EventsSnapshot> => {
    await adopted(appSessionId); // P5 O16 M4
    notHidden(appSessionId); // ticket 851, M2's review
    const id = appSessionId as AppSessionId;
    // C4 start: no stream here (not launched in this run, or archived and released): the transcript's history, whose
    // events carry no seq, so `afterSeq` selects nothing and `lastSeq` is 0. Each answer is a window of it
    // (docs/doperpowers/plans/2026-10-30-long-transcript-window.md): the newest, the page before `before`, the first
    // `limit` events, or `agentId`'s slice. A page before a cursor is the transcript's history whatever runs now: a
    // live session's older pages come from a quiet follow of its transcript. `seek`: the page says where it stands to that
    // message (a jump into history).
    // P5 O7 M4: `maxBytes`, the answer's UTF-8 JSON bound for a reader behind a bounded channel (acceptance 12)
    // 2026-11-24, tail-first: `provisional`, a newest window from the transcript's end while the follow reads it (fs service)
    const request: HistoryRequest = { ...(results && { results }), before: (before ?? null) as EventId | null, limit, agentId: (agentId ?? null) as AgentId | null, ...(seek !== undefined && { seek: seek as MessageUuid }), ...(maxBytes !== undefined && { maxBytes }), ...(provisional === true && { provisional }) };
    if (request.before?.startsWith(READING)) return beforeReading(id, request.before, request); // perf-under-load M12's reviews
    if (deps.diskEvents && request.before !== null) return { ...(await deps.diskEvents(id, request, streams.has(id))), lastSeq: 0 };
    if (deps.diskEvents && !streams.has(id)) return { ...(await deps.diskEvents(id, request, false)), lastSeq: 0 };
    // C4 end
    // W7: a process that exited while a foreign one held the session, or before one took it (it yielded, or it stopped
    // beside a terminal that resumed the id), is not the session's history any more: the transcript is, as the other
    // process wrote it, also after that process exits. A new launch of the id makes its stream the history again.
    const exited = table.get(id);
    if (deps.diskEvents && exited?.lifecycle === 'exited' && deps.heldElsewhere?.(id, exited.status().exit?.at ?? null)) {
      return { ...(await deps.diskEvents(id, request, false)), lastSeq: 0 };
    }
    // A live stream's answer is bounded by its ring and journal; one agent's slice of it is the same filter as disk's,
    // uncapped: the page is bounded already, and a cap would cut the child's own events once they pass it.
    const stream = streamOf(appSessionId);
    const transcript = deps.diskTranscript?.(id) ?? null; // perf-under-load M12: the page's, before its read (withEarlier)
    const page = await stream.snapshot(afterSeq, limit, maxBytes ?? null);
    const agent = request.agentId ?? null;
    if (agent !== null) return { ...page, events: agentSlice(page.events, agent, null) };
    return afterSeq === null ? withEarlier(id, page, maxBytes ?? null, stream, transcript) : page;
  };
  // RW5: a live launch's opening, with the cursor of the transcript before it as `session.events` gives one. Null wherever
  // `session.events` would answer from the transcript, or there is no light form to answer with. The events it tells have
  // all been published by then (`SessionStream.opening`), so whoever hears both hears them first.
  const build = deps.buildId ?? run; // an unidentified build can only resume in this process
  handle('session.opening', async ({ appSessionId, after, first, build: reader }) => {
    await restored(appSessionId);
    notHidden(appSessionId);
    const id = appSessionId as AppSessionId;
    const stream = streams.get(id);
    const exited = table.get(id);
    if (stream === undefined || (exited?.lifecycle === 'exited' && deps.heldElsewhere?.(id, exited.status().exit?.at ?? null) === true)) return { opening: null };
    const since = after?.launchId === stream.launchId ? { seq: after.seq, idx: after.idx } : null;
    if (first) {
      const opening = stream.first(reader === build ? since : null);
      if (!opening) return { opening: null };
      const { events, bytes, ...answer } = opening;
      if (bytes > FIRST_ANSWER_BYTES) throw new Error('first answer exceeded its event budget');
      return { opening: { ...answer, launchId: stream.launchId, build, ...marksApart(events), ...(answer.kind !== 'after' && !deps.diskSeam && { olderMessageKnown: true }) } };
    }
    const opening = since === null ? stream.openingText() : stream.opening(since);
    if (opening === null || opening.bytes > OPENING_MAX_BYTES) return { opening: null };
    const answer = { launchId: stream.launchId, lastSeq: opening.lastSeq, lastIdx: opening.lastIdx, lightThrough: opening.lightThrough };
    if (since !== null && 'events' in opening) return { opening: { ...answer, ...marksApart(opening.events), after: since } };
    const transcript = deps.diskTranscript?.(id) ?? null;
    const { earlier, olderMessage } = withOlderMessage(id, await withEarlier(id, { events: [], lastSeq: opening.lastSeq, complete: true }, null, stream, transcript, stream.messages), null);
    return { opening: { ...answer, events: [], light: [], ...('text' in opening && { text: opening.text }), ...(earlier !== undefined && { earlier }), ...(olderMessage === true && { olderMessage: true as const }) } };
  });
  handle('session.tally', async ({ appSessionId }) => {
    await restored(appSessionId);
    notHidden(appSessionId);
    return { tally: streams.get(appSessionId as AppSessionId)?.tally() ?? null };
  });
  handle('session.earlier', async ({ appSessionId, launchId, build: reader, before, maxBytes, retry }) => {
    await restored(appSessionId);
    notHidden(appSessionId);
    const id = appSessionId as AppSessionId;
    const transcript = deps.diskTranscript?.(id) ?? null;
    const stream = issuing(id, launchId, transcript);
    if (reader !== build || !stream) return { page: null };
    const page = await stream.earlier(before, maxBytes);
    if (page?.beginning) {
      // This is a read after paint. An unread follow may still be catching up:
      // leave its RW4 cursor and don't pass off an unknown answer as a no.
      const seam = await deps.diskSeam?.(id, async () => stream.messages, retry ? 'older' : 'first');
      page.olderMessageKnown = seam !== SEAM_READING;
      if (seam === SEAM_READING) page.earlier = issueReading(id, { launchId, transcript, held: stream.messages, complete: true });
      else if (seam) {
        page.earlier = seam;
        if (deps.diskMessageBefore?.(id, seam)) page.olderMessage = true;
      }
    }
    return { page: issuing(id, launchId, transcript) === stream ? page : null };
  });
  handle('session.content', async ({ appSessionId, launchId, after, through, maxBytes, build: reader }) => {
    await restored(appSessionId);
    notHidden(appSessionId);
    const stream = streams.get(appSessionId as AppSessionId);
    if (stream?.launchId !== launchId || (reader !== undefined && reader !== build)) return { page: null };
    const page = await stream.content(after, through, maxBytes);
    return { page: streams.get(appSessionId as AppSessionId) === stream ? page : null };
  });
  handle('session.recentContent', async ({ appSessionId, maxBytes }) => {
    await restored(appSessionId);
    notHidden(appSessionId);
    const stream = streams.get(appSessionId as AppSessionId);
    const page = (await stream?.recent(maxBytes)) ?? null;
    return { recent: page === null ? null : { launchId: stream!.launchId, page } };
  });
  handle('session.stop', async ({ appSessionId, reason, ifIdle, unlessWorking, shown }) => {
    if (reason === 'archive') assertSafeAppSessionId(appSessionId); // archive deletes a directory named after it (M5 review)
    await prestarts.endFor(appSessionId as AppSessionId, `session.stop (${reason ?? 'stop'})`); // ticket 851, M2: then as for no row
    const session = sessionOf(appSessionId);
    if (shown !== undefined) {
      const now = session.status();
      if (now.launchId !== shown.launch || now.engineSessionId !== shown.conversation || now.process === 'exited') return { exited: false, code: null, signal: null, skipped: true as const };
    }
    // W7: the yield's stop, decided against the process as it is now, with no await between the check and the stop
    if ((ifIdle === true && !canYield(session.status())) || (unlessWorking === true && !table.onlyWaits(session))) return { exited: false, code: null, signal: null, skipped: true as const };
    if (reason === 'archive') table.retired(appSessionId as AppSessionId); // MAWS #974: a mark in flight is ended once it lands
    readings.delete(appSessionId as AppSessionId); // board 951, Landing 3's xhigh review: a stop loses its still-reading cursors
    const result = await session.stop(reason, { yields: ifIdle === true });
    if (reason === 'archive') {
      const id = appSessionId as AppSessionId;
      // the journal directory only; the state file with the queue and the grant snapshot survives an archive so an
      // unarchived session resumes with them, charter §12 C10
      await store.forgetJournal(id);
      streams.get(id)?.flush(); // the session's last events first
      emit('session.forgotten', { appSessionId: id }); // main's attention service retires it (M5 review)
      // the host keeps nothing of an archived session (whole-branch review): its row, stream and spec go at its exit
      const release = () => {
        if (table.get(id) !== session || !table.release(id)) return; // relaunched meanwhile: the new launch owns them
        streams.get(id)?.dispose();
        streams.delete(id);
        readings.delete(id); // board 951, Landing 3's xhigh review
        placedSeams.delete(id);
        specs.delete(id);
        modelKeys.delete(id); // C10
      };
      if (session.lifecycle === 'exited') release();
      else void session.exited.then(release);
    }
    return result;
  });
  handle('session.pendingRequest', async ({ appSessionId, requestId }) => (await adopted(appSessionId), { event: streamOf(appSessionId).pendingRequest(requestId as RequestId) }));
  handle('session.catalog', async ({ appSessionId }) => (await adopted(appSessionId), sessionOf(appSessionId).catalog()));
  on('session.pendingItems', async ({ appSessionId }) => (await adopted(appSessionId), { items: sessionOf(appSessionId).brokerItems() })); // P5 O10 M8
  // P5 O10: every row's count of items waiting on an answer, for the endpoint's lane B counts (pending-counts.ts)
  on('engine.pendingItems', async () => pendingCounts(table.list()));

  // -- the composer ----------------------------------------------------------------------------------------------------
  handle('session.send', async ({ appSessionId, content, uploads }) => {
    // P5 O7 M8: a send's uploads are read into its content by the machine's endpoint (src/endpoint/send-uploads.ts); one
    // that still names them would lose its documents here, so it is refused rather than sent without them
    if (uploads !== undefined) throw new HostCommandError({ code: 'invalid_input', message: 'a send’s uploads are read by the machine’s endpoint; this one reached the engine host unread' });
    const { messageUuid, disposition, queueId } = await sessionOf(appSessionId).send(content);
    return { messageUuid, disposition, queueId };
  });
  on('session.send.waited', async (input) => sessionOf(input.appSessionId).sendWaited(input));
  handle('session.steer', async ({ appSessionId, content, priority }) => sessionOf(appSessionId).steer(content, { priority: priority ?? 'now' }));
  handle('session.queue.list', async ({ appSessionId }) => {
    assertSafeAppSessionId(appSessionId); // it may read a state file named after it
    await adopted(appSessionId); // P5 O16 M4: the adopted row's recovered queue, not the store's
    notHidden(appSessionId); // ticket 851, M2's review
    const session = table.get(appSessionId as AppSessionId);
    if (session?.queue.recovered) return session.queue.state;
    // no queue loaded in this host (no reservation, or a launch that never became ready): the store's, verbatim, with
    // no recovery transition (C10's restart reconciliation)
    if (await store.exists(appSessionId as AppSessionId)) {
      const { corrupt, ...queue } = await store.loadQueue(appSessionId as AppSessionId);
      if (corrupt !== null) throw new QueueEntryError(`The saved queue could not be read; kept at ${corrupt}`);
      return queue;
    }
    if (session) return session.queue.state;
    throw unknownSession(appSessionId);
  });
  // Retained prompts are editable before a new process exists. Serialize read/modify/save pairs per id so
  // concurrent edits/removals cannot restore one another's old snapshots; do not run recovery merely to edit.
  function editQueue<T>(appSessionId: string, live: (session: EngineSession) => Promise<T>, saved: (queue: QueueState) => T): Promise<T> {
    assertSafeAppSessionId(appSessionId);
    notHidden(appSessionId); // ticket 851, M2's review
    return queueTransaction(store, appSessionId as AppSessionId, async () => {
      const id = appSessionId as AppSessionId;
      notHidden(id); // ticket 851, M2's review: hidden meanwhile
      const session = table.get(id);
      if (session?.queue.recovered) return live(session);
      if (!(await store.exists(id))) throw unknownSession(appSessionId);
      const { corrupt, ...queue } = await store.loadQueue(id);
      if (corrupt !== null) throw new QueueEntryError(`The saved queue could not be read; kept at ${corrupt}`);
      const result = saved(queue);
      await store.saveQueue(id, queue);
      emit('session.queue', { appSessionId: id, ...queue });
      return result;
    });
  }
  function savedEntry(queue: QueueState, queueId: string): QueueEntry {
    const entry = queue.entries.find((e) => e.queueId === queueId);
    if (!entry || entry.state !== 'queued') throw new QueueEntryError('This message is not queued');
    return entry;
  }
  handle('session.queue.edit', async ({ appSessionId, queueId, content }) => editQueue(appSessionId,
    (session) => session.queue.edit(queueId, content), (queue) => {
      const entry = savedEntry(queue, queueId);
      entry.content = SendContentSchema.parse(content);
      entry.uncertain = false;
      return entry;
    }));
  handle('session.queue.remove', async ({ appSessionId, queueId }) => editQueue(appSessionId,
    (session) => session.queue.remove(queueId), (queue) => {
      const entry = savedEntry(queue, queueId);
      queue.entries = queue.entries.filter((e) => e !== entry);
    }));
  handle('session.queue.promote', async ({ appSessionId, queueId, priority }) => sessionOf(appSessionId).queue.promote(queueId, { priority: priority ?? 'now' }));
  handle('session.queue.hold', async ({ appSessionId, messageUuid }) => bounded(() => sessionOf(appSessionId).queue.hold(messageUuid as MessageUuid))); // W1
  // P2-C start (2026-10-09; the P2-C document, Design §6): a pending steer withdrawn and dropped; the prompt record read
  // back from the session's retained journals, whether or not this host holds the session now
  on('session.steer.cancel', async ({ appSessionId, messageUuid }) => bounded(() => sessionOf(appSessionId).queue.cancelSteer(messageUuid as MessageUuid)));
  on('session.steer.sendNow', async ({ appSessionId, messageUuid }) => bounded(() => sessionOf(appSessionId).sendNow(messageUuid as MessageUuid))); // UX wave U4a
  on('session.tellAgent', async ({ appSessionId, agentId, text }) => bounded(() => tellAgent(ready(appSessionId).client, agentId, text, { timeoutMs: BOUNDED_BUDGET_S * 1000 }))); // the direct tell
  on('session.promptHistory', async ({ appSessionId, since }) => {
    assertSafeAppSessionId(appSessionId); // it names a directory
    notHidden(appSessionId); // ticket 851, M2's review
    const live = table.get(appSessionId as AppSessionId);
    return promptHistory(journalDir(deps.userData, appSessionId as AppSessionId), appSessionId as AppSessionId, since, { live: live && live.lifecycle !== 'exited' ? live.status().launchId : null });
  });
  // P2-C end
  handle('session.queue.setPaused', async ({ appSessionId, paused }) => sessionOf(appSessionId).queue.setPaused(paused));
  const interrupt = (overLink: boolean) => async ({ appSessionId, cancelEngineQueued, holdEngineQueued, presented }: CommandInput<'session.interrupt'>) =>
    bounded(() => sessionOf(appSessionId).interrupt({ cancelEngineQueued, holdEngineQueued: holdEngineQueued ?? false, overLink, ...(presented !== undefined && { presented: presented as PresentedStop }) })); // RW1: `presented`, its turnId an event id the schema checked
  handle('session.interrupt', interrupt(false));
  // RL2's request-bound answer: `presentedEventId` binds the answer to its broker item's own event
  handle('session.answer', async ({ appSessionId, requestId, answer, presentedEventId }) => ({ outcome: await sessionOf(appSessionId).answer(requestId as RequestId, answer as Parameters<EngineSession['answer']>[1], presentedEventId === undefined ? {} : { presentedEventId }) }));
  handle('session.bash', async ({ appSessionId, command, cwd }) => sessionOf(appSessionId).bash(command, cwd));
  const append = (overLink: boolean) => async ({ appSessionId, text, target }: CommandInput<'session.memoryAppend'>) => {
    const session = sessionOf(appSessionId);
    session.markUsed(); // C12: a `#` note is use
    return bounded(() => memoryAppend(session, { text, target }, { overLink, budgetMs: BOUNDED_BUDGET_S * 1000 }));
  };
  handle('session.memoryAppend', append(false));

  // -- mutations -------------------------------------------------------------------------------------------------------
  handle('session.setPermissionMode', async ({ appSessionId, mode }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      session.markUsed(); // C12: a mode change is use, whatever the engine answers
      try {
        const response = await controls.setPermissionMode(client, { mode });
        session.noteRequested({ permissionMode: { mode, refusal: null, effective: response.mode } });
        const effective = session.status().permissionMode.effective;
        return { effective, refusal: null, error: null };
      } catch (error) {
        if (!(error instanceof ControlError) || error instanceof ControlTimeout) throw error;
        const refusal = isRefusal(error.code) ? error.code : null;
        if (refusal) session.noteRequested({ permissionMode: { mode, refusal, effective: null } });
        return { effective: session.status().permissionMode.effective, refusal, error: error.message };
      }
    }),
  );
  handle('session.setModel', async ({ appSessionId, model }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      session.markUsed(); // C12
      try {
        await controls.setModel(client, { model });
      } catch (error) {
        if (!(error instanceof ControlError) || error instanceof ControlTimeout) throw error;
        return { ok: false, error: error.message, code: error.code };
      }
      session.noteRequested({ model });
      return { ok: true, error: null, code: null };
    }),
  );
  handle('session.setEffort', async ({ appSessionId, effort }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      session.markUsed(); // C12
      await controls.applyFlagSettings(client, { settings: { effortLevel: effort } }); // null clears (M6 observes the live answer)
      session.noteRequested({ effort });
    }),
  );
  handle('session.setThinking', async ({ appSessionId, maxThinkingTokens, display }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      session.markUsed(); // C12
      await controls.setMaxThinkingTokens(client, { max_thinking_tokens: maxThinkingTokens, thinking_display: display });
    }),
  );
  // The engine replaces this list. Serialize the read and write on the launch, not in one
  // window, and keep the client we checked even if the session starts again while we wait.
  const adding = new WeakMap<EngineSession, Promise<void>>();
  handle('session.applyDirectory', async ({ appSessionId, directory, context }) => {
    const { session, client } = ready(appSessionId);
    const deadline = Date.now() + BOUNDED_BUDGET_S * 1000;
    const check = () => {
      const now = session.status();
      if (now.process !== 'ready' || client !== session.control || (context && (context.launchId !== now.launchId || context.engineSessionId !== now.engineSessionId))) throw new Error('The session changed. Choose the folder again.');
      const timeoutMs = deadline - Date.now();
      if (timeoutMs <= 0) throw new Error('The session took too long to read its folders.');
      return { timeoutMs };
    };
    const run = (adding.get(session) ?? Promise.resolve()).then(() => bounded(async () => {
      const rules = await controls.listPermissionRules(client, {}, check());
      const held = workspaceDirectoriesOf(rules.state.workspaceDirectories);
      if (held.length !== rules.state.workspaceDirectories.length) throw new Error('The session’s folders couldn’t be read.');
      if (await realpath(directory) !== directory || !(await stat(directory)).isDirectory()) throw new Error('The folder changed. Choose it again.');
      check();
      if (held.includes(directory)) return;
      await controls.applyFlagSettings(client, { settings: { permissions: { additionalDirectories: [...held, directory] } } }, check());
    }));
    adding.set(session, run.catch(() => {}));
    return run;
  });
  handle('session.applyFlagSettings', async ({ appSessionId, settings }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      try {
        // the X6 protected keys hold for the process's life, not only at launch
        mergeFlagSettings({ ...specs.get(appSessionId as AppSessionId)!, effort: session.status().effort, extraSettings: settings });
      } catch (error) {
        if (error instanceof LaunchSpecConflict) throw new Error(error.message, { cause: error });
        throw error;
      }
      await controls.applyFlagSettings(client, { settings });
    }),
  );
  // RW10 G2: a Stop made on a task of an earlier launch, which an older app starts the session again for, asks nothing of this one
  handle('session.stopTask', async ({ appSessionId, taskId }) => bounded(async () => {
    const { client } = ready(appSessionId);
    if (!sessionOf(appSessionId).hasTask(taskId)) throw new HostCommandError({ code: 'internal', message: 'That task had already ended.', issues: { refusal: 'not-live' } });
    await controls.stopTask(client, { task_id: taskId });
  }));
  handle('session.rewind', async ({ appSessionId, targetMessageUuid, lastSeenMessageUuid, files }) =>
    bounded(() => rewind(sessionOf(appSessionId), { targetMessageUuid: targetMessageUuid as never, lastSeenMessageUuid: lastSeenMessageUuid as never, files })),
  );
  handle('session.rewindFiles', async ({ appSessionId, userMessageUuid, dryRun, point }) => bounded(() => rewindFiles(sessionOf(appSessionId), { userMessageUuid: userMessageUuid as never, dryRun, ...(point && { point }) })));
  handle('session.setCwd', async ({ appSessionId, path, trust }) =>
    bounded(async () => {
      const { session, client } = ready(appSessionId);
      const response = await controls.setCwd(client, trust ? { path, trust_accepted: true, trusted_directory: trust.directory } : { path });
      if (response.status === 'ok') session.noteCwd(response.cwd);
      return response;
    }),
  );
  handle('session.renameSession', async ({ appSessionId, title }) => bounded(async () => void (await controls.renameSession(ready(appSessionId).client, { title, source: 'host' }))));

  // -- operations --------------------------------------------------------------------------------------------------------
  const operation = (id: string) => ({ id: id as AppSessionId, client: ready(id).client });
  handle('session.generateTitle', async ({ appSessionId, description, persist }) => {
    const { id, client } = operation(appSessionId);
    return operations.start(id, 'session.generateTitle', client, 'generate_session_title', { description, persist });
  });
  handle('session.reloadPlugins', async ({ appSessionId }) => {
    const { id, client } = operation(appSessionId);
    return operations.start(id, 'session.reloadPlugins', client, 'reload_plugins', {});
  });
  handle('session.mcpReconnect', async ({ appSessionId, serverName, pressed }) => {
    const { client } = ready(appSessionId, pressed);
    return operations.start(appSessionId as AppSessionId, 'session.mcpReconnect', client, 'mcp_reconnect', { serverName });
  });
  handle('session.mcpToggle', async ({ appSessionId, serverName, enabled }) => {
    const { id, client } = operation(appSessionId);
    return operations.start(id, 'session.mcpToggle', client, 'mcp_toggle', { serverName, enabled });
  });
  // P5 O7 M8: the operations' outcomes by opId, for a waiter whose completion may have been lost on the way (any session's
  // id: the table answers `unknown` for an op it never kept of it)
  on('session.operations', async ({ appSessionId, opIds }) => ({ outcomes: operations.outcomes(appSessionId as AppSessionId, opIds) }));
  // E3: the host's side-question log supplies `history` and keeps the exchange (`side.question.list`)
  handle('session.sideQuestion', async ({ appSessionId, question, retryOf }) => {
    const { session, client } = ready(appSessionId);
    return session.sideQuestion(question, (request) => operations.start(appSessionId as AppSessionId, 'session.sideQuestion', client, 'side_question', request), retryOf);
  });

  // -- structured reads --------------------------------------------------------------------------------------------------
  handle('session.getUsage', read('get_usage'));
  handle('session.getContextUsage', async ({ appSessionId, detail }) => bounded(() => controls.getContextUsage(ready(appSessionId).client, { detail })));
  handle('session.getSettings', read('get_settings'));
  handle('session.listPermissionRules', read('list_permission_rules'));
  handle('session.getHooksListing', read('get_hooks_listing'));
  handle('session.getMemoryDialog', read('get_memory_dialog'));
  handle('session.getSkillsDialog', read('get_skills_dialog'));
  handle('session.getSandboxDialog', read('get_sandbox_dialog'));
  handle('session.getWorkspaceDiff', read('get_workspace_diff'));
  handle('session.exportConversation', read('export_conversation'));
  handle('session.getStatus', read('get_status'));
  handle('session.mcpStatus', async (input) => {
    const id = input.appSessionId as AppSessionId;
    const session = table.get(id); // ticket 619: the answer is the asked session's servers now
    const asked = session?.mcpAsked();
    const answer = await read('mcp_status')(input);
    if (session !== undefined && asked !== undefined && table.get(id) === session) session.noteMcpStatus(answer, asked);
    return rendererMcpStatus(answer); // P3-H: never a header value
  });
  // P4-AGG M4: the engine's own MCP sign-in, main's sign-in operation alone; an engine refusal answers in its words
  const refusedOr = async <T>(run: () => Promise<T>): Promise<T | { ok: false; message: string }> => {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ControlError) || error instanceof ControlTimeout) throw error;
      return { ok: false, message: error.message };
    }
  };
  handle('session.mcpAuthenticate', async ({ appSessionId, serverName, redirectUri, pressed }) =>
    bounded(() => refusedOr(async () => ({ ok: true as const, answer: await controls.mcpAuthenticate(ready(appSessionId, pressed).client, { serverName, ...(redirectUri !== null && { redirectUri }) }) }))),
  );
  handle('session.mcpOAuthCallback', async ({ appSessionId, serverName, callbackUrl, pressed }) =>
    bounded(() => refusedOr(async () => (await controls.mcpOAuthCallbackUrl(ready(appSessionId, pressed).client, { serverName, callbackUrl }), { ok: true as const }))),
  );
  // Each row with the context window a session in `cwd` would run it with (context-window.ts), worked out at every answer
  // and never cached: the settings it comes from change under a list that does not.
  const windowed = async <M extends { value: string }>(models: readonly M[], cwd: string | null, files?: SettingsFiles): Promise<M[]> => {
    try {
      return await withEffectiveWindows(models, { env: await captureEnv(), cwd, systemRoot: deps.systemRoot, files });
    } catch (error) {
      log(`the models' context windows were not worked out (${error instanceof Error ? error.message : String(error)})`);
      return [...models];
    }
  };
  // C10 start: every list_models answer also refreshes the catalogue cache
  handle('session.listModels', async (input) => {
    const answer = await read('list_models')(input);
    updateModels(input.appSessionId as AppSessionId, answer.models);
    return { ...answer, models: await windowed(answer.models, sessionOf(input.appSessionId).status().cwd) };
  });
  // C10 end
  handle('session.getSessionCost', read('get_session_cost'));
  handle('session.getBinaryVersion', read('get_binary_version'));

  // C10 start -----------------------------------------------------------------------------------------------------------
  const handleC10 = <N extends C10Command>(name: N, handler: (input: CommandInput<N>) => Promise<CommandOutput<N>>) => on(name, handler);

  // The catalogue before any session exists, for the route the caller names (the launch's binary version and that
  // route key the cache; with no route, the most recent catalogue of any) and, when it names one, the directory it
  // would launch in (whose settings may key it apart, debt wave 5; before that key's first list, the route's): with
  // `refresh`, the most recently launched ready session's list_models among that key's (a failure falls back to what
  // is cached, logged); otherwise the cache, else the built-in list. Bounded: its one control round trip runs under
  // `bounded`. P5 O7 M9: `route` before `gateway`; the machine route's catalogue is the legacy route's its resolved base
  // URL reaches (models-cache.ts effectiveBaseUrl, the start guard's resolution: the relay's, else the direct one, as
  // its launch is keyed), and while that cannot be resolved the direct one without a gateway model (no gateway list).
  handleC10('engine.models', async (input): Promise<ModelCatalogue> => {
    const { refresh, cwd } = input;
    const files: SettingsFiles = new Map(); // each settings file parsed once for this answer
    const machine = input.route === 'machine' ? await effectiveBaseUrl({ env: await captureEnv(), cwd: cwd ?? null, systemRoot: deps.systemRoot, files }).catch(() => null) : null;
    const gateway = input.route === undefined ? input.gateway : input.route !== 'machine' ? input.route : machine?.kind === 'resolved' ? legacyRouteOf(machine.baseUrl, RELAY_URL) : 'direct';
    const catalogue = await answerModels(refresh, gateway, cwd, files);
    const listed = input.route === 'machine' && machine?.kind !== 'resolved' ? catalogue.models.filter((model) => !isGatewayModel(model.value)) : catalogue.models;
    return { ...catalogue, models: await windowed(listed, cwd ?? null, files) };
  });
  const answerModels = async (refresh: boolean, gateway: 'gateway' | 'direct' | undefined, cwd: string | undefined, files?: SettingsFiles): Promise<ModelCatalogue> => {
    await modelsLoaded;
    // W13: the version the next launch would run, as the binary probe answers it (the tested one while none answers)
    const version = gateway === undefined ? TESTED_ENGINE_VERSION : ((await binaryProbe()).version ?? TESTED_ENGINE_VERSION);
    const route = gateway === undefined ? undefined : modelsKey(version, gateway);
    const key = gateway === undefined || cwd === undefined ? route : await catalogueKey(version, gateway, { env: await captureEnv(), cwd, files });
    const ready = await Promise.all(
      table
        .list()
        .filter((session) => refresh && session.lifecycle === 'ready' && session.control)
        .map(async (session) => ({ session, key: await modelKeys.get(session.status().appSessionId) })),
    );
    const asked = ready.filter((candidate) => candidate.key !== undefined && (key === undefined || candidate.key === key)).sort((a, b) => b.session.status().launchedAt.localeCompare(a.session.status().launchedAt))[0];
    if (asked?.session.control) {
      const askedKey = asked.key!;
      try {
        const answer = await bounded(() => controls.listModels(asked.session.control!, {}));
        await models.update(askedKey, answer.models);
        return { ...models.answer(askedKey), source: 'live' };
      } catch (error) {
        log(`engine.models: list_models failed (${error instanceof Error ? error.message : String(error)}); answering the cache`);
      }
    }
    return models.answer(key, route);
  };

  // The whole erase behind delete conversation: the state file and the journal directory, then `session.forgotten` so
  // main's attention service retires the id. Refused while a process is reserved; the host keeps nothing afterwards.
  // Immediate: no control round trip, answered once the erase is flushed.
  handleC10('session.forget', async ({ appSessionId }) => {
    assertSafeAppSessionId(appSessionId); // it deletes a file and a directory named after it
    const id = appSessionId as AppSessionId;
    await prestarts.endFor(id, 'session.forget'); // ticket 851, M2: an intent's discard ends its prestart, then as for no row
    const session = table.get(id);
    const state = session?.status().process;
    if (session && state !== 'exited') throw new HostCommandError({ code: 'internal', message: `already_live: process is ${state}` });
    // P5 O16 panel fix wave 1 (scalpel-1#3): a session held for adoption has no row until its adoption reserves one, and
    // its adopter reads the stored spec and resumes the journal meanwhile; it is live, as a launch's refusal reads it
    if (table.isAdopting(id)) throw new HostCommandError({ code: 'internal', message: 'already_live: process is being adopted' });
    // follow-up (the architect's ruling): an unattached session host of the session (no row, its engine running) is
    // stopped first, then the session forgotten, its `session.forgotten` clearing what it left
    // wave 1 verification: a stop not done keeps the record; the forget is refused, erasing nothing
    for (const { holderId, outcome } of await table.stopUnattached(id)) {
      log(`${id}: its unattached session host ${holderId} ${stopUnresolved(outcome) ? 'not stopped' : 'stopped'} before the forget (${outcome})`);
      if (outcome === 'incomplete' || outcome === 'unverified') throw new HostCommandError({ code: 'internal', message: `already_live: ${UNRESOLVED_STOP[outcome]}` });
    }
    // `exited` is set at the exit row, before the exit's queue and store saves land; `session.exited` settles after them
    // (session.ts handleExit), so waiting on it keeps a late save from recreating the state file erased below
    if (session) await session.exited;
    // a different row under the id is a relaunch; a row merely released meanwhile (a concurrent forget, the archive's
    // release) is not, and the erase below is idempotent
    const now = table.get(id);
    if (now && now !== session) throw new HostCommandError({ code: 'internal', message: `already_live: ${id} was relaunched` });
    table.release(id);
    streams.get(id)?.dispose();
    streams.delete(id);
    readings.delete(id); // board 951, Landing 3's xhigh review: its still-reading cursors with it
    placedSeams.delete(id);
    specs.delete(id);
    modelKeys.delete(id);
    // P2-A: the observed facts go with the conversation (an archive keeps them); no recovery from the journal can
    // commit while the erase runs, and the facts file goes after the journal it could be recovered from
    // SB-15, SB-17: retirement is permanent, so only mark a forget that passed all the guards. The service
    // marks it and queues the purge synchronously, before the first await after acceptance.
    // An incomplete erase leaves a retry marker for the next open and sweep; do not strand the conversation.
    const purge = deps.purgeAppSession?.(id).catch((error: unknown) => {
      if (!(error instanceof IndexStoreEraseError)) throw error;
      count('fs.store.eraseFailed');
      log(`[fs] transcript index: incomplete erase (${error.failures} items)`);
    });
    await Promise.all([observed.forget(id, () => store.forget(id)), purge]);
    emit('session.forgotten', { appSessionId: id });
  });
  // C10 end -------------------------------------------------------------------------------------------------------------

  // P5 O2 M2: the owner's Keep running mark, persisted first (the state file, so it holds across launches), then on the
  // row the host holds for the session, live or exited, whose status reports it. A session the host has neither a row
  // nor a state file for is unknown.
  on('session.setKeep', async ({ appSessionId, keep }) => {
    notHidden(appSessionId); // ticket 851, M2's review
    const id = appSessionId as AppSessionId;
    const session = table.get(id);
    if (!session && !(await store.exists(id))) throw unknownSession(appSessionId);
    await store.saveKeep(id, keep);
    table.get(id)?.setKept(keep);
    log(`${id}: keep running ${keep ? 'set' : 'cleared'}`);
    return { kept: keep };
  });

  // P2-A start (2026-10-09; X17) ---------------------------------------------------------------------------------------
  // What the engine last reported for a session: a row in the table (live or exited) answers its recorder's facts;
  // otherwise the file, recovered from the journal for launches it has not folded. Null for a session MAWS never ran.
  on('engine.observedFacts', async ({ appSessionId }) => {
    assertSafeAppSessionId(appSessionId);
    const id = appSessionId as AppSessionId;
    if (table.isHidden?.(id) === true) return null; // ticket 851, M2's review: no recovery, nothing persisted
    return (await table.get(id)?.observedFacts()) ?? observed.read(id);
  });
  // P2-A end ------------------------------------------------------------------------------------------------------------

  // R2 start: the renderer's asks of the engine's remote surface (shared/ipc/schema/session.ts, the R2 block). Bounded:
  // one control round trip each on the session's attached client, the host adding the surface and the client id;
  // `session.ui.answer` is immediate (the answer's flushed write).
  const handleR2 = <N extends R2Command>(name: N, handler: (input: CommandInput<N>) => Promise<CommandOutput<N>>) => on(name, handler);
  const clientAddress = ({ plugin, component, instanceId, client, module }: ClientAddress) => ({ plugin, component, instance_id: instanceId, client, module });
  const attached = (id: string): { session: EngineSession; client: ControlClient; address: { surface: 'desktop'; client_id: string } } => {
    const { session, client } = ready(id);
    if (!session.surface.attached) throw new HostCommandError({ code: 'internal', message: `session ${id} has no engine surface (the engine did not advertise ui_surface_v1)` });
    return { session, client, address: session.surface.address };
  };
  // One render on the session's attached client, for `session.ui.render` and `session.ui.renderSite` alike.
  const render = async ({ appSessionId, component, instanceId, props, viewport, contentRows, keyed }: CommandInput<'session.ui.renderSite'>): Promise<CommandOutput<'session.ui.render'>> => {
    const { client, address } = attached(appSessionId);
    const answer = await controls.uiRender(client, { ...address, component, instance_id: instanceId, props, ...(viewport && { viewport }), ...(contentRows !== undefined && { content_rows: contentRows }), ...(keyed && { keyed }) });
    return renderAnswerOf(answer, props);
  };
  handleR2('session.ui.render', async (input) => bounded(() => render(input)));
  // UX wave U2b: a render of a site outside the wire's closed set, checked against the host's own list
  handleR2('session.ui.renderSite', async (input) =>
    bounded(async () => {
      if (!RENDER_SITE_COMPONENTS.includes(input.component)) throw new HostCommandError({ code: 'invalid_input', message: notAskedMessage(input.component, RENDER_SITE_COMPONENTS) });
      return render(input);
    }),
  );
  handleR2('session.ui.press', async ({ appSessionId, plugin, handle, key, href, pressId }) =>
    bounded(async () => {
      const { session, client, address } = attached(appSessionId);
      session.markUsed(); // C12: a press is the human's use
      const answer = await controls.uiPress(client, { plugin, handle, ...(key !== undefined && { key }), ...(href !== undefined && { href }), ...(pressId !== undefined && { press_id: pressId }), ...address });
      return { handled: answer.handled, element: answer.element ?? null };
    }),
  );
  handleR2('session.ui.input', async ({ appSessionId, plugin, handle, kind, value, key, site, instanceId, ...asked }) =>
    bounded(async () => {
      const component = site ?? asked.component; // `site`: a place the closed `component` does not name
      const { session, client, address } = attached(appSessionId);
      session.markUsed();
      const answer = await controls.uiInput(client, { plugin, handle, kind, value, ...(key !== undefined && { key }), ...(component !== undefined && { component }), ...(instanceId !== undefined && { instance_id: instanceId }), ...address });
      return { handled: answer.handled, element: answer.element ?? null, value: answer.value ?? null };
    }),
  );
  handleR2('session.ui.select', async ({ appSessionId, plugin, handle, value, key, site, instanceId, ...asked }) =>
    bounded(async () => {
      const component = site ?? asked.component;
      const { session, client, address } = attached(appSessionId);
      session.markUsed();
      const answer = await controls.uiSelect(client, { plugin, handle, value, ...(key !== undefined && { key }), ...(component !== undefined && { component }), ...(instanceId !== undefined && { instance_id: instanceId }), ...address });
      return { handled: answer.handled, element: answer.element ?? null, value: answer.value ?? null };
    }),
  );
  handleR2('session.ui.focus', async ({ appSessionId, component, instanceId, isHeld, element, by }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      const answer = await controls.uiFocus(client, { component, instance_id: instanceId, is_held: isHeld, element, by, ...address });
      return { moved: answer.moved, element: answer.element ? { plugin: answer.element.plugin, key: answer.element.key } : null, deny: answer.deny ?? null };
    }),
  );
  handleR2('session.ui.scroll', async ({ appSessionId, component, instanceId, offset, by, bodyRows, contentRows, keyed }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      const answer = await controls.uiScroll(client, { component, instance_id: instanceId, offset, by, body_rows: bodyRows, content_rows: contentRows, ...(keyed && { keyed }), ...address });
      return { moved: answer.moved, offset: answer.offset ?? null, deny: answer.deny ?? null, followEnd: answer.follow_end === true };
    }),
  );
  handleR2('session.ui.panes', async ({ appSessionId }) => bounded(async () => rosterOf(await controls.uiPanes(attached(appSessionId).client, { client_id: SURFACE_CLIENT_ID }))));
  handleR2('session.ui.paneShow', async ({ appSessionId, id }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      return { shownId: (await controls.uiPaneShow(client, { id, ...address })).shown_id ?? null };
    }),
  );
  handleR2('session.ui.paneFocus', async ({ appSessionId, id }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      return { focusedId: (await controls.uiPaneFocus(client, { id, ...address })).focused_id ?? null };
    }),
  );
  handleR2('session.ui.close', async ({ appSessionId, id }) =>
    bounded(async () => {
      const { session, client, address } = attached(appSessionId);
      session.markUsed();
      return { closed: (await controls.uiClose(client, { id, ...address })).closed };
    }),
  );
  handleR2('session.ui.promptEdit', async ({ appSessionId, text, cursor, key, by }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      await controls.uiPromptEdit(client, { text, cursor, ...(key && { key }), by, ...address });
    }),
  );
  handleR2('session.ui.answer', async ({ appSessionId, requestId, answer }) => {
    try {
      return { outcome: await sessionOf(appSessionId).answerSurface(requestId as RequestId, answer) };
    } catch (error) {
      throw new HostCommandError({ code: 'invalid_input', message: error instanceof Error ? error.message : String(error) });
    }
  });
  // The mod client repair's U2: what arrived while no window was listening; the one claim of a notification; the answer to
  // a request `session.ui.asked` carried
  handleR2('session.ui.held', async ({ appSessionId }) => sessionOf(appSessionId).surface.held);
  handleR2('session.ui.claimNotification', async ({ appSessionId, id }) => ({ claimed: sessionOf(appSessionId).surface.claim(id) }));
  handleR2('session.ui.reply', async ({ appSessionId, requestId, answer }) => {
    try {
      return { outcome: await sessionOf(appSessionId).replySurface(requestId as RequestId, answer) };
    } catch (error) {
      throw new HostCommandError({ code: 'invalid_input', message: error instanceof Error ? error.message : String(error) });
    }
  });
  // A live edit of the message box with its answer. A command of its own: a host that knows it withholds the text from its
  // journal, one of an earlier build answers `unknown_command`.
  handleR2('session.ui.draftEdit', async ({ appSessionId, text, cursor, key, by }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      const answer = await controls.uiPromptEdit(client, { text, cursor, ...(key && { key }), by, ...address });
      return { text: answer.text ?? text, cursor: answer.cursor ?? cursor, runs: textRunsOf(answer.decorations ?? []), superseded: answer.superseded === true, unheard: answer.unheard === true };
    }),
  );
  handleR2('session.ui.clientModule', async ({ appSessionId, plugin }) =>
    bounded(async () => {
      const { hash, runtime, modules, limits, files, ...answer } = await controls.uiClientModule(attached(appSessionId).client, { plugin });
      const { nodes, depth, chars, values, dataDepth } = limits;
      return {
        plugin: answer.plugin, hash, runtime, limits: { nodes, depth, chars, values, dataDepth },
        modules: modules.map(({ module, entry, component }) => ({ module, entry, component })), files: files.map(({ key, source }) => ({ key, source })),
      };
    }),
  );
  handleR2('session.ui.clientPress', async ({ appSessionId, element, event, ...at }) =>
    bounded(async () => {
      const { session, client } = attached(appSessionId);
      session.markUsed();
      const answer = await controls.uiClientPress(client, { ...clientAddress(at), element, event });
      return { handled: answer.handled, reached: answer.reached ?? null };
    }),
  );
  handleR2('session.ui.clientMessage', async ({ appSessionId, data, ...at }) =>
    bounded(async () => {
      const { client, address } = attached(appSessionId);
      const answer = await controls.uiMessage(client, { ...clientAddress(at), data: data ?? null, ...address });
      return { handled: answer.handled, ...(answer.props !== undefined && { props: answer.props }) };
    }),
  );
  handleR2('session.ui.clientFault', async ({ appSessionId, phase, reason, ...at }) =>
    bounded(async () => ({ handled: (await controls.uiClientFault(attached(appSessionId).client, { ...clientAddress(at), phase, reason })).handled })),
  );
  // R2 end

  // E8 start: plugin and marketplace management (E8 execution document, M1; Interfaces "X2: plugins.*, marketplaces.*,
  // session.reloadSkills"). A read is one CLI run (about a second; the bridge's 10 s deadline is accepted) reduced to the
  // fields the widget shows; every mutation is an operation completing on `plugins.operation`; `session.reloadSkills` is
  // an operation beside `session.reloadPlugins`.
  const inventoryDeps = { userData: deps.userData, captureEnv };
  registerCustomizationInventory(on, inventoryDeps);
  const lookDeps: LookDeps = { captureEnv, plugins: listPlugins, marketplaces: listMarketplaces, manifests: (cwd, items, until) => manifestsFor(cwd, items, { listings, listPlugins: () => listPlugins(cwd, until), listMarketplaces: () => listMarketplaces(cwd, until) }) }; // RW10 G11
  registerLook(on, lookDeps);
  const setup = registerApply(on, { ...lookDeps, binary: binaryProbe, config: (...args) => plugins.config(...args), one: (...args) => plugins.one(...args), configure: (...args) => plugins.configure(...args), mcp: (...args) => plugins.mcp(...args), options: async (id, cwd) => optionsOf(await plugins.read(optionsLine(id), cwd)), cancel: (opId) => plugins.cancel(opId), reloadAll: (cwd) => plugins.reloadAll(cwd) });
  on('plugins.env', async () => {
    const [check, env] = await Promise.all([binaryProbe(), captureEnv()]);
    const home = env.HOME || homedir();
    // the engine's global config sits inside an override, else beside `~/.claude` (SPEC 03 §16.1; M2 review)
    const globalConfig = env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home, '.claude.json');
    // a failed probe answers its refusal in its own words, so the sheet names why it cannot run (M2 review, round two)
    return { binary: check.ok ? check.path : null, binaryError: check.ok ? null : (check.error ?? null), configHome: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), globalConfig };
  });
  // P2-B: the two listings are kept per cwd (`listings`, below), the manifest service's admission
  on('plugins.list', async ({ cwd }) => ({ plugins: await installedOf(listings.keepPlugins(cwd, await listPlugins(cwd)), cwd) }));
  on('plugins.available', async ({ cwd }) => ({ plugins: listing(await plugins.read(READ_LINES.available, cwd), availableOf) }));
  on('marketplaces.list', async ({ cwd }) => ({ marketplaces: listings.keepMarketplaces(cwd, await listMarketplaces(cwd)) }));
  on('plugins.install', async ({ cwd, binary, plugin, scope, acceptCommand }) => plugins.start('install', { plugin, scope, acceptCommand }, cwd, binary));
  on('plugins.update', async ({ cwd, binary, plugin, scope, acceptCommand }) => plugins.start('update', { plugin, scope, acceptCommand }, cwd, binary));
  on('plugins.uninstall', async ({ cwd, binary, plugin, scope, keepData }) => plugins.start('uninstall', { plugin, scope, keepData }, cwd, binary));
  on('plugins.enable', async ({ cwd, binary, plugin, scope }) => plugins.start('enable', { plugin, scope }, cwd, binary));
  on('plugins.disable', async ({ cwd, binary, plugin, scope }) => plugins.start('disable', { plugin, scope }, cwd, binary));
  on('plugins.cancel', async ({ opId }) => ({ cancelled: plugins.cancel(opId) }));
  // P4-AGG M4: Customize › Connectors' add and remove, the engine's `claude mcp add|remove` as operations of the same
  // runner (completing on `plugins.operation`; `plugins.cancel` stops them)
  on('connectors.add', async ({ cwd, binary, name, url, transport, scope }) => plugins.start('mcp-add', { name, url, transport, scope }, cwd, binary));
  on('connectors.remove', async ({ cwd, binary, name, scope }) => plugins.start('mcp-remove', { name, scope }, cwd, binary));
  // UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, §B, R3): a custom connector's
  // `claude mcp add-json`, the same action; immediately before its CLI starts, inside the runner's queue, the name is
  // checked against the page's folder's configuration with the reader the sheet's answer came from
  on('connectors.addJson', async ({ cwd, binary, name, scope, entry, folder }) =>
    plugins.start('mcp-add', { name, scope, entry }, cwd, binary, async () => nameCheckOutcome(await readCustomizationInventory(folder, inventoryDeps), name)));
  on('marketplaces.add', async ({ cwd, binary, source, scope }) => plugins.start('marketplace-add', { source, scope }, cwd, binary));
  on('marketplaces.update', async ({ cwd, binary, name }) => plugins.start('marketplace-update', { name }, cwd, binary));
  on('marketplaces.remove', async ({ cwd, binary, name, scope }) => plugins.start('marketplace-remove', { name, scope }, cwd, binary));
  on('session.reloadSkills', async ({ appSessionId }) => {
    const { id, client } = operation(appSessionId);
    return operations.start(id, 'session.reloadSkills', client, 'reload_skills', {});
  });
  // E8 end

  // P2-B start (2026-10-09): `plugins.manifest` (P2-B execution document §5.5): the views of the installations and
  // available entries the renderer names, read from files under the folders this host's own last listings for the cwd
  // named (one more listing for an item they do not name), nothing executed or fetched; a read like E8's, one bridge call
  on('plugins.manifest', async ({ cwd, items }) => ({ manifests: await manifestsFor(cwd, items, { listings, listPlugins: () => listPlugins(cwd), listMarketplaces: () => listMarketplaces(cwd) }) }));
  // P4-AGG M2: one marketplace's clone read whole for Discover's catalog, admitted by the same kept listing
  on('plugins.marketplaceManifest', ({ cwd, name }) => marketplaceManifestFor(cwd, name, { listings, listMarketplaces: () => listMarketplaces(cwd) }));
  // P4-AGG M2: the engine's own records of where installed Anthropic Directory plugins came from, in its plugins folder
  // (the override the engine honours, else <config>/plugins, as session-start-hooks.ts reads it)
  on('plugins.directoryProvenance', async ({ names }) => {
    const env = await captureEnv();
    const pluginsDir = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'plugins');
    return { pluginsDir, entries: await directoryProvenance(pluginsDir, names) };
  });
  // P2-B end

  // E1 start: the `maws` tool server's commands. A session this host does not hold has no ask and nothing pending;
  // answers that do not fit the ask's questions are invalid input, never written.
  const handleMaws = <N extends MawsCommand>(name: N, handler: (input: CommandInput<N>) => Promise<CommandOutput<N>>) => on(name, handler);
  handleMaws('maws.asks.list', async ({ appSessionId }) => ({ asks: table.get(appSessionId as AppSessionId)?.asks() ?? [] }));
  handleMaws('maws.ask.answer', async ({ appSessionId, askId, answers }) => {
    const session = table.get(appSessionId as AppSessionId);
    if (!session) return { outcome: 'not_pending' };
    try {
      return { outcome: await session.answerAsk(askId, answers) };
    } catch (error) {
      if (error instanceof AskAnswerMismatch) throw new HostCommandError({ code: 'invalid_input', message: error.message });
      throw error;
    }
  });
  handleMaws('maws.pane.answer', async ({ appSessionId, requestId, result }) => ({ outcome: table.get(appSessionId as AppSessionId)?.answerPane(requestId as RequestId, result) ?? 'not_pending' }));
  handleMaws('maws.artifact.captured', async ({ appSessionId, requestId, result }) => ({ outcome: table.get(appSessionId as AppSessionId)?.answerCapture(requestId as RequestId, result) ?? 'not_pending' })); // E2
  handleMaws('maws.artifact.exported', async ({ appSessionId, requestId, answer }) => ({ outcome: table.get(appSessionId as AppSessionId)?.answerExport(requestId as RequestId, answer) ?? 'not_pending' })); // P3-A M7
  // E3: main's answer to an agent's dataset refresh, by request id across the host's sessions (main-only)
  handleMaws('maws.artifact.datasetRefreshed', async ({ requestId, outcome }) => ({ outcome: deps.datasetRefresh?.answer(requestId, outcome) ?? 'not_pending' }));
  // E13: an agent's finished download, recorded once per path by the session that holds it
  handleMaws('maws.download.recorded', async (download) => {
    const session = table.get(download.appSessionId as AppSessionId);
    return { outcome: session ? await session.recordDownload({ ...download, appSessionId: download.appSessionId as AppSessionId }) : 'not_held' };
  });
  // E1 end

  // E3 start: the side-question log's commands. The log lives as long as the session's process does here (an exited
  // one stays readable until the session is forgotten or relaunched); a session this host does not hold has none.
  const handleSide = <N extends SideHostCommand>(name: N, handler: (input: CommandInput<N>) => Promise<CommandOutput<N>>) => on(name, handler);
  handleSide('side.question.list', async ({ appSessionId }) => ({ exchanges: table.get(appSessionId as AppSessionId)?.sideQuestions.list() ?? [] }));
  handleSide('side.question.clear', async ({ appSessionId }) => {
    table.get(appSessionId as AppSessionId)?.sideQuestions.clear();
    return {};
  });
  // E3 end

  // E10 start: the connect burst (E10 execution document, §Design 3 "Connect"), run synchronously at the client's ready
  // before any later event: every row in the table's order (its stream republishes the row's state, read from the
  // session since the stream keeps none, then the events no client received), then the budget, the plugin lists'
  // change and the latest event of every running plugin operation. A row with no stream here has none to send; a row
  // whose republish throws is logged and skipped, so it costs the rows after it and the host's state nothing.
  deps.onConnect?.(() => {
    for (const session of table.list()) {
      let id = 'a row whose status could not be read';
      try {
        const status = session.status();
        id = status.appSessionId;
        const catalog = session.catalog();
        streams.get(status.appSessionId)?.republish({
          status, queue: session.queue.recovered ? session.queue.state : null, brokerItems: session.brokerItems(), catalog: catalog.revision > 0 ? catalog : null,
        });
      } catch (error) {
        log(`the connect burst skipped ${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const hidden of prestarts.hidden()) emit('engine.prestart', { ...hidden, state: 'hidden' }); // ticket 851, M2 (R4-6): the welcome's hidden set
    emit('engine.budget', table.budgetState());
    emit('plugins.changed', {});
    for (const event of plugins.running()) emit('plugins.operation', event);
  });
  // E10 end

  // P5 O10 M7: lane B's operation ledger, compacted at the host's start, and the endpoint's two commands over the
  // handlers registered above (registered on the host's own `on`: host.op never runs itself)
  ops.settled = registerOps(hostOn, {
    // P5 O16 M3c: `orphanAtOpen` (O7 M4's option): a claim the last engine host left without a result (killed, or a run
    // that outlasted its exit order's bound across a handover) answers `expired`, and a replay runs nothing
    ledger: OpLedger.open(join(deps.userData, 'supervisor'), SUPERVISOR_FILES.ops, { log, orphanAtOpen: true }),
    // RW6: a Stop that came as a host.op is held to its binding more strictly than this Mac's own window's
    handler: (name) => {
      if (name === 'session.interrupt') return (input) => interrupt(true)(input as CommandInput<'session.interrupt'>);
      if (name === 'session.memoryAppend') return (input) => append(true)(input as CommandInput<'session.memoryAppend'>);
      return own.get(name);
    },
    artifactWrite: deps.artifactWrite ?? (() => undefined), // P5 O7 M5a
    status: (id) => {
      const status = table.get(id as AppSessionId)?.status();
      return status === undefined ? null : { launchId: status.launchId, engineSessionId: status.engineSessionId, turnId: status.turn?.id ?? null /* RW1: a bound Stop's turn */, process: status.process };
    },
    pending: (id, requestId) => streams.get(id as AppSessionId)?.pendingRequest(requestId as RequestId) ?? null,
    bound: (id, requestId, eventId) => table.get(id as AppSessionId)?.answersBound(requestId as RequestId, eventId) ?? false, // RL2's request-bound answer
    log,
  }).settled;

  return { table, plugins, setup, shutdown, adopt };
}

function throwing(error: Error): never {
  throw error;
}

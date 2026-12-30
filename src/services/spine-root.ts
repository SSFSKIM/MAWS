// The spine's root (P5 O3-C, docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, Interfaces §D; O3 §5, §6): the
// one function that composes the machine's services, from injected dependencies alone. `mawsd` calls it
// (src/mawsd/spine-seam.ts); main's embedded root, which called it until P5 O15 M2
// (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md), is gone, and the app imports nothing of it. It composes settings' machine half (as
// `openSpineData` opened it), the index with its session source, replay and the read model, attention's core, the owner
// channel and mods, the session service with intents, worktrees, prompt history, side threads, yield, observed facts
// and the sweep, the engine host's configure relays, the design-system defaults relay, the library's derived index and
// O9's lane A driver, in the order main composed them, and returns the one view staying code reads them through, and
// its stop. P5 O3-E M2: and, as its last parts, the checkouts (./checkouts-root.ts). P5 O4 M2: and after them the
// connectors (with the engine's MCP sign-in) and the owner's delivery, stopped before the checkouts; M3: the library's
// reads of a stored file and the catalog's machine half beside them.
//
// O3-A's refused run (contract O3X2; O3 Decision Log 11) is the root's: a run that does not hold `spine.lock` opens the
// index unavailable and starts none of the parts that write the machine's files or launch a session (attention's core,
// replays, lane A, the prompt history's commands, the worktree and session services, the owner channel, the sweep,
// yield, side threads, the configure and defaults relays, the retired custody's removal); the read model, the inert index source,
// observed facts and the library still answer, and the view says why the spine cannot be read.
import type { ShellSource } from '@shared/host/shell-env';
import { channel as diagnosticChannel } from 'node:diagnostics_channel';
import { readFile, realpath, rm } from 'node:fs/promises';
import { atomicWriteFile } from '@shared/fs/atomic-write'; // MAWS #974: the release ends still owed
import { hostname, totalmem } from 'node:os';
import { join } from 'node:path';
import { isActionable as archiveActionable, waits as archiveWaits } from '@shared/attention/kinds';
import type { ClientPort } from '@shared/client/port';
import { claudeConfigDir } from '@shared/engine/config-dir';
import type { AppSessionId, ProjectId, SessionId } from '@shared/graph/ids';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import { OpLedger } from '@shared/host/op-ledger';
import { ENGINE_PINNED_SIGN_IN_CAPABILITY } from '@shared/host/socket-protocol';
import type { HandlerContext } from '@shared/ipc/client'; // P5 O7 M5c
import type { CommandInput, CommandResult } from '@shared/ipc/schema';
import { exportHeldFor } from '@shared/delivery/export-hold'; // P5 O7 M5c
import { machineName, type Enrollment } from '@shared/machine/identity';
import type { ProjectsSource, RegistrySeam } from '@shared/machine/registry'; // the project registry
import type { MachineRef } from '@shared/machine/ref';
import { settingsPaths } from '@shared/settings/paths';
import type { ServicesBus } from '@shared/spine/bus';
import type { MachineSettingsService } from '@shared/spine/machine-settings';
import type { SpineView } from '@shared/spine/view';
import { startArtifactDefaults } from './artifacts/defaults';
import { startCatalogMachine } from './catalog/machine';
import { startCheckouts, type CheckoutsRoot } from './checkouts-root';
import { fileMisses, GIT_MISS_FILE } from './git/miss-memory'; // perf-under-load M19
import { DAEMON_FILES } from '@shared/daemon/files'; // perf-under-load M19
import { startConnectors } from './connectors';
import { fileKeyCustody } from './connectors/custody';
import { listenLoopback, type ListenLoopback } from './connectors/oauth-callback';
import { createRelayedCallbacks } from './connectors/relayed-callback'; // P5 O7 M5c
import { startSignIn } from './connectors/sign-in';
import { startDelivery } from './delivery';
import { ipcError } from '@shared/ipc/errors';
import { followView, openFileGrants } from './files/grants';
import { openFileLinks } from './files/links';
import { ownFolders } from './files/own';
import { uploadRootsOf } from './files/upload';
import { createGitRunner } from './git/runner';
import { WorktreeService } from './git/worktrees';
import { registerWorktreeHandlers } from './git/worktrees-register';
import { PromptHistory } from './history/prompt-history';
import { startIndexAttention } from './index/attention-service';
import { Index } from './index/index';
import { registerIndexHandlers } from './index/register';
import { registerReplayHandlers } from './index/replay';
import { appRoot, seedReplayFixtures } from './index/replay-fixtures';
import { IndexSessionSource } from './index/source';
import type { SessionStore } from './index/sessions'; // board 940
import { createAsks, type AsksService } from './lane-a/asks';
import { laneAAttention } from './lane-a/attention';
import { sminosHome } from './lane-a/discovery';
import { createLaneADriver, registerLaneA, type LaneAView } from './lane-a/driver';
import { createSheetService, registerSheet, type SheetService, type SheetStoreCalls } from './sheet/service'; // the question sheet's C3 M2
import { registerSheetRemote, type SheetBindings } from './sheet/remote'; // the question sheet's C6.1
import { feedSheetItems } from './sheet/attention'; // the question sheet's C3 M4
import { createTaskBoardService, type TaskBoardFiles, type TaskBoardService, type TaskBoardStore } from './task-board/service'; // the Task Board's B2 M1
import { TASK_BOARD_COPIES } from './task-board/files'; // the Task Board's B7 M2
import { boardOn } from './task-board/on'; // the Task Board's B3 M1
import { registerTaskBoard } from './task-board/register'; // the Task Board's B3 M1
import { createPeersListingService, type PeersListingService } from './peers/service'; // the Peers spec's M1
import { registerPeers } from './peers/register'; // the Peers spec's M1
import { createPeersSender, type PeersSender } from './peers/send'; // the Peers spec's M4
import { createFleetDoor, registerFleetDoor } from './fleet-door/service'; // the Fleet page
import { createChannelsService, type ChannelsService } from './channels/service'; // Fleet View's FV2 M1
import { createWordsService, type WordsService } from './words/service'; // the hosted store's H5 M4
import { watchBoard, type BoardWatch } from './task-board/watch'; // the Task Board's B3 M1
import { startBoardWaker, wakeOn, type BoardWaker } from './task-board/waker'; // the Task Board's B3 M4
import { feedBoardItems } from './task-board/attention'; // the Task Board's B3 M3
import { createTaskTexts, type TaskTexts } from './task-board/texts'; // the Task Board's B7c
import { startSheetTeller } from './sheet/owed'; // the question sheet's C5 M4
import { startLibrary } from './library';
import { registerLibraryReads } from './library/files';
import { registerMachineOps } from './machine-ops';
import { registerFolders } from './machine/folders'; // P5 O7 M9
import { registerSetupTrust, type SetupGuard } from './machine/setup'; // P5 O7 M9
import { startOwnerChannel } from './owner/register';
import { startChannel, type ChannelRecorder } from './channel/register'; // P5 O8 M7b
import { followGivenUp, startMessages } from './messages/register';
import type { MessagesService } from './messages/service';
import { startTeams } from './teams/service'; // the Fleet page
import { startTriage } from './triage/service'; // the attention sidebar
import { TerminalMod, terminalModSource } from './triage/terminal-mod';
import { startEngineConfigure } from './settings/engine-configure';
import { startHostConfigure } from './settings/host-configure';
import { startMachineSettings } from './settings/machine';
import type { LegacyRoute } from '@shared/engine/route'; // P5 O7 M9
import { legacyOfResolution, machineBaseUrl } from './sessions/machine-route'; // P5 O7 M9
import { sessionSettingsOf } from './settings/session-settings';
import { takeSpineLock, type SpineLock } from './settings/spine-lock';
import { splitSettingsFiles } from './settings/split';
import { readUserEngineDefaults } from './settings/user-engine-defaults';
import { sideThreadEvents, startSideThreads } from './side/side-threads';
import { startSessions, type HeldReplay } from './sessions';
import { transcriptPathOf, type SessionServiceDeps } from './sessions/context'; // the question sheet's C5: SessionServiceDeps
import { sessionPoint } from './sessions/point'; // RW6
import { summariesOf } from './sessions/summaries'; // RW10 G3
import { trashFor } from './sessions/e2e-trash';
import { InactiveArchive, scheduleInactiveArchive } from './sessions/inactive-archive';
import { BootstrapNotes, FileIntentStore } from './sessions/intents';
import { registerObservedFacts } from './sessions/observed';
import { readRecentTurns } from './sessions/recent-turns';
import { ReplaySeam } from './sessions/replay-seam';
import { readRestoredCost } from './sessions/restored-cost';
import { contextWindowOf } from '../engine-host/context-window';
import { SessionService } from './sessions/service';
import { prestartSwitchedOn } from './sessions/prestart'; // ticket 851, M3
import { engineHostSettled, registerSessionServiceHandlers } from './sessions/service-register';
import { registerSpawn } from './sessions/spawn'; // P5 O7 M4
import { startedIn } from './sessions/start-folder';
import { createSpineView } from './sessions/spine-view';
import { stopParts, type Part } from './stop-parts';
import { allSettling, Work, type Settling } from './work';
import { startYield } from './sessions/yield';
import { chatFoldersParent } from './sessions/chat-folders';
import { historyProject } from './history/prompt-history';
import { keptEnds, startReleaseEnder } from './sessions/release-end'; // MAWS #974
import { startHeldReader } from './sessions/held-reader'; // MAWS #974
import { HELD_TAKEN_FILE, readHeldTaken, serializeHeldTaken } from './sheet/held'; // MAWS #974
import { locateReleaseCli } from './sheet/release'; // MAWS #974

/**
 * A session's current transcript: the index row's path while it names the session's current engine session id (a
 * /clear or a fork leaves the row naming the earlier file), else where the engine writes that id's; null with no engine
 * session. The teller's and the board waker's last-writer reads (B3's whole-branch review: a stale row's file could say
 * MAWS wrote last while a terminal writes the current one) and the checkout reader's.
 */
async function currentTranscriptOf(known: string | null | undefined, record: { directory: string; engineSessionId: SessionId | null }, engineEnv: NodeJS.ProcessEnv): Promise<string | null> {
  if (record.engineSessionId === null) return null;
  return known?.endsWith(`/${record.engineSessionId}.jsonl`) ? known : transcriptPathOf(engineEnv, record.directory, record.engineSessionId);
}

/**
 * Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): a record's current transcript, read for
 * the transcript its facts describe. That is its engine session's, but between a continuation and the successor's first
 * write the old session's, which holds the whole conversation (the successor has no file yet). Null for no record or no
 * engine session.
 */
export async function transcriptOfRecord(sessions: Pick<SessionStore, 'get' | 'summaryOf' | 'describedSessionOf'>, appId: AppSessionId, engineEnv: NodeJS.ProcessEnv): Promise<string | null> {
  const record = sessions.get(appId);
  if (record === null) return null;
  return currentTranscriptOf(sessions.summaryOf(appId)?.transcriptPath, { directory: record.directory, engineSessionId: sessions.describedSessionOf(appId) }, engineEnv);
}

export interface SpineData {
  readonly lock: SpineLock;
  readonly refused: string | null; // why this run may not write the spine's files; null: it holds spine.lock
  readonly machineSettings: MachineSettingsService; // the machine half (O3X3), from which main composes the client half
  readonly paths: { client: string; machine: string };
  // P5 O7 M9: the engine's environment the machine route's legacy route is resolved under, told by startSpine (its
  // deps' login-shell capture); until then, setting the machine route as the default is refused
  bindEngineEnv?(shell: ShellSource): void;
  readonly systemRoot?: string; // P5 O7 M9: the tests' seam, the root the machine's managed settings are read beneath
}

// O3-A's data start (O3 §2, §3; contracts O3X2, O3X3): `spine.lock` before either settings file is migrated or written
// and before the index opens (startSpine); then, holding it, the split of a unified settings file, once, and the machine
// half. Refused, nothing is migrated and the machine half is read, never written. The lock is held for the process's
// life: released at its exit, never at a shutdown step, since the steps' promises settle after the last step is called
// and a writer still finishing (an intent's rename) must not run beside a candidate that took the lock.
// P5 O3-D M2 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §A, D26): a process that loads the spine
// more than once (`mawsd`) takes the lock once itself (`takeSpineLock`) and opens each load's data under it (`lock`),
// since the lock refuses this very process's second take; with none given, the one-shot form above (main's).
export async function openSpineData(profile: string, { build, lock: given, systemRoot }: { build: string; lock?: SpineLock; systemRoot?: string }): Promise<SpineData> {
  const paths = settingsPaths(profile);
  const lock = given ?? (await takeSpineLock(profile, { build }));
  if (!given) process.once('exit', lock.release);
  const split = lock.refused === null ? splitSettingsFiles(paths) : null;
  // P5 O7 M9: choosing `machine` writes, as the legacy field an older build here reads, the legacy route of the machine's
  // base URL resolved with no project (the user and managed settings, the global config, the engine's environment);
  // an uncertain resolution keeps the field as it is
  let shell: ShellSource | null = null;
  const legacyOfMachine = async (): Promise<LegacyRoute> => {
    if (shell === null) throw new Error('The machine route is not set as the default yet: the engine’s environment is still being read.');
    const login = shell;
    return legacyOfResolution(await machineBaseUrl({ env: await login.read(), shellAnswered: () => login.answered(), systemRoot }, { cwd: null }), machineSettings.state().gateway.defaultRoute);
  };
  const machineSettings = startMachineSettings(paths.machine, { refused: lock.refused ?? split?.machineRefused ?? null, unsplit: split?.unsplit, legacyOfMachine });
  return { lock, refused: lock.refused, machineSettings, paths, bindEngineEnv: (given) => void (shell = given), ...(systemRoot !== undefined && { systemRoot }) };
}

// P5 O3-D M2: `replay`, a host adapter that replays what it held while the spine loaded (mawsd's; sessions/index.ts).
// P5: `need`, a command waits on the engine host (mawsd wakes a parked one for it; main's host is never parked).
// The question sheet's C5 (M4, F38): `want`, the sheet's statement of need (mawsd's: the load becomes wanted, and a parked
// host is woken; resolves once a welcome is current); absent (a stand-in root's hosts), it resolves at once.
export type SpineHosts = Pick<HostSupervisor, 'dispatch' | 'onEvent' | 'onState' | 'onStreaming' | 'streaming' | 'snapshot' | 'setResync'> & { replay?: HeldReplay; need?(): void; want?(reason: 'sheet' | 'board' | 'held' /* MAWS #974 */): Promise<void>; handoverState?: HostSupervisor['handoverState'] /* O16 panel 1 */; peer?: HostSupervisor['peer'] /* P5 O7 M9: the engine host's welcome, for its capabilities */ };

export interface SpineDeps {
  profile: string; // <userData>, the daemon's profile (O3 §1)
  machine: MachineRef; // this machine
  data: SpineData;
  hosts: SpineHosts; // the engine host
  bus: ServicesBus;
  clientPort: ClientPort; // OX4
  interest(): ReadonlySet<AppSessionId>; // the machine's interest union (OX5), read by the sweep at each check
  browserSocket(appSessionId: AppSessionId): string | null; // the cua socket a launch is told (E13); O5's
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 8): the app bundles the
  // attached apps told (mawsd's front); none when absent
  appBundles?: () => readonly string[];
  checkTrash?(): Promise<void>;
  trash(path: string): Promise<void>; // the OS trash; the root applies the e2e seam (trashFor) itself
  shell: ShellSource; // the login shell's environment, this process's one owner of it (LoginShell)
  env: NodeJS.ProcessEnv;
  packaged: boolean;
  appPath: string; // the app's code (Electron's app.getAppPath()): replay fixtures' checkout
  devRoot: string; // the development app root: a scenario's relative path
  home: string;
  enrollment?: () => Enrollment | null; // the machine's (mawsd: its endpoint's in process, D38); main's root has none
  listenLoopback?: ListenLoopback; // P5 O4 M2: the OAuth callbacks' listener on this machine's loopback; tests give their own
  // the project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §H): what the index asks of
  // the machine's endpoint (mawsd: its endpoint's in process); none, `NO_REGISTRY`: no stored statement is made
  registry?: RegistrySeam;
  // the UX wave (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M2): whether the machine's ceiling refuses
  // a session started from another machine in `mode` (mawsd: its endpoint's policy as it stands when asked); a fork from
  // another machine is held to it where it is allocated. None (main's root, which no other machine reaches): every mode
  aboveCeiling?(mode: string): boolean;
  // Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-7): this root's owner of its prestarts, which
  // `mawsd`'s seam names at the load and releases as it disposes of the root; absent, the root prestarts nothing
  prestartOwner?: string;
  // Ticket 851, M3's review (finding 1): the path `browserSocket` names for a session, looked up with nothing set up (no
  // socket listens, no launch is marked, no capability tracked), for a prestart's spec; absent, a prestart names none
  browserSocketPath?(appSessionId: AppSessionId): string | null;
}

export interface SpineRoot {
  readonly view: SpineView;
  // P5 O3-D M2 (Interfaces §A, D27): no command or intercept of the spine's running, no session setup, recovery or
  // reconciliation, sweep run, attention write pass or lane A probe in flight (each part reports its own); a release
  // and a yield wait for it before `stop` closes the index. `busy` reads the same facts now.
  settled(): Promise<void>;
  busy(): boolean;
  stop(): void;
  // The Task Board's B3 M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20, Q23; HR4): a release or a
  // yield has begun, said before the seam waits for `settled()`, so a part that starts work of its own stops admitting
  // it. Each part registered for it is told in its own `try`, a throw logged and passed over; it returns nothing, holds
  // nothing and fails nothing. One-way: a release once begun never returns to loaded. The board's waker registers, and
  // the replays' fixture seed (it writes no further row).
  releasing?(): void;
  // P5 O3-D M6 (fix round 1; mawsd's discovery wake): whether the index holds the engine host's latest scan, its
  // discoveries applied (IndexSessionSource.discoveryApplied), and each time it comes to; and, later in the same pass, the
  // registry's holders folded (C4 M3, T29), which only that wake awaits. Optional for a stand-in root.
  discovery?: { generation(): number; applied(): boolean; onApplied(listener: () => void): () => void; onHoldersFolded(listener: (ok: boolean) => void): () => void };
  // P5 O8 M7b (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §O): the project channel's journal, to
  // which the endpoint's seam hands lane A's host messages (`EndpointServices.channel`); absent in a run refused the spine.
  channel?: ChannelRecorder;
  wakeWaited?: import('@shared/host/op-waited').WakeWaited;
  wakePressed?: import('@shared/host/op-waited').WakePressed; // RW10 G2
  // the project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §H): what the machine's
  // endpoint reads of the index (its declared rows and stored statements), which mawsd hands on while the spine is loaded;
  // asked only by mawsd's wiring (src/mawsd/projects-seam.ts), so building a root reads nothing of it
  projects?: () => ProjectsSource;
  // The question sheet's C3 M2 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §C): the sheet's service,
  // which C4's page server calls in process (the wire's `sheet.put` stamps `by: 'maws'`, and the page's lines are not the
  // app's); absent in a run refused the spine. With the hosted store's calls (H4), which the question kind's seam makes.
  sheet?: SheetService & SheetStoreCalls;
  // The Task Board's B2 M1 (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8): the board's service, the
  // `sminos task` readers and door, which B2's page server calls in process and B3 puts the wire over; absent in a run
  // refused the spine. B7: with its files, which the page's file routes read and stage through. The hosted store's H3
  // (M2): with the whole read and the one-line door its board kind reaches through mawsd's seam (src/mawsd/task-store-seam.ts).
  taskBoard?: TaskBoardService & TaskBoardFiles & TaskBoardStore;
  // The Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): what this Mac's sessions told the
  // person, which the page server calls in process; absent where the index is unavailable.
  messages?: MessagesService;
  // The questions terminal sessions asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md),
  // which the page server lists and answers in process; absent in a run refused the spine.
  asks?: AsksService;
  // The hosted store's H3 (M2): the sminos home `taskBoard` runs every command under, fixed for this root; null where it
  // cannot be found. mawsd's seam holds the board kind's stamp to it (src/mawsd/task-store-seam.ts).
  taskBoardHome?: () => Promise<string | null>;
  // The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P3, N5): the index's
  // bindings of engine sessions, read synchronously, which `sheet.session` answers and mawsd's seam hands the endpoint for
  // every hand-over of a sheet; absent in a run refused the spine.
  sheetBindings?: SheetBindings;
  // The Peers spec's M1 (§5, §11): the machine's listing, which main reaches by `peers.*` and FV2's sync will hold in
  // process; absent in a run refused the spine.
  peers?: PeersListingService;
  // Fleet View's FV2 M1 (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md): `sminos channel show` and
  // the channel door, which the endpoint's Fleet View kinds reach in process through mawsd's seam; absent in a run refused
  // the spine.
  channels?: ChannelsService;
  // The hosted store's H5 (M4, docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md): `sminos words act`, the
  // door a reply reaches, which the endpoint's `message` kind reaches in process through mawsd's seam; absent in a run
  // refused the spine.
  words?: WordsService;
}

const ASKS_KNOWN_MS = 15_000; // the open questions are told by then, whatever a bridge still owes

export function startSpine(deps: SpineDeps): SpineRoot {
  const { profile, data, hosts } = deps;
  // The login shell's environment (@shared/host/shell-env). What runs a command or reads a file asks at each use
  // (`engineEnv()`), so it has the shell's own answer as soon as there is one. What is kept for this root's life comes from
  // `lastingEnv`: the sminos home and the engine's config folder, which watches, readers and MAWS's own files there are
  // opened under, and the board's switches. Were one of those wrong, the daemon starts over (LoginShell.onMoved).
  const engineEnv = () => deps.shell.read();
  const lastingEnv = deps.shell.lasting();
  const machineSettings = data.machineSettings;
  data.bindEngineEnv?.(deps.shell); // P5 O7 M9: the machine route's legacy route resolves under the engine's environment
  const spineRuns = data.refused === null;
  const parts: Part[] = []; // in today's shutdown order (D21), each stopped whatever an earlier one threw
  const releasers: Part[] = []; // the Task Board's B3 M4 (HR4): the parts told when a release begins, each whatever an earlier one threw
  // P5 O3-D M2: every command and intercept the parts register counted while it runs, and what each part has in flight
  const commands = new Work();
  const bus = countingBus(deps.bus, commands);
  const settling: Settling[] = [commands];

  // C4: the index (<profile>/index.sqlite) answers the record side of session.*, and its session source folds the
  // engine host's store events into it once the host is ready; the read model starts the source (refused unstarted in
  // launch mode scenario) and stops it. P5 O3-A: unavailable, its file never opened, in a run refused the spine.
  const index = new Index(join(profile, 'index.sqlite'), { refused: data.refused, ...(deps.registry === undefined ? {} : { registry: deps.registry }) });
  void index.refreshOrgProjects({ machine: deps.machine, enrollment: deps.enrollment }); // P5 O6 M5: each project's org project, derived again at every start (OX3)
  // the project registry (Interfaces §F.6): a start that failed has its declared folder checked
  if (spineRuns) {
    const offStartFailed = bus.onEmitted('session.setup', ({ appSessionId, outcome }) => {
      if (outcome?.kind === 'error') index.startFailed(appSessionId);
    });
    parts.push(['folder checks', offStartFailed]);
  }
  // P5 O7 M9: a remote setup's home and what the folder list opened, which its handlers check again on this machine
  const setupGuard: SetupGuard = { where: { home: deps.home, platform: process.platform } };
  registerIndexHandlers(index, bus, setupGuard);
  registerFolders(bus.register, setupGuard); // P5 O7 M9: "+ Session"'s folder list on this machine
  const indexSource = new IndexSessionSource(index, hosts, { emit: bus.emit, interest: deps.interest }); // MAWS #1047: interest
  // C3's attention service over the index (its fallback file only when the index cannot be read); none when refused
  const attention = spineRuns
    ? startIndexAttention(index, {
        onEvent: (name, listener) => hosts.onEvent(name, listener),
        onState: (owner, listener) => hosts.onState(owner, listener),
        dispatch: hosts.dispatch,
        emit: bus.emit,
        register: bus.register,
        intercept: bus.intercept, // review finding 7 (obs 4): a mode set the engine answered out of auto answers auto mode unavailable
        fallbackFile: join(profile, 'attention.json'),
        seenNow: (id) => indexSource.seenNow(id), // the ruling (2026-10-30): an error a client shows as it arrives is seen, durably
        handingOver: () => hosts.handoverState?.('engine-host')?.state === 'draining', // O16 panel 1: a live handover keeps them
      })
    : null;
  // Replay (C4 M5): run in the engine host; the fixtures table lists the checkout's probe journals (none packaged), read
  // at the first listing (replay-fixtures.ts): never on the load, whose clients wait on it, nor once a release begins
  const seedFixtures = async (stopped: () => boolean) => {
    if (index.unavailable === null) await seedReplayFixtures(index.fixtures, appRoot(deps.appPath), stopped);
  };
  const replays = spineRuns ? registerReplayHandlers(index, hosts, bus, seedFixtures) : null;
  if (replays) parts.push(['replays', () => replays.dispose()]);
  if (replays) releasers.push(['replays', () => replays.release()]);
  // MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9): a session in a tab that no follow
  // delivers (a terminal's, not shown) has its failed turns told from its transcript's summary; its marks reach the owner
  // channel the same way (below). The index source tells only of sessions in interest (`deps.interest`)
  if (attention) parts.push(['transcript attention', indexSource.onTranscriptAttention((record, said) => attention.transcriptTurn(record.appId, record.engineSessionId!, said))]);
  if (attention) parts.push(['attention', () => attention.stop()]);
  if (attention) settling.push(attention.writing);

  let asks: AsksService | undefined; // made with lane A's list, below
  // P5 O9 M2, M6 (O3 Decision Log 13): the local lane A driver, the spine's: it writes <profile>/lane-a/ and drives the
  // sessions the index holds, so a run refused the spine starts none and its laneA.* commands have no handler (the
  // renderer starts empty). Each session the index holds for a terminal or a `--bg` job is probed for its sminos bridge,
  // under the sminos home from the process's environment, else the login shell's.
  if (attention) {
    const laneAHome = lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv));
    const laneA = createLaneADriver({
      watchContext: !deps.packaged && deps.env.MAWS_E2E === '1' ? diagnosticChannel('maws.lane-a.watch') : undefined,
      machine: deps.machine,
      home: laneAHome,
      userData: profile,
      // M5: a watched session's jobs are derived from its transcript: the path the index knows, else where the engine writes it
      transcript: async (appId, engineSessionId) => {
        if (index.unavailable !== null) return null;
        const record = index.sessions.get(appId);
        if (record?.engineSessionId !== engineSessionId) return null; // another transcript now: the driver follows the record
        // board 940: the transcript the record describes, the old session's until a continuation's successor writes one
        return index.sessions.summaryOf(appId)?.transcriptPath || transcriptPathOf(await engineEnv(), record.directory, index.sessions.describedSessionOf(appId) ?? record.engineSessionId);
      },
      // UX wave U8d M2: and its subagents, from the engine host's listing of their sidecars and its change
      subagents: async (appSessionId) => {
        const listed = (await hosts.dispatch('engine-host', 'fs.subagents', { appSessionId })) as CommandResult<'fs.subagents'>;
        if (!listed.ok) throw new Error(listed.error.message);
        return listed.value.agents;
      },
      onSubagentsChanged: (listener) => hosts.onEvent('fs.subagentsChanged', ({ appSessionId, agents }) => listener(appSessionId as AppSessionId, agents)),
      onHostStreaming: (listener) => hosts.onStreaming('engine-host', listener),
      emit: (name, payload) => void bus.emit(name, payload),
    });
    registerLaneA(laneA, bus.register);
    settling.push(laneA.probes);
    // M6: each bridged session's pending requests are attention items, and its digest reads its live state from the bridge
    // while the bridge is live (today's `foreign` otherwise). UX wave U7 (finding 3) and U1a (UC-1): the digest's phase and
    // tool come only from the session's last current view, so before a bridge's first snapshot the digest keeps its seed
    // and inside a reconnect the last snapshot's; its waiting count is, at all times, what the attention list holds as
    // waiting that stops the session (the list is the one holder of an answer the bridge took and has not settled).
    const views = new Map<AppSessionId, LaneAView>(); // each session's last current view
    const bridged = (appId: AppSessionId) => {
      const view = views.get(appId);
      if (view === undefined) return; // no current snapshot yet: the digest keeps what it had
      indexSource.setBridged(appId, { running: view.state.turn.running, pending: laneAItems.stopping(appId), tool: view.tool });
    };
    // Each session the index holds is probed, and each bridge that answers sends what it holds, some moments after the load
    const heardAll = () => indexSource.discoveryApplied() && indexSource.holdersFolded() && !laneA.probes.busy() && laneA.list().every(({ appSessionId, bridge }) => bridge !== 'live' || views.has(appSessionId as AppSessionId));
    const open = createAsks({
      ready: laneAHome.then(() => undefined, () => undefined).then(async () => {
        for (const end = Date.now() + ASKS_KNOWN_MS; Date.now() < end && !heardAll(); ) await new Promise<void>((wake) => void setTimeout(wake, 100).unref());
      }),
      title: (appId) => (index.unavailable === null ? (index.sessions.get(appId)?.title.text ?? null) : null),
      answer: (appId, request, given) => laneA.answer(appId, request, given),
    });
    asks = open;
    const laneAItems = laneAAttention({
      set: (appId, entries) => {
        open.set(appId, entries); // before the event that says it changed
        attention.setLaneAItems(appId, entries);
        bridged(appId); // an acceptance or a grace's end changes the list with no new view
      },
    });
    const offLaneAView = laneA.onChange((appId, view) => {
      const live = view !== null && view.state.bridge === 'live';
      if (!live) views.delete(appId);
      else if (view.fresh) views.set(appId, view);
      laneAItems.update(appId, view); // may call `set`, whose `bridged` reads what this view left stored
      if (live) bridged(appId);
      else indexSource.setBridged(appId, null);
    });
    const offLaneAAccepted = laneA.onAccepted((appId, request, at) => laneAItems.accepted(appId, request, at));
    parts.push(['lane A attention', () => {
      offLaneAView();
      offLaneAAccepted();
      laneAItems.stop();
    }]);
    if (index.unavailable === null) {
      for (const record of index.sessions.list({ includeArchived: true })) laneA.observe(record);
      const offLaneA = index.sessions.onChange((record, cause) => (cause === 'removed' ? laneA.forget(record.appId) : laneA.observe(record)));
      parts.push(['lane A', () => {
        offLaneA();
        laneA.stop();
      }]);
    } else parts.push(['lane A', () => laneA.stop()]);
  }

  // The question sheet's C3 M2 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §C, S3): the sheet's
  // service, beside lane A and under its condition: it follows every record under the same sminos home, joins each to the
  // index's session by its engine id, and appends through `sminos sheet put`, found only once there is a record to answer.
  // The question sheet's C5 (§R, F4, F5): the facts a launch reads of the sheet, from the same home promise the service
  // is given (a rejection, the test runner's refusal of the real home among them, names none) and from its reads.
  let sheet: (SheetService & SheetStoreCalls) | undefined;
  let sheetLaunches: SessionServiceDeps['sheet'];
  let sheetBindings: SheetBindings | undefined; // the question sheet's C6.1
  if (attention) {
    const home = lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv));
    const service = createSheetService({
      home,
      shell: deps.shell,
      env: deps.env,
      configHome: lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home)),
      sessionOf: (engineSessionId) => {
        const record = index.unavailable === null ? index.sessions.getByEngineId(engineSessionId as SessionId) : null;
        return record === null ? null : { appSessionId: record.appId, title: record.title.text, live: record.holder.kind !== 'none' };
      },
      onSessionsChanged: (listener) => (index.unavailable === null ? index.sessions.onChange(() => listener()) : () => {}),
      emit: (name, payload) => void bus.emit(name, payload),
    });
    registerSheet(service, bus.register);
    // C6.1: which app session's record names an engine session now, and that record's spawner, read from the index in
    // the step it is asked
    const bindings: SheetBindings = {
      ready: () => index.unavailable === null,
      conversationOf: app => index.sessions.get(app as AppSessionId)?.engineSessionId ?? null,
      of: (engineSessionId) => {
        const record = index.sessions.getByEngineId(engineSessionId as SessionId);
        // A newly joined continuation can still describe the old file. Only its first summary confirms the switch.
        const confirmed = record?.continuedFrom && record.engineSessionId !== engineSessionId && index.sessions.describedSessionOf(record.appId) === record.engineSessionId;
        return record === null ? null : { appSessionId: record.appId, ...(confirmed && { continuedFrom: record.continuedFrom }), launchedBy: record.launchedBy?.member ?? null, engineSessionId: record.engineSessionId, archived: record.archived };
      },
    };
    registerSheetRemote(service, bus.register, { bindings });
    sheetBindings = bindings;
    // M4 (§H): each open question of a record the index's session holds is an item of that session's list, none while
    // the session is archived; nothing else of the session moves (its digest counts the lane A list's stopping requests
    // alone)
    const offSheetItems = feedSheetItems(service, (appSessionId, items, silent) => attention.setSheetItems(appSessionId, items, silent), {
      archived: (appSessionId) => index.unavailable === null && index.sessions.get(appSessionId)?.archived === true,
      onChange: (listener) => (index.unavailable === null ? index.sessions.onChange((record) => listener(record.appId)) : () => {}),
    });
    parts.push(['sheet', () => {
      offSheetItems();
      service.stop();
    }]);
    sheet = service;
    sheetLaunches = { home: () => home.catch(() => null), read: (engineSessionId) => service.readStatus(engineSessionId) };
  }

  // The Task Board's B2 M1 (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8, P4): the board's service,
  // from the sheet's inputs, in every run that holds the spine. It reads nothing of the index, so lane A's condition is not
  // its own, and making it starts nothing: the command is found and run only when a board is asked for.
  let taskBoard: (TaskBoardService & TaskBoardFiles & TaskBoardStore) | undefined;
  let taskBoardHome: (() => Promise<string | null>) | undefined; // H3 M2: the home the service was given
  let boardWatch: BoardWatch | undefined; // B3 M4: the waker's triggers
  let taskTexts: TaskTexts | null = null; // B7c: the board's named text, which files' admission by name asks (below)
  let boardIsOn: Promise<boolean> = Promise.resolve(false); // B2's switch, asked once (Q2)
  let boardWaker: BoardWaker | null = null; // B3 M4 (§20): started below, where the session service is, when the switches say so
  if (spineRuns) {
    const home = lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv));
    const service = createTaskBoardService({
      home,
      shell: deps.shell,
      env: deps.env,
      configHome: lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home)),
      copies: join(profile, TASK_BOARD_COPIES), // B7 M2: the nameless copies of files and uploads, under the daemon's own profile
      wakes: () => (boardWaker === null ? null : boardWaker.running()), // B3 M4 (Q7): a read carries `wakesMaws` once a waker is started
    });
    // The Task Board's B3 M1 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §17, Q2, Q3): the wire over
    // the service, and the watch of the store's stamp, which runs a timer and a command only once B2's switch, asked
    // once here, says the board is on; off, it answers `{ on: false }` and the other commands answer what the service does
    boardIsOn = boardOn(deps.env, () => lastingEnv);
    const watch = watchBoard({ service, home, on: boardIsOn, wakes: () => boardWaker?.running() ?? false, emit: (state) => void bus.emit('taskBoard.changed', state), onShellAnswer: (listener) => deps.shell.onAnswer(listener) });
    boardWatch = watch;
    // The Task Board's B7c (MAWS issue 1055): the texts a session wrote on the board, from the watch's snapshot and the
    // closed tasks a window read, so it runs nothing; the session's record as the index holds it, none while it is not read
    const texts = createTaskTexts({ watch, session: (appId) => (index.unavailable === null ? (index.sessions.get(appId) ?? null) : null) });
    taskTexts = texts;
    registerTaskBoard(service, watch, bus.register, texts);
    // M3 (§19; Q9, Q10): each open blocking task whose target the index holds, and not archived, is a silent item of that
    // session's list, projected at each read of the watch and each change of the index; nothing while the board is off,
    // which the watch never reads
    const offBoardItems = attention
      ? feedBoardItems(watch, (appSessionId, items) => attention.setBoardItems(appSessionId, items), {
          byEngineId: (engineSessionId) => (index.unavailable === null ? (index.sessions.getByEngineId(engineSessionId as SessionId)?.appId ?? null) : null),
          archived: (appSessionId) => index.unavailable === null && index.sessions.get(appSessionId)?.archived === true,
          onChange: (listener) => (index.unavailable === null ? index.sessions.onChange((record) => listener(record.appId)) : () => {}),
        })
      : () => {};
    parts.push(['task board', () => {
      offBoardItems();
      texts.stop();
      watch.stop();
      service.stop();
    }]);
    taskBoard = service;
    taskBoardHome = () => home.then(
      (found) => found,
      () => null,
    );
  }

  // The Peers spec's M1 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5): the machine's listing, the one
  // reader of `sminos list` for rows, from the board's inputs, in every run that holds the spine. Making it starts
  // nothing: it reads when main asks or holds it, and offers the same listing in process (`SpineRoot.peers`).
  let peers: PeersListingService | undefined;
  let sender: PeersSender | undefined; // a reply to a message goes by it too
  if (spineRuns) {
    const inputs = {
      home: lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv)),
      shell: deps.shell,
      env: deps.env,
      configHome: lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home)),
      log: (line: string) => console.warn(line),
    };
    const service = createPeersListingService(inputs);
    sender = createPeersSender(inputs); // M4: the wake's guarded send and its receipt, from the same inputs
    const offChanged = registerPeers(service, sender, bus.register, () => void bus.emit('peers.listingChanged', {}));
    parts.push(['peers', () => {
      offChanged();
      service.stop();
    }]);
    peers = service;
  }

  // Fleet View's FV2 M1: the channels service, from the listing's inputs. Making it starts nothing: it runs a command
  // only when the endpoint's kinds ask (`SpineRoot.channels`), and registers none on the bus.
  let channels: ChannelsService | undefined;
  if (spineRuns) {
    const service = createChannelsService({
      home: lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv)),
      shell: deps.shell,
      env: deps.env,
      configHome: lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home)),
      log: (line) => console.warn(line),
    });
    parts.push(['channels', () => service.stop()]);
    channels = service;
    // The Fleet page's own lines at that door, for this Mac's threads, each proved again over a new listing
    if (peers !== undefined) registerFleetDoor(createFleetDoor({ channels: service, peers, runs: (session) => spineView.view.records().some((record) => record.engineSessionId === session && record.holder.kind === 'self') }), bus.register);
  }

  // The hosted store's H5 M4: the words service, from the same inputs. Making it starts nothing: it runs a command only
  // when the endpoint's `message` kind asks (`SpineRoot.words`), and registers none on the bus.
  let words: WordsService | undefined;
  if (spineRuns) {
    const service = createWordsService({
      home: lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv)),
      shell: deps.shell,
      env: deps.env,
      configHome: lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home)),
      log: (line) => console.warn(line),
    });
    parts.push(['words', () => service.stop()]);
    words = service;
  }

  // C5: the read side (launch mode, read model, the stub source in launch mode scenario). A relative scenario path is
  // the development app root's.
  const sessions = startSessions({
    env: deps.env, packaged: deps.packaged, appRoot: deps.devRoot, hosts, bus, indexSource,
    // tracker 2026-09-29: what a resumed process restored, by its transcript's last `cost-state`, from the transcript
    // the index knows for the session, else where the engine writes a launched session's
    restoredCost: async ({ appId, directory, engineSessionId }) => {
      if (engineSessionId === null) return null;
      const known = index.unavailable === null ? index.sessions.summaryOf(appId)?.transcriptPath : null;
      return readRestoredCost(known || (await transcriptPathOf(await engineEnv(), directory, engineSessionId)), engineSessionId);
    },
    // E3: a parent's side-thread rows, re-synthesised from the index (none while the index is unavailable)
    appEventsExtra: (appSessionId) => {
      if (index.unavailable !== null) return [];
      try {
        return sideThreadEvents(index, appSessionId);
      } catch (error) {
        console.warn(`[side] ${appSessionId}: the side-thread rows could not be read: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }
    },
  });
  const sessionsDir = join(profile, 'sessions');
  const intents = new FileIntentStore(join(sessionsDir, 'intents'));
  let sessionService: SessionService | null = null;
  let checkoutsRoot: CheckoutsRoot | null = null; // RW9 F6: made after the services that ask it for a folder
  // The view (Interfaces §B; D9, D10): what the renderer is told, backed by the parts above; its `acquire` the session
  // service's, below, which a refused run does not start
  const spineView = createSpineView({
    mode: sessions.mode,
    model: sessions.model,
    index,
    intents,
    tap: bus.onEmitted,
    acquire: (id, reason) => (sessionService ? sessionService.acquire(id, reason) : Promise.reject(new Error(`MAWS cannot reach its sessions this run: ${data.refused}`))),
  });
  parts.push(['sessions', () => sessions.stop()], ['view', () => spineView.stop()]);
  // RW10 G3: what the endpoint's `summaries` feeds are made from
  bus.register('session.summaries', (asked, { reader }) => summariesOf(index, sessions.model, asked, reader));
  // P5 O3-D M5b (Interfaces §F): files' admission read for main's mirror of the view on the daemon shape, as the view
  // answers it in process ([] while the index is unavailable)
  bus.register('library.fileLinkedPaths', async ({ appSessionId }) => ({ paths: await spineView.view.fileLinkedPaths(appSessionId as AppSessionId) }));
  // registered after the read model's stop, so the index source has stopped before the index it reads closes
  parts.push(['index', () => index.close()]);

  // C7: the prompt history (MAWS's own file; the terminal's read only) and the resume chooser's preview, under the
  // engine's environment (its config directory, where it writes a session's transcript). D24: they answer the machine's
  // engine configuration and the machine's files.
  const engineConfigDir = lastingEnv.then((env) => claudeConfigDir(env, env.HOME || deps.home));
  const userDefaults = async () => readUserEngineDefaults(await engineConfigDir);
  // P2-D: the resume chooser's preview read, from the transcript path the index keeps, else where the engine writes a
  // launched session's transcript (the stub source intercepts it in launch mode scenario)
  bus.register('session.recentTurns', async ({ appSessionId, limit }) => {
    const id = appSessionId as AppSessionId;
    const record = index.unavailable === null ? index.sessions.get(id) : null;
    const known = record ? index.sessions.summaryOf(id)?.transcriptPath : null;
    const path = known || (record?.engineSessionId ? await transcriptPathOf(await engineEnv(), record.directory, record.engineSessionId) : null);
    return readRecentTurns(path, limit);
  });
  // a session's record from the read model (both launch modes), else the index; none for an unstarted session
  const recordOf = (appSessionId: AppSessionId) => {
    try {
      return sessions.model.record(appSessionId) ?? index.sessions.get(appSessionId);
    } catch {
      return null; // the index is unavailable
    }
  };
  const history = engineConfigDir.then((configDir) => new PromptHistory({
    file: join(profile, 'prompt-history.jsonl'),
    configDir,
    session: (appSessionId) => {
      const record = recordOf(appSessionId);
      return record && { directory: record.directory, engineSessionId: record.engineSessionId };
    },
  }));
  if (spineRuns) {
    bus.register('session.history.list', async ({ appSessionId, limit }, { reader }) => ({ entries: await (await history).list(appSessionId as AppSessionId, limit, reader) }));
    bus.register('session.history.append', async ({ appSessionId, display, pastedContents, project, conversation }) => {
      await (await history).append(appSessionId as AppSessionId, display, pastedContents, historyProject(project ?? null, intents.get(appSessionId as AppSessionId)), conversation);
    });
  }

  // C10, P2-C: the worktree service, the owner channel, the session service and the sweep, only while this run holds
  // spine.lock; refused, none starts and their commands have no handler
  let engineConfigure: ReturnType<typeof startEngineConfigure> | null = null;
  let channel: ChannelRecorder | undefined; // P5 O8 M7b
  if (spineRuns) {
    // the worktree service (M2): git.worktree.*, every git mutation MAWS makes, with occupancy from holder authority
    const worktrees = new WorktreeService({ git: createGitRunner(), holders: { dispatch: hosts.dispatch, sessions: index.sessions } });
    registerWorktreeHandlers(worktrees, bus);
    // P2-C: the owner channel's launch half (mods.* over the index, the to-human lane's decision for every launch) and
    // its marks, answers and attention items, over the machine half's settings (D12)
    const ownerChannel = startOwnerChannel({
      index, settings: () => machineSettings.state(), engineEnv, onEvent: (name, listener) => hosts.onEvent(name, listener), register: bus.register,
      attention: attention!, dispatch: hosts.dispatch, onHostState: (listener) => hosts.onState('engine-host', listener), onStreaming: (listener) => hosts.onStreaming('engine-host', listener),
      streaming: () => hosts.streaming('engine-host'), emit: (name, payload) => void bus.emit(name, payload), onSettings: (listener) => machineSettings.onChange(() => listener()),
      foldSummariesChanged: () => void bus.emit('mods.foldSummariesChanged', {}), // UX wave U2b (panel finding 3)
      onTranscriptAttention: (listener) => indexSource.onTranscriptAttention(listener), // MAWS #1047
    });
    parts.push(['owner channel', ownerChannel.stop]);
    settling.push(ownerChannel.work);
    // P5 O8 M7b: the project channel's journal, lane B's entries read from the same batches and the owner channel's states;
    // the question sheet's C5 (§Z): and a sheet question's outcome from the sheet's records, where the service runs
    const projectChannel = startChannel({ index, onEvent: (name, listener) => hosts.onEvent(name, listener), onEmitted: bus.onEmitted, register: bus.register, emit: bus.emit, ...(sheet === undefined ? {} : { sheet }) });
    parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['project channel', projectChannel.stop]); // stopped before the index it records into closes: a sheet's read may settle after
    channel = projectChannel;
    // The session service (M3): intents, start, fork, archive, delete, rename and the trust check, reading the global
    // config and the store with the environment the engine receives. Its start resets every stale `self` holder at once
    // (D-16), then forgets stale bootstrap ids and reconciles interrupted handoffs once the engine host answers.
    // MAWS #974: an archive or a delete ends sminos's release of the session, `sminos release <id> --end`, sminos found
    // wherever the session's engine could have loaded it, under the engine's environment; what is still to be ended is
    // kept in the profile, so a spine that unloads mid-ladder leaves it to the next load
    const releaseEndsFile = join(profile, 'release-ends.json');
    const releaseEnder = startReleaseEnder({
      locate: async ({ cwd }) => {
        const shell = await engineEnv();
        return locateReleaseCli({ env: deps.env, shell, configHome: claudeConfigDir(shell, shell.HOME || deps.home), cwd });
      },
      kept: {
        read: () => readFile(releaseEndsFile, 'utf8').then((text) => keptEnds(JSON.parse(text) as unknown), (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? [] : Promise.reject(error))),
        write: (ends) => atomicWriteFile(releaseEndsFile, JSON.stringify(ends)),
      },
      log: (line) => console.warn(line),
    });
    parts.push(['release end', () => releaseEnder.stop()]);
    const service = new SessionService({
      index,
      releaseEnd: (target) => releaseEnder.end(target), // MAWS #974
      host: {
        dispatch: hosts.dispatch,
        onEvent: (name, listener) => hosts.onEvent(name, listener),
        ready: () => engineHostSettled(hosts),
        onReady: (listener) => hosts.onStreaming('engine-host', listener), // E10: a recovery deferred while the host was unreachable
        need: () => hosts.need?.(),
        capabilities: () => hosts.peer?.('engine-host')?.capabilities ?? null, // P5 O7 M9: engine.route-machine
      },
      git: createGitRunner(),
      worktrees,
      folders: () => checkoutsRoot?.folders ?? null, // RW9 F6
      intents,
      bootstraps: new BootstrapNotes(join(sessionsDir, 'bootstraps')),
      userData: profile,
      chatFolders: chatFoldersParent({ profile, env: deps.env, home: deps.home, platform: process.platform }),
      shellAnswered: () => deps.shell.answered(),
      env: lastingEnv, // and each answer of the shell after it (setEnvironment, below)
      emit: bus.emit,
      checkTrash: deps.checkTrash,
      trash: trashFor(deps.env, deps.trash), // the e2e seam (MAWS_E2E_TRASH_DIR) or the OS trash
      port: deps.clientPort, // session.revealPath
      replay: ReplaySeam.fromEnv(deps.env, deps.devRoot), // the e2e seam (MAWS_E2E_REPLAY_FIXTURES)
      settings: () => sessionSettingsOf(machineSettings.state(), machineSettings.defaultRoute(), machineSettings.mawsTools()), // C11: the route, the relay policy and the subagent model; P5 O7 M9: the machine's default route; board ticket 421: its default set of MAWS's tools
      userDefaults, // W3: the user's defaultMode seeds a new intent's mode (read only)
      launchGate: () => engineConfigure!.launchGate(), // C12: a launch waits for the host to hold the binary settings name
      browserBackend: deps.browserSocket, // E13
      ownerChannel: ownerChannel.launches, // P2-C
      ...(sheetLaunches ? { sheet: sheetLaunches } : {}), // the question sheet's C5: a launch's sheet facts
      acquisitions: sessions.model, // P2-A (X16): the digest's availability follows each acquisition
      released: (appSessionId) => sessions.model.digest(appSessionId)?.released !== undefined, // RW10 G2
      systemRoot: data.systemRoot, // P5 O7 M9: the machine route's managed settings (the tests' seam)
      ...(deps.aboveCeiling === undefined ? {} : { aboveCeiling: deps.aboveCeiling }), // the UX wave (U9, M2)
      // ticket 851, M3 (D9, R4-7); its review (Decision Log 13): the engine host's connection is its welcome while ready
      ...(deps.prestartOwner !== undefined && prestartSwitchedOn(deps.env, sessions.mode) && {
        prestart: {
          owner: deps.prestartOwner,
          link: () => (hosts.snapshot('engine-host').state === 'ready' ? (hosts.peer?.('engine-host') ?? null) : null),
          browserSocketPath: (appSessionId: AppSessionId) => deps.browserSocketPath?.(appSessionId) ?? null,
        },
      }),
    });
    const unintercept = registerSessionServiceHandlers(service, bus, sessions.mode); // P5 O3-D M4: the rewind repair's intercepts in launch mode index only
    registerSpawn(bus, { sessions: service, recorded: (id) => index.sessions.get(id) !== null, projects: () => index.projects.list({ includeHidden: true }), folders: () => checkoutsRoot?.folders ?? null }); // P5 O7 M4: a spawn from another device
    registerSetupTrust(bus.register, service, setupGuard); // P5 O7 M9: a remote setup's trust read, guarded
    sessionService = service;
    settling.push(service.work);
    parts.push(['shell environment', deps.shell.onAnswer(() => void engineEnv().then((env) => service.setEnvironment(env)))]);
    // The question sheet's C5 (M4, §W): the teller, where the sheet service and the session service both are. It tells
    // the engine host what each session's sheet shows owed, and starts a session with no process that MAWS ran last; it
    // reads the link's welcome and never dispatches to learn it, and wakes a parked host only through `want`.
    // a session's transcript, as the teller and the board's waker read who wrote it last (currentTranscriptOf)
    const transcriptOf = async (appSessionId: AppSessionId): Promise<string | null> => transcriptOfRecord(index.sessions, appSessionId, await engineEnv());
    // RW6 (X4): where a session's conversation stands, for the endpoint to state of one no engine host runs
    if (index.unavailable === null) {
      const read = sessionPoint({ userData: profile, record: (id) => index.sessions.get(id), transcriptOf });
      bus.register('session.point', ({ appSessionId }) => read(appSessionId as AppSessionId));
    }
    if (sheet !== undefined && index.unavailable === null) {
      const teller = startSheetTeller({
        sheet,
        host: {
          welcomed: () => {
            const peer = hosts.snapshot('engine-host').state === 'ready' ? (hosts.peer?.('engine-host') ?? null) : null;
            return peer === null ? null : { lists: (capability) => peer.capabilities.includes(capability) };
          },
          dispatch: hosts.dispatch,
          onLink: (listener) => {
            const offStreaming = hosts.onStreaming('engine-host', listener);
            const offState = hosts.onState('engine-host', (state) => (state.state === 'ready' ? undefined : listener()));
            return () => {
              offStreaming();
              offState();
            };
          },
          want: (reason) => hosts.want?.(reason) ?? Promise.resolve(),
        },
        sessions: {
          record: (appSessionId) => index.sessions.get(appSessionId),
          onChange: (listener) => index.sessions.onChange((record) => listener(record.appId)),
          transcriptOf,
          acquire: (appSessionId, reason, options) => service.acquire(appSessionId, reason, options),
          onMessageCleared: (listener) => service.onMessageCleared(listener), // the branch review, finding 5
        },
        log: (line) => console.warn(line),
      });
      parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['sheet teller', () => teller.stop()]); // stopped before the index it reads closes
    }
    // The Task Board's B3 M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20; Q14 to Q19, Q23): the
    // waker, where the board's service and the session service both are, with the attention list and the index, once
    // the board's switch and the wake switch both say on. It starts a MAWS-run session an act asked to wake and has the
    // door tell it; it writes nothing into a session. Its passes are the root's work, and a release tells it first.
    if (taskBoard !== undefined && boardWatch !== undefined && attention && index.unavailable === null) {
      const board = taskBoard;
      const watch = boardWatch;
      const waking = new Work();
      settling.push(waking);
      let released = false; // a release began, or the root stopped, before the switches answered
      void Promise.all([boardIsOn, wakeOn(deps.env, () => lastingEnv)]).then(([on, wake]) => {
        if (!on || !wake || released) return;
        boardWaker = startBoardWaker({
          board,
          watch,
          sessions: {
            byEngineId: (engineSessionId) => index.sessions.getByEngineId(engineSessionId as SessionId),
            onChange: (listener) => index.sessions.onChange((record) => listener(record.appId)),
            transcriptOf,
            acquire: (appSessionId, reason, options) => service.acquire(appSessionId, reason, options),
            onMessageCleared: (listener) => service.onMessageCleared(listener),
          },
          host: { onWelcome: (listener) => hosts.onStreaming('engine-host', listener), want: (reason) => hosts.want?.(reason) ?? Promise.resolve() },
          work: waking,
          // the probe answered: a read carries the new `wakesMaws`, so the windows' state and the cards follow it
          onRunning: () => void board.board().then((read) => watch.feed(read)),
          log: (line) => console.warn(line),
        });
      });
      releasers.push(['board waker', () => {
        released = true;
        boardWaker?.quiesce();
      }]);
      parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['board waker', () => {
        released = true;
        boardWaker?.stop();
      }]); // stopped before the index it reads closes
    }
    // MAWS #974 (sessions/held-reader.ts): a session MAWS released that sminos holds a message for is started, nothing
    // sent; the listing is watched while the spine is loaded (mawsd's own watch loads it otherwise: held-watch.ts)
    if (index.unavailable === null) {
      const holding = new Work();
      settling.push(holding);
      const heldTakenFile = join(profile, HELD_TAKEN_FILE);
      const heldReader = startHeldReader({
        home: lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv)).catch(() => null), // a test runner's refusal of the real home: nothing watched
        sessions: {
          byEngineId: (engineSessionId) => index.sessions.getByEngineId(engineSessionId as SessionId),
          onChange: (listener) => index.sessions.onChange((record) => listener(record.appId)),
          acquire: (appSessionId, reason, options, bound) => service.acquire(appSessionId, reason, options, bound),
          onMessageCleared: (listener) => service.onMessageCleared(listener), // "Back to editing" (the L4 panel's scalpel-1#3)
        },
        taken: { read: () => readHeldTaken(heldTakenFile), write: (taken) => atomicWriteFile(heldTakenFile, serializeHeldTaken(taken)) }, // read by mawsd's watch too
        host: { want: () => hosts.want?.('held') ?? Promise.resolve() },
        work: holding,
        log: (line) => console.warn(line),
      });
      releasers.push(['held reader', () => heldReader.quiesce()]);
      parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['held reader', () => heldReader.stop()]); // stopped before the index it reads closes
    }
    // The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md): what the person did with each
    // session, from the windows and from the files a terminal's commands leave under the engine's config home
    const terminalMod = new TerminalMod({ source: terminalModSource(deps.appPath), configHome: engineConfigDir });
    if (spineRuns) void terminalMod.refresh().catch((error: unknown) => console.warn('[triage] the terminal commands were not updated:', error));
    const triage = startTriage({
      terminalMod,
      index, attention: (id) => sessions.model.attention(id), register: bus.register, emit: bus.emit,
      directory: engineConfigDir.then((dir) => join(dir, 'maws', 'triage')),
      generation: () => indexSource.discoveryGeneration(),
      capable: () => indexSource.triageCapable(),
      ready: () => indexSource.discoveryApplied() && indexSource.holdersFolded(),
      onReady: (listener) => {
        const offs = [indexSource.onDiscoveryApplied(listener), indexSource.onHoldersFolded(listener)];
        return () => offs.forEach((off) => off());
      },
    });
    parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['triage', () => triage.stop()]); // stopped before the index it writes closes
    const teams = startTeams({ index, register: bus.register, emit: bus.emit });
    parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['teams', () => teams.stop()]);
    // The sweep keeps the machine's interest union (D11): on the embedded shape main's interest report's set
    const inactiveArchive = new InactiveArchive({
      index, git: createGitRunner(), status: (id) => sessions.model.engineStatus(id),
      waiting: (id) => sessions.model.attention(id).some((item) => archiveWaits(item) && archiveActionable(item)),
      archive: (id, eligible, stillEligible) => service.archive(id, { onlyIfIdle: true, eligible, stillEligible }),
      discovered: (engineSessionId) => triage.archiveReady() && indexSource.discoveryCurrent(engineSessionId), // a closed app's CLI use is read first
      interest: deps.interest,
      snoozed: (id) => triage.keeps(id),
      activity: (id) => {
        const digest = sessions.model.digest(id);
        const times = [digest?.turnStartedAt, digest?.lastTurnEndedAt].flatMap((at) => at ? [Date.parse(at)] : []).filter(Number.isFinite);
        return times.length ? Math.max(...times) : null;
      },
    });
    // P5 O3-D M2: a sweep's run counted to its end, whether a command or its schedule started it
    const sweeping = new Work();
    settling.push(sweeping);
    const sweep: Pick<InactiveArchive, 'ready' | 'run'> = { ready: () => inactiveArchive.ready(), run: (...args) => sweeping.track(inactiveArchive.run(...args)) };
    bus.register('session.archiveOlder', async ({ days, projectId }) => {
      await triage.beforeArchive();
      return sweep.run(days, projectId as ProjectId | null);
    });
    parts.push(['inactive archive', scheduleInactiveArchive(sweep, () => machineSettings.state().sessions.archiveInactiveDays, (changed) => machineSettings.onChange(() => changed()), triage.onArchiveReady)]);
    service.start().catch((error: unknown) => console.error('[sessions] the session service failed to start:', error));
    parts.push(['session service', () => (unintercept(), service.dispose())]); // P5 O3-D M2: a startup still waiting resumes into nothing
  }
  // P2-A (X17): the engine host's observed facts, beside session.digests, and what the session's transcript says of itself
  registerObservedFacts(hosts.dispatch, bus, {
    pathOf: async (appSessionId) => (index.unavailable === null ? transcriptOfRecord(index.sessions, appSessionId, await engineEnv()) : null),
    windowOf: async (appSessionId, model) => {
      const cwd = index.sessions.get(appSessionId)?.directory || null;
      return contextWindowOf(model, { env: await engineEnv(), cwd, systemRoot: data.systemRoot });
    },
    cost: (appSessionId, totalUsd) => sessions.model.recordedCost(appSessionId, totalUsd),
  });
  // W7: a live MAWS process yields when a terminal or job that resumed its session starts writing into it; E3: each
  // live turn end of a side thread summarises it in its parent's transcript. Neither in a run refused the spine.
  if (spineRuns) {
    parts.push(['yield', startYield({ dispatch: hosts.dispatch, onEvent: (name, listener) => hosts.onEvent(name, listener), sessions: index.sessions, emit: bus.emit })]);
    parts.push(['side threads', startSideThreads({ onEvent: (name, listener) => hosts.onEvent(name, listener), emit: bus.emit, sessions: index.sessions, sideThreads: index.sideThreads })]);
  }

  // C11, C12, E10: the machine settings' relays to the engine host (engine.configure and the budget's policy, the idle
  // time, the design-system defaults), over the machine half (D12). A run refused the spine pushes none, so nothing it
  // read before the holder changed a setting overwrites what the holder pushed; nor does it remove anything here.
  // W13: custody of a pinned copy is retired; the copy an earlier run kept under <profile>/engine/ is removed.
  if (spineRuns) void rm(join(profile, 'engine'), { recursive: true, force: true }).catch((error: unknown) => console.warn('[engine] could not remove the retired custody copy', error));
  const onMachineSettings = (listener: (settings: ReturnType<MachineSettingsService['state']>) => void) => machineSettings.onChange(listener);
  if (spineRuns) {
    const configure = startEngineConfigure({
      settings: () => machineSettings.state(),
      onSettingsChanged: onMachineSettings,
      hostState: () => hosts.snapshot('engine-host'),
      onHostState: (listener) => hosts.onState('engine-host', listener),
      dispatch: (config) => hosts.dispatch('engine-host', 'engine.configure', config) as Promise<CommandResult<'engine.configure'>>,
      dispatchPolicy: (policy) => hosts.dispatch('engine-host', 'engine.policy.set', policy) as Promise<CommandResult<'engine.policy.set'>>,
      totalMemBytes: totalmem(),
    });
    engineConfigure = configure;
    parts.push(['engine configure', configure.stop]);
    parts.push(['host configure', startHostConfigure({
      settings: () => machineSettings.state(),
      onSettingsChanged: onMachineSettings,
      hostState: () => hosts.snapshot('engine-host'),
      onHostState: (listener) => hosts.onState('engine-host', listener),
      dispatch: (input) => hosts.dispatch('engine-host', 'host.configure', input) as Promise<CommandResult<'host.configure'>>,
      env: deps.env,
    })]);
  }
  // P5 O3-D M5b (Interfaces §G; contract O3X3): the machine half as main's settings mirror reads it on the daemon shape:
  // the settings with their revision (bumped at each persisted change), a patch answered once it persisted and every
  // listener was told (refused, with nothing changed, in a run that may not write the file), and each change emitted
  // P5 O7 M9: each answer and change with the resolved default route; a set's `defaultRoute` chosen after its patch (a
  // set of the default alone writes no patch, so it is told once)
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §G): and with the machine's default set
  // of MAWS's tools; a set's `mawsTools` written last, on the same terms
  let machineRevision = 0;
  const defaults = () => ({ defaultRoute: machineSettings.defaultRoute(), mawsTools: machineSettings.mawsTools() });
  const offMachineChanged = machineSettings.onChange((settings) => {
    machineRevision += 1;
    bus.emit('machineSettings.changed', { settings, ...defaults() });
  });
  parts.push(['machine settings', offMachineChanged]);
  bus.register('machineSettings.get', () => ({ settings: machineSettings.state(), version: machineRevision, ...defaults() }));
  bus.register('customization.applyMaws', async ({ key, folder, item }) => {
    const env = await engineEnv();
    if ((env.CLAUDE_CONFIG_DIR || join(env.HOME || deps.home, '.claude')) !== folder) return { is: 'changed' as const };
    return machineSettings.customize?.(key, item) ?? { is: 'not-begun' as const };
  });
  bus.register('machineSettings.set', async ({ patch, defaultRoute, mawsTools }) => {
    if ((defaultRoute === undefined && mawsTools === undefined) || Object.keys(patch).length > 0) await machineSettings.update(patch);
    if (defaultRoute !== undefined) await machineSettings.setDefaultRoute(defaultRoute);
    if (mawsTools !== undefined) await machineSettings.setMawsTools(mawsTools);
    return { settings: machineSettings.state(), ...defaults() };
  });
  // C12: the Settings tab's read of the configuration the spine holds for it (P5 O3-A: rejects when refused); W3
  bus.register('settings.engineApplied', () => (engineConfigure ? engineConfigure.applied() : Promise.reject(new Error(`the engine settings are not applied this run: ${data.refused}`))));
  bus.register('settings.userEngineDefaults', userDefaults);
  // D23: the design-system defaults, the machine's settings relayed to the engine host's store
  if (spineRuns) parts.push(['design-system defaults', startArtifactDefaults({
    settings: () => machineSettings.state(),
    onSettingsChanged: onMachineSettings,
    hostState: () => hosts.snapshot('engine-host'),
    onHostState: (listener) => hosts.onState('engine-host', listener),
    dispatch: (input) => hosts.dispatch('engine-host', 'artifacts.setDefaults', input) as Promise<CommandResult<'artifacts.setDefaults'>>,
  })]);
  // P3-L M1 (D22): the library's derived index kept right against the engine host's store, and library.list, .get,
  // .spaces and library.changed answered from it. It stops in the same pass as the index's close, so no sync step runs
  // between them, and after it applies nothing.
  parts.push(['library', startLibrary({ index, hosts, register: bus.register, emit: bus.emit, e2e: deps.env.MAWS_E2E === '1' }).stop]);
  // P5 O3-D M4 (Interfaces §H; O3X7): the services' operation ledger, a spine file under the lock, none in a refused run;
  // a remote act on the spine is claimed and run once through it (machine-ops.ts)
  // P5 O7 M4: a claim the last process left with no result is orphaned; a spawn's is read back from the record it launched
  let ledger: OpLedger | null = null;
  if (spineRuns) {
    ledger = OpLedger.open(profile, 'spine-ops.jsonl', { log: (line) => console.warn(`[spine-ops] ${line}`), orphanAtOpen: true });
    registerMachineOps(bus, ledger, (name, opId) => {
      if (name !== 'session.spawn') return null;
      let launched;
      try {
        launched = index.sessions.getByLaunchOp(opId);
      } catch {
        return null; // an index this run cannot read says nothing: the spawn stays unknown
      }
      // RW9 F6: the record is written before the engine is started, so with none nothing runs, and nothing will: a start is
      // never taken up again without its caller
      return { ok: true, value: launched === null ? { status: 'refused', reason: 'the start was cut off as the machine’s MAWS ended' } : { status: 'ok', appSessionId: launched.appId } };
    });
  }

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §D; D4): the checkouts (git's read
  // service and watcher, `git.lsFiles`, files and scm) over the in-process view and the counting bus, composed in a run
  // refused the spine too (they write no spine file but the upload roots' record, which a refused run does not give
  // them) and stopped last, as main's shutdown stopped them after the spine;
  // their acts are claimable by machine.op above, and a release or a yield waits for scm's runs in flight (D14)
  // M3 (Interfaces §F): files.upload's root record, a spine file under the lock beside the intents, none in a refused run
  const uploadRoots = spineRuns ? uploadRootsOf(join(sessionsDir, 'uploads.json'), { log: (line) => console.warn(`[files] ${line}`) }) : null;
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §B Wiring; decisions 4 and 21): the
  // grants of chosen files, a spine file beside the upload roots' and none in a refused run (where files.grant is
  // refused); reconciled once the view can be read, and a removed record's dropped
  const grants = spineRuns ? openFileGrants(join(sessionsDir, 'file-grants.json'), { known: (id) => spineView.view.known(id), log: (line) => console.warn(`[files] ${line}`) }) : null;
  if (grants !== null) {
    const unfollow = followView(grants, spineView.view);
    parts.push(['file grants', unfollow]);
  }
  // UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, Interfaces §B): the link records of
  // followed files, a spine file beside the grants' and none in a refused run (where nothing is followed), followed by the
  // view as the grants are
  const links = spineRuns ? openFileLinks(join(sessionsDir, 'file-links.json'), { known: (id) => spineView.view.known(id), log: (line) => console.warn(`[files] ${line}`) }) : null;
  if (links !== null) {
    const unfollow = followView(links, spineView.view);
    parts.push(['file links', unfollow]);
  }
  const checkouts = startCheckouts({
    view: spineView.view, bus, clientPort: deps.clientPort, shell: deps.shell, env: deps.env, uploadRoots,
    // Until the first message is in the transcript an upload belongs to the start, not whatever is at its path now.
    // A remote intent alone (still starting, or a rollback) and a start that kept no word prove no destination.
    uploadStart: async (id) => {
      const record = spineView.view.record(id);
      if (record === null) return spineView.view.intent(id)?.launchedBy ? null : undefined;
      return startedIn({ sessions: index.sessions, folders: () => checkoutsRoot?.folders ?? null }, record);
    },
    ...(taskTexts !== null && { namedTexts: [taskTexts] }), // the Task Board's B7c: where the transcript names a path by no counted form
    // UX wave U6c (docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, decision 13): files' admission by name
    // reads the session's transcript: the path the index keeps when it is the record's engine session's file (not the
    // one before a /clear), else where the engine writes it; none while the index is not read (launch mode scenario, a
    // refused run) or for a record with no engine session id
    transcript: async (appId) => {
      if (spineView.view.unavailable() !== null) return null;
      if (!index.sessions.get(appId)?.engineSessionId) return null;
      return transcriptOfRecord(index.sessions, appId, await engineEnv());
    },
    // board 940: a subagent's follow drawn before the engine moved the conversation names the id it had then
    chain: async (appId) => {
      const record = spineView.view.unavailable() !== null ? null : index.sessions.get(appId);
      return record ? [...(record.continuedFrom ?? []), ...(record.engineSessionId ? [record.engineSessionId] : [])] : [];
    },
    grants,
    links, // U6b-4c
    // RW9 F3: in mawsd's own directory, which Time Machine leaves out (daemon.ts) and, by its name's end, Spotlight does
    // too; what a save cut off came to is kept as its operation's outcome, for whoever asks about it
    journal: spineRuns ? join(profile, DAEMON_FILES.dir, 'saves.noindex') : null,
    saveEnded: ({ op, saved, hash }) =>
      void ledger?.finish(op, saved ? { ok: true, value: { status: 'ok', hash } } : { ok: false, error: ipcError('internal', 'the save was cut off, and the file holds what it held before') }),
    // U6e (decision 20): a File artifact of the Library whose maker is a session of the asking session's line, compared
    // by real path as `fileAdmission` compares the linked ones; none while the index is not read
    sent: async (appSessionId, real) => {
      for (const path of index.unavailable === null ? index.library.fileSentPaths(appSessionId) : []) if ((await realpath(path).catch(() => null)) === real) return true;
      return false;
    },
    own: ownFolders(profile, process.execPath, deps.appBundles ?? (() => [])), // U6e (decision 8): no write reaches them
    machine: deps.machine, // RW9 F1
    sessions: sessionService ?? undefined,
    where: setupGuard.where, // UX wave U6f: the home and platform another machine's outside acts walk under, the folder list's
    // perf-under-load M19: the last missed file event, in mawsd's own directory, so a restart remembers it
    gitMisses: fileMisses(join(profile, DAEMON_FILES.dir, GIT_MISS_FILE)),
  });
  checkoutsRoot = checkouts;
  parts.push(['checkouts', () => checkouts.stop()]);
  settling.push(checkouts);

  // P5 O4 M3 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §C; D16, D19): the library's reads of a
  // stored file (`library.content`, `library.read` over the files service in process, open and reveal over the client
  // port) and the catalog's machine half (the engine's reads per cwd and the watch of the engine's plugin state, with
  // MAWS's own servers in the machine settings), after the checkouts and stopped before them, in a refused run too (they
  // write nothing)
  registerLibraryReads(bus.register, { hosts, files: checkouts.files, port: deps.clientPort, env: deps.env, artifactsRoot: join(profile, 'artifacts') });
  const catalog = startCatalogMachine({ hosts, bus, machineSettings: settingsPaths(profile).machine });
  parts.splice(parts.length - 1, 0, ['catalog', () => catalog.stop()]);

  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §F, §G; D7, D17): the connectors (the
  // broker, routes E and D, MAWS's own OAuth over the machine's key file, the owner's rows and delivery, the agents'
  // dataset refresh), the engine's MCP sign-in and the owner's Send to, over the in-process view, the counting bus, the
  // engine host and the client port. Composed in a run refused the spine too (they write no spine file: the key and the
  // sealed grants are under connectors/oauth/, as main sealed them beside a refused spine), after the checkouts and
  // stopped before them, so a lease's work in flight is withdrawn before the files service stops. A release or a yield
  // waits for an agent's refresh, an owner's action or a sign-in in flight; the commands' own runs are counted above.
  const oauthDirectory = join(profile, 'connectors', 'oauth');
  const listen = deps.listenLoopback ?? listenLoopback;
  // P5 O7 M5c (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Consent and the client port"): a remote
  // asker's consent callbacks, relayed by its device, one registry for the Connect and the engine's sign-in
  const relayed = createRelayedCallbacks();
  const connectors = startConnectors({ hosts, bus, view: spineView.view, port: deps.clientPort, custody: fileKeyCustody(oauthDirectory), directory: oauthDirectory, listen, relayed });
  const signIn = startSignIn({
    bus,
    hostPinsSignIn: () => hosts.snapshot('engine-host').state === 'ready' && hosts.peer?.('engine-host')?.capabilities.includes(ENGINE_PINNED_SIGN_IN_CAPABILITY) === true,
    host: { call: (name, input) => hosts.dispatch('engine-host', name, input) as never },
    onSessionStatus: (listener) => hosts.onEvent('session.status', (payload) => listener(payload)),
    onHostLost: (listener) => hosts.onState('engine-host', (state) => (state.state === 'ready' ? undefined : listener())),
    sessions: async () => {
      const listed = (await hosts.dispatch('engine-host', 'engine.sessions', undefined)) as CommandResult<'engine.sessions'>;
      if (!listed.ok) throw new Error(listed.error.message);
      return listed.value;
    },
    hostStreaming: () => hosts.streaming('engine-host'),
    onHostStreaming: (listener) => hosts.onStreaming('engine-host', listener),
    // UX wave U11h (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, M2): what tells a press from a
    // plugin's row that plugins moved between its checks (each session's plugin list comes with its status above)
    onPluginsOperation: (listener) => hosts.onEvent('plugins.operation', (event) => listener(event)),
    onPluginsChanged: (listener) => hosts.onEvent('plugins.changed', () => listener()),
    port: deps.clientPort,
    listen,
    relayed, // P5 O7 M5c
    machine: machineName(deps.env, hostname()), // mawsd's own rule for this machine's name
  });
  // P5 O7 M5c (Interfaces §O): `delivery.send` here, its export the library's Export as this root's bus answers it (the
  // render seam on mawsd's front, main's export service on the embedded root), under the e2e's hold on the export phase
  const exportArtifact = exportHeldFor((input: CommandInput<'artifacts.export'>, context: HandlerContext) => bus.invoke('artifacts.export', input, context), deps.env);
  const delivery = startDelivery({ bus, hosts, relayed, connectors: connectors.delivery, shellEnv: engineEnv, shellAnswered: () => deps.shell.answered(), port: deps.clientPort, artifactsRoot: join(profile, 'artifacts'), exportArtifact });
  parts.splice(parts.length - 1, 0, ['connectors', () => connectors.stop()], ['connector sign-in', () => signIn.stop()], ['delivery', () => delivery.stop()]);
  settling.push(connectors, signIn);

  const messages = startMessages({ index, register: bus.register, emit: bus.emit, onEmitted: bus.onEmitted, sender });
  if (spineRuns) {
    const givenUp = followGivenUp(messages, lastingEnv.then((shellEnv) => sminosHome(deps.env, shellEnv)).catch(() => null)); // as the held reader's home
    releasers.push(['undelivered replies', () => givenUp.stop()]);
    parts.splice(parts.findIndex(([name]) => name === 'index'), 0, ['undelivered replies', () => givenUp.stop()]); // stopped before the index it writes closes
  }
  const root = allSettling(settling);
  return {
    view: spineView.view,
    ...(sessionService && { wakeWaited: sessionService.wakeWaited, wakePressed: sessionService.wakePressed }),
    settled: () => root.settled(),
    busy: () => root.busy(),
    stop: () => stopParts('spine', parts),
    releasing: () => stopParts('spine (releasing)', releasers), // B3 M4 (HR4)
    discovery: { generation: () => indexSource.discoveryGeneration(), applied: () => indexSource.discoveryApplied(), onApplied: (listener) => indexSource.onDiscoveryApplied(listener), onHoldersFolded: (listener) => indexSource.onHoldersFolded(listener) },
    ...(channel === undefined ? {} : { channel }), // P5 O8 M7b
    projects: () => index.projectsSource(), // the project registry: asked by mawsd alone
    ...(sheet === undefined ? {} : { sheet }), // the question sheet's C3 M2
    ...(taskBoard === undefined ? {} : { taskBoard }), // the Task Board's B2 M1
    ...(messages === null ? {} : { messages }),
    ...(asks === undefined ? {} : { asks }),
    ...(taskBoardHome === undefined ? {} : { taskBoardHome }), // the hosted store's H3 M2
    ...(sheetBindings === undefined ? {} : { sheetBindings }), // the question sheet's C6.1
    ...(peers === undefined ? {} : { peers }), // the Peers spec's M1
    ...(channels === undefined ? {} : { channels }), // Fleet View's FV2 M1
    ...(words === undefined ? {} : { words }), // the hosted store's H5 M4
  };
}

// The bus the parts register through: each command handler and intercept counted in `work` while it runs (P5 O3-D M2).
function countingBus(bus: ServicesBus, work: Work): ServicesBus {
  const counted = <H extends (input: never, context: never) => unknown>(handler: H): H =>
    ((input: never, context: never) => work.track(Promise.resolve().then(() => handler(input, context)))) as unknown as H;
  return {
    ...bus,
    register: (name, handler) => bus.register(name, counted(handler)),
    intercept: (name, handler) => bus.intercept(name, counted(handler)),
  };
}

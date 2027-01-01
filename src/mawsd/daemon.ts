// `mawsd`, the machine daemon's composition root (P5 O2 M5; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M5). One
// host supervisor (@shared/host/host-supervisor) reaches two upstream hosts, both on demand: the engine host over the
// supervisor's own files under `<profile>/supervisor/` (one engine host per profile in either shape), ready only when the
// app says so (`readyBy: 'external'`), and the pty host over `<profile>/mawsd/pty-host/`, ready at its connect. A relay
// socket per host serves one app at a time (relay.ts), and `machine.sock` serves the `daemon` namespace to any number of
// clients. The interest union, the clocks (clocks.ts), the pty credit and the endpoint seam (endpoint-seam.ts) live here.
//
// Start, in order: (1) the directory, private (created 0700 when missing; a symlink, another owner or a wider mode
// stops the start, the refusal going to stderr, never into the refused directory); (2) the lock (held → exit 3 for a
// private daemon, 0 for a unit one, so launchd does not loop against a live holder); (3) the token and the machine ref
// (a malformed identity file stops the start, exit 1); (4) on macOS, the backup exclusion of `<profile>/mawsd/`, asked for
// and not waited for; (5) the log (opened as soon as the directory passed, so (2) to (4) are logged), and `endpoint/`
// created or corrected to 0700; (6) the three sockets; (7) the endpoint module's start; (8) the adoption of hosts already
// running, with no spawn.
//
// Exit order: stop accepting; the endpoint's stop, awaited up to 2.5 s; close the client connections; leave both hosts
// running (`mawsd` never stops a session); remove the sockets and the lock if they are still ours; exit 0, 75 for a
// requested restart (the units restart on it), 1 on a fatal error.
//
// One upstream connection per app attachment, until O3: when an app is welcomed on engine-host.sock the engine-host link
// is recycled, and again when the app leaves, so the engine host sees one client per attachment exactly as with main
// today (its resync, its connect burst and undelivered tail, its client-gone hooks, its per-connection interest and its
// login-shell recapture). Between attachments `mawsd` holds a link that never says ready, for its own requests. The pty
// relay is not recycled; while no app holds `pty-host.sock`, `mawsd` owns the pty host's output credit.
//
// P5 O3-D M2 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §A and §B): `machine.sock` is served by
// the services front (front.ts), and the spine runs here too, composed by the seam (spine-seam.ts) from the services
// chunk at its first trigger, never at start: refused by `spine.lock` while an app that composes its own holds it,
// released after the quiet period (the daemon's own idle time, or MAWS_SPINE_QUIET_MS under a measured scene), and
// loaded again at the next trigger; a unit daemon re-executes after a release (exit 75, its unit restarts it cold) only
// with the switch on (SPINE_REEXECUTE_DEFAULT, MAWS_SPINE_REEXECUTE=1; D38). The exit order stops its parts
// once their work settled, before the client connections close.
//
// P5 O3-D M3 (Interfaces §D; D4, D8, D30): the permanent client, built behind the option `permanentClient` (off in the
// product until M5, src/mawsd/index.ts). With it on, the hello to the engine host lists `host.attachment`, and to a host
// whose welcome lists it too the engine-host link is one connection for mawsd's life: said ready at its welcome, the
// loaded spine's resync running at its streaming (the seam's adapter, spine-hosts.ts; nothing while the spine is cold),
// never recycled at an app's attach or departure, each of which is told by `host.attachment` instead (the departure's
// drain ends at that request's answer, after every event the host wrote before it). To a host that lists it not, or with
// the option off, the recycle per attachment above stays, chosen again at each welcome. The endpoint seam's
// `onAttachment` says whether events are available: true from a permanent link's streaming on, whatever app comes and
// goes; an app's attachment otherwise.
//
// P5 O3-D M4 (Interfaces §B, §C, §E): each machine.sock client follows its sessions' streams with its own cursors on the
// front (front-streams.ts), every stream catching up at each streaming of the engine-host link (D41); the spine's
// client port asks the client whose request minted the asking ref, or the app attached on engine-host.sock for none
// (client-port.ts); the endpoint's `dispatch('machine', …)` is the front's table and its `onEvent` carries the spine's
// events with owner `machine`.
//
// P5 O3-D M5a (Interfaces §L; D10, D21, D44(3)): `mawsd`'s side of the cutover, built behind the option `claimSpine`,
// off in the product until M5b turns it on with `permanentClient`, `spine.wakeOnEvents` and the app's `machine.spine`
// (src/mawsd/index.ts), so nothing changes for an app of today. With it on, a hello on engine-host.sock that lists no
// `machine.spine` (an app that runs a spine of its own) is refused with `mawsd`'s own `refuse wire` line, waking no
// host, and its one exit asks nothing of the engine host; and when that app's pid holds no `spine.lock` (an app from
// before O3-A) the spine yields to it while it lives. The second signal, the profile's `SingletonLock` read at each load
// attempt, has its own switch (`singletonSignal`), on since its probe (e2e/spine-lock.spec.ts) showed macOS Electron
// writes the app's pid there. Whatever the option, an app whose hello lists `machine.spine` hears no event on its
// engine relay (its events come on machine.sock), and its relayed requests that the spine intercepts go through the
// spine's intercepts, as a machine.sock client's and the endpoint's do (front.ts). The spine's trash is `mawsd`'s own
// move into the user's trash directory (trash.ts), and a load logs `[spine] loaded in N ms`.
//
// P5 O5 M2 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §A, §C): a fourth socket at step (6),
// `artifacts.sock`, the artifact endpoint (artifacts-endpoint.ts): `maws-artifact:` URLs over HTTP for the app's and the
// render host's scheme proxy, resolved through the engine host's `artifacts.content`, its handler a chunk loaded at the
// first use. Every welcome lists `machine.artifacts`; `daemon.status.artifacts` says whether the handler is loaded; the
// exit ends its connections with the clients' and removes the socket with the others.
//
// P5 O5 M4 (Interfaces §A, §B, §F, §G): the render seam (render-handle.ts, its chunk render-seam.ts loaded at the first
// request). The engine host's `maws.artifact.capture` and `maws.artifact.export` go to it, never to a relay or the
// endpoint; it starts the render host (a machine.sock client the front tells it about), and its `stop()` runs in the
// exit order after the endpoint's and before the spine's, whose release ends the engine-host link its refusals travel
// over. To an engine host whose welcome lists `host.render`, `host.attachment` says `render: true` at each streaming
// of the permanent link and at each presence change; every welcome lists `machine.render`; `daemon.status.render` is
// the seam's state; a render client is no client for the clocks (the seam holds the daemon while a request is in flight).
//
// P5 O5 M5 (Interfaces §H, §I): the per-session cua sockets (cua-socket.ts) in the cua directory, made at step (6) with
// the other sockets. A launch is told the daemon's socket for its session (the spine's `browserSocket`), which listens
// while the attached app's `machine.client` names its own cua directory (the relay's target) and relays each checked
// connection there; a raw `session.status` names the session's engine for the peer check (and sets up the socket of an
// engine that outlived a daemon, D-16); a removed session's socket goes. The peer identity addon loads from the app's
// Resources as the app loads it, at the first session's socket (never at an idle start, acceptance 14). `session.capabilities` is the front's, answered from the render handle's and the cua
// sockets' readings; `session.capabilitiesChanged` follows each flip of a session the daemon holds a socket for.
//
// P5 O17 M5 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §B, §D, §I): each session's browser route
// (browser-route.ts) from its inputs: the attached app, whether the headless browser is usable here (the platform, the
// peer addon, an engine host that holds browser work or none connected, the render service), each raw `session.status`
// (its engine live, or exited), `session.removed`, `host.browserIdle` and the render host's end. With no app, a live
// session's cua socket listens cold (the broker), promotes through the render seam's `ensureBrowser` and is relayed to
// the render host while it serves the session; the browser capability reads the same inputs.
//
// The question sheet's C4 M1 (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, §J, §K): the page
// server (sheet-page/serve.ts), the first entrance of `mawsd` a browser can reach: two HTTP listeners on loopback (both
// addresses or neither) that the default daemon opens once the page is turned on, and any other only under
// MAWS_SHEET_PAGE=1. It is made with the daemon's other parts and started after `clocks.served()`, in the background,
// so nothing of it can stop or delay the start; the spine's states are told to it; its stop runs first in the exit
// order, right after the sockets stop accepting; `daemon.status.sheetPage` is its status; `daemon.sheetPair`,
// `daemon.sheetBrowsers` and `daemon.sheetUnpair` are `mawsd sheet pair|browsers|unpair`. Its answering code is a chunk
// loaded at the first request or pairing command. M3 (§N, §O): it reaches C3's sheet service in process, through the
// spine's root (sheet-page/sheets.ts); a live connection holds the daemon and wakes its discovery before a snapshot;
// and while it listens it registers the page under the sminos home, every ten seconds, from its own timer.
import * as fs from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { daemonPaths, DAEMON_FILES, DAEMON_LOCK_BREAKER, type DaemonPaths } from '@shared/daemon/files';
import { defaultProfileDir } from '@shared/daemon/profile';
import { createHostSupervisor, ENGINE_HOST_BUDGETS_MS, type HostSupervisor } from '@shared/host/host-supervisor';
import { supervisorEnv, type DetachedTransportOptions } from '@shared/host/detached-transport';
import type { RelayPort } from '@shared/host/doc-relay';
import { appIdentity } from '@shared/host/identity';
import { isElectronRuntime, memoryPoolFlags } from '@shared/host/launch-flags'; // MAWS #1048
import { cuaSocketDir, renderCuaSocketDir } from '@shared/daemon/files'; // P5 O5 M5; P5 O17 M5: the render host's sockets
import { daemonCuaSocketPath } from '@shared/browser/cua-socket';
import { BrowserRefused, type BrowserFeed } from '@shared/browser/screencast'; // P5 O17 M6
import { eventNews, idleCollector, type Collect, type HeapSize } from '@shared/host/idle-collect';
import { makePrivateDirectory, clearSocketPath } from '@shared/host/private-listen';
import { PrivatePathError } from '@shared/host/private-path';
import { shellEnvironment } from '@shared/host/shell-env';
import { writeToken } from '@shared/host/socket-host';
import { CLOSE_GRACE_MS } from '@shared/host/socket-port';
import { ATTACHMENT_CAPABILITY, CONNECTORS_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY, ENGINE_FIRST_ANSWER_CAPABILITY, ENGINE_OPENING_CAPABILITY, ENGINE_PLACES_ENDED_CAPABILITY, ENGINE_ROUTE_MACHINE_CAPABILITY, HOST_BROWSER_WORK_CAPABILITY, HOST_RENDER_CAPABILITY, MACHINE_SPINE_CAPABILITY, PEER_CAPABILITIES, SOCKET_PROTOCOL, type DocumentsOpen, type ServerRefuse } from '@shared/host/socket-protocol';
import { serveSocketClients, type SocketClients, type SupervisorIdentity } from '@shared/host/socket-server';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef, type ClientRef, type Reader } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import { HostCommandError } from '@shared/host/runtime';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { INTEREST_ATTENDED_MINOR, INTEREST_SHOWN_MINOR, MAX_IDLE_EXIT_MS, type SupervisorStatus } from '@shared/ipc/schema/host'; // perf-under-load M12: INTEREST_SHOWN_MINOR; M14: INTEREST_ATTENDED_MINOR
import { REGISTRY } from '@shared/ipc/registry'; // perf-under-load M12: host.interest read as the cross-build contract reads it
import { codecOf } from '@shared/ipc/validate';
import type { DaemonHost, DaemonStatus } from '@shared/ipc/schema/daemon';
import type { CommandInput, CommandOutput, CommandResult, EventPayload } from '@shared/ipc/schema';
import { WIRE_MINOR } from '@shared/ipc/wire';
import { wireFingerprint } from '@shared/ipc/wire-fingerprint';
import { machineEnrollment, machineName, machineProject } from '@shared/machine/identity';
import { readOrMintMachineRef } from '@shared/machine/identity-file';
import { settingsPaths } from '@shared/settings/paths'; // P5 O5 M4: the export name the render seam sends
import type { MachineRef } from '@shared/machine/ref';
import { readMachineRole, type MachineRole } from '../engine-host/role';
import { buildIdOf, currentBuildIdOf, isAlive, procStartOf, readLock, START_EXIT_HELD, takeLock } from '../engine-host/supervisor-files';
import { ENGINE_HOST_IDLE_RELEASE_ENV, ENGINE_HOST_SPAWNER_ENV } from '../engine-host/spawner'; // P5 O17 M7 fix 4; MAWS #974: the idle release's switch
import { RELAY_URL } from '../engine-host/relay-url'; // P5 O7 M9: engine.models to an older host (not launch.ts, whose graph is off mawsd's run path)
import { effectiveBaseUrl, type BaseUrlResolution } from '../engine-host/models-cache'; // P5 O7 M9
import { legacyRouteOf } from '@shared/engine/route'; // P5 O7 M9
import { isGatewayModel, type ModelCatalogue } from '@shared/sessions/models'; // P5 O7 M9
import { LOG_ROTATE_BYTES, openSupervisorLog } from '../engine-host/supervisor-log';
import { everyPty, ptysCounted } from '@shared/terminal/every-pty'; // RW9 F5
import { ptyHostFiles } from '../pty-host/files';
import { DaemonClocks, DEFAULT_IDLE_EXIT_MS } from './clocks';
import { engineRequests } from './engine-requests';
import { createArtifactsEndpoint, loadEndpointChunk } from './artifacts-endpoint'; // P5 O5 M2
import { ENDPOINT_CHANNEL_BASE, ENDPOINT_STOP_MS, loadEndpointModule, NO_ENDPOINT_MODULE, spineChannel, type CheckoutSource, type DaemonServices, type EndpointExtras, type EndpointModule } from './endpoint-seam';
import { spineProjects } from './projects-seam'; // the project registry
import { watchHeldForSpine, type HeldWatch } from './held-watch'; // MAWS #974
import { watchUndeliveredForSpine, type UndeliveredWatch } from './undelivered-watch';
import { HELD_TAKEN_FILE, readHeldTaken } from '../services/sheet/held'; // MAWS #974: the held reader's record
import { atomicWriteFile } from '@shared/fs/atomic-write'; // MAWS #974: what the held watch saw
import { excludeFromBackup } from '@shared/fs/backup-exclusion';
import { sheetSeam, sheetWaitingSeam } from './sheet-seam'; // the question sheet's C6.1; C6.3: what waits, and the watch outside the spine
import { storeExtras } from './store-seam'; // the hosted store's H2: the kinds the machine keeps on the hub (none yet)
import { fleetExtras } from './fleet-seam'; // Fleet View's FV2: its two kinds, behind MAWS_FLEET_STORE
import { questionExtras } from './question-seam'; // the hosted store's H4: the question kind, off at MAWS_QUESTION_STORE=0
import { taskExtras } from './task-store-seam'; // the hosted store's H3: the board's kind, off at MAWS_STORE_TASKS=0
import { inboxSeam } from './inbox-seam'; // the hosted Messages page: the inbox kind, off at MAWS_INBOX_STORE=0
import { messageExtras } from './message-seam'; // the hosted store's H5: the message kind, behind MAWS_MESSAGE_STORE
import { boardOn } from '../services/task-board/on'; // the board's own switch, which the board's kind follows (Node builtins alone)
import { remoteRegistrationName, sheetReachSink } from './sheet-reach'; // the question sheet's C6.4: the cards registration's file
import { createMachineParts, type MachinePartsDeps } from './machine-parts';
import { createMachineRenew } from './machine-renew';
import { createServicesFront, ENDPOINT_EVENTS, spineTakes } from './front';
import { tellEngineHandover } from './engine-handover-event'; // P5 O16 M3c fix wave 2
import { runE2eBrowserView, runE2eRender, runE2eSeam } from './e2e-seam'; // M5b fix round 2; P5 O5 M4
import { createRenderHandle, loadRenderChunk, type RenderChunk } from './render-handle'; // P5 O5 M4
import { readRenderRuntime, renderCacheRoot, watchRenderCache } from './render-runtime'; // P5 O5 M6: the Linux render runtime, read at each check
import type { RenderChild, RenderRuntime, RenderService } from './render-seam'; // types alone: the chunk loads at the first request
import { DEPARTURE_BOUND_MS, Relay, type RelayRequest } from './relay';
import { createLazySpine, loadServicesEntry, SpineUnavailable, type SpineEntry, type SpineTiming } from './spine-seam';
import { refusalLog } from './refusal-log';
import { SpineReaders } from './spine-readers';
import { discoveryWake } from './discovery-wake';
import { sminosHome } from '../services/lane-a/discovery'; // the question sheet's C6.3: the watch's home, as the page server finds it
import { checkTrash, trashPath } from './trash';
import { createCuaSockets, type CuaSocketInspection, type CuaSockets } from './cua-socket'; // P5 O5 M5
import type { CuaBrokerInspection } from './cua-broker'; // P5 O17 M8: a type alone, the chunk stays deferred
import { browserCapability, createSessionCapabilities, headlessReason, type HeadlessFacts } from './session-capabilities'; // P5 O5 M5
import { createSessionFates } from './session-fates'; // RW10 G7
import { createBrowserWork } from './browser-work'; // P5 O17 M3
import { createBrowserRoute } from './browser-route'; // P5 O17 M5
import type { BrowserFeedService } from './browser-feed'; // P5 O17 M6: types alone, the feed is a deferred chunk
import { loadPeerAddon, peerAddonPath, type PeerAddon } from '../main/browser/cua/peer'; // P5 O5 M5: the app's policy, loaded here too
import { asksOf } from './sheet-page/asks-access';
import { messagesOf } from './sheet-page/messages-access';
import { createSheetPage, loadSheetPageChunk, type SheetPage, type SheetPageOptions } from './sheet-page/serve'; // the question sheet's C4
import { sheetsOf } from './sheet-page/sheets'; // the question sheet's C4 M3: C3's service through the spine
import { boardOf } from './sheet-page/board-access'; // the Task Board's B2 M2: the board's service through the spine

export const EXIT_RESTART = 75; // a requested restart: the units restart on it
// P5 O3-D D38 (the owner's ruling on D5): re-executing a unit daemon after its spine's release is built and off; a later
// PR flips this default once M7's whole-set reading asks for it. MAWS_SPINE_REEXECUTE=1, read by a unit daemon at
// start, turns it on for that daemon (the measured scene's seam). A private daemon never re-executes.
const SPINE_REEXECUTE_DEFAULT = false;
// P5 O3-D M5a (D21): whether the profile's `SingletonLock` is read as the yield's second signal, under claimSpine. On
// since M5's probe (e2e/spine-lock.spec.ts, hosted e2e:settings run 40978897272) answered: macOS Electron writes a
// symlink `<host>-<pid>` naming the app's own pid there, and removes it at a clean quit.
const SINGLETON_LOCK_SIGNAL_DEFAULT = true;
export const SPINE_LOCK_FILE = 'spine.lock'; // src/services/settings/spine-lock.ts's SPINE_LOCK, which mawsd's eager graph cannot import
export const SINGLETON_LOCK_FILE = 'SingletonLock'; // Electron's single-instance lock in the profile (src/main/files/profile-lock.ts)
const STATUS_BOUND_MS = 5_000; // daemon.status waits this long for the engine host's own status
const END_READ_MS = 10 * 60_000; // the pty host stays this long for the end of a terminal another machine started (settleCredit)
// P5 O16 M3b: `restart --engine-host`'s waits. The host's own grace for its drain before it answers `deferred`; then the
// successor's welcome (the detach's writes, the exit order and a spawn, well inside it); then the successor's
// adoptions (ADOPT_MS, 60 s, bounds each, in parallel), asked every ADOPTIONS_POLL_MS. The CLI waits for all three.
export const HANDOVER_GRACE_MS = 10_000;
export const SUCCESSOR_READY_MS = 30_000;
export const ADOPTIONS_WAIT_MS = 60_000;
const ADOPTIONS_POLL_MS = 250;
const MAX_INTEREST = 10_000; // host.interest's bound
const interestCodec = codecOf(REGISTRY); // perf-under-load M12: the tolerant reader (unknown keys dropped, known ones checked)
// The idle diagnosis's labels name registered commands and events alone: a peer's own names are `unknown`
const commandLabel = (name: unknown): string => (interestCodec.isCommandName(name) ? name : 'unknown');
const eventLabel = (name: unknown): string => (interestCodec.isEventName(name) ? name : 'unknown');

export interface DaemonOptions {
  kind: 'unit' | 'private';
  dir: string; // <profile>/mawsd, as `--dir` named it
  profileDir: string; // MAWS_USER_DATA
  modules: { self: string; engineHost: string; ptyHost: string }; // this bundle's entry (its build id), and the hosts' bundles
  build: { version: string; commit: string; builtAt: string };
  env: NodeJS.ProcessEnv;
  exit(code: number): void;
  // The log, opened once the directory passed its check (default `<dir>/mawsd.log`, rotated); before that, `refuse`
  // (default stderr) takes the refusal.
  openLog?(dir: string): (line: string) => void;
  refuse?(line: string): void;
  // loadEndpointModule(<version>+<commit>), as another Mac compares it with its own app's, unless a test brings one (or none); the question sheet's C6.3: or a test's made
  // from the extras the daemon gives its own (the sheet's seams over its real spine)
  endpoint?: EndpointModule | null | ((extras: EndpointExtras) => EndpointModule);
  // test seams
  detached?: Partial<Omit<DetachedTransportOptions, 'modulePath'>>; // spawn, processes, timing: both hosts' transports
  excludeFromBackup?: (path: string) => Promise<boolean>; // @shared/fs/backup-exclusion's: true once set
  platform?: NodeJS.Platform;
  role?: MachineRole;
  tmp?: string;
  execPath?: string;
  electron?: boolean; // MAWS #1048: whether the runtime both hosts run is Electron's (isElectronRuntime() unless a test says)
  departureBoundMs?: number;
  endReadMs?: number; // how long the pty host stays for the end of a terminal another machine started
  helloHoldMs?: number;
  restartBackoffMs?: readonly number[];
  collect?: Collect; // the idle collection (@shared/host/idle-collect.ts's lastResortCollect)
  idleQuiet?: { quietMs: number; heap(): HeapSize }; // P5 Decision Log 273: a test's quiet period and heap reading
  // P5 O3-D M2: the spine seam's (spine-seam.ts): the chunk's load, whether a batch while cold loads the spine (on in the
  // product since M5b, when main stopped composing its own spine; off, an app quitting would leave its last batches to
  // mawsd's link, and a spine loaded by them would hold spine.lock against an embedded app's next launch), the timings
  // and the lock's wait
  spine?: { load?(): Promise<SpineEntry>; wakeOnEvents?: boolean; timing?: Partial<SpineTiming>; lockWaitMs?: number };
  // P5 O3-D M3 (D30): the engine host's permanent client (above), on in the product since M5b with the front's session
  // streams and `wakeOnEvents` (off, a kept session's events while no app is attached would reach no spine)
  permanentClient?: boolean;
  // P5 O3-D M5a (Interfaces §L): the spine is the machine's, and an app that runs its own is refused at engine-host.sock
  // and yielded to (above); on in the product since M5b, with permanentClient, when apps list machine.spine
  claimSpine?: boolean;
  singletonSignal?: boolean; // D21's second signal (SINGLETON_LOCK_SIGNAL_DEFAULT unless a test says), under claimSpine
  // P5 O5 M4: the render seam's chunk, the render host's spawn and the runtime's report (a fake host and platform)
  // P5 O5 M6: the render cache the Linux watch follows (a test's own; else the user's), and the watch itself (a double)
  render?: { load?(): Promise<RenderChunk>; spawn?(): RenderChild; runtime?(): RenderRuntime; cacheRoot?: string; watchCache?: typeof watchRenderCache };
  cua?: { loadAddon?: () => PeerAddon | null; relayConnectWaitMs?: number }; // P5 O5 M5: the peer identity addon's load (a double), the relay's wait
  // P5 O7 M9: the machine route's resolution for engine.models to an older engine host: the engine's environment (the
  // login-shell capture unless a test brings one) and the managed settings' root (a test's; else `/`)
  routeResolution?: { env?(): Promise<Record<string, string>>; systemRoot?: string };
  machineParts?: Partial<Pick<MachinePartsDeps, 'run' | 'home' | 'locate' | 'restartToldMs' | 'shell'>>; // RW11 H1: a test's
  // the question sheet's C4 (sheet-page/serve.ts): the bundle's directory (a test's fixture; else beside this build), the
  // login shell's capture, the chunk's load, the clock, the binds, the browsers' file's replace and the timings
  sheetPage?: Partial<Pick<SheetPageOptions, 'bundleDir' | 'shell' | 'load' | 'now' | 'listen' | 'write' | 'timing' | 'sheets'>>; // sheets: a suite that asks nothing of the spine (M3)
}

export interface RunningDaemon {
  paths: DaemonPaths;
  ref: MachineRef;
  hosts: HostSupervisor;
  services: DaemonServices;
  projects: CheckoutSource; // the endpoint's injected source of MAWS's own projects
  status(): Promise<DaemonStatus>;
  stop(reason: string, code?: number): Promise<void>; // the exit order; a second call joins the first
  render: RenderService; // P5 O5 M4 (Interfaces §G): the library's Export as artifacts.export runs it, for O4's Send to
  // P5 O17 M8: the browser's idle facts for the e2e resource report (index.ts, SIGUSR2 under MAWS_E2E=1), read only then:
  // the cold broker's connections (null before its chunk loaded), each session's socket, the sessions held for browser work
  e2eBrowser(): { broker: CuaBrokerInspection | null; sockets: Record<string, CuaSocketInspection>; holds: AppSessionId[] };
  sheetPage: SheetPage; // the question sheet's C4: the page server, as daemon.status and the sheet commands reach it
}

type FrameListener = Parameters<DaemonServices['onFrame']>[0];
type ClosedListener = Parameters<DaemonServices['documents']['onClosed']>[0];

// P5 O17 M8: the broker's start deadline while the e2e start hold is armed (MAWS_E2E_BROWSER_START_HOLD): an app's launch
// and attachment fit inside it on a loaded runner
const E2E_HELD_START_MS = 120_000;

// Starts the daemon; null when it exited instead (a refused directory, a held lock, a malformed identity, a socket it
// could not make).
export async function startDaemon(options: DaemonOptions): Promise<RunningDaemon | null> {
  const { kind, dir, profileDir, env } = options;
  const refuse = options.refuse ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const platform = options.platform ?? process.platform;
  const paths = daemonPaths(profileDir, options.tmp ?? tmpdir());
  const startedAt = new Date().toISOString();

  // (1) the directory
  try {
    makePrivateDirectory(dir);
  } catch (error) {
    refuse(`mawsd cannot start in ${dir}: ${error instanceof Error ? error.message : String(error)}`);
    options.exit(1);
    return null;
  }
  const log = (options.openLog ?? ((at: string) => openSupervisorLog(at, LOG_ROTATE_BYTES, DAEMON_FILES.log)))(dir);
  const buildId = buildIdOf(options.modules.self);
  log(`mawsd ${options.build.version} (${options.build.commit}) pid ${process.pid} build ${buildId} starting in ${dir} (${kind})`);

  // (2) the lock
  const lockNames = { lock: DAEMON_FILES.lock, breaker: DAEMON_LOCK_BREAKER };
  const lockDeps = { fs, isAlive, procStartOf, now: () => Date.now(), sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };
  if ((await takeLock(dir, { protocol: SOCKET_PROTOCOL, buildId, socketPath: paths.sockets.machine }, lockDeps, lockNames)) === 'held') {
    const code = kind === 'private' ? START_EXIT_HELD : 0;
    log(`another mawsd (pid ${readLock(dir, fs, DAEMON_FILES.lock)?.pid ?? 'unknown'}) holds the lock; exiting ${code}`);
    options.exit(code);
    return null;
  }
  const written = readLock(dir, fs, DAEMON_FILES.lock);
  const owner = { pid: process.pid, procStart: written?.pid === process.pid ? written.procStart : '' };
  const lockNamesMe = () => {
    const lock = readLock(dir, fs, DAEMON_FILES.lock);
    return lock !== null && lock.pid === owner.pid && lock.procStart === owner.procStart;
  };
  const releaseLock = () => {
    if (lockNamesMe()) unlinkQuietly(join(dir, DAEMON_FILES.lock));
  };

  // (3) the token and the machine ref
  const token = writeToken(join(dir, DAEMON_FILES.token));
  let ref: MachineRef;
  try {
    ref = readOrMintMachineRef(profileDir);
  } catch (error) {
    log(`fatal: ${error instanceof Error ? error.message : String(error)}`);
    releaseLock();
    options.exit(1);
    return null;
  }
  log(`machine ${ref}`);

  // (4) out of backups (RL §5.3): the sticky exclusion follows the directory and needs no root; a failure is not fatal,
  // and the app waits only so long for the sockets below, so the start goes on without it
  if (platform === 'darwin') void excludeFromBackups(dir, options.excludeFromBackup ?? excludeFromBackup, log);

  // (5) the endpoint's directory, which mawsd never reads inside
  try {
    privateOrCorrected(paths.endpoint);
  } catch (error) {
    log(`fatal: ${error instanceof Error ? error.message : String(error)}`);
    releaseLock();
    options.exit(1);
    return null;
  }

  const role = options.role ?? readMachineRole(env);
  const packaged = /\.asar[/\\]/.test(options.modules.self);
  const execPath = options.execPath ?? process.execPath;
  // MAWS #1048: Electron's binary as Node (a Mac) gives both hosts `--no-memory-pool`; Linux's pinned Node would
  // refuse it
  const electron = options.electron ?? isElectronRuntime();
  const identity: SupervisorIdentity = { protocol: SOCKET_PROTOCOL, minor: WIRE_MINOR, buildId, capabilities: PEER_CAPABILITIES.daemon, wire: wireFingerprint(), pid: process.pid, startedAt }; // P5 O3-D: its own list
  // P5 O3-D M3: `host.attachment` declared only with the permanent client on, since a declaring client must send it;
  // P5 O4 M2 (Interfaces §D): `host.connectors` with it, since only a connection that outlives every app owns the
  // connectors' work and the dataset refreshes app or no app
  const permanentClient = options.permanentClient ?? false;
  // P5 O17 M7 fix 2: `host.browserWork` with it too, since only the permanent link sends the snapshots
  const engineHello = permanentClient ? PEER_CAPABILITIES.daemonToEngineHost : PEER_CAPABILITIES.daemonToEngineHost.filter((name) => name !== ATTACHMENT_CAPABILITY && name !== CONNECTORS_CAPABILITY && name !== HOST_BROWSER_WORK_CAPABILITY);
  const engineIdentity = appIdentity(options.modules.engineHost, env, 'detached', engineHello); // the e2e's build id stands in, as for main
  const ptyIdentity = appIdentity(options.modules.ptyHost, env, 'utility', PEER_CAPABILITIES.daemonToPtyHost);
  // P5 O3-D M5a (§L): off until M5b; the second signal under it, behind its own switch until its probe answers (D21)
  const claimSpine = options.claimSpine ?? false;
  const singletonSignal = options.singletonSignal ?? SINGLETON_LOCK_SIGNAL_DEFAULT;
  // P5 O3-D M4 (Interfaces §E, D11): MAWS's own projects, checkouts the endpoint knows beside RL10's: every project row of
  // the loaded spine while its view is available (none while it is cold, refused, or a scenario's)
  const projects: CheckoutSource = {
    known: (path) => {
      const view = spine.root()?.view;
      return view !== undefined && view.unavailable() === null && view.projectRows().some((row) => row.directory === path);
    },
  };
  // P5 O2 (the bundle swap): an upgrade replaces the bundle under a running daemon, whose module paths then name the new
  // bundle's files. So before each host spawn, and each deferred chunk's load that would read the files as they are now
  // (from a directory: a checkout's out/main; from an app.asar it reads the archive this process holds, the build it
  // started from), the entry this daemon started from is read again past any held archive: another build there spawns
  // and loads nothing, and counts no crash. A unit daemon restarts (its unit starts the new bundle's mawsd, which adopts
  // the running hosts); a private one keeps serving what runs and refuses what needs new code, until the next app's
  // build check restarts it. The hosts' build ids, which a hello presents, are read now, while they are this build's.
  const entryOnDisk = realpathOr(options.modules.self); // a Linux unit's entry names `current`, which an install flips
  const bundleReplaced = (): string | null => {
    const now = currentBuildIdOf(entryOnDisk);
    if (now === buildId) return null;
    const reason = `mawsd's bundle was replaced: ${entryOnDisk} ${now === null ? 'is gone' : `is build ${now}`}, this mawsd runs build ${buildId}; ${kind === 'unit' ? 'mawsd restarts into the new bundle' : 'the next app to attach restarts mawsd'}`;
    if (kind === 'unit') void stop('bundle replaced', EXIT_RESTART);
    return reason;
  };
  const deferredLoadRefused = () => (packaged ? null : bundleReplaced());
  for (const host of [options.modules.engineHost, options.modules.ptyHost]) {
    try {
      buildIdOf(host); // cached for the hello
    } catch {
      // read at the hello, as before
    }
  }
  // The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §H; projects-seam.ts): the
  // endpoint reads the loaded spine's index, and the index asks the endpoint (`endpoint.registry`, given at each load)
  const projectsSource = spineProjects(() => spine.root());
  // The question sheet's C6.3 (sheet-seam.ts, sheet-watch.ts): the sheet service's holdings for the count, and the watch of
  // the records while the spine is released, which loads it as an event that wakes no engine host. The sminos home is the
  // page server's rule: the daemon's environment, and unless it names SMINOS_HOME, the login shell's, for its life (`lasting`).
  // C6.4: found once, at the first that asks (the watch's start, or the cards registration's first write), and shared.
  const shell = shellEnvironment();
  let sheetHomeFound: Promise<string | null> | null = null;
  const sheetHome = (): Promise<string | null> =>
    (sheetHomeFound ??= (async () => {
      try {
        return sminosHome(env, env.SMINOS_HOME ? null : await shell.lasting());
      } catch (error) {
        log(`[sheet] no sminos home for the sheet watch or the cards registration (${error instanceof Error ? error.message : String(error)})`);
        return null;
      }
    })());
  const sheetWaiting = sheetWaitingSeam({
    root: () => spine.root(),
    watch: {
      home: sheetHome,
      loaded: () => spine.state() === 'loaded' || spine.state() === 'loading',
      load: () => void spine.ensure('event').catch((error: unknown) => log(`[sheet watch] the spine did not load: ${error instanceof Error ? error.message : String(error)}`)),
      log,
    },
  });
  // The question sheet's C6.4 (sheet-reach.ts): the cards registration, which the endpoint judges and this writes, named
  // after the page registration whether or not the page is served
  const sameDirectory = (a: string, b: string) => realpathOr(a) === realpathOr(b);
  const defaultProfile = sameDirectory(profileDir, defaultProfileDir(platform, env, homedir()));
  const sheetReach = sheetReachSink({ home: sheetHome, name: remoteRegistrationName(defaultProfile, profileDir), pid: process.pid, now: () => Date.now(), log: (line) => log(`[sheet reach] ${line}`) });
  // The hosted store (store-seam.ts): the kinds the machine keeps on the hub, each reading through the spine loaded as
  // an event. None yet, so the endpoint builds no store engine and its hello is what it was.
  const store = storeExtras({ ensure: (reason) => spine.ensure(reason), root: () => spine.root() }, [], log);
  // Fleet View (fleet-seam.ts, F2): its two kinds, only where `MAWS_FLEET_STORE` asks for them (off at landing)
  const fleet = fleetExtras({ ensure: (reason) => spine.ensure(reason) }, env, log);
  // The board's kind (task-store-seam.ts, T2), off only at `MAWS_STORE_TASKS=0`. The board's own switches are read as the
  // page server and the spine read them, from the daemon's own environment and else the login shell's; the waker's module,
  // with what it imports, loads only when the switch is asked
  const tasks = taskExtras(
    { ensure: (reason) => spine.ensure(reason) },
    {
      home: sheetHome,
      boardOn: () => boardOn(env, () => shell.lasting()),
      wakeOn: () =>
        import('../services/task-board/waker').then(
          (waker) => waker.wakeOn(env, () => shell.lasting()),
          () => false,
        ),
    },
    env,
    (line) => log(`[task store] ${line}`),
  );
  // The hosted store's H4 (question-seam.ts, QS2): the question kind, over the sheet watch's sminos home, off
  // only at `MAWS_QUESTION_STORE=0`
  const question = questionExtras({ ensure: (reason) => spine.ensure(reason) }, { home: sheetHome }, env, (line) => log(`[question store] ${line}`));
  // The hosted store's H5 (message-seam.ts, MS2): the message kind, only where `MAWS_MESSAGE_STORE` asks for it, or asked
  // for it in this profile once (off at landing)
  const message = messageExtras({ profile: profileDir, spine: { ensure: (reason) => spine.ensure(reason) } }, env, (line) => log(`[message store] ${line}`));
  // The hosted Messages page (inbox-seam.ts): the inbox kind, off only at `MAWS_INBOX_STORE=0`
  const inbox = inboxSeam({ profile: profileDir, spine: { ensure: (reason) => spine.ensure(reason), root: () => spine.root() }, discover: () => void wakeForDiscovery('session.list', false, Date.now()) }, env, (line) => log(`[inbox store] ${line}`));
  const extras: EndpointExtras = { projects, projectsSource, sheetBindings: sheetSeam(() => spine.root()), sheets: sheetWaiting, sheetReach, ...store, ...fleet, ...tasks, ...question, ...message, ...inbox.extras };
  const endpoint = options.endpoint === undefined ? loadEndpointModule(`${options.build.version}+${options.build.commit}`, extras, deferredLoadRefused) : typeof options.endpoint === 'function' ? options.endpoint(extras) : options.endpoint;
  // The machine's enrollment, the endpoint's in process (D16, D38): machine.identity's project and the spine's org projects
  const enrollment = () => machineEnrollment(() => endpoint?.enrollment() ?? null);

  // --- the upstreams --------------------------------------------------------------------------------------------------
  let stopping: Promise<void> | null = null;
  const parked = { 'engine-host': true, 'pty-host': true };
  const noIdleRelease = engineHostIdleReleaseOff({ kind, env, packaged });
  let machineParts: ReturnType<typeof createMachineParts> | null = null;
  const hosts = createHostSupervisor({
    hosts: {
      // P5 O17 M7 fix 4: the engine host's spawn names mawsd as its spawner (engine-host/spawner.ts); the pty host's does not
      'engine-host': { modulePath: options.modules.engineHost, serviceName: 'maws-supervisor', transport: 'detached', readyBy: 'external', onDemand: true, detached: { buildPolicy: 'replace', identity: engineIdentity, env: () => ({ ...(options.detached?.env?.() ?? env), [ENGINE_HOST_SPAWNER_ENV]: 'mawsd', ...(noIdleRelease && { [ENGINE_HOST_IDLE_RELEASE_ENV]: 'off' }) }) }, requestBudgetsMs: ENGINE_HOST_BUDGETS_MS },
      'pty-host': {
        modulePath: options.modules.ptyHost,
        serviceName: 'maws-pty-host',
        transport: 'detached',
        onDemand: true,
        detached: {
          buildPolicy: 'replace',
          counted: ptysCounted, // RW11 H5
          files: ptyHostFiles(paths.ptyHost),
          identity: ptyIdentity, // never the e2e seams, which are the engine host's
          start: { kind: 'spawn', command: execPath, args: ['--disable-sigusr1', ...memoryPoolFlags(electron), options.modules.ptyHost, '--detached', paths.ptyHost], env: supervisorEnv(env, { userData: profileDir, packaged }), argv0: 'maws-pty-host' },
        },
      },
    },
    emit: () => true, // every event is relayed as received (onRaw), none through this build's schemas
    userData: () => profileDir,
    packaged: () => packaged,
    detached: { env: () => env, log: (line) => log(`[hosts] ${line}`), beforeSpawn: bundleReplaced, electron, ...options.detached }, // electron: the engine host's default spawn
    restartBackoffMs: options.restartBackoffMs,
    onReplaced: (host) => {
      // an embedded-shape app took the engine host: stop reaching it and exit 0, so no unit restarts into a tug of war
      log(`the ${host} was taken by another client; exiting`);
      void stop('replaced', 0);
    },
    onParked: (host, isParked) => {
      if (host === 'machine') return;
      parked[host] = isParked;
      machineParts?.moved(host); // RW11 H1
      clocks.hosts({ engine: parked['engine-host'], pty: parked['pty-host'] });
    },
  });

  // --- the sheet's local page (the question sheet's C4; sheet-page/serve.ts): started after the start, in the background --
  const sheetPage = createSheetPage({
    kind,
    profileDir,
    dir,
    defaultProfile,
    env,
    shell: () => shell.lasting(), // only once the page is going to serve
    bundleDir: join(dirname(entryOnDisk), '..', 'sheet-page'), // the real path, so a release flipped under it is never half-served
    // M3 (§N; T15, T29): the sheets through the spine, which a request loads; the discovery wake a session.list from a
    // client that is not the app makes; the spine's events and the daemon's holds. Each is read when it is used, after
    // the start, so the parts declared below are there.
    sheets: sheetsOf({ ensure: (reason) => spine.ensure(reason) }),
    board: boardOf({ ensure: (reason) => spine.ensure(reason) }), // the Task Board's B2 M2 (§9), beside the sheets
    messages: messagesOf({ ensure: (reason) => spine.ensure(reason) }, () => appPresent()), // the Messages page, beside them
    asks: asksOf({ ensure: (reason) => spine.ensure(reason) }), // the questions asked with the tool before the sheet
    hosted: (kind) => endpoint?.hostedPage?.(kind) ?? null, // the hosted page, which the registrations name while this Mac syncs
    discovery: () => wakeForDiscovery('session.list', false, Date.now()),
    onEvent: (listener) => services.onEvent(listener),
    hold: (reason, standing) => services.hold(reason, standing),
    load: () => {
      const refused = deferredLoadRefused(); // P5 O2 (the bundle swap, above)
      return refused === null ? loadSheetPageChunk() : Promise.reject(new Error(refused));
    },
    log: (line) => log(`[sheet page] ${line}`),
    ...options.sheetPage,
  });

  // --- the spine (P5 O3-D M2; spine-seam.ts): cold at start, loaded from the services chunk at the first trigger ---------
  const spineQuietMs = positiveInteger(env.MAWS_SPINE_QUIET_MS); // the measured scene's quiet period (D6)
  let heldWatch: HeldWatch | null = null; // MAWS #974: made once the spine is (below)
  let undeliveredWatch: UndeliveredWatch | null = null;
  const spine = createLazySpine({
    profileDir,
    build: `${options.build.version}+${options.build.commit}`,
    hosts,
    intercept: (request) => interceptEngine(request),
    load: () => {
      const refused = deferredLoadRefused(); // P5 O2 (the bundle swap, above)
      return refused === null ? (options.spine?.load ?? loadServicesEntry)() : Promise.reject(new Error(refused));
    },
    deps: () => ({
      profile: profileDir,
      machine: ref,
      bus: front.bus,
      clientPort: front.port, // §E: the asking client's connection, or the attached app's
      interest: () => new Set(union()),
      // P5 O5 M5: the daemon's own socket for the session, stable for its life, listening while a tab engine is attached
      // (the app's machine.client) and relayed to it; P5 O3-D M5b told the app's own, absent while no app was attached
      browserSocket: (appSessionId) => browserSocketFor(appSessionId),
      // ticket 851, M3's review (finding 1): a prestart's spec names the same path, with nothing set up for a draft
      browserSocketPath: (appSessionId) => (cua === null ? null : daemonCuaSocketPath(cuaDir, appSessionId)),
      appBundles: () => front.appBundles(), // UX wave U6e: MAWS's own folders, as the apps told them (decision 8)
      checkTrash: () => checkTrash({ platform, home: homedir(), env }),
      trash: (path) => trashPath(path, { platform, home: homedir(), env }), // D10: mawsd's own move into the user's trash
      shell,
      env,
      packaged,
      appPath: join(dirname(options.modules.self), '..', '..'),
      devRoot: process.cwd(),
      home: homedir(),
      enrollment,
      ...(endpoint?.registry === undefined ? {} : { registry: endpoint.registry }),
      // the UX wave (U9, M2): the ceiling a fork from another machine is held to, the endpoint's policy as it stands then
      aboveCeiling: (mode) => endpoint?.aboveCeiling?.(mode) ?? true,
    }),
    quietMs: () => spineQuietMs ?? clocks.idleMs() ?? DEFAULT_IDLE_EXIT_MS,
    reexecute: kind === 'unit' && (SPINE_REEXECUTE_DEFAULT || env.MAWS_SPINE_REEXECUTE === '1'),
    wakeOnEvents: options.spine?.wakeOnEvents ?? false,
    // P5: a command waits on the engine host (the session service's boot, for its first streaming). The park clock starts
    // again from the need, and a host that is not streaming is sent a ping, which the supervisor holds while the host
    // starts or closes and for which it launches a parked one.
    needEngine: () => {
      clocks.engineNeeded(true); // it waits on the next host: one that comes up past the idle time has it from its ready
      if (hosts.streaming('engine-host')) return;
      log(`[spine] a command waits on the engine host, which is ${hosts.parked('engine-host') ? 'parked' : hosts.snapshot('engine-host').state}: waking it`);
      void hosts.dispatch('engine-host', 'engine.ping', undefined).then((result) => {
        if (!result.ok) log(`[spine] the wake's engine.ping failed: ${result.error.message}`);
      });
    },
    endLink: async () => {
      const drained = hosts.stop(); // the terminal draining close: what the engine host wrote before it saw the end folds now
      if (drained) await Promise.race([drained, sleep(CLOSE_GRACE_MS + 250)]);
    },
    restart: (reason) => void stop(reason, EXIT_RESTART),
    exitForYield: () => void stop('yield', kind === 'unit' ? EXIT_RESTART : 0),
    collected: () => idle.dropped(),
    yieldCandidate: () => (claimSpine && singletonSignal ? singletonHolder() : null), // D21's second signal
    onState: (state) => {
      if (state !== 'loading' && state !== 'loaded' && state !== 'releasing') front.unbind(); // the parts stopped: the next load registers afresh
      projectsSource.spineState(state); // the project registry: the loaded index's declared rows, read by the endpoint
      sheetPage.spineState(state); // the question sheet's C4 (T15)
      sheetWaiting.spineState(state); // the question sheet's C6.3: the loaded service's inventories, for the count
      inbox.spineState(state); // the hosted Messages page: what the loaded spine shows of it, followed
      sheetReach.spineState(state); // the question sheet's C6.4: no cards registration while yielded to an older app (R6)
      if (state === 'cold') shell.askAgain(); // the next load is a later day's: the person's shell may say something else
      if (state === 'cold') heldWatch?.spineReleased(); // MAWS #974: what its reader left pending is asked for again
      if (state === 'cold') undeliveredWatch?.spineReleased();
    },
    settled: (root) => inbox.spineSettled(root),
    onYield: (yielding) => sheetReach.yielding(yielding), // C6.4: withdrawn from the yield's first moment, not only at `yielded`
    log,
    // a provisional yield waits as long as a hello may wait for its upstream (the relay's hold)
    timing: { ...(options.helloHoldMs !== undefined && { provisionalYieldMs: options.helloHoldMs }), ...options.spine?.timing },
    ...(options.spine?.lockWaitMs !== undefined && { lockWaitMs: options.spine.lockWaitMs }),
  });

  // MAWS #974 (held-watch.ts): sminos's held listing watched while the spine is released, so a message to a session MAWS
  // released loads it (as an event, waking no engine host) and its held reader starts the session. An event stays
  // pending until the reader took or passed it (its record in the profile); the loads asked for each are kept beside
  // the log, so a daemon started again counts on.
  const heldAskedPath = join(dir, 'held-asked.json');
  let heldAsked: Record<string, number> = {};
  try {
    const kept = JSON.parse(fs.readFileSync(heldAskedPath, 'utf8')) as unknown;
    if (typeof kept === 'object' && kept !== null && !Array.isArray(kept)) heldAsked = Object.fromEntries(Object.entries(kept).filter((pair): pair is [string, number] => Number.isInteger(pair[1])));
  } catch {
    // none kept yet, or unreadable: nothing asked
  }
  undeliveredWatch = watchUndeliveredForSpine({ home: sheetHome(), loaded: () => spine.state() === 'loaded' || spine.state() === 'loading', load: () => spine.ensure('event'), log });
  heldWatch = watchHeldForSpine({
    home: sheetHome,
    loaded: () => spine.state() === 'loaded' || spine.state() === 'loading',
    load: () => spine.ensure('event').then(
      () => 'loaded' as const,
      (error: unknown) => (error instanceof SpineUnavailable ? ('refused' as const) : Promise.reject(error)), // a refusal waits for a change outside; a failure is counted
    ),
    taken: () => readHeldTaken(join(profileDir, HELD_TAKEN_FILE)),
    asked: {
      get: () => heldAsked,
      set: (asked) => {
        heldAsked = asked;
        void atomicWriteFile(heldAskedPath, JSON.stringify(asked)).catch((error: unknown) => log(`[held watch] what it asked for was not kept: ${error instanceof Error ? error.message : String(error)}`));
      },
    },
    log,
  });

  // --- the lock's daemon side (P5 O3-D M5a, Interfaces §L) -------------------------------------------------------------
  // The apps whose hello listed machine.spine, on any of the three sockets, by pid and start: never yielded to.
  const spineReaders = new SpineReaders(procStartOf); // M6 fix round 1: pruned at each client change, so a departed app's entry goes
  const readsSpine = (pid: number) => spineReaders.reads(pid);
  const announced = (connected: boolean, peer: { capabilities: readonly string[] } | undefined, appPid: number | undefined) => {
    spineReaders.prune();
    if (!connected || appPid === undefined || !peer?.capabilities.includes(MACHINE_SPINE_CAPABILITY)) return;
    spineReaders.announce(appPid);
    if (spine.yieldedTo() !== appPid) return;
    log(`[spine] pid ${appPid} reads the machine’s spine (its hello lists ${MACHINE_SPINE_CAPABILITY}): the yield to it lifted`);
    spine.yield(null);
  };
  // `spine.lock` names this pid, at this start (the lock's own liveness rule)
  const holdsSpineLock = (pid: number) => {
    const lock = readLock(profileDir, fs, SPINE_LOCK_FILE);
    return lock !== null && lock.pid === pid && lock.procStart === procStartOf(pid);
  };
  // P5 O4 M4 (D45): a refused app asks again on each socket every few seconds while it runs, so its refusal's line is
  // logged once a minute per app and socket, with the count of those between
  const logRefusal = refusalLog(log);
  // The first signal: a hello refused for lacking machine.spine. An app from before O3-A holds no spine.lock and is
  // yielded to; one from O3-A to O3-C holds it, and the lock refuses mawsd's spine while it runs.
  const refuseSpineless = (peer: { build: string; capabilities: readonly string[] }, appPid: number): ServerRefuse | null => {
    if (!claimSpine || peer.capabilities.includes(MACHINE_SPINE_CAPABILITY)) return null;
    const holds = holdsSpineLock(appPid);
    logRefusal(`engine-host.sock ${appPid}`, `engine-host.sock: refuse wire to appPid ${appPid} (build ${peer.build}): its hello lists no ${MACHINE_SPINE_CAPABILITY}, so it runs a spine of its own${holds ? ', and holds spine.lock' : ''}`);
    if (!holds) spine.yield(appPid);
    return refuseWire();
  };
  // P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, D11; OX1's exception): the sealed store and the
  // connectors left the app, so an app's hello that lists no `machine.connectors` (an app from O3-D M5b to before O4 M2,
  // which would run its own broker beside the machine's) is refused on engine-host.sock and on machine.sock alike, with
  // O3-D's encoding, and the app shows its update banner. P5 O4 M4 (D45): on pty-host.sock too, so a refused app holds
  // no socket of mawsd's and mawsd's idle exit, which its banner promises, still comes. An app's hello is one that lists `machine.spine` (main's own
  // list); the CLI's and the link's list neither and are admitted as before, and an app from before O3-D, which lists
  // neither, is the spine's refusal's above. A refused app runs no spine of its own, so it is announced as a reader of
  // the machine's (never yielded to by the SingletonLock's signal).
  const refuseConnectorless = (socket: string, peer: { build: string; capabilities: readonly string[] }, appPid: number): ServerRefuse | null => {
    if (!peer.capabilities.includes(MACHINE_SPINE_CAPABILITY) || peer.capabilities.includes(CONNECTORS_CLIENT_CAPABILITY)) return null;
    announced(true, peer, appPid);
    logRefusal(`${socket} ${appPid}`, `${socket}: refuse wire to appPid ${appPid} (build ${peer.build}): its hello lists no ${CONNECTORS_CLIENT_CAPABILITY}, so it runs connectors of its own beside the machine’s; it is told to update`);
    return refuseWire();
  };
  // P5 O4 M4 (D45): at least one live session, whatever the engine host's welcome counted. An old app's transport reads a
  // refusal with none live as "replace that supervisor": it sends `exit now`, which mawsd ignores from a connection it
  // refused itself, and says hello again every 200 ms with no banner. With one it waits, shows its banner ("…cannot talk
  // to the previous supervisor…"), and asks again every 5 s. The count may name a session that is not running.
  const refuseWire = (): ServerRefuse => ({ t: 'refuse', reason: 'wire', protocol: identity.protocol, buildId: identity.buildId, wire: identity.wire, liveSessions: Math.max(1, hosts.welcome('engine-host')?.liveSessions ?? 0) });
  // The second signal (D21): the profile's SingletonLock, a symlink `<host>-<pid>` as Chromium writes it, naming a live
  // app of this host that no post-D hello announced and that holds no spine.lock.
  // A lock a crash left behind (a clean quit removes it) is no signal: its pid gone, or alive but known to have started
  // after the lock was written, so not its writer (a pid reused since). A start ps cannot give leaves the signal standing.
  const singletonHolder = (): number | null => {
    let target: string;
    let written: number;
    try {
      const path = join(profileDir, SINGLETON_LOCK_FILE);
      target = fs.readlinkSync(path);
      written = fs.lstatSync(path).mtimeMs;
    } catch {
      return null; // none, or not a symlink
    }
    const named = /^(.+)-(\d+)$/.exec(target);
    if (!named || named[1] !== hostname()) return null;
    const pid = Number(named[2]);
    if (pid === process.pid || !isAlive(pid) || !startedBy(pid, written) || readsSpine(pid) || holdsSpineLock(pid)) return null;
    log(`[spine] ${SINGLETON_LOCK_FILE} names pid ${pid}, a live app that reads no spine of the machine’s and holds no spine.lock`);
    return pid;
  };

  // --- the clocks -----------------------------------------------------------------------------------------------------
  // P5 Decision Log 124's lever: a collection at each quiet entry, asked again as it collects. Decision Log 273: and once
  // per quiet period with clients connected. Activity is a line a client sends on any of the three sockets, an event from
  // either host that is news (the engine host's periodic memory samples are not: eventNews), a hold or a client's engine
  // request beginning or ending, an endpoint document frame and each chunk a cua pipe carries. Each is told with a short
  // label of its source, and the collection's diagnosis (log-only) names the holds and the clocks' facts behind a run it
  // held off.
  // Work, held open until it settles, is each request a relay or the front took (its client gone or not), each endpoint
  // dispatch, each artifacts.sock request until its response closes and each artifact fetch until its body ends; the
  // endpoint holds the daemon through a hub sync. The I/O any of it starts is the collector's own last check.
  const engineNews = eventNews(); // P5 Decision Log 273
  // P5 Decision Log 273: a loaded spine with work in flight (a command, a session's setup or recovery, a sweep, an
  // attention pass: SpineRoot.busy) is not settled; its settling is activity, so the next quiet period is armed
  let spineWaited: ReturnType<typeof spine.root> = null;
  const spineSettled = (): boolean => {
    const root = spine.root();
    if (root === null || !root.busy()) return true;
    if (spineWaited !== root) {
      spineWaited = root;
      void root.settled().then(() => {
        spineWaited = null;
        idle.activity('spine settled');
      });
    }
    return false;
  };
  // The daemon's holds by reason (DaemonServices.hold, below), standing or an operation's
  const holds = new Map<number, { reason: string; standing: boolean }>();
  const explainIdle = (): string => {
    const facts = clocks.diagnosis();
    const byReason = new Map<string, number>();
    for (const { reason, standing } of holds.values()) {
      const named = standing ? `${reason} (standing)` : reason;
      byReason.set(named, (byReason.get(named) ?? 0) + 1);
    }
    if (byReason.size > 0) facts.push(`holds: ${[...byReason].map(([named, n]) => (n > 1 ? `${named} ${n}` : named)).join(', ')}`);
    if (spine.root()?.busy() === true) facts.push('spine busy');
    return facts.join('; ');
  };
  const idle = idleCollector({
    log, collect: options.collect, quiet: () => clocks.quiet(), ...(options.idleQuiet && { heap: options.idleQuiet.heap }),
    activity: { settled: () => clocks.settled() && spineSettled(), quietMs: options.idleQuiet?.quietMs },
    diagnose: { explain: explainIdle },
  });
  const clocks = new DaemonClocks(kind, {
    armEnginePark: (why) => {
      log(why === 'discovery' ? '[spine] discovery: the wake is over: asking the engine host to exit when idle' : 'no app and no interest for the idle time: asking the engine host to exit when idle');
      const sent = hosts.exitSupervisor('idle', 'engine-host');
      if (!sent) log('the engine host’s exit when idle was not sent (no link): asked again at its next ready');
      return sent;
    },
    disarmEnginePark: () => {
      log('taking back the engine host’s exit when idle');
      hosts.disarmExit('engine-host');
      void hosts.dispatch('engine-host', 'host.exitWhenIdle', { armed: false }).then((result) => {
        if (!result.ok) log(`host.exitWhenIdle {armed: false} failed: ${result.error.message}`);
      });
    },
    exitDaemon: () => {
      log('no client, both hosts parked and no hold for the idle time');
      void stop('idle', 0);
    },
    quiet: (quiet) => {
      idle.set(quiet);
      spine.quiet(quiet); // the spine's release runs on the daemon's quiet, with no working session (spine-seam.ts)
    },
    activity: (source) => idle.activity(source),
  });

  // P5 O5 (landing 1; engine-requests.ts): a client's request to the engine host (the front's, the endpoint's, the artifact
  // endpoint's, the render seam's answers) is a need, holds the park off while in flight, and one sent after the park's
  // ask waits for that host's exit, so none is sent to a host leaving under it
  const clientEngine = engineRequests({ hosts, clocks, log });

  // --- the interest union (OX5): the relay connection's set and the endpoint's remote viewers -------------------------
  // perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §G, DL-52): with what the
  // app shows. A remote viewer's sessions are listed as shown, since no reader reports whether its page is visible, so a
  // session a reader has open keeps its follow as it did. The list goes upstream only while the app names one, and only
  // to an engine host of its minor; otherwise the union alone, all of it shown (today's reading). M14 (Design §3): with
  // what the app attends, on the same terms: a remote viewer's sessions are listed as attended too, so a session a reader
  // has open holds as it did; the list goes upstream only while the app names one, independently of `shown` (an app that
  // names no attended list keeps today's hold for its whole set), and only to an engine host of its own minor.
  type Holding = { sessions: readonly AppSessionId[]; shown?: readonly AppSessionId[]; attended?: readonly AppSessionId[] };
  const interests = new Map<string, Holding>(); // 'app', or a remote viewer's `viewer:<id>`
  let interestSent = '';
  const union = (pick: (holding: Holding, holder: string) => readonly AppSessionId[] = (holding) => holding.sessions): AppSessionId[] =>
    [...new Set([...interests].flatMap(([holder, holding]) => pick(holding, holder)))].sort();
  const interestInput = (): CommandInput<'host.interest'> => {
    const sessions = union().slice(0, MAX_INTEREST);
    const app = interests.get('app');
    const minor = hosts.peer('engine-host')?.minor ?? -1;
    if (app?.shown === undefined && app?.attended === undefined) return { sessions };
    const kept = new Set(sessions);
    // the app's own list, with every viewer's sessions beside it
    const list = (own: readonly AppSessionId[]) => union((holding, holder) => (holder === 'app' ? own : holding.sessions)).filter((id) => kept.has(id));
    return {
      sessions,
      ...(app.shown !== undefined && minor >= INTEREST_SHOWN_MINOR && { shown: list(app.shown) }),
      ...(app.attended !== undefined && minor >= INTEREST_ATTENDED_MINOR && { attended: list(app.attended) }), // M14
    };
  };
  const sendInterest = async (force = false): Promise<HostResponse> => {
    const all = union();
    clocks.interest(all.length === 0);
    const ok: HostResponse = { t: 'res', id: 'interest', ok: true, value: undefined };
    if (hosts.parked('engine-host')) return ok; // a parked host hears it at its next link
    // M12 (M14's review): nor is a link with no welcome yet sent anything: what it would carry is read against the host's
    // minor, and a send queued now would arrive after the link's ready sends the whole state (below, at each fresh link)
    // and overwrite it. The state is kept and that send carries it; the asker is answered now, since the welcome may never
    // come (a relaunch that does not answer) and an answer waiting on it would hold the relay's work.
    if (hosts.peer('engine-host') === null) return ok;
    const input = interestInput();
    const key = JSON.stringify(input);
    if (!force && key === interestSent) return ok;
    interestSent = key;
    if (all.length > MAX_INTEREST) log(`the interest union holds ${all.length} sessions; sending the first ${MAX_INTEREST}`);
    return hosts.forward('engine-host', { name: 'host.interest', input });
  };
  const setInterest = (holder: string, sessions: readonly AppSessionId[] | null, lists: Omit<Holding, 'sessions'> = {}) => {
    if (sessions === null) interests.delete(holder);
    else interests.set(holder, { sessions, ...(lists.shown !== undefined && { shown: lists.shown }), ...(lists.attended !== undefined && { attended: lists.attended }) });
  };

  // --- browser work (P5 O17 M3; browser-work.ts): the fence's daemon side ----------------------------------------------
  // The sessions a tab engine holds browser work for, told to the engine host as `host.browserWork` first on each fresh
  // link of the permanent client (before the interest, R4's condition) and at each change. Only a permanent link to a
  // host whose welcome lists `host.browserWork` takes it (the engine host serves it from its declaring client alone).
  const machine = machineName(env, hostname());
  const browserWork = createBrowserWork({ machine, log });
  const sendBrowserWork = async (held: AppSessionId[]) => {
    const answer = await hosts.forward('engine-host', { name: 'host.browserWork', input: { held } });
    if (!answer.ok) throw new Error(answer.error.message);
  };

  // --- listeners the seam offers ---------------------------------------------------------------------------------------
  const eventListeners = new Set<(owner: 'engine-host' | 'pty-host' | 'machine', message: { name: string; payload: unknown }) => void>();
  const attachmentListeners = new Set<(attached: boolean) => void>();
  let available = false; // what a listener that comes later is told at once (an endpoint loaded at its first command)
  const frameListeners = new Set<FrameListener>();
  const closedListeners = new Set<ClosedListener>();
  const upstreamListeners = new Set<(link: { connected: boolean; generation: number }) => void>();
  const each = <T extends unknown[]>(listeners: Set<(...args: T) => void>, ...args: T) => {
    for (const listener of [...listeners]) {
      try {
        listener(...args);
      } catch (error) {
        log(`a listener of the endpoint seam failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  // --- the engine host's link: recycled per attachment, or permanent (P5 O3-D M3) --------------------------------------
  // Chosen at each welcome: permanent with the option on and a host that serves `host.attachment`, O2's recycle otherwise.
  let permanentLink = false;
  // Whether events are available, as the endpoint seam's onAttachment says it (O2's recycle: an app is attached).
  const availability = (value: boolean) => {
    available = value;
    each(attachmentListeners, value);
  };
  // The app's attachment, told to a permanent link's host. Never to a parked one, which has no connection (whose end
  // already counted as {attached: false}) and must not be woken for it; one restarting hears it once it is up.
  let departure: Promise<void> = Promise.resolve(); // the latest {attached: false}'s answer: the departure's drain
  let appOnEngine = false; // an app is attached on engine-host.sock (a second attach without a departure replaces it)
  let appReadsMachine = false; // its hello listed machine.spine: its events come on machine.sock, not on the relay
  let toldPresent = false; // the last attachment told the permanent link's host
  // P5 O5 M4 (Interfaces §F): `render: true` to a host whose welcome lists host.render, an older one never hearing the field
  const engineHostRenders = () => hosts.peer('engine-host')?.capabilities.includes(HOST_RENDER_CAPABILITY) ?? false;
  // What the render entries read (the panel's sweep#2): only a connected engine host whose welcome lists no host.render
  // predates rendering; none connected is a cold host, which starts on demand as this build
  const engineHostMayRender = () => hosts.peer('engine-host') === null || engineHostRenders();
  // RW10 X9: the same of any capability, for what a request may wake it for. Not of one that can't be reached (`crashed`: an
  // older one that refuses this build among them), where a request is refused at once
  const engineHostOffers = (capability: string) => hosts.peer('engine-host')?.capabilities.includes(capability) ?? (hosts.snapshot('engine-host').state !== 'crashed' && (PEER_CAPABILITIES.engineHost as readonly string[]).includes(capability));
  const tellAttachment = (attached: boolean): Promise<void> => {
    if (hosts.parked('engine-host')) return Promise.resolve();
    const input = engineHostRenders() ? { attached, render: true } : { attached };
    return hosts.forward('engine-host', { name: 'host.attachment', input }).then((answer) => {
      if (!answer.ok) log(`host.attachment {attached: ${attached}} failed: ${answer.error.message}`);
    });
  };
  // P5 O3-D fix wave (scalpel-4#1; D40): the app is present while the connection that receives its events can: the relay
  // for an app that hears them there, machine.sock once that app's connection there said ready for one that reads them
  // there (the front drops an event until then). A machine.sock-only departure is a departure for the host: its
  // app-bound requests settle noClient and its holds go, as at the relay's.
  const appPresent = () => appOnEngine && (!appReadsMachine || front.appReady());
  const presenceChanged = () => {
    const present = appPresent();
    if (!permanentLink || present === toldPresent) return;
    toldPresent = present;
    void tellAttachment(present);
  };

  // --- the engine host's relay ---------------------------------------------------------------------------------------
  let recycling = 0;
  let recycled: Promise<void> = Promise.resolve(); // the latest recycle's end
  const recycleEngine = (drained?: () => void) => {
    recycling += 1;
    recycled = hosts.recycle('engine-host', { drained }).then(() => {
      recycling -= 1;
      if (recycling === 0 && hosts.snapshot('engine-host').state !== 'ready') engineRelay.dropApp(`the engine host is ${hosts.snapshot('engine-host').state} after its recycle`);
    });
  };
  // A stop-all's close is deliberate (the host parks until the next attach or request). The supervisor marks the link
  // the request is written to (P5 O16 M3b fix wave 2: at the write, so one held for a successor marks the successor's,
  // and one written to a host that still owns a handover's drain leaves that link's close the successor's start), so one
  // sent just after an attach waits for that attach's recycle.
  const stopAll = (request: { input: unknown; client?: string }): Promise<HostResponse> =>
    recycled.then(() => hosts.forward('engine-host', { name: 'host.stopAll', input: request.input, ...(request.client && { client: request.client }) }));
  // host.exitWhenIdle, forwarded and tracked: the link that answers it is marked armed (its exit once idle is
  // deliberate and parks the host) or disarmed. Sent after an attach's recycle, as a stop-all is.
  const exitWhenIdle = (request: { input: unknown; client?: string }): Promise<HostResponse> =>
    recycled.then(async () => {
      const armed = (request.input as { armed?: unknown } | null)?.armed;
      const answer = await hosts.forward('engine-host', { name: 'host.exitWhenIdle', input: request.input, ...(request.client && { client: request.client }) });
      if (answer.ok && armed === true) hosts.expectIdleExit('engine-host');
      if (answer.ok && armed === false) hosts.disarmExit('engine-host');
      return answer;
    });
  const engineRelay = new Relay({
    owner: 'engine-host',
    hosts,
    work: (name) => idle.work(`engine-host.sock ${commandLabel(name)}`), // P5 Decision Log 273
    log: (line) => log(`engine-host.sock: ${line}`),
    startedAt: (pid) => lockStartedAt(join(profileDir, 'supervisor'), pid),
    // P5 O3-D M5a (D44(3)): a post-D app's request the spine intercepts goes through it, the spine loaded for it if cold;
    // one the loaded spine intercepts beyond those (the scenario stub's session.events, engine.budget) goes through it too
    intercept: (request, app) => (app.capabilities.includes(MACHINE_SPINE_CAPABILITY) && front.takes(request.name, request.input) ? throughSpine(request) : interceptEngine(request)),
    refuseHello: (peer, appPid) => refuseSpineless(peer, appPid) ?? refuseConnectorless('engine-host.sock', peer, appPid), // P5 O3-D M5a (§L), under claimSpine; P5 O4 M2 (D11)
    deliverTo: (capabilities) => !capabilities.includes(MACHINE_SPINE_CAPABILITY), // P5 O3-D M5a: a post-D app's events come on machine.sock
    onDocument: (message, end) => {
      // the app's channels are below 2^31; one at or above is the endpoint's range (P5 Decision Log 42: a value rule)
      if (message.channel >= ENDPOINT_CHANNEL_BASE) return end.close();
      // one opened just after the attach rides the fresh link, not the one its recycle ends
      let closed = false;
      end.on('close', () => void (closed = true));
      void recycled.then(() => {
        if (!closed && !hosts.postDocPort(message, end, 'app')) end.close();
      });
    },
    onExit: (when, refused) => {
      if (when === 'idle') return log('exit idle from the app ignored: the daemon’s clocks decide');
      if (refused) {
        log('Restart now on a refused connection: replacing the incompatible engine host');
        return void hosts.restartSupervisor({ stopSessions: false });
      }
      log('exit now from the app: the engine host exits now and parks');
      hosts.exitSupervisor('now', 'engine-host');
    },
    attached: (app) => {
      clocks.engineAttached(true); // disarms a park first
      setInterest('app', []);
      // before anything of the app's is forwarded; an app it replaced departs first (the relay calls no departed() for
      // it), so its route E, direct operations and holds end and the new one is the owner back, on the same connection;
      // one that reads its events on machine.sock is told once that connection is ready (presenceChanged)
      if (permanentLink && toldPresent) {
        toldPresent = false;
        void tellAttachment(false);
      }
      appOnEngine = true;
      appReadsMachine = app.capabilities.includes(MACHINE_SPINE_CAPABILITY);
      engineAppPid = null; // the replaced app's: this one's comes with its welcome (onClient), just after
      if (permanentLink) presenceChanged();
      else availability(true);
      clientsChanged();
      if (!permanentLink) recycleEngine(); // a fresh link for this attachment
    },
    ready: () => {
      if (!permanentLink) hosts.sayReady('engine-host'); // a permanent link said ready at its own welcome
    },
    departed: () => {
      clocks.engineAttached(false);
      setInterest('app', null);
      void sendInterest();
      appOnEngine = false;
      if (permanentLink) {
        toldPresent = false;
        departure = tellAttachment(false); // told even when it was not present: its answer ends the drain
      } else availability(false);
      clientsChanged();
    },
    // the upstream's draining close (O2), or a permanent link's {attached: false}, whose answer follows every event the
    // host wrote before it saw the departure
    drain: { start: (drained) => (permanentLink ? void departure.then(drained) : recycleEngine(drained)), boundMs: options.departureBoundMs ?? DEPARTURE_BOUND_MS },
    holdMs: options.helloHoldMs,
    between: () => {
      // a hello waits on the engine host: the one that comes up for it is not asked to exit for the idle time before it
      if (engineRelay.between()) clocks.engineNeeded(true);
      clientsChanged(); // P5 Decision Log 124: the quiet's
    },
  });

  // A post-D app's relayed request through the spine's intercept for it; one the spine cannot take (it cannot load: the
  // lock's holder keeps its own note) goes on raw, its client named, as the relay forwards any other.
  const relayClient = endableClientRef('engine-host.sock');
  async function throughSpine(request: RelayRequest): Promise<HostResponse> {
    const answered = await front.intercepted(request.name, request.input, relayClient);
    if (answered) return { t: 'res', id: request.id, ...answered } as HostResponse;
    return hosts.forward('engine-host', { name: request.name, input: request.input, ...(request.client && { client: request.client }) });
  }

  // This Mac's app comes over the local relay. A retained index entry is
  // not a live session; check terminal holders and MAWS's process table.
  // On an enrolled Mac, sminos also knows members at rest without a process.
  async function localHistory(request: RelayRequest, input: Record<string, unknown>): Promise<HostResponse> {
    const ask = { ...input };
    delete ask.ended;
    const conversation = isRecord(ask.of) && ask.of.conversation;
    if (typeof conversation === 'string' && engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY)) {
      const sessions = await hosts.forward('engine-host', { name: 'engine.sessions', input: undefined });
      if (sessions.ok && Array.isArray(sessions.value) && sessions.value.every(row =>
        row?.process === 'exited' || (typeof row?.engineSessionId === 'string' && row.engineSessionId && row.engineSessionId !== conversation))) {
        const held = await hosts.forward('engine-host', { name: 'fs.holders', input: { sessionIds: [conversation], directories: null } });
        if (held.ok && isRecord(held.value) && Array.isArray(held.value.holders) && !held.value.holders.length &&
            (!endpoint?.enrollment() || await endpoint.historyEnded?.(conversation)) && engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY)) ask.ended = true;
      }
    }
    return hosts.forward('engine-host', { name: request.name, input: ask, client: request.client });
  }

  function interceptEngine(request: RelayRequest): Promise<HostResponse> | null {
    const input = (request.input ?? {}) as Record<string, unknown>;
    switch (request.name) {
      case 'history.window':
        return localHistory(request, input);
      case 'host.interest': {
        // perf-under-load M12 (its reviews): read as the cross-build contract reads any command (a key this build does not
        // know is dropped; a known key with a bad value is refused) and refused here when it fails. Never forwarded as it
        // came: an older engine host would read its `sessions` alone and replace the union, dropping the readers' holds.
        // The last accepted report stands. M14: with `attended`, read the same way.
        const read = interestCodec.readCommandInput('host.interest', request.input);
        if (!read.ok) return Promise.resolve({ t: 'res', id: request.id, ok: false, error: read.error });
        setInterest('app', read.value.sessions as AppSessionId[], { shown: read.value.shown as AppSessionId[] | undefined, attended: read.value.attended as AppSessionId[] | undefined });
        return sendInterest();
      }
      case 'host.stopAll':
        return stopAll(request);
      case 'host.configure': {
        const ms = input.idleExitMs;
        if (ms === null || (typeof ms === 'number' && Number.isInteger(ms) && ms > 0 && ms <= MAX_IDLE_EXIT_MS)) clocks.configure(ms);
        return null;
      }
      case 'host.exitWhenIdle':
        return exitWhenIdle(request);
      case 'engine.models':
        return legacyModels(request, input);
      case 'host.attachment': // P5 O3-D M3: mawsd's own signal; the relay's welcome lists the upstream's capability, never for an app to use
      case 'host.browserWork': // P5 O17 M3: as host.attachment
        return Promise.resolve({ t: 'res', id: request.id, ok: false, error: ipcError('forbidden_sender', `${request.name} is mawsd’s own signal to the engine host`) });
      default:
        return null;
    }
  }

  // P5 O7 M9 (reviewer-high fix wave): `engine.models` to an engine host not known to list engine.route-machine (a
  // retained older one; one not welcomed yet, for which the legacy key answers the same catalogue), whose strict input
  // has no `route`: the legacy key alone, as specForHost sends a launch. A non-machine route is its own legacy key; the
  // machine route's is the one its resolved base URL reaches (models-cache.ts effectiveBaseUrl over the engine's
  // environment and the request's cwd, the start guard's resolution), and while that cannot be resolved the request's
  // held legacy value, its answer without a gateway model (engine-host/ipc.ts answers a capable host's the same way).
  function legacyModels(request: RelayRequest, input: Record<string, unknown>): Promise<HostResponse> | null {
    if (input.route === undefined || hosts.peer('engine-host')?.capabilities.includes(ENGINE_ROUTE_MACHINE_CAPABILITY) === true) return null;
    return (async () => {
      const { route, ...legacy } = input;
      let uncertain = false;
      if (route === 'machine') {
        const env = await (options.routeResolution?.env ?? (() => shell.read()))();
        const cwd = typeof input.cwd === 'string' ? input.cwd : null;
        const resolution = await effectiveBaseUrl({ env, cwd, platform, systemRoot: options.routeResolution?.systemRoot }).catch((): BaseUrlResolution => ({ kind: 'uncertain', why: 'unresolved' }));
        if (resolution.kind === 'resolved') legacy.gateway = legacyRouteOf(resolution.baseUrl, RELAY_URL);
        else uncertain = true;
      } else {
        legacy.gateway = route;
      }
      const response = await hosts.forward('engine-host', { name: request.name, input: legacy, ...(request.client !== undefined && { client: request.client }) });
      if (!uncertain || !response.ok) return response;
      const catalogue = response.value as ModelCatalogue;
      return { ...response, value: { ...catalogue, models: catalogue.models.filter((model) => !isGatewayModel(model.value)) } };
    })();
  }

  // --- the pty host's relay, and its output credit -------------------------------------------------------------------
  // `app`: the app acknowledges what it reads. A terminal another machine started it may never read, no tab of it showing
  // it, and no remote viewer holds credit; so until the app attaches to one, it is acknowledged here, or it would stop at
  // the host's watermark for good.
  let credit: 'daemon' | 'app' = 'daemon';
  const elsewhere = new Set<string>(); // the ptys another machine started, as the pty host last said
  const appReads = new Map<string, Set<object>>(); // the ptys this app attached to, by each attach that took credit
  const creditHere = (ptyId: string) => credit === 'daemon' || (elsewhere.has(ptyId) && !appReads.has(ptyId));
  let ptyCheck = 0; // a check in flight is stale once this moved
  let ptyRequests = 0; // the endpoint's requests to the pty host in flight: no park under them
  const ptyReady = () => hosts.snapshot('pty-host').state === 'ready' && !hosts.parked('pty-host');
  // The credit kept here: every live pty of it acknowledged at its offset (a pty paused while mawsd was down
  // resumes), then the pty host parks when nothing lives and no app is attached. The end of a terminal another machine
  // started is read by a request of its own after the exit, later when the link was away: the host stays END_READ_MS for
  // it, or that machine would be told only that its terminal is lost (RW9 F5).
  let endUnread: ReturnType<typeof setTimeout> | null = null;
  let endsKept = true;
  const settleCredit = async () => {
    if (!ptyReady()) return;
    const check = ++ptyCheck;
    const listed = await everyPty((name) => hosts.dispatch('pty-host', name, undefined));
    if (!listed.ok || check !== ptyCheck) return;
    const { ptys } = listed;
    elsewhere.clear();
    for (const ptyId of listed.elsewhere) elsewhere.add(ptyId);
    for (const pty of ptys.filter((p) => p.alive && creditHere(p.ptyId))) void hosts.dispatch('pty-host', 'pty.ack', { ptyId: pty.ptyId, offset: pty.offset });
    if (credit !== 'daemon' || ptys.some((p) => p.alive) || ptyRelay.attachedApp() || ptyRequests > 0) return;
    if (endsKept && ptys.some((p) => elsewhere.has(p.ptyId))) {
      endUnread ??= setTimeout(() => {
        endUnread = null;
        endsKept = false;
        void settleCredit();
      }, options.endReadMs ?? END_READ_MS).unref();
      return;
    }
    log('no app on pty-host.sock and no pty alive: the pty host exits now and parks');
    hosts.exitSupervisor('now', 'pty-host');
  };
  const ptyRelay = new Relay({
    owner: 'pty-host',
    hosts,
    work: (name) => idle.work(`pty-host.sock ${commandLabel(name)}`), // P5 Decision Log 273
    log: (line) => log(`pty-host.sock: ${line}`),
    startedAt: (pid) => lockStartedAt(paths.ptyHost, pid),
    refuseHello: (peer, appPid) => refuseConnectorless('pty-host.sock', peer, appPid), // P5 O4 M4 (D45): no socket for a refused app
    intercept: (request) => {
      const { ptyId, credit: takes } = (request.input ?? {}) as { ptyId?: unknown; credit?: unknown };
      if (request.name !== 'pty.attach' || typeof ptyId !== 'string' || takes === false) return null;
      const attach = {};
      const reads = appReads.get(ptyId) ?? new Set();
      appReads.set(ptyId, reads.add(attach)); // before the host's answer: its stream is the app's from there
      const answer = hosts.forward('pty-host', { name: request.name, input: request.input, ...(request.client !== undefined && { client: request.client }) });
      void answer.then((result) => {
        if (result.ok || !reads.delete(attach) || reads.size > 0) return;
        if (appReads.get(ptyId) === reads) appReads.delete(ptyId);
        void settleCredit();
      });
      return answer;
    },
    onExit: (when, refused) => {
      if (when === 'idle' || refused) return log(`exit ${when} from the app on pty-host.sock ignored`);
      log('exit now from the app: the pty host exits now and parks');
      hosts.exitSupervisor('now', 'pty-host');
    },
    attached: () => {
      credit = 'app'; // before anything is forwarded: the renderer's pty.attach takes the credit back (stepFlow's attach)
      appReads.clear(); // an app may come in place of another, with no departure between
      ptyCheck += 1;
      void settleCredit(); // what the app before it was reading, when it takes its place
      clientsChanged();
      // the pty host outlives every app: a fresh login-shell capture per attachment (M8's login-shell decision)
      void hosts.dispatch('pty-host', 'pty.recaptureEnv', undefined).then((result) => {
        if (!result.ok) log(`pty.recaptureEnv failed: ${result.error.message}`);
      });
    },
    ready: () => {},
    departed: () => {
      credit = 'daemon';
      appReads.clear();
      clientsChanged();
      void settleCredit();
    },
    holdMs: options.helloHoldMs,
    between: () => clientsChanged(), // P5 Decision Log 124: the quiet's
  });

  // --- what the upstreams send ---------------------------------------------------------------------------------------
  let generation = 0;
  // P5 O5 M4: the engine-host link's losses, as the embedded root counts them (src/main/artifacts/index.ts's hostLosses):
  // the render host's `hostGeneration`, posted at each loss, before the loss's failed requests are answered (the
  // supervisor fails them before it tells the state, and their answers go out after this), so a dashboard export whose
  // read the loss refused captures again once, whenever the next host welcomes
  let renderGeneration = 0;
  let upstreamConnected = false;
  hosts.onState('engine-host', (state) => {
    const ready = state.state === 'ready';
    if (!ready) engineNews.reset(); // P5 Decision Log 273: the link's events break here; the next host's are news afresh
    clocks.engineHost(ready ? state.pid : null);
    if (ready) permanentLink = permanentClient && (hosts.peer('engine-host')?.capabilities.includes(ATTACHMENT_CAPABILITY) ?? false); // P5 O3-D M3: at each welcome
    if (ready && !upstreamConnected) {
      upstreamConnected = true;
      generation += 1;
      // P5 O17 M3: the browser-work snapshot first on the fresh link, before anything else mawsd sends it
      void browserWork.linkUp(sendBrowserWork, permanentLink && (hosts.peer('engine-host')?.capabilities.includes(HOST_BROWSER_WORK_CAPABILITY) ?? false));
      each(upstreamListeners, { connected: true, generation });
      void sendInterest(true); // a fresh link starts with no interest of its own
    } else if (!ready && upstreamConnected) {
      upstreamConnected = false;
      browserWork.linkDown(); // P5 O17 M3: an acquire waiting on this link fails, its engine making no tab
      browserInputs(); // P5 O17 M5: with no engine host connected the headless browser reads this build's
      renderGeneration += 1;
      front.postRender('render.hostGeneration', { generation: renderGeneration }); // P5 O5 M4: at the loss, above
      each(upstreamListeners, { connected: false, generation }); // after every endpoint channel's `upstream` close (doc-relay)
    }
    if (!ready && recycling === 0) engineRelay.dropApp(`the engine host is ${state.state}`);
    if (!ready) return;
    // P5 O3-D M3: a permanent link is ready by its own resync (D8): said at once, the loaded spine's resync then runs at
    // the streaming in the seam's adapter, what arrives meanwhile held; a recycled one waits for the app's ready line,
    // and what is available follows the app again (a permanent link replaced by an older host's)
    if (permanentLink) hosts.sayReady('engine-host');
    else if (available !== engineRelay.attachedApp()) availability(engineRelay.attachedApp());
    browserInputs(); // P5 O5 M5: whether this engine host renders (its welcome) reads in the render entries; P5 O17 M5: and holds browser work
  });
  hosts.onStreaming('engine-host', () => {
    if (permanentLink && !available) availability(true); // P5 O3-D M3: events are available from here on, with or without an app
    // P5 O5 M4 (§F): each streaming of the permanent link (the first, and each after an engine host's restart, whose
    // signal resets at connect), so a machine where no app ever attaches has the render gate open
    if (permanentLink && engineHostRenders()) {
      toldPresent = appPresent();
      void tellAttachment(toldPresent);
    }
  });
  hosts.onRaw('engine-host', (message) => {
    if (engineNews.news(message.name, message.payload)) idle.activity(`engine ${eventLabel(message.name)}`); // P5 Decision Log 273: a change of state, not a periodic sample
    if (render.event(message.name, message.payload)) return; // P5 O5 M4: the render seam answers it, no client hears it
    if (message.name === 'host.browserIdle') return browserIdle(message.payload); // P5 O17 M3, M5: mawsd's own, no app hears it
    if (message.name === 'session.status') engineSeen(message.payload); // P5 O5 M5: the cua socket's peer check
    if (!ENDPOINT_EVENTS.has(message.name)) engineRelay.deliver(message); // ticket 851 (scalpel-4#1): the endpoint's alone
    each(eventListeners, 'engine-host', message);
  });
  hosts.onState('pty-host', (state) => {
    // P5 O7 M3: the endpoint's remote terminals tell the host's loss (a restart counted) from a reconnect (`ready` again)
    each(eventListeners, 'pty-host', { name: 'pty.hostState', payload: state });
    if (state.state === 'ready') return void settleCredit(); // every link while no app holds the credit
    ptyRelay.dropApp(`the pty host is ${state.state}`);
  });
  hosts.onRaw('pty-host', (message) => {
    idle.activity(`pty ${eventLabel(message.name)}`); // P5 Decision Log 273
    ptyRelay.deliver(message);
    each(eventListeners, 'pty-host', message);
    const payload = message.payload as { ptyId?: unknown; offset?: unknown; data?: unknown } | null;
    if (message.name === 'pty.data' && payload && typeof payload.ptyId === 'string' && typeof payload.offset === 'number' && payload.data instanceof Uint8Array) {
      each(frameListeners, { owner: 'pty-host', ptyId: payload.ptyId, offset: payload.offset, data: payload.data });
      if (creditHere(payload.ptyId)) void hosts.dispatch('pty-host', 'pty.ack', { ptyId: payload.ptyId, offset: payload.offset + payload.data.byteLength });
    }
    if (message.name === 'pty.exit') {
      if (typeof payload?.ptyId === 'string') appReads.delete(payload.ptyId);
      if (endUnread !== null) clearTimeout(endUnread);
      endUnread = null;
      endsKept = true; // each end has the whole time
      if (credit === 'daemon') void settleCredit();
    }
  });

  // --- the daemon namespace -------------------------------------------------------------------------------------------
  const hostOf = (host: 'engine-host' | 'pty-host', live: number | null = null): DaemonHost => {
    const state = hosts.snapshot(host);
    const welcome = hosts.welcome(host);
    const named = hosts.parked(host) ? 'parked' : state.state === 'crashed' && hosts.refusal(host) ? 'waiting' : state.state;
    return { state: named, pid: state.pid, build: welcome?.peer.build ?? null, liveSessions: live ?? welcome?.liveSessions ?? null };
  };
  async function status(): Promise<DaemonStatus> {
    // the engine host's own count, fresh (a status read wakes it, as `mawsd status` does; the pty host is never woken)
    const asked = hosts.dispatch('engine-host', 'host.supervisorStatus', undefined);
    const answered = await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), STATUS_BOUND_MS).unref())]);
    const live = answered?.ok ? (answered.value as { liveSessions: number }).liveSessions : null;
    const holder = answered?.ok ? (answered.value as SupervisorStatus).holder : undefined; // P5 O16 M2: its session hosts
    return {
      pid: process.pid,
      startedAt,
      kind,
      // each field by name (board ticket 934): the schema is strict, so nothing a build's stamp gains reaches it
      build: { version: options.build.version, commit: options.build.commit, builtAt: options.build.builtAt, buildId, engineHostBuildId: engineIdentity.buildId() },
      machine: ref,
      profile: profileDir,
      platform,
      role,
      hosts: { 'engine-host': hostOf('engine-host', live), 'pty-host': hostOf('pty-host') },
      clients: { engineHost: engineRelay.attachedApp(), ptyHost: ptyRelay.attachedApp(), machine: machineClients?.count() ?? 0 },
      idleExitAt: clocks.idleExitAt(),
      logPath: paths.log,
      endpoint: { present: endpoint !== null, detail: endpoint ? safely(() => endpoint.status(), log) : null },
      spine: spine.status(),
      ...(holder && { sessionHosts: { hosts: holder.hosts, adopted: holder.adopted, failed: holder.failed } }), // P5 O16 M2
      artifacts: artifacts.status(), // P5 O5 M2
      render: { ...render.status(), ...(render.loaded() && route.counts()) }, // P5 O5 M4; P5 O17 M5: its browser sessions and tabs
      sheetPage: sheetPage.status(), // the question sheet's C4
    };
  }
  // P5 O16 M3b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D40): `mawsd restart --engine-host`. The
  // served engine host leaves ready and is asked to hand over (host-supervisor's `handover`); deferred, answered at
  // once (its close after the drain starts the successor, D40); detaching, answered once a successor is ready and its
  // start's adoptions have ended, each bounded (past either, without what it would have told).
  async function restartEngineHost(): Promise<CommandOutput<'daemon.restartEngineHost'>> {
    const before = hosts.snapshot('engine-host').pid;
    const asked = await hosts.handover('engine-host', HANDOVER_GRACE_MS);
    if (!asked.ok) throw new HostCommandError(asked.error);
    if (asked.value.state === 'deferred') {
      log(`restart --engine-host: pid ${before} defers its handover (${asked.value.inFlight} calls in flight); its successor follows the drain`);
      return { state: 'deferred', inFlight: asked.value.inFlight };
    }
    log(`restart --engine-host: pid ${before} hands its sessions over`);
    const ready = await successorReady(before, SUCCESSOR_READY_MS);
    if (ready === null) return { state: 'detaching', inFlight: 0 };
    const { pid, adopted } = await adoptionsEnded(ready, ADOPTIONS_WAIT_MS);
    log(`restart --engine-host: pid ${before} → ${pid}${adopted === null ? '' : `, ${adopted} sessions adopted`}`);
    return { state: 'detaching', inFlight: 0, pid, ...(adopted !== null && { adopted }) };
  }
  // the engine host ready under another pid than `before`; null past `ms`, or once it crashed
  function successorReady(before: number | null, ms: number): Promise<number | null> {
    return new Promise((resolve) => {
      const done = (pid: number | null) => {
        clearTimeout(timer);
        off();
        resolve(pid);
      };
      const timer = setTimeout(() => done(null), ms);
      timer.unref?.();
      const off = hosts.onState('engine-host', (state) => {
        if (state.state === 'ready' && state.pid !== null && state.pid !== before) done(state.pid);
        else if (state.state === 'crashed') done(null);
      });
    });
  }
  // the successor's supervisor status once its start's adoptions have ended (`holder.adopting` false or absent): how many
  // sessions it adopted, null past `ms`. Each answer names the host that gave it: a successor replaced while it adopted
  // (a crash, the ladder's restart) is followed to the newest, whose pid the count is reported with (O16 panel 1)
  async function adoptionsEnded(successor: number, ms: number): Promise<{ pid: number; adopted: number | null }> {
    const until = Date.now() + ms;
    let pid = successor;
    for (;;) {
      const answered = await hosts.dispatch('engine-host', 'host.supervisorStatus', undefined);
      const status = answered.ok ? (answered.value as SupervisorStatus) : null;
      if (status && status.pid !== pid) {
        log(`restart --engine-host: successor pid ${pid} replaced by ${status.pid} before its adoptions ended`);
        pid = status.pid;
      }
      if (status && status.holder?.adopting !== true) return { pid, adopted: status.holder?.adopted ?? 0 };
      if (Date.now() >= until) return { pid, adopted: null };
      await new Promise((resolve) => setTimeout(resolve, ADOPTIONS_POLL_MS).unref());
    }
  }
  // M5b fix round 2, round 3: whether the e2e's spine seams answer, read once from mawsd's own environment at its start,
  // never from a request (daemon.e2eSeam, ./e2e-seam.ts)
  const e2eSeamsAllowed = env.MAWS_E2E === '1';
  async function daemonCommand(name: string, input: unknown): Promise<unknown> {
    switch (name) {
      case 'daemon.status':
        return status();
      case 'daemon.restart':
        log('restart asked');
        setImmediate(() => void stop('restart', EXIT_RESTART)); // after the answer is written
        return undefined;
      case 'daemon.restartEngineHost':
        return restartEngineHost(); // P5 O16 M3b
      case 'daemon.e2eSeam':
        return runE2eSeam(input as CommandInput<'daemon.e2eSeam'>, e2eSeamsAllowed); // M5b fix round 2: the e2e's seams with the spine
      case 'daemon.e2eRender':
        return runE2eRender(input as CommandInput<'daemon.e2eRender'>, e2eSeamsAllowed, (request) => render.captureForE2e(request)); // P5 O5 M4
      case 'daemon.e2eBrowserView':
        return runE2eBrowserView(input as CommandInput<'daemon.e2eBrowserView'>, e2eSeamsAllowed, browserFeed); // P5 O17 M9b
      // the question sheet's C4 (§K): `mawsd sheet pair|browsers|unpair`
      case 'daemon.sheetPair':
        return sheetPage.pair();
      case 'daemon.sheetBrowsers':
        return { served: sheetPage.status().state === 'listening', ...(await sheetPage.browsers()) };
      case 'daemon.sheetUnpair':
        return sheetPage.unpair((input as CommandInput<'daemon.sheetUnpair'>).id);
      case 'daemon.endpoint': {
        const { command, args, secret } = input as { command: string; args: string[]; secret?: string };
        if (!endpoint) return { code: 2, out: NO_ENDPOINT_MODULE };
        return endpoint.cli(command, args, secret); // the secret is passed, never logged
      }
      // P5 O8 M6b: the local door (endpoint-seam.ts' `EndpointModule.local`), `unavailable` with no module or door
      case 'endpoint.local.act': {
        const { action } = input as CommandInput<'endpoint.local.act'>;
        return endpoint?.local === undefined ? { state: 'refused', reason: 'unavailable' } : endpoint.local.act(action);
      }
      case 'endpoint.local.call': {
        const call = input as CommandInput<'endpoint.local.call'>;
        return endpoint?.local === undefined ? { ok: false, code: 'unavailable' } : endpoint.local.call(call.name, call.input);
      }
      // the project registry's M12 (§K): `maws`'s read of the org's projects; with no enrolled endpoint, this machine alone
      case 'projects.registry': {
        const read = await endpoint?.registryRead?.read();
        return read?.enrolled === true ? read : { enrolled: false, machine: { ref, name: machineName(env, hostname()) }, machines: [], contested: [], projects: [] };
      }
      // P5 O8 M4b: the machine's grant ledger as its owners read it, the door's `endpoint.grants`
      case 'endpoint.local.grants':
        return endpoint?.local === undefined ? { ok: false, code: 'unavailable' } : endpoint.local.call('endpoint.grants', null);
      default:
        throw new Error(`mawsd serves no ${name}`);
    }
  }

  // --- the discovery wake (P5 O3-D M6 fix rounds 1, 2; discovery-wake.ts) ---------------------------------------------
  const wakeForDiscovery = discoveryWake({
    discovery: () => spine.root()?.discovery,
    parked: () => hosts.parked('engine-host'),
    wake: () => hosts.wake('engine-host'),
    waking: () => clocks.discoveryWaking(),
    parkNow: () => clocks.parkNow(),
    log,
  });

  // --- the render seam (P5 O5 M4; render-handle.ts, render-seam.ts): its chunk loaded at the first request ----------------
  const RENDER_AUTHORS_SPINE_WAIT_MS = 10_000; // an export's wait for a cold spine's session titles (its comment authors)
  const renderQuietMs = positiveInteger(env.MAWS_RENDER_QUIET_MS); // the measured scene's quiet period
  const answerEngine = async (name: 'maws.artifact.captured' | 'maws.artifact.exported', input: unknown) => {
    const answer = await clientEngine.forward('engine-host', { name, input });
    if (!answer.ok) {
      log(`[render] ${name} failed: ${answer.error.message}`);
      return null;
    }
    return (answer.value as { outcome: 'delivered' | 'not_pending' }).outcome;
  };
  // the render runtime on this machine: a Mac with the app binary always has it; on Linux (P5 O5 M6) the render cache's
  // entry for this daemon's own release's pin (render-runtime.ts), read at each check: the release it started from, which
  // a flip of `current` leaves in place until the unit restarts it
  const linuxRuntime = () => readRenderRuntime({ appRoot: join(dirname(entryOnDisk), '..', '..'), home: homedir(), arch: process.arch, machine, path: env.PATH });
  const renderRuntime =
    options.render?.runtime ??
    ((): RenderRuntime => {
      if (platform === 'darwin') return { available: true };
      if (platform !== 'linux') return { available: false, reason: `the render runtime is not installed on ${machine}` };
      const reading = linuxRuntime();
      return reading.available ? { available: true } : reading;
    });
  const render = createRenderHandle({
    machine,
    load: () => {
      const refused = deferredLoadRefused(); // P5 O2 (the bundle swap, above)
      return refused === null ? (options.render?.load ?? loadRenderChunk)() : Promise.reject(new Error(refused));
    },
    compose: (chunk) => ({
      machine,
      spawn:
        options.render?.spawn ??
        (() => {
          const replaced = bundleReplaced(); // as the hosts' beforeSpawn: another build's binary renders nothing for this one
          if (replaced !== null) throw new Error(replaced);
          if (platform !== 'linux') return chunk.spawnRenderHost(chunk.renderCommand({ platform, packaged, execPath, appRoot: join(dirname(options.modules.self), '..', '..'), profile: profileDir, env }), log);
          const reading = linuxRuntime(); // P5 O5 M6: the cache's Electron under xvfb-run, on this release's entry
          if (!reading.available) throw new Error(reading.reason);
          return chunk.spawnRenderHost(chunk.renderCommand({ platform, packaged, execPath, appRoot: join(dirname(entryOnDisk), '..', '..'), profile: profileDir, env, linux: reading }), log);
        }),
      post: (request) => front.postRender('render.request', request),
      postExit: () => front.postRender('render.exit', {}),
      answerEngine,
      quietMs: () => renderQuietMs ?? chunk.DEFAULT_QUIET_MS,
      runtime: renderRuntime,
      engineHostRenders: engineHostMayRender,
      appAttached: () => appPresent(),
      // the session titles a document's comments name are the spine's records: a cold or released spine is loaded for
      // the export (a trigger, never at idle: acceptance 14), waited for at most RENDER_AUTHORS_SPINE_WAIT_MS of the
      // request's time, the render host's start meanwhile; else the exporters' own label, logged
      authors: async () => {
        let root = spine.root();
        if (root === null) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          root = await Promise.race([
            spine.ensure('command').catch((error: unknown) => (log(`[render] the spine did not load for an export's comment authors: ${error instanceof Error ? error.message : String(error)}`), null)),
            new Promise<null>((resolve) => (timer = setTimeout(() => (log(`[render] the spine did not load within ${RENDER_AUTHORS_SPINE_WAIT_MS / 1000} s for an export's comment authors`), resolve(null)), RENDER_AUTHORS_SPINE_WAIT_MS))),
          ]);
          clearTimeout(timer);
        }
        const view = root?.view;
        return chunk.renderAuthors(settingsPaths(profileDir).client, view && view.unavailable() === null ? view.records() : null);
      },
      hold: (reason) => services.hold(reason),
      // P5 O5 M5: a session's render entries follow the seam's state; an unavailable seam reads available again once its
      // window has passed, with no state change of its own, so the reading is taken again then. P5 O17 M5: so does the
      // headless browser's usability, and with it each session's route
      onState: (state) => {
        browserInputs();
        if (state === 'unavailable') setTimeout(() => browserInputs(), chunk.FAILURE_WINDOW_MS + 100).unref();
      },
      // P5 O17 M5 (§D): the render host as the sessions' headless browser
      browser: {
        post: (engine, request) => front.postEngine(engine, 'browserEngine.request', request),
        socketPath: renderSocketOf,
        parentOf: sideThreadParent,
        held: (engine) => browserWork.held().some((appSessionId) => browserWork.holding(engine, appSessionId)),
        ended: (appSessionId) => route.engineEnded(appSessionId),
        dropped: (engine, appSessionId) => front.browserDropped(engine, appSessionId),
      },
      log,
    }),
    answerEngine,
    facts: () => ({ machine, runtime: renderRuntime(), engineHostRenders: engineHostMayRender(), appAttached: appPresent() }), // P5 O5 M5
    log,
  });

  // --- the browser route (P5 O17 M5; browser-route.ts): each session's tab engine, under its epoch ---------------------
  let peerAddonLoad: HeadlessFacts['addon'] = 'untried'; // the cua sockets load it at the first session's socket
  // An engine host that holds browser work: the permanent link's, its welcome listing host.browserWork (browser-work.ts's
  // `capable`); none connected is a cold one, which starts as this build (the acquire meanwhile answers "reconnecting")
  const engineHostBrowserWork = (): HeadlessFacts['engineHost'] => {
    const peer = hosts.peer('engine-host');
    if (peer === null) return 'none';
    return permanentClient && peer.capabilities.includes(ATTACHMENT_CAPABILITY) && peer.capabilities.includes(HOST_BROWSER_WORK_CAPABILITY) ? 'browserWork' : 'old';
  };
  const browserHeadless = (): string | null => headlessReason({ machine, platform, addon: peerAddonLoad, engineHost: engineHostBrowserWork(), runtime: renderRuntime(), failure: render.unavailable() });
  const renderCuaDir = renderCuaSocketDir(profileDir, options.tmp ?? tmpdir());
  // P5 O17 (the session sockets' names): mawsd names the render host's socket for a session, in `prepare` (§D)
  const renderSocketOf = (appSessionId: AppSessionId) => daemonCuaSocketPath(renderCuaDir, appSessionId);
  // A side thread's parent, whose tabs it reaches in the render host, from the spine's index: read at once when the
  // spine is loaded, else loaded for it within the demand's deadline less PREPARE_MARGIN_MS (the prepare's own time),
  // never waited for past it: the session then reaches its own tabs alone (M4's open question, settled at M5)
  const PREPARE_MARGIN_MS = 1_000;
  const sideThreadParent = async (appSessionId: AppSessionId, deadline: number): Promise<AppSessionId | null> => {
    let root = spine.root();
    if (root === null) {
      const wait = deadline - performance.now() - PREPARE_MARGIN_MS;
      if (wait <= 0) return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      root = await Promise.race([
        spine.ensure('command').catch(() => null),
        new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), wait))),
      ]);
      clearTimeout(timer);
      if (root === null) log(`[browser] ${appSessionId}'s lineage was not read in time: it reaches its own tabs alone`);
    }
    const lineage = root && root.view.unavailable() === null ? root.view.record(appSessionId)?.lineage : null;
    return lineage?.kind === 'side-thread' ? lineage.parentAppSessionId : null;
  };
  // P5 O17 M8 (e2e only, MAWS_E2E=1 with MAWS_E2E_BROWSER_START_HOLD=1, read once here): every headless start waits,
  // before it begins, for the first app's attachment, so a scene can attach during a start deterministically; the start
  // then goes on under the demand it was given, which the handover has ended. So that the app's own launch is never
  // inside a 4 s deadline, the broker's start deadline (its trigger's and its start's) is E2E_HELD_START_MS while armed.
  // Nothing is armed otherwise, and production's deadlines are the broker's own
  let releaseStarts = () => {};
  const startHold = env.MAWS_E2E === '1' && env.MAWS_E2E_BROWSER_START_HOLD === '1' ? new Promise<void>((resolve) => (releaseStarts = resolve)) : null;
  let startHeld = startHold !== null;
  const route = createBrowserRoute({
    machine,
    app: () => front.browserSocket() !== null,
    headless: browserHeadless,
    ensureBrowser: (demand) => {
      if (!startHeld) return render.ensureBrowser(demand);
      log(`[browser] e2e: the start of ${demand.appSessionId} held until an app attaches`);
      return startHold!.then(() => render.ensureBrowser(demand));
    },
    dropBrowser: (appSessionId) => render.dropBrowser(appSessionId),
    engineOf: (appSessionId) => render.browserEngine(appSessionId),
    socketPath: renderSocketOf,
    appEngine: () => front.appEngine(), // P5 O17 M9b: the attached app, a tab engine of its agent tabs
    post: (engine, request) => front.postEngine(engine, 'browserEngine.request', request),
    routeChanged: (appSessionId) => cua?.routeChanged(appSessionId),
    log,
  });
  // What the routes and the browser entry read may have changed: the routes first (`between`, after their epochs are
  // minted and before any teardown), then each tracked session's capabilities
  const browserInputs = (between?: () => void) => {
    route.inputsChanged(between);
    sessionCapabilities.refresh();
  };
  // host.browserIdle (D20): the session's headless tabs dropped when it holds browser work, else ignored
  const browserIdle = (payload: unknown) => {
    const appSessionId = (payload as { appSessionId?: unknown } | null)?.appSessionId;
    if (typeof appSessionId === 'string') route.browserIdle(appSessionId as AppSessionId, browserWork.held().includes(appSessionId as AppSessionId));
  };

  // --- the cua sockets and the session capabilities (P5 O5 M5; cua-socket.ts, session-capabilities.ts) -----------------
  const cuaDir = cuaSocketDir(profileDir, options.tmp ?? tmpdir());
  let cua: CuaSockets | null = null; // made at step (6), with the other sockets
  const launchedHere = new Set<AppSessionId>(); // told to a launch: kept past its engine's exit (its next launch names it)
  const askedAbout = new Set<AppSessionId>(); // a client asked for its capabilities: followed past its engine's exit, to its removal
  // P5 O5 M6: on Linux, `mawsd render install` and `uninstall` flip the render entries with nothing else changing, so the
  // cache is watched (one descriptor) while a flip has somewhere to go: a session's capabilities are tracked and a client
  // the bus's events reach (the app, an observer on machine.sock) is ready. It is released at the last of either, and at
  // the exit: nothing runs for it at start, at idle, or for sessions no one is there to hear about
  let cacheWatch: { close(): void } | null = null;
  let tracked = false;
  let eventClients = () => 0; // the front's, once it exists (below)
  let cacheWatchEnded = false;
  const syncCacheWatch = () => {
    const wanted = platform === 'linux' && !cacheWatchEnded && tracked && eventClients() > 0;
    if (wanted && cacheWatch === null) cacheWatch = (options.render?.watchCache ?? watchRenderCache)(options.render?.cacheRoot ?? renderCacheRoot(homedir()), () => sessionCapabilities.refresh());
    if (!wanted && cacheWatch !== null) {
      cacheWatch.close();
      cacheWatch = null;
    }
  };
  const sessionCapabilities = createSessionCapabilities({
    render: () => render.capabilities(),
    browser: (appSessionId) => browserCapability({ machine, appSessionId, path: daemonCuaSocketPath(cuaDir, appSessionId), renderPath: renderSocketOf(appSessionId), tabEngine: cua?.tabEngine() ?? null, headless: browserHeadless() }),
    emit: (appSessionId, capabilities) => void front.bus.emit('session.capabilitiesChanged', { appSessionId, capabilities }),
    tracking: (any) => ((tracked = any), syncCacheWatch()),
  });
  // RW10 G7: what became of the messages a session sent to other machines
  const sessionFates = createSessionFates({
    home: sheetHome,
    async engineOf(appSessionId) {
      const read = await front.dispatch('session.get', { appSessionId: appSessionId as AppSessionId });
      if (!read.ok) throw new HostCommandError(read.error);
      return (read.value as CommandOutput<'session.get'>)?.engineSessionId ?? null;
    },
    emit: (appSessionId) => void front.bus.emit('session.fatesChanged', { appSessionId: appSessionId as AppSessionId }),
    log,
  });
  // The attached app's cua directory, as its machine.client said it (none while no app is attached): the sockets listen
  // or stop; and whatever a session's capabilities read may have changed with it
  const followTabEngine = () => {
    if (stopping !== null) return; // the exit closes the sockets and the clients: no flip to tell
    browserInputs(() => cua?.target(front.browserSocket())); // P5 O17 M5: the routes' epochs minted before the sockets move
    if (startHeld && front.browserSocket() !== null) {
      startHeld = false; // P5 O17 M8: the e2e start hold, released once the handover has moved the routes
      log('[browser] e2e: the held starts released by an app’s attachment');
      releaseStarts();
    }
  };
  const browserSocketFor = (appSessionId: AppSessionId): string | null => {
    const path = cua?.ensure(appSessionId) ?? null;
    if (path === null) return null;
    launchedHere.add(appSessionId);
    sessionCapabilities.track(appSessionId);
    return path;
  };
  // Each raw session.status names the session's engine for the peer check (never the spine's view, so a browser
  // connection loads nothing); one that runs sets up its socket (an engine that outlived a daemon keeps the path it was
  // told, D-16), and an exited one whose socket no launch of this daemon was told gives it up (a trust bootstrap's).
  const engineSeen = (payload: unknown) => {
    const { appSessionId, status } = (payload ?? {}) as { appSessionId?: unknown; status?: { process?: unknown; pid?: unknown } };
    if (cua === null || typeof appSessionId !== 'string' || typeof status !== 'object' || status === null) return;
    const id = appSessionId as AppSessionId;
    const running = status.process !== 'exited';
    const pid = typeof status.pid === 'number' ? status.pid : null;
    // P5 O17 M5: live, or the engine's exit (another pid, or the same pid running another engine: read before the peer
    // check's root moves to it below)
    const replaced = running && pid !== null && cua.incarnationChanged(id, pid);
    route.statusSeen(id, { process: String(status.process), pid, replaced });
    if (running && cua.ensure(id) !== null) sessionCapabilities.track(id);
    // P5 O17 M5 (§B): a running reading with no pid (an adoption's first, after an engine-host restart) names no new
    // engine, so the peer check's root stays and what was checked against it (relayed, cold and spliced) goes on; the
    // next pid is compared with it
    if (!running || pid !== null) cua.engineProcess(id, running ? pid : null);
    if (!running && !launchedHere.has(id)) {
      cua.remove(id);
      route.removed(id); // P5 O17 M5
      if (!askedAbout.has(id)) sessionCapabilities.forget(id); // the panel's scalpel-4#2: an asker hears its next flip
    }
  };
  const sessionRemoved = (appSessionId: AppSessionId) => {
    launchedHere.delete(appSessionId);
    askedAbout.delete(appSessionId);
    route.removed(appSessionId); // P5 O17 M5: its headless tabs dropped
    cua?.remove(appSessionId);
    sessionCapabilities.forget(appSessionId);
  };

  // --- the viewers' feed (P5 O17 M6; browser-feed.ts, a deferred chunk): DaemonServices.browser --------------------------
  // The inventory and its changes are the route's cache, read with nothing loaded; the first open loads the feed, which
  // then hears the engines' frames and ends through the front (none is taken before: no subscription exists)
  let feed: BrowserFeedService | null = null;
  let feedLoading: Promise<BrowserFeedService> | null = null;
  const ensureFeed = (): Promise<BrowserFeedService> => {
    if (feed) return Promise.resolve(feed);
    const refused = deferredLoadRefused(); // P5 O2 (the bundle swap, above)
    if (refused !== null) return Promise.reject(new BrowserRefused('unavailable', refused));
    feedLoading ??= import('./browser-feed').then(
      (chunk) => {
        feed = chunk.createBrowserFeed({ machine, route, post: (engine, request) => front.postEngine(engine, 'browserEngine.request', request), log });
        log('[browser] the viewers’ feed loaded at its first open');
        return feed;
      },
      (error: unknown) => {
        feedLoading = null; // the next open tries again
        throw new BrowserRefused('unavailable', `the agent's browser feed could not load on ${machine}: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
    return feedLoading;
  };
  const browserFeed: BrowserFeed = {
    inventory: (appSessionId) => route.inventory(appSessionId),
    watchInventory: (appSessionId, changed) => route.watchInventory(appSessionId, changed),
    open: (input, sink) => ensureFeed().then((loaded) => loaded.open(input, sink)),
  };

  // --- the services front (P5 O3-D M2, M4; front.ts): machine.sock's commands, events, streams and client port --------
  let engineAppPid: number | null = null; // the app welcomed on engine-host.sock: the port's requests with no client go to its machine.sock connection
  let retellHandover = (): void => {}; // #473: the handover's tell, from its start below
  const front = createServicesFront({
    spine,
    work: (name) => idle.work(`machine.sock ${name}`), // P5 Decision Log 273
    // A restarting host has no welcome yet. The front still won't wake a parked one.
    opens: () => engineHostOffers(ENGINE_OPENING_CAPABILITY),
    firsts: () => engineHostOffers(ENGINE_FIRST_ANSWER_CAPABILITY),
    hosts: { forward: clientEngine.forward, onRaw: hosts.onRaw, onStreaming: hosts.onStreaming, parked: hosts.parked }, // P5 O5: forward through the park's guard
    intercept: (request) => interceptEngine(request),
    daemon: daemonCommand,
    identity: () => {
      const name = machineName(env, hostname());
      return { ref, name, project: machineProject(ref, name, enrollment()) };
    },
    isApp: (appPid) => engineAppPid !== null && engineRelay.attachedApp() && appPid === engineAppPid,
    readiness: () => (presenceChanged(), syncCacheWatch(), retellHandover()), // P5 O5 M6: the cache's watch follows the event clients too; #473: the handover under way, to a client that just said ready
    beforeSpineCommand: wakeForDiscovery,
    // P5 O5 M4: a render client hears the engine-host link's loss count at its ready, before any work (and at each loss,
    // onState above), so its dashboard exports capture again once across an engine host's restart
    render: { ...render.front, clientReady: (engine) => (front.postRender('render.hostGeneration', { generation: renderGeneration }), render.front.clientReady(engine)) },
    // P5 O5 M5: a session asked about is followed from then on, so the asker hears its next flip (forgotten at its removal);
    // the answer is what the next flip compares against (the panel's scalpel-4#3: `ask` posts it first when it changed)
    capabilities: (appSessionId) => (askedAbout.add(appSessionId), sessionCapabilities.ask(appSessionId)),
    fates: sessionFates, // RW10 G7
    browserChanged: followTabEngine, // P5 O5 M5
    // P5 O17 M3, M5: the route's selected engine connection and its period; the render seam's answers; the route's cache
    browser: {
      work: browserWork,
      selected: (appSessionId) => route.selection(appSessionId),
      answer: (engine, input) => (feed?.answer(engine, input) ?? false) || route.answer(engine, input) || render.browserAnswer(engine, input), // P5 O17 M6: the feed's requests first; M9b: then the route's asks of the app
      state: (engine, input) => route.state(engine, input),
      workChanged: () => render.browserWorkChanged(),
      frame: (engine, input) => feed?.frame(engine, input) ?? false, // P5 O17 M6
      ended: (engine, input) => feed?.ended(engine, input) ?? false,
      gone: (engine) => (feed?.gone(engine), route.engineGone(engine)), // P5 O17 M9b: the route's asks too
    },
    log,
  });
  eventClients = () => front.eventClients(); // P5 O5 M6: the cache's watch reads them from here on
  front.events((name, payload) => each(eventListeners, 'machine', { name, payload })); // the endpoint's owner `machine`
  // P5 O5 M5: a removed session's cua socket goes with it
  front.events((name, payload) => {
    if (name === 'session.changed') {
      const { record } = payload as EventPayload<'session.changed'>;
      sessionFates.moved(record.appId, record.engineSessionId); // RW10 G7
    }
    if (name === 'session.removed') sessionRemoved((payload as { appSessionId: AppSessionId }).appSessionId);
  });
  // P5 O16 M3c fix wave 2 (D63): the engine host's update under way, told to machine.sock's clients (engine-handover-event.ts)
  const engineHandover = tellEngineHandover({ hosts, emit: (payload) => front.bus.emit('daemon.engineHandover', payload) });
  retellHandover = () => engineHandover.retell();

  // --- the artifact endpoint (P5 O5 M2; artifacts-endpoint.ts): resolved through the engine host, never the spine -------
  const artifacts = createArtifactsEndpoint({
    content: async (input) => {
      const answer = await clientEngine.forward('engine-host', { name: 'artifacts.content', input });
      return (answer.ok ? { ok: true, value: answer.value } : { ok: false, error: answer.error }) as CommandResult<'artifacts.content'>;
    },
    load: () => {
      const refused = deferredLoadRefused(); // P5 O2 (the bundle swap, above)
      return refused === null ? loadEndpointChunk() : Promise.reject(new Error(refused));
    },
    log: (line) => log(`[artifacts] ${line}`),
    work: () => idle.work('artifacts'), // P5 Decision Log 273
  });

  // --- the endpoint seam -----------------------------------------------------------------------------------------------
  // P5 Decision Log 273: the clocks told every hold (the exit's guard) and the operations among them (the collection's)
  const tellHolds = (reason: string) => clocks.holds(holds.size, [...holds.values()].filter((hold) => !hold.standing).length, `hold ${reason}`);
  let nextHold = 0;
  const endpointChannels = new Map<number, EndpointChannel>();
  const endpointNeeds = new Map<number, () => void>(); // P5 O7 M5b: each open channel's park need, released at its end
  // RW11 H1: what this machine's parts are, which the endpoint says to another machine. Made here, after the hosts it follows
  if (platform === 'darwin' || platform === 'linux') {
    machineParts = createMachineParts({
      platform,
      profileDir,
      build: options.build,
      env,
      hosts,
      shell,
      baseUrl: (given) => effectiveBaseUrl({ env: given, cwd: null, platform, systemRoot: options.routeResolution?.systemRoot }),
      log: (line) => log(`[parts] ${line}`),
      ...options.machineParts,
    });
  }
  const services: DaemonServices = {
    machine: { ref, profileDir, stateDir: paths.endpoint, kind },
    async dispatch(host, name, input, client?: ClientRef, reader?: Reader) {
      const refused = (why: string): HostResponse => ({ t: 'res', id: 'endpoint', ok: false, error: ipcError('internal', why) });
      // P5 O3-D M4: the front's table, as a machine.sock client's request (the spine loaded for a spine command), the
      // endpoint's ref for its device the asking client (the client port answers it noClient until O7 M5)
      // (P5 O8 M6a: with the reader it names, for the front to write into the context)
      if (host === 'machine') return { t: 'res', id: 'endpoint', ...(await front.dispatch(name, input, client, reader)) } as HostResponse;
      // P5 O7 M3: `pty.op`'s inner name and args are read by the same rules as a bare command's (belt and braces: the pty
      // host's own rule for its ledger is the authority)
      const ptyOp = host === 'pty-host' && name === 'pty.op' && isRecord(input) ? input : null;
      const ptyName = ptyOp === null ? name : ptyOp.name;
      if (host === 'pty-host' && (ptyName === 'pty.ack' || ptyName === 'pty.checkpoint')) return refused(`${String(ptyName)} through the endpoint: the credit is the app's or the daemon's`);
      if (host === 'engine-host' && name === 'host.interest') return refused('a remote viewer’s interest arrives through interest.report');
      if (host === 'engine-host' && name === 'host.stopAll') return stopAll({ input, ...(client && { client: client.id }) });
      if (host === 'engine-host' && name === 'host.exitWhenIdle') return exitWhenIdle({ input, ...(client && { client: client.id }) });
      // a remote viewer never holds a pty's output credit: every attach through the seam reads without taking it
      const sent =
        host === 'pty-host' && name === 'pty.attach' ? { ...(input as object), credit: false }
        : ptyOp !== null && ptyName === 'pty.attach' && isRecord(ptyOp.input) ? { ...ptyOp, input: { ...ptyOp.input, credit: false } }
        : input;
      // P5 O3-D M5a (D44(3), D47): under claimSpine, an intercepted name (a phone's claimed `host.op` of one included)
      // goes through the spine's intercept, the spine loaded for it, so its rewind is noted with the spine cold; one the
      // spine cannot take goes on raw, as every one does with claimSpine off
      if (host === 'engine-host' && claimSpine && spineTakes(name, input)) {
        const answered = await front.intercepted(name, input, client);
        if (answered) return { t: 'res', id: 'endpoint', ...answered } as HostResponse;
      }
      // P5 O7 M2: the asker goes as a ref, so the endpoint channel's end reaches the host as its clientGone
      if (host === 'engine-host') return clientEngine.forward(host, { name, input: sent, ...(client && { client }) });
      // the pty host it woke stays up for the request (a spawn), and parks after it if nothing lives and no app is on
      ptyRequests += 1;
      try {
        return await hosts.forward(host, { name, input: sent, ...(client && { client }) });
      } finally {
        ptyRequests -= 1;
        if (ptyRequests === 0) void settleCredit();
      }
    },
    onEvent: (listener) => (eventListeners.add(listener), () => void eventListeners.delete(listener)),
    // A listener hears the state as it stands when it comes (O10 M10: an endpoint loaded at its first command); at start
    // step 7 no app is attached and no link is up, so the endpoint's start hears nothing at once. P5 O3-D M3: whether
    // events are available (the permanent link's streaming, or an app's attachment), above.
    onAttachment: (listener) => {
      attachmentListeners.add(listener);
      if (available) listener(true);
      return () => void attachmentListeners.delete(listener);
    },
    onFrame: (listener) => (frameListeners.add(listener), () => void frameListeners.delete(listener)),
    documents: {
      open(message: DocumentsOpen) {
        if (message.channel < ENDPOINT_CHANNEL_BASE || endpointChannels.has(message.channel)) return false;
        const need = clientEngine.hold(); // P5 O7 M5b: a park need while the channel is open (engine-requests.ts)
        const channel = new EndpointChannel(message.channel, frameListeners, (number, reason) => {
          endpointChannels.delete(number);
          endpointNeeds.delete(number);
          need();
          each(closedListeners, number, reason);
        });
        const { channel: number, artifactId, actor, doc } = message;
        if (!hosts.postDocPort({ t: 'doc', channel: number, artifactId, actor, ...(doc && { doc }) }, channel, 'endpoint')) return (need(), false);
        endpointChannels.set(number, channel);
        endpointNeeds.set(number, need);
        return true;
      },
      close(channel) {
        endpointChannels.get(channel)?.endFromEndpoint();
        endpointChannels.delete(channel);
        endpointNeeds.get(channel)?.();
        endpointNeeds.delete(channel);
      },
      frame(channel, bytes) {
        const open = endpointChannels.get(channel);
        return open !== undefined && upstreamConnected && open.send(bytes);
      },
      onClosed: (listener) => (closedListeners.add(listener), () => void closedListeners.delete(listener)),
    },
    onUpstream: (listener) => {
      upstreamListeners.add(listener);
      if (upstreamConnected) listener({ connected: true, generation });
      return () => void upstreamListeners.delete(listener);
    },
    activity: () => idle.activity('endpoint stream'), // P5 Decision Log 273
    hold(reason, standing = false) {
      const id = ++nextHold;
      holds.set(id, { reason, standing });
      tellHolds(reason);
      return () => {
        if (!holds.delete(id)) return;
        tellHolds(reason);
      };
    },
    interest: {
      report(viewer, sessions) {
        setInterest(`viewer:${viewer}`, [...sessions]);
        void sendInterest();
      },
      drop(viewer) {
        setInterest(`viewer:${viewer}`, null);
        void sendInterest();
      },
    },
    artifacts: { fetch: (request) => artifacts.fetch(request) }, // P5 O5 M2
    browser: browserFeed, // P5 O17 M6
    clientPort: { serve: (ref, target) => front.serveRemote(ref, target) }, // P5 O7 M5c
    engineHostLists: (capability) => hosts.peer('engine-host')?.capabilities.includes(capability) ?? false, // P5 O7 M8
    engineParked: () => hosts.parked('engine-host'),
    engineHostOffers,
    wakeWaited: async (...args) => {
      const root = await spine.ensure('endpoint');
      return root.wakeWaited ? root.wakeWaited(...args) : 'again';
    },
    wakePressed: async (...args) => {
      const root = await spine.ensure('endpoint');
      return root.wakePressed ? root.wakePressed(...args) : { step: 'undelivered', why: 'busy' };
    }, // RW10 G2
    channel: spineChannel(spine, log), // P5 O8 M7b: lane A's to-human entries, to the spine's journal (loaded for one if cold)
    ...(machineParts !== null && { parts: machineParts }),
    renew: createMachineRenew({ profileDir, ptyDir: paths.ptyHost, hosts, builds: { 'engine-host': () => engineIdentity.buildId(), 'pty-host': () => ptyIdentity.buildId() }, pages: () => route.openHere() }), // RW11 H5
    log: (line) => log(`[endpoint] ${line}`),
  };

  // P5 Decision Log 273: the endpoint's dispatches are work until they settle, and its document frames activity
  const untrackedDispatch = services.dispatch.bind(services);
  services.dispatch = (...args) => {
    const end = idle.work(`endpoint ${commandLabel(args[1])}`);
    return untrackedDispatch(...args).finally(end);
  };
  const untrackedFrame = services.documents.frame.bind(services.documents);
  services.documents.frame = (channel, bytes) => (idle.activity('endpoint document frame'), untrackedFrame(channel, bytes));

  // --- (6) the sockets --------------------------------------------------------------------------------------------------
  const servers: Server[] = [];
  let engineClients: SocketClients | null = null;
  let ptyClients: SocketClients | null = null;
  let machineClients: SocketClients | null = null;
  const clientsChanged = () => {
    clocks.relaysBetween(engineRelay.between() || ptyRelay.between());
    // P5 O5 M4: a render client is no client for the clocks (the seam holds the daemon while a request is in flight)
    clocks.clients(Number(engineRelay.attachedApp()) + Number(ptyRelay.attachedApp()) + (machineClients?.count() ?? 0) - front.renderClients());
    followTabEngine(); // P5 O5 M5: the attached app (and with it the tab engine) may have come or gone
  };
  const counts = (host: 'engine-host' | 'pty-host') => () => {
    const welcome = hosts.welcome(host);
    return { liveSessions: welcome?.liveSessions ?? 0, rows: welcome?.rows ?? 0 };
  };
  try {
    if (paths.socketDir !== dir) makePrivateDirectory(paths.socketDir);
    // P5 O5 M5: the cua sockets' directory (in the fallback directory when its own paths would not fit), and the peer
    // check's addon from the app's Resources as the app loads it (process.resourcesPath is Electron's, absent here),
    // loaded at the first session's socket, never at start: an idle mawsd holds no native addon (acceptance 14)
    const appPath = join(dirname(options.modules.self), '..', '..');
    const loadAddon = options.cua?.loadAddon ?? (() => loadPeerAddon(peerAddonPath({ packaged, resourcesPath: dirname(appPath), appRoot: appPath })));
    cua = createCuaSockets({
      activity: () => idle.activity('cua'), // P5 Decision Log 273
      dir: cuaDir,
      loadAddon: () => {
        const addon = loadAddon();
        if (addon === null) log(platform === 'darwin' ? '[cua] the peer identity addon did not load: every cua connection will be refused (run scripts/build-peer-auth.sh)' : '[cua] no peer identity addon on this platform: the uid is the cua sockets\' boundary');
        else log('[cua] the peer identity addon loaded');
        // P5 O17 M5: on darwin, whether the headless browser is usable. The routes read it before the socket that loads it
        // decides whether to listen (the load is the first socket's, before it is kept, so no socket is told of the move):
        // with no app a failed load is `none` at once, and the socket never listens, so cua's connect is refused at once
        peerAddonLoad = addon === null ? 'failed' : 'loaded';
        browserInputs();
        return addon;
      },
      uidBoundary: platform !== 'darwin',
      log,
      // P5 O17 M5: with no app, a session's route (browser-route.ts): the broker cold, the render host's socket headless
      cold: { machine, version: options.build.version, reading: (id) => route.reading(id), live: (id) => route.live(id), ensureBrowser: (demand) => route.ensureBrowser(demand), target: (id) => route.target(id), ...(startHold !== null && { brokerLimits: { startMs: E2E_HELD_START_MS } }) },
      onChange: () => sessionCapabilities.refresh(),
      ...(options.cua?.relayConnectWaitMs !== undefined && { relayConnectWaitMs: options.cua.relayConnectWaitMs }),
    });
    const engineServer = createServer({ allowHalfOpen: true }); // the drain writes on after an app's side has ended
    engineClients = serveSocketClients(engineServer, {
      runtime: engineRelay,
      badToken: 'close',
      admitHello: (peer, appPid) => engineRelay.admit(peer, appPid),
      onClientEnd: () => engineRelay.ended(),
      onClient: (connected, peer, appPid) => {
        engineAppPid = connected ? (appPid ?? null) : null;
        presenceChanged(); // its machine.sock connection may be ready already
        announced(connected, peer, appPid);
        followTabEngine(); // P5 O5 M5: the app the front names as attached is this pid's
      },
      identity: () => identity,
      counts: counts('engine-host'),
      token: () => token,
      onExit: (when, from) => engineRelay.exit(when, from),
      log: (line) => log(`engine-host.sock: ${line}`),
      onActivity: () => idle.activity('engine-host.sock'), // P5 Decision Log 273
    });
    engineRelay.bind(engineClients);
    const ptyServer = createServer();
    ptyClients = serveSocketClients(ptyServer, {
      runtime: ptyRelay,
      badToken: 'close',
      admitHello: (peer, appPid) => ptyRelay.admit(peer, appPid),
      identity: () => identity,
      counts: counts('pty-host'),
      token: () => token,
      onExit: (when, from) => ptyRelay.exit(when, from),
      onClient: announced,
      log: (line) => log(`pty-host.sock: ${line}`),
      onActivity: () => idle.activity('pty-host.sock'), // P5 Decision Log 273
    });
    ptyRelay.bind(ptyClients);
    const machineServer = createServer();
    machineClients = serveSocketClients(machineServer, {
      many: { runtimeFor: (client) => front.runtimeFor(client) },
      badToken: 'close',
      identity: () => identity,
      counts: () => ({ liveSessions: 0, rows: 0 }),
      token: () => token,
      onExit: (when, from) => {
        if (when === 'idle') return log('exit idle on machine.sock ignored');
        if (from?.own) return log('machine.sock: exit now on a connection mawsd refused itself: ignored, since an app it refused does not stop it'); // P5 O4 M2
        log('exit now on machine.sock: restarting');
        void stop('exit', EXIT_RESTART);
      },
      onClient: (connected, peer, appPid) => {
        announced(connected, peer, appPid);
        clientsChanged();
      },
      // P5 O4 M2 (D11): an app's hello with no machine.connectors is refused here too, so its mirror never loads
      admitHello: async (peer, appPid) => {
        const own = refuseConnectorless('machine.sock', peer, appPid);
        return own ? { kind: 'refuse', line: own, own: true } : { kind: 'welcome', identity, counts: { liveSessions: 0, rows: 0 } };
      },
      log: (line) => log(`machine.sock: ${line}`),
      onActivity: () => idle.activity('machine.sock'), // P5 Decision Log 273
    });
    for (const [server, path] of [
      [engineServer, paths.sockets['engine-host']],
      [ptyServer, paths.sockets['pty-host']],
      [machineServer, paths.sockets.machine],
      [artifacts.server, paths.artifactsSocket], // P5 O5 M2
    ] as const) {
      clearSocketPath(path); // a dead mawsd's socket goes; anything else at the path is refused in place
      await listen(server, path);
      fs.chmodSync(path, 0o600);
      server.on('error', (error) => log(`${path}: ${error.message}`)); // an accept failure must not become fatal
      servers.push(server);
      log(`listening on ${path}`);
    }
  } catch (error) {
    log(`fatal: cannot listen: ${error instanceof Error ? error.message : String(error)}`);
    for (const server of servers) server.close();
    releaseLock();
    options.exit(1);
    return null;
  }

  function stop(reason: string, code = 0): Promise<void> {
    stopping ??= (async () => {
      log(`exiting (${reason})`);
      for (const server of servers) server.close(); // no new client
      await sheetPage.stop(); // the question sheet's C4: its listeners and connections, bounded (STOP_MS), before the endpoint's
      machineParts?.stop();
      heldWatch?.stop(); // MAWS #974
      undeliveredWatch?.stop();
      sessionFates.stop(); // RW10 G7
      clocks.stop();
      idle.stop(); // nothing collects through the bounded exit, an entry the last evaluation queued included
      if (endpoint) {
        await Promise.race([endpoint.stop().catch((error: unknown) => log(`the endpoint's stop failed: ${error instanceof Error ? error.message : String(error)}`)), sleep(ENDPOINT_STOP_MS)]);
      }
      await render.stop(); // P5 O5 M4: its refusals over the engine-host link, which the spine's stop ends; then its host ended (bounded)
      await spine.stop(); // a loaded spine's work settled, the engine link drained into it (endLink), its parts stopped (bounded: the exit ends what is left)
      for (const clients of [engineClients, ptyClients, machineClients]) clients?.closeClient();
      artifacts.close(); // P5 O5 M2: its connections, a page's load in flight included
      cua?.close(); // P5 O5 M5: every session's socket, its relayed connections with it
      cacheWatchEnded = true; // P5 O5 M6
      syncCacheWatch();
      engineHandover.stop(); // P5 O16 M3c fix wave 2
      front.close();
      const drained = hosts.stop(); // both hosts keep running: mawsd never stops a session (nothing left to drain once the spine ended the link)
      if (drained) await Promise.race([drained, sleep(CLOSE_GRACE_MS + 250)]);
      if (code !== 1 && lockNamesMe()) {
        for (const path of [...Object.values(paths.sockets), paths.artifactsSocket]) unlinkQuietly(path);
        if (paths.socketDir !== dir) rmdirQuietly(paths.socketDir);
        unlinkQuietly(join(dir, DAEMON_FILES.lock));
      }
      log(`exited (${reason}, code ${code})`);
      options.exit(code);
    })();
    return stopping;
  }

  // (7) the endpoint, as soon as the sockets are up; (8) hosts already running, adopted with no spawn
  void hosts.start();
  if (endpoint) {
    try {
      await endpoint.start(services);
    } catch (error) {
      log(`the endpoint module failed to start: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const [engineAdopted, ptyAdopted] = await Promise.all([hosts.adopt('engine-host'), hosts.adopt('pty-host')]);
  log(`serving; engine host ${engineAdopted ? 'adopted' : 'parked'}, pty host ${ptyAdopted ? 'adopted' : 'parked'}`);
  clocks.served(); // its quiet is told from here: no client yet is its first entry, with the start's garbage behind it
  sheetPage.start(); // the question sheet's C4: in the background, so nothing of it delays the start (T6)
  // The login shell, slow to answer, names another sminos home, engine config folder or switch than this daemon and its
  // spine opened: started over, since watches, files and registrations stand on them. The hosts, and so every session and
  // terminal, keep running, and the answer is remembered, so the next daemon opens the right ones at once.
  shell.onMoved(() => void stop('the login shell names other folders or switches', EXIT_RESTART));

  return {
    paths, ref, hosts, services, projects, status, stop, render: { exportForLibrary: (input) => render.exportForLibrary(input) },
    e2eBrowser: () => ({ broker: cua?.broker() ?? null, sockets: cua?.inspect() ?? {}, holds: browserWork.held() }),
    sheetPage,
  };
}

// An endpoint document channel's end, as main's relay holds a window's port (doc-relay.ts's RelayPort).
class EndpointChannel implements RelayPort {
  private readonly messageListeners: ((event: { data: unknown }) => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];
  private reason: 'host' | 'reset' | 'upstream' = 'host';
  private closed = false;

  constructor(
    private readonly channel: number,
    private readonly frames: Set<FrameListener>,
    private readonly ended: (channel: number, reason: 'host' | 'reset' | 'upstream') => void,
  ) {}

  // a frame from the host, to the endpoint
  postMessage(message: unknown): void {
    if (this.closed || !(message instanceof Uint8Array)) return;
    for (const listener of [...this.frames]) listener({ owner: 'engine-host', channel: this.channel, bytes: message });
  }

  on(event: 'message' | 'close', listener: ((event: { data: unknown }) => void) | (() => void)): this {
    if (event === 'message') this.messageListeners.push(listener as (event: { data: unknown }) => void);
    else this.closeListeners.push(listener as () => void);
    return this;
  }

  start(): void {}

  closedBy(reason: 'host' | 'reset' | 'upstream'): void {
    this.reason = reason;
  }

  // the relay ended it (the host's documents.closed, or the link's end)
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ended(this.channel, this.reason);
  }

  // a frame from the endpoint, to the host
  send(bytes: Uint8Array): boolean {
    if (this.closed) return false;
    for (const listener of this.messageListeners) listener({ data: bytes });
    return true;
  }

  // the endpoint closed it: the relay sends documents.close
  endFromEndpoint(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) listener();
  }
}

// A directory mawsd creates, or corrects to 0700, and never reads inside (the endpoint's). A symlink, a non-directory or
// another uid's directory is refused.
function privateOrCorrected(path: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    fs.mkdirSync(path, { mode: 0o700 });
    return;
  }
  if (stat.isSymbolicLink()) throw new PrivatePathError(path, 'symlink', 'is a symlink');
  if (!stat.isDirectory()) throw new PrivatePathError(path, 'not_directory', 'is not a directory');
  const uid = process.getuid?.();
  if (uid !== undefined && stat.uid !== uid) throw new PrivatePathError(path, 'owner', `is owned by uid ${stat.uid}, not this process's ${uid}`);
  if ((stat.mode & 0o077) !== 0) fs.chmodSync(path, 0o700);
}

// The exclusion stays on the directory once set, and reading it back takes a process, so a file inside records it: by the
// directory's inode, since a copied profile brings the file and not always the exclusion.
async function excludeFromBackups(dir: string, exclude: NonNullable<DaemonOptions['excludeFromBackup']>, log: (line: string) => void): Promise<void> {
  try {
    const record = join(dir, DAEMON_FILES.excluded);
    const directory = String(fs.statSync(dir).ino);
    if (fs.existsSync(record) && fs.readFileSync(record, 'utf8') === directory) return;
    if (!(await exclude(dir))) return;
    fs.writeFileSync(record, directory, { mode: 0o600 });
    log(`excluded ${dir} from Time Machine`);
  } catch (error) {
    log(`could not exclude ${dir} from Time Machine: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function realpathOr(path: string): string {
  try {
    return fs.realpathSync(path);
  } catch {
    return path;
  }
}

function positiveInteger(value: string | undefined): number | null {
  const parsed = value === undefined ? NaN : Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

// A host's start, as its lock recorded it, when the lock names `pid`; otherwise its process's start as `ps` reads it, the
// same at each welcome (a client keys the process by pid and start), now only when `ps` knows no such process.
// MAWS #974 (engine-host/spawner.ts ENGINE_HOST_IDLE_RELEASE_ENV): a private daemon exits once its hosts park, and nothing
// then watches sminos's held listing, so its engine host runs no idle release. The e2e harness's daemons, all private and
// all run from a checkout's build, stand in for the unit's; MAWS_E2E alone is no such fact (an installed app's daemon can
// inherit it from the shell that opened it), so a packaged build never takes the exception.
export function engineHostIdleReleaseOff(daemon: { kind: DaemonOptions['kind']; env: Readonly<Record<string, string | undefined>>; packaged: boolean }): boolean {
  return daemon.kind === 'private' && !(daemon.env.MAWS_E2E === '1' && !daemon.packaged);
}

export function lockStartedAt(dir: string, pid: number): string {
  const lock = readLock(dir);
  return lock?.pid === pid ? lock.startedAt : (procStartOf(pid) ?? new Date().toISOString());
}

function safely(read: () => unknown, log: (line: string) => void): unknown {
  try {
    return read();
  } catch (error) {
    log(`the endpoint's status failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value); // P5 O7 M3

function unlinkQuietly(path: string): void {
  try {
    fs.unlinkSync(path);
  } catch {
    // already gone
  }
}

function rmdirQuietly(path: string): void {
  try {
    fs.rmdirSync(path);
  } catch {
    // not empty, or already gone
  }
}

// Whether `pid` can have written what was written at `writtenMs` (`ps`'s start, whole seconds UTC, read as procStartOf
// reads it)
function startedBy(pid: number, writtenMs: number): boolean {
  return couldHaveWritten(procStartOf(pid), writtenMs);
}

// A process of start `start` (procStartOf's line) against what was written at `writtenMs`: only a start known to come
// after it rules the process out; an unknown one (ps failed, or its line does not parse) does not, so a live pid named
// by the lock holds the signal.
export function couldHaveWritten(start: string | null, writtenMs: number): boolean {
  const startMs = start === null ? NaN : Date.parse(`${start} UTC`);
  return !Number.isFinite(startMs) || startMs <= writtenMs;
}

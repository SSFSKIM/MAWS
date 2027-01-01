// The host supervisor (charter §4.1; §12 C1 *Utility processes, build and start*), the core shared by main and (P5 O2)
// `mawsd`. It reaches each host once, speaks the host protocol to it, restarts a host that dies unexpectedly, and
// answers for a host's state itself, so a crashed host still reports. Hosts are process-scoped: nothing here knows
// about windows or pages, so a renderer reload never touches them.
// E10: a host's spec names its transport. `utility` is an Electron utility process, which only main can launch (its
// `launchUtility`, src/main/hosts/supervisor.ts); `detached` reaches a host that outlives its client, over a Unix
// socket (detached-transport.ts). Both say the host protocol's `ready` line after the host's resync (if one is
// registered), and hold requests made while the host is starting or restarting until it is ready.
// P5 O1 M5: a `machine` host is reached the same way, and a request for a `machine`-owned command carries its asker's
// client id; each link relays, once per client it carried, that client's end (`clientGone`, @shared/host/client-refs).
// P5 O1 M6 (OX1): a detached host may be another build of the wire's major, so what a host sends is read tolerantly
// (@shared/ipc/tolerant): the envelope, each output and each event lose the object keys this build does not know, logged
// once per message and path, and an event this build does not know is dropped with one line per name. What reaches the
// renderer has then passed this build's schemas. The supervisor keeps what each welcome said of its peer (`peer`).
//
// P5 O2 M3 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): this core imports no Electron, so a plain Node process
// (`mawsd`) runs it; main injects its Electron facts (`launchUtility`, `userData`, `packaged`). What a relay needs:
// - `readyBy: 'external'`: the ready line waits for `sayReady(owner)` (the relay's own client's ready), not a resync;
// - `recycle(owner)`: a draining close of the served connection (every line the host wrote before it saw the end still
//   arrives), then a fresh connection at once, with no backoff and no crash count;
// - `onDemand`: a deliberate exit parks the host (internal: its HostState stays `restarting`) until `wake(owner)` or the
//   next dispatch; such a host is parked from `start()` on, and `adopt(owner)` connects to one already running with no
//   spawn;
// - `forward(owner, request)` and `onRaw(owner, listener)`: requests, answers and events as received, unvalidated, so a
//   field this build does not know passes through.
// A detached pty host that crashed (its welcomed pid gone) takes its ptys with it, so the supervisor says `pty.exit` for
// each, as the utility path does; a quiet loss (the pid lives, the link closed) says nothing, since the shells live on.
//
// P5 O2 M5: what `mawsd`'s relay reflects and takes back: the served welcome's facts (`welcome`), an exit-when-idle it
// asked and takes back by command (`disarmExit`), the loss to another client told apart (`onReplaced`), a park told
// (`onParked`, since it is no HostState transition), and a document channel's end with its reason (doc-relay.ts's
// `closedBy`).
import { HOST_GONE, ipcError } from '../ipc/errors';
import type { ClientRef } from '../ipc/client'; // P5 O1 M5
import { HostToMainSchema, type HostDoc, type HostMessage, type HostResponse } from '../ipc/host-protocol';
import { REGISTRY, type WireRegistry } from '../ipc/registry'; // P5 O1 M5
import type { CommandName, CommandResult, EventName, EventPayload, HostState, PtyId } from '../ipc/schema';
import type { Owner } from '../ipc/schema/common';
import type { HostStatus, SupervisorStatus } from '../ipc/schema/host'; // E10; P5 O16 M3c fix wave 1: SupervisorStatus
import { readTolerant, tolerantLog } from '../ipc/tolerant'; // P5 O1 M6
import { codecOf } from '../ipc/validate';
import type { WirePeer } from '../ipc/wire'; // P5 O1 M6
import { clientGoneRelay, type ClientGoneRelay } from './client-refs'; // P5 O1 M5
import { createDetachedTransport, HANDOVER_GRACE_MS, refusedOn, type DetachedEvents, type DetachedTransport, type DetachedTransportOptions, type ExitInfo, type HandoverAnswer, type HostLink, type Proc, type Welcomed } from './detached-transport'; // E10
import { engineRoom } from './engine-room';
import { MainDocRelay, type RelayPort } from './doc-relay'; // P3-A M5
import { CompletionRoutes, pidOfStartedAtKey, startedAtKey, startedAtOfKey, type CompletionRoute, type StartedAtKey } from './completion-routes'; // P5 O16 M3b fix wave 3
import { DocumentsClosedSchema, ENGINE_SPACES_CAPABILITY, HOLDER_CAPABILITY, MACHINE_SPINE_CAPABILITY, PEER_CAPABILITIES, SOCKET_PROTOCOL_V2, type ServerRefuse } from './socket-protocol'; // P3-A M5

// The hosts a client reaches, and how a command is sent to one (main's router re-exports both).
export type HostOwner = Exclude<Owner, 'main'>;
export type HostDispatch = (owner: HostOwner, name: string, input: unknown, client?: ClientRef) => Promise<CommandResult<CommandName>>;

export interface HostSpec {
  modulePath: string; // the bundled entry, from electron-vite's `?modulePath` import
  serviceName: string; // the name `app.getAppMetrics()` reports for the process
  transport?: 'utility' | 'detached'; // E10: `utility` unless said otherwise
  // P5 O2 M3 start
  readyBy?: 'resync' | 'external'; // `resync` unless said otherwise; `external`: the ready line waits for sayReady
  onDemand?: boolean; // parked until woken (above)
  detached?: Partial<Omit<DetachedTransportOptions, 'modulePath'>>; // this host's own transport facts, over the supervisor's
  // P5 O2 M3 end
  // A name's own completion budget in place of REQUEST_TIMEOUT_MS: main's `machine` host gives the daemon's commands that
  // run longer (a take-over's stop and wait, an acquisition's launch) what they had in main (the panel's sweep#3)
  requestBudgetsMs?: Readonly<Partial<Record<string, number>>>;
}

// P5 O2 M3: a utility host as main's launcher made it (utilityProcess.fork with a MessageChannelMain): the child,
// main's end of the channel whose other end the launcher handed the child with its hello, and how a document's port is
// handed to the child (P3-A M4).
export interface UtilityChild {
  readonly pid: number | undefined;
  on(event: 'spawn', listener: () => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}

export interface UtilityPort {
  postMessage(message: HostMessage): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}

export interface UtilityLink {
  child: UtilityChild;
  port: UtilityPort;
  postDoc(message: HostDoc, port: RelayPort): void;
}

export interface HostSupervisorOptions {
  hosts: Partial<Record<HostOwner, HostSpec>>; // P5 O1 M5: the hosts this process runs
  emit: <N extends EventName>(name: N, payload: EventPayload<N>) => boolean; // relays host events (main: to the renderer)
  // E10 start
  // The detached transports' facts and seams, under each host's own (HostSpec.detached).
  detached?: Partial<Omit<DetachedTransportOptions, 'modulePath'>>;
  restartBackoffMs?: readonly number[]; // RESTART_BACKOFF_MS unless a test shortens it
  // E10 end
  registry?: WireRegistry; // P5 O1 M5: what outputs and events are read against; REGISTRY unless a test brings its own
  // P5 O2 M3 start: the facts Electron gave the supervisor before it left main
  launchUtility?(spec: HostSpec): UtilityLink; // throws when the fork fails; a process without it runs detached hosts only
  userData(): string; // the profile's directory, read at each detached attempt
  packaged(): boolean;
  // P5 O2 M3 end
  onReplaced?(owner: HostOwner): void; // P5 O2 M5: another client took a detached host (it is crashed for good)
  onParked?(owner: HostOwner, parked: boolean): void; // P5 O2 M5: an on-demand host parked, or left its park
  // #473: on the daemon shape, the relay's verdict on a relayed host's exit. Main's own look at a gone process it heard no
  // handover mark for comes ahead of `mawsd`'s, whose drain dropped main's link before the host could say it handed over;
  // so while `mawsd` reported a drain, the verdict waits for its end report on that incarnation (true: handed over;
  // false: it crashed mid-drain). Null: nothing to wait for (no drain reported), the verdict now; a promise that
  // answers null (no report within its bound) is today's verdict, a crash.
  relayedVerdict?(owner: HostOwner, incarnation: StartedAtKey): Promise<boolean | null> | null;
}

// E10: what main pulls from a host between its connect and its `ready` line (X13: the host emits nothing before it).
// The host is `ready` while it runs. The signal aborts when the host leaves that connection (reason `transition`) or at
// RESYNC_BOUND_MS (reason `bound`), and the ready line goes without waiting for the resync either way; once it has
// aborted, the dispatch answers `host_unavailable` at once, so no request of a cancelled resync is held for the next
// connection.
export type ResyncCancel = 'transition' | 'bound';
export type HostResync = (dispatch: HostDispatch, signal: AbortSignal) => Promise<void>;

// E10 Task 2.3b: what main knows of a host beyond its HostState, for `host.status` (main's status.ts). They change only
// with a transition, so `onState` announces them.
export interface HostFacts {
  transport: 'utility' | 'detached';
  reason: HostStatus['reason']; // why `crashed`, when main knows: an incompatible supervisor runs sessions, or a held lock
  refused: 'wire' | 'protocol' | null; // while `incompatible`: what the supervisor's refusal named
  waitingLiveSessions: number | null; // while `incompatible`: the sessions its last refusal said it runs (Task 2.4)
  lastExit: { code: number | null; signal: string | null; at: string } | null; // the last unexpected exit this app run
}

// P5 O16 M3c fix wave 2 (D63): an engine host's update under way, as the host supervisor that asks it knows it:
// `waiting`, a host of another build served until its MAWS tool calls are quiet (its pushed status's count and first
// tool); `draining`, a handover asked (by the update or the owner), from the ask until the old host's exit (its link's
// loss), the count as its last answer or status said. `mawsd` tells it to main (`daemon.engineHandover`); main's own
// transport's is the embedded shape's.
export interface EngineHandoverState {
  state: 'waiting' | 'draining';
  inFlight: number;
  tool?: string;
}

// #473: a drain's end as the supervisor that asked it read the old host's exit (`lost`'s replace verdict, on the
// evidence): its incarnation, and whether it handed its sessions over or crashed mid-drain. `mawsd` tells it to main with
// the `none` that ends `daemon.engineHandover`.
export interface HandoverEnded {
  pid: number;
  startedAt: string;
  handedOver: boolean;
}

export interface HostSupervisor {
  // idempotent: launches once; resolves when each host's first launch is ready or has given up (P5 O2 M3: an on-demand
  // host is parked, settled at once)
  start(): Promise<void>;
  // terminal: kills a utility host (E10: closes a detached engine host's socket with no exit, so its supervisor keeps
  // serving), fails what is pending and held, never restarts; a later start() starts nothing. E11: answers once a
  // detached host's draining close has ended (bounded by the socket port's grace); nothing when nothing drains, so an
  // ordinary quit is not held and keeps Electron's own path (Decision Log 28)
  stop(): Promise<void> | undefined;
  dispatch: HostDispatch;
  snapshot(owner: HostOwner): HostState;
  onState(owner: HostOwner, listener: (state: HostState) => void): () => void;
  // C3 start: main-side subscription to validated host events, beside onState (wave-2 ledger (b)); a listener runs after
  // the event was relayed to the renderer, only for a payload that passed X2. C3's attention service and C4's index use it.
  onEvent<N extends EventName>(name: N, listener: (payload: EventPayload<N>) => void): () => void;
  // C3 end
  // E10 start
  // Registers the resync run between a host's connect and its `ready` line, on every connect (null: ready at once).
  setResync(owner: HostOwner, resync: HostResync | null): void;
  // Once per connection, after the `ready` line was sent (after the resync, if any): the host's events reach main from
  // here, so a command whose effect comes back only as events is dispatched here rather than at the `ready` state.
  onStreaming(owner: HostOwner, listener: () => void): () => void;
  streaming(owner: HostOwner): boolean; // from the `ready` line until the host leaves `ready`
  // Asks a detached host (the engine host's supervisor unless `owner` says otherwise) to exit now, or when it holds
  // nothing live; the close that follows is deliberate (no crash count, a fresh start once it is gone, or (P5 O2 M3) a
  // park for an on-demand host). False when the host is not detached and served.
  exitSupervisor(when: 'now' | 'idle', owner?: HostOwner): boolean;
  // P5 O2 M3: the served detached host is about to be sent a command after which it exits whatever its answer (a
  // forwarded `host.stopAll`): its close is then deliberate. False when nothing is served.
  expectExit(owner: HostOwner): boolean;
  facts(owner: HostOwner): HostFacts;
  // Settings' Stop all and the banners' Restart now (`host.restart`), for the engine host. Detached: `host.stopAll`
  // (stopSessions) or `exit now`, then a fresh supervisor once the old pid is dead, with no crash count; a supervisor
  // that holds the lock and never answers is killed first. Utility: the host's sessions stopped, then it is killed and
  // forked afresh (never engine.shutdown on a host that stays: its admission would stay closed).
  restartSupervisor(options: { stopSessions: boolean }): Promise<CommandResult<'host.restart'>>;
  killHeldSupervisor(): Promise<boolean>; // the lock's process, after a start-time check; false when there is none
  // The quit's stop-all, awaited and bounded by the caller. Detached: from here nothing reconnects or spawns, then
  // `host.stopAll` (the supervisor exits after answering); the HostState keeps its pid for the quit's kill rung.
  // Utility: engine.shutdown, as before.
  stopAllForQuit(graceMs: number): Promise<void>;
  // E10 end
  // P3-A M4 (its Decision Log 13): hands one end of a document's channel to the engine host on its parent port, when it
  // runs as a utility process and is ready; false (nothing posted, the caller still holds the port) otherwise.
  // P3-A M5: a detached host's end is kept by main and relayed over a channel of the supervisor's socket (doc-relay.ts),
  // under `owner` (the asking client's id, `ClientRef.id`), while a connection is served and ready.
  postDocPort(message: HostDoc, port: RelayPort, owner?: string): boolean;
  // P3-A M5: the client ended (its page closed, reloaded or crashed): the channels main relays for it end (a utility
  // host's ports, entangled with the page's directly, end by themselves).
  closeDocPorts(owner: string): void;
  // P5 O1 M6: what the served supervisor's welcome said of it (major, minor, build, capabilities), so a caller can gate a
  // behaviour an older peer lacks; null while none is served, and for a utility host (always this build)
  peer(owner: HostOwner): WirePeer | null;
  // P5 O2 M3 start (above)
  sayReady(owner: HostOwner): void; // an `external` host's ready line, on its served connection (or the next, if none)
  // Resolves once the fresh connection is welcomed (or the host crashed, or the supervisor stopped); `drained` runs when
  // the old connection's draining close has ended (or the socket port's grace ran out), before the reconnect.
  recycle(owner: HostOwner, events?: { drained?(): void }): Promise<void>;
  wake(owner: HostOwner): void; // a parked host launches; one whose exit is still looked at starts again after it
  adopt(owner: HostOwner): Promise<boolean>; // a parked host: one connect, no spawn; false leaves it parked
  parked(owner: HostOwner): boolean;
  refusal(owner: HostOwner): ServerRefuse | null; // while `incompatible`: the refusal's whole line, for a relay to reflect
  // `client`: the asker, by id (a relayed app's, whose end mawsd never learns) or as a ref, whose end the link relays
  // once the request carried it (P5 O7 M2: the endpoint's per-channel ref)
  forward(owner: HostOwner, request: { name: string; input: unknown; client?: string | ClientRef }): Promise<HostResponse>;
  onRaw(owner: HostOwner, listener: (message: { name: string; payload: unknown }) => void): () => void;
  // P5 O2 M3 end
  // P5 O2 M5 start (above)
  welcome(owner: HostOwner): Welcomed | null; // the served detached link's welcome; null while none is served
  // P5 O5 M5: the served detached link's socket descriptor (its peer is the supervisor actually connected); null while
  // none is served
  servedFd(owner: HostOwner): number | null;
  disarmExit(owner: HostOwner): boolean; // the transport's disarmIdle
  expectIdleExit(owner: HostOwner): boolean; // the transport's expectIdleExit: a host.exitWhenIdle {armed: true} it answered
  // P5 O2 M5 end
  // P5 O16 M3b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D40, D56): the served host asked to hand
  // its sessions over. It leaves `ready` first (a draining host is not ready: the spine sees it go, and every request
  // from here is held for the successor), then, once what was sent on its link is answered (HANDOVER_SENT_WAIT_MS at
  // most, so the old host answers it before its freeze), `host.handover {graceMs}`; its close, now or after a deferral, starts
  // the successor that adopts the sessions, never a park. A host that is not served and ready, or does not list
  // `host.holder`, is refused `host_unavailable`; a failed ask reconnects to it (a recycle).
  handover(owner: HostOwner, graceMs: number): Promise<CommandResult<'host.handover'>>;
  // P5 O16 M3b fix wave 2: whether `name` is a completion (DRAIN_REPLIES) whose raising host is gone, so its request is
  // answered `host_unavailable` at once and is no need (mawsd's engine-requests.ts)
  completionGone(owner: HostOwner, name: string, input: unknown): boolean;
  // P5 O16 M3c fix wave 2 (D63): the host's update under way (above), null when none; told at each change. Cleared at the
  // old host's exit (its link's loss), at a successor's welcome, and at a failed ask's recycle.
  handoverState(owner: HostOwner): EngineHandoverState | null;
  onHandover(owner: HostOwner, listener: (state: EngineHandoverState | null, ended?: HandoverEnded) => void): () => void; // #473: `ended` with a drain's end
  // RW11 H5 (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): what a press on another machine's page
  // does to a part, and all of it. Never `restartSupervisor`: that one kills a host that holds the lock without an answer
  // and ends another build's engine host with its sessions; nothing here can do either.
  // - one that hit its crash limit, or gave up, is started, its crashes counted from the beginning;
  // - an engine host that serves is served until its first quiet status, as an update's is, and asked to hand over then, if
  //   `look` still finds that a successor could take its sessions up, then and in the step of the ask;
  // - a pty host that serves is asked to exit, if the look agrees: nothing new reaches it from the look's beginning on
  //   (held, and the next service's to answer), the look's own asks alone. One that doesn't go is let go of after a while
  //   and read as a host that holds the place without an answer; it is given nothing any more. One that refuses this build
  //   is asked on its refused connection, with no look, since nothing can be asked of it: `refusing`, the process its
  //   caller saw there, and no other.
  // Everything else is left as it is, `nothing`: a host that rests or is on its way, one whose place is held without an
  // answer, an engine host that refuses this build. A successor it started itself that never answers is stopped, as at any start.
  renew<O extends keyof RenewLook>(owner: O, look: RenewLook[O], refusing?: Proc | null): Promise<Renewed>;
  renewing(owner: HostOwner): boolean; // from the press until another process serves, the host rests or it gave up
}

export interface RenewLook {
  'engine-host': () => boolean;
  // answered with what is looked at in the step of the exit itself; a rejection leaves the host as it is
  'pty-host': (ask: (name: CommandName, input: unknown) => Promise<CommandResult<CommandName>>) => Promise<() => boolean>;
}
// `older`: it lists no handover. `changed`: the look didn't agree, or the host left under it.
export type Renewed = 'taken' | 'busy' | 'older' | 'changed' | 'nothing';

export const REQUEST_TIMEOUT_MS = 10_000;
// The engine host's commands whose work grows with the store, with their own budgets (HostSpec.requestBudgetsMs) on every
// supervisor whose engine host the index source scans through. `fs.scan` lists every transcript and reads each one the
// index does not hold, after any scan the host is still running: 13.6 s on the owner's 7,750-session store after an
// update (2026-11-03), where earlier measures were 1.4 to 3 s for 3,100 to 5,100 transcripts. Its budget is some 9
// times the worst seen; a scan past it is asked again (src/services/index/source.ts, SCAN_RETRY_MS).
export const ENGINE_HOST_BUDGETS_MS = { 'fs.scan': 120_000, 'customization.look': 30_000 /* RW10 G11: 7 s of its own, after a host that rests has started */, 'customization.apply': 1_920_000 /* RW10 G11: three runs of Claude Code at their ten minutes, and the turn before it */, 'customization.applyConnector': 1_920_000, 'customization.applySettings': 1_920_000, 'customization.applyFiles': 600_000 /* a copy of all that is in a skill's folder there */ } as const satisfies Partial<Record<CommandName, number>>;
// The wait before the 1st, 2nd and 3rd-and-later restart of a host since app start.
export const RESTART_BACKOFF_MS = [500, 2_000, 5_000] as const;
// This many unexpected exits within the window leave a host `crashed` for good.
export const CRASH_LIMIT = 3;
export const CRASH_WINDOW_MS = 60_000;
// E10: past this the `ready` line goes without the resync's answer (the resync logs what it left undone).
export const RESYNC_BOUND_MS = 30_000;
// E10: the grace host.restart's stop-all gives each session (the quit's, as the quit guard asks it)
export const STOP_ALL_GRACE_MS = 5_000;
// P5 O16 M3b: how long a handover waits for the requests sent on the old host's link to be answered before it asks; one
// still unanswered after it is answered by the old host if it can before its exit, else fails `host_unavailable`
export const HANDOVER_SENT_WAIT_MS = 5_000;
// P5 O16 M3b fix wave 1: the requests that settle a MAWS tool call an engine host holds in flight, which a handover's
// drain waits for (show_pane's answer, the capture's, the export's, the dataset refresh's, and the refresh's read of
// what it asks, which only the host that raised it can answer). Fix wave 2: each goes to the host that raised its
// request (`requestId`, recorded from the event that announced it, by the pid of the link it came on): its served link
// or its draining one, whichever it is. Fix wave 3 (completion-routes.ts): held, bound to that process, while it
// reconnects (a recycle, a quiet loss), failed the moment it is known gone and never sent to another; answered
// `host_unavailable` at once when that host is gone, which is no need (nothing is woken, held or launched for it: a
// stale completion has no call left to settle). An allowlist, pinned against the command table
// (test/endpoint/drain-replies.test.ts).
export const DRAIN_REPLIES: ReadonlySet<string> = new Set(['maws.pane.answer', 'maws.artifact.captured', 'maws.artifact.exported', 'maws.artifact.datasetRefreshed', 'artifacts.datasetRefreshRequest']);
const SETUP_ITEMS: ReadonlySet<string> = new Set(['customization.apply', 'customization.applyConnector', 'customization.applyFiles', 'customization.applySettings']);
const HANDOVER_SENT_POLL_MS = 10;
// RW11 H5: how often a host that is to hand over at its next quiet moment is asked whether it has come: it says so by
// itself on a link that carries its events, and an older host's carries none while no app is attached
const RENEW_ASK_MS = 5_000;

interface Pending {
  name: string;
  resolve: (result: CommandResult<CommandName>) => void;
  raw: ((response: HostResponse) => void) | null; // P5 O2 M3: a forwarded request, answered as received
  timer: ReturnType<typeof setTimeout>;
  request: HostMessage; // E10: kept until it is sent: a request made while the host starts is held
  sent: boolean;
  client: ClientRef | null; // P5 O1 M5: the asker a `machine` request names, whose end the link relays once it is sent
  forwardedClient: string | null; // P5 O2 M3: a forwarded request's `client`, kept off a protocol-2 link
  forwardedRef: ClientRef | null; // P5 O7 M2: that client as a ref, whose end the link relays once the request carried it
  issuer: StartedAtKey | null; // P5 O16 M3b fix wave 3: a held completion's raising process (the panel fix: its incarnation, not its pid): sent to that process alone, failed once it is gone (fix wave 3d: a held stop-all's draining pid, likewise)
}

// E10: the port a host is spoken to through, a utility host's channel or the detached transport's socket link.
interface MainPort {
  postMessage(message: HostMessage): void;
  close(): void;
}

interface Host {
  owner: HostOwner;
  spec: HostSpec;
  state: HostState;
  utility: UtilityLink | null; // a utility host's child and channel
  port: MainPort | null;
  // P5 O16 M3b fix wave 1: a handing-over host's old link, from the handover's ask until it closes: the completions of
  // the calls it raised still reach it (DRAIN_REPLIES), and (fix wave 2) a stop-all; every other request is held for the
  // successor. Never the served link (`port`), so nothing reading the served link's socket sees this one.
  draining: MainPort | null;
  // P5 O16 M3b fix waves 2 and 3: which process raised each request a DRAIN_REPLIES name answers, and each process's links
  routes: CompletionRoutes<MainPort>;
  closedPid: StartedAtKey | null; // the process whose link closed last, for the loss that follows (the panel fix: its incarnation)
  pending: Map<string, Pending>;
  exits: number[]; // times of unexpected exits inside the crash window
  restartTimer: ReturnType<typeof setTimeout> | null;
  listeners: Set<(state: HostState) => void>;
  settleFirstLaunch: () => void;
  // PTY host only: the ptys the renderer was told about and not yet told have exited. When the host dies they die
  // with it, and the supervisor is the one left to say so.
  ptys: Set<string>;
  ptysOf: StartedAtKey | null; // RW11 H5: the process they run in
  // E10 start
  resync: HostResync | null;
  resyncing: AbortController | null; // the resync in flight on the current connection
  streaming: boolean; // told `ready` on the current connection
  streamingListeners: Set<() => void>;
  transport: DetachedTransport | null; // a detached host's; null for a utility host
  reason: HostFacts['reason'];
  refused: HostFacts['refused'];
  waitingLiveSessions: HostFacts['waitingLiveSessions'];
  refusal: ServerRefuse | null; // P5 O2 M3: while `incompatible`
  lastExit: HostFacts['lastExit'];
  quitting: boolean; // stopAllForQuit was asked: nothing restarts, nothing more is held
  utilityRestart: Promise<CommandResult<'host.restart'>> | null; // a utility restart under way, until it forks the successor
  // E10 end
  relay: MainDocRelay | null; // P3-A M5: a detached host's document channels
  gone: ClientGoneRelay | null; // P5 O1 M5: the current link's clientGone relay
  peer: WirePeer | null; // P5 O1 M6: the served link's welcome, until it detaches
  welcome: Welcomed | null; // P5 O2 M5: the whole of it
  link: HostLink | null; // P5 O5 M5: the served detached link, until it detaches
  // P5 O2 M3 start
  parked: boolean; // an on-demand host with no launch under way
  wanted: boolean; // woken while it was neither parked nor served (an app's hello waits on it): its next exit doesn't rest it
  readyAsked: boolean; // an external host's sayReady with no connection to say it on yet
  raw: Set<(message: { name: string; payload: unknown }) => void>;
  settled: Set<() => void>; // recycles waiting for the host's next ready or crashed
  // P5 O2 M3 end
  // P5 O16 M3c fix wave 2 (D63): the served host is of another build and hands over: asked at its first quiet status
  updatePending: boolean;
  handover: EngineHandoverState | null; // the update under way (EngineHandoverState)
  drainStopped: MainPort | null; // P5 O16 M3c fix wave 3: the draining link a stop-all was written to (its close is planned)
  drainHears: boolean; // fix wave 3: the draining link carried the host's events (a ready line was said on it)
  relayed: boolean; // fix wave 3: reached through a relay (main's daemon shape), whose handovers are the relay's to ask
  verdictWait: object | null; // #473: a gone relayed host's verdict, waiting for the relay's end report (relayedVerdict)
  drainMet: StartedAtKey | null; // fix wave 3b: the last process met with its drain armed already (its lines logged once); its incarnation, not its pid (the panel fix's merge)
  handoverListeners: Set<(state: EngineHandoverState | null, ended?: HandoverEnded) => void>;
  // RW11 H5 start
  otherBuild: boolean; // the served host's update is pending, whatever a press adds to it
  renewal: { of: StartedAtKey | null } | null; // a press under way, and the process it is about (null: one that is to start)
  room: { of: StartedAtKey; look: () => boolean } | null; // what a handover of that process waits for besides quiet, once a press asked it
  withheld: boolean; // a pty host looked at, or asked to exit: requests wait for whichever serves next
  // RW11 H5 end
}

export function createHostSupervisor(options: HostSupervisorOptions): HostSupervisor {
  const { hosts: specs, emit, detached, restartBackoffMs = RESTART_BACKOFF_MS } = options;
  const registry: WireRegistry = options.registry ?? REGISTRY;
  const { isEventName, readCommandOutput, readEventPayload } = codecOf(registry); // P5 O1 M5; M6: the tolerant readers
  // P5 O1 M6: one line per dropped field, and one per event name this build does not know
  const logDropped = tolerantLog((line) => console.warn(`[hosts] ${line}`));
  const unknownEvents = new Set<string>();
  // P5 O16 M3c fix wave 1: the engine host pids whose last status said their handover completed, heard on whichever link
  // carries the host's events (on the daemon shape, machine.sock); a close of one is that handover's, not a crash. Fix
  // wave 2 (the re-review's item 6): on the evidence (`holder.detached`: the drain settled and every row detached, said
  // before the exit), never on the intent (`draining`), so a host killed mid-drain is a crash. The panel fix (scalpel-4#6):
  // by process incarnation (the status's pid and `startedAt`, as its welcome declared them), so a later process reusing
  // the pid never inherits the mark; dropped once its process is gone (processGone) or another is welcomed (connected)
  // Wave 1 verification: each mark keyed by its owner too, so a welcome clears its own owner's stale marks alone (a pty
  // host's welcome in `mawsd` is no news about the engine host). Only the engine host's status carries `holder`.
  const handedOver = new Map<StartedAtKey, HostOwner>();
  const noteHandover = (status: SupervisorStatus) => {
    const incarnation = startedAtKey(status.pid, status.startedAt);
    if (status.holder?.detached === true) handedOver.set(incarnation, 'engine-host');
    else handedOver.delete(incarnation);
  };
  let utilitySpawns = 0; // the panel fix: a utility host's incarnation, which declares no start of its own
  const hosts: Partial<Record<HostOwner, Host>> = {};
  // P5 O1 M5: for the calls that name a host this process runs
  const hostOf = (owner: HostOwner): Host => {
    const host = hosts[owner];
    if (!host) throw new Error(`no ${owner} host runs in this process`);
    return host;
  };
  for (const [owner, spec] of Object.entries(specs) as [HostOwner, HostSpec][]) {
    // P5 O2 M3: a utility process needs Electron's launcher; a plain Node process can run detached hosts only
    if (spec.transport !== 'detached' && !options.launchUtility) throw new Error(`${owner} asks for a utility process, which this process cannot launch`);
    const host: Host = {
      owner,
      spec,
      state: { state: 'starting', pid: null, restarts: 0, revision: 0 },
      utility: null,
      port: null,
      draining: null,
      routes: new CompletionRoutes(),
      closedPid: null,
      pending: new Map(),
      exits: [],
      restartTimer: null,
      listeners: new Set(),
      settleFirstLaunch: () => {},
      ptys: new Set(),
      ptysOf: null,
      resync: null,
      resyncing: null,
      streaming: false,
      streamingListeners: new Set(),
      transport: null,
      reason: null,
      refused: null,
      waitingLiveSessions: null,
      refusal: null,
      lastExit: null,
      quitting: false,
      utilityRestart: null,
      relay: null, // P3-A M5
      gone: null, // P5 O1 M5
      peer: null, // P5 O1 M6
      welcome: null, // P5 O2 M5
      link: null, // P5 O5 M5
      parked: false, // P5 O2 M3
      wanted: false,
      readyAsked: false,
      raw: new Set(),
      settled: new Set(),
      updatePending: false, // P5 O16 M3c fix wave 2
      handover: null,
      handoverListeners: new Set(),
      drainStopped: null, // P5 O16 M3c fix wave 3
      drainHears: false,
      relayed: false,
      verdictWait: null,
      drainMet: null,
      otherBuild: false, // RW11 H5
      renewal: null,
      room: null,
      withheld: false,
    };
    // E10: a detached host's transport, reporting into the same state, ladder and requests as a utility host's
    if (host.spec.transport === 'detached') {
      const transportOptions: DetachedTransportOptions = {
        userData: options.userData,
        packaged: options.packaged,
        log: (line) => console.log(`[hosts] ${owner}: ${line}`),
        ...detached,
        ...spec.detached, // P5 O2 M3
        modulePath: spec.modulePath,
      };
      host.transport = createDetachedTransport(transportOptions, detachedEvents(host));
      host.relayed = transportOptions.relayed === true; // P5 O16 M3c fix wave 3
      host.relay = new MainDocRelay(); // P3-A M5
    }
    hosts[owner] = host;
  }
  let started: Promise<void> | null = null;
  let stopped = false;
  // C3 start
  const eventListeners = new Map<EventName, Set<(payload: never) => void>>();
  function notifyEvent(name: EventName, payload: unknown): void {
    for (const listener of eventListeners.get(name) ?? []) {
      try {
        (listener as (p: unknown) => void)(payload);
      } catch (error) {
        console.error(`[hosts] a listener for ${name} failed`, error);
      }
    }
  }
  // C3 end
  let nextRequestId = 0;

  function transition(host: Host, next: Omit<HostState, 'revision'>): void {
    cancelResync(host, 'transition'); // E10: the connection it pulled through is gone (or replaced)
    host.streaming = false; // E10
    if (next.state !== 'crashed') clearReason(host); // E10: a reason is a crashed host's
    host.state = { ...next, revision: host.state.revision + 1 };
    if (next.state === 'crashed') failHeld(host, 'is crashed'); // E10: a held request fails only on crashed or stop()
    if (next.state === 'crashed') renewed(host); // RW11 H5
    if (next.state === 'crashed') host.wanted = false; // told so, as a held request is
    for (const listener of host.listeners) listener(host.state);
    if (next.state === 'ready' || next.state === 'crashed') settle(host); // P5 O2 M3: a recycle's end
  }

  // P5 O2 M3: an on-demand host parks or leaves its park (P5 O2 M5: told, since a park is no HostState transition)
  function park(host: Host, parked: boolean): void {
    if (host.parked === parked) return;
    host.parked = parked;
    if (parked) host.wanted = false;
    if (parked) renewed(host); // RW11 H5
    options.onParked?.(host.owner, parked);
  }

  // P5 O2 M3: what waits for the host's next ready or crashed (a recycle)
  function settle(host: Host): void {
    const waiting = [...host.settled];
    host.settled.clear();
    for (const resolve of waiting) resolve();
  }

  // RW11 H5: a press is over: another process serves, the host rests, or it gave up
  function renewed(host: Host): void {
    [host.renewal, host.withheld] = [null, false];
  }

  function launch(host: Host): void {
    park(host, false); // P5 O2 M3
    if (host.transport) return host.transport.launch(); // E10: a detached host is reached by its transport
    let link: UtilityLink;
    try {
      link = options.launchUtility!(host.spec);
    } catch (error) {
      console.error(`[hosts] could not fork ${host.owner}`, error);
      exited(host, null);
      return;
    }
    const { child, port } = link;
    host.utility = link;
    host.port = port;
    host.gone = clientGoneRelay((message) => port.postMessage(message)); // P5 O1 M5
    sendHeld(host); // E10: what was asked while the host was restarting goes out on the new port

    child.on('spawn', () => {
      if (host.utility !== link) return;
      if (child.pid !== undefined) opened(host, port, startedAtKey(child.pid, `utility-${++utilitySpawns}`)); // P5 O16 M3b fix wave 3
      transition(host, { state: 'ready', pid: child.pid ?? null, restarts: host.state.restarts });
      host.settleFirstLaunch();
      if (external(host)) readyIfAsked(host); // P5 O2 M3
      else if (host.resync) sayReady(host, port); // E10: after the resync, which needs the host ready
      else streaming(host); // E10: told ready at hello, below
    });
    child.on('exit', (code) => {
      if (host.utility === link) exited(host, code);
    });

    port.on('message', ({ data }) => receive(host, data, port));
    port.start();
    // E10: the host emits no event before main's ready line (X13). A host with nothing to pull (the pty host) is told
    // at once, so the port delivers it ahead of every request; one with a resync is told once the resync is done.
    if (!host.resync && !external(host)) port.postMessage({ t: 'ready' } satisfies HostMessage);
  }

  // E10: the `ready` line, after the host's resync (bounded by RESYNC_BOUND_MS), on the port it was pulled through: a
  // host that left `ready` meanwhile is not told (its resync was cancelled). Then the streaming listeners.
  function sayReady(host: Host, port: MainPort): void {
    const resync = host.resync;
    const ready = () => {
      if (host.port !== port) return;
      port.postMessage({ t: 'ready' });
      streaming(host);
    };
    if (!resync) return ready();
    const controller = new AbortController();
    host.resyncing = controller;
    // The resync's own dispatch: refused once the resync is cancelled, so nothing it asks is held for a later connection.
    const resyncDispatch: HostDispatch = (owner, name, input) =>
      controller.signal.aborted
        ? Promise.resolve({ ok: false, error: ipcError('host_unavailable', `${owner}'s resync was cancelled (${String(controller.signal.reason)}); ${name} not sent`) })
        : dispatch(owner, name, input);
    const bound = setTimeout(() => {
      console.error(`[hosts] ${host.owner}'s resync took longer than ${RESYNC_BOUND_MS / 1000} s; saying ready without it`);
      cancelResync(host, 'bound');
    }, RESYNC_BOUND_MS);
    const ended = new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve(), { once: true }));
    const pulled = Promise.resolve()
      .then(() => resync(resyncDispatch, controller.signal))
      .catch((error: unknown) => console.error(`[hosts] ${host.owner}'s resync failed`, error));
    void Promise.race([pulled, ended]).then(() => {
      clearTimeout(bound);
      if (host.resyncing === controller) host.resyncing = null;
      if (controller.signal.reason !== 'transition') ready();
    });
  }

  // P5 O2 M3 start: an external host's ready line, said when its owner asks (sayReady) on the served connection
  const external = (host: Host) => host.spec.readyBy === 'external';

  function readyIfAsked(host: Host): void {
    if (!host.readyAsked || !host.port || host.state.state !== 'ready' || host.streaming) return;
    host.readyAsked = false;
    host.port.postMessage({ t: 'ready' });
    streaming(host);
  }
  // P5 O2 M3 end

  function cancelResync(host: Host, reason: ResyncCancel): void {
    const controller = host.resyncing;
    if (!controller) return;
    host.resyncing = null;
    controller.abort(reason);
  }

  function streaming(host: Host): void {
    host.streaming = true;
    for (const listener of host.streamingListeners) {
      try {
        listener();
      } catch (error) {
        console.error(`[hosts] a streaming listener of ${host.owner} failed`, error);
      }
    }
  }

  // Fails the requests the host was sent; E10: the ones still held wait for the next connect.
  function detach(host: Host, reason: string): void {
    if (host.port) host.closedPid = host.routes.closed(host.port); // P5 O16 M3b fix wave 3: its process reconnects until known gone
    unlink(host);
    host.utility = null;
    host.port?.close();
    host.port = null;
    host.draining = null; // P5 O16 M3b fix wave 1
    failSent(host, reason);
  }

  // What ends with a link, whether it closes now or (P5 O2 M3, a recycle) drains first.
  function unlink(host: Host): void {
    host.relay?.disconnect(); // P3-A M5: every relayed window port ends with the connection
    host.gone?.close(); // P5 O1 M5: the host ends this link's remote clients by itself
    host.gone = null;
    host.peer = null; // P5 O1 M6
    host.welcome = null; // P5 O2 M5
    host.link = null; // P5 O5 M5
  }

  // P5 O16 M3b: once no request sent on the host's link waits for its answer, or `ms` has passed
  async function sentAnswered(host: Host, ms: number): Promise<void> {
    const until = Date.now() + ms;
    while ([...host.pending.values()].some((pending) => pending.sent) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, HANDOVER_SENT_POLL_MS));
  }

  function failSent(host: Host, reason: string): void {
    for (const [id, pending] of host.pending) {
      if (!pending.sent) continue;
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: ipcError('host_unavailable', `${host.owner} ${reason} before answering ${pending.name}`, { unknown: HOST_GONE }) }); // RW6: it may have run
      host.pending.delete(id);
    }
  }

  // E10 start
  function clearReason(host: Host): void {
    [host.reason, host.refused, host.waitingLiveSessions, host.refusal] = [null, null, null, null];
  }

  function failHeld(host: Host, reason: string): void {
    for (const [id, pending] of host.pending) {
      if (pending.sent) continue;
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: ipcError('host_unavailable', `${host.owner} ${reason}; cannot answer ${pending.name}`) });
      host.pending.delete(id);
    }
  }

  function send(host: Host, pending: Pending, port: MainPort = host.port!): void {
    pending.sent = true;
    // P5 O2 M3: a forwarded `client` never reaches a protocol-2 link, whose strict `req` refuses it (P5 Decision Log 42)
    const forwarded = host.peer?.major !== SOCKET_PROTOCOL_V2 ? pending.forwardedClient : null;
    const request = forwarded ? { ...pending.request, client: forwarded } : pending.request;
    // The local editor may have been open across a host replacement. Negotiate with the host that
    // actually gets this write. Remote edits travel inside host.artifactOp, never through this fallback.
    if (request.t === 'req' && request.name === 'spaces.setInstructions' && host.peer && !host.peer.capabilities.includes(ENGINE_SPACES_CAPABILITY)
      && typeof request.input === 'object' && request.input !== null && 'expectedDigest' in request.input) {
      const { expectedDigest, ...input } = request.input;
      void expectedDigest;
      port.postMessage({ ...request, input });
    } else port.postMessage(request);
    // P5 O16 M3b fix wave 2: a stop-all ends the host it is written to whatever it answers, so that link's close is
    // deliberate; a draining link keeps its `replace` (its host may have detached rows only a successor can reach)
    // (fix wave 3: the engine host's link alone; one carried by main's machine link marks nothing there)
    if (pending.name === 'host.stopAll' && host.owner === 'engine-host' && port === host.port) host.transport?.expectExit();
    // M3c fix wave 3: one written to the drain ends that host as asked, so its close (still the replacement's) is no crash
    if (pending.name === 'host.stopAll' && port === host.draining) host.drainStopped = port;
    const asker = pending.client ?? (forwarded ? pending.forwardedRef : null);
    if (asker) host.gone?.carry(asker); // P5 O1 M5: after the request, so a gone client's line follows it
  }

  // What was held for whichever host serves next. P5 O16 M3b fix wave 3, 3c: a held completion is its raising process's
  // alone, sent when a link to that process opens (`opened`), failed once it is gone; never sent here
  function sendHeld(host: Host): void {
    for (const pending of host.pending.values()) if (!pending.sent && pending.issuer === null) send(host, pending);
  }

  // Held work that needs a host: a held completion needs only its own process, never another (fix wave 3)
  const holdsAny = (host: Host) => [...host.pending.values()].some((pending) => !pending.sent && pending.issuer === null);

  // P5 O16 M3b fix wave 3 start: a process's links and its end, for the completions it raised
  function failCompletion(host: Host, id: string, pending: Pending): void {
    clearTimeout(pending.timer);
    host.pending.delete(id);
    pending.resolve({ ok: false, error: ipcError('host_unavailable', `the ${host.owner} that raised this request is gone; ${pending.name} not sent`) });
  }

  function processGone(host: Host, incarnations: readonly StartedAtKey[]): void {
    for (const incarnation of incarnations) {
      host.routes.gone(incarnation);
      handedOver.delete(incarnation); // the panel fix: a gone process's handover mark goes with it
    }
    for (const [id, pending] of host.pending) {
      if (pending.sent || pending.issuer === null || !incarnations.includes(pending.issuer)) continue;
      // UX wave U9: an op carrying a completion (`completionOf`) is an ordinary op from here: held for the host served next
      // (`sendHeld`), or sent now to one that serves, and answered by its ledger
      if (pending.name !== 'host.op') {
        failCompletion(host, id, pending);
        continue;
      }
      pending.issuer = null;
      if (host.port && host.state.state === 'ready') send(host, pending);
    }
  }

  // A link to `pid` opened (fix wave 3c: whether it serves or meets the host draining): every other process reconnecting
  // is gone, and the completions held for `incarnation` go out on it, so a completion follows its process, not a socket
  // (D60)
  function opened(host: Host, link: MainPort, incarnation: StartedAtKey): void {
    host.closedPid = null;
    processGone(host, host.routes.opened(link, incarnation));
    for (const pending of host.pending.values()) if (!pending.sent && pending.issuer === incarnation) send(host, pending, link);
  }
  // P5 O16 M3b fix wave 3 end

  // An unexpected exit, counted in the crash window: at the limit (three within 60 s) the host stays crashed for good;
  // else the wait before the next start, by the restarts so far.
  function recordExit(host: Host, exit: Omit<NonNullable<HostFacts['lastExit']>, 'at'>): { limit: boolean; delay: number } {
    const now = Date.now();
    host.lastExit = { ...exit, at: new Date(now).toISOString() };
    host.exits = [...host.exits.filter((at) => now - at < CRASH_WINDOW_MS), now];
    const limit = host.exits.length >= CRASH_LIMIT;
    if (limit) console.error(`[hosts] ${host.owner} exited ${host.exits.length} times within ${CRASH_WINDOW_MS / 1000} s; not restarting`);
    return { limit, delay: restartBackoffMs[Math.min(host.state.restarts, restartBackoffMs.length - 1)] };
  }

  // The ptys a dead pty host took with it: the renderer is told each has exited.
  function ptysGone(host: Host): void {
    for (const ptyId of host.ptys) emit('pty.exit', { ptyId: ptyId as PtyId, exitCode: null, signal: null });
    host.ptys.clear();
  }

  // The detached transport's reports, read into the state table of §Design 1 with the utility host's ladder.
  function detachedEvents(host: Host): DetachedEvents {
    const relaunch = (delay: number) => {
      host.restartTimer = setTimeout(() => {
        host.restartTimer = null;
        launch(host);
      }, delay);
    };
    // A connection main did not end itself: the host is restarting from here on, and requests are held again.
    const disconnected = () => {
      if (!host.port) return;
      detach(host, 'disconnected');
      transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
    };
    // An unexpected exit: C1's ladder, counted in the crash window (three within 60 s leave it crashed for good).
    // Between the exit and the next attempt the host is `restarting`, so requests are held for the successor.
    const unexpected = (exit: ExitInfo) => {
      console.error(`[hosts] ${host.owner} exited unexpectedly (${exit.signal ?? `code ${exit.code}`})`);
      ptysGone(host); // P5 O2 M3: a detached pty host's ptys died with it
      const { limit, delay } = recordExit(host, exit);
      if (limit) {
        clearReason(host); // crashed for its exits, whatever an earlier wait named
        transition(host, { state: 'crashed', pid: host.state.pid, restarts: host.state.restarts });
        host.settleFirstLaunch();
        return;
      }
      transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts + 1 });
      relaunch(delay);
    };
    // A fact that changes while crashed (another reason, a waited-for supervisor's live count) is a transition too, so
    // host.status reports it.
    const crashed = (why: string, facts: Partial<Pick<HostFacts, 'reason' | 'refused' | 'waitingLiveSessions'> & { refusal: ServerRefuse }> = {}) => {
      console.error(`[hosts] ${host.owner} ${why}`);
      detach(host, 'is unreachable');
      processGone(host, host.routes.allReconnectingGone()); // P5 O16 M3b fix wave 3
      const { reason = null, refused = null, waitingLiveSessions = null, refusal = null } = facts;
      const changed = host.reason !== reason || host.refused !== refused || host.waitingLiveSessions !== waitingLiveSessions || JSON.stringify(host.refusal) !== JSON.stringify(refusal);
      [host.reason, host.refused, host.waitingLiveSessions, host.refusal] = [reason, refused, waitingLiveSessions, refusal];
      if (host.state.state !== 'crashed' || changed) transition(host, { state: 'crashed', pid: host.state.pid, restarts: host.state.restarts });
      host.settleFirstLaunch();
    };
    // P5 O2 M3: a deliberate exit parks an on-demand host, unless a request is already held for it
    const deliberate = () => {
      ptysGone(host); // RW11 H5: a pty host asked to exit with shells in it (`renew`) tells each one's end before it goes; one it didn't get to is told here
      if (host.spec.onDemand && !holdsAny(host) && !host.wanted) {
        park(host, true);
        settle(host); // P5 O2 M5: a recycle of a host asked to exit ends here
        return;
      }
      launch(host);
    };
    return {
      connected(link: HostLink, welcome, facts) {
        if (stopped) return link.close();
        park(host, false); // P5 O2 M3: an adoption, or a launch, reached it
        host.wanted = false;
        const of = startedAtKey(welcome.pid, welcome.startedAt);
        if (host.ptysOf !== of) ptysGone(host); // RW11 H5: those of one that was let go of, whose end nobody saw
        host.ptysOf = of;
        host.verdictWait = null; // #473: a welcome supersedes a verdict still waited for
        host.otherBuild = facts?.updatePending === true;
        // RW11 H5: a press is about one process: reached again it is still to hand over, another one was never asked
        if (host.renewal?.of !== of) renewed(host);
        if (host.room?.of !== of) host.room = null;
        host.withheld = false;
        host.updatePending = host.otherBuild || (host.renewal !== null && host.owner === 'engine-host'); // P5 O16 M3c fix wave 2
        setHandover(host, null); // a successor's welcome, or the same host's again (its wait re-read from its next status)
        host.port = link;
        host.draining = null; // P5 O16 M3b fix wave 1: the successor's link (the old one closed before it)
        [host.drainStopped, host.drainHears] = [null, false]; // M3c fix wave 3
        host.peer = welcome.peer; // P5 O1 M6
        host.welcome = welcome; // P5 O2 M5
        host.link = link; // P5 O5 M5
        host.gone?.close(); // P5 O1 M5: a link's relay never outlives it
        host.gone = clientGoneRelay((message) => link.postMessage(message));
        // P3-A M5: the document channels' frames and the host's `documents.closed` go to the relay, not the envelope
        host.relay?.connect(link);
        link.onDoc((channel, frame) => host.relay?.deliver(channel, frame));
        link.onMessage((data) => {
          const closed = readTolerant(DocumentsClosedSchema, data); // P5 O1 M6: a newer supervisor's close still ends the port
          if (!closed.ok) {
            receive(host, data, link);
            return;
          }
          logDropped('socket documents.closed', closed.dropped);
          host.relay?.closed(closed.value.channel, closed.value.reason); // P5 O2 M5: with its reason
        });
        // fix wave 3b: a host met with its drain armed already never reads ready; it goes straight back into the handover
        // fix wave 3: a process still reconnecting is gone, its completions failed; 3c: what was held for `pid` goes out on
        // the link (after the peer and the gone relay, which `send` reads); 3d: on a link met draining, once it drains,
        // so a held stop-all marks that drain's close (D61(4)) rather than an exit now
        // the panel fix (scalpel-4#6): a welcome names its process; a handover mark of any other one is stale from here
        const incarnation = startedAtKey(welcome.pid, welcome.startedAt);
        for (const [marked, owner] of handedOver) if (owner === host.owner && marked !== incarnation) handedOver.delete(marked);
        if (facts?.draining && host.transport) {
          host.settleFirstLaunch();
          settle(host); // a recycle reached it
          takeBack(host, incarnation, facts.draining);
          return opened(host, link, incarnation);
        }
        opened(host, link, incarnation);
        transition(host, { state: 'ready', pid: welcome.pid, restarts: host.state.restarts });
        sendHeld(host);
        host.settleFirstLaunch();
        if (external(host)) readyIfAsked(host); // P5 O2 M3
        else sayReady(host, link);
        if (host.renewal !== null) askQuiet(host, host.renewal); // RW11 H5
      },
      disconnected() {
        if (stopped) return;
        if (host.quitting) return detach(host, 'stopped for the quit'); // the state keeps its pid for the quit's kill rung
        // P5 O16 M3c fix wave 3c: a drain's link closed; until the transport judges the exit (`lost`), its process is
        // reconnecting, so a completion it raised is held for it from now, never written to the closed link
        if (host.draining) host.routes.closed(host.draining);
        disconnected();
      },
      lost(loss) {
        // P5 O16 M3c fix wave 2: the old host's exit (or its link's loss) ends the update it waited in; #473: a drain's
        // close ends it below, with the verdict on its exit
        host.updatePending = false;
        if (!(typeof loss === 'object' && 'replace' in loss) || stopped) setHandover(host, null);
        // P5 O16 M3b fix wave 1: the old link closed: its host's completions have no one to settle (fix wave 3: refused)
        const drainLink = host.draining;
        const drained = host.draining ? host.routes.closed(host.draining) : null;
        host.draining = null;
        if (stopped) return;
        if (loss === 'replaced') {
          crashed('was taken over by another client of its supervisor; not reconnecting');
          return options.onReplaced?.(host.owner); // P5 O2 M5
        }
        disconnected();
        // fix wave 3: the closed link's process is gone unless the loss was quiet (it lives; reconnected to), before
        // anything below reads what is held
        const closed = drained ?? host.closedPid;
        // the panel fix (scalpel-4#6): the closed process's word that it handed over, read (and taken) before its end
        // drops it, whichever branch below reads the loss; a quiet loss keeps it (the same process, reconnected to)
        const saidHandedOver = loss !== 'quiet' && closed !== null && handedOver.delete(closed);
        if (loss !== 'quiet' && closed !== null) processGone(host, [closed]);
        // P5 O16 M3b (D40): a handover's close starts the successor, whatever is held (a deferral's caller may be gone).
        // M3c fix wave 3: at once when it left as planned (it said every row detached, a stop-all written to its drain
        // ended it, or it was asked to exit when idle and exited cleanly); else it crashed mid-drain, the ask
        // notwithstanding: counted, backed off and told. A link that never carried the host's events (no ready line said
        // on it: `mawsd`'s with no app attached) cannot hear it say so; there only the exit itself tells a crash (a
        // signal or a failure code, known for a process this run started), as before the evidence. A close whose
        // process lives on is no `replace` (the transport reports it quiet: reconnected to, taken back; fix wave 3b)
        if (typeof loss === 'object' && 'replace' in loss) {
          const detached = saidHandedOver;
          // fix wave 3b: an armed idle exit, like an unheard link, makes a clean exit planned, never a proven abnormal one
          const { code, signal } = loss.replace;
          const abnormal = signal !== null || (code !== null && code !== 0);
          const planned = detached || (drainLink !== null && drainLink === host.drainStopped) || (!abnormal && (!host.drainHears || loss.idleAsked));
          host.drainStopped = null;
          host.drainHears = false;
          setHandover(host, null, closed === null ? undefined : { pid: pidOfStartedAtKey(closed), startedAt: startedAtOfKey(closed), handedOver: planned }); // #473
          failSent(host, planned ? 'handed its sessions over' : 'exited');
          if (!planned) return unexpected(loss.replace);
          if (host.state.state !== 'restarting') transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
          return launch(host);
        }
        if (loss === 'quiet') {
          if (drainLink !== null) failSent(host, 'lost its connection mid-drain'); // fix wave 3b: nothing answers them on that link
          return relaunch(restartBackoffMs[0]);
        }
        if (loss === 'deliberate') return deliberate();
        // P5 O16 M3c fix wave 1: a host whose last status said it was handing over (another client asked it, as `mawsd
        // restart --engine-host` does) left as planned: its successor at once, with no crash count and no backoff
        const handedOverLeft = (gone: StartedAtKey) => {
          console.log(`[hosts] ${host.owner} pid ${pidOfStartedAtKey(gone)} left after handing its sessions over; starting its successor`);
          failSent(host, 'handed its sessions over');
          launch(host);
        };
        if (closed !== null && saidHandedOver) return handedOverLeft(closed);
        // #473: a relayed host gone with no mark heard, while the relay reported a drain: the relay's verdict decides
        const gone = closed;
        const verdict = gone !== null && host.relayed ? (options.relayedVerdict?.(host.owner, gone) ?? null) : null;
        if (gone === null || verdict === null) return unexpected(loss.crash);
        const waitedFor = {};
        host.verdictWait = waitedFor;
        void verdict.then((handedOver) => {
          if (host.verdictWait !== waitedFor) return;
          host.verdictWait = null;
          if (stopped) return;
          if (handedOver === true) return handedOverLeft(gone);
          unexpected(loss.crash);
        });
      },
      exited(exit) {
        setHandover(host, null); // P5 O16 M3c fix wave 2
        if (stopped) return;
        processGone(host, host.routes.allReconnectingGone()); // P5 O16 M3b fix wave 3
        unexpected(exit);
      },
      failed(reason, message) {
        setHandover(host, null); // P5 O16 M3c fix wave 2
        if (!stopped) crashed(`could not be reached${reason === 'held_lock' ? ' (held_lock)' : ''}: ${message}`, { reason: reason === 'held_lock' ? 'held_lock' : null });
      },
      waiting(refuse) {
        if (stopped) return;
        const refused = refusedOn(refuse);
        crashed(`has an incompatible supervisor running ${refuse.liveSessions} sessions; waiting for it`, { reason: 'incompatible', refused, waitingLiveSessions: refuse.liveSessions, refusal: refuse });
      },
      // P5 O2 (the bundle swap): a spawn declined counts no exit; what waited for it fails with the reason, and an
      // on-demand host parks again, so the next request or wake asks once more. A host crashed while it waited for an
      // incompatible supervisor (whose exit the transport's own retry followed here) leaves that state and its refusal.
      notLaunched(reason) {
        if (stopped) return;
        console.error(`[hosts] ${host.owner} not launched: ${reason}`);
        failHeld(host, `is not launched (${reason})`);
        if (!host.spec.onDemand) return crashed(`is not launched: ${reason}`);
        if (host.state.state === 'crashed') transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
        park(host, true);
        settle(host);
        host.settleFirstLaunch();
      },
    };
  }
  // E10 end

  // P5 O16 M3c fix wave 2 (D63): the update under way, told at each change
  function setHandover(host: Host, next: EngineHandoverState | null, ended?: HandoverEnded): void {
    if (ended === undefined && JSON.stringify(next) === JSON.stringify(host.handover)) return;
    host.handover = next;
    for (const listener of [...host.handoverListeners]) {
      try {
        listener(next, ended);
      } catch (error) {
        console.error(`[hosts] a handover listener of ${host.owner} failed`, error);
      }
    }
  }

  // P5 O16 M3c fix wave 2 (D63): the engine host's pushed status. A served host of another build that hands over is asked
  // to, once, at its first status that says no MAWS tool call is in flight (or says nothing of it, a capable build before
  // the report): a model turn with no tool in flight is quiet, so the freeze lands between calls. Until then it serves,
  // and the wait names what it waits for. A draining host's status keeps the count current.
  // Fix wave 3 (the re-review's P2): a served host whose status says its drain is armed already (its rows frozen: a
  // client that reconnected to it mid-deferral, `mawsd` restarted or its link recycled after an ask that timed out) is
  // taken back into the handover at once, whatever its build: asked again (the host's drain is armed once), it leaves
  // ready, new work is held for the successor and its close is the replacement's. A relayed host is the relay's.
  function heardStatus(host: Host, status: SupervisorStatus, from: MainPort): void {
    // An earlier status can cross our request, and an older engine host counts only chat tools. Its answer to the
    // item prompts a fresh look below. Leave it serving meanwhile: a sign-in can still need a browser callback.
    const setup = host.updatePending && [...host.pending.values()].some((p) => p.sent && SETUP_ITEMS.has(p.name));
    const inFlight = setup && !status.holder?.inFlight ? 1 : status.holder?.inFlight;
    const tool = status.holder?.tool;
    if (host.handover?.state === 'draining' && from === host.draining && inFlight !== undefined) return setHandover(host, { state: 'draining', inFlight, ...(tool !== undefined && { tool }) });
    if (from !== host.port || status.pid !== host.state.pid) return;
    if (status.holder?.handover === 'draining' && !host.relayed && host.transport) return takeBack(host, startedAtKey(status.pid, status.startedAt), { inFlight: inFlight ?? 0, ...(tool !== undefined && { tool }) });
    if (!host.updatePending) return;
    if (inFlight !== undefined && inFlight > 0) {
      if (!host.otherBuild) return; // RW11 H5: a press's wait: no update is under way, so none is told
      if (host.handover === null) console.log(`[hosts] ${host.owner} pid ${status.pid}, of another build, hands over once its ${inFlight} calls in flight${tool ? ` (${tool})` : ''} finish; serving it meanwhile`);
      return setHandover(host, { state: 'waiting', inFlight, ...(tool !== undefined && { tool }) });
    }
    // RW11 H5: a successor that can't write may end sessions that run well, so without room nothing is handed over: the
    // press is over, and an update that waited besides it waits for the next status, and for room
    const look = host.room?.look ?? (() => engineRoom(options.userData()) === null);
    if (!look()) {
      console.error(`[hosts] ${host.owner} pid ${status.pid} is quiet, but a successor could not write; serving it on`);
      host.renewal = null;
      host.updatePending = host.otherBuild;
      return setHandover(host, null);
    }
    host.updatePending = false;
    console.log(`[hosts] ${host.owner} pid ${status.pid}, ${host.otherBuild ? 'of another build' : 'to be renewed'}, is quiet; asking it to hand its sessions over`);
    void handOver(host, HANDOVER_GRACE_MS, look).then((answer) => {
      if (answer.ok) return;
      host.renewal = null; // RW11 H5: served on; its fault stands, so it can be pressed again
      console.error(`[hosts] ${host.owner} pid ${status.pid} did not hand over: ${answer.error.message}`);
    });
  }

  // RW11 H5 start: a press (`renew`)
  function askQuiet(host: Host, renewal: NonNullable<Host['renewal']>): void {
    const port = host.port;
    if (host.renewal !== renewal || !host.updatePending || !port) return; // over, asked to hand over, or reconnecting (asked again then)
    void dispatch(host.owner, 'host.supervisorStatus', undefined).then((answer) => {
      if (host.renewal !== renewal || host.port !== port) return;
      if (answer.ok) heardStatus(host, answer.value as SupervisorStatus, port);
      setTimeout(() => askQuiet(host, renewal), RENEW_ASK_MS).unref?.();
    });
  }

  async function exitLooked(host: Host, transport: DetachedTransport, look: RenewLook['pty-host']): Promise<Renewed> {
    const port = host.port;
    const renewal = (host.renewal = { of: host.welcome && startedAtKey(host.welcome.pid, host.welcome.startedAt) });
    const here = () => host.renewal === renewal && host.port === port && !stopped;
    host.withheld = true;
    let agrees: () => boolean = () => false;
    // what was sent before the look may still open or end a terminal: its answer first
    await sentAnswered(host, HANDOVER_SENT_WAIT_MS);
    if (here() && ![...host.pending.values()].some((pending) => pending.sent)) {
      try {
        agrees = await look((name, input) => request(host.owner, name, input, null, null, undefined, true));
      } catch (error) {
        console.error(`[hosts] what runs in ${host.owner} could not be looked at; leaving it as it is`, error);
      }
    }
    const still = () => {
      try {
        return agrees();
      } catch (error) {
        console.error(`[hosts] what runs in ${host.owner} could not be looked at once more; leaving it as it is`, error);
        return false;
      }
    };
    // the exit is written in the step the look agrees in; what it holds back from here is the next service's
    if (here() && still() && transport.leave()) return 'taken';
    if (here()) {
      renewed(host);
      sendHeld(host);
    } else if (host.renewal === renewal) host.renewal = null;
    return 'changed';
  }
  // RW11 H5 end

  // Fix wave 3 (P2), 3b: a served host met with its drain armed already, asked again (its drain is armed once) with grace
  // 0. A host that never answers cycles (the ask fails, the link recycles, it is met again): logged once per process.
  // The panel fix's merge: the mark is the process's incarnation, so a later process that reuses its pid is announced.
  function takeBack(host: Host, incarnation: StartedAtKey, armed: { inFlight: number; tool?: string }): void {
    const first = host.drainMet !== incarnation;
    host.drainMet = incarnation;
    const pid = pidOfStartedAtKey(incarnation);
    if (first) console.log(`[hosts] ${host.owner} pid ${pid} is already handing its sessions over; taking it back into the handover`);
    void drain(host, host.transport!, 0, armed).then((answer) => {
      if (!answer.ok && first) console.error(`[hosts] ${host.owner} pid ${pid} did not hand over: ${answer.error.message}; asked again each time it is met`);
    });
  }

  function exited(host: Host, code: number | null): void {
    detach(host, 'exited');
    if (host.closedPid !== null) processGone(host, [host.closedPid]); // P5 O16 M3b fix wave 3
    if (stopped) return;
    console.error(`[hosts] ${host.owner} exited unexpectedly (code ${code})`);
    ptysGone(host);

    const { limit, delay } = recordExit(host, { code, signal: null });
    transition(host, { state: 'crashed', pid: host.state.pid, restarts: host.state.restarts });
    if (limit) {
      host.settleFirstLaunch();
      return;
    }
    host.restartTimer = setTimeout(() => {
      host.restartTimer = null;
      transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts + 1 });
      launch(host);
    }, delay);
  }

  function receive(host: Host, data: unknown, from: MainPort): void {
    // P5 O2 M3: what a relay forwards as received, before this build's schemas
    const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
    if (record?.t === 'evt' && typeof record.name === 'string') {
      remember(host, record.payload, from); // P5 O16 M3b fix wave 2
      const message = { name: record.name, payload: record.payload };
      for (const listener of host.raw) listener(message);
    }
    if (record?.t === 'res' && typeof record.id === 'string') {
      const pending = host.pending.get(record.id);
      if (pending && SETUP_ITEMS.has(pending.name) && host.updatePending && host.port === from) {
        void dispatch(host.owner, 'host.supervisorStatus', undefined).then((answer) => {
          if (answer.ok) heardStatus(host, answer.value as SupervisorStatus, from);
        });
      }
      if (pending?.raw) {
        clearTimeout(pending.timer);
        host.pending.delete(record.id);
        pending.raw(data as HostResponse);
        return;
      }
    }
    const message = readTolerant(HostToMainSchema, data); // P5 O1 M6: this and the readers below are tolerant
    if (!message.ok) {
      console.error(`[hosts] dropped a malformed message from ${host.owner}`, message.error.issues);
      return;
    }
    logDropped(`envelope ${message.value.t}`, message.dropped);
    if (message.value.t === 'evt') {
      const { name } = message.value;
      if (!isEventName(name)) {
        // P5 O1 M6: an event a newer build emits and this one does not know
        if (unknownEvents.has(name)) return;
        unknownEvents.add(name);
        console.warn(`[hosts] dropped ${host.owner}'s event ${name}: not in this build's event registry (logged once per name)`);
        return;
      }
      const read = readEventPayload(name, message.value.payload);
      if (!read.ok) {
        console.error(`[hosts] dropped ${host.owner}'s invalid ${name}`, read.issues);
        return;
      }
      logDropped(`event ${name}`, read.dropped);
      const payload = read.value;
      if (name === 'host.supervisorStatus') {
        noteHandover(payload as SupervisorStatus); // P5 O16 M3c fix wave 1
        heardStatus(host, payload as SupervisorStatus, from); // fix wave 2
      }
      const relayed = emit(name as EventName, payload as never);
      if (relayed && name === 'pty.exit') host.ptys.delete((payload as { ptyId: string }).ptyId);
      if (relayed) notifyEvent(name as EventName, payload); // C3: emit validated it, and validators never transform
      return;
    }
    answer(host, message.value);
  }

  function answer(host: Host, response: HostResponse): void {
    const pending = host.pending.get(response.id);
    if (!pending) {
      console.error(`[hosts] dropped ${host.owner}'s response to unknown request ${response.id}`);
      return;
    }
    clearTimeout(pending.timer);
    host.pending.delete(response.id);
    if (!response.ok) {
      pending.resolve({ ok: false, error: response.error });
      return;
    }
    const output = readCommandOutput(pending.name, response.value); // P5 O1 M6: tolerant
    if (!output.ok) {
      console.error(`[hosts] ${host.owner} answered ${pending.name} with an invalid output`, output.error.issues);
      pending.resolve({ ok: false, error: ipcError('internal', output.error.message, output.error.issues) });
      return;
    }
    logDropped(`the output of ${pending.name}`, output.dropped);
    if (pending.name === 'pty.spawn') host.ptys.add((output.value as { ptyId: string }).ptyId);
    pending.resolve({ ok: true, value: output.value } as CommandResult<CommandName>);
  }

  // E10 start: host.restart and the quit's stop-all (Task 2.3b)
  const restarted: CommandResult<'host.restart'> = { ok: true, value: undefined };
  const notRestartable = (host: Host, why: string): CommandResult<'host.restart'> => ({ ok: false, error: ipcError('host_unavailable', `${host.owner} ${why}; it cannot be restarted`) });

  // P5 O16 M3b: the handover from its ask on: the link leaves ready and drains (D56), its close the replacement's (D40);
  // a failed ask reconnects to the host (a recycle). Fix wave 3b: also a link reported with the host's drain armed
  // already (`armed`, its status at the welcome), which never read ready: nothing held is sent to it. RW11 H5: `look`,
  // whether the ask still goes once the wait is over; where it doesn't, the host serves on as after a failed one.
  async function drain(host: Host, transport: DetachedTransport, graceMs: number, armed?: { inFlight: number; tool?: string }, look?: () => boolean): Promise<CommandResult<'host.handover'>> {
    host.readyAsked = false; // a sayReady belonged to the connection that ends here
    // P5 O16 M3c fix wave 2 (D63): from the ask, the update (or the owner's restart) drains; an update's wait is over
    host.updatePending = false;
    const waited = armed ?? host.handover;
    setHandover(host, { state: 'draining', inFlight: waited?.inFlight ?? 0, ...(waited?.tool !== undefined && { tool: waited.tool }) });
    unlink(host);
    host.drainHears = host.streaming; // M3c fix wave 3: before the transition below ends the streaming
    host.draining = host.port; // fix wave 1: the drain's replies still go to it
    host.port = null;
    transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
    const answer: HandoverAnswer = await transport.handover(graceMs, async () => (await sentAnswered(host, HANDOVER_SENT_WAIT_MS), look?.() ?? true));
    if (answer.state === 'failed') {
      // still served: reconnected to, ready again (what the old link never answered fails at the drain's end)
      if (host.draining) host.closedPid = host.routes.closed(host.draining); // fix wave 3: the same process, reconnected to
      host.draining = null;
      setHandover(host, null); // fix wave 2: the recycle's fresh welcome re-reads any update from the host's next status
      transport.recycle(() => failSent(host, 'was recycled'));
      return { ok: false, error: ipcError('internal', `${host.owner} did not hand over: ${answer.why}`) };
    }
    if (answer.state === 'deferred' && host.handover?.state === 'draining') setHandover(host, { state: 'draining', inFlight: answer.inFlight, ...(answer.tool !== undefined && { tool: answer.tool }) });
    return { ok: true, value: answer };
  }

  async function handOver(host: Host, graceMs: number, look?: () => boolean): Promise<CommandResult<'host.handover'>> {
    const { owner, transport } = host;
    if (stopped || host.quitting || !transport || !host.port || host.state.state !== 'ready') return { ok: false, error: ipcError('host_unavailable', `${owner} is ${host.parked ? 'parked' : host.state.state}; it cannot hand over`) };
    if (!host.peer?.capabilities.includes(HOLDER_CAPABILITY)) return { ok: false, error: ipcError('host_unavailable', `${owner} (build ${host.peer?.build ?? 'unknown'}) does not hand its sessions over`) };
    return drain(host, transport, graceMs, undefined, look);
  }

  async function restartDetached(host: Host, transport: DetachedTransport, stopSessions: boolean): Promise<CommandResult<'host.restart'>> {
    if (host.state.state === 'ready' && host.port) {
      if (!stopSessions) return transport.exit('now') ? restarted : notRestartable(host, 'could not be asked to exit');
      // A stop-all ends the supervisor whatever it answers (a failed ladder included; past the request deadline it may
      // still be stopping): the close that follows is deliberate.
      transport.expectExit();
      const result = await dispatch(host.owner, 'host.stopAll', { graceMs: STOP_ALL_GRACE_MS });
      return result.ok ? restarted : { ok: false, error: result.error };
    }
    // P5 O16 M3b fix wave 2: main's link to `mawsd`'s engine host is down while that host hands over; the stop-all goes
    // by machine.sock to the host that still owns the drain (or, past it, to its successor)
    if (stopSessions && host.state.state !== 'crashed' && viaMachine(host)) {
      const result = await request('machine', 'host.stopAll', { graceMs: STOP_ALL_GRACE_MS }, null, null);
      return result.ok ? restarted : { ok: false, error: result.error };
    }
    if (host.state.state !== 'crashed') return restarted; // starting or restarting: the attempt under way reaches the newest
    if (host.reason === 'held_lock') await transport.killHeld();
    if (stopped || host.quitting) return notRestartable(host, 'is stopping with the app');
    // waiting: an incompatible supervisor is asked to exit now on its refused connection (it cannot be sent host.stopAll;
    // its exit order stops its sessions either way), and a fresh one starts once it is gone
    const incompatible = host.reason === 'incompatible';
    host.exits = []; // asked for: the crash window starts afresh
    transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
    park(host, false); // P5 O2 M3
    if (incompatible) transport.replaceIncompatible();
    else transport.launch();
    return restarted;
  }

  // A utility host's sessions end with it whichever way it is restarted, so they are stopped within the grace first.
  // One restart at a time: a second one asked before the first has forked the successor is answered by the first, so
  // overlapping restarts never fork two successors (one of which nothing would ever stop).
  function restartUtility(host: Host): Promise<CommandResult<'host.restart'>> {
    // started a microtask later, so the latch is set before a restart that forks at once clears it
    host.utilityRestart ??= Promise.resolve().then(() => restartUtilityOnce(host));
    return host.utilityRestart;
  }

  async function restartUtilityOnce(host: Host): Promise<CommandResult<'host.restart'>> {
    const forked = () => {
      host.utilityRestart = null;
      if (!stopped) launch(host);
    };
    if (host.state.state === 'ready' && host.port) {
      const result = await dispatch(host.owner, 'host.stopAll', { graceMs: STOP_ALL_GRACE_MS });
      if (!result.ok) console.warn(`[hosts] ${host.owner}'s stop-all before its restart failed; restarting it anyway`, result.error);
    }
    if (stopped) {
      host.utilityRestart = null;
      return notRestartable(host, 'was stopped');
    }
    if (host.restartTimer) clearTimeout(host.restartTimer);
    host.restartTimer = null;
    host.exits = [];
    const utility = host.utility;
    detach(host, 'was restarted'); // the old child is no longer the host's: its exit is not a crash
    transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
    if (!utility) {
      forked();
      return restarted;
    }
    utility.child.on('exit', forked);
    utility.child.kill();
    return restarted;
  }
  // E10 end

  // P5 O16 M3b fix wave 2 start: completions go to the host that raised their request (DRAIN_REPLIES, above)
  const requestIdOf = (value: unknown): string | null => {
    const id = typeof value === 'object' && value !== null ? (value as { requestId?: unknown }).requestId : undefined;
    return typeof id === 'string' ? id : null;
  };

  // An event that announces a request (its payload names a `requestId`): the process of the link it came on
  function remember(host: Host, payload: unknown, from: MainPort): void {
    const requestId = requestIdOf(payload);
    if (requestId !== null) host.routes.raised(requestId, from);
  }

  // Where a completion goes (completion-routes.ts): its raiser's open link, held for its raiser while it reconnects, null
  // once it is gone; one this process never saw raised, the served link first
  const completionRoute = (host: Host, input: unknown): CompletionRoute<MainPort> => host.routes.route(requestIdOf(input), [host.port, host.draining]);

  // UX wave U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M1): the remote endpoint carries another
  // machine's completion (its pane answer) as an act, `host.op` naming it, the request it answers in the op's `input`. It
  // goes by that completion's route, so a drain's pane answer from another machine settles the call the draining host
  // holds: on its raiser's open link, or held for that raiser while it reconnects (it may live on). Once its raiser is
  // known gone it goes as any `host.op` does, to the host served next, whose ledger answers it (`processGone`), never
  // failed as the stale completion itself is.
  const completionOf = (name: string, input: unknown): { answers: unknown; op: boolean } | null => {
    if (DRAIN_REPLIES.has(name)) return { answers: input, op: false };
    if (name !== 'host.op' || typeof input !== 'object' || input === null) return null;
    const op = input as { name?: unknown; input?: unknown };
    return typeof op.name === 'string' && DRAIN_REPLIES.has(op.name) ? { answers: op.input, op: true } : null;
  };

  // Main's daemon shape: while its engine-host link is down (`mawsd` closes it the moment its engine host leaves ready,
  // a handover's drain included), a completion or a stop goes by its link to `mawsd`'s machine.sock, whose front forwards
  // an engine-host name to the engine host `mawsd` reaches, the draining one included; for an app that reads the engine
  // host's requests there (its hello lists `machine.spine`), the connection they came by.
  function viaMachine(host: Host): boolean {
    const machine = hosts.machine;
    if (host.owner !== 'engine-host' || host.port || !machine?.port || !machine.welcome) return false;
    const identity = machine.spec.detached?.identity ?? detached?.identity;
    return (identity?.capabilities() ?? PEER_CAPABILITIES.app).includes(MACHINE_SPINE_CAPABILITY);
  }
  // P5 O16 M3b fix wave 2 end

  const forwardedAs = (client: string | ClientRef | null) =>
    typeof client === 'string' || client === null ? { forwardedClient: client, forwardedRef: null } : { forwardedClient: client.id, forwardedRef: client };

  // A request, held while the host starts or restarts; `raw` answers a forwarded one as received (P5 O2 M3).
  function request(owner: HostOwner, name: string, input: unknown, client: ClientRef | null, forwarded: { client: string | ClientRef | null; raw: (response: HostResponse) => void } | null, budget?: number, looking = false): Promise<CommandResult<CommandName>> {
    const host = hosts[owner];
    if (!host) return Promise.resolve({ ok: false, error: ipcError('host_unavailable', `no ${owner} host runs in this process; cannot answer ${name}`) }); // P5 O1 M5
    const budgetMs = budget ?? host.spec.requestBudgetsMs?.[name] ?? REQUEST_TIMEOUT_MS;
    // P5 O16 M3b fix wave 2: a completion goes to the engine host that raised its request, never waits for another (one
    // carried by the machine link is an ordinary request of that link's, routed again by `mawsd`); UX wave U9: an op
    // carrying one goes by its route too, and as an ordinary op once its raiser is gone (`completionOf`, above)
    const carried = owner === 'engine-host' ? completionOf(name, input) : null;
    const routed = carried === null ? undefined : completionRoute(host, carried.answers);
    const completion = routed === null && carried?.op === true ? undefined : routed;
    // main's daemon shape: with no open link here, `mawsd` routes it (its own record of the raiser is the one that counts)
    if (completion !== undefined && (completion === null || 'hold' in completion) && viaMachine(host)) return request('machine', name, input, client, forwarded, budgetMs);
    if (completion === null) return Promise.resolve({ ok: false, error: ipcError('host_unavailable', `the ${owner} that raised request ${requestIdOf(input) ?? '(none)'} is gone; ${name} not sent`) });
    // E10: once started, a request made while the host starts or restarts is held and sent when it is ready
    const holds = started !== null && !stopped && !host.quitting && (host.state.state === 'starting' || host.state.state === 'restarting');
    if (!host.port && !holds) {
      return Promise.resolve({ ok: false, error: ipcError('host_unavailable', `${owner} is ${host.state.state}; cannot answer ${name}`) });
    }
    const id = String(++nextRequestId);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        host.pending.delete(id);
        resolve({ ok: false, error: ipcError('timeout', `${owner} did not answer ${name} within ${budgetMs / 1000} s`) });
      }, budgetMs);
      // P5 O1 M5: the client rides on a `machine` request only, so the engine host's envelope (which a pre-O1 supervisor
      // reads strictly) never carries it
      const asker = owner === 'machine' && client ? client : null;
      const message: HostMessage = asker ? { t: 'req', id, name: name as CommandName, input, client: asker.id } : { t: 'req', id, name: name as CommandName, input };
      // fix wave 3d: a deliberate stop while a drain's link is down (its close told, its exit not yet judged) is held for
      // that process as a completion is: sent if it is met again (D61(4)); fix wave 3e: failed once it is known gone, never
      // left to the successor, whose adoption a stop-all before its reservations would break (the caller retries)
      // The setup item's Stop and browser callback too: it may be the very thing the drain waits for.
      const drainStop = (name === 'host.stopAll' || name === 'customization.applyStop' || name === 'customization.applyVisit') && !host.port && host.draining ? host.routes.route(null, [host.draining]) : undefined;
      const bound = completion ?? drainStop;
      const issuer = bound && 'hold' in bound ? bound.hold : null; // fix wave 3: bound to its raiser
      const pending: Pending = { name, resolve, raw: forwarded?.raw ?? null, timer, request: message, sent: false, client: asker, ...forwardedAs(forwarded?.client ?? null), issuer };
      host.pending.set(id, pending);
      if (completion && 'link' in completion) send(host, pending, completion.link); // P5 O16 M3b fix wave 2
      else if (issuer !== null) return; // its raiser, reconnected to: sent on its fresh link, failed if it is gone
      else if (host.port && host.withheld && !looking) return; // RW11 H5: the next service's to answer
      else if (host.port) send(host, pending);
      else if (drainStop && 'link' in drainStop) send(host, pending, drainStop.link); // fix wave 2: a deliberate stop reaches the host that still owns the drain
      else if (host.parked) launch(host); // P5 O2 M3: a request wakes a parked host
    });
  }

  const dispatch: HostDispatch = (owner, name, input, client) => request(owner, name, input, client ?? null, null);

  const api: HostSupervisor = {
    start() {
      // Stop is final: a start that comes after it (will-quit racing activate) must not fork past the only cleanup.
      if (stopped) started ??= Promise.resolve();
      started ??= Promise.all(
        Object.values(hosts).map(
          (host) =>
            new Promise<void>((resolve) => {
              host.settleFirstLaunch = () => {
                host.settleFirstLaunch = () => {};
                resolve();
              };
              // P5 O2 M3: an on-demand host waits for a wake, a request or an adoption
              if (host.spec.onDemand) {
                park(host, true);
                return host.settleFirstLaunch();
              }
              launch(host);
            }),
        ),
      ).then(() => undefined);
      return started;
    },
    stop() {
      if (stopped) return undefined;
      stopped = true;
      const drains: Promise<void>[] = []; // E11
      for (const host of Object.values(hosts)) {
        if (host.restartTimer) clearTimeout(host.restartTimer);
        host.restartTimer = null;
        cancelResync(host, 'transition'); // E10
        const utility = host.utility;
        const drain = host.transport?.stop(); // E10: closes the socket without an exit; the supervisor keeps its sessions
        if (drain) drains.push(drain);
        detach(host, 'was stopped');
        failHeld(host, 'was stopped');
        setHandover(host, null); // P5 O16 M3c fix wave 2
        utility?.child.kill();
        host.settleFirstLaunch();
        settle(host); // P5 O2 M3
      }
      return drains.length === 0 ? undefined : Promise.all(drains).then(() => undefined);
    },
    dispatch,
    snapshot: (owner) => hostOf(owner).state,
    onState(owner, listener) {
      const { listeners } = hostOf(owner);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // C3 start
    onEvent(name, listener) {
      const listeners = eventListeners.get(name) ?? new Set();
      listeners.add(listener as (payload: never) => void);
      eventListeners.set(name, listeners);
      return () => {
        listeners.delete(listener as (payload: never) => void);
      };
    },
    // C3 end
    // E10 start
    setResync(owner, resync) {
      hostOf(owner).resync = resync;
    },
    onStreaming(owner, listener) {
      const { streamingListeners } = hostOf(owner);
      streamingListeners.add(listener);
      return () => streamingListeners.delete(listener);
    },
    streaming: (owner) => hostOf(owner).streaming,
    exitSupervisor(when, owner = 'engine-host') {
      return hosts[owner]?.transport?.exit(when) ?? false;
    },
    // P5 O2 M3; P5 O16 M3b fix wave 2: a draining link keeps its `replace`, so a stop's close never parks a host that
    // may have detached rows (a stop-all marks the link it is written to, `send`)
    expectExit: (owner) => (hosts[owner]?.draining ? true : (hosts[owner]?.transport?.expectExit() ?? false)),
    facts(owner) {
      const host = hostOf(owner);
      return { transport: host.transport ? 'detached' : 'utility', reason: host.reason, refused: host.refused, waitingLiveSessions: host.waitingLiveSessions, lastExit: host.lastExit };
    },
    restartSupervisor({ stopSessions }) {
      const host = hostOf('engine-host');
      if (stopped || host.quitting) return Promise.resolve(notRestartable(host, 'is stopping with the app'));
      return host.transport ? restartDetached(host, host.transport, stopSessions) : restartUtility(host);
    },
    killHeldSupervisor() {
      return hosts['engine-host']?.transport?.killHeld() ?? Promise.resolve(false);
    },
    async stopAllForQuit(graceMs) {
      const host = hostOf('engine-host');
      if (stopped) return;
      if (!host.transport) {
        const result = await dispatch(host.owner, 'engine.shutdown', { graceMs });
        if (!result.ok && result.error.code !== 'unknown_command' && result.error.code !== 'host_unavailable') console.warn('[hosts] engine.shutdown for the quit failed', result.error);
        return;
      }
      host.quitting = true;
      if (host.restartTimer) clearTimeout(host.restartTimer);
      host.restartTimer = null;
      if (!host.transport.quit()) {
        failHeld(host, 'is stopped for the quit'); // nothing served on this link
        if (!viaMachine(host)) return;
        // P5 O16 M3b fix wave 2: main's daemon shape, its engine-host link down while `mawsd`'s engine host hands over:
        // the stop-all by machine.sock, to the host that still owns the drain
        const result = await request('machine', 'host.stopAll', { graceMs }, null, null);
        if (!result.ok && result.error.code !== 'host_unavailable') console.warn('[hosts] host.stopAll for the quit failed', result.error);
        return;
      }
      const result = await dispatch(host.owner, 'host.stopAll', { graceMs });
      if (!result.ok && result.error.code !== 'host_unavailable') console.warn('[hosts] host.stopAll for the quit failed', result.error);
    },
    // E10 end
    // P3-A M4 start
    postDocPort(message, port, owner) {
      const host = hostOf('engine-host');
      if (stopped || host.state.state !== 'ready') return false;
      // P3-A M5: detached, main keeps the host's end and relays it
      if (host.transport) return host.port !== null && (host.relay?.open(message, port, owner ?? null) ?? false);
      if (!host.utility) return false;
      host.utility.postDoc(message, port);
      return true;
    },
    closeDocPorts(owner) {
      hosts['engine-host']?.relay?.closeOwner(owner); // P3-A M5
    },
    // P3-A M4 end
    peer: (owner) => hosts[owner]?.peer ?? null, // P5 O1 M6
    // P5 O2 M3 start
    sayReady(owner) {
      const host = hostOf(owner);
      if (!external(host)) return console.warn(`[hosts] sayReady(${owner}) ignored: its ready line follows its resync`);
      host.readyAsked = true;
      readyIfAsked(host);
    },
    recycle(owner, events = {}) {
      const host = hostOf(owner);
      const transport = host.transport;
      host.readyAsked = false; // a sayReady belonged to the connection that ends here
      // at the drain's end: what the old link never answered fails, and the fresh attempt starts
      const drained = () => {
        failSent(host, 'was recycled');
        events.drained?.();
      };
      if (stopped || host.quitting || !transport || !host.port || !transport.recycle(drained)) {
        events.drained?.();
        return Promise.resolve();
      }
      const welcomed = new Promise<void>((resolve) => host.settled.add(resolve));
      // From here nothing is written on the old link (requests are held for the fresh one), and what the host wrote
      // before it saw the end still arrives through the link's listeners.
      host.closedPid = host.routes.closed(host.port); // P5 O16 M3b fix wave 3: its completions wait for its fresh link
      unlink(host);
      host.port = null;
      transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
      return welcomed;
    },
    wake(owner) {
      const host = hostOf(owner);
      if (stopped || host.quitting) return;
      if (host.parked) launch(host);
      else if (!host.port && host.state.state !== 'crashed') host.wanted = true;
    },
    async adopt(owner) {
      const host = hostOf(owner);
      if (!host.transport || !host.parked || stopped || host.quitting) return host.port !== null;
      return host.transport.adopt(); // a welcome reaches `connected`, which unparks the host
    },
    parked: (owner) => hostOf(owner).parked,
    refusal: (owner) => hostOf(owner).refusal,
    forward(owner, { name, input, client }) {
      return new Promise((resolve) => {
        // the host's answer comes through `raw`; one it never gave (unavailable, timed out, failed with its link)
        // through the request's own result, under the id the request took (the relay answers under its client's id)
        const id = String(nextRequestId + 1);
        void request(owner, name, input, null, { client: client ?? null, raw: resolve }).then((result) => {
          if (!result.ok) resolve({ t: 'res', id, ok: false, error: result.error });
        });
      });
    },
    onRaw(owner, listener) {
      const { raw } = hostOf(owner);
      raw.add(listener);
      return () => raw.delete(listener);
    },
    // P5 O2 M3 end
    welcome: (owner) => hostOf(owner).welcome, // P5 O2 M5
    servedFd: (owner) => hostOf(owner).link?.socketFd?.() ?? null, // P5 O5 M5
    disarmExit: (owner) => hosts[owner]?.transport?.disarmIdle() ?? false, // P5 O2 M5
    expectIdleExit: (owner) => hosts[owner]?.transport?.expectIdleExit() ?? false, // P5 O2 M5
    // P5 O16 M3b
    handover: async (owner, graceMs) => handOver(hostOf(owner), graceMs),
    completionGone(owner, name, input) {
      const host = hosts[owner];
      return owner === 'engine-host' && host !== undefined && DRAIN_REPLIES.has(name) && completionRoute(host, input) === null && !viaMachine(host);
    },
    handoverState: (owner) => hosts[owner]?.handover ?? null, // P5 O16 M3c fix wave 2
    onHandover(owner, listener) {
      const { handoverListeners } = hostOf(owner);
      handoverListeners.add(listener);
      return () => handoverListeners.delete(listener);
    },
    // RW11 H5
    renew(owner, look, seen) {
      const host = hostOf(owner);
      const transport = host.transport;
      if (stopped || host.quitting || !transport) return Promise.resolve('nothing');
      if (host.renewal !== null) return Promise.resolve('busy');
      if (host.state.state === 'crashed') {
        const refusing = host.reason === 'incompatible' && owner === 'pty-host' ? seen : null;
        if (host.reason !== null && !refusing) return Promise.resolve('nothing');
        host.exits = [];
        host.renewal = { of: null };
        transition(host, { state: 'restarting', pid: null, restarts: host.state.restarts });
        if (refusing) transport.replaceIncompatible(refusing);
        else transport.launch();
        return Promise.resolve('taken');
      }
      if (host.state.state !== 'ready' || !host.port || !host.welcome) return Promise.resolve('nothing');
      if (owner === 'pty-host') return exitLooked(host, transport, look as RenewLook['pty-host']);
      if (!host.peer?.capabilities.includes(HOLDER_CAPABILITY)) return Promise.resolve('older');
      const of = startedAtKey(host.welcome.pid, host.welcome.startedAt);
      host.renewal = { of };
      host.room = { of, look: look as RenewLook['engine-host'] };
      host.updatePending = true;
      askQuiet(host, host.renewal);
      return Promise.resolve('taken');
    },
    renewing: (owner) => (hosts[owner]?.renewal ?? null) !== null,
  };
  return api;
}

// The services front (P5 O3-D M2, M4; docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §B, §C, §E): what
// `mawsd` serves on `machine.sock` for the machine's services: the command table the spine registers through the front's
// bus, the event fan-out, the forwarded owners, each client's session streams (front-streams.ts) and the client port's
// requests back to the asking client (client-port.ts). The machine half of settings and the mirror's two reads (M5b)
// are the spine's commands like any other. The endpoint reaches the same table in process (`dispatch`), and hears every
// event the spine emits (`events`).
//
// A client's runtime answers a `machine`-owned name: `daemon.*` and `machine.identity` without the spine (the identity
// cold, from @shared/machine/identity's helpers, D16); a spine command once `spine.ensure('command')` answered, from the
// bus's table with its intercept first (input read tolerantly, output validated strictly, a `HostCommandError` intact,
// per-connection refs as a host runtime mints them), or `host_unavailable` naming why the spine is not loadable (the
// holder of spine.lock, or the yield). An `engine-host` or `pty-host` name goes through the bus's intercepts, then the
// daemon's engine intercepts, then raw to the host; `host.attachment` is `mawsd`'s own and refused.
//
// `bus.emit` is gated by the registry's `machineEvents` and validated, then posted to every client that said ready and
// handed to the taps. The engine host's events reach the taps raw, before the spine's listeners fold them (the
// supervisor's `onRaw` runs before its `onEvent`); those that name no session (the app-bound requests and the feeds) go
// only to a ready client whose hello listed `machine.spine`, the app that reads them here from M5 on, when the relay
// stops giving them to it (§B, §L). Until then the app hears them on its engine-host relay, so a client without the
// capability (main's machine transport among them) hears none here, or it would hear each twice. The events a stream
// carries (a session's batches and its replace-whole parts) are the streams' alone, per follow (D3), which is how a
// client without the capability gets its sessions' events; another event that names a session goes to the
// `machine.spine` clients and to every client that follows that session. At each streaming of the engine-host link
// every stream catches up from its cursor (D41). The bus's registrations are a load's: `unbind` drops them when the
// spine's parts have stopped, so the next load registers afresh.
//
// A client's own commands (main-only): `session.follow` (its streams), `clientPort.answer` (the port's answers, refused
// for an id it was not asked) and `machine.client` (the attached app's browser socket, which the spine reads through
// `browserSocket()`). A client's end ends its streams and settles what the port asked it `noClient`.
//
// P5 O5 M4 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §A, §B, §G): the render host is a client whose
// hello lists `render.client`. Its ready and its end go to the render seam (`render`), which hands it work through
// `postRender` (to the newest ready render client alone: `render.request`, `render.exit`, `render.hostGeneration`) and
// takes its `render.answer` (from a render client alone, refused for an id the seam did not post). Nothing of the bus's
// fan-out reaches it, and it is no client for the daemon's clocks (`renderClients`). The engine host's
// `maws.artifact.capture` and `maws.artifact.export` are posted to no client: the seam answers them (daemon.ts hands it
// the raw events), so an app of any build hears none. `artifacts.export` is the seam's (the front's own name, cold: no
// spine). Every engine-host request a client's connection makes is forwarded naming that connection's ref, so the
// engine host keys what it holds for the asker (a dashboard export's dataset holds) to it, and the connection's end
// reaches the host as the link's clientGone.
//
// P5 O5 M5 (Interfaces §H, §I): `session.capabilities` is the front's own, answered cold from the daemon's reading of its
// render seam and cua sockets (`capabilities`), to a client and the endpoint alike; `browserChanged` tells the daemon the
// attached app's browser socket may have changed (a `machine.client`, the end of a connection that sent one), so the
// cua sockets listen or stop.
//
// P5 O17 M3 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E, §F): `browserEngine.work`, a tab
// engine's browser-work report, is the front's own, from a machine.sock client alone and bound to its connection:
// `held: true` from the connection the route selects for the session (`browser.selected`, M5's route; until then a
// stand-in that selects none), answered once the fence is had or refused with its reason (`host_unavailable`), so the
// engine makes no tab; `held: false` from the selected connection or one holding the session, answered at once. A
// connection's end removes its holds. A grant is the selection period's it was asked in: if the route retires that
// period while the engine host has not yet acknowledged (a handover, or the same connection selected again after a
// drop), it is refused `forbidden_sender`, no tab is made, and the hold it made goes unless another of the connection's
// reports for the session stands (its `grants`): a refused report leaves nothing for the engine to report zero for.
// `host.browserWork` is `mawsd`'s own signal to the engine host, refused from a forwarded caller as `host.attachment`
// is, and the engine host's `host.browserIdle` is `mawsd`'s to answer (M5): no client hears it.
//
// P5 O17 M5 (§F): `browserEngine.request` is posted to one engine connection alone (`postEngine`, the route's selected
// or retiring one), never the bus's fan-out. Its answer, `browserEngine.answer`, is taken only for a request pending on
// the connection it arrives on (else `invalid_input`); `browserEngine.state` only from the connection selected for the
// session (a retiring one's, or anyone else's, refused `forbidden_sender`, so it never reaches the inventory cache). A
// drop's answer ends that connection's hold on the session (`browserDropped`) even when its zero never came. A render
// client's ready and end reach the seam with the connection, the tab engine the route selects.
//
// P5 O17 M6 (§F, §G): a viewer's subscription's frames and end (`browserEngine.frame`, `.ended`) are taken only for a
// subscription of the connection they arrive on (`browser.frame`, `.ended`: the feed's, browser-feed.ts, once loaded;
// else none is open and each is refused), and a connection's end ends its subscriptions (`browser.gone`).
//
// P5 O17 M9b: the attached app is a tab engine too when its hello lists `browser.engine` (`appEngine`): the route selects
// its connection in `relay`, so its `state`, `frame`, `ended` and answers are taken by the same rules as the render host's.
//
// P5 O3-D M5 (D44(3)): the engine host's names the spine intercepts (SPINE_ENGINE_INTERCEPTS: the stale answer's check,
// the rewind's note and the acts that clear it) load a cold spine first, so the intercept applies whatever path the
// request came by: a client here, the endpoint's `machine` route, and (`intercepted`, daemon.ts) a post-D app's relay
// and, under claimSpine (D47), the endpoint's `engine-host` route, a phone's claimed `host.op` of one of them included.
// A spine refused by the lock or yielded leaves the request to go on unintercepted, as a request did before the spine
// moved here: the note is then the lock holder's to keep. Any other failure to load answers it host_unavailable.
import { HostCommandError, thrownError, type DocPortEnd, type HostPort } from '@shared/host/runtime';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import { BROWSER_ENGINE_CAPABILITY, MACHINE_PROJECT_ACTS_CAPABILITY, MACHINE_SPINE_CAPABILITY, RENDER_CLIENT_CAPABILITY } from '@shared/host/socket-protocol';
import { remoteClients, type RemoteClients } from '@shared/host/client-refs';
import { eventPosition } from '@shared/host/stream-catchup';
import type { SessionEvent } from '@shared/graph/events';
import type { ServedRuntime } from '@shared/host/socket-server';
import type { ClientPort } from '@shared/client/port';
import { endableClientRef, type ClientRef, type HandlerContext, type Reader } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import { HostClientGoneSchema, HostReadySchema, HostRequestSchema, type HostDoc, type HostResponse } from '@shared/ipc/host-protocol';
import { commands as MESSAGES_COMMANDS, events as MESSAGES_EVENTS } from '@shared/ipc/names/messages';
import { commands as TRIAGE_COMMANDS, events as TRIAGE_EVENTS } from '@shared/ipc/names/triage';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import type { MachineIdentity } from '@shared/ipc/schema/machine';
import type { SessionCapabilities } from '@shared/ipc/schema/session-capabilities';
import type { AppSessionId } from '@shared/graph/ids';
import type { BrowserWork, EngineConnection } from './browser-work';
import { readTolerant } from '@shared/ipc/tolerant';
import { codecOf } from '@shared/ipc/validate';
import type { ServicesBus } from '@shared/spine/bus';
import { NO_FATES } from '@shared/sessions/fates';
import { createClientPort, type ClientPortRequest, type FrontClientPort, type PortTarget, type RemotePortHandle } from './client-port';
import { FrontStreams, STREAM_EVENTS, type Follower } from './front-streams';
import { createProjectActs } from './project-acts';
import type { SessionFates } from './session-fates';
import type { LazySpine } from './spine-seam';
import { SpineUnavailable } from './spine-seam';
import type { EngineIntercept } from './spine-hosts';

// The front's own `machine` names, answered without the spine: the daemon's, the identity, and a client's own.
// P5 O5 M4: the render seam's (artifacts.export, render.answer) and its e2e capture (daemon.e2eRender).
// P5 O5 M5: a session's capabilities (session.capabilities). P5 O17 M3: a tab engine's browser work (browserEngine.work).
export const FRONT_COMMANDS = ['artifacts.export', 'browserEngine.answer', 'browserEngine.ended', 'browserEngine.frame', 'browserEngine.state', 'browserEngine.work', 'clientPort.answer', 'daemon.e2eBrowserView' /* P5 O17 M9b */, 'daemon.e2eRender', 'daemon.e2eSeam', 'daemon.endpoint', 'daemon.restart', 'daemon.restartEngineHost' /* P5 O16 M3b */, 'daemon.sheetBrowsers', 'daemon.sheetPair', 'daemon.sheetUnpair' /* the question sheet's C4 */, 'daemon.status', 'endpoint.local.act', 'endpoint.local.call' /* P5 O8 M6b */, 'endpoint.local.grants' /* P5 O8 M4b */, 'machine.client', 'machine.identity', 'projects.act.answer', 'projects.forward', 'projects.registry' /* the project registry's M12 */, 'render.answer', 'session.capabilities', 'session.fates', 'session.fates.follow' /* RW10 G7 */, 'session.follow', 'session.open' /* RW5 */] as const;
// The names a machine.sock client asks of the front for itself, never the endpoint. P5 O8 M6b: the local door is this
// machine's own clients' way to the endpoint, never the endpoint's own way back to itself.
const CLIENT_COMMANDS: ReadonlySet<string> = new Set(['browserEngine.answer', 'browserEngine.ended', 'browserEngine.frame', 'browserEngine.state', 'browserEngine.work', 'clientPort.answer', 'endpoint.local.act', 'endpoint.local.call', 'endpoint.local.grants', 'machine.client', 'projects.act.answer', 'projects.forward', 'projects.registry', 'render.answer', 'session.follow', 'session.open']);
// The question sheet's C9, Track V (E4): the names a window of this machine alone may ask, its request relayed by main's
// window bridge: on the app's connection (its hello lists machine.spine) and carrying the asking page's ClientRef. Any
// other caller (the command line, the render host, another profile's link, the spine's own invoke) is refused before the
// spine is asked. The token admits every one of them to machine.sock; the hello's list is what tells them apart, as it is
// for render.answer. C11's three, a session's previous questions, are this machine's alone the same way.
const WINDOW_COMMANDS: ReadonlySet<string> = new Set(['sheet.file', 'sheet.closed', 'sheet.closedQuestion', 'sheet.closedBody']);
// The attention sidebar (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state"): what the person
// did with their sessions is their own view of them, for the app they sit at. Its windows ask, and main's mirror with no
// page asking, both on the app's connection, as WINDOW_COMMANDS is told apart; any other caller is refused before the
// spine is asked, and the events go to that connection alone.
const APP_COMMANDS: ReadonlySet<string> = new Set([...TRIAGE_COMMANDS, ...MESSAGES_COMMANDS]);
const APP_EVENTS: ReadonlySet<string> = new Set([...TRIAGE_EVENTS, ...MESSAGES_EVENTS]);
// P5 O5 M4: the engine host's render requests, which the render seam answers and no client hears; P5 O17 M3: and its
// browser idle notice, which mawsd answers (M5)
const DAEMON_EVENTS: ReadonlySet<string> = new Set(['maws.artifact.capture', 'maws.artifact.export', 'host.browserIdle']);
// Ticket 851 (R4-6; the prestart panel, scalpel-4#1): the engine host's words to mawsd's endpoint alone, which name an
// uncommitted app and engine session: no machine.sock client hears them, nor the app on the legacy relay (daemon.ts)
export const ENDPOINT_EVENTS: ReadonlySet<string> = new Set(['engine.prestart']);
// P5 O17 M3: `mawsd`'s own signals to the engine host, refused from any forwarded caller
const DAEMON_SIGNALS: ReadonlySet<string> = new Set(['host.attachment', 'host.browserWork']);
// P5 O3-D M5 (D44(3)): the engine host's names the spine's session service intercepts in launch mode `index`
// (src/services/sessions/index.ts's `session.answer`, service-register.ts's `session.rewind` and CONVERSATION_ACTS), and
// the attention service's `session.setPermissionMode` (an answer out of auto answers auto mode unavailable, obs 4);
// daemon-spine.test.ts pins it to what the spine registers.
export const SPINE_ENGINE_INTERCEPTS: ReadonlySet<string> = new Set(['session.answer', 'session.bash', 'session.queue.promote', 'session.rewind', 'session.send', 'session.send.waited', 'session.setPermissionMode', 'session.steer']);
// D47: lane B's claimed act (`host.op`) carries one of them as its inner name; the session service intercepts it too.
export function spineTakes(name: string, input: unknown): boolean {
  if (SPINE_ENGINE_INTERCEPTS.has(name)) return true;
  const inner = name === 'host.op' && typeof input === 'object' && input !== null ? (input as { name?: unknown }).name : undefined;
  return typeof inner === 'string' && SPINE_ENGINE_INTERCEPTS.has(inner);
}

export interface ClientFacts {
  appPid: number;
  capabilities: readonly string[];
}

// P5 O5 M4: the render seam as the front reaches it (daemon.ts's, which loads the seam's chunk at its first use)
export interface FrontRender {
  clientReady(engine?: EngineConnection): void; // a render client said ready (P5 O17 M5: its connection, the tab engine's)
  clientGone(engine?: EngineConnection): void; // a ready render client's connection ended
  answer(input: CommandInput<'render.answer'>): boolean; // false for an id the seam did not post
  exportForLibrary(input: CommandInput<'artifacts.export'>): Promise<CommandOutput<'artifacts.export'>>;
}

// P5 O17 M3: browser work as the front reaches it: the holds (browser-work.ts) and the engine connection the route selects
// for a session (M5's browser-route.ts), compared by identity with the asking connection, under its selection period
// (the route's epoch): the same connection selected again after a drop is another period
export interface FrontSelection {
  engine: EngineConnection;
  period: string;
}
export interface FrontBrowser {
  work: Pick<BrowserWork, 'acquire' | 'release' | 'holding' | 'engineGone'>;
  selected(appSessionId: AppSessionId): FrontSelection | null;
  // P5 O17 M5: the render seam's answers (false: no such request pending on that connection), the route's inventory
  // cache (false: not the selected connection), and the browser work held changed (the render host's quiet period)
  answer?(engine: EngineConnection, input: CommandInput<'browserEngine.answer'>): boolean;
  state?(engine: EngineConnection, input: { appSessionId: AppSessionId; inventory: CommandInput<'browserEngine.state'>['inventory'] }): boolean;
  workChanged?(): void;
  // P5 O17 M6: a subscription's frame and end (false: no subscription of that connection takes it), and the connection's end
  frame?(engine: EngineConnection, input: CommandInput<'browserEngine.frame'>): boolean;
  ended?(engine: EngineConnection, input: CommandInput<'browserEngine.ended'>): boolean;
  gone?(engine: EngineConnection): void;
}

// A front that takes no browser work: no connection is selected and none holds, so every report is refused
const NO_BROWSER: FrontBrowser = {
  work: { acquire: async () => {}, release: () => {}, holding: () => false, engineGone: () => {} },
  selected: () => null,
};

// A front with no render seam: a render client's work is never taken, the library's Export unavailable
const NO_RENDER: FrontRender = {
  clientReady: () => {},
  clientGone: () => {},
  answer: () => false,
  exportForLibrary: async () => Promise.reject(new HostCommandError(ipcError('host_unavailable', 'this mawsd renders nothing'))),
};

export interface FrontOptions {
  spine: Pick<LazySpine, 'ensure'>;
  hosts: Pick<HostSupervisor, 'forward' | 'onRaw' | 'onStreaming' | 'parked'>; // the forwarded owners, and the streams' reads
  intercept: EngineIntercept; // the daemon's engine-host intercepts, after the bus's
  daemon(name: string, input: unknown): Promise<unknown>; // daemon.*
  identity(): MachineIdentity; // machine.identity, cold
  isApp(appPid: number): boolean; // the app attached on engine-host.sock: where the port's requests with no client go
  readiness?(): void; // a client said ready, or a ready one left: `appReady()` may have changed (the daemon's app presence)
  log(line: string): void;
  portDeadlineMs?: number; // the client port's deadline (CLIENT_PORT_DEADLINE_MS unless a test shortens it)
  // P5 O3-D M6 (fix round 1): before a client's or the endpoint's spine command runs, the spine loaded (daemon.ts's
  // discovery wake); `app` is a client whose hello listed machine.spine, the app, which keeps the index current itself;
  // `arrivedAt` is when the front took the request, before the load (the panel's sweep#4: the wait is bounded from it)
  beforeSpineCommand?(name: CommandName, app: boolean, arrivedAt: number): Promise<void>;
  render?: FrontRender; // P5 O5 M4: none, a front that renders nothing (NO_RENDER)
  capabilities?(appSessionId: AppSessionId): SessionCapabilities; // P5 O5 M5: session.capabilities, cold (none: no entry)
  fates?: Pick<SessionFates, 'read' | 'follow'>; // RW10 G7: session.fates and its following (none: no message is known of)
  browserChanged?(): void; // P5 O5 M5: the attached app's browser socket may have changed
  browser?: FrontBrowser; // P5 O17 M3: none, a front that takes no browser work (NO_BROWSER)
  opens?(): boolean; // RW5: whether the engine host answers `session.opening` now (none: never)
  firsts?(): boolean; // RW10 G13: and bounds it, asked `first`
  work?(name: string): () => void; // P5 Decision Log 273: each client's request, from its receipt to its answer's settling
}

export interface ServicesFront {
  runtimeFor(client: ClientFacts): ServedRuntime; // one per welcomed machine.sock client (socket-server's `many`)
  bus: ServicesBus; // what startSpine registers through
  port: ClientPort; // §E: the spine's client port
  // P5 O7 M5c: a remote device's channel as the port's target for the endpoint's `ref`, which `route` consults after its own
  // connections; the handle answers through the port's `answer` with `target` as `from`, and closes at the channel's end
  serveRemote(ref: ClientRef, target: PortTarget): RemotePortHandle;
  // The endpoint's `dispatch('machine', …)`: a client's request in process, `client` the endpoint's ref for its device;
  // P5 O8 M6a: `reader`, whose reader state and draft it reads and writes (HandlerContext.reader), the endpoint's to name
  dispatch(name: string, input: unknown, client?: ClientRef, reader?: Reader): Promise<CommandResult<CommandName>>;
  // P5 O3-D M5 (D44(3)): an engine-host request through the spine's intercept for its name, the spine loaded for it if
  // cold; null when the spine intercepts no such name or is refused by the lock or yielded, for the caller to forward it
  // raw as before; host_unavailable when it fails to load otherwise. No `client` is the endpoint's own request.
  intercepted(name: string, input: unknown, client?: ClientRef): Promise<CommandResult<CommandName> | null>;
  intercepts(): CommandName[]; // the names the loaded spine intercepts now
  // Whether an engine-host request goes through `intercepted`: a name spineTakes names (the spine loaded for it), or one
  // the loaded spine intercepts beyond them (in launch mode `scenario`, the stub's session.events and engine.budget,
  // src/services/sessions/stub-source.ts). `host.op` goes by its inner name only, as spineTakes reads it: its intercept
  // is keyed by the wrapper, not by what it takes. In launch mode `index` the two are the same set (daemon-spine.test.ts).
  takes(name: string, input: unknown): boolean;
  events(listener: (name: string, payload: unknown) => void): () => void; // every event `bus.emit` sent (the endpoint's owner `machine`)
  browserSocket(): string | null; // the attached app's cua socket directory, from its machine.client; null with no app
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, decision 8): the app bundles the
  // live connections told in their machine.client, which the files service never writes (every connection's: a told
  // bundle only narrows what is written)
  appBundles(): readonly string[];
  appEngine(): EngineConnection | null; // P5 O17 M9b: the attached app's connection, when its hello listed browser.engine
  // P5 O3-D fix wave (scalpel-4#1): the attached app's connection here said ready with machine.spine in its hello, so the
  // engine host's app-bound events reach it (the daemon's app presence for such an app, D40)
  appReady(): boolean;
  clients(): number;
  renderClients(): number; // P5 O5 M4: the render clients among them, which the daemon's clocks do not count
  eventClients(): number; // P5 O5 M6: the ready clients the bus's events reach (render clients never do); `readiness` follows each change
  postRender(name: 'render.request' | 'render.exit' | 'render.hostGeneration', payload: unknown): boolean; // P5 O5 M4: to the newest ready render client; false with none
  postEngine(engine: EngineConnection, name: 'browserEngine.request', payload: unknown): boolean; // P5 O17 M5: to that ready connection alone; false when it is gone
  browserDropped(engine: EngineConnection, appSessionId: AppSessionId): void; // P5 O17 M5: a drop answered: the connection's hold on the session ends
  commands(): CommandName[]; // what the front answers now: its own names and what the loaded spine registered
  unbind(): void; // the spine's parts stopped: its registrations, intercepts and taps go
  close(): void;
}

type AnyHandler = (input: unknown, context: HandlerContext) => unknown;

const codec = codecOf(REGISTRY);
const OWN: ReadonlySet<string> = new Set(FRONT_COMMANDS);

export function createServicesFront(options: FrontOptions): ServicesFront {
  const { log } = options;
  const render = options.render ?? NO_RENDER; // P5 O5 M4
  const browser = options.browser ?? NO_BROWSER; // P5 O17 M3
  const table = new Map<string, AnyHandler>();
  const intercepts = new Map<string, AnyHandler>();
  const taps = new Map<string, Set<(payload: unknown) => void>>();
  const emitted = new Set<(name: string, payload: unknown) => void>();
  const clients = new Set<FrontClient>();
  let connections = 0;
  let readies = 0; // P5 O5 M4

  // Who a ClientRef a client's request minted belongs to, and its id there (null: the connection's own).
  const owners = new WeakMap<ClientRef, { client: FrontClient; id: string | null }>();
  // P5 O7 M5c: the endpoint's refs, each a remote device's channel, served while the channel is open.
  const remotes = new Map<ClientRef, PortTarget>();
  const clientPort: FrontClientPort = createClientPort({
    route(ref) {
      if (ref === null) {
        const app = [...clients].find((client) => options.isApp(client.facts.appPid));
        return app === undefined ? null : { target: app, client: null };
      }
      const owner = owners.get(ref);
      if (owner !== undefined) return clients.has(owner.client) ? { target: owner.client, client: owner.id } : null;
      const remote = remotes.get(ref);
      return remote === undefined ? null : { target: remote, client: null };
    },
    deadlineMs: options.portDeadlineMs,
    log,
  });

  // The streams read the engine host only while it is up: a parked host is not woken for a follow.
  const streams = new FrontStreams({
    read: (name, input) => (options.hosts.parked('engine-host') ? Promise.resolve({ ok: false }) : options.hosts.forward('engine-host', { name, input })),
    async liveSessions() {
      if (options.hosts.parked('engine-host')) return [];
      const listed = await options.hosts.forward('engine-host', { name: 'engine.sessions', input: undefined });
      if (!listed.ok || !Array.isArray(listed.value)) return [];
      return (listed.value as { appSessionId?: unknown; process?: unknown }[]).flatMap((row) => (typeof row.appSessionId === 'string' && row.process !== 'exited' ? [row.appSessionId] : []));
    },
    opens: () => options.opens?.() === true && !options.hosts.parked('engine-host'), // RW5
    firsts: () => options.firsts?.() === true, // RW10 G13
    async rows(appSessionId) {
      const read = await answer('session.appEvents', { appSessionId }, { client: endpointClient }, false, null);
      if (!read.ok) throw new HostCommandError(read.error);
      return (read.value as CommandOutput<'session.appEvents'>).events;
    },
    log,
  });
  const offStreaming = options.hosts.onStreaming('engine-host', () => streams.relinked());
  // The project registry's M12 (§K): a terminal's `maws` aimed at another machine, asked of the attached app that answers
  // act requests (project-acts.ts), routed as the port routes a request with no asking client
  const projectActs = createProjectActs({ app: () => [...clients].find((client) => options.isApp(client.facts.appPid) && client.facts.capabilities.includes(MACHINE_PROJECT_ACTS_CAPABILITY)) ?? null });

  const own: Record<(typeof FRONT_COMMANDS)[number], (input: unknown, context: HandlerContext, from: FrontClient | null) => unknown> = {
    'artifacts.export': (input) => render.exportForLibrary(input as CommandInput<'artifacts.export'>), // P5 O5 M4
    // P5 O17 M3: a tab engine's browser work, bound to its connection (above)
    'browserEngine.work': async (input, _context, from) => {
      const client = from!;
      const { held } = input as CommandInput<'browserEngine.work'>;
      const appSessionId = (input as CommandInput<'browserEngine.work'>).appSessionId as AppSessionId;
      // P5 O17 M9b: the fence (R5, §E) is the render host's alone; the app, selected in `relay`, makes its agent's tabs
      // itself and holds no render host awake
      if (!client.renders) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.work for ${appSessionId} from a client whose hello did not list render.client`));
      const selection = browser.selected(appSessionId);
      if (held) {
        if (selection?.engine !== client) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.work {held: true} for ${appSessionId} from a connection not selected for that session`));
        client.grants.set(appSessionId, (client.grants.get(appSessionId) ?? 0) + 1);
        const acquired = browser.work.acquire(client, appSessionId);
        browser.workChanged?.(); // P5 O17 M5: a creation in flight holds the render host
        try {
          await acquired;
        } catch (error) {
          client.ungrant(appSessionId); // a failed acquire undid the hold it made itself
          browser.workChanged?.();
          throw new HostCommandError(ipcError('host_unavailable', messageOf(error)));
        }
        const now = browser.selected(appSessionId);
        if (now?.engine === client && now.period === selection.period) return;
        if (client.ungrant(appSessionId) === 0) browser.work.release(client, appSessionId); // the hold was this report's alone
        browser.workChanged?.();
        throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.work {held: true} for ${appSessionId}: the session's tab engine changed before the engine host took the hold`));
      }
      if (selection?.engine !== client && !browser.work.holding(client, appSessionId)) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.work {held: false} for ${appSessionId} from a connection that neither holds nor is selected for that session`));
      client.grants.delete(appSessionId);
      browser.work.release(client, appSessionId);
      browser.workChanged?.();
    },
    // P5 O17 M5: an engine's answer to mawsd's request, taken only on the connection it was sent to
    'browserEngine.answer': (input, _context, from) => {
      const answered = input as CommandInput<'browserEngine.answer'>;
      if (!(browser.answer?.(from!, answered) ?? false)) throw new HostCommandError(ipcError('invalid_input', `browserEngine.answer for ${answered.id}, which mawsd did not send this connection or has answered already`));
    },
    // P5 O17 M5: a session's inventory, from its selected connection alone
    'browserEngine.state': (input, _context, from) => {
      const pushed = input as CommandInput<'browserEngine.state'>;
      const appSessionId = pushed.appSessionId as AppSessionId;
      if (!(browser.state?.(from!, { appSessionId, inventory: pushed.inventory }) ?? false)) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.state for ${appSessionId} from a connection not selected for that session`));
    },
    // P5 O17 M6: a viewer's subscription's frame and end, bound to the connection they arrive on
    'browserEngine.frame': (input, _context, from) => {
      const { subscriptionId } = input as CommandInput<'browserEngine.frame'>;
      if (!(browser.frame?.(from!, input as CommandInput<'browserEngine.frame'>) ?? false)) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.frame for ${subscriptionId}, which is no subscription of this connection awaiting a frame`));
    },
    'browserEngine.ended': (input, _context, from) => {
      const { subscriptionId } = input as CommandInput<'browserEngine.ended'>;
      if (!(browser.ended?.(from!, input as CommandInput<'browserEngine.ended'>) ?? false)) throw new HostCommandError(ipcError('forbidden_sender', `browserEngine.ended for ${subscriptionId}, which is no open subscription of this connection`));
    },
    'clientPort.answer': (input, _context, from) => clientPort.answer(from!, input as CommandInput<'clientPort.answer'>),
    'daemon.e2eBrowserView': (input) => options.daemon('daemon.e2eBrowserView', input), // P5 O17 M9b
    'daemon.e2eRender': async (input) => void (await options.daemon('daemon.e2eRender', input)), // P5 O5 M4
    // P5 O5 M4: the render host's answer, from a render client alone
    'render.answer': (input, _context, from) => {
      if (!from!.renders) throw new HostCommandError(ipcError('forbidden_sender', 'render.answer from a client whose hello did not list render.client'));
      const answered = input as CommandInput<'render.answer'>;
      if (!render.answer(answered)) throw new HostCommandError(ipcError('invalid_input', `render.answer for ${answered.id}, which mawsd did not post or has answered already`));
    },
    'daemon.e2eSeam': async (input) => void (await options.daemon('daemon.e2eSeam', input)),
    'daemon.endpoint': (input) => options.daemon('daemon.endpoint', input),
    'daemon.restart': async () => void (await options.daemon('daemon.restart', undefined)),
    'daemon.restartEngineHost': () => options.daemon('daemon.restartEngineHost', undefined), // P5 O16 M3b
    'daemon.status': () => options.daemon('daemon.status', undefined),
    // the question sheet's C4 (§K): the page server's pairing, in mawsd
    'daemon.sheetPair': () => options.daemon('daemon.sheetPair', undefined),
    'daemon.sheetBrowsers': () => options.daemon('daemon.sheetBrowsers', undefined),
    'daemon.sheetUnpair': (input) => options.daemon('daemon.sheetUnpair', input),
    'endpoint.local.act': (input) => options.daemon('endpoint.local.act', input), // P5 O8 M6b: the local door
    'endpoint.local.call': (input) => options.daemon('endpoint.local.call', input),
    'endpoint.local.grants': () => options.daemon('endpoint.local.grants', undefined), // P5 O8 M4b
    'machine.client': (input, _context, from) => {
      from!.browserSocket = (input as CommandInput<'machine.client'>).browserSocket;
      from!.bundle = (input as CommandInput<'machine.client'>).bundle ?? null; // U6e: an app of an earlier build tells none
      options.browserChanged?.(); // P5 O5 M5
    },
    'machine.identity': () => options.identity(),
    // the project registry's M12 (§K): `maws`'s read of the org's projects (the daemon's, cold) and its way to the app
    'projects.registry': () => options.daemon('projects.registry', undefined),
    'projects.forward': (input, _context, from) => projectActs.forward(from!, input as CommandInput<'projects.forward'>),
    'projects.act.answer': (input, _context, from) => projectActs.answer(from!, input as CommandInput<'projects.act.answer'>),
    'session.follow': (input, _context, from) => from!.follower.follow(input as CommandInput<'session.follow'>),
    'session.open': async (input, _context, from) => ({ opened: await from!.follower.open((input as CommandInput<'session.open'>).appSessionId, (input as CommandInput<'session.open'>).first) }), // RW5
    'session.capabilities': (input) => options.capabilities?.((input as CommandInput<'session.capabilities'>).appSessionId as AppSessionId) ?? {}, // P5 O5 M5
    'session.fates': (input) => options.fates?.read((input as CommandInput<'session.fates'>).appSessionId) ?? NO_FATES,
    'session.fates.follow': (input, { client }) => options.fates?.follow((input as CommandInput<'session.fates.follow'>).appSessionId, client, (input as CommandInput<'session.fates.follow'>).on),
  };
  const endpointClient = endableClientRef('endpoint'); // the endpoint's requests that name no device

  const tap = (name: string, payload: unknown) => {
    for (const listener of [...(taps.get(name) ?? [])]) {
      try {
        listener(payload);
      } catch (error) {
        log(`machine.sock: a tap on ${name} failed: ${messageOf(error)}`);
      }
    }
  };
  // P5 O5 M4: a render client hears only what the seam posts it (postRender)
  const post = (name: string, payload: unknown, to: (client: FrontClient) => boolean = () => true) => {
    for (const client of clients) if (!client.renders && to(client)) client.event(name, payload);
  };

  const offRaw = options.hosts.onRaw('engine-host', ({ name, payload }) => {
    tap(name, payload);
    if (DAEMON_EVENTS.has(name) || ENDPOINT_EVENTS.has(name)) return; // P5 O5 M4: the render seam's to answer; P5 O17 M3: and mawsd's browser idle; ticket 851: the endpoint's
    if (STREAM_EVENTS.has(name) && !diskBatch(name, payload)) return streams.liveEvent(name, payload);
    const app = sessionOf(payload);
    post(name, payload, app === null ? readsHostEvents : (client) => readsHostEvents(client) || client.follower.carries(app));
  });

  // A handler's answer, as a host runtime gives it: its output validated, a HostCommandError intact.
  async function run(name: CommandName, handler: AnyHandler, input: unknown, context: HandlerContext): Promise<CommandResult<CommandName>> {
    let value: unknown;
    try {
      value = await handler(input, context);
    } catch (error) {
      return { ok: false, error: thrownError(error) };
    }
    const output = codec.validateCommandOutput(name, value);
    if (!output.ok) {
      log(`machine.sock: ${name} produced an invalid output: ${output.error.message}`);
      return { ok: false, error: ipcError('internal', output.error.message, output.error.issues) };
    }
    return output as CommandResult<CommandName>;
  }

  // P5 O5 M4: `client`, the asker's ref, named to the engine host (its end relayed as the link's clientGone)
  async function forward(name: string, input: unknown, client: ClientRef): Promise<CommandResult<CommandName>> {
    const { owner } = REGISTRY.commands[name as CommandName];
    if (owner !== 'engine-host' && owner !== 'pty-host') return { ok: false, error: ipcError('internal', `mawsd serves no ${owner} command (${name})`) };
    if (DAEMON_SIGNALS.has(name)) return { ok: false, error: ipcError('forbidden_sender', `${name} is mawsd’s own link to the engine host`) };
    const intercepted = owner === 'engine-host' ? options.intercept({ id: 'machine', name, input }) : null;
    const response: HostResponse = await (intercepted ?? options.hosts.forward(owner, { name, input, ...(owner === 'engine-host' && { client }) }));
    return (response.ok ? { ok: true, value: response.value } : { ok: false, error: response.error }) as CommandResult<CommandName>;
  }

  // The intercept the spine installs for an engine-host name it intercepts, through the seam as a spine command is (a
  // cold spine loaded for it, a releasing one waited for); no handler when there is none, or the spine is refused by the
  // lock or yielded (logged: the request goes on raw). Any other failure to load (a chunk's or its data's error, the
  // daemon's exit) is the request's answer, `host_unavailable`, so nothing the spine must see goes on unseen. Another
  // engine-host name keeps what is installed now (the scenario stub's).
  type Taken = { handler?: AnyHandler; failed?: CommandResult<CommandName> };
  async function spineIntercept(name: string, input: unknown): Promise<Taken> {
    if (!spineTakes(name, input)) return { handler: intercepts.get(name) };
    try {
      await options.spine.ensure('command');
    } catch (error) {
      if (error instanceof SpineUnavailable && error.why !== 'exiting') {
        log(`[spine] ${name} goes on without the spine’s intercept: ${error.message}`);
        return {};
      }
      log(`[spine] ${name} is refused: the spine did not load: ${messageOf(error)}`);
      return { failed: { ok: false, error: ipcError('host_unavailable', `the spine did not load for ${name}: ${messageOf(error)}`) } };
    }
    return { handler: intercepts.get(name) };
  }

  // A client's request (`from`: its connection; null for the endpoint's), or the bus's invoke (`loaded`: the spine asks
  // it of itself, so it is not waited for).
  async function answer(name: string, rawInput: unknown, context: HandlerContext, loaded: boolean, from: FrontClient | null, fromWindow = false): Promise<CommandResult<CommandName>> {
    const arrivedAt = Date.now();
    if (!codec.isCommandName(name)) return { ok: false, error: ipcError('unknown_command', `unknown command: ${name}`) };
    const input = codec.readCommandInput(name, rawInput);
    if (!input.ok) return input;
    const { owner } = REGISTRY.commands[name];
    if (owner !== 'machine') {
      const taken: Taken = loaded ? { handler: intercepts.get(name) } : await spineIntercept(name, rawInput); // the spine's own invoke never waits on it
      if (taken.failed) return taken.failed;
      return taken.handler ? run(name, taken.handler, input.value, context) : forward(name, rawInput, context.client);
    }
    if (CLIENT_COMMANDS.has(name) && from === null) return { ok: false, error: ipcError('internal', `${name} is a machine.sock client's own`) };
    if (WINDOW_COMMANDS.has(name) && !fromWindow) return { ok: false, error: ipcError('forbidden_sender', `${name} is a window's of this machine alone`) };
    if (APP_COMMANDS.has(name) && (from === null || !readsHostEvents(from))) return { ok: false, error: ipcError('forbidden_sender', `${name} is this machine's own app's alone`) };
    if (OWN.has(name)) return run(name, (value, ctx) => own[name as keyof typeof own](value, ctx, from), input.value, context);
    if (!loaded) {
      try {
        await options.spine.ensure('command');
      } catch (error) {
        return { ok: false, error: ipcError('host_unavailable', error instanceof SpineUnavailable ? error.message : `the spine did not load: ${messageOf(error)}`) };
      }
      await options.beforeSpineCommand?.(name, from !== null && readsHostEvents(from), arrivedAt);
    }
    const handler = intercepts.get(name) ?? table.get(name);
    if (!handler) return { ok: false, error: ipcError('internal', `the spine registered no handler for ${name}`) };
    return run(name, handler, input.value, context);
  }

  const bus: ServicesBus = {
    register(name, handler) {
      if (REGISTRY.commands[name].owner !== 'machine') throw new Error(`${name} is owned by ${REGISTRY.commands[name].owner}; the front serves the machine's`);
      if (table.has(name) || OWN.has(name)) throw new Error(`a handler for ${name} is already registered`);
      table.set(name, handler as unknown as AnyHandler);
    },
    intercept(name, handler) {
      if (intercepts.has(name)) throw new Error(`${name} is already intercepted`);
      const entry = handler as unknown as AnyHandler;
      intercepts.set(name, entry);
      return () => {
        if (intercepts.get(name) === entry) intercepts.delete(name);
      };
    },
    emit(name, payload) {
      if (!(REGISTRY.machineEvents as readonly string[]).includes(name)) {
        log(`machine.sock: refused to emit ${name}: it is not in MACHINE_EVENTS`);
        return false;
      }
      const checked = codec.validateEventPayload(name, payload);
      if (!checked.ok) {
        log(`machine.sock: refused to emit an invalid ${name}`);
        return false;
      }
      post(name, checked.value, APP_EVENTS.has(name) ? readsHostEvents : undefined);
      tap(name, checked.value);
      for (const listener of [...emitted]) {
        try {
          listener(name, checked.value);
        } catch (error) {
          log(`machine.sock: a listener of ${name} failed: ${messageOf(error)}`);
        }
      }
      return true;
    },
    onEmitted(name, listener) {
      let set = taps.get(name);
      if (!set) taps.set(name, (set = new Set()));
      const entry = listener as (payload: unknown) => void;
      set.add(entry);
      return () => void set.delete(entry);
    },
    invoke: (name, input, context) => answer(name, input, context, true, null) as never,
  };

  // One welcomed machine.sock client: a host runtime's reading of its lines, with no handler table of its own.
  class FrontClient implements ServedRuntime, PortTarget {
    private port: HostPort | null = null;
    private ready = false;
    private refs: RemoteClients | null = null;
    readonly follower: Follower;
    browserSocket: string | null = null;
    bundle: string | null = null; // U6e: the app bundle its machine.client told
    readonly renders: boolean; // P5 O5 M4: its hello listed render.client
    readyAt = 0; // P5 O5 M4: the order render clients said ready in (postRender's newest)
    // P5 O17: its browserEngine.work {held: true} reports per session, in flight or granted, until its held: false
    readonly grants = new Map<AppSessionId, number>();

    constructor(readonly facts: ClientFacts) {
      this.follower = streams.follower((name, payload) => this.send(name, payload));
      this.renders = facts.capabilities.includes(RENDER_CLIENT_CAPABILITY);
    }

    serve(port: HostPort): void {
      const refs = (this.refs = remoteClients(++connections));
      this.port = port;
      clients.add(this);
      port.on('message', ({ data }) => {
        if (this.port !== port) return;
        if (readTolerant(HostReadySchema, data).ok) {
          if (this.ready) return;
          this.ready = true;
          this.readyAt = ++readies;
          if (this.renders) return void render.clientReady(this); // P5 O5 M4: no app's presence; P5 O17 M5: its connection
          return void options.readiness?.();
        }
        const gone = readTolerant(HostClientGoneSchema, data);
        if (gone.ok) return refs.gone(gone.value.client);
        const request = readTolerant(HostRequestSchema, data);
        if (!request.ok) return log('machine.sock: dropped a malformed message');
        const { id, name, input, client } = request.value;
        const ref = refs.refFor(client);
        owners.set(ref, { client: this, id: client ?? null });
        // P5 Decision Log 273: until the answer settles, the connection gone or not; labelled by a registered name alone
        const end = options.work?.(codec.isCommandName(name) ? name : 'unknown');
        const fromWindow = client !== undefined && this.facts.capabilities.includes(MACHINE_SPINE_CAPABILITY); // main's window bridge
        void answer(name, input, { client: ref }, false, this, fromWindow).then((result) => {
          if (this.port === port) port.postMessage({ t: 'res', id, ...result });
        }).finally(() => end?.());
      });
      port.start();
    }

    // An event to every client that said ready
    event(name: string, payload: unknown): void {
      if (this.ready) this.send(name, payload);
    }

    // An event this client asked for (its streams, the port's requests)
    send(name: string, payload: unknown): boolean {
      if (this.port === null) return false;
      if (this.port.postMessage({ t: 'evt', name, payload }) !== false) return true;
      this.detach();
      return false;
    }

    post(request: ClientPortRequest): boolean {
      return this.send('clientPort.request', request);
    }

    // ready for the engine host's app-bound events (the attached app's connection, appReady)
    readsAppEvents(): boolean {
      return this.ready && readsHostEvents(this);
    }

    detach(): void {
      if (this.port === null && !clients.has(this)) return;
      const wasReady = this.ready;
      this.port = null;
      this.ready = false;
      this.refs?.end();
      this.refs = null;
      clients.delete(this);
      this.follower.end();
      clientPort.gone(this);
      projectActs.gone(this); // the project registry's M12
      browser.work.engineGone(this); // P5 O17 M3: its browser work, if it reported any
      browser.gone?.(this); // P5 O17 M6: its viewers' subscriptions
      this.grants.clear();
      browser.workChanged?.(); // P5 O17 M5
      if (this.browserSocket !== null) options.browserChanged?.(); // P5 O5 M5: the app that told it is gone
      if (wasReady && this.renders) return void render.clientGone(this); // P5 O5 M4; P5 O17 M5: its connection
      if (wasReady) options.readiness?.();
    }

    // P5 O17: one held: true report of the session's settled without a grant; the reports still standing
    ungrant(appSessionId: AppSessionId): number {
      const left = (this.grants.get(appSessionId) ?? 0) - 1;
      if (left > 0) this.grants.set(appSessionId, left);
      else this.grants.delete(appSessionId);
      return Math.max(left, 0);
    }

    isReady(): boolean {
      return this.ready;
    }

    docPort(_message: HostDoc, end: DocPortEnd): void {
      end.close(); // machine.sock carries no document channel
    }
  }

  return {
    runtimeFor: (facts) => new FrontClient(facts),
    bus,
    port: clientPort,
    serveRemote(ref, target) {
      remotes.set(ref, target);
      return {
        answer: (input) => clientPort.answer(target, input),
        close() {
          if (remotes.get(ref) === target) remotes.delete(ref);
          clientPort.gone(target);
        },
      };
    },
    // 2026-11-06: every request through the endpoint is another machine's (`remote`), which the services' home-root rule reads
    // P5 O8 M6a: and the reader it names is written into the context here, the one place one is (never from the args)
    dispatch: (name, input, client, reader) => answer(name, input, { client: client ?? endpointClient, remote: true, ...(reader !== undefined && { reader }) }, false, null),
    async intercepted(name, rawInput, client) {
      if (!codec.isCommandName(name) || REGISTRY.commands[name].owner !== 'engine-host') return null;
      const taken = await spineIntercept(name, rawInput);
      if (taken.failed) return taken.failed;
      if (!taken.handler) return null;
      const input = codec.readCommandInput(name, rawInput);
      return input.ok ? run(name, taken.handler, input.value, { client: client ?? endpointClient, remote: true }) : input;
    },
    intercepts: () => [...intercepts.keys()].sort() as CommandName[],
    takes: (name, input) => spineTakes(name, input) || (name !== 'host.op' && intercepts.has(name)),
    events(listener) {
      emitted.add(listener);
      return () => void emitted.delete(listener);
    },
    browserSocket: () => [...clients].find((client) => options.isApp(client.facts.appPid))?.browserSocket ?? null,
    appBundles: () => [...new Set([...clients].flatMap((client) => (client.bundle === null ? [] : [client.bundle])))],
    appEngine() {
      const app = [...clients].find((client) => options.isApp(client.facts.appPid));
      return app && app.browserSocket !== null && app.facts.capabilities.includes(BROWSER_ENGINE_CAPABILITY) ? app : null;
    },
    appReady: () => [...clients].some((client) => client.readsAppEvents() && options.isApp(client.facts.appPid)),
    clients: () => clients.size,
    renderClients: () => [...clients].filter((client) => client.renders).length,
    eventClients: () => [...clients].filter((client) => !client.renders && client.isReady()).length,
    postRender(name, payload) {
      const newest = [...clients].filter((client) => client.renders && client.isReady()).sort((a, b) => b.readyAt - a.readyAt)[0];
      return newest?.send(name, payload) ?? false;
    },
    postEngine(engine, name, payload) {
      const client = engine as FrontClient;
      return clients.has(client) && client.isReady() ? client.send(name, payload) : false;
    },
    browserDropped(engine, appSessionId) {
      const client = engine as FrontClient;
      client.grants.delete(appSessionId);
      if (browser.work.holding(client, appSessionId)) browser.work.release(client, appSessionId);
      browser.workChanged?.();
    },
    commands: () => [...FRONT_COMMANDS, ...table.keys()].sort() as CommandName[],
    unbind() {
      table.clear();
      intercepts.clear();
      taps.clear();
    },
    close() {
      projectActs.close(); // first, while the app's and the terminals' connections can still be told (Decision Log 22)
      offRaw();
      offStreaming();
      for (const client of [...clients]) client.detach();
      streams.stop();
      remotes.clear();
      clientPort.close();
    },
  };
}

// A client that reads the engine host's app-bound events on machine.sock rather than on its relay (the post-D app, M5).
const readsHostEvents = (client: { facts: ClientFacts }) => client.facts.capabilities.includes(MACHINE_SPINE_CAPABILITY);

// M5b fix round 2: a batch of a session the engine host follows on disk (a terminal session, a discovered one): none of
// its events is a launch's (`<app>:<launch>:<seq>:<idx>`), so no stream carries it, and it goes as any event that names a
// session does.
function diskBatch(name: string, payload: unknown): boolean {
  if (name !== 'session.eventBatch') return false;
  const { appSessionId, events } = payload as { appSessionId?: unknown; events?: unknown };
  return typeof appSessionId === 'string' && Array.isArray(events) && events.length > 0 && events.every((event) => eventPosition(appSessionId, event as SessionEvent) === null);
}

// The session a payload names, if any.
function sessionOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const record = payload as { appSessionId?: unknown; status?: { appSessionId?: unknown } };
  if (typeof record.appSessionId === 'string') return record.appSessionId;
  return typeof record.status?.appSessionId === 'string' ? record.status.appSessionId : null;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
